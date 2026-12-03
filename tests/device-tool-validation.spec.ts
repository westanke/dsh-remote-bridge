/**
 * `src/host/device-tool-validation.ts` 的单元测试（issue IKZX7G）。
 *
 * 覆盖点：入参键集白名单、各工具值域、health.daily-summary v2 的恰好 13 项指标、
 * 日历边界、地图坐标、photos.select 单图约束、WRITES 集合规模。
 */
import { describe, expect, it } from 'vitest'
import {
  LEGACY_TOOLS,
  MODULES,
  TOOLS,
  WRITES,
  isWriteTool,
  validateArguments,
  validateResult,
} from '../src/host/device-tool-validation.ts'

const uuid = '123e4567-e89b-12d3-a456-426614174000'

function expectFail(result: ReturnType<typeof validateArguments> | ReturnType<typeof validateResult>, code: string) {
  if (result.ok) throw new Error('expected failure but got ok')
  if (result.code !== code) throw new Error(`expected ${code} but got ${result.code}: ${result.message}`)
}

describe('常量集合', () => {
  it('MODULES 共 7 个', () => {
    expect(MODULES).toHaveLength(7)
    expect(MODULES).toContain('health')
  })
  it('TOOLS 共 29 个（19 新一代 + 10 旧版）', () => {
    expect(TOOLS).toHaveLength(29)
    expect(LEGACY_TOOLS).toHaveLength(10)
  })
  it('WRITES 恰好 13 个写入类工具', () => {
    expect(WRITES).toHaveLength(13)
    expect(WRITES).toContain('alarms.create')
    expect(WRITES).toContain('maps.markers.update')
    expect(WRITES).not.toContain('maps.markers.list')
    expect(WRITES).not.toContain('health.daily-summary')
  })
  it('isWriteTool 判定', () => {
    expect(isWriteTool('music.play')).toBe(true)
    expect(isWriteTool('music.state')).toBe(false)
    expect(isWriteTool('health.daily-summary')).toBe(false)
  })
})

