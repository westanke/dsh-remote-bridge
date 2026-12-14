/**
 * DS Bot 只读桥接的白名单与裁剪（issue IL2S3S）。
 *
 * 纯函数直测：参数白名单（端点/字段/大小/类型）、state 与 live 的归属隐藏、
 * 递归脱敏、notices 与 feed 事件的丢弃规则。
 */
import { describe, expect, it } from 'vitest'
import {
  DS_BOT_PAYLOAD_FIELDS,
  DS_BOT_READ_ENDPOINTS,
  filterDsBotFeedEvent,
  filterDsBotLive,
  filterDsBotNotices,
  filterDsBotState,
  normalizeDsBotCall,
  sanitizeDsBotValue,
  type DsBotVisibility,
} from '../src/host/ds-bot-filter.ts'

function visible(overrides: {
  botIds?: string[]
  roomIds?: string[]
  sessionIds?: string[]
} = {}): DsBotVisibility {
  return {
    botIds: new Set(overrides.botIds ?? ['b1']),
    roomIds: new Set(overrides.roomIds ?? ['r1']),
    sessionIds: new Set(overrides.sessionIds ?? ['s1', 's2', 'sr1']),
  }
}

describe('normalizeDsBotCall', () => {
  it('accepts every read-only endpoint and exposes only read endpoints', () => {
    expect([...DS_BOT_READ_ENDPOINTS].sort()).toEqual(
      ['avatar', 'chat', 'group-relay-replies', 'group-rows', 'group-search', 'hello', 'models', 'notices', 'room-chat', 'room-progress', 'state'].sort(),
    )
    for (const endpoint of DS_BOT_READ_ENDPOINTS) {
      expect(normalizeDsBotCall(endpoint, {}), endpoint).toMatchObject({ ok: true })
    }
    expect(normalizeDsBotCall('hello', undefined)).toEqual({ ok: true, payload: {} })
  })

  it('rejects write and unknown endpoints as ds-bot/unsupported', () => {
    for (const endpoint of ['send', 'send-message', 'chat.write', 'state-write', 'delete', '']) {
      const result = normalizeDsBotCall(endpoint, {})
      expect(result.ok, endpoint).toBe(false)
      if (!result.ok) {
        expect(result.code).toBe('ds-bot/unsupported')
        expect(result.error).toContain(endpoint)
      }
    }
  })

  it('drops unknown payload fields instead of passing them through', () => {
    expect(normalizeDsBotCall('chat', { botId: 'b1', steps: true, evil: 'x', secret: 'y' })).toEqual({
      ok: true,
      payload: { botId: 'b1', steps: true },
    })
    expect(normalizeDsBotCall('hello', { anything: 1 })).toEqual({ ok: true, payload: {} })
    expect(Object.keys(DS_BOT_PAYLOAD_FIELDS).sort()).toEqual(
      ['avatar', 'chat', 'group-relay-replies', 'group-rows', 'group-search', 'hello', 'models', 'notices', 'room-chat', 'room-progress', 'state'].sort(),
    )
  })

  it('fixes state avatars to ref regardless of client input', () => {
    expect(normalizeDsBotCall('state', {})).toEqual({ ok: true, payload: { avatars: 'ref' } })
    expect(normalizeDsBotCall('state', { avatars: 'url', evil: 1 })).toEqual({
      ok: true,
      payload: { avatars: 'ref' },
    })
  })

  it('rejects non-object payloads with ds-bot/invalid-params', () => {
    for (const payload of [null, 'x', 42, true, []]) {
      const result = normalizeDsBotCall('chat', payload)
      expect(result, JSON.stringify(payload)).toEqual({
        ok: false,
        code: 'ds-bot/invalid-params',
        error: 'DS Bot call payload must be an object',
      })
    }
  })

  it('rejects payloads over 16KB with ds-bot/payload-too-large', () => {
    const result = normalizeDsBotCall('chat', { botId: 'x'.repeat(16 * 1024 + 1) })
    expect(result).toEqual({
      ok: false,
      code: 'ds-bot/payload-too-large',
      error: 'DS Bot call payload is too large',
    })
    // 未知字段也计入体积（不会因为会被丢弃就先跳过体积检查）。
    expect(normalizeDsBotCall('hello', { junk: 'x'.repeat(16 * 1024 + 1) })).toMatchObject({
      ok: false,
      code: 'ds-bot/payload-too-large',
    })
  })

  it('validates field types per endpoint', () => {
    expect(normalizeDsBotCall('chat', { steps: true })).toEqual({ ok: true, payload: { steps: true } })
    expect(normalizeDsBotCall('chat', { steps: 'yes' })).toMatchObject({
      ok: false,
      code: 'ds-bot/invalid-params',
    })
    expect(normalizeDsBotCall('chat', { botId: 'b1' })).toEqual({ ok: true, payload: { botId: 'b1' } })
    for (const botId of ['', 42, null, 'x'.repeat(8 * 1024 + 1)]) {
      expect(normalizeDsBotCall('chat', { botId })).toMatchObject({
        ok: false,
        code: 'ds-bot/invalid-params',
      })
    }
    expect(normalizeDsBotCall('room-chat', { roomId: 'r1' })).toEqual({
      ok: true,
      payload: { roomId: 'r1' },
    })
    expect(normalizeDsBotCall('avatar', { botId: 'b1' })).toEqual({
      ok: true,
      payload: { botId: 'b1' },
    })
    expect(normalizeDsBotCall('avatar', { roomId: 'r1' })).toEqual({
      ok: true,
      payload: { roomId: 'r1' },
    })
  })

  it('validates notices boot and since cursor', () => {
    expect(normalizeDsBotCall('notices', { boot: 'b', since: 5, after: 2 })).toEqual({
      ok: true,
      payload: { boot: 'b', since: 5 },
    })
    for (const since of [-1, 1.5, '5', null, {}]) {
      expect(normalizeDsBotCall('notices', { since })).toMatchObject({ ok: false, code: 'ds-bot/invalid-params' })
    }
    expect(normalizeDsBotCall('notices', { boot: 7 })).toEqual({ ok: true, payload: { boot: 7 } })
    expect(normalizeDsBotCall('notices', { boot: null })).toEqual({ ok: true, payload: { boot: null } })
    for (const boot of ['', 'x'.repeat(513), {}, true]) {
      expect(normalizeDsBotCall('notices', { boot })).toMatchObject({
        ok: false,
        code: 'ds-bot/invalid-params',
      })
    }

    expect(normalizeDsBotCall('chat', {
      botId: 'b1',
      cursor: { page: 1, label: 'x', flag: true, last: null },
    })).toEqual({
      ok: true,
      payload: { botId: 'b1', cursor: { page: 1, label: 'x', flag: true, last: null } },
    })
    for (const cursor of [
      'not-an-object',
      { 'bad-key': 1 },
      { page: { nested: 1 } },
      { page: Infinity },
      { label: 'x'.repeat(513) },
      { openCounts: { a: 1 } },
      Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`k${i}`, i])),
      Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`key${i}`, i])),
    ]) {
      expect(normalizeDsBotCall('chat', { botId: 'b1', cursor }), JSON.stringify(cursor)).toMatchObject({
        ok: false,
        code: 'ds-bot/invalid-params',
      })
    }

    expect(normalizeDsBotCall('room-chat', {
      roomId: 'r1',
      after: { openCounts: { a: 1, b: 2 }, cursor: 'c' },
    })).toEqual({
      ok: true,
      payload: { roomId: 'r1', after: { openCounts: { a: 1, b: 2 }, cursor: 'c' } },
    })
    for (const openCounts of [
      { a: -1 },
      { a: 1.5 },
      { a: '1' },
      Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 1])),
    ]) {
      expect(normalizeDsBotCall('room-chat', { roomId: 'r1', after: { openCounts } })).toMatchObject({
        ok: false,
        code: 'ds-bot/invalid-params',
      })
    }
  })
})

