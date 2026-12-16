/**
 * GitHub 会合仓库客户端（issue IL3GWH）：私人令牌（PAT）模式，令牌不进日志/错误。
 *
 * 与 GiteeClient 只实现会合需要的那一小面（`RendezvousClient`）：令牌取登录名、
 * 建私有仓库、写/更新文件、raw 地址。差异点（对齐 GitHub REST）：
 * - 鉴权用 `Authorization: Bearer <token>`，body 是 JSON（Gitee 是 form）。
 * - contents 新建与更新**都是 PUT**（更新带 sha），不像 Gitee 的 POST/PUT 分家。
 * - 私有仓库的 `raw.githubusercontent.com` 不认令牌，rawUrl 只做展示用，
 *   手机端读取必须走 contents API（见 dsh-Chat 配套改动）。
 * - GitHub 没有 OAuth 密码模式，这里只做 tokenLogin。
 */
import { GiteeError, type GiteeRepo, type GiteeTokens, type RendezvousClient } from './gitee.ts'

const DEFAULT_API = 'https://api.github.com'
const JSON_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
}

interface RawJson {
  [key: string]: unknown
}

export interface GitHubClientOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  apiBase?: string
  timeoutMs?: number
}

export class GitHubClient implements RendezvousClient {
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly apiBase: string
  private readonly timeoutMs: number

  constructor(options: GitHubClientOptions = {}) {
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
    if (login === '') throw new GiteeError('BAD_RESPONSE', 'GitHub 没有返回用户名')
    // 私人令牌不过期，也没有 refresh_token。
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
      branch = typeof existing.default_branch === 'string' && existing.default_branch !== '' ? existing.default_branch : 'main'
      // 已有仓库对齐可见性（PATCH；GitHub 用 JSON body）。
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
      branch = typeof created.default_branch === 'string' && created.default_branch !== '' ? created.default_branch : 'main'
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
    let sha = ''
    try {
      const current = await this.requestJson('GET', `${url}?ref=${encodeURIComponent(repo.branch)}`, tokens.accessToken)
      if (typeof current.sha === 'string') sha = current.sha
    } catch (error) {
      if (!(error instanceof GiteeError && error.status === 404)) throw error
    }
    const body: Record<string, string> = {
      message,
      content: Buffer.from(content, 'utf8').toString('base64'),
      branch: repo.branch,
    }
    if (sha !== '') body.sha = sha
    await this.requestJson('PUT', url, tokens.accessToken, JSON.stringify(body))
    return { sha }
  }

  rawUrl(repo: GiteeRepo, filePath: string): string {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
    // 私有仓库此链接需登录 GitHub 才能打开，仅作展示；读取走 contents API。
    return `https://github.com/${repo.owner}/${repo.name}/blob/${encodeURIComponent(repo.branch)}/${encodedPath}`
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
      throw new GiteeError('NETWORK', '连不上 GitHub，检查网络后重试')
    }
    if (response.status === 401) throw new GiteeError('AUTH_FAILED', 'GitHub 令牌无效或权限不足', 401)
    if (response.status === 403) throw new GiteeError('FORBIDDEN', 'GitHub 令牌没有该操作的权限（建私有仓需 repo 权限）', 403)
    if (response.status === 404) throw new GiteeError('NOT_FOUND', 'GitHub 仓库或文件不存在', 404)
    if (response.status === 429) throw new GiteeError('RATE_LIMITED', 'GitHub 限流了，等一会儿再试', 429)
    if (response.status >= 500) throw new GiteeError('NETWORK', 'GitHub 暂时不可用，稍后重试', response.status)
    if (!response.ok) throw new GiteeError('BAD_RESPONSE', `GitHub 返回 ${response.status}`, response.status)
    try {
      const value = (await response.json()) as unknown
      if (value === null || typeof value !== 'object') throw new Error('not object')
      return value as RawJson
    } catch {
      throw new GiteeError('BAD_RESPONSE', 'GitHub 返回了不认识的内容')
    }
  }
}
