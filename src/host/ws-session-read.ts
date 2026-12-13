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
 * ## 为什么每条记录都要过会话授权（这是本文件的第二个执法点）
 *
 * `follow` 的远程句柄是以 **owner** 身份建的（`ws-host-services.ts` 的
 * `principal:{kind:'owner'}`），内核**不会**按设备过滤 —— 它把所有会话的读位一起推过来。
 * 而本仓所有会话面都按 `principal.rootIds` 判可见性（`chat/access.ts:37` 的
 * `isSessionAuthorized`，事件/任务/审批/文件面都在用）。这里漏判就是**越权读**：
 * 只授权 root-A 的设备会看到 root-B 下会话的「读没读、失没失败」，还能改它们的读位。
 *
 * 所以在 baseline 上逐条过滤、changed 上单条丢弃、mark 上先判再调。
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

/** 上游调用失败时的码（区别于「服务不存在」）。 */
const FAILED = 'session-read/failed'

/** 服务缺席时的统一说明（真话：要升级 DSH，不是桥不支持）。 */
const UNAVAILABLE_MESSAGE = 'This Host has no sessionStatus service (DSH 0.3.0-rc.1 or newer provides it); read state is unavailable.'

/** 上游失败时的统一说明（**不透上游 message**：那里可能带宿主绝对路径）。 */
const FAILED_MESSAGE = 'The kernel sessionStatus call failed.'

/** 内核服务名（`service: 'sessionStatus'`，typert.host.js 的声明）。 */
const SERVICE = 'sessionStatus'

/** `sessionId` 上限，与 API.md 的 `≤2048` 一致（同 `ws-workspace-changes.ts` 的口径）。 */
const SESSION_ID_MAX = 2048

/** 读位标记的三种形态，与内核 `sessionStatus/mark` 的入参一一对应。 */
interface ReadMark {
  type: 'unread' | 'read' | 'acknowledge'
  throughTurn?: number
}

/** 单条连接的跟随状态。 */
interface FollowState {
  abort: AbortController
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 逐字段校验一条 `SessionReadState`；任一处不合规就回 undefined。
 *
 * 为什么要逐字段而不是只看「是个对象」：这些值直接进客户端的状态机
 * （`completedTurn`/`readTurn` 比大小、`failed` 决定提醒），半截数据比没有更糟。
 */
function asReadState(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.sessionId !== 'string' || value.sessionId === '') return undefined
  if (typeof value.completedTurn !== 'number' || !Number.isInteger(value.completedTurn)) return undefined
  if (typeof value.readTurn !== 'number' || !Number.isInteger(value.readTurn)) return undefined
  if (typeof value.failed !== 'boolean') return undefined
  if (typeof value.manualUnread !== 'boolean') return undefined
  return {
    sessionId: value.sessionId,
    completedTurn: value.completedTurn,
    failed: value.failed,
    readTurn: value.readTurn,
    manualUnread: value.manualUnread,
  }
}

/** 内核返回的流元素形状校验；不合规就整体判为不可用，而不是把脏数据透给客户端。 */
function asReadFrame(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  if (value.type === 'baseline') {
    if (!Array.isArray(value.items)) return undefined
    const items: Record<string, unknown>[] = []
    for (const raw of value.items) {
      const state = asReadState(raw)
      if (state === undefined) return undefined
      items.push(state)
    }
    return { type: 'baseline', items }
  }
  if (value.type === 'changed') {
    const state = asReadState(value.state)
    return state === undefined ? undefined : { type: 'changed', state }
  }
  return undefined
}

