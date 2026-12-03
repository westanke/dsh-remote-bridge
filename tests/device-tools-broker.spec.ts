import { describe, expect, it, vi } from 'vitest'
import {
  createDeviceToolBroker,
  type DeviceToolBroker,
  type DeviceToolClient,
} from '../src/host/device-tools.ts'

/**
 * 设备工具 broker 的单元测试（issue IKZX7G）。
 *
 * 覆盖网关契约里最容易回归的几条：租约代数、注册校验、权限同步、
 * 在途调用结算（含写类降级 outcome_unknown）与 invoke 的错误链。
 */

interface FakeDevice {
  id: string
  permissions?: Record<string, boolean>
}

function registry(devices: FakeDevice[]) {
  const saved: Array<{ deviceId: string; patch: Record<string, boolean> }> = []
  return {
    saved,
    list: () => devices,
    setPermissions: (deviceId: string, patch: Record<string, boolean>) => {
      const device = devices.find(item => item.id === deviceId)
      if (device === undefined) throw new Error('unknown device')
      saved.push({ deviceId, patch })
      device.permissions = { ...(device.permissions ?? {}), ...patch }
    },
  }
}

interface FakeClient extends DeviceToolClient {
  sent: Array<Record<string, unknown>>
  open: boolean
}

function client(deviceId: string, generation = 1): FakeClient {
  const sent: Array<Record<string, unknown>> = []
  const handle: FakeClient = {
    deviceId,
    mobileChannel: 'control',
    generation,
    sent,
    open: true,
    readyState: () => (handle.open ? 1 : 3),
    sendFrame: (frame: Record<string, unknown>) => {
      sent.push(frame)
    },
  }
  return handle
}

const ALL_MODULES = ['calendar', 'reminders', 'location', 'photos', 'music', 'health', 'alarms']

/**
 * 模块行。**不写 tools 字段**是刻意的：契约里「不带 tools 的注册」表示
 * 「这代手机用旧版工具集」，桥按 LEGACY_TOOLS 回落（legacy 集合里
 * calendar.busy 属 calendar、reminders.list 属 reminders……）。
 */
function moduleRows(enabledModules: string[] = ALL_MODULES, tools?: Record<string, string[]>) {
  return ALL_MODULES.map(id => {
    const row: Record<string, unknown> = {
      id,
      enabled: enabledModules.includes(id),
      available: enabledModules.includes(id),
    }
    if (tools !== undefined) row.tools = tools[id] ?? []
    return row
  })
}

