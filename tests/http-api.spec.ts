import {mkdtemp, mkdir,} from 'node:fs/promises'
import { TestCleanup } from './test-cleanup.ts'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService } from '../src/host/auth.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { FileService } from '../src/host/file-service.ts'
import { ApiRouter } from '../src/host/router.ts'
import { PLUGIN_VERSION } from '../src/shared/version.ts'
import { RemoteApiServer } from '../src/host/server.ts'
import { DshSettingsAdapter } from '../src/host/settings-adapter.ts'

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

describe('remote HTTP API', () => {
  it('pairs a device and enforces revocation on the next request', async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), 'daw-http-'))
    cleanup.dir(base)
    const project = path.join(base, 'project')
    await mkdir(project)
    const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
    const events = new WorkspaceEventBus()
    const auth = new AuthService(database)
    const files = new FileService(database, event => events.emit(event))
    const chat = new DshChatAdapter(fakeApi() as never, database)
    const settings = new DshSettingsAdapter(fakeApi() as never)
    let router!: ApiRouter
    const remote = new RemoteApiServer({
      port: 0,
      database,
      auth,
      chat,
      events,
      handle: (req, res) => router.handle(req, res),
    })
    router = new ApiRouter({ database, auth, files, chat, settings, remote, maxUploadBytes: 1024 * 1024 })
    try {
      await remote.start()
      const origin = 'http://127.0.0.1:3080'
      let baseUrl = `http://127.0.0.1:${remote.status().port}`
      const health = await fetch(`${baseUrl}/api/v1/healthz`)
      expect(health.status).toBe(200)

      const invalidListener = await fetch(`${baseUrl}/manage/remote/listener`, {
        method: 'PUT',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: 'all-interfaces', port: 3090 }),
      })
      expect(invalidListener.status).toBe(400)
      await expect(invalidListener.json()).resolves.toMatchObject({ error: { code: 'LISTENER_HOST_INVALID' } })

      // `0.0.0.0` 由 `resolveListenerHost` 归一成 `::`（双栈，issue #1；2026-12-06 起所有平台）。
      const allInterfaces = '::'
      const customPort = await availablePort()
      const configure = await fetch(`${baseUrl}/manage/remote/listener`, {
        method: 'PUT',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: '0.0.0.0', port: customPort }),
      })
      expect(configure.status).toBe(202)
      expect(configure.headers.get('connection')).toBe('close')
      const configureOperation = await configure.json() as { id: string }
      await waitForOperation(remote, configureOperation.id, 'succeeded')
      expect(remote.status()).toMatchObject({
        host: '127.0.0.1',
        port: customPort,
        configuredHost: allInterfaces,
        configuredPort: customPort,
        remoteEnabled: false,
      })
      expect(database.getSetting('listener_host')).toBe(allInterfaces)
      expect(database.getSetting('listener_port')).toBe(String(customPort))
      baseUrl = `http://127.0.0.1:${customPort}`
      expect((await fetch(`${baseUrl}/api/v1/healthz`)).status).toBe(200)

      const occupied = createServer()
      await listen(occupied, 0)
      try {
        const occupiedPort = (occupied.address() as AddressInfo).port
        const conflict = await fetch(`${baseUrl}/manage/remote/listener`, {
          method: 'PUT',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ host: '0.0.0.0', port: occupiedPort }),
        })
        const conflictOperation = await conflict.json() as { id: string }
        const failed = await waitForOperation(remote, conflictOperation.id, 'failed')
        expect(failed.operation?.code).toBe('LISTENER_ADDRESS_IN_USE')
        expect(remote.status()).toMatchObject({ host: '127.0.0.1', port: customPort })
        expect((await fetch(`${baseUrl}/api/v1/healthz`)).status).toBe(200)
      } finally {
        await close(occupied)
      }

      const nullOriginAdmin = await fetch(`${baseUrl}/manage/status`, { headers: { Origin: 'null' } })
      expect(nullOriginAdmin.status).toBe(403)

      const forwardedAdmin = await fetch(`${baseUrl}/api/v1/image-handoff`, {
        headers: {
          Origin: 'https://untrusted.example',
          'X-Dsh-Remote-Bridge-Admin': '1',
          // `X-Forwarded-For: 127.0.0.1` 是最典型的「洗白」写法：声称自己是本机。
          // 2.5.1 起「出现任何转发头」本身就等于「前面有一层代理」，直接按
          // ADMIN_PROXY_FORWARDED 拒（403）。修复前这里靠那个坏 Origin 才落到 401 ——
          // 这条测试因此给了错误的安心感（见审计报告 §3.1「为什么测试没抓到」）。
          'X-Forwarded-For': '127.0.0.1',
        },
      })
      expect(forwardedAdmin.status).toBe(403)
      await expect(forwardedAdmin.json()).resolves.toMatchObject({ error: { code: 'ADMIN_PROXY_FORWARDED' } })

      const addRoot = await fetch(`${baseUrl}/manage/roots`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: project, label: 'Project' }),
      })
      expect(addRoot.status).toBe(201)
      const root = await addRoot.json() as { id: string }

      const enableResponse = await fetch(`${baseUrl}/manage/remote/enable`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({  }),
      })
      expect(enableResponse.status).toBe(202)
      expect(enableResponse.headers.get('connection')).toBe('close')
      const enableOperation = await enableResponse.json() as { id: string }
      const enabled = await waitForOperation(remote, enableOperation.id, 'succeeded')
      expect(remote.status()).toMatchObject({ host: allInterfaces, port: customPort, remoteEnabled: true })
      const pairing = { code: enabled.operation?.pairingCode as string }
      // issue #3：码是 10 位纯数字（给人念的），且 operation 回带这批码对应的地址 ——
      // 面板要在码下面直接显示「地址 + 码」，不能让用户再去「生成配置文本」里找。
      expect(pairing.code).toMatch(/^[0-9]{5}-[0-9]{5}$/)
      const pairingUrls = enabled.operation?.pairingUrls ?? []
      expect(Array.isArray(pairingUrls)).toBe(true)
      for (const url of pairingUrls) expect(url).toContain(`:${customPort}`)

      const configureWhileEnabled = await fetch(`${baseUrl}/manage/remote/listener`, {
        method: 'PUT',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: '127.0.0.1', port: customPort }),
      })
      expect(configureWhileEnabled.status).toBe(409)
      await expect(configureWhileEnabled.json()).resolves.toMatchObject({ error: { code: 'REMOTE_ENABLED' } })

      const exchange = await fetch(`${baseUrl}/api/v1/pairings/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pairing.code, deviceName: 'Test phone' }),
      })
      expect(exchange.status).toBe(201)
      const credentials = await exchange.json() as { token: string; device: { id: string } }
      const roots = await fetch(`${baseUrl}/api/v1/roots/${root.id}/entries`, { headers: { Authorization: `Bearer ${credentials.token}` } })
      expect(roots.status).toBe(200)

      // 3.0.0 起取消设备 scope（配对即全权限），原先「只有 files.read 的令牌 DELETE 被 403 拒」
      // 的断言前提已不存在：同样的请求现在会真的走到 trashEntry，对缺失文件回 404
      // PATH_NOT_FOUND。这条 scope 断言已失效，删除；下面的「撤销后立刻 401」仍钉住
      // 设备撤销的即时生效。
      const revoke = await fetch(`${baseUrl}/manage/devices/${credentials.device.id}`, {
        method: 'DELETE',
        headers: { Origin: origin },
      })
      expect(revoke.status).toBe(204)
      const denied = await fetch(`${baseUrl}/api/v1/roots/${root.id}/entries`, { headers: { Authorization: `Bearer ${credentials.token}` } })
      expect(denied.status).toBe(401)
    } finally {
      await remote.stop()
      database.close()
    }
  })

  // 3.0.0 REST 退役：workspaces PATCH/DELETE、sessions PATCH/fork/archive 都已删，
  // 原「exposes authorized workspace and session management routes」整条随之移除。
  // 其中唯一仍成立的永久例外断言（healthz 的 pluginVersion）单独留在这里，
  // 见 RELEASE.md 对该用例的引用。
  it('reports the plugin version on the healthz exception', async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), 'daw-healthz-version-'))
    cleanup.dir(base)
    const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
    const auth = new AuthService(database)
    const events = new WorkspaceEventBus()
    const files = new FileService(database, event => events.emit(event))
    const chat = new DshChatAdapter(fakeApi() as never, database)
    const settings = new DshSettingsAdapter({} as never)
    let router!: ApiRouter
    const remote = new RemoteApiServer({
      port: 0,
      database,
      auth,
      chat,
      events,
      handle: (req, res) => router.handle(req, res),
    })
    router = new ApiRouter({ database, auth, files, chat, settings, remote, maxUploadBytes: 1024 * 1024 })
    try {
      await remote.start()
      const baseUrl = `http://127.0.0.1:${remote.status().port}/api/v1`
      const health = await (await fetch(`${baseUrl}/healthz`)).json() as { pluginVersion: string }
      // 引用常量而不是写死字面量：写死过一次，发版时它成了唯一红的断言。
      expect(health.pluginVersion).toBe(PLUGIN_VERSION)
    } finally {
      await remote.stop()
      database.close()
    }
  })
})

async function waitForOperation(
  remote: RemoteApiServer,
  id: string,
  state: 'succeeded' | 'failed',
): Promise<ReturnType<RemoteApiServer['status']>> {
  for (let index = 0; index < 100; index += 1) {
    const status = remote.status(id)
    if (status.operation?.state === state) return status
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`Timed out waiting for listener operation ${id}`)
}

async function availablePort(): Promise<number> {
  const server = createServer()
  await listen(server, 0)
  const port = (server.address() as AddressInfo).port
  await close(server)
  return port
}

async function listen(server: ReturnType<typeof createServer>, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
}

async function close(server: ReturnType<typeof createServer>): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close(error => error === undefined ? resolve() : reject(error)))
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
