import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { FALLBACK_PERMISSION_CATALOG, createDsh02ApiProxy, handoffLocaleOf, type Dsh02HostServices } from '../src/host/dsh-0.2-bridge.ts'
import { createKernelEndpointCatalog } from '../src/host/bridge/kernel-endpoints.ts'

/**
 * Contract tests for the DSH 0.2.x bridge.
 *
 * These pin the two behaviours that cannot be checked by the plugin's other
 * suites because they only exist in the bridge: the approval answerer
 * waterfall, and the merge that turns the 0.2.x configurable-provider
 * directory into the `{ active, settingsNs, settingsPath }` rows the settings
 * page renders.
 */

type Listener = (...args: any[]) => unknown

/** 内核 RemoteError 的最小桩：unwrapped 后它的 code/message 会原样透传给 RPC。 */
class RemoteErrorStub extends Error {
  constructor(public code: string, message: string) {
    super(message)
    this.name = 'RemoteError'
  }
}

function makeHost() {
  const handlers = new Map<string, Listener[]>()
  const host = {
    sessionController: {
      list: vi.fn(async () => ({ items: [] })),
      create: vi.fn(async () => ({ sessionId: 'session-1' })),
      follow: vi.fn(() => (async function* () {
        yield { type: 'snapshot', cursor: 0, records: [], hasMore: false }
      })()),
      page: vi.fn(async () => ({ records: [], hasMore: false })),
      prompt: vi.fn(async () => ({ accepted: true as const })),
      cancel: vi.fn(() => ({ accepted: true as const })),
      rename: vi.fn(async () => ({ title: 't', seq: 1 })),
      fork: vi.fn(async () => ({ sessionId: 'session-2' })),
      selectModel: vi.fn(async () => ({ selected: {} })),
      projections: vi.fn(async () => ({ asOfSeq: 0, values: {} })),
      resolveAgent: vi.fn(async () => ({ sessionId: 'session-1' })),
      // 主机端取附件的正路（名字就是 attachment，不是客户端契约里的 readAttachment）。
      // 0.2.2 起请求必须带**完整 ref**（内核不再代查引用）；桥侧先从历史里摘 ref。
      // 返回 base64 —— 桥负责解码成 Uint8Array。
      attachment: vi.fn(async (request: { sessionId: string; attachment: { attachmentId: string; mediaType: string; bytes: number; width: number; height: number } }) => ({
        attachment: { mediaType: request.attachment.mediaType, bytes: request.attachment.bytes, width: request.attachment.width, height: request.attachment.height },
        data: Buffer.from([1, 2, 3]).toString('base64'),
      })),
    },
    workspaceController: {
      create: vi.fn(async () => ({ workspace: {}, created: true })),
      rename: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({ deleted: true })),
      archiveSession: vi.fn(async () => ({ archivedSessionIds: [] })),
    },
    workspaceRegistry: {
      list: vi.fn(() => []),
      // 内核（`WorkspaceRegistry`）用 getter 暴露注册表级归档集合，chat-adapter
      // 靠它把已归档会话从列表里滤掉。桩里默认是空集合，与全新安装一致。
      archivedSessionIds: [] as string[],
    },
    settingsController: {
      describe: vi.fn(() => ({ writable: true, hasDocument: false, namespaces: [] })),
      mutate: vi.fn(async () => ({})),
    },
    credentialsController: {
      describe: vi.fn(async () => ({})),
      set: vi.fn(async () => undefined),
      unset: vi.fn(async () => undefined),
    },
    agentPresets: {
      list: vi.fn(async () => []),
      remoteExportList: vi.fn(async () => ({ presets: [], authorable: false, hasDocument: false })),
      select: vi.fn(async () => 'standard'),
    },
    // 0.3.0-rc.1 起模型目录在这个可选服务上（issue #36）；缺了它模型视图会降级。
    modelController: {
      catalog: vi.fn(async () => ({
        default: { provider: 'p', model: 'm' },
        routableProviders: ['p'],
        groups: [],
        failures: [],
      })),
    },
    llm: {
      listProviders: vi.fn(() => [] as { id: string }[]),
      listConfigurableProviders: vi.fn(() => [] as any[]),
      discoverModels: vi.fn(async () => []),
      // 默认返回「未知元数据」：拿不准就不插手，这是图片交接的保守方向。
      // 需要确认「纯文本模型」的用例自己覆盖这个 mock。
      resolveModelInfo: vi.fn(async () => undefined as { inputModalities?: readonly string[] } | undefined),
    },
    fileUploads: {
      upload: vi.fn(async () => ({ receiptId: 'receipt-1' })),
      bindPrompt: vi.fn(() => ({ commit: vi.fn() })),
    },
    attachments: {
      readImage: vi.fn(async () => ({ ref: { mediaType: 'image/jpeg' }, data: new Uint8Array([1, 2, 3]) })),
    },
    on(event: string, listener: Listener, options?: { prepend?: boolean }): () => void {
      const list = handlers.get(event) ?? []
      // 忠实模拟 Cordis 4.0.2 `EventsService.on`（vendor/cordis/src/events.ts:255）：
      // `const method = options.prepend ? 'unshift' : 'push'`。
      // 不模拟这一条，`{ prepend: true }` 写错或被删掉测试都不会红 —— 那正是
      // 「钩子排在链尾 → 永远不被调用」这个 bug 能活到今天的原因。
      if (options?.prepend === true) list.unshift(listener)
      else list.push(listener)
      handlers.set(event, list)
      return () => {
        const current = handlers.get(event) ?? []
        handlers.set(event, current.filter(item => item !== listener))
      }
    },
  }
  return {
    host: host as unknown as Dsh02HostServices,
    /** 监听器注册顺序（0 = 链首）。瀑布链 outermost-first，序号越小越先跑。 */
    listenerOrder(event: string): Listener[] {
      return [...(handlers.get(event) ?? [])]
    },
    emit(event: string, ...args: unknown[]): Promise<unknown>[] {
      return (handlers.get(event) ?? []).map(listener => listener(...args) as Promise<unknown>)
    },
    listenerCount(event: string): number {
      return (handlers.get(event) ?? []).length
    },
  }
}

/** Pull frames off a bridge event stream without blocking the test. */
async function nextFrame(stream: AsyncIterable<{ payload: Record<string, unknown> }>): Promise<Record<string, unknown>> {
  for await (const frame of stream) return frame.payload
  throw new Error('stream ended without a frame')
}

describe('dsh 0.2.x bridge: approval answerer', () => {
  it('registers both interaction hooks at the head of the waterfall chain', async () => {
    // 回归钉子：`approval/request` 与 `user-questions/request` 都是 waterfall
    // （cordis events.ts:225-228「a listener that does not call `next()` vetoes
    // the rest of the chain」）。不传 `{ prepend: true }` 就被 `push` 到链尾，
    // 排在官方 WebUI 的监听器之后 —— 那家自己处理掉就不调 `next()`，
    // 本钩子永远不被调用，症状是「电脑端正常、手机端一张卡都没有」且全静默。
    // 这条用例把 prepend 从「注释里写过」变成「改不掉」。
    for (const event of ['approval/request', 'user-questions/request']) {
      const { host, listenerOrder } = makeHost()
      // 先注册一个「官方 WebUI 那一类」的后置监听器，模拟它在链里排前面。
      const webui = vi.fn(async () => 'unavailable')
      host.on(event, webui)
      createDsh02ApiProxy(host)

      const chain = listenerOrder(event)
      expect(chain).toHaveLength(2)
      // 本插件的监听器必须在 webui **之前**（链首 = 最外层 = 先跑）。
      // 测试替身按 cordis 的 `options.prepend ? 'unshift' : 'push'` 忠实建模，
      // 去掉 prepend 这里立刻会红，不会静默通过。
      expect(chain[0]).not.toBe(webui)
      expect(chain[1]).toBe(webui)
    }
  })

  it('claims an approval request, republishes it, and settles from respond()', async () => {
    const { host, emit, listenerCount } = makeHost()
    const api = createDsh02ApiProxy(host)
    expect(listenerCount('approval/request')).toBe(1)

    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)

    let delegated = false
    const next = async (): Promise<string> => {
      delegated = true
      return 'unavailable'
    }
    // The waterfall listener is the host's way of asking this plugin to answer.
    // 内核真实形状：`Agent.id` 就是 SessionId（`dsh-agent-loop` 的 `this.id = id`）。
    // 这里曾经写成 `{ sessionId: 'session-1' }` —— 内核从不这样传，于是桩比现实宽容，
    // 把「手机端一张卡都收不到」的 bug 一路放行。
    const [outcomePromise] = emit('approval/request', {
      agent: { id: 'session-1' },
      toolName: 'Bash',
      reason: 'needs network',
    }, next)

    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({
      type: 'approval/requested',
      sessionId: 'session-1',
      toolName: 'Bash',
      reason: 'needs network',
    })
    expect(typeof frame.approvalId).toBe('string')
    expect(typeof frame.rpcId).toBe('string')

    const accepted = await api.respond({
      type: 'client-response',
      rpcId: frame.rpcId as string,
      result: { ok: true, value: { sessionId: 'session-1', approvalId: frame.approvalId, outcome: 'allowed-once' } },
    })
    expect(accepted).toEqual({ accepted: true })
    expect(await outcomePromise).toBe('allowed-once')
    // #13：委托在**进入时**就发出去了 —— 官方 WebUI 那条远端 answerer 必须立刻
    // 收到这次请求，电脑端的审批卡才会马上出现（旧实现攥到超时才 next()，
    // 电脑端要等 605s…6864s 才看到那张卡）。
    // 注意下游给的 `'unavailable'` 只是内核兜底值（= 这台机器上没有审批通道），
    // 不算答复，所以手机端这一答仍然是胜者。
    expect(delegated).toBe(true)
    controller.abort()
  })

  it('delegates to the next answerer when no client answers', async () => {
    const { host, emit } = makeHost()
    const api = createDsh02ApiProxy(host)

    const controller = new AbortController()
    const signal = controller.signal
    let delegated = false
    const next = async (): Promise<string> => {
      delegated = true
      return 'unavailable'
    }

    const [outcomePromise] = emit('approval/request', {
      agent: { id: 'session-1' },
      toolName: 'Bash',
      signal,
    }, next)
    // A client that never answers (or disconnects) must not strand the request.
    controller.abort()
    // 宿主中止 = 这轮审批作废。内核自己也会把 answer 与 signal 竞速、abort 时给
    // 'cancelled'（`dsh-user-approval/lib/index.js:176`），这里给同一个结论。
    expect(await outcomePromise).toBe('cancelled')
    expect(delegated).toBe(true)
  })

  it('rejects unknown and malformed responses', async () => {
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)
    expect(await api.respond({
      type: 'client-response',
      rpcId: 'no-such-request',
      result: { ok: true, value: {} },
    })).toEqual({ accepted: false, reason: 'not-pending' })
  })

  it('does not claim requests whose session cannot be identified', async () => {
    const { host, emit } = makeHost()
    createDsh02ApiProxy(host)
    let delegated = false
    const next = async (): Promise<string> => {
      delegated = true
      return 'unavailable'
    }
    const [outcomePromise] = emit('approval/request', { toolName: 'Bash' }, next)
    expect(await outcomePromise).toBe('unavailable')
    expect(delegated).toBe(true)
  })
})

