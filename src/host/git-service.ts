/**
 * 移动端 Git 核心服务（LOCAL-01，能力位 `git-v1`）。
 *
 * 13 个封闭动词：repo / status / diff / log / show / branches / overview /
 * stage / unstage / commit / checkout / push / commit-message。
 * **不接受外部传入的 git 子命令、URL、host 或 force 开关** —— 全部参数先过白名单校验，
 * 再由 `git-exec.ts` 的固定参数数组发出去，不经过 shell。
 *
 * 授权边界：所有仓库根必须是 `database.listRoots()` 登记根之一（经 realpath 归一），
 * `..` / 绝对路径 / 符号链接逃逸一律拒绝；写操作按仓库串行、失败语义化，
 * 错误文案不回显宿主绝对路径。
 */
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import type { WorkspaceDatabase } from './database.ts'
import { ApiError } from './errors.ts'
import { runGit, withRepoLock } from './git-exec.ts'
import { cutDiff, parseLogZ, parseNumstatZ, parseStatusZ, type GitStatusParsed } from './git-parse.ts'
import { canonicalRoot } from './path-policy.ts'
import { requireWorkspaceId } from './git-service-shared.ts'

const MAX_DIFF_BYTES = 200 * 1024
const MAX_LOG_LIMIT = 200
const DEFAULT_LOG_LIMIT = 30
const MAX_COMMIT_MESSAGE_BYTES = 8000
const AI_DIFF_MAX_BYTES = 128 * 1024
const AI_TIMEOUT_MS = 30_000
const HASH_RE = /^[0-9a-f]{4,64}$/i
const BRANCH_RE = /^[A-Za-z0-9._/-]+$/

export interface GitFrameLike {
  readonly type: string
  readonly requestId?: unknown
  readonly workspaceId?: unknown
  readonly repo?: unknown
  readonly path?: unknown
  readonly staged?: unknown
  readonly commit?: unknown
  readonly hash?: unknown
  readonly limit?: unknown
  readonly skip?: unknown
  readonly fresh?: unknown
  readonly all?: unknown
  readonly paths?: unknown
  readonly message?: unknown
  readonly branch?: unknown
  readonly create?: unknown
  readonly provider?: unknown
  readonly model?: unknown
  readonly [key: string]: unknown
}

/** 会话 → 工作目录的解析回调（由处理器注入，避免本模块耦合 chat-adapter）。 */
export type WorkspaceCwdResolver = (workspaceId: string) => Promise<string | undefined>

/** 会话 id → 所属工作区 id 的解析回调（按会话可见性校验后再返回）。 */
export type SessionWorkspaceResolver = (sessionId: string) => Promise<string | undefined>

export interface GitLlmStreamer {
  (provider: string, model: string, prompt: string, signal: AbortSignal): Promise<string>
}

function fail(code: string, message: string): never {
  throw new ApiError(400, code, message)
}

function asText(value: unknown, max = 4096): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return value.trim().slice(0, max)
}

/** 校验仓库内相对路径：只认相对仓库根的正斜杠路径。 */
export function validateRepoRelativePath(raw: string): string {
  if (raw.length > 4096) fail('PATH_OUTSIDE', '需要仓库内的相对路径')
  if (path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw)) fail('PATH_OUTSIDE', '只接受相对仓库根的路径')
  const segments = raw.replace(/\\/g, '/').split('/')
  if (segments.some(s => s === '..' || s === '' || s === '.')) fail('PATH_OUTSIDE', '路径里不许出现 .. 或空段')
  return segments.join('/')
}

function classifyGitFailure(stderr: string, code: number): never {
  if (/nothing to commit|no changes added/i.test(stderr)) fail('NOTHING_STAGED', '没有可提交的暂存内容')
  if (/hook/i.test(stderr)) fail('HOOK_FAILED', '仓库的钩子拒绝了这次提交，回电脑上看一下')
  if (/Please tell me who you are|unable to auto-detect email|empty ident/i.test(stderr)) {
    fail('GIT_IDENTITY_MISSING', '这台电脑还没配置 git 用户名与邮箱')
  }
  if (/no upstream branch|has no upstream branch|set-upstream/i.test(stderr)) fail('NO_UPSTREAM', '这条分支还没有上游')
  if (/non-fast-forward|fetch first|\[rejected\]|\[remote rejected\]/i.test(stderr)) fail('NOT_FAST_FORWARD', '远端有新提交，先拉取或回电脑处理')
  if (/authentication failed|could not read username|could not read password|terminal prompts disabled/i.test(stderr)) {
    fail('GIT_AUTH_FAILED', 'git 远端认证失败，回电脑上检查凭据')
  }
  if (/does not appear to be a git repository|could not resolve host|unable to access|connection (refused|timed out)|network is unreachable|no such remote/i.test(stderr)) {
    fail('GIT_REMOTE_UNAVAILABLE', '连不上 git 远端')
  }
  fail('GIT_FAILED', `git 操作失败（退出码 ${code}）`)
}

