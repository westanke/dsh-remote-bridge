import { mkdtemp, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TestCleanup } from './test-cleanup.ts'
import type { DevicePrincipal } from '../src/shared/contracts.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { DsBotSessionIndex } from '../src/host/ds-bot-sessions.ts'
import type { HostRemoteHandle } from '../src/host/ws-host-services.ts'

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

describe('DS Bot 内部会话索引', () => {
  it('从 raw state 聚合 Bot / 群聊 / 成员会话并支持清空', () => {
    const index = new DsBotSessionIndex(() => undefined)
    index.record({
      bots: [{
        id: 'bot-1',
        sessionId: 'session-bot',
        segments: [{ sessionId: 'session-segment' }],
      }],
      rooms: [{
        id: 'room-1',
        sessionId: 'session-room',
        memberSessions: ['session-member'],
        parts: [{ sessionId: 'session-part' }],
        segments: { 'bot-1': [{ sessionId: 'session-room-segment' }] },
      }],
      agents: { a: { sessionId: 'session-agent' } },
    })
    expect([...index.snapshot()].sort()).toEqual([
      'session-agent',
      'session-bot',
      'session-member',
      'session-part',
      'session-room',
      'session-room-segment',
      'session-segment',
    ])
    index.applyAvailability(false)
    expect(index.snapshot().size).toBe(0)
  })

  it('按 TTL 单飞刷新，失败保留旧结果', async () => {
    let calls = 0
    let fail = false
    const remote: HostRemoteHandle = {
      invoke: async () => {
        calls += 1
        if (fail) throw new Error('boom')
        return { ok: true, value: { bots: [{ sessionId: 'session-refreshed' }] } }
      },
      stream: async () => { throw new Error('unused') },
    }
    const index = new DsBotSessionIndex(() => remote, 1_000)
    await index.ensureFresh()
    expect(calls).toBe(1)
    expect([...index.snapshot()]).toEqual(['session-refreshed'])
    await index.ensureFresh()
    expect(calls).toBe(1)
    fail = true
    // 让 TTL 过期
    await new Promise(resolve => setTimeout(resolve, 1_050))
    await index.ensureFresh()
    expect([...index.snapshot()]).toEqual(['session-refreshed'])
  })
})

describe('普通会话面隐藏 DS Bot 内部会话', () => {
  it('listSessions 不列出隐藏会话，isSessionAuthorized 返回 false', async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), 'daw-dsbot-sessions-'))
    cleanup.dir(base)
    const project = await realpath(path.join(base))
    const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
    const root = await database.addRoot(project)
    const ok = <T>(value: T) => ({ result: { ok: true as const, value } })
    const api = {
      sessions: {
        list: async () => ok({
          items: [
            { sessionId: 'session-user', updatedAt: 1, running: false, blank: false, cwd: project },
            { sessionId: 'session-bot', updatedAt: 2, running: false, blank: false, cwd: project },
          ],
        }),
      },
      workspace: {
        list: async () => ok({
          items: [{
            workspaceId: 'workspace-1',
            path: project,
            title: 'Workspace',
            sessionIds: [],
          }],
          archivedSessionIds: [],
        }),
      },
    }
    const adapter = new DshChatAdapter(api as never, database, undefined, undefined,
      async () => new Set(['session-bot']))
    const principal: DevicePrincipal = {
      kind: 'device',
      id: 'phone',
      name: 'Phone',
      scopes: new Set(['chat.read', 'chat.write']),
      rootIds: new Set([root.id]),
      allowAllPaths: false,
    }
    const sessions = await adapter.listSessions(principal)
    expect(sessions.map(item => item.id)).toEqual(['session-user'])
    await expect(adapter.isSessionAuthorized(principal, 'session-bot')).resolves.toBe(false)
    await expect(adapter.isSessionAuthorized(principal, 'session-user')).resolves.toBe(true)
    // DS Bot 自己的读写面仍要能看见这批会话（授权根判定不受普通会话隐藏影响）。
    await expect(adapter.isSessionAuthorized(principal, 'session-bot', { includeHidden: true })).resolves.toBe(true)
  })
})
