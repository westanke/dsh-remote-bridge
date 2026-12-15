/**
 * DS Bot 读端点补齐：room-progress / group-rows / group-search /
 * group-relay-replies / models 的 handler 层调用（issue IL2S3S）。
 *
 * 这 5 个端点此前只在 normalizeDsBotCall 层做过规范化覆盖，没有真正经
 * ds-bot-call 分派过。本文件按 `tests/ws-ds-bot.spec.ts` 的夹具与断言风格，
 * 验证：端点被接受、参数规范化后转发、响应经可见性过滤、缺参数与隐藏实体
 * 按既有语义（INVALID_PARAMS / 统一 404）处理。
 *
 * 不放进 ws-ds-bot.spec.ts：该文件已 969 行，超过 600 行/文件的体积纪律。
 */
import { describe, expect, it, vi } from 'vitest'
import { DsBotHandler } from '../src/host/ws-ds-bot.ts'
import type { HostRemoteHandle } from '../src/host/ws-host-services.ts'
import type { ClientFrame, SendFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import type { Principal } from '../src/shared/contracts.ts'

const ALLOWED = new Set(['s1', 's2', 'sr1'])

/** 可见 b1/r1；b2/r3（s-secret）与 b3/r2（s-unseen 成员）不可见。 */
const STATE = {
  revision: 1,
  bots: [
    { id: 'b1', sessionId: 's1', parts: ['s2'], cleanParts: ['s2'] },
    { id: 'b2', sessionId: 's-secret' },
    { id: 'b3', sessionId: 's1', parts: ['s-unseen'] },
  ],
  rooms: [
    { id: 'r1', sessionId: 'sr1', parts: ['s2'], memberSessions: { u1: 's1' } },
    { id: 'r2', sessionId: 'sr1', memberSessions: { u1: 's-unseen' } },
    { id: 'r3', sessionId: 's-secret' },
  ],
}

type InvokeReply = { ok: true; value: unknown } | { ok: false; error: unknown }

function makeRemote(
  extra: (endpoint: string, payload: Record<string, unknown>) => InvokeReply = () => ({ ok: true, value: {} }),
) {
  const calls: { endpoint: string; payload: Record<string, unknown> }[] = []
  const invoke = vi.fn(async (_ns: string, _method: string, args?: Record<string, unknown>) => {
    const endpoint = String(args?.endpoint)
    const payload = (args?.payload ?? {}) as Record<string, unknown>
    calls.push({ endpoint, payload })
    if (endpoint === 'state') return { ok: true, value: STATE }
    return extra(endpoint, payload)
  })
  return { remote: { invoke, stream: vi.fn() } as unknown as HostRemoteHandle, calls }
}

function setup(remote: HostRemoteHandle) {
  const frames: ServerFrame[] = []
  const send: SendFrame = frame => { frames.push(frame) }
  const handler = new DsBotHandler(
    remote,
    () => send,
    async (_principal: Principal, sessionId: string) => ALLOWED.has(sessionId),
    async () => false,
  )
  const principal: Principal = {
    kind: 'device',
    id: 'dev-1',
    name: 'Test Phone',
    scopes: new Set(['chat.read']) as never,
    rootIds: new Set(['root-1']),
    allowAllPaths: false,
  }
  const call = (endpoint: string, payload: unknown): ClientFrame => ({ type: 'ds-bot-call', endpoint, payload })
  return { handler, frames, principal, call }
}

function last(frames: ServerFrame[]): { kind: string; data: any } {
  return frames[frames.length - 1] as { kind: string; data: any }
}

const ROOM_ENDPOINTS = ['room-progress', 'group-rows', 'group-search'] as const

const ROOM_PAYLOADS: Record<(typeof ROOM_ENDPOINTS)[number], Record<string, unknown>> = {
  'room-progress': { roomId: 'r1' },
  'group-rows': { roomId: 'r1', from: 0, to: 10, anchor: 'a1' },
  'group-search': { roomId: 'r1', query: 'hello', before: 5, offset: 0 },
}

describe('ds-bot-call 补齐的读端点', () => {
  it('room-progress/group-rows/group-search 被分派、规范化参数后转发，并按房间可见性过滤响应', async () => {
    for (const endpoint of ROOM_ENDPOINTS) {
      const remote = makeRemote(() => ({
        ok: true,
        value: {
          rows: [{ roomId: 'r1', text: 'ok' }, { roomId: 'r3', text: 'no' }],
          token: 'drop-me',
        },
      }))
      const ctx = setup(remote.remote)
      await ctx.handler.handle('k', ctx.principal, ctx.call(endpoint, { ...ROOM_PAYLOADS[endpoint], evil: 'drop' }))

      expect(remote.calls.map(c => c.endpoint), endpoint).toEqual(['state', endpoint])
      expect(remote.calls[1]!.payload, endpoint).toEqual(ROOM_PAYLOADS[endpoint])
      expect(last(ctx.frames), endpoint).toMatchObject({
        kind: 'ds-bot-result',
        data: {
          ok: true,
          endpoint,
          value: { rows: [{ roomId: 'r1', text: 'ok' }] },
        },
      })
      expect(JSON.stringify(last(ctx.frames).data), endpoint).not.toContain('drop-me')
    }
  })

  it('room-progress/group-rows/group-search 缺 roomId 回 INVALID_PARAMS，隐藏/不存在房间统一 404', async () => {
    for (const endpoint of ROOM_ENDPOINTS) {
      const missing = makeRemote()
      const c1 = setup(missing.remote)
      await c1.handler.handle('k', c1.principal, c1.call(endpoint, {}))
      expect(last(c1.frames), endpoint).toEqual({
        kind: 'error',
        data: { code: 'INVALID_PARAMS', message: `${endpoint} needs roomId.` },
      })
      // 房间归属校验发生在 state 之后（既有语义：先取可见性快照）。
      expect(missing.calls.map(c => c.endpoint), endpoint).toEqual(['state'])

      for (const roomId of ['r2', 'r3', 'r-missing']) {
        const hidden = makeRemote()
        const ctx = setup(hidden.remote)
        await ctx.handler.handle('k', ctx.principal, ctx.call(endpoint, { roomId }))
        expect(last(ctx.frames), `${endpoint}/${roomId}`).toEqual({
          kind: 'error',
          data: { code: 'ds-bot/not-found', message: 'DS Bot entity was not found.' },
        })
        expect(hidden.calls.map(c => c.endpoint), `${endpoint}/${roomId}`).toEqual(['state'])
      }
    }
  })

  it('group-relay-replies 被分派、按 sessionId 可见性过滤，缺参数与隐藏会话按既有语义处理', async () => {
    const remote = makeRemote(() => ({
      ok: true,
      value: {
        replies: [{ sessionId: 's1', text: 'ok' }, { sessionId: 's-secret', text: 'no' }],
        token: 'drop-me',
      },
    }))
    const ctx = setup(remote.remote)
    await ctx.handler.handle('k', ctx.principal, ctx.call('group-relay-replies', { sessionId: 's1', preview: true, evil: 'drop' }))
    expect(remote.calls.map(c => c.endpoint)).toEqual(['state', 'group-relay-replies'])
    expect(remote.calls[1]!.payload).toEqual({ sessionId: 's1', preview: true })
    expect(last(ctx.frames)).toMatchObject({
      kind: 'ds-bot-result',
      data: { ok: true, endpoint: 'group-relay-replies', value: { replies: [{ sessionId: 's1', text: 'ok' }] } },
    })

    const missing = makeRemote()
    const c1 = setup(missing.remote)
    await c1.handler.handle('k', c1.principal, c1.call('group-relay-replies', {}))
    expect(last(c1.frames)).toEqual({
      kind: 'error',
      data: { code: 'INVALID_PARAMS', message: 'group-relay-replies needs sessionId.' },
    })

    for (const sessionId of ['s-secret', 's-unseen', 's-missing']) {
      const hidden = makeRemote()
      const c2 = setup(hidden.remote)
      await c2.handler.handle('k', c2.principal, c2.call('group-relay-replies', { sessionId }))
      expect(last(c2.frames), sessionId).toEqual({
        kind: 'error',
        data: { code: 'ds-bot/not-found', message: 'DS Bot entity was not found.' },
      })
      expect(hidden.calls.map(c => c.endpoint), sessionId).toEqual(['state'])
    }
  })

  it('models 被分派，丢弃未知字段并按归属过滤隐藏 Bot 的模型与敏感键', async () => {
    const remote = makeRemote(() => ({
      ok: true,
      value: {
        models: [
          { id: 'm1', botId: 'b1', name: 'visible' },
          { id: 'm2', botId: 'b2', name: 'hidden' },
        ],
        token: 'drop-me',
      },
    }))
    const ctx = setup(remote.remote)
    await ctx.handler.handle('k', ctx.principal, ctx.call('models', { junk: 1 }))

    expect(remote.calls.map(c => c.endpoint)).toEqual(['state', 'models'])
    expect(remote.calls[1]!.payload).toEqual({})
    expect(last(ctx.frames)).toMatchObject({
      kind: 'ds-bot-result',
      data: {
        ok: true,
        endpoint: 'models',
        value: { models: [{ id: 'm1', botId: 'b1', name: 'visible' }] },
      },
    })
    expect(JSON.stringify(last(ctx.frames).data)).not.toContain('drop-me')

    const bad = makeRemote()
    const cbad = setup(bad.remote)
    await cbad.handler.handle('k', cbad.principal, cbad.call('models', 'not-an-object'))
    expect(last(cbad.frames)).toEqual({
      kind: 'error',
      data: { code: 'ds-bot/invalid-params', message: 'DS Bot call payload must be an object' },
    })
    expect(bad.calls).toEqual([])
  })
})
