/**
 * 移动端 Git 域 WS 处理器（LOCAL-01，能力位 `git-v1`）。
 *
 * 13 个封闭动词全部走 `GitService`，只进 `/ws/mobile` 帧（§1.1），不新增 REST。
 * 权限与错误码：
 * - 设备 scope `files.read`（读动词）或 `files.write`（写动词）缺失 → `FORBIDDEN_SCOPE`；
 * - 路径越界 / 非仓库 / 冲突 / 无上游 / hook 失败 → 语义码，绝不回显绝对路径；
 * - 缺少内核工作区目录时回 `WORKSPACE_UNAVAILABLE`，不是 UNKNOWN_TYPE。
 */
import type { Principal } from '../shared/contracts.ts'
import { ApiError } from './errors.ts'
import { GitPrService } from './git-pr.ts'
import { GitService, type GitFrameLike } from './git-service.ts'
import { requestIdOf, type ClientFrame, type SendFrame, type ServerFrameKind } from './ws-protocol.ts'

const READ_TYPES = new Set([
  'git-repo', 'git-status', 'git-diff', 'git-log', 'git-show', 'git-branches', 'git-overview', 'git-commit-message',
])
const WRITE_TYPES = new Set([
  'git-stage', 'git-unstage', 'git-commit', 'git-checkout', 'git-push',
  'git-pr-ready', 'git-pr-merge',
])
const PR_TYPES = new Set(['git-prs', 'git-pr-checks', 'git-pr-ready', 'git-pr-merge', 'git-pr-comments'])
const GIT_TYPES = new Set([...READ_TYPES, ...WRITE_TYPES, ...PR_TYPES])

export class GitHandler {
  constructor(
    private readonly service: GitService,
    private readonly prService: GitPrService,
    private readonly send: SendFrame,
    private readonly resolveWorkspaceId: (sessionId: string) => Promise<string | undefined>,
  ) {}

  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!GIT_TYPES.has(frame.type)) return false
    const requestId = requestIdOf(frame)
    try {
      // 3.0.0 起所有配对设备等价（AGENTS.md §1、all-paths.ts 的口径）：
      // 授权边界是「已登记根 + 工作区归属」，不另立设备 scope 第二套模型。
      void principal
      // 若客户端只给了 sessionId（没有 workspaceId），先按会话可见性解析出 cwd，
      // 避免客户端自己拼工作区目录（那会把授权判定提前到不可信的一侧）。
      const data = PR_TYPES.has(frame.type)
        ? await this.prService.handle(frame as GitFrameLike)
        : await this.service.handle(frame as GitFrameLike, this.resolveWorkspaceId)
      this.send({ kind: frame.type as ServerFrameKind, data })
    } catch (error) {
      const api = error instanceof ApiError ? error : undefined
      const code = api?.code ?? 'INTERNAL_ERROR'
      const message = api?.message ?? 'Git request failed.'
      this.send({
        kind: 'error',
        data: {
          code,
          message,
          requestType: frame.type,
          ...(requestId === undefined ? {} : { requestId }),
        },
      })
    }
    return true
  }
}
