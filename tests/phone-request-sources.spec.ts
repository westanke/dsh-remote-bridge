/**
 * 消息来源绑定测试（issue IL00L0）。
 *
 * 覆盖三条口径：单来源可绑定、多来源判 ambiguous、无来源不猜。
 */
import { describe, expect, it } from 'vitest'
import { PhoneRequestSources } from '../src/host/phone-request-sources.ts'

describe('phone-request-sources', () => {
  it('没登记过的会话没有来源', () => {
    const sources = new PhoneRequestSources()
    expect(sources.originOf('sess-1')).toBeUndefined()
  })

  it('登记一次后可查到唯一来源', () => {
    const sources = new PhoneRequestSources()
    sources.capture('sess-1', 'dev-1')
    expect(sources.originOf('sess-1')).toEqual({ kind: 'device', deviceId: 'dev-1' })
    expect(sources.has('sess-1', 'dev-1')).toBe(true)
    expect(sources.has('sess-1', 'dev-2')).toBe(false)
  })

  it('同一台设备多次登记仍是唯一来源', () => {
    const sources = new PhoneRequestSources()
    sources.capture('sess-1', 'dev-1')
    sources.capture('sess-1', 'dev-1')
    expect(sources.originOf('sess-1')).toEqual({ kind: 'device', deviceId: 'dev-1' })
  })

  it('多台设备发过同一会话判 ambiguous，并给出候选', () => {
    const sources = new PhoneRequestSources()
    sources.capture('sess-1', 'dev-2')
    sources.capture('sess-1', 'dev-1')
    expect(sources.originOf('sess-1')).toEqual({ kind: 'ambiguous', candidates: ['dev-1', 'dev-2'] })
  })

  it('不同会话互不干扰', () => {
    const sources = new PhoneRequestSources()
    sources.capture('sess-1', 'dev-1')
    sources.capture('sess-2', 'dev-2')
    expect(sources.originOf('sess-1')).toEqual({ kind: 'device', deviceId: 'dev-1' })
    expect(sources.originOf('sess-2')).toEqual({ kind: 'device', deviceId: 'dev-2' })
  })

  it('设备 id 缺失（管理面连接）时不登记', () => {
    const sources = new PhoneRequestSources()
    sources.capture('sess-1', undefined)
    sources.capture('sess-1', '')
    expect(sources.originOf('sess-1')).toBeUndefined()
  })

  it('会话 id 缺失时不登记', () => {
    const sources = new PhoneRequestSources()
    sources.capture('', 'dev-1')
    expect(sources.originOf('')).toBeUndefined()
  })

  it('clear 清空登记簿', () => {
    const sources = new PhoneRequestSources()
    sources.capture('sess-1', 'dev-1')
    sources.clear()
    expect(sources.originOf('sess-1')).toBeUndefined()
  })
})
