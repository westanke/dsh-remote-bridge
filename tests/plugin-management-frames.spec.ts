import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../src/shared/contracts.ts'
import type { KernelCallRequest, KernelCallResult, KernelCallService } from '../src/host/bridge/kernel-call.ts'
import type { ClientFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import { KernelFrameHandler } from '../src/host/ws-kernel-frames.ts'

/**
 * 插件管理补齐帧的契约用例（issue IL00L0）。
 *
 * 覆盖三件容易做错的事：
 * 1. **应答帧名**：网关给三帧另有 kind，客户端按 kind 找回调 —— 同名就认不出来。
 * 2. **布尔入参**：`enabled: 'false'` 不能当合法载荷放给内核。
 * 3. **更新进度归属**：内核事件只带 requestId，进度必须只发给发起方。
 */

const ADMIN = { kind: 'admin', id: 'loopback-admin' } as unknown as Principal

function harness(options: { enabled?: boolean; result?: KernelCallResult } = {}) {
  const sent: ServerFrame[] = []
  const invoke = vi.fn(async (_principal: Principal, request: KernelCallRequest): Promise<KernelCallResult> =>
    options.result ?? { callId: request.callId, ok: true, value: { endpoint: request.endpoint } })
  const service: KernelCallService = {
    invoke,
    cancel: () => true,
    dispose: () => {},
    pending: () => 0,
    endpoints: () => [],
    aliases: () => new Map(),
  }
  const handler = new KernelFrameHandler(service, f => sent.push(f), { enabled: options.enabled ?? true })
  return { handler, sent, invoke }
}

function requestOf(invoke: ReturnType<typeof vi.fn>, index = 0): KernelCallRequest {
  return invoke.mock.calls[index]?.[1] as KernelCallRequest
}

describe('plugin management completion frames (issue IL00L0)', () => {
  it('answers plugin-inspect with the gateway kind plugin-inspection', async () => {
    const { handler, sent } = harness()
    expect(await handler.handle(ADMIN, { type: 'plugin-inspect', requestId: 'r1', spec: 'pkg' })).toBe(true)
    expect(sent.at(-1)?.kind).toBe('plugin-inspection')
  })

  it('answers plugin-install with the gateway kind plugin-install-result', async () => {
    const { handler, sent } = harness()
    expect(await handler.handle(ADMIN, { type: 'plugin-install', requestId: 'r1', spec: 'pkg' })).toBe(true)
    expect(sent.at(-1)?.kind).toBe('plugin-install-result')
  })

  it('answers plugin-update with the gateway kind plugin-update-result', async () => {
    const { handler, sent } = harness()
    expect(await handler.handle(ADMIN, {
      type: 'plugin-update',
      requestId: 'r1',
      name: 'pkg',
      version: '2.0.0',
    })).toBe(true)
    expect(sent.at(-1)?.kind).toBe('plugin-update-result')
  })

  it('carries the requestId into the kernel update options so progress can be relayed', async () => {
    const { handler, invoke } = harness()
    await handler.handle(ADMIN, {
      type: 'plugin-update',
      requestId: 'r-progress',
      name: 'pkg',
      version: '2.0.0',
    })
    const request = requestOf(invoke)
    // 内核只在 options.requestId 存在时才 emit 'plugin-manager/update-state'。
    expect((request.args as { options?: { requestId?: unknown } }).options?.requestId).toBe('r-progress')
  })

  it('rejects a non-boolean enabled before touching the kernel', async () => {
    const { handler, sent, invoke } = harness()
    expect(await handler.handle(ADMIN, {
      type: 'plugin-bundle-set-enabled',
      requestId: 'r1',
      name: 'pkg',
      enabled: 'false',
    })).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
    const data = sent.at(-1)?.data as { code?: unknown; message?: unknown }
    expect(data.code).toBe('BAD_REQUEST')
    expect(String(data.message)).toContain('"enabled" boolean')
  })

  it('maps plugin-install-cancel onto the kernel cancelInstall endpoint', async () => {
    const { handler, invoke } = harness()
    await handler.handle(ADMIN, { type: 'plugin-install-cancel', requestId: 'r1', installId: 'job-7' })
    const request = requestOf(invoke)
    expect(request.endpoint).toBe('pluginManager/cancelInstall')
    expect(request.args).toEqual({ requestId: 'job-7' })
  })

  it('requires an installId on plugin-install-cancel', async () => {
    const { handler, sent, invoke } = harness()
    expect(await handler.handle(ADMIN, { type: 'plugin-install-cancel', requestId: 'r1' })).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
    const data = sent.at(-1)?.data as { code?: unknown }
    expect(data.code).toBe('BAD_REQUEST')
  })

  it('maps the entry and bundle enable frames onto the matching kernel endpoints', async () => {
    const { handler, invoke } = harness()
    await handler.handle(ADMIN, {
      type: 'plugin-bundle-set-enabled',
      name: 'bundle-x',
      enabled: true,
    })
    expect(requestOf(invoke, 0).endpoint).toBe('pluginManager/setBundleEnabled')

    await handler.handle(ADMIN, {
      type: 'plugin-entry-set-enabled',
      id: 'entry-y',
      enabled: false,
    })
    const request = requestOf(invoke, 1)
    expect(request.endpoint).toBe('pluginManager/setPluginEnabled')
    expect(request.args).toEqual({ id: 'entry-y', enabled: false })
  })

  it('lists and sets version exemptions through the kernel endpoints', async () => {
    const { handler, invoke } = harness()
    await handler.handle(ADMIN, { type: 'plugin-version-exemptions' })
    expect(requestOf(invoke, 0).endpoint).toBe('pluginManager/listVersionExemptions')

    await handler.handle(ADMIN, {
      type: 'plugin-version-exemption-set',
      packageVersion: '1.2.3',
      runtimeVersion: '0.2.2',
      enabled: true,
    })
    const request = requestOf(invoke, 1)
    expect(request.endpoint).toBe('pluginManager/setVersionExemption')
    expect(request.args).toEqual({
      packageVersion: '1.2.3',
      runtimeVersion: '0.2.2',
      enabled: true,
    })
  })

  it('relays the update progress only to the connection that started it', async () => {
    const ownerSent: ServerFrame[] = []
    const otherSent: ServerFrame[] = []
    const invoke = vi.fn(async (_principal: Principal, request: KernelCallRequest): Promise<KernelCallResult> =>
      ({ callId: request.callId, ok: true, value: {} }))
    const service: KernelCallService = {
      invoke,
      cancel: () => true,
      dispose: () => {},
      pending: () => 0,
      endpoints: () => [],
    aliases: () => new Map(),
    }
    const owner = new KernelFrameHandler(service, f => ownerSent.push(f), { enabled: true })
    const other = new KernelFrameHandler(service, f => otherSent.push(f), { enabled: true })

    await owner.handle(ADMIN, { type: 'plugin-update', requestId: 'r-only', name: 'pkg', version: '2.0.0' })

    expect(owner.pushUpdateState('r-only', 'installing')).toBe(true)
    expect(ownerSent.at(-1)).toEqual({
      kind: 'plugin-update-state',
      data: { requestId: 'r-only', step: 'installing' },
    })
    // 别的连接问同一个 requestId：它没发起过更新，答「不是我的」。
    expect(other.pushUpdateState('r-only', 'installing')).toBe(false)
    expect(otherSent).toHaveLength(0)
  })

  it('forgets the owner record when that connection goes away', () => {
    const sent: ServerFrame[] = []
    const send = (f: ServerFrame) => sent.push(f)
    const invoke = vi.fn(async (_principal: Principal, request: KernelCallRequest): Promise<KernelCallResult> =>
      ({ callId: request.callId, ok: true, value: {} }))
    const service: KernelCallService = {
      invoke,
      cancel: () => true,
      dispose: () => {},
      pending: () => 0,
      endpoints: () => [],
    aliases: () => new Map(),
    }
    const handler = new KernelFrameHandler(service, send, { enabled: true })
    void handler.handle(ADMIN, { type: 'plugin-update', requestId: 'r-x', name: 'pkg', version: '2.0.0' })
    expect(handler.pushUpdateState('r-x', 'checking')).toBe(true)
    handler.forgetOwners(send)
    expect(handler.pushUpdateState('r-x', 'checking')).toBe(false)
  })
})
