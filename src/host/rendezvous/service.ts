import type { WorkspaceDatabase } from '../database.ts'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { buildConfigCode, createBridgeIdentity, createRoomKey, deviceFile, hostManifestFile, parseRendezvousPlatform, parseRoomKey, signSnapshot, type RendezvousPlatform } from './crypto.ts'
import { buildPayload, sealFile, type RendezvousIroh, type RendezvousPairing } from './payload.ts'
import { GiteeClient, GiteeError, type GiteeRepo, type GiteeTokens, type RendezvousClient } from './gitee.ts'
import { GitHubClient } from './github.ts'
import { AtomGitClient } from './atomgit.ts'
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
const GITEE_CLIENT_ID_KEY = 'gitee.clientId'
const GITEE_CLIENT_SECRET_KEY = 'gitee.clientSecret'
const GITEE_REDIRECT_KEY = 'gitee.redirectUri'
const DEFAULT_REPO = 'dsh-rendezvous'
/** 配置码有效期：够把码贴到另一台设备，过期后需在面板重新生成。 */
export const CODE_TTL_MS = 24 * 60 * 60 * 1000
/** 浏览器授权一次性 state 的有效期。 */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
/** 提前 2 分钟刷新，避免正好卡在过期点发布失败。 */
const REFRESH_MARGIN_MS = 2 * 60 * 1000

interface StoredConfig {
  enabled: boolean
  scope: CandidateScope
  /** 会合仓库所在平台（issue IL3GWH）；旧配置缺省 gitee */
  platform: RendezvousPlatform
  login: string
  repo: GiteeRepo | null
  privateRepo: boolean
  roomKey: string
  /** 桥的 Ed25519 身份（首配后客户端固定公钥，地址更新一律验签） */
  privateKey: string
  publicKey: string
  codeExpiresAt: number
  /** 同账号自动配对密钥（私有仓库 state.json 里下发；公开仓库从不下发） */
  autoPairKey: string
  seq: number
  lastPublishedAt: number
  lastError: string | null
}

export interface RendezvousStatus {
  available: boolean
  /** 当前令牌登录的平台 */
  platform: RendezvousPlatform
  /** 是否配置了 OAuth 应用（浏览器授权登录需要它；私人令牌模式不需要）。 */
  passwordLogin: boolean
  /** 与 passwordLogin 同义，语义更准确：面板据此显示「登录 Gitee」按钮。 */
  oauthLogin: boolean
  /** OAuth 应用的 client_id（公开信息，面板回填用） */
  oauthClientId: string
  /** 面板里登记/生效的 redirect_uri；空表示还没配置 */
  oauthRedirect: string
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
  /** 会合模式默认拉起隧道；由组合根注入，起不来只记 lastError，不阻塞登录 */
  ensureTunnel?: () => Promise<void>
  /** 会合模式默认拉起 iroh 隧道（用户已勾选启用时）；起不来只记 lastError */
  ensureIroh?: () => Promise<void>
  /** 会合模式默认开远程访问：只绑回环时局域网/IPv6 地址不可达，隧道也不是必须 */
  ensureRemoteAccess?: () => Promise<void>
  /**
   * iroh 隧道当前的可连信息；没开或还没拿到 ticket 时返回 null。
   *
   * 走会合点下发的理由见 payload.ts 的 `RendezvousIroh`：地址与隧道必须同一次上报。
   */
  readIroh?: () => RendezvousIroh | null
  client?: GiteeClient
  /** 按平台覆盖 client（测试用）；未给的非 gitee 平台用内置实现 */
  clients?: Partial<Record<RendezvousPlatform, RendezvousClient>>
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
  private readonly ensureTunnel: (() => Promise<void>) | undefined
  private readonly ensureIroh: (() => Promise<void>) | undefined
  private readonly ensureRemoteAccess: (() => Promise<void>) | undefined
  private readonly readIroh: (() => RendezvousIroh | null) | undefined
  private readonly client: GiteeClient
  /** 测试注入的固定 client；真实运行按设置里的 OAuth 应用临时构造。 */
  private readonly injectedClient: GiteeClient | undefined
  /** 三平台令牌登录共用的 client 集合（issue IL3GWH）；gitee 复用注入的 client。 */
  private readonly clients: Record<RendezvousPlatform, RendezvousClient>
  private readonly now: () => number
  /** 浏览器授权的一次性 state → 回调参数；10 分钟过期，进程重启即清空。 */
  private readonly pendingOAuth = new Map<string, { redirectUri: string; expiresAt: number; repoName?: string; privateRepo: boolean }>()
  /** 这台桥在会合仓库里的固定文件：devices/<deviceId 哈希>.json */
  private readonly filePath: string
  private started = false
  private inFlight: Promise<number> | null = null
  /**
   * 发布期间又收到的 input（当前只有 pairing）。布尔不够用了：补发必须把
   * 这次带进来的 pairing 一起写出去，否则配对码永远到不了 App（详见 publish）。
   */
  private pendingInput: RendezvousPublishInput | null = null

