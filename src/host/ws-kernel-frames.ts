import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import type { Principal } from '../shared/contracts.ts'
import type { WorkspaceDatabase } from './database.ts'
import { ApiError } from './errors.ts'
import { rootsForPrincipal } from './all-paths.ts'
import { matchAuthorizedRootResolved } from './root-resolver.ts'
import { kernelFrameCall, type KernelFrameCall } from './bridge/kernel-allowlist.ts'
import type { KernelCallService, KernelCallResult } from './bridge/kernel-call.ts'
import type { ClientFrame, SendFrame, ServerFrame, ServerFrameKind } from './ws-protocol.ts'

/**
 * issue #26 阶段 7：把**既有手机帧**直接落到内核端点上。
 *
 * 为什么不各写一个处理器：`plugin-catalog` / `plugin-inspect` / `plugin-install` /
 * `plugin-settings` 以前只回 `NOT_IMPLEMENTED`，六个新插件帧也没有实现 —— 但它们
 * 全都是「一次 unary 调用 + 一个结果」。为每个帧写一套校验/scope/错误码，等于在桥里
 * 再抄一遍插件语义（issue #26 明令禁止）。这里只做三件事：查帧→端点表、把载荷按
 * 描述符 wire 键拼出来、把结果装进统一信封。
 *
 * 权限不走旁路：`KernelCallService.invoke` 内部仍是 `authorizeKernelEndpoint`
 * （默认拒绝 + scope 判据），所以这些帧的 scope 由白名单条目决定，与 `kernel-call`
 * 帧完全同一套。播放「能力位没给也照发」的电影在这里被 `enabled` 挡掉。
 *
 * 响应信封（与排程直通帧一致，客户端一个解包函数通吃）：
 * `{ok:true, value}` / `{ok:false, error:{code,message}}`，可带 `requestId` 回显。
 */
export class KernelFrameHandler {
  /**
   * 进度推送的归属表：`requestId → 该请求所属连接的发帧函数`。
   *
   * 为什么需要它：内核的 `plugin-manager/update-state` 事件只带 `requestId`，
   * 不带连接信息 —— 谁发起的更新、谁该收进度，只有桥自己知道（网关用
   * `pluginInstallOwners` 做同一件事）。不记这张表，进度帧就只能广播给所有人，
   * 而设备 A 的更新进度飘到设备 B 的屏幕上就是信息泄露。
   */
  private readonly updateOwners = new Map<string, SendFrame>()

  constructor(
    private readonly service: KernelCallService | undefined,
    private readonly sendFrame: SendFrame,
    private readonly options: {
      enabled: boolean
      /** 授权根与内核目录读取句柄：只给 environment-* 帧做第二维权限校验。 */
      database?: WorkspaceDatabase
      catalog?: (() => { byName: ReadonlyMap<string, unknown> }) | undefined
    },
  ) {}

  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const call = kernelFrameCall(frame.type)
    if (call === undefined) return false

    if (!this.options.enabled || this.service === undefined) {
      this.sendFrame(this.notImplemented(frame))
      return true
    }

    // 0.4.0 工作区多目录环境：三个帧都依赖 0.4.0 内核端点，旧内核一律 NOT_IMPLEMENTED。
    if (frame.type === 'environment-view' || frame.type === 'environment-set' || frame.type === 'environment-check') {
      const catalog = this.options.catalog?.()
      if (catalog === undefined || !catalog.byName.has('workspace/updateEnvironment') || !catalog.byName.has('workspace/checkResources')) {
        this.sendFrame(this.notImplemented(frame))
        return true
      }
    }

