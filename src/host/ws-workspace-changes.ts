/**
 * 工作区变更投影 WS 处理器（/ws/mobile，issue IKZX7G）。
 *
 * 实现 workspace-changes-v1 的两个拉取帧：
 * - `workspace-changes-summary`：按 (sessionId, seq) 取会话轮次改动摘要；
 * - `workspace-changes-diff`：按摘要内的文件下标取单文件行级差异。
 *
 * 数据源是内核可选服务 `workspaceChanges`（dsh-remote-bridge-changes 插件，
 * 随内核版本提供，不在 cordis.patch.yml 的 inject 里——可选服务纪律，
 * 经 `ctx.reflect.get('workspaceChanges', false)` 运行时读取）。处理器始终
 * 挂载，服务缺席时回 `workspace-changes-unavailable`，而不是 UNKNOWN_TYPE。
 *
 * 与网关的差异（有意保留）：错误帧沿用桥的 `{kind:'error'}` 外壳，错误码按
 * 网关契约取小写 kebab（本帧族的对外契约），会话授权失败沿用桥的
 * SESSION_NOT_FOUND（不泄露会话存在性）；scope 校验沿用桥的 FORBIDDEN_SCOPE。
 *
 * 推送面零代码：内核完成顶层轮次时经 `session.append('workspace/changes')`
 * 发事件，MobileEventBridge 直接转发，客户端凭事件的 (turn) 坐标再拉摘要。
 */
import type { Principal } from '../shared/contracts.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import { ApiError } from './errors.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'

const WORKSPACE_CHANGES_TYPES = new Set(['workspace-changes-summary', 'workspace-changes-diff'])

const SUMMARY_UNAVAILABLE = 'workspace-changes-unavailable'
const SUMMARY_MISSING = 'workspace-changes-missing'
const SUMMARY_FAILED = 'workspace-changes-failed'
const SUMMARY_TOO_LARGE = 'workspace-changes-response-too-large'

/** summary 应答的体积预算（与网关契约一致）。 */
const SUMMARY_RESPONSE_MAX_BYTES = 1 << 20
/** diff 应答的体积预算（与网关契约一致）。 */
const DIFF_RESPONSE_MAX_BYTES = 4 << 20
/** diff 查询超时。 */
const DIFF_QUERY_TIMEOUT_MS = 30_000

/** 单个被改动文件。字段与网关契约一致（binary/oversized 的 0/0 不代表未改动）。 */
export interface WorkspaceChangedFile {
  path: string
  display: string
  added: number
  deleted: number
  binary?: boolean
  oversized?: boolean
}

/** 内核摘要结构（字段与 dsh-remote-bridge-changes 一致）。 */
export interface WorkspaceChangesSummary {
  turn: number
  cwd: string
  files: WorkspaceChangedFile[]
  total: number
  added: number
  deleted: number
  snapshot?: string
}

/** 统一差异块：每行保留 `+` / `-` / 空格 前缀。 */
export interface WorkspaceDiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

/** 单文件差异：text 带行级 hunks，binary/oversized 无比较内容。 */
export type WorkspaceFileDiff =
  | {
      kind: 'text'
      path: string
      display: string
      before: string
      after: string
      hunks: WorkspaceDiffHunk[]
      /** 行比较超时降级为整文件替换时为 true。 */
      coarse: boolean
    }
  | { kind: 'binary'; path: string; display: string }
  | { kind: 'oversized'; path: string; display: string }

/** 内核 `workspaceChanges` 服务的最小结构面（只声明用到的两个方法）。 */
export interface WorkspaceChangesService {
  summary(sessionId: string, seq: number): WorkspaceChangesSummary | undefined
  diff(sessionId: string, seq: number, index: number, signal: AbortSignal): Promise<WorkspaceFileDiff | undefined>
}

