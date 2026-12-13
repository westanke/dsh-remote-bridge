/**
 * 会话已读/未读 WS 处理器（/ws/mobile，能力位 `session-read-v1`，issue IL2FG6）。
 *
 * 数据源是内核可选服务 `sessionStatus`（`@deepseek-ai/dsh-client-ui-session-status`，
 * DSH 0.3.0-rc.1 起提供，**不在** `cordis.patch.yml` 的 inject 里 —— 按可选服务纪律
 * 在调用点判缺席）。两个端点：
 *
 * - `sessionStatus/follow(signal)`：**流**。每条连接先收一条
 *   `{type:'baseline', items:[SessionReadState…]}`，之后是 `{type:'changed', state}`。
 * - `sessionStatus/mark(sessionId, {type:'unread'} | {type:'read'|'acknowledge', throughTurn})`。
 *
 * 记录形状 `SessionReadState = {sessionId, completedTurn, failed, readTurn, manualUnread}`，
 * 存在**宿主内存 Map**（重启即丢）。桥**原样透传**内核形状，不重命名字段 ——
 * 第三套叫法只会让客户端在桥与内核文档之间来回对照。
 *
 * 与既有 `host/session-status`（`frame-hub.ts` 自己的 running 投影）是两件事：
 * 那条说「这个会话此刻在不在跑」，本处理器说「这一轮读没读、失没失败」。
 *
 * 生命周期：subscribe 是连接级状态（per-connection `AbortController`），
 * 断开连接 / 再次 subscribe / unsubscribe 都会 abort 掉上一条流。
 */
import type { Principal } from '../shared/contracts.ts'
import { ApiError } from './errors.ts'
import type { HostRemoteHandle } from './ws-host-services.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'

/** 本处理器接管的客户端帧类型。 */
const SESSION_READ_TYPES = new Set<string>([
  'session-read-subscribe',
  'session-read-unsubscribe',
  'session-read-mark',
])

/** 服务缺席时给客户端的码（客户端按它隐藏未读入口）。 */
const UNAVAILABLE = 'session-read/unavailable'

/** 内核服务名（`service: 'sessionStatus'`，typert.host.js 的声明）。 */
const SERVICE = 'sessionStatus'

/** 读位标记的三种形态，与内核 `sessionStatus/mark` 的入参一一对应。 */
interface ReadMark {
  type: 'unread' | 'read' | 'acknowledge'
  throughTurn?: number
}

/** 一条阅读记录（内核 `SessionReadState`，字段名逐字一致）。 */
interface SessionReadState {
  sessionId: string
  completedTurn: number
  failed: boolean
  readTurn: number
  manualUnread: boolean
}

/** 单条连接的跟随状态。 */
interface FollowState {
  abort: AbortController
}

function failure(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

/** 内核返回的流元素形状校验；不合规就整体判为不可用，而不是把脏数据透给客户端。 */
function asReadFrame(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const frame = value as { type?: unknown }
  if (frame.type === 'baseline') {
    const items = (value as { items?: unknown }).items
    return Array.isArray(items) ? { type: 'baseline', items } : undefined
  }
  if (frame.type === 'changed') {
    const state = (value as { state?: unknown }).state
    return typeof state === 'object' && state !== null ? { type: 'changed', state } : undefined
  }
  return undefined
}

/** 校验并归一 mark 入参。白名单式解析 —— 多余字段不转发。 */
function parseMark(value: unknown): ReadMark | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const mark = value as { type?: unknown; throughTurn?: unknown }
  if (mark.type === 'unread') return { type: 'unread' }
  if (mark.type === 'read' || mark.type === 'acknowledge') {
    if (typeof mark.throughTurn !== 'number' || !Number.isFinite(mark.throughTurn) || mark.throughTurn < 0) {
      return undefined
    }
    return { type: mark.type, throughTurn: mark.throughTurn }
  }
  return undefined
}

/**
 * 会话已读/未读处理器。
 *
 * 跨连接共享同一个内核 Remote 句柄（`HostRemoteHandle`），但跟随状态**按连接隔离**：
 * 两个客户端各自 subscribe 会各自收到一份 baseline + changed。
 */
export class SessionReadHandler {
  private readonly clients = new Map<unknown, FollowState>()

  constructor(
    private remote: HostRemoteHandle | undefined,
    private readonly sendFrameFor: (key: unknown) => SendFrame,
  ) {}

