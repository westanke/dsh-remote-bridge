/**
 * 图片分块上传/下载 WS 处理器（/ws/mobile），issue IL00L0。
 *
 * 为什么图片要与文件分两条路（`ws-file-transfer.ts` 是文件那条）：
 *
 * 1. **授权面不同**。文件属**授权根**（roots），路径在根下；图片属**会话**
 *    （attachments），归属靠 sessionId。两者判据不能混用，所以帧类型、
 *    scope 与归属校验都分开。
 * 2. **零膨胀**。base64 那条路把 N 字节放大成 1.33N 的字符串，再被 JSON
 *    转义一次；1 MiB 的图会变成 1.33 MiB 的字符串，桥进程峰值实测放大到
 *    5.67 倍（100 MiB → 567 MiB）。桥跑在宿主进程里 —— 涨爆的是宿主。
 *
 * 帧面：
 * - 上传：`image-upload-open`（预检 + spool）→ 二进制块（裸字节，offset 连续）
 *   → `image-upload-finish`（校验 SHA-256 + 交给内核换**图片形态**凭证）。
 *   中途的块确认走 `image-upload-chunk-accepted` 文本帧（与文件那条同构：
 *   元信息走文本、字节走二进制）。
 * - 下载：`image-download-open`（按会话 + attachmentId 取字节）→
 *   `image-download-read`（按 offset 读下一块）→ 二进制块下发。
 *
 * 回落：宿主没有流式图片上传能力时，`image-upload-finish` 回落成 base64
 * 内联（客户端把图当 `image` 内容块直接发消息）—— 桥把这一点如实回给客户端，
 * 由客户端决定，不在这里假装成功。
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, rm, stat, type FileHandle } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import type { Principal } from '../shared/contracts.ts'
import type { WorkspaceDatabase } from './database.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'
import { isFileUploadStreamUnsupported } from './bridge/file-upload-stream.ts'
import {
  BINARY_KIND_IMAGE,
  BinarySequence,
  encodeBinaryChunk,
  type BinaryChunk,
} from './binary-framing.ts'

/** 图片域处理器的发送回调（与 ws-handler 的 sendFrame 同形）。 */
export type ImageSendFrame = SendFrame

/** 允许的图片媒体类型（内核附件服务只认这几类；其余走 base64 内联）。 */
const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** 单张图片上限（字节）。与内核 attachments.imageLimits 同量级，超了走 base64 回落。 */
export const DEFAULT_IMAGE_MAX_BYTES = 8 * 1024 * 1024

/** 每块字节上限（与文件块同档）。 */
export const DEFAULT_IMAGE_CHUNK_BYTES = 256 * 1024

/** 每连接并发图片上传上限。 */
export const DEFAULT_IMAGE_MAX_TRANSFERS = 4

/** 空闲回收时长（毫秒）。 */
const IDLE_TIMEOUT_MS = 2 * 60 * 1000

/** 上传中记录（按 imageId 定位归属）。 */
interface ImageUpload {
  id: string
  connectionKey: string
  sessionId: string
  name: string
  mediaType: string
  size: number
  sha256: string
  spoolPath: string
  handle: FileHandle
  offset: number
  hash: ReturnType<typeof createHash>
  busy: boolean
  lastActiveAt: number
}

/** 下载中记录。 */
interface ImageDownload {
  id: string
  connectionKey: string
  sessionId: string
  attachmentId: string
  mediaType: string
  bytes: Uint8Array
  offset: number
  lastActiveAt: number
}

/** 桥侧 chat 适配器的最小面（与 ws-file-transfer 的 ChatAdapterLike 同构）。 */
export interface ImageChatAdapterLike {
  isSessionAuthorized(principal: Principal, sessionId: string): Promise<boolean>
  /**
   * 取回图片字节（Uint8Array，不是 base64）。会话归属由桥侧 requireSession
   * 与内核归属闸共同把关。
   */
  readAttachment(
    principal: Principal,
    sessionId: string,
    attachmentId: string,
  ): Promise<{ bytes: Uint8Array; mediaType: string }>
  /**
   * 流式上传图片（**可选**）：宿主没有这条能力时整个方法缺席，
   * 本层回落成 base64 内联。
   */
  uploadImageStream?(
    principal: Principal,
    sessionId: string,
    data: AsyncIterable<Uint8Array>,
    mediaType: string,
    name?: string,
  ): Promise<{
    receiptId: string
    image: { attachmentId: string; mediaType: string; bytes: number; width?: number; height?: number; name?: string }
  }>
}

