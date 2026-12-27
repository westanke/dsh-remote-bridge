import { PLUGIN_VERSION } from '../shared/version.ts'

/**
 * 桥的**能力位**：这个服务端能做哪些事，由服务端自己声明。
 *
 * ## 为什么要有它（而不是让客户端比版本号）
 *
 * 先说清一件事：README 里那句「要求 bridge ≥ 2.3.7」是给**用户**看的安装门槛，
 * 而客户端**代码里并没有**版本比较、也没有处理 `connection.ready`（已核实）。
 * 于是服务端能力不足时，手机端只会「静默少一个功能」—— 审批卡片不弹，
 * 看起来与「本来就没有待审批」一模一样（这个坑踩过两次，根因都在插件侧）。
 * 这份清单要解决的正是它：让客户端能把「服务端不支持」与「本来就没有待办」分开。
 *
 * 顺带说清为什么版本号不适合当判据 —— 它有两个毛病：
 *
 * 1. **粒度太粗**：一个版本里加了五件事，客户端只能整包接受或整包拒绝；
 * 2. **方向错了**：能不能用取决于「服务端现在提供什么」，而版本号只是它的历史编号。
 *    服务端完全可能在同一版本里因为配置原因关掉某个能力（比如文件下载开关）。
 *
 * 所以 `connection.ready` 会带上这份清单，客户端可以按**能力位**做特性探测。
 * 版本号仍然保留（诊断与日志要用），但不再是唯一的兼容判据。
 *
 * ## 两类用途（别把第二类当死代码删掉）
 *
 * 这份清单同时服务两个目的，**同一项能力位对它们意味着不同的事**：
 *
 * 1. **我方客户端的分支判据** —— 目前只有 3 项：
 *    `approvals-v1` / `questions-v1`（历史 `dsh-companion` 的 `REQUIRED_CAPABILITIES`，
 *    该仓已停止更新；仅作历史兼容依据：
 *    缺了就明说「插件过旧、卡片不会出现」）与 `session-archive-list-v1`
 *    （决定会话面板是否显示「已归档」入口）。
 * 2. **对外声明** —— 其余所有能力位（数量以本文件数组为准，勿在注释里写数字，
 *    加一个位就要改注释的纪律只会让注释过期）。它们回答的是「这台服务端能做什么」，
 *    **服务的是任何客户端（包括第三方）**，而不是某一处分支。
 *
 * 所以：**「我方客户端没用到」不等于「没人用」**。删掉第 2 类会破坏对外承诺
 * （而且第 1 类里那两个名字一旦消失，客户端会对**所有用户**误报插件过旧 ——
 * `tests/capabilities.spec.ts` 因此专门钉住了它们）。
 *
 * 反过来，**加位要克制**：只有当「客户端可能需要据此分支」或「这是一个稳定的对外能力面」时才加。
 * 服务端加端点/事件时应当同步考虑加位（它是对外契约的一部分），但不要为一次性的内部改动加位。
 *
 * ## 纪律（加之前先读）
 *
 * - 能力位是**对外承诺**：加了就不能悄悄撤（客户端可能已经按它分支），
 *   要撤必须发新的能力位并把旧的标成 deprecated。
 * - 命名固定为 `<能力>-v<主版本>`；语义变更（不是新增字段，而是改变既有字段含义）
 *   要升 `-v2`，不能原地改 `-v1` 的含义。
 * - **加能力位必须能在契约里指出依据**：一个 OpenAPI 路径 + 方法，或一个 AsyncAPI 事件。
 *   `tests/capabilities.spec.ts` 会拿这份依据去 `docs/api/openapi.yaml` 里逐条核对 ——
 *   声明与契约文件绑死，避免「文档说支持、契约里没有」。
 * - 只声明**已经稳定**的东西：还在改的接口先别进来（宁可客户端探测不到而走老路）。
 */
