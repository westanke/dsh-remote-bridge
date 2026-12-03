import { createHash, randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  BINARY_HEADER_BYTES,
  BINARY_KIND_DELTA,
  BINARY_KIND_DOWNLOAD,
  BINARY_KIND_UPLOAD,
  BINARY_MAGIC,
  BinarySequence,
  decodeBinaryChunk,
  decodeBinaryDelta,
  encodeBinaryChunk,
  encodeBinaryDelta,
  newBinaryTransferId,
} from '../src/host/binary-framing.ts'

/**
 * 二进制分帧（binary-framing-v1，2026-12-03）的编解码单测。
 *
 * 这一层是文件字节的传输底座：头里任何一个字段算错，
 * 客户端要么拿不到字节、要么把 A 文件的内容写进 B 文件。
 * 所以这里既测「正常往返」，也测「坏头必须被拒」。
 */
describe('二进制分帧：往返', () => {
  it('编码后再解码，载荷与头字段全部一致', () => {
    const id = newBinaryTransferId()
    const payload = Buffer.from('hello 桥', 'utf8')
    const raw = encodeBinaryChunk(BINARY_KIND_UPLOAD, id, payload, {
      sequence: 7,
      index: 0,
      count: 0,
      total: payload.length,
      offset: 0,
      eof: false,
    })
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.chunk.header.kind).toBe(BINARY_KIND_UPLOAD)
    expect(decoded.chunk.header.id).toBe(id)
    expect(decoded.chunk.header.sequence).toBe(7)
    expect(decoded.chunk.header.total).toBe(payload.length)
    expect(decoded.chunk.header.offset).toBe(0)
    expect(decoded.chunk.payload.equals(payload)).toBe(true)
  })

  it('帧长 = 头长 + 载荷长（不多不少）', () => {
    const raw = encodeBinaryChunk(BINARY_KIND_DOWNLOAD, newBinaryTransferId(), Buffer.alloc(100), {
      sequence: 1, index: 0, count: 0, total: 100, offset: 0, eof: false,
    })
    expect(raw.length).toBe(BINARY_HEADER_BYTES + 100)
  })

  it('空载荷也能编码（解码后长度为 0）', () => {
    const raw = encodeBinaryChunk(BINARY_KIND_UPLOAD, newBinaryTransferId(), Buffer.alloc(0), {
      sequence: 1, index: 0, count: 0, total: 0, offset: 0, eof: true,
    })
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.chunk.payload.length).toBe(0)
  })

  it('magic 是 DSHB，版本是 1', () => {
    expect(BINARY_MAGIC).toBe('DSHB')
    const raw = encodeBinaryChunk(BINARY_KIND_UPLOAD, newBinaryTransferId(), Buffer.alloc(1), {
      sequence: 1, index: 0, count: 0, total: 1, offset: 0, eof: false,
    })
    expect(raw.subarray(0, 4).toString('ascii')).toBe('DSHB')
    expect(raw.readUInt8(4)).toBe(1)
  })

  it('id 是 UUID 字符串（帧头里存它的 16 字节原始形式）', () => {
    const id = newBinaryTransferId()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(id).not.toBe(newBinaryTransferId())
  })
})

describe('二进制分帧：坏头必须被拒', () => {
  const good = (): Buffer => encodeBinaryChunk(BINARY_KIND_UPLOAD, newBinaryTransferId(), Buffer.from('x'), {
    sequence: 1, index: 0, count: 0, total: 1, offset: 0, eof: false,
  })

  it('长度不足头长 → binary/too-short', () => {
    const decoded = decodeBinaryChunk(Buffer.alloc(BINARY_HEADER_BYTES - 1))
    expect(decoded.ok).toBe(false)
    if (decoded.ok) return
    expect(decoded.code).toBe('binary/too-short')
  })

  it('magic 不对 → binary/bad-magic', () => {
    const raw = good()
    raw.write('XXXX', 0, 'ascii')
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(false)
    if (decoded.ok) return
    expect(decoded.code).toBe('binary/bad-magic')
  })

  it('版本不对 → binary/bad-version', () => {
    const raw = good()
    raw.writeUInt8(9, 4)
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(false)
    if (decoded.ok) return
    expect(decoded.code).toBe('binary/bad-version')
  })

  it('flags 里有未定义的位 → binary/bad-flags（EOF 位是合法的）', () => {
    const raw = good()
    raw.writeUInt8(0b10, 6)
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(false)
    if (decoded.ok) return
    expect(decoded.code).toBe('binary/bad-flags')
  })

  it('size 与实际载荷长度不符 → binary/size-mismatch', () => {
    const raw = good()
    raw.writeUInt32BE(99, 28)
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(false)
    if (decoded.ok) return
    expect(decoded.code).toBe('binary/size-mismatch')
  })
})

