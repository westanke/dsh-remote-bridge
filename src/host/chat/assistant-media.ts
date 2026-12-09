/**
 * 助手消息里的媒体路径：把正文里点名的绝对路径投影成客户端认识的媒体块。
 *
 * ## 与图片投影（assistant-images.ts）的分工
 *
 * 图片走「桥侧读字节 + attachmentId」路线（ADR-0011 路线 1）：一次
 * `GET /api/v1/attachments/{id}` 就能取，手机弱网下少一次往返。
 *
 * 视频 / 音频 / 矢量图这类**大文件**不适合塞进附件索引：16 MiB 的读盘与
 * 内存登记只为了播 10 秒视频并不划算，而且客户端本来就有
 * `/roots/resolve` → `/roots/{rootId}/content` 这条带 Range 的取字节通道
 * （`dsh-Chat` 的 `media_player.dart` 就是按 Range 边下边播）。
 *
 * 所以这里只做**文本层投影**（ADR-0011 路线 2 的语义）：
 *
 *     {type:'media', mediaType:'video/mp4', path:'/abs/a.mp4', name:'a.mp4'}
 *
 * 不碰文件系统 —— 块里的路径是否可读，由客户端取字节那一步回答（授权仍在
 * 服务端做：`roots/resolve` 只认授权根内的路径）。这正是 ADR-0011 顾虑的
 * 「把读文件意图摊到客户端」，所以本模块**只收窄到媒体扩展名**，
 * 且块里不带 attachmentId，不与图片路线抢同一段文本。
 *
 * ## 形状与包装
 *
 * 历史事件的两种包装（`{event:{…}}` 与扁平）与字符串正文，都按
 * `assistant-images.ts` 同一套办法处理：剥一层、投影、再包回去。
 * 只在 `assistant/message` 上生效，用户消息里的路径不动（用户自己写的路径
 * 未必是「想让你播」）。
 */

import { isAbsolute, relative, resolve, sep } from 'node:path'

/** 媒体扩展名 → MIME。只收客户端有渲染器或明确降级为文件行的类型。 */
const MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  // 视频
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['webm', 'video/webm'],
  ['mkv', 'video/x-matroska'],
  ['avi', 'video/x-msvideo'],
  // 音频
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['wav', 'audio/wav'],
  ['flac', 'audio/flac'],
  ['ogg', 'audio/ogg'],
  ['opus', 'audio/opus'],
  // 矢量图：位图有图片投影走附件，svg 只是文本，客户端按图片渲染
  ['svg', 'image/svg+xml'],
])

/** 单条消息最多投影几条：一条回复里贴十几条路径多半是日志，不是要给手机看的素材。 */
const MAX_PER_MESSAGE = 8

/**
 * 绝对路径 + 媒体扩展名。
 *
 * - POSIX：`/` 开头；Windows：`C:/…` 或 `C:\…`（历史数据里两种都有）。
 * - 排除 URL（`http://` 中间那两段斜杠）与盘符后没有斜杠的情况。
 * - 结尾用「扩展名 + 非路径字符或行尾」收口，避免把 `a.mp4.bak` 认成 mp4。
 */