describe('validateArguments：入参', () => {
  it('非对象入参拒绝', () => {
    expectFail(validateArguments('music.state', null), 'invalid_request')
    expect(validateArguments('music.state', []).ok).toBe(false)
  })
  it('键集白名单：多一个键即拒绝', () => {
    const base = { operationId: uuid, title: '测试', fireDate: '2026-12-03T08:00:00+08:00', timeZone: 'Asia/Shanghai' }
    expect(validateArguments('alarms.create', { ...base, bogus: 1 }).ok).toBe(false)
    expectFail(validateArguments('alarms.create', { ...base, bogus: 1 }), 'invalid_request')
    expect(validateArguments('alarms.create', base).ok).toBe(true)
  })
  it('每个模块至少一个合法入参通过', () => {
    expect(validateArguments('calendar.create', {
      operationId: uuid, title: '开会', start: '2026-12-03T09:00:00+08:00',
      end: '2026-12-03T10:00:00+08:00', timeZone: 'Asia/Shanghai',
    }).ok).toBe(true)
    expect(validateArguments('reminders.create', { operationId: uuid, title: '买牛奶', dueDate: '2026-12-03T12:00:00+08:00', timeZone: 'Asia/Shanghai' }).ok).toBe(true)
    expect(validateArguments('alarms.list', {}).ok).toBe(true)
    expect(validateArguments('location.current', {}).ok).toBe(true)
    expect(validateArguments('photos.select', {}).ok).toBe(true)
    expect(validateArguments('music.search', { query: '周杰伦' }).ok).toBe(true)
    expect(validateArguments('health.daily-summary', {
      start: '2026-12-01T00:00:00+08:00', end: '2026-12-02T00:00:00+08:00', timeZone: 'Asia/Shanghai',
    }).ok).toBe(true)
    expect(validateArguments('maps.geocode', { address: '北京天安门' }).ok).toBe(true)
    expect(validateArguments('maps.markers.list', {}).ok).toBe(true)
  })
  it('health.daily-summary：跨度超过 8 天拒绝、end 在 start 前拒绝、伪时区拒绝', () => {
    const ok = { start: '2026-12-01T00:00:00+08:00', end: '2026-12-02T00:00:00+08:00', timeZone: 'Asia/Shanghai' }
    expect(validateArguments('health.daily-summary', { ...ok, end: '2026-12-10T00:00:00+08:00' }).ok).toBe(false)
    expect(validateArguments('health.daily-summary', { ...ok, start: ok.end, end: ok.start }).ok).toBe(false)
    expect(validateArguments('health.daily-summary', { ...ok, timeZone: 'Not/AZone' }).ok).toBe(false)
  })
  it('calendar.create：跨 32 天拒绝、alertMinutesBefore 越界拒绝', () => {
    const base = { operationId: uuid, title: '出差', start: '2026-12-01T00:00:00+08:00', timeZone: 'Asia/Shanghai' }
    expect(validateArguments('calendar.create', { ...base, end: '2026-12-03T00:00:00+08:00' }).ok).toBe(true)
    expect(validateArguments('calendar.create', { ...base, end: '2027-01-01T00:00:00+08:00' }).ok).toBe(true) // 恰好 31 天 = 合法上界
    expect(validateArguments('calendar.create', { ...base, end: '2027-01-02T00:00:00+08:00' }).ok).toBe(false)
    expect(validateArguments('calendar.create', { ...base, end: '2026-12-02T00:00:00+08:00', alertMinutesBefore: 20000 }).ok).toBe(false)
    expect(validateArguments('calendar.create', { ...base, end: '2026-12-02T00:00:00+08:00', alertMinutesBefore: 1440 }).ok).toBe(true)
  })
  it('reminders.create：notify 必须有 dueDate、priority 仅 0/1/5/9', () => {
    const base = { operationId: uuid, title: '提醒', timeZone: 'Asia/Shanghai' }
    expect(validateArguments('reminders.create', { ...base, notify: true }).ok).toBe(false)
    expect(validateArguments('reminders.create', { ...base, dueDate: '2026-12-03T12:00:00+08:00', notify: true }).ok).toBe(true)
    expect(validateArguments('reminders.create', { ...base, priority: 3 }).ok).toBe(false)
  })
  it('maps.markers.update：坐标必须成对、operationId/markerId 必须 UUID、update 至少要有一个可更字段', () => {
    const base = { operationId: uuid, markerId: uuid, name: '新名' }
    expect(validateArguments('maps.markers.update', base).ok).toBe(true)
    expect(validateArguments('maps.markers.update', { operationId: uuid, markerId: uuid }).ok).toBe(false)
    expect(validateArguments('maps.markers.update', { ...base, latitude: 39.9 }).ok).toBe(false)
    expect(validateArguments('maps.markers.update', { ...base, operationId: 'nope' }).ok).toBe(false)
    expect(validateArguments('maps.markers.create', { operationId: uuid, name: '新建', latitude: 39.9, longitude: 116.4 }).ok).toBe(true)
    expect(validateArguments('maps.markers.create', { operationId: uuid, name: '新建', latitude: 91, longitude: 116.4 }).ok).toBe(false)
  })
  it('maps.search：radiusMeters 越界拒绝、limit 上限按工具区分', () => {
    expect(validateArguments('maps.search', { query: '咖啡', radiusMeters: 50 }).ok).toBe(false)
    expect(validateArguments('maps.search', { query: '咖啡', radiusMeters: 5000, limit: 30 }).ok).toBe(false)
    // 源码语义：带 radiusMeters 时必须同时带成对的经纬度
    expect(validateArguments('maps.search', { query: '咖啡', radiusMeters: 5000 }).ok).toBe(false)
    expect(validateArguments('maps.search', { query: '咖啡', latitude: 39.9, longitude: 116.4, radiusMeters: 5000 }).ok).toBe(true)
    expect(validateArguments('maps.geocode', { address: '上海', limit: 6 }).ok).toBe(false)
  })
  it('music.seek / music.play / location.current 值域', () => {
    expect(validateArguments('music.seek', { seconds: 90000 }).ok).toBe(false)
    expect(validateArguments('music.seek', { seconds: 0 }).ok).toBe(true)
    expect(validateArguments('music.play', { itemId: 'abc' }).ok).toBe(false)
    expect(validateArguments('music.play', { itemId: '42' }).ok).toBe(true)
    expect(validateArguments('location.current', { requestedPrecision: 'precise' }).ok).toBe(false)
    expect(validateArguments('location.current', { maxAgeSeconds: 400 }).ok).toBe(false)
  })
})

