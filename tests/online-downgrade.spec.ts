/**
 * 在线降权回归：设备已连接时收回 scope/rootIds，不重连也应立即生效。
 *
 * 审查发现（security 维度）：`refreshDevicePrincipal` 只更新 `state.principal`，
 * 但 basic 帧 / 事件桥 / push 三处持有的是建连快照，降权后仍用旧授权 ——
 * 与 REST 面一严一松。修复后三处都读实时 principal getter。
 *
 * 这里直接针对两个纯逻辑消费者验证「getter 变化 → 授权变化」，不搭真 WS。
 */
import { describe, expect, it } from 'vitest'
import type { Principal } from '../src/shared/contracts.ts'
import type { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { makeEventAuthorizer, MobileEventBridge } from '../src/host/ws-event-bridge.ts'
import { MobileBasicFrames } from '../src/host/ws-basic.ts'

function devicePrincipal(scopes: string[], rootIds: string[]): Principal {
  return {
    kind: 'device',
    id: 'dev-1',
    name: '书房电脑',
    scopes: new Set(scopes as never),
    rootIds: new Set(rootIds),
    allowAllPaths: false,
  }
}

function fakeChat(authorizedSessions: Set<string> = new Set()): DshChatAdapter {
  return {
    isSessionAuthorized: async (_p: Principal, sessionId: string) => authorizedSessions.has(sessionId),
  } as unknown as DshChatAdapter
}

describe('在线降权：事件桥读实时 principal', () => {
  it('getter 换成无 chat.read 的主体后，chat 事件不再投递', async () => {
    const bus = new WorkspaceEventBus()
    const delivered: string[] = []
    let principal = devicePrincipal(['chat.read'], ['r1'])

    const bridge = new MobileEventBridge<string>(
      bus,
      makeEventAuthorizer(fakeChat()),
      (_conn, event) => { delivered.push(event.type) },
    )
    bridge.attach('conn-1', () => principal)

    const event = { id: 'e1', type: 'chat.message.delta', time: 1, data: { rootId: 'r1' } }
    bus.emit(event)
    await new Promise(r => setImmediate(r))
    expect(delivered).toContain('chat.message.delta')

    // 在线降权：收回 chat.read（只更新 getter 指向的主体，不重新 attach）。
    delivered.length = 0
    principal = devicePrincipal([], ['r1'])
    bus.emit({ ...event, id: 'e2' })
    await new Promise(r => setImmediate(r))
    expect(delivered).not.toContain('chat.message.delta')
  })
})

describe('在线降权：基础帧读实时 principal', () => {
  it('history-questions 的 chat.read 判据跟随 getter 变化', async () => {
    let principal = devicePrincipal(['chat.read'], ['r1'])
    const chat = {
      history: async () => ({ events: [], hasMore: false, projections: {} }),
    } as unknown as DshChatAdapter

    const basic = new MobileBasicFrames(
      chat,
      () => {},
      principal,
      undefined,
      undefined,
      undefined,
      'zh',
      () => principal,
    )

    // 有 chat.read：history-questions 走正常读取（不抛权限错）。
    await expect(
      basic.historyQuestions({ type: 'history-questions', sessionId: 's1' } as never),
    ).resolves.toBeUndefined()

    // 降权：收回 chat.read，同样请求应被拒（抛 FORBIDDEN_SCOPE）。
    principal = devicePrincipal([], ['r1'])
    await expect(
      basic.historyQuestions({ type: 'history-questions', sessionId: 's1' } as never),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_SCOPE' })
  })
})
