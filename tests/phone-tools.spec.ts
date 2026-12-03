/**
 * phone-tools 工具面测试（issue IKZX7G）。
 *
 * 覆盖三件最容易出错、也最不该出错的事：
 * 1. **注册面**：工具名、必填参数、deviceId 语义；
 * 2. **invoke 链路**：身份（sessionId/toolCallId/deviceId）、入参校验、错误码透传；
 * 3. **结果塑形**：地图卡片、音乐卡片、以及 photos.select 的两条存图路径。
 */
import { describe, expect, it } from 'vitest'
import { createPhoneTools } from '../src/host/phone-tools.ts'
import type { PhoneToolDefinition } from '../src/host/phone-tools.ts'

interface Recorded {
  definition: PhoneToolDefinition
}

function harness(options: {
  invoke?: (...args: unknown[]) => Promise<unknown>
  attachments?: { saveImages: (inputs: readonly { data: Uint8Array; mediaType: string; name?: string }[]) => Promise<readonly { attachmentId: string; mediaType: string; bytes: number; width: number; height: number; name?: string }[]> }
  savePhonePhoto?: (sessionId: string, data: Uint8Array, mediaType: string, name: string) => Promise<{ attachmentId: string; mediaType: string; bytes: number; width: number; height: number; name?: string }>
  permissions?: Record<string, boolean>
  origin?: { kind: 'device'; deviceId: string } | { kind: 'ambiguous'; candidates: string[] } | undefined
} = {}) {
  const recorded: Recorded[] = []
  const disposers: string[] = []
  const invokeCalls: unknown[][] = []
  const registry = {
    register(definition: PhoneToolDefinition): () => void {
      recorded.push({ definition })
      const name = definition.name
      disposers.push(name)
      return () => {
        const at = disposers.indexOf(name)
        if (at >= 0) disposers.splice(at, 1)
      }
    },
  }
  const broker = {
    attach: () => { throw new Error('attach unused') },
    handle: () => false,
    changed: () => undefined,
    close: () => undefined,
    dispose: () => undefined,
    list: () => [],
    invoke: async (...args: unknown[]) => {
      invokeCalls.push(args)
      if (options.invoke) return options.invoke(...args)
      return {}
    },
  } as never
  const handle = createPhoneTools({
    registry,
    broker,
    ...(options.attachments === undefined ? {} : { attachments: options.attachments }),
    ...(options.savePhonePhoto === undefined ? {} : { savePhonePhoto: options.savePhonePhoto }),
    ...(options.permissions === undefined ? {} : { permissionsOf: () => options.permissions }),
    ...(options.origin === undefined ? {} : { originOf: () => options.origin }),
  })
  const names = recorded.map(entry => entry.definition.name)
  const find = (name: string): PhoneToolDefinition => {
    const entry = recorded.find(item => item.definition.name === name)
    if (entry === undefined) throw new Error(`tool not registered: ${name}`)
    return entry.definition
  }
  return { handle, names, find, recorded, disposers, invokeCalls }
}

const exec = { callId: 'call-1', agent: { id: 42 } }

describe('phone-tools 注册面', () => {
  it('注册 25 个工具（与网关同一注册面）', () => {
    const { names } = harness()
    expect(names.length).toBe(25)
  })

  it('工具名唯一', () => {
    const { names } = harness()
    expect(new Set(names).size).toBe(names.length)
  })

  it('包含网关同名工具面', () => {
    const { names } = harness()
    for (const name of [
      'phone_devices', 'phone_tool',
      'phone_reminders_list', 'phone_calendar_busy', 'phone_location_current', 'phone_health_daily_summary',
      'phone_alarm_open_create', 'phone_reminders_create', 'phone_calendar_create', 'phone_alarm_create', 'phone_alarm_cancel',
      'phone_alarms_list',
      'phone_music_catalog_search', 'phone_music_library', 'phone_music_play_library',
      'phone_maps_marker_create', 'phone_maps_markers_list', 'phone_maps_marker_update', 'phone_maps_marker_delete',
      'phone_location_precise', 'phone_maps_search', 'phone_maps_geocode', 'phone_maps_reverse_geocode',
      'phone_maps_directions', 'phone_maps_open',
    ]) expect(names).toContain(name)
  })

  it('phone_tool 的 tool 参数枚举覆盖全部 29 个设备工具', () => {
    const { find } = harness()
    const parameters = find('phone_tool').parameters as { properties: { tool: { enum: string[] } } }
    expect(parameters.properties.tool.enum.length).toBe(29)
  })

  it('除发现工具外每个工具都带 deviceId 参数与 timeoutMs', () => {
    const { recorded } = harness()
    for (const { definition } of recorded) {
      const properties = (definition.parameters as { properties?: Record<string, unknown> }).properties ?? {}
      // phone_devices 是「列出有哪些手机」的发现工具，本身不需要 deviceId。
      if (definition.name !== 'phone_devices') {
        expect(Object.keys(properties)).toContain('deviceId')
        expect(definition.timeoutMs).toBe(125000)
      }
    }
  })

  it('phone_tool 必填 tool 与 arguments', () => {
    const { find } = harness()
    const parameters = find('phone_tool').parameters as { required: string[] }
    expect(parameters.required).toEqual(['tool', 'arguments'])
  })

  it('写入类快捷工具必填 operationId', () => {
    const { find } = harness()
    for (const name of ['phone_calendar_create', 'phone_reminders_create', 'phone_alarm_create', 'phone_alarm_cancel', 'phone_alarm_open_create']) {
      const parameters = find(name).parameters as { required: string[] }
      expect(parameters.required).toContain('operationId')
    }
  })

  it('dispose 注销全部工具', () => {
    const { handle, disposers } = harness()
    expect(disposers.length).toBe(25)
    handle.dispose()
    expect(disposers.length).toBe(0)
  })
})

