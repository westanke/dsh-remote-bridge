/**
 * `history-questions` 帧的抽取与分页扫描（能力位 `history-questions-v1`，2026-12-02）。
 *
 * ## 为什么要有这一帧
 *
 * 客户端要做「每轮问了什么」的目录（`dsh-Chat` 的正文目录面板），而历史只有
 * `history` 帧一个数据源 —— 那是**整段会话事件**：助手正文、工具入参、工具输出、
 * 思考过程全在里面。手机上一页 200 条往前翻几十页，只为抽每次提问的前几十个字，
 * 慢得肉眼可见（用户 2026-12-02 报「读取全部轮次很慢」，客户端那侧先加了
 * `compact: true` 压掉超长字符串，仍然是「拉全程只为抽一行」）。
 *
 * 抽取搬到桥里有三件事只有这里能做到：内核那几页在**同一个进程内**读（没有网络往返，
 * 也就没有每页一次的 TLS/JSON 开销）；`compact` 投影在**预算之前**应用（见 sessions.ts
 * 的 history），翻页不会因为一页工具输出就缩到只剩几条；客户端只收一份扁平清单，
 * 不再需要认识 `user/message` 的注入变体（见下）。
 *
 * ## 判据：与客户端**逐字对齐**，不另立一套
 *
 * 事实来源是 `dsh-Chat/app/lib/bridge/history_page.dart` 的 `user/message` 分支与
 * `app/lib/ui/chat_directory.dart` 的预览规则。桥与客户端**必须认出同一批消息**，
 * 否则「服务端说 3 轮、客户端自己数 5 轮」这种不一致会比慢更糟：
 *
 * - 事件可能是 `{type:'event', event:{…}}` 的双层包装（REST 信封），也可能是裸事件体；
 * - 只认 `user/message`；
 * - `data.source.kind` 缺省或 `'user'` 才算真实提问 —— `runtime-context` /
 *   `skill-catalog` / `time-context` / `agent-instructions` 这些**注入内容**同样是
 *   `user/message`，不滤掉就会把每条回复前的巨长上下文当成一轮提问（夹具 `hist-demo.json`
 *   里 6 条 `user/message` 只有 1 条是 `kind:'user'`，滤错就是 6 倍噪音）；
 * - content 可能是字符串，也可能是 parts 数组：`text` 段用换行拼接，`image` / `media`
 *   段只计个数（纯图提问也是一轮），`reasoning` 段跳过（用户不写思考块）；
 * - 文字与图片都为空的消息**不产出条目** —— 客户端正文列表同样不显示它
 *   （`ChatMessage` 只在 `text.isNotEmpty || images.isNotEmpty` 时才加行）。
 *
 * 不返回 `turn`（第几轮）：轮次号是**客户端拼装后的展示顺序**，服务端分页返回的子集
 * 按自己的顺序数会与整段历史对不上。客户端已有 `mergeDirectoryEntries()` 负责按 seq
 * 去重、升序、重编号 —— 把 `turn` 塞进响应只会给一个看起来权威、实际错的数字。
 */

/** 单条提问正文的保留上限（字符）。客户端预览只取前 42 个字，200 已远超需要。 */
export const QUESTION_TEXT_MAX_CHARS = 200

/** 一次请求默认最多返回多少条提问（约合上千轮；扁平清单远小于 1 MiB 帧上限）。 */
export const QUESTIONS_DEFAULT_MAX = 1000

/** `maxQuestions` 的硬上限：再大也只是让一帧逼近上限，翻页才是正确用法。 */
export const QUESTIONS_MAX = 2000

/** 一次请求默认最多往内核翻多少页（与客户端扫描器的 32 页口径一致）。 */
export const QUESTIONS_DEFAULT_MAX_PAGES = 32

/**
 * `maxPages` 的硬上限。
 *
 * 为什么要有上限而不是「翻到底」：内核 `sessions.history` 每页都要走一次 RPC，
 * 一条万轮会话就是几十次往返 —— 那是把客户端的问题搬到服务端继续烧，只是没人看着。
 * 200 页 × 200 条 = 4 万条消息，已经覆盖现实中所有会话；真到那个量级，
 * 客户端应该带着 `nextBeforeSeq` 再要一页，而不是挂住这一帧。
 */
export const QUESTIONS_MAX_PAGES = 200

/** 单页向内核要多少条消息（与客户端目录扫描器的一页 200 条一致）。 */
export const QUESTIONS_PAGE_SIZE = 200

/** 一条「用户提问」。 */
export interface UserQuestion {
  /** 提问事件在会话历史里的 `seq` —— 客户端拿它当跳转锚点与去重键。 */
  seq: number
  /** 事件时间（epoch ms；内核没给就写 0，客户端按 0 显示为「未知时间」而不是崩溃）。 */
  time: number
  /** 提问正文：原样保留内部换行与空白，只裁两端；超长按码位截断。 */
  text: string
  /** 图片 / 媒体段个数；纯文字提问不出现该字段。 */
  images?: number
  /** `text` 被截断过（原文更长）。 */
  truncated?: boolean
}

