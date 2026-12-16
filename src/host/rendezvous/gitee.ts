/**
 * Gitee OpenAPI 的最小客户端：账号密码换令牌、刷新、建仓、写文件。
 *
 * 只做会合点需要的那几件事，别扩成通用 SDK。令牌不进日志、不进错误信息；
 * 请求体里的 `access_token` 走 body 而不是 query，避免被中间层记进访问日志。
 */

export interface GiteeTokens {
  accessToken: string
  refreshToken: string
  /** 毫秒时间戳；0 表示服务端没给 */
  expiresAt: number
  login: string
}

export interface GiteeRepo {
  owner: string
  name: string
  branch: string
}

/**
 * 会合仓库客户端的最小公共面（issue IL3GWH）：令牌登录、建仓、写文件、读地址。
 * 三平台都实现它；OAuth 应用 / 密码模式 / 刷新只有 GiteeClient 有，不进这个接口。
 */
export interface RendezvousClient {
  tokenLogin(token: string): Promise<GiteeTokens>
  ensureRepo(tokens: GiteeTokens, name: string, isPrivate?: boolean): Promise<GiteeRepo>
  writeFile(
    tokens: GiteeTokens,
    repo: GiteeRepo,
    filePath: string,
    content: string,
    message: string,
  ): Promise<{ sha: string }>
  rawUrl(repo: GiteeRepo, filePath: string): string
}

export type GiteeErrorCode =
  | 'OAUTH_NOT_CONFIGURED'
  | 'AUTH_FAILED'
  | 'TOKEN_EXPIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'BAD_RESPONSE'

export class GiteeError extends Error {
  readonly code: GiteeErrorCode
  readonly status: number | undefined

  constructor(code: GiteeErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'GiteeError'
    this.code = code
    this.status = status
  }
}

export interface GiteeClientOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  clientId?: string
  clientSecret?: string
  apiBase?: string
  oauthBase?: string
  timeoutMs?: number
}

interface RawJson {
  [key: string]: unknown
}

const DEFAULT_API = 'https://gitee.com/api/v5'
const DEFAULT_OAUTH = 'https://gitee.com/oauth/token'

export class GiteeClient {
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly clientId: string
  private readonly clientSecret: string
  private readonly apiBase: string
  private readonly oauthBase: string
  private readonly timeoutMs: number

  constructor(options: GiteeClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? Date.now
    this.clientId = (options.clientId ?? '').trim()
    this.clientSecret = (options.clientSecret ?? '').trim()
    this.apiBase = (options.apiBase ?? DEFAULT_API).replace(/\/+$/, '')
    this.oauthBase = options.oauthBase ?? DEFAULT_OAUTH
    this.timeoutMs = options.timeoutMs ?? 15_000
  }

  hasOauthApp(): boolean {
    return this.clientId !== '' && this.clientSecret !== ''
  }

