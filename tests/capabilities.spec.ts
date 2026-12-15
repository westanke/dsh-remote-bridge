import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { availableCapabilities, BRIDGE_CAPABILITIES, connectionReadyData, HISTORY_FORMAT_VERSION } from '../src/host/capabilities.ts'
import { PLUGIN_VERSION } from '../src/shared/version.ts'

const openapi = readFileSync(new URL('../docs/api/openapi.yaml', import.meta.url), 'utf8')
const asyncapi = readFileSync(new URL('../docs/api/asyncapi.yaml', import.meta.url), 'utf8')

/**
 * 每个能力位的**依据**：它承诺的东西在契约文件里出现的字面量。
 *
 * 这张表是刻意手写的（不是从 openapi 自动推出来的）：
 * 自动推只能证明「路径存在」，证明不了「这条路径支撑的就是这个能力」。
 * 手写 + 双向断言（能力位少了/多了都红）才能把声明钉在契约上。
 */
const EVIDENCE: Record<string, { openapi?: string[]; asyncapi?: string[] }> = {
  'device-pairing-v1': { openapi: ['/pairings/exchange', '/devices/self'] },
  'file-browse-v1': { openapi: ['/roots/{rootId}/entries', '/roots/{rootId}/content'] },
  // 两条依据都写：REST 路径是旧客户端的门槛，帧是新能力的实际落点（2026-11-28）。
  'file-write-v1': {
    openapi: ['/roots/{rootId}/entries', '/roots/{rootId}/content'],
    asyncapi: ['file-write', 'file-written', 'file-rename', 'file-renamed', 'file-delete', 'file-deleted'],
  },
  'file-trash-v1': {
    openapi: ['/trash', '/trash/{trashId}/restore'],
    asyncapi: ['trash-list', 'trash-restore', 'trash-restored'],
  },
  'session-list-v1': { openapi: ['/chat/sessions'] },
  'session-rename-v1': { openapi: ['/chat/sessions/{sessionId}'] },
  'session-fork-v1': { openapi: ['/chat/sessions/{sessionId}/fork'] },
  'session-archive-v1': { openapi: ['/chat/sessions/{sessionId}/archive'] },
  // 依据是那个 query 参数本身（路径与 session-list-v1 共用，靠参数名区分能力）。
  'session-archive-list-v1': { openapi: ['name: archived'] },
  // 会话置顶只有帧：请求/应答四个帧名就是依据（AsyncAPI 的 enum + description）。
  'session-pin-v1': { asyncapi: ['session-pin', 'session-unpin', 'session-pinned', 'session-unpinned'] },
  'history-v1': { openapi: ['/chat/sessions/{sessionId}/messages'] },
  // 子会话历史是**另一条**路径：普通 history 对子会话 id 永远 404（被 sessions.list 滤掉），
  // 所以这条能力位不能拿 history-v1 的路径当依据。
  'subagent-history-v1': {
    openapi: ['/chat/sessions/{leadSessionId}/subagents/{subagentId}/messages'],
    asyncapi: ['subagent-history'],
  },
  'turn-cancel-v1': { openapi: ['/chat/runs/{id}/cancel'] },
  'session-config-v1': {
    openapi: ['/chat/sessions/{sessionId}/model', '/chat/sessions/{sessionId}/agent-preset'],
  },
  'commands-v1': { openapi: ['/chat/sessions/{sessionId}/commands'] },
  'agent-presets-v1': { openapi: ['/chat/agent-presets'] },
  'workspace-list-v1': { openapi: ['/chat/workspaces'] },
  'workspace-manage-v1': {
    openapi: ['/chat/workspaces/{workspaceId}'],
    asyncapi: ['workspace-update', 'workspace-updated', 'workspace-delete', 'workspace-deleted'],
  },
  'provider-settings-v1': {
    openapi: [
      '/settings/providers',
      // PATCH/DELETE 单个供应商 —— 能力位说的是「这个能力面在不在」，而
      // `/settings/providers`（列表）在、单条写不在的中间态并不存在；三条路径同进同出，
      // 所以合成一条位，但依据要列全，否则「为什么这个位能代表 PATCH」无从查证。
      '/settings/providers/{providerId}',
      '/settings/providers/{providerId}/discover',
    ],
  },
  'model-catalog-v1': { openapi: ['/settings/models'] },
  'plugin-inventory-v1': { openapi: ['/settings/plugins'] },
  'plugin-toggle-v1': { openapi: ['/settings/plugins'] },
  // 依据是这两条路径本身；`/settings/namespaces/{ns}` 与 `/settings/namespaces` 是两个独立
  // 能力动作（读全表 / 按 ns 写），但同属一个能力面，故合成一条位。
  'settings-namespaces-v1': {
    openapi: ['/settings/namespaces', '/settings/namespaces/{ns}'],
  },
  'approvals-v1': {
    openapi: [
      '/chat/sessions/{sessionId}/approvals',
      '/chat/sessions/{sessionId}/approvals/{approvalId}/decision',
    ],
  },
  'questions-v1': {
    openapi: [
      '/chat/sessions/{sessionId}/questions',
      '/chat/sessions/{sessionId}/questions/{callId}/answer',
    ],
  },
  'turn-failure-v1': { asyncapi: ['chat.turn.failed'] },
  'session-snapshot-v1': { asyncapi: ['chat.session.snapshot'] },
  // /ws/mobile 会话投影读取（tasks/goal/session-stats/context-usage）：与 history 同源
  // （都读内核 session/projections），不新增 REST 路径，属行为面，故无契约字面量可指。
  'mobile-tasks-v1': {},
  'mobile-goal-read-v1': {},
  'mobile-session-stats-v1': {},
  // 队列与目标 activation（issue IKX1ZM）：这两位**有**契约字面量可指 ——
  // 它们不是纯行为面，而是 AsyncAPI 里真有的帧名。
  // queue-update 读的是 inbox 投影、写的是内核 session/updateQueue；goals-get 代理
  // 内核 goals/get（GoalProjection 故意不含 activation，投影给不了这个字段）。
  'mobile-queue-v1': { asyncapi: ['session-queues', 'queue-update', 'queue-item-updated'] },
  'mobile-goal-activation-v1': { asyncapi: ['goals-get', 'goal-updated'] },
  // 这两条是**行为保证**，不新增路径/事件，因此没有契约字面量可指：
  // 它们的依据在源码（history-budget.ts / chat-adapter 的 replay 方法）与 API.md 的说明里。
  'history-byte-budget-v1': {},
  // 媒体块投影（ADR-0012）：与上一条同类，是 history 内容形状的**行为保证**，
  // 不新增路径/事件；依据在 src/host/chat/assistant-media.ts 与 API.md。
  'media-blocks-v1': {},
  // 依据是 AsyncAPI history 帧 description 里的参数说明（data 没有 per-kind schema，
  // 所以用字面量自指：description 里必须出现 `history-compact-v1` 这四个字符）。
  'history-compact-v1': { asyncapi: ['history-compact-v1'] },
  // 提问目录窄口（2026-12-02）：依据是 AsyncAPI 里真有的帧名 `history-questions`
  // （客户端与应答两侧都在 MobileClientFrame / MobileServerFrame 的 enum 里）。
  'history-questions-v1': { asyncapi: ['history-questions'] },
  'interaction-replay-v1': {},
  // 后台任务：三条能力位分别指向自己的端点（list / output / kill 形态不同，
  // 合并成一条会让「只有 kill 可用」的中间态被误判成完整可用）。
  'job-list-v1': { openapi: ['/chat/sessions/{sessionId}/jobs'] },
  'job-output-v1': { openapi: ['/chat/sessions/{sessionId}/jobs/{jobId}/output'] },
  'job-kill-v1': { openapi: ['/chat/sessions/{sessionId}/jobs/{jobId}/kill'] },
  // App 侧 REST 对等面（docs/project/BFF-REST-CONTRACT.md）：依据是各自端点路径。
  // 三条位的取舍见 capabilities.ts 的 CAPABILITY_REQUIREMENTS 注释（语音只在网关缺失时剔除）。
  'attachment-chunked-upload-v1': {
    openapi: ['/chat/sessions/{sessionId}/attachments/uploads', '/chat/sessions/{sessionId}/attachments/uploads/{uploadId}/complete'],
  },
  'chat-schedules-v1': { openapi: ['/chat/schedules', '/chat/schedules/{id}'] },
  'speech-transcription-v1': { openapi: ['/chat/speech/transcriptions', '/chat/speech/catalog'] },
  // 内核端点目录 / 通用调用面（issue #26 阶段 2）。两条都是**运行时探测面**：
  // 依据是「这台进程读不读得到内核的 Typert 登记表」，不新增 REST 路径，
  // 阶段 5 的 WS 帧落地前也没有事件字面量可指。与 mobile-tasks-v1 同类，故用空依据。
  'kernel-endpoint-catalog-v1': {},
  'kernel-call-v1': {},
  // 思考与回复翻译（issue #33 / dsh-Chat#6）：走**既有** `kernel-call` 帧，
  // 不新增帧也不新增 REST —— 与上面两条同为运行时探测面，故用空依据。
  // 与 `kernel-call-v1` 的区别：那条说「能按端点名调内核」，这条说「白名单里真有
  // 翻译那两个端点」（翻译 bundle 是内核的可选插件，装了才有）。
  'translation-v1': {},
  // 工作区变更投影（2026-12-03，issue IKZX7G）：纯帧能力，依据就是两个帧名。
  'workspace-changes-v1': { asyncapi: ['workspace-changes-summary', 'workspace-changes-diff'] },
  // 会话已读/未读（issue IL2FG6，2026-12-13）：三个客户端帧 + 三个服务端帧。
  'session-read-v1': {
    asyncapi: ['session-read-subscribe', 'session-read-unsubscribe', 'session-read-mark', 'session-read', 'session-read-marked', 'session-read-end'],
  },
  // 工具结果图片（2026-12-03，issue IKZX7G）：图片挂在 tool/result 等事件的
  // `images` 字段上，没有独立帧名 —— 依据是 AsyncAPI 里那三个事件 schema。
  'tool-result-images-v1': { asyncapi: ['tool/result', 'tool/ptc-dispatch', 'tool/code-dispatch'] },

  // 设备工具代理（2026-12-03，issue IKZX7G）：帧族齐全（注册/查询/结果回传
  // + 反向 invoke/cancel/permissions），依据是这七个帧名。
  'device-tools-v1': {
    asyncapi: [
      'device-tools-register',
      'device-tools-status',
      'device-tool-result',
      'device-tool-cancelled',
      'device-tools-registered',
      'device-tool-invoke',
      'device-tools-permissions',
    ],
  },
  // 插件管理补齐（issue IL00L0）：依据是补齐的六个帧名。
  'plugin-management-v1': {
    asyncapi: [
      'plugin-install-cancel',
      'plugin-bundle-set-enabled',
      'plugin-entry-set-enabled',
      'plugin-settings-mutate',
      'plugin-version-exemptions',
      'plugin-version-exemption-set',
    ],
  },
  // 更新进度 + 两层结果（issue IL00L0）。
  'plugin-updates-v1': { asyncapi: ['plugin-update-state', 'plugin-update-result'] },
  // 宿主级任务模型（issue IL00L0）：依据是三个帧名（语义差异写在那三条的
  // description 里，但机检认的是帧名本身）。
  'schedule-management-v2': {
    asyncapi: ['schedule-list', 'schedule-edit', 'schedule-delete-inactive'],
  },
  // 轮次大纲（issue IL00L0）：一帧。
  'turn-outline-v1': { asyncapi: ['turn-outline-updated'] },
  // Timeline 只读投影（issue IL00L4）：读帧应答 + 整份快照推送。
  'mobile-timeline-v1': { asyncapi: ['timeline', 'timeline-updated'] },
  // 分信道（2026-12-03）：升级头 X-DSH-Channel + wrong-channel 错误帧。
  // 错误帧不是独立帧名（走通用 error 帧），所以依据落在 asyncapi 的通道说明上。
  'split-channels-v1': { asyncapi: ['split-channels'] },
  // 二进制分帧（2026-12-03）：文件字节走二进制 WS 帧（零膨胀）。
  'binary-framing-v1': { asyncapi: ['binary-framing-v1'] },
  // 图片二进制通道（2026-12-03）：五个客户端帧 + 六个服务端帧。
  'image-binary-v1': {
    asyncapi: [
      'image-upload-open',
      'image-upload-finish',
      'image-upload-cancel',
      'image-download-open',
      'image-download-read',
      'image-upload-opened',
      'image-upload-chunk-accepted',
      'image-upload-completed',
      'image-upload-cancelled',
      'image-download-opened',
      'image-download-chunk',
    ],
  },
  // 语音输入面（issue IL00L0）：八个帧名。
  'speech-input-v1': {
    asyncapi: [
      'speech-catalog',
      'speech-subscribe',
      'speech-unsubscribe',
      'speech-configure',
      'speech-prepare',
      'speech-cancel-preparation',
      'speech-transcribe',
      'speech-cancel',
    ],
  },
  // DS Bot 只读访问面（issue IL2S3S）：请求三帧 + 应答/推送五帧。
  'ds-bot-v1': {
    asyncapi: [
      'ds-bot-call',
      'ds-bot-feed-subscribe',
      'ds-bot-feed-unsubscribe',
      'ds-bot-result',
      'ds-bot-unavailable',
      'ds-bot-forbidden',
      'ds-bot-feed',
      'ds-bot-feed-end',
    ],
  },
  // DS Bot 写访问面（issue IL2S3S）：独立写帧与应答。
  'ds-bot-write-v1': {
    asyncapi: ['ds-bot-write', 'ds-bot-write-result'],
  },
}

