/**
 * DS Bot 只读访问面的帧处理器与能力探测（issue IL2S3S）。
 *
 * 用假 `HostRemoteHandle` / `Principal` 直测 `DsBotHandler` 与 `DsBotProbe`：
 * scope/服务缺席的拒绝、成功应答形状、不存在与无权限统一 not-found、
 * 上游错误泛化、响应体积上限，以及 feed 的过滤、state 刷新、退订/断连中止与
 * 按连接 key 隔离。
 */
import { describe, expect, it, vi } from 'vitest'
import { DsBotHandler, DsBotProbe } from '../src/host/ws-ds-bot.ts'
import type { HostRemoteHandle } from '../src/host/ws-host-services.ts'
import type { ClientFrame, SendFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import type { Principal } from '../src/shared/contracts.ts'

const ALLOWED = new Set(['s1', 's2', 'sr1'])

/** 一份含可见/隐藏实体的 state：b3/r2 的 parts/memberSessions 里带未授权会话。 */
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
  questions: { s1: [{ q: 'visible' }], 's-secret': [{ q: 'hidden' }] },
  work: { bots: { b1: { x: 1 }, b2: { x: 2 } } },
  inbox: { items: [{ sessionId: 's1', group: 'g' }] },
}

/** 只按 ALLOWED（s1/s2/sr1）放行，b2/r3（s-secret）与 b3/r2（s-unseen）均不可见。 */
const EXPECTED_STATE = {
  revision: 1,
  bots: [{ id: 'b1', sessionId: 's1', parts: ['s2'], cleanParts: ['s2'] }],
  rooms: [{ id: 'r1', sessionId: 'sr1', parts: ['s2'], memberSessions: { u1: 's1' } }],
  questions: { s1: [{ q: 'visible' }] },
  work: { bots: { b1: { x: 1 } } },
  inbox: { items: [{ sessionId: 's1', group: 'g' }], count: 1 },
}

type InvokeReply = { ok: true; value: unknown } | { ok: false; error: unknown }

interface FakeRemote {
  remote: HostRemoteHandle
  invoke: ReturnType<typeof vi.fn>
  stream: ReturnType<typeof vi.fn>
  calls: { endpoint: string; payload: Record<string, unknown> }[]
}

function fakeRemote(options: {
  invoke?: (endpoint: string, payload: Record<string, unknown>, signal?: AbortSignal) => InvokeReply | Promise<InvokeReply>
  stream?: (signal: AbortSignal) => AsyncIterable<unknown>
} = {}): FakeRemote {
  const calls: { endpoint: string; payload: Record<string, unknown> }[] = []
  const invoke = vi.fn(async (
    _namespace: string,
    _method: string,
    args?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const endpoint = String(args?.endpoint)
    const payload = (args?.payload ?? {}) as Record<string, unknown>
    calls.push({ endpoint, payload })
    if (options.invoke === undefined) return { ok: true, value: {} }
    return await options.invoke(endpoint, payload, signal)
  })
  const stream = vi.fn(async (
    _namespace: string,
    _method: string,
    _args?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<unknown>> => {
    if (options.stream === undefined) return (async function* () {})()
    return options.stream(signal as AbortSignal)
  })
  const remote = { invoke, stream } as unknown as HostRemoteHandle
  return { remote, invoke, stream, calls }
}

/** 默认 state 返回 STATE；其它端点交给 extra（默认 `{ok:true, value:{}}`）。 */
function stateRemote(
  extra: (endpoint: string, payload: Record<string, unknown>, signal?: AbortSignal) => InvokeReply | Promise<InvokeReply> =
    () => ({ ok: true, value: {} }),
  stream?: (signal: AbortSignal) => AsyncIterable<unknown>,
): FakeRemote {
  return fakeRemote({
    invoke: (endpoint, payload, signal) => endpoint === 'state'
      ? { ok: true, value: STATE }
      : extra(endpoint, payload, signal),
    ...(stream === undefined ? {} : { stream }),
  })
}

function device(scopes: string[] = ['chat.read']): Principal {
  return {
    kind: 'device',
    id: 'dev-1',
    name: 'Test Phone',
    scopes: new Set(scopes) as never,
    rootIds: new Set(['root-1']),
    allowAllPaths: false,
  }
}

function makeHandler(options: {
  remote?: HostRemoteHandle | undefined
  scopes?: string[]
  authorized?: (principal: Principal, sessionId: string) => Promise<boolean>
  workspaceAuthorized?: boolean
} = {}) {
  const sent = new Map<unknown, ServerFrame[]>()
  const sentFor = (key: unknown): ServerFrame[] => {
    let list = sent.get(key)
    if (list === undefined) {
      list = []
      sent.set(key, list)
    }
    return list
  }
  const authorized = options.authorized ?? (async (_principal: Principal, sessionId: string) => ALLOWED.has(sessionId))
  const sendFrameFor = (key: unknown): SendFrame => {
    const send: SendFrame = frame => { sentFor(key).push(frame) }
    return send
  }
  const handler = new DsBotHandler(
    options.remote,
    sendFrameFor,
    authorized,
    async () => options.workspaceAuthorized === true,
  )
  return { handler, sentFor, sent, principal: device(options.scopes) }
}

function call(endpoint: unknown, payload?: unknown): ClientFrame {
  return { type: 'ds-bot-call', endpoint, payload }
}

function subscribe(): ClientFrame {
  return { type: 'ds-bot-feed-subscribe' }
}

function unsubscribe(): ClientFrame {
  return { type: 'ds-bot-feed-unsubscribe' }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve()
      return
    }
    signal.addEventListener('abort', () => resolve(), { once: true })
  })
}