  /** 浏览器授权页地址：用户点「登录 Gitee」后由面板打开，回调带 code 回来。 */
  authorizeUrl(redirectUri: string, state: string): string {
    if (!this.hasOauthApp()) {
      throw new GiteeError('OAUTH_NOT_CONFIGURED', '还没有配置 Gitee OAuth 应用（client_id / client_secret）')
    }
    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'projects user_info',
      state,
    })
    return `https://gitee.com/oauth/authorize?${params.toString()}`
  }

  /** 授权码换令牌（authorization_code 模式）。 */
  async exchangeCode(code: string, redirectUri: string): Promise<GiteeTokens> {
    if (!this.hasOauthApp()) {
      throw new GiteeError('OAUTH_NOT_CONFIGURED', '还没有配置 Gitee OAuth 应用（client_id / client_secret）')
    }
    if (code.trim() === '') throw new GiteeError('AUTH_FAILED', '授权码为空')
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: code.trim(),
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: redirectUri,
    })
    const raw = await this.requestJson('POST', this.oauthBase, {
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      safeError: '授权码无效或已过期，请重新登录',
    })
    const tokens = this.tokensFrom(raw, '')
    const login = await this.fetchLogin(tokens.accessToken)
    return { ...tokens, login }
  }

  /** OAuth2 密码模式：Gitee 是少数还支持账号密码换令牌的平台。 */
  async passwordLogin(username: string, password: string): Promise<GiteeTokens> {
    if (!this.hasOauthApp()) {
      throw new GiteeError('OAUTH_NOT_CONFIGURED', '还没有配置 Gitee OAuth 应用（client_id / client_secret）')
    }
    if (username.trim() === '' || password === '') throw new GiteeError('AUTH_FAILED', '账号或密码为空')
    const body = new URLSearchParams({
      grant_type: 'password',
      username: username.trim(),
      password,
      client_id: this.clientId,
      client_secret: this.clientSecret,
      scope: 'projects user_info',
    })
    const raw = await this.requestJson('POST', this.oauthBase, {
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      // OAuth 端点的错误体也可能带敏感信息，统一转成安全文案。
      safeError: '账号或密码不对，或应用没有密码模式权限',
    })
    const tokens = this.tokensFrom(raw, '')
    const login = await this.fetchLogin(tokens.accessToken)
    return { ...tokens, login }
  }

  /** 私人令牌登录：不需要 OAuth 应用，用户自己在 Gitee 设置里生成即可。 */
  async tokenLogin(token: string): Promise<GiteeTokens> {
    const value = token.trim()
    if (value === '') throw new GiteeError('AUTH_FAILED', '令牌为空')
    const login = await this.fetchLogin(value, true)
    // 私人令牌不会过期，也没有 refresh_token。
    return { accessToken: value, refreshToken: '', expiresAt: 0, login }
  }

  async refresh(tokens: GiteeTokens): Promise<GiteeTokens> {
    if (tokens.refreshToken.trim() === '') throw new GiteeError('TOKEN_EXPIRED', '没有 refresh_token，需要重新登录')
    if (!this.hasOauthApp()) throw new GiteeError('OAUTH_NOT_CONFIGURED', '还没有配置 Gitee OAuth 应用')
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: this.clientId,
      client_secret: this.clientSecret,
    })
    const raw = await this.requestJson('POST', this.oauthBase, {
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      safeError: '登录已失效，需要重新登录',
    })
    return { ...this.tokensFrom(raw, tokens.login), login: tokens.login }
  }

  /** 已存在则直接返回；不存在就建一个公开仓库（会合点只有密文，公开无妨）。 */
  async ensureRepo(tokens: GiteeTokens, name: string, isPrivate = false): Promise<GiteeRepo> {
    const repoName = name.trim()
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(repoName)) throw new GiteeError('BAD_RESPONSE', '仓库名不合法')
    const existing = await this.getRaw(tokens, `/repos/${encodeURIComponent(tokens.login)}/${encodeURIComponent(repoName)}`)
    let branch = ''
    if (existing !== null) {
      branch = typeof existing.default_branch === 'string' && existing.default_branch !== '' ? existing.default_branch : 'master'
    } else {
      const body = new URLSearchParams({
        access_token: tokens.accessToken,
        name: repoName,
        auto_init: 'true',
        description: 'DSH Remote 会合点（只存密文，地址不会以明文出现）',
      })
      const created = await this.requestJson('POST', `${this.apiBase}/user/repos`, {
        body,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      })
      branch = typeof created.default_branch === 'string' && created.default_branch !== '' ? created.default_branch : 'master'
    }
    // Gitee 建仓接口忽略 `private=false`（新仓按账号默认走私有），必须再 PATCH 一次
    // 才能把它变成公开；已有仓库也顺手对齐用户选择。
    if (existing === null || existing.private !== isPrivate) {
      const body = new URLSearchParams({
        access_token: tokens.accessToken,
        name: repoName,
        private: isPrivate ? 'true' : 'false',
      })
      await this.requestJson('PATCH', `${this.apiBase}/repos/${encodeURIComponent(tokens.login)}/${encodeURIComponent(repoName)}`, {
        body,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      })
    }
    return { owner: tokens.login, name: repoName, branch }
  }

  /** 写文件（存在则更新）。返回文件内容的 sha，便于排障与乐观并发。 */
  async writeFile(
    tokens: GiteeTokens,
    repo: GiteeRepo,
    filePath: string,
    content: string,
    message: string,
  ): Promise<{ sha: string }> {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
    const current = await this.getRaw(tokens, `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodedPath}?ref=${encodeURIComponent(repo.branch)}`)
    const body = new URLSearchParams({
      access_token: tokens.accessToken,
      content: Buffer.from(content, 'utf8').toString('base64'),
      message,
      branch: repo.branch,
    })
    const url = `${this.apiBase}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodedPath}`
    // Gitee 的 contents 接口：新建用 POST，更新用 PUT 且必须带 sha
    // （对不存在的文件发 PUT 会回 400「sha is missing」）。
    if (current !== null && typeof current.sha === 'string') {
      body.set('sha', current.sha)
      await this.requestJson('PUT', url, {
        body,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      })
    } else {
      await this.requestJson('POST', `${url}?branch=${encodeURIComponent(repo.branch)}`, {
        body,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      })
    }
    return { sha: typeof current?.sha === 'string' ? current.sha : '' }
  }

  rawUrl(repo: GiteeRepo, filePath: string): string {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
    return `https://gitee.com/${repo.owner}/${repo.name}/raw/${encodeURIComponent(repo.branch)}/${encodedPath}`
  }

  /** 用 access token 取当前用户登录名；OAuth 令牌走 query，私人令牌走 Authorization 头。 */
  private async fetchLogin(accessToken: string, useHeader = false): Promise<string> {
    const user = await this.requestJson(
      'GET',
      useHeader ? `${this.apiBase}/user` : `${this.apiBase}/user?access_token=${encodeURIComponent(accessToken)}`,
      useHeader
        ? { headers: { authorization: `token ${accessToken}` }, safeError: '令牌无效或没有 user_info 权限' }
        : {},
    )
    const login = typeof user.login === 'string' ? user.login : ''
    if (login === '') throw new GiteeError('BAD_RESPONSE', 'Gitee 没有返回用户名')
    return login
  }

  private tokensFrom(raw: RawJson, fallbackLogin: string): GiteeTokens {
    const accessToken = typeof raw.access_token === 'string' ? raw.access_token : ''
    if (accessToken === '') throw new GiteeError('BAD_RESPONSE', 'Gitee 没有返回 access_token')
    const refreshToken = typeof raw.refresh_token === 'string' ? raw.refresh_token : ''
    const expiresIn = typeof raw.expires_in === 'number' ? raw.expires_in : Number(raw.expires_in)
    const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 ? this.now() + expiresIn * 1000 : 0
    return { accessToken, refreshToken, expiresAt, login: fallbackLogin }
  }

  /** GET；404 返回 null（仓库/文件不存在是正常分支），其余非 2xx 抛错。 */
  private async getRaw(tokens: GiteeTokens, path: string): Promise<RawJson | null> {
    const separator = path.includes('?') ? '&' : '?'
    const url = `${this.apiBase}${path}${separator}access_token=${encodeURIComponent(tokens.accessToken)}`
    try {
      const response = await this.fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(this.timeoutMs) })
      if (response.status === 404) return null
      return await this.readJson(response)
    } catch (error) {
      if (error instanceof GiteeError) throw error
      throw new GiteeError('NETWORK', '连不上 Gitee，检查网络后重试')
    }
  }

  private async requestJson(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    url: string,
    init: { body?: URLSearchParams; headers?: Record<string, string>; safeError?: string },
  ): Promise<RawJson> {
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method,
        ...(init.headers === undefined ? {} : { headers: init.headers }),
        ...(init.body === undefined ? {} : { body: init.body.toString() }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch {
      throw new GiteeError('NETWORK', '连不上 Gitee，检查网络后重试')
    }
    if (response.status === 401) throw new GiteeError('AUTH_FAILED', init.safeError ?? 'Gitee 认证失败，需要重新登录', 401)
    if (response.status === 403) throw new GiteeError('FORBIDDEN', '当前账号没有执行该操作的权限', 403)
    if (response.status === 429) throw new GiteeError('RATE_LIMITED', 'Gitee 限流了，等一会儿再试', 429)
    if (response.status >= 500) throw new GiteeError('NETWORK', 'Gitee 暂时不可用，稍后重试', response.status)
    if (!response.ok) throw new GiteeError('BAD_RESPONSE', init.safeError ?? `Gitee 返回 ${response.status}`, response.status)
    return this.readJson(response)
  }

  private async readJson(response: Response): Promise<RawJson> {
    if (!response.ok) throw new GiteeError('BAD_RESPONSE', `Gitee 返回 ${response.status}`, response.status)
    try {
      const value = (await response.json()) as unknown
      if (value === null || typeof value !== 'object') throw new Error('not object')
      return value as RawJson
    } catch {
      throw new GiteeError('BAD_RESPONSE', 'Gitee 返回了不认识的内容')
    }
  }
}
