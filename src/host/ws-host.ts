/**
 * 主机信息快照 WS 处理器（/ws/mobile）。
 *
 * `host` 帧（移动端协议 v0.11.1）：返回 bridge 版本、宿主主目录、附着会话数、
 * 默认模型精简版。上游还有 dshVersion/historyFormatVersion/canOpenPath 三个内核字段：
 * `dshVersion` 由 `runtime-version.ts` 从 dsh 进程入口解析真实内核版本（解析不到回空串，
 * 不回落到桥版本）；`canOpenPath` 恒 false，不暴露宿主绝对工作目录。
 *
 * 安全：`cwd` 只给 `os.homedir()` 级别的主目录（与上游一致），不回显任何授权根/会话绝对路径。
 */
import { homedir } from 'node:os'
import type { Principal } from '../shared/contracts.ts'
import type { DshChatAdapter } from './chat-adapter.ts'
import { ApiError } from './errors.ts'
import { dshRuntimeVersion } from './runtime-version.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'

interface CatalogLike {
  groups?: unknown
  failures?: unknown
}

/** 主机信息处理器。 */
export class HostHandler {
  constructor(
    private readonly chat: DshChatAdapter,
    private readonly sendFrame: SendFrame,
    private readonly catalog?: () => Promise<CatalogLike>,
  ) {}

  /** 处理 host 帧。返回 true 表示已处理。 */
  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (frame.type !== 'host') return false
    try {
      // 附着会话数 = 该设备可见的非归档会话数；默认模型从全局目录取首个组的首个模型（尽力）。
      const [sessions, catalog] = await Promise.all([
        this.chat.listSessions(principal, { archived: false, cached: true }).catch(() => []),
        this.catalog === undefined ? Promise.resolve(undefined) : this.catalog().catch(() => undefined),
      ])
      const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
      const firstGroup = (groups[0] ?? {}) as { id?: unknown; models?: unknown }
      const firstModels = Array.isArray(firstGroup.models) ? firstGroup.models : []
      // 全局目录的模型条目可能是 {id,name} 对象，也可能直接是模型 id 字符串（测试/精简目录）。
      const firstModelEntry = firstModels[0]
      const firstModelId = typeof firstModelEntry === 'string' ? firstModelEntry : (firstModelEntry as { id?: unknown } | undefined)?.id
      this.sendFrame({
        kind: 'host',
        data: {
          version: 'remote-bridge',
          // 内核版本（客户端预填插件豁免/兼容性用）；解析不到给空串，不给桥版本冒充。
          dshVersion: dshRuntimeVersion() ?? '',
          cwd: homedir(),
          attachedSessions: sessions.length,
          // 内核侧对应的能力是 `desktopFiles/canOpen`（0.3.0-rc.1 起；旧名 `session/canOpenWorkspacePath`），
          // 桥只在通用调用面白名单里开放它，`host` 帧这一跳仍保守给 false —— 客户端据此隐藏
          // 「在此打开」入口，而不是等它点下去才报错。
          canOpenPath: false,
          ...(typeof firstGroup.id !== 'string' || typeof firstModelId !== 'string'
            ? {}
            : { defaultProvider: firstGroup.id, defaultModel: firstModelId }),
        },
      })
    } catch (error) {
      if (error instanceof ApiError) {
        this.sendFrame({ kind: 'error', data: { code: error.code, message: error.message, statusCode: error.status } })
      } else {
        this.sendFrame({ kind: 'error', data: { code: 'INTERNAL_ERROR', message: 'Failed to describe host.' } })
      }
    }
    return true
  }
}
