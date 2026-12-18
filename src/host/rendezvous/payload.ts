import { open, seal, type SealedBlob } from './crypto.ts'
import { isIP } from 'node:net'
import { classifyHost } from '../config-text.ts'

/**
 * 会合文件（公开可见）与密文载荷（只有桥与 App 能解）的形状。
 *
 * 公开文件只留 `seq` 做重放/回滚判断，其余全部加密 —— 设备名、地址、配对码都不该
 * 出现在公开仓库里。
 */

export interface RendezvousFile {
  v: 1
  /** 单调递增，App 只接受更大的值；桥重启后从上次值继续。 */
  seq: number
  blob: SealedBlob
}

export interface RendezvousPairing {
  /** 一次性配对码，格式与界面上的短码一致 */
  code: string
  /** ISO 时间；过期后 App 不再尝试用它兑换 */
  expiresAt: string
}

/**
 * iroh 隧道的「怎么连」信息（实验性第二 provider）。
 *
 * 为什么走会合点而不是让客户端单独请求接口：会合点本来就是「我该怎么连」的唯一答案，
 * 地址与隧道必须同一次上报，客户端一次拉取就同时拿到两条路；再单开一条取 ticket 的
 * REST 也会撞上「REST 只减不增」（AGENTS.md §1.1）。
 */
export interface RendezvousIroh {
  /** `endpoint…` 开头的端点 ticket */
  ticket: string
  /** `ap` / `custom` / `off` */
  relayMode: string
  /** 自建中继地址；空串表示没配 */
  relayUrl?: string
}

/**
 * 会合上报的地址分档（2026-12-14 用户口径）：
 * 区域网 → IPv6 内网（ULA）→ 虚拟网（100.64/10）→ 公网 IPv4 → 公网 IPv6
 * → Cloudflare 隧道 → DevBridge 隧道（2026-12-18 issue IL46ST：公网 IPv4 改到
 * 公网 IPv6 之前，并给 DevBridge 单独成档排最后）。
 */
export type RendezvousAddressKind =
  | 'lan'
  | 'ipv6-internal'
  | 'virtual-net'
  | 'ipv6-external'
  | 'other'
  | 'cloudflare'
  | 'devbridge'

/**
 * 「传到会合服务的完整连接顺序」：地址 + iroh + Cloudflare。
 *
 * `addresses` 与 `iroh` 两个字段保留兼容老客户端，但字段之间没有先后语义；
 * `endpoints` 把两条隧道与所有直连地址放进**同一个有序数组**，顺序即：
 * 区域网 → IPv6 内网 → 虚拟网 → 公网 IPv4 → 公网 IPv6 → iroh 隧道 → Cloudflare 隧道
 * → DevBridge 隧道。
 * 新客户端按此顺序尝试；老客户端忽略本字段，行为不变。
 */
export type RendezvousEndpoint =
  | { kind: RendezvousAddressKind; url: string }
  | { kind: 'iroh'; ticket: string; relayMode: string; relayUrl?: string }

export interface RendezvousPayload {
  v: 1
  deviceId: string
  deviceName: string
  /**
   * 形如 `https://xxx.trycloudflare.com`，已去掉尾部斜杠；按优先级排列：
   * 区域网 → IPv6 内网 → 虚拟网 → 公网 IPv4 → 公网 IPv6 → Cloudflare → DevBridge（最后）。
   */
  addresses: string[]
  bridge: string
  updatedAt: string
  pairing?: RendezvousPairing
  /** 隧道没开/没拿到 ticket 时缺省；App 据此判断能不能走 iroh */
  iroh?: RendezvousIroh
  /** 完整连接顺序（含 iroh 与 Cloudflare 的相对位置）；老载荷可缺省 */
  endpoints?: RendezvousEndpoint[]
}

const MAX_ADDRESSES = 16
const MAX_ENDPOINTS = 24

const ADDRESS_RANK: Record<RendezvousAddressKind, number> = {
  lan: 0,
  'ipv6-internal': 1,
  'virtual-net': 2,
  other: 3,
  'ipv6-external': 4,
  cloudflare: 5,
  devbridge: 6,
}

/**
 * 按 URL 的主机名分档；隧道是域名，其余探测地址都是 IP。
 * DevBridge 的 `*.devbridge-s2.hwtunnel.com` 单独成档排最后；其余非 IP 域名
 * （trycloudflare.com 及自定义域名）仍归 cloudflare，保持兼容。
 */
export function classifyRendezvousAddress(url: string): RendezvousAddressKind {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return 'other'
  }
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  const family = isIP(host)
  if (family === 0) {
    if (host.includes('devbridge') || host.endsWith('.hwtunnel.com')) return 'devbridge'
    return 'cloudflare'
  }
  const kind = classifyHost(host)
  if (kind === 'LAN') return family === 6 ? 'ipv6-internal' : 'lan'
  if (kind === 'VIRTUAL_NET') return 'virtual-net'
  if (kind === 'WAN') return family === 6 ? 'ipv6-external' : 'other'
  return 'other'
}

/**
 * 按「区域网 → IPv6内网 → 虚拟网 → 公网IPv4 → 公网IPv6 → Cloudflare → DevBridge」稳定排序。
 * 同档保持原顺序（网卡枚举顺序），不丢地址、不去重以外的东西。
 */
