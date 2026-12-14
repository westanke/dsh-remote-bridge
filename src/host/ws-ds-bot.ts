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
import type { ClientFrame, SendFrame } from './ws-protocol.ts'
import {
  filterDsBotFeedEvent,
  filterDsBotLive,
  filterDsBotNotices,
  filterDsBotState,
  isRecord,
  normalizeDsBotCall,
  sanitizeDsBotValue,
  stringsOf,
  type DsBotVisibility,
} from './ds-bot-filter.ts'

const DS_BOT_TYPES = new Set<string>([
  'ds-bot-call',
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
const MAX_SESSION_ID_LENGTH = 2048
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const CALL_TIMEOUT_MS = 30_000
const PROBE_TIMEOUT_MS = 5_000

interface FeedState {
  abort: AbortController
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function errorFromUpstream(error: unknown): ApiError {
  if (isRecord(error) && typeof error.code === 'string') {
    if (error.code === 'bot/not-found') return new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
    if (error.code === 'bot/refused' || error.code === 'bot/read-only' || error.code === 'bot/invalid') {
      return new ApiError(403, 'ds-bot/refused', 'DS Bot refused the request.')
    }
  }
  return new ApiError(502, FAILED, FAILED_MESSAGE)
}

/**
 * DS Bot 只读处理器。
 *
 * 跨连接共享 `HostRemoteHandle`；订阅状态**按连接隔离**（每条连接一条 feed 流）。
 */
export class DsBotHandler {
  private readonly clients = new Map<unknown, FeedState>()

  constructor(
    private remote: HostRemoteHandle | undefined,
    private readonly sendFrameFor: (key: unknown) => SendFrame,
    private readonly isSessionAuthorized: (principal: Principal, sessionId: string) => Promise<boolean>,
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
    if (!principal.scopes.has('chat.read')) {
      if (frame.type === 'ds-bot-call') {
        safeSend(send, { kind: 'ds-bot-forbidden', data: { code: 'FORBIDDEN_SCOPE', message: 'DS Bot access needs chat.read scope.' } })
      } else {
        safeSend(send, { kind: 'ds-bot-feed-end', data: { reason: 'forbidden', code: 'FORBIDDEN_SCOPE', message: 'DS Bot access needs chat.read scope.' } })
      }
      return true
    }

    if (frame.type === 'ds-bot-call') return await this.handleCall(send, principal, frame)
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
        const visibility = await this.buildVisibility(principal, raw)
        value = filterDsBotState(raw, visibility)
      } else {
        const rawState = await this.callRemote(principal, 'state', { avatars: 'ref' })
        if (!isRecord(rawState)) throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid state.')
        const visibility = await this.buildVisibility(principal, rawState)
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
    if (!principal.scopes.has('chat.read')) throw new ApiError(403, 'FORBIDDEN_SCOPE', 'DS Bot access needs chat.read scope.')
    if (this.remote === undefined) throw new ApiError(503, UNAVAILABLE, UNAVAILABLE_MESSAGE)
    let result: unknown
    const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS)
    const effective = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    try {
      result = await this.remote.invoke(SERVICE, 'call', { endpoint, payload }, effective)
    } catch {
      throw new ApiError(502, FAILED, FAILED_MESSAGE)
    }
    if (!isRecord(result)) throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid response.')
    if (result.ok === true) return result.value
    if (result.ok === false) throw errorFromUpstream(result.error)
    throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned an invalid response.')
  }

  private async authorized(principal: Principal, sessionId: string, cache: Map<string, boolean>): Promise<boolean> {
    const id = sessionId.trim()
    if (id === '' || id.length > MAX_SESSION_ID_LENGTH) return false
    const cached = cache.get(id)
    if (cached !== undefined) return cached
    const ok = await this.isSessionAuthorized(principal, id)
    cache.set(id, ok)
    return ok
  }

  /** 按 state 里的实体归属与设备授权构造可见性快照。 */
  private async buildVisibility(principal: Principal, raw: Record<string, unknown>): Promise<DsBotVisibility> {
    const bots = Array.isArray(raw.bots) ? raw.bots.filter(isRecord) : []
    const rooms = Array.isArray(raw.rooms) ? raw.rooms.filter(isRecord) : []
    const agents = Array.isArray(raw.agents) ? raw.agents.filter(isRecord) : []
    const candidates = new Set<string>()
    const add = (value: unknown): void => { if (typeof value === 'string' && value.trim() !== '') candidates.add(value.trim()) }
    for (const bot of bots) {
      add(bot.sessionId)
      for (const id of stringsOf(bot.parts)) add(id)
      for (const id of stringsOf(bot.cleanParts)) add(id)
    }
    for (const room of rooms) {
      add(room.sessionId)
      for (const key of ['parts', 'ownParts', 'cleanParts']) for (const id of stringsOf(room[key])) add(id)
      if (isRecord(room.memberSessions)) for (const id of Object.values(room.memberSessions)) add(id)
    }
    for (const agent of agents) add(agent.sessionId)
    for (const key of ['questions', 'views', 'resolvedViews', 'closedCards', 'exchangeTurns']) {
      if (isRecord(raw[key])) for (const id of Object.keys(raw[key] as Record<string, unknown>)) add(id)
    }
    if (isRecord(raw.work)) {
      for (const key of ['agents', 'turns', 'steered']) {
        const map = (raw.work as Record<string, unknown>)[key]
        if (isRecord(map)) for (const id of Object.keys(map)) add(id)
      }
      const approvals = (raw.work as Record<string, unknown>).approvals
      if (Array.isArray(approvals)) {
        for (const approval of approvals) {
          if (!isRecord(approval)) continue
          add(approval.sessionId)
          add(approval.botId)
          add(approval.roomId)
        }
      }
    }
    if (candidates.size > 4096) throw new ApiError(502, INVALID_RESPONSE, 'DS Bot returned too many sessions.')
    const cache = new Map<string, boolean>()
    for (const id of candidates) await this.authorized(principal, id, cache)
    const allowed = (id: string): boolean => cache.get(id.trim()) === true
    const allAllowed = (ids: string[]): boolean => ids.every(allowed)
    const visibility: DsBotVisibility = { botIds: new Set(), roomIds: new Set(), sessionIds: new Set() }
    for (const bot of bots) {
      const id = nonEmptyString(bot.id)
      const sessionId = nonEmptyString(bot.sessionId)
      if (id === undefined || sessionId === undefined || !allowed(sessionId)) continue
      const sessions = [sessionId, ...stringsOf(bot.parts), ...stringsOf(bot.cleanParts)]
      if (!allAllowed(sessions)) continue
      visibility.botIds.add(id)
      for (const session of sessions) visibility.sessionIds.add(session)
    }
    for (const room of rooms) {
      const id = nonEmptyString(room.id)
      const sessionId = nonEmptyString(room.sessionId)
      if (id === undefined || sessionId === undefined || !allowed(sessionId)) continue
      const memberSessions = isRecord(room.memberSessions) ? Object.values(room.memberSessions) : []
      if (!memberSessions.every(value => typeof value === 'string')) continue
      const sessions = [
        sessionId,
        ...stringsOf(room.parts),
        ...stringsOf(room.ownParts),
        ...stringsOf(room.cleanParts),
        ...memberSessions.map(value => String(value)),
      ]
      if (!allAllowed(sessions)) continue
      visibility.roomIds.add(id)
      for (const session of sessions) visibility.sessionIds.add(session)
    }
    for (const agent of agents) {
      const sessionId = nonEmptyString(agent.sessionId)
      if (sessionId !== undefined && allowed(sessionId)) visibility.sessionIds.add(sessionId)
    }
    for (const id of candidates) if (allowed(id)) visibility.sessionIds.add(id)
    return visibility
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
    return raw
  }

  private sendFeed(send: SendFrame, event: string, data: unknown): void {
    safeSend(send, { kind: 'ds-bot-feed', data: { event, data } })
  }

  private async runFeed(key: unknown, principal: Principal, follow: FeedState, send: SendFrame): Promise<void> {
    try {
      let state = await this.fetchState(principal, follow.abort.signal)
      let visibility = await this.buildVisibility(principal, state)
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
          visibility = await this.buildVisibility(principal, state)
          lastRevision = state.revision
          this.sendFeed(send, 'live', filterDsBotLive(state, visibility))
          continue
        }
        if (event === 'revision') {
          state = await this.fetchState(principal, follow.abort.signal)
          visibility = await this.buildVisibility(principal, state)
          lastRevision = state.revision
        } else if (event === 'hello' && isRecord(data) && data.revision !== undefined && data.revision !== lastRevision) {
          state = await this.fetchState(principal, follow.abort.signal)
          visibility = await this.buildVisibility(principal, state)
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
      } catch {
        this.availableValue = false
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
