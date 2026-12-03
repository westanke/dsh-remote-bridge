/**
 * 设备工具 broker（手机端能力，issue IKZX7G）。
 *
 * 移植自 dsh-plugin-mobile-gateway 的 `lib/device-tools.mjs`：
 * 设备在 /ws/mobile 连接上注册 7 个模块的工具清单，宿主 Agent 通过
 * `phone_*` 工具把调用经 `device-tool-invoke` 帧下发到手机、等回执。
 * 租约机制（connectionLeaseId）、stale_lease/stale_revision 防重、
 * 写入类工具断线降级 outcome_unknown 均按网关语义原样保留。
 *
 * 与网关的差异：
 * - 错误帧统一经 ws-handler 的 reportFrameError 序列化（`error.code` 原样进帧），
 *   网关的 fail(code) 语义不变；
 * - 网关按 X-DSH-Channel 分 control/conversation 通道，桥无分道概念，
 *   设备帧统一按 control 通道处理（见 ws-device-tools.ts）；
 * - registry 由 DevicesTable 适配（get/setToolPermissions + 设备在线状态）。
 */

import { randomUUID } from 'node:crypto'
import { ApiError } from './errors.ts'
import { MODULES, TOOLS, LEGACY_TOOLS, validateArguments, validateResult, isWriteTool } from './device-tool-validation.ts'

/** 单次 invoke 的超时（与网关一致）。 */
const INVOCATION_TIMEOUT_MS = 120_000
/** invoke 入参 JSON 字节上限（与网关一致）。 */
const ARGS_MAX_BYTES = 16 * 1024
/** 设备结果帧字节上限（与网关一致）。 */
const RESULT_FRAME_MAX_BYTES = 128 * 1024
/** 入参工具名正则（与网关一致）。 */
const TOOL_NAME_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/
/** 设备错误码正则（与网关一致）。 */
const DEVICE_ERROR_PATTERN = /^[a-z_]{1,64}$/
/** 写入类工具在特定失败下降级为 outcome_unknown 的失败码集合（与网关一致）。 */
const OUTCOME_UNKNOWN_FAILURES = ['device_disconnected', 'cancelled', 'stale_lease', 'invocation_timeout', 'tool_disabled', 'invalid_result', 'result_too_large'] as const

/** 工具所属模块（maps.* 归 location，与网关一致）。 */
function moduleOf(tool: string): string {
  return tool.startsWith('maps.') ? 'location' : (tool.split('.')[0] ?? '')
}

/** 一条设备连接接入 broker 时创建的句柄参数。 */
export interface DeviceToolAttachParams {
  deviceId: string
  readyState: () => number
  sendFrame: (frame: Record<string, unknown>) => void
}

/** broker 所需的设备权限 registry（由 DevicesTable 适配）。 */
export interface DeviceToolRegistry {
  list(): Array<{ id: string; permissions?: Record<string, boolean> }>
  setPermissions(deviceId: string, patch: Record<string, boolean>): void
}

/** 一条设备连接在 broker 中的句柄。 */
export interface DeviceToolClient {
  deviceId: string
  mobileChannel: string
  generation: number
  readyState(): number
  sendFrame(frame: Record<string, unknown>): void
}

/** 模块注册行。 */
interface ModuleRow {
  enabled: boolean
  available: boolean
  tools: string[]
}

/** 已注册的连接（owner）。 */
interface DeviceToolOwner {
  client: DeviceToolClient
  lease: string
  platform?: string
  modules: Map<string, ModuleRow>
  revision: number
}

