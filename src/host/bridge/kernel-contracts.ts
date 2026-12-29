/**
 * 0.2.x 宿主服务的**结构视图**。只声明桥真正调用的成员；真实服务比这丰富。
 *
 * 为什么单独成文件（issue #26 阶段 4）：这些类型是「内核长什么样」的**抄录**，
 * 不是桥的逻辑。与永久留桥的语义（`kernel-services.ts`）混在一起时，
 * 没人分得清「这行是内核契约」还是「这行是桥的补丁」。
 *
 * 纪律：本文件只放类型，不放函数。改这里 = 抄录变了（内核改签名），
 * 而不是行为变了。
 */

import type { PromptContentPart, UserQuestionAnswer, UserQuestionView } from '../chat-adapter.ts'

export type PromptContentPartLike = PromptContentPart

/**
 * `ctx.fileUploads`：内核的文件上传服务。
 *
 * 由内核的 `@deepseek-ai/dsh-client-file-upload` 以 cordis 服务的形式暴露，
 * 因此插件**不需要**把字节转发到内核的 HTTP 路由（那条路由只绑 loopback，手机也到不了）。
 *
 * 两条入口的差别就是**内存放大**：`upload()` 吃 base64 字符串，100 MiB 的文件
 * 会让桥进程涨到约 567 MiB（实测 5.67 倍，见 issue #23）；`uploadStream()` 吃字节流，
 * 内核边收边落盘，内存基本不动。桥跑在宿主进程里 —— 涨爆的是宿主。
 */
export interface FileUploadsLike {
  upload(
    agent: unknown,
    request: { data: string; name?: string },
    signal: AbortSignal,
  ): Promise<{
    receiptId: string
    /**
     * Kernel `FileAttachmentRef` (`{attachmentId, name, bytes}`). Present on
     * 0.2.1-rc.5 and 0.2.2-rc.1 alike; typed optional so an unexpected host
     * shape degrades to the receipt-only view instead of crashing the upload.
     */
    file?: { attachmentId: string; name: string; bytes: number }
  }>
  /**
   * 流式上传（0.2.2-rc.1 起内核才有；附件 provider 也要支持流式落盘）。
   *
   * **可选**：老内核没有这个方法，桥会回落成 base64 那条路。
   * 签名与 `upload()` 刻意不同 —— 这里**不需要** agent，内核自己按 sessionId 解析
   * （session-controller 已注册 resolver，冷会话也能解析出来）。
   */
  uploadStream?: (request: {
    sessionId: string
    data: AsyncIterable<Uint8Array>
    name?: string
    signal?: AbortSignal
  }) => Promise<{
    receiptId: string
    file?: { attachmentId: string; name: string; bytes: number }
  }>
  /**
   * 流式图片上传（0.2.2-rc.5 起内核才有；附件 provider 也要支持图片落盘）。
   *
   * **可选**：老内核没有这个方法，桥会退回「客户端内联 base64」那条路。
   *
   * 与 `uploadStream()` 的差别：这条产出的是 **ImageAttachmentRef**
   * （图片附件引用），不是文件附件引用 —— 图片进 prompt 时内核要的是
   * 「图片形态的暂存凭证」，文件形态的图片会被当成普通文件附件丢掉。
   */
  uploadImageStream?: (request: {
    sessionId: string
    data: AsyncIterable<Uint8Array>
    mediaType: string
    name?: string
    signal?: AbortSignal
  }) => Promise<{
    receiptId: string
    image: {
      attachmentId: string
      mediaType: string
      bytes: number
      width?: number
      height?: number
      name?: string
    }
  }>
  /**
   * 把凭证绑定到某次 prompt。返回值不 commit 的话凭证会被回收 ——
   * 所以调用方必须在 prompt **成功之后** commit()。
   */
  bindPrompt(agent: unknown, receiptIds: readonly string[], requestId: string): { commit(): void }
}