describe('DsBotHandler call surface', () => {
  it('ignores frame types outside the ds-bot family', async () => {
    const { handler, sentFor } = makeHandler({ remote: fakeRemote().remote })
    expect(await handler.handle('k1', device(), { type: 'ping' })).toBe(false)
    expect(sentFor('k1')).toEqual([])
  })

  it('rejects call/feed-subscribe/unsubscribe without chat.read scope', async () => {
    const remote = fakeRemote()
    const { handler, sentFor } = makeHandler({ remote: remote.remote, scopes: ['chat.write'] })
    const principal = device(['chat.write'])

    expect(await handler.handle('k1', principal, call('state', {}))).toBe(true)
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-forbidden',
      data: { code: 'FORBIDDEN_SCOPE', message: 'DS Bot access needs chat.read scope.' },
    }])

    await handler.handle('k2', principal, subscribe())
    expect(sentFor('k2')).toEqual([{
      kind: 'ds-bot-feed-end',
      data: { reason: 'forbidden', code: 'FORBIDDEN_SCOPE', message: 'DS Bot access needs chat.read scope.' },
    }])

    await handler.handle('k3', principal, unsubscribe())
    expect(sentFor('k3')).toEqual([{
      kind: 'ds-bot-feed-end',
      data: { reason: 'forbidden', code: 'FORBIDDEN_SCOPE', message: 'DS Bot access needs chat.read scope.' },
    }])

    expect(remote.invoke).not.toHaveBeenCalled()
    expect(remote.stream).not.toHaveBeenCalled()
  })

  it('answers ds-bot-unavailable when no remote handle is registered', async () => {
    const { handler, sentFor, principal } = makeHandler({ remote: undefined })

    await handler.handle('k1', principal, call('state', {}))
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-unavailable',
      data: {
        code: 'ds-bot/unavailable',
        message: 'This Host has no usable ds-bot Remote (ds-bot 0.4.x provides dsBot/call).',
      },
    }])

    await handler.handle('k2', principal, subscribe())
    expect(sentFor('k2')).toEqual([{
      kind: 'ds-bot-feed-end',
      data: {
        reason: 'unavailable',
        code: 'ds-bot/unavailable',
        message: 'This Host has no usable ds-bot Remote (ds-bot 0.4.x provides dsBot/call).',
      },
    }])
  })

  it('rejects empty and non-whitelisted endpoints and invalid payloads', async () => {
    const remote = fakeRemote()
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, call('   ', {}))
    expect(sentFor('k1')).toEqual([{
      kind: 'error',
      data: { code: 'INVALID_PARAMS', message: 'ds-bot-call needs an endpoint.' },
    }])

    await handler.handle('k2', principal, call('send-message', {}))
    expect(sentFor('k2')).toEqual([expect.objectContaining({
      kind: 'error',
      data: expect.objectContaining({ code: 'ds-bot/unsupported' }),
    })])

    await handler.handle('k3', principal, call('chat', null))
    expect(sentFor('k3')).toEqual([expect.objectContaining({
      kind: 'error',
      data: expect.objectContaining({ code: 'ds-bot/invalid-params' }),
    })])

    await handler.handle('k4', principal, call('chat', { botId: 'x'.repeat(17 * 1024) }))
    expect(sentFor('k4')).toEqual([expect.objectContaining({
      kind: 'error',
      data: expect.objectContaining({ code: 'ds-bot/payload-too-large' }),
    })])

    expect(remote.invoke).not.toHaveBeenCalled()
  })

  it('returns ds-bot-result for hello after scrubbing sensitive keys', async () => {
    const remote = fakeRemote({
      invoke: () => ({
        ok: true,
        value: { api: 1, apiMin: 1, token: 't', nested: { password: 'p', ok: 1 } },
      }),
    })
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, call('hello', {}))
    expect(remote.calls).toEqual([{ endpoint: 'hello', payload: {} }])
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-result',
      data: { ok: true, endpoint: 'hello', value: { api: 1, apiMin: 1, nested: { ok: 1 } } },
    }])
  })

  it('forces state avatars to ref and filters state by visibility', async () => {
    const remote = stateRemote()
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, call('state', { avatars: 'url', evil: 1 }))
    expect(remote.calls).toEqual([{ endpoint: 'state', payload: { avatars: 'ref' } }])
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-result',
      data: { ok: true, endpoint: 'state', value: EXPECTED_STATE },
    }])
  })

  it('drops unknown payload fields before relaying the call', async () => {
    const remote = stateRemote((endpoint) => endpoint === 'chat'
      ? { ok: true, value: { messages: [{ sessionId: 's1', text: 'hi' }] } }
      : { ok: true, value: {} })
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, call('chat', { botId: 'b1', evil: 'x' }))
    expect(remote.calls).toEqual([
      { endpoint: 'state', payload: { avatars: 'ref' } },
      { endpoint: 'chat', payload: { botId: 'b1' } },
    ])
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-result',
      data: {
        ok: true,
        endpoint: 'chat',
        value: { messages: [{ sessionId: 's1', text: 'hi' }] },
      },
    }])
  })

  it('sanitizes chat/room-chat/avatar answers against the visibility snapshot', async () => {
    const chatRemote = stateRemote(() => ({
      ok: true,
      value: {
        messages: [{ sessionId: 's1', text: 'hi' }],
        token: 't',
        hidden: { sessionId: 's-secret', text: 'no' },
        kept: 'ok',
      },
    }))
    const chat = makeHandler({ remote: chatRemote.remote })
    await chat.handler.handle('k1', chat.principal, call('chat', { botId: 'b1' }))
    expect(chat.sentFor('k1')).toEqual([{
      kind: 'ds-bot-result',
      data: {
        ok: true,
        endpoint: 'chat',
        value: { messages: [{ sessionId: 's1', text: 'hi' }], kept: 'ok' },
      },
    }])

    const roomRemote = stateRemote(() => ({
      ok: true,
      value: {
        messages: [{ roomId: 'r1', text: 'hi' }],
        hidden: { roomId: 'r2', text: 'no' },
      },
    }))
    const room = makeHandler({ remote: roomRemote.remote })
    await room.handler.handle('k1', room.principal, call('room-chat', { roomId: 'r1' }))
    expect(roomRemote.calls[1]).toEqual({ endpoint: 'room-chat', payload: { roomId: 'r1' } })
    expect(room.sentFor('k1')).toEqual([{
      kind: 'ds-bot-result',
      data: {
        ok: true,
        endpoint: 'room-chat',
        value: { messages: [{ roomId: 'r1', text: 'hi' }] },
      },
    }])

    const avatarRemote = stateRemote(() => ({ ok: true, value: { url: 'https://x/a.png' } }))
    const avatar = makeHandler({ remote: avatarRemote.remote })
    await avatar.handler.handle('k1', avatar.principal, call('avatar', { botId: 'b1' }))
    expect(avatarRemote.calls[1]).toEqual({ endpoint: 'avatar', payload: { botId: 'b1' } })
    expect(avatar.sentFor('k1')).toEqual([{
      kind: 'ds-bot-result',
      data: { ok: true, endpoint: 'avatar', value: { url: 'https://x/a.png' } },
    }])

    await avatar.handler.handle('k2', avatar.principal, call('avatar', { roomId: 'r1' }))
    expect(avatarRemote.calls[3]).toEqual({ endpoint: 'avatar', payload: { roomId: 'r1' } })
    expect(avatar.sentFor('k2')[0]).toMatchObject({ kind: 'ds-bot-result', data: { ok: true, endpoint: 'avatar' } })
  })

  it('filters notices through filterDsBotNotices', async () => {
    const remote = stateRemote((endpoint) => endpoint === 'notices'
      ? {
          ok: true,
          value: {
            notices: [{ id: 'n1', botId: 'b1' }, { id: 'n2', botId: 'b2' }],
            seq: 9,
            reset: true,
            boot: 'b',
            token: 't',
          },
        }
      : { ok: true, value: {} })
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, call('notices', { boot: 'b', since: 3 }))
    expect(remote.calls).toEqual([
      { endpoint: 'state', payload: { avatars: 'ref' } },
      { endpoint: 'notices', payload: { boot: 'b', since: 3 } },
    ])
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-result',
      data: {
        ok: true,
        endpoint: 'notices',
        value: { notices: [{ id: 'n1', botId: 'b1' }], boot: 'b', seq: 9, reset: true },
      },
    }])
  })

  it('hides bots whose parts contain an unauthorized session', async () => {
    const remote = stateRemote()
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
    // b3 的 sessionId 虽已授权，但 parts 里的 s-unseen 未授权 => 整只 Bot 不可见。
    await handler.handle('k1', principal, call('chat', { botId: 'b3' }))
    expect(sentFor('k1')).toEqual([{
      kind: 'error',
      data: { code: 'ds-bot/not-found', message: 'DS Bot entity was not found.' },
    }])
    expect(remote.calls.map(c => c.endpoint)).toEqual(['state'])
  })

  it('authorizes DS Bot internal sessions through the DS Bot workspace root', async () => {
    // DS Bot 的 Bot/群聊会话不在内核普通会话列表里，按会话查授权根查不到；
    // 能看见 DS Bot 工作区时，该工作区里属于 DS Bot 的实体仍应可见。
    const remote = fakeRemote({
      invoke: () => ({
        ok: true,
        value: {
          workspaceId: 'ws-dsbot',
          bots: [{ id: 'b9', sessionId: 's-internal' }],
          rooms: [],
          agents: [],
        },
      }),
    })
    // 会话判定明确拒绝，只有工作区授权能让它可见。
    const { handler, sentFor, principal } = makeHandler({
      remote: remote.remote,
      workspaceAuthorized: true,
      authorized: async () => false,
    })
    await handler.handle('k1', principal, call('state', {}))
    expect(sentFor('k1')).toHaveLength(1)
    const [frame] = sentFor('k1')
    expect(frame).toMatchObject({
      kind: 'ds-bot-result',
      data: {
        ok: true,
        endpoint: 'state',
        value: {
          workspaceId: 'ws-dsbot',
          bots: [{ id: 'b9', sessionId: 's-internal' }],
          rooms: [],
          agents: [],
        },
      },
    })
  })

  it('answers the same not-found for missing and unauthorized chat/room-chat/avatar targets', async () => {
    for (const botId of ['b-missing', 'b2', 'b3']) {
      const remote = stateRemote()
      const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
      await handler.handle('k1', principal, call('chat', { botId }))
      expect(sentFor('k1'), botId).toEqual([{
        kind: 'error',
        data: { code: 'ds-bot/not-found', message: 'DS Bot entity was not found.' },
      }])
      expect(remote.calls.map(c => c.endpoint), botId).toEqual(['state'])
    }

    for (const roomId of ['r-missing', 'r2', 'r3']) {
      const remote = stateRemote()
      const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
      await handler.handle('k1', principal, call('room-chat', { roomId }))
      expect(sentFor('k1'), roomId).toEqual([{
        kind: 'error',
        data: { code: 'ds-bot/not-found', message: 'DS Bot entity was not found.' },
      }])
      expect(remote.calls.map(c => c.endpoint), roomId).toEqual(['state'])
    }

    for (const payload of [{ botId: 'b-missing' }, { botId: 'b2' }, { roomId: 'r-missing' }, { roomId: 'r2' }]) {
      const remote = stateRemote()
      const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
      await handler.handle('k1', principal, call('avatar', payload))
      expect(sentFor('k1'), JSON.stringify(payload)).toEqual([{
        kind: 'error',
        data: { code: 'ds-bot/not-found', message: 'DS Bot entity was not found.' },
      }])
      expect(remote.calls.map(c => c.endpoint), JSON.stringify(payload)).toEqual(['state'])
    }
  })

  it('rejects malformed chat/room-chat/avatar parameters with INVALID_PARAMS', async () => {
    const cases: { payload: unknown; endpoint: string; message: string }[] = [
      { endpoint: 'chat', payload: {}, message: 'chat needs botId.' },
      { endpoint: 'room-chat', payload: {}, message: 'room-chat needs roomId.' },
      { endpoint: 'avatar', payload: {}, message: 'avatar needs exactly one of botId or roomId.' },
      { endpoint: 'avatar', payload: { botId: 'b1', roomId: 'r1' }, message: 'avatar needs exactly one of botId or roomId.' },
    ]
    for (const entry of cases) {
      const remote = stateRemote()
      const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
      await handler.handle('k1', principal, call(entry.endpoint, entry.payload))
      expect(sentFor('k1'), entry.endpoint).toEqual([{
        kind: 'error',
        data: { code: 'INVALID_PARAMS', message: entry.message },
      }])
    }
  })

  it('maps upstream bot errors and hides raw messages/paths', async () => {
    const cases: [string, string, string][] = [
      ['bot/not-found', 'ds-bot/not-found', 'DS Bot entity was not found.'],
      ['bot/refused', 'ds-bot/refused', 'DS Bot refused the request.'],
      ['bot/read-only', 'ds-bot/refused', 'DS Bot refused the request.'],
      ['bot/invalid', 'ds-bot/refused', 'DS Bot refused the request.'],
    ]
    for (const [upstream, code, message] of cases) {
      const remote = fakeRemote({
        invoke: () => ({ ok: false, error: { code: upstream, message: '/srv/secret/path', stack: 'trace' } }),
      })
      const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
      await handler.handle('k1', principal, call('hello', {}))
      expect(sentFor('k1'), upstream).toEqual([{ kind: 'error', data: { code, message } }])
      expect(JSON.stringify(sentFor('k1'))).not.toContain('/srv/secret/path')
    }
  })

  it('generalizes unknown upstream errors and thrown invoke errors without leaking details', async () => {
    const unknown = fakeRemote({
      invoke: () => ({
        ok: false,
        error: { code: 'internal/boom', message: 'ENOENT: /home/secret/file', stack: 'Error at /home/secret/x.ts' },
      }),
    })
    const first = makeHandler({ remote: unknown.remote })
    await first.handler.handle('k1', first.principal, call('hello', {}))
    expect(first.sentFor('k1')).toEqual([{
      kind: 'error',
      data: { code: 'ds-bot/failed', message: 'The DS Bot call failed.' },
    }])
    expect(JSON.stringify(first.sentFor('k1'))).not.toMatch(/ENOENT|\/home\/secret/)

    const throwing = fakeRemote({
      invoke: () => { throw new Error('connect ECONNREFUSED /var/private/socket') },
    })
    const second = makeHandler({ remote: throwing.remote })
    await second.handler.handle('k1', second.principal, call('state', {}))
    expect(second.sentFor('k1')).toEqual([{
      kind: 'error',
      data: { code: 'ds-bot/failed', message: 'The DS Bot call failed.' },
    }])
    expect(JSON.stringify(second.sentFor('k1'))).not.toContain('/var/private/socket')
  })

  it('reports ds-bot/invalid-response for malformed remote replies', async () => {
    for (const reply of [null, { ok: 'yes' }, {}]) {
      const remote = fakeRemote({ invoke: () => reply as unknown as InvokeReply })
      const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
      await handler.handle('k1', principal, call('hello', {}))
      expect(sentFor('k1'), JSON.stringify(reply)).toEqual([{
        kind: 'error',
        data: { code: 'ds-bot/invalid-response', message: expect.any(String) },
      }])
    }
  })

  it('reports ds-bot/too-large when a call response exceeds 8MiB', async () => {
    const huge = 'x'.repeat(8 * 1024 * 1024 + 64)
    const remote = fakeRemote({
      invoke: () => ({ ok: true, value: { blob: huge } }),
    })
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })
    await handler.handle('k1', principal, call('hello', {}))
    expect(sentFor('k1')).toEqual([{
      kind: 'error',
      data: { code: 'ds-bot/too-large', message: 'DS Bot response is too large.' },
    }])
  })
})