  /**
   * 内核远程服务晚于本管理器注入时更新句柄（`index.ts` apply 期 setter 注入）。
   * 已在跑的跟随流仍用旧句柄跑完，下次 subscribe 取新句柄。
   */
  setRemote(remote: HostRemoteHandle | undefined): void {
    this.remote = remote
  }

  /** 连接关闭：中止该连接的跟随流。 */
  closeClient(key: unknown): void {
    const state = this.clients.get(key)
    if (state === undefined) return
    state.abort.abort()
    this.clients.delete(key)
  }

  /** 处理会话已读相关帧。返回 true 表示已处理（分发链停止）。 */
  async handle(key: unknown, principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!SESSION_READ_TYPES.has(frame.type)) return false
    // 帧级 scope：读面要 chat.read，写读位要 chat.write。
    const needed = frame.type === 'session-read-mark' ? 'chat.write' : 'chat.read'
    if (!principal.scopes.has(needed)) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', `${frame.type} needs ${needed} scope.`)
    }

    const send = this.sendFrameFor(key)

    if (frame.type === 'session-read-subscribe') {
      this.stopFollow(key)
      const follow: FollowState = { abort: new AbortController() }
      this.clients.set(key, follow)
      if (this.remote === undefined) {
        // 服务缺席时**也**要把订阅确认发出去，然后补一条 end —— 客户端据此知道
        // 「桥支持这面、但本机内核没有这个服务」，而不是干等一条永不出现的流。
        send({ kind: 'session-read-end', data: { reason: 'unavailable', message: UNAVAILABLE_MESSAGE } })
        return true
      }
      void this.runFollow(key, follow, send)
      return true
    }

    if (frame.type === 'session-read-unsubscribe') {
      this.stopFollow(key)
      return true
    }

    // session-read-mark
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId.trim() : ''
    if (sessionId === '') {
      send({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-read-mark needs sessionId.' } })
      return true
    }
    const mark = parseMark(frame.mark)
    if (mark === undefined) {
      send({
        kind: 'error',
        data: {
          code: 'INVALID_PARAMS',
          message: 'session-read-mark needs mark of {type:"unread"} or {type:"read"|"acknowledge", throughTurn:<number>=0>}.',
        },
      })
      return true
    }
    if (this.remote === undefined) {
      send({ kind: 'error', data: { code: UNAVAILABLE, message: UNAVAILABLE_MESSAGE } })
      return true
    }
    try {
      await this.remote.invoke(SERVICE, 'mark', { sessionId, mark })
      send({ kind: 'session-read-marked', data: { sessionId, mark } })
    } catch (error) {
      send({ kind: 'error', data: this.errorBody(error, UNAVAILABLE_MESSAGE) })
    }
    return true
  }

  private async runFollow(key: unknown, follow: FollowState, send: SendFrame): Promise<void> {
    try {
      const stream = await this.remote!.stream(SERVICE, 'follow', {}, follow.abort.signal)
      for await (const value of stream) {
        if (follow.abort.signal.aborted) break
        const readFrame = asReadFrame(value)
        if (readFrame === undefined) {
          // 形状不对：宁可断流让客户端重订阅，也不要把半截数据当成权威。
          send({ kind: 'session-read-end', data: { reason: 'invalid-response' } })
          return
        }
        send({ kind: 'session-read', data: readFrame })
      }
      // 循环自然结束 = 上游把流关了（宿主重启 / 服务关闭）。告诉客户端该重订阅。
      if (!follow.abort.signal.aborted) {
        send({ kind: 'session-read-end', data: { reason: 'closed' } })
      }
    } catch (error) {
      if (follow.abort.signal.aborted) return
      send({ kind: 'session-read-end', data: { reason: 'failed', ...this.errorBody(error, UNAVAILABLE_MESSAGE) } })
    } finally {
      if (this.clients.get(key) === follow) this.clients.delete(key)
    }
  }

  private stopFollow(key: unknown): void {
    const state = this.clients.get(key)
    if (state === undefined) return
    state.abort.abort()
    this.clients.delete(key)
  }

  private errorBody(error: unknown, fallbackMessage: string): { code: string; message: string } {
    const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : UNAVAILABLE
    const message = typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message
      : fallbackMessage
    return { code, message }
  }
}

/** 服务缺席时的统一说明（真话：要升级 DSH，不是桥不支持）。 */
const UNAVAILABLE_MESSAGE = 'This Host has no sessionStatus service (DSH 0.3.0-rc.1 or newer provides it); read state is unavailable.'