  constructor(options: RendezvousServiceOptions) {
    this.database = options.database
    this.deviceId = options.deviceId
    this.deviceName = options.deviceName
    this.resolveAddresses = options.resolveAddresses
    this.ensureTunnel = options.ensureTunnel
    this.ensureIroh = options.ensureIroh
    this.ensureRemoteAccess = options.ensureRemoteAccess
    this.readIroh = options.readIroh
    this.injectedClient = options.client
    this.client = options.client ?? new GiteeClient()
    this.clients = {
      gitee: options.client ?? new GiteeClient(),
      github: options.clients?.github ?? new GitHubClient(options.now === undefined ? {} : { now: options.now }),
      atomgit: options.clients?.atomgit ?? new AtomGitClient(options.now === undefined ? {} : { now: options.now }),
    }
    this.now = options.now ?? Date.now
    this.filePath = deviceFile(this.deviceId)
  }

  status(): RendezvousStatus {
    const config = this.loadConfig()
    const repo = config.repo
    const roomKey = config.roomKey === '' ? null : config.roomKey
    const platform = parseRendezvousPlatform(config.platform)
    const filePath = repo !== null && roomKey !== null ? this.filePath : null
    let code: string | null = null
    if (repo !== null && roomKey !== null && filePath !== null && config.login !== '') {
      try {
        code = buildConfigCode(
          { repo: `${repo.owner}/${repo.name}`, branch: repo.branch, path: filePath, key: roomKey, login: config.login, pub: config.publicKey, exp: config.codeExpiresAt, p: platform },
          this.now(),
        )
      } catch {
        code = null
      }
    }
    return {
      available: true,
      platform,
      passwordLogin: this.oauthClient().hasOauthApp(),
      oauthLogin: this.oauthClient().hasOauthApp(),
      oauthClientId: this.oauthApp().clientId,
      oauthRedirect: this.loadRedirectUri(),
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
      rawUrl: repo !== null && filePath !== null ? this.clients[platform].rawUrl(repo, filePath) : null,
      code,
      codeExpiresAt: config.codeExpiresAt,
      codeExpired: config.codeExpiresAt > 0 && config.codeExpiresAt <= this.now(),
    }
  }

  async login(username: string, password: string, options: { repoName?: string; privateRepo?: boolean } = {}): Promise<RendezvousStatus> {
    return this.completeLogin(await this.oauthClient().passwordLogin(username, password), options)
  }

  /** 浏览器 authorization_code 登录：先拿授权页地址，回调时再换令牌。 */
  beginOAuth(redirectUri: string, options: { repoName?: string; privateRepo?: boolean } = {}): { url: string; state: string } {
    const client = this.oauthClient()
    // 已登记的回调地址优先：Gitee 侧登记什么就必须原样用，不能再拿请求里的 Origin 拼。
    const configured = this.loadRedirectUri()
    if (configured !== '') redirectUri = configured
    if (!client.hasOauthApp()) {
      throw new RendezvousUnavailableError('OAUTH_NOT_CONFIGURED', '还没有配置 Gitee OAuth 应用（client_id / client_secret）')
    }
    const state = randomBytes(16).toString('hex')
    const now = this.now()
    // 顺手清理过期项，state 表不会无限长。
    for (const [key, pending] of this.pendingOAuth) {
      if (pending.expiresAt <= now) this.pendingOAuth.delete(key)
    }
    this.pendingOAuth.set(state, {
      redirectUri,
      expiresAt: now + OAUTH_STATE_TTL_MS,
      ...(options.repoName === undefined ? {} : { repoName: options.repoName }),
      privateRepo: options.privateRepo === true,
    })
    return { url: client.authorizeUrl(redirectUri, state), state }
  }

