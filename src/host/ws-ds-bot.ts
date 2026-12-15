/**
 * DS Bot 只读访问面（/ws/mobile，能力位 `ds-bot-v1`，issue IL2S3S）。
 *
 * DS Bot 把 Bot 模式能力挂在同源 HTTP（`POST /api/bot`、`GET /api/bot/feed`）。
 * 手机配对的是桥，不是 DS Bot 的 phone 通道；桥经内核 `dsBot/call` /
 * `dsBot/feed` Remote 转发，按设备 `Principal` 的会话授权过滤后再下发。
 *
 * 读白名单（Phase 1）：hello / state / chat / room-chat / notices / avatar。
 * 写操作不在这层：设备拿到的能力位也不代表能写 DS Bot。
 *
 * 关键点：`dsBot/call` 走的是 owner 身份（`ws-host-services.ts` 的
 * `principal:{kind:'owner'}`），内核不会按设备 rootIds 过滤。所以：
 * - `state` 的 bot/room/agent 与所有以 sessionId/botId/roomId 为键的视图逐个判权；
 * - `chat` / `room-chat` / `avatar` / `notices` 先用 state 归属再判权；
 * - 未授权与不存在回同一个 not-found，避免按 ID 枚举；
 * - feed 事件逐条按会话归属过滤，符号/结构不认识的事件直接丢弃。
 *
 * 裁剪与参数白名单在 `ds-bot-filter.ts`；本文件只做 Remote 调用、feed 生命周期与可见性计算。
 */
import type { Principal } from '../shared/contracts.ts'
import { ApiError } from './errors.ts'
import type { HostRemoteHandle } from './ws-host-services.ts'
import type { DsBotSessionIndex } from './ds-bot-sessions.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'
import type { KernelIdempotencyStore } from './bridge/kernel-call.ts'
import {
  filterDsBotFeedEvent,
  filterDsBotLive,
  filterDsBotNotices,
  filterDsBotState,
  isRecord,
  normalizeDsBotCall,
  sanitizeDsBotValue,
  type DsBotVisibility,
} from './ds-bot-filter.ts'
import { authorizeDsBotWrite, buildDsBotVisibility } from './ds-bot-access.ts'
import { DS_BOT_WRITE_ALL_ROOTS_ENDPOINTS, normalizeDsBotWrite } from './ds-bot-write.ts'

const DS_BOT_TYPES = new Set<string>([
  'ds-bot-call',
  'ds-bot-write',
  'ds-bot-feed-subscribe',
  'ds-bot-feed-unsubscribe',
])

const SERVICE = 'dsBot'
const UNAVAILABLE = 'ds-bot/unavailable'
const FAILED = 'ds-bot/failed'
const INVALID_RESPONSE = 'ds-bot/invalid-response'
const NOT_FOUND = 'ds-bot/not-found'
const UNAVAILABLE_MESSAGE = 'This Host has no usable ds-bot Remote (ds-bot 0.4.x provides dsBot/call).'
const FAILED_MESSAGE = 'The DS Bot call failed.'
const NOT_FOUND_MESSAGE = 'DS Bot entity was not found.'
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const CALL_TIMEOUT_MS = 30_000
const PROBE_TIMEOUT_MS = 5_000
/** DS Bot 写操作幂等回放窗口：24 小时（与 REST / kernel-call 一致）。 */
const WRITE_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000
const MAX_CALL_ID_LENGTH = 256

type WriteBody = Record<string, unknown>
interface FeedState {
  abort: AbortController
}

function errorFromUpstream(error: unknown): ApiError {
  if (isRecord(error) && typeof error.code === 'string') {
    if (error.code === 'bot/not-found' || error.code === 'room/not-found') return new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
    if (error.code === 'bot/stale') return new ApiError(409, 'ds-bot/conflict', 'DS Bot state changed; refresh and try again.')
    if (error.code === 'bot/unavailable') return new ApiError(503, UNAVAILABLE, 'DS Bot is temporarily unavailable.')
    if (error.code === 'bot/refused' || error.code === 'bot/read-only' || error.code === 'bot/invalid') {
      return new ApiError(403, 'ds-bot/refused', 'DS Bot refused the request.')
    }
  }
  return new ApiError(502, FAILED, FAILED_MESSAGE)
}