/**
 * `ctx.attachments`：内核的附件存储。
 *
 * 为什么会话里的图片必须经由它：消息**发送时**图片是 base64 内联的，但**存进历史后**
 * 会变成 `{type:'image', attachment:{attachmentId:'sha256:…'}}` 这样的引用 ——
 * 字节在附件存储里，不在事件里。客户端只拿到 id，所以必须有一步「按 id 取字节」，
 * 否则历史里的图片一律显示不出来。
 */
export interface AttachmentStoreLike {
  readImage(
    /**
     * 附件引用。
     *
     * `attachmentId` 是唯一的**定位**字段（内核用 `ID_PATTERN.exec()` 取出 sha256
     * 再拼 `objects/<前两位>/<sha>`）；而 `mediaType` / `bytes` / `width` / `height`
     * 参与读后**完整性校验** —— 缺任何一项都会抛 `ATTACHMENT_CORRUPT`，
     * 哪怕字节已经正确读出来了。
     */
    ref: { attachmentId: string; mediaType?: string; bytes?: number; width?: number; height?: number },
    signal?: AbortSignal,
  ): Promise<{ ref: { mediaType: string }; data: Uint8Array }>
}

/**
 * 内核的 `SessionAddress` 判别联合（`dsh-api-session-controller` 的
 * types.d.ts:406-414）。普通会话用 `kind:'session'`，**子会话必须**用
 * `kind:'subagent'` 并带上父会话 id —— 内核在 `validateAddress()` 里对
 * `{kind:'session'}` 且 header.origin==='subagent' 直接抛
 * `session/agent-busy: "subagent Sessions require their durable parent address"`。
 * 也就是说：子会话历史一直是可读的，只是必须按内核要的地址形状去问。
 */
export type SessionAddressLike =
  | { kind: 'session'; sessionId: string }
  | {
    kind: 'subagent'
    parentSessionId: string
    childSessionId: string
    mode: 'one-shot' | 'continuable' | 'unknown'
  }

/**
 * 内核的 `ImageAttachmentRef`（`dsh-attachment` types.d.ts:7-27）。
 *
 * 0.2.2 起 `session/attachment` 的请求必须携带**完整 ref**（五必填：
 * `attachmentId` / `mediaType` / `bytes` / `width` / `height`；可选
 * `name` / `originalDimensions`）—— 内核 schema 明说 sessionId
 * 「Gateway permission scope only; neither Session existence nor its
 * image references are checked」，**不再代查引用**（0.2.1 会拿会话事件
 * 里的真实 ref 做完整性校验，语义变了，见 @patch attachment-ref-resolve）。
 */
export interface ImageAttachmentRefLike {
  attachmentId: string
  mediaType: string
  bytes: number
  width: number
  height: number
  name?: string
  originalDimensions?: { width: number; height: number }
}