export function orderRendezvousAddresses(addresses: string[]): string[] {
  return addresses
    .map((url, index) => ({ url, index, rank: ADDRESS_RANK[classifyRendezvousAddress(url)] }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.url)
}

function buildEndpoints(addresses: string[], iroh?: RendezvousIroh): RendezvousEndpoint[] {
  const endpoints: RendezvousEndpoint[] = []
  let irohInserted = false
  for (const url of addresses) {
    const kind = classifyRendezvousAddress(url)
    // iroh 插在第一条隧道（Cloudflare 或 DevBridge）之前：公网 IPv6 之后、全部隧道之前。
    if (iroh !== undefined && (kind === 'cloudflare' || kind === 'devbridge') && !irohInserted) {
      endpoints.push({ kind: 'iroh', ...iroh })
      irohInserted = true
    }
    endpoints.push({ kind, url })
  }
  if (iroh !== undefined && !irohInserted) endpoints.push({ kind: 'iroh', ...iroh })
  return endpoints
}

export function aadFor(seq: number): string {
  return `dsh-rendezvous-v1|${seq}`
}

export function buildPayload(input: Omit<RendezvousPayload, 'v'>): RendezvousPayload {
  const addresses = orderRendezvousAddresses(input.addresses)
  const endpoints = buildEndpoints(addresses, input.iroh)
  return {
    v: 1,
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    addresses,
    bridge: input.bridge,
    updatedAt: input.updatedAt,
    endpoints,
    ...(input.pairing === undefined ? {} : { pairing: input.pairing }),
    ...(input.iroh === undefined ? {} : { iroh: input.iroh }),
  }
}

export function sealFile(key: string, seq: number, payload: RendezvousPayload): RendezvousFile {
  return { v: 1, seq, blob: seal(key, JSON.stringify(payload), aadFor(seq)) }
}

export function openFile(key: string, file: RendezvousFile): RendezvousPayload {
  if (file?.v !== 1 || !Number.isInteger(file.seq) || file.seq <= 0) throw new Error('会合文件序号不对')
  return parsePayload(open(key, file.blob, aadFor(file.seq)))
}

export function parsePayload(text: string): RendezvousPayload {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('会合载荷不是 JSON')
  }
  const payload = value as Partial<RendezvousPayload>
  if (payload.v !== 1) throw new Error('会合载荷版本不认识')
  if (typeof payload.deviceId !== 'string' || payload.deviceId.trim() === '') throw new Error('会合载荷缺设备 id')
  if (typeof payload.deviceName !== 'string' || payload.deviceName.trim() === '') throw new Error('会合载荷缺设备名')
  if (typeof payload.bridge !== 'string' || payload.bridge.trim() === '') throw new Error('会合载荷缺桥版本')
  if (typeof payload.updatedAt !== 'string' || Number.isNaN(Date.parse(payload.updatedAt))) throw new Error('会合载荷时间不对')
  if (!Array.isArray(payload.addresses)) throw new Error('会合载荷缺地址')
  if (payload.addresses.length === 0) throw new Error('会合载荷地址为空')
  if (payload.addresses.length > MAX_ADDRESSES) throw new Error(`会合载荷地址超过 ${MAX_ADDRESSES} 条`)
  for (const address of payload.addresses) {
    if (typeof address !== 'string' || !/^https?:\/\/[^\s]+$/i.test(address)) throw new Error('会合载荷含非法地址')
  }
  if (payload.pairing !== undefined) {
    const pairing = payload.pairing as Partial<RendezvousPairing>
    if (typeof pairing.code !== 'string' || !/^[0-9a-f]{10}$/.test(pairing.code)) throw new Error('会合载荷配对码格式不对')
    if (typeof pairing.expiresAt !== 'string' || Number.isNaN(Date.parse(pairing.expiresAt))) throw new Error('会合载荷配对码过期时间不对')
  }
  if (payload.endpoints !== undefined) {
    if (!Array.isArray(payload.endpoints)) throw new Error('会合载荷连接顺序不对')
    if (payload.endpoints.length > MAX_ENDPOINTS) throw new Error(`会合载荷连接顺序超过 ${MAX_ENDPOINTS} 条`)
    for (const endpoint of payload.endpoints as Array<Partial<RendezvousEndpoint>>) {
      if (typeof endpoint !== 'object' || endpoint === null) throw new Error('会合载荷连接顺序项不对')
      if (endpoint.kind === 'iroh') {
        if (typeof (endpoint as { ticket?: unknown }).ticket !== 'string' || (endpoint as { ticket: string }).ticket === '') {
          throw new Error('会合载荷 iroh 连接缺 ticket')
        }
        if (typeof (endpoint as { relayMode?: unknown }).relayMode !== 'string') {
          throw new Error('会合载荷 iroh 连接缺 relayMode')
        }
        continue
      }
      const addressEndpoint = endpoint as { kind?: unknown; url?: unknown }
      if (typeof addressEndpoint.kind !== 'string' || !(addressEndpoint.kind in ADDRESS_RANK)) {
        throw new Error('会合载荷连接类型不认识')
      }
      if (typeof addressEndpoint.url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(addressEndpoint.url)) {
        throw new Error('会合载荷连接含非法地址')
      }
    }
  }
  return payload as RendezvousPayload
}
