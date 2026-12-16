import { createCipheriv, createDecipheriv, createHash, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, sign, verify } from 'node:crypto'

/**
 * 会合点的信封加密：公开存储里只有密文，密钥只存在于桥与本机 App 之间。
 *
 * 房间密钥是 16 字节（128 位）随机数，base64url 展示；实际 AEAD 密钥由 HKDF-SHA256
 * 派生。房间哈希只用来定位文件，**不能**反推出密钥。
 */

export const ROOM_KEY_BYTES = 16
const HKDF_SALT = Buffer.from('dsh-rendezvous-v1')
const HKDF_INFO = Buffer.from('room-key')
const IV_BYTES = 12
const TAG_BYTES = 16

export interface SealedBlob {
  v: 1
  alg: 'A256GCM'
  /** base64url，12 字节 */
  iv: string
  /** base64url，密文 + 16 字节 tag */
  ct: string
}

export function createRoomKey(): string {
  return randomBytes(ROOM_KEY_BYTES).toString('base64url')
}

export function parseRoomKey(key: string): Buffer {
  const raw = String(key ?? '').trim()
  if (!/^[A-Za-z0-9_-]{22}$/.test(raw)) throw new Error('房间密钥格式不对（应为 22 位 base64url）')
  const bytes = Buffer.from(raw, 'base64url')
  if (bytes.length !== ROOM_KEY_BYTES) throw new Error('房间密钥长度不对（应为 16 字节）')
  return bytes
}

/**
 * 桥的身份密钥（Ed25519）：首配时通过配置码交给客户端，之后客户端固定它。
 * 地址更新用私钥签名，客户端用固定下来的公钥验签 —— 即使客户端解出过密文
 * （或被伪造的仓库写入），也无法冒充桥发一条新地址。
 */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export interface BridgeIdentity {
  /** PKCS#8 PEM，只在本机 SQLite */
  privateKey: string
  /** 原始 32 字节公钥，base64url */
  publicKey: string
}

export function createBridgeIdentity(): BridgeIdentity {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(ED25519_SPKI_PREFIX.length)
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: raw.toString('base64url'),
  }
}

function snapshotMessage(seq: number, blob: SealedBlob): Buffer {
  return Buffer.from(`dsh-rdv-sig-v1|${seq}|${blob.iv}|${blob.ct}`, 'utf8')
}

export function signSnapshot(privateKey: string, seq: number, blob: SealedBlob): string {
  return sign(null, snapshotMessage(seq, blob), privateKey).toString('base64url')
}

export function verifySnapshot(publicKey: string, seq: number, blob: SealedBlob, signature: string): boolean {
  try {
    const raw = Buffer.from(publicKey, 'base64url')
    if (raw.length !== 32) return false
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
      format: 'der',
      type: 'spki',
    })
    return verify(null, snapshotMessage(seq, blob), key, Buffer.from(signature, 'base64url'))
  } catch {
    return false
  }
}

/**
 * 一台桥一个文件：不同桥（哪怕同一个 Gitee 账号）各写各的 `devices/<hash>.json`，
 * 互不覆盖。路径只由桥的 deviceId 决定，与房间密钥无关。
 */
export function deviceFile(deviceId: string): string {
  const digest = createHash('sha256').update(String(deviceId)).digest('hex').slice(0, 12)
  return `devices/${digest}.json`
}

/**
 * 稳定的会合设备 id（issue IL3GQE）：由机器名 + 桥监听端口确定性派生。
 *
 * 旧实现在 `index.ts` 用 `randomUUID()`，撞库 / 重装 / 清 setting 后会换一个随机值，
 * 于是同一台机器在 Gitee 会合仓库的 `hosts/` 下堆出多份清单、手机端看到同一条桥多条。
 * 这里改成 sha256(机器名|端口) 派生的 v5 形状 UUID：
 * - 同机同端口恒定，重复上报只覆盖同一份文件，不再新增条目；
 * - 换端口（另一个桥实例）才换名，保留「同账号多桥各占一份」的隔离语义；
 * - 外观与旧 `randomUUID()` 一致（36 位带横线），不惊动把 deviceId 当 UUID 看的下游。
 */
