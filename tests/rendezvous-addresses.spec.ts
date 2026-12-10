import { describe, expect, it } from 'vitest'
import { rendezvousAddresses } from '../src/host/rendezvous/addresses.ts'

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

  it('Cloudflare 开启：隧道地址排在候选第一位', () => {
    const addresses = rendezvousAddresses({
      remote: remoteOn,
      cloudflare: { enabled: true, url },
      scope: 'all',
    })
    expect(addresses[0]).toBe(url)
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
})
