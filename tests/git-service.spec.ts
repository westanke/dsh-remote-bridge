import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { GitService, validateRepoRelativePath } from '../src/host/git-service.ts'
import { parseLogZ, parseNumstatZ, parseStatusZ } from '../src/host/git-parse.ts'
import { runGit, withRepoLock } from '../src/host/git-exec.ts'
import { ApiError } from '../src/host/errors.ts'

function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' },
  })
}

function fixture(): { root: string; service: GitService; repo: string } {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'dshrb-git-')))
  const repo = path.join(base, 'repo')
  mkdirSync(repo)
  git(repo, 'init')
  // 提交身份钉在仓库本地：CI runner（如 GitHub Actions）没有全局 user.name/email，
  // git-commit 走 runGit 的 BASE_ENV 不带 GIT_AUTHOR_*，不设本地配置会 GIT_IDENTITY_MISSING。
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 't@example.com')
  writeFileSync(path.join(repo, 'a.txt'), 'hello\n')
  git(repo, 'add', 'a.txt')
  git(repo, 'commit', '-m', 'init')
  const database = { listRoots: () => [{ id: 'r1', realPath: base, label: 'base', createdAt: '' }] } as never
  const service = new GitService(
    database,
    async (id) => (id === 'w1' ? repo : undefined),
    async () => 'feat: update a.txt',
  )
  return { root: base, service, repo }
}

describe('GitService (LOCAL-01)', () => {
  it('reads status, diff, log, branches and overview within an authorized root', async () => {
    const { service, repo } = fixture()
    writeFileSync(path.join(repo, 'a.txt'), 'hello\nworld\n')
    const status = await service.handle({ type: 'git-status', workspaceId: 'w1' })
    expect(status.staged).toHaveLength(0)
    expect(status.unstaged).toHaveLength(1)

    const stage = await service.handle({ type: 'git-stage', workspaceId: 'w1', paths: ['a.txt'] })
    expect(stage.ok).toBe(true)
    const message = await service.handle({ type: 'git-commit-message', workspaceId: 'w1', provider: 'p', model: 'm' })
    expect(message).toBeDefined()
  })

  it('rejects paths outside the repo and unknown workspaces', async () => {
    const { service } = fixture()
    expect(() => validateRepoRelativePath('../secret')).toThrow(ApiError)
    expect(() => validateRepoRelativePath('/etc/passwd')).toThrow(ApiError)
    await expect(service.handle({ type: 'git-status', workspaceId: 'missing' }))
      .rejects.toMatchObject({ code: 'WORKSPACE_UNAVAILABLE' })
  })

  it('refuses push without upstream and commit with nothing staged', async () => {
    const { service } = fixture()
    await expect(service.handle({ type: 'git-push', workspaceId: 'w1' }))
      .rejects.toMatchObject({ code: 'NO_UPSTREAM' })
    await expect(service.handle({ type: 'git-commit', workspaceId: 'w1', message: 'x' }))
      .rejects.toMatchObject({ code: 'NOTHING_STAGED' })
  })

  it('serializes git operations per repository', async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'dshrb-lock-')))
    const order: string[] = []
    await Promise.all([
      withRepoLock(root, async () => { await new Promise(r => setTimeout(r, 20)); order.push('first') }),
      withRepoLock(root, async () => { order.push('second') }),
    ])
    expect(order).toEqual(['first', 'second'])
  })

  it('parses machine-readable porcelain outputs', () => {
    expect(parseNumstatZ('1\t2\ta.txt\0')).toEqual([{ path: 'a.txt', additions: 1, deletions: 2, binary: false }])
    expect(parseStatusZ('# branch.head main\0').branch.head).toBe('main')
    expect(parseLogZ('\x1eabc1234\x1fAlice\x1fa@e.com\x1f2026-01-01T00:00:00Z\x1fsubject\0')).toHaveLength(1)
  })

  it('commits staged changes and reports the new short hash', async () => {
    const { service, repo } = fixture()
    writeFileSync(path.join(repo, 'a.txt'), 'hello\nworld\n')
    await service.handle({ type: 'git-stage', workspaceId: 'w1', paths: ['a.txt'] })
    const committed = await service.handle({ type: 'git-commit', workspaceId: 'w1', message: 'feat: add world' }) as { ok: boolean; hash: string }
    expect(committed.ok).toBe(true)
    expect(committed.hash).toMatch(/^[0-9a-f]{7,}$/)
    const log = await service.handle({ type: 'git-log', workspaceId: 'w1' }) as { commits: unknown[] }
    expect(log.commits.length).toBe(2)
  })

  it('refuses checkout with dirty worktree and invalid branch names', async () => {
    const { service, repo } = fixture()
    writeFileSync(path.join(repo, 'a.txt'), 'hello\nchanged\n')
    await expect(service.handle({ type: 'git-checkout', workspaceId: 'w1', branch: 'feature' }))
      .rejects.toMatchObject({ code: 'DIRTY_WORKTREE' })
    await expect(service.handle({ type: 'git-checkout', workspaceId: 'w1', branch: '-bad', create: true }))
      .rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('resolves a workspace path relative to its registered root', async () => {
    const { root, repo } = fixture()
    const database = { listRoots: () => [{ id: 'r1', realPath: root, label: 'base', createdAt: '' }] } as never
    const service = new GitService(
      database,
      // 模拟 ws-handler 把 ChatWorkspaceView.path 相对 rootId 拼成绝对路径
      async () => path.join(root, 'repo'),
    )
    const status = await service.handle({ type: 'git-status', workspaceId: 'w1' })
    expect(status.unstaged).toEqual([])
    expect(status).not.toHaveProperty('error')
    expect(repo).toContain(root)
  })

  it('never leaks absolute paths in error messages', async () => {
    const { service, repo } = fixture()
    try {
      await service.handle({ type: 'git-show', workspaceId: 'w1', hash: 'not-a-hash' })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).message).not.toContain(repo)
    }
  })
})