  async completeOAuth(code: string, state: string): Promise<RendezvousStatus> {
    const pending = this.pendingOAuth.get(state)
    if (pending === undefined) throw new RendezvousUnavailableError('OAUTH_STATE_INVALID', '登录状态已失效，请回到面板重新点「登录 Gitee」')
    this.pendingOAuth.delete(state)
    if (pending.expiresAt <= this.now()) throw new RendezvousUnavailableError('OAUTH_STATE_INVALID', '登录等待超时，请重新点「登录 Gitee」')
    const tokens = await this.oauthClient().exchangeCode(code, pending.redirectUri)
    return this.completeLogin(tokens, {
      ...(pending.repoName === undefined ? {} : { repoName: pending.repoName }),
      privateRepo: pending.privateRepo,
    })
  }

  /** 私人令牌登录：不需要 OAuth 应用。 */
  async loginWithToken(
    token: string,
    platform: RendezvousPlatform,
    options: { repoName?: string; privateRepo?: boolean } = {},
  ): Promise<RendezvousStatus> {
    const client = this.clients[parseRendezvousPlatform(platform)]
    return this.completeLogin(await client.tokenLogin(token), options, parseRendezvousPlatform(platform))
  }

  private async completeLogin(
    tokens: GiteeTokens,
    options: { repoName?: string; privateRepo?: boolean },
    platform: RendezvousPlatform = 'gitee',
  ): Promise<RendezvousStatus> {
    // 仓库名固定且必须私有：会合文件里有 autoPairKey 与局域网地址，
    // 公开仓库等于把这些交给所有人，不提供改名的意义。
    const repoName = DEFAULT_REPO
    const privateRepo = true
    const repo = await this.clients[platform].ensureRepo(tokens, repoName, privateRepo)
    const config = this.loadConfig()
    config.platform = platform
    if (config.roomKey === '') config.roomKey = createRoomKey()
    if (config.publicKey === '') {
      const identity = createBridgeIdentity()
      config.privateKey = identity.privateKey
      config.publicKey = identity.publicKey
    }
    if (config.codeExpiresAt <= this.now()) config.codeExpiresAt = this.now() + CODE_TTL_MS
    if (config.autoPairKey === '') config.autoPairKey = randomBytes(24).toString('base64url')
    config.login = tokens.login
    config.repo = repo
    config.privateRepo = privateRepo
    config.lastError = null
    // 登录即默认跟随上报 + 默认拉起隧道：只报局域网/IPv6 地址时，手机在外网连不上。
    // 隧道起不来不阻塞登录，失败原因写进 lastError。
    config.enabled = true
    this.saveTokens(tokens)
    // 身份/仓库字段在耗时 await 之前先合并落盘（issue IL3IJ0）。
    // ensureTunnel 在 Cloudflare 429 时会退避等待数十秒，期间隧道状态事件与轮询
    // 触发的 publishOnce 也会 loadConfig→saveConfig。若这里拖到所有 await 之后
    // 才整对象覆盖，两边各持过期快照互相抹写：login 被覆盖回空、seq 回退。
    // 只合并本次真正设置的字段，不动并发写者负责的 seq/lastPublishedAt。
    this.saveConfig(config, [
      'platform', 'roomKey', 'privateKey', 'publicKey', 'codeExpiresAt',
      'autoPairKey', 'login', 'repo', 'privateRepo', 'enabled', 'lastError',
    ])
    if (this.ensureRemoteAccess !== undefined) {
      try {
        await this.ensureRemoteAccess()
      } catch (error) {
        config.lastError = safeMessage(error)
        this.saveConfig(config, ['lastError'])
      }
    }
    if (this.ensureTunnel !== undefined) {
      try {
        await this.ensureTunnel()
      } catch (error) {
        config.lastError = safeMessage(error)
        this.saveConfig(config, ['lastError'])
      }
    }
    if (this.ensureIroh !== undefined) {
      try {
        await this.ensureIroh()
      } catch (error) {
        config.lastError = safeMessage(error)
        this.saveConfig(config, ['lastError'])
      }
    }
    try {
      await this.publish()
    } catch {
      this.saveConfig({ ...config, enabled: false }, ['enabled'])
    }
    return this.status()
  }

