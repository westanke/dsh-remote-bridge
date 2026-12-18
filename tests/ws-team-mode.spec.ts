/**
 * 团队动作会话级开关：读帧 `agent-team.enabled` 与写帧 `team-mode-set`（2026-12-18）。
 *
 * 按 AGENTS.md §4「改桥必测安全」：写帧经 owner peer 调内核，内核不做设备过滤，
 * 所以这里必须钉住「会话不可见时不触达内核」「上游错误不回显宿主路径」；
 * 帧词表/契约由 mobile-frame-contract.spec.ts 对拍，这里只测处理器行为。
 */
import { describe, expect, it, vi } from 'vitest'
import type { DshChatAdapter } from '../src/host/chat-adapter.ts'
import type { HostRemoteHandle } from '../src/host/ws-host-services.ts'
import type { ClientFrame, SendFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import { agentTeamsRemoteAvailable, AgentTeamsProbe, TeamHandler } from '../src/host/ws-team.ts'
import type { Principal } from '../src/shared/contracts.ts'

function device(): Principal {
  return { kind: 'device', id: 'dev-1', name: 'Test Phone' }
}

const READY = {
  asOfSeq: 7,
  kind: 'sequenced',
  values: {
    agentTeam: {
      enabled: true,
      members: [{ id: 'm1' }],
      tasks: [{ id: 't1' }],
    },
  },
}

interface Harness {
  handler: TeamHandler
  sent: ServerFrame[]
  invoke: ReturnType<typeof vi.fn>
  visibility: ReturnType<typeof vi.fn>
  setProjection: (value: unknown) => void
  principal: Principal
}

function harness(options: {
  visible?: boolean
  /** null = 没有内核远程句柄（走 unavailable 分支）。 */
  remote?: HostRemoteHandle | null
  projection?: unknown
} = {}): Harness {
  const sent: ServerFrame[] = []
  const send: SendFrame = frame => { sent.push(frame) }
  const invoke = vi.fn(async (_namespace: string, _method: string, _args?: Record<string, unknown>) => ({ ok: true as const, value: undefined }))
  const defaultRemote = {
    invoke,
    stream: async () => (async function* () { /* 本处理器不订阅流 */ })(),
  } as unknown as HostRemoteHandle
  const remote = options.remote === null ? undefined : options.remote ?? defaultRemote
  let projection: unknown = options.projection ?? READY
  const visibility = vi.fn(async () => options.visible ?? true)
  const chat = {
    sessionProjections: vi.fn(async () => projection),
    isSessionAuthorized: visibility,
  } as unknown as DshChatAdapter
  return {
    handler: new TeamHandler(chat, send, remote, visibility),
    sent,
    invoke,
    visibility,
    setProjection: value => { projection = value },
    principal: device(),
  }
}

function dataOf(frame: ServerFrame | undefined): Record<string, unknown> {
  return (frame?.data ?? {}) as Record<string, unknown>
}

describe('agent-team reply carries enabled', () => {
  it('mirrors the projection boolean at the top level and inside agentTeam', async () => {
    const h = harness()
    expect(await h.handler.handle(h.principal, { type: 'agent-team', sessionId: 's1', requestId: 'r1' })).toBe(true)
    const frame = h.sent.find(item => item.kind === 'agent-team')
    const data = dataOf(frame)
    expect(data.projectionState).toBe('ready')
    expect(data.asOfSeq).toBe(7)
    expect(data.enabled).toBe(true)
    const team = data.agentTeam as Record<string, unknown>
    expect(team.enabled).toBe(true)
    // 既有成员/任务与 requestId 回显未被新字段挤掉。
    expect(team.members).toHaveLength(1)
    expect(team.tasks).toHaveLength(1)
    expect(data.requestId).toBe('r1')
  })

  it('defaults missing and non-boolean enabled to false without failing the whole frame', async () => {
    for (const raw of [
      { members: [], tasks: [] },
      { enabled: 'yes', members: [], tasks: [] },
      { enabled: 1, members: [], tasks: [] },
    ]) {
      const h = harness({ projection: { kind: 'sequenced', values: { agentTeam: raw } } })
      await h.handler.handle(h.principal, { type: 'agent-team', sessionId: 's1' })
      expect(h.sent.some(item => item.kind === 'error')).toBe(false)
      const data = dataOf(h.sent.find(item => item.kind === 'agent-team'))
      expect(data.enabled).toBe(false)
      expect((data.agentTeam as Record<string, unknown>).enabled).toBe(false)
      expect((data.agentTeam as Record<string, unknown>).members).toEqual([])
    }
  })

  it('keeps the three projection states intact', async () => {
    const migration = harness({ projection: { kind: 'migration-required' } })
    await migration.handler.handle(migration.principal, { type: 'agent-team', sessionId: 's1' })
    const migrationData = dataOf(migration.sent.find(item => item.kind === 'agent-team'))
    expect(migrationData.projectionState).toBe('migration-required')
    expect(migrationData.agentTeam).toBeUndefined()
    expect(migrationData.enabled).toBeUndefined()

    const unavailable = harness({ projection: { kind: 'sequenced', values: { agentTeam: null } } })
    await unavailable.handler.handle(unavailable.principal, { type: 'agent-team', sessionId: 's1' })
    const unavailableData = dataOf(unavailable.sent.find(item => item.kind === 'agent-team'))
    expect(unavailableData.projectionState).toBe('unavailable')
    expect(unavailableData.enabled).toBe(false)

    // subagents 帧的形状一字不变（不意外多出 enabled）。
    const catalog = harness({ projection: { kind: 'sequenced', values: { subagentCatalog: [] } } })
    await catalog.handler.handle(catalog.principal, { type: 'subagents', sessionId: 's1' })
    expect(dataOf(catalog.sent.find(item => item.kind === 'subagents')).enabled).toBeUndefined()
  })
})

describe('team-mode-set write frame', () => {
  const valid: ClientFrame = { type: 'team-mode-set', sessionId: 's1', enabled: true, requestId: 'r9' }

  it('ignores unrelated frames so the dispatch chain can continue', async () => {
    const h = harness()
    expect(await h.handler.handle(h.principal, { type: 'ping' })).toBe(false)
    expect(h.sent).toHaveLength(0)
  })

  it('invokes agentTeams/setEnabled with the kernel argument names and echoes requestId', async () => {
    const h = harness()
    expect(await h.handler.handle(h.principal, valid)).toBe(true)
    expect(h.invoke).toHaveBeenCalledWith('agentTeams', 'setEnabled', { agentId: 's1', enabled: true })
    const reply = h.sent.find(item => item.kind === 'team-mode-set')
    expect(dataOf(reply)).toEqual({ sessionId: 's1', enabled: true, requestId: 'r9' })
  })

  it('passes enabled:false through unchanged', async () => {
    const h = harness()
    await h.handler.handle(h.principal, { type: 'team-mode-set', sessionId: 's1', enabled: false })
    expect(h.invoke).toHaveBeenCalledWith('agentTeams', 'setEnabled', { agentId: 's1', enabled: false })
    expect(dataOf(h.sent[0]).enabled).toBe(false)
  })

  it('rejects bad parameters before touching the kernel', async () => {
    const missing = harness()
    await missing.handler.handle(missing.principal, { type: 'team-mode-set', enabled: true })
    expect(dataOf(missing.sent[0]).code).toBe('MISSING_PARAMS')
    expect(missing.invoke).not.toHaveBeenCalled()

    const badType = harness()
    await badType.handler.handle(badType.principal, { type: 'team-mode-set', sessionId: 's1', enabled: 'true' })
    expect(dataOf(badType.sent[0]).code).toBe('INVALID_PARAMS')
    expect(badType.invoke).not.toHaveBeenCalled()

    const tooLong = harness()
    await tooLong.handler.handle(tooLong.principal, { type: 'team-mode-set', sessionId: 'x'.repeat(2049), enabled: true })
    expect(dataOf(tooLong.sent[0]).code).toBe('INVALID_PARAMS')
    expect(tooLong.invoke).not.toHaveBeenCalled()
  })

  it('never reaches the kernel for an invisible session (security)', async () => {
    const h = harness({ visible: false })
    await h.handler.handle(h.principal, valid)
    expect(h.visibility).toHaveBeenCalledWith(h.principal, 's1')
    expect(h.invoke).not.toHaveBeenCalled()
    const data = dataOf(h.sent[0])
    expect(data.code).toBe('SESSION_FORBIDDEN')
    expect(data.requestType).toBe('team-mode-set')
    expect(data.requestId).toBe('r9')
  })

  it('answers unavailable when no kernel remote handle is injected', async () => {
    const h = harness({ remote: null })
    await h.handler.handle(h.principal, valid)
    expect(h.invoke).not.toHaveBeenCalled()
    expect(dataOf(h.sent[0]).code).toBe('team-mode-set/unavailable')
  })

  it('maps a RemoteResult error branch to a fixed error (no upstream message leak)', async () => {
    const h = harness()
    h.invoke.mockImplementation(async () => ({
      ok: false,
      error: { code: 'agent-team/not-found', message: 'secret /home/wangke/session' },
    }))
    await h.handler.handle(h.principal, valid)
    const data = dataOf(h.sent.find(item => item.kind === 'error'))
    expect(data.code).toBe('team-mode-set/failed')
    expect(JSON.stringify(data)).not.toContain('/home/wangke')
    expect(h.sent.some(item => item.kind === 'team-mode-set')).toBe(false)
  })

  it('does not let a thrown kernel error escape or leak its message', async () => {
    const h = harness()
    h.invoke.mockImplementation(async () => { throw new Error('ENOENT /home/wangke/secret') })
    await expect(h.handler.handle(h.principal, valid)).resolves.toBe(true)
    const data = dataOf(h.sent.find(item => item.kind === 'error'))
    expect(data.code).toBe('team-mode-set/failed')
    expect(JSON.stringify(data)).not.toContain('/home/wangke')
  })
})

describe('AgentTeamsProbe', () => {
  it('declares only when the kernel catalog really has agentTeams/setEnabled', async () => {
    let present = false
    const probe = new AgentTeamsProbe(() => present)
    expect(probe.available).toBe(false)
    expect(await probe.refresh()).toBe(false)
    present = true
    expect(await probe.refresh()).toBe(true)
    expect(probe.available).toBe(true)
  })

  it('re-probes on an interval so a late plugin registration is picked up, and stops cleanly', async () => {
    vi.useFakeTimers()
    try {
      let present = false
      const seen: boolean[] = []
      const probe = new AgentTeamsProbe(
        () => present,
        1000,
        available => { seen.push(available) },
      )
      const stop = probe.start()
      await Promise.resolve()
      expect(probe.available).toBe(false)
      // 插件晚于 apply 注册：下一次周期探测必须把位补上。
      present = true
      await vi.advanceTimersByTimeAsync(1000)
      expect(probe.available).toBe(true)
      expect(seen).toEqual([false, true])
      stop()
      present = false
      await vi.advanceTimersByTimeAsync(1000)
      expect(probe.available).toBe(true)
      expect(seen).toEqual([false, true])
    } finally {
      vi.useRealTimers()
    }
  })

  it('treats a broken availability check as unavailable rather than throwing', async () => {
    const probe = new AgentTeamsProbe(() => { throw new Error('service not ready') })
    await expect(probe.refresh()).resolves.toBe(false)
  })
})

describe('agentTeamsRemoteAvailable', () => {
  function reflectWith(service: unknown, remotes?: { list?: () => readonly { namespace?: unknown; method?: unknown }[] }) {
    const typert = remotes === undefined ? undefined : { remotes }
    return {
      get: (name: string) => name === 'agentTeams' ? service : name === 'typert' ? typert : undefined,
    }
  }

  it('requires the cordis service to be present', () => {
    expect(agentTeamsRemoteAvailable(undefined)).toBe(false)
    expect(agentTeamsRemoteAvailable(reflectWith(undefined))).toBe(false)
    expect(agentTeamsRemoteAvailable(reflectWith({}))).toBe(true)
  })

  it('checks the Remote directory when the kernel exposes one', () => {
    const listed = [
      { namespace: 'agentTeams', method: 'setEnabled' },
      { namespace: 'agentTeams', method: 'other' },
    ]
    expect(agentTeamsRemoteAvailable(reflectWith({}, { list: () => listed }))).toBe(true)
    expect(agentTeamsRemoteAvailable(reflectWith({}, { list: () => [{ namespace: 'agentTeams', method: 'other' }] }))).toBe(false)
  })

  it('falls back to service presence on kernels without a remotes registry', () => {
    expect(agentTeamsRemoteAvailable(reflectWith({}))).toBe(true)
  })

  it('never throws when the registry is malformed', () => {
    const broken = reflectWith({}, { list: () => { throw new Error('not ready') } })
    expect(agentTeamsRemoteAvailable(broken)).toBe(false)
  })
})