export const BRIDGE_CAPABILITIES: readonly string[] = [
  // —— 设备与授权 ——
  'device-pairing-v1', // POST /pairings/exchange、GET /devices/self
  // —— 文件 ——
  'file-browse-v1', // GET /roots、GET /roots/{rootId}/entries、GET /roots/{rootId}/content
  // 2026-11-28 起帧面补齐：写/改名/删除走 file-write、file-rename、file-delete，
  // 回收站走 trash-list、trash-restore（与列出的 REST 路径同一实现）。
  'file-write-v1', // 帧 file-write/file-rename/file-delete + POST/PATCH/DELETE /roots/{rootId}/entries、PUT /roots/{rootId}/content
  'file-trash-v1', // 帧 trash-list/trash-restore + GET /trash、POST /trash/{trashId}/restore
  // —— 会话 ——
  'session-list-v1', // GET /chat/sessions、POST /chat/sessions
  'session-rename-v1', // PATCH /chat/sessions/{sessionId}
  'session-fork-v1', // POST /chat/sessions/{sessionId}/fork
  'session-archive-v1', // POST /chat/sessions/{sessionId}/archive
  'session-archive-list-v1', // GET /chat/sessions?archived=true（列出已归档；恢复不在本桥能力内）
  // 会话置顶（2026-11-28）：只有帧，没有 REST —— 新能力只进 `/ws/mobile`。依据是
  // AsyncAPI 的四个帧名（session-pin / session-unpin 及其同名应答 session-pinned /
  // session-unpinned）；`workspaces` 帧同时开始带 `pinnedSessionIds`。
  'session-pin-v1', // WS: session-pin / session-unpin / session-pinned / session-unpinned
  'history-v1', // 会话历史读（历史 message 写已走 message-open/chunk/finish 帧）
  // 子会话（团队成员）历史的**只读**窄口（2026-10-30）。为什么必须是独立一位：
  // 子会话被 `sessions.list` 刻意滤掉，`history-v1` 那条路径对子会话 id 永远 404 ——
  // 客户端拿 history-v1 探测不到「这个桥能不能读团队成员的历史」。依据是新路径本身。
  'subagent-history-v1', // 帧 subagent-history + GET /chat/sessions/{leadSessionId}/subagents/{subagentId}/messages
  // 团队动作会话级开关（2026-12-18）：读沿用 `agent-team` 帧（其 agentTeam 投影本就带
  // enabled），写是新帧 `team-mode-set`，经 owner peer 调内核 `agentTeams/setEnabled`。
  // 依据 = AsyncAPI 帧 team-mode-set；随 agentTeams Remote 在场而声明（见
  // CAPABILITY_REQUIREMENTS 的 agentTeams 键与 index.ts 的周期探测）。**从未声明的后果**：
  // 客户端会把「老桥没有这个帧」误判成「本机没有团队配置」，开关入口直接消失而不是
  // 点了才收到 UNKNOWN_TYPE —— 能力位是客户端区分这两种状态的唯一判据。
  'team-mode-v1', // WS: agent-team（enabled 字段）+ team-mode-set → team-mode-set
  'turn-cancel-v1', // POST /chat/runs/{id}/cancel
  'session-config-v1', // GET /chat/sessions/{id}/models、PUT …/model、PUT …/agent-preset
  'commands-v1', // GET/POST /chat/sessions/{sessionId}/commands
  'agent-presets-v1', // GET /chat/agent-presets
  // —— 工作区与设置 ——
  'workspace-list-v1', // GET/POST /chat/workspaces
  'workspace-manage-v1', // 帧 workspace-update/workspace-delete + PATCH/DELETE /chat/workspaces/{workspaceId}
  'provider-settings-v1', // GET/POST /settings/providers（含 PATCH/DELETE 与 discover）
  'model-catalog-v1', // GET /settings/models
  'plugin-inventory-v1', // GET /settings/plugins
  'plugin-toggle-v1', // PATCH /settings/plugins
  // 通用设置命名空间面（2.6.0 起；3.0.0 迁帧）：不再为每个插件写专用接口，
  // 客户端按返回的 `schema` 自建表单。3.0.0 起读走 `settings-namespaces` 帧、
  // 写走 `plugin-settings-mutate` 帧，REST 路径已删；能力位沿用不重命名。
  'settings-namespaces-v1', // settings-namespaces / plugin-settings-mutate 帧
  // 大消息分块上传（3.0.0）：相册原图 base64 2.5–9 MB 走三帧，绕过单帧 1 MiB 上限。
  'large-message-v1', // message-open / message-chunk / message-finish 帧
  // —— 交互与事件 ——
  'approvals-v1', // GET …/approvals + POST …/decision + chat.approval.*
  'questions-v1', // GET …/questions + POST …/answer
  'turn-failure-v1', // chat.turn.failed
  // —— 本仓在 2026-10-17 加的传输层保证 ——
  'history-byte-budget-v1', // 见 history-budget.ts：超预算时从最旧端丢并置 hasMore
  // WS `history` 帧的 `compact: true` 参数（2026-11-24，issue #IKXGYV）：请求有界摘要投影 ——
  // 事件里每个超长字符串压到「首 512 + 标记 + 尾 512」，响应带 `compact: true` 标明
  // 「这批是摘要、别当全文缓存」。纯服务端投影，`beforeSeq` 翻页照旧可用。
  // 助手消息里的媒体路径投影（2026-12-09，ADR-0012）：history 的 assistant/message
  // content 里会出现 `{type:'media', mediaType, path, name}` 块（视频/音频/svg）。
  // 纯服务端投影，不新增路径/端帧；依据是既有 history 契约 + API.md 的块说明。
  'media-blocks-v1',
  'history-compact-v1', // 见 history-budget.ts compactHistoryEvents：AsyncAPI history 帧 description
  // 「只列每轮用户提问」的窄口帧（2026-12-02，用户报「读取全部轮次很慢」）：服务端自己翻页
  // 抽 `user/message`（滤掉 runtime-context / skill-catalog 等注入变体），回一份扁平清单。
  // 为什么必须是独立一位：老桥没有这一帧，会回 UNKNOWN_TYPE；客户端要靠这个位区分
  // 「服务端能直接给目录」与「只能拿 compact 历史自己逐页扫」——两者的等待时间差一个量级。
  'history-questions-v1', // AsyncAPI 帧 history-questions（见 history-questions.ts）
  'interaction-replay-v1', // 见 chat-adapter.replayPending*：新连接会补推仍待处理的审批/提问
  'session-snapshot-v1', // chat.session.snapshot：订阅基线（持久 seq 的切点），供断档检测
  // —— /ws/mobile 会话投影读取（2026-10-28）：都读 session/projections，不需额外内核服务 ——
  'mobile-tasks-v1', // WS tasks：当前任务列表（todos 投影），只读
  'mobile-goal-read-v1', // WS goal：当前目标投影（读基线）；写操作还需内核 goals Remote
  'mobile-session-stats-v1', // WS session-stats / context-usage：统计条与上下文占用投影
  // —— 队列与目标 activation（issue IKX1ZM，2026-11-21）——
  // 与上面三位不同，这两位**不是**「读投影」那么简单：一写、一 Remote 读。
  'mobile-queue-v1', // WS session-queues / queue-update / queue-item-updated：
  //   读 = inbox 投影，写 = 内核 session/updateQueue，推送 = 变化后重读整份快照
  'mobile-goal-activation-v1', // WS goals-get / goal-updated 的 activation 字段：
  //   只有内核 goals/get 能给（GoalProjection 故意不含 activation），所以是运行时探测面
  // —— 后台任务（ctx.jobController，2026-10-20 加）——
  // 远程场景下「任务跑飞了停不掉」是真焦虑：人不在电脑前，卡住的 bash 任务只能干等。
  'job-list-v1', // GET /chat/sessions/{sessionId}/jobs
  'job-output-v1', // GET /chat/sessions/{sessionId}/jobs/{jobId}/output
  'job-kill-v1', // POST /chat/sessions/{sessionId}/jobs/{jobId}/kill
  // —— App 侧的 REST 对等面（2026-10-28，契约 docs/project/BFF-REST-CONTRACT.md）——
  // 三条都是**只增不改**的端点；老 App 不认这些位也不会坏，新 App 靠它们决定
  // 「这个入口该不该出现」。依据一律是路径本身（`tests/capabilities.spec.ts` 逐条核对）。
  'attachment-chunked-upload-v1', // POST /chat/sessions/{sessionId}/attachments/uploads
  'chat-schedules-v1', // GET /chat/schedules、POST /chat/schedules
  'speech-transcription-v1', // POST /chat/speech/transcriptions
  // —— 内核端点目录与通用调用面（issue #26 阶段 2 起）——
  // 这两个位**没有**契约字面量可指：它们描述的是「这台进程能不能读到内核的
  // Typert 登记表、能不能被允许按端点名调用」，属于**运行时探测面**，
  // 不新增 REST 路径（阶段 5 的 WS 帧落地后才有事件字面量）。
  // `tests/capabilities.spec.ts` 因此对它们用空依据（既有先例：mobile-tasks-v1 等）。
  'kernel-endpoint-catalog-v1', // 运行时：ctx.typert.local.list() 非空
  'kernel-call-v1', // 运行时：目录非空 + 端点白名单非空（阶段 5 起才可能为真）
  // —— 设备工具 / 工作区投影 / 图片通道（issue IKZX7G）——
  // 工作区变更拉取：帧 workspace-changes-summary/workspace-changes-diff，
  // 依赖内核可选服务 workspaceChanges，缺席时帧回 workspace-changes-unavailable。
  'workspace-changes-v1', // WS: workspace-changes-summary / workspace-changes-diff
  // 工具结果图片：工具事件交付时附带持久附件引用（tool/result、tool/ptc-dispatch、
  // tool/code-dispatch），字节走既有 attachment 帧。位固定声明（不探测），
  // 依据是 AsyncAPI 的事件帧 images 字段。
  'tool-result-images-v1', // 事件帧 images 字段
  // 设备工具（手机端能力）：设备注册模块工具清单，Agent 经 phone_* 工具下发调用。
  // 依赖内核 tools registry 可选服务，缺席时剔除（见 CAPABILITY_REQUIREMENTS 的 phoneTools 键）。
  'device-tools-v1', // WS: device-tools-register / device-tools-status / device-tool-invoke / device-tool-result / device-tool-cancel / device-tools-permissions
  // —— 插件管理补齐（issue IL00L0）——
  // 帧名与网关 v0.12.2 同名，客户端按同一套 kind 找回调。
  'plugin-management-v1', // WS: plugin-install-cancel / plugin-bundle-set-enabled / plugin-entry-set-enabled / plugin-settings-mutate / plugin-version-exemptions / plugin-version-exemption-set
  // 更新进度推送 + 两层结果（外层 PluginUpdateResult + 内层 ChangeResult）。
  // 位固定声明：进度帧只在「客户端自己发起了更新」时才有内容，没有更新在跑时
  // 不发这个位等于让客户端以为「这桥不支持看更新进度」。
  'plugin-updates-v1', // WS: plugin-update-state（进度）+ plugin-update-result（两层结果）
  // —— 宿主级任务模型（issue IL00L0）——
  // 与 chat-schedules-v1（REST 对等面）并存：这条说的是 WS 帧面上的宿主级语义
  // （分页 + CAS 的 expectedUpdatedAt + delete-inactive 的 confirm）。
  'schedule-management-v2', // WS: schedule-list（active/limit/offset + shown/total）/ schedule-edit（action/expectedUpdatedAt/patch）/ schedule-delete-inactive（confirm）
  // —— 语音（issue IL00L0）——
  // 网关用的是 speech-input-v1（覆盖「语音输入」这一整面：目录、订阅、准备、转写）；
  // 桥此前的 speech-transcription-v1 说的是 REST 那条转写端点。两条并存：
  // 前者是 WS 帧面，后者是 REST 对等面。
  'speech-input-v1', // WS: speech-catalog / speech-subscribe / speech-unsubscribe / speech-configure / speech-prepare / speech-cancel-preparation / speech-transcribe / speech-cancel
  // —— 分信道与二进制分帧（2026-12-03）——
  // 分信道：客户端在 upgrade 头声明 X-DSH-Channel: control | conversation，
  // 缺省 legacy（老客户端行为不变）。跨道请求回 wrong-channel 错误帧。
  // 位固定声明：客户端带这个头就能用，不需要服务端探测。
  'split-channels-v1', // WS: X-DSH-Channel 头 + wrong-channel 错误帧
  // 二进制分帧：文件字节走二进制 WS 帧（零膨胀），base64 文本帧仍并存。
  // 位固定声明，依据是 AsyncAPI 的 binaryChunk 帧定义。
  'binary-framing-v1', // WS: 二进制块（DSHB 帧头 64 字节）
  // 图片二进制通道（2026-12-03）：图片走**会话面**（files.read/files.write +
  // 会话归属），与文件那条（授权根）判据不同，所以分帧、分授权、分 spool。
  // 上传：image-upload-open → 二进制块 → image-upload-finish（换图片形态凭证，
  // 零膨胀；宿主不支持流式图片上传时回 fallback=inline-base64 让客户端内联）。
  // 下载：image-download-open → image-download-read → 二进制块。
  'image-binary-v1', // WS: 图片分块上传/下载（DSHB kind=4）
  // —— 轮次大纲（issue IL00L0）——
  // 帧 turn-outline-updated：整份大纲数组（turn/seq/prompt/response），
  // 客户端整体替换。读的是 session/projections 的 `values.turnOutline`。
  //
  // 为什么位固定声明而不探测：投影单元 `turnOutline` 由宿主 profile 决定
  // （官方 Web profile 组合了 @deepseek-ai/dsh-session-turn-outline，自定义 profile
  // 可能没有）。位说的是「桥这一面支持发这个帧」，不是「这台机器一定有大纲数据」——
  // 宿主没挂单元时投影里没有这个键，桥就不推；这与内核端点缺席的处理一致。
  'turn-outline-v1', // WS: turn-outline-updated（依赖投影里的 values.turnOutline 键，缺则不推）
  // —— Timeline 只读投影（issue IL00L4，2026-12-15）——
  // 帧 timeline（读帧应答）/ timeline-updated（整份快照推送）：读 session/projections
  // 的 `values.timeline`（内核实验插件 @deepseek-ai/dsh-timeline 注册，key='timeline'）。
  // 位固定声明（与 turn-outline-v1 同一判据）：位说的是「桥这一面支持收发这两帧」，
  // 宿主有没有挂 timeline 投影单元看数据——没挂时读帧回 null、永不推，客户端据此隐藏面板。
  'mobile-timeline-v1',
  // —— 思考与回复翻译（issue #33 / dsh-Chat#6，2026-12-11）——
  // 走**既有**的通用内核调用面（`kernel-call` 帧），不新增帧也不新增 REST：
  // 客户端 `kernelCall('cotTranslation/limits')` 先读当前接受的 provider/语言与单次
  // 文本上限，再用 `kernelCall('cotTranslation/translate', args:{request:{…}})` 逐段翻。
  //
  // 为什么必须是独立一位，而不能只靠 `kernel-call-v1`：后者只说「这台桥能按端点名调
  // 内核」，端点目录里有没有 `cotTranslation/*` 取决于**内核装了哪个插件**（翻译 bundle
  // 是可选的）。客户端要据此决定「思考行要不要出翻译入口」—— 探测不到就该干脆不出，
  // 而不是点下去才收到 `METHOD_NOT_ALLOWED`。
  //
  // 依据用空数组（运行时探测面，与 kernel-call-v1 同一先例）：它描述的是「白名单里有
  // 这两个端点」，不新增任何 REST 路径或 WS 事件。
  'translation-v1', // 运行时：KERNEL_ALLOWLIST 含 cotTranslation/limits + cotTranslation/translate
  // —— 会话已读/未读（issue IL2FG6，2026-12-13）——
  // 接内核 0.3.0 `@deepseek-ai/dsh-client-ui-session-status`（cordis 服务名
  // `sessionStatus`）的宿主侧阅读记录：`sessionStatus/follow`（流，先发 baseline
  // 再推 changed）+ `sessionStatus/mark`。在此之前桥的未读完全由客户端内存推导
  // （`PIN-AND-UNREAD.md` §0：没有 lastReadSeq、没有 POST /read、重启即清），
  // 跨设备不共享、离线期间完成的会话补不上提醒、也看不见「宿主侧判定该轮失败」。
  //
  // 为什么位名不叫 `session-status-v1`：桥已经有一个同名的 `host/session-status`
  // 帧（`frame-hub.ts` 自己的 running 投影），同名前缀会让后来者把两件不同的事
  // 认成一件。`session-read` 说的是「读没读」，与 running 正交。
  //
  // 依据是 AsyncAPI 帧 session-read-subscribe / session-read-unsubscribe /
  // session-read-mark → session-read / session-read-end；随内核可选服务
  // `sessionStatus` 缺席而剔除（见 CAPABILITY_REQUIREMENTS）。
  'session-read-v1', // WS: session-read-subscribe / session-read-unsubscribe / session-read-mark
  // —— DS Bot 只读访问面（issue IL2S3S，2026-12-14）——
  // 经内核 `dsBot/call` / `dsBot/feed` Remote 转发 DS Bot 的 Bot 模式视图；
  // 读白名单：hello / state / chat / room-chat / notices / avatar。
  // 随 DS Bot 插件缺席而剔除（周期探测 `dsBot/call hello`，见 index.ts）。
  // 依据是 AsyncAPI 帧 ds-bot-call / ds-bot-feed-subscribe / ds-bot-feed-unsubscribe
  // → ds-bot-result / ds-bot-feed / ds-bot-feed-end。
  'ds-bot-v1', // WS: ds-bot-call / ds-bot-feed-subscribe / ds-bot-feed-unsubscribe
  // DS Bot 写访问面（ds-bot-write-v1，issue IL2S3S）：独立 ds-bot-write 帧，
  // 需要 chat.write；写端点白名单与参数校验见 ds-bot-write.ts，只开放团队协作写面。
  'ds-bot-write-v1',
  // —— 手机端 Git 核心 + GitHub PR 封闭动词（LOCAL-01）——
  // 依据是 AsyncAPI 帧（18 个封闭动词，不新增 REST 路径）；仓库根只认已登记根。
  'git-v1', // WS: git-repo / git-status / ... / git-pr-comments
  'relay-routes-v1', // LOCAL-02：候选线路数据化，按实际端口上报
  'relay-control-v1', // LOCAL-03：手机侧中继只读诊断与本地控制面边界
  'process-detail-v1', // LOCAL-04：过程详情 / 停止交代 / 来源指针
  'skills-management-v1', // LOCAL-05：技能目录与操作卡封闭动词
  'references-v1', // LOCAL-06：@ 引用发现与子代理续话/打断
  'channels-management-v1', // LOCAL-07：渠道与账号只读投影
]