  /** 校验手机从私有 state.json 读到的自动配对密钥（定长比较，避免时序侧信道）。 */
  verifyAutoPairKey(candidate: string): boolean {
    const key = this.loadConfig().autoPairKey
    if (key === '' || candidate === '') return false
    const expected = Buffer.from(key)
    const actual = Buffer.from(candidate)
    if (expected.length !== actual.length) return false
    return timingSafeEqual(expected, actual)
  }

  /**
   * 启动期兜底：已开启会合就把隧道拉起并重发一次地址。
   * 重启后没人点「登录」，但配置还开着；不补这一步就会一直上报不可达地址、隧道也不会起。
   */
  async ensureReachable(): Promise<void> {
    const config = this.loadConfig()
    if (!config.enabled) return
    if (this.ensureRemoteAccess !== undefined) {
      try {
        await this.ensureRemoteAccess()
      } catch (error) {
        config.lastError = safeMessage(error)
        this.saveConfig(config, ['lastError'])
      }
    }
    if (this.ensureTunnel !== undefined) {
      try {
        await this.ensureTunnel()
      } catch (error) {
        config.lastError = safeMessage(error)
        this.saveConfig(config, ['lastError'])
      }
    }
    if (this.ensureIroh !== undefined) {
      try {
        await this.ensureIroh()
      } catch (error) {
        config.lastError = safeMessage(error)
        this.saveConfig(config, ['lastError'])
      }
    }
    try {
      await this.publish()
    } catch (error) {
      config.lastError = safeMessage(error)
      this.saveConfig(config, ['lastError'])
    }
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
    if (enabled) {
      if (this.ensureRemoteAccess !== undefined) await this.ensureRemoteAccess().catch(() => {})
      if (this.ensureTunnel !== undefined) await this.ensureTunnel().catch(() => {})
      if (this.ensureIroh !== undefined) await this.ensureIroh().catch(() => {})
      await this.publish().catch(() => {})
    }
    return this.status()
  }

