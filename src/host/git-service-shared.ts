/** Git 域的共享入参助手（LOCAL-01）：避免服务与 PR 子模块各写一份 workspaceId 解析。 */
import { ApiError } from './errors.ts'
import type { GitFrameLike } from './git-service.ts'

export type SessionWorkspaceResolver = (sessionId: string) => Promise<string | undefined> | string | undefined

export function textOf(value: unknown, max = 4096): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return value.trim().slice(0, max)
}

export function requireWorkspaceId(frame: GitFrameLike, resolveSessionWorkspace?: SessionWorkspaceResolver): string {
  const id = textOf(frame.workspaceId, 300)
  if (id !== undefined) return id
  const sessionId = textOf(frame.sessionId, 300)
  if (sessionId !== undefined && resolveSessionWorkspace !== undefined) {
    const resolved = resolveSessionWorkspace(sessionId)
    if (typeof resolved === 'string' && resolved !== '') return resolved
    throw new ApiError(404, 'SESSION_NOT_FOUND', '这条会话不可见。')
  }
  throw new ApiError(400, 'BAD_REQUEST', '需要 workspaceId。')
}