/**
 * 历史事件的**格式版本**（不是包版本，也不是上游的 session format）。
 *
 * 语义：`events` 数组里每个元素的**形状**约定。下列变化必须 +1：
 * - 改变既有字段的含义（例如 `seq` 从「会话事件序号」改成别的）；
 * - 把某个字段从可选变成必填（或反过来）而客户端需要据此分支；
 * - 事件类型改名。
 * 只是**新增**可选字段**不必**升版（客户端 `ignoreUnknownKeys` 会忽略）。
 *
 * 当前为 1（首版）。客户端可以在 `GET /messages` 的响应里读到它；
 * 将来若出现不兼容变更，服务端会连同游标一起拒绝（返回 `resetRequired`），
 * 免得客户端把新形状的事件按老规则解析、拼出一段**看起来正常但内容是错的**历史。
 *
 * **本轮只做声明，不做强制校验**：强制会破坏已发布客户端的 `beforeSeq` 分页
 * （它们不认识这个字段，也就谈不上带对版本）。等客户端开始读它之后再打开校验。
 */
export const HISTORY_FORMAT_VERSION = 1

/**
 * 运行时**不可用**的能力位：服务端此刻做不了这些事，就不该声明。
 *
 * ## 为什么必须过滤（这是本节最重要的一条）
 *
 * 能力位的全部意义是让客户端把「服务端不支持」与「本来就没有」分开
 * （见文件头的说明）。而 `jobController` 是**可选宿主服务**：0.2.0-rc.2 上没有它，
 * 三个 `/jobs` 端点在那套内核上根本不会被挂载（`index.ts` 直接不下发，路由返回 404）。
 * 若 `connection.ready` 仍然宣告 `job-list-v1`，客户端按位探测后就会去打一个必然
 * 404 的端点 —— 这恰好是这份清单本身想消灭的那种「静默少一个功能」。
 *
 * ## 为什么按「能力位 → 依赖的服务」映射，而不是在调用点手写过滤
 *
 * 声明与端点必须**同源**。把「哪个位依赖哪个可选服务」写在一处，将来再加一个
 * 可选服务只需要在这里补一行；散在调用点就会漂。
 */