describe('sanitizeDsBotValue', () => {
  it('recursively removes sensitive keys and records owned by hidden entities', () => {
    const raw = {
      ok: 1,
      secrets: 'x',
      nested: { token: 't', keep: true, deeper: { password: 'p', hits: 2 } },
      hiddenBySession: { sessionId: 'sx', text: 'no' },
      visibleBySession: { sessionId: 's1', text: 'yes', apiKey: 'k' },
      hiddenByBot: { botId: 'b2' },
      hiddenByRoom: { roomId: 'r2' },
      hiddenByChat: { chatId: 'b2' },
      visibleByChat: { chatId: 'r1' },
      list: [{ sessionId: 's1', a: 1 }, { sessionId: 'sx', a: 2 }, 'plain'],
      approvalLike: { ownerSessionId: 's1', lineageSessionIds: ['s1'], keep: 1 },
    }
    expect(sanitizeDsBotValue(raw, visible())).toEqual({
      ok: 1,
      nested: { keep: true, deeper: { hits: 2 } },
      visibleBySession: { sessionId: 's1', text: 'yes' },
      visibleByChat: { chatId: 'r1' },
      list: [{ sessionId: 's1', a: 1 }, 'plain'],
      approvalLike: { keep: 1 },
    })
  })
})

describe('filterDsBotState', () => {
  const raw = {
    revision: 7,
    workspaceId: 'w1',
    mainBotId: 'b2',
    mainBotIds: ['b1', 'b2'],
    liveKey: 'lk',
    bots: [
      {
        id: 'b1',
        sessionId: 's1',
        parts: ['s1', 's2'],
        cleanParts: ['s2'],
        token: 't',
        nestedHidden: { sessionId: 'sx', x: 1 },
        nestedBotHidden: { botId: 'b2' },
        meta: { password: 'p', ok: 1 },
      },
      { id: 'b2', sessionId: 'sx' },
      { id: 'b3', sessionId: 's1' },
    ],
    rooms: [
      {
        id: 'r1',
        sessionId: 'sr1',
        parts: ['s1'],
        memberSessions: { u1: 's2' },
        secrets: 's',
        nested: { roomId: 'r2' },
      },
      { id: 'r2', sessionId: 'sx' },
    ],
    agents: [
      { sessionId: 's1', name: 'a1' },
      { sessionId: 'sx', name: 'a2' },
      { id: 's2', name: 'a3' },
      { sessionId: 'sx2', name: 'a4' },
    ],
    sections: [
      { title: 'sec', token: 'x', keep: true },
      { title: 'hidden', sessionId: 'sx' },
    ],
    questions: {
      s1: [{ q: 1 }],
      sx: [{ q: 2 }],
      s2: [{ q: 3, hiddenRef: { sessionId: 'sx' } }],
    },
    views: { s1: { a: 1 }, sx: { a: 2 } },
    resolvedViews: { s1: { a: 1 }, sx: { a: 2 } },
    closedCards: { s1: { a: 1 }, sx: { a: 2 } },
    exchangeTurns: { s1: [], sx: [] },
    btwCards: { b1: { x: 1 }, b2: { x: 2 }, s1: { x: 3 } },
    sideChats: { b1: { x: 1 }, b2: { x: 2 }, s1: { x: 3 } },
    approvalReviews: [
      { id: 'ar1', sessionId: 's1' },
      { id: 'ar2', sessionId: 'sx' },
      { id: 'ar3', botId: 'b1' },
      { id: 'ar4', roomId: 'r1' },
      { id: 'ar6', chatId: 'b2' },
      { id: 'ar7', chatId: 'r1' },
    ],
    work: {
      bots: { b1: { x: 1 }, b2: { x: 2 }, s1: { x: 3 }, sx: { x: 4 } },
      agents: { s1: { x: 1 }, sx: { x: 2 } },
      canBackground: { s2: true, sx: true },
      rooms: { r1: {}, r2: {} },
      delegations: { r1: {}, r2: {} },
      activeRooms: ['r1', 'r2'],
      approvals: [
        { id: 'w1', sessionId: 's1' },
        { id: 'w2', sessionId: 'sx' },
      ],
      paused: [
        { id: 'p1', from: 'b1', to: 'b1' },
        { id: 'p2', from: 'b1', to: 'b2' },
        { id: 'p3', from: 'b2', to: 'b1' },
        { id: 'p4', from: null, to: 'r1' },
        { id: 'p5', from: 'b1', to: 'r2' },
        { id: 'p6', from: null, to: 'b1', roomId: 'r1' },
        { id: 'p7', from: 'b1', to: 'b1', roomId: 'r2' },
        { id: 'p8', from: 'b1', to: 's1', token: 't' },
      ],
      waiting: {
        b1: {
          bots: ['b1', 'b2'],
          rooms: ['r1', 'r2'],
          for: ['b1', 'r2'],
          waits: [
            { to: 'b1' },
            { to: 'b2' },
            { room: 'r1' },
            { room: 'r2' },
            { for: 'b1' },
            { for: 'r2' },
            { to: 'r1' },
          ],
        },
        b2: { bots: ['b2'] },
      },
      turns: { s1: [], sx: [] },
      steered: { s1: {}, sx: {} },
      unknownWorkField: 'drop',
    },
    inbox: {
      items: [
        { sessionId: 's1', group: 'g1' },
        { botId: 'b1', group: 'g1' },
        { roomId: 'r1', group: 'g2' },
        { sessionId: 'sx', group: 'g2' },
        { sessionId: 's1', group: 'g3' },
      ],
      counts: { g1: 99, g2: 99, g3: 5, g4: 7 },
    },
    activity: { b1: { a: 1 }, b2: { a: 2 }, r1: { a: 3 }, r2: { a: 4 }, s1: { a: 5 } },
    botTails: { b1: 'x', b2: 'y', r1: 'z' },
    memoryNews: { b1: [], b2: [], r1: [] },
    memoryReviews: { b1: {}, b2: {} },
    learning: { b1: {}, b2: {} },
    learningSettled: { b1: {}, b2: {} },
    browserHolds: { b1: {}, b2: {}, r1: {} },
    readOnly: { value: true, token: 't' },
    computerLive: {
      bots: { b1: {}, b2: {} },
      leases: [{ id: 'l1', botId: 'b1' }, { id: 'l2', botId: 'b2' }],
      cursors: { b1: {}, b2: {} },
      asks: { b1: {}, b2: {} },
      holds: { b1: {}, b2: {}, r1: {} },
      extra: 'drop',
    },
    computer: { enabled: true, token: 't', paths: ['/secret'] },
    browser: { url: 'http://x', token: 't' },
    memory: { token: 't', ok: 1 },
    prefs: { theme: 'dark', password: 'p' },
    models: { m: 1 },
    colors: { c: 'red' },
    capabilities: [
      {
        name: 'visible-skill', kind: 'skill', description: 'ok', createdBy: 'b1',
        args: { secret: 's' }, env: { TOKEN: 't' }, content: 'private prompt', headers: { a: 'b' },
      },
      { name: 'hidden-skill', kind: 'skill', createdBy: 'b2', content: 'hidden prompt' },
      { name: 'builtin', kind: 'tool', createdBy: null, url: 'http://x', items: [1] },
      { name: 'no-owner', kind: 'tool', description: 'global' },
    ],
    // 明确不传的顶层字段
    secrets: { token: 't' },
    secretRequests: [],
    connectorRequests: [],
    mailRequests: [],
    privateArchives: [],
    im: { connections: [] },
    unknownTopField: { x: 1 },
  }

  it('rebuilds state from the whitelist and drops the excluded top-level fields', () => {
    const out = filterDsBotState(raw, visible())
    for (const key of ['secrets', 'secretRequests', 'connectorRequests', 'mailRequests', 'privateArchives', 'im', 'unknownTopField']) {
      expect(out, key).not.toHaveProperty(key)
    }
    expect(out.revision).toBe(7)
    expect(out.workspaceId).toBe('w1')
    expect(out.mainBotId).toBeNull()
    expect(out.mainBotIds).toEqual(['b1'])
    expect(out.liveKey).toBe('lk')
    expect(out.computer).toEqual({ enabled: true })
    expect(out.browser).toEqual({ url: 'http://x' })
    expect(out.memory).toEqual({ ok: 1 })
    expect(out.prefs).toEqual({ theme: 'dark' })
    expect(out.capabilities).toEqual([
      { name: 'visible-skill', kind: 'skill', description: 'ok', createdBy: 'b1' },
      { name: 'builtin', kind: 'tool', createdBy: null },
      { name: 'no-owner', kind: 'tool', description: 'global' },
    ])
  })

  it('keeps only visible bots/rooms/agents and scrubs nested hidden refs and sensitive keys', () => {
    const out = filterDsBotState(raw, visible())
    expect(out.bots).toEqual([
      {
        id: 'b1',
        sessionId: 's1',
        parts: ['s1', 's2'],
        cleanParts: ['s2'],
        meta: { ok: 1 },
      },
    ])
    expect(out.rooms).toEqual([
      {
        id: 'r1',
        sessionId: 'sr1',
        parts: ['s1'],
        memberSessions: { u1: 's2' },
      },
    ])
    expect(out.agents).toEqual([
      { sessionId: 's1', name: 'a1' },
      { id: 's2', name: 'a3' },
    ])
    expect(out.sections).toEqual([{ title: 'sec', keep: true }])
  })

  it('filters session/bot keyed views and owned arrays', () => {
    const out = filterDsBotState(raw, visible())
    expect(out.questions).toEqual({ s1: [{ q: 1 }], s2: [{ q: 3 }] })
    for (const key of ['views', 'resolvedViews', 'closedCards', 'exchangeTurns']) {
      expect(Object.keys(out[key] as object), key).toEqual(['s1'])
    }
    expect(Object.keys(out.btwCards as object).sort()).toEqual(['b1'])
    expect(Object.keys(out.sideChats as object).sort()).toEqual(['b1'])
    expect(out.approvalReviews).toEqual([
      { id: 'ar1', sessionId: 's1' },
      { id: 'ar3', botId: 'b1' },
      { id: 'ar4', roomId: 'r1' },
      { id: 'ar7', chatId: 'r1' },
    ])
  })

  it('filters every live field merged into state', () => {
    const out = filterDsBotState(raw, visible())
    expect(out.work).toEqual({
      bots: { b1: { x: 1 }, s1: { x: 3 } },
      agents: { s1: { x: 1 } },
      canBackground: { s2: true },
      rooms: { r1: {} },
      delegations: { r1: {} },
      activeRooms: ['r1'],
      approvals: [{ id: 'w1', sessionId: 's1' }],
      paused: [
        { id: 'p1', from: 'b1', to: 'b1' },
        { id: 'p4', from: null, to: 'r1' },
        { id: 'p6', from: null, to: 'b1', roomId: 'r1' },
      ],
      waiting: {
        b1: {
          bots: ['b1'],
          rooms: ['r1'],
          for: ['b1'],
          waits: [{ to: 'b1' }, { room: 'r1' }, { for: 'b1' }, { to: 'r1' }],
        },
      },
      turns: { s1: [] },
      steered: { s1: {} },
    })
    expect(out.inbox).toEqual({
      items: [
        { sessionId: 's1', group: 'g1' },
        { botId: 'b1', group: 'g1' },
        { roomId: 'r1', group: 'g2' },
        { sessionId: 's1', group: 'g3' },
      ],
      count: 4,
      counts: { g1: 2, g2: 1, g3: 1, g4: 0 },
    })
    expect(Object.keys(out.activity as object).sort()).toEqual(['b1', 'r1'])
    expect(Object.keys(out.botTails as object).sort()).toEqual(['b1', 'r1'])
    expect(Object.keys(out.memoryNews as object).sort()).toEqual(['b1', 'r1'])
    expect(Object.keys(out.memoryReviews as object).sort()).toEqual(['b1'])
    expect(Object.keys(out.learning as object).sort()).toEqual(['b1'])
    expect(Object.keys(out.learningSettled as object).sort()).toEqual(['b1'])
    expect(Object.keys(out.browserHolds as object).sort()).toEqual(['b1'])
    expect(out.readOnly).toEqual({ value: true })
    expect(out.computerLive).toEqual({
      bots: { b1: {} },
      leases: [{ id: 'l1', botId: 'b1' }],
      cursors: { b1: {} },
      asks: { b1: {} },
      holds: { b1: {}, r1: {} },
    })
  })

  it('returns an empty object for non-record state and empty collections for wrong types', () => {
    expect(filterDsBotState(null, visible())).toEqual({})
    expect(filterDsBotState([], visible())).toEqual({})
    expect(filterDsBotState({ bots: {}, rooms: 'x', agents: 1, questions: [] }, visible())).toEqual({
      bots: [],
      rooms: [],
      agents: [],
      questions: {},
    })
  })
})

