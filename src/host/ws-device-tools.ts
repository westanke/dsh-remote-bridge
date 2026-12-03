/**
 * 设备工具 WS 帧处理器（issue IKZX7G）。
 *
 * 设备发起的 device-tool 帧（device-tools-register / device-tools-status /
 * device-tool-result / device-tool-cancelled）在本处理器终结；反向帧
 *（device-tool-invoke / device-tool-cancel / device-tools-permissions）由
 * broker 经 client 句柄发出，不经过这里。
 *
 * 每连接一个 broker 句柄：接入时 attach 建句柄（分配递增 generation），
 * 断开时 close 落账（在途调用按网关语义结算，写类降级 outcome_unknown）。
 */
import type { Principal } from '../shared/contracts.ts'
import { ApiError } from './errors.ts'
import type { ClientFrame } from './ws-protocol.ts'
import type { DeviceToolBroker, DeviceToolClient } from './device-tools.ts'

/** 设备发起、本处理器接管的帧类型。 */
const DEVICE_TOOL_FRAME_TYPES = new Set<string>([
  'device-tools-register',
  'device-tools-status',
  'device-tool-result',
  'device-tool-cancelled',
])

export class DeviceToolFrameHandler {
  private client: DeviceToolClient | undefined

  constructor(
    private broker: DeviceToolBroker | undefined,
    private sendFrame: (frame: Record<string, unknown>) => void,
    private readyState: () => number,
  ) {}

  /** 连接建立后接入：principal 已鉴权，取设备 ID 建 broker 句柄。 */
  attach(deviceId: string): void {
    if (this.client !== undefined || this.broker === undefined) return
    this.client = this.broker.attach({ deviceId, readyState: this.readyState, sendFrame: this.sendFrame })
  }

  /** 连接断开：落账在途调用（写类调用按网关语义降级 outcome_unknown）。 */
  close(): void {
    if (this.client === undefined || this.broker === undefined) return
    this.broker.close(this.client)
    this.client = undefined
  }

  /**
   * 处理一帧设备工具请求。命中并消费返回 true（分发链停止），否则 false。
   * 校验失败由 broker 抛 ApiError(400, code, code)，经 routeFrame 序列化为帧错误。
   */
  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!DEVICE_TOOL_FRAME_TYPES.has(frame.type)) return false
    // 设备工具帧只对设备连接开放：管理面（回环 admin）不参与设备侧协商。
    if (principal.kind !== 'device') {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', `${frame.type} is only available to device connections.`)
    }
    // 需要 chat.read：设备侧登记与状态查询是「这台设备能做什么」的读面。
    if (!principal.scopes.has('chat.read')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', `${frame.type} needs chat.read scope.`)
    }
    const client = this.client
    if (client === undefined || this.broker === undefined) {
      throw new ApiError(404, 'DEVICE_TOOLS_UNAVAILABLE', 'Device tools are not available in this build.')
    }
    return this.broker.handle(client, frame as unknown as Record<string, unknown>)
  }
}
