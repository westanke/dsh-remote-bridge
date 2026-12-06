import type { WorkspaceDatabase } from '../database.ts'
import { buildConfigCode, createBridgeIdentity, createRoomKey, deviceFile, parseRoomKey, signSnapshot } from './crypto.ts'
import { buildPayload, sealFile, type RendezvousPairing } from './payload.ts'
import { GiteeClient, GiteeError, type GiteeRepo, type GiteeTokens } from './gitee.ts'
import type { CandidateScope } from '../config-text.ts'
import { PLUGIN_VERSION } from '../../shared/version.ts'

/**
 * 会合服务：把「当前可达地址」加密后写到一个公开的 Gitee 文件里，App 凭二维码里的
 * 仓库坐标与房间密钥读取。没有账号体系、没有推送 —— 只有「桥定时上报 + App 主动拉」，
 * 因此服务端宕机也不会误报在线：App 看到的是 `updatedAt`，过期就提示可能离线。
 *
 * 边界：令牌只存本机 SQLite；密码永不落盘；错误信息里不带令牌，令牌也绝不进日志。
 */

const CONFIG_KEY = 'rendezvous.config'
const TOKENS_KEY = 'rendezvous.tokens'
const DEFAULT_REPO = 'dsh-rendezvous'
/** 配置码有效期：够把码贴到另一台设备，过期后需在面板重新生成。 */
export const CODE_TTL_MS = 24 * 60 * 60 * 1000
/** 提前 2 分钟刷新，避免正好卡在过期点发布失败。 */
const REFRESH_MARGIN_MS = 2 * 60 * 1000

interface StoredConfig {
  enabled: boolean
  scope: CandidateScope
  login: string
  repo: GiteeRepo | null
  privateRepo: boolean
  roomKey: string
  /** 桥的 Ed25519 身份（首配后客户端固定公钥，地址更新一律验签） */
  privateKey: string
  publicKey: string
  codeExpiresAt: number
  seq: number
  lastPublishedAt: number
  lastError: string | null
}

export interface RendezvousStatus {
  available: boolean
  /** 是否配置了 OAuth 应用（账号密码模式需要它；私人令牌模式不需要）。 */
  passwordLogin: boolean
  enabled: boolean
  scope: CandidateScope
  login: string
  repo: GiteeRepo | null
  privateRepo: boolean
  roomKey: string | null
  seq: number
  lastPublishedAt: number
  lastError: string | null
  filePath: string | null
  rawUrl: string | null
  /** 配置码文本（`DSH1:` 开头）：仓库坐标 + 房间密钥 + 过期时间，App 导入一次即可长期使用 */
  code: string | null
  codeExpiresAt: number
  codeExpired: boolean
}

export interface RendezvousPublishInput {
  pairing?: RendezvousPairing
}

export interface RendezvousServiceOptions {
  database: WorkspaceDatabase
  deviceId: string
  deviceName: string
  /** 由 index.ts 注入：按 scope 算当前可达地址（隧道优先） */
  resolveAddresses(scope: CandidateScope): string[]
  client?: GiteeClient
  now?: () => number
}

export class RendezvousUnavailableError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'RendezvousUnavailableError'
    this.code = code
  }
}

export class RendezvousService {
  private readonly database: WorkspaceDatabase
  private readonly deviceId: string
  private readonly deviceName: string
  private readonly resolveAddresses: (scope: CandidateScope) => string[]
  private readonly client: GiteeClient
  private readonly now: () => number
  /** 这台桥在会合仓库里的固定文件：devices/<deviceId 哈希>.json */
  private readonly filePath: string
  private started = false
  private inFlight: Promise<number> | null = null

  constructor(options: RendezvousServiceOptions) {
    this.database = options.database
    this.deviceId = options.deviceId
    this.deviceName = options.deviceName
    this.resolveAddresses = options.resolveAddresses
    this.client = options.client ?? new GiteeClient()
    this.now = options.now ?? Date.now
    this.filePath = deviceFile(this.deviceId)
  }

  status(): RendezvousStatus {
    const config = this.loadConfig()
    const repo = config.repo
    const roomKey = config.roomKey === '' ? null : config.roomKey
    const filePath = repo !== null && roomKey !== null ? this.filePath : null
    let code: string | null = null
    if (repo !== null && roomKey !== null && filePath !== null && config.login !== '') {
      try {
        code = buildConfigCode(
          { repo: `${repo.owner}/${repo.name}`, branch: repo.branch, path: filePath, key: roomKey, login: config.login, pub: config.publicKey, exp: config.codeExpiresAt },
          this.now(),
        )
      } catch {
        code = null
      }
    }
    return {
      available: true,
      passwordLogin: this.client.hasOauthApp(),
      enabled: config.enabled,
      scope: config.scope,
      login: config.login,
      repo,
      privateRepo: config.privateRepo,
      roomKey,
      seq: config.seq,
      lastPublishedAt: config.lastPublishedAt,
      lastError: config.lastError,
      filePath,
      rawUrl: repo !== null && filePath !== null ? this.client.rawUrl(repo, filePath) : null,
      code,
      codeExpiresAt: config.codeExpiresAt,
      codeExpired: config.codeExpiresAt > 0 && config.codeExpiresAt <= this.now(),
    }
  }