  /** 立即发布一次。并发调用合并成一次（定时器与隧道事件可能同时触发）。 */
  async publish(input: RendezvousPublishInput = {}): Promise<number> {
    // 发布期间又来了新地址（典型：ensureReachable 先发局域网，隧道 URL 随后才抓到）：
    // 不能简单复用 inFlight，否则这次地址变化永远丢；记一笔，当前这轮结束后补发。
    if (this.inFlight !== null) {
      // 合并保留这次的 input：pairing 是**调用时传入**的载荷（按 rpcId 下发的一次性配对码），
      // 不像地址那样在 publishOnce 里重新 resolve。旧实现只记一个布尔、补发时用无参
      // publish()，于是并发带进来的 pairing 被静默丢弃 —— 配对码永远到不了 App。
      // 后来的非空字段覆盖早先的（最新一次请求为准）。
      this.pendingInput = {
        ...(this.pendingInput ?? {}),
        ...(input.pairing === undefined ? {} : { pairing: input.pairing }),
      }
      return this.inFlight
    }
    this.inFlight = this.publishOnce(input).finally(() => {
      this.inFlight = null
      if (this.pendingInput !== null) {
        const next = this.pendingInput
        this.pendingInput = null
        void this.publish(next).catch(() => {})
      }
    })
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
    const platform = parseRendezvousPlatform(config.platform)
    const client = this.clients[platform]
    // 会合点固定上报**全部**可达地址：局域网、虚拟网、IPv6、隧道。客户端按本机
    // 能力过滤并分档探活，桥这里不做范围裁剪（否则出门就少一条路）。
    const addresses = this.resolveAddresses('all').filter((url) => /^https?:\/\//i.test(url))
    if (addresses.length === 0) {
      config.lastError = '当前没有可达地址：先开隧道或连上局域网'
      this.saveConfig(config, ['lastError'])
      throw new RendezvousUnavailableError('NO_ADDRESS', config.lastError)
    }

    // 只有 Gitee OAuth 令牌会过期；GitHub/AtomGit 私人令牌 expiresAt=0，不走刷新。
    if (platform === 'gitee' && tokens.expiresAt > 0 && tokens.expiresAt - this.now() < REFRESH_MARGIN_MS && tokens.refreshToken !== '') {
      // OAuth 登录的 refresh_token 要带 client_id/client_secret；私人令牌没有 refresh，走不到这里。
      const oauth = this.oauthClient()
      tokens = await (oauth.hasOauthApp() ? oauth : this.client).refresh(tokens)
      this.saveTokens(tokens)
    }

    const seq = Math.max(1, config.seq + 1)
    // 隧道信息拿不到就当没有：会合点的可靠性不该被实验性 provider 拖累。
    let iroh: RendezvousIroh | null = null
    try {
      iroh = this.readIroh?.() ?? null
    } catch {
      iroh = null
    }
    const payload = buildPayload({
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      addresses,
      bridge: PLUGIN_VERSION,
      updatedAt: new Date(this.now()).toISOString(),
      ...(input.pairing === undefined ? {} : { pairing: input.pairing }),
      ...(iroh === null ? {} : { iroh }),
    })
    const file = sealFile(config.roomKey, seq, payload)
    const signed = { ...file, sig: signSnapshot(config.privateKey, seq, file.blob) }
    try {
      await client.writeFile(tokens, repo, this.filePath, `${JSON.stringify(signed)}\n`, `rendezvous: seq ${seq}`)
      // 密文主文件是权威事实来源：App 按「只接受更大的 seq」取数。它一旦写成功，
      // seq 就必须立刻按字段级落盘 —— 下面 hosts/<hash>.json 与 state.json 是辅助文件，
      // 私有仓库遇 429/网络抖动时可能抛错。旧实现把三次写共用一个 try，辅助文件失败
      // 会在 seq 落盘前 rethrow，库里 seq 仍是旧值 N；下次发布又算 N+1，而 App 已经
      // 见过 seq=N+1 的主文件，把后续同 seq 的重写全当重放丢弃 —— 期间的配对码/地址
      // 变化永远到不了新客户端（issue：部分写成功后 seq 不推进）。
      // 字段级 patch 保证不抹写并发写者（登录）刚写好的 login 等字段（IL3IJ0）。
      config.seq = seq
      config.lastPublishedAt = this.now()
      config.lastError = null
      this.saveConfig(config, ['seq', 'lastPublishedAt', 'lastError'])
      // 私有仓库：同账号客户端无需房间密钥，直接读明文地址（仓库权限即访问控制）。
      // 公开仓库不写这份，避免把局域网/IPv6 地址暴露给所有人。
      if (config.privateRepo) {
        const state = {
          v: 1,
          seq,
          deviceId: this.deviceId,
          deviceName: this.deviceName,
          addresses: payload.addresses,
          autoPairKey: config.autoPairKey,
          bridge: PLUGIN_VERSION,
          updatedAt: payload.updatedAt,
          ...(payload.endpoints === undefined ? {} : { endpoints: payload.endpoints }),
          ...(iroh === null ? {} : { iroh }),
        }
        const text = `${JSON.stringify(state, null, 2)}\n`
        // 每台桥一份清单（客户端列 `hosts/` 拿全部）；`state.json` 只留最近一台
        // 给老客户端兼容 —— 两台桥同账号时它会被后发布的覆盖，不是事实来源。
        await this.client.writeFile(tokens, repo, hostManifestFile(this.deviceId), text, `rendezvous: host ${seq}`)
        await this.client.writeFile(tokens, repo, 'state.json', text, `rendezvous: state ${seq}`)
      }
    } catch (error) {
      const message = safeMessage(error)
      config.lastError = message
      this.saveConfig(config, ['lastError'])
      throw error
    }
    return seq
  }

  /**
   * OAuth 应用凭据：优先读本机设置（`gitee.clientId/Secret`），其次读环境变量。
   * 不写进代码：这是应用级密钥，仓库是公开的。
   */
  private loadRedirectUri(): string {
    return String(this.database.getSetting(GITEE_REDIRECT_KEY) ?? '').trim()
  }

  /** 保存 Gitee OAuth 应用的 client_id / client_secret / 已登记的 redirect_uri。 */
  configureOAuthApp(input: { clientId: string; clientSecret: string; redirectUri: string }): RendezvousStatus {
    const clientId = input.clientId.trim()
    const clientSecret = input.clientSecret.trim()
    const redirectUri = input.redirectUri.trim()
    if (clientId === '' || clientId.length > 256) throw new RendezvousUnavailableError('OAUTH_APP_INVALID', 'client_id 不能为空')
    if (clientSecret === '' || clientSecret.length > 256) throw new RendezvousUnavailableError('OAUTH_APP_INVALID', 'client_secret 不能为空')
    if (!/^https?:\/\/[^\s]+$/i.test(redirectUri)) throw new RendezvousUnavailableError('OAUTH_APP_INVALID', 'redirect_uri 必须是完整 http(s) 地址')
    this.database.setSetting(GITEE_CLIENT_ID_KEY, clientId)
    this.database.setSetting(GITEE_CLIENT_SECRET_KEY, clientSecret)
    this.database.setSetting(GITEE_REDIRECT_KEY, redirectUri)
    return this.status()
  }

  private oauthApp(): { clientId: string; clientSecret: string } {
    const clientId = String(this.database.getSetting(GITEE_CLIENT_ID_KEY) ?? '').trim()
    const clientSecret = String(this.database.getSetting(GITEE_CLIENT_SECRET_KEY) ?? '').trim()
    if (clientId !== '' && clientSecret !== '') return { clientId, clientSecret }
    return {
      clientId: String(process.env.DSH_GITEE_CLIENT_ID ?? '').trim(),
      clientSecret: String(process.env.DSH_GITEE_CLIENT_SECRET ?? '').trim(),
    }
  }

  private oauthClient(): GiteeClient {
    if (this.injectedClient !== undefined) return this.injectedClient
    const app = this.oauthApp()
    if (app.clientId === '' || app.clientSecret === '') return this.client
    return new GiteeClient({ clientId: app.clientId, clientSecret: app.clientSecret, now: this.now })
  }

  private loadConfig(): StoredConfig {
    const raw = this.database.getSetting(CONFIG_KEY)
    if (raw !== undefined && raw !== '') {
      try {
        const parsed = JSON.parse(raw) as Partial<StoredConfig>
        return {
          enabled: parsed.enabled === true,
          scope: parsed.scope === 'lan' || parsed.scope === 'wan' || parsed.scope === 'tun' ? parsed.scope : 'all',
          platform: parseRendezvousPlatform(parsed.platform),
          login: typeof parsed.login === 'string' ? parsed.login : '',
          repo: validRepo(parsed.repo) ? parsed.repo : null,
          privateRepo: parsed.privateRepo === true,
          roomKey: typeof parsed.roomKey === 'string' ? parsed.roomKey : '',
          privateKey: typeof parsed.privateKey === 'string' ? parsed.privateKey : '',
          publicKey: typeof parsed.publicKey === 'string' ? parsed.publicKey : '',
          codeExpiresAt: Number.isFinite(parsed.codeExpiresAt) ? Number(parsed.codeExpiresAt) : 0,
          autoPairKey: typeof parsed.autoPairKey === 'string' ? parsed.autoPairKey : '',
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
      platform: 'gitee',
      login: '',
      repo: null,
      privateRepo: false,
      roomKey: '',
      privateKey: '',
      publicKey: '',
      codeExpiresAt: 0,
      autoPairKey: '',
      seq: 0,
      lastPublishedAt: 0,
      lastError: null,
    }
  }

  /**
   * 写配置（issue IL3IJ0）。
   *
   * - 默认：整对象覆盖，兼容既有调用与测试。
   * - 传 `patch` 字段名数组：重读库中最新 config，只覆盖这些字段后再写回。
   *   用于跨越 network/隧道 await 的写者（completeLogin / publishOnce）：
   *   它们各自持有过期快照，整对象覆盖会互相抹写（login 被抹空、seq 回退）。
   *   字段级合并让每个写者只动自己负责的字段。
   */
  private saveConfig(config: StoredConfig, patch?: readonly (keyof StoredConfig)[]): void {
    if (patch !== undefined && patch.length > 0) {
      const current = this.loadConfig()
      for (const key of patch) current[key] = config[key] as never
      this.database.setSetting(CONFIG_KEY, JSON.stringify(current))
      return
    }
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