/** 一次「往内核要一页」的取数函数（由调用方注入 `chat.history`，本模块不碰适配器）。 */
export type QuestionPageFetcher = (beforeSeq?: number) => Promise<{ events: readonly unknown[]; hasMore: boolean }>

/** 扫描参数。全部可选，缺省值见上面的常量。 */
export interface QuestionScanLimits {
  /** 从哪条之前开始翻（客户端上一页的 `nextBeforeSeq`）；缺省从最新一页开始。 */
  beforeSeq?: number
  /** 最多返回多少条提问。 */
  maxQuestions?: number
  /** 最多翻多少页。 */
  maxPages?: number
  /** 单条正文保留多少字符。 */
  textMaxChars?: number
}

/** 扫描结果。 */
export interface QuestionScanResult {
  /** 提问清单，**升序**（旧 → 新），方便客户端直接按顺序渲染。 */
  questions: UserQuestion[]
  /** 更早的历史还有没扫到（客户端可带 `nextBeforeSeq` 再要一页）。 */
  hasMore: boolean
  /** 继续往前扫的游标（`hasMore` 为 false 时省略）。 */
  nextBeforeSeq?: number
  /** 本次实际向内核要了几页（诊断用；客户端也能据此发现「撞到 maxPages 了」）。 */
  scannedPages: number
}

/**
 * 从一页历史事件里抽出提问（纯函数，不排序、不去重）。
 *
 * 分页是 {@link scanUserQuestions} 的事：它负责把多页拼起来、去重、排序、算游标。
 */
export function questionsFromEvents(
  events: readonly unknown[],
  textMaxChars: number = QUESTION_TEXT_MAX_CHARS,
): UserQuestion[] {
  const questions: UserQuestion[] = []
  for (const raw of events) {
    const question = questionOf(raw, textMaxChars)
    if (question !== undefined) questions.push(question)
  }
  return questions
}

/**
 * 逐页往前扫，拼出**升序**的提问清单。
 *
 * 翻页方向与客户端扫描器一致：先要最新一页，再用本页最小 `seq` 当 `beforeSeq` 要更旧的。
 * 四种提前收工都当成「没有更早的了」，免得客户端拿到一个永远不前进的游标：
 *
 * 1. 内核说 `hasMore: false`；
 * 2. 本页最小 `seq` ≤ 0（到会话开头了）；
 * 3. 本页最小 `seq` 不小于本页请求的 `beforeSeq` —— 内核**没认** `beforeSeq`，
 *    再要一次还是同一页（历史上有过 `beforeSeq` 被忽略的先例，`PITFALLS.md` 的
 *    「宽根排在前面」那类静默降级就是同一形状的问题）；
 * 4. 提问条数已经够了（`maxQuestions`）或页数用尽（`maxPages`）—— 这两种要如实报
 *    `hasMore: true`，因为内核那边确实还有。
 */
export async function scanUserQuestions(
  fetchPage: QuestionPageFetcher,
  limits: QuestionScanLimits = {},
): Promise<QuestionScanResult> {
  const maxQuestions = boundedInt(limits.maxQuestions, QUESTIONS_DEFAULT_MAX, QUESTIONS_MAX)
  const maxPages = boundedInt(limits.maxPages, QUESTIONS_DEFAULT_MAX_PAGES, QUESTIONS_MAX_PAGES)
  const textMaxChars = boundedInt(limits.textMaxChars, QUESTION_TEXT_MAX_CHARS, QUESTION_TEXT_MAX_CHARS)

  // 页序：收集到的是「新 → 旧」，最后整体反转成「旧 → 新」。
  const pages: UserQuestion[][] = []
  const seen = new Set<number>()
  let cursor = limits.beforeSeq
  let earliest: number | undefined
  let scannedPages = 0
  let collected = 0
  let kernelHasMore = true

  for (let page = 0; page < maxPages; page += 1) {
    const result = await fetchPage(cursor)
    scannedPages += 1
    const pageEarliest = minSeq(result.events)
    if (pageEarliest !== undefined && (earliest === undefined || pageEarliest < earliest)) earliest = pageEarliest

    const pageQuestions: UserQuestion[] = []
    for (const question of questionsFromEvents(result.events, textMaxChars)) {
      if (seen.has(question.seq)) continue
      seen.add(question.seq)
      pageQuestions.push(question)
    }
    if (pageQuestions.length > 0) {
      pages.push(pageQuestions)
      collected += pageQuestions.length
    }

    if (result.hasMore !== true) { kernelHasMore = false; break }
    if (pageEarliest === undefined || pageEarliest <= 0) { kernelHasMore = false; break }
    if (cursor !== undefined && pageEarliest >= cursor) { kernelHasMore = false; break }
    if (collected >= maxQuestions) break
    // 游标取「扫到过的最旧 seq」，不是本页的最旧 seq：内核按 beforeSeq 往前切，
    // 用本页最小值在页面乱序时会原地打转。
    cursor = earliest
  }

  // 页与页之间是「更旧的一页在前」（上面 reverse 过），但**页内**顺序是内核给的
  // （通常是最新在前）。对外承诺升序，所以最后统一按 seq 排一次。
  const questions = pages.reverse().flat().sort((left, right) => left.seq - right.seq)
  // 条数超了截掉**最旧**的一段：目录面板要的是「最近的轮次」，而客户端翻页也是往更旧的方向要。
  const kept = questions.length > maxQuestions ? questions.slice(questions.length - maxQuestions) : questions
  const trimmed = kept.length < questions.length
  const hasMore = kernelHasMore || trimmed
  // 游标必须「接得上」：截断过就从**保留段的最旧一条**往前（`beforeSeq` 是排他的，
  // 正好从它前面一条开始）；没截断就用扫到的最旧 seq。用扫到的最旧 seq 配截断过的结果，
  // 会把中间那些没返回的轮次整段跳过。
  const cursorSeq = trimmed ? kept[0]?.seq : earliest

  return {
    questions: kept,
    hasMore,
    ...(hasMore && cursorSeq !== undefined ? { nextBeforeSeq: cursorSeq } : {}),
    scannedPages,
  }
}

