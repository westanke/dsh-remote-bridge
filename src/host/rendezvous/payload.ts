import { open, seal, type SealedBlob } from './crypto.ts'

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

export interface RendezvousPayload {
  v: 1
  deviceId: string
  deviceName: string
  /** 形如 `https://xxx.trycloudflare.com`，已去掉尾部斜杠；按优先级排列 */
  addresses: string[]
  bridge: string
  updatedAt: string
  pairing?: RendezvousPairing
  /** 隧道没开/没拿到 ticket 时缺省；App 据此判断能不能走 iroh */
  iroh?: RendezvousIroh
}

const MAX_ADDRESSES = 16

export function aadFor(seq: number): string {
  return `dsh-rendezvous-v1|${seq}`
}

export function buildPayload(input: Omit<RendezvousPayload, 'v'>): RendezvousPayload {
  return {
    v: 1,
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    addresses: input.addresses,
    bridge: input.bridge,
    updatedAt: input.updatedAt,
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
  return payload as RendezvousPayload
}
