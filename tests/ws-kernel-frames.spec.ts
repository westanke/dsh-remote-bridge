import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../src/shared/contracts.ts'
import type { KernelCallRequest, KernelCallResult, KernelCallService } from '../src/host/bridge/kernel-call.ts'
import type { ClientFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import { KernelFrameHandler } from '../src/host/ws-kernel-frames.ts'

const ADMIN = { kind: 'admin', id: 'loopback-admin' } as unknown as Principal

function harness(options: {
  enabled?: boolean
  result?: KernelCallResult
  catalog?: (() => { byName: ReadonlyMap<string, unknown> }) | undefined
} = {}) {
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
  const handler = new KernelFrameHandler(service, f => sent.push(f), {
    enabled: options.enabled ?? true,
    catalog: options.catalog,
  })
  return { handler, sent, invoke }
}

function requestOf(invoke: ReturnType<typeof vi.fn>): KernelCallRequest {
  return invoke.mock.calls[0]?.[1] as KernelCallRequest
}

describe('kernel frame handler (issue #26 stage 7)', () => {
  it('ignores frame types outside the plugin family', async () => {
    const { handler, sent } = harness()
    expect(await handler.handle(ADMIN, { type: 'sessions' })).toBe(false)
    expect(sent).toHaveLength(0)
  })

  it('answers NOT_IMPLEMENTED when the connection never negotiated dshrb-v1', async () => {
    const { handler, sent, invoke } = harness({ enabled: false })
    expect(await handler.handle(ADMIN, { type: 'plugin-catalog', requestId: 'r1' })).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
    expect(sent).toEqual([{
      kind: 'error',
      data: {
        code: 'NOT_IMPLEMENTED',
        message: expect.stringContaining('kernel call surface'),
        requestType: 'plugin-catalog',
        requestId: 'r1',
      },
    }])
  })

  it('forwards plugin-catalog as a parameterless kernel endpoint', async () => {
    const { handler, sent, invoke } = harness()
    expect(await handler.handle(ADMIN, { type: 'plugin-catalog', requestId: 'r1' })).toBe(true)
    const request = requestOf(invoke)
    expect(request.endpoint).toBe('pluginManager/listBundles')
    expect(request.args).toEqual({})
    // callId 带帧名前缀，方便在网关日志里和 kernel-call 帧区分开。
    expect(request.callId.startsWith('frame:plugin-catalog:')).toBe(true)
    expect(sent).toEqual([{
      kind: 'plugin-catalog',
      data: { ok: true, value: { endpoint: 'pluginManager/listBundles' }, requestId: 'r1' },
    }])
  })

  it('renames installId to the descriptor wire key requestId', async () => {
    const { handler, invoke } = harness()
    await handler.handle(ADMIN, { type: 'plugin-install-status', requestId: 'r2', installId: 'install-7' })
    expect(requestOf(invoke)).toMatchObject({ endpoint: 'pluginManager/waitForInstall', args: { requestId: 'install-7' } })
  })

  it('drops frame bookkeeping keys and unknown payload keys before calling the kernel', async () => {
    const { handler, invoke } = harness()
    await handler.handle(ADMIN, { type: 'plugin-settings', requestId: 'r3', name: 'katex', enabled: true, whatever: 1 })
    // `requestId`（回显用）与 `whatever`（帧里没有这个语义词）都不该进内核参数：
    // 内核的 codec 是 strict 的，多一个键就是 `gateway/arguments-invalid`。
    expect(requestOf(invoke).args).toEqual({ name: 'katex', enabled: true })
  })

  it('passes a kernel failure through as ok:false instead of throwing', async () => {
    const { handler, sent } = harness({
      result: { callId: 'x', ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'nope' } },
    })
    await handler.handle(ADMIN, { type: 'plugin-remove', requestId: 'r4', name: 'katex' })
    expect(sent).toEqual([{
      kind: 'plugin-remove',
      data: { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'nope' }, requestId: 'r4' },
    }])
  })

  it('rejects a plugin frame whose required payload key is missing', async () => {
    const { handler, sent, invoke } = harness()
    expect(await handler.handle(ADMIN, { type: 'plugin-install-status', requestId: 'r5' })).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
    expect(sent).toEqual([{
      kind: 'error',
      data: {
        code: 'BAD_REQUEST',
        message: 'plugin-install-status requires a "installId" string.',
        requestType: 'plugin-install-status',
        requestId: 'r5',
      },
    }])
  })

  it('lets the client choose the install id that the status frame later polls', async () => {
    const { handler, invoke } = harness()
    await handler.handle(ADMIN, { type: 'plugin-install', requestId: 'r6', spec: 'npm:katex', installId: 'install-9' })
    // 安装与查询必须能对上：不给这条通路，客户端拿到成功回执却永远查不到这次安装。
    expect(requestOf(invoke)).toMatchObject({
      endpoint: 'pluginManager/installBundle',
      args: { spec: 'npm:katex', options: { requestId: 'install-9' } },
    })
  })

  it('only routes through endpoints the allowlist permits', async () => {
    // 安全断言：帧表是「客户端能打到哪」的第二张网 —— 任何人往 KERNEL_FRAME_CALLS
    // 里加一条没进白名单的端点，这一条会先红，而不是等到线上被 METHOD_NOT_ALLOWED 拒。
    const { KERNEL_FRAME_CALLS, isKernelEndpointAllowed } = await import('../src/host/bridge/kernel-allowlist.ts')
    const unlisted = KERNEL_FRAME_CALLS.filter(call => !isKernelEndpointAllowed(call.endpoint))
    expect(unlisted).toEqual([])
  })

  it('covers every plugin frame declared in KERNEL_FRAME_CALLS', async () => {
    const { KERNEL_FRAME_CALLS } = await import('../src/host/bridge/kernel-allowlist.ts')
    const { handler, sent, invoke } = harness()
    // 0.4.0 环境三帧单独有 0.4.0 内核目录与安全根测试（见下 describe），
    // 这里只遍历通用插件帧（它们不依赖特定内核版本）。
    const pluginCalls = KERNEL_FRAME_CALLS.filter(call => !call.frame.startsWith('environment-'))
    for (const call of pluginCalls) {
      // 必填载荷键各给一个占位：缺键的拒绝路径由下面单独的用例守。
      const required = Object.fromEntries((call.requiredPayload ?? []).map(key => [key, 'placeholder']))
      // 必填的布尔入参也要给占位，否则会被本地判据先拒掉。
      const requiredBooleans = Object.fromEntries(
        (call.requiredBooleanPayload ?? []).map(key => [key, true]),
      )
      const handled = await handler.handle(ADMIN, {
        type: call.frame,
        requestId: `r-${call.frame}`,
        ...required,
        ...requiredBooleans,
      })
      expect(handled, `${call.frame} must be handled`).toBe(true)
      // 三帧另有 kind（网关口径）：应答的 kind 取 responseKind，没有就与请求同名。
      expect(sent.at(-1)?.kind).toBe(call.responseKind ?? call.frame)
    }
    expect(invoke).toHaveBeenCalledTimes(pluginCalls.length)
  })
})