describe('bridge capability declaration', () => {
  it('uses one naming scheme and no duplicates', () => {
    expect(new Set(BRIDGE_CAPABILITIES).size).toBe(BRIDGE_CAPABILITIES.length)
    for (const capability of BRIDGE_CAPABILITIES) {
      expect(capability, capability).toMatch(/^[a-z][a-z0-9-]*-v\d+$/)
    }
  })

  it('lets every declared capability point at a literal in the contract files', () => {
    for (const capability of BRIDGE_CAPABILITIES) {
      const evidence = EVIDENCE[capability]
      expect(evidence, `能力位 ${capability} 没有写依据`).toBeDefined()
      for (const literal of evidence?.openapi ?? []) {
        expect(openapi, `${capability} 声称的 ${literal} 不在 openapi.yaml 里`).toContain(literal)
      }
      for (const literal of evidence?.asyncapi ?? []) {
        expect(asyncapi, `${capability} 声称的 ${literal} 不在 asyncapi.yaml 里`).toContain(literal)
      }
    }
  })

  /**
   * 反向断言：依据表里**不许有孤儿**。
   *
   * 少了能力位却留着依据（或加了依据忘了加能力位）会让这张表慢慢变成摆设，
   * 而摆设比没有更糟 —— 它会让人以为「有测试在守」。
   */
  it('has no orphan evidence entries', () => {
    expect(Object.keys(EVIDENCE).sort()).toEqual([...BRIDGE_CAPABILITIES].sort())
  })

  it('reports the plugin version alongside the capabilities', () => {
    const data = connectionReadyData()
    expect(data.bridgeVersion).toBe(PLUGIN_VERSION)
    expect(data.capabilities).toEqual([...BRIDGE_CAPABILITIES])
  })

  /** 返回副本：调用方改它不能污染常量（否则一次手滑影响后续所有连接）。 */
  it('hands out a copy the caller cannot mutate', () => {
    connectionReadyData().capabilities.push('bogus-v1')
    expect(BRIDGE_CAPABILITIES).not.toContain('bogus-v1')
    expect(connectionReadyData().capabilities).not.toContain('bogus-v1')
  })

  /**
   * 跨仓契约钉子：姊妹仓 `dsh-companion` 的 `REQUIRED_CAPABILITIES` 里**写死了**这两个名字 ——
   * 清单里缺任意一个，客户端就会显示「插件过旧、审批与问答卡片不会出现」。
   * 也就是说：删掉它们不是内部重构，而是让客户端对**所有用户**误报。
   */
  it('keeps the two capabilities the Android app treats as required', () => {
    expect(BRIDGE_CAPABILITIES).toContain('approvals-v1')
    expect(BRIDGE_CAPABILITIES).toContain('questions-v1')
  })

  /**
   * App 侧三项 REST BFF 的位（2026-10-28）。Lead 定的名字**不许加别名**：
   * `dsh-companion` 已按这三个字符串分支，改名等于让入口静默消失。
   * 依据用 `operationId` 再钉一道 —— 路径名可能撞车，operation 不会。
   */
  it('declares the three REST BFF capabilities with their contract operations', () => {
    expect(BRIDGE_CAPABILITIES).toContain('attachment-chunked-upload-v1')
    expect(BRIDGE_CAPABILITIES).toContain('chat-schedules-v1')
    expect(BRIDGE_CAPABILITIES).toContain('speech-transcription-v1')
    expect(openapi).toContain('operationId: openChunkedAttachmentUpload')
    expect(openapi).toContain('operationId: completeChunkedAttachmentUpload')
    expect(openapi).toContain('operationId: listSchedules')
    expect(openapi).toContain('operationId: createSchedule')
    expect(openapi).toContain('operationId: createSpeechTranscription')
    expect(openapi).toContain('operationId: getSpeechCatalog')
  })

  /**
   * 内核端点目录的两个位（issue #26 阶段 2）：探测面，只在**真能提供**时才给。
   *
   * 这里是能力位这一侧的一半；另一半（目录非空 ⇒ 给位）钉在
   * `tests/kernel-endpoints.spec.ts` 的 `kernelCapabilityFlags` 用例里。
   */
  it('drops the kernel endpoint bits when the kernel probe finds nothing', () => {
    const withoutKernel = availableCapabilities({ kernelCatalog: false, kernelCall: false })
    expect(withoutKernel).not.toContain('kernel-endpoint-catalog-v1')
    expect(withoutKernel).not.toContain('kernel-call-v1')
    // 其余能力位不受影响（新开关不能把整份清单打掉）。
    expect(withoutKernel).toContain('approvals-v1')
  })

  it('keeps the general call surface off until the endpoint allowlist exists', () => {
    // 阶段 2：目录在、白名单还没落地 —— 只能声明目录，不能声明调用面。
    const catalogOnly = availableCapabilities({ kernelCatalog: true, kernelCall: false })
    expect(catalogOnly).toContain('kernel-endpoint-catalog-v1')
    expect(catalogOnly).not.toContain('kernel-call-v1')
    const both = availableCapabilities({ kernelCatalog: true, kernelCall: true })
    expect(both).toContain('kernel-call-v1')
  })

  it('declares a positive integer history format version', () => {
    expect(Number.isSafeInteger(HISTORY_FORMAT_VERSION)).toBe(true)
    expect(HISTORY_FORMAT_VERSION).toBeGreaterThan(0)
  })
})