    const requestId = typeof frame.requestId === 'string' ? frame.requestId : undefined
    // 载荷缺必填键时本地就拒：不发给内核，也不占用一个 callId。
    const missing = (call.requiredPayload ?? []).find(key => typeof frame[key] !== 'string')
    if (missing !== undefined) {
      this.sendFrame({
        kind: 'error',
        data: {
          code: 'BAD_REQUEST',
          message: `${frame.type} requires a "${missing}" string.`,
          requestType: frame.type,
          ...(requestId === undefined ? {} : { requestId }),
        },
      })
      return true
    }
    // 布尔入参单独判：`enabled: 'false'` 之类不能当合法载荷放给内核。
    const missingBoolean = (call.requiredBooleanPayload ?? []).find(key => typeof frame[key] !== 'boolean')
    if (missingBoolean !== undefined) {
      this.sendFrame({
        kind: 'error',
        data: {
          code: 'BAD_REQUEST',
          message: `${frame.type} requires a "${missingBoolean}" boolean.`,
          requestType: frame.type,
          ...(requestId === undefined ? {} : { requestId }),
        },
      })
      return true
    }
    // 记下「谁发起了这次更新」：内核的进度事件按 requestId 回来，靠这张表单发。
    if (requestId !== undefined && (frame.type === 'plugin-update' || frame.type === 'plugin-install')) {
      this.updateOwners.set(requestId, this.sendFrame)
      // 安装任务的内核 requestId 是手机的 installId（与 plugin-install-status 同口径）；
      // 进度事件带的是它，所以这条连接同时认两个号。
      const installId = (frame as { installId?: unknown }).installId
      if (typeof installId === 'string' && installId.length > 0) this.updateOwners.set(installId, this.sendFrame)
    }

    const args = payloadOf(frame, call)
    let result: KernelCallResult
    if (frame.type === 'environment-set') {
      try {
        await assertEnvironmentResourcesInRoots(args, this.options.database, principal)
        result = await this.service.invoke(principal, {
          callId: `frame:${frame.type}:${requestId ?? randomUUID()}`,
          endpoint: call.endpoint,
          args,
        })
      } catch (error) {
        const { kind, message } = environmentErrorResult(error)
        this.sendFrame({
          kind,
          data: {
            code: message.code,
            message: message.message,
            requestType: frame.type,
            ...echoOf(requestId),
          },
        })
        return true
      }
    } else if (frame.type === 'environment-view') {
      result = await this.readEnvironmentView(principal, requestId ?? randomUUID())
    } else {
      result = await this.service.invoke(principal, {
        callId: `frame:${frame.type}:${requestId ?? randomUUID()}`,
        endpoint: call.endpoint,
        args,
      })
    }

    // 内核错误正文可能带宿主绝对路径：环境帧一律收敛成固定文案，不回显路径。
    const safeError = result.ok
      ? undefined
      : frame.type === 'environment-set'
        ? { code: 'INTERNAL_ERROR', message: 'Environment operation failed.' }
        : result.error
    const data = result.ok
      ? { ok: true, value: result.value, ...echoOf(requestId) }
      : { ok: false, error: safeError, ...echoOf(requestId) }
    // 应答帧名：网关给三帧另有 kind（客户端按 kind 找回调），其余与请求同名。
    this.sendFrame({ kind: (call.responseKind ?? frame.type) as ServerFrameKind, data })
    return true
  }

  /**
   * 把内核的更新进度推到发起这次更新的那条连接。
   *
   * @param requestId 内核事件里的 requestId（与 `plugin-update` 帧的 requestId 同一个）。
   * @param step 内核的 PluginUpdateStep：checking / removing / installing / restoring。
   * @returns 有归属连接就推了并返回 true；没有就 false（调用方不必再管）。
   */
  pushUpdateState(requestId: string, step: string): boolean {
    const owner = this.updateOwners.get(requestId)
    if (owner === undefined) return false
    owner({
      kind: 'plugin-update-state',
      data: { requestId, step },
    })
    return true
  }

  /** 连接断开时清掉它的归属记录（否则 requestId 会被长期持有）。 */
  forgetOwners(sendFrame: SendFrame): void {
    for (const [requestId, owner] of [...this.updateOwners]) {
      if (owner === sendFrame) this.updateOwners.delete(requestId)
    }
  }

  /**
   * `environment-view` 读 `workspace/follow` 的首帧 baseline，只投影环境与默认环境 id，
   * 不把内核的流式增量推给手机（这是读应答帧，不是订阅流）。
   */
  private async readEnvironmentView(principal: Principal, callId: string): Promise<KernelCallResult> {
    try {
      if (this.service === undefined) return { callId, ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Kernel call surface unavailable.' } }
      const result = await this.service.invoke(principal, {
        callId: `frame:environment-view:${callId}`,
        endpoint: 'workspace/follow',
        args: {},
      })
      if (!result.ok) return result
      const frames = Array.isArray(result.value) ? result.value : []
      for (const frame of frames) {
        if (typeof frame !== 'object' || frame === null) continue
        const record = frame as Record<string, unknown>
        if (record.type !== 'baseline') continue
        const value = record.value as Record<string, unknown> | undefined
        if (value === undefined) continue
        const items = Array.isArray(value.items) ? value.items : []
        const defaultEnvironmentId = items.length === 1
          ? (items[0] as Record<string, unknown>)?.defaultEnvironmentId
          : undefined
        return {
          callId,
          ok: true,
          value: {
            ...(typeof defaultEnvironmentId === 'string' ? { defaultEnvironmentId } : {}),
            environments: Array.isArray(value.environments) ? value.environments : [],
          },
        }
      }
      return { callId, ok: true, value: { environments: [] } }
    } catch (error) {
      const { message } = environmentErrorResult(error)
      return { callId, ok: false, error: { code: message.code, message: message.message } }
    }
  }

  private notImplemented(frame: ClientFrame): ServerFrame {
    const requestId = typeof frame.requestId === 'string' ? frame.requestId : undefined
    return {
      kind: 'error',
      data: {
        code: 'NOT_IMPLEMENTED',
        message: 'Plugin frames need the kernel call surface; retry over REST.',
        requestType: frame.type,
        ...echoOf(requestId),
      },
    }
  }
}

