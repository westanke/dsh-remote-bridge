import { describe, expect, it } from 'vitest'
import type { DshChatAdapter } from '../src/host/chat-adapter.ts'
import {
  QUESTIONS_MAX_PAGES,
  QUESTIONS_PAGE_SIZE,
  questionsFromEvents,
  scanUserQuestions,
} from '../src/host/history-questions.ts'
import { ApiError } from '../src/host/errors.ts'
import { MobileBasicFrames } from '../src/host/ws-basic.ts'
import type { ClientFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import type { Principal } from '../src/shared/contracts.ts'

/**
 * `history-questions` 帧（能力位 `history-questions-v1`，2026-12-02）的两层测试。
 *
 * 为什么要这一帧：手机端「正文目录」只要每轮那句提问，历史里却只有整段事件流 ——
 * 客户端为此逐页往前扫 32 页 × 200 条、把工具输出全读进内存再丢掉（用户报
 * 「读取全部轮次很慢」）。抽取判据必须与客户端 `dsh-Chat` 的
 * `app/lib/bridge/history_page.dart` 逐字对齐，否则同一份历史会出现两种轮数。
 *
 * 这里钉三件事：
 * 1. 判据（`questionsFromEvents`）—— 注入内容不是提问、双层包装要拆、空消息不算一轮；
 * 2. 分页（`scanUserQuestions`）—— 升序、游标、上限、「内核不认 beforeSeq 不能死循环」；
 * 3. 帧面（`MobileBasicFrames.historyQuestions`）—— 缺参数回 error 帧、缺 scope 抛 403、
 *    拿到的条目原样发出去。
 */

const principal = {
  kind: 'device',
  id: 'dev-1',
  scopes: new Set(['chat.read']),
  rootIds: new Set(['root-1']),
} as unknown as Principal

const noReadPrincipal = {
  kind: 'device',
  id: 'dev-1',
  scopes: new Set(['files.read']),
  rootIds: new Set(['root-1']),
} as unknown as Principal

type Source = { kind?: string }
interface EventOptions {
  /** 事件类型，默认 `user/message`（本帧唯一的候选）。 */
  type?: string
  /** `data.source.kind`：缺省 = 真提问，其余值是桥自己注入的上下文。 */
  source?: Source
  /** content 直接给字符串（历史里真的两种都存在）。 */
  stringContent?: string
  content?: unknown[]
  /** 再套一层 `{type:'event', event:{…}}`（REST/事件流里是双层包装）。 */
  wrapped?: boolean
  time?: number
}

function event(seq: number, options: EventOptions = {}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    type: options.type ?? 'user/message',
    seq,
    time: options.time ?? 1_700_000_000_000 + seq,
    data: {
      role: 'user',
      content: options.stringContent === undefined
        ? options.content ?? [{ type: 'text', text: `问题 ${seq}` }]
        : options.stringContent,
      ...(options.source === undefined ? {} : { source: options.source }),
    },
  }
  return options.wrapped === true ? { type: 'event', event: body } : body
}

/** 一页历史夹具：`pages` 是「往后（更旧）走」的顺序。 */
function pagedHistory(pages: Array<{ events: unknown[]; hasMore: boolean }>): DshChatAdapter & { calls: unknown[] } {
  const calls: unknown[] = []
  let page = 0
  return {
    calls,
    history: async (_principal: Principal, _sessionId: string, options: unknown) => {
      calls.push(options)
      const next = pages[page] ?? { events: [], hasMore: false }
      page += 1
      return { events: next.events, hasMore: next.hasMore }
    },
  } as unknown as DshChatAdapter & { calls: unknown[] }
}

function seqOf(value: unknown): number {
  const record = value as { seq?: unknown }
  return typeof record.seq === 'number' ? record.seq : 0
}

