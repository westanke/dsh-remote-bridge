/**
 * 消息来源绑定（issue IL00L0）。
 *
 * ## 为什么需要它
 *
 * 网关的 `phone_*` 工具**不要求模型给 deviceId**：手机发来一条消息，网关记住
 * 「这条会话的消息来自哪台手机」，工具调用时自动绑定那台设备（网关
 * `lib/phone-request-sources.mjs`）。桥此前只能让模型显式传 deviceId ——
 * 于是模型要么瞎猜一个设备号，要么每次都要先 `phone_devices` 探一遍，
 * 体验与网关不一致，且多设备场景下会选错。
 *
 * ## 桥的绑定口径（与网关一致的三条）
 *
 * 1. 绑定粒度是**会话**：某台手机给会话 S 发过消息，S 就记着这台手机。
 * 2. 同一会话被**多台**手机发过消息 → 绑定不唯一 → 工具调用报
 *    `request_source_ambiguous`，**不猜**（网关同名行为）。
 * 3. 从未有人发过消息的会话（例如桌面端起头、手机后接手）→ 查不到来源，
 *    工具调用报 `device_not_bound`，此时模型可以显式给 deviceId。
 *
 * ## 为什么不用网关那套全局 Symbol
 *
 * 网关用 `globalThis[Symbol.for(...)]` 存状态，桥是**宿主进程内的插件**，
 * 同一进程可能装多份桥的实例；全局槽会让两个实例互相看见对方的来源，
 * 跨插件污染。全程用模块内实例即可 —— 桥的每条 WS 连接本来就是一个
 * 独立实例的生命周期。
 */

/** 一个会话的消息来源。 */
export interface PhoneMessageOrigin {
  kind: 'device'
  /** 发出这条消息的设备 id。 */
  deviceId: string
}

/** 来源不唯一（同一会话被多台手机发过消息）。 */
export interface PhoneAmbiguousOrigin {
  kind: 'ambiguous'
  /** 候选设备（去重、升序），仅用于诊断，不用于猜测。 */
  candidates: string[]
}

/** 会话来源查询结果。 */
export type PhoneOriginLookup = PhoneMessageOrigin | PhoneAmbiguousOrigin | undefined

/**
 * 会话 → 设备 的来源登记簿。
 *
 * 生命周期跟随插件实例；条目只增不减（会话数量有界，且进程重启即清空）。
 */
export class PhoneRequestSources {
  /** sessionId → 见过这条会话的设备 id 集合。 */
  private readonly bySession = new Map<string, Set<string>>()

  /**
   * 记一笔「会话 S 的消息来自设备 D」。
   *
   * 设备 id 为空（管理面 / 未鉴权连接）时不登记 —— 那不是「某台手机」。
   */
  capture(sessionId: string, deviceId: string | undefined): void {
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (typeof deviceId !== 'string' || deviceId === '') return
    const known = this.bySession.get(sessionId)
    if (known === undefined) {
      this.bySession.set(sessionId, new Set([deviceId]))
      return
    }
    known.add(deviceId)
  }

  /**
   * 查某个会话的消息来源。
   *
   * 多个设备发过 → `ambiguous`（附候选，便于诊断）；一个 → 该设备；
   * 没有 → `undefined`（调用方报 `device_not_bound`）。
   */
  originOf(sessionId: string): PhoneOriginLookup {
    const known = this.bySession.get(sessionId)
    if (known === undefined || known.size === 0) return undefined
    const devices = [...known].sort()
    if (devices.length === 1) return { kind: 'device', deviceId: devices[0] as string }
    return { kind: 'ambiguous', candidates: devices }
  }

  /** 某台设备是不是该会话的来源之一（诊断用）。 */
  has(sessionId: string, deviceId: string): boolean {
    return this.bySession.get(sessionId)?.has(deviceId) === true
  }

  /** 清空登记簿（插件卸载时调用）。 */
  clear(): void {
    this.bySession.clear()
  }
}