describe('DsBotHandler feed', () => {
  it('replays filtered events and emits feed-end when the upstream stream closes', async () => {
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      () => (async function* () {
        yield { event: 'hello', data: { revision: 1, api: 1, apiMin: 1, plugin: 'x', extra: 'drop' } }
        yield { event: 'message', data: { sessionId: 's1', text: 'hi', token: 't' } }
        yield { event: 'message', data: { sessionId: 's-secret', text: 'no' } }
        yield { event: 'room', data: { roomId: 'r1', extra: 1 } }
        yield { event: 'room', data: { roomId: 'r2' } }
        yield { event: 'notice', data: { id: 'n1', botId: 'b1' } }
        yield { event: 'notice', data: { id: 'n2', botId: 'b2' } }
        yield { event: 'send-confirmed', data: { sessionId: 's-secret', id: 'sc' } }
        yield { event: 'send-confirmed', data: { sessionId: 's1', id: 'sc-ok', token: 't' } }
        yield { event: 'stream', data: { sessionId: 's1', delta: 'd' } }
        yield { event: 'typing', data: { sessionId: 's1' } }
        yield { event: 'live', data: { work: { bots: { b1: {}, b2: {} } }, token: 't' } }
      })(),
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').some(frame => frame.kind === 'ds-bot-feed-end'))

    expect(sentFor('k1')).toEqual([
      { kind: 'ds-bot-feed', data: { event: 'hello', data: { revision: 1, api: 1, plugin: 'x' } } },
      { kind: 'ds-bot-feed', data: { event: 'message', data: { sessionId: 's1', text: 'hi' } } },
      { kind: 'ds-bot-feed', data: { event: 'room', data: { roomId: 'r1' } } },
      { kind: 'ds-bot-feed', data: { event: 'notice', data: { id: 'n1', botId: 'b1' } } },
      { kind: 'ds-bot-feed', data: { event: 'send-confirmed', data: { sessionId: 's1', id: 'sc-ok' } } },
      { kind: 'ds-bot-feed', data: { event: 'stream', data: { sessionId: 's1', delta: 'd' } } },
      {
        kind: 'ds-bot-feed',
        data: {
          event: 'live',
          data: {
            work: { bots: { b1: { x: 1 } } },
            inbox: { items: [{ sessionId: 's1', group: 'g' }], count: 1 },
          },
        },
      },
      { kind: 'ds-bot-feed-end', data: { reason: 'closed' } },
    ])
    // 初始 state + live 触发的一次刷新；hello 的 revision 与 state 相同，不额外刷新。
    expect(remote.calls.filter(c => c.endpoint === 'state')).toHaveLength(2)
    expect(remote.calls.filter(c => c.endpoint === 'state').every(c => c.payload.avatars === 'ref')).toBe(true)
  })

  it('refreshes state and visibility on revision events so revoked access stops leaking', async () => {
    let allowed = new Set(ALLOWED)
    const authorized = vi.fn(async (_principal: Principal, sessionId: string) => allowed.has(sessionId))
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      () => (async function* () {
        yield { event: 'message', data: { sessionId: 's1', text: 'before' } }
        allowed = new Set()
        yield { event: 'revision', data: { revision: 2 } }
        yield { event: 'message', data: { sessionId: 's1', text: 'after' } }
      })(),
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote, authorized })
    const callsBefore = authorized.mock.calls.length

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').some(frame => frame.kind === 'ds-bot-feed-end'))

    expect(sentFor('k1')).toEqual([
      { kind: 'ds-bot-feed', data: { event: 'message', data: { sessionId: 's1', text: 'before' } } },
      { kind: 'ds-bot-feed', data: { event: 'revision', data: { revision: 2 } } },
      { kind: 'ds-bot-feed-end', data: { reason: 'closed' } },
    ])
    expect(remote.calls.filter(c => c.endpoint === 'state')).toHaveLength(2)
    expect(authorized.mock.calls.length).toBeGreaterThan(callsBefore + 5)
  })

  it('refreshes state and visibility on a live event', async () => {
    let allowed = new Set(ALLOWED)
    const authorized = vi.fn(async (_principal: Principal, sessionId: string) => allowed.has(sessionId))
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      () => (async function* () {
        allowed = new Set()
        yield { event: 'live', data: {} }
        yield { event: 'message', data: { sessionId: 's1', text: 'after' } }
      })(),
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote, authorized })
    const callsBefore = authorized.mock.calls.length

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').some(frame => frame.kind === 'ds-bot-feed-end'))

    expect(sentFor('k1')).toEqual([
      {
        kind: 'ds-bot-feed',
        data: {
          event: 'live',
          data: {
            work: { bots: {} },
            inbox: { items: [], count: 0 },
          },
        },
      },
      { kind: 'ds-bot-feed-end', data: { reason: 'closed' } },
    ])
    expect(remote.calls.filter(c => c.endpoint === 'state')).toHaveLength(2)
    expect(authorized.mock.calls.length).toBeGreaterThan(callsBefore + 5)
  })

  it('refreshes state and visibility when hello carries a newer revision', async () => {
    let allowed = new Set<string>()
    const authorized = vi.fn(async (_principal: Principal, sessionId: string) => allowed.has(sessionId))
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      () => (async function* () {
        allowed = new Set(ALLOWED)
        yield { event: 'hello', data: { revision: 2, api: 1 } }
        yield { event: 'message', data: { sessionId: 's1', text: 'granted' } }
      })(),
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote, authorized })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').some(frame => frame.kind === 'ds-bot-feed-end'))

    expect(sentFor('k1')).toEqual([
      { kind: 'ds-bot-feed', data: { event: 'hello', data: { revision: 2, api: 1 } } },
      { kind: 'ds-bot-feed', data: { event: 'message', data: { sessionId: 's1', text: 'granted' } } },
      { kind: 'ds-bot-feed-end', data: { reason: 'closed' } },
    ])
    expect(remote.calls.filter(c => c.endpoint === 'state')).toHaveLength(2)
  })

  it('does not refetch state when hello repeats the current revision', async () => {
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      () => (async function* () {
        yield { event: 'hello', data: { revision: STATE.revision, api: 1 } }
      })(),
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').some(frame => frame.kind === 'ds-bot-feed-end'))

    expect(remote.calls.filter(c => c.endpoint === 'state')).toHaveLength(1)
    expect(sentFor('k1')).toEqual([
      { kind: 'ds-bot-feed', data: { event: 'hello', data: { revision: 1, api: 1 } } },
      { kind: 'ds-bot-feed-end', data: { reason: 'closed' } },
    ])
  })

  it('aborts the upstream signal and closes the iterator on unsubscribe', async () => {
    const signals: AbortSignal[] = []
    let iteratorClosed = false
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      (signal) => {
        signals.push(signal)
        return (async function* () {
          try {
            yield { event: 'notice', data: { id: 'n1', sessionId: 's1' } }
            await waitForAbort(signal)
          } finally {
            iteratorClosed = true
          }
        })()
      },
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').length >= 1)
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-feed',
      data: { event: 'notice', data: { id: 'n1', sessionId: 's1' } },
    }])

    await handler.handle('k1', principal, unsubscribe())
    await waitUntil(() => iteratorClosed)

    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(true)
    expect(sentFor('k1')).toEqual([
      { kind: 'ds-bot-feed', data: { event: 'notice', data: { id: 'n1', sessionId: 's1' } } },
      { kind: 'ds-bot-feed-end', data: { reason: 'unsubscribed' } },
    ])
  })

  it('aborts the upstream signal and closes the iterator on closeClient without sending a frame', async () => {
    const signals: AbortSignal[] = []
    let iteratorClosed = false
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      (signal) => {
        signals.push(signal)
        return (async function* () {
          try {
            yield { event: 'notice', data: { id: 'n1', sessionId: 's1' } }
            await waitForAbort(signal)
          } finally {
            iteratorClosed = true
          }
        })()
      },
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').length >= 1)

    handler.closeClient('k1')
    await waitUntil(() => iteratorClosed)

    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(true)
    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-feed',
      data: { event: 'notice', data: { id: 'n1', sessionId: 's1' } },
    }])
  })

  it('delivers each feed only to its own connection key', async () => {
    const signals: AbortSignal[] = []
    let closedStreams = 0
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      (signal) => {
        const index = signals.length
        signals.push(signal)
        return (async function* () {
          try {
            yield { event: 'message', data: { sessionId: 's1', text: `msg-${index}` } }
            await waitForAbort(signal)
          } finally {
            closedStreams++
          }
        })()
      },
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').length >= 1)
    await handler.handle('k2', principal, subscribe())
    await waitUntil(() => sentFor('k2').length >= 1)

    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-feed',
      data: { event: 'message', data: { sessionId: 's1', text: 'msg-0' } },
    }])
    expect(sentFor('k2')).toEqual([{
      kind: 'ds-bot-feed',
      data: { event: 'message', data: { sessionId: 's1', text: 'msg-1' } },
    }])

    await handler.handle('k1', principal, unsubscribe())
    await waitUntil(() => closedStreams === 1)
    expect(sentFor('k1')).toEqual([
      { kind: 'ds-bot-feed', data: { event: 'message', data: { sessionId: 's1', text: 'msg-0' } } },
      { kind: 'ds-bot-feed-end', data: { reason: 'unsubscribed' } },
    ])
    // k2 既没收到 k1 的结束帧，也没被中止。
    expect(sentFor('k2')).toEqual([{
      kind: 'ds-bot-feed',
      data: { event: 'message', data: { sessionId: 's1', text: 'msg-1' } },
    }])
    expect(signals[1]?.aborted).toBe(false)

    handler.closeClient('k2')
    await waitUntil(() => closedStreams === 2)
    expect(signals[1]?.aborted).toBe(true)
  })

  it('ends the feed with reason failed and a generic message when the stream throws', async () => {
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      () => (async function* () {
        yield { event: 'hello', data: { revision: 1, api: 1 } }
        throw new Error('upstream /srv/secret/path failed')
      })(),
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').some(frame => frame.kind === 'ds-bot-feed-end'))

    expect(sentFor('k1')).toEqual([
      { kind: 'ds-bot-feed', data: { event: 'hello', data: { revision: 1, api: 1 } } },
      {
        kind: 'ds-bot-feed-end',
        data: { reason: 'failed', code: 'ds-bot/failed', message: 'The DS Bot call failed.' },
      },
    ])
    expect(JSON.stringify(sentFor('k1'))).not.toContain('/srv/secret/path')
  })

  it('ends the feed with reason invalid-response for malformed upstream events', async () => {
    const remote = stateRemote(
      () => ({ ok: true, value: {} }),
      () => (async function* () {
        yield { data: {} }
      })(),
    )
    const { handler, sentFor, principal } = makeHandler({ remote: remote.remote })

    await handler.handle('k1', principal, subscribe())
    await waitUntil(() => sentFor('k1').some(frame => frame.kind === 'ds-bot-feed-end'))

    expect(sentFor('k1')).toEqual([{
      kind: 'ds-bot-feed-end',
      data: { reason: 'invalid-response' },
    }])
  })
})