export interface SessionControllerLike {
  list(request: { cursor?: string }, signal: AbortSignal): Promise<{ items: readonly unknown[] }>
  create(request: { workspaceId?: string; cwd?: string; sessionId?: string; agentPreset?: string }): Promise<{ sessionId: string; agentPreset?: string }>
  /**
   * Live follow stream. Its first frame is always a `snapshot` carrying the
   * opening window (`cursor`, `records`, `hasMore`). Since DSH 0.2.2 `page()`
   * accepts an omitted `throughSeq` (observed log end), but the bridge still
   * anchors every `page()` to this snapshot `cursor` — see `page` below.
   */
  follow(request: {
    address: SessionAddressLike
    maxMessages?: number
    /**
     * Assistant presentation frames are opt-in: without `assistantStream: true`
     * the host emits durable events only, so a live stream would carry no
     * incremental text at all (the transcript then appears only after commit).
     */
    assistantStream?: true
  }, signal: AbortSignal): AsyncIterable<{
    type?: string
    cursor?: number
    records?: readonly unknown[]
    hasMore?: boolean
  }>
  prompt(request: { requestId: string; sessionId: string; mode: 'queue' | 'steer'; content: readonly PromptContentPartLike[]; clientTimeZone?: string }, signal: AbortSignal): Promise<{ accepted: true }>
  cancel(request: { sessionId: string }): { accepted: true }
  rename(request: { sessionId: string; title: string }): Promise<{ title: string; seq: number }>
  fork(request: { sessionId: string; atSeq?: number }): Promise<{ sessionId: string }>
  /**
   * Read one message-aligned history page without activating an Agent.
   *
   * DSH 0.2.2 made `throughSeq` optional (omitted = the observed log end);
   * the bridge still anchors it to the follow opening frame's `cursor` because
   * the page window is `(beforeSeq, throughSeq]` — anchoring keeps the returned
   * slice adjacent to the caller's oldest known record no matter how much
   * traffic arrived since the follow opened (omitting it would let fresh
   * records occupy the window and shift the slice away from `beforeSeq`).
   * 0.2.2 renames this method `session/events` and keeps `page` as a
   * deprecated alias — the alias is used here on purpose (identical wire
   * shape, one less rename to roll back).
   */
  page(request: {
    address: SessionAddressLike
    throughSeq?: number
    beforeSeq?: number
    maxMessages?: number
  }, signal: AbortSignal): Promise<{ records: readonly unknown[]; hasMore: boolean }>
  /**
   * 取一张**历史图片**的字节（内核主机端方法，名字就叫 `attachment`）。
   *
   * 0.2.1 语义：请求只带 `{sessionId, attachmentId}`，内核内部一次做完三件事
   *（校验会话引用、调 `ctx.attachments.readImage`、用会话事件里的真实 ref
   * 做完整性校验）——内核代查引用。
   *
   * **0.2.2 起语义变了**：请求必须携带**完整 ref**
   * `{sessionId, attachment: ImageAttachmentRefLike}`，schema 明说 sessionId
   * 「Gateway permission scope only; neither Session existence nor its image
   * references are checked」——内核不再代查引用，五必填字段（attachmentId /
   * mediaType / bytes / width / height）齐才放行。桥侧要从会话历史 records 里
   * 把 ref 摘出来（见 bridge/attachments.ts 的 `resolveImageRef`，
   * @patch attachment-ref-resolve）。
   *
   * 为什么字节仍要走它、不能自己调 `ctx.attachments`：实测本机这条 profile 里
   * `ctx.attachments` 是 **MISSING**（诊断日志
   * `ctx.attachments MISSING（所以改走内核 sessionController.readAttachment）`），
   * 自己拼 ref 那条路根本走不通。
   *
   * 注意方法名：**主机端叫 `attachment`**，客户端契约里才叫 `readAttachment`
   *（`dsh-api-session-controller/lib/types/client/contract/session.d.ts`）。
   * `data` 是 **base64 字符串**（主机端实现里 `Buffer.from(stored.data).toString("base64")`），
   * 不是 Uint8Array —— 调用方要自己解码。
   */
  attachment(request: { sessionId: string; attachment: ImageAttachmentRefLike }): Promise<{ attachment: { mediaType: string }; data: string }>
  selectModel(request: { sessionId: string; provider: string; model: string; reasoningEffort?: string }): Promise<{ selected: unknown }>
  // `modelCatalog()` 在 DSH 0.3.0-rc.1 从 SessionController 上**删掉了**，
  // 目录搬到 `ctx.modelController.catalog()`（见 ModelControllerLike）。这里不再声明，
  // 免得有人顺手直调 —— 那在 rc.1 上是 `undefined is not a function`。
  /**
   * Projection baseline for one session. Unlike the catalog this is per-session,
   * which is what makes it the source of the session's *current* model selection
   * (`values.modelSelection`).
   */
  projections(request: { sessionId: string }, signal: AbortSignal): Promise<
    { asOfSeq?: number; values?: Record<string, unknown> } | null
  >
  /**
   * Block until session quiescence, pending input, or timeout (DSH 0.2.2
   * `session/wait`; P2-C). The value is passed through opaquely — the shape is
   * `{reason:'idle'|'input-required'|'timeout', state:{cursor,active,running,queue,pendingInput}, output:{records,truncated}}`
   * and the bridge does not interpret it beyond the adapter's field clamps.
   */
  wait(
    request: { sessionId: string; timeoutMs?: number; afterSeq?: number; maxMessages?: number },
    signal: AbortSignal,
  ): Promise<unknown>
  resolveAgent(sessionId: string): Promise<unknown>
}

