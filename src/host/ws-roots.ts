/**
 * 授权根清单与绝对路径解析帧（/ws/mobile）：`roots-list` / `root-resolve`。
 *
 * 3.0.x REST 退役：原 `GET /api/v1/roots` 与 `GET /api/v1/roots/resolve` 已从 REST
 * 面删除，这两帧是它们的唯一替代（新能力只进帧，见 AGENTS.md §1.1）。语义与 REST
 * 逐条对齐：
 *
 * - `roots-list {requestId?}` → `roots-list {roots: [{id,label,createdAt}]}`。
 *   **刻意不含授权根的绝对路径**（安全设计，与 REST 相同）。
 * - `root-resolve {path, requestId?}` → `root-resolved {rootId,path,kind,size,modifiedAt,contentType}`。
 *   `path` 必须是宿主绝对路径：空 → 400 `BODY_INVALID`，相对路径 → 400
 *   `PATH_NOT_ABSOLUTE`（相对路径按服务端 cwd 解析语义不确定，拒绝比猜安全），
 *   越界 → 404 `PATH_OUTSIDE_ROOTS`。复用 `matchAuthorizedRootResolved` +
 *   `inspectResolvedPath`，返回只有 rootId 与根内相对路径，**不回显绝对路径**。
 */
import path from 'node:path'
import type { Principal } from '../shared/contracts.ts'
import type { StoredRoot, WorkspaceDatabase } from './database.ts'
import { ApiError } from './errors.ts'
import { allowAllPathsFor, rootsForPrincipal, syntheticRootFor } from './all-paths.ts'
import { inspectResolvedPath, matchAuthorizedRootResolved } from './root-resolver.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'

/** 授权根帧处理器（roots-list / root-resolve）。 */
export class RootsHandler {
  constructor(
    private readonly database: WorkspaceDatabase,
    private readonly sendFrame: SendFrame,
  ) {}

  /** 处理授权根相关客户端帧。返回 true 表示已处理。 */
  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    switch (frame.type) {
      case 'roots-list':
        return await this.handleRootsList(principal)
      case 'root-resolve':
        return await this.handleRootResolve(principal, frame)
      default:
        return false
    }
  }

  /** roots-list：可见的已登记根清单（只含 id/label/createdAt，绝不带绝对路径）。 */
  private async handleRootsList(principal: Principal): Promise<boolean> {
    try {
      const roots = rootsForPrincipal(this.database, principal)
        .map(({ id, label, createdAt }) => ({ id, label, createdAt }))
      this.sendFrame({ kind: 'roots-list', data: { roots } })
    } catch (error) {
      this.reportError(error, 'Failed to list roots.', 'roots-list')
    }
    return true
  }

  /** root-resolve：宿主绝对路径 → 授权根 + 根内相对路径 + 元数据（不回显绝对路径）。 */
  private async handleRootResolve(principal: Principal, frame: ClientFrame): Promise<boolean> {
    try {
      const requested = typeof frame.path === 'string' ? frame.path.trim() : ''
      if (requested === '') {
        throw new ApiError(400, 'BODY_INVALID', 'path is required.')
      }
      if (!path.isAbsolute(requested)) {
        throw new ApiError(400, 'PATH_NOT_ABSOLUTE', 'path must be an absolute path.')
      }
      const roots = rootsForPrincipal(this.database, principal)
      const match = await matchAuthorizedRootResolved(path.resolve(requested), roots)
      if (match === undefined) {
        throw new ApiError(404, 'PATH_OUTSIDE_ROOTS', 'The path is not inside any registered root.')
      }
      const root = this.requireRoot(principal, match.rootId)
      this.sendFrame({ kind: 'root-resolved', data: await inspectResolvedPath(root, match.path) })
    } catch (error) {
      this.reportError(error, 'Failed to resolve path.', 'root-resolve')
    }
    return true
  }

  /** 与 REST 同一判据：已登记根，或「授权全部路径」下的合成根（3.0 起恒放行）。 */
  private requireRoot(principal: Principal, rootId: string): StoredRoot {
    const synthetic = syntheticRootFor(rootId)
    if (synthetic !== undefined) {
      if (!allowAllPathsFor(principal)) {
        throw new ApiError(403, 'ROOT_FORBIDDEN', 'The requested root is not available.')
      }
      return synthetic
    }
    const root = this.database.getRoot(rootId)
    if (root === undefined) throw new ApiError(404, 'ROOT_NOT_FOUND', 'The root does not exist.')
    return root
  }

  private reportError(error: unknown, fallbackMessage: string, requestType: string): void {
    if (error instanceof ApiError) {
      this.sendFrame({
        kind: 'error',
        data: { code: error.code, message: error.message, statusCode: error.status, requestType },
      })
    } else {
      this.sendFrame({ kind: 'error', data: { code: 'INTERNAL_ERROR', message: fallbackMessage, requestType } })
    }
  }
}
