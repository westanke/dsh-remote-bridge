/**
 * 助手消息里的图片：把文本标记换成客户端认识的图片块。
 *
 * ## 为什么需要这一层
 *
 * 手机端渲染图片只有两条路（`dsh-Chat` 的 `chat_image.dart`）：
 * 1. 消息 content 里的 `{type:'image', attachment:{attachmentId}}` 块 → 走
 *    `GET /api/v1/attachments/{id}`；
 * 2. 用户发图回显的 `[Image: source: …]` 占位 → 走 `GET /api/v1/image-handoff`。
 *
 * 助手自己「发一张图」此前没有任何受支持的通道：模型输出只有文本，内核不会替
 * 助手生成图片块。于是「把截图给用户看」这件事在手机端只能变成一段本地路径文本。
 *
 * ## 为什么不直接调内核上传
 *
 * `content.ts` 的 `readAttachment` 这条 REST 面要先拿到完整体检用的 ref，
 * 而 ref 由 `bridge/attachments.ts` 的 `resolveImageRef` **从内核会话历史里扫**。
 * 桥自己合成的 ref 不会出现在内核的 records 里 —— 上传了也扫不到，
 * 客户端取图仍然是 404。所以这里走「桥侧字节索引」：合成块只带 attachmentId，
 * 真正的字节由本模块登记、`readAttachment` 命中时直接回。
 *
 * ## 生命周期
 *
 * 索引是**内存**的：桥重启后清空。这不影响正确性 —— 历史每次重读都会重新扫到
 * 标记并重新登记（文件仍在磁盘上）；文件被删掉时，标记换不成块，消息退回纯文本。
 */

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { sniffMediaType } from '../image-handoff.ts'
import { resolveMediaPath } from './assistant-media.ts'

/** `[Image: source: <绝对路径>]`：与客户端 `content.dart` 的占位正则同构。 */
const HANDOFF_MARKER = /\[Image: source:\s*([^\]\n]+?)\s*\]/g

/** Markdown 图片语法 `![](<路径>)`：助手更自然写这种，一并收。 */
const MARKDOWN_IMAGE = /!\[[^\]\n]*\]\(\s*([^)\s]+)\s*\)/g

/** 单张图上限。手机端一屏也放不下更大的，超过就按「没有这张图」处理。 */
const MAX_BYTES = 16 * 1024 * 1024

/** 索引条数上限：超了按插入顺序淘汰最老的（历史重读会按需重建）。 */
const MAX_ENTRIES = 256

/** 图片投影选项：`baseDir` 有值时把 markdown 图片目标里的相对路径按会话 cwd 解析。 */
export interface ImageProjectionOptions {
  baseDir?: string
}

interface SyntheticAttachment {
  path: string
  mediaType: string
  bytes: number
  /** 允许读这张图的会话（授权按会话归属，不是全局共享）。 */
  sessions: Set<string>
}

/** attachmentId（`sha256:<hex>`）→ 字节来源。 */
const registry = new Map<string, SyntheticAttachment>()

/** 同一文件在同一秒内重读不重复算哈希：`path:mtime:size` → attachmentId。 */
const byPath = new Map<string, string>()

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function remember(entry: SyntheticAttachment, attachmentId: string): void {
  if (registry.size >= MAX_ENTRIES) {
    const oldest = registry.keys().next().value
    if (oldest !== undefined) registry.delete(oldest)
  }
  registry.set(attachmentId, entry)
}

/**
 * 把一条本地图片登记成可下发的附件。
 *
 * 返回 undefined 表示「这张图用不了」：路径不是绝对路径、文件不存在、不是普通文件、
 * 超过体积上限、或者字节认不出是图片。所有失败都**静默降级**（消息里保留原文），
 * 不让一条坏路径把整次历史读取打断。
 */
