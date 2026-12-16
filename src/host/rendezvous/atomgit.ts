/**
 * AtomGit 会合仓库客户端（issue IL3GWH）：私人令牌（PAT）模式，令牌不进日志/错误。
 *
 * AtomGit OpenAPI v5 与 Gitee 同构（contents 语义、base64 文件），但：
 * - 鉴权用 `Authorization: Bearer <token>`，body 是 JSON（Gitee 是 form + access_token 字段）。
 * - contents 新建用 POST、更新用 PUT 带 sha（与 Gitee 一致）。
 * - host 用 `atomgit.com/api/v5`（与 scripts/release.sh 里已验证的 host 一致）。
 * - 没有密码/OAuth 登录模式，这里只做 tokenLogin。
 */
import { GiteeError, type GiteeRepo, type GiteeTokens, type RendezvousClient } from './gitee.ts'

const DEFAULT_API = 'https://atomgit.com/api/v5'
const JSON_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json',
}

interface RawJson {
  [key: string]: unknown
}

export interface AtomGitClientOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  apiBase?: string
  timeoutMs?: number
}

export class AtomGitClient implements RendezvousClient {
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly apiBase: string
  private readonly timeoutMs: number

  constructor(options: AtomGitClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? Date.now
    this.apiBase = (options.apiBase ?? DEFAULT_API).replace(/\/+$/, '')
    this.timeoutMs = options.timeoutMs ?? 15_000
  }

  async tokenLogin(token: string): Promise<GiteeTokens> {
    const value = token.trim()
    if (value === '') throw new GiteeError('AUTH_FAILED', '令牌为空')
    const user = await this.requestJson('GET', `${this.apiBase}/user`, value)
    const login = typeof user.login === 'string' ? user.login : ''
    if (login === '') throw new GiteeError('BAD_RESPONSE', 'AtomGit 没有返回用户名')
    return { accessToken: value, refreshToken: '', expiresAt: 0, login }
  }

  async ensureRepo(tokens: GiteeTokens, name: string, isPrivate = false): Promise<GiteeRepo> {
    const repoName = name.trim()
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(repoName)) throw new GiteeError('BAD_RESPONSE', '仓库名不合法')
    const path = `/repos/${encodeURIComponent(tokens.login)}/${encodeURIComponent(repoName)}`
    let existing: RawJson | null
    try {
      existing = await this.requestJson('GET', `${this.apiBase}${path}`, tokens.accessToken)
    } catch (error) {
      if (error instanceof GiteeError && error.status === 404) existing = null
      else throw error
    }
    let branch = ''
    if (existing !== null) {
      branch = typeof existing.default_branch === 'string' && existing.default_branch !== '' ? existing.default_branch : 'master'
      if (typeof existing.private === 'boolean' && existing.private !== isPrivate) {
        await this.requestJson('PATCH', `${this.apiBase}${path}`, tokens.accessToken, JSON.stringify({ private: isPrivate }))
      }
    } else {
      const created = await this.requestJson('POST', `${this.apiBase}/user/repos`, tokens.accessToken, JSON.stringify({
        name: repoName,
        private: isPrivate,
        auto_init: true,
        description: 'DSH Remote 会合点（地址密文）',
      }))
      branch = typeof created.default_branch === 'string' && created.default_branch !== '' ? created.default_branch : 'master'
    }
    return { owner: tokens.login, name: repoName, branch }
  }

  async writeFile(
    tokens: GiteeTokens,
    repo: GiteeRepo,
    filePath: string,
    content: string,
    message: string,
  ): Promise<{ sha: string }> {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
    const url = `${this.apiBase}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodedPath}`
    let current: RawJson | null
    try {
      current = await this.requestJson('GET', `${url}?ref=${encodeURIComponent(repo.branch)}`, tokens.accessToken)
    } catch (error) {
      if (error instanceof GiteeError && error.status === 404) current = null
      else throw error
    }
    const body: Record<string, string> = {
      content: Buffer.from(content, 'utf8').toString('base64'),
      message,
      branch: repo.branch,
    }
    if (current !== null && typeof current.sha === 'string') body.sha = current.sha
    // AtomGit contents：新建 POST、更新 PUT 带 sha（与 Gitee v5 一致）。
    const method = current !== null && typeof current.sha === 'string' ? 'PUT' : 'POST'
    const target = method === 'POST' ? `${url}?branch=${encodeURIComponent(repo.branch)}` : url
    await this.requestJson(method, target, tokens.accessToken, JSON.stringify(body))
    return { sha: current !== null && typeof current.sha === 'string' ? current.sha : '' }
  }

  rawUrl(repo: GiteeRepo, filePath: string): string {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
    // 与 dsh-Chat 端 RendezvousPlatform.atomgit.rawUrl 同 host（仓库页面）。
    return `https://atomgit.com/${repo.owner}/${repo.name}/blob/${encodeURIComponent(repo.branch)}/${encodedPath}`
  }

  private async requestJson(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    url: string,
    token: string,
    body?: string,
  ): Promise<RawJson> {
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: { ...JSON_HEADERS, authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch {
      throw new GiteeError('NETWORK', '连不上 AtomGit，检查网络后重试')
    }
    if (response.status === 401) throw new GiteeError('AUTH_FAILED', 'AtomGit 令牌无效或权限不足', 401)
    if (response.status === 403) throw new GiteeError('FORBIDDEN', 'AtomGit 令牌没有该操作的权限', 403)
    if (response.status === 404) throw new GiteeError('NOT_FOUND', 'AtomGit 仓库或文件不存在', 404)
    if (response.status === 429) throw new GiteeError('RATE_LIMITED', 'AtomGit 限流了，等一会儿再试', 429)
    if (response.status >= 500) throw new GiteeError('NETWORK', 'AtomGit 暂时不可用，稍后重试', response.status)
    if (!response.ok) throw new GiteeError('BAD_RESPONSE', `AtomGit 返回 ${response.status}`, response.status)
    try {
      const value = (await response.json()) as unknown
      if (value === null || typeof value !== 'object') throw new Error('not object')
      return value as RawJson
    } catch {
      throw new GiteeError('BAD_RESPONSE', 'AtomGit 返回了不认识的内容')
    }
  }
}
