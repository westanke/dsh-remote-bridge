import type { ListenOptions } from 'node:net'
import { isIP } from 'node:net'
import { ApiError } from './errors.ts'

/**
 * 各平台的默认监听地址：统一 `::`（双栈）。
 *
 * 曾经 Linux / macOS 默认 `0.0.0.0`，注释说「多数发行版会自动映射到双栈」——
 * 实测是错的：Node 的 `server.listen(port, '0.0.0.0')` 在 Linux 上就是**纯 IPv4**
 * socket（IPv6 回环 ECONNREFUSED），于是本机明明有公网 IPv6，会合地址里却永远
 * 只有 IPv4。要 IPv4+IPv6 都能连，唯一可靠写法是绑 `::` 并显式关掉 `IPV6_V6ONLY`
 * （见 {@link listenOptionsFor}）。Windows 早就是这套（AtomGit issue #1）。
 */
export const DEFAULT_REMOTE_HOST = '::'

/** 平台感知的默认监听地址（不传 platform 时用本机平台，便于测试）。 */
export function defaultRemoteHost(_platform: NodeJS.Platform = process.platform): string {
  return DEFAULT_REMOTE_HOST
}

export function normalizeListenerHost(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || isIP(value.trim()) === 0) {
    throw new ApiError(400, 'LISTENER_HOST_INVALID', 'host must be a numeric IPv4 or IPv6 address.')
  }
  return value.trim()
}

/**
 * 把「已保存 / 传入的监听地址」归一到本机真正该绑的值。
 *
 * 唯一改写规则：**`0.0.0.0` 一律提升为 `::`**（所有平台）。
 *
 * 两个来源都会走进来：
 * - 历史版本把默认值 `0.0.0.0` 写进了 settings，升级后要迁移，否则老用户仍然只有
 *   IPv4 候选（issue #1 的 workaround 就是手改这一项）。
 * - 调用方显式传 `0.0.0.0` 时，用户的本意是「全部网卡」；Node 在 Linux 上绑
 *   `0.0.0.0` 并不会自动双栈，所以 `::` 才是「全部网卡」的等价表达。
 */
export function resolveListenerHost(
  value: unknown,
  _platform: NodeJS.Platform = process.platform,
): string {
  const host = normalizeListenerHost(value)
  return host === '0.0.0.0' ? '::' : host
}

export function normalizeListenerPort(value: unknown, allowZero = false): number {
  if (!Number.isInteger(value) || (value as number) < (allowZero ? 0 : 1) || (value as number) > 65535) {
    throw new ApiError(400, 'LISTENER_PORT_INVALID', `port must be between ${allowZero ? 0 : 1} and 65535.`)
  }
  return value as number
}

export function loopbackFor(
  host: string,
  platform: NodeJS.Platform = process.platform,
): '127.0.0.1' | '::1' {
  // 回环监听**固定** `127.0.0.1`，即使配置的是 IPv6 地址：本机的消费者
  // （面板复制出来的地址、`curl 127.0.0.1`、dsh-Chat 的 loopback 调试、测试）
  // 都走 IPv4 回环；只绑 `::1` 会把它们全断掉。远程启用时按配置绑
  // （`::` 是双栈，IPv4 照样能连）。
  void host
  void platform
  return '127.0.0.1'
}

/**
 * 生成 `server.listen()` 的参数。
 *
 * 绑 `::` 时必须显式 `ipv6Only: false`：Windows 默认双栈，但 Linux 的默认值取决于
 * `net.ipv6.bindv6only`；不声明就可能出现「接入面板列了 IPv4 候选、实际却连不上」
 * 的假候选。显式写死让两个平台行为一致（issue #1）。
 */
export function listenOptionsFor(host: string, port: number): ListenOptions {
  return host === '::' ? { port, host, ipv6Only: false } : { port, host }
}