describe('filterDsBotLive', () => {
  const raw = {
    activity: { b1: { a: 1 }, b2: { a: 2 }, r1: { a: 3 }, r2: { a: 4 }, s1: { a: 5 } },
    memoryNews: { b1: [], b2: [], r1: [] },
    memoryReviews: { b1: {}, b2: {} },
    learning: { b1: {}, b2: {} },
    learningSettled: { b1: {}, b2: {} },
    work: { bots: { b1: {}, b2: {} }, rooms: { r1: {}, r2: {} } },
    readOnly: { flag: true, token: 't' },
    computerLive: { bots: { b1: {}, b2: {} }, extra: 'drop' },
    browserHolds: { b1: {}, b2: {}, r1: {} },
    inbox: { items: [{ sessionId: 's1' }, { sessionId: 'sx' }] },
    botTails: { b1: 'x', b2: 'y', r1: 'z' },
    userQuestions: { should: 'drop' },
    sessionQueues: [],
    phone: { pairing: 'secret' },
    alwaysAllow: [],
    unknownLiveField: 1,
  }

  it('keeps only the live whitelist and filters each field by visibility', () => {
    const out = filterDsBotLive(raw, visible())
    expect(Object.keys(out).sort()).toEqual([
      'activity', 'botTails', 'browserHolds', 'computerLive', 'inbox',
      'learning', 'learningSettled', 'memoryNews', 'memoryReviews', 'readOnly', 'work',
    ])
    expect(Object.keys(out.activity as object).sort()).toEqual(['b1', 'r1'])
    expect(Object.keys(out.memoryNews as object).sort()).toEqual(['b1', 'r1'])
    expect(Object.keys(out.memoryReviews as object).sort()).toEqual(['b1'])
    expect(Object.keys(out.learning as object).sort()).toEqual(['b1'])
    expect(Object.keys(out.learningSettled as object).sort()).toEqual(['b1'])
    expect(Object.keys(out.work as object).sort()).toEqual(['bots', 'rooms'])
    expect((out.work as { bots: object }).bots).toEqual({ b1: {} })
    expect((out.work as { rooms: object }).rooms).toEqual({ r1: {} })
    expect(out.readOnly).toEqual({ flag: true })
    expect(out.computerLive).toEqual({ bots: { b1: {} } })
    expect(Object.keys(out.browserHolds as object).sort()).toEqual(['b1'])
    expect(out.inbox).toEqual({ items: [{ sessionId: 's1' }], count: 1 })
    expect(Object.keys(out.botTails as object).sort()).toEqual(['b1', 'r1'])
    expect(out).not.toHaveProperty('userQuestions')
    expect(out).not.toHaveProperty('sessionQueues')
    expect(out).not.toHaveProperty('phone')
    expect(out).not.toHaveProperty('alwaysAllow')
    expect(out).not.toHaveProperty('unknownLiveField')
  })

  it('returns an empty object for non-record input', () => {
    expect(filterDsBotLive(null, visible())).toEqual({})
    expect(filterDsBotLive([], visible())).toEqual({})
  })
})