describe('validateResult：出参', () => {
  const busy = (start: string, end: string) => ({ start, end })
  it('非对象出参拒绝', () => {
    expectFail(validateResult('music.state', null), 'invalid_result')
  })
  it('calendar.busy：行数与区间校验', () => {
    expect(validateResult('calendar.busy', { busyIntervals: [busy('2026-12-01T00:00:00+08:00', '2026-12-01T01:00:00+08:00')] }).ok).toBe(true)
    expect(validateResult('calendar.busy', { busyIntervals: [busy('2026-12-01T01:00:00+08:00', '2026-12-01T00:00:00+08:00')] }).ok).toBe(false)
    expect(validateResult('calendar.busy', { busyIntervals: 'nope' }).ok).toBe(false)
  })
  it('alarms.create：状态与行结构', () => {
    expect(validateResult('alarms.create', {
      operationId: uuid, status: 'created',
      id: uuid, title: '起床', fireDate: '2026-12-03T07:00:00+08:00', timeZone: 'Asia/Shanghai', state: 'scheduled',
    }).ok).toBe(true)
    expect(validateResult('alarms.create', { operationId: uuid, status: 'deleted', id: uuid, title: 'x', fireDate: '2026-12-03T07:00:00+08:00', timeZone: 'Asia/Shanghai', state: 'scheduled' }).ok).toBe(false)
  })
  it('maps.markers.list：分页一致性', () => {
    const marker = {
      id: uuid, name: '点', latitude: 39.9, longitude: 116.4, address: '', notes: '',
      revision: 1, createdAt: '2026-12-01T00:00:00+08:00', updatedAt: '2026-12-01T00:00:00+08:00',
    }
    expect(validateResult('maps.markers.list', { items: [marker], total: 1, offset: 0, limit: 20, hasMore: false, nextOffset: null, source: 'whaleness-host-markers' }).ok).toBe(true)
    expect(validateResult('maps.markers.list', { items: [marker], total: 5, offset: 0, limit: 20, hasMore: true, nextOffset: 0, source: 'whaleness-host-markers' }).ok).toBe(false)
    expect(validateResult('maps.markers.list', { items: [marker], total: 5, offset: 0, limit: 20, hasMore: true, nextOffset: 1, source: 'whaleness-host-markers' }).ok).toBe(true)
  })
  it('photos.select：恰好一张、base64 往返一致', () => {
    const image = { mediaType: 'image/jpeg', width: 640, height: 480, data: Buffer.from('hello').toString('base64') }
    expect(validateResult('photos.select', { images: [image] }).ok).toBe(true)
    expect(validateResult('photos.select', { images: [] }).ok).toBe(false)
    expect(validateResult('photos.select', { images: [image, image] }).ok).toBe(false)
    expect(validateResult('photos.select', { images: [{ ...image, width: 1000 }] }).ok).toBe(false)
  })
  it('health.daily-summary v2：恰好 13 项、一致性、bodyMass 区间', () => {
    const metric = (unit: string, aggregation: string, value: number | null = 1) => ({ value, unit, aggregation })
    const base = () => ({
      schemaVersion: 2,
      steps: 5000, sleepMinutes: 480,
      start: '2026-12-01T00:00:00+08:00', end: '2026-12-02T00:00:00+08:00', timeZone: 'Asia/Shanghai',
      metrics: {
        steps: { value: 5000, unit: 'count', aggregation: 'sum' },
        sleepMinutes: { value: 480, unit: 'min', aggregation: 'union-duration' },
        walkingRunningDistance: metric('m', 'sum'),
        flightsClimbed: metric('count', 'sum'),
        activeEnergy: metric('kcal', 'sum'),
        basalEnergy: metric('kcal', 'sum'),
        exerciseMinutes: metric('min', 'sum'),
        heartRate: metric('bpm', 'average'),
        restingHeartRate: metric('bpm', 'average'),
        heartRateVariability: metric('ms', 'average'),
        oxygenSaturation: metric('%', 'average', 98),
        respiratoryRate: metric('breaths/min', 'average'),
        bodyMass: { value: 68, unit: 'kg', aggregation: 'latest', recordedAt: '2026-12-01T12:00:00+08:00' },
      },
    })
    expect(validateResult('health.daily-summary', base()).ok).toBe(true)
    // 键集多一项
    expect(validateResult('health.daily-summary', { ...base(), extra: true }).ok).toBe(false)
    // 键集少一项
    const missing = base()
    delete (missing.metrics as Record<string, unknown>).respiratoryRate
    expect(validateResult('health.daily-summary', missing).ok).toBe(false)
    // 顶层与 metrics 不一致
    expect(validateResult('health.daily-summary', { ...base(), steps: 9999 }).ok).toBe(false)
    expect(validateResult('health.daily-summary', { ...base(), sleepMinutes: 999 }).ok).toBe(false)
    // bodyMass 缺 recordedAt / 越界
    expect(validateResult('health.daily-summary', { ...base(), metrics: { ...base().metrics, bodyMass: { value: 68, unit: 'kg', aggregation: 'latest' } } }).ok).toBe(false)
    expect(validateResult('health.daily-summary', { ...base(), metrics: { ...base().metrics, bodyMass: { value: 68, unit: 'kg', aggregation: 'latest', recordedAt: '2027-01-01T00:00:00+08:00' } } }).ok).toBe(false)
    // oxygenSaturation 越界
    expect(validateResult('health.daily-summary', { ...base(), metrics: { ...base().metrics, oxygenSaturation: metric('%', 'average', 101) } }).ok).toBe(false)
    // 范围非法
    expect(validateResult('health.daily-summary', { ...base(), start: '2026-12-05T00:00:00+08:00', end: '2026-12-06T00:00:00+08:00' }).ok).toBe(false)
  })
  it('health.daily-summary 旧版（schemaVersion 缺省）：只接受顶层两项', () => {
    expect(validateResult('health.daily-summary', { steps: 100, sleepMinutes: 60 }).ok).toBe(true)
    expect(validateResult('health.daily-summary', { steps: 100, sleepMinutes: 60, metrics: {} }).ok).toBe(false)
  })
})
