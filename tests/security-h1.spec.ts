import { mkdtemp, mkdir } from 'node:fs/promises'
import http from 'node:http'
import type { IncomingMessage } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { TestCleanup } from './test-cleanup.ts'
import { AuthService } from '../src/host/auth.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { FileService } from '../src/host/file-service.ts'
import { ApiRouter } from '../src/host/router.ts'
import { RemoteApiServer } from '../src/host/server.ts'

/**
 * 【真 bug｜高危｜信息泄露】宿主服务注入面诊断曾经完全无鉴权（SEC-H1）。
 *
 * ## 被锁死的性质
 *
 * 这个接口返回**宿主内部结构**：内核上插件 `inject` 声明的服务清单、哪些缺失、
 * 以及每个服务的内核原始错误文本（`host-service-probe.ts` 的 `HostServiceReport`）。
 * 它是**收网前的指纹面** —— 能回答「这台机器跑的哪个内核、哪些能力可用」。
 *
 * ## 契约违约（修复前）
 *
 * `GET /api/v1/debug/host-services` 曾放在 `principal()` 之前（与免鉴权的
 * `healthz`、`pairings/exchange` 同处一段），于是公网/局域网无需任何凭据即可读到
 * 报告本体；而 openapi 全局 `security: [bearerAuth]` 从未给它豁免。
 *
 * ## 3.0.x REST 退役后的现状（本文件即回归断言）
 *
 * REST 端点已删除，替代帧是 `/ws/mobile` 的 `host-diagnostics`。鉴权性质不变：
 * - **未带凭据**不仅拿不到帧，连 WebSocket 都建不起来（4001 `AUTH_REQUIRED`）；
 * - 已配对设备（3.0 起 scope 不再分档）可以在已鉴权连接上拿到报告；
 * - 回环管理员（admin 头）走同一套 `principal()` 判据；
 * - 报告与错误文本都不含宿主绝对路径。
 */

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

interface Harness {
  port: number
  database: WorkspaceDatabase
  /** 已配对设备令牌（3.0 起 scope 恒为全量）。 */
  filesReadToken: string
  close: () => Promise<void>
}

async function startHarness(): Promise<Harness> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-h1-'))
  cleanup.dir(base)
  const project = path.join(base, 'project')
  await mkdir(project)

  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  const root = await database.addRoot(project, 'Project')
  const filesReadToken = database.exchangePairing(
    database.createPairing([root.id], ['files.read']).code,
    'Files device',
  ).token

  const events = new WorkspaceEventBus()
  const auth = new AuthService(database)
  const empty = async function* () { /* 本文件不需要真实事件流 */ }
  const fakeApi = () => ({
    sessions: {
      list: async (request: { rpcId: string }) => ({
        rpcId: request.rpcId,
        result: { ok: true, value: { items: [] } },
      }),
    },
    events: { mux: empty, host: empty },
  })

  let router!: ApiRouter
  const files = new FileService(database, event => events.emit(event))
  const chat = new DshChatAdapter(fakeApi() as never, database)
  const remote = new RemoteApiServer({
    port: 0,
    database,
    auth,
    chat,
    events,
    handle: (req, res) => router.handle(req, res),
  })
  router = new ApiRouter({
    database,
    auth,
    files,
    chat,
    settings: { listProviders: async () => ({ items: [] }) } as never,
    remote,
    maxUploadBytes: 1024,
  })
  // 关键：注入一份报告，否则帧回 404，用例会因为「不可用」而不是「鉴权」通过/失败。
  remote.attachMobileHostServices({
    settings: { catalog: async () => ({ groups: [], failures: [] }), listProviders: async () => ({ items: [] }) },
    files,
    hostServiceReport: () => ({
      pluginVersion: 'test',
      injected: [{ name: 'sessionController', available: true, resolvable: true }],
      observed: [],
      summary: {
        injectedTotal: 1,
        injectedAvailable: 1,
        injectedMissing: [],
        observedAvailable: [],
      },
    }),
  })
  await remote.start()
  return {
    port: remote.status().port,
    database,
    filesReadToken,
    close: async () => { await remote.stop() },
  }
}