export async function registerAssistantImage(
  sessionId: string,
  rawPath: string,
): Promise<string | undefined> {
  const path = rawPath.trim()
  if (path === '' || !isAbsolute(path)) return undefined
  let info
  try {
    info = await stat(path)
  } catch {
    return undefined
  }
  if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES) return undefined

  const cacheKey = `${path}:${info.mtimeMs}:${info.size}`
  const cached = byPath.get(cacheKey)
  if (cached !== undefined) {
    registry.get(cached)?.sessions.add(sessionId)
    return cached
  }

  // 只读前 12 字节做嗅探，再**流式**算哈希：原先 `readFile` 会把整张图搬进一个 Buffer，
  // 一批历史消息里几十张落地图同时登记就是几十份常驻（MAX_BYTES 是 32 MiB，一张就够呛）。
  // 体积闸门在上面的 `stat` 就判过了，这里只负责「认出类型」和「算出 id」。
  const header = Buffer.alloc(12)
  let headerBytes = 0
  try {
    const handle = await open(path, 'r')
    try {
      headerBytes = (await handle.read(header, 0, header.length, 0)).bytesRead
    } finally {
      await handle.close()
    }
  } catch {
    return undefined
  }
  if (headerBytes === 0) return undefined
  const mediaType = sniffMediaType(header.subarray(0, headerBytes))
  if (mediaType === undefined) return undefined

  let digest: string
  try {
    const hash = createHash('sha256')
    await pipeline(createReadStream(path), hash)
    digest = hash.digest('hex')
  } catch {
    return undefined
  }
  const attachmentId = `sha256:${digest}`
  remember({ path, mediaType, bytes: info.size, sessions: new Set([sessionId]) }, attachmentId)
  byPath.set(cacheKey, attachmentId)
  return attachmentId
}

/**
 * 登记一张**已经落盘**的桥合成图片。
 *
 * 与 `registerAssistantImage` 的区别：那个函数从「本地路径」出发，自己算哈希、
 * 读字节、嗅探类型；这个函数是给**已经知道字节与哈希**的调用方用的
 * （`phone-photo-store.ts` 的 `photos.select` 兜底：手机已经把图选好了，
 * 字节就在手上，再读一遍文件是白读）。
 *
 * 返回 undefined 表示没登记成（路径不是绝对路径等）。
 */
export function rememberAssistantImage(
  sessionId: string,
  filePath: string,
  mediaType: string,
  bytes: number,
  attachmentId: string,
): string | undefined {
  if (!isAbsolute(filePath) || bytes <= 0) return undefined
  remember({ path: filePath, mediaType, bytes, sessions: new Set([sessionId]) }, attachmentId)
  return attachmentId
}

/**
 * 取一张桥合成附件的字节。
 *
 * `readAttachment` 在调内核之前先问这里：命中就直接回，未命中才走内核
 * （用户上传的图仍然按老路走，语义不变）。
 */
export function lookupSyntheticAttachment(
  sessionId: string,
  attachmentId: string,
): { path: string; mediaType: string } | undefined {
  const entry = registry.get(attachmentId)
  if (entry === undefined || !entry.sessions.has(sessionId)) return undefined
  return { path: entry.path, mediaType: entry.mediaType }
}

/** 把一段文本拆成「去掉图片标记的文本」+「标记里的路径（按出现顺序）」。 */
export function splitImageMarkers(text: string): { text: string; paths: string[] } {
  const paths: string[] = []
  let stripped = text
  for (const pattern of [HANDOFF_MARKER, MARKDOWN_IMAGE]) {
    pattern.lastIndex = 0
    stripped = stripped.replace(pattern, (_match, path: string) => {
      paths.push(path)
      return ''
    })
  }
  return {
    text: stripped.replace(/\n{3,}/g, '\n\n').trim(),
    paths,
  }
}

/**
 * 把正文里的图片路径变成绝对路径：绝对路径原样，相对路径只在给了会话 cwd 时解析。
 *
 * 相对路径是真实写法（出图流程 `![](data/_vimtmp/preview.png)`，2026-12-01 真机）；
 * 但基准只有历史入口知道（`ChatSessionView.cwdAbsolute`），所以没有 baseDir 就跳过 ——
 * 猜基准的后果是显示一张同名但错误的图，比不显示更糟。
 */
