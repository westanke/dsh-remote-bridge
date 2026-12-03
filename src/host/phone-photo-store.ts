/**
 * `photos.select` 的兜底存图（issue IKZX7G）。
 *
 * ## 为什么需要这一层
 *
 * 网关 v0.12.2 的 `photos.select` 把手机选中的图交给内核附件存储
 * （`ctx.attachments.saveImages`），字节由内核托管、引用是 opaque 的
 * `attachmentId`。桥这边 `attachments` 是**可选服务**（随
 * `@deepseek-ai/dsh-attachment` 插件提供），缺席时若直接报错，
 * 「让手机替我选一张图发出来」这件事就完全不可用。
 *
 * ## 兜底的语义
 *
 * 落点与桥既有的图片交接面**完全一致**（这是读回路径能认得它的前提）：
 * 会话工作目录下的 `.dsh-images/`（`HANDOFF_FILE_NAME` 命名），
 * 解析不出工作目录时退回插件私有目录（`imageHandoffDir`）。
 * 登记走 `assistant-images.ts` 的内存索引 —— 桥重启后索引清空，
 * 但文件仍在磁盘上，历史每次重读都会重新登记（与助手图片同纪律）。
 *
 * ## 尺寸从哪来
 *
 * 附件引用（`ImageAttachmentRef`）要求 `width` / `height`。内核附件服务是
 * 解码后给的；兜底路径没有解码器，于是**按文件头解析** PNG / JPEG / GIF /
 * WebP 的尺寸。解析不出就填 0 —— 客户端按 0 渲染成占位，不影响字节下载。
 *
 * ## 不做什么
 *
 * 不做 EXIF 旋转、不做缩放、不做重编码：这里的产物是「手机已经选好的那张图」，
 * 原样落盘即可，任何二次处理都会让用户看到的图和手机里不一样。
 */

import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HANDOFF_MEDIA_TYPES, sniffMediaType } from './image-handoff.ts'
import { rememberAssistantImage } from './chat/assistant-images.ts'

/** 兜底存图的落点解析：与桥既有图片交接面同一套。 */
export interface PhonePhotoStoreOptions {
  /** 会话工作目录解析（拿不到就退回 fallbackDir）。 */
  resolveSessionDir: (sessionId: string) => Promise<string | undefined>
  /** 解析不出工作目录时的兜底目录。 */
  fallbackDir: string
  /** 图片交接子目录名（`.dsh-images`）。 */
  subdir: string
}

/** 一张存好的图的引用（形状与内核 `ImageAttachmentRef` 一致）。 */
export interface StoredPhonePhoto {
  attachmentId: string
  mediaType: string
  bytes: number
  width: number
  height: number
  name?: string
}

/** 文件扩展名 → 媒体类型（与桥图片交接面同一张表）。 */
const MEDIA_TYPE_BY_EXT = new Map<string, string>(
  Object.entries(HANDOFF_MEDIA_TYPES).map(([ext, mediaType]) => [ext.toLowerCase(), mediaType]),
)

/**
 * 扩展名：按字节实际类型判定（嗅探优先），认不出就按 png 存。
 *
 * 存成 png 是不精确的（文件仍是原格式），但 `HANDOFF_FILE_NAME` 的白名单
 * 要求扩展名在图片列表里 —— 认不出类型时宁可给一个**读侧认得的**名字，
 * 也不写一个会被读侧正则拒掉的名字。
 */
function extensionOf(mediaType: string): string {
  const found = [...MEDIA_TYPE_BY_EXT.entries()].find(([, value]) => value === mediaType)
  return found?.[0] ?? 'png'
}

/** PNG 尺寸：IHDR 在字节 16..24。 */
function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** GIF 尺寸：逻辑屏宽高在小端 6..10。 */
function gifSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 10) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
}

/** JPEG 尺寸：逐段找 SOF0..SOF15（跳过 DHT/DQT 之类）。 */
function jpegSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  let offset = 2
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = bytes[offset + 1]
    if (marker === undefined) return undefined
    // SOF 段（0xc0..0xcf）里 0xc4/0xc8/0xcc 不是尺寸段。
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) }
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const length = view.getUint16(offset + 2)
    if (length < 2) return undefined
    offset += 2 + length
  }
  return undefined
}

/** WebP 尺寸：VP8 / VP8L / VP8X 三种容器。 */
function webpSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0)
  if (tag === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  if (tag === 'VP8L') {
    const bits = view.getUint32(21, true)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (tag === 'VP8X') {
    return { width: (view.getUint16(24, true) & 0xffffff) + 1, height: (view.getUint16(26, true) & 0xffffff) + 1 }
  }
  return undefined
}

/** 按字节头解析图片尺寸；认不出就 0×0。 */
export function photoDimensions(bytes: Uint8Array, mediaType: string): { width: number; height: number } {
  try {
    if (mediaType === 'image/png') return pngSize(bytes) ?? { width: 0, height: 0 }
    if (mediaType === 'image/gif') return gifSize(bytes) ?? { width: 0, height: 0 }
    if (mediaType === 'image/jpeg') return jpegSize(bytes) ?? { width: 0, height: 0 }
    if (mediaType === 'image/webp') return webpSize(bytes) ?? { width: 0, height: 0 }
  } catch {
    // 尺寸是**可选信息**：解析失败不影响字节落盘。
  }
  return { width: 0, height: 0 }
}

/**
 * 存一张手机选中的图，返回可供下发的附件引用。
 *
 * 失败（字节为空 / 认不出是图片 / 落盘失败）一律抛错 —— 调用方
 * （`phone-tools`）会把它变成工具错误，而不是假装成功。
 */
export async function savePhonePhoto(
  options: PhonePhotoStoreOptions,
  sessionId: string,
  data: Uint8Array,
  declaredMediaType: string,
  name?: string,
): Promise<StoredPhonePhoto> {
  if (data.byteLength === 0) throw new Error('invalid_request')
  const mediaType = sniffMediaType(data.subarray(0, 12)) ?? declaredMediaType
  if (mediaType === undefined || !mediaType.startsWith('image/')) throw new Error('invalid_request')
  const digest = createHash('sha256').update(data).digest('hex')
  const fileName = `${digest}.${extensionOf(mediaType)}`
  const sessionDir = await options.resolveSessionDir(sessionId)
  const targetDir = sessionDir === undefined
    ? options.fallbackDir
    : join(sessionDir, options.subdir)
  await mkdir(targetDir, { recursive: true })
  const filePath = join(targetDir, fileName)
  await writeFile(filePath, data)
  const { width, height } = photoDimensions(data, mediaType)
  // attachmentId 沿用桥既有合成附件的形态：`sha256:<hex>`（与助手图片同一族）。
  const attachmentId = `sha256:${digest}`
  if (rememberAssistantImage(sessionId, filePath, mediaType, data.byteLength, attachmentId) === undefined) {
    throw new Error('internal')
  }
  return {
    attachmentId,
    mediaType,
    bytes: data.byteLength,
    width,
    height,
    ...(name === undefined ? {} : { name }),
  }
}
