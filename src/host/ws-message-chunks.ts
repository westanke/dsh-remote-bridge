/**
 * 大消息分块上传帧族（3.0.0，REST `POST /chat/sessions/{id}/messages` 退役）。
 *
 * ## 为什么需要分块帧
 *
 * WS 单帧上限 1 MiB（`server.ts` 的 `DEFAULT_MAX_PAYLOAD_BYTES`），而手机相册原图
 * 转成 base64 是 2.5–9 MB，过去只能走 12 MB 的 REST body。三帧把这份体积拆开：
 *
 * - `message-open  {sessionId, mode, clientTimeZone, clientRequestId, totalBytes, locale?}`
 *   → `message-open {ok:true, uploadId}`；
 * - `message-chunk {uploadId, index, data(base64)}` → `message-chunk {ok:true, uploadId, index, received}`；
 * - `message-finish {uploadId}` → `message-finish {ok:true, message, requestId?}`，
 *   与退役 REST 的 `{message}` 应答同形。
 *
 * `data` 是「整份 content JSON 的 base64」按 ≤512 KB base64 切开的一片；桥按 index
 * 拼回 Buffer → UTF-8 JSON → `PromptContentPart[]`，随后走与 `message` 帧**同一个**
 * `chat.prompt` 路径（同一 locale、客户端画像与消息来源登记）。
 *
 * ## 边界与纪律
 *
 * - **按连接隔离**：处理器每条连接一个实例，upload 表是实例字段；A 手机猜不到
 *   B 手机的 uploadId。
 * - **有上限**：并发上传 ≤4、单片 base64 ≤512 KB、总 payload ≤12 MB（与 REST 对齐）、
 *   片数 ≤256。超限回 `BAD_REQUEST` / `UPLOAD_TOO_LARGE`，不落表。
 * - **超时清理**：每次帧到达时惰性清扫 5 分钟未活动的上传；**不引入 setInterval**
 *   （桥的纪律，心跳是唯一例外且 unref 过）。连接销毁时 `dispose()` 清空。
 * - **finish 即删**：无论成功失败都先取出并删除状态，重放 finish 回 `UPLOAD_NOT_FOUND`。
 * - **幂等**：`clientRequestId` 复用 REST 的幂等表（按设备隔离），重发 open 不产生
 *   第二条消息。
 */
import type { Principal } from '../shared/contracts.ts'
import type { ClientFrame, SendFrame, ServerFrameKind } from './ws-protocol.ts'
import type { DshChatAdapter, PromptContentPart } from './chat-adapter.ts'
import type { ClientProfile } from './client-brief.ts'
import { setSessionClientBrief } from './client-brief.ts'
import type { HostLocale } from './i18n.ts'
import { localeOf } from './i18n.ts'
import { ApiError } from './errors.ts'

/** 与 REST `readJson(req, 12_000_000)` 对齐的上限（content JSON 的字节数）。 */
const MAX_TOTAL_BYTES = 12_000_000
/** 客户端分片上限：512 KB base64（约 384 KB 原始字节）。 */
const MAX_CHUNK_BASE64 = 512 * 1024
const MAX_CHUNKS = 256
const MAX_CONCURRENT_UPLOADS = 4
const UPLOAD_TTL_MS = 5 * 60_000

interface UploadState {
  readonly sessionId: string
  readonly mode: 'queue' | 'steer'
  readonly clientTimeZone: string | undefined
  readonly clientRequestId: string | undefined
  readonly locale: HostLocale
  readonly totalBytes: number
  readonly chunks: Map<number, string>
  readonly deviceId: string | undefined
  lastActivityAt: number
}

export interface MessageChunkWriter {
  readIdempotent(deviceId: string, key: string): { status: number; body: unknown; createdAt: number } | undefined
  saveIdempotent(deviceId: string, key: string, status: number, body: unknown): void
}

export interface MessageChunkOptions {
  readonly chat: DshChatAdapter
  readonly sendFrame: SendFrame
  readonly locale: HostLocale
  readonly clientProfile?: ClientProfile
  readonly onMessageOrigin?: (sessionId: string, deviceId: string | undefined) => void
  readonly writer?: MessageChunkWriter
}

export class MessageChunkHandler {
  private readonly uploads = new Map<string, UploadState>()
  private sequence = 0

  constructor(private readonly options: MessageChunkOptions) {}

