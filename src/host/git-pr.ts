/**
 * GitHub PR 层的封闭动词（LOCAL-01 扩展，LOCAL-08 单列）。
 *
 * 不接受调用方给的 URL / host / method / GraphQL —— 基址写死 `https://api.github.com`，
 * 只收 PR 号与两种合并方式（squash / merge），凭据沿用宿主环境的
 * `GITHUB_TOKEN` / `GH_TOKEN`，绝不在手机端输入或落盘。
 * 网络受限或 token 缺席时回结构化 `GH_AUTH` / `GH_UNAVAILABLE`，不回显环境变量与路径。
 */
import { ApiError } from './errors.ts'
import { runGit } from './git-exec.ts'
import type { GitFrameLike } from './git-service.ts'
import { requireWorkspaceId } from './git-service-shared.ts'

const GITHUB_API = 'https://api.github.com'
const GH_TIMEOUT_MS = 8000
const PR_STATES = new Set(['open', 'closed', 'merged', 'all'])
const MERGE_METHODS = new Set(['squash', 'merge'])

function fail(code: string, message: string): never {
  throw new ApiError(400, code, message)
}

interface RepoContext {
  readonly root: string
  readonly owner: string
  readonly repo: string
}

/** 从 origin 的 URL 解析出 owner/repo，只接受 github.com 的 HTTPS 或 SSH 形式。 */
export async function githubTargetOf(root: string): Promise<RepoContext | undefined> {
  const result = await runGit(root, ['remote', 'get-url', 'origin'])
  if (result.code !== 0) return undefined
  const url = result.stdout.trim()
  const https = /^https:\/\/github\.com\/([^/]+)\/([^/.]+)(?:\.git)?\/?$/i.exec(url)
  if (https !== null) return { root, owner: https[1] as string, repo: https[2] as string }
  const ssh = /^git@github\.com:([^/]+)\/([^/.]+)(?:\.git)?$/i.exec(url)
  if (ssh !== null) return { root, owner: ssh[1] as string, repo: ssh[2] as string }
  return undefined
}

function githubToken(): string {
  return (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim()
}

async function ghFetch(target: RepoContext, suffix: string, init: RequestInit = {}): Promise<unknown> {
  const token = githubToken()
  if (token === '') fail('GH_AUTH', '这台电脑没有配置 GitHub 令牌')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GH_TIMEOUT_MS)
  timer.unref?.()
  try {
    const response = await fetch(`${GITHUB_API}/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}${suffix}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'dsh-remote-bridge',
        ...(init.headers ?? {}),
      },
    })
    if (response.status === 404) fail('PR_NOT_FOUND', '找不到这条 PR')
    if (response.status === 401 || response.status === 403) fail('GH_AUTH', 'GitHub 令牌无权限')
    if (response.status === 429) fail('GH_RATE_LIMITED', 'GitHub 限流，稍后再试')
    if (!response.ok) fail('GH_UNAVAILABLE', 'GitHub 暂时不可用')
    return await response.json()
  } catch (error) {
    if (error instanceof ApiError) throw error
    fail('GH_UNAVAILABLE', '连不上 GitHub')
  } finally {
    clearTimeout(timer)
  }
}

function prNumberOf(frame: GitFrameLike): number {
  const raw = frame.pr
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isSafeInteger(num) || num <= 0) fail('BAD_REQUEST', '需要合法的 PR 号')
  return num
}

export class GitPrService {
  constructor(
    private readonly resolveTarget: (workspaceId: string) => Promise<RepoContext | undefined>,
  ) {}

  async handle(frame: GitFrameLike): Promise<Record<string, unknown>> {
    const workspaceId = requireWorkspaceId(frame)
    const target = await this.resolveTarget(workspaceId)
    if (target === undefined) fail('GH_NOT_GITHUB_REPO', '这个仓库不是 GitHub 仓库或没有配置 origin')
    const echo = typeof frame.requestId === 'string' && frame.requestId !== '' ? { requestId: frame.requestId } : {}
    switch (frame.type) {
      case 'git-prs': {
        const state = typeof frame.state === 'string' && PR_STATES.has(frame.state) ? frame.state : 'open'
        const items = await ghFetch(target, `/pulls?state=${state}&per_page=30`)
        return { ...(Array.isArray(items) ? { prs: items } : {}), ...echo }
      }
      case 'git-pr-checks': {
        const num = prNumberOf(frame)
        const data = await ghFetch(target, `/commits/${num}/check-runs?per_page=100`)
        return { ...(typeof data === 'object' && data !== null ? data : {}), ...echo }
      }
      case 'git-pr-ready': {
        const num = prNumberOf(frame)
        await ghFetch(target, `/pulls/${num}/requested_reviewers`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        return { ok: true, ...echo }
      }
      case 'git-pr-merge': {
        const num = prNumberOf(frame)
        const method = typeof frame.method === 'string' && MERGE_METHODS.has(frame.method) ? frame.method : fail('BAD_REQUEST', '合并方式只能是 squash 或 merge')
        await ghFetch(target, `/pulls/${num}/merge`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ merge_method: method }) })
        return { ok: true, ...echo }
      }
      case 'git-pr-comments': {
        const num = prNumberOf(frame)
        const data = await ghFetch(target, `/issues/${num}/comments?per_page=100`)
        return { ...(Array.isArray(data) ? { comments: data } : {}), ...echo }
      }
      default: fail('UNKNOWN_TYPE', '未知的 PR 动词')
    }
  }
}