const HEX_SHA256 = /^[a-fA-F0-9]{64}$/
const LEAF_NAME = /^[^\x00-\x1f\x7f/\\]+$/

function failure(code: string, message: string, requestType: string, extra: Record<string, unknown> = {}): { kind: 'error'; data: Record<string, unknown> } {
  return { kind: 'error', data: { code, message, requestType, ...extra } }
}

function requireString(frame: ClientFrame, key: string): string | undefined {
  const value = frame[key]
  return typeof value === 'string' ? value : undefined
}

/** 图片分块传输处理器（一个实例服务全部连接，按 connectionKey 隔离归属）。 */
export class ImageTransferHandler {
  private readonly uploads = new Map<string, ImageUpload>()
  private readonly downloads = new Map<string, ImageDownload>()
  private readonly binarySequence = new BinarySequence()
  private readonly spoolDir: string

  constructor(
    private readonly database: WorkspaceDatabase,
    private readonly chat: ImageChatAdapterLike,
    private readonly options: {
      imageMaxBytes?: number
      imageChunkBytes?: number
      imageMaxTransfers?: number
    } = {},
  ) {
    this.imageMaxBytes = options.imageMaxBytes ?? DEFAULT_IMAGE_MAX_BYTES
    this.imageChunkBytes = options.imageChunkBytes ?? DEFAULT_IMAGE_CHUNK_BYTES
    this.imageMaxTransfers = options.imageMaxTransfers ?? DEFAULT_IMAGE_MAX_TRANSFERS
    this.spoolDir = join(database.dataDir, 'image-uploads')
  }

  private readonly imageMaxBytes: number
  private readonly imageChunkBytes: number
  private readonly imageMaxTransfers: number

  /** 处理图片域文本帧。返回 true 表示已认领。 */
  async handle(
    principal: Principal,
    frame: ClientFrame,
    connectionKey: string,
    reply: ImageSendFrame,
    replyBinary?: (payload: Buffer) => void,
  ): Promise<boolean> {
    switch (frame.type) {
      case 'image-upload-open':
        await this.uploadOpen(principal, frame, connectionKey, reply)
        return true
      case 'image-upload-finish':
        await this.uploadFinish(principal, frame, connectionKey, reply)
        return true
      case 'image-upload-cancel':
        this.uploadCancel(frame, connectionKey, reply)
        return true
      case 'image-download-open':
        await this.downloadOpen(principal, frame, connectionKey, reply)
        return true
      case 'image-download-read':
        await this.downloadRead(principal, frame, connectionKey, reply, replyBinary)
        return true
      default:
        return false
    }
  }

  /**
   * 处理入站二进制块（图片上传块）。
   *
   * 归属校验与文件那条同源：imageId 必须属于这条连接、offset 必须连续、
   * 块大小在上限内、累计不超声明大小。
   */
  async handleBinaryChunk(
    principal: Principal,
    chunk: BinaryChunk,
    connectionKey: string,
    reply: ImageSendFrame,
  ): Promise<boolean> {
    if (chunk.header.kind !== BINARY_KIND_IMAGE) {
      return false
    }
    if (!principal.scopes.has('files.write')) {
      reply(failure('FORBIDDEN_SCOPE', 'image upload needs files.write scope.', 'image-chunk'))
      return true
    }
    const upload = this.uploads.get(chunk.header.id)
    if (upload === undefined || upload.connectionKey !== connectionKey) {
      reply(failure('image-upload-not-found', 'upload is unknown or belongs to another connection', 'image-chunk'))
      return true
    }
    if (upload.busy) {
      reply(failure('image-upload-busy', 'an image upload operation is already in progress', 'image-chunk'))
      return true
    }
    if (chunk.header.offset !== upload.offset) {
      reply(failure('image-upload-offset', 'offset must equal the next expected byte', 'image-chunk'))
      return true
    }
    const bytes = chunk.payload
    if (bytes.length === 0 || bytes.length > this.imageChunkBytes) {
      reply(failure('image-upload-invalid-data', 'chunk must be nonempty and within chunkBytes', 'image-chunk'))
      return true
    }
    if (upload.offset + bytes.length > upload.size) {
      reply(failure('image-upload-size', 'chunk exceeds declared size', 'image-chunk'))
      return true
    }
    upload.busy = true
    try {
      let written = 0
      while (written < bytes.length) {
        const result = await upload.handle.write(bytes, written, bytes.length - written, upload.offset + written)
        if (result.bytesWritten <= 0) {
          await this.closeUpload(upload.id)
          reply(failure('image-upload-write-failed', 'upload write made no progress', 'image-chunk'))
          return true
        }
        written += result.bytesWritten
      }
      upload.hash.update(bytes)
      upload.offset += bytes.length
      upload.lastActiveAt = Date.now()
      reply({
        kind: 'image-upload-chunk-accepted',
        data: { imageId: upload.id, sessionId: upload.sessionId, nextOffset: upload.offset },
      })
    } finally {
      upload.busy = false
    }
    return true
  }