export interface WorkspaceControllerLike {
  create(request: { path: string }): Promise<{ workspace: unknown; created: boolean }>
  rename(request: { workspaceId: string; title: string }): Promise<unknown>
  delete(request: { workspaceId: string }): Promise<{ deleted: boolean }>
  archiveSession(request: { sessionId: string }): Promise<{ archivedSessionIds: readonly string[] }>
  pinSession(request: { sessionId: string }): Promise<{ pinnedSessionIds: readonly string[] }>
  unpinSession(request: { sessionId: string }): Promise<{ pinnedSessionIds: readonly string[] }>
}

export interface WorkspaceRegistryLike {
  list(): readonly {
    id: string
    /** 0.3.x 直接给 path；0.4.0 起移除，改由 environments 提供。 */
    path?: string
    /** 0.4.0 起的工作区默认环境 id。 */
    defaultEnvironmentId?: string
    title: string
    createdAt: string
    updatedAt: string
    sessionIds?: readonly string[]
  }[]
  /** 0.4.0 起注册表持有环境表（`mainDirectory(defaultEnvironmentId)` 给主目录）。 */
  readonly environments?: {
    mainDirectory(environmentId: string): string | undefined
  }
  /**
   * 注册表级（registry-global）归档集合：被归档、应从**所有**分组界面隐藏的会话 id。
   *
   * 内核 `dsh-workspace` 的 `WorkspaceRegistry` 用 getter 暴露它
   * （`lib/types/index.d.ts` 的 `get archivedSessionIds(): readonly SessionId[]`），
   * 且 `ctx.workspaceRegistry` 就是这个实体。声明成可选：老内核或测试替身可能没有，
   * 读不到时退化成空集合，只是过滤失效，不该让整条列表读崩掉。
   */
  readonly archivedSessionIds?: readonly string[]
  /**
   * 注册表级（registry-global）置顶集合：工作区列表里被置顶的会话 id。
   *
   * 与 `archivedSessionIds` 一样由内核 `WorkspaceRegistry` 的 getter 提供
   * （`pinnedSessionIds`），同样声明成可选：老内核或测试替身可能没有，
   * 读不到时退化成空集合（即「没有置顶」）。
   */
  readonly pinnedSessionIds?: readonly string[]
}

export interface SettingsControllerLike {
  describe(): { writable: boolean; hasDocument: boolean; namespaces: readonly unknown[] }
  mutate(ns: string, ops: readonly unknown[], expectedRevision: number | undefined): Promise<unknown>
}

export interface CredentialsControllerLike {
  describe(refs: readonly string[]): Promise<Record<string, unknown>>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}

export interface AgentPresetsLike {
  list(): Promise<readonly unknown[]>
  remoteExportList(): Promise<unknown>
  resolveAgent?: never
  select(agent: unknown, agentPreset: string): Promise<string>
}

/**
 * 内核 `dsh-permission-presets`（cordis 服务名 `permissionPresets`）。
 *
 * @patch
 * id: permission-presets-catalog-bff
 * for: 内核把「权限预设清单」放在**独立的远程服务**上（`@Remote('catalog')`），
 *      而会话投影里那条同名 wire 视图只给 `currentValue`（`wire.view: state => ({ currentValue })`），
 *      两者没有任何交叉引用。客户端要列候选档位就只能自己编。
 * why: 没有正规写法可用 —— 内核的 Host FaceModel 里没有「把 catalog 并进投影」这个方法；
 *      插件唯一的入口就是那个远程服务。
 * until: 内核把候选项并进投影，或提供一条已含 options 的查询。
 * test: tests/permission-presets.spec.ts
 */