/** 在途调用行。 */
interface PendingInvocation {
  owner: DeviceToolOwner
  tool: string
  operationId: unknown
  signal?: AbortSignal | undefined
  abort: () => void
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

/** 设备工具 broker（端口级语义与网关 createDeviceTools 一致）。 */
export interface DeviceToolBroker {
  /**
   * 接入一条新连接，分配递增的 generation 并登记该连接的发送句柄。
   *
   * generation 的用途与网关一致：同一设备后来的连接比旧连接代数更高，
   * 旧连接再发 register 会被判定为 stale_lease。
   */
  attach(params: DeviceToolAttachParams): DeviceToolClient
  handle(client: DeviceToolClient, msg: Record<string, unknown>): boolean
  changed(deviceId: string): void
  close(client: DeviceToolClient): void
  dispose(): void
  list(): Array<{
    id: string
    platform?: string
    connectorStatus: string
    modules: Record<string, ModuleRow>
  }>
  invoke(
    params: {
      deviceId?: string | undefined
      sessionId?: string | undefined
      toolCallId?: string | undefined
      signal?: AbortSignal | undefined
      consentContext?: Record<string, unknown> | undefined
    },
    tool: string,
    args: unknown,
  ): Promise<unknown>
}

function fail(code: string): never {
  throw new ApiError(400, code, code)
}

export function createDeviceToolBroker(options: { registry: DeviceToolRegistry; enabled?: () => boolean }): DeviceToolBroker {
  const enabled = options.enabled ?? (() => true)
  const owners = new Map<string, DeviceToolOwner>()
  const pending = new Map<string, PendingInvocation>()
  const generations = new Map<string, number>()
  // 「这台设备此刻有一条活着的 WS 连接」——与 owners（已注册的连接器）分开：
  // 网关区分「手机在线但连接器没注册」（connector_not_ready）与「手机不在线」
  // （device_offline），桥这边对应的是「连上了但没发 register」与「没连上」。
  const connected = new Map<string, DeviceToolClient>()

  const send = (owner: DeviceToolOwner, frame: Record<string, unknown>): void => {
    try {
      if (owner.client.readyState() === 1) owner.client.sendFrame(frame)
    } catch {
      // 发送失败由调用方独立结算 pending（与网关一致：吞掉，finish 负责落账）。
    }
  }

  const describe = (owner: DeviceToolOwner): Array<{ id: string; enabled: boolean; available: boolean; tools: string[] }> =>
    [...owner.modules].map(([id, row]) => ({ id, ...row }))

  function permissions(deviceId: string): Record<string, boolean> | undefined {
    return options.registry.list().find(device => device.id === deviceId)?.permissions
  }

  function finish(id: string, error: string | null, result?: unknown): void {
    const row = pending.get(id)
    if (row === undefined) return
    pending.delete(id)
    clearTimeout(row.timer)
    row.signal?.removeEventListener('abort', row.abort)
    if (error !== null && isWriteTool(row.tool) && OUTCOME_UNKNOWN_FAILURES.includes(error as (typeof OUTCOME_UNKNOWN_FAILURES)[number])) {
      // 写入类工具：调用已派发、无法确认落库，降级为 outcome_unknown（与网关一致）。
      error = 'outcome_unknown'
    }
    if (error !== null) row.reject(new ApiError(400, error, error))
    else row.resolve(result)
  }

  function cancelOwned(owner: DeviceToolOwner, module: string | null = null, code = 'device_disconnected'): void {
    for (const [id, row] of pending) {
      if (row.owner === owner && (module === null || moduleOf(row.tool) === module)) {
        send(row.owner, { kind: 'device-tool-cancel', data: { version: 1, invocationId: id, connectionLeaseId: row.owner.lease } })
        finish(id, code)
      }
    }
  }

  let nextGeneration = 0

  return {
    attach(params: DeviceToolAttachParams): DeviceToolClient {
      const generation = ++nextGeneration
      generations.set(params.deviceId, generation)
      const client: DeviceToolClient = {
        deviceId: params.deviceId,
        mobileChannel: 'control',
        generation,
        readyState: params.readyState,
        sendFrame: params.sendFrame,
      }
      connected.set(params.deviceId, client)
      return client
    },

    handle(client: DeviceToolClient, msg: Record<string, unknown>): boolean {
      if (typeof msg.type !== 'string' || !msg.type.startsWith('device-tool')) return false
      if (!enabled() || !client.deviceId || !permissions(client.deviceId)) fail('authentication-required')
      if (client.mobileChannel !== 'control' && client.mobileChannel !== 'legacy') fail('wrong-channel')
      if (msg.version !== 1) fail('unsupported-version')

      if (msg.type === 'device-tools-status') {
        if (typeof msg.requestId !== 'string' || !msg.requestId || msg.requestId.length > 128) fail('invalid_request')
        const owner = owners.get(client.deviceId)
        const registered = owner !== undefined && owner.client === client && client.readyState() === 1
        client.sendFrame({
          kind: 'device-tools-status',
          data: {
            version: 1, requestId: msg.requestId,
            status: registered ? 'registered' : 'not-registered', statusQuery: true,
            ...(registered ? { connectionLeaseId: owner.lease, capabilityRevision: owner.revision } : {}),
            modules: registered ? describe(owner) : [],
            permissions: permissions(client.deviceId),
          },
        })
        return true
      }

      if (msg.type === 'device-tools-register') {
        const revision = msg.capabilityRevision as number
        if (!Number.isSafeInteger(revision)) fail('invalid_request')
        if (revision < 1 || !Array.isArray(msg.modules) || msg.modules.length > MODULES.length) fail('invalid_request')
        if (msg.platform !== undefined && !['android', 'ios'].includes(msg.platform as string)) fail('invalid_request')
        const modules = new Map<string, ModuleRow>()
        for (const entry of msg.modules as Array<Record<string, unknown>>) {
          if (entry === null || typeof entry !== 'object' || !(MODULES as readonly string[]).includes(entry.id as string) || modules.has(entry.id as string) || typeof entry.enabled !== 'boolean' || typeof entry.available !== 'boolean') fail('invalid_request')
          if (entry.tools !== undefined) {
            const tools = entry.tools
            if (!Array.isArray(tools) || tools.length > 256 || new Set(tools).size !== tools.length ||
                tools.some(tool => typeof tool !== 'string' || tool.length > 100 || !TOOL_NAME_PATTERN.test(tool) || moduleOf(tool) !== entry.id)) fail('invalid_request')
          }
          const moduleId = entry.id as string
          modules.set(moduleId, {
            enabled: entry.enabled as boolean,
            available: entry.available as boolean,
            tools: Array.isArray(entry.tools)
              ? (entry.tools as string[]).filter(tool => (TOOLS as readonly string[]).includes(tool))
              : LEGACY_TOOLS.filter(tool => moduleOf(tool) === moduleId),
          })
        }
        const old = owners.get(client.deviceId)
        if (client.generation < (generations.get(client.deviceId) ?? 0)) fail('stale_lease')
        if (typeof msg.requestId !== 'string' || !msg.requestId || msg.requestId.length > 128) fail('invalid_request')
        if (old !== undefined && old.client === client && revision <= old.revision) fail('stale_revision')
        // 只同步本次手机操作明确携带的补丁；普通注册不从 enabled 推导授权。
        if (msg.permissionChanges !== undefined) {
          const changes = msg.permissionChanges
          if (changes === null || typeof changes !== 'object' || Array.isArray(changes) ||
              Object.entries(changes as Record<string, unknown>).some(([id, value]) =>
                !(MODULES as readonly string[]).includes(id) || typeof value !== 'boolean' ||
                (value === true && (!modules.get(id)?.enabled || !modules.get(id)?.available)))) fail('invalid_request')
          try {
            options.registry.setPermissions(client.deviceId, changes as Record<string, boolean>)
          } catch {
            fail('permission_save_failed')
          }
        }
        const owner: DeviceToolOwner = { client, lease: randomUUID(), ...(msg.platform === undefined ? {} : { platform: msg.platform as string }), modules, revision }
        if (old !== undefined) cancelOwned(old, null, 'stale_lease')
        generations.set(client.deviceId, client.generation)
        owners.set(client.deviceId, owner)
        for (const id of MODULES) {
          if (!modules.get(id)?.enabled || !modules.get(id)?.available) cancelOwned(owner, id, 'tool_disabled')
        }
        client.sendFrame({
          kind: 'device-tools-registered',
          data: {
            version: 1, requestId: msg.requestId,
            connectionLeaseId: owner.lease, capabilityRevision: owner.revision,
            permissionSync: true, permissions: permissions(client.deviceId),
            statusQuery: true, modules: describe(owner),
          },
        })
        return true
      }

      const owner = owners.get(client.deviceId)
      const row = pending.get(msg.invocationId as string)
      if (owner === undefined || owner.client !== client || owner.lease !== msg.connectionLeaseId || row === undefined || row.owner !== owner) return true
      if (!permissions(client.deviceId)?.[moduleOf(row.tool)]) {
        finish(msg.invocationId as string, 'tool_disabled')
        return true
      }
      if (msg.type === 'device-tool-result') {
        if (JSON.stringify(msg).length > RESULT_FRAME_MAX_BYTES) finish(msg.invocationId as string, 'result_too_large')
        else if (msg.status === 'success' && validateResult(row.tool, msg.result) && (row.operationId === undefined || (msg.result as Record<string, unknown>)?.operationId === row.operationId)) finish(msg.invocationId as string, null, msg.result)
        else if (msg.status === 'error') {
          const code = (msg.error as Record<string, unknown> | undefined)?.code
          finish(msg.invocationId as string, typeof code === 'string' && DEVICE_ERROR_PATTERN.test(code) ? code : 'device_error')
        }
        else finish(msg.invocationId as string, 'invalid_result')
      } else if (msg.type === 'device-tool-cancelled') {
        finish(msg.invocationId as string, 'cancelled')
      }
      return true
    },

    changed(deviceId: string): void {
      const owner = owners.get(deviceId)
      if (owner === undefined) return
      const current = permissions(deviceId)
      if (current === undefined) {
        cancelOwned(owner)
        owners.delete(deviceId)
        return
      }
      for (const id of MODULES) {
        if (!current[id]) cancelOwned(owner, id, 'tool_disabled')
      }
      send(owner, { kind: 'device-tools-permissions', data: { version: 1, connectionLeaseId: owner.lease, permissions: current } })
    },

    close(client: DeviceToolClient): void {
      const owner = owners.get(client.deviceId)
      if (owner !== undefined && owner.client === client) {
        cancelOwned(owner)
        owners.delete(client.deviceId)
      }
      if (connected.get(client.deviceId) === client) connected.delete(client.deviceId)
    },

    dispose(): void {
      for (const owner of owners.values()) cancelOwned(owner)
      owners.clear()
      connected.clear()
    },

    list(): Array<{ id: string; platform?: string; online: boolean; connectorStatus: string; modules: Record<string, ModuleRow> }> {
      return options.registry.list().map(device => {
        const owner = owners.get(device.id)
        const ready = owner !== undefined && owner.client.readyState() === 1
        return {
          id: device.id,
          ...(ready && owner.platform !== undefined ? { platform: owner.platform } : {}),
          // 「在线」= 这台设备此刻有一条活着的连接（不是「库里登记过」）。
          // 网关的 online 语义来自手机端的可达性；桥这边最近的对应物是 WS 连接。
          online: connected.get(device.id)?.readyState() === 1,
          connectorStatus: ready ? 'ready' : connected.get(device.id)?.readyState() === 1 ? 'not-registered' : 'offline',
          modules: ready ? Object.fromEntries(owner.modules) : {},
        }
      })
    },

    invoke(params, tool, args): Promise<unknown> {
      const { deviceId, sessionId, toolCallId, signal, consentContext } = params
      if (!enabled() || !(TOOLS as readonly string[]).includes(tool) || !sessionId || !toolCallId) return Promise.reject(new ApiError(400, 'invalid_request', 'invalid_request'))
      if (!deviceId) return Promise.reject(new ApiError(400, 'device_not_bound', 'device_not_bound'))
      if (validateArguments(tool, args).ok === false || JSON.stringify(args ?? {}).length > ARGS_MAX_BYTES) return Promise.reject(new ApiError(400, 'invalid_request', 'invalid_request'))
      const owner = owners.get(deviceId)
      const module = moduleOf(tool)
      if (owner === undefined || owner.client.readyState() !== 1) {
        // 连接还在但连接器没注册（没发 register / 租约过期）→ connector_not_ready；
        // 连接都不在 → device_offline。两个码给模型不同的话：前者可以提示「重连」。
        const online = connected.get(deviceId)?.readyState() === 1
        return Promise.reject(new ApiError(503, online ? 'connector_not_ready' : 'device_offline', online ? 'connector_not_ready' : 'device_offline'))
      }
      if (!permissions(deviceId)?.[module] || !owner.modules.get(module)?.enabled) return Promise.reject(new ApiError(403, 'tool_disabled', 'tool_disabled'))
      if (!owner.modules.get(module)?.available || !owner.modules.get(module)?.tools.includes(tool)) return Promise.reject(new ApiError(404, 'tool_unsupported', 'tool_unsupported'))
      if ([...pending.values()].filter(row => row.owner === owner).length >= 2) return Promise.reject(new ApiError(409, 'busy', 'busy'))
      if (signal?.aborted === true) return Promise.reject(new ApiError(409, 'cancelled', 'cancelled'))
      return new Promise<unknown>((resolve, reject) => {
        const invocationId = randomUUID()
        const abort = (): void => {
          send(owner, { kind: 'device-tool-cancel', data: { version: 1, invocationId, connectionLeaseId: owner.lease } })
          finish(invocationId, 'cancelled')
        }
        const timer = setTimeout(() => {
          send(owner, { kind: 'device-tool-cancel', data: { version: 1, invocationId, connectionLeaseId: owner.lease } })
          finish(invocationId, 'invocation_timeout')
        }, INVOCATION_TIMEOUT_MS)
        pending.set(invocationId, { owner, tool, operationId: (args as Record<string, unknown> | undefined)?.operationId, signal, abort, resolve, reject, timer })
        signal?.addEventListener('abort', abort, { once: true })
        try {
          owner.client.sendFrame({
            kind: 'device-tool-invoke',
            data: {
              version: 1, invocationId, connectionLeaseId: owner.lease,
              sessionId, toolCallId, capabilityRevision: owner.revision, tool,
              arguments: args, timeoutMs: INVOCATION_TIMEOUT_MS,
              consentContext: consentContext ?? { providerId: null, modelId: null, sessionPersistence: true },
            },
          })
        } catch {
          finish(invocationId, 'device_disconnected')
        }
      })
    },
  }
}
