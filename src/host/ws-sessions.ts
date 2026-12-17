/**
 * 会话生命周期 WS 处理器（/ws/mobile）。
 *
 * 处理 session-create / session-cancel / session-archive / session-rename / session-pin /
 * session-unpin / fork / workspace-create，与移动端协议对齐：session-create
 * 提前创建空会话，cancel 只停当前回合，archive/rename 同步投影，pin/unpin 改注册表级
 * 置顶集合，fork 从历史某轮分叉，workspace-create 对已存在目录幂等创建工作区。
 */
import { resolve as resolvePath } from 'node:path'
import type { Principal } from '../shared/contracts.ts'
import { rootsForPrincipal } from './all-paths.ts'
import type { WorkspaceDatabase } from './database.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import { ApiError } from './errors.ts'
import { matchAuthorizedRootResolved } from './root-resolver.ts'
import type { ClientFrame, SessionWaitFrame, SendFrame } from './ws-protocol.ts'

/**
 * session-create 不带 rootId 时的缺省根（3.0 取消设备授权目录后取首个已登记根）。
 *
 * `database` 在真机上恒存在；可选只为测试替身。缺 database 时退回 principal.rootIds 的
 * 首项（旧行为），admin 主体的 `rootIds === 'all'` 没有具体根，回退空串。
 */
function defaultRootId(database: WorkspaceDatabase | undefined, principal: Principal): string {
  if (database !== undefined) return rootsForPrincipal(database, principal)[0]?.id ?? ''
  return principal.rootIds === 'all' ? '' : [...principal.rootIds][0] ?? ''
}

/** 会话生命周期处理器。 */
export class SessionHandler {
  constructor(
    private readonly chat: DshChatAdapter,
    private readonly sendFrame: SendFrame,
    private readonly database?: WorkspaceDatabase,
  ) {}