describe('phone-tools invoke 链路', () => {
  it('把身份与入参交给 broker', async () => {
    const { find, invokeCalls } = harness({
      invoke: async () => ({ busyIntervals: [] }),
    })
    await find('phone_calendar_busy').execute(
      { deviceId: 'dev-1', start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' },
      exec,
    )
    expect(invokeCalls.length).toBe(1)
    const [identity, tool, payload] = invokeCalls[0] as [Record<string, unknown>, string, Record<string, unknown>]
    expect(identity.sessionId).toBe('42')
    expect(identity.toolCallId).toBe('call-1')
    expect(identity.deviceId).toBe('dev-1')
    expect(identity.consentContext).toEqual({ sessionPersistence: true })
    expect(tool).toBe('calendar.busy')
    expect(payload.timeZone).toBe('Asia/Shanghai')
  })

  it('无来源又没给 deviceId 报 device_not_bound，不发到 broker', async () => {
    const { find, invokeCalls } = harness()
    await expect(find('phone_tool').execute({ tool: 'calendar.busy', arguments: {} }, exec)).rejects.toThrow('device_not_bound')
    expect(invokeCalls.length).toBe(0)
  })

  it('deviceId 非空串校验失败报 invalid_request', async () => {
    const { find, invokeCalls } = harness()
    await expect(find('phone_tool').execute({ deviceId: '  ', tool: 'calendar.busy', arguments: {} }, exec)).rejects.toThrow('invalid_request')
    expect(invokeCalls.length).toBe(0)
  })

  it('有唯一消息来源时隐式选中那台手机（issue IL00L0）', async () => {
    const { find, invokeCalls } = harness({
      origin: { kind: 'device', deviceId: 'dev-9' },
      invoke: async () => ({ busyIntervals: [] }),
    })
    await find('phone_calendar_busy').execute(
      { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' },
      exec,
    )
    expect(invokeCalls.length).toBe(1)
    const [identity] = invokeCalls[0] as [Record<string, unknown>]
    expect(identity.deviceId).toBe('dev-9')
  })

  it('来源不唯一时报 request_source_ambiguous，不猜设备', async () => {
    const { find, invokeCalls } = harness({ origin: { kind: 'ambiguous', candidates: ['dev-1', 'dev-2'] } })
    await expect(
      find('phone_tool').execute({ tool: 'calendar.busy', arguments: { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00' } }, exec),
    ).rejects.toThrow('request_source_ambiguous')
    expect(invokeCalls.length).toBe(0)
  })

  it('显式 deviceId 覆盖消息来源', async () => {
    const { find, invokeCalls } = harness({
      origin: { kind: 'device', deviceId: 'dev-9' },
      invoke: async () => ({ busyIntervals: [] }),
    })
    await find('phone_calendar_busy').execute(
      { deviceId: 'dev-2', start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' },
      exec,
    )
    const [identity] = invokeCalls[0] as [Record<string, unknown>]
    expect(identity.deviceId).toBe('dev-2')
  })

  it('入参不合约报 invalid_request', async () => {
    const { find, invokeCalls } = harness()
    await expect(
      find('phone_tool').execute({ deviceId: 'dev-1', tool: 'calendar.busy', arguments: { start: 'x' } }, exec),
    ).rejects.toThrow('invalid_request')
    expect(invokeCalls.length).toBe(0)
  })

  it('broker 的错误码原样透出', async () => {
    const { find } = harness({
      invoke: async () => { throw Object.assign(new Error('connector not ready'), { code: 'connector_not_ready' }) },
    })
    await expect(
      find('phone_tool').execute({ deviceId: 'dev-1', tool: 'calendar.busy', arguments: { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' } }, exec),
    ).rejects.toMatchObject({ code: 'connector_not_ready' })
  })

  it('信号已取消时报 cancelled', async () => {
    const { find } = harness()
    const controller = new AbortController()
    controller.abort()
    await expect(
      find('phone_tool').execute(
        { deviceId: 'dev-1', tool: 'calendar.busy', arguments: { start: '2026-01-01T00:00:00+08:00', end: '2026-01-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' } },
        { ...exec, signal: controller.signal },
      ),
    ).rejects.toThrow('cancelled')
  })
})

describe('phone-tools 结果塑形', () => {
  it('地图结果附上卡片链接', async () => {
    const { find } = harness({
      invoke: async () => ({
        items: [{ name: '公司', latitude: 31.2304, longitude: 121.4737, address: '某路 1 号' }],
      }),
    })
    const result = await find('phone_maps_search').execute(
      { deviceId: 'dev-1', query: '公司' },
      exec,
    ) as { mapLinks?: Array<{ name?: string; cardURL?: string; url?: string; destination?: Record<string, unknown> }> }
    expect(result.mapLinks?.length).toBe(1)
    expect(result.mapLinks?.[0]?.cardURL).toContain('whaleness-map://place')
    expect(result.mapLinks?.[0]?.destination?.latitude).toBe(31.2304)
  })

  it('坐标越界的地图结果不进卡片', async () => {
    const { find } = harness({
      invoke: async () => ({ items: [{ name: '坏点', latitude: 999, longitude: 121.4737 }] }),
    })
    const result = await find('phone_maps_search').execute({ deviceId: 'dev-1', query: '坏点' }, exec) as { mapLinks?: unknown[] }
    expect(result.mapLinks ?? []).toEqual([])
  })

  it('音乐结果附上卡片链接', async () => {
    const { find } = harness({
      invoke: async () => ({
        items: [{ title: 'Song', artist: 'Singer', url: 'https://music.apple.com/album/1', source: 'apple-music', id: 'x' }],
      }),
    })
    const result = await find('phone_music_library').execute({ deviceId: 'dev-1' }, exec) as { musicLinks?: Array<{ cardURL?: string; url?: string }> }
    expect(result.musicLinks?.length).toBe(1)
    expect(result.musicLinks?.[0]?.cardURL).toContain('#dsh-music-card=')
  })

  it('photos.select 走内核附件通道', async () => {
    const saved: unknown[] = []
    const { find } = harness({
      invoke: async () => ({ images: [{ data: Buffer.from('x').toString('base64'), mediaType: 'image/jpeg' }] }),
      attachments: {
        saveImages: async (inputs) => {
          saved.push(...inputs)
          return [{ attachmentId: 'a1', mediaType: 'image/jpeg', bytes: 1, width: 2, height: 3 }]
        },
      },
    })
    const result = await find('phone_tool').execute(
      { deviceId: 'dev-1', tool: 'photos.select', arguments: {} },
      exec,
    ) as { selectedCount?: number; attachments?: unknown[] }
    expect(result.selectedCount).toBe(1)
    expect(saved.length).toBe(1)
    expect(result.attachments?.[0]).toMatchObject({ attachmentId: 'a1' })
  })

  it('photos.select 在附件服务缺席时走兜底回调', async () => {
    const { find } = harness({
      invoke: async () => ({ images: [{ data: Buffer.from('x').toString('base64'), mediaType: 'image/png' }] }),
      savePhonePhoto: async (sessionId, _data, mediaType) => ({ attachmentId: 'p1', mediaType, bytes: 1, width: 0, height: 0, name: 'phone.png' }),
    })
    const result = await find('phone_tool').execute(
      { deviceId: 'dev-1', tool: 'photos.select', arguments: {} },
      exec,
    ) as { selectedCount?: number; attachments?: Array<{ attachmentId?: string }> }
    expect(result.selectedCount).toBe(1)
    expect(result.attachments?.[0]?.attachmentId).toBe('p1')
  })
})