export class GitService {
  constructor(
    private readonly database: WorkspaceDatabase,
    private readonly resolveCwd: WorkspaceCwdResolver,
    private readonly llmStream?: GitLlmStreamer,
  ) {}

  /** 供 GitPrService 复用同一份工作区解析。 */
  async resolveCwdForWorkspace(workspaceId: string): Promise<string | undefined> {
    return this.resolveCwd(workspaceId)
  }

  /** 解析并授权仓库根：只认已登记根，realpath 防符号链接逃逸。 */
  private async resolveRepo(workspaceId: string, requested?: string): Promise<string> {
    const cwd = await this.resolveCwd(workspaceId)
    if (cwd === undefined) fail('WORKSPACE_UNAVAILABLE', '取不到工作区清单，稍后再试')
    const roots = this.database.listRoots()
    const canonicalRoots = roots.map((root) => {
      try { return canonicalRootSync(root.realPath) } catch { return undefined }
    }).filter((value): value is string => value !== undefined)

    let candidate: string
    if (requested === undefined || requested === '') {
      candidate = cwd
    } else {
      if (!path.isAbsolute(requested)) fail('FORBIDDEN', '仓库根要用绝对路径')
      candidate = requested
    }
    let canonical: string
    try {
      canonical = canonicalRootSync(candidate)
    } catch {
      fail('NOT_A_REPO', '这个项目没有 Git 仓库')
    }
    if (!canonicalRoots.some(root => canonical === root || canonical.startsWith(root + path.sep))) {
      fail('FORBIDDEN', '这个工作区不在这台机器上')
    }
    if (!existsSync(path.join(canonical, '.git'))) fail('NOT_A_REPO', '这个项目没有 Git 仓库')
    return canonical
  }

  private async exec(root: string, args: readonly string[], options?: { timeoutMs?: number; maxBytes?: number }) {
    return withRepoLock(root, () => runGit(root, args, options))
  }

  private async strict(root: string, args: readonly string[]) {
    const result = await this.exec(root, args)
    if (result.error === 'GIT_UNAVAILABLE') fail('GIT_UNAVAILABLE', '这台电脑上没有可用的 git')
    if (result.error === 'TIMEOUT') fail('TIMEOUT', 'git 超时了，稍后再试')
    if (result.error === 'TOO_LARGE') fail('TOO_LARGE', 'git 输出太大了')
    if (result.code !== 0) classifyGitFailure(result.stderr, result.code)
    return result
  }

  private async statusOf(root: string): Promise<GitStatusParsed> {
    const result = await this.strict(root, [
      'status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all',
    ])
    return parseStatusZ(result.stdout)
  }

  async handle(frame: GitFrameLike, resolveSessionWorkspace?: SessionWorkspaceResolver): Promise<Record<string, unknown>> {
    const workspaceId = requireWorkspaceId(frame, resolveSessionWorkspace)
    const requestedRepo = asText(frame.repo, 4096)
    const root = await this.resolveRepo(workspaceId, requestedRepo)
    const echo = typeof frame.requestId === 'string' && frame.requestId !== '' ? { requestId: frame.requestId } : {}
    switch (frame.type) {
      case 'git-repo': return { ...await this.repoOf(root), ...echo }
      case 'git-status': return { ...await this.statusOf(root), ...echo }
      case 'git-diff': return { ...await this.diffOf(root, frame), ...echo }
      case 'git-log': return { ...await this.logOf(root, frame), ...echo }
      case 'git-show': return { ...await this.showOf(root, frame), ...echo }
      case 'git-branches': return { ...await this.branchesOf(root), ...echo }
      case 'git-overview': return { ...await this.overviewOf(root, frame), ...echo }
      case 'git-stage': return { ...await this.stage(root, frame), ...echo }
      case 'git-unstage': return { ...await this.unstage(root, frame), ...echo }
      case 'git-commit': return { ...await this.commit(root, frame), ...echo }
      case 'git-checkout': return { ...await this.checkout(root, frame), ...echo }
      case 'git-push': return { ...await this.push(root), ...echo }
      case 'git-commit-message': return { ...await this.commitMessage(root, frame), ...echo }
      default: fail('UNKNOWN_TYPE', '未知的 git 动词')
    }
  }