/** 拉取帧的处理器；每条连接一个实例（与 JobsHandler / ScheduleHandler 同形）。 */
export class WorkspaceChangesHandler {
  constructor(
    private readonly chat: DshChatAdapter,
    private readonly workspaceChanges: WorkspaceChangesService | undefined,
    private readonly send: SendFrame,
  ) {}

  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!WORKSPACE_CHANGES_TYPES.has(frame.type)) return false
    try {
      const requestId = requiredRequestId(frame.requestId)
      const sessionId = requiredSessionId(frame.sessionId)
      const seq = requiredSeq(frame.seq)
      requireScope(principal, 'chat.read', frame.type)
      const changes = this.requireChanges()
      await this.requireSession(principal, sessionId)

      if (frame.type === 'workspace-changes-summary') {
        const summary = changes.summary(sessionId, seq)
        if (summary === undefined) throw new ApiError(404, SUMMARY_MISSING, 'No workspace changes summary for this session and sequence.')
        const data = {
          requestId,
          sessionId,
          seq,
          summary: {
            turn: summary.turn,
            total: summary.total,
            added: summary.added,
            deleted: summary.deleted,
            // 协议明示不返回 cwd 与快照 ID；files 保留原始数组下标供 diff 定位。
            files: summary.files.map(file => ({
              path: file.path,
              display: file.display,
              added: file.added,
              deleted: file.deleted,
              ...(file.binary === undefined ? {} : { binary: file.binary }),
              ...(file.oversized === undefined ? {} : { oversized: file.oversized }),
            })),
          },
        }
        requireResponseBudget(JSON.stringify(data), SUMMARY_RESPONSE_MAX_BYTES, SUMMARY_TOO_LARGE)
        this.send({ kind: 'workspace-changes-summary', data })
        return true
      }

      // workspace-changes-diff
      const index = requiredIndex(frame.index)
      const diff = await changes.diff(sessionId, seq, index, AbortSignal.timeout(DIFF_QUERY_TIMEOUT_MS))
      if (diff === undefined) throw new ApiError(404, SUMMARY_MISSING, 'No workspace change diff for this session, sequence and file index.')
      const data = { requestId, sessionId, seq, index, diff }
      requireResponseBudget(JSON.stringify(data), DIFF_RESPONSE_MAX_BYTES, SUMMARY_TOO_LARGE)
      this.send({ kind: 'workspace-changes-diff', data })
      return true
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError(500, SUMMARY_FAILED, 'Workspace changes query failed.')
    }
  }

  private requireChanges(): WorkspaceChangesService {
    if (this.workspaceChanges === undefined) {
      throw new ApiError(404, SUMMARY_UNAVAILABLE, 'Workspace changes are not available in this build.')
    }
    return this.workspaceChanges
  }

  private async requireSession(principal: Principal, sessionId: string): Promise<void> {
    if (!(await this.chat.isSessionAuthorized(principal, sessionId))) {
      throw new ApiError(404, 'SESSION_NOT_FOUND', 'The session is not visible to this device.')
    }
  }
}

function requireScope(principal: Principal, scope: 'chat.read' | 'chat.write', type: string): void {
  if (!principal.scopes.has(scope)) {
    throw new ApiError(403, 'FORBIDDEN_SCOPE', `${type} needs ${scope} scope.`)
  }
}

function requiredRequestId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
    throw new ApiError(400, 'bad-request', 'requestId must be a non-empty string of at most 128 characters.')
  }
  return value
}

function requiredSessionId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) {
    throw new ApiError(400, 'bad-request', 'sessionId must be a non-empty string of at most 2048 characters.')
  }
  return value
}

function requiredSeq(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ApiError(400, 'bad-request', 'seq must be a non-negative safe integer.')
  }
  return value
}

function requiredIndex(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ApiError(400, 'bad-request', 'index must be a non-negative integer.')
  }
  return value
}

function requireResponseBudget(payload: string, maxBytes: number, code: string): void {
  if (payload.length > maxBytes) {
    throw new ApiError(413, code, `Workspace changes response exceeds the ${maxBytes} byte budget.`)
  }
}