function hasAllRoots(principal: Principal): boolean {
  return principal.kind === 'admin' || principal.allowAllPaths
}

/**
 * DS Bot 只读处理器。
 *
 * 跨连接共享 `HostRemoteHandle`；订阅状态**按连接隔离**（每条连接一条 feed 流）。
 */
export class DsBotHandler {
  private readonly clients = new Map<unknown, FeedState>()
  private readonly inflightWrites = new Map<string, Promise<WriteBody>>()

  constructor(
    private remote: HostRemoteHandle | undefined,
    private readonly sendFrameFor: (key: unknown) => SendFrame,
    private readonly isSessionAuthorized: (
      principal: Principal,
      sessionId: string,
      options?: { includeHidden?: boolean },
    ) => Promise<boolean>,
    /**
     * DS Bot 工作区授权判定。DS Bot 的 Bot/群聊会话不属于内核普通会话列表，
     * 按会话查授权根查不到；授权边界是 DS Bot 工作区本身。
     */
    private readonly isWorkspaceAuthorized: (principal: Principal, workspaceId: string) => Promise<boolean>,
    private readonly idempotency?: KernelIdempotencyStore,
    private readonly sessions?: DsBotSessionIndex,
    /**
     * 部署开关：DS Bot 团队结构写端点（create/duplicate/delete-bot、set-main）是否
     * 豁免设备的「授权全部路径」门槛（默认 false）。
     *
     * 只放宽这几条**团队管理**端点的准入门槛，不改文件读写权限，也不改可见性过滤——
     * `authorizeDsBotWrite` 仍按设备可见集合逐实体校验，隐藏目标照旧 404。默认 false
     * 保持既有部署行为零变化；要开必须在 cordis 配置里显式写 `dsBotAutoGrantAllRoots: true`。
     */
    private readonly autoGrantAllRoots = false,
  ) {}

  setRemote(remote: HostRemoteHandle | undefined): void {
    this.remote = remote
  }

  /** 连接关闭：中止该连接的 feed 流。 */
  closeClient(key: unknown): void {
    this.stopFeed(key)
  }

  async handle(key: unknown, principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!DS_BOT_TYPES.has(frame.type)) return false
    const send = this.sendFrameFor(key)
    const isWrite = frame.type === 'ds-bot-write'
    if (!principal.scopes.has(isWrite ? 'chat.write' : 'chat.read')) {
      const message = isWrite
        ? 'DS Bot write access needs chat.write scope.'
        : 'DS Bot access needs chat.read scope.'
      if (frame.type === 'ds-bot-call' || isWrite) {
        safeSend(send, { kind: 'ds-bot-forbidden', data: { code: 'FORBIDDEN_SCOPE', message } })
      } else {
        safeSend(send, { kind: 'ds-bot-feed-end', data: { reason: 'forbidden', code: 'FORBIDDEN_SCOPE', message } })
      }
      return true
    }

