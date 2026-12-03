import { ApiError } from './errors.ts'
import type { DeviceScope, Principal } from '../shared/contracts.ts'
import type { ClientFrame, SendFrame, ServerFrameKind } from './ws-protocol.ts'

/**
 * 插件设置命名空间的**写侧**（issue IL00L0）。
 *
 * ## 为什么单独一个处理器（而不是塞进 kernel-allowlist）
 *
 * 网关 v0.12.2 的 `plugin-settings-mutate` 走的是**内核 settings 服务的命名空间写入**
 * （`settings.mutate(ns, ops, expectedRevision)`），不是 `pluginManager/*` 里的某个端点。
 * 白名单那套是「帧 → 内核 pluginManager 端点」的一对一映射，套不上它。
 *
 * ## 为什么复用桥既有的命名空间写入路径
 *
 * 桥已经有 `PATCH /settings/namespaces/{ns}` 这条 REST 写侧，判据齐全：
 * 命名空间白名单（`isSettingsNamespaceWriteAllowed`）、ops 结构校验
 * （`parseSettingsNamespaceOps`）、内核可写性、CAS 的 `expectedRevision`、
 * 以及「审计只记路径不记值」。插件设置只是其中一组命名空间 —— 另起一套
 * 校验等于把同一份判据抄两遍，两边迟早漂。所以这里直接调同一套。
 *
 * ## 名字的取舍
 *
 * 网关的 `plugin-settings` 是**读**（列插件设置命名空间），`plugin-settings-mutate`
 * 是**写**。桥的 `plugin-settings` 这个帧名已经被「启用/停用 bundle」占用
 * （见 kernel-allowlist.ts），改它会破坏已发布客户端 —— 按 AGENTS.md §1.1
 * 「能力位只增不撤」，这里保留旧义，另起与网关同名的 `plugin-settings-mutate`。
 * 读侧走既有的 REST `GET /settings/namespaces`，不新增帧。
 */
export class PluginSettingsHandler {
  constructor(
    private readonly sendFrame: SendFrame,
    private readonly settings: {
      mutateNamespace?: (
        ns: string,
        ops: unknown,
        expectedRevision?: number,
      ) => Promise<unknown>
      describeNamespaces?: () => Promise<{ writable: boolean; namespaces: readonly unknown[] }>
    },
  ) {}

  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (frame.type !== 'plugin-settings-mutate') return false

    const requestId = typeof frame.requestId === 'string' ? frame.requestId : undefined
    try {
      this.requireScope(principal, 'settings.write')

      const ns = requireString(frame, 'ns')
      if (ns === undefined) {
        throw new ApiError(400, 'BAD_REQUEST', 'plugin-settings-mutate requires a "ns" string.')
      }
      if (this.settings.mutateNamespace === undefined) {
        throw new ApiError(404, 'PLUGIN_SETTINGS_UNAVAILABLE', 'Settings mutation is not available here.')
      }
      // expectedRevision 是 CAS 令牌：客户端拿它做乐观并发。不传就等于放弃 CAS
      // （网关的语义也是「不传 = 不校验」），但我们要求它存在 —— 插件设置是共享状态，
      // 两台设备同时改一个命名空间时，没有 CAS 就是后写覆盖先写。
      const expectedRevision = frame.expectedRevision
      if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new ApiError(
          400,
          'BAD_REQUEST',
          'plugin-settings-mutate requires a non-negative integer "expectedRevision".',
        )
      }
      const ops = frame.ops
      if (!Array.isArray(ops) || ops.length === 0) {
        throw new ApiError(400, 'BAD_REQUEST', 'plugin-settings-mutate requires a non-empty "ops" array.')
      }

      const entry = await this.settings.mutateNamespace(ns, ops, expectedRevision)
      this.sendFrame({
        kind: 'plugin-settings-mutate' as ServerFrameKind,
        data: { ok: true, value: entry, ...(requestId === undefined ? {} : { requestId }) },
      })
    } catch (error) {
      this.reportError(error, requestId, frame.type)
    }
    return true
  }

  /** scope 判据：与 kernel-allowlist 里 settings.* 端点同一套（settings.write）。 */
  private requireScope(principal: Principal, scope: DeviceScope): void {
    if (principal.kind === 'admin') return
    if (!principal.scopes.has(scope)) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', `This device lacks the "${scope}" scope.`)
    }
  }

  private reportError(error: unknown, requestId: string | undefined, requestType: string): void {
    if (error instanceof ApiError) {
      this.sendFrame({
        kind: 'error',
        data: {
          code: error.code,
          message: error.message,
          requestType,
          ...(requestId === undefined ? {} : { requestId }),
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      })
      return
    }
    // 系统错误不回显绝对路径或内部结构：只给一句人话。
    this.sendFrame({
      kind: 'error',
      data: {
        code: 'INTERNAL',
        message: 'Failed to mutate the plugin settings namespace.',
        requestType,
        ...(requestId === undefined ? {} : { requestId }),
      },
    })
  }
}

function requireString(frame: ClientFrame, key: string): string | undefined {
  const value = frame[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}
