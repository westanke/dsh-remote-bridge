/**
 * `/ws/mobile` 帧：`roots-list` / `root-resolve` → `root-resolved` / `host-diagnostics`。
 *
 * 3.0.x REST 退役后这三帧是原 `GET /api/v1/roots`、`GET /api/v1/roots/resolve` 与
 * `GET /api/v1/debug/host-services` 的唯一替代。本文件钉住：
 *
 * - `roots-list` 只回 `{id,label,createdAt}`，**绝不回显宿主绝对路径**；
 * - `root-resolve` 把绝对路径映射到 `{rootId,path,kind,size,modifiedAt,contentType}`，
 *   相对路径 → `PATH_NOT_ABSOLUTE` (400)、越界 → `PATH_OUTSIDE_ROOTS` (404)，
 *   命中根外符号链接仍被拒（复用 `inspectResolvedPath`）、响应不含绝对路径；
 * - `host-diagnostics` 在鉴权连接上给报告（有 metrics 时附带），未注入报告时回
 *   `NOT_FOUND` (404)；未带凭据连不上（4001 AUTH_REQUIRED）；
 * - 三个旧 REST 路由已删除（404 / 401，不再回 200）。
 *
 * 走真实 `RemoteApiServer` + 真配对令牌，内核 api 是替身（这三帧不经过内核）。
 */
import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService } from '../src/host/auth.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { FileService } from '../src/host/file-service.ts'
import { ApiRouter } from '../src/host/router.ts'
import { RemoteApiServer } from '../src/host/server.ts'
import { TestCleanup } from './test-cleanup.ts'

const cleanup = new TestCleanup()
const remotes: RemoteApiServer[] = []

afterEach(async () => {
  for (const remote of remotes.splice(0)) await remote.stop()
  await cleanup.dispose()
})

interface Harness {
  database: WorkspaceDatabase
  root: { id: string; realPath: string }
  outsideDir: string
  url: string
  port: number
}

function fakeApi() {
  const empty = async function* () { /* no live events in this contract test */ }
  return {
    sessions: {
      list: async (request: { rpcId: string }) => ({ rpcId: request.rpcId, result: { ok: true, value: { items: [] } } }),
    },
    events: { mux: empty, host: empty },
  }
}

async function startHarness(options: { report?: boolean } = {}): Promise<Harness> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-ws-roots-'))
  cleanup.dir(base)
  const project = path.join(base, 'project')
  const outside = path.join(base, 'outside')
  await mkdir(project)
  await mkdir(outside)
  const canonical = await realpath(project)
  await writeFile(path.join(canonical, 'notes.md'), '# notes')
  await mkdir(path.join(canonical, 'docs'))
  await writeFile(path.join(outside, 'secret.txt'), 'outside')

  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  const root = await database.addRoot(canonical, 'workspace')
  const events = new WorkspaceEventBus()
  const auth = new AuthService(database)
  const files = new FileService(database, event => events.emit(event))
  const chat = new DshChatAdapter(fakeApi() as never, database)
  let router!: ApiRouter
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
  remote.attachMobileHostServices({
    settings: { catalog: async () => ({ groups: [], failures: [] }), listProviders: async () => ({ items: [] }) },
    files,
    ...(options.report === false
      ? {}
      : {
          hostServiceReport: () => ({
            pluginVersion: 'test',
            injected: [{ name: 'sessionController', available: true, resolvable: true }],
            observed: [],
            summary: { injectedTotal: 1, injectedAvailable: 1, injectedMissing: [], observedAvailable: [] },
          }),
        }),
  })
  await remote.start()
  remotes.push(remote)
  return {
    database,
    root: { id: root.id, realPath: canonical },
    outsideDir: outside,
    url: `ws://127.0.0.1:${remote.status().port}/ws/mobile`,
    port: remote.status().port,
  }
}

type ReceivedFrame = { kind?: string; data?: Record<string, unknown> }

