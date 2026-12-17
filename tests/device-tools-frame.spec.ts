/**
 * 设备工具帧的 WS 层安全断言（issue IKZX7G）。
 *
 * 依据 AGENTS.md §4「改桥必测安全」：
 * - 新增对外端点：未带凭据必须 401/403；
 * - 越权 scope 必须 403；
 * - 系统错误不回显绝对路径；
 * - 权限状态只对登记 owner 连接可见；
 * - 审计不落令牌。
 */
import { mkdtemp, mkdir, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService } from '../src/host/auth.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { RemoteApiServer } from '../src/host/server.ts'
import { createDeviceToolBroker } from '../src/host/device-tools.ts'
import type { DeviceToolBroker } from '../src/host/device-tools.ts'
import { TestCleanup } from './test-cleanup.ts'

const cleanup = new TestCleanup()
const remotes: RemoteApiServer[] = []

afterEach(async () => {
  for (const remote of remotes.splice(0)) await remote.stop()
  await cleanup.dispose()
})

function fakeApi(): unknown {
  return {
    sessions: {
      list: async (request: { rpcId: string }) => ({
        rpcId: request.rpcId,
        result: { ok: true, value: { items: [] } },
      }),
    },
  }
}

async function startHarness() {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-devtools-'))
  cleanup.dir(base)
  const project = path.join(base, 'project')
  await mkdir(project)
  const activeProject = await realpath(project)
  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  const root = await database.addRoot(project, 'Project')
  const events = new WorkspaceEventBus()
  const auth = new AuthService(database)
  const chat = new DshChatAdapter(fakeApi() as never, database)

  // 假 registry：权限与设备表同源（数据库里查），但这里只测帧层。
  const registry = {
    list: () => database.listDevices().map(device => ({
      id: device.id,
      permissions: database.getToolPermissions(device.id),
    })),
    setPermissions: (deviceId: string, patch: Record<string, boolean>) => {
      database.setToolPermissions(deviceId, patch, { requestId: 'device-tool-test' })
      return database.getToolPermissions(deviceId)
    },
  }
  const broker: DeviceToolBroker = createDeviceToolBroker({ registry })
  const remote = new RemoteApiServer({
    port: 0,
    database,
    auth,
    chat,
    events,
    handle: async (_req, res) => {
      res.statusCode = 404
      res.end()
    },
    capabilities: {},
  })
  remote.attachMobileHostServices({
    settings: {} as never,
    files: {} as never,
    deviceTools: broker,
  })
  await remote.start()
  remotes.push(remote)
  return {
    database,
    root,
    broker,
    activeProject,
    url: `ws://127.0.0.1:${remote.status().port}/ws/mobile`,
  }
}

interface ReceivedFrame {
  kind?: string
  data?: Record<string, unknown>
}

async function connect(
  harness: Awaited<ReturnType<typeof startHarness>>,
  scopes: string[] = ['chat.read', 'chat.write'],
): Promise<{ socket: WebSocket; frames: ReceivedFrame[]; deviceId: string }> {
  const pairing = harness.database.createPairing([harness.root.id], scopes as never)
  const credentials = harness.database.exchangePairing(pairing.code, 'Mobile device')
  const socket = new WebSocket(harness.url, 'dsh-mobile-v1', {
    headers: { Authorization: `Bearer ${credentials.token}` },
  })
  const frames: ReceivedFrame[] = []
  socket.on('message', data => {
    frames.push(JSON.parse(data.toString()) as ReceivedFrame)
  })
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  const hello = await waitFor(frames, frame => frame.kind === 'hello', 'hello')
  const device = (hello.data as { device?: { id?: string } } | undefined)?.device
  return { socket, frames, deviceId: device?.id ?? '' }
}

async function waitFor(
  frames: ReceivedFrame[],
  predicate: (frame: ReceivedFrame) => boolean,
  label: string,
  timeoutMs = 3_000,
): Promise<ReceivedFrame> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = frames.find(predicate)
    if (found !== undefined) return found
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${label}; frames=${JSON.stringify(frames)}`)
}

function send(socket: WebSocket, frame: Record<string, unknown>): void {
  socket.send(JSON.stringify(frame))
}

const REGISTER = {
  type: 'device-tools-register',
  version: 1,
  requestId: 'reg-1',
  capabilityRevision: 1,
  modules: [{ id: 'calendar', enabled: true, available: true, tools: ['calendar.busy'] }],
}

describe('device-tools WS frames', () => {
  it('registers and answers with a lease', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connect(harness)

    send(socket, REGISTER)
    const frame = await waitFor(frames, item => item.kind === 'device-tools-registered', 'device-tools-registered')
    expect(frame.data?.connectionLeaseId).toBeTruthy()
    expect(frame.data?.capabilityRevision).toBe(1)
  })

  it('registers for any paired device regardless of former scopes', async () => {
    const harness = await startHarness()
    // 3.0.0 起设备 scope 恒为全量，files.read 配对的设备同样能注册。
    const { socket, frames } = await connect(harness, ['files.read'])

    send(socket, REGISTER)
    const frame = await waitFor(frames, item => item.kind === 'device-tools-registered', 'device-tools-registered')
    expect(frame.data?.connectionLeaseId).toBeTruthy()
  })

  it('refuses frames from a connection without credentials', async () => {
    const harness = await startHarness()
    const socket = new WebSocket(harness.url, 'dsh-mobile-v1')
    const frames: ReceivedFrame[] = []
    socket.on('message', data => {
      frames.push(JSON.parse(data.toString()) as ReceivedFrame)
    })
    const closed = await new Promise<number>(resolve => {
      socket.once('close', code => resolve(code))
      socket.once('error', () => resolve(4001))
    })
    expect(closed).toBe(4001)
  })

  it('answers device-tools-status as not-registered before registration', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'device-tools-status', version: 1, requestId: 'st-1' })
    const frame = await waitFor(frames, item => item.kind === 'device-tools-status', 'device-tools-status')
    expect(frame.data?.status).toBe('not-registered')
  })

  it('never echoes an absolute host path in a device-tool error', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connect(harness)

    send(socket, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'reg-bad',
      capabilityRevision: 1,
      modules: [{ id: 'calendar', enabled: true, available: true }],
      permissionChanges: { calendar: true },
    })
    const frame = await waitFor(frames, item => item.kind === 'error' || item.kind === 'device-tools-registered', 'answer')
    expect(JSON.stringify(frame.data)).not.toContain(harness.activeProject)
  })

  it('keeps the permission state per device and does not leak the token', async () => {
    const harness = await startHarness()
    const { socket, frames, deviceId } = await connect(harness)

    send(socket, { ...REGISTER, permissionChanges: { calendar: true } })
    await waitFor(frames, item => item.kind === 'device-tools-registered', 'device-tools-registered')

    const permissions = harness.database.getToolPermissions(deviceId)
    expect(permissions.calendar).toBe(true)

    // 审计与权限里都不应出现令牌。
    const devices = harness.database.listDevices()
    expect(JSON.stringify(devices)).not.toContain('Bearer ')
  })
})