  /** 连接销毁：丢弃该连接所有在途上传（uploadId 不跨连接复用）。 */
  dispose(): void {
    this.uploads.clear()
  }

  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (frame.type === 'message-open') {
      this.open(principal, frame)
      return true
    }
    if (frame.type === 'message-chunk') {
      this.chunk(frame)
      return true
    }
    if (frame.type === 'message-finish') {
      await this.finish(principal, frame)
      return true
    }
    return false
  }

  private open(principal: Principal, frame: ClientFrame): void {
    const requestId = asNonEmptyString(frame.requestId)
    try {
      this.sweepExpired()
      if (this.uploads.size >= MAX_CONCURRENT_UPLOADS) {
        throw new ApiError(429, 'UPLOAD_LIMIT', 'Too many in-flight message uploads on this connection.')
      }
      const sessionId = asNonEmptyString(frame.sessionId)
      if (sessionId === undefined) throw new ApiError(400, 'BAD_REQUEST', 'message-open requires a sessionId.')
      const totalBytes = frame.totalBytes
      if (typeof totalBytes !== 'number' || !Number.isSafeInteger(totalBytes) || totalBytes < 0 || totalBytes > MAX_TOTAL_BYTES) {
        throw new ApiError(400, 'UPLOAD_TOO_LARGE', 'message-open totalBytes must be a safe integer within the 12 MiB limit.')
      }
      const mode = frame.mode === 'steer' ? 'steer' : 'queue'
      const clientTimeZone = asNonEmptyString(frame.clientTimeZone)
      const clientRequestId = asNonEmptyString(frame.clientRequestId)
      const locale = asNonEmptyString(frame.locale)
      this.sequence += 1
      const uploadId = `msg-${Date.now().toString(36)}-${this.sequence.toString(36)}`
      this.uploads.set(uploadId, {
        sessionId,
        mode,
        clientTimeZone,
        clientRequestId,
        locale: locale === undefined ? this.options.locale : localeOf(locale),
        totalBytes,
        chunks: new Map(),
        deviceId: principal.kind === 'device' ? principal.id : undefined,
        lastActivityAt: Date.now(),
      })
      this.reply('message-open', { ok: true, uploadId, ...(requestId === undefined ? {} : { requestId }) })
    } catch (error) {
      this.fail(error, requestId, 'message-open', 'Failed to open a message upload.')
    }
  }

  private chunk(frame: ClientFrame): void {
    const requestId = asNonEmptyString(frame.requestId)
    try {
      this.sweepExpired()
      const uploadId = asNonEmptyString(frame.uploadId)
      if (uploadId === undefined) throw new ApiError(400, 'BAD_REQUEST', 'message-chunk requires an uploadId.')
      const state = this.uploads.get(uploadId)
      if (state === undefined) throw new ApiError(404, 'UPLOAD_NOT_FOUND', 'No such message upload on this connection.')
      const index = frame.index
      if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= MAX_CHUNKS) {
        throw new ApiError(400, 'BAD_REQUEST', 'message-chunk index must be a safe integer below 256.')
      }
      const data = frame.data
      if (typeof data !== 'string' || data.length === 0 || data.length > MAX_CHUNK_BASE64) {
        throw new ApiError(400, 'UPLOAD_TOO_LARGE', 'message-chunk data must be base64 within 512 KB.')
      }
      // 立即解码一次：既校验 base64 合法性，也让累计字节数按真实字节算（不是膨胀后的字符数）。
      const bytes = Buffer.from(data, 'base64')
      if (bytes.length === 0) throw new ApiError(400, 'BAD_REQUEST', 'message-chunk data is not valid base64.')
      const seen = state.chunks.get(index)
      if (seen !== undefined && seen !== data) {
        throw new ApiError(409, 'CHUNK_CONFLICT', 'Chunk index already received with different data.')
      }
      state.chunks.set(index, data)
      state.lastActivityAt = Date.now()
      const received = [...state.chunks.values()].reduce((sum, item) => sum + Buffer.from(item, 'base64').length, 0)
      if (received > state.totalBytes) {
        state.chunks.delete(index)
        throw new ApiError(400, 'UPLOAD_TOO_LARGE', 'Uploaded bytes exceed the declared totalBytes.')
      }
      this.reply('message-chunk', {
        ok: true,
        uploadId,
        index,
        received,
        ...(requestId === undefined ? {} : { requestId }),
      })
    } catch (error) {
      this.fail(error, requestId, 'message-chunk', 'Failed to accept a message chunk.')
    }
  }

  private async finish(principal: Principal, frame: ClientFrame): Promise<void> {
    const requestId = asNonEmptyString(frame.requestId)
    try {
      this.sweepExpired()
      const uploadId = asNonEmptyString(frame.uploadId)
      if (uploadId === undefined) throw new ApiError(400, 'BAD_REQUEST', 'message-finish requires an uploadId.')
      // 先取后删：finish 无论成败都消费掉这次上传，重放拿不到第二份消息。
      const state = this.uploads.get(uploadId)
      if (state === undefined) throw new ApiError(404, 'UPLOAD_NOT_FOUND', 'No such message upload on this connection.')
      this.uploads.delete(uploadId)

      if (state.chunks.size === 0) throw new ApiError(400, 'BAD_REQUEST', 'message-finish has no chunks.')
      const ordered = [...state.chunks.entries()].sort((a, b) => a[0] - b[0])
      for (let i = 0; i < ordered.length; i += 1) {
        if (ordered[i]?.[0] !== i) throw new ApiError(400, 'BAD_REQUEST', `Missing chunk index ${i}.`)
      }
      const json = Buffer.concat(ordered.map(([, data]) => Buffer.from(data, 'base64'))).toString('utf8')
      const parsed: unknown = JSON.parse(json)
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new ApiError(400, 'BAD_REQUEST', 'Assembled content must be a non-empty array.')
      }

      const cached = this.readIdempotent(state)
      if (cached !== undefined) {
        // 幂等表里存的是 REST 同形应答体 `{message}`；回放时只展开 body，
        // 不要把 status/createdAt 这些缓存元数据漏到帧里。
        const body = cached.body
        this.reply('message-finish', {
          ok: true,
          ...(typeof body === 'object' && body !== null ? body : {}),
          ...(requestId === undefined ? {} : { requestId }),
        })
        return
      }

      const parts = this.normalizeParts(parsed)
      // 与 `message` 帧同一条路：先登记本会话最近一次画像，由 systemPrompt.context 注入。
      setSessionClientBrief(state.sessionId, this.options.clientProfile, state.locale)
      const { accepted, command } = await this.options.chat.prompt(
        principal,
        state.sessionId,
        parts,
        state.mode,
        state.clientTimeZone,
        state.locale,
      )
      this.options.onMessageOrigin?.(state.sessionId, this.uploadDeviceId(principal, state))
      const response = { message: { sessionId: state.sessionId, accepted, ...(command === undefined ? {} : { command }) } }
      this.saveIdempotent(state, response)
      this.reply('message-finish', { ok: true, ...response, ...(requestId === undefined ? {} : { requestId }) })
    } catch (error) {
      this.fail(error, requestId, 'message-finish', 'Failed to finish a message upload.')
    }
  }

  /** 只认 REST 同形的最小 part 结构；未知 type 直接 400，不静默丢弃内容。 */
  private normalizeParts(parsed: unknown[]): PromptContentPart[] {
    const out: PromptContentPart[] = []
    for (const [index, raw] of parsed.entries()) {
      if (typeof raw !== 'object' || raw === null) throw new ApiError(400, 'BAD_REQUEST', `content[${index}] must be an object.`)
      const part = raw as Record<string, unknown>
      if (part.type === 'text') {
        if (typeof part.text !== 'string') throw new ApiError(400, 'BAD_REQUEST', `content[${index}].text is required.`)
        out.push({ type: 'text', text: part.text })
      } else if (part.type === 'image') {
        if (typeof part.mediaType !== 'string' || typeof part.data !== 'string') {
          throw new ApiError(400, 'BAD_REQUEST', `content[${index}] needs mediaType and data.`)
        }
        out.push({
          type: 'image',
          mediaType: part.mediaType,
          data: part.data,
          ...(typeof part.name === 'string' && part.name !== '' ? { name: part.name } : {}),
        })
      } else if (part.type === 'file') {
        if (typeof part.receiptId !== 'string' || part.receiptId === '') {
          throw new ApiError(400, 'BAD_REQUEST', `content[${index}].receiptId is required.`)
        }
        out.push({ type: 'file', receiptId: part.receiptId })
      } else {
        throw new ApiError(400, 'BAD_REQUEST', `content[${index}].type is unknown.`)
      }
    }
    return out
  }

  private uploadDeviceId(principal: Principal, state: UploadState): string | undefined {
    return principal.kind === 'device' ? principal.id : state.deviceId
  }

  private readIdempotent(state: UploadState): { status: number; body: unknown; createdAt: number } | undefined {
    if (state.deviceId === undefined || state.clientRequestId === undefined) return undefined
    return this.options.writer?.readIdempotent(state.deviceId, state.clientRequestId)
  }

  private saveIdempotent(state: UploadState, response: unknown): void {
    if (state.deviceId === undefined || state.clientRequestId === undefined) return
    this.options.writer?.saveIdempotent(state.deviceId, state.clientRequestId, 202, response)
  }

  /** 惰性清扫：无 setInterval，帧到达时顺手做，成本 O(并发上传数)。 */
  private sweepExpired(): void {
    const now = Date.now()
    for (const [id, state] of this.uploads) {
      if (now - state.lastActivityAt > UPLOAD_TTL_MS) this.uploads.delete(id)
    }
  }

  private reply(kind: ServerFrameKind, data: unknown): void {
    this.options.sendFrame({ kind, data })
  }

  private fail(error: unknown, requestId: string | undefined, requestType: string, fallback: string): void {
    if (error instanceof ApiError) {
      this.options.sendFrame({
        kind: 'error',
        data: {
          code: error.code,
          message: error.message,
          requestType,
          ...(requestId === undefined ? {} : { requestId }),
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      })
      return
    }
    this.options.sendFrame({
      kind: 'error',
      data: { code: 'INTERNAL', message: fallback, requestType, ...(requestId === undefined ? {} : { requestId }) },
    })
  }
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}