const MEDIA_PATH = /(?<![\w:/])(?:[A-Za-z]:[\\/]|\/)(?:[^\s'"`<>|*?\n]|\\ )+?\.([A-Za-z0-9]{1,8})(?![\w.])/g

/** markdown 图片/链接：`![alt](target)` / `[label](target)`，允许 `<…>` 与可选标题。 */
const MARKDOWN_TARGET = /(!?)\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)/g

/** `file://` 前缀的裸写法（`file:///D:/x.mp4`）。 */
const FILE_URL = /file:\/\/[^\s'"`<>|*?\n]+/gi

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 扩展名（小写）→ MIME；不是媒体返回 undefined。 */
function mediaTypeOf(path: string): string | undefined {
  const dot = path.lastIndexOf('.')
  if (dot < 0 || dot === path.length - 1) return undefined
  const ext = path.slice(dot + 1).toLowerCase()
  return MEDIA_TYPES.get(ext)
}

/** 路径里的空格常被写成 `\ `；统一回正斜杠（客户端口径），并去掉转义空格的反斜杠。 */
function canonicalPath(raw: string): string {
  return raw.replace(/\\ /g, ' ').replace(/\\/g, '/')
}

/** 绝对路径（POSIX `/…` 或 Windows `C:/…` / `C:\\…`）。 */
function isAbsoluteWire(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)
}

/**
 * 相对媒体路径 → 会话 cwd 下的绝对路径（`/` 分隔）。
 *
 * 越出 cwd（`../..`、绝对路径、空基准）返回 undefined：解析出来客户端也会以
 * `PATH_OUTSIDE_ROOTS` 拒掉，不如不给块。已知取舍：会话换过根时，旧消息里的
 * 相对路径会用「今天的 cwd」当基准（历史里没有记录当时的 cwd），可能指到新根下的
 * 同名文件 —— 这比「相对路径一律不显示」划算（交付脚本/出图流程常写相对路径）。
 */
export function resolveMediaPath(ref: string, baseDir: string): string | undefined {
  const base = baseDir.trim()
  if (base === '') return undefined
  if (isAbsoluteWire(ref)) return undefined
  const root = resolve(base)
  const absolute = resolve(root, ...ref.split('/'))
  const rel = relative(root, absolute)
  if (rel === '') return undefined
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined
  return absolute.replace(/\\/g, '/')
}

/** 候选串清理：去 `file://`、解码、去尾随标点、反斜杠归一到 `/`。 */
function cleanupCandidate(raw: string): string | undefined {
  let value = raw.trim()
  if (value === '') return undefined
  if (value.toLowerCase().startsWith('file://')) {
    value = value.slice('file://'.length)
    try {
      value = decodeURIComponent(value)
    } catch {
      // 孤立的 `%`（正文里写 100%.mp4）解不开就原样留着。
    }
    value = value.replace(/^\/+/, '/')
  }
  // `file:///D:/x` → `/D:/x`，Windows 上这种多一个斜杠的写法必须还原。
  value = value.replace(/^\/([A-Za-z]:[\\/])/, '$1')
  value = value.replace(/[.,;:!?]+$/, '')
  if (value === '') return undefined
  return value.replace(/\\/g, '/')
}

function baseNameOf(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? path : path.slice(slash + 1)
}

export interface MediaRef {
  path: string
  name: string
  mediaType: string
}

/** 投影选项：`baseDir` 有值才会解析 markdown 目标里的**相对**路径（会话 cwd）。 */
export interface MediaProjectionOptions {
  baseDir?: string
}

/**
 * 从一段文本里挑出媒体路径，并把这些路径从文本里去掉。
 *
 * 去掉的理由与图片一致：正文里那行路径本身就是「给客户端的取件指令」，
 * 投影成卡片后再留着裸路径等于同一内容显示两遍。句子中间提到的路径会被
 * 删成空档（保留两侧文字），与图片标记的处理相同。
 */
export function splitMediaPaths(text: string, options: MediaProjectionOptions = {}): { text: string; refs: MediaRef[] } {
  const refs: MediaRef[] = []
  const seen = new Set<string>()
  const addRef = (path: string): boolean => {
    if (refs.length >= MAX_PER_MESSAGE) return false
    const mediaType = mediaTypeOf(path)
    if (mediaType === undefined) return false
    if (seen.has(path)) return true
    seen.add(path)
    refs.push({ path, name: baseNameOf(path), mediaType })
    return true
  }

  // ① markdown 图片/链接目标：明确引用，允许相对路径（按会话 cwd 解析）。
  let stripped = text.replace(MARKDOWN_TARGET, (match: string, bang: string, label: string, angle: string | undefined, plain: string | undefined) => {
    const cleaned = cleanupCandidate(angle ?? plain ?? '')
    if (cleaned === undefined) return match
    const absolute = isAbsoluteWire(cleaned)
      ? cleaned
      : options.baseDir === undefined ? undefined : resolveMediaPath(cleaned, options.baseDir)
    if (absolute === undefined) return match
    if (!addRef(absolute)) return match
    // 图片语法整段删掉（留着 `![]()` 是坏图）；链接保留可读的 label 文字。
    return bang === '!' ? '' : label
  })

  // ② `file://` 前缀的绝对写法：裸路径那支的左定界符不含半角冒号，收不到。
  stripped = stripped.replace(FILE_URL, (match: string) => {
    const cleaned = cleanupCandidate(match)
    if (cleaned === undefined) return match
    return addRef(cleaned) ? '' : match
  })

  // ③ 正文裸绝对路径。
  stripped = stripped.replace(MEDIA_PATH, (match: string, ext: string, offset: number, whole: string) => {
    const mediaType = MEDIA_TYPES.get(ext.toLowerCase())
    if (mediaType === undefined) return match
    // `../../etc/x.mp4` 这类相对片段：正则从中间的 `/` 起匹配，前面紧邻 `..`。
    // 裸路径只认绝对路径，相对路径必须走 markdown 目标那支（有 cwd 基准才解析）。
    const before = whole.slice(Math.max(0, offset - 2), offset)
    if (before === '..' || before === '.' || /^\.[\w.-]?$/.test(before)) return match
    // 相对路径不会被误伤：正则要求盘符或根斜杠；但 `http://x/a.mp4` 里
    // 那段 `/a.mp4` 也会匹配 —— 交由「前面是 `:` 或 `/`」的断言挡掉（见正则）。
    if (refs.length >= MAX_PER_MESSAGE) return match
    const path = canonicalPath(match)
    if (!addRef(path)) return match
    return ''
  })
  stripped = stripped.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { text: stripped, refs }
}

function mediaBlocks(refs: readonly MediaRef[]): unknown[] {
  return refs.map((ref) => ({
    type: 'media',
    mediaType: ref.mediaType,
    path: ref.path,
    name: ref.name,
  }))
}

/** 把一个 text 块换成「去路径后的 text 块 + 媒体块」。 */
function rewriteTextBlock(text: string, options: MediaProjectionOptions): { text: string; refs: MediaRef[] } {
  return splitMediaPaths(text, options)
}

function expandEvent(event: unknown, options: MediaProjectionOptions): unknown {
  if (!record(event)) return event
  const inner = event.event
  if (record(inner) && typeof inner.type === 'string') {
    const expanded = expandEvent(inner, options)
    return expanded === inner ? event : { ...event, event: expanded }
  }
  if (event.type !== 'assistant/message') return event
  const data = event.data
  if (!record(data)) return event
  const message = data.message
  if (!record(message)) return event

  // 字符串正文：拆成「一个 text 块 + 媒体块」。
  if (typeof message.content === 'string') {
    const split = rewriteTextBlock(message.content, options)
    if (split.refs.length === 0) return event
    const content: unknown[] = []
    if (split.text !== '') content.push({ type: 'text', text: split.text })
    content.push(...mediaBlocks(split.refs))
    return { ...event, data: { ...data, message: { ...message, content } } }
  }
  if (!Array.isArray(message.content)) return event

  let changed = false
  const content: unknown[] = []
  for (const block of message.content) {
    if (!record(block)) {
      content.push(block)
      continue
    }
    // 图片块已经由 assistant-images 投影完；媒体块可能来自上游，不重复处理。
    if (block.type !== 'text' || typeof block.text !== 'string') {
      content.push(block)
      continue
    }
    const split = rewriteTextBlock(block.text, options)
    if (split.refs.length === 0) {
      content.push(block)
      continue
    }
    changed = true
    if (split.text !== '') content.push({ ...block, text: split.text })
    content.push(...mediaBlocks(split.refs))
  }
  if (!changed) return event
  return { ...event, data: { ...data, message: { ...message, content } } }
}

/**
 * 扫一遍历史事件，把助手消息里的媒体路径换成 `{type:'media'}` 块。
 *
 * 与 `expandAssistantImages` 一样：没有可换的就返回原数组。
 */
export function expandAssistantMedia(
  events: readonly unknown[],
  options: MediaProjectionOptions = {},
): unknown[] {
  let changed = false
  const out: unknown[] = []
  for (const event of events) {
    const next = expandEvent(event, options)
    if (next !== event) changed = true
    out.push(next)
  }
  return changed ? out : [...events]
}
