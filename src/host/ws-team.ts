/**
 * 智能体团队 / 子会话目录 WS 处理器（/ws/mobile）。
 *
 * 帧：`agent-team` / `subagents`（只读投影）、`subagent-history`（子会话历史分页，
 * 2026-11-28 补；帧版 `GET /chat/sessions/{leadSessionId}/subagents/{subagentId}/messages`）
 * 与 `team-mode-set`（团队动作会话级开关写帧，2026-12-18 补，能力位 `team-mode-v1`）。
 *
 * `agent-team` / `subagents`（移动端协议 v0.11.1）：
 * 两者都**只读会话投影基线**（内核 `sessionController.projections`），不直接调团队服务：
 * - `agent-team` 读 `values.agentTeam`（{enabled:boolean, members:[], tasks:[]}），
 *   回包除了 `data.agentTeam` 原对象，还在 `data.enabled` 带一份布尔化的开关值。
 * - `subagents` 读 `values.subagentCatalog`（数组）。
 *
 * projectionState 三态（与 PROTOCOL 一致）：
 * - `ready`：投影键存在且形状合法，随帧回传该键。
 * - `unavailable`：会话有序（kind='sequenced'）但该投影键为 null。
 * - `migration-required`：会话投影需要迁移（kind='migration-required'）。
 *
 * `team-mode-set` 是唯一的写帧：先按 `chat.isSessionAuthorized` 验证这台设备看得见
 * 该会话（远程句柄是 owner 身份，内核不做设备过滤），再以 owner peer 调内核
 * `agentTeams/setEnabled({agentId, enabled})`。`agentTeams` 在 kernel-call
 * 白名单拒绝列表里，只能走这条专用帧，绝不开通用调用面（PITFALLS「kernel-call
 * 白名单是唯一执法点」）。
 */
import type { Principal } from '../shared/contracts.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import { ApiError } from './errors.ts'
import type { HostRemoteHandle } from './ws-host-services.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'

/** 内核团队 Remote 的端点名；同时是能力位探测的判据。 */
export const AGENT_TEAMS_SET_ENABLED_ENDPOINT = 'agentTeams/setEnabled'

const TEAM_SERVICE = 'agentTeams'
const TEAM_METHOD = 'setEnabled'
const UNAVAILABLE = 'team-mode-set/unavailable'
const FAILED = 'team-mode-set/failed'
const UNAVAILABLE_MESSAGE = 'This Host has no usable agentTeams Remote (dsh-agent-team provides agentTeams/setEnabled).'
const FAILED_MESSAGE = 'The kernel agentTeams/setEnabled call failed.'
const SESSION_ID_MAX = 2048

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 团队/子会话投影处理器。 */
export class TeamHandler {
  constructor(
    private readonly chat: DshChatAdapter,
    private readonly sendFrame: SendFrame,
    /** 可选：内核远程句柄。缺席时 team-mode-set 回结构化 unavailable（不静默）。 */
    private readonly remote?: HostRemoteHandle,
    /**
     * 会话可见性判据（与 session-read / ds-bot 同一注入面）。缺省时回落到
     * `chat.isSessionAuthorized`，测试替身可以拦在这里断言「越权绝不触达内核」。
     */
    private readonly isSessionAuthorized?: (principal: Principal, sessionId: string) => Promise<boolean>,
  ) {}

  /** 处理团队相关客户端帧。返回 true 表示已处理。 */
  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (frame.type === 'team-mode-set') return await this.handleTeamModeSet(principal, frame)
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

      // enabled 是 2026-12-18 补的字段：内核投影本来就有，桥不再把它藏在
      // agentTeam 对象里 —— 顶层再带一份布尔值，老客户端忽略、新客户端直接读。
      // 非布尔按 false，绝不因为客户端版本/投影旧数据把整帧判成 BAD_PROJECTION。
      const teamEnabled = frame.type === 'agent-team' && isRecord(value) && typeof value.enabled === 'boolean'
      const agentTeam = frame.type === 'agent-team' && isRecord(value)
        ? { ...value, enabled: teamEnabled ? value.enabled : false }
        : value