describe('filterDsBotNotices', () => {
  const raw = {
    notices: [
      { id: 'n1', sessionId: 's1' },
      { id: 'n2', sessionId: 'sx' },
      { id: 'n3', botId: 'b1' },
      { id: 'n4', roomId: 'r1' },
      { id: 'n5' },
      { id: 'n6', token: 't', sessionId: 's1' },
      { id: 'n7', sessionId: '' },
      { id: 'n8', chatId: 'b2' },
      { id: 'n9', chatId: 'r1' },
      'not-a-record',
    ],
    seq: 12,
    reset: true,
    boot: { a: 1, deep: { apiKey: 'k', ok: 2 } },
    extra: 'dropped',
  }

  it('drops notices without ownership and keeps boot/seq/reset', () => {
    const out = filterDsBotNotices(raw, visible())
    expect(out.notices).toEqual([
      { id: 'n1', sessionId: 's1' },
      { id: 'n3', botId: 'b1' },
      { id: 'n4', roomId: 'r1' },
      { id: 'n6', sessionId: 's1' },
      { id: 'n9', chatId: 'r1' },
    ])
    expect(out.seq).toBe(12)
    expect(out.reset).toBe(true)
    expect(out.boot).toEqual({ a: 1, deep: { ok: 2 } })
    expect(out).not.toHaveProperty('cursor')
    expect(out).not.toHaveProperty('extra')
  })

  it('defaults to an empty notices list for non-record input', () => {
    expect(filterDsBotNotices(null, visible())).toEqual({ notices: [] })
    expect(filterDsBotNotices([], visible())).toEqual({ notices: [] })
  })
})