/**
 * 取一条事件的最小 `seq`（翻页游标只能靠它，不能只看提问 —— 最新一页可能全是助手内容，
 * 用一个不存在的提问 seq 当游标就会原地卡住）。
 */
function minSeq(events: readonly unknown[]): number | undefined {
  let min: number | undefined
  for (const raw of events) {
    const event = normalizeEvent(raw)
    if (event === undefined) continue
    const seq = event.seq
    if (typeof seq !== 'number' || !Number.isFinite(seq)) continue
    if (min === undefined || seq < min) min = seq
  }
  return min
}

/** 拆掉 `{type:'event', event:{…}}` 信封；裸事件体原样返回。 */
function normalizeEvent(raw: unknown): Record<string, unknown> | undefined {
  const outer = asRecord(raw)
  if (outer === undefined) return undefined
  const inner = asRecord(outer.event)
  return inner !== undefined && typeof inner.type === 'string' ? inner : outer
}

/** 一条事件 → 一条提问；不是「真实提问」就返回 undefined。 */
function questionOf(raw: unknown, textMaxChars: number): UserQuestion | undefined {
  const event = normalizeEvent(raw)
  if (event === undefined || event.type !== 'user/message') return undefined
  const data = asRecord(event.data)
  if (data === undefined) return undefined

  // `source.kind` 缺省算真提问（老内核可能不带 source），其余非 'user' 都是注入内容。
  const source = asRecord(data.source)
  const kind = source?.kind
  if (typeof kind === 'string' && kind !== 'user') return undefined

  const seq = event.seq
  if (typeof seq !== 'number' || !Number.isFinite(seq) || seq < 0) return undefined
  const time = typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : 0

  const { text, images } = readContent(data)
  // 空消息（无文字、无图）不产出条目：客户端正文里也不显示它。
  if (text === '' && images === 0) return undefined

  const clamped = clampText(text, textMaxChars)
  return {
    seq,
    time,
    text: clamped.text,
    ...(images > 0 ? { images } : {}),
    ...(clamped.truncated ? { truncated: true } : {}),
  }
}

/** 从事件的 `data` 里读出正文与图片个数（`data.message.content` 优先，兼容老形状）。 */
function readContent(data: Record<string, unknown>): { text: string; images: number } {
  const message = asRecord(data.message)
  const content = message?.content ?? data.content
  if (typeof content === 'string') return { text: content.trim(), images: 0 }
  if (!Array.isArray(content)) return { text: '', images: 0 }

  const texts: string[] = []
  let images = 0
  for (const part of content) {
    const record = asRecord(part)
    if (record === undefined) continue
    const type = typeof record.type === 'string' ? record.type : ''
    if (type === 'image' || type === 'media') {
      images += 1
      continue
    }
    if (type === 'reasoning') continue
    const value = record.text
    if (typeof value === 'string' && value !== '') texts.push(value)
  }
  return { text: texts.join('\n').trim(), images }
}

/** 按**码位**截断（按 UTF-16 下标切会把表情符号劈成半个代理对，客户端渲染出方块）。 */
function clampText(text: string, maxChars: number): { text: string; truncated: boolean } {
  const chars = [...text]
  if (chars.length <= maxChars) return { text, truncated: false }
  return { text: chars.slice(0, maxChars).join(''), truncated: true }
}

/** 把客户端传来的整数收进 `[1, max]`；非数字 / 缺省走默认值。 */
function boundedInt(value: unknown, fallback: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const truncated = Math.trunc(value)
  if (truncated < 1) return 1
  return truncated > max ? max : truncated
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}