/** 校验并归一 mark 入参。白名单式解析 —— 多余字段不转发。 */
function parseMark(value: unknown): ReadMark | undefined {
  if (!isRecord(value)) return undefined
  if (value.type === 'unread') return { type: 'unread' }
  if (value.type === 'read' || value.type === 'acknowledge') {
    const turn = value.throughTurn
    if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 0) return undefined
    return { type: value.type, throughTurn: turn }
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
    private readonly isSessionAuthorized: (principal: Principal, sessionId: string) => Promise<boolean>,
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
      if (this.remote === undefined) {
        // 服务缺席时**也**要把流结束发出去 —— 客户端据此知道「桥支持这面、但本机内核
        // 没有这个服务」，而不是干等一条永不出现的流。不登记 follow 状态（没有流可管）。
        safeSend(send, { kind: 'session-read-end', data: { reason: 'unavailable', message: UNAVAILABLE_MESSAGE } })
        return true
      }
      const follow: FollowState = { abort: new AbortController() }
      this.clients.set(key, follow)
      // 拒绝处理器必须挂上：`runFollow` 内部的 send 可能因连接已死再抛，
      // 不接住就是一个 unhandledRejection（见 PITFALLS「晚挂拒绝处理器」）。
      void this.runFollow(key, principal, follow, send).catch(() => undefined)
      return true
    }

    if (frame.type === 'session-read-unsubscribe') {
      this.stopFollow(key)
      return true
    }

    // session-read-mark
    const rawId = typeof frame.sessionId === 'string' ? frame.sessionId.trim() : ''
    if (rawId === '') {
      safeSend(send, { kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-read-mark needs sessionId.' } })
      return true
    }
    if (rawId.length > SESSION_ID_MAX) {
      safeSend(send, {
        kind: 'error',
        data: { code: 'INVALID_PARAMS', message: `sessionId must be at most ${SESSION_ID_MAX} characters.` },
      })
      return true
    }
    const mark = parseMark(frame.mark)
    if (mark === undefined) {
      safeSend(send, {
        kind: 'error',
        data: {
          code: 'INVALID_PARAMS',
          message: 'session-read-mark needs mark of {type:"unread"} or {type:"read"|"acknowledge", throughTurn:<integer>=0>}.',
        },
      })
      return true
    }
    if (this.remote === undefined) {
      safeSend(send, { kind: 'error', data: { code: UNAVAILABLE, message: UNAVAILABLE_MESSAGE } })
      return true
    }
    if (!(await this.isSessionAuthorized(principal, rawId))) {
      safeSend(send, {
        kind: 'error',
        data: { code: 'SESSION_FORBIDDEN', message: 'Session is outside authorized roots.' },
      })
      return true
    }
    try {
      // 参数名必须是内核形参名：`@Remote async mark(sessionId, action: SessionReadAction)`。
      // 传 `{mark: …}` 会让内核按缺参拒绝，而 reject 只回一句 `session-read/failed`，
      // 真机上表现为「打开会话后未读清不掉、重启 App 又全变未读」——2026-12-13 真机验收踩到。
      await this.remote.invoke(SERVICE, 'mark', { sessionId: rawId, action: mark })
      // 回给客户端的帧仍叫 `mark`：那是桥自己的 wire 形状，不必跟着内核改名。
      safeSend(send, { kind: 'session-read-marked', data: { sessionId: rawId, mark } })
    } catch (error) {
      safeSend(send, { kind: 'error', data: this.errorBody(error, FAILED_MESSAGE) })
    }
    return true
  }

  private async runFollow(key: unknown, principal: Principal, follow: FollowState, send: SendFrame): Promise<void> {
    try {
      const stream = await this.remote!.stream(SERVICE, 'follow', {}, follow.abort.signal)
      for await (const value of stream) {
        if (follow.abort.signal.aborted) break
        const readFrame = asReadFrame(value)
        if (readFrame === undefined) {
          // 形状不对：宁可断流让客户端重订阅，也不要把半截数据当成权威。
          // 显式 abort：不能只靠 for-await 的 `return()`（上游不实现就没有取消）。
          follow.abort.abort()
          safeSend(send, { kind: 'session-read-end', data: { reason: 'invalid-response' } })
          return
        }
        // 会话授权是**逐条**判的：follow 走 owner 身份，内核不做设备过滤（见文件头）。
        const visible = await this.filterFrame(principal, readFrame)
        if (follow.abort.signal.aborted) break
        if (visible === undefined) continue
        safeSend(send, { kind: 'session-read', data: visible })
      }
      // 循环自然结束 = 上游把流关了（宿主重启 / 服务关闭）。告诉客户端该重订阅。
      if (!follow.abort.signal.aborted) {
        safeSend(send, { kind: 'session-read-end', data: { reason: 'closed' } })
      }
    } catch {
      // **不透上游错误原文**（可能带宿主绝对路径），见 AGENTS.md §4。
      if (follow.abort.signal.aborted) return
      safeSend(send, { kind: 'session-read-end', data: { reason: 'failed', code: FAILED, message: FAILED_MESSAGE } })
    } finally {
      if (this.clients.get(key) === follow) this.clients.delete(key)
    }
  }

  /**
   * 按会话可见性过滤一帧。
   *
   * baseline：逐条判，全不可见就回 `{type:'baseline', items:[]}` —— **不能返回 undefined**
   * （那会让客户端一直停在「还没收到基线」的状态）。
   * changed：不可见就整个丢掉。
   */
  private async filterFrame(
    principal: Principal,
    readFrame: Record<string, unknown>,
  ): Promise<Record<string, unknown> | undefined> {
    if (readFrame.type === 'baseline') {
      const items = readFrame.items as Record<string, unknown>[]
      const kept: Record<string, unknown>[] = []
      for (const item of items) {
        if (await this.isSessionAuthorized(principal, item.sessionId as string)) kept.push(item)
      }
      return { type: 'baseline', items: kept }
    }
    const state = readFrame.state as Record<string, unknown>
    return (await this.isSessionAuthorized(principal, state.sessionId as string)) ? readFrame : undefined
  }

  private stopFollow(key: unknown): void {
    const state = this.clients.get(key)
    if (state === undefined) return
    state.abort.abort()
    this.clients.delete(key)
  }

  /**
   * 只透**桥自己的** ApiError code；其它异常一律归到 `session-read/failed`。
   *
   * 为什么不透任意 `error.code`：内核/Node 的上游异常带的是 `ENOENT`/`EACCES` 这类
   * 实现细节，配合 message 就能拼出宿主文件结构。code 与 message 必须同源可信，
   * 不能一个透一个不透（见 AGENTS.md §4「系统错误不回显绝对路径」）。
   */
  private errorBody(error: unknown, fallbackMessage: string): { code: string; message: string } {
    if (error instanceof ApiError) return { code: error.code, message: fallbackMessage }
    return { code: FAILED, message: fallbackMessage }
  }
}

/** 连接可能已死：发送失败不打断处理流程（且不让异常冒到 runFollow 外面）。 */
function safeSend(send: SendFrame, frame: Parameters<SendFrame>[0]): void {
  try {
    send(frame)
  } catch {
    // 连接已关闭 / 未认证：这条流会被 closeClient 收掉，这里无事可做。
  }
}