describe('DsBotProbe', () => {
  it('reports unavailable when there is no remote handle', async () => {
    const probe = new DsBotProbe(() => undefined)
    expect(await probe.refresh()).toBe(false)
    expect(probe.available).toBe(false)
  })

  it('probes hello and accepts api or apiMin === 1', async () => {
    const invoke = vi.fn(async (): Promise<unknown> => ({ ok: true, value: { api: 1 } }))
    const remote = { invoke, stream: vi.fn() } as unknown as HostRemoteHandle
    const probe = new DsBotProbe(() => remote)

    expect(await probe.refresh()).toBe(true)
    expect(probe.available).toBe(true)
    expect(invoke).toHaveBeenCalledWith('dsBot', 'call', { endpoint: 'hello', payload: {} }, expect.any(AbortSignal))

    invoke.mockResolvedValueOnce({ ok: true, value: { apiMin: 1 } })
    expect(await probe.refresh()).toBe(true)
    expect(probe.available).toBe(true)
  })

  it('aborts an in-flight probe when stopped and coalesces concurrent refreshes', async () => {
    let signal: AbortSignal | undefined
    let resolveProbe: (value: unknown) => void = () => {}
    const invoke = vi.fn((_ns: string, _method: string, _args: unknown, s?: AbortSignal) => {
      signal = s
      return new Promise((resolve) => { resolveProbe = resolve })
    })
    const remote = { invoke, stream: vi.fn() } as unknown as HostRemoteHandle
    const probe = new DsBotProbe(() => remote)

    const first = probe.refresh()
    const second = probe.refresh()
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(signal).toBeInstanceOf(AbortSignal)
    probe.stop()
    expect(signal?.aborted).toBe(true)
    resolveProbe({ ok: true, value: { api: 1 } })
    expect(await first).toBe(true)
    expect(await second).toBe(true)
  })

  it('returns false on failed hello and clears a previously available state', async () => {
    const invoke = vi.fn(async (): Promise<unknown> => ({ ok: true, value: { api: 1 } }))
    const remote = { invoke, stream: vi.fn() } as unknown as HostRemoteHandle
    const probe = new DsBotProbe(() => remote)

    expect(await probe.refresh()).toBe(true)

    for (const reply of [
      { ok: false, error: { code: 'bot/refused' } },
      { ok: true, value: { api: 2 } },
      { ok: true, value: {} },
      null,
    ]) {
      invoke.mockResolvedValueOnce(reply)
      expect(await probe.refresh(), JSON.stringify(reply)).toBe(false)
      expect(probe.available).toBe(false)
    }

    invoke.mockRejectedValueOnce(new Error('/abs/path boom'))
    expect(await probe.refresh()).toBe(false)
    expect(probe.available).toBe(false)
  })

  it('start polls immediately and on the configured interval until stopped', async () => {
    vi.useFakeTimers()
    try {
      const invoke = vi.fn(async (): Promise<unknown> => ({ ok: true, value: { api: 1 } }))
      const remote = { invoke, stream: vi.fn() } as unknown as HostRemoteHandle
      const probe = new DsBotProbe(() => remote, 1000)

      const stop = probe.start()
      expect(typeof stop).toBe('function')
      await vi.advanceTimersByTimeAsync(0)
      expect(invoke).toHaveBeenCalledTimes(1)
      expect(probe.available).toBe(true)

      await vi.advanceTimersByTimeAsync(1000)
      expect(invoke).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(2000)
      expect(invoke).toHaveBeenCalledTimes(4)

      stop()
      await vi.advanceTimersByTimeAsync(5000)
      expect(invoke).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })
})