describe('dsh 0.2.x bridge: user question answerer', () => {
  it('claims a front-of-house question using the kernel Agent id', async () => {
    const { host, emit, listenerCount } = makeHost()
    const api = createDsh02ApiProxy(host)
    expect(listenerCount('user-questions/request')).toBe(1)

    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)

    let delegated = false
    // 电脑端那张卡**挂在那里等人答**：不立刻给答案，App 才有机会赢这场竞速。
    // 若这里直接 resolve，race 会判「电脑端先答」，挂起项随即摘除 —— 那样测的就是
    // 「迟到作答得 not-pending」，而不是「手机端能答」。
    const next = async (): Promise<unknown> => {
      delegated = true
      return await new Promise<never>(() => {})
    }
    const questions = [{ id: 'q1', question: '继续吗？', options: [{ label: '继续' }] }]
    // 内核真实形状：Agent.id 就是 SessionId —— 这是手机端能看到提问卡的唯一前提。
    const [outcomePromise] = emit('user-questions/request', {
      agent: { id: 'session-1' },
      questions,
    }, next)

    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({ type: 'userQuestions/requested', sessionId: 'session-1', questions })
    // 先委托再竞速：进链那一刻就把这张卡交给下游，电脑端官方界面照旧能答。
    expect(delegated).toBe(true)

    const answer = { answers: [{ id: 'q1', selected: ['继续'] }] }
    const accepted = await api.userQuestions.answer({
      rpcId: 'r2',
      payload: { sessionId: 'session-1', callId: frame.callId as string, answer },
    })
    const value = accepted.result.ok ? accepted.result.value : undefined
    expect(value).toEqual({ accepted: true })
    // App 先答：交回内核的就是这次工具调用的返回值本体。
    expect(await outcomePromise).toEqual(answer)
    controller.abort()
  })

  it('cancels a bridged front-of-house question through userQuestions.cancel', async () => {
    // 永久留桥 #2（ADR-0010）：内核 `userQuestions` 只有 `answer` / `attachWait`，
    // **没有 cancel** —— 桥接管的那张前台卡片只能由桥撤销。这条用例是它的认领测试：
    // 删掉 `userQuestions.cancel` 或把它「换源」到内核，这里就会红。
    const { host, emit } = makeHost()
    const api = createDsh02ApiProxy(host)

    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)
    const next = async (): Promise<unknown> => await new Promise<never>(() => {})
    const [outcomePromise] = emit('user-questions/request', {
      agent: { id: 'session-1' },
      questions: [{ id: 'q1', question: '继续吗？', options: [{ label: '继续' }] }],
    }, next)

    // 一个迭代器读两帧：`mux` 的每个 `for await` 都是新的一次订阅，重开就丢了队列。
    const frames = stream[Symbol.asyncIterator]()
    const first = await frames.next()
    const frame = first.value.payload as { type: string; callId: string; sessionId: string }
    const cancelled = await api.userQuestions.cancel({
      rpcId: 'r2',
      payload: { sessionId: 'session-1', callId: frame.callId },
    })
    // 回执里的 `rpcId` 是**桥内部**那张挂起表的主键（不是请求里的 rpcId，外层信封另有那个），
    // 语义与 2.x 一致；这里只钉「接受 + 给出句柄」，不钉它是哪一个。
    const value = cancelled.result.ok ? (cancelled.result.value as { accepted: boolean; rpcId?: string }) : undefined
    expect(value?.accepted).toBe(true)
    expect(typeof value?.rpcId).toBe('string')
    // 撤销的可观测证据是**推给手机的那一帧**：卡片必须消失，而不是变陈旧。
    // （`outcomePromise` 这里不结算 —— 撤销后桥把下游 delegate 原样交回，测试里
    // 那个 delegate 是「永远不答」的桩，正是这条路径的设计语义。）
    const second = await frames.next()
    const dismissed = second.value.payload as Record<string, unknown>
    expect(dismissed).toMatchObject({
      type: 'userQuestions/dismissed',
      sessionId: 'session-1',
      callId: frame.callId,
    })
    controller.abort()
  })

  it('honours session.header.id when the Agent only exposes a Session', async () => {
    const { host, emit } = makeHost()
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)

    const next = async (): Promise<unknown> => 'answered-on-the-desktop'
    // `dsh-session` 的 Session 是 class：id 挂在 header.id，类上**没有** id 属性。
    const [outcomePromise] = emit('user-questions/request', {
      agent: { session: { header: { id: 'session-header-1' } } },
      questions: [{ id: 'q1', question: '?' }],
    }, next)

    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({ type: 'userQuestions/requested', sessionId: 'session-header-1' })
    void outcomePromise
    controller.abort()
  })

  it('hands the question downstream when the session cannot be identified', async () => {
    const { host, emit } = makeHost()
    createDsh02ApiProxy(host)
    let delegated = false
    const next = async (): Promise<unknown> => {
      delegated = true
      return 'answered-on-the-desktop'
    }
    // 没有 agent 就定位不到会话，此时唯一的正确动作是原样交给下游。
    const [outcomePromise] = emit('user-questions/request', { questions: [{ id: 'q1', question: '?' }] }, next)
    expect(await outcomePromise).toBe('answered-on-the-desktop')
    expect(delegated).toBe(true)
  })
})