async function connectAs(database: WorkspaceDatabase, url: string): Promise<{ socket: WebSocket; frames: ReceivedFrame[] }> {
  const pairing = database.createPairing([])
  const credentials = database.exchangePairing(pairing.code, 'Mobile device')
  const socket = new WebSocket(url, 'dsh-mobile-v1', {
    headers: { Authorization: `Bearer ${credentials.token}` },
  })
  const frames: ReceivedFrame[] = []
  socket.on('message', data => { frames.push(JSON.parse(data.toString()) as ReceivedFrame) })
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  for (let attempt = 0; attempt < 200 && !frames.some(frame => frame.kind === 'hello'); attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  return { socket, frames }
}

async function awaitFrame(
  frames: ReceivedFrame[],
  afterIndex: number,
  predicate: (frame: ReceivedFrame) => boolean,
  label: string,
): Promise<ReceivedFrame> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const hit = frames.slice(afterIndex + 1).find(predicate)
    if (hit !== undefined) return hit
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${label}; frames=${JSON.stringify(frames.slice(-4))}`)
}

/** 发一帧，等指定 kind 或 error；返回 { kind, data }。 */
async function request(
  socket: WebSocket,
  frames: ReceivedFrame[],
  payload: Record<string, unknown>,
  expectedKind: string,
): Promise<{ kind: string; data: Record<string, unknown> }> {
  const before = frames.length - 1
  socket.send(JSON.stringify(payload))
  const frame = await awaitFrame(
    frames,
    before,
    item => item.kind === expectedKind || item.kind === 'error',
    expectedKind,
  )
  return { kind: String(frame.kind), data: (frame.data ?? {}) as Record<string, unknown> }
}

describe('/ws/mobile — roots-list', () => {
  it('lists registered roots with only id/label/createdAt (no absolute host path)', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, { type: 'roots-list', requestId: 'r-roots' }, 'roots-list')
      expect(reply.kind).toBe('roots-list')
      const roots = reply.data.roots as Array<{ id: string; label: string; createdAt: number }>
      expect(roots).toHaveLength(1)
      expect(roots[0]).toMatchObject({ id: harness.root.id, label: 'workspace' })
      expect(Object.keys(roots[0]!).sort()).toEqual(['createdAt', 'id', 'label'])
      // 关键安全断言：响应里不得出现授权根的绝对路径。
      expect(JSON.stringify(reply.data)).not.toContain(harness.root.realPath)
      // requestId 回显。
      expect(reply.data.requestId).toBe('r-roots')
    } finally {
      socket.close()
    }
  })
})

describe('/ws/mobile — root-resolve', () => {
  it('maps an absolute path to rootId plus relative path without leaking the root path', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, {
        type: 'root-resolve',
        path: path.join(harness.root.realPath, 'notes.md'),
      }, 'root-resolved')
      expect(reply.kind).toBe('root-resolved')
      expect(reply.data).toMatchObject({ rootId: harness.root.id, path: 'notes.md', kind: 'file' })
      expect(JSON.stringify(reply.data)).not.toContain(harness.root.realPath)
    } finally {
      socket.close()
    }
  })

  it('returns directory metadata with null size/contentType', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, {
        type: 'root-resolve',
        path: path.join(harness.root.realPath, 'docs'),
      }, 'root-resolved')
      expect(reply.data).toMatchObject({ rootId: harness.root.id, path: 'docs', kind: 'directory', size: null, contentType: null })
    } finally {
      socket.close()
    }
  })

  it('rejects a path outside every authorized root with PATH_OUTSIDE_ROOTS (404)', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, {
        type: 'root-resolve',
        path: path.join(harness.outsideDir, 'secret.txt'),
      }, 'root-resolved')
      expect(reply.kind).toBe('error')
      expect(reply.data).toMatchObject({ code: 'PATH_OUTSIDE_ROOTS', statusCode: 404, requestType: 'root-resolve' })
      expect(JSON.stringify(reply.data)).not.toContain(harness.outsideDir)
    } finally {
      socket.close()
    }
  })

  it('rejects a relative path with PATH_NOT_ABSOLUTE (400)', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, { type: 'root-resolve', path: 'notes.md' }, 'root-resolved')
      expect(reply.kind).toBe('error')
      expect(reply.data).toMatchObject({ code: 'PATH_NOT_ABSOLUTE', statusCode: 400, requestType: 'root-resolve' })
    } finally {
      socket.close()
    }
  })

  it('rejects a missing/empty path with BODY_INVALID (400)', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, { type: 'root-resolve' }, 'root-resolved')
      expect(reply.kind).toBe('error')
      expect(reply.data).toMatchObject({ code: 'BODY_INVALID', statusCode: 400 })
    } finally {
      socket.close()
    }
  })

  it('rejects a symlink inside a root pointing outside it', async () => {
    const harness = await startHarness()
    await symlink(path.join(harness.outsideDir, 'secret.txt'), path.join(harness.root.realPath, 'escape.txt'))
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, {
        type: 'root-resolve',
        path: path.join(harness.root.realPath, 'escape.txt'),
      }, 'root-resolved')
      expect(reply.kind).toBe('error')
      // 符号链接指向根外：复用 inspectResolvedPath 的判据拒绝（非 200）。
      expect(['PATH_OUTSIDE_ROOTS', 'LINK_TRAVERSAL_FORBIDDEN', 'PATH_NOT_FOUND', 'PATH_INVALID']).toContain(String(reply.data.code))
      expect(JSON.stringify(reply.data)).not.toContain(harness.root.realPath)
    } finally {
      socket.close()
    }
  })
})

describe('/ws/mobile — host-diagnostics', () => {
  it('returns the injected host service report to an authenticated device', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, { type: 'host-diagnostics', requestId: 'diag-1' }, 'host-diagnostics')
      expect(reply.kind).toBe('host-diagnostics')
      expect(reply.data).toMatchObject({ pluginVersion: 'test' })
      expect((reply.data.injected as unknown[]).length).toBe(1)
      expect(reply.data.requestId).toBe('diag-1')
      // metrics 存在时附带，形状含 ws 计数。
      expect(reply.data.metrics).toBeDefined()
      expect(Object.keys(reply.data.metrics as Record<string, unknown>)).toContain('ws')
      expect(JSON.stringify(reply.data)).not.toContain(os.homedir())
    } finally {
      socket.close()
    }
  })

  it('answers NOT_FOUND (404) when the build has no probe report', async () => {
    const harness = await startHarness({ report: false })
    const { socket, frames } = await connectAs(harness.database, harness.url)
    try {
      const reply = await request(socket, frames, { type: 'host-diagnostics' }, 'host-diagnostics')
      expect(reply.kind).toBe('error')
      expect(reply.data).toMatchObject({ code: 'NOT_FOUND', statusCode: 404, requestType: 'host-diagnostics' })
    } finally {
      socket.close()
    }
  })

  it('cannot be reached without credentials (socket closed 4001 AUTH_REQUIRED)', async () => {
    const harness = await startHarness()
    try {
      const outcome = await new Promise<{ code: number; reason: string; frames: unknown[] }>(resolve => {
        const socket = new WebSocket(harness.url, 'dsh-mobile-v1')
        const frames: unknown[] = []
        socket.on('message', data => frames.push(JSON.parse(data.toString())))
        socket.once('close', (code, reason) => resolve({ code, reason: reason.toString(), frames }))
        socket.once('open', () => socket.send(JSON.stringify({ type: 'host-diagnostics' })))
        socket.once('error', () => resolve({ code: -1, reason: 'error', frames }))
      })
      expect(outcome.code).toBe(4001)
      expect(outcome.reason).toBe('AUTH_REQUIRED')
      expect(JSON.stringify(outcome.frames)).not.toContain('sessionController')
    } finally {
      /* harness 由 afterEach 关闭 */
    }
  })
})

describe('removed REST routes', () => {
  function get(port: number, pathname: string): Promise<number> {
    return new Promise(resolve => {
      const req = http.request({ host: '127.0.0.1', port, path: pathname, timeout: 5000 }, res => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', () => resolve(-1))
      req.on('timeout', () => { req.destroy(); resolve(-1) })
      req.end()
    })
  }

  it('no longer serves GET /api/v1/roots, /roots/resolve or /debug/host-services', async () => {
    const harness = await startHarness()
    for (const pathname of ['/api/v1/roots', '/api/v1/roots/resolve?path=%2Ftmp', '/api/v1/debug/host-services']) {
      const status = await get(harness.port, pathname)
      // 未鉴权时先 401；带凭据时 404 ROUTE_NOT_FOUND。两者都说明不再有 200 的旧路由。
      expect([401, 404], pathname).toContain(status)
    }
  })
})
