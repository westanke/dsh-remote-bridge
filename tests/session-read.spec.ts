/**
 * 会话已读/未读处理器（issue IL2FG6）。
 *
 * 依据 AGENTS.md §4「改桥必测安全」：新增对外端点必须验未带/越权 scope 被拒、
 * 缺服务时回结构化错误而不是静默。
 *
 * 这里用假 `HostRemoteHandle` 直测处理器，不启真服务器 —— 帧契约本身由
 * `mobile-frame-contract.spec.ts` 与真机 e2e 覆盖。
 */
import { describe, expect, it, vi } from 'vitest'
import { SessionReadHandler } from '../src/host/ws-session-read.ts'
import type { HostRemoteHandle } from '../src/host/ws-host-services.ts'
import type { Principal } from '../src/shared/contracts.ts'

function device(scopes: string[]): Principal {
  return {
    kind: 'device',
    id: 'dev-1',
    name: 'Test Phone',
    scopes: new Set(scopes) as never,
    rootIds: new Set(['root-1']),
    allowAllPaths: false,
  }
}

function frames(): { send: (frame: unknown) => void; sent: Record<string, unknown>[] } {
  const sent: Record<string, unknown>[] = []
  return { sent, send: frame => sent.push(frame as Record<string, unknown>) }
}

function harness(
  remote: HostRemoteHandle | undefined,
  scopes: string[] = ['chat.read', 'chat.write'],
  visible: (principal: Principal, sessionId: string) => Promise<boolean> = async () => true,
) {
  const out = frames()
  const handler = new SessionReadHandler(remote, () => out.send as never, visible)
  return { handler, ...out, principal: device(scopes) }
}

/** 假句柄：follow 推一次 baseline 与一次 changed 后自然结束。 */
function fakeRemote(overrides: Partial<HostRemoteHandle> = {}): HostRemoteHandle {
  return {
    invoke: vi.fn(async () => undefined),
    stream: vi.fn(async () => (async function* () {
      yield { type: 'baseline', items: [
        { sessionId: 's1', completedTurn: 3, failed: false, readTurn: 1, manualUnread: true },
      ] }
      yield { type: 'changed', state: { sessionId: 's1', completedTurn: 4, failed: true, readTurn: 1, manualUnread: true } }
    })()),
    ...overrides,
  } as HostRemoteHandle
}