describe('dsh 0.2.x bridge: attachments', () => {
  it('asks the kernel session controller for the bytes and decodes base64', async () => {
    // 这条钉的是「历史图片永远显示不出来」那个 bug 的最终修法，以及 0.2.2 的改形。
    //
    // 走过的弯路（0.2.1 时代）：
    //   1. 只传 { attachmentId } 自己调 ctx.attachments.readImage ——
    //      内核读完字节会做完整性校验（mediaType/bytes/width/height 逐项比对），
    //      缺四项 → ATTACHMENT_CORRUPT；
    //   2. 改成客户端把四项元数据带上来 —— 结果真进程里 ctx.attachments 是
    //      **MISSING**（诊断日志实测），这条路在本机 profile 根本不存在。
    //
    // 0.2.1 的正路是内核主机端自己的 `sessionController.attachment({sessionId, attachmentId})`，
    // 它内部做会话引用校验 + 读字节 + 完整性校验。**0.2.2 起它不再代查引用**：
    // 请求必须带完整 ref（五必填元数据），sessionId 只当权限闸 ——
    // 桥侧先从历史 records 里摘 ref（resolveImageRef），再调内核。
    // 返回 base64。插件只该调它、再把 base64 解码成字节 —— 不自己碰 ctx.attachments。
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)
    const ref = {
      attachmentId: 'sha256:9759b45815c74eb5289a46074ad655a0',
      mediaType: 'image/jpeg',
      bytes: 3,
      width: 768,
      height: 512,
    }
    // 历史事件里图片长这样：完整 ref 进 AdmittedPromptContentPart 的 image 变体。
    vi.mocked(host.sessionController.follow).mockImplementation(() => (async function* () {
      yield {
        type: 'snapshot',
        cursor: 42,
        records: [{ type: 'message/user', seq: 42, time: 't', data: { content: [{ type: 'image', attachment: ref }] } }],
        hasMore: false,
      }
    })())

    const response = await api.sessions.readAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', attachmentId: 'sha256:9759b45815c74eb5289a46074ad655a0' },
    })

    expect(response.result.ok).toBe(true)
    expect(response.result.ok && response.result.value.mediaType).toBe('image/jpeg')
    // base64 必须被解码回原始字节。
    expect(response.result.ok && Array.from(response.result.value.bytes)).toEqual([1, 2, 3])
    // 0.2.2 wire：内核拿到会话 id 与**完整 ref**（五必填），不再是裸 id。
    expect(vi.mocked(host.sessionController.attachment)).toHaveBeenCalledWith({
      sessionId: 'session-1',
      attachment: ref,
    })
  })

  it('does not read ctx.attachments itself — the bridge resolves the ref, the kernel owns the bytes', async () => {
    // 关键：正路上插件**不该再自己调** ctx.attachments.readImage。
    // 那条注入属性在本机 profile 是 MISSING；就算在，读存储也得自己补元数据，
    // 而缺元数据正是先前 ATTACHMENT_CORRUPT 的来源。0.2.2 起桥的分工：
    // resolveImageRef 从历史摘 ref（这层在 sessionController 的 follow/page 上），
    // 字节仍走内核 attachment()。
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)
    vi.mocked(host.sessionController.follow).mockImplementation(() => (async function* () {
      yield {
        type: 'snapshot',
        cursor: 7,
        records: [{
          type: 'message/user',
          seq: 7,
          time: 't',
          data: { content: [{ type: 'image', attachment: { attachmentId: 'sha256:abc', mediaType: 'image/png', bytes: 1, width: 2, height: 3 } }] },
        }],
        hasMore: false,
      }
    })())

    await api.sessions.readAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', attachmentId: 'sha256:abc' },
    })

    expect(host.sessionController.attachment).toHaveBeenCalledTimes(1)
    expect(host.attachments?.readImage).not.toHaveBeenCalled()
  })

  it('walks older history pages when the follow snapshot window misses the image', async () => {
    // 图在很久以前：snapshot 窗口扫不到 → page() 往旧消息回走（throughSeq 必须用
    // snapshot 的 cursor，beforeSeq 从窗口里最小 seq 起步，逐页推进）。
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)
    const ref = { attachmentId: 'sha256:old', mediaType: 'image/webp', bytes: 9, width: 64, height: 64 }
    vi.mocked(host.sessionController.follow).mockImplementation(() => (async function* () {
      yield {
        type: 'snapshot',
        cursor: 100,
        records: [{ type: 'message/user', seq: 95, time: 't', data: { content: [{ type: 'text', text: 'no image here' }] } }],
        hasMore: true,
      }
    })())
    vi.mocked(host.sessionController.page).mockResolvedValue({
      records: [{ type: 'message/user', seq: 10, time: 't', data: { content: [{ type: 'image', attachment: ref }] } }],
      hasMore: false,
    })

    const response = await api.sessions.readAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', attachmentId: 'sha256:old' },
    })

    expect(response.result.ok).toBe(true)
    expect(vi.mocked(host.sessionController.page)).toHaveBeenCalledWith(
      { address: { kind: 'session', sessionId: 'session-1' }, throughSeq: 100, beforeSeq: 95, maxMessages: 200 },
      expect.anything(),
    )
    expect(vi.mocked(host.sessionController.attachment)).toHaveBeenCalledWith({
      sessionId: 'session-1',
      attachment: ref,
    })
  })

  it('answers ATTACHMENT_NOT_FOUND when neither snapshot nor pages reference the image', async () => {
    // 0.2.1 时代「只有 id、元数据在内核手里」的旧图，0.2.2 起无处可查 ——
    // 如实报错，而不是拿一个编造的 ref 去碰运气（内核五必填 schema 也会拒）。
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.readAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', attachmentId: 'sha256:never-existed' },
    })

    expect(response.result.ok).toBe(false)
    expect(response.result.ok === false && response.result.error.code).toBe('ATTACHMENT_NOT_FOUND')
    expect(vi.mocked(host.sessionController.attachment)).not.toHaveBeenCalled()
  })

  it('memoizes resolved refs per session+attachment across calls', async () => {
    // ref 解析要开 follow 流扫历史，记忆化让它一图只扫一次（模块级 LRU，512 条）。
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)
    const ref = { attachmentId: 'sha256:lru', mediaType: 'image/jpeg', bytes: 1, width: 1, height: 1 }
    vi.mocked(host.sessionController.follow).mockImplementation(() => (async function* () {
      yield {
        type: 'snapshot',
        cursor: 5,
        records: [{ type: 'message/user', seq: 5, time: 't', data: { content: [{ type: 'image', attachment: ref }] } }],
        hasMore: false,
      }
    })())

    for (let i = 0; i < 2; i += 1) {
      const response = await api.sessions.readAttachment({
        rpcId: 'r',
        payload: { sessionId: 'session-1', attachmentId: 'sha256:lru' },
      })
      expect(response.result.ok).toBe(true)
    }
    expect(vi.mocked(host.sessionController.follow)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(host.sessionController.attachment)).toHaveBeenCalledTimes(2)
  })

  it('reads optional services through ctx.reflect.get (the 0.2.0 shape)', async () => {
    // 这条钉的是 **0.2.0-rc.2 上服务的真实形态**。
    //
    // 两种「服务不在」的表现完全不同：
    // - 属性读抛 `cannot get property "x" without inject`（不在 inject 里）；
    // - `ctx.reflect.get(name, false)` 返回 **undefined**（服务确实没被任何插件提供）。
    //
    // 后者才是 0.2.0 web profile 的样子（CI 的 smoke-profile-install 实锤：
    // 那边 jobController / fileUploads / attachments 全都没有）。上一条用例只覆盖了前者，
    // 于是「reflect.get 返回 undefined」这条路径**从未被测过** ——
    // 而它恰好是 optionalService 改用 reflect.get 之后的主路径。
    const { host } = makeHost()
    const withoutOptional = new Proxy(host, {
      get(target, prop, receiver) {
        if (prop === 'reflect') {
          // 模拟 0.2.0：reflect 通道是通的，但这些服务一个都没提供。
          return {
            get(name: string): unknown {
              if (['attachments', 'fileUploads', 'permissionPresets', 'jobController'].includes(name)) {
                return undefined
              }
              return Reflect.get(target, prop, receiver)
            },
          }
        }
        return Reflect.get(target, prop, receiver)
      },
    }) as Dsh02HostServices

    // 构造不能抛 —— 这正是「inject 是硬依赖」那条教训要防的。
    const api = createDsh02ApiProxy(withoutOptional)

    // 纯文本 prompt 不碰可选服务，照常成功。
    const sent = await api.sessions.prompt({
      rpcId: 'p',
      payload: { sessionId: 'session-1', mode: 'queue', content: [{ type: 'text', text: 'hi' }] },
    })
    expect(sent.result.ok).toBe(true)
  })

  it('activates even when no plugin provides ctx.attachments or ctx.fileUploads', async () => {
    // 这条钉的是同一个根因连踩三次的那个 bug。
    //
    // 事实：`attachments` / `fileUploads` 是**惰性解析**的注入属性，读一个没人提供的
    // 服务 cordis 会抛 `cannot get property "x" without inject`。
    // - 2.0.0 留在 RPC 回调里现读 → 每张历史图片 500；
    // - 2.0.1 改成在 apply 期间读 `attachments` → 插件整个激活失败；
    // - 2.0.2 只给 `attachments` 加了容错、忘了 `fileUploads` → 重启后换个名字继续炸。
    //
    // 现在取图已经不走 `attachments`（改走内核 sessionController），但上传还走
    // `fileUploads` —— 所以这个缺席场景仍要能正常构造，只有用到上传的 RPC 才失败。
    const { host } = makeHost()
    const ephemeral = new Proxy(host, {
      get(target, prop, receiver) {
        if (prop === 'attachments') throw new Error('cannot get property "attachments" without inject')
        if (prop === 'fileUploads') throw new Error('cannot get property "fileUploads" without inject')
        return Reflect.get(target, prop, receiver)
      },
    }) as Dsh02HostServices

    // 第 1 条：构造本身不能抛。
    const api = createDsh02ApiProxy(ephemeral)

    // 第 2 条：纯文本 prompt 不碰附件，照常成功。
    const sent = await api.sessions.prompt({
      rpcId: 'p',
      payload: { sessionId: 'session-1', mode: 'queue', content: [{ type: 'text', text: '你好' }] },
    })
    expect(sent.result.ok).toBe(true)

    // 第 3 条：上传走 fileUploads，缺席时失败且原因可读。
    // （取图已改走 sessionController，不再依赖这个服务，所以这里不再测取图。）
    const uploaded = await api.sessions.uploadAttachment({
      rpcId: 'u',
      payload: { sessionId: 'session-1', data: 'QUJD', name: 'notes.txt' },
    })
    expect(uploaded.result.ok).toBe(false)
    expect(uploaded.result.ok === false && uploaded.result.error.message).toMatch(/FILE_UPLOADS_UNAVAILABLE/)
  })

  it('surfaces a kernel failure instead of returning empty bytes', async () => {
    // 内核报「这张图没被该会话引用」时必须把错误透出来：
    // 返回空字节会让客户端渲染一个 0 字节的"破图"，而错误能让界面显示"图片已过期或不可用"。
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)
    vi.mocked(host.sessionController.attachment).mockRejectedValueOnce(
      new RemoteErrorStub('session/attachment-invalid', 'Image is not referenced by this session.'),
    )

    const response = await api.sessions.readAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', attachmentId: 'sha256:dead' },
    })
    expect(response.result.ok).toBe(false)
    expect(response.result.ok === false && response.result.error.message).toMatch(/not referenced/i)
  })

  it('uploads file bytes and returns the receipt the prompt will reference', async () => {
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.uploadAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', data: 'QUJD', name: 'notes.txt' },
    })

    expect(response.result.ok).toBe(true)
    expect(response.result.ok && response.result.value).toEqual({ receiptId: 'receipt-1', name: 'notes.txt' })
    expect(host.fileUploads?.upload).toHaveBeenCalledTimes(1)
    // 上传必须绑定到会话对应的 Agent —— 凭证的作用域是 Agent，不是全局。
    expect(host.sessionController.resolveAgent).toHaveBeenCalledWith('session-1')
  })

  /**
   * 🔴 回归：内核 `sessionController.resolveAgent()` 返回的是 `{ agent }` / `{ error }`
   * **包装对象**，不是 Agent 本体（`dsh-api-session-controller/lib/index.js:365-368`
   * 的 `liveAgent()` 与 `:221-246` 的 `resolve()` 都是这个形状）。
   *
   * 早先桥直接把包装对象当 Agent 传给 `fileUploads.upload()`，内核读
   * `agent.session.header.origin` 就炸成
   * `DSH_TYPEERROR: Cannot read properties of undefined (reading 'header')`。
   * 真机表现是「发文件永远 500，报错信息完全指不到原因」。
   *
   * 下面三条把三种返回形状都钉住：包装成功 / 包装失败 / 裸对象（旧内核或测试替身）。
   */
  it('unwraps the { agent } envelope the kernel actually returns', async () => {
    const { host } = makeHost()
    const realAgent = { session: { header: { origin: 'user' } } }
    vi.mocked(host.sessionController.resolveAgent).mockResolvedValueOnce({ agent: realAgent } as never)
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.uploadAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', data: 'QUJD', name: 'notes.txt' },
    })

    expect(response.result.ok).toBe(true)
    // 传给 upload 的必须是解包后的 Agent 本体，不是 `{ agent: … }`。
    const [passedAgent] = vi.mocked(host.fileUploads!.upload).mock.calls[0] as [unknown, unknown, AbortSignal]
    expect(passedAgent).toBe(realAgent)
  })

  it('surfaces the kernel error carried in the { error } envelope', async () => {
    const { host } = makeHost()
    vi.mocked(host.sessionController.resolveAgent).mockResolvedValueOnce({
      error: new RemoteErrorStub('session/not-found', 'session "session-1" not found'),
    } as never)
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.uploadAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', data: 'QUJD', name: 'notes.txt' },
    })

    expect(response.result.ok).toBe(false)
    // 不能压成 agent-unavailable：「会话不存在」和「会话没在跑」是两回事。
    expect(response.result.ok === false && response.result.error.message).toMatch(/not found/i)
  })

  it('still accepts a bare Agent for kernels that return one directly', async () => {
    const { host } = makeHost()
    const bareAgent = { session: { header: { origin: 'user' } } }
    vi.mocked(host.sessionController.resolveAgent).mockResolvedValueOnce(bareAgent as never)
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.uploadAttachment({
      rpcId: 'r',
      payload: { sessionId: 'session-1', data: 'QUJD', name: 'notes.txt' },
    })

    expect(response.result.ok).toBe(true)
    const [passedAgent] = vi.mocked(host.fileUploads!.upload).mock.calls[0] as [unknown, unknown, AbortSignal]
    expect(passedAgent).toBe(bareAgent)
  })

  it('omits an empty name rather than sending a blank one', async () => {
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)

    await api.sessions.uploadAttachment({ rpcId: 'r', payload: { sessionId: 'session-1', data: 'QUJD', name: '' } })

    const [, request] = vi.mocked(host.fileUploads!.upload).mock.calls[0] as [
      unknown,
      { data: string; name?: string },
      AbortSignal,
    ]
    expect(request).toEqual({ data: 'QUJD' })
  })

  it('leaves file-receipt binding to the kernel instead of binding twice', async () => {
    // 回归（issue #26 阶段 3d）：桥此前在 `prompt` 前后自己 `bindPrompt` +
    // `binding.commit()`，而内核的 `session/prompt` 内部**已经**做了同样的事
    // （`dsh-api-session-controller/src/commands.ts` 的 `bindPrompt` → `commit`）。
    // 换源后这份重复绑定必须消失：双重绑定会把同一批凭证绑两次，第二次 commit
    // 还会在「内核已经提交过」之后再来一次。
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)
    const binding = { commit: vi.fn() }
    vi.mocked(host.fileUploads!.bindPrompt).mockReturnValue(binding)

    const payload = {
      sessionId: 'session-1',
      mode: 'queue' as const,
      content: [{ type: 'file' as const, receiptId: 'receipt-1' }],
    }

    const response = await api.sessions.prompt({ rpcId: 'r', payload })
    expect(response.result.ok).toBe(true)
    expect(host.fileUploads?.bindPrompt).not.toHaveBeenCalled()
    expect(binding.commit).not.toHaveBeenCalled()
    // 请求原样进内核：receiptId 仍在 content 里，由内核自己解析与绑定。
    const [forwarded] = vi.mocked(host.sessionController.prompt).mock.calls[0] as unknown as [
      { content: readonly unknown[]; requestId: string },
    ]
    expect(forwarded.content).toEqual(payload.content)
    expect(typeof forwarded.requestId).toBe('string')
  })

  it('never touches fileUploads for a text-only prompt', async () => {
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)

    await api.sessions.prompt({
      rpcId: 'r',
      payload: { sessionId: 'session-1', mode: 'queue', content: [{ type: 'text', text: 'hello' }] },
    })

    expect(host.fileUploads?.bindPrompt).not.toHaveBeenCalled()
    expect(host.fileUploads?.upload).not.toHaveBeenCalled()
  })

  it('passes image parts through unchanged so the host can inline them', async () => {
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)

    const content = [
      { type: 'text' as const, text: '看这张' },
      { type: 'image' as const, mediaType: 'image/png', data: 'aW1n', name: 'shot.png' },
    ]
    await api.sessions.prompt({ rpcId: 'r', payload: { sessionId: 'session-1', mode: 'steer', content } })

    const [request] = vi.mocked(host.sessionController.prompt).mock.calls[0] as [{ content: unknown }, AbortSignal]
    expect(request.content).toEqual(content)
  })
})

