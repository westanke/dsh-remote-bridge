/**
 * DS Bot 写端点补齐：ws-ds-bot-write.spec.ts 未逐一覆盖的 22 个写端点
 * （issue IL2S3S）。沿用同一套夹具与发帧/断言风格，验证每个端点：
 * 1) 能被 handler 分派、参数规范化后转发、回 ds-bot-write-result；
 * 2) 隐藏/不存在的目标统一回 ds-bot/not-found，且不触达上游写调用；
 * 3) 参数白名单、callId 语义、管理端点的 allowAllPaths 要求。
 *
 * 独立文件原因：ws-ds-bot-write.spec.ts 的 STATE 只有一只可见 Bot，
 * create-room 需要 ≥2 只可见成员；且两文件合计会超过 600 行/文件纪律。
 */
import { describe, expect, it, vi } from 'vitest'
import { DsBotHandler } from '../src/host/ws-ds-bot.ts'
import type { HostRemoteHandle } from '../src/host/ws-host-services.ts'
import type { ClientFrame, SendFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import type { Principal } from '../src/shared/contracts.ts'

const ALLOWED = new Set(['s1', 's2', 's4', 'sr1'])

/** b1/b4 可见（b4 供 create-room 的成员校验）；b2/r2/ag2（s-secret）隐藏。 */
const STATE = {
  revision: 1,
  mainBotId: 'b1',
  bots: [
    { id: 'b1', sessionId: 's1', parts: ['s2'], cleanParts: ['s2'] },
    { id: 'b4', sessionId: 's4' },
    { id: 'b2', sessionId: 's-secret' },
  ],
  rooms: [
    { id: 'r1', sessionId: 'sr1', parts: ['s2'], memberSessions: { b1: 's1' } },
    { id: 'r2', sessionId: 's-secret' },
  ],
  agents: [{ id: 'ag1', sessionId: 's1' }, { id: 'ag2', sessionId: 's-secret' }],
  questions: { s1: { id: 'q1' }, 's-secret': { id: 'q-secret' } },
  views: { s1: { id: 'v1' } },
  work: {
    approvals: [],
    paused: [{ id: 'w1', to: 'b1', from: 'b1' }, { id: 'w-secret', to: 'b2', from: 'b2' }],
    turns: { s1: {} },
  },
  secrets: [{ token: 'leak' }],
}

type InvokeReply = { ok: true; value: unknown } | { ok: false; error: unknown }

function makeRemote(
  extra: (endpoint: string, payload: Record<string, unknown>) => InvokeReply = () => ({ ok: true, value: { echoed: true, token: 'drop-me' } }),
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

function setup(options: {
  remote: HostRemoteHandle
  allowAllPaths?: boolean
  idempotency?: {
    read: (id: string, key: string) => { status: number; body: unknown; createdAt: number } | undefined
    save: (id: string, key: string, status: number, body: unknown) => void
  }
} = { remote: makeRemote().remote }) {
  const frames: ServerFrame[] = []
  const send: SendFrame = frame => { frames.push(frame) }
  const handler = new DsBotHandler(
    options.remote,
    () => send,
    async (_principal: Principal, sessionId: string) => ALLOWED.has(sessionId),
    async () => false,
    options.idempotency,
  )
  const principal: Principal = {
    kind: 'device',
    id: 'dev-1',
    name: 'Test Phone',
    scopes: new Set(['chat.write']) as never,
    rootIds: new Set(['root-1']),
    allowAllPaths: options.allowAllPaths === true,
  }
  const write = (endpoint: string, payload: unknown, callId = 'call-x'): ClientFrame => ({
    type: 'ds-bot-write', callId, endpoint, payload,
  })
  return { handler, frames, principal, write }
}

function last(frames: ServerFrame[]): { kind: string; data: any } {
  return frames[frames.length - 1] as { kind: string; data: any }
}

interface EndpointCase {
  endpoint: string
  good: Record<string, unknown>
  /** normalizeDsBotWrite 后应转发的字段集。 */
  normalized: Record<string, unknown>
  /** 隐藏/不存在的目标：校验应统一回 404。 */
  hidden: Record<string, unknown>
  needsAllRoots?: boolean
}

const CASES: EndpointCase[] = [
  { endpoint: 'view-reply', good: { sessionId: 's1', viewId: 'v1', action: 'approve', values: { a: 1 } }, normalized: { sessionId: 's1', viewId: 'v1', action: 'approve', values: { a: 1 } }, hidden: { sessionId: 's-secret', viewId: 'v1', action: 'approve' } },
  { endpoint: 'dismiss-question', good: { sessionId: 's1' }, normalized: { sessionId: 's1' }, hidden: { sessionId: 's-secret' } },
  { endpoint: 'dismiss-view', good: { sessionId: 's1' }, normalized: { sessionId: 's1' }, hidden: { sessionId: 's-secret' } },
  { endpoint: 'stop-member-work', good: { roomId: 'r1', botId: 'b1' }, normalized: { roomId: 'r1', botId: 'b1' }, hidden: { roomId: 'r1', botId: 'b2' } },
  { endpoint: 'stop-room-work', good: { roomId: 'r1' }, normalized: { roomId: 'r1' }, hidden: { roomId: 'r2' } },
  { endpoint: 'resume-room-pause', good: { roomId: 'r1' }, normalized: { roomId: 'r1' }, hidden: { roomId: 'r2' } },
  { endpoint: 'stop-chat', good: { botId: 'b1' }, normalized: { botId: 'b1' }, hidden: { botId: 'b2' } },
  { endpoint: 'stop-subagent', good: { sessionId: 's1', parentSessionId: 's2' }, normalized: { sessionId: 's1', parentSessionId: 's2' }, hidden: { sessionId: 's-secret' } },
  { endpoint: 'resume', good: { botId: 'b1', roomId: 'r1', sessionId: 's1' }, normalized: { botId: 'b1', roomId: 'r1', sessionId: 's1' }, hidden: { botId: 'b2' } },
  { endpoint: 'abandon-work', good: { id: 'w1' }, normalized: { id: 'w1' }, hidden: { id: 'w-secret' } },
  { endpoint: 'cancel-work', good: { id: 'w1', reason: 'x' }, normalized: { id: 'w1', reason: 'x' }, hidden: { id: 'w-secret' } },
  { endpoint: 'group-new-part', good: { roomId: 'r1', botIds: ['b1', 'b4'] }, normalized: { roomId: 'r1', botIds: ['b1', 'b4'] }, hidden: { roomId: 'r1', botIds: ['b2'] } },
  { endpoint: 'goal-draft', good: { roomId: 'r1', text: 'goal' }, normalized: { roomId: 'r1', text: 'goal' }, hidden: { roomId: 'r2', text: 'goal' } },
  { endpoint: 'goal-control', good: { roomId: 'r1', goalId: 'g1', action: 'pause' }, normalized: { roomId: 'r1', goalId: 'g1', action: 'pause' }, hidden: { roomId: 'r2', goalId: 'g1', action: 'pause' } },
  { endpoint: 'task-note', good: { roomId: 'r1', id: 't1', text: 'note' }, normalized: { roomId: 'r1', id: 't1', text: 'note' }, hidden: { roomId: 'r2', id: 't1', text: 'note' } },
  { endpoint: 'task-cancel', good: { roomId: 'r1', id: 't1' }, normalized: { roomId: 'r1', id: 't1' }, hidden: { roomId: 'r2', id: 't1' } },
  { endpoint: 'room-todo', good: { roomId: 'r1', action: 'clear' }, normalized: { roomId: 'r1', action: 'clear' }, hidden: { roomId: 'r2', action: 'clear' } },
  { endpoint: 'create-room', good: { members: ['b1', 'b4'], name: 'x', admin: 'b1', greet: true }, normalized: { members: ['b1', 'b4'], name: 'x', admin: 'b1', greet: true }, hidden: { members: ['b1', 'b2'] } },
  { endpoint: 'update-room', good: { id: 'r1', name: 'x', add: ['b4'] }, normalized: { id: 'r1', name: 'x', add: ['b4'] }, hidden: { id: 'r2', name: 'x' } },
  { endpoint: 'delete-room', good: { id: 'r1' }, normalized: { id: 'r1' }, hidden: { id: 'r2' } },
  { endpoint: 'duplicate-bot', good: { id: 'b1' }, normalized: { id: 'b1' }, hidden: { id: 'b2' }, needsAllRoots: true },
  { endpoint: 'set-main', good: { id: 'b1', main: true }, normalized: { id: 'b1', main: true }, hidden: { id: 'b2' }, needsAllRoots: true },
  { endpoint: 'set-flags', good: { id: 'b1', pinned: true }, normalized: { id: 'b1', pinned: true }, hidden: { id: 'b2', pinned: true } },
]

describe('ds-bot-write 补齐的写端点', () => {
  it('每个端点都被分派，参数规范化后转发，响应经过滤并回写结果', async () => {
    for (const entry of CASES) {
      const remote = makeRemote()
      const ctx = setup({ remote: remote.remote, allowAllPaths: entry.needsAllRoots === true })
      await ctx.handler.handle('k', ctx.principal, ctx.write(entry.endpoint, entry.good))

      const writeCalls = remote.calls.filter(c => c.endpoint === entry.endpoint)
      expect(writeCalls, entry.endpoint).toHaveLength(1)
      expect(writeCalls[0]!.payload, entry.endpoint).toEqual(entry.normalized)
      expect(last(ctx.frames), entry.endpoint).toMatchObject({
        kind: 'ds-bot-write-result',
        data: { ok: true, endpoint: entry.endpoint, callId: 'call-x', value: { echoed: true } },
      })
      expect(JSON.stringify(last(ctx.frames).data), entry.endpoint).not.toContain('drop-me')
    }
  })

  it('每个端点的隐藏/不存在目标统一回 404，且不触达上游写调用', async () => {
    for (const entry of CASES) {
      const remote = makeRemote()
      const ctx = setup({ remote: remote.remote, allowAllPaths: entry.needsAllRoots === true })
      await ctx.handler.handle('k', ctx.principal, ctx.write(entry.endpoint, entry.hidden))

      expect(last(ctx.frames), entry.endpoint).toEqual({
        kind: 'error',
        data: { code: 'ds-bot/not-found', message: 'DS Bot entity was not found.' },
      })
      expect(remote.calls.some(c => c.endpoint === entry.endpoint), entry.endpoint).toBe(false)
    }
  })

  it('duplicate-bot 需要 allowAllPaths，否则不触达上游', async () => {
    const remote = makeRemote()
    const plain = setup({ remote: remote.remote })
    await plain.handler.handle('k', plain.principal, plain.write('duplicate-bot', { id: 'b1' }))
    expect(last(plain.frames)).toMatchObject({ kind: 'ds-bot-forbidden', data: { code: 'FORBIDDEN_SCOPE' } })
    expect(remote.calls).toEqual([])

    const admin = setup({ remote: remote.remote, allowAllPaths: true })
    await admin.handler.handle('k', admin.principal, admin.write('duplicate-bot', { id: 'b1' }))
    expect(remote.calls.some(c => c.endpoint === 'duplicate-bot')).toBe(true)
    expect(last(admin.frames)).toMatchObject({ kind: 'ds-bot-write-result', data: { ok: true, endpoint: 'duplicate-bot' } })
  })

  it('参数白名单拒绝非法字段、非法枚举与危险字段，不触达上游', async () => {
    const invalid: [string, Record<string, unknown>][] = [
      ['view-reply', { sessionId: 's1', viewId: 'v1', action: 'approve', workDir: '/tmp' }],
      ['view-reply', { viewId: 'v1', action: 'approve' }],
      ['goal-control', { roomId: 'r1', goalId: 'g1', action: 'always' }],
      ['room-todo', { roomId: 'r1', action: 'remove' }],
      ['create-room', { members: ['b1', 'b1'] }],
      ['set-flags', { id: 'b1' }],
      ['update-room', { id: 'r1', permission: 'full' }],
    ]
    for (const [endpoint, payload] of invalid) {
      const remote = makeRemote()
      const ctx = setup({ remote: remote.remote, allowAllPaths: true })
      await ctx.handler.handle('k', ctx.principal, ctx.write(endpoint, payload))
      expect(last(ctx.frames), `${endpoint}/${JSON.stringify(payload)}`).toMatchObject({
        kind: 'error',
        data: { code: 'ds-bot/invalid-params' },
      })
      expect(remote.calls, endpoint).toEqual([])
    }
  })

  it('callId 必须在 1-256 字符，且幂等键按端点隔离', async () => {
    const remote = makeRemote()
    const ctx = setup({ remote: remote.remote })

    await ctx.handler.handle('k', ctx.principal, ctx.write('stop-chat', { botId: 'b1' }, ''))
    expect(last(ctx.frames)).toMatchObject({ kind: 'error', data: { code: 'INVALID_PARAMS' } })
    await ctx.handler.handle('k', ctx.principal, ctx.write('stop-chat', { botId: 'b1' }, 'x'.repeat(257)))
    expect(last(ctx.frames)).toMatchObject({ kind: 'error', data: { code: 'INVALID_PARAMS' } })
    expect(remote.calls).toEqual([])

    // 同一个 callId 落在不同端点上不应命中彼此的幂等记录。
    const rows = new Map<string, { status: number; body: unknown; createdAt: number }>()
    const idem = {
      read: (id: string, key: string) => rows.get(`${id}|${key}`),
      save: (id: string, key: string, status: number, body: unknown) => {
        rows.set(`${id}|${key}`, { status, body, createdAt: Date.now() })
      },
    }
    const withIdem = setup({ remote: remote.remote, idempotency: idem })
    await withIdem.handler.handle('k', withIdem.principal, withIdem.write('stop-chat', { botId: 'b1' }, 'shared'))
    await withIdem.handler.handle('k', withIdem.principal, withIdem.write('dismiss-view', { sessionId: 's1' }, 'shared'))
    expect(remote.calls.filter(c => c.endpoint === 'stop-chat')).toHaveLength(1)
    expect(remote.calls.filter(c => c.endpoint === 'dismiss-view')).toHaveLength(1)
    expect(rows.size).toBe(2)
  })
})
