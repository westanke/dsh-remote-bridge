
/**
 * WS 压缩阈值（2026-12-03）。
 *
 * 阈值从 1024 降到 256 的唯一理由：消息流的一帧增量只有几百字节，
 * 原来的 1024 等于每帧都不压 —— 压缩这条最大的流量路径没生效。
 * 这里把「阈值确实覆盖了增量帧」钉成一条断言，防止有人把阈值调回去。
 */
import { describe, expect, it } from 'vitest'
import { WS_PERMESSAGE_DEFLATE } from '../src/host/ws-protocol.ts'
import { deflateRawSync } from 'node:zlib'

describe('WS 压缩阈值', () => {
  it('阈值覆盖一帧典型增量（几百字节），不是只覆盖大帧', () => {
    expect(WS_PERMESSAGE_DEFLATE.threshold).toBeLessThanOrEqual(256)
  })

  it('典型增量帧确实能被压小（否则降阈值没有意义）', () => {
    const frame = JSON.stringify({
      kind: 'event',
      data: {
        id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        type: 'chat.message.delta',
        time: 1767234567890,
        data: { sessionId: 'sess-1', kind: 'text', text: '答'.repeat(40), index: 2, turn: 5, step: 7 },
      },
    })
    const raw = Buffer.from(frame, 'utf8')
    const compressed = deflateRawSync(raw, { level: 6 })
    expect(compressed.length).toBeLessThan(raw.length)
  })

  it('每帧独立压缩（noContextTakeover）—— 这正是二进制帧不可替代的原因', () => {
    expect(WS_PERMESSAGE_DEFLATE.serverNoContextTakeover).toBe(true)
    expect(WS_PERMESSAGE_DEFLATE.clientNoContextTakeover).toBe(true)
  })
})
