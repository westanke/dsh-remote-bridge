/**
 * 移动端网关 WS 事件桥（/ws/mobile）。
 *
 * 这是「WS 优选」相对 REST 长轮询的灵魂：订阅进程内事件总线，把经过授权过滤的
 * bridge 事件 `{id,type,time,data}` 以 `{kind:'event', event}` 主动推给每条
 * 已鉴权的移动连接。授权语义与 server.ts 的 `eventAllowed` 完全一致：
 *
 * - `file.*` 需 `files.read`，`chat.*` 需 `chat.read`；
 * - 事件带 rootId 时必须命中该设备授权根；
 * - 事件带 sessionId 时交给 chat.isSessionAuthorized 判定；
 * - 都不带时只有 admin 可见。
 *
 * 慢判定（会话授权可能触发内核 RPC）只影响这一条连接的入队，不阻塞总线分发，
 * 与 /api/v1/events 的 per-connection drain 模型保持一致。
 */
import type { Principal } from '../shared/contracts.ts'
import type { WorkspaceEvent } from '../shared/contracts.ts'
import { allowAllPathsFor } from './all-paths.ts'
import type { WorkspaceEventBus } from './event-bus.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import { channelAcceptsEvent, type MobileChannel } from './mobile-channel.ts'
import { BinarySequence, encodeBinaryDelta } from './binary-framing.ts'

/** 判断一条事件是否允许推给某个主体。 */
export type EventAuthorizer = (principal: Principal, event: WorkspaceEvent) => Promise<boolean>

/**
 * 事件订阅过滤谓词（subscribe 帧）。
 *
 * subscribe 的语义是「不订阅 = 接收所有已授权会话；订阅某 sessionId
 * 后只收该会话事件」，是一条连接级的白名单（缺省放行全部）。返回 true 表示这条事件
 * 属于该连接当前的订阅集合，应当推送。
 */
export type EventFilter = (event: WorkspaceEvent) => boolean

/**
 * 上游 `subscribe` 语义：缺省（未订阅）放行所有已授权事件；一旦订阅了至少一个
 * sessionId，就只放行这些会话的事件。事件没有 sessionId（如纯 file.* 基线/全局帧）
 * 时按 rootId 关联——subscribe 不指定 rootId，所以无会话事件一律放行，避免
 * 订阅某会话后把文件基线/连接帧也挡掉（那属于会话白名单之外的全局通道）。
 */
export function makeSessionFilter(subscribed: ReadonlySet<string> | undefined): EventFilter {
  if (subscribed === undefined || subscribed.size === 0) return () => true
  return (event) => {
    const data = event.data ?? {}
    const sessionId = typeof data.sessionId === 'string' ? data.sessionId : undefined
    if (sessionId === undefined) return true
    return subscribed.has(sessionId)
  }
}

/** 与 server.ts eventAllowed 同语义的默认授权器。 */
export function makeEventAuthorizer(chat: DshChatAdapter): EventAuthorizer {
  return async (principal, event) => {
    if (event.type.startsWith('file.') && !principal.scopes.has('files.read')) return false
    if (event.type.startsWith('chat.') && !principal.scopes.has('chat.read')) return false
    const data = event.data ?? {}
    const rootId = typeof data.rootId === 'string' ? data.rootId : undefined
    if (rootId !== undefined && principal.rootIds !== 'all' && !allowAllPathsFor(principal) && !principal.rootIds.has(rootId)) return false
    const sessionId = typeof data.sessionId === 'string' ? data.sessionId : undefined
    if (sessionId !== undefined) return chat.isSessionAuthorized(principal, sessionId)
    return rootId !== undefined || principal.kind === 'admin'
  }
}

/**
 * 事件桥：持有订阅，按连接主体做授权过滤后投递。
 *
 * 每条连接额外挂一条订阅过滤谓词（subscribe 帧的会话白名单，缺省放行全部）。
 * 泛型连接对象由 ws-handler 提供（这里不依赖 ws 类型），投递回调负责入队/背压。
 */
export class MobileEventBridge<TConn> {
  private readonly unsubscribe: () => void
  /**
   * 每条连接存的是**实时主体 getter**，不是建连快照。
   *
   * 设备在线降权（scope/rootIds/allowAllPaths 变更）只更新连接的 state.principal，
   * 不重连。若这里存快照，降权后事件面仍用旧授权把已收回的会话事件推给该设备，
   * 与 REST/帧面形成「一严一松」（见 PITFALLS「隧道让回环判据失效」同类的双判据问题）。
   */
  private readonly conns = new Map<TConn, () => Principal>()
  private readonly filters = new Map<TConn, EventFilter>()
  /** 每条连接声明的通道（分信道）：事件按通道分流，见 mobile-channel.ts。 */
  private readonly channels = new Map<TConn, MobileChannel>()
  /** 二进制增量的序号发号器（进程级单调，客户端用它对序）。 */
  private readonly binarySequence = new BinarySequence()

