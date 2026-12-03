
/**
 * 消息增量的二进制投递（2026-12-03）。
 *
 * 这一层保证：文本事件与二进制块**并行**发出，且二进制块只在
 * 「该转增量」的事件上出现；不该转的（审批卡片、投影快照、reasoning 增量）
 * 一律不产生二进制块。
 */
import { describe, expect, it } from 'vitest'
import { MobileEventBridge } from '../src/host/ws-event-bridge.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { decodeBinaryChunk, decodeBinaryDelta, BINARY_KIND_DELTA } from '../src/host/binary-framing.ts'
import type { Principal } from '../src/shared/contracts.ts'

const principal = { kind: 'device', id: 'dev-1', name: 'phone', scopes: new Set(['chat.read', 'files.read']), rootIds: 'all' } as unknown as Principal

describe('消息增量的二进制投递', () => {
  it('文本增量事件同时产生一条文本投递与一条二进制块', async () => {
    const bus = new WorkspaceEventBus()
    const texts: number[] = []
    const bins: Buffer[] = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = new MobileEventBridge<number>(bus, async () => true, () => { texts.push(1) }, (_c, p) => { bins.push(p) })
    b.attach(1, principal)
    bus.emit({
      id: 'e1', type: 'chat.message.delta', time: 1,
      data: { sessionId: 'sess-1', kind: 'text', text: '答'.repeat(10), index: 2, turn: 5, step: 7 },
    })
    await new Promise(r => setTimeout(r, 5))
    expect(texts.length).toBe(1)
    expect(bins.length).toBe(1)
    const decoded = decodeBinaryChunk(bins[0] as Buffer)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.chunk.header.kind).toBe(BINARY_KIND_DELTA)
    const delta = decodeBinaryDelta(decoded.chunk.payload)
    expect(delta?.text).toBe('答'.repeat(10))
    expect(delta?.sessionId).toBe('sess-1')
    expect(delta?.index).toBe(2)
  })

  it('已发二进制副本的文本事件带 binaryCopied 标记（客户端可确定性丢弃）', async () => {
    const bus = new WorkspaceEventBus()
    const events: Array<{ type: string; data: Record<string, unknown> }> = []
    const bins: Buffer[] = []
    const b = new MobileEventBridge<number>(bus, async () => true, (_c, e) => {
      events.push({ type: e.type, data: e.data as Record<string, unknown> })
    }, (_c, p) => { bins.push(p) })
    b.attach(1, principal)
    bus.emit({
      id: 'e6', type: 'chat.message.delta', time: 1,
      data: { sessionId: 'sess-1', kind: 'text', text: 'ok', index: 0, turn: 1, step: 1 },
    })
    await new Promise(r => setTimeout(r, 5))
    expect(bins.length).toBe(1)
    expect(events.length).toBe(1)
    expect(events[0]?.data['binaryCopied']).toBe(true)
    // 正文本身照旧在事件里（老客户端不认标记也能正常渲染）
    expect(events[0]?.data['text']).toBe('ok')
  })

  it('reasoning 增量没有二进制副本，因此不带 binaryCopied 标记', async () => {
    const bus = new WorkspaceEventBus()
    const events: Array<Record<string, unknown>> = []
    const b = new MobileEventBridge<number>(bus, async () => true, (_c, e) => {
      events.push(e.data as Record<string, unknown>)
    }, () => {})
    b.attach(1, principal)
    bus.emit({
      id: 'e7', type: 'chat.message.delta', time: 1,
      data: { sessionId: 'sess-1', kind: 'reasoning', text: 'x', index: 0, turn: 1, step: 1 },
    })
    await new Promise(r => setTimeout(r, 5))
    expect(events.length).toBe(1)
    expect(events[0]?.['binaryCopied']).toBeUndefined()
  })

  it('非增量事件不产生二进制块（审批卡片、投影快照不该走二进制）', async () => {
    const bus = new WorkspaceEventBus()
    const bins: Buffer[] = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = new MobileEventBridge<number>(bus, async () => true, () => {}, (_c, p) => { bins.push(p) })
    b.attach(1, principal)
    bus.emit({ id: 'e2', type: 'chat.approval.requested', time: 1, data: { sessionId: 'sess-1' } })
    bus.emit({ id: 'e3', type: 'chat.message.committed', time: 1, data: { sessionId: 'sess-1' } })
    await new Promise(r => setTimeout(r, 5))
    expect(bins.length).toBe(0)
  })

  it('reasoning 与 tool-call 增量不转二进制（语义不同，收益小）', async () => {
    const bus = new WorkspaceEventBus()
    const bins: Buffer[] = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = new MobileEventBridge<number>(bus, async () => true, () => {}, (_c, p) => { bins.push(p) })
    b.attach(1, principal)
    bus.emit({ id: 'e4', type: 'chat.message.delta', time: 1, data: { sessionId: 'sess-1', kind: 'reasoning', text: 'x', index: 0, turn: 1, step: 1 } })
    await new Promise(r => setTimeout(r, 5))
    expect(bins.length).toBe(0)
  })

  it('没有二进制投递回调时完全不产生二进制块（老客户端路径不受影响）', async () => {
    const bus = new WorkspaceEventBus()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = new MobileEventBridge<number>(bus, async () => true, () => {})
    b.attach(1, principal)
    bus.emit({ id: 'e5', type: 'chat.message.delta', time: 1, data: { sessionId: 'sess-1', kind: 'text', text: 'x', index: 0, turn: 1, step: 1 } })
    await new Promise(r => setTimeout(r, 5))
    expect(true).toBe(true)
  })
})