/** 载荷去掉帧自己的 `type` / `requestId`：它们不属于内核描述符的 wire 键。 */
function payloadOf(frame: ClientFrame, call: KernelFrameCall): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(frame)) {
    // `type` 只是帧名；`requestId` 要留着 —— 插件更新的进度事件靠它跟这一次更新
    // 对上号（内核只在 `options.requestId` 存在时 emit `plugin-manager/update-state`）。
    // 真正传给内核的键由白名单的 `args` 逐帧 pick，不会有 requestId 漏进去。
    if (key === 'type') continue
    payload[key] = value
  }
  return call.args === undefined ? {} : call.args(payload)
}

function echoOf(requestId: string | undefined): Record<string, unknown> {
  return requestId === undefined ? {} : { requestId }
}

/**
 * 0.4.0 内核 `workspace/updateEnvironment` 只校验目录存在，不限定授权根；
 * 手机若能把任意绝对路径写进环境，等于借内核扩大设备可见范围。因此在桥侧逐条
 * 做 realpath + 授权根匹配，未落在任何授权根内一律 403，不进内核。
 */
async function assertEnvironmentResourcesInRoots(
  args: Record<string, unknown>,
  database: WorkspaceDatabase | undefined,
  principal: Principal,
): Promise<void> {
  const request = args.request as Record<string, unknown> | undefined
  const resources = request?.resources
  if (!Array.isArray(resources) || resources.length === 0) {
    throw new ApiError(400, 'MISSING_PARAMS', 'environment-set requires a non-empty resources array.')
  }
  const roots = database === undefined ? [] : rootsForPrincipal(database, principal)
  for (const raw of resources) {
    if (typeof raw !== 'object' || raw === null) throw new ApiError(400, 'BAD_REQUEST', 'Invalid environment resource.')
    const entry = raw as Record<string, unknown>
    const target = entry.path
    if (entry.kind !== 'dir' || typeof target !== 'string' || target === '' || !target.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(target)) {
      throw new ApiError(400, 'BAD_REQUEST', 'Environment resources must be absolute directories.')
    }
    let real: string
    try {
      real = await realpath(target)
    } catch {
      throw new ApiError(400, 'PATH_NOT_FOUND', 'Environment directory does not exist.')
    }
    if (roots.length === 0 || await matchAuthorizedRootResolved(real, roots) === undefined) {
      throw new ApiError(403, 'WORKSPACE_OUTSIDE_ROOT', 'Environment directory is outside the authorized roots.')
    }
  }
}

/** 内核/文件系统异常收敛成固定码，绝不回显宿主绝对路径。 */
function environmentErrorResult(error: unknown): { kind: ServerFrameKind; message: { code: string; message: string } } {
  if (error instanceof ApiError) {
    return { kind: 'error', message: { code: error.code, message: error.message } }
  }
  return { kind: 'error', message: { code: 'INTERNAL_ERROR', message: 'Environment operation failed.' } }
}