  async login(username: string, password: string, options: { repoName?: string; privateRepo?: boolean } = {}): Promise<RendezvousStatus> {
    return this.completeLogin(await this.client.passwordLogin(username, password), options)
  }

  /** 私人令牌登录：不需要 OAuth 应用。 */
  async loginWithToken(token: string, options: { repoName?: string; privateRepo?: boolean } = {}): Promise<RendezvousStatus> {
    return this.completeLogin(await this.client.tokenLogin(token), options)
  }

  private async completeLogin(tokens: GiteeTokens, options: { repoName?: string; privateRepo?: boolean }): Promise<RendezvousStatus> {
    const repoName = (options.repoName ?? this.loadConfig().repo?.name ?? DEFAULT_REPO).trim()
    const privateRepo = options.privateRepo === true
    const repo = await this.client.ensureRepo(tokens, repoName, privateRepo)
    const config = this.loadConfig()
    if (config.roomKey === '') config.roomKey = createRoomKey()
    if (config.publicKey === '') {
      const identity = createBridgeIdentity()
      config.privateKey = identity.privateKey
      config.publicKey = identity.publicKey
    }
    if (config.codeExpiresAt <= this.now()) config.codeExpiresAt = this.now() + CODE_TTL_MS
    config.login = tokens.login
    config.repo = repo
    config.privateRepo = privateRepo
    config.lastError = null
    this.saveTokens(tokens)
    this.saveConfig(config)
    return this.status()
  }

  logout(): RendezvousStatus {
    this.database.setSetting(TOKENS_KEY, '')
    const config = this.loadConfig()
    config.login = ''
    config.lastError = null
    this.saveConfig(config)
    return this.status()
  }

  /** 重新生成配置码：续期，不轮换房间密钥（轮换会让已导入的设备立刻解不开新内容）。 */
  regenerateCode(): RendezvousStatus {
    const config = this.loadConfig()
    config.codeExpiresAt = this.now() + CODE_TTL_MS
    this.saveConfig(config)
    return this.status()
  }

  async setEnabled(enabled: boolean, scope?: CandidateScope): Promise<RendezvousStatus> {
    const config = this.loadConfig()
    config.enabled = enabled
    if (scope !== undefined) config.scope = scope
    this.saveConfig(config)
    if (enabled) await this.publish().catch(() => {})
    return this.status()
  }

  /** 立即发布一次。并发调用合并成一次（定时器与隧道事件可能同时触发）。 */
  async publish(input: RendezvousPublishInput = {}): Promise<number> {
    if (this.inFlight !== null) return this.inFlight
    this.inFlight = this.publishOnce(input).finally(() => { this.inFlight = null })
    return this.inFlight
  }

  /** 只在启动、隧道地址变化、手动发布时上报；地址本身不重启就不变，不做定时心跳。 */
  start(): void {
    if (this.started) return
    this.started = true
    const config = this.loadConfig()
    if (config.enabled) this.publish().catch(() => {})
  }

  stop(): void {
    this.started = false
  }

