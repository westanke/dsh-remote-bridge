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
 * - 远程访问开着 ⇒ 走 `candidateUrlsFor` 的多路候选，按会合口径重排：
 *   区域网 → IPv6 内网 → 虚拟网 → IPv6 外网 → 其他 → Cloudflare 隧道（最后），
 *   且隧道只在 `cloudflare.enabled` 时才带上；Cloudflare 未开时用 DevBridge 顶上。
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
  const tunnelUrl = (input.cloudflare.enabled ? input.cloudflare.url : null)
    ?? (input.devbridge?.enabled === true ? input.devbridge.url : null)
  if (!input.remote.remoteEnabled) {
    return tunnelUrl === null ? [] : [tunnelUrl]
  }
  return orderRendezvousAddresses(
    candidateUrlsFor({
      port: input.remote.port,
      listenerHost: input.remote.host,
      tunnelUrl,
      scope: input.scope,
    }),
  )
}