  /**
   * 二进制投递回调（2026-12-03）。
   *
   * 消息增量走二进制帧时用它投递裸字节；文本事件照旧走 `deliver`。
   * 两条路径同时存在：**老客户端只收文本**，新客户端可以两种都收。
   */
  private readonly deliverBinary: ((conn: TConn, payload: Buffer) => void) | undefined

  constructor(
    bus: WorkspaceEventBus,
    private readonly authorize: EventAuthorizer,
    private readonly deliver: (conn: TConn, event: WorkspaceEvent) => void,
    binaryDeliver?: (conn: TConn, payload: Buffer) => void,
  ) {
    this.deliverBinary = binaryDeliver
    this.unsubscribe = bus.subscribe(event => { this.fanOut(event) })
  }

  /** 登记一条已鉴权连接，开始接收事件。 */
  attach(conn: TConn, principal: Principal | (() => Principal), channel: MobileChannel = 'legacy'): void {
    // 生产传 getter（在线降权读实时值）；测试/管理面传快照对象也接受。
    this.conns.set(
      conn,
      typeof principal === 'function' ? principal : () => principal,
    )
    this.channels.set(conn, channel)
  }

  /** 设置/更换某连接的订阅过滤谓词（subscribe 帧调用）。 */
  setFilter(conn: TConn, filter: EventFilter): void {
    this.filters.set(conn, filter)
  }

  /** 清除订阅过滤（unsubscribe：恢复「接收所有已授权会话」）。 */
  clearFilter(conn: TConn): void {
    this.filters.delete(conn)
  }

  /** 连接关闭时摘除。 */
  detach(conn: TConn): void {
    this.conns.delete(conn)
    this.filters.delete(conn)
    this.channels.delete(conn)
  }

  /**
   * 把一条事件转成二进制增量块（2026-12-03）。
   *
   * 只处理 `chat.message.delta`：它是消息流里唯一的高频帧，也是 JSON 固定开销
   * 占比最高的那种（实测膨胀 2.4–8×）。其余事件（审批卡片、会话快照、投影）
   * 频率低、字段多，二进制化不划算。
   *
   * 只转 `kind==='text'`：reasoning 与 tool-call 的增量带额外字段（callId/name/
   * argumentsDelta），客户端要按不同语义处理，收益小而错配风险大。
   */
  private binaryPayload(event: WorkspaceEvent): Buffer | undefined {
    if (this.deliverBinary === undefined) return undefined
    if (event.type !== 'chat.message.delta') return undefined
    const data = event.data ?? {}
    if (data.kind !== 'text') return undefined
    const sessionId = typeof data.sessionId === 'string' ? data.sessionId : undefined
    if (sessionId === undefined) return undefined
    const text = typeof data.text === 'string' ? data.text : undefined
    if (text === undefined) return undefined
    const index = typeof data.index === 'number' ? data.index : 0
    const turn = typeof data.turn === 'number' ? data.turn : 0
    const step = typeof data.step === 'number' ? data.step : 0
    return encodeBinaryDelta(
      { sessionId, kind: 'text', index, turn, step },
      text,
      { sequence: this.binarySequence.take() },
    )
  }

  private fanOut(event: WorkspaceEvent): void {
    for (const [conn, principalOf] of this.conns) {
      // 分信道：事件按类型分流 —— 会话流事件只发 conversation/legacy，
      // 控制面事件只发 control/legacy。legacy（老客户端）两条都收。
      const channel = this.channels.get(conn) ?? 'legacy'
      if (!channelAcceptsEvent(channel, event.type)) continue
      const filter = this.filters.get(conn)
      if (filter !== undefined && !filter(event)) continue
      // 每条连接独立判定、独立入队：一条慢连接的授权 RPC 不拖累其它连接。
      void this.authorize(principalOf(), event)
        .then(allowed => {
          if (!allowed || !this.conns.has(conn)) return
          // 授权期间连接可能被 unsubscribe：再查一次最新过滤谓词。
          const latest = this.filters.get(conn)
          if (latest !== undefined && !latest(event)) return
          // 消息增量（2026-12-03）：走二进制帧时**同时**投递裸字节块；
          // 文本事件照旧投递 —— 两条路径互不依赖，老客户端只认文本也能收到。
          //
          // 但两条都投递会让「两条都接」的客户端把同一段正文渲染两遍
          // （2026-12-03 真机实测：`ok` 显示成 `okok`）。所以在已发二进制副本的
          // 那条文本事件上打 `data.binaryCopied: true`：客户端见到它就可以
          // **确定性丢弃**这一份，不必再靠「见过二进制增量」的启发式去猜。
          // 字段是纯增量，不认它的老客户端照旧处理 text/其它字段，行为不变。
          const binary = this.binaryPayload(event)
          if (binary !== undefined && this.deliverBinary !== undefined) {
            this.deliverBinary(conn, binary)
            this.deliver(conn, { ...event, data: { ...(event.data ?? {}), binaryCopied: true } })
            return
          }
          this.deliver(conn, event)
        })
        .catch(() => {
          // 授权判定自身失败：保守地不推（宁可不送，不可越权）。
        })
    }
  }

  dispose(): void {
    this.unsubscribe()
    this.conns.clear()
    this.filters.clear()
    this.channels.clear()
  }
}
