/**
 * /ws/mobile 的基础帧：message / workspaces / sessions / history / history-questions / attachment。
 *
 * 与 13 个域处理器（ws-sessions / ws-hitl / ws-models / …）同构：**每条连接一个实例**，
 * 构造时注入 chat 适配器与发帧回调，自己不持连接表、不读全局状态。抽出来是 issue #4 的
 * 三刀之一 —— 这几个帧「不依赖域处理器」，却一直和鉴权 / 分发 / 发送队列挤在同一个类里。
 *
 * （`history-questions` 是 2026-12-02 加的第六个：只列每轮用户提问的窄口，抽取与分页
 * 规则在 `history-questions.ts`，本文件只做参数校验、授权与发帧。）
 *
 * 线协议不变：帧名、载荷形状、错误码与拆分前逐字一致（`docs/api/asyncapi.yaml` 与 Kotlin
 * SDK 是跨仓契约）。拆出来的只是「谁持有这段逻辑」，不是「这段逻辑说什么」。
 */
import type { DeviceScope, Principal } from '../shared/contracts.ts'
import { withClientBrief } from './client-brief.ts'
import { localeOf } from './i18n.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import { ApiError } from './errors.ts'
import { QUESTIONS_PAGE_SIZE, scanUserQuestions } from './history-questions.ts'
import { queueEntriesFromInbox } from './ws-queues.ts'
import type { ClientFrame, HistoryQuestionsData, SendFrame } from './ws-protocol.ts'

/** 发帧回调：与 ws-handler 的 `sendFrame` 同签名（连接由闭包捕获，本类不持 socket）。 */
export type MobileFrameSink = SendFrame

/** 本连接的授权根与设备视图（与 `MobileSocketState.device` 同形）。 */
export interface MobileDeviceView {
  id: string
  name: string
  scopes: DeviceScope[]
  rootIds: string[]
}

export class MobileBasicFrames {
  constructor(
    private readonly chat: DshChatAdapter,
    private readonly send: MobileFrameSink,
    private readonly principal: Principal,
    private readonly device: MobileDeviceView | undefined,
    /**
     * 「这条消息来自哪台手机」的登记钩子（issue IL00L0）。
     *
     * 手机发起的消息要把会话与设备绑起来，`phone_*` 工具才能隐式选中设备。
     * 缺省不登记（管理面连接没有设备身份）。
     */
    private readonly onMessageOrigin?: ((sessionId: string, deviceId: string | undefined) => void) | undefined,
    /**
     * 这条连接自己的环境画像（`X-DSH-Client` 升级头）与界面语言（`Accept-Language`）。
     * 环境简报只在画像变化时注一次，见 `client-brief.ts`。
     */
    private readonly clientProfile?: import('./client-brief.ts').ClientProfile | undefined,
    private readonly clientLocale: import('./i18n.ts').HostLocale = 'zh',
    /**
     * 实时主体 getter（可选）：设备**在线降权**只更新连接的 state.principal，不重连。
     * 生产连接传入后，每个帧处理都读最新授权，而不是用建连时快照。
     * 测试可省略（传对象快照即可），行为不变。
     */
    private readonly principalOf?: () => Principal,
  ) {}

  /** 当前授权主体：有实时 getter 就用它，否则用构造时的快照。 */
  private get currentPrincipal(): Principal {
    return this.principalOf?.() ?? this.principal
  }