  private async repoOf(root: string) {
    const status = await this.statusOf(root)
    const remote = await this.exec(root, ['remote', 'get-url', 'origin'])
    return {
      isRepo: true,
      root,
      name: path.basename(root),
      branch: status.branch.head,
      detached: status.branch.head === null,
      head: status.branch.oid ? status.branch.oid.slice(0, 7) : null,
      upstream: status.branch.upstream,
      ahead: status.branch.upstream ? status.branch.ahead : null,
      behind: status.branch.upstream ? status.branch.behind : null,
      dirtyCount: status.entries.length,
      conflictedCount: status.conflicted.length,
      origin: remote.code === 0 ? remote.stdout.trim() : null,
    }
  }

  private async diffOf(root: string, frame: GitFrameLike) {
    const rel = frame.path === undefined ? undefined : validateRepoRelativePath(String(frame.path))
    const staged = frame.staged === true
    const commit = frame.commit === undefined ? undefined : String(frame.commit)
    if (commit !== undefined && !HASH_RE.test(commit)) fail('BAD_REQUEST', '提交号不合法')
    const args = ['diff', '--numstat', '-z']
    if (staged) args.push('--cached')
    if (commit !== undefined) args.push(`${commit}^`, commit)
    if (rel !== undefined) args.push('--', rel)
    const result = await this.strict(root, args)
    const patch = await this.exec(root, [
      'diff', ...(staged ? ['--cached'] : []), ...(commit !== undefined ? [`${commit}^`, commit] : []),
      ...(rel !== undefined ? ['--', rel] : []),
    ], { maxBytes: MAX_DIFF_BYTES * 2 })
    const cut = cutDiff(patch.stdout, MAX_DIFF_BYTES)
    return {
      files: parseNumstatZ(result.stdout),
      patch: cut.text,
      truncated: cut.truncated || patch.truncated,
    }
  }

  private async logOf(root: string, frame: GitFrameLike) {
    const limit = typeof frame.limit === 'number' ? Math.min(MAX_LOG_LIMIT, Math.max(1, Math.floor(frame.limit))) : DEFAULT_LOG_LIMIT
    const skip = typeof frame.skip === 'number' ? Math.min(10000, Math.max(0, Math.floor(frame.skip))) : 0
    const result = await this.strict(root, [
      'log', `-n${limit}`, `--skip=${skip}`, '--numstat', '-z',
      '--format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s',
    ])
    const commits = parseLogZ(result.stdout)
    return { commits, hasMore: commits.length === limit }
  }

  private async showOf(root: string, frame: GitFrameLike) {
    const hash = asText(frame.hash, 64)
    if (hash === undefined || !HASH_RE.test(hash)) fail('BAD_REQUEST', '提交号不合法')
    const result = await this.strict(root, ['show', '--numstat', '-z', '--format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s', hash])
    const commits = parseLogZ(result.stdout)
    return { commit: commits[0] ?? null }
  }

  private async branchesOf(root: string) {
    const result = await this.strict(root, ['branch', '-a', '--format=%(refname:short)%09%(HEAD)%09%(upstream:short)'])
    const branches = result.stdout.split('\n').filter(Boolean).map((line) => {
      const [name, head, upstream] = line.split('\t')
      return { name: name ?? '', current: head === '*', upstream: upstream || null }
    })
    return { branches }
  }

  private async overviewOf(root: string, frame: GitFrameLike) {
    const repo = await this.repoOf(root)
    const status = await this.statusOf(root)
    const log = await this.logOf(root, { ...frame, limit: 10, skip: 0 })
    return { repo, status, recentCommits: log.commits }
  }

  private async targetPaths(frame: GitFrameLike): Promise<string[]> {
    if (frame.all === true) return []
    const raw = frame.paths
    if (!Array.isArray(raw) || raw.length === 0) fail('BAD_REQUEST', '要说清楚暂存哪些文件，或者给 all')
    if (raw.length > 1000) fail('BAD_REQUEST', '一次最多处理 1000 个文件')
    return raw.map((entry) => validateRepoRelativePath(String(entry)))
  }

