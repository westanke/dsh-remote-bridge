import os from 'node:os'
import { isIP } from 'node:net'

/**
 * Tailscale 地址探测（对齐网关 `lib/tailscale-addresses.mjs`）。
 *
 * ## 为什么单独一个模块
 *
 * 网关把 Tailscale 地址单列，是因为**「候选地址表」与「Tailscale 身份」是两件事**：
 * 候选表回答「哪些地址可能是手机能连的」，Tailscale 身份回答「这台机器是不是在
 * tailnet 里、哪个接口是它」。桥的候选表早就把 `100.64.0.0/10` 归成
 * `VIRTUAL_NET`（见 `config-text.ts` 的 `classifyHost`），但**没有回答第二个问题**：
 * 用户装了 Tailscale 之后，手机该用哪个地址连？界面上只能看到一个笼统的
 * 「虚拟网（tailscale0）」标签，拿不到 Tailscale 的地址与可用性判断。
 *
 * ## 口径（与网关逐条对齐，别自己改）
 *
 * - IPv4 判据：`100.64.0.0/10`（第一字节 100，第二字节 64–127）；
 * - IPv6 判据：前缀 `fd7a:115c:a1e0:`（Tailscale 的 ULA 段）；
 * - 只看**本进程网络命名空间**里的网卡，不推断手机的地址；
 * - 网卡名匹配 `^(tailscale|utun|tun\d)`，或该网卡上有 Tailscale 地址 → 认定
 *   它是 Tailscale 接口；
 * - **接口地址存在 ≠ 已登录 tailnet ≠ 手机能连**。所以这个模块只做「报告事实」，
 *   不做「保证可用」的承诺 —— 真正的可用性始终由客户端探活决定（与桥的候选表
 *   口径一致）。
 */

/** 地址是不是 Tailscale 地址（IPv4 的 100.64/10 或 IPv6 的 fd7a:115c:a1e0: 段）。 */
export function isTailscaleIp(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const address = value.replace(/^\[|\]$/g, '').toLowerCase()
  if (isIP(address) === 4) {
    const parts = address.split('.').map(Number)
    const first = parts[0] ?? -1
    const second = parts[1] ?? -1
    return first === 100 && second >= 64 && second <= 127
  }
  return isIP(address) === 6 && address.startsWith('fd7a:115c:a1e0:')
}

/** 去掉方括号与 zone id。 */
function strip(value: string): string {
  return value.replace(/^\[|\]$/g, '').replace(/%.*$/, '')
}

/** 一条网卡记录。 */
interface InterfaceRecord {
  address: string
  family?: string | number
  internal?: boolean
}

/**
 * 探测本机的 Tailscale 接口与地址。
 *
 * 返回 `addresses`（去重、IPv4 在前）与 `interfaces`（命中的网卡名）。
 * 没有 Tailscale 接口时返回空数组 —— 这是正常状态，不是错误。
 */
export function tailscaleAddresses(
  interfaces: Record<string, InterfaceRecord[] | undefined> = os.networkInterfaces() as Record<string, InterfaceRecord[] | undefined>,
): { addresses: string[]; interfaces: string[] } {
  const addresses: string[] = []
  const names: string[] = []
  for (const [name, records] of Object.entries(interfaces)) {
    const entries = (records ?? []).filter(record => record && !record.internal)
    const knownInterface = /^(tailscale|utun|tun\d)/i.test(name) ||
      entries.some(record => isTailscaleIp(record.address))
    if (!knownInterface) continue
    names.push(name)
    for (const record of entries) {
      const address = strip(record.address)
      if (isTailscaleIp(address) && !addresses.includes(address)) addresses.push(address)
    }
  }
  // IPv4 在前（网关口径：`sort((a, b) => isIP(a) - isIP(b))`）。
  addresses.sort((a, b) => isIP(a) - isIP(b))
  return { addresses, interfaces: names }
}

/**
 * 由 Tailscale 地址生成可用的 WebSocket URL 列表。
 *
 * 口径与网关一致：只保留与监听地址**兼容**的地址（绑 `0.0.0.0` 时只列 IPv4；
 * 绑 `::` 或具体地址时按匹配列），没在监听时返回空数组。
 */
export function tailscaleUrls(input: {
  listening: boolean
  host: string
  port: number
  wsPath: string
  addresses: readonly string[]
}): string[] {
  if (!input.listening) return []
  const boundHost = strip(input.host ?? '')
  return input.addresses
    .filter(address =>
      boundHost === '::' ||
      boundHost === address ||
      (boundHost === '0.0.0.0' && isIP(address) === 4))
    .map(address => `ws://${isIP(address) === 6 ? `[${address}]` : address}:${input.port}${input.wsPath}`)
}