/** 运行时能力开关。缺省（不传键）一律当作可用，见 {@link availableCapabilities}。 */
export interface CapabilityFlags {
  jobs?: boolean
  /** 内核 typert Gateway 在不在（schedule Remote 的 catalog/create/edit 都走它）。 */
  schedule?: boolean
  /** 内核 typert Gateway 在不在（`speech` 目录与转写都要经它）。 */
  speech?: boolean
  /**
   * 内核 Typert 登记表读得到端点目录（`ctx.typert.local.list()` 非空）。
   *
   * 判据是**目录非空**而不是「网关在」：登记表是空的话，桥能做的仍然只是手抄端点，
   * 声称有目录等于让客户端按描述符驱动去调一个它看不到的清单。
   */
  kernelCatalog?: boolean
  /**
   * 通用内核调用面可用：目录非空**且**端点白名单非空。
   *
   * 白名单（阶段 5 的 `kernel-allowlist.ts`）是**唯一执法点**；在它落地之前这个位
   * 恒为 `false` —— 声明一个没人能服务的能力面，比不声明更糟。
   */
  kernelCall?: boolean
  /** 内核 tools registry 在不在（设备工具 phone_* 的注册与下发通道，issue IKZX7G）。 */
  phoneTools?: boolean
  /**
   * 翻译端点真的在内核目录里：`cotTranslation/limits` **与** `cotTranslation/translate`
   * 两个端点都在。
   *
   * 为什么不能复用 `kernelCall`：那条只要求「目录里**至少有一个**端点在白名单里」，
   * 而翻译 bundle 是内核的可选插件 —— 没装它时 `kernelCall` 依然为真（别的端点撑得起），
   * 客户端据此出了翻译入口，点下去必然 `kernel-endpoint-unknown`。所以必须单独探测
   * 「这两个端点本机在不在」。
   */
  translation?: boolean
  /** 内核可选服务 workspaceChanges（dsh-remote-bridge-changes）在场时 workspace-changes-v1 才有效。 */
  workspaceChanges?: boolean
  /**
   * 内核可选服务 `sessionStatus`（dsh-client-ui-session-status，0.3.0-rc.1 起）在场时
   * `session-read-v1` 才有效。
   *
   * 缺席时必须剔除：两个帧（subscribe / mark）都要经 `typertGateway` 打到这个服务上，
   * 服务不在就只会回 `session-read/unavailable`。发位等于让客户端打开一个必然失败的入口。
   */
  sessionRead?: boolean
  /**
   * DS Bot 插件（ds-bot 0.4.x）的 `dsBot` Remote 可用时 `ds-bot-v1` 才有效。
   *
   * 判据是周期探测 `dsBot/call hello` 成功：DS Bot 可能晚于桥 apply 才注册端点，
   * 不能把 apply 期的「没探到」钉成永久 false。
   */
  dsBot?: boolean
  /**
   * 内核 `agentTeams` Remote 在场（Typert 目录里有 `agentTeams/setEnabled` 端点）时
   * `team-mode-v1` 才有效。
   *
   * 判据不用「调一次看看」：`agentTeams` 唯一的方法是写操作 `setEnabled`，拿它当探针
   * 会真的改用户设置。改判 cordis 服务 `agentTeams` 在场 +（内核有 remotes 注册表时）
   * `agentTeams/setEnabled` 真的在 **`typert.remotes`** 目录里（它在 Remote 面，不在
   * `typert.local`，拿 local catalog 判会永远探不到）。每 15s 现读（AgentTeamsProbe），
   * 插件晚于桥注册也能补上。
   * 缺席时不发位：`team-mode-set` 帧回 `team-mode-set/unavailable`，而「读」仍可用
   * （agent-team 投影不依赖这个 Remote）。
   */
  agentTeams?: boolean
}