  private async stage(root: string, frame: GitFrameLike) {
    const paths = await this.targetPaths(frame)
    await this.strict(root, ['add', '--', ...paths])
    return { ok: true }
  }

  private async unstage(root: string, frame: GitFrameLike) {
    const paths = await this.targetPaths(frame)
    await this.strict(root, ['reset', 'HEAD', '--', ...paths])
    return { ok: true }
  }

  private async commit(root: string, frame: GitFrameLike) {
    const message = asText(frame.message, MAX_COMMIT_MESSAGE_BYTES)
    if (message === undefined) fail('EMPTY_MESSAGE', '先写一句提交信息')
    const status = await this.statusOf(root)
    if (status.conflicted.length > 0) fail('CONFLICT', '还有没解决的冲突，回电脑上处理')
    if (status.staged.length === 0) fail('NOTHING_STAGED', '没有已暂存的文件')
    const result = await this.strict(root, ['commit', '-m', message])
    const head = await this.exec(root, ['rev-parse', '--short', 'HEAD'])
    return { ok: true, hash: head.code === 0 ? head.stdout.trim() : undefined, summary: result.stdout.trim().split('\n')[0] ?? '' }
  }

  private async checkout(root: string, frame: GitFrameLike) {
    const branch = asText(frame.branch, 200)
    if (branch === undefined || !BRANCH_RE.test(branch) || branch.startsWith('-')) fail('BAD_REQUEST', '需要合法的分支名')
    const create = frame.create === true
    if (create) {
      const check = await this.exec(root, ['check-ref-format', '--branch', branch])
      if (check.code !== 0) fail('BAD_REQUEST', '分支名不合法')
    } else {
      const status = await this.statusOf(root)
      if (status.branch.head === null) fail('DETACHED', '现在不在任何分支上，回电脑上处理')
      if (status.staged.length > 0 || status.unstaged.length > 0 || status.untracked.length > 0 || status.conflicted.length > 0) {
        fail('DIRTY_WORKTREE', '工作区还有未提交改动，回电脑上处理')
      }
    }
    await this.strict(root, create ? ['checkout', '-b', branch] : ['checkout', branch])
    return { ok: true, branch }
  }

  private async push(root: string) {
    const status = await this.statusOf(root)
    if (status.branch.upstream === null) fail('NO_UPSTREAM', '这条分支还没有上游')
    const head = await this.exec(root, ['rev-parse', '--verify', 'HEAD'])
    if (head.code !== 0) fail('NO_UPSTREAM', '这个仓库还没有第一次提交')
    // 只推当前分支到上游，永不 force、不接受远端名与分支名参数。
    await this.strict(root, ['push'])
    return { ok: true }
  }

  private async commitMessage(root: string, frame: GitFrameLike) {
    const provider = asText(frame.provider, 200)
    const model = asText(frame.model, 200)
    if (provider === undefined || model === undefined) fail('BAD_REQUEST', '需要 provider 与 model')
    if (this.llmStream === undefined) fail('LLM_UNAVAILABLE', '这台电脑上的模型服务不可用')
    const status = await this.statusOf(root)
    if (status.conflicted.length > 0) fail('CONFLICT', '还有没解决的冲突')
    if (status.staged.length === 0) fail('NOTHING_TO_COMMIT', '工作区里没有可提交的改动，让 AI 写什么')
    const diff = await this.exec(root, ['diff', '--cached', '-z'], { maxBytes: AI_DIFF_MAX_BYTES })
    const prompt = `根据以下已暂存的 git diff，写一句简洁的中文提交信息（不超过 80 字，只输出提交信息本身）：\n\n${diff.stdout.slice(0, AI_DIFF_MAX_BYTES)}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
    timer.unref?.()
    let message: string
    try {
      message = (await this.llmStream(provider, model, prompt, controller.signal)).trim()
    } catch {
      fail('TIMEOUT', '这个模型 30 秒没有回话，换一个模型试试')
    } finally {
      clearTimeout(timer)
    }
    if (message === '') fail('LLM_FAILED', '模型没写出提交信息，换一个模型试试')
    return { message: message.slice(0, MAX_COMMIT_MESSAGE_BYTES) }
  }
}

function canonicalRootSync(input: string): string {
  return realpathSync(path.resolve(input))
}