/**
 * 按内核真实口径造历史：`sessions.history` 收 `beforeSeq` 就只回**严格更旧**的那一段，
 * 每页 `maxMessages` 条，后面还有就 `hasMore: true`。真实历史是「最新在前」，
 * 所以这里按 seq 降序排好再切页 —— 页内顺序也是降序，正好用来钉「对外仍要升序」。
 */
function kernelHistory(events: unknown[]): DshChatAdapter & { calls: Array<{ beforeSeq?: number }> } {
  const calls: Array<{ beforeSeq?: number }> = []
  const ordered = [...events].sort((left, right) => seqOf(right) - seqOf(left))
  return {
    calls,
    history: async (_principal: Principal, _sessionId: string, options: { beforeSeq?: number; maxMessages?: number }) => {
      calls.push(options)
      const newer = options.beforeSeq === undefined ? ordered : ordered.filter(event => seqOf(event) < (options.beforeSeq ?? 0))
      const page = newer.slice(0, options.maxMessages ?? 200)
      return { events: page, hasMore: newer.length > page.length }
    },
  } as unknown as DshChatAdapter & { calls: Array<{ beforeSeq?: number }> }
}

/** 1..count 共 count 条真实提问（seq 越小越旧）。 */
function questions1To(count: number): unknown[] {
  return Array.from({ length: count }, (_unused, index) => event(index + 1))
}

function scanWith(chat: DshChatAdapter, limits: Record<string, unknown> = {}) {
  return scanUserQuestions(
    async beforeSeq => {
      const page = await chat.history(principal, 's1', {
        maxMessages: QUESTIONS_PAGE_SIZE,
        compact: true,
        ...(beforeSeq === undefined ? {} : { beforeSeq }),
      })
      return { events: page.events, hasMore: page.hasMore }
    },
    limits,
  )
}

describe('questionsFromEvents', () => {
  it('keeps only real user questions and drops injected context', () => {
    const questions = questionsFromEvents([
      event(1),
      event(2, { source: { kind: 'runtime-context' } }),
      event(3, { source: { kind: 'skill-catalog' } }),
      event(4, { source: { kind: 'time-context' } }),
      event(5, { source: { kind: 'agent-instructions' } }),
      event(6),
    ])
    expect(questions.map(question => question.seq)).toEqual([1, 6])
  })

  it('unwraps the double envelope the event stream uses', () => {
    const [question] = questionsFromEvents([event(7, { wrapped: true })])
    expect(question).toMatchObject({ seq: 7, text: '问题 7' })
    expect(question?.time).toBe(1_700_000_000_007)
  })

  it('reads string content as well as text parts', () => {
    const questions = questionsFromEvents([
      event(9, { stringContent: '  直接给的字符串  ' }),
      event(10, { content: [{ type: 'text', text: '一行' }, { type: 'text', text: '两行' }] }),
    ])
    expect(questions.map(question => question.text)).toEqual(['直接给的字符串', '一行\n两行'])
  })

  it('counts images, keeps image-only questions, and drops empty ones', () => {
    const questions = questionsFromEvents([
      event(11, { content: [{ type: 'image' }, { type: 'image' }] }),
      event(12, { content: [{ type: 'text', text: '   ' }] }),
      event(13, { content: [] }),
      event(14, { content: [{ type: 'reasoning', text: '不该算进提问' }] }),
    ])
    expect(questions).toHaveLength(1)
    expect(questions[0]).toMatchObject({ seq: 11, text: '', images: 2 })
  })

  it('clamps long text by code points and marks it truncated', () => {
    const long = '问'.repeat(450)
    const [question] = questionsFromEvents([event(15, { stringContent: long })])
    expect(question?.text).toHaveLength(200)
    expect(question?.truncated).toBe(true)
    // 码位截断：切在代理对中间会编出半个字符，`[...text]` 不会。
    expect(question?.text).toBe('问'.repeat(200))
  })

  it('ignores other event types and malformed events', () => {
    const questions = questionsFromEvents([
      { type: 'assistant/message', seq: 20, data: { content: [{ type: 'text', text: '回复' }] } },
      { type: 'tool/call', seq: 21, data: {} },
      { type: 'user/message', data: { content: [{ type: 'text', text: '没有 seq' }] } },
      { type: 'user/message', seq: '五', data: { content: [{ type: 'text', text: 'seq 不是数字' }] } },
      null,
      'nope',
    ])
    expect(questions).toEqual([])
  })

  it('keeps the order events arrive in (paging sorts, this does not)', () => {
    // 单页内不动顺序：内核给的是「最新在前」，排序是 scanUserQuestions 的职责。
    const questions = questionsFromEvents([event(30), event(28), event(29)])
    expect(questions.map(question => question.seq)).toEqual([30, 28, 29])
  })
})