  /**
   * 处理 `message` 帧：若未带 sessionId，先在用户首个授权根目录下建一个空会话；
   * 再把内容送进 chat.prompt。响应 `sent`，客户端后续通过 WS 的 `event` 帧
   * （或 REST /api/v1/events）拿回流式增量。
   */
  async message(frame: ClientFrame): Promise<void> {
    let sessionId = (frame as { sessionId?: string }).sessionId
    if (sessionId === undefined || sessionId === '') {
      // 自动建会话：在用户首个授权根目录下新建空会话。
      // 降权后 first-root 也必须跟着变：优先读实时 principal 的 rootIds（device 主体
      // 是 Set），不再用建连时 deviceView 的快照；admin（rootIds='all'）沿用旧路径。
      const cp = this.currentPrincipal
      const liveRoots = cp.kind === 'device' ? [...cp.rootIds] : undefined
      const rootIds = liveRoots ?? this.device?.rootIds ?? [...cp.rootIds]
      const rootId = rootIds[0] ?? ''
      const created = await this.chat.createSession(this.currentPrincipal, rootId, '', { reuseBlank: false })
      sessionId = created.id
    }

    const content = (frame as { content?: unknown }).content
    const mode = (frame as { mode?: string }).mode ?? 'queue'
    const clientTimeZone = (frame as { clientTimeZone?: string }).clientTimeZone
    const locale = (frame as { locale?: string }).locale

    // 帧里的 `locale` 优先（客户端自己最清楚），否则用连接头的 Accept-Language。
    const turnLocale = locale === undefined ? this.clientLocale : localeOf(locale)
    const { accepted, command } = await this.chat.prompt(
      this.currentPrincipal,
      sessionId,
      withClientBrief(
        sessionId,
        content as import('./chat-adapter.ts').PromptContentPart[],
        this.clientProfile,
        turnLocale,
      ),
      mode as 'queue' | 'steer',
      clientTimeZone,
      turnLocale,
    )

    // 登记消息来源：会话 → 设备。`phone_*` 工具据此隐式选设备（issue IL00L0）。
    this.onMessageOrigin?.(sessionId, this.device?.id)

    this.send({
      kind: 'sent',
      data: {
        sessionId,
        accepted,
        ...(command !== undefined ? { command } : {}),
      },
    })
  }

  async workspaces(): Promise<void> {
    // 工作区与置顶集合来自同一次 `workspace/follow` baseline（见 listWorkspaceState）；
    // `pinnedSessionIds` 恒为数组（无置顶 / 老内核没有字段时是 `[]`），客户端不必判空。
    const { workspaces, pinnedSessionIds } = await this.chat.listWorkspaceState(this.currentPrincipal)
    this.send({ kind: 'workspaces', data: { workspaces, pinnedSessionIds } })
  }

  async sessions(frame: ClientFrame): Promise<void> {
    const archived = (frame as Record<string, unknown>).archived === true
    // `cached`：抽屉可以连点、宿主预热也会打这条，3s 内的重复请求直接复用
    // （1292 个会话整包 300 KB，见 session-cache.ts 的说明）。
    const sessions = await this.chat.listSessions(this.currentPrincipal, { archived, cached: true })
    this.send({ kind: 'sessions', data: { sessions } })
  }

