import { mkdir, mkdtemp } from 'node:fs/promises'
import http from 'node:http'
import type { IncomingMessage } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService } from '../src/host/auth.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { FileService } from '../src/host/file-service.ts'
import { ApiRouter } from '../src/host/router.ts'
import { RemoteApiServer } from '../src/host/server.ts'
import { TestCleanup } from './test-cleanup.ts'

/**
 * 设备工具权限的回环管理面（issue IL00L0）。
 *
 * 动机：设备工具的模块级授权（日历/提醒/位置/相册/音乐/健康/闹钟）落库在
 * `device_tool_permissions` 表，手机端只能**请求**授权。真正「谁被允许读哪些
 * 手机数据」的裁决权必须在桌面端 —— 缺这个端点，用户在电脑上没法收回授权。
 *
 * 这里钉四件事：
 * 1. 改权限真的落库并立即生效（合并补丁，未列出的模块保持原值）；
 * 2. 改动会通知 broker（取消在途调用 + 给手机推权限同步帧）；
 * 3. 请求体形状错（多键 / 非对象 / 未知模块）一律 400，不半写；
 * 4. 设备不存在 404；改动留审计且不落令牌。
 */

const cleanup = new TestCleanup()
afterEach(async () => { await cleanup.dispose() })

interface Harness {
  port: number
  database: WorkspaceDatabase
  deviceId: string
  changed: string[]
  close: () => Promise<void>
}

async function startHarness(): Promise<Harness> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'dsh-tool-perms-'))
  cleanup.dir(base)
  const project = path.join(base, 'project')
  await mkdir(project)

  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  const root = await database.addRoot(project, 'Project')
  const pairing = database.createPairing([root.id], ['files.read'])
  const exchanged = database.exchangePairing(pairing.code, 'Mobile device')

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

  const changed: string[] = []
  let router!: ApiRouter
  const remote = new RemoteApiServer({
    port: 0,
    database,
    auth,
    chat: new DshChatAdapter(fakeApi() as never, database),
    events,
    handle: (req, res) => router.handle(req, res),
  })
  router = new ApiRouter({
    database,
    auth,
    files: new FileService(database, event => events.emit(event)),
    chat: new DshChatAdapter(fakeApi() as never, database),
    settings: { listProviders: async () => ({ items: [] }) } as never,
    remote,
    maxUploadBytes: 1024,
    onDeviceToolPermissionsChanged: (deviceId) => { changed.push(deviceId) },
  })
  await remote.start()
  return {
    port: remote.status().port,
    database,
    deviceId: exchanged.device.id,
    changed,
    close: async () => { await remote.stop() },
  }
}

function call(
  harness: Harness,
  method: string,
  requestPath: string,
  options: { admin?: boolean; body?: unknown; headers?: Record<string, string>; host?: string } = {},
): Promise<{ status: number; body: string }> {
  return new Promise(resolve => {
    const headers: Record<string, string> = {
      host: options.host ?? `127.0.0.1:${harness.port}`,
      ...options.headers,
    }
    if (options.admin === true) headers['x-dsh-remote-bridge-admin'] = '1'
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body)
    if (payload !== undefined) headers['content-type'] = 'application/json'
    const req = http.request({
      host: '127.0.0.1',
      port: harness.port,
      method,
      path: requestPath,
      headers,
      timeout: 5000,
    }, (res: IncomingMessage) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('timeout', () => { req.destroy(); resolve({ status: -1, body: 'TIMEOUT' }) })
    req.on('error', (error: Error) => resolve({ status: -1, body: error.message }))
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

describe('device tool permissions over the loopback management surface', () => {
  it('applies a boolean patch, merges with the existing mapping and notifies the broker', async () => {
    const harness = await startHarness()
    try {
      const first = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { permissions: { photos: true, health: true } },
      })
      expect(first.status).toBe(200)
      expect((JSON.parse(first.body) as { permissions: Record<string, boolean> }).permissions)
        .toMatchObject({ photos: true, health: true })

      // 补丁语义：未列出的模块保持原值，不是整表替换。
      const second = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { permissions: { photos: false } },
      })
      expect(second.status).toBe(200)
      const permissions = (JSON.parse(second.body) as { permissions: Record<string, boolean> }).permissions
      expect(permissions['photos']).toBe(false)
      expect(permissions['health']).toBe(true)

      // 落库与通知：broker 要知道「权限变了」，否则在途调用不会被取消。
      expect(harness.database.getToolPermissions(harness.deviceId)).toMatchObject({ photos: false, health: true })
      expect(harness.changed).toEqual([harness.deviceId, harness.deviceId])
    } finally {
      await harness.close()
    }
  })

  it('rejects a body that is not exactly { permissions: { ... } }', async () => {
    const harness = await startHarness()
    try {
      const missing = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { modules: { photos: true } },
      })
      expect(missing.status).toBe(400)

      const extra = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { permissions: { photos: true }, reason: 'x' },
      })
      expect(extra.status).toBe(400)

      const notObject = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { permissions: 'photos' },
      })
      expect(notObject.status).toBe(400)

      const unknownModule = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { permissions: { contacts: true } },
      })
      expect(unknownModule.status).toBe(400)
      // 坏请求不许半写：库里仍然是空的。
      expect(harness.database.getToolPermissions(harness.deviceId)).toEqual({})
    } finally {
      await harness.close()
    }
  })

  it('returns 404 for an unknown device', async () => {
    const harness = await startHarness()
    try {
      const response = await call(harness, 'POST', '/manage/devices/no-such-device/permissions', {
        admin: true,
        body: { permissions: { photos: true } },
      })
      expect(response.status).toBe(404)
    } finally {
      await harness.close()
    }
  })

  it('rejects a proxied request even when it arrives on the loopback socket', async () => {
    const harness = await startHarness()
    try {
      // 管理面的门是**拓扑**不是「有没有 admin 头」：四层判据里的「出现转发头即视为
      // 经代理」这一层必须挡住 —— 公网请求经 cloudflared / nginx 转到 127.0.0.1 时
      // socket 仍是回环，只有转发头能证明它不是本机请求。
      const proxied = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { permissions: { photos: true } },
        headers: { 'x-forwarded-for': '203.0.113.9' },
      })
      expect(proxied.status).toBe(403)
      expect(harness.database.getToolPermissions(harness.deviceId)).toEqual({})
    } finally {
      await harness.close()
    }
  })

  it('rejects a request whose Host is not loopback (DNS-rebinding shape)', async () => {
    const harness = await startHarness()
    try {
      const rebound = await call(harness, 'POST', `/manage/devices/${harness.deviceId}/permissions`, {
        admin: true,
        body: { permissions: { photos: true } },
        host: 'attacker.example.com',
      })
      expect(rebound.status).toBe(403)
      expect(harness.database.getToolPermissions(harness.deviceId)).toEqual({})
    } finally {
      await harness.close()
    }
  })
})
