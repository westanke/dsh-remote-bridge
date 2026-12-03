import { describe, expect, it } from 'vitest'
import { isTailscaleIp, tailscaleAddresses, tailscaleUrls } from '../src/host/tailscale-addresses.ts'

/**
 * Tailscale 地址探测（对齐网关 `lib/tailscale-addresses.mjs`）。
 *
 * 钉四件事：
 * 1. 判据正确：IPv4 的 100.64/10 与 IPv6 的 fd7a:115c:a1e0: 段算 Tailscale，
 *    边界外的相邻段不算（100.63/100.128 是常见的踩线错误）；
 * 2. 只认 Tailscale 接口：网卡名叫 tailscale0 或上面挂着 Tailscale 地址才算；
 * 3. 没有 Tailscale 是正常状态（空数组，不是报错）；
 * 4. URL 生成遵守监听地址口径：绑 0.0.0.0 时只列 IPv4，没监听时列空。
 */

interface Record {
  address: string
  internal?: boolean
}

describe('tailscale address detection', () => {
  it('recognizes the IPv4 CGNAT range and the IPv6 ULA prefix only', () => {
    expect(isTailscaleIp('100.64.0.1')).toBe(true)
    expect(isTailscaleIp('100.100.50.7')).toBe(true)
    expect(isTailscaleIp('100.127.255.254')).toBe(true)
    // 边界外：100.63/10 与 100.128/10 都不是 Tailscale。
    expect(isTailscaleIp('100.63.255.255')).toBe(false)
    expect(isTailscaleIp('100.128.0.1')).toBe(false)
    expect(isTailscaleIp('192.168.1.10')).toBe(false)
    expect(isTailscaleIp('fd7a:115c:a1e0::1')).toBe(true)
    expect(isTailscaleIp('fd7a:115c:a1e1::1')).toBe(false)
    expect(isTailscaleIp('fd00::1')).toBe(false)
    expect(isTailscaleIp('')).toBe(false)
    expect(isTailscaleIp(undefined)).toBe(false)
  })

  it('only inspects tailscale interfaces and reports their addresses', () => {
    const detected = tailscaleAddresses({
      tailscale0: [{ address: '100.101.1.2' }, { address: 'fd7a:115c:a1e0::2' }],
      eth0: [{ address: '192.168.1.20' }],
      lo: [{ address: '127.0.0.1', internal: true }],
      docker0: [{ address: '172.17.0.1' }],
    })
    // IPv4 在前（网关口径）。
    expect(detected.addresses).toEqual(['100.101.1.2', 'fd7a:115c:a1e0::2'])
    expect(detected.interfaces).toEqual(['tailscale0'])
  })

  it('recognizes a non-standard interface name that carries a tailscale address', () => {
    const detected = tailscaleAddresses({
      utun3: [{ address: '100.64.0.9' }],
      eth0: [{ address: '192.168.1.20' }],
    })
    expect(detected.addresses).toEqual(['100.64.0.9'])
    expect(detected.interfaces).toEqual(['utun3'])
  })

  it('reports nothing when there is no tailscale interface', () => {
    const detected = tailscaleAddresses({
      eth0: [{ address: '192.168.1.20' }],
      wlan0: [{ address: '10.0.0.5' }],
    })
    expect(detected).toEqual({ addresses: [], interfaces: [] })
  })

  it('builds websocket urls that respect the listening address', () => {
    const addresses = ['100.64.0.1', 'fd7a:115c:a1e0::1']
    // 绑 0.0.0.0：只列 IPv4（列 IPv6 会制造「码里有、连不上」的假候选）。
    expect(tailscaleUrls({ listening: true, host: '0.0.0.0', port: 3090, wsPath: '/ws/mobile', addresses }))
      .toEqual(['ws://100.64.0.1:3090/ws/mobile'])
    // 绑 ::：两个都列，IPv6 要带方括号。
    expect(tailscaleUrls({ listening: true, host: '::', port: 3090, wsPath: '/ws/mobile', addresses }))
      .toEqual(['ws://100.64.0.1:3090/ws/mobile', 'ws://[fd7a:115c:a1e0::1]:3090/ws/mobile'])
    // 没在监听：不给地址（客户端拿一堆连不上的地址去探活没有意义）。
    expect(tailscaleUrls({ listening: false, host: '::', port: 3090, wsPath: '/ws/mobile', addresses }))
      .toEqual([])
  })
})
