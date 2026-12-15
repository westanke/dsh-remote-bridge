/**
 * 移动端连接的分信道语义（/ws/mobile）。
 *
 * `X-DSH-Channel` 口径（移动端协议 v0.12.2）：
 * - 客户端在 upgrade 请求头里声明 `X-DSH-Channel: control | conversation`；
 * - 头缺失或值不认识，一律按 **legacy** 处理（缺省=legacy，老客户端行为不变）；
 * - `control` 收全局面（会话目录、审批/提问、模型与插件变更），不发会话流；
 * - `conversation` 只收发会话面（发消息、历史、订阅），不发全局面。
 *
 * 为什么要有这个：一条连接同时承载「控制面」与「会话流」时，两者的帧会互相挤占
 * 发送队列（512 深度），长回复的 delta 会把审批卡片顶掉；分信道后两类流量各走
 * 各的连接，跨面丢帧从结构上消失。
 *
 * **兼容性**：legacy 通道的行为与本文件引入前完全一致（收全部、允许全部帧）。
 */
export type MobileChannel = 'legacy' | 'control' | 'conversation'

/** 客户端声明的通道请求头。 */
export const MOBILE_CHANNEL_HEADER = 'x-dsh-channel'

/**
 * 属于「会话面」的请求帧。
 *
 * 约定：只有这四种帧走 conversation 通道；其余帧（模型、命令、插件、
 * 文件、定时任务、设备工具……）都是控制面。
 *
 * `session-read-*` 三帧**刻意属于控制面**（不登记在这里）：它们描述的是
 * 「会话目录里每条会话的读位」，跟随流会把**所有**可见会话一起推 ——
 * 不是某一个会话里的内容流，放在 conversation 通道会把会话流的发送队列挤占。
 * 客户端在 conversation 连接上发它们会收到 `wrong-channel`，这是预期行为。
 */
export const CONVERSATION_REQUEST_TYPES: ReadonlySet<string> = new Set([
  'message',
  'history',
  'subscribe',
  'unsubscribe',
])

/**
 * 属于「会话流」的服务端事件（按事件类型判定，不按帧 kind）。
 *
 * 这些事件描述的是「某个会话里的内容在变」：流式增量、已提交消息、交付物、
 * 轮次失败、会话状态。它们只对正在看这个会话的连接有意义。
 */
export const CONVERSATION_EVENT_TYPES: ReadonlySet<string> = new Set([
  'chat.message.delta',
  'chat.message.committed',
  'chat.deliverables.presented',
  'chat.turn.failed',
  'chat.session.snapshot',
  'chat.session.event',
  'chat.session.status',
])

/**
 * 解析客户端声明的通道。
 *
 * 头缺失、值不认识、值不合法 —— 一律回 `legacy`。不猜、不报错：
 * 老客户端不会带这个头，报错等于把老客户端挡在门外。
 */
export function parseMobileChannel(value: string | string[] | undefined): MobileChannel {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return 'legacy'
  // 只去空白，不改大小写：自定义头的值**精确匹配**，
  // `CONTROL` 这种写法退化成 legacy（而不是悄悄当成 control）——
  // 「认错道」比「当没分道」更容易查出来。
  const normalized = raw.trim()
  if (normalized === 'control' || normalized === 'conversation') return normalized
  return 'legacy'
}

/**
 * 这条通道允许发这个请求帧吗？
 *
 * 口径：`control` 收到会话面请求 → 错；`conversation` 收到控制面请求 → 错；
 * `ping` 两边都收。legacy 全收。
 */
export function channelAcceptsRequest(channel: MobileChannel, type: string): boolean {
  if (channel === 'legacy') return true
  const isConversationRequest = CONVERSATION_REQUEST_TYPES.has(type)
  if (channel === 'control') return !isConversationRequest
  // conversation：只收会话面请求，外加 ping（心跳不是业务帧）。
  return isConversationRequest || type === 'ping'
}

/**
 * 「会话投影快照」帧（队列/目标/轮次大纲）。
 *
 * 这些是**整份快照**（不是流式增量），按控制面帧发给 control/legacy
 * 连接：正在看某个会话的 conversation 连接靠 `chat.session.*` 事件感知会话变化，
 * 投影快照由控制面连接统一下发。
 */
export const PROJECTION_PUSH_KINDS: ReadonlySet<string> = new Set([
  'queue-item-updated',
  'goal-updated',
  'turn-outline-updated',
  'timeline-updated',
])

/**
 * 这条通道该收到这个「推送帧」吗？
 *
 * legacy 全收；control 收（控制面快照）；conversation 不收（对齐网关）。
 */
export function channelAcceptsPush(channel: MobileChannel, kind: string): boolean {
  if (channel === 'legacy') return true
  if (channel === 'control') return true
  return !PROJECTION_PUSH_KINDS.has(kind)
}

/**
 * 这条通道该收到这个事件吗？
 *
 * legacy 全收；control 收控制面事件；conversation 收会话流事件。
 */
export function channelAcceptsEvent(channel: MobileChannel, eventType: string): boolean {
  if (channel === 'legacy') return true
  const isConversationEvent = CONVERSATION_EVENT_TYPES.has(eventType)
  if (channel === 'control') return !isConversationEvent
  return isConversationEvent
}

/**
 * 跨道请求的错误帧载荷（与网关同码同文案）。
 *
 * 客户端拿它区分「帧拼错了」与「发到别的通道去了」—— 后者重发到对道即可。
 */
export function wrongChannelPayload(type: string, requestId?: string): Record<string, unknown> {
  return {
    code: 'wrong-channel',
    requestType: type,
    ...(requestId === undefined ? {} : { requestId }),
    message: 'Request belongs to the other mobile channel',
  }
}
