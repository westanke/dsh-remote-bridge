/**
 * 智能体团队 / 子会话目录 WS 处理器（/ws/mobile）。
 *
 * 帧：`agent-team` / `subagents`（只读投影）与 `subagent-history`（子会话历史分页，
 * 2026-11-28 补；帧版 `GET /chat/sessions/{leadSessionId}/subagents/{subagentId}/messages`）。
 *
 * 对齐 mobile-gateway v0.11.1 的 `agent-team` / `subagents`：
 * 两者都**只读会话投影基线**（内核 `sessionController.projections`），不直接调团队服务：
 * - `agent-team` 读 `values.agentTeam`（{members:[], tasks:[]}）。
 * - `subagents` 读 `values.subagentCatalog`（数组）。
 *
 * projectionState 三态（与 PROTOCOL 一致）：
 * - `ready`：投影键存在且形状合法，随帧回传该键。
 * - `unavailable`：会话有序（kind='sequenced'）但该投影键为 null。
 * - `migration-required`：会话投影需要迁移（kind='migration-required'）。
 *
 * 边界（WS 优先、REST 兜底）：纯只读投影；创建/给子会话发消息等写操作仍走
 * message 帧（带 parentSessionId），不在本处理器。
 */
import type { Principal } from '../shared/contracts.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import { ApiError } from './errors.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'

/** 团队/子会话投影处理器。 */
export class TeamHandler {
  constructor(
    private readonly chat: DshChatAdapter,
    private readonly sendFrame: SendFrame,
  ) {}

  /** 处理团队相关客户端帧。返回 true 表示已处理。 */
  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (frame.type === 'subagent-history') return await this.handleSubagentHistory(principal, frame)
    if (frame.type !== 'agent-team' && frame.type !== 'subagents') return false

    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId : ''
    const requestId = typeof frame.requestId === 'string' ? frame.requestId : undefined
    const echo = requestId === undefined ? {} : { requestId }

    if (sessionId === '') {
      this.sendFrame({
        kind: 'error',
        data: { code: 'MISSING_PARAMS', message: `${frame.type} needs sessionId.`, requestType: frame.type, ...echo },
      })
      return true
    }

    const projectionKey = frame.type === 'agent-team' ? 'agentTeam' : 'subagentCatalog'
    try {
      const snapshot = await this.chat.sessionProjections(principal, sessionId)
      const kind = snapshot.kind

      // 投影需要迁移：只回状态，不回数据。
      if (kind === 'migration-required') {
        this.sendFrame({ kind: frame.type, data: { sessionId, ...echo, projectionState: 'migration-required' } })
        return true
      }

      // 合法的有序投影必须带 values；kind 异常按内部畸形处理。
      if (kind !== 'sequenced' || snapshot.values === undefined || snapshot.values === null) {
        throw new ApiError(502, 'BAD_PROJECTION', 'invalid session projections')
      }

      const value = (snapshot.values as Record<string, unknown>)[projectionKey] ?? null
      if (value !== null && !this.shapeValid(projectionKey, value)) {
        throw new ApiError(502, 'BAD_PROJECTION', frame.type === 'agent-team' ? 'invalid team projection' : 'invalid subagent catalog')
      }

      this.sendFrame({
        kind: frame.type,
        data: {
          sessionId,
          ...echo,
          projectionState: value === null ? 'unavailable' : 'ready',
          ...(typeof snapshot.asOfSeq === 'number' ? { asOfSeq: snapshot.asOfSeq } : {}),
          [projectionKey]: value,
        },
      })
    } catch (error) {
      if (error instanceof ApiError) {
        this.sendFrame({ kind: 'error', data: { code: error.code, message: error.message, statusCode: error.status, requestType: frame.type, sessionId, ...echo } })
      } else {
        this.sendFrame({ kind: 'error', data: { code: 'INTERNAL_ERROR', message: 'Failed to read team projection.', requestType: frame.type, sessionId, ...echo } })
      }
    }
    return true
  }

  // ───────────────────────── subagent-history ─────────────────────────

  /**
   * subagent-history：{leadSessionId, subagentId, beforeSeq?, maxMessages?}
   * → `subagent-history {events, hasMore, …}`。
   *
   * 授权与成员关系判据**完全复用** REST 那条（`chat.subagentHistory`）：
   * ① 这台设备必须看得见 Lead（`requireSession` → 404 `SESSION_NOT_FOUND`）；
   * ② 子会话必须真属于该 Lead 的团队（投影 `subagentCatalog` / `agentTeam.members`），
   *    否则 404 `SUBAGENT_NOT_FOUND` —— 不能拿别的 Lead 的 subagentId 冒领。
   * 所以「越权读别人团队的历史」在帧上同样是 404，与 REST 一致。
   *
   * 页码参数语义与 REST 查询串一致：非负整数，非法回 400 `NUMBER_INVALID`。
   * 回帧把适配层的整份结果（events/hasMore + projections/bytes/truncated/
   * historyFormatVersion）原样带出，再补 leadSessionId/subagentId 便于多请求复用。
   */
  private async handleSubagentHistory(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('chat.read')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'subagent-history needs chat.read scope.')
    }
    const leadSessionId = typeof frame.leadSessionId === 'string' && frame.leadSessionId !== '' ? frame.leadSessionId : undefined
    const subagentId = typeof frame.subagentId === 'string' && frame.subagentId !== '' ? frame.subagentId : undefined
    if (leadSessionId === undefined || subagentId === undefined) {
      throw new ApiError(400, 'MISSING_PARAMS', 'subagent-history needs leadSessionId and subagentId.')
    }
    const beforeSeq = this.optionalNonNegativeInteger(frame.beforeSeq, 'beforeSeq')
    const maxMessages = this.optionalNonNegativeInteger(frame.maxMessages, 'maxMessages')
    const page = await this.chat.subagentHistory(principal, leadSessionId, subagentId, {
      ...(beforeSeq === undefined ? {} : { beforeSeq }),
      ...(maxMessages === undefined ? {} : { maxMessages }),
    })
    this.sendFrame({ kind: 'subagent-history', data: { leadSessionId, subagentId, ...page } })
    return true
  }

  /** 分页参数：缺省/空按「没给」；非安全整数或负数 → 400 `NUMBER_INVALID`（与 REST 同码）。 */
  private optionalNonNegativeInteger(value: unknown, field: string): number | undefined {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new ApiError(400, 'NUMBER_INVALID', `${field} must be a non-negative integer.`)
    }
    return value
  }

  /** agentTeam 须为 {members:[], tasks:[]}；subagentCatalog 须为数组。 */
  private shapeValid(key: string, value: unknown): boolean {
    if (key === 'subagentCatalog') return Array.isArray(value)
    if (typeof value !== 'object' || value === null) return false
    const record = value as { members?: unknown; tasks?: unknown }
    return Array.isArray(record.members) && Array.isArray(record.tasks)
  }
}