  /** 连接关闭：中止该连接持有的全部图片传输并清理 spool。 */
  async closeConnection(connectionKey: string): Promise<void> {
    for (const [id, upload] of [...this.uploads]) {
      if (upload.connectionKey !== connectionKey) continue
      await this.closeUpload(id)
    }
    for (const [id, download] of [...this.downloads]) {
      if (download.connectionKey !== connectionKey) continue
      this.downloads.delete(id)
    }
  }

  /** 空闲回收。 */
  async expire(now = Date.now()): Promise<void> {
    for (const [id, upload] of [...this.uploads]) {
      if (now - upload.lastActiveAt > IDLE_TIMEOUT_MS) await this.closeUpload(id)
    }
    for (const [id, download] of [...this.downloads]) {
      if (now - download.lastActiveAt > IDLE_TIMEOUT_MS) this.downloads.delete(id)
    }
  }

  // ───────────────────────── 上传 ─────────────────────────

  private async uploadOpen(
    principal: Principal,
    frame: ClientFrame,
    connectionKey: string,
    reply: ImageSendFrame,
  ): Promise<void> {
    const requestId = requireString(frame, 'requestId')
    const sessionId = requireString(frame, 'sessionId')
    const name = requireString(frame, 'name')
    const mediaType = requireString(frame, 'mediaType')
    const size = frame.size
    const sha256 = requireString(frame, 'sha256')
    if (requestId === undefined || sessionId === undefined || name === undefined || mediaType === undefined) {
      reply(failure('BAD_REQUEST', 'requestId, sessionId, name and mediaType are required.', 'image-upload-open'))
      return
    }
    if (!IMAGE_MEDIA_TYPES.has(mediaType)) {
      reply(failure('BAD_REQUEST', `unsupported image media type: ${mediaType}`, 'image-upload-open'))
      return
    }
    if (!LEAF_NAME.test(name) || name.length > 255) {
      reply(failure('BAD_REQUEST', 'name must be a leaf file name of at most 255 characters.', 'image-upload-open'))
      return
    }
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) {
      reply(failure('BAD_REQUEST', 'size must be a positive integer.', 'image-upload-open'))
      return
    }
    if (size > this.imageMaxBytes) {
      reply(failure('image-upload-too-large', 'image exceeds the configured size limit.', 'image-upload-open'))
      return
    }
    if (sha256 === undefined || !HEX_SHA256.test(sha256)) {
      reply(failure('BAD_REQUEST', 'sha256 must be 64 hexadecimal characters.', 'image-upload-open'))
      return
    }
    if (!principal.scopes.has('files.write')) {
      reply(failure('FORBIDDEN_SCOPE', 'image upload needs files.write scope.', 'image-upload-open'))
      return
    }
    if (!(await this.chat.isSessionAuthorized(principal, sessionId))) {
      reply(failure('session/not-found', 'session is not visible to this device.', 'image-upload-open'))
      return
    }
    let active = 0
    for (const upload of this.uploads.values()) {
      if (upload.connectionKey === connectionKey) active += 1
    }
    if (active >= this.imageMaxTransfers) {
      reply(failure('image-upload-busy', 'too many concurrent image uploads on this connection.', 'image-upload-open'))
      return
    }
    const id = randomUUID()
    const spoolPath = join(this.spoolDir, id)
    try {
      await mkdir(this.spoolDir, { recursive: true })
      const handle = await open(spoolPath, 'wx', 0o600)
      this.uploads.set(id, {
        id,
        connectionKey,
        sessionId,
        name,
        mediaType,
        size,
        sha256: sha256.toLowerCase(),
        spoolPath,
        handle,
        offset: 0,
        hash: createHash('sha256'),
        busy: false,
        lastActiveAt: Date.now(),
      })
    } catch {
      reply(failure('image-upload-failed', 'could not start the upload.', 'image-upload-open'))
      return
    }
    reply({
      kind: 'image-upload-opened',
      data: {
        requestId,
        imageId: id,
        sessionId,
        name,
        mediaType,
        size,
        chunkBytes: this.imageChunkBytes,
        maxBytes: this.imageMaxBytes,
        idleTimeoutMs: IDLE_TIMEOUT_MS,
      },
    })
  }

  private async uploadFinish(
    principal: Principal,
    frame: ClientFrame,
    connectionKey: string,
    reply: ImageSendFrame,
  ): Promise<void> {
    const requestId = requireString(frame, 'requestId')
    const imageId = requireString(frame, 'imageId')
    if (requestId === undefined || imageId === undefined) {
      reply(failure('BAD_REQUEST', 'requestId and imageId are required.', 'image-upload-finish'))
      return
    }
    const upload = this.uploads.get(imageId)
    if (upload === undefined || upload.connectionKey !== connectionKey) {
      reply(failure('image-upload-not-found', 'upload is unknown or belongs to another connection', 'image-upload-finish'))
      return
    }
    if (upload.offset !== upload.size) {
      reply(failure('image-upload-incomplete', 'not all bytes have been received.', 'image-upload-finish'))
      return
    }
    const digest = upload.hash.digest('hex')
    if (digest !== upload.sha256) {
      await this.closeUpload(imageId)
      reply(failure('image-upload-checksum', 'sha256 does not match the uploaded bytes.', 'image-upload-finish'))
      return
    }
    const uploadImageStream = this.chat.uploadImageStream
    if (uploadImageStream === undefined) {
      // 宿主不能流式图片上传：如实回「需要客户端内联 base64」，
      // 不在这里悄悄回落（回落要客户端改帧，桥无权替客户端改协议）。
      await this.closeUpload(imageId)
      reply({
        kind: 'image-upload-completed',
        data: {
          requestId,
          imageId,
          sessionId: upload.sessionId,
          name: upload.name,
          mediaType: upload.mediaType,
          bytes: upload.size,
          sha256: upload.sha256,
          fallback: 'inline-base64',
        },
      })
      return
    }
    try {
      const stream = createReadStream(upload.spoolPath)
      const result = await uploadImageStream.call(
        this.chat,
        principal,
        upload.sessionId,
        stream as unknown as AsyncIterable<Uint8Array>,
        upload.mediaType,
        upload.name,
      )
      await this.closeUpload(imageId)
      reply({
        kind: 'image-upload-completed',
        data: {
          requestId,
          imageId,
          sessionId: upload.sessionId,
          name: upload.name,
          mediaType: result.image.mediaType,
          bytes: result.image.bytes,
          width: result.image.width,
          height: result.image.height,
          receiptId: result.receiptId,
          attachmentId: result.image.attachmentId,
          sha256: upload.sha256,
        },
      })
    } catch (error) {
      await this.closeUpload(imageId)
      if (isFileUploadStreamUnsupported(error)) {
        reply({
          kind: 'image-upload-completed',
          data: {
            requestId,
            imageId,
            sessionId: upload.sessionId,
            name: upload.name,
            mediaType: upload.mediaType,
            bytes: upload.size,
            sha256: upload.sha256,
            fallback: 'inline-base64',
          },
        })
        return
      }
      // 系统错误不外泄细节（不回显绝对路径），只给可行动的码。
      reply(failure('image-upload-failed', 'the image could not be handed to the host.', 'image-upload-finish'))
    }
  }

  private uploadCancel(frame: ClientFrame, connectionKey: string, reply: ImageSendFrame): void {
    const requestId = requireString(frame, 'requestId')
    const imageId = requireString(frame, 'imageId')
    if (requestId === undefined || imageId === undefined) {
      reply(failure('BAD_REQUEST', 'requestId and imageId are required.', 'image-upload-cancel'))
      return
    }
    const upload = this.uploads.get(imageId)
    if (upload === undefined || upload.connectionKey !== connectionKey) {
      reply(failure('image-upload-not-found', 'upload is unknown or belongs to another connection', 'image-upload-cancel'))
      return
    }
    void this.closeUpload(imageId)
    reply({ kind: 'image-upload-cancelled', data: { requestId, imageId } })
  }

  private async closeUpload(id: string): Promise<void> {
    const upload = this.uploads.get(id)
    if (upload === undefined) return
    this.uploads.delete(id)
    try {
      await upload.handle.close()
    } catch {
      // 关闭失败不阻断清理。
    }
    try {
      await rm(upload.spoolPath, { force: true })
    } catch {
      // spool 清理失败只留下孤儿文件，不影响正确性。
    }
  }

  // ───────────────────────── 下载 ─────────────────────────

  private async downloadOpen(
    principal: Principal,
    frame: ClientFrame,
    connectionKey: string,
    reply: ImageSendFrame,
  ): Promise<void> {
    const requestId = requireString(frame, 'requestId')
    const sessionId = requireString(frame, 'sessionId')
    const attachmentId = requireString(frame, 'attachmentId')
    if (requestId === undefined || sessionId === undefined || attachmentId === undefined) {
      reply(failure('BAD_REQUEST', 'requestId, sessionId and attachmentId are required.', 'image-download-open'))
      return
    }
    if (!principal.scopes.has('files.read')) {
      reply(failure('FORBIDDEN_SCOPE', 'image download needs files.read scope.', 'image-download-open'))
      return
    }
    if (!(await this.chat.isSessionAuthorized(principal, sessionId))) {
      reply(failure('session/not-found', 'session is not visible to this device.', 'image-download-open'))
      return
    }
    let bytes: Uint8Array
    let mediaType: string
    try {
      const result = await this.chat.readAttachment(principal, sessionId, attachmentId)
      bytes = result.bytes
      mediaType = result.mediaType
    } catch {
      reply(failure('image-not-found', 'the image could not be read.', 'image-download-open'))
      return
    }
    if (bytes.length > this.imageMaxBytes) {
      reply(failure('image-too-large', 'image exceeds the configured size limit.', 'image-download-open'))
      return
    }
    const id = randomUUID()
    this.downloads.set(id, {
      id,
      connectionKey,
      sessionId,
      attachmentId,
      mediaType,
      bytes,
      offset: 0,
      lastActiveAt: Date.now(),
    })
    reply({
      kind: 'image-download-opened',
      data: {
        requestId,
        imageId: id,
        sessionId,
        attachmentId,
        mediaType,
        size: bytes.length,
        chunkBytes: this.imageChunkBytes,
      },
    })
  }

  private async downloadRead(
    principal: Principal,
    frame: ClientFrame,
    connectionKey: string,
    reply: ImageSendFrame,
    replyBinary?: (payload: Buffer) => void,
  ): Promise<void> {
    const requestId = requireString(frame, 'requestId')
    const imageId = requireString(frame, 'imageId')
    const offset = frame.offset
    if (requestId === undefined || imageId === undefined) {
      reply(failure('BAD_REQUEST', 'requestId and imageId are required.', 'image-download-read'))
      return
    }
    const download = this.downloads.get(imageId)
    if (download === undefined || download.connectionKey !== connectionKey) {
      reply(failure('image-download-not-found', 'download is unknown or belongs to another connection', 'image-download-read'))
      return
    }
    if (!principal.scopes.has('files.read')) {
      reply(failure('FORBIDDEN_SCOPE', 'image download needs files.read scope.', 'image-download-read'))
      return
    }
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
      reply(failure('BAD_REQUEST', 'offset must be a non-negative integer.', 'image-download-read'))
      return
    }
    if (offset !== download.offset) {
      reply(failure('image-download-offset', 'offset must equal the next expected byte', 'image-download-read'))
      return
    }
    const end = Math.min(download.offset + this.imageChunkBytes, download.bytes.length)
    const slice = download.bytes.subarray(download.offset, end)
    download.offset = end
    download.lastActiveAt = Date.now()
    if (replyBinary !== undefined) {
      replyBinary(encodeBinaryChunk(BINARY_KIND_IMAGE, imageId, Buffer.from(slice), {
        sequence: this.binarySequence.take(),
        index: Math.floor(download.offset / Math.max(this.imageChunkBytes, 1)),
        count: Math.ceil(download.bytes.length / Math.max(this.imageChunkBytes, 1)),
        total: download.bytes.length,
        offset: download.offset - slice.length,
        eof: download.offset >= download.bytes.length,
      }))
    }
    reply({
      kind: 'image-download-chunk',
      data: {
        requestId,
        imageId,
        sessionId: download.sessionId,
        mediaType: download.mediaType,
        offset: download.offset - slice.length,
        bytes: slice.length,
        size: download.bytes.length,
        nextOffset: download.offset,
        eof: download.offset >= download.bytes.length,
      },
    })
  }

  /** 统计口径（测试用）。 */
  stats(): { uploads: number; downloads: number } {
    return { uploads: this.uploads.size, downloads: this.downloads.size }
  }

  /** 便于测试：确认 spool 目录已被清理。 */
  async spoolExists(): Promise<boolean> {
    try {
      await stat(this.spoolDir)
      return true
    } catch {
      return false
    }
  }
}
