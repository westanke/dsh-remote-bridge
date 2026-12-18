/**
 * 会合服务上报哪些地址 —— **按用户开启的通道**裁剪。
 *
 * 抽成纯函数而不是留在 `index.ts` 的闭包里，是因为「按开启情况提交」是用户
 * 明确要求的协议口径：未勾选的 Cloudflare 隧道，即使进程里还残留一个地址，
 * 也不得上报给会合点。闭包在组合根里没法单测，口径一变就没人拦得住。
 *
 * 规则：
 * - 远程访问没开 ⇒ 主 listener 只绑回环，局域网/IPv6 地址发出去也连不上，
 *   只报隧道地址；隧道未开启/未就绪则返回空数组（调用方会报 NO_ADDRESS）。
 *   两条隧道（Cloudflare / DevBridge）只要勾选开启就都上报，不再二选一。
 * - 远程访问开着 ⇒ 走 `candidateUrlsFor` 的多路候选，按会合口径重排：
 *   区域网 → IPv6 内网 → 虚拟网 → 公网 IPv4 → 公网 IPv6 → Cloudflare → DevBridge，
 *   且一条隧道只在它自己 `enabled` 时才带上（两条可同时上报）。
 */
import { candidateUrlsFor, type CandidateScope } from '../config-text.ts'
import { orderRendezvousAddresses } from './payload.ts'

export interface RendezvousAddressInput {
  /** 主 listener 的实时状态。`remoteEnabled=false` 时只有隧道可用。 */
  remote: { remoteEnabled: boolean; port: number; host: string }
  /** Cloudflare 的上报口径：`enabled` 是用户勾选，`url` 是进程拿到的地址。 */
  cloudflare: { enabled: boolean; url: string | null }
  /** DevBridge 的上报口径（可选，老调用方不必传）：同样只报勾选开启的。 */
  devbridge?: { enabled: boolean; url: string | null }
  scope: CandidateScope
}

export function rendezvousAddresses(input: RendezvousAddressInput): string[] {
  // 「全量上报」：两个 provider 各自只认自己的 enabled，去重、过滤空值后都带上。
  // 不再 CF 二选一 —— 用户勾哪条报哪条，两条都勾就都报（issue IL46ST）。
  const tunnelUrls = Array.from(new Set(
    [input.cloudflare, input.devbridge]
      .filter((tunnel): tunnel is { enabled: boolean; url: string | null } =>
        tunnel !== undefined && tunnel.enabled === true)
      .map((tunnel) => tunnel.url)
      .filter((url): url is string => typeof url === 'string' && url.trim() !== ''),
  ))
  if (!input.remote.remoteEnabled) {
    return orderRendezvousAddresses(tunnelUrls)
  }
  // 远程开启：本地候选 + 全部已启用隧道，统一按会合口径重排。
  // candidateUrlsFor 每次只吃一条 tunnelUrl（用于 scope 认出隧道），逐条合并即可；
  // 本地部分（非隧道地址）在每条隧道的候选里都出现，靠 Set 去重。
  const localAndTunnels = tunnelUrls.length === 0
    ? candidateUrlsFor({
        port: input.remote.port,
        listenerHost: input.remote.host,
        scope: input.scope,
      })
    : tunnelUrls.flatMap((tunnelUrl) => candidateUrlsFor({
        port: input.remote.port,
        listenerHost: input.remote.host,
        tunnelUrl,
        scope: input.scope,
      }))
  return orderRendezvousAddresses(
    Array.from(new Set(localAndTunnels)),
  )
}
