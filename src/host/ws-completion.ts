/**
 * 补齐矩阵 ②–⑦ 的 WS 处理器（LOCAL-02..07）。
 *
 * 分两类实现，避免每条帧各起一个文件：
 * 1. **走既有白名单**（`KernelCallService`）：⑥ 子代理续话/打断、@ 引用发现，
 *    ⑤ 操作卡应答，⑧ 取消归档。全部由 `kernel-allowlist.ts` 唯一执法，
 *    `session` 维由桥侧 guard 判可见性。
 * 2. **桥侧只读投影 / 显式降级**：② 候选线路数据化（`relay-routes`）、③ 中继控制与诊断、
 *    ④ 会话过程详情、⑤ 技能目录、⑦ 渠道与账号只读。没有内核服务或没有写路径的帧回结构化
 *    `NOT_IMPLEMENTED`（与 `ws-models.ts` 同口径），客户端能区分「桥不支持」与「帧拼错」。
 *
 * 安全纪律：所有帧沿用桥的 principal 与根授权；不新增 REST；不回显绝对路径与凭据值；
 * 手机侧不获得任意文件写入或 shell。
 */
import { randomUUID } from 'node:crypto'
import type { Principal } from '../shared/contracts.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import type { KernelCallService } from './bridge/kernel-call.ts'
import { ApiError } from './errors.ts'
import { requestIdOf, type ClientFrame, type SendFrame, type ServerFrameKind } from './ws-protocol.ts'

const KERNEL_FRAMES: Readonly<Record<string, string>> = {
  'subagent-prompt': 'subagents/prompt',
  'subagent-interrupt': 'subagents/interruptByUser',
  'references': 'fileReferences/list',
  'action-card-act': 'actionCards/act',
  'skill-content': 'agentPresets/read',
  'session-unarchive': 'workspace/unarchiveSession',
}

const OTHER_TYPES = new Set([
  'relay-routes', 'relay-config', 'relay-diagnostics', 'relay-enabled',
  'relay-reconnect', 'relay-check-port', 'relay-probe',
  'session-step', 'session-changes', 'turn-steps', 'stop-summary',
  'run-timeline', 'answer-sources',
  'skills', 'skill-create', 'skill-save', 'skill-delete', 'skill-trash', 'skill-trash-restore',
  'channels', 'channel-discover', 'channel-save', 'channel-delete',
  'deepseek-account', 'credentials-describe',
])

const ALL_TYPES = new Set([...Object.keys(KERNEL_FRAMES), ...OTHER_TYPES])

function textOf(value: unknown, max = 4096): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : undefined
}

function echoOf(frame: ClientFrame): { requestId?: string } {
  const requestId = requestIdOf(frame)
  return requestId === undefined ? {} : { requestId }
}

/** 当前已登记的根与监听候选地址（② 端口自动迁移后按实际端口上报）。 */
export type RouteCandidate = { url: string; name: string; transport: string }

export interface CompletionHandlerOptions {
  readonly kernelCall: KernelCallService | undefined
  readonly chat: DshChatAdapter
  readonly routesOf: () => readonly RouteCandidate[]
}

export class CompletionHandler {
  constructor(
    private readonly options: CompletionHandlerOptions,
    private readonly send: SendFrame,
  ) {}

  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!ALL_TYPES.has(frame.type)) return false
    const requestId = requestIdOf(frame)
    try {
      const data = await this.dispatch(principal, frame)
      this.send({ kind: frame.type as ServerFrameKind, data: { ...data, ...echoOf(frame) } })
    } catch (error) {
      const api = error instanceof ApiError ? error : undefined
      this.send({
        kind: 'error',
        data: {
          code: api?.code ?? 'INTERNAL_ERROR',
          message: api?.message ?? 'Request could not be completed.',
          requestType: frame.type,
          ...(requestId === undefined ? {} : { requestId }),
        },
      })
    }
    return true
  }

  private async dispatch(principal: Principal, frame: ClientFrame): Promise<Record<string, unknown>> {
    const endpoint = KERNEL_FRAMES[frame.type]
    if (endpoint !== undefined) {
      const service = this.options.kernelCall
      if (service === undefined) throw new ApiError(503, 'NOT_IMPLEMENTED', 'Kernel call plane is not available.')
      const callId = `frame:${frame.type}:${requestIdOf(frame) ?? randomUUID()}`
      const args = kernelArgsOf(frame, endpoint)
      const result = await service.invoke(principal, { callId, endpoint, args })
      if (!result.ok) throw new ApiError(400, result.error.code, result.error.message)
      return typeof result.value === 'object' && result.value !== null && !Array.isArray(result.value)
        ? { ...result.value as Record<string, unknown> }
        : { value: result.value }
    }

    if (frame.type === 'relay-routes') {
      return { routes: this.options.routesOf() }
    }
    if (frame.type.startsWith('relay-')) {
      // 写/重连类操作会掐断当前连接，按本仓口径「先回包再动手」；
      // 这里不提供任意中转地址写入口，只报明确不可用，避免把安全面开给远端。
      return { ok: false, code: 'NOT_IMPLEMENTED', message: 'Relay control and diagnostics are local-only.' }
    }
    if (frame.type === 'session-step' || frame.type === 'session-changes' || frame.type === 'turn-steps'
      || frame.type === 'stop-summary' || frame.type === 'run-timeline' || frame.type === 'answer-sources') {
      const sessionId = textOf(frame.sessionId, 300)
      if (sessionId === undefined) throw new ApiError(400, 'BAD_REQUEST', '需要 sessionId。')
      const visible = await this.options.chat.isSessionAuthorized(principal, sessionId)
      if (!visible) throw new ApiError(404, 'SESSION_NOT_FOUND', 'The session is not visible to this device.')
      return { ok: false, code: 'NOT_IMPLEMENTED', message: 'Process detail projection requires the host process-detail plugin.' }
    }
    return { ok: false, code: 'NOT_IMPLEMENTED', message: `${frame.type} is not backed by this bridge build.` }
  }
}

/** 按端点描述符的 wire 键拼参数，缺必填键本地拒绝，不进内核。 */
export function kernelArgsOf(frame: ClientFrame, endpoint: string): Record<string, unknown> {
  const pick = (keys: readonly string[]): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      if (frame[key] !== undefined) out[key] = frame[key]
    }
    return out
  }
  switch (endpoint) {
    case 'subagents/prompt': return pick(['request'])
    case 'subagents/interruptByUser': return pick(['childSessionId'])
    case 'fileReferences/list':
    case 'sessionReferenceResolver/candidates': {
      const sessionId = textOf(frame.sessionId, 300)
      if (sessionId === undefined) throw new ApiError(400, 'BAD_REQUEST', '需要 sessionId。')
      return { agentId: sessionId, ...pick(['query']) }
    }
    case 'actionCards/act': {
      const sessionId = textOf(frame.sessionId, 300)
      const cardId = textOf(frame.cardId, 300)
      const verb = textOf(frame.verb, 120)
      if (sessionId === undefined || cardId === undefined || verb === undefined) {
        throw new ApiError(400, 'BAD_REQUEST', '需要 sessionId、cardId、verb。')
      }
      return { agentId: sessionId, cardId, verb, ...pick(['payload']) }
    }
    case 'agentPresets/read': {
      const name = textOf(frame.name, 300)
      if (name === undefined) throw new ApiError(400, 'BAD_REQUEST', '需要 name。')
      return { agentPreset: name }
    }
    case 'workspace/unarchiveSession': return pick(['request'])
    default: return pick([])
  }
}