      this.sendFrame({
        kind: frame.type,
        data: {
          sessionId,
          ...echo,
          projectionState: value === null ? 'unavailable' : 'ready',
          ...(typeof snapshot.asOfSeq === 'number' ? { asOfSeq: snapshot.asOfSeq } : {}),
          [projectionKey]: agentTeam,
          ...(frame.type === 'agent-team' ? { enabled: teamEnabled && isRecord(value) ? value.enabled : false } : {}),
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

  // ───────────────────────── team-mode-set ─────────────────────────

  /**
   * team-mode-set：`{sessionId, enabled, requestId?}` → 同名应答或 `error` 帧。
   *
   * 判序（安全面）：参数 → 会话可见性 → Remote 在场 → 内核调用。任何一步不通过都
   * 不触达内核；内核返回 `ok:false` 也只回桥自己的固定码，不透上游 message
   * （那里可能带宿主绝对路径，见 AGENTS.md §4）。owner peer 的内核不会做设备过滤，
   * 所以 `isSessionAuthorized` 这一道不能省。
   */
  private async handleTeamModeSet(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const requestId = typeof frame.requestId === 'string' && frame.requestId !== '' ? frame.requestId : undefined
    const echo = requestId === undefined ? {} : { requestId }
    const sessionId = typeof frame.sessionId === 'string' ? frame.sessionId.trim() : ''
    const fail = (code: string, message: string): void =>
      sendTeamError(this.sendFrame, code, message, sessionId, echo)

    if (sessionId === '') {
      fail('MISSING_PARAMS', 'team-mode-set needs sessionId.')
      return true
    }
    if (sessionId.length > SESSION_ID_MAX) {
      fail('INVALID_PARAMS', `sessionId must be at most ${SESSION_ID_MAX} characters.`)
      return true
    }
    if (typeof frame.enabled !== 'boolean') {
      // enabled 是必填布尔：字符串 "true" / 数字 1 都不接受，避免客户端把
      // 「关」传成 0 之类的隐式真值后出现「界面关了、实际没关」。
      fail('INVALID_PARAMS', 'team-mode-set needs enabled to be a boolean.')
      return true
    }

    const visible = this.isSessionAuthorized === undefined
      ? await this.chat.isSessionAuthorized(principal, sessionId)
      : await this.isSessionAuthorized(principal, sessionId)
    if (!visible) {
      // 不可见与不存在回同一个码，避免按 sessionId 枚举。
      sendTeamError(this.sendFrame, 'SESSION_FORBIDDEN', 'Session is not visible to this device.', sessionId, echo)
      return true
    }
    if (this.remote === undefined) {
      sendTeamError(this.sendFrame, UNAVAILABLE, UNAVAILABLE_MESSAGE, sessionId, echo)
      return true
    }

    try {
      const result = await this.remote.invoke(TEAM_SERVICE, TEAM_METHOD, { agentId: sessionId, enabled: frame.enabled })
      // RemoteResult 的 error 分支只回桥自己的码与固定文案：上游 message 可能带宿主绝对路径。
      if (!isRecord(result) || result.ok !== true) {
        sendTeamError(this.sendFrame, FAILED, FAILED_MESSAGE, sessionId, echo)
        return true
      }
      this.sendFrame({ kind: 'team-mode-set', data: { sessionId, enabled: frame.enabled, ...echo } })
    } catch {
      sendTeamError(this.sendFrame, FAILED, FAILED_MESSAGE, sessionId, echo)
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

  /** agentTeam 须为 {members:[], tasks:[]}；enabled 可选且非布尔按 false，不参与合法性判定。 */
  private shapeValid(key: string, value: unknown): boolean {
    if (key === 'subagentCatalog') return Array.isArray(value)
    if (!isRecord(value)) return false
    const record = value as { members?: unknown; tasks?: unknown }
    return Array.isArray(record.members) && Array.isArray(record.tasks)
  }
}

/**
 * `team-mode-v1` 的运行时探测。`available()` 是**无副作用**的判据，不调用内核方法。
 *
 * 为什么不像 `DsBotProbe` 那样调一个只读方法探活：`agentTeams` Remote 只暴露
 * `setEnabled` 一个方法，而且它是**写操作** —— 拿它当探针会真的改用户的团队开关。
 *
 * 判据见 {@link agentTeamsRemoteAvailable}：cordis 服务 `agentTeams` 在场 +
 * （老内核有 remotes 注册表时）那个端点真的在 Remote 目录里。每 15s 重读、不缓存：
 * 插件可能晚于桥 apply 注册，不能把启动期的缺席钉成永久 false。
 */
export class AgentTeamsProbe {
  private availableValue = false
  private inflight: Promise<boolean> | undefined
  private stopped = false

  constructor(
    /** 当次读到的可用性（桥传 {@link agentTeamsRemoteAvailable}，每次现读不缓存）。 */
    private readonly getAvailable: () => boolean,
    private readonly intervalMs = 15_000,
    private readonly onAvailability?: (available: boolean) => void,
  ) {}

  get available(): boolean {
    return this.availableValue
  }

  async refresh(): Promise<boolean> {
    if (this.inflight !== undefined) return await this.inflight
    const promise = (async () => {
      try {
        this.availableValue = this.getAvailable()
      } catch {
        this.availableValue = false
      }
      try {
        this.onAvailability?.(this.availableValue)
      } catch {
        // 回调失败不改变探测结论。
      }
      return this.availableValue
    })()
    this.inflight = promise
    try {
      return await promise
    } finally {
      this.inflight = undefined
    }
  }

  stop(): void {
    this.stopped = true
  }

  start(): () => void {
    this.stopped = false
    void this.refresh()
    const timer = setInterval(() => {
      if (!this.stopped) void this.refresh()
    }, this.intervalMs)
    timer.unref?.()
    return () => {
      clearInterval(timer)
      this.stop()
    }
  }
}

/**
 * 这台内核是否真的装了 `agentTeams` Remote（供 {@link AgentTeamsProbe} 现读）。
 *
 * 两层判据，缺一不可：
 * 1. cordis 服务 `agentTeams` 在场 —— `TeamService extends TypertRemoteService`，
 *    插件没装时 `reflect.get('agentTeams', false)` 就是 undefined。不能只看 typert
 *    目录：`agentTeams/setEnabled` 注册在 **`typert.remotes`**（Remote 面），不在
 *    `typert.local`（Host invocation 面），拿 local catalog 判会永远探不到。
 * 2. 内核提供 `typert.remotes.list()` 时，端点必须真在册（namespace/method 精确匹配），
 *    防止「服务名同名但不是这套 Remote」的部署误发位。极老内核没有 remotes 注册表时
 *    退回只看第 1 条 —— 那套内核上服务在场就是最好的证据。
 */
export function agentTeamsRemoteAvailable(
  reflect: { get?: (name: string, strict?: boolean) => unknown } | undefined,
): boolean {
  const service = reflect?.get?.('agentTeams', false)
  if (service === undefined || service === null) return false
  const typert = reflect?.get?.('typert', false) as
    | { remotes?: { list?: () => readonly { namespace?: unknown; method?: unknown }[] } }
    | undefined
  const list = typert?.remotes?.list
  if (typeof list !== 'function') return true
  try {
    return list.call(typert?.remotes).some(descriptor =>
      `${String(descriptor?.namespace)}/${String(descriptor?.method)}` === AGENT_TEAMS_SET_ENABLED_ENDPOINT,
    )
  } catch {
    return false
  }
}

/** 结构化错误帧的统一出口：不透上游 message（可能带宿主绝对路径）。 */
function sendTeamError(
  sendFrame: SendFrame,
  code: string,
  message: string,
  sessionId: string,
  echo: { requestId?: string },
): void {
  sendFrame({ kind: 'error', data: { code, message, requestType: 'team-mode-set', sessionId, ...echo } })
}
