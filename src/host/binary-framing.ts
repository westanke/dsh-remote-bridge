/**
 * 二进制分帧（/ws/mobile 的二进制 WS 帧）。
 *
 * 背景：文件字节原先走 base64 文本帧，1 字节的原文要变成 4/3 字节的字符串，
 * 再被 JSON 转义一次；100 MiB 的上传在桥进程里的峰值内存实测放大到 5.67 倍。
 * 二进制帧直接带字节，零膨胀。
 *
 * 帧头 64 字节（大端）：
 *
 * ```
 *  0..4   magic      'DSHB'
 *  4      version    1
 *  5      kind       1=上传块 2=下载块
 *  6      flags      bit0=eof
 *  7      reserved   0
 *  8..16  sequence   每连接单调递增，从 1 开始
 * 16..20  index      块序号，从 0 开始
 * 20..24  count      块总数（0 = 未知，流式上传用）
 * 24..28  total      逻辑消息总字节（0 = 未知）
 * 28..32  size       本块字节数
 * 32..48  id         16 字节：transferId/uploadId 的 UUID 十六进制（无连字符）
 * 48..56  offset     逻辑消息内的字节偏移
 * 56..64  reserved   0
 * ```
 *
 * 设计取舍：
 * - **不做整条消息的重组缓存**：文件传输本来就是「按 offset 追加」的流，
 *   客户端每块自己校验 offset 连续；服务端把块直接写进 spool 文件。
 *   这与「把一条 16 MiB 消息攒齐再解析」的做法不同：后者要一份重组预算，
 *   断线时那笔内存就白占了。
 * - **文本元数据帧仍然保留**：SHA-256、eof 这些元信息继续走
 *   `file-download-chunk` / `file-upload-chunk-accepted` 文本帧，
 *   二进制帧只带字节。这样校验值与老客户端一个口径，客户端只换字节的取法。
 */
import { createHash, randomUUID } from 'node:crypto'

/** 帧头长度（字节）。 */
export const BINARY_HEADER_BYTES = 64

/** 魔数。 */
export const BINARY_MAGIC = 'DSHB'

/** 当前协议版本。 */
export const BINARY_VERSION = 1

/** 帧类型。 */
export const BINARY_KIND_UPLOAD = 1
export const BINARY_KIND_DOWNLOAD = 2

/** flags 位。 */
const BINARY_FLAG_EOF = 0x01

/** 单帧最大字节（含帧头）。 */
export const BINARY_MAX_FRAME_BYTES = 1024 * 1024

/** 单帧最大载荷字节。 */
export const BINARY_MAX_PAYLOAD_BYTES = BINARY_MAX_FRAME_BYTES - BINARY_HEADER_BYTES

export interface BinaryChunkHeader {
  /** 帧类型：1=上传块 2=下载块。 */
  kind: number
  /** 是否末块。 */
  eof: boolean
  /** 每连接单调递增的序号，从 1 开始。 */
  sequence: number
  /** 块序号，从 0 开始。 */
  index: number
  /** 块总数（0 = 未知）。 */
  count: number
  /** 逻辑消息总字节（0 = 未知）。 */
  total: number
  /** 本块字节数。 */
  size: number
  /** 归属的传输标识（16 字节原始 UUID）。 */
  id: string
  /** 逻辑消息内的字节偏移。 */
  offset: number
}

export interface BinaryChunk {
  header: BinaryChunkHeader
  payload: Buffer
}

/** UUID 字符串（36 字符）→ 16 字节原始 id。 */
export function idToBytes(id: string): Buffer {
  const hex = id.replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error('not a uuid')
  return Buffer.from(hex, 'hex')
}