describe('scanUserQuestions', () => {
  it('walks pages backwards and returns one ascending list', async () => {
    const result = await scanWith(kernelHistory([...questions1To(250), event(251, { type: 'assistant/message' })]))
    const seqs = result.questions.map(question => question.seq)
    // 250 条提问分两页（200 + 50），对外仍是 1..250 升序。
    expect(seqs[0]).toBe(1)
    expect(seqs.at(-1)).toBe(250)
    expect(seqs).toHaveLength(250)
    expect([...seqs].sort((left, right) => left - right)).toEqual(seqs)
    expect(result.hasMore).toBe(false)
    expect(result.nextBeforeSeq).toBeUndefined()
    expect(result.scannedPages).toBe(2)
  })

  it('reports the cursor of the oldest question it actually kept', async () => {
    // 只许翻一页：还要往前就说 hasMore，游标是这一页里最旧的那条。
    const result = await scanWith(kernelHistory(questions1To(250)), { maxPages: 1 })
    expect(result.hasMore).toBe(true)
    expect(result.nextBeforeSeq).toBe(51)
    expect(result.questions[0]?.seq).toBe(51)
    expect(result.questions).toHaveLength(200)
  })

  it('keeps the newest questions when the budget runs out', async () => {
    const result = await scanWith(kernelHistory(questions1To(250)), { maxQuestions: 2 })
    expect(result.questions.map(question => question.seq)).toEqual([249, 250])
    expect(result.hasMore).toBe(true)
    // 游标落在 249 之前：客户端拿它续页，不会重复拿到 249 / 250。
    expect(result.nextBeforeSeq).toBe(249)
  })

  it('stops when the kernel keeps returning the same page (beforeSeq ignored)', async () => {
    // 内核老版本可能不认 beforeSeq：一直回同一页。桥必须自己判重，否则就是死循环。
    let calls = 0
    const result = await scanUserQuestions(
      async () => {
        calls += 1
        return { events: [event(1), event(2)], hasMore: true }
      },
      { maxPages: 5 },
    )
    expect(result.scannedPages).toBe(2)
    expect(calls).toBe(2)
    expect(result.questions.map(question => question.seq)).toEqual([1, 2])
  })

  it('honours the page cap', async () => {
    let seq = 40
    const result = await scanUserQuestions(
      async () => {
        const events = [event(seq), event(seq - 1)]
        seq -= 2
        return { events, hasMore: true }
      },
      { maxPages: 3 },
    )
    expect(result.scannedPages).toBe(3)
    expect(result.hasMore).toBe(true)
    // 每页两问、三页六问，且页内是降序进来的 → 对外仍按 seq 升序。
    expect(result.questions.map(question => question.seq)).toEqual([35, 36, 37, 38, 39, 40])
  })
})