/** 连一条 /ws/mobile 连接；`headers` 为空即未带凭据。 */
function connect(harness: Harness, headers: Record<string, string> = {}): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${harness.port}/ws/mobile`, 'dsh-mobile-v1', { headers })
}

type ReceivedFrame = { kind?: string; data?: Record<string, unknown> }

/**
 * 带令牌连上并发送 `host-diagnostics`，返回应答帧（或 error 帧的 data）。
 * 只发帧、不关心是否被拒（被拒的连接由调用方各自断言）。
 */
async function diagnostics(harness: Harness, headers: Record<string, string>): Promise<ReceivedFrame | 'closed'> {
  const socket = connect(harness, headers)
  const frames: ReceivedFrame[] = []
  socket.on('message', data => { frames.push(JSON.parse(data.toString()) as ReceivedFrame) })
  const opened = await new Promise<boolean>(resolve => {
    socket.once('open', () => resolve(true))
    socket.once('error', () => resolve(false))
    socket.once('close', () => resolve(false))
  })
  if (!opened) {
    socket.terminate()
    return 'closed'
  }
  socket.send(JSON.stringify({ type: 'host-diagnostics', requestId: 'diag-1' }))
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const hit = frames.find(frame => frame.kind === 'host-diagnostics' || frame.kind === 'error')
    if (hit !== undefined) {
      socket.close()
      return hit
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  socket.close()
  return 'closed'
}

function httpGet(harness: Harness, pathname: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise(resolve => {
    const req = http.request({
      host: '127.0.0.1',
      port: harness.port,
      method: 'GET',
      path: pathname,
      headers: { host: `127.0.0.1:${harness.port}`, ...headers },
      timeout: 5000,
    }, (res: IncomingMessage) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('timeout', () => { req.destroy(); resolve({ status: -1, body: 'TIMEOUT' }) })
    req.on('error', (error: Error) => resolve({ status: -1, body: error.message }))
    req.end()
  })
}

describe('【真 bug｜高危｜信息泄露】host-diagnostics 帧的鉴权（SECURITY 契约）', () => {
  it('refuses an unauthenticated caller: the socket is closed 4001 AUTH_REQUIRED, no report frame', async () => {
    const harness = await startHarness()
    try {
      const socket = connect(harness)
      const frames: unknown[] = []
      socket.on('message', data => { frames.push(JSON.parse(data.toString())) })
      const close = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
        socket.once('close', (code, reason) => resolve({ code, reason: reason.toString() }))
        socket.once('error', reject)
        socket.once('open', () => { socket.send(JSON.stringify({ type: 'host-diagnostics' })) })
      })
      expect(close.code).toBe(4001)
      expect(close.reason).toBe('AUTH_REQUIRED')
      // 绝不能在关连接前把报告发出去（连 pluginVersion 都不该出现）。
      expect(JSON.stringify(frames)).not.toContain('sessionController')
    } finally {
      await harness.close()
    }
  })

  it('allows a paired device regardless of its former scopes', async () => {
    const harness = await startHarness()
    try {
      // 3.0.0 起取消设备 scope 体系：所有已配对设备 scope 恒为全量，
      // 不再有「files.read 设备进不了宿主配置」的区别。
      const reply = await diagnostics(harness, { authorization: `Bearer ${harness.filesReadToken}` })
      expect(reply).not.toBe('closed')
      if (reply === 'closed') return
      expect(reply.kind).toBe('host-diagnostics')
      expect(JSON.stringify(reply.data)).toContain('sessionController')
      // 报告与鉴权错误都不得回显宿主绝对路径：报告只含服务名与错误文本。
      expect(JSON.stringify(reply.data)).not.toContain(os.homedir())
    } finally {
      await harness.close()
    }
  })

  it('keeps the REST endpoint removed (404 ROUTE_NOT_FOUND), so no unauthenticated way remains', async () => {
    const harness = await startHarness()
    try {
      const response = await httpGet(harness, '/api/v1/debug/host-services')
      // 不带令牌也拿不到 401 之外的任何东西；路由本身已删除，先鉴权再到 404。
      expect([401, 404]).toContain(response.status)
      expect(response.body).not.toContain('sessionController')
    } finally {
      await harness.close()
    }
  })

  it('does not treat the loopback admin header as a WS credential (frames need a device token)', async () => {
    const harness = await startHarness()
    try {
      // REST 时代 admin 头是免 token 凭据；帧通道建连只认配对/设备令牌，
      // admin 头无法让未鉴权的连接拿到诊断报告（更窄，不是更宽）。
      const outcome = await diagnostics(harness, { 'x-dsh-remote-bridge-admin': '1' })
      expect(outcome).toBe('closed')
    } finally {
      await harness.close()
    }
  })
})