/** 16 字节原始 id → UUID 字符串（36 字符，小写）。 */
export function bytesToId(bytes: Buffer): string {
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/**
 * 编码一个二进制块。
 *
 * `sequence` 由调用方给（每连接单调）；`index`/`count`/`total` 对流式上传
 * 可以给 0（未知）。
 */
export function encodeBinaryChunk(
  kind: number,
  id: string,
  payload: Buffer,
  options: { sequence: number, index?: number, count?: number, total?: number, offset?: number, eof?: boolean },
): Buffer {
  const header = Buffer.alloc(BINARY_HEADER_BYTES)
  header.write(BINARY_MAGIC, 0, 'ascii')
  header.writeUInt8(BINARY_VERSION, 4)
  header.writeUInt8(kind, 5)
  header.writeUInt8(options.eof === true ? BINARY_FLAG_EOF : 0, 6)
  header.writeUInt8(0, 7)
  header.writeBigUInt64BE(BigInt(options.sequence), 8)
  header.writeUInt32BE(options.index ?? 0, 16)
  header.writeUInt32BE(options.count ?? 0, 20)
  header.writeUInt32BE(options.total ?? 0, 24)
  header.writeUInt32BE(payload.length, 28)
  idToBytes(id).copy(header, 32)
  header.writeBigUInt64BE(BigInt(options.offset ?? 0), 48)
  return Buffer.concat([header, payload])
}

/** 解码失败的原因（不回显原始字节，避免把二进制噪声灌进日志）。 */
export type BinaryDecodeError =
  | 'binary/too-short'
  | 'binary/bad-magic'
  | 'binary/bad-version'
  | 'binary/bad-flags'
  | 'binary/bad-reserved'
  | 'binary/size-mismatch'
  | 'binary/bad-id'

export type BinaryDecodeResult = { ok: true; chunk: BinaryChunk } | { ok: false; code: BinaryDecodeError }

/**
 * 解码一个二进制块。
 *
 * 校验：魔数、版本、flags、reserved、帧长与 size 一致、id 是 16 字节 UUID。
 * 序号与偏移的**流级**校验（sequence 单调、offset 连续）在调用方做 ——
 * 这里只做帧自身的完整性，不做跨帧状态。
 */
export function decodeBinaryChunk(raw: Buffer): BinaryDecodeResult {
  if (raw.length < BINARY_HEADER_BYTES) return { ok: false, code: 'binary/too-short' }
  if (raw.subarray(0, 4).toString('ascii') !== BINARY_MAGIC) return { ok: false, code: 'binary/bad-magic' }
  if (raw.readUInt8(4) !== BINARY_VERSION) return { ok: false, code: 'binary/bad-version' }
  const flags = raw.readUInt8(6)
  if ((flags & ~BINARY_FLAG_EOF) !== 0) return { ok: false, code: 'binary/bad-flags' }
  if (raw.readUInt8(7) !== 0) return { ok: false, code: 'binary/bad-reserved' }
  const size = raw.readUInt32BE(28)
  if (raw.length !== BINARY_HEADER_BYTES + size) return { ok: false, code: 'binary/size-mismatch' }
  const idBytes = raw.subarray(32, 48)
  if (idBytes.length !== 16 || !/^[0-9a-f]{32}$/.test(idBytes.toString('hex'))) {
    return { ok: false, code: 'binary/bad-id' }
  }
  return {
    ok: true,
    chunk: {
      header: {
        kind: raw.readUInt8(5),
        eof: (flags & BINARY_FLAG_EOF) !== 0,
        sequence: Number(raw.readBigUInt64BE(8)),
        index: raw.readUInt32BE(16),
        count: raw.readUInt32BE(20),
        total: raw.readUInt32BE(24),
        size,
        id: bytesToId(idBytes),
        offset: Number(raw.readBigUInt64BE(48)),
      },
      payload: raw.subarray(BINARY_HEADER_BYTES),
    },
  }
}

/** 每连接一条的二进制序号发号器。 */
export class BinarySequence {
  private next = 1

  /** 取下一个序号（从 1 开始，单调递增）。 */
  take(): number {
    const value = this.next
    this.next += 1
    return value
  }
}

/** 生成一个新的传输 id（与文件传输层的 randomUUID 同形）。 */
export function newBinaryTransferId(): string {
  return randomUUID()
}

/** 计算一段字节的 SHA-256 十六进制摘要。 */
export function sha256Hex(payload: Buffer): string {
  return createHash('sha256').update(payload).digest('hex')
}