  /** 处理会话相关客户端帧。返回 true 表示已处理。 */
  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    switch (frame.type) {
      case 'session-create':
        return await this.handleSessionCreate(principal, frame)
      case 'session-cancel':
        return await this.handleSessionCancel(principal, frame)
      case 'session-archive':
        return await this.handleSessionArchive(principal, frame)
      case 'session-rename':
        return await this.handleSessionRename(principal, frame)
      case 'session-pin':
        return await this.handleSessionPin(principal, frame)
      case 'session-unpin':
        return await this.handleSessionUnpin(principal, frame)
      case 'session-wait':
        return await this.handleSessionWait(principal, frame as SessionWaitFrame)
      case 'fork':
        return await this.handleFork(principal, frame)
      case 'workspace-create':
        return await this.handleWorkspaceCreate(principal, frame)
      case 'workspace-update':
        return await this.handleWorkspaceUpdate(principal, frame)
      case 'workspace-delete':
        return await this.handleWorkspaceDelete(principal, frame)
      default:
        return false
    }
  }

  // ───────────────────────── session-create ─────────────────────────

  private async handleSessionCreate(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const rootId = typeof frame.rootId === 'string' ? frame.rootId : undefined
    const cwd = typeof frame.cwd === 'string' ? frame.cwd : undefined
    // 与 REST `POST /chat/sessions` 对齐的三个可选参数。此前这里写死 `reuseBlank: false`、
    // 也收不到 agentPreset，于是「走 WS 新建」和「走 REST 新建」是两个不同的结果 ——
    // App 侧因此只能让新建会话整体走 REST。既然帧上能带，就别让两条通道各说各话。
    const workspaceId = typeof frame.workspaceId === 'string' && frame.workspaceId !== '' ? frame.workspaceId : undefined
    const agentPreset = typeof frame.agentPreset === 'string' && frame.agentPreset !== '' ? frame.agentPreset : undefined
    const reuseBlank = typeof frame.reuseBlank === 'boolean' ? frame.reuseBlank : undefined

    // session-create 提前创建空会话，不立即发消息。
    // 两种寻址方式，语义与 REST 一致：
    // - 带 `workspaceId`：走 `createSessionInWorkspace`（客户端只认工作区，不知道根的相对路径）；
    // - 否则带 `rootId`+`cwd`：走 `createSession`，rootId 为空时取首个已登记根（3.0 取消
    //   设备授权目录后，所有配对设备等价，缺省根 = 列表里的第一个，仍是确定行为）。
    // 让客户端自己从工作区绝对路径反推「哪个根 + 相对路径」是不行的：Android 与宿主对
    // 符号链接/大小写/短名的规范化口径不同，一旦对不上就是静默「建到了别处」。
    try {
      const created = workspaceId !== undefined
        ? await this.chat.createSessionInWorkspace(principal, workspaceId, {
          ...(agentPreset === undefined ? {} : { agentPreset }),
          ...(reuseBlank === undefined ? {} : { reuseBlank }),
        })
        : await this.chat.createSession(principal, rootId ?? defaultRootId(this.database, principal), cwd ?? '', {
          ...(agentPreset === undefined ? {} : { agentPreset }),
          ...(reuseBlank === undefined ? {} : { reuseBlank }),
        })
      this.sendFrame({
        kind: 'session-created',
        data: {
          sessionId: created.id,
          ...(workspaceId === undefined ? { rootId } : { workspaceId }),
          // 内核可能把 agentPreset 落成别的值（例如预设被改写），照实回传，
          // 客户端不必再猜「我选的那个到底生效了没有」。
          ...(created.agentPreset === undefined ? {} : { agentPreset: created.agentPreset }),
        },
      })
    } catch (error) {
      this.reportError(error, 'Failed to create session.')
    }
    return true
  }

  private async handleSessionCancel(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    if (sessionId === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-cancel needs sessionId.' } })
      return true
    }
    try {
      await this.chat.cancel(principal, sessionId)
      this.sendFrame({ kind: 'session-cancelled', data: { sessionId } })
    } catch (error) {
      this.reportError(error, 'Failed to cancel session.')
    }
    return true
  }

  private async handleSessionArchive(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    if (sessionId === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-archive needs sessionId.' } })
      return true
    }
    try {
      await this.chat.archiveSession(principal, sessionId)
      this.sendFrame({ kind: 'session-archived', data: { sessionId } })
    } catch (error) {
      this.reportError(error, 'Failed to archive session.')
    }
    return true
  }

  private async handleSessionPin(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    if (sessionId === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-pin needs sessionId.' } })
      return true
    }
    try {
      const pinnedSessionIds = await this.chat.pinSession(principal, sessionId)
      this.sendFrame({ kind: 'session-pinned', data: { sessionId, pinnedSessionIds } })
    } catch (error) {
      this.reportError(error, 'Failed to pin session.')
    }
    return true
  }

  private async handleSessionUnpin(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    if (sessionId === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-unpin needs sessionId.' } })
      return true
    }
    try {
      const pinnedSessionIds = await this.chat.unpinSession(principal, sessionId)
      this.sendFrame({ kind: 'session-unpinned', data: { sessionId, pinnedSessionIds } })
    } catch (error) {
      this.reportError(error, 'Failed to unpin session.')
    }
    return true
  }

  private async handleSessionRename(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    const title = typeof frame.title === 'string' ? frame.title : undefined
    if (sessionId === undefined || title === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-rename needs sessionId and title.' } })
      return true
    }
    try {
      await this.chat.renameSession(principal, sessionId, title)
      this.sendFrame({ kind: 'session-renamed', data: { sessionId, title } })
    } catch (error) {
      this.reportError(error, 'Failed to rename session.')
    }
    return true
  }

  // ───────────────────────── session-wait ─────────────────────────

  /**
   * DSH 0.2.2 `session/wait`（P2-C）：阻塞等待会话静止 / 待输入 / 超时。
   * `timeoutMs` 缺省由适配层给 30 s（钳到 1..120_000）；回帧把内核结果原样
   * 放进 `data.wait`——`reason`/`state`(cursor,active,running,queue,pendingInput)/
   * `output`(records,truncated) 都不加工。
   */
  private async handleSessionWait(principal: Principal, frame: SessionWaitFrame): Promise<boolean> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    if (sessionId === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'session-wait needs sessionId.' } })
      return true
    }
    try {
      const wait = await this.chat.sessionWait(principal, sessionId, {
        timeoutMs: frame.timeoutMs,
        afterSeq: frame.afterSeq,
        maxMessages: frame.maxMessages,
      })
      this.sendFrame({ kind: 'session-waited', data: { sessionId, wait } })
    } catch (error) {
      this.reportError(error, 'Failed to wait for session.')
    }
    return true
  }

  // ───────────────────────── fork ─────────────────────────

  private async handleFork(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : undefined
    if (sessionId === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'fork needs sessionId.' } })
      return true
    }
    const atSeq = typeof frame.atSeq === 'number' && Number.isInteger(frame.atSeq) ? frame.atSeq : undefined
    try {
      const forkedSessionId = await this.chat.forkSession(principal, sessionId, atSeq)
      this.sendFrame({ kind: 'fork', data: { sessionId: forkedSessionId } })
    } catch (error) {
      this.reportError(error, 'Failed to fork session.')
    }
    return true
  }

  // ───────────────────────── workspace-create ─────────────────────────

  private async handleWorkspaceCreate(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const requestedPath = typeof frame.path === 'string' ? frame.path : undefined
    const rootIdHint = typeof frame.rootId === 'string' ? frame.rootId : undefined
    if (requestedPath === undefined || this.database === undefined) {
      this.sendFrame({ kind: 'error', data: { code: 'MISSING_PARAMS', message: 'workspace-create needs path.' } })
      return true
    }
    try {
      const roots = rootsForPrincipal(this.database, principal)
      let rootId: string
      let relative: string
      if (rootIdHint !== undefined) {
        // 3.0：客户端只持 rootId + 根内相对路径（与 directory-create 同模型）。
        // 按 id 选根，路径按根内相对处理，FileService 侧逐段 realpath 复核防逃逸。
        const selected = roots.find(item => item.id === rootIdHint)
        if (selected === undefined) throw new ApiError(404, 'ROOT_NOT_FOUND', 'No authorized root with that id.')
        rootId = selected.id
        relative = requestedPath.replace(/^\/+/, '')
      } else {
        // 向后兼容：老客户端传宿主绝对路径（双侧 realpath 归一后取最长匹配根）。
        const match = await matchAuthorizedRootResolved(resolvePath(requestedPath), roots)
        if (match === undefined) {
          throw new ApiError(403, 'PATH_OUTSIDE_ROOTS', 'The workspace path is outside the authorized roots.')
        }
        rootId = match.rootId
        relative = match.path
      }

      // 幂等：已归属同一目录时返回既有工作区，created:false。
      const existing = await this.chat.listWorkspaces(principal)
      const found = existing.find(workspace => workspace.rootId === rootId && workspace.path === relative)
      if (found !== undefined) {
        this.sendFrame({ kind: 'workspace-create', data: { workspace: found, created: false } })
        return true
      }

      const workspace = await this.chat.createWorkspace(principal, rootId, relative)
      this.sendFrame({ kind: 'workspace-create', data: { workspace, created: true } })
    } catch (error) {
      this.reportError(error, 'Failed to create workspace.')
    }
    return true
  }

  // ───────────────────────── workspace-update / workspace-delete ─────────────────────────

  /**
   * workspace-update：{workspaceId, name} → `workspace-updated {workspace}`。
   *
   * 与 REST `PATCH /chat/workspaces/{workspaceId}` 同源（都走 `chat.renameWorkspace`：
   * 工作区不可见 → 404 `WORKSPACE_NOT_FOUND`；名字去空白后为空 → 400
   * `WORKSPACE_TITLE_INVALID`；改名后落到授权根外 → 403 `WORKSPACE_OUTSIDE_ROOT`）。
   * 与 REST 一样先判 `chat.write`：写权限缺失不该等到业务分支深处才报。
   */
  private async handleWorkspaceUpdate(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('chat.write')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'workspace-update needs chat.write scope.')
    }
    const workspaceId = typeof frame.workspaceId === 'string' && frame.workspaceId !== '' ? frame.workspaceId : undefined
    const name = typeof frame.name === 'string' ? frame.name : undefined
    if (workspaceId === undefined || name === undefined) {
      throw new ApiError(400, 'MISSING_PARAMS', 'workspace-update needs workspaceId and name.')
    }
    const workspace = await this.chat.renameWorkspace(principal, workspaceId, name)
    this.sendFrame({ kind: 'workspace-updated', data: { workspace } })
    return true
  }

  /**
   * workspace-delete：{workspaceId} → `workspace-deleted {workspaceId}`。
   *
   * 与 REST `DELETE /chat/workspaces/{workspaceId}` 同源（`chat.deleteWorkspace`；
   * 只注销工作区，**不动**磁盘目录 —— 与 REST 完全一致，避免「删卡片连文件一起删」）。
   */
  private async handleWorkspaceDelete(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('chat.write')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'workspace-delete needs chat.write scope.')
    }
    const workspaceId = typeof frame.workspaceId === 'string' && frame.workspaceId !== '' ? frame.workspaceId : undefined
    if (workspaceId === undefined) {
      throw new ApiError(400, 'MISSING_PARAMS', 'workspace-delete needs workspaceId.')
    }
    await this.chat.deleteWorkspace(principal, workspaceId)
    this.sendFrame({ kind: 'workspace-deleted', data: { workspaceId } })
    return true
  }

  private reportError(error: unknown, fallbackMessage: string): void {
    if (error instanceof ApiError) {
      this.sendFrame({ kind: 'error', data: { code: error.code, message: error.message, statusCode: error.status } })
    } else {
      this.sendFrame({ kind: 'error', data: { code: 'INTERNAL_ERROR', message: fallbackMessage } })
    }
  }
}