describe('device tool broker', () => {
  it('rejects a frame whose version is not 1', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    expect(() => broker.handle(device, { type: 'device-tools-status', version: 2, requestId: 'r' })).toThrow()
  })

  it('rejects a status frame without a requestId', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    expect(() => broker.handle(device, { type: 'device-tools-status', version: 1 })).toThrow()
  })

  it('answers device-tools-status as not-registered before the device registers', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    broker.handle(device, { type: 'device-tools-status', version: 1, requestId: 'r1' })

    expect(device.sent[0]).toMatchObject({ kind: 'device-tools-status' })
    expect((device.sent[0] as { data?: Record<string, unknown> }).data).toMatchObject({ requestId: 'r1', status: 'not-registered' })
  })

  it('registers the device and echoes the module roster', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r2',
      capabilityRevision: 3,
      platform: 'android',
      modules: moduleRows(),
    })

    const frame = device.sent[0]
    expect(frame).toMatchObject({ kind: 'device-tools-registered' })
    const payload = (frame as { data?: Record<string, unknown> }).data ?? {}
    expect(payload).toMatchObject({ requestId: 'r2', capabilityRevision: 3, permissionSync: true })
    expect(typeof payload.connectionLeaseId).toBe('string')
    expect((payload.modules as unknown[]).length).toBe(ALL_MODULES.length)
  })

  it('rejects a register whose capabilityRevision is not a positive integer', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    expect(() => broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r3',
      capabilityRevision: 0,
      modules: moduleRows(),
    })).toThrow()
  })

  it('rejects a register that names an unknown module', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    expect(() => broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r4',
      capabilityRevision: 1,
      modules: [{ id: 'not-a-module', enabled: true, available: true }],
    })).toThrow()
  })

  it('persists the permission patch the device carries', () => {
    const devices = [{ id: 'dev-1', permissions: {} as Record<string, boolean> }]
    const reg = registry(devices)
    const broker = createDeviceToolBroker({ registry: reg })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r5',
      capabilityRevision: 1,
      modules: moduleRows(),
      permissionChanges: { calendar: true },
    })

    expect(reg.saved).toEqual([{ deviceId: 'dev-1', patch: { calendar: true } }])
  })

  it('refuses a permission grant for a module the device did not enable', () => {
    const reg = registry([{ id: 'dev-1', permissions: {} }])
    const broker = createDeviceToolBroker({ registry: reg })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    expect(() => broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r6',
      capabilityRevision: 1,
      modules: moduleRows([]),
      permissionChanges: { calendar: true },
    })).toThrow()
    expect(reg.saved).toEqual([])
  })

  it('rejects a stale lease from an older connection', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const oldDevice = client('dev-1', 1)
    broker.attach({ deviceId: 'dev-1', readyState: oldDevice.readyState, sendFrame: oldDevice.sendFrame })
    broker.handle(oldDevice, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r7',
      capabilityRevision: 1,
      modules: moduleRows(),
    })

    const newDevice = client('dev-1', 2)
    broker.attach({ deviceId: 'dev-1', readyState: newDevice.readyState, sendFrame: newDevice.sendFrame })
    broker.handle(newDevice, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r8',
      capabilityRevision: 1,
      modules: moduleRows(),
    })

    // 旧连接再发注册：代数更低 → stale_lease。
    expect(() => broker.handle(oldDevice, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r9',
      capabilityRevision: 2,
      modules: moduleRows(),
    })).toThrow(/stale_lease/)
  })

  it('rejects a capability revision that goes backwards on the same connection', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })
    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r10',
      capabilityRevision: 5,
      modules: moduleRows(),
    })

    expect(() => broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r11',
      capabilityRevision: 4,
      modules: moduleRows(),
    })).toThrow(/stale_revision/)
  })

  it('lists the device as online only while a connection is alive', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    expect(broker.list()[0]).toMatchObject({ id: 'dev-1', online: true })
    device.open = false
    expect(broker.list()[0]).toMatchObject({ id: 'dev-1', online: false })
  })

  it('invokes a tool on the device and resolves with its result', async () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: { calendar: true } }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })
    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r12',
      capabilityRevision: 1,
      modules: moduleRows(['calendar']),
    })

    const promise = broker.invoke(
      { deviceId: 'dev-1', sessionId: 'sess-1', toolCallId: 'call-1' },
      'calendar.busy',
      { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' },
    )

    const invoke = device.sent.find(frame => frame.kind === 'device-tool-invoke')
    expect(invoke).toBeDefined()
    expect(invoke).toMatchObject({ kind: 'device-tool-invoke' })
    expect((invoke as { data?: Record<string, unknown> }).data).toMatchObject({ tool: 'calendar.busy', sessionId: 'sess-1', toolCallId: 'call-1' })

    const invokeData = (invoke as { data?: Record<string, unknown> }).data ?? {}
    broker.handle(device, {
      type: 'device-tool-result',
      version: 1,
      invocationId: invokeData.invocationId,
      connectionLeaseId: invokeData.connectionLeaseId,
      status: 'success',
      result: { busyIntervals: [] },
    })

    await expect(promise).resolves.toEqual({ busyIntervals: [] })
  })

  it('rejects an invoke whose arguments do not pass the validator', async () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: { calendar: true } }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })
    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r13',
      capabilityRevision: 1,
      modules: moduleRows(['calendar']),
    })

    await expect(broker.invoke(
      { deviceId: 'dev-1', sessionId: 'sess-1', toolCallId: 'call-2' },
      'calendar.busy',
      { start: 'not-a-date', end: 'also-not', timeZone: 'Asia/Shanghai' },
    )).rejects.toThrow(/invalid_request/)
  })

  it('rejects an invoke for a device that never registered', async () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: { calendar: true } }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    await expect(broker.invoke(
      { deviceId: 'dev-1', sessionId: 'sess-1', toolCallId: 'call-3' },
      'calendar.busy',
      { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' },
    )).rejects.toThrow(/connector_not_ready|device_offline/)
  })

  it('rejects an invoke without a device id', async () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    await expect(broker.invoke(
      { sessionId: 'sess-1', toolCallId: 'call-4' },
      'calendar.busy',
      { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' },
    )).rejects.toThrow(/device_not_bound/)
  })

  it('rejects an invoke whose module the device did not enable', async () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: { calendar: true } }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })
    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r14',
      capabilityRevision: 1,
      modules: moduleRows([]),
    })

    await expect(broker.invoke(
      { deviceId: 'dev-1', sessionId: 'sess-1', toolCallId: 'call-5' },
      'calendar.busy',
      { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' },
    )).rejects.toThrow(/tool_disabled/)
  })

  it('downgrades a disconnected write call to outcome_unknown', async () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: { calendar: true } }]) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })
    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r15',
      capabilityRevision: 1,
      modules: moduleRows(['calendar'], { calendar: ['calendar.create'] }),
    })

    const promise = broker.invoke(
      { deviceId: 'dev-1', sessionId: 'sess-1', toolCallId: 'call-6' },
      'calendar.create',
      {
        operationId: '11111111-2222-4333-8444-555555555555',
        title: 'Standup',
        start: '2026-01-01T10:00:00+08:00',
        end: '2026-01-01T10:30:00+08:00',
        timeZone: 'Asia/Shanghai',
      },
    )
    promise.catch(() => undefined)

    // 手机掉线：连接关闭 → 在途调用按网关语义结算。
    broker.close(device)

    await expect(promise).rejects.toThrow(/outcome_unknown|device_disconnected/)
  })

  it('pushes a permission frame when the permissions change', () => {
    const devices = [{ id: 'dev-1', permissions: { calendar: true } as Record<string, boolean> }]
    const broker = createDeviceToolBroker({ registry: registry(devices) })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })
    broker.handle(device, {
      type: 'device-tools-register',
      version: 1,
      requestId: 'r16',
      capabilityRevision: 1,
      modules: moduleRows(['calendar']),
    })

    const first = devices[0]
    if (first === undefined) throw new Error('device missing')
    first.permissions = { calendar: false }
    broker.changed('dev-1')

    const pushed = device.sent.find(frame => frame.kind === 'device-tools-permissions')
    expect(pushed).toBeDefined()
    expect(pushed).toMatchObject({ kind: 'device-tools-permissions' })
    expect((pushed as { data?: Record<string, unknown> }).data).toMatchObject({ permissions: { calendar: false } })
  })

  it('never lets a device-tool frame through when the feature is disabled', () => {
    const broker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]), enabled: () => false })
    const device = client('dev-1')
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: device.sendFrame })

    expect(() => broker.handle(device, { type: 'device-tools-status', version: 1, requestId: 'r17' })).toThrow()
  })

  it('keeps the send callback failure from escaping as a throw', () => {
    const broker: DeviceToolBroker = createDeviceToolBroker({ registry: registry([{ id: 'dev-1', permissions: {} }]) })
    const device = client('dev-1')
    const failing = vi.fn(() => {
      throw new Error('socket closed')
    })
    broker.attach({ deviceId: 'dev-1', readyState: device.readyState, sendFrame: failing })

    // 状态帧的发送失败被吞掉（不把异常抛给帧分发层）。
    expect(() => broker.handle(device, { type: 'device-tools-status', version: 1, requestId: 'r18' })).not.toThrow()
  })
})