    if (frame.type === 'ds-bot-call') return await this.handleCall(send, principal, frame)
    if (isWrite) return await this.handleWrite(send, principal, frame)
    if (frame.type === 'ds-bot-feed-subscribe') {
      this.startFeed(key, principal, send)
      return true
    }
    this.stopFeed(key)
    safeSend(send, { kind: 'ds-bot-feed-end', data: { reason: 'unsubscribed' } })
    return true
  }

  private async handleCall(send: SendFrame, principal: Principal, frame: ClientFrame): Promise<true> {
    const endpoint = typeof frame.endpoint === 'string' ? frame.endpoint.trim() : ''
    if (endpoint === '') {
      safeSend(send, { kind: 'error', data: { code: 'INVALID_PARAMS', message: 'ds-bot-call needs an endpoint.' } })
      return true
    }
    const normalized = normalizeDsBotCall(endpoint, frame.payload)
    if (!normalized.ok) {
      safeSend(send, { kind: 'error', data: { code: normalized.code, message: normalized.error } })
      return true
    }
    if (this.remote === undefined) {
      safeSend(send, { kind: 'ds-bot-unavailable', data: { code: UNAVAILABLE, message: UNAVAILABLE_MESSAGE } })
      return true
    }
    try {
      const payload = normalized.payload
      let value: unknown
      if (endpoint === 'hello') {
        value = sanitizeDsBotValue(await this.callRemote(principal, 'hello', payload), { botIds: new Set(), roomIds: new Set(), sessionIds: new Set() })
      } else if (endpoint === 'state') {
        const raw = await this.callRemote(principal, 'state', payload)
        if (!isRecord(raw)) throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid state.')
        this.sessions?.record(raw)
        const visibility = await this.visibilityFor(principal, raw)
        value = filterDsBotState(raw, visibility)
      } else {
        const rawState = await this.callRemote(principal, 'state', { avatars: 'ref' })
        if (!isRecord(rawState)) throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid state.')
        this.sessions?.record(rawState)
        const visibility = await this.visibilityFor(principal, rawState)
        if (endpoint === 'chat') {
          const botId = payload.botId
          if (typeof botId !== 'string' || botId === '') throw new ApiError(400, 'INVALID_PARAMS', 'chat needs botId.')
          if (!visibility.botIds.has(botId)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
        } else if (endpoint === 'room-chat') {
          const roomId = payload.roomId
          if (typeof roomId !== 'string' || roomId === '') throw new ApiError(400, 'INVALID_PARAMS', 'room-chat needs roomId.')
          if (!visibility.roomIds.has(roomId)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
        } else if (endpoint === 'avatar') {
          const botId = payload.botId
          const roomId = payload.roomId
          if ((typeof botId === 'string') === (typeof roomId === 'string')) {
            throw new ApiError(400, 'INVALID_PARAMS', 'avatar needs exactly one of botId or roomId.')
          }
          if (typeof botId === 'string' && !visibility.botIds.has(botId)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
          if (typeof roomId === 'string' && !visibility.roomIds.has(roomId)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
        } else if (endpoint === 'room-progress' || endpoint === 'group-rows' || endpoint === 'group-search') {
          const roomId = payload.roomId
          if (typeof roomId !== 'string' || roomId === '') throw new ApiError(400, 'INVALID_PARAMS', `${endpoint} needs roomId.`)
          if (!visibility.roomIds.has(roomId)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
        } else if (endpoint === 'group-relay-replies') {
          const sessionId = payload.sessionId
          if (typeof sessionId !== 'string' || sessionId === '') throw new ApiError(400, 'INVALID_PARAMS', 'group-relay-replies needs sessionId.')
          if (!visibility.sessionIds.has(sessionId)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
        }
        const answer = await this.callRemote(principal, endpoint, payload)
        value = endpoint === 'notices'
          ? filterDsBotNotices(answer, visibility)
          : sanitizeDsBotValue(answer, visibility)
      }
      const data = { ok: true, endpoint, value }
      if (Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_RESPONSE_BYTES) {
        throw new ApiError(413, 'ds-bot/too-large', 'DS Bot response is too large.')
      }
      safeSend(send, { kind: 'ds-bot-result', data })
    } catch (error) {
      this.sendCallError(send, error)
    }
    return true
  }

  private async handleWrite(send: SendFrame, principal: Principal, frame: ClientFrame): Promise<true> {
    const endpoint = typeof frame.endpoint === 'string' ? frame.endpoint.trim() : ''
    if (endpoint === '') {
      safeSend(send, { kind: 'error', data: { code: 'INVALID_PARAMS', message: 'ds-bot-write needs an endpoint.' } })
      return true
    }
    const callId = typeof frame.callId === 'string' ? frame.callId.trim() : ''
    if (callId === '' || callId.length > MAX_CALL_ID_LENGTH) {
      safeSend(send, { kind: 'error', data: { code: 'INVALID_PARAMS', message: 'ds-bot-write needs callId (1-256 chars).' } })
      return true
    }
    const normalized = normalizeDsBotWrite(endpoint, frame.payload)
    if (!normalized.ok) {
      safeSend(send, { kind: 'error', data: { code: normalized.code, message: normalized.error } })
      return true
    }
    try {
      if (this.remote === undefined) throw new ApiError(503, UNAVAILABLE, UNAVAILABLE_MESSAGE)
      if (DS_BOT_WRITE_ALL_ROOTS_ENDPOINTS.has(endpoint) && !hasAllRoots(principal) && !this.autoGrantAllRoots) {
        throw new ApiError(403, 'FORBIDDEN_SCOPE', 'This DS Bot write needs access to all authorized paths.')
      }
      const rawState = await this.fetchState(principal, AbortSignal.timeout(CALL_TIMEOUT_MS))
      const visibility = await this.visibilityFor(principal, rawState)
      authorizeDsBotWrite(endpoint, normalized.payload, rawState, visibility)
      const key = `ds-bot-write:${principal.id}:${endpoint}:${callId}`
      const stored = this.idempotency?.read(principal.id, key)
      if (stored !== undefined && Date.now() - stored.createdAt <= WRITE_IDEMPOTENCY_TTL_MS && stored.status === 200) {
        const cached = isRecord(stored.body) ? stored.body : {}
        const cachedValue = isDsBotStateLike(cached.value)
          ? filterDsBotState(cached.value, visibility)
          : sanitizeDsBotValue(cached.value, visibility)
        this.sendWriteResult(send, { ...cached, value: cachedValue })
        return true
      }
      let inflight = this.inflightWrites.get(key)
      if (inflight === undefined) {
        inflight = this.performWrite(principal, endpoint, callId, normalized.payload, key, visibility)
        this.inflightWrites.set(key, inflight)
        void inflight.finally(() => {
          if (this.inflightWrites.get(key) === inflight) this.inflightWrites.delete(key)
        }).catch(() => undefined)
      }
      const body = await inflight
      this.sendWriteResult(send, body)
    } catch (error) {
      this.sendCallError(send, error)
    }
    return true
  }

  private async performWrite(
    principal: Principal,
    endpoint: string,
    callId: string,
    payload: Record<string, unknown>,
    key: string,
    priorVisibility: DsBotVisibility,
  ): Promise<WriteBody> {
    const upstreamPayload = endpoint === 'send' ? { ...payload, requestId: callId } : payload
    const value = await this.invokeRemote(endpoint, upstreamPayload, undefined, true)
    let visibility = priorVisibility
    try {
      const fresh = await this.fetchState(principal, AbortSignal.timeout(CALL_TIMEOUT_MS))
      visibility = await this.visibilityFor(principal, fresh)
    } catch {
      // 写已成功；刷新失败时退回写前可见性，避免让调用方误以为失败而重试。
    }
    const filtered = isDsBotStateLike(value)
      ? filterDsBotState(value, visibility)
      : sanitizeDsBotValue(value, visibility)
    const body: WriteBody = { ok: true, endpoint, callId, value: filtered }
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_RESPONSE_BYTES) {
      throw new ApiError(413, 'ds-bot/too-large', 'DS Bot response is too large.')
    }
    try {
      this.idempotency?.save(principal.id, key, 200, body)
    } catch {
      // 幂等表写失败不影响已经成功的上游写；调用方可用同一 callId 重试查询。
    }
    return body
  }

  private sendWriteResult(send: SendFrame, body: unknown): void {
    safeSend(send, { kind: 'ds-bot-write-result', data: body })
  }

  private sendCallError(send: SendFrame, error: unknown): void {
    if (error instanceof ApiError) {
      if (error.code === UNAVAILABLE) {
        safeSend(send, { kind: 'ds-bot-unavailable', data: { code: error.code, message: error.message } })
        return
      }
      if (error.code === 'FORBIDDEN_SCOPE') {
        safeSend(send, { kind: 'ds-bot-forbidden', data: { code: error.code, message: error.message } })
        return
      }
      safeSend(send, { kind: 'error', data: { code: error.code, message: error.message } })
      return
    }
    safeSend(send, { kind: 'error', data: { code: FAILED, message: FAILED_MESSAGE } })
  }

  private async callRemote(principal: Principal, endpoint: string, payload: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    void principal
    return await this.invokeRemote(endpoint, payload, signal, false)
  }

  private async invokeRemote(
    endpoint: string,
    payload: Record<string, unknown>,
    signal: AbortSignal | undefined,
    write: boolean,
  ): Promise<unknown> {
    if (this.remote === undefined) throw new ApiError(503, UNAVAILABLE, UNAVAILABLE_MESSAGE)
    let result: unknown
    const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS)
    const effective = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    try {
      result = await this.remote.invoke(SERVICE, 'call', { endpoint, payload }, effective)
    } catch {
      if (write) throw new ApiError(504, 'ds-bot/outcome-unknown', 'DS Bot write outcome is unknown; do not retry automatically.')
      throw new ApiError(502, FAILED, FAILED_MESSAGE)
    }
    if (!isRecord(result)) throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid response.')
    if (result.ok === true) return result.value
    if (result.ok === false) throw errorFromUpstream(result.error)
    throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid response.')
  }

  private async visibilityFor(principal: Principal, raw: Record<string, unknown>): Promise<DsBotVisibility> {
    // DS Bot 的 Bot / 群聊会话就是它的数据面：普通会话列表要隐藏它们，
    // 但 DS Bot 读写可见性必须仍按授权根判定，不能被隐藏集合一票否决。
    return await buildDsBotVisibility(principal, raw,
      (p, sessionId) => this.isSessionAuthorized(p, sessionId, { includeHidden: true }),
      (p, workspaceId) => this.isWorkspaceAuthorized(p, workspaceId))
  }

  private startFeed(key: unknown, principal: Principal, send: SendFrame): void {
    this.stopFeed(key)
    if (this.remote === undefined) {
      safeSend(send, { kind: 'ds-bot-feed-end', data: { reason: 'unavailable', code: UNAVAILABLE, message: UNAVAILABLE_MESSAGE } })
      return
    }
    const follow: FeedState = { abort: new AbortController() }
    this.clients.set(key, follow)
    void this.runFeed(key, principal, follow, send).catch(() => undefined)
  }

  private stopFeed(key: unknown): void {
    const state = this.clients.get(key)
    if (state === undefined) return
    this.clients.delete(key)
    state.abort.abort()
  }

  private stillCurrent(key: unknown, follow: FeedState): boolean {
    return this.clients.get(key) === follow && !follow.abort.signal.aborted
  }

  private async fetchState(principal: Principal, signal: AbortSignal): Promise<Record<string, unknown>> {
    const raw = await this.callRemote(principal, 'state', { avatars: 'ref' }, signal)
    if (!isRecord(raw)) throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid state.')
    this.sessions?.record(raw)
    return raw
  }

  private sendFeed(send: SendFrame, event: string, data: unknown): void {
    safeSend(send, { kind: 'ds-bot-feed', data: { event, data } })
  }

  private async runFeed(key: unknown, principal: Principal, follow: FeedState, send: SendFrame): Promise<void> {
    try {
      let state = await this.fetchState(principal, follow.abort.signal)
      let visibility = await this.visibilityFor(principal, state)
      let lastRevision = state.revision
      if (!this.stillCurrent(key, follow)) return
      const stream = await this.remote!.stream(SERVICE, 'feed', {}, follow.abort.signal)
      for await (const value of stream) {
        if (!this.stillCurrent(key, follow)) break
        if (!isRecord(value) || typeof value.event !== 'string') {
          this.stopFeed(key)
          safeSend(send, { kind: 'ds-bot-feed-end', data: { reason: 'invalid-response' } })
          return
        }
        const event = value.event
        const data = value.data
        if (event === 'live') {
          state = await this.fetchState(principal, follow.abort.signal)
          visibility = await this.visibilityFor(principal, state)
          lastRevision = state.revision
          this.sendFeed(send, 'live', filterDsBotLive(state, visibility))
          continue
        }
        if (event === 'revision') {
          state = await this.fetchState(principal, follow.abort.signal)
          visibility = await this.visibilityFor(principal, state)
          lastRevision = state.revision
        } else if (event === 'hello' && isRecord(data) && data.revision !== undefined && data.revision !== lastRevision) {
          state = await this.fetchState(principal, follow.abort.signal)
          visibility = await this.visibilityFor(principal, state)
          lastRevision = state.revision
        }
        const filtered = filterDsBotFeedEvent(event, data, visibility)
        if (filtered === undefined) continue
        if (Buffer.byteLength(JSON.stringify(filtered), 'utf8') > MAX_RESPONSE_BYTES) {
          this.stopFeed(key)
          safeSend(send, { kind: 'ds-bot-feed-end', data: { reason: 'too-large', code: 'ds-bot/too-large', message: 'DS Bot feed event is too large.' } })
          return
        }
        this.sendFeed(send, event, filtered)
      }
      if (this.stillCurrent(key, follow)) safeSend(send, { kind: 'ds-bot-feed-end', data: { reason: 'closed' } })
    } catch (error) {
      if (!this.stillCurrent(key, follow)) return
      const code = error instanceof ApiError ? error.code : FAILED
      const message = error instanceof ApiError ? error.message : FAILED_MESSAGE
      const reason = code === UNAVAILABLE ? 'unavailable' : code === INVALID_RESPONSE ? 'invalid-response' : 'failed'
      safeSend(send, { kind: 'ds-bot-feed-end', data: { reason, code, message } })
    } finally {
      if (this.clients.get(key) === follow) this.clients.delete(key)
    }
  }
}

function isDsBotStateLike(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Array.isArray(value.bots) && Array.isArray(value.rooms)
}

/** 连接可能已死：发送失败不打断处理流程（且不让异常冒到 runFeed 外面）。 */
function safeSend(send: SendFrame, frame: Parameters<SendFrame>[0]): void {
  try {
    send(frame)
  } catch {
    // 连接已关闭：由 closeClient 收掉。
  }
}

/**
 * `ds-bot-v1` 能力探测。
 *
 * 不能在 apply 期把「当时没探到」缓存成永久 false：DS Bot 可能晚于桥注册
 * `dsBot` Remote（与 `kernelCatalog` 同一个教训）。这里只存最近一次结果，
 * 周期重探（每 15s + 首次 apply 立即探一次），失败即置 false。
 */
export class DsBotProbe {
  private availableValue = false
  private inflight: { promise: Promise<boolean>; abort: AbortController } | undefined
  private stopped = false

  constructor(
    private readonly getRemote: () => HostRemoteHandle | undefined,
    private readonly intervalMs = 15_000,
    private readonly onAvailability?: (available: boolean) => void,
  ) {}

  get available(): boolean {
    return this.availableValue
  }

  async refresh(): Promise<boolean> {
    if (this.inflight !== undefined) return this.inflight.promise
    const remote = this.getRemote()
    if (remote === undefined) {
      this.availableValue = false
      return false
    }
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS)
    timer.unref?.()
    const promise = (async () => {
      try {
        const result = await remote.invoke(SERVICE, 'call', { endpoint: 'hello', payload: {} }, abort.signal)
        this.availableValue = isRecord(result)
          && result.ok === true
          && isRecord(result.value)
          && (result.value.api === 1 || result.value.apiMin === 1)
        try {
          this.onAvailability?.(this.availableValue)
        } catch {
          // 回调失败不改变探测结论。
        }
      } catch {
        this.availableValue = false
        try {
          this.onAvailability?.(false)
        } catch {
          // 同上。
        }
      } finally {
        clearTimeout(timer)
        if (this.inflight?.abort === abort) this.inflight = undefined
      }
      return this.availableValue
    })()
    this.inflight = { promise, abort }
    return promise
  }

  stop(): void {
    this.stopped = true
    this.inflight?.abort.abort()
  }

  start(): () => void {
    this.stopped = false
    void this.refresh()
    const timer = setInterval(() => {
      if (!this.stopped) void this.refresh()
    }, this.intervalMs)
    timer.unref?.()
    return () => {
      clearInterval(timer)
      this.stop()
    }
  }
}