describe('filterDsBotFeedEvent', () => {
  it('filters live through the live whitelist', () => {
    const out = filterDsBotFeedEvent('live', {
      activity: { b1: {}, b2: {} },
      secrets: 'x',
      unknown: 'drop',
    }, visible())
    expect(out).toEqual({ activity: { b1: {} } })
  })

  it('keeps only whitelisted fields on hello and revision', () => {
    const data = {
      revision: 3,
      api: 1,
      apiMin: 1,
      boot: 'b',
      seq: 2,
      plugin: 'p',
      capabilities: { x: 1 },
      extra: 'drop',
      token: 't',
    }
    for (const event of ['hello', 'revision']) {
      expect(filterDsBotFeedEvent(event, data, visible())).toEqual({
        revision: 3,
        api: 1,
        boot: 'b',
        seq: 2,
        plugin: 'p',
        capabilities: { x: 1 },
      })
    }
    expect(filterDsBotFeedEvent('hello', null, visible())).toEqual({})
    expect(filterDsBotFeedEvent('revision', 'x', visible())).toEqual({})
  })

  it('drops notices without ownership or owned by hidden entities', () => {
    expect(filterDsBotFeedEvent('notice', { id: 'n1', sessionId: 's1', token: 't' }, visible())).toEqual({
      id: 'n1',
      sessionId: 's1',
    })
    expect(filterDsBotFeedEvent('notice', { id: 'n2', sessionId: 'sx' }, visible())).toBeUndefined()
    expect(filterDsBotFeedEvent('notice', { id: 'n3', botId: 'b2' }, visible())).toBeUndefined()
    expect(filterDsBotFeedEvent('notice', { id: 'n4' }, visible())).toBeUndefined()
    expect(filterDsBotFeedEvent('notice', 'nope', visible())).toBeUndefined()
  })

  it('filters room events and only keeps the roomId', () => {
    expect(filterDsBotFeedEvent('room', { roomId: 'r1', extra: 1 }, visible())).toEqual({ roomId: 'r1' })
    expect(filterDsBotFeedEvent('room', { roomId: 'r2' }, visible())).toBeUndefined()
    expect(filterDsBotFeedEvent('room', { roomId: 42 }, visible())).toBeUndefined()
    expect(filterDsBotFeedEvent('room', null, visible())).toBeUndefined()
  })

  it('drops unauthorized message/stream/send-confirmed events', () => {
    for (const event of ['message', 'stream', 'send-confirmed']) {
      expect(filterDsBotFeedEvent(event, { sessionId: 's1', text: 'hi', token: 't' }, visible()), event).toEqual({
        sessionId: 's1',
        text: 'hi',
      })
      expect(filterDsBotFeedEvent(event, { botId: 'b1', text: 'hi' }, visible()), event).toEqual({
        botId: 'b1',
        text: 'hi',
      })
      expect(filterDsBotFeedEvent(event, { sessionId: 'sx', text: 'no' }, visible()), event).toBeUndefined()
      expect(filterDsBotFeedEvent(event, { botId: 'b2', text: 'no' }, visible()), event).toBeUndefined()
      expect(filterDsBotFeedEvent(event, { roomId: 'r2', text: 'no' }, visible()), event).toBeUndefined()
      expect(filterDsBotFeedEvent(event, { chatId: 'b2', text: 'no' }, visible()), event).toBeUndefined()
      expect(filterDsBotFeedEvent(event, null, visible()), event).toBeUndefined()
    }
  })

  it('drops unknown events instead of guessing ownership', () => {
    for (const event of ['typing', 'presence', 'evil', '']) {
      expect(filterDsBotFeedEvent(event, { sessionId: 's1', x: 1 }, visible()), event).toBeUndefined()
    }
  })
})