export function stableDeviceId(hostName: string, port: number): string {
  const key = `${String(hostName).trim().toLowerCase()}|${port}`
  const bytes = Buffer.from(createHash('sha256').update(key, 'utf8').digest().subarray(0, 16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x50 // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80 // RFC 4122 variant (10xx)
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * 明文清单文件：与 `deviceFile` 同 digest，但落在 `hosts/` 下。
 *
 * 私有仓库里同账号客户端要「列出这台账号下所有桥」——`state.json` 只有一份、
 * 后发布的会覆盖前一台（多服务端 issue）。每台桥各写一份 `hosts/<hash>.json`，
 * 客户端列目录即可拿到全部；文件名只由 deviceId 决定，重复发布只更新内容。
 */
export function hostManifestFile(deviceId: string): string {
  const digest = createHash('sha256').update(String(deviceId)).digest('hex').slice(0, 12)
  return `hosts/${digest}.json`
}

/** 公开定位用的房间哈希：同一个密钥永远落在同一个文件上。 */
export function roomHash(key: string): string {
  return createHash('sha256').update(parseRoomKey(key)).digest('hex').slice(0, 16)
}

function aesKey(key: string): Buffer {
  const out = hkdfSync('sha256', parseRoomKey(key), HKDF_SALT, HKDF_INFO, 32)
  return Buffer.from(out)
}

export function seal(key: string, plaintext: string, aad = ''): SealedBlob {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', aesKey(key), iv, { authTagLength: TAG_BYTES })
  if (aad !== '') cipher.setAAD(Buffer.from(aad, 'utf8'))
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return { v: 1, alg: 'A256GCM', iv: iv.toString('base64url'), ct: ct.toString('base64url') }
}

export function open(key: string, blob: SealedBlob, aad = ''): string {
  if (blob?.v !== 1 || blob.alg !== 'A256GCM') throw new Error('会合文件版本不认识')
  const iv = Buffer.from(String(blob.iv), 'base64url')
  const packed = Buffer.from(String(blob.ct), 'base64url')
  if (iv.length !== IV_BYTES) throw new Error('会合文件 IV 长度不对')
  if (packed.length <= TAG_BYTES) throw new Error('会合文件密文太短')
  const ct = packed.subarray(0, packed.length - TAG_BYTES)
  const tag = packed.subarray(packed.length - TAG_BYTES)
  const decipher = createDecipheriv('aes-256-gcm', aesKey(key), iv, { authTagLength: TAG_BYTES })
  if (aad !== '') decipher.setAAD(Buffer.from(aad, 'utf8'))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
}

/** 二维码里放的载荷：仓库坐标 + 房间密钥（公开仓库只存密文，所以密钥可随码传）。 */
export interface RendezvousQr {
  v: 1
  /** 形如 `westanke/dsh-rendezvous` */
  repo: string
  /** 分支，通常是 master */
  branch: string
  /** 仓库内文件路径 */
  path: string
  key: string
}

export function buildQr(qr: Omit<RendezvousQr, 'v'>): string {
  const payload: RendezvousQr = {
    v: 1,
    repo: qr.repo.trim(),
    branch: qr.branch.trim(),
    path: qr.path.trim(),
    key: qr.key.trim(),
  }
  return JSON.stringify(payload)
}

export function parseQr(text: string): RendezvousQr {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('二维码不是会合载荷（不是 JSON）')
  }
  const qr = value as Partial<RendezvousQr>
  if (qr.v !== 1) throw new Error('二维码版本不认识')
  if (typeof qr.repo !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(qr.repo)) throw new Error('二维码仓库坐标不对')
  if (typeof qr.branch !== 'string' || qr.branch === '') throw new Error('二维码分支为空')
  if (typeof qr.path !== 'string' || qr.path === '') throw new Error('二维码路径为空')
  parseRoomKey(String(qr.key))
  return qr as RendezvousQr
}

/**
 * 配置码：客户端一次性导入的文本，前缀 `DSH1:`，内容是 base64url(JSON)。
 * 带 `exp`（毫秒时间戳）；过期后客户端拒绝导入，需在桥面板重新生成。
 * 房间密钥不随重新生成而轮换——否则已导入的设备会立刻解不开新内容。
 */
export const CONFIG_CODE_PREFIX = 'DSH1:'

/** 会合仓库所在平台（issue IL3GWH）；缺省 gitee 保持旧配置码兼容。 */
export type RendezvousPlatform = 'gitee' | 'github' | 'atomgit'

/** 从配置码/配置里读平台，任何未知值都回落 gitee（fail-closed 到原行为）。 */
export function parseRendezvousPlatform(value: unknown): RendezvousPlatform {
  return value === 'github' || value === 'atomgit' ? value : 'gitee'
}

export interface RendezvousCode {
  v: 1
  k: 'rdv'
  repo: string
  branch: string
  path: string
  key: string
  /** 桥登录的 Gitee 账号；客户端用它校验「必须同一个账号」 */
  login: string
  /** 桥的 Ed25519 公钥（base64url）；客户端固定它验签，地址更新才算可信 */
  pub: string
  /** 过期时间（毫秒时间戳） */
  exp: number
  /** 仓库所在平台；可选，缺省 gitee（旧配置码没有此字段） */
  p?: RendezvousPlatform
}

export function buildConfigCode(input: Omit<RendezvousCode, 'v' | 'k'>, now: number): string {
  const payload: RendezvousCode = {
    v: 1,
    k: 'rdv',
    repo: input.repo.trim(),
    branch: input.branch.trim(),
    path: input.path.trim(),
    key: input.key.trim(),
    login: input.login.trim(),
    pub: input.pub.trim(),
    exp: input.exp,
    ...(input.p === undefined ? {} : { p: input.p }),
  }
  if (!Number.isFinite(payload.exp) || payload.exp <= now) throw new Error('配置码过期时间必须晚于现在')
  return CONFIG_CODE_PREFIX + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

export function parseConfigCode(text: string, now: number): RendezvousCode {
  const raw = String(text ?? '').trim()
  if (!raw.startsWith(CONFIG_CODE_PREFIX)) throw new Error('配置码格式不对（应以 DSH1: 开头）')
  let value: unknown
  try {
    value = JSON.parse(Buffer.from(raw.slice(CONFIG_CODE_PREFIX.length), 'base64url').toString('utf8'))
  } catch {
    throw new Error('配置码内容不是合法 JSON')
  }
  const code = value as Partial<RendezvousCode>
  if (code.v !== 1 || code.k !== 'rdv') throw new Error('配置码版本不认识')
  if (typeof code.repo !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(code.repo)) throw new Error('配置码仓库坐标不对')
  if (typeof code.branch !== 'string' || code.branch === '') throw new Error('配置码分支为空')
  if (typeof code.path !== 'string' || code.path === '') throw new Error('配置码路径为空')
  parseRoomKey(String(code.key))
  if (typeof code.login !== 'string' || code.login === '') throw new Error('配置码缺少账号')
  if (typeof code.pub !== 'string' || Buffer.from(code.pub, 'base64url').length !== 32) throw new Error('配置码缺少桥公钥')
  if (typeof code.exp !== 'number' || code.exp <= now) throw new Error('配置码已过期，请在桥面板重新生成')
  const platform = parseRendezvousPlatform(code.p)
  return { ...code, p: platform } as RendezvousCode
}