function absoluteImagePath(path: string, options: ImageProjectionOptions): string | undefined {
  if (isAbsolute(path)) return path
  if (options.baseDir === undefined) return undefined
  return resolveMediaPath(path, options.baseDir)
}

async function expandEvent(sessionId: string, event: unknown, options: ImageProjectionOptions): Promise<unknown> {
  if (!record(event)) return event
  // 历史里每条事件是**包装过的**：`{event:{type:'assistant/message', …}}`
  // （REST `/chat/sessions/{id}/messages` 与 WS history 同构；dsh-Chat 的
  // `history_page.dart` 就是按 `e['event']` 解的），WS 事件流那一路还多一层
  // `type:'event'`。早先这里只认扁平形状，于是真机上一个图片块都长不出来：
  // 助手正文里的 `[Image: source: …]` / `![](…)` 只能被 markdown 渲染器当成坏图。
  //
  // 处理方式是「剥一层、投影、再包回去」—— 外层字段（`type`/`event`）原样保留，
  // 客户端继续按 `event.event` 解，所以这是纯加性的。
  //
  // 判据是「内层像一条事件」：内层是对象且它的 `type` 是字符串。扁平形状
  // （`{type:'assistant/message', …}`）没有 `event` 字段，自然走不到这里。
  const inner = event.event
  if (record(inner) && typeof inner.type === 'string') {
    const expanded = await expandEvent(sessionId, inner, options)
    return expanded === inner ? event : { ...event, event: expanded }
  }
  if (event.type !== 'assistant/message') return event
  const data = event.data
  if (!record(data)) return event
  const message = data.message
  if (!record(message)) return event
  // 内核历史里 `content` 有时是**纯字符串**（不是块数组）—— `hasReplyContentOf`
  // 就是为这个形状留了分支。早先这里只认数组，于是这类消息一个图片块都长不出来。
  // 统一转成「一个 text 块 + 追加的图片块」，形状与数组分支一致。
  if (typeof message.content === 'string') {
    const split = splitImageMarkers(message.content)
    if (split.paths.length === 0) return event
    const ids: string[] = []
    for (const path of split.paths) {
      const absolute = absoluteImagePath(path, options)
      const id = absolute === undefined ? undefined : await registerAssistantImage(sessionId, absolute)
      if (id !== undefined) ids.push(id)
    }
    if (ids.length === 0) return event
    const content: unknown[] = []
    if (split.text !== '') content.push({ type: 'text', text: split.text })
    for (const attachmentId of ids) content.push({ type: 'image', attachment: { attachmentId } })
    return { ...event, data: { ...data, message: { ...message, content } } }
  }
  if (!Array.isArray(message.content)) return event

  let changed = false
  const content: unknown[] = []
  for (const block of message.content) {
    if (!record(block) || block.type !== 'text' || typeof block.text !== 'string') {
      content.push(block)
      continue
    }
    const split = splitImageMarkers(block.text)
    if (split.paths.length === 0) {
      content.push(block)
      continue
    }
    const ids: string[] = []
    for (const path of split.paths) {
      const absolute = absoluteImagePath(path, options)
      const id = absolute === undefined ? undefined : await registerAssistantImage(sessionId, absolute)
      if (id !== undefined) ids.push(id)
    }
    if (ids.length === 0) {
      content.push(block)
      continue
    }
    changed = true
    if (split.text !== '') content.push({ ...block, text: split.text })
    for (const attachmentId of ids) content.push({ type: 'image', attachment: { attachmentId } })
  }
  if (!changed) return event

  return { ...event, data: { ...data, message: { ...message, content } } }
}

/**
 * 扫一遍历史事件，把助手消息里的图片标记换成图片块。
 *
 * 同步地返回原数组（没有可换的）或一份新数组（有替换），调用方不必关心差异拷贝。
 */
export async function expandAssistantImages(
  sessionId: string,
  events: readonly unknown[],
  options: ImageProjectionOptions = {},
): Promise<unknown[]> {
  let changed = false
  const out: unknown[] = []
  for (const event of events) {
    const next = await expandEvent(sessionId, event, options)
    if (next !== event) changed = true
    out.push(next)
  }
  return changed ? out : [...events]
}