  async history(frame: ClientFrame): Promise<void> {
    const sessionId = (frame as { sessionId?: string }).sessionId
    if (sessionId === undefined) {
      this.send({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'history needs sessionId.' } })
      return
    }
    const beforeSeq = (frame as { beforeSeq?: number }).beforeSeq
    const maxMessages = (frame as { maxMessages?: number }).maxMessages
    const compact = (frame as { compact?: boolean }).compact === true
    const opts: Record<string, unknown> = {}
    if (beforeSeq !== undefined) opts.beforeSeq = beforeSeq
    if (maxMessages !== undefined) opts.maxMessages = maxMessages
    if (compact) opts.compact = true
    const { events, hasMore, projections } = await this.chat.history(this.currentPrincipal, sessionId, opts)
    // 队列首屏（issue IKX1ZM）：队列的数据源就是投影里的 `inbox`，history 首屏既然已经
    // 带了整份投影，就顺手归一成 `queue: QueueEntry[]` —— 客户端不必先发一次
    // `session-queues` 才能画出排队气泡（真机上那是「打开会话先闪一下空队列」）。
    // 翻页（带 beforeSeq）不带：那时 projections 本就不在帧里。
    const queue = beforeSeq === undefined && projections !== undefined
      ? queueEntriesFromInbox(inboxOf(projections))
      : undefined
    this.send({
      kind: 'history',
      data: {
        sessionId,
        events,
        hasMore,
        // 投影（待办 / 目标 / 统计 / 上下文压力 / 智能体团队）此前在这一帧里被丢掉了：
        // `chat.history()` 明明返回它、REST 路由原样透传，只有这里解构时漏掉 ——
        // 于是客户端「首屏走 WS」就必然拿到空投影，只能退回 REST 再拉一次。
        // 只对首屏（没有 beforeSeq）附带：翻历史页要投影没有意义，而这一帧有 1 MiB 上限，
        // 每页都塞一份纯属浪费额度。
        ...(beforeSeq !== undefined || projections === undefined ? {} : { projections }),
        ...(queue === undefined ? {} : { queue }),
        // 摘要投影标记（history-compact-v1，issue #IKXGYV）：客户端据此知道自己
        // 拿到的是有界摘要，不能拿它当全文缓存；不请求 compact 时该字段不出现。
        ...(compact ? { compact: true } : {}),
      },
    })
  }

  /**
   * 处理 `history-questions` 帧：只列每轮的**用户提问**（能力位 `history-questions-v1`）。
   *
   * 抽取与分页规则都在 {@link scanUserQuestions}（老客户端不认这一帧，会退回
   * `history` + `compact: true` 自己扫）。这里只做三件事：参数校验、授权、发帧。
   *
   * 为什么带 `chat.read` 而 `history` 帧没带：`history` 是 0.x 时代的老帧，当时只有
   * 「会话可见性」一种判据；后来加的读类帧（`subagent-history` / `job-list`）都补了 scope。
   * 新帧跟新的先例 —— 不给一个**新增**的读面开「只凭会话可见性」的口子。
   */
  async historyQuestions(frame: ClientFrame): Promise<void> {
    const requested = (frame as { sessionId?: unknown }).sessionId
    const sessionId = typeof requested === 'string' ? requested.trim() : ''
    if (sessionId === '') {
      this.send({
        kind: 'error',
        data: { code: 'MISSING_PARAMS', message: 'history-questions needs sessionId.' },
      })
      return
    }
    if (!this.currentPrincipal.scopes.has('chat.read')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'history-questions needs chat.read scope.')
    }

    const raw = frame as { beforeSeq?: unknown; maxQuestions?: unknown; maxPages?: unknown }
    const result = await scanUserQuestions(
      async cursor => {
        const page = await this.chat.history(this.currentPrincipal, sessionId, {
          ...(cursor === undefined ? {} : { beforeSeq: cursor }),
          maxMessages: QUESTIONS_PAGE_SIZE,
          // 摘要投影：只为抽前 200 个字，没必要把工具输出整段读进内存再丢掉。
          compact: true,
        })
        return { events: page.events, hasMore: page.hasMore }
      },
      {
        ...(typeof raw.beforeSeq === 'number' ? { beforeSeq: raw.beforeSeq } : {}),
        ...(typeof raw.maxQuestions === 'number' ? { maxQuestions: raw.maxQuestions } : {}),
        ...(typeof raw.maxPages === 'number' ? { maxPages: raw.maxPages } : {}),
      },
    )

    const data: HistoryQuestionsData = {
      sessionId,
      questions: result.questions,
      hasMore: result.hasMore,
      ...(result.nextBeforeSeq === undefined ? {} : { nextBeforeSeq: result.nextBeforeSeq }),
      scannedPages: result.scannedPages,
    }
    this.send({ kind: 'history-questions', data })
  }

  async attachment(frame: ClientFrame): Promise<void> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    const data = typeof frame.data === 'string' ? frame.data : undefined
    const name = typeof frame.name === 'string' ? frame.name : undefined
    if (sessionId === undefined || data === undefined) {
      this.send({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'attachment frame needs sessionId and data (base64).' } })
      return
    }
    const result = await this.chat.uploadAttachment(this.currentPrincipal, sessionId, data, name)
    this.send({ kind: 'attachment', data: { receiptId: result.receiptId, name: result.name } })
  }
}

/** 从 history 帧的 `projections` 里取 `inbox` 投影（结构不对就返回 undefined）。 */
function inboxOf(projections: unknown): unknown {
  if (projections === null || typeof projections !== 'object') return undefined
  const values = (projections as { values?: unknown }).values
  if (values === null || typeof values !== 'object') return undefined
  return (values as Record<string, unknown>).inbox
}
