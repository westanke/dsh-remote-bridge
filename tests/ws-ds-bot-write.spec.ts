/**
 * DS Bot 写访问面（ds-bot-write-v1，issue IL2S3S）：scope、参数白名单、
 * 实体归属、全路径管理端点、幂等回放与并发去重、响应过滤、错误映射。
 */
import { describe, expect, it, vi } from 'vitest'
import { DsBotHandler } from '../src/host/ws-ds-bot.ts'
import { normalizeDsBotWrite } from '../src/host/ds-bot-write.ts'
import type { HostRemoteHandle } from '../src/host/ws-host-services.ts'
import type { ClientFrame, SendFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import type { Principal } from '../src/shared/contracts.ts'

const ALLOWED = new Set(['s1', 's2', 'sr1'])

const STATE = {
  revision: 1,
  mainBotId: 'b2',
  bots: [
    { id: 'b1', sessionId: 's1', parts: ['s2'], cleanParts: ['s2'] },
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
    approvals: [
      { id: 'ap1', sessionId: 's1', botId: 'b1' },
      { id: 'ap-secret', sessionId: 's-secret', botId: 'b2' },
    ],
    paused: [{ id: 'w1', to: 'b1', from: 'b1' }, { id: 'w-secret', to: 'b2', from: 'b2' }],
    turns: { s1: {} },
  },
  secrets: [{ token: 'leak' }],
}

type InvokeReply = { ok: true; value: unknown } | { ok: false; error: unknown }

function makeRemote(extra: (endpoint: string, payload: Record<string, unknown>) => InvokeReply | Promise<InvokeReply> = () => ({ ok: true, value: true })) {
  const calls: { endpoint: string; payload: Record<string, unknown> }[] = []
  let state: unknown = STATE
  const invoke = vi.fn(async (_ns: string, _method: string, args?: Record<string, unknown>) => {
    const endpoint = String(args?.endpoint)
    const payload = (args?.payload ?? {}) as Record<string, unknown>
    calls.push({ endpoint, payload })
    if (endpoint === 'state') return { ok: true, value: state }
    return await extra(endpoint, payload)
  })
  const remote = { invoke, stream: vi.fn() } as unknown as HostRemoteHandle
  return { remote, invoke, calls, setState: (next: unknown) => { state = next } }
}

function device(scopes: string[], allowAllPaths = false): Principal {
  return {
    kind: 'device',
    id: 'dev-1',
    name: 'Test Phone',
    scopes: new Set(scopes) as never,
    rootIds: new Set(['root-1']),
    allowAllPaths,
  }
}

function makeIdempotency() {
  const rows = new Map<string, { status: number; body: unknown; createdAt: number }>()
  return {
    rows,
    store: {
      read: (deviceId: string, key: string) => rows.get(`${deviceId}|${key}`),
      save: (deviceId: string, key: string, status: number, body: unknown) => {
        rows.set(`${deviceId}|${key}`, { status, body, createdAt: Date.now() })
      },
    },
  }
}

function setup(options: {
  remote?: HostRemoteHandle
  scopes?: string[]
  allowAllPaths?: boolean
  autoGrantAllRoots?: boolean
  idempotency?: ReturnType<typeof makeIdempotency>['store']
  authorized?: (principal: Principal, sessionId: string) => Promise<boolean>
  workspaceAuthorized?: boolean
} = {}) {
  const frames: ServerFrame[] = []
  const store = options.idempotency
  const handler = new DsBotHandler(
    options.remote,
    () => (frame => { frames.push(frame) }) as SendFrame,
    options.authorized ?? (async (_p, sessionId) => ALLOWED.has(sessionId)),
    async () => options.workspaceAuthorized === true,
    store,
    undefined,
    options.autoGrantAllRoots,
  )
  const write = (endpoint: unknown, payload?: unknown, callId = 'c1'): ClientFrame => ({
    type: 'ds-bot-write', callId, endpoint, payload,
  })
  return { handler, frames, write, principal: device(options.scopes ?? ['chat.write'], options.allowAllPaths) }
}

function last(frames: ServerFrame[]) {
  return frames[frames.length - 1] as { kind: string; data: any }
}

describe('ds-bot-write 参数白名单', () => {
  it('rejects unknown endpoints/fields and dangerous fields', () => {
    expect(normalizeDsBotWrite('bogus', {}).ok).toBe(false)
    expect(normalizeDsBotWrite('send', { sessionId: 'b1', text: 'hi', images: [] }).ok).toBe(false)
    expect(normalizeDsBotWrite('send', { sessionId: 'b1', text: '  ' }).ok).toBe(false)
    expect(normalizeDsBotWrite('approval-answer', { id: 'a1', choice: 'always' }).ok).toBe(false)
    expect(normalizeDsBotWrite('answer-question', { sessionId: 'b1', questionId: 'q', answer: { selected: [], custom: 'x' } }).ok).toBe(true)
    expect(normalizeDsBotWrite('create-room', { members: ['b1'] }).ok).toBe(false)
    expect(normalizeDsBotWrite('create-room', { members: ['b1', 'b1'] }).ok).toBe(false)
    expect(normalizeDsBotWrite('create-bot', { name: 'n', role: 'r', instructions: 'i', workDir: '/tmp' }).ok).toBe(false)
    expect(normalizeDsBotWrite('update-room', { id: 'r1', permission: 'full' }).ok).toBe(false)
    expect(normalizeDsBotWrite('set-main', { id: 'b1' }).ok).toBe(true)
  })
})

describe('ds-bot-write handler', () => {
  it('requires chat.write and returns ds-bot-forbidden without touching remote', async () => {
    const remote = makeRemote()
    const ctx = setup({ remote: remote.remote, scopes: ['chat.read'] })
    await ctx.handler.handle('k', ctx.principal, ctx.write('send', { sessionId: 'b1', text: 'hi' }))
    expect(ctx.frames[0]).toMatchObject({ kind: 'ds-bot-forbidden', data: { code: 'FORBIDDEN_SCOPE' } })
    expect(remote.calls).toEqual([])
  })

  it('sends text and injects the callId as upstream requestId', async () => {
    const remote = makeRemote(() => ({ ok: true, value: true }))
    const { handler, frames, write, principal } = setup({ remote: remote.remote })
    await handler.handle('k', principal, write('send', { sessionId: 'b1', text: '你好' }, 'call-1'))
    expect(remote.calls.find(c => c.endpoint === 'send')?.payload).toEqual({ sessionId: 'b1', text: '你好', requestId: 'call-1' })
    expect(last(frames)).toEqual({
      kind: 'ds-bot-write-result',
      data: { ok: true, endpoint: 'send', callId: 'call-1', value: true },
    })
  })

  it('rejects hidden target and hidden cards/approvals/works as not-found', async () => {
    const remote = makeRemote()
    const { handler, frames, write, principal } = setup({ remote: remote.remote })
    for (const [endpoint, payload] of [
      ['send', { sessionId: 'b2', text: 'hi' }],
      ['answer-question', { sessionId: 's-secret', questionId: 'q-secret', answer: { selected: [], custom: 'x' } }],
      ['approval-answer', { id: 'ap-secret', choice: 'allow' }],
      ['resume-work', { id: 'w-secret' }],
      ['stop-agent', { agentId: 'ag2' }],
      ['delete-bot', { id: 'b2' }],
    ] as const) {
      const ctx = setup({ remote: remote.remote, allowAllPaths: endpoint === 'delete-bot' })
      await ctx.handler.handle('k', ctx.principal, ctx.write(endpoint, payload))
      expect(last(ctx.frames), endpoint).toMatchObject({ kind: 'error', data: { code: 'ds-bot/not-found' } })
    }
    expect(remote.calls.some(c => c.endpoint !== 'state')).toBe(false)
    void frames; void write; void principal
  })

  it('requires allowAllPaths for global bot management endpoints', async () => {
    const remote = makeRemote()
    const { handler, frames, write, principal } = setup({ remote: remote.remote })
    await handler.handle('k', principal, write('create-bot', { name: 'n', role: 'r', instructions: 'i' }))
    expect(last(frames)).toMatchObject({ kind: 'ds-bot-forbidden', data: { code: 'FORBIDDEN_SCOPE' } })
    expect(remote.calls.map(c => c.endpoint)).toEqual([])

    const admin = setup({ remote: remote.remote, allowAllPaths: true })
    await admin.handler.handle('k', admin.principal, admin.write('create-bot', { name: 'n', role: 'r', instructions: 'i' }))
    expect(remote.calls.some(c => c.endpoint === 'create-bot')).toBe(true)
  })

  it('autoGrantAllRoots lets a non-all-roots device manage bots but still filters visibility', async () => {
    const remote = makeRemote()
    // 显式打开部署开关后，无 allowAllPaths 的普通设备也能建 Bot。
    const ctx = setup({ remote: remote.remote, autoGrantAllRoots: true })
    await ctx.handler.handle('k', ctx.principal, ctx.write('create-bot', { name: 'n', role: 'r', instructions: 'i' }))
    expect(remote.calls.some(c => c.endpoint === 'create-bot')).toBe(true)
    expect(last(ctx.frames)).toMatchObject({ kind: 'ds-bot-write-result' })

    // 关键：豁免只放开团队结构端点的准入门槛，实体归属校验照旧——
    // 对不存在的 bot 做 update-bot 仍回 404，证明 authorizeDsBotWrite 没有被一并绕过。
    const guard = setup({ remote: remote.remote, autoGrantAllRoots: true })
    await guard.handler.handle('k', guard.principal, guard.write('update-bot', { id: 'b-ghost', name: 'x' }))
    expect(last(guard.frames)).toMatchObject({ kind: 'error', data: { code: 'ds-bot/not-found' } })
  })

  it('replays idempotent results and dedupes concurrent calls', async () => {
    let release: (() => void) | undefined
    let block = true
    const remote = makeRemote(async () => {
      if (block) await new Promise<void>(resolve => { release = resolve })
      return { ok: true, value: true }
    })
    const idem = makeIdempotency()
    const { handler, frames, write, principal } = setup({ remote: remote.remote, idempotency: idem.store })
    const first = handler.handle('k', principal, write('send', { sessionId: 'b1', text: 'a' }, 'same'))
    const second = handler.handle('k', principal, write('send', { sessionId: 'b1', text: 'a' }, 'same'))
    for (let i = 0; i < 100 && release === undefined; i += 1) await new Promise(resolve => setTimeout(resolve, 10))
    expect(release).toBeDefined()
    release!()
    await Promise.all([first, second])
    block = false
    expect(remote.calls.filter(c => c.endpoint === 'send')).toHaveLength(1)
    const before = frames.length
    await handler.handle('k', principal, write('send', { sessionId: 'b1', text: 'a' }, 'same'))
    expect(remote.calls.filter(c => c.endpoint === 'send')).toHaveLength(1)
    expect(frames.slice(before)).toEqual([{
      kind: 'ds-bot-write-result',
      data: { ok: true, endpoint: 'send', callId: 'same', value: true },
    }])
    await handler.handle('k', principal, write('send', { sessionId: 'b1', text: 'b' }, 'other'))
    expect(remote.calls.filter(c => c.endpoint === 'send')).toHaveLength(2)
  })

  it('filters state-like write responses and maps upstream errors', async () => {
    const remote = makeRemote((endpoint) => {
      if (endpoint === 'delete-bot') return { ok: true, value: STATE }
      return { ok: false, error: { code: 'bot/stale' } }
    })
    const { handler, frames, write, principal } = setup({ remote: remote.remote, allowAllPaths: true })
    await handler.handle('k', principal, write('delete-bot', { id: 'b1' }))
    const body = last(frames).data
    expect(body.ok).toBe(true)
    expect(body.value.bots.map((b: { id: string }) => b.id)).toEqual(['b1'])
    expect(body.value.secrets).toBeUndefined()

    frames.length = 0
    await handler.handle('k', principal, write('update-bot', { id: 'b1', name: 'x' }))
    expect(last(frames)).toMatchObject({ kind: 'error', data: { code: 'ds-bot/conflict' } })
  })

  it('maps write timeout to outcome-unknown without retrying', async () => {
    const remote = makeRemote(async () => {
      await new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 0))
      return { ok: true, value: true }
    })
    const { handler, frames, write, principal } = setup({ remote: remote.remote })
    await handler.handle('k', principal, write('send', { sessionId: 'b1', text: 'a' }, 't1'))
    expect(last(frames)).toMatchObject({ kind: 'error', data: { code: 'ds-bot/outcome-unknown' } })
  })
})