export interface PermissionPresetsLike {
  catalog(): Promise<unknown>
}

/**
 * 内核 `@deepseek-ai/dsh-api-settings-controller` 的模型目录（cordis 服务名 `modelController`）。
 *
 * DSH `0.3.0-rc.1` 把模型目录从 `SessionController.modelCatalog()` 挪到了这里，
 * 端点名同时从 `session/modelCatalog` 变成 `models/catalog`（见 issue #36）。
 * 返回形状没变：`{ default, routableProviders, groups, failures }` —— 所以消费侧
 * （`readSessionModels` / `readLlmModels` / 图片交接的模型判定）只换取值入口，字段照旧。
 *
 * **可选服务**：rc.1 上 web profile 一定挂它，但「必须有」会让 inject 变成硬依赖，
 * 一旦某个 profile 没挂就把整个插件打成 INACTIVE。所以由 `optionalService` 运行时读，
 * 读不到时模型目录降级为空（客户端会看到「目录不可用」，而不是插件整个不工作）。
 */
export interface ModelCatalogLike {
  default?: unknown
  routableProviders?: readonly string[]
  groups?: readonly unknown[]
  failures?: readonly { id?: unknown; name?: unknown; message?: unknown }[]
}

export interface ModelControllerLike {
  catalog(): Promise<ModelCatalogLike>
}

/**
 * 内核 `dsh-api-job-controller`（cordis 服务名 `jobController`）。
 *
 * 后台任务（目前只有 bash 一种 producer kind）的只读观察 + 人类取消。
 *
 * **`list` 与 `follow` 是流，不是一次性查询** —— 内核类型上就是
 * `AsyncIterable<JobListFrame>` / `AsyncIterable<JobFollowFrame>`。但 list 的首帧
 * 就是全量 truth（内核注释原文：「Whole-set replacement, so a reconnect's first
 * frame is already the truth」），所以 REST 侧读**第一帧**即可得到完整清单，
 * 不必把 HTTP 变成长连接（手机端耗电、断线重连都更难）。
 *
 * 只有 `kill` 是同步的，且它的返回只有两种：`requested` / `already-finished`
 * —— 没有「不存在」这一档，未知 job 走 `job/not-found` 远程错误。
 *
 * 结构类型照 `dsh-api-job-controller/lib/types/{index,types}.d.ts` 与
 * `dsh-jobs/lib/types/view.d.ts` 抄，只留本插件真用到的那部分。
 */
export interface JobControllerLike {
  /** 流：首帧全量，随后每次生命周期提交后一帧。 */
  list(request: { sessionId: string }, signal: AbortSignal): AsyncIterable<{
    type?: string
    jobs?: readonly unknown[]
  }>
  /** 流：opened 锚点 → 若干 output 批次 → 终态 status，之后正常关闭。 */
  follow(request: { sessionId?: string; jobId: string; from?: number }, signal: AbortSignal): AsyncIterable<{
    type?: string
    job?: unknown
    from?: number
    chunks?: readonly unknown[]
    next?: number
    lossy?: true
  }>
  /**
   * 人类取消。返回 `requested`（已受理）或 `already-finished`（已终态，无需再杀）。
   *
   * 注意它**不是** Promise：内核类型上就是同步返回。调用方 `await` 它也合法
   * （await 非 Promise 返回原值），所以这里按内核原样声明成同步。
   */
  kill(request: { sessionId: string; jobId: string }): { outcome: 'requested' | 'already-finished' }
}