describe('0.4.0 workspace environment frames', () => {
  const catalog040 = () => ({
    byName: new Map<string, unknown>([
      ['workspace/updateEnvironment', {}],
      ['workspace/checkResources', {}],
    ]),
  })

  it('answers NOT_IMPLEMENTED on kernels without the 0.4.0 environment endpoints', async () => {
    const { handler, sent, invoke } = harness()
    expect(await handler.handle(ADMIN, { type: 'environment-set', environmentId: 'env-1', resources: [] })).toBe(true)
    expect(sent.at(-1)?.kind).toBe('error')
    expect((sent.at(-1)?.data as Record<string, unknown>).code).toBe('NOT_IMPLEMENTED')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('forwards environment-check with the descriptor wire key', async () => {
    const { handler, sent, invoke } = harness({ catalog: catalog040 })
    const resources = [{ kind: 'dir', path: '/workspace/project' }]
    expect(await handler.handle(ADMIN, { type: 'environment-check', resources, requestId: 'ec1' })).toBe(true)
    expect(requestOf(invoke)).toMatchObject({ endpoint: 'workspace/checkResources', args: { request: { resources } } })
    expect(sent.at(-1)?.kind).toBe('environment-check')
  })

  it('rejects environment-set paths outside authorized roots before calling the kernel', async () => {
    const tmp = await import('node:fs/promises')
    const os = await import('node:os')
    const path = await import('node:path')
    const rootDir = await tmp.mkdtemp(path.join(os.tmpdir(), 'dshrb-env-'))
    const outsideDir = await tmp.mkdtemp(path.join(os.tmpdir(), 'dshrb-out-'))
    try {
      const database = {
        listRoots: () => [{ id: 'root-1', realPath: rootDir, label: 'root', createdAt: '' }],
      } as never
      const { handler, sent, invoke } = harness({ catalog: catalog040 })
      // 直接注入 database 句柄（替代 ws-handler 装配）
      ;(handler as unknown as { options: { database: unknown } }).options.database = database
      expect(await handler.handle(ADMIN, {
        type: 'environment-set',
        environmentId: 'env-1',
        resources: [{ kind: 'dir', path: outsideDir }],
      })).toBe(true)
      expect(invoke).not.toHaveBeenCalled()
      expect(sent.at(-1)?.kind).toBe('error')
      expect((sent.at(-1)?.data as Record<string, unknown>).code).toBe('WORKSPACE_OUTSIDE_ROOT')
      expect(JSON.stringify(sent.at(-1))).not.toContain(outsideDir)
    } finally {
      await tmp.rm(rootDir, { recursive: true, force: true })
      await tmp.rm(outsideDir, { recursive: true, force: true })
    }
  })

  it('accepts environment-set paths inside authorized roots and never echoes host paths on failure', async () => {
    const tmp = await import('node:fs/promises')
    const os = await import('node:os')
    const path = await import('node:path')
    const rootDir = await tmp.mkdtemp(path.join(os.tmpdir(), 'dshrb-env-'))
    try {
      const database = {
        listRoots: () => [{ id: 'root-1', realPath: rootDir, label: 'root', createdAt: '' }],
      } as never
      const { handler, sent, invoke } = harness({
        catalog: catalog040,
        result: { callId: 'x', ok: false, error: { code: 'INTERNAL_ERROR', message: `failed at ${rootDir}` } },
      })
      ;(handler as unknown as { options: { database: unknown } }).options.database = database
      expect(await handler.handle(ADMIN, {
        type: 'environment-set',
        environmentId: 'env-1',
        resources: [{ kind: 'dir', path: rootDir }],
      })).toBe(true)
      expect(requestOf(invoke)).toMatchObject({ endpoint: 'workspace/updateEnvironment' })
      expect(sent.at(-1)?.kind).toBe('environment-set')
      // 内核失败也收敛成固定文案，不回显宿主绝对路径。
      const data = sent.at(-1)?.data as { ok: boolean; error: { message: string } }
      expect(data.ok).toBe(false)
      expect(data.error.message).not.toContain(rootDir)
    } finally {
      await tmp.rm(rootDir, { recursive: true, force: true })
    }
  })
})