const CAPABILITY_REQUIREMENTS: Readonly<Partial<Record<string, keyof CapabilityFlags>>> = {
  'job-list-v1': 'jobs',
  'job-output-v1': 'jobs',
  'job-kill-v1': 'jobs',
  // 定时任务：随 typertGateway Remote 同生死。DSH 0.2.2 起 catalog/create/edit
  // 都注册在远程面上（宿主 ctx.schedule 端口不再需要）；网关缺席时三个端点
  // 只会回 503 —— 那种情况下发位等于让客户端打开一个必然失败的入口，所以剔除。
  'chat-schedules-v1': 'schedule',
  // 语音：**故意只在「网关整体缺失」时剔除，不因「内核没装语音包」而剔除**。
  // 判据的差别在于端点还能不能给出有意义的答复：没有语音包时 `GET …/catalog`
  // 仍然 200 `{available:false, reason}`（见 bff-speech.ts），这是一句**真话**，
  // 客户端据此区分「桥支持语音、但本机没配」与「桥不支持语音」——两者的 UI
  // 已经分别做了（前者引导去插件管理装语音包，后者直接隐藏入口）。
  // 只有连 typert Gateway 都没有（极老内核）时端点才只能 503，那才不发位。
  'speech-transcription-v1': 'speech',
  // 内核端点目录：判据是「登记表读出来的目录非空」，不是「网关在」——
  // 目录是本阶段唯一真正的交付物，空目录等于没有（见 index.ts 的探测点）。
  'kernel-endpoint-catalog-v1': 'kernelCatalog',
  // 通用调用面：目录 + 白名单都非空才给位（白名单是阶段 5 的唯一执法点）。
  'kernel-call-v1': 'kernelCall',
  // 翻译：比 `kernel-call-v1` 更严 —— 要的是**这两个端点本身**都在目录里，
  // 而不只是「目录里有某个白名单端点」。理由见 `CapabilityFlags.translation`。
  'translation-v1': 'translation',
  // 工作区变更：内核可选服务 workspaceChanges 缺席时，帧只回 workspace-changes-unavailable。
  'workspace-changes-v1': 'workspaceChanges',
  // 设备工具：内核 tools registry 缺席时 phone_* 工具无法注册，位随之剔除。
  'device-tools-v1': 'phoneTools',
  // 会话已读/未读：内核可选服务 sessionStatus 缺席时两个帧都只能回 unavailable。
  'session-read-v1': 'sessionRead',
  // DS Bot 只读面：dsBot Remote 缺席时帧回 ds-bot/unavailable，不发位。
  'ds-bot-v1': 'dsBot',
  'ds-bot-write-v1': 'dsBot',
  // 团队动作开关：agentTeams Remote 缺席时写帧只会回 unavailable，不发位。
  'team-mode-v1': 'agentTeams',
}

/**
 * 这台进程此刻真的能提供的能力位。
 *
 * @param flags - 运行时可用性；**缺省当作「全都可用」**。
 *   缺省必须保守地全给：测试替身与老调用点（不传参）拿到的仍是完整清单，
 *   行为与加参数之前一字不差 —— 否则这个改动会悄悄改掉所有既有测试的期望。
 */
export function availableCapabilities(flags: CapabilityFlags = {}): string[] {
  return BRIDGE_CAPABILITIES.filter((capability) => {
    const requirement = CAPABILITY_REQUIREMENTS[capability]
    if (requirement === undefined) return true
    // `undefined` = 调用方没声明 → 当作可用（见参数说明）；只有 `false` 才是真的不可用。
    return flags[requirement] !== false
  })
}

/**
 * `connection.ready` 事件的载荷。
 *
 * 每次调用返回**新的副本**：调用方（或测试）改它不该影响常量，
 * 否则一处手滑就会让整个进程后续所有连接都收到被改过的能力清单。
 */
export function connectionReadyData(flags: CapabilityFlags = {}): { bridgeVersion: string; capabilities: string[] } {
  return { bridgeVersion: PLUGIN_VERSION, capabilities: availableCapabilities(flags) }
}