  private async publishOnce(input: RendezvousPublishInput): Promise<number> {
    const config = this.loadConfig()
    let tokens = this.loadTokens()
    if (tokens === null || tokens.accessToken === '') {
      throw new RendezvousUnavailableError('NOT_LOGGED_IN', '还没有登录 Gitee 账号')
    }
    const repo = config.repo
    if (repo === null) throw new RendezvousUnavailableError('NO_REPO', '还没有选择会合仓库')
    // 会合点固定上报**全部**可达地址：局域网、虚拟网、IPv6、隧道。客户端按本机
    // 能力过滤并分档探活，桥这里不做范围裁剪（否则出门就少一条路）。
    const addresses = this.resolveAddresses('all').filter((url) => /^https?:\/\//i.test(url))
    if (addresses.length === 0) {
      config.lastError = '当前没有可达地址：先开隧道或连上局域网'
      this.saveConfig(config)
      throw new RendezvousUnavailableError('NO_ADDRESS', config.lastError)
    }

    if (tokens.expiresAt > 0 && tokens.expiresAt - this.now() < REFRESH_MARGIN_MS && tokens.refreshToken !== '') {
      tokens = await this.client.refresh(tokens)
      this.saveTokens(tokens)
    }

    const seq = Math.max(1, config.seq + 1)
    const payload = buildPayload({
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      addresses,
      bridge: PLUGIN_VERSION,
      updatedAt: new Date(this.now()).toISOString(),
      ...(input.pairing === undefined ? {} : { pairing: input.pairing }),
    })
    const file = sealFile(config.roomKey, seq, payload)
    const signed = { ...file, sig: signSnapshot(config.privateKey, seq, file.blob) }
    try {
      await this.client.writeFile(tokens, repo, this.filePath, `${JSON.stringify(signed)}\n`, `rendezvous: seq ${seq}`)
    } catch (error) {
      const message = safeMessage(error)
      config.lastError = message
      this.saveConfig(config)
      throw error
    }
    config.seq = seq
    config.lastPublishedAt = this.now()
    config.lastError = null
    this.saveConfig(config)
    return seq
  }

  private loadConfig(): StoredConfig {
    const raw = this.database.getSetting(CONFIG_KEY)
    if (raw !== undefined && raw !== '') {
      try {
        const parsed = JSON.parse(raw) as Partial<StoredConfig>
        return {
          enabled: parsed.enabled === true,
          scope: parsed.scope === 'lan' || parsed.scope === 'wan' || parsed.scope === 'tun' ? parsed.scope : 'all',
          login: typeof parsed.login === 'string' ? parsed.login : '',
          repo: validRepo(parsed.repo) ? parsed.repo : null,
          privateRepo: parsed.privateRepo === true,
          roomKey: typeof parsed.roomKey === 'string' ? parsed.roomKey : '',
          privateKey: typeof parsed.privateKey === 'string' ? parsed.privateKey : '',
          publicKey: typeof parsed.publicKey === 'string' ? parsed.publicKey : '',
          codeExpiresAt: Number.isFinite(parsed.codeExpiresAt) ? Number(parsed.codeExpiresAt) : 0,
          seq: Number.isInteger(parsed.seq) && Number(parsed.seq) > 0 ? Number(parsed.seq) : 0,
          lastPublishedAt: Number.isFinite(parsed.lastPublishedAt) ? Number(parsed.lastPublishedAt) : 0,
          lastError: typeof parsed.lastError === 'string' && parsed.lastError !== '' ? parsed.lastError : null,
        }
      } catch {
        // 坏配置按空处理，不让一行 JSON 把整个设置面板打死。
      }
    }
    return {
      enabled: false,
      scope: 'all',
      login: '',
      repo: null,
      privateRepo: false,
      roomKey: '',
      privateKey: '',
      publicKey: '',
      codeExpiresAt: 0,
      seq: 0,
      lastPublishedAt: 0,
      lastError: null,
    }
  }

  private saveConfig(config: StoredConfig): void {
    this.database.setSetting(CONFIG_KEY, JSON.stringify(config))
  }

  private loadTokens(): GiteeTokens | null {
    const raw = this.database.getSetting(TOKENS_KEY)
    if (raw === undefined || raw === '') return null
    try {
      const parsed = JSON.parse(raw) as Partial<GiteeTokens>
      if (typeof parsed.accessToken !== 'string' || parsed.accessToken === '') return null
      return {
        accessToken: parsed.accessToken,
        refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : '',
        expiresAt: Number.isFinite(parsed.expiresAt) ? Number(parsed.expiresAt) : 0,
        login: typeof parsed.login === 'string' ? parsed.login : '',
      }
    } catch {
      return null
    }
  }

  private saveTokens(tokens: GiteeTokens): void {
    this.database.setSetting(TOKENS_KEY, JSON.stringify(tokens))
  }
}

function validRepo(value: unknown): value is GiteeRepo {
  if (value === null || typeof value !== 'object') return false
  const repo = value as Partial<GiteeRepo>
  return typeof repo.owner === 'string' && /^[A-Za-z0-9_.-]+$/.test(repo.owner)
    && typeof repo.name === 'string' && /^[A-Za-z0-9_.-]+$/.test(repo.name)
    && typeof repo.branch === 'string' && repo.branch !== ''
}

/** 错误对外只留安全文案：Gitee 的原始 body 可能回显参数。 */
export function safeMessage(error: unknown): string {
  if (error instanceof RendezvousUnavailableError) return error.message
  if (error instanceof GiteeError) return error.message
  if (error instanceof Error && error.message !== '') return error.message
  return '会合发布失败'
}

export { parseRoomKey }