export interface LlmLike {
  /** Live routes, as `{ id, name }` rows. */
  listProviders(): readonly { id: string }[]
  /**
   * Every route an adapter plugin could activate through configuration, live or
   * dormant, carrying the settings namespace and path that configures it.
   * Configuration surfaces merge this with `listProviders()` for liveness.
   */
  listConfigurableProviders(): readonly {
    provider: string
    displayName: string
    settingsNs: string
    settingsPath: readonly string[]
    declared?: boolean
    defaultBaseURL?: string
    /** Environment variables that may override the default base URL, in priority order. */
    baseURLEnv?: readonly string[]
    /** Native authentication the adapter can fall back to when no key is stored. */
    nativeAuth?: { env?: readonly string[]; oauth?: boolean }
    error?: string
  }[]
  discoverModels(settingsNs: string, request: unknown, signal?: AbortSignal): Promise<readonly unknown[]>
  /**
   * 一个路由 + 模型 id 的**真实元数据**。
   *
   * 为什么必须用它、而不是自己猜模型能不能看图：内核拒绝「给纯文本模型发图片」时
   * 用的就是**这个方法**（`SessionController` 的 prompt 准入里
   * `this.ctx.llm.resolveModelInfo(...)` 再查 `inputModalities`）。入口要与内核
   * 得出同一个结论，只能查同一份元数据 —— 名字、前缀、家族表都是启发式，会漂。
   */
  resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfoLike | undefined>
}

/**
 * `ctx.llm.resolveModelInfo()` 返回值里桥消费的那几个字段。
 *
 * 内核的 `LlmResolvedModelInfo` 比这更宽（还有 `reasoning` / `systemPromptUpdate`
 * / `toolUpdate`），这里只声明真正读的：上下文容量与默认输出上限。
 *
 * **为什么必须从 `resolveModelInfo` 拿、而不是从 `modelCatalog()` 拿**：
 * 0.2.x 的 `ModelCatalogModel` 只有 `{ id, name, description?, reasoning? }` ——
 * 目录里**没有** `contextWindow` / `maxTokens` / `inputModalities`。这三个只在
 * `LlmResolvedModelInfo`（= `LlmModelInfo` + `context` + `defaultMaxTokens`）里。
 * 目录条目自带这两个字段是 1.x 的旧形状，2.x 拆开了。
 */
interface LlmResolvedModelInfoLike {
  /** 输入模态；`undefined` = 未知，显式缺 `image` = 负能力。 */
  readonly inputModalities?: readonly string[]
  /** 上下文容量（请求 + 响应合计 token 上限）；内核不知道时不存在。 */
  readonly context?: { readonly contextWindow: number }
  /** 调用方不显式给上限时，adapter 会用的每请求输出上限。 */
  readonly defaultMaxTokens?: number
}

