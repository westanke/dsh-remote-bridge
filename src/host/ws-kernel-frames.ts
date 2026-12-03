import { randomUUID } from 'node:crypto'
import type { Principal } from '../shared/contracts.ts'
import { kernelFrameCall, type KernelFrameCall } from './bridge/kernel-allowlist.ts'
import type { KernelCallService } from './bridge/kernel-call.ts'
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
    private readonly options: { enabled: boolean },
  ) {}

  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    const call = kernelFrameCall(frame.type)
    if (call === undefined) return false

    if (!this.options.enabled || this.service === undefined) {
      this.sendFrame(this.notImplemented(frame))
      return true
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

    const result = await this.service.invoke(principal, {
      // 每帧都是一次独立调用。`requestId` 只做**可读前缀**，不承担唯一性：
      // 客户端重复用同一个 requestId 时，两帧会落到同一个 callId 上（第二次在飞行中
      // 被拒或回放第一次的结果）—— 客户端要幂等就用同一个 requestId，这正是想要的。
      callId: `frame:${frame.type}:${requestId ?? randomUUID()}`,
      endpoint: call.endpoint,
      args: payloadOf(frame, call),
    })

    const data = result.ok
      ? { ok: true, value: result.value, ...echoOf(requestId) }
      : { ok: false, error: result.error, ...echoOf(requestId) }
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
