/**
 * 消息正文序列化（对齐 dsh-plugin-mobile-gateway v0.12.2 的 `lib/message-text.mjs`）。
 *
 * 手机端发消息时，正文有两种表达：
 * - `text`：一整段纯文本；
 * - `textParts`：**分段**正文，每段是 `text`（普通正文）或 `quote`（引用别人说过的话）。
 *
 * 引用以 Markdown 的 `> ` 前缀**持久化**，与 DSH Web 的 `formatQuoteText` 一致 —— 这样
 * 历史与实时看到的是同一段文本，客户端不必再单独维护引用结构。
 *
 * 为什么不用「结构化引用」：内核会话正文只有纯文本一种载体，结构化引用要么落不进去，
 * 要么就得另开一套字段，而那会让同一段话在历史与实时两种来源下形状不一致。
 */

/** `textParts` 的一个部件。 */
export interface MessageTextPart {
  type: 'text' | 'quote'
  text: string
}

/** `textParts` 的部件数上限（与网关一致）。 */
const MAX_TEXT_PARTS = 100

/**
 * 把 `text` / `textParts` 合成一段正文。
 *
 * 两种表达**互斥**：同时给会报错（调用方要自己选一种，别指望这里猜）。
 *
 * @param text - 整段正文。
 * @param textParts - 分段正文（1..100 个 text/quote 部件）。
 * @returns 合成后的正文（已按引用规则加了 Markdown 前缀）。
 * @throws Error - 参数不合规时抛出（消息为可直接回给客户端的说明）。
 */
export function serializeMessageText(text: unknown, textParts: unknown): string {
  if (textParts === undefined) return typeof text === 'string' ? text.trim() : ''
  if (
    text !== undefined
    || !Array.isArray(textParts)
    || textParts.length < 1
    || textParts.length > MAX_TEXT_PARTS
    || textParts.some(part =>
      !part
      || (part as MessageTextPart).type !== 'text'
      && (part as MessageTextPart).type !== 'quote'
      || typeof (part as MessageTextPart).text !== 'string'
      || ((part as MessageTextPart).type === 'quote' && !(part as MessageTextPart).text.trim()))
  ) {
    throw new Error('textParts requires 1..100 text/quote parts and cannot be combined with text')
  }
  const parts = textParts as MessageTextPart[]
  let result = ''
  let previousQuote = false
  for (const part of parts) {
    if (part.type === 'quote') {
      if (!previousQuote) result = result.trimEnd()
      if (result) result += '\n\n'
      result += part.text.replace(/\r\n?/gu, '\n').split('\n').map(line => `> ${line}`).join('\n')
    } else {
      const next = previousQuote ? part.text.trimStart() : part.text
      if (previousQuote && next) result += '\n\n'
      result += result ? next : next.trimStart()
    }
    previousQuote = part.type === 'quote' || (previousQuote && !part.text.trim())
  }
  return previousQuote ? result : result.trimEnd()
}

/**
 * 反向解析：把一段正文拆回 `textParts`（识别顶层块引用，保留代码围栏）。
 *
 * 没有引用时返回 `undefined` —— 客户端据此知道「这段就是普通正文」。
 *
 * @param text - 整段正文。
 * @returns 识别到引用时的分段，否则 undefined。
 */
export function messageTextParts(text: string): MessageTextPart[] | undefined {
  const parts: MessageTextPart[] = []
  let fence: string | undefined
  let quoted = false
  for (const line of text.replace(/\r\n?/gu, '\n').split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
    const quote = fence === undefined && /^> /u.test(line)
    const type: MessageTextPart['type'] = quote ? 'quote' : 'text'
    const value = quote ? line.slice(2) : line
    const previous = parts.at(-1)
    if (previous?.type === type) previous.text += `\n${value}`
    else parts.push({ type, text: value })
    quoted ||= quote
    if (marker !== null && !quote) {
      const fenceMarker = marker[1]
      if (fence === undefined) fence = fenceMarker
      else if (fenceMarker !== undefined && fenceMarker[0] === fence[0] && fenceMarker.length >= fence.length && !(marker[2] ?? '').trim()) fence = undefined
    }
  }
  return quoted ? parts : undefined
}

/**
 * 从内核消息内容块里取出可分段解析的正文。
 *
 * @param content - 内核消息的内容块数组。
 * @returns 识别到引用时的分段，否则 undefined。
 */
export function userMessageTextParts(content: unknown = []): MessageTextPart[] | undefined {
  if (!Array.isArray(content)) return undefined
  const text = content
    .filter(block => {
      const record = block as { type?: unknown; text?: unknown }
      return record?.type === 'text' && typeof record.text === 'string'
    })
    .map(block => (block as { text: string }).text)
    .join('')
  return messageTextParts(text)
}