/** Host services the bridge consumes; assembled by `src/index.ts` from `ctx`. */
export interface Dsh02HostServices {
  sessionController: SessionControllerLike
  workspaceController: WorkspaceControllerLike
  workspaceRegistry: WorkspaceRegistryLike
  settingsController: SettingsControllerLike
  credentialsController: CredentialsControllerLike
  agentPresets: AgentPresetsLike
  /**
   * 权限档位目录（`ctx.permissionPresets`）——**可选**。
   *
   * 0.2.1 的 web profile 上有；0.2.0-rc.2 上没有。inject 是硬依赖，
   * 所以它不能进 inject，只能声明成可选，由 `optionalService` 运行时读；
   * 读不到时权限档位走 `FALLBACK_PERMISSION_CATALOG` + BFF。
   */
  permissionPresets?: PermissionPresetsLike
  /**
   * 后台任务控制器（`ctx.jobController`，`@deepseek-ai/dsh-api-job-controller`）。
   *
   * 为什么要它：远程场景下「任务跑飞了停不掉」是真焦虑 —— 人不在电脑前，
   * 一个卡住的 bash 任务只能干等。手机端需要能看到清单并终止它。
   *
   * 与 `sessionController` 不同，这个是 `TypertRemoteService`（不是 `@Remote`
   * 控制器集合），但结构类型消费方式完全一样：只声明用到的成员，缺了就明确报错。
   */
  /**
   * 后台任务控制器（`ctx.jobController`）——**可选**。
   *
   * 只有 DSH 0.2.1 的 web profile 挂了这个服务；0.2.0-rc.2 上没有，
   * 而 inject 是硬依赖（缺一个整个插件不激活），所以它**不能**出现在 inject 里，
   * 只能在这里声明成可选，由 `optionalService` 运行时读。
   */
  jobController?: JobControllerLike
  /**
   * 模型目录控制器（`ctx.modelController`，`@deepseek-ai/dsh-api-settings-controller`）——**可选**。
   *
   * DSH `0.3.0-rc.1` 起，模型目录不再挂在 `sessionController` 上（那里已删 `modelCatalog()`），
   * 改由这个服务提供。不在 inject 里 —— 与 [jobController] 同一个理由：inject 是硬依赖，
   * 缺一个整个插件不激活；而「内核版本不够」该由 `engines.dsh` 裁决并给出明确引导，
   * 不该表现为「插件莫名其妙不工作」。
   */
  modelController?: ModelControllerLike
  llm: LlmLike
  /**
   * 内核附件存储（`ctx.attachments`）；会话历史里的图片要经它取字节。
   *
   * 必须是**已经取到的服务对象**，不能是 `ctx` 本身：cordis 的注入属性是有生命周期的
   * 惰性访问器，只在 `apply` 执行期间可读。把它存进 `host` 里、等到 HTTP 请求回调
   * （`readAttachment`）里再读，就会撞上
   * `cannot get property "attachments" without inject` —— 请求链路本身没问题，
   * 挂在服务端、而且只在真的去取图时才炸，所以很难在本地测出来。
   */
  /**
   * 内核附件存储（`ctx.attachments`）——**可选**。
   *
   * 0.2.0-rc.2 的 web profile 上没有这个服务（诊断日志实测 MISSING），
   * 而 inject 是硬依赖，所以它只能声明成可选，由 `optionalService` 运行时读；
   * 读不到时附件读取走内核 `sessionController.attachment()`。
   */
  attachments?: AttachmentStoreLike
  /**
   * Kernel file-upload service (`ctx.fileUploads`)——**可选**。
   *
   * 为什么用它而不是内核那条 `/api/session/uploadFileBinary` HTTP 路由：那条路由
   * 只绑 loopback（手机根本到不了），而这个 cordis 服务就在同一个进程里，插件可直接调。
   *
   * 可选的原因同 [attachments]：0.2.0-rc.2 的 web profile 上没有它。
   */
  fileUploads?: FileUploadsLike
  /**
   * Cordis event bus of the host context. Used for the two facts the old
   * `apiProxy` event streams carried that no controller returns: session
   * registry changes and the approval answerer waterfall.
   *
   * `options.prepend` 是 Cordis `EventsService.on` 的原生选项（cordis 4.0.2
   * `src/events.ts:143`、`:255`：`const method = options.prepend ? 'unshift' : 'push'`）。
   * 审批与提问两个钩子**必须**传 `{ prepend: true }` —— 原因见
   * `ApprovalBridge.attach` 与 `QuestionBridge.attach` 的注释。
   */
  on(
    event: string,
    listener: (...args: any[]) => unknown,
    options?: { prepend?: boolean },
  ): () => void
}



/**
 * 内核 `ctx.userQuestions`（`@deepseek-ai/dsh-user-questions`）里本插件要用到的方法。
 *
 * 为什么自己写结构类型：本插件刻意不 import 任何 `@deepseek-ai/*`（见
 * docs/project/COMPATIBILITY.md），内核服务一律按结构消费。
 *
 * **`continued` 属于内核的非公开表面**：它在已发布的 `lib/types/index.d.ts` 里被标成
 * `private`，但运行时就是普通方法（`lib/types/index.js:156`），所以能调 ——
 * 升级内核版本时要重新验一遍这个入口。
 */
export interface UserQuestionsLike {
  /** 悬空的、还能回答的问题（内核内部按 `state === 'continued'` 过滤）。 */
  continued(agent: unknown): unknown
  /** 把答案作为插话消息送进 agent；返回 `false` = 没有匹配的悬空问题。 */
  answer(agent: unknown, callId: string, answer: UserQuestionAnswer): boolean
}