describe('二进制分帧：序号发号器', () => {
  it('从 1 开始严格单调递增', () => {
    const seq = new BinarySequence()
    expect(seq.take()).toBe(1)
    expect(seq.take()).toBe(2)
    expect(seq.take()).toBe(3)
  })

  it('两个发号器互不干扰（每连接一个）', () => {
    const a = new BinarySequence()
    const b = new BinarySequence()
    expect(a.take()).toBe(1)
    expect(b.take()).toBe(1)
    expect(a.take()).toBe(2)
  })
})

describe('二进制分帧：与文本路径互不干扰', () => {
  it('同样的字节，base64 长度是原始长度的 4/3 —— 这正是二进制路径要省掉的膨胀', () => {
    const payload = Buffer.alloc(3000, 7)
    const base64Length = payload.toString('base64').length
    expect(base64Length).toBeGreaterThan(payload.length)
    expect(base64Length).toBe(Math.ceil(payload.length / 3) * 4)
  })

  it('sha256 参照：二进制载荷与 base64 还原后字节一致', () => {
    const payload = Buffer.from('二进制分帧一致性', 'utf8')
    const digest = createHash('sha256').update(payload).digest('hex')
    expect(digest).toHaveLength(64)
    expect(Buffer.from(payload.toString('base64'), 'base64').equals(payload)).toBe(true)
  })

  it('二进制 id 与 transfer id 同一形状（都是 UUID 字符串）', () => {
    expect(randomUUID()).toHaveLength(36)
    expect(newBinaryTransferId()).toHaveLength(36)
  })
})

/**
 * 消息增量的二进制块（2026-12-03）。
 *
 * 这是「消息流也能走二进制」的落点：一条块 = 一条完整增量，
 * 客户端不用再解一遍 JSON 才能拼出一条消息。
 */
describe('消息增量的二进制块', () => {
  const meta = { sessionId: 'sess-1', kind: 'text', index: 3, turn: 12, step: 34 }

  it('编码后再解码，元信息与正文完全一致', () => {
    const raw = encodeBinaryDelta(meta, '答'.repeat(20), { sequence: 7 })
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.chunk.header.kind).toBe(BINARY_KIND_DELTA)
    expect(decoded.chunk.header.sequence).toBe(7)
    const delta = decodeBinaryDelta(decoded.chunk.payload)
    expect(delta).not.toBeNull()
    expect(delta?.sessionId).toBe('sess-1')
    expect(delta?.index).toBe(3)
    expect(delta?.turn).toBe(12)
    expect(delta?.step).toBe(34)
    expect(delta?.text).toBe('答'.repeat(20))
  })

  it('会话标识不是 UUID 也能装下（帧头 id 是 UUID，放不下就放载荷里）', () => {
    const raw = encodeBinaryDelta({ ...meta, sessionId: 'weird-session-id-中文' }, 'x', { sequence: 1 })
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decodeBinaryDelta(decoded.chunk.payload)?.sessionId).toBe('weird-session-id-中文')
  })

  it('正文含 NUL 也能往返（NUL 只作分隔符，出现在正文里也不丢）', () => {
    const raw = encodeBinaryDelta(meta, 'a b', { sequence: 1 })
    const decoded = decodeBinaryChunk(raw)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decodeBinaryDelta(decoded.chunk.payload)?.text).toBe('a b')
  })

  it('字段不足的载荷解不出（坏载荷一律当坏帧）', () => {
    expect(decodeBinaryDelta(Buffer.from('a b', 'utf8'))).toBeNull()
    expect(decodeBinaryDelta(Buffer.from('a b c', 'utf8'))).toBeNull()
  })

  it('二进制块比同内容的 JSON 文本帧小（这是做这件事的全部理由）', () => {
    const text = '答'.repeat(200)
    const raw = encodeBinaryDelta(meta, text, { sequence: 1 })
    const json = JSON.stringify({
      kind: 'event',
      data: {
        id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        type: 'chat.message.delta',
        time: 1767234567890,
        data: { sessionId: 'sess-1', kind: 'text', text, index: 3, turn: 12, step: 34 },
      },
    })
    expect(raw.length).toBeLessThan(Buffer.byteLength(json, 'utf8'))
  })
})