describe('SessionReadHandler', () => {
  it('忽略不相干的帧（返回 false 让分发链继续）', async () => {
    const { handler, principal } = harness(fakeRemote())
    expect(await handler.handle('k1', principal, { type: 'ping' })).toBe(false)
  })

  it('read scope 缺失时拒绝 subscribe（403）', async () => {
    const { handler, principal } = harness(fakeRemote(), ['chat.write'])
    await expect(handler.handle('k1', principal, { type: 'session-read-subscribe' }))
      .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_SCOPE' })
  })

  it('write scope 缺失时拒绝 mark（403）', async () => {
    const { handler, principal } = harness(fakeRemote(), ['chat.read'])
    await expect(handler.handle('k1', principal, { type: 'session-read-mark', sessionId: 's1', mark: { type: 'unread' } }))
      .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_SCOPE' })
  })

  it('订阅后原样透传 baseline 与 changed，流结束时补 end', async () => {
    const { handler, principal, sent } = harness(fakeRemote())
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(sent.length).toBe(3))
    expect(sent[0]).toEqual({
      kind: 'session-read',
      data: { type: 'baseline', items: [{ sessionId: 's1', completedTurn: 3, failed: false, readTurn: 1, manualUnread: true }] },
    })
    expect(sent[1]).toMatchObject({ kind: 'session-read', data: { type: 'changed' } })
    expect(sent[2]).toMatchObject({ kind: 'session-read-end', data: { reason: 'closed' } })
  })

  it('内核服务缺席时 subscribe 仍回一条 end（reason=unavailable），不是静默', async () => {
    const { handler, principal, sent } = harness(undefined)
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ kind: 'session-read-end', data: { reason: 'unavailable' } })
  })

  it('mark 成功回 marked，且把入参原样交给内核', async () => {
    const invoke = vi.fn(async () => undefined)
    const { handler, principal, sent } = harness(fakeRemote({ invoke }))
    await handler.handle('k1', principal, {
      type: 'session-read-mark',
      sessionId: 's1',
      mark: { type: 'read', throughTurn: 7 },
    })
    // 第二个实参必须叫 `action`（内核形参名：`mark(sessionId, action)`）。
    // 曾误传 `mark`，内核按缺参拒绝、客户端未读清不掉；这条断言是那次真机回归的门。
    expect(invoke).toHaveBeenCalledWith('sessionStatus', 'mark', {
      sessionId: 's1',
      action: { type: 'read', throughTurn: 7 },
    })
    expect(sent[0]).toEqual({ kind: 'session-read-marked', data: { sessionId: 's1', mark: { type: 'read', throughTurn: 7 } } })
  })

  it('mark 入参非法时回 INVALID_PARAMS 且不调内核', async () => {
    const invoke = vi.fn(async () => undefined)
    const { handler, principal, sent } = harness(fakeRemote({ invoke }))
    await handler.handle('k1', principal, { type: 'session-read-mark', sessionId: 's1', mark: { type: 'read' } })
    expect(invoke).not.toHaveBeenCalled()
    expect(sent[0]).toMatchObject({ kind: 'error', data: { code: 'INVALID_PARAMS' } })
  })

  it('sessionId 缺失时回 MISSING_PARAMS', async () => {
    const { handler, principal, sent } = harness(fakeRemote())
    await handler.handle('k1', principal, { type: 'session-read-mark', mark: { type: 'unread' } })
    expect(sent[0]).toMatchObject({ kind: 'error', data: { code: 'MISSING_PARAMS' } })
  })

  it('上游形状不合规时断流并报 invalid-response（不透半截数据）', async () => {
    const remote = fakeRemote({
      stream: vi.fn(async () => (async function* () {
        yield { type: 'baseline', items: 'not-an-array' }
      })()) as never,
    })
    const { handler, principal, sent } = harness(remote)
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(sent.length).toBe(1))
    expect(sent[0]).toMatchObject({ kind: 'session-read-end', data: { reason: 'invalid-response' } })
  })

  it('closeClient 中止跟随流，且不再推帧', async () => {
    let released: (() => void) | undefined
    const remote = fakeRemote({
      stream: vi.fn(async (_ns, _m, _a, signal: AbortSignal) => (async function* () {
        yield { type: 'baseline', items: [] }
        await new Promise<void>(resolve => { released = resolve })
        if (signal.aborted) return
        yield { type: 'changed', state: { sessionId: 's1', completedTurn: 1, failed: false, readTurn: 0, manualUnread: false } }
      })()) as never,
    })
    const { handler, principal, sent } = harness(remote)
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(sent.length).toBe(1))
    handler.closeClient('k1')
    released!()
    // 给微任务一次机会：不应再多出任何帧（abort 后既不推 changed 也不推 end）。
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(sent).toHaveLength(1)
  })

  it('再次 subscribe 换掉旧流：最终只有一条流在推（不叠加）', async () => {
    // 每条流都不主动结束（真实 `follow` 就是这样），这样才能看清「旧流有没有被 abort 掉」。
    const streams: AbortSignal[] = []
    const remote = fakeRemote({
      stream: vi.fn(async (_ns, _m, _a, signal: AbortSignal) => {
        streams.push(signal)
        return (async function* (): AsyncGenerator<unknown> {
          yield { type: 'baseline', items: [] }
          await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        })()
      }) as never,
    })
    const { handler, principal, sent } = harness(remote)
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(streams).toHaveLength(1))
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(streams).toHaveLength(2))
    // 第一次的流必须已被 abort（否则两条流会同时往一个连接推帧）。
    expect(streams[0]?.aborted).toBe(true)
    expect(streams[1]?.aborted).toBe(false)
    // 旧流被 abort 后**不再**补 end（那是「上游关了」的语义，不是「你取消了」）。
    expect(sent.filter(f => (f as { kind: string }).kind === 'session-read-end')).toHaveLength(0)
  })

  // ── 会话级授权（B1）：follow 走 owner 身份，内核不按设备过滤，
  //    所以读位必须逐条过 isSessionAuthorized —— 漏判就是越权读。
  it('baseline 逐条按会话授权过滤：不可见会话的读位不出现在 items 里', async () => {
    const remote = fakeRemote({
      stream: vi.fn(async () => (async function* () {
        yield { type: 'baseline', items: [
          { sessionId: 'root-1/s1', completedTurn: 1, failed: false, readTurn: 0, manualUnread: false },
          { sessionId: 'root-2/secret', completedTurn: 9, failed: true, readTurn: 0, manualUnread: true },
        ] }
      })()) as never,
    })
    const { handler, principal, sent } = harness(remote, undefined, async (_p, id) => id.startsWith('root-1/'))
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(sent[0]).toMatchObject({ kind: 'session-read' }))
    expect(sent[0]).toEqual({
      kind: 'session-read',
      data: { type: 'baseline', items: [{ sessionId: 'root-1/s1', completedTurn: 1, failed: false, readTurn: 0, manualUnread: false }] },
    })
    // 全被过滤也要回一条空 baseline：否则客户端会一直停在「还没收到基线」。
    expect(sent[0]).toMatchObject({ data: { items: [{ sessionId: 'root-1/s1' }] } })
  })

  it('baseline 全不可见时回空 items 而不是不发基线', async () => {
    const { handler, principal, sent } = harness(fakeRemote(), undefined, async () => false)
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(1))
    expect(sent[0]).toEqual({ kind: 'session-read', data: { type: 'baseline', items: [] } })
  })

  it('changed 指向不可见会话时整帧丢弃', async () => {
    const remote = fakeRemote({
      stream: vi.fn(async () => (async function* () {
        yield { type: 'changed', state: { sessionId: 'root-2/secret', completedTurn: 9, failed: true, readTurn: 0, manualUnread: true } }
      })()) as never,
    })
    const { handler, principal, sent } = harness(remote, undefined, async () => false)
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(sent.length).toBe(1))
    expect(sent[0]).toMatchObject({ kind: 'session-read-end', data: { reason: 'closed' } })
  })

  it('mark 未授权会话回 SESSION_FORBIDDEN 且不调内核', async () => {
    const invoke = vi.fn(async () => undefined)
    const { handler, principal, sent } = harness(fakeRemote({ invoke }), undefined, async () => false)
    await handler.handle('k1', principal, { type: 'session-read-mark', sessionId: 'root-2/secret', mark: { type: 'unread' } })
    expect(invoke).not.toHaveBeenCalled()
    expect(sent[0]).toMatchObject({ kind: 'error', data: { code: 'SESSION_FORBIDDEN' } })
  })

  // ── S2：错误文案不得泄漏宿主绝对路径。
  it('mark 上游抛错时不透原文（不含路径片段）', async () => {
    const invoke = vi.fn(async () => { throw Object.assign(new Error('/home/wangke/.dsh/sessions/x.json not found'), { code: 'ENOENT' }) })
    const { handler, principal, sent } = harness(fakeRemote({ invoke }))
    await handler.handle('k1', principal, { type: 'session-read-mark', sessionId: 's1', mark: { type: 'unread' } })
    const body = (sent[0] as { data: { code: string; message: string } }).data
    expect(body.code).toBe('session-read/failed')
    expect(body.message).not.toContain('/')
    expect(body.message).not.toContain('wangke')
    expect(body.message).toBe('The kernel sessionStatus call failed.')
  })

  it('follow 流中途抛错时回 end(failed)，文案同样脱敏', async () => {
    const remote = fakeRemote({
      stream: vi.fn(async () => (async function* () {
        yield { type: 'baseline', items: [] }
        throw Object.assign(new Error('/media/wangke/OFFICE/secret.txt EACCES'), { code: 'EACCES' })
      })()) as never,
    })
    const { handler, principal, sent } = harness(remote)
    await handler.handle('k1', principal, { type: 'session-read-subscribe' })
    await vi.waitFor(() => expect(sent.length).toBe(2))
    expect(sent[1]).toMatchObject({ kind: 'session-read-end', data: { reason: 'failed', code: 'session-read/failed' } })
    expect((sent[1] as { data: { message: string } }).data.message).not.toContain('/')
  })

  // ── S3：sessionId 上限与 API.md 的 ≤2048 一致。
  it('sessionId 超长时回 INVALID_PARAMS 且不调内核', async () => {
    const invoke = vi.fn(async () => undefined)
    const { handler, principal, sent } = harness(fakeRemote({ invoke }))
    await handler.handle('k1', principal, { type: 'session-read-mark', sessionId: 'x'.repeat(2049), mark: { type: 'unread' } })
    expect(invoke).not.toHaveBeenCalled()
    expect(sent[0]).toMatchObject({ kind: 'error', data: { code: 'INVALID_PARAMS' } })
  })

  // ── S1：send 抛错不能再造出 unhandledRejection。
  it('follow 期间 send 持续抛错时不产生未处理拒绝', async () => {
    const rejections: unknown[] = []
    const onRejection = (reason: unknown): void => { rejections.push(reason) }
    process.on('unhandledRejection', onRejection)
    try {
      let calls = 0
      const out = frames()
      const handler = new SessionReadHandler(fakeRemote(), () => ((frame: unknown) => {
        calls += 1
        void frame
        throw new Error('connection gone')
      }) as never, async () => true)
      await handler.handle('k1', device(['chat.read', 'chat.write']), { type: 'session-read-subscribe' })
      await vi.waitFor(() => expect(calls).toBeGreaterThan(0))
      await new Promise(resolve => setTimeout(resolve, 30))
      expect(rejections).toHaveLength(0)
      void out
    } finally {
      process.off('unhandledRejection', onRejection)
    }
  })
})