describe('dsh 0.2.x bridge: contract shapes', () => {
  it('keeps the rpc envelope and forwards payloads positionally', async () => {
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host)

    await expect(api.sessions.cancel({ rpcId: 'r', payload: { sessionId: 's' } }))
      .resolves.toEqual({ result: { ok: true, value: { accepted: true } } })
    expect(host.sessionController.cancel).toHaveBeenCalledWith({ sessionId: 's' })

    await api.settings.mutate({ rpcId: 'r', payload: { ns: 'llm-pi-ai', ops: [], expectedRevision: 3 } })
    expect(host.settingsController.mutate).toHaveBeenCalledWith('llm-pi-ai', [], 3)

    await api.credentials.set({ rpcId: 'r', payload: { ref: 'X_API_KEY', value: 'v' } })
    expect(host.credentialsController.set).toHaveBeenCalledWith('X_API_KEY', 'v')
  })

  it('hides subagent sessions from the list', async () => {
    const { host } = makeHost()
    host.sessionController.list = vi.fn(async () => ({
      items: [
        { id: 'session-1', title: 'mine' },
        // Internal delegation: the host refuses to activate these, so listing
        // them only produces rows that fail when opened.
        { id: 'abc-def', title: 'sub', origin: 'subagent' },
      ],
    }))
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.items).toHaveLength(1)
    expect(value?.items[0]).toMatchObject({ id: 'session-1' })
  })

  it('forwards the kernel archive set so archived sessions actually disappear', async () => {
    const { host } = makeHost()
    host.workspaceRegistry.list = vi.fn(() => [
      { id: 'workspace-1', path: '/project', title: 'Project', sessionIds: ['session-1'], createdAt: 'c', updatedAt: 'u' },
    ])
    Reflect.set(host.workspaceRegistry, 'archivedSessionIds', ['session-1'])
    const api = createDsh02ApiProxy(host)

    const response = await api.workspace.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    // 回归点：这里曾写死 `[]`。归档集合一旦固定为空，chat-adapter.listSessions
    // 的过滤集就永远为空 —— 归档在 REST 层「成功」，界面上却毫无变化。
    expect(value?.archivedSessionIds).toEqual(['session-1'])
    expect(value?.items).toEqual([expect.objectContaining({ workspaceId: 'workspace-1' })])
  })

  it('degrades to an empty archive set when the kernel exposes none', async () => {
    const { host } = makeHost()
    // 老内核（或替身）没有这个 getter：列表照样可读，只是过滤失效。
    Reflect.deleteProperty(host.workspaceRegistry, 'archivedSessionIds')
    const api = createDsh02ApiProxy(host)

    const response = await api.workspace.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.archivedSessionIds).toEqual([])
  })

  it('forwards the kernel pin set with the workspace list', async () => {
    const { host } = makeHost()
    host.workspaceRegistry.list = vi.fn(() => [
      { id: 'workspace-1', path: '/project', title: 'Project', sessionIds: ['session-1'], createdAt: 'c', updatedAt: 'u' },
    ])
    // 内核 `WorkspaceRegistry` 用 getter 暴露置顶集合（pin 顺序：最近置顶在前）。
    Reflect.set(host.workspaceRegistry, 'pinnedSessionIds', ['session-2', 'session-1'])
    const api = createDsh02ApiProxy(host)

    const response = await api.workspace.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.pinnedSessionIds).toEqual(['session-2', 'session-1'])
  })

  it('prefers the follow baseline pin set when it carries one', async () => {
    const { host } = makeHost()
    Reflect.set(host.workspaceRegistry, 'pinnedSessionIds', ['session-registry'])
    // 真实内核的 `workspace/follow` baseline 必带 pinnedSessionIds（schema required）；
    // baseline 是「打开时的快照」，与注册表冲突时以它为准。
    Reflect.set(host.workspaceController, 'follow', vi.fn(() => (async function* () {
      yield { type: 'baseline', value: { items: [], archivedSessionIds: [], pinnedSessionIds: ['session-baseline'] } }
    })()))
    const api = createDsh02ApiProxy(host)

    const response = await api.workspace.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.pinnedSessionIds).toEqual(['session-baseline'])
  })

  it('falls back to the registry pin getter when the baseline omits pinned', async () => {
    const { host } = makeHost()
    // 老内核的 baseline 不认识 pinned 字段：注册表 getter 仍在，就照旧读得到。
    Reflect.set(host.workspaceRegistry, 'pinnedSessionIds', ['session-registry'])
    Reflect.set(host.workspaceController, 'follow', vi.fn(() => (async function* () {
      yield { type: 'baseline', value: { items: [], archivedSessionIds: [] } }
    })()))
    const api = createDsh02ApiProxy(host)

    const response = await api.workspace.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.pinnedSessionIds).toEqual(['session-registry'])
  })

  it('degrades to an empty pin set when neither baseline nor registry exposes one', async () => {
    const { host } = makeHost()
    Reflect.deleteProperty(host.workspaceRegistry, 'pinnedSessionIds')
    const api = createDsh02ApiProxy(host)

    const response = await api.workspace.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.pinnedSessionIds).toEqual([])
  })

  it('forwards pin/unpin to the kernel endpoints and returns the resulting set', async () => {
    const { host } = makeHost()
    Object.assign(host.workspaceController, {
      pinSession: vi.fn(async (request: { sessionId: string }) => ({ pinnedSessionIds: [request.sessionId] })),
      unpinSession: vi.fn(async () => ({ pinnedSessionIds: [] })),
    })
    const api = createDsh02ApiProxy(host)

    const pinned = await api.workspace.pinSession({ rpcId: 'r', payload: { sessionId: 'session-1' } })
    expect(host.workspaceController.pinSession).toHaveBeenCalledWith({ sessionId: 'session-1' })
    expect(pinned.result.ok ? pinned.result.value.pinnedSessionIds : undefined).toEqual(['session-1'])

    const unpinned = await api.workspace.unpinSession({ rpcId: 'r', payload: { sessionId: 'session-1' } })
    expect(host.workspaceController.unpinSession).toHaveBeenCalledWith({ sessionId: 'session-1' })
    expect(unpinned.result.ok ? unpinned.result.value.pinnedSessionIds : undefined).toEqual([])
  })

  it('reads history from the follow opening snapshot, not a guessed page cut', async () => {
    const { host } = makeHost()
    const follow = vi.fn(() => (async function* () {
      yield { type: 'snapshot', cursor: 77, records: [{ seq: 1 }], hasMore: true }
      // A live frame after the snapshot must be ignored: history reads the
      // opening window only and then drops the subscription.
      yield { type: 'event', event: { seq: 2 } }
    })())
    host.sessionController.follow = follow
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.history({ rpcId: 'r', payload: { sessionId: 's', maxMessages: 10 } })
    // `projections` 是本轮补上的（见 readSessionProjections 的 @patch）：
    // follow 的 snapshot 本身不带它，得单独问 sessionController 一次。
    // 夹具里 projections 默认回 `{asOfSeq: 0, values: {}}`，所以这里应当带着它。
    expect(response.result.ok && response.result.value).toEqual({
      events: [{ seq: 1 }],
      hasMore: true,
      projections: { asOfSeq: 0, values: {} },
    })
    expect(follow).toHaveBeenCalledWith(
      { address: { kind: 'session', sessionId: 's' }, maxMessages: 10 },
      expect.anything(),
    )
  })

  // ── 权限档位目录：内核服务**不可注入**时的容错 ──────────────────────────
  //
  // 本机实测（2026-10-19）这条 profile 上 `ctx.permissionPresets` 会抛
  // `cannot get property "permissionPresets" without inject`。按本仓既定结论
  // （见 `createDsh02ApiProxy` 里 attachments/fileUploads 的那段注释），
  // 这个异常的含义是「**压根没有**这个可注入服务」，而且**不能**让它把端点打崩 ——
  // 一个可选能力缺席，不该顺带毁掉权限入口。
  //
  // 下面两条用例把两个方向都钉住：没有服务时给降级清单；有服务时以内核为准。

  it('falls back to the kernel-default presets when permissionPresets is not injectable', async () => {
    const { host } = makeHost()
    // 精确复现 cordis 的行为：读一个没人提供的注入属性会抛，而不是返回 undefined。
    Object.defineProperty(host, 'permissionPresets', {
      configurable: true,
      get() {
        throw new Error('cannot get property "permissionPresets" without inject')
      },
    })
    const api = createDsh02ApiProxy(host)

    const response = await api.permissionPresets.catalog({ rpcId: 'r', payload: {} })

    const value = response.result.ok ? response.result.value : null
    expect(value).toEqual(FALLBACK_PERMISSION_CATALOG)
    // `read-only` 是合法 sandbox 模式但没有对应 preset，放进来等于给一个点了必失败的选项。
    expect(JSON.stringify(value)).not.toContain('read-only')
  })

  // issue #26 检修（审计 P0 缺口）：`beforeSeq` 分页是换源里唯一没被端到端覆盖的
  // 分支 —— 它先 `session/follow` 拿快照（要 `cursor` 当 `throughSeq`），再改打
  // `session/page`。原来只有「正常窗口」的用例，谁把 `historyPageQuery` 的键写错都
  // 不会红。
  it('pages history through session/page, carrying the follow cursor as throughSeq', async () => {
    const { host } = makeHost()
    const streamed: Array<{ namespace: string; method: string; args: unknown }> = []
    const invoked: Array<{ namespace: string; method: string; args: unknown }> = []
    const api = createDsh02ApiProxy(host, {
      kernel: {
        caller: {
          stream: async (namespace, method, args) => {
            streamed.push({ namespace, method, args })
            return (async function* () {
              yield {
                type: 'snapshot',
                cursor: 42,
                records: [{ seq: 42 }],
                hasMore: false,
                // 带上投影基线，避免再打一次 projections 兜底 RPC（本用例只关心分页）。
                projections: { values: { todos: [] } },
              }
            })()
          },
          invoke: async (namespace, method, args) => {
            invoked.push({ namespace, method, args })
            return { records: [{ seq: 12 }], hasMore: true }
          },
        },
        catalog: createKernelEndpointCatalog({
          local: {
            list: () => [
              {
                namespace: 'session',
                method: 'follow',
                mode: 'stream',
                parameters: [{ name: 'request', wire: 'request', source: 'json' }],
              },
              {
                namespace: 'session',
                method: 'page',
                parameters: [{ name: 'request', wire: 'request', source: 'json' }],
              },
            ],
            get: () => undefined,
            hasSeen: () => true,
          },
        }),
      },
    })

    const response = await api.sessions.history({ rpcId: 'r', payload: { sessionId: 'session-1', beforeSeq: 12 } })

    expect(response.result.ok).toBe(true)
    const value = response.result.ok ? (response.result.value as Record<string, unknown>) : undefined
    expect(value?.events).toEqual([{ seq: 12 }])
    expect(value?.hasMore).toBe(true)
    // 快照自带投影 ⇒ 不许再问一次投影（那是多一次 RPC，也是子会话唯一不能走的路）。
    expect(value?.projections).toEqual({ values: { todos: [] } })
    expect(streamed).toEqual([{
      namespace: 'session',
      method: 'follow',
      args: { request: { address: { kind: 'session', sessionId: 'session-1' } } },
    }])
    expect(invoked).toEqual([{
      namespace: 'session',
      method: 'page',
      // `throughSeq` 必须来自 follow 的 `cursor`：缺了它内核的分页起点就从最新开始，
      // 用户会看到「翻页翻回第一页」。
      args: { request: { address: { kind: 'session', sessionId: 'session-1' }, throughSeq: 42, beforeSeq: 12 } },
    }])
  })

  // 换源后的同一条容错（issue #26 检修，审计 R1）：真网关在、但目录里**没有**
  // 这个端点（profile 裁剪 / 老内核）。这时抛的是 `kernel/endpoint-unknown`，
  // 不是 `gateway/service-unavailable` —— 两者都必须落到降级清单，否则一次
  // 「能力不存在」会变成 500，手机设置页整块打不开。
  it('falls back to the kernel-default presets when the gateway lacks the endpoint', async () => {
    const { host } = makeHost()
    const api = createDsh02ApiProxy(host, {
      kernel: {
        caller: {
          invoke: async () => {
            throw new Error('the proxy must not call the kernel for a missing endpoint')
          },
          stream: async () => {
            throw new Error('the proxy must not call the kernel for a missing endpoint')
          },
        },
        catalog: createKernelEndpointCatalog({
          local: {
            list: () => [{
              namespace: 'session',
              method: 'search',
              parameters: [{ name: 'request', wire: 'request', source: 'json' }],
            }],
            get: () => undefined,
            hasSeen: () => true,
          },
        }),
      },
    })

    const response = await api.permissionPresets.catalog({ rpcId: 'r', payload: {} })

    const value = response.result.ok ? response.result.value : null
    expect(value).toEqual(FALLBACK_PERMISSION_CATALOG)
  })

  it('prefers the kernel catalog when permissionPresets is available', async () => {
    const { host } = makeHost()
    Object.defineProperty(host, 'permissionPresets', {
      configurable: true,
      value: {
        catalog: async () => ({
          options: [
            { value: 'read-only', name: 'Read only' },
            { value: 'workspace-write', name: 'Workspace write', description: '只写工作区' },
          ],
          defaultOptions: [{ value: 'workspace-write', name: 'Workspace write' }],
          defaultPreset: 'read-only',
        }),
      },
    })
    const api = createDsh02ApiProxy(host)

    const response = await api.permissionPresets.catalog({ rpcId: 'r', payload: {} })

    expect(response.result.ok && response.result.value).toEqual({
      options: [
        { value: 'read-only', name: 'Read only' },
        { value: 'workspace-write', name: 'Workspace write', description: '只写工作区' },
      ],
      defaultPreset: 'read-only',
    })
  })

  it('folds the model catalog and the session projection into SessionModels', async () => {
    const { host } = makeHost()
    host.modelController!.catalog = vi.fn(async () => ({
      default: { provider: 'fallback', model: 'd' },
      routableProviders: ['p1'],
      groups: [{ id: 'p1' }],
      failures: [{ id: 'p2', name: 'P2', message: 'boom' }],
    }))
    host.sessionController.projections = vi.fn(async () => ({
      asOfSeq: 5,
      // 必须是**对外 wire 视图**的形状：内核 `wire.view` 只产出 `{ lastUsed, next }`，
      // 内部 state 的 `pending` 不会出现在这里（`next = pending ?? lastUsed`）。
      // 早先这里照内部 state 写 `pending`，于是测试全绿、真机静默失效 ——
      // 桩跟着错误假设走，比没有测试更危险。
      values: { modelSelection: { lastUsed: { provider: 'p1', model: 'm1' }, next: { provider: 'p1', model: 'm1' } } },
    }))
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.models({ rpcId: 'r', payload: { sessionId: 's' } })
    // A strict client decoder requires current + routable at the root; the host
    // reports `default`/`routableProviders` instead, so the bridge must fold.
    expect(response.result.ok && response.result.value).toEqual({
      current: { provider: 'p1', model: 'm1' },
      routable: true,
      groups: [{ id: 'p1' }],
      failures: [{ provider: 'p2', message: 'boom' }],
    })
  })

  it('reports the model the session will actually use, not the last one it ran', async () => {
    // 真机那个 bug 的回归钉子：用户刚把会话切到纯文本模型、**还没用它跑过一轮**，
    // 投影就是 `lastUsed: 旧模型` + `next: 新模型`。读错字段名（找 `pending`）会静默退回
    // `lastUsed`，客户端显示旧模型，插件的图片交接也会据此判定「不用插手」。
    const { host } = makeHost()
    host.sessionController.projections = vi.fn(async () => ({
      asOfSeq: 5,
      values: { modelSelection: { lastUsed: { provider: 'old', model: 'o' }, next: { provider: 'new', model: 'n' } } },
    }))
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.models({ rpcId: 'r', payload: { sessionId: 's' } })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.current).toEqual({ provider: 'new', model: 'n' })
  })

  it('falls back to lastUsed when the host predates the next field', async () => {
    // 老内核的投影只有 `lastUsed`（没有 `next`）：这时退回它，别把 current 丢成 undefined。
    const { host } = makeHost()
    host.sessionController.projections = vi.fn(async () => ({
      asOfSeq: 5,
      values: { modelSelection: { lastUsed: { provider: 'p1', model: 'm1' } } },
    }))
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.models({ rpcId: 'r', payload: { sessionId: 's' } })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.current).toEqual({ provider: 'p1', model: 'm1' })
  })

  it('surfaces a host failure as the plugin rpc error shape', async () => {
    const { host } = makeHost()
    host.sessionController.list = vi.fn(async () => {
      throw Object.assign(new Error('boom'), { code: 'session/not-found' })
    })
    const api = createDsh02ApiProxy(host)

    const response = await api.sessions.list({ rpcId: 'r', payload: {} })
    expect(response.result).toEqual({ ok: false, error: { code: 'session/not-found', message: 'boom' } })
  })

  it('supplies the trust field that 0.2.x dropped but clients still require', async () => {
    const { host } = makeHost()
    // 0.2.x rows carry no `trust`; the Android client's strict decoder fails with
    // "Field 'trust' is required ... missing at path: $.items[0]" without it.
    host.agentPresets.remoteExportList = vi.fn(async () => ({
      presets: [{ id: 'standard', isDefault: true, name: 'standard' }],
      authorable: false,
      hasDocument: false,
    }))
    const api = createDsh02ApiProxy(host)

    const response = await api.agentPresets.list({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.presets).toEqual([
      { id: 'standard', isDefault: true, name: 'standard', trust: 'system' },
    ])
  })

  it('merges the configurable provider directory with live liveness', async () => {
    const { host } = makeHost()
    host.llm.listConfigurableProviders = vi.fn(() => [
      { provider: 'live-route', displayName: 'Live', settingsNs: 'ns-a', settingsPath: ['a'], declared: false },
      { provider: 'dormant-route', displayName: 'Dormant', settingsNs: 'ns-b', settingsPath: [] },
    ])
    host.llm.listProviders = vi.fn(() => [{ id: 'live-route' }])
    const api = createDsh02ApiProxy(host)

    const response = await api.llm.providers({ rpcId: 'r', payload: {} })
    const value = response.result.ok ? response.result.value : undefined
    expect(value?.providers).toEqual([
      { provider: 'live-route', displayName: 'Live', settingsNs: 'ns-a', settingsPath: ['a'], active: true, declared: false },
      { provider: 'dormant-route', displayName: 'Dormant', settingsNs: 'ns-b', settingsPath: [], active: false },
    ])
  })

  it('relays session registry events onto the host stream', async () => {
    const { host, emit } = makeHost()
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.host({ rpcId: 'r', payload: {} }, controller.signal)

    emit('api-session/added', { sessionId: 'session-9' })
    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({ type: 'session/added', sessionId: 'session-9' })
    controller.abort()
  })

  it('reads api-session/status as (sessionId, running) and drives the relay', async () => {
    const { host, emit } = makeHost()
    const follow = vi.fn(() => (async function* () {
      yield { type: 'assistant-stream', frame: { type: 'start', turn: 1, step: 0 } }
      yield {
        type: 'assistant-stream',
        frame: { type: 'chunk', index: 3, time: 1234, chunk: { type: 'text-delta', text: 'hi', index: 0 } },
      }
    })())
    host.sessionController.follow = follow
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)

    // The host passes a bare id here, not a summary object — parsing it as one
    // would silently drop every status event.
    emit('api-session/status', 'session-9', true)
    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({
      type: 'session/event',
      sessionId: 'session-9',
      event: {
        type: 'assistant/chunk',
        time: 1234,
        data: { chunk: { type: 'text-delta', text: 'hi', index: 0 }, turn: 1, step: 0 },
      },
    })
    // ADR-0008：流式 chunk **不再**带 `seq`（那是会话持久事件序号，与 chunk 序号无关）。
    // 断言写成「字段不存在」而不是「等于某个值」—— 后者在有人把 seq 加回来时会静默通过。
    // 对照：同一个文件里 `frame.type === 'event'` 走的持久事件**仍然**带 seq（见下面
    // `assistant/message` 那条 `seq: 7`）。
    expect((frame as { event: Record<string, unknown> }).event).not.toHaveProperty('seq')
    expect(follow).toHaveBeenCalledWith(
      // assistantStream must be requested or the host sends no incremental frames.
      { address: { kind: 'session', sessionId: 'session-9' }, assistantStream: true },
      expect.anything(),
    )
    controller.abort()
  })

  it('relays the follow snapshot as a subscription baseline', async () => {
    const { host, emit } = makeHost()
    host.sessionController.follow = vi.fn(() => (async function* () {
      yield { type: 'snapshot', cursor: 77, records: [{ seq: 1 }, { seq: 2 }], hasMore: true }
    })())
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)

    emit('api-session/status', 'session-9', true)
    const frame = await nextFrame(stream)
    // 订阅基线：`cursor` 是「这条订阅从哪个持久 seq 开始接增量」——
    // 客户端拿它和本地历史的最大 seq 比，就知道「REST 拉取」与「WS 订阅」之间有没有漏事件。
    // 此前这一帧被 `frame.type !== 'assistant-stream'` 的 continue 直接丢掉，
    // 于是那个窗口期的事件**永远补不回来**。
    expect(frame).toMatchObject({
      type: 'session/snapshot',
      sessionId: 'session-9',
      cursor: 77,
      hasMore: true,
      recordCount: 2,
    })
    // 正文**刻意不带**：本仓是 REST + WS 双通道，把历史正文灌进 WS 会造出两份基线，
    // 而它们的先后顺序无法保证。断言「字段不存在」，防止有人日后顺手把它加上。
    expect(frame).not.toHaveProperty('records')
    controller.abort()
  })

  it('forwards durable session events onto the mux as session/event', async () => {
    const { host, emit } = makeHost()
    host.sessionController.follow = vi.fn(() => (async function* () {
      yield { type: 'event', event: { type: 'assistant/message', seq: 7, time: 99, data: {} } }
    })())
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)

    emit('api-session/status', 'session-1', true)
    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({
      type: 'session/event',
      sessionId: 'session-1',
      event: { type: 'assistant/message', seq: 7 },
    })
    controller.abort()
  })

  it('delivers the turn/end that is still in flight when the run-finish status arrives', async () => {
    const { host, emit } = makeHost()
    let wake: (() => void) | undefined
    const inFlight = new Promise<void>(resolve => { wake = resolve })
    host.sessionController.follow = vi.fn((_request: unknown, _signal: AbortSignal) => (async function* () {
      yield { type: 'snapshot', cursor: 3, records: [], hasMore: false }
      // 这一帧代表「内核已经 append 了 turn/end，但桥还没把它从管道里读出来」的窗口。
      await inFlight
      yield {
        type: 'event',
        event: { type: 'turn/end', seq: 9, time: 5, data: { turn: 1, reason: { kind: 'completed' } } },
      }
    })())
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.mux({ rpcId: 'r', payload: {} }, controller.signal)
    // 注意：不能再用 `nextFrame()` 取两帧 —— 它对 `for await` 执行 `return`，
    // 会在拿到第一帧后就把流关掉（`nextFrame` 的既有语义）。这里需要一条持续的游标。
    const frames = stream[Symbol.asyncIterator]()

    emit('api-session/status', 'session-1', true)
    expect((await frames.next()).value?.payload).toMatchObject({ type: 'session/snapshot', sessionId: 'session-1' })

    // 内核的顺序是「先 append turn/end，再 setPhase(idle) → agent/status → 桥 abort」，
    // 两步在**同一个同步栈**里，没有 await。所以只要桥在 idle 时立刻 abort，
    // 微任务恢复时 `signal.aborted` 已经为真，这一轮最后一帧永久丢失。
    // 真机症状：回答正文已上屏（那些帧不是最后一帧），但顶栏永远「生成中」，
    // 依赖 turn/end 的通知一条都不弹。
    wake?.()
    emit('api-session/status', 'session-1', false)

    expect((await frames.next()).value?.payload).toMatchObject({
      type: 'session/event',
      sessionId: 'session-1',
      event: { type: 'turn/end', seq: 9, data: { reason: { kind: 'completed' } } },
    })
    controller.abort()
  })

  it('warns when a subscription is torn down before its turn ended', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { host, emit } = makeHost()
      // 跟随流在 turn/end 之前就结束了（内核异常 / 连接断）：尾帧必然拿不到，
      // 这是「静默丢帧」的唯一可观测迹象，必须留一条 warn。
      host.sessionController.follow = vi.fn(() => (async function* () {
        yield { type: 'snapshot', cursor: 0, records: [], hasMore: false }
      })())
      createDsh02ApiProxy(host)

      emit('api-session/status', 'session-1', true)
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(
        warn.mock.calls.some(([message]) => String(message).includes('before its turn ended')),
      ).toBe(true)
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps the subscription through the idle grace window, then releases it', async () => {
    vi.useFakeTimers()
    try {
      const { host, emit } = makeHost()
      let aborted = false
      let follows = 0
      host.sessionController.follow = vi.fn((_request: unknown, signal: AbortSignal) => {
        follows += 1
        return (async function* () {
          // 挂着不结束：真实跟随流只有在 abort 之后才收尾。空生成器会被
          // pump 的「结束即释放」逻辑立刻收掉，测不到宽限窗口。
          await new Promise<void>(resolve => {
            signal.addEventListener('abort', () => { aborted = true; resolve() }, { once: true })
          })
        })()
      })
      createDsh02ApiProxy(host)

      emit('api-session/status', 'session-1', true)
      await vi.advanceTimersByTimeAsync(0)
      expect(follows).toBe(1)

      emit('api-session/status', 'session-1', false)
      await vi.advanceTimersByTimeAsync(0)
      // 尾帧可能还在管道里，宽限期内**不能**立刻中断。
      expect(aborted).toBe(false)

      // 宽限期内重新开跑：复用同一条订阅，不重建（重建会在窗口期丢帧）。
      emit('api-session/status', 'session-1', true)
      await vi.advanceTimersByTimeAsync(1500)
      expect(follows).toBe(1)
      expect(aborted).toBe(false)

      // 再结束一次，宽限期到点必须释放 —— 不能把订阅漏在那里。
      emit('api-session/status', 'session-1', false)
      await vi.advanceTimersByTimeAsync(1500)
      expect(aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('emits host/session-status so the client sees running state', async () => {
    const { host, emit } = makeHost()
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.host({ rpcId: 'r', payload: {} }, controller.signal)

    emit('api-session/status', 'session-5', true)
    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({ type: 'host/session-status', sessionId: 'session-5', running: true })
    controller.abort()
  })

  it('relays agent-preset selections onto the host stream', async () => {
    const { host, emit } = makeHost()
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.host({ rpcId: 'r', payload: {} }, controller.signal)

    emit('agent-preset/selected', 'session-5', 'standard')
    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({
      type: 'host/remote-event',
      event: 'agent-preset/selected',
      args: ['session-5', 'standard'],
    })
    controller.abort()
  })

  it('relays llm/models-updated (0.2.2) onto the host stream', async () => {
    const { host, emit } = makeHost()
    const api = createDsh02ApiProxy(host)
    const controller = new AbortController()
    const stream = api.events.host({ rpcId: 'r', payload: {} }, controller.signal)

    emit('llm/models-updated', 'deepseek')
    const frame = await nextFrame(stream)
    expect(frame).toMatchObject({
      type: 'host/remote-event',
      event: 'llm/models-updated',
      args: ['deepseek'],
    })
    controller.abort()
  })
})

describe('dsh 0.2.x bridge: image handoff for text-only models', () => {
  // 一张合法的 1x1 PNG（base64）。
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC'

  async function makeBridge(opts: {
    modalities: readonly string[] | undefined
    fallbackDir: string
    roots?: { id: string; realPath: string }[]
    sessionCwd?: string
    /** 覆盖会话投影里的模型选择（wire 形状：`lastUsed` + `next`）。 */
    selection?: { lastUsed?: unknown; next?: unknown }
    /** 覆盖「识图路径」（交接子目录名）；不给就是出厂默认 `.dsh-images`。 */
    subdir?: () => string
  }) {
    const { host } = makeHost()
    vi.mocked(host.llm.resolveModelInfo).mockResolvedValue(
      opts.modalities === undefined ? undefined : { inputModalities: opts.modalities },
    )
    if (opts.selection !== undefined) {
      host.sessionController.projections = vi.fn(async () => ({
        asOfSeq: 5,
        values: { modelSelection: opts.selection },
      })) as never
    }
    if (opts.sessionCwd !== undefined) {
      vi.mocked(host.sessionController.list).mockResolvedValue({
        items: [{ sessionId: 'session-1', cwd: opts.sessionCwd }],
      } as never)
    }
    const api = createDsh02ApiProxy(host, {
      imageHandoffDir: opts.fallbackDir,
      ...(opts.roots === undefined ? {} : { handoffRoots: opts.roots }),
      ...(opts.subdir === undefined ? {} : { handoffSubdir: opts.subdir }),
    })
    return { host, api }
  }

  function sentContent(host: Dsh02HostServices): readonly { type: string; text?: string }[] {
    const call = vi.mocked(host.sessionController.prompt).mock.calls[0]
    return (call?.[0] as { content: readonly { type: string; text?: string }[] }).content
  }

  /** 从一条交接文本里取 `[Image: source: <path>]` 的绝对路径。 */
  function sourcePath(text: string | undefined): string | undefined {
    return text?.match(/\[Image: source: (.+?)\]/)?.[1]
  }

  it('saves into the session workspace and sends a human line + machine path', async () => {
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb-'))
    const workspace = await mkdtemp(path.join(tmpdir(), 'daw-handoff-ws-'))
    const { host, api } = await makeBridge({
      modalities: ['text'],
      fallbackDir: fallback,
      roots: [{ id: 'root-1', realPath: workspace }],
      sessionCwd: workspace,
    })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [
          { type: 'text', text: '看这张图' },
          { type: 'image', mediaType: 'image/png', data: PNG, name: '截图.png' },
        ],
      },
    })

    const content = sentContent(host)
    expect(content.some(part => part.type === 'image')).toBe(false)
    expect(content[0]).toMatchObject({ type: 'text', text: '看这张图' })

    const note = content[1]?.text ?? ''
    const filePath = sourcePath(note)
    expect(filePath).toBeTruthy()
    // ① 落在**工作目录**的 .dsh-images 下，不进 DSH 私有目录。
    expect(filePath!.startsWith(path.join(workspace, '.dsh-images'))).toBe(true)
    // ② 给人看的那行：图片名 + 工作目录相对路径，不是一串裸路径。
    expect(note).toContain('截图.png')
    expect(note).toContain('.dsh-images/')
    expect(note).toContain('已存到')
    // ③ 两句都在**同一行**里：一句说清「模型看不到图、图在哪」，一句说清「要看图怎么办」。
    //    后者不能另起一行 —— 客户端按行首标记整行摘除，多出来的行会当正文显示在手机上。
    //    措辞要**人话**：早期版本写「请先用读图工具打开下面那行的绝对路径」，用户反馈看不懂。
    expect(note).toContain('当前模型看不到图')
    expect(note).toContain('要看图，请用识图工具打开下面那行的路径')
    expect(note).not.toContain('绝对路径')
    expect(note.split('\n')).toHaveLength(2)
    // ④ 零插件依赖：不出现任何插件名。
    expect(note).not.toMatch(/modlens/i)
    // ⑤ 文件真的落盘、内容正确、组/其他人不可读。
    const bytes = await readFile(filePath!)
    expect(Buffer.from(bytes).toString('base64')).toBe(PNG)
    // 权限位是 **POSIX 概念**：Windows 没有可用的权限位，Node 在那里给的是
    // 与 umask 相关的默认值（实测 0o66 = 54），`mode & 0o077` 恒不为 0。
    // 断言「除 owner 外无人可读」在 Windows 上**无法成立**，也不该假装成立 ——
    // 那条路径的权限保障是 POSIX 主机上的事（生产目标是 Linux）。
    if (process.platform !== 'win32') {
      expect((await stat(filePath!)).mode & 0o077).toBe(0)
    }
  })

  it('speaks the client interface language, and never leaks our field to the kernel', async () => {
    // 「中文界面中文提示、英文界面英文提示」：语言由 HTTP `Accept-Language` 一路传到这里。
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-en-'))
    const workspace = await mkdtemp(path.join(tmpdir(), 'daw-handoff-en-ws-'))
    const { host, api } = await makeBridge({
      modalities: ['text'],
      fallbackDir: fallback,
      roots: [{ id: 'root-1', realPath: workspace }],
      sessionCwd: workspace,
    })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [{ type: 'image', mediaType: 'image/png', data: PNG, name: 'shot.png' }],
        locale: 'en',
      },
    })

    const note = sentContent(host)[0]?.text ?? ''
    expect(note).toContain("this model can't see images")
    expect(note).toContain('Image 1 "shot.png"')
    expect(note).not.toContain('当前模型看不到图')
    expect(note.split('\n')).toHaveLength(2)
    // `locale` 是我们自己加的字段：内核的 prompt 入参是严格形状，多一个字段就可能被拒。
    const kernelRequest = vi.mocked(host.sessionController.prompt).mock.calls[0]?.[0]
    expect(kernelRequest).not.toHaveProperty('locale')
    expect(kernelRequest).toMatchObject({ sessionId: 'session-1', mode: 'queue' })
  })

  it('picks the interface language out of Accept-Language, defaulting to zh', () => {
    expect(handoffLocaleOf(undefined)).toBe('zh')
    expect(handoffLocaleOf('zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh')
    expect(handoffLocaleOf('en-US,en;q=0.9')).toBe('en')
    // 不认识的语种不猜：退回中文，也就是这个功能原本的口径。
    expect(handoffLocaleOf('fr-FR,fr;q=0.9')).toBe('zh')
    // 客户端排了优先级就照它排的走。
    expect(handoffLocaleOf('fr-FR,en;q=0.5')).toBe('en')
  })

  it('hands off right after the user switches to a text-only model', async () => {
    // 真机现场（2026-10-11 20:37）：用户把会话切到纯文本模型 agnes-2.5-flash，
    // **还没用它跑过一轮**就发了图 → 被内核以 MODEL_DOES_NOT_SUPPORT_IMAGES 拒收。
    // 那种时刻投影正是 `lastUsed: <旧的视觉模型>` + `next: <纯文本模型>`；
    // 如果读错字段名（去找内部 state 的 `pending`），就会退回 lastUsed、
    // 判定「旧的那个支持图片、不用插手」→ 图片原样交给内核 → 被拒。
    //
    // 这条用例的桩**不再无视参数**：两个模型的模态不同，读错字段立刻现形。
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb8-'))
    const workspace = await mkdtemp(path.join(tmpdir(), 'daw-handoff-ws8-'))
    const { host, api } = await makeBridge({
      modalities: ['text'],
      fallbackDir: fallback,
      roots: [{ id: 'root-1', realPath: workspace }],
      sessionCwd: workspace,
      selection: {
        lastUsed: { provider: 'p', model: 'vision-old' },
        next: { provider: 'p', model: 'text-only-new' },
      },
    })
    vi.mocked(host.llm.resolveModelInfo).mockImplementation(async (_provider, model) =>
      model === 'vision-old' ? { inputModalities: ['text', 'image'] } : { inputModalities: ['text'] })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [
          { type: 'text', text: '看这张图' },
          { type: 'image', mediaType: 'image/png', data: PNG, name: '截图.png' },
        ],
      },
    })

    // 判定必须基于 next（真正要用的模型）—— 也就是按它去查模态。
    expect(vi.mocked(host.llm.resolveModelInfo)).toHaveBeenCalledWith('p', 'text-only-new')
    const content = sentContent(host)
    expect(content.some(part => part.type === 'image')).toBe(false)
    expect(sourcePath(content[1]?.text)).toBeTruthy()
  })

  it('honours the configured 识图路径, and reading follows the same setting', async () => {
    // 设置页里那栏「识图路径」是可改的（默认 `.dsh-images`，「当前默认」只读）。
    // 这条用例钉住两头：写盘用**当前值**，读图也用**当前值** —— 否则改完设置，
    // 新图落到新目录、显示却还在旧目录里找，用户看到的是「图不见了」。
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb9-'))
    const workspace = await mkdtemp(path.join(tmpdir(), 'daw-handoff-ws9-'))
    let subdir = 'shots'
    const { host, api } = await makeBridge({
      modalities: ['text'],
      fallbackDir: fallback,
      roots: [{ id: 'root-1', realPath: workspace }],
      sessionCwd: workspace,
      subdir: () => subdir,
    })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [{ type: 'image', mediaType: 'image/png', data: PNG, name: 'shot.png' }],
      },
    })

    const note = sentContent(host)[0]?.text ?? ''
    const filePath = sourcePath(note)
    expect(filePath!.startsWith(path.join(workspace, 'shots'))).toBe(true)
    // 给人看的那行展示的也是当前目录，不是写死的 .dsh-images。
    expect(note).toContain('shots/')

    const name = path.basename(filePath!)
    const read = await api.sessions.readHandoffImage({ rpcId: 'r', payload: { sessionId: 'session-1', name } })
    expect(read.result.ok).toBe(true)
    if (read.result.ok) expect(Buffer.from(read.result.value.bytes).toString('base64')).toBe(PNG)

    // 把设置改回出厂默认：同一张图就从「找不到」变成「在新目录里找」——
    // 读路径确实跟着设置走，而不是记住某个旧的落点。
    subdir = '.dsh-images'
    const moved = await api.sessions.readHandoffImage({ rpcId: 'r2', payload: { sessionId: 'session-1', name } })
    expect(moved.result.ok).toBe(false)
    if (!moved.result.ok) expect(moved.result.error.message).toMatch(/HANDOFF_IMAGE_NOT_FOUND/)
  })

  it('falls back to the DSH dir when the session cwd matches no authorized root', async () => {
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb2-'))
    const workspace = await mkdtemp(path.join(tmpdir(), 'daw-handoff-ws2-'))
    const { host, api } = await makeBridge({
      modalities: ['text'],
      fallbackDir: fallback,
      roots: [{ id: 'root-1', realPath: workspace }],
      // 会话 cwd 在授权根之外（给一个不存在于任何根下的路径）。
      sessionCwd: '/somewhere/else',
    })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [{ type: 'image', mediaType: 'image/png', data: PNG }],
      },
    })

    const filePath = sourcePath(sentContent(host)[0]?.text)
    expect(filePath!.startsWith(fallback)).toBe(true)
  })

  it('keeps native image parts when the model declares image input', async () => {
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb3-'))
    const { host, api } = await makeBridge({ modalities: ['text', 'image'], fallbackDir: fallback })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [{ type: 'image', mediaType: 'image/png', data: PNG }],
      },
    })

    const content = sentContent(host)
    expect(content).toHaveLength(1)
    expect(content[0]?.type).toBe('image') // 原生缩略图路径，别抢它的活
  })

  it('leaves content alone when model metadata is missing (unresolved)', async () => {
    // 拿不准就走原路 —— 内核在 inputModalities 为 undefined 时也不拒。
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb4-'))
    const { host, api } = await makeBridge({ modalities: undefined, fallbackDir: fallback })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [{ type: 'image', mediaType: 'image/png', data: PNG }],
      },
    })

    expect(sentContent(host)[0]?.type).toBe('image')
  })

  it('does not touch text-only messages and never consults model metadata for them', async () => {
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb5-'))
    const { host, api } = await makeBridge({ modalities: ['text'], fallbackDir: fallback })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [{ type: 'text', text: '你好' }],
      },
    })

    expect(sentContent(host)).toEqual([{ type: 'text', text: '你好' }])
    expect(host.llm.resolveModelInfo).not.toHaveBeenCalled()
  })

  it('gives repeated copies of one image the same content-addressed path', async () => {
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb6-'))
    const workspace = await mkdtemp(path.join(tmpdir(), 'daw-handoff-ws6-'))
    const { host, api } = await makeBridge({
      modalities: ['text'],
      fallbackDir: fallback,
      roots: [{ id: 'root-1', realPath: workspace }],
      sessionCwd: workspace,
    })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [
          { type: 'image', mediaType: 'image/png', data: PNG },
          { type: 'image', mediaType: 'image/png', data: PNG },
        ],
      },
    })

    const paths = sentContent(host).map(part => sourcePath(part.text))
    expect(paths[0]).toBeTruthy()
    expect(paths[0]).toBe(paths[1]) // 同一张图 → 同一个文件，不堆副本
  })

  it('can be switched off entirely', async () => {
    const fallback = await mkdtemp(path.join(tmpdir(), 'daw-handoff-fb7-'))
    const { host } = makeHost()
    vi.mocked(host.llm.resolveModelInfo).mockResolvedValue({ inputModalities: ['text'] })
    const api = createDsh02ApiProxy(host, { imageHandoff: false, imageHandoffDir: fallback })

    await api.sessions.prompt({
      rpcId: 'p',
      payload: {
        sessionId: 'session-1',
        mode: 'queue',
        content: [{ type: 'image', mediaType: 'image/png', data: PNG }],
      },
    })

    expect(sentContent(host)[0]?.type).toBe('image')
  })
})
