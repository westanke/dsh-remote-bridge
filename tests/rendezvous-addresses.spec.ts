import { describe, expect, it } from 'vitest'
import { rendezvousAddresses } from '../src/host/rendezvous/addresses.ts'
import { classifyRendezvousAddress, orderRendezvousAddresses } from '../src/host/rendezvous/payload.ts'

/**
 * 「按开启情况提交」的回归钉子：会合载荷只能出现用户勾选开启的通道。
 *
 * 触发场景：用户在面板上取消了 Cloudflare 的勾选，但进程里可能还残留着上一拍的
 * 地址（例如停止尚未走完、或进程刚被外部杀掉）。此时上报残留地址会让手机拿到
 * 一条已经不通的路径，所以口径必须在 `enabled` 上，而不是 `url !== null`。
 */
describe('会合服务地址口径', () => {
  const remoteOn = { remoteEnabled: true, port: 3090, host: '0.0.0.0' }
  const remoteOff = { remoteEnabled: false, port: 3090, host: '127.0.0.1' }
  const url = 'https://a.trycloudflare.com'

  it('Cloudflare 未开启：即使进程里还有 url 也不上报', () => {
    const addresses = rendezvousAddresses({
      remote: remoteOn,
      cloudflare: { enabled: false, url },
      scope: 'all',
    })
    expect(addresses).not.toContain(url)
  })

  it('Cloudflare 开启：隧道地址排在候选最后一位', () => {
    const addresses = rendezvousAddresses({
      remote: remoteOn,
      cloudflare: { enabled: true, url },
      scope: 'all',
    })
    expect(addresses.at(-1)).toBe(url)
    expect(addresses.length).toBeGreaterThan(0)
  })

  it('远程访问关闭且 Cloudflare 未开启：返回空表（调用方据此报 NO_ADDRESS）', () => {
    expect(rendezvousAddresses({
      remote: remoteOff,
      cloudflare: { enabled: false, url },
      scope: 'all',
    })).toEqual([])
  })

  it('远程访问关闭但 Cloudflare 开启：只报隧道这一条', () => {
    expect(rendezvousAddresses({
      remote: remoteOff,
      cloudflare: { enabled: true, url },
      scope: 'all',
    })).toEqual([url])
  })

  it('两条隧道都勾选开启：两条都上报（不再二选一）', () => {
    const dbUrl = 'https://x.devbridge-s2.hwtunnel.com'
    const addresses = rendezvousAddresses({
      remote: remoteOn,
      cloudflare: { enabled: true, url },
      devbridge: { enabled: true, url: dbUrl },
      scope: 'all',
    })
    expect(addresses).toEqual(expect.arrayContaining([url, dbUrl]))
    expect(addresses.at(-1)).toBe(dbUrl)
  })

  it('Cloudflare 未开、DevBridge 开启：报 DevBridge 且它是最后一条', () => {
    const dbUrl = 'https://x.devbridge-s2.hwtunnel.com'
    const addresses = rendezvousAddresses({
      remote: remoteOn,
      cloudflare: { enabled: false, url },
      devbridge: { enabled: true, url: dbUrl },
      scope: 'all',
    })
    expect(addresses).not.toContain(url)
    expect(addresses.at(-1)).toBe(dbUrl)
  })

  it('DevBridge 未开启：即使进程里还有 url 也不上报', () => {
    const dbUrl = 'https://x.devbridge-s2.hwtunnel.com'
    const addresses = rendezvousAddresses({
      remote: remoteOn,
      cloudflare: { enabled: false, url: null },
      devbridge: { enabled: false, url: dbUrl },
      scope: 'all',
    })
    expect(addresses).not.toContain(dbUrl)
  })
})

describe('会合地址排序（区域网 → IPv6内网 → 虚拟网 → 公网IPv4 → 公网IPv6 → Cloudflare → DevBridge）', () => {
  const lan = 'http://192.168.1.5:3090'
  const ula = 'http://[fd00::1]:3090'
  const virtual = 'http://100.64.1.2:3090'
  const global6 = 'http://[2409:8a74::2]:3090'
  const public4 = 'http://1.2.3.4:3090'
  const tunnel = 'https://a.trycloudflare.com'
  const devbridge = 'https://y2taqzi4-4156.devbridge-s2.hwtunnel.com'

  it('分档规则与主机类型一致', () => {
    expect(classifyRendezvousAddress(lan)).toBe('lan')
    expect(classifyRendezvousAddress(ula)).toBe('ipv6-internal')
    expect(classifyRendezvousAddress(virtual)).toBe('virtual-net')
    expect(classifyRendezvousAddress(global6)).toBe('ipv6-external')
    expect(classifyRendezvousAddress(public4)).toBe('other')
    expect(classifyRendezvousAddress(tunnel)).toBe('cloudflare')
    expect(classifyRendezvousAddress(devbridge)).toBe('devbridge')
  })

  it('乱序输入按规定顺序输出，且不丢地址', () => {
    const ordered = orderRendezvousAddresses([devbridge, tunnel, public4, global6, virtual, ula, lan])
    // 公网 IPv4（other）排在公网 IPv6（ipv6-external）之前，隧道两条垫底。
    expect(ordered).toEqual([lan, ula, virtual, public4, global6, tunnel, devbridge])
  })

  it('同档保持输入顺序（稳定排序）', () => {
    const lan2 = 'http://10.0.0.8:3090'
    expect(orderRendezvousAddresses([lan2, lan])).toEqual([lan2, lan])
  })
})