describe('MobileBasicFrames.historyQuestions', () => {
  const frame = (fields: Record<string, unknown>): ClientFrame => ({ type: 'history-questions', ...fields }) as ClientFrame

  it('answers MISSING_PARAMS when sessionId is absent', async () => {
    const chat = pagedHistory([])
    const sink = newFrames()
    const handler = new MobileBasicFrames(chat, sink.send, principal, undefined)
    await handler.historyQuestions(frame({}))
    expect(sink.frames).toHaveLength(1)
    expect(sink.frames[0]).toMatchObject({ kind: 'error', data: { code: 'MISSING_PARAMS' } })
    expect(chat.calls).toHaveLength(0)
  })

  it('refuses a device without chat.read', async () => {
    const chat = pagedHistory([])
    const handler = new MobileBasicFrames(chat, newFrames().send, noReadPrincipal, undefined)
    await expect(handler.historyQuestions(frame({ sessionId: 's1' }))).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN_SCOPE',
    })
    expect(chat.calls).toHaveLength(0)
  })

  it('asks the kernel for a compact page and answers with the questions', async () => {
    const chat = pagedHistory([{ events: [event(2), event(3, { source: { kind: 'runtime-context' } })], hasMore: false }])
    const sink = newFrames()
    const handler = new MobileBasicFrames(chat, sink.send, principal, undefined)
    await handler.historyQuestions(frame({ sessionId: 's1' }))

    // 内部每页固定 200 条 + 摘要投影：只为抽前 200 个字，不该把工具输出整段读进来。
    expect(chat.calls[0]).toEqual({ maxMessages: QUESTIONS_PAGE_SIZE, compact: true })
    expect(sink.frames).toHaveLength(1)
    expect(sink.frames[0]).toMatchObject({
      kind: 'history-questions',
      data: { sessionId: 's1', hasMore: false, scannedPages: 1 },
    })
    const data = (sink.frames[0]?.data ?? {}) as { questions?: Array<{ seq: number }> }
    expect(data.questions?.map(question => question.seq)).toEqual([2])
  })

  it('passes the client cursors through', async () => {
    const chat = pagedHistory([{ events: [event(4)], hasMore: false }])
    const handler = new MobileBasicFrames(chat, newFrames().send, principal, undefined)
    await handler.historyQuestions(frame({ sessionId: 's1', beforeSeq: 9, maxQuestions: 40, maxPages: 2 }))
    expect(chat.calls[0]).toEqual({ beforeSeq: 9, maxMessages: QUESTIONS_PAGE_SIZE, compact: true })
  })

  it('lets an invisible session fail as the kernel says (404, no frame)', async () => {
    // 可见性判据留在内核那层：这里只许把它的错误原样抛出去，
    // 由 ws-handler 的 reportFrameError 转成 error 帧（不能吞成空列表，也不能换成 500）。
    const chat = {
      calls: [] as unknown[],
      history: async () => {
        throw new ApiError(404, 'SESSION_NOT_FOUND', 'The session is not visible to this device.')
      },
    } as unknown as DshChatAdapter
    const sink = newFrames()
    const handler = new MobileBasicFrames(chat, sink.send, principal, undefined)
    await expect(handler.historyQuestions(frame({ sessionId: 'nope' }))).rejects.toMatchObject({
      status: 404,
      code: 'SESSION_NOT_FOUND',
    })
    expect(sink.frames).toHaveLength(0)
  })

  it('clamps maxPages to the hard cap', async () => {
    let seq = 100_000
    const chat = {
      calls: [] as unknown[],
      history: async () => {
        seq -= 1
        return { events: [event(seq)], hasMore: true }
      },
    } as unknown as DshChatAdapter
    // 客户端要一万页，服务端只肯扫 200 页 —— 不能让一条帧把内核锁死。
    const sent = newFrames()
    await new MobileBasicFrames(chat, sent.send, principal, undefined).historyQuestions(
      frame({ sessionId: 's1', maxPages: 10_000 }),
    )
    expect((sent.frames[0]?.data as { scannedPages?: number } | undefined)?.scannedPages).toBe(QUESTIONS_MAX_PAGES)
  })
})

function newFrames(): { frames: ServerFrame[]; send: (frame: ServerFrame) => void } {
  const frames: ServerFrame[] = []
  return { frames, send: (frame: ServerFrame) => { frames.push(frame) } }
}
