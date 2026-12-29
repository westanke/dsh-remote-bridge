import {mkdtemp} from 'node:fs/promises'
import { TestCleanup } from './test-cleanup.ts'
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
import { DshSettingsAdapter } from '../src/host/settings-adapter.ts'

/**
 * 仍存活的 HTTP 端点契约：`/manage/config/text`（管理面永久保留）。
 *
 * 3.0.x REST 退役后本文件只剩配置文本契约：
 * - 原插件清单端点 `GET/PATCH /api/v1/settings/plugins` 已删除（改走 kernel-call / plugin-* 帧）；
 * - 原 `/api/v1/roots/resolve` 已删除，改走 `/ws/mobile` 帧 `root-resolve` → `root-resolved`
 *   （帧契约用例在 `tests/ws-roots-frames.spec.ts`，本文件不再覆盖它）；
 * - `/api/v1/roots` 已删除，改走帧 `roots-list`。
 */

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

async function startServer(): Promise<{ baseUrl: string; database: WorkspaceDatabase; close: () => Promise<void> }> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-roots-resolve-api-'))
  cleanup.dir(base)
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
  await remote.start()
  return {
    baseUrl: `http://127.0.0.1:${remote.status().port}`,
    database,
    close: () => remote.stop(),
  }
}

describe('POST /manage/config/text', () => {
  const origin = 'http://127.0.0.1:3080'

  it('returns a one-line short code and never echoes a device token', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'daw-config-'))
    cleanup.dir(root)
    const server = await startServer()
    try {
      await server.database.addRoot(root, 'workspace')

      const response = await fetch(`${server.baseUrl}/manage/config/text`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: '家里的电脑',
          deviceName: 'Pixel 9',
          endpoints: [{ label: '家里局域网', baseUrl: 'http://192.168.1.126:3090' }],
        }),
      })

      expect(response.status).toBe(201)
      const body = await response.json() as Record<string, unknown>
      const shortCode = body.shortCode as string

      // 形状：`<url1>,<url2>,…#<pairingCode>`，绝不再产出 `DSH1:` 长文本（issue #28）。
      expect(shortCode.startsWith('DSH1:')).toBe(false)
      expect(shortCode.split('#')).toHaveLength(2)
      expect(shortCode.split('#')[0]).toBe('http://192.168.1.126:3090')
      expect((shortCode.split('#')[1] ?? '').length).toBeGreaterThan(3)
      expect(body).toMatchObject({ displayName: '家里的电脑', deviceName: 'Pixel 9' })

      // 响应里不许出现设备令牌：短码只含地址与一次性配对码，转发被改坏最多配对失败，
      // 不会变成「悄悄拿到另一台设备的凭据」。
      expect(Object.keys(body).sort()).toEqual(
        ['deviceName', 'displayName', 'endpoints', 'shortCode'],
      )
      expect(JSON.stringify(body)).not.toMatch(/token/i)

      // 2.17.0 起不预建设备：兑换配对码的那一刻才落库。
      expect(server.database.listDevices()).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('detects local addresses when none are provided', async () => {
    const server = await startServer()
    try {
      const response = await fetch(`${server.baseUrl}/manage/config/text`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: 3090 }),
      })

      // 无网卡可用时服务端返回 400 NO_ENDPOINT；有网卡时应为 201 且地址非回环。
      if (response.status === 201) {
        const body = await response.json() as { endpoints: Array<{ baseUrl: string }> }
        expect(body.endpoints.length).toBeGreaterThan(0)
        for (const endpoint of body.endpoints) {
          expect(endpoint.baseUrl).not.toContain('127.0.0.1')
          expect(endpoint.baseUrl).not.toContain('169.254.')
        }
      } else {
        expect(response.status).toBe(400)
        await expect(response.json()).resolves.toMatchObject({ error: { code: 'NO_ENDPOINT' } })
      }
    } finally {
      await server.close()
    }
  })

  it('is not reachable from a non-loopback origin', async () => {
    const server = await startServer()
    try {
      const response = await fetch(`${server.baseUrl}/manage/config/text`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      // 管理面只认回环，而配置文本是凭据载体，绝不能被外部 origin 触发。
      expect(response.status).not.toBe(201)
    } finally {
      await server.close()
    }
  })
})

function fakeApi() {
  const empty = async function* () { /* no live events in this contract test */ }
  return {
    sessions: {
      list: async (request: { rpcId: string }) => ({ rpcId: request.rpcId, result: { ok: true, value: { items: [] } } }),
    },
    events: { mux: empty, host: empty },
  }
}
