/**
 * Git 机器可读输出的纯函数解析（LOCAL-01）。
 *
 * 只消费 NUL / `\x1f` / `\x1e` 分隔的 porcelain v2 / numstat / log 格式，
 * 不啃人可读输出（措辞随 git 版本漂移）。文件名可以含空格、冒号、中文，
 * 但不能含 NUL，因此按 NUL 切分是安全的。
 */

const NUL = '\0'
const UNIT = '\x1f'
const RECORD = '\x1e'

export interface GitNumstatEntry {
  readonly path: string
  readonly oldPath?: string
  readonly additions: number
  readonly deletions: number
  readonly binary: boolean
}

export interface GitBranchInfo {
  head: string | null
  oid: string | null
  upstream: string | null
  ahead: number
  behind: number
}

export interface GitStatusEntry {
  readonly path: string
  readonly oldPath?: string
  readonly x: string
  readonly y: string
  readonly untracked: boolean
  readonly conflicted: boolean
  readonly staged: boolean
  readonly unstaged: boolean
  readonly additions: number
  readonly deletions: number
  readonly binary: boolean
}

export interface GitStatusParsed {
  readonly entries: GitStatusEntry[]
  readonly branch: GitBranchInfo
  readonly staged: GitStatusEntry[]
  readonly unstaged: GitStatusEntry[]
  readonly untracked: GitStatusEntry[]
  readonly conflicted: GitStatusEntry[]
}

export interface GitCommitEntry {
  readonly hash: string
  readonly shortHash: string
  readonly author: string
  readonly email: string
  readonly date: string
  readonly subject: string
  readonly files: GitNumstatEntry[]
}

/** 解析 `git diff --numstat -z` 的输出。 */
export function parseNumstatZ(text: string): GitNumstatEntry[] {
  const tokens = String(text || '').split(NUL)
  const out: GitNumstatEntry[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = (tokens[index] ?? '').replace(/^\n+/, '')
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(token)
    if (match === null) continue
    const binary = match[1] === '-'
    let filePath = match[3] ?? ''
    let oldPath: string | undefined
    if (filePath === '') {
      oldPath = tokens[index + 1] || undefined
      filePath = tokens[index + 2] || ''
      index += 2
    }
    if (filePath === '') continue
    out.push({
      path: filePath,
      ...(oldPath === undefined ? {} : { oldPath }),
      additions: binary ? 0 : Number(match[1]),
      deletions: binary ? 0 : Number(match[2]),
      binary,
    })
  }
  return out
}

/** 解析 `git status --porcelain=v2 -z --branch --untracked-files=all`。 */
export function parseStatusZ(text: string): GitStatusParsed {
  const tokens = String(text || '').split(NUL)
  const entries: GitStatusEntry[] = []
  const branch: GitBranchInfo = { head: null, oid: null, upstream: null, ahead: 0, behind: 0 }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? ''
    if (token === '') continue
    const kind = token[0]
    if (kind === '#') {
      const [, key, ...rest] = token.split(' ')
      const value = rest.join(' ')
      if (key === 'branch.head') branch.head = value === '(detached)' ? null : value
      else if (key === 'branch.oid') branch.oid = value === '(initial)' ? null : value
      else if (key === 'branch.upstream') branch.upstream = value
      else if (key === 'branch.ab') {
        const match = /\+(-?\d+) -(-?\d+)/.exec(value)
        if (match !== null) {
          branch.ahead = Number(match[1])
          branch.behind = Number(match[2])
        }
      }
      continue
    }
    if (kind === '?') {
      entries.push({
        path: token.slice(2),
        x: '?',
        y: '?',
        untracked: true,
        conflicted: false,
        staged: false,
        unstaged: true,
        additions: 0,
        deletions: 0,
        binary: false,
      })
      continue
    }
    if (kind === 'u') {
      const fields = token.split(UNIT)
      const path = fields[2] ?? ''
      if (path === '') continue
      entries.push({
        path,
        x: 'u',
        y: 'u',
        untracked: false,
        conflicted: true,
        staged: true,
        unstaged: true,
        additions: 0,
        deletions: 0,
        binary: false,
      })
      continue
    }
    if (kind !== '1' && kind !== '2') continue
    // porcelain v2 的 1/2 行以空格分字段，最后一段是路径；
    // 重命名/复制（2）时路径段里再以 UNIT 分隔「新路径\x1f旧路径」。
    const parts = token.split(' ')
    const xy = parts[1] ?? '..'
    const x = xy[0] ?? '.'
    const y = xy[1] ?? '.'
    const sub = parts[2] ?? ''
    const pathField = parts.slice(8).join(' ') || parts[parts.length - 1] || ''
    const [newPath, oldPath] = pathField.split(UNIT)
    const entryPath = newPath ?? ''
    if (entryPath === '') continue
    const binary = sub.includes('B')
    const additions = binary ? 0 : Number.parseInt(sub.split('.')[0] ?? '0', 10) || 0
    const deletions = binary ? 0 : Number.parseInt((sub.split('.')[1] ?? '0').replace(/0$/, ''), 10) || 0
    entries.push({
      path: entryPath,
      ...(kind === '2' && oldPath ? { oldPath } : {}),
      x,
      y,
      untracked: false,
      conflicted: false,
      staged: x !== '.' && x !== '!',
      unstaged: y !== '.' && y !== '!',
      additions,
      deletions,
      binary,
    })
  }

  return {
    entries,
    branch,
    staged: entries.filter(e => e.staged),
    unstaged: entries.filter(e => e.unstaged && !e.untracked),
    untracked: entries.filter(e => e.untracked),
    conflicted: entries.filter(e => e.conflicted),
  }
}

/** 解析 `git log --numstat -z --format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s`。 */
export function parseLogZ(text: string): GitCommitEntry[] {
  const out: GitCommitEntry[] = []
  for (const chunk of String(text || '').split(RECORD)) {
    if (chunk === '') continue
    const pieces = chunk.split(NUL)
    const head = (pieces[0] ?? '').replace(/^\n+/, '').split(UNIT)
    const hash = head[0] ?? ''
    if (!/^[0-9a-f]{7,64}$/i.test(hash)) continue
    const numstat = parseNumstatZ(pieces.slice(1).join(NUL))
    out.push({
      hash,
      shortHash: hash.slice(0, 7),
      author: head[1] ?? '',
      email: head[2] ?? '',
      date: head[3] ?? '',
      subject: head[4] ?? '',
      files: numstat,
    })
  }
  return out
}

/** 截断 diff 文本到完整 hunk 边界，避免把半行喂给客户端。 */
export function cutDiff(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text) <= maxBytes) return { text, truncated: false }
  let sliced = text.slice(0, maxBytes)
  const boundary = sliced.lastIndexOf('\n@@')
  if (boundary > 0) sliced = sliced.slice(0, boundary + 1)
  return { text: sliced, truncated: true }
}
