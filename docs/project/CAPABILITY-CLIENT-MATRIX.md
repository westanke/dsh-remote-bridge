# 能力位 ↔ 客户端消费矩阵

> **注：`dsh-companion` 已停止更新。** 本文不再把它作为目标客户端，也不再以它判定
> 「未消费」；它仅在 §2 的历史脚注里留一句对照。

> 生成时间：2026-12-12（2026-12-13 随 v3.0.0 校对；2026-12-29 注明 4.5.x 能力位变动）。桥版本基准 `3.0.0` 快照。
> 客户端基线：`dsh-Chat` 1.0.62（Flutter，代码在 `app/lib`）。
> 桥侧测试基线：134 个测试文件 / 1618 个用例。
>
> **4.5.x 变动**：`plugin-inventory-v1`（#21）与 `plugin-toggle-v1`（#22）随插件清单 REST 一起删除，
> 矩阵中这两行已移除；`GET /roots`、`GET /devices/self`、`GET`/`PATCH /settings/plugins` 等 REST 也已删，
> 表中保留为历史引用或标注「已删」，客户端契约以帧为准。当前能力位全集以 `src/host/capabilities.ts` 为准。
>
> 能力位全集是 `src/host/capabilities.ts` 的 `BRIDGE_CAPABILITIES`，共 **60** 条，
> 顺序即文件顺序。`tests/capabilities.spec.ts` 会拿每条位旁的注释去
> `docs/api/openapi.yaml` / `docs/api/asyncapi.yaml` 逐条核对。
>
> 为什么要有这张表：能力位是「桥做了、客户端不知道要不要用」的**唯一运行时判据**
> （`src/host/capabilities.ts:1-52` 的设计说明）。位在 `hello` / `connection.ready` 里发出去，
> 没有对应客户端代码就是死重量；反过来，客户端没探测就调用，只会在老桥上拿到
> `NOT_IMPLEMENTED` 或 404。这张表把两边对齐一次。
>
> 路径约定：`app/lib/...` 相对 `dsh-Chat/`；不带前缀的路径相对本仓库根。

## 0. 口径（先看这一节，否则数字对不上）

**能力位全集**：`src/host/capabilities.ts:54-231` 的 `BRIDGE_CAPABILITIES`，共 **60** 条，
顺序即文件顺序。每条位旁的注释就是桥自报的契约依据（OpenAPI 路径或 AsyncAPI 帧）；
没有字面量路径的运行时探测位（如 `kernel-call-v1`、`translation-v1`）依据为空数组，
这是 `tests/capabilities.spec.ts` 既有的先例。

**三分类**（本文的判定，不是协议定义）：

| 分类 | 判据 |
| --- | --- |
| **已消费** | `dsh-Chat/app/lib` 里有真实执行路径落到该能力（帧、REST 或 kernel-call 等价通道）。允许「部分消费」（只用了能力的一部分），在证据列写明。 |
| **未消费** | 客户端没有执行路径；能力本身对客户端**可用**，属于「桥能提供、客户端还没接」。只登记了常量/协议封装但无调用点，按未消费计。 |
| **不可消费** | 该位描述的是服务端单方面保证或握手前置事实，客户端拿到它也没有可执行分支（不改变客户端行为）。 |

**两个容易混淆的维度**，本文分列，不合并：

- **功能是否走这条通道**：客户端有没有实现这个功能。
- **是否按位门控**：客户端有没有 `hasCapability('x-v1')` / `CapabilityGate.enabled()` 这类分支。
  dsh-Chat 现在**不再只有两处门控**：`app/lib/bridge/capabilities.dart` 是旧版 57 位的客户端镜像（桥已新增 3 位），
  `app/lib/bridge/capability_gate.dart` 对缺口清单里的 22 条做「位 + 帧」双检；此外
  `workspace_changes.dart:373`、`cot_translation.dart:150`、`device_tools_controller.dart:72`、
  `plugin_frames.dart:63`、`image_transfer.dart:167`、`files_frames.dart:176`、
  `workspace_manage.dart:99`、`gateway_api.dart:89`、`chat_state.dart:220`、
  `schedule_sheet.dart:28`、`goal_dock.dart:223` 等模块仍各自直接判位。
  但「位发了、客户端没读」依然是常态，所以本表以**功能级消费**为主判据。

## 1. 逐位矩阵

图例：`已` = 已消费，`未` = 未消费，`不可` = 不可消费，`部分` = 部分消费。

| # | 能力位（`capabilities.ts` 行） | 桥侧契约（帧或 REST 路径） | dsh-Chat | 客户端证据 / 未消费原因 |
| --- | --- | --- | --- | --- |
| 1 | `device-pairing-v1`（56） | `POST /pairings/exchange`（`GET /devices/self` 已删，设备档案走 `hello`） | **已** | 配对走 WS 子协议 `dsh-pair.<code>`（等价通道）：`app/lib/bridge/gateway.dart:343-353`；`pairHost` 入口 `app/lib/bridge/host_connect.dart:486`；设备自述走 hello。 |
| 2 | `file-browse-v1`（58） | 帧 `roots-list` / `root-resolve` / `file-list` / `file-resolve` + `GET /roots/{rootId}/entries`、`GET /roots/{rootId}/content`（`GET /roots` 已删，改走 `roots-list` 帧） | **已** | 目录帧 `app/lib/bridge/gateway_api.dart:275`；REST 条目 `app/lib/bridge/gateway_rest.dart:294`、字节 `:373`。 |
| 3 | `file-write-v1`（61） | 帧 `file-write` / `file-rename` / `file-delete` + `POST/PATCH/DELETE /roots/{rootId}/entries`、`PUT …/content` | **部分** | 改名 `app/lib/bridge/files_frames.dart:80`（UI `app/lib/ui/file_ops_sheet.dart:467`）、删除 `files_frames.dart:96`（UI `:514`）已接；`writeFile`（`files_frames.dart:58`）只有协议封装、无 UI 调用点，根内写未接。 |
| 4 | `file-trash-v1`（62） | 帧 `trash-list` / `trash-restore`（`GET /trash`、`POST /trash/{trashId}/restore` 已删） | **已** | `app/lib/bridge/files_frames.dart:107`、`:114`；回收站面板 `app/lib/ui/file_ops_sheet.dart:540`、`:559`。 |
| 5 | `session-list-v1`（64） | `GET/POST /chat/sessions`；帧 `sessions` / `session-create` | **已** | `app/lib/bridge/gateway_api.dart:144`（列表）、`:228`/`:254`（新建）。 |
| 6 | `session-rename-v1`（65） | `PATCH /chat/sessions/{sessionId}`；帧 `session-rename` | **已** | `app/lib/bridge/gateway_api.dart:154`。 |
| 7 | `session-fork-v1`（66） | `POST /chat/sessions/{sessionId}/fork`；帧 `fork` | **已** | `app/lib/bridge/gateway_api.dart:176`。 |
| 8 | `session-archive-v1`（67） | `POST /chat/sessions/{sessionId}/archive`；帧 `session-archive` | **已** | `app/lib/bridge/gateway_api.dart:166`；批量归档在 `app/lib/ui/chat_state.dart`。 |
| 9 | `session-archive-list-v1`（68） | `GET /chat/sessions?archived=true`；`sessions` 帧 archived 分支 | **已** | `app/lib/bridge/gateway_api.dart:19`、`:144`（`sessionsFrame(archived:)`）。 |
| 10 | `session-pin-v1`（72） | WS `session-pin` / `session-unpin` → `session-pinned` / `session-unpinned`；`workspaces` 带 `pinnedSessionIds` | **已** | 能力位在则走专用帧：`app/lib/bridge/gateway_api.dart:87-91`；老桥才回落 kernel-call。 |
| 11 | `history-v1`（73） | `GET/POST /chat/sessions/{sessionId}/messages`；帧 `history` | **已** | `app/lib/bridge/gateway_api.dart:464-481`（`beforeSeq` 翻页、`hasMore`/`truncated` 解析）。 |
| 12 | `subagent-history-v1`（77） | 帧 `subagent-history`（原 REST `GET …/subagents/{subagentId}/messages` 已删） | **已** | `app/lib/bridge/gateway_api.dart:536-550`；页面 `app/lib/ui/subagent_history_page.dart`。 |
| 13 | `turn-cancel-v1`（78） | `POST /chat/runs/{id}/cancel`；帧 `session-cancel` | **已** | `app/lib/bridge/gateway_api.dart:612`。 |
| 14 | `session-config-v1`（79） | `GET …/models`、`PUT …/model`、`PUT …/agent-preset`；帧 `models` / `select-model` / `agent-presets` | **已** | `app/lib/bridge/gateway_api.dart:675`（models）、`:789-801`（Agent 预设；REST 兜底在 `gateway_rest.dart`）。 |
| 15 | `commands-v1`（80） | `GET/POST …/commands`；帧 `commands` / `command-execute` | **已** | `app/lib/bridge/gateway_api.dart:691`；二级菜单 `app/lib/bridge/command_frames.dart:437-467`。 |
| 16 | `agent-presets-v1`（81） | 帧 `agent-presets`（原 REST `GET /chat/agent-presets` 已删） | **已** | `app/lib/bridge/gateway_api.dart:789-801`。 |
| 17 | `workspace-list-v1`（83） | `GET/POST /chat/workspaces`；帧 `workspaces` | **已** | `app/lib/bridge/gateway_api.dart:53`。 |
| 18 | `workspace-manage-v1`（84） | 帧 `workspace-update` / `workspace-delete`（原 REST `PATCH/DELETE /chat/workspaces/{id}` 已删） | **部分** | 建/改名/删除协议面齐全：`app/lib/bridge/workspace_manage.dart:52`、`:66`、`:83`；UI 只用改名 `app/lib/ui/settings_workspaces.dart:103`，删除无入口。 |
| 19 | `provider-settings-v1`（85） | `GET/POST /settings/providers`（含 PATCH/DELETE 与 discover）；帧 `providers` | **未** | 只有协议封装 `app/lib/bridge/command_frames.dart:472-474`，全仓无调用点。设置页明确不做服务端设置：`app/lib/ui/settings_page.dart:4-10`（3.0 起 scope 已取消，但设置页仍不做服务端设置）。 |
| 20 | `model-catalog-v1`（86） | `GET /settings/models`；帧 `default-model` / `models` | **已** | 全局目录 `app/lib/bridge/command_frames.dart:477-478`；会话模型 `app/lib/bridge/gateway_api.dart:675`。REST `/settings/models` 零命中，走等价帧。 |
| 23 | `settings-namespaces-v1`（92） | `GET /settings/namespaces`、`PATCH /settings/namespaces/{ns}` | **未** | 仅登记常量 `app/lib/bridge/capabilities.dart:45`，无协议封装、无调用点；同 #19，`app/lib/ui/settings_page.dart:4-10` 明说不做服务端设置。 |
| 24 | `approvals-v1`（94） | `GET …/approvals` + `POST …/decision` + `chat.approval.*` | **已** | 应答帧 `app/lib/bridge/gateway_api.dart:770`；事件归并 `app/lib/ui/hitl_state.dart`。 |
| 25 | `questions-v1`（95） | `GET …/questions` + `POST …/answer`；帧 `questions` / `question-answer` | **已** | `app/lib/bridge/gateway_api.dart:736`；分页卡片 `app/lib/ui/question_card.dart`。 |
| 26 | `turn-failure-v1`（96） | `chat.turn.failed` 事件 | **已**（被动） | 事件分派 `app/lib/bridge/gateway.dart:804-807`；无按位门控，事件到就处理。 |
| 27 | `history-byte-budget-v1`（98） | `history-budget.ts`：超预算从最旧端丢并置 `hasMore` | **不可** | 客户端按载荷字段处理（`app/lib/bridge/gateway_api.dart:485-490` 的 `truncated`/`bytes`/`hasMore`）；探测该位不会改变任何分支，截断语义自带。 |
| 28 | `media-blocks-v1`（105） | `history` 的 assistant content 出现 `{type:'media',…}` 块 | **已** | 块解析 `app/lib/bridge/content.dart:79-88`；模型 `app/lib/bridge/media.dart`；渲染 `app/lib/ui/chat_media.dart`。 |
| 29 | `history-compact-v1`（106） | 帧 `history` 的 `compact: true`（`compactHistoryEvents`） | **已** | 请求与解析 `app/lib/bridge/gateway_api.dart:471`、`:494`；目录扫描确实发 `compact: true` `app/lib/ui/chat_list.dart:752`；预取 `app/lib/ui/chat_state_ws.dart:64`。 |
| 30 | `history-questions-v1`（111） | 帧 `history-questions` | **已** | `app/lib/bridge/gateway_api.dart:510-524`；会话目录扫描 `app/lib/ui/chat_list.dart:739-742`；老桥 `UNKNOWN_TYPE` 回落逐页 history。 |
| 31 | `interaction-replay-v1`（112） | `chat-adapter.replayPending*`：新连接补推待处理审批/提问 | **不可** | 客户端无条件按 `approvalId`/`callId` 去重（`app/lib/ui/hitl_state.dart`），重放与否走同一段代码；探测该位没有分支可写。 |
| 32 | `session-snapshot-v1`（113） | `chat.session.snapshot`（订阅基线/断档切点） | **已** | 事件分派 `app/lib/bridge/gateway.dart:914`；模型 `app/lib/bridge/mobile_frames.dart:67-110`；消费 `app/lib/ui/chat_state_events.dart:105`、`chat_state_ws.dart:53`。 |
| 33 | `mobile-tasks-v1`（115） | WS `tasks`（todos 投影，只读） | **已** | 请求 `app/lib/bridge/gateway_api.dart:849`；刷新入口 `app/lib/ui/chat_state_ws.dart:14`、`:34`；TODO 面板 `app/lib/ui/todo_dock.dart`。 |
| 34 | `mobile-goal-read-v1`（116） | WS `goal`（目标投影读基线） | **已** | `app/lib/bridge/gateway_api.dart:408`；`goal_dock.dart`。 |
| 35 | `mobile-session-stats-v1`（117） | WS `session-stats` / `context-usage` | **已** | `app/lib/bridge/gateway_api.dart:398`、`:402`；统计面板 `app/lib/ui/stats_sheet.dart`。 |
| 36 | `mobile-queue-v1`（120） | WS `session-queues` / `queue-update` / `queue-item-updated` | **已** | `app/lib/bridge/gateway_api.dart:187`；`app/lib/ui/queue_dock.dart`；能力位 `app/lib/ui/chat_state.dart:220`。 |
| 37 | `mobile-goal-activation-v1`（122） | WS `goals-get` / `goal-updated` 的 `activation` | **已** | `app/lib/bridge/gateway_api.dart:416`；门控 `app/lib/ui/goal_dock.dart:223`。 |
| 38 | `job-list-v1`（126） | `GET …/jobs`；帧 `job-list` | **已** | `app/lib/bridge/jobs.dart:362`（重连基线在 `:413-419`）。 |
| 39 | `job-output-v1`（127） | `GET …/jobs/{jobId}/output`；帧 `job-output` | **已** | `app/lib/bridge/jobs.dart:397-402`（60s 超时）。 |
| 40 | `job-kill-v1`（128） | `POST …/jobs/{jobId}/kill`；帧 `job-kill` | **已** | `app/lib/bridge/jobs.dart:416`。 |
| 41 | `attachment-chunked-upload-v1`（132） | `POST …/attachments/uploads`；帧 `file-upload-open/chunk/finish/cancel/status` | **已** | `app/lib/bridge/files_frames.dart:226`；`app/lib/bridge/gateway_upload.dart:67`；粘贴附件走它 `app/lib/ui/composer_paste.dart:5`；面板上传 `app/lib/ui/file_ops_actions.dart:378`。 |
| 42 | `chat-schedules-v1`（133） | `GET/POST /chat/schedules`；帧 `schedule-*` | **已** | `app/lib/bridge/gateway_schedule.dart`（能力常量 `:21`、`scheduleList` `:248`）；入口按位门控 `app/lib/ui/schedule_sheet.dart:27-28`。 |
| 43 | `speech-transcription-v1`（134） | `POST /chat/speech/transcriptions` | **已**（等价通道） | 客户端转写走 WS 帧 `speech-transcribe`（`app/lib/bridge/speech.dart:170`），属 `speech-input-v1` 帧族的同一功能；REST 路径 `speech/transcriptions` 全仓零命中。 |
| 44 | `kernel-endpoint-catalog-v1`（140） | 运行时：`ctx.typert.local.list()` 非空 | **已** | 目录帧 `app/lib/bridge/gateway.dart:541`；模型与调用 `app/lib/bridge/gateway_kernel.dart`。 |
| 45 | `kernel-call-v1`（141） | 运行时：目录非空 + 端点白名单非空 | **已** | `app/lib/bridge/gateway_kernel.dart:183`（`hasCapability`）；调用面 `:191-232`；按位门控。 |
| 46 | `workspace-changes-v1`（145） | WS `workspace-changes-summary` / `workspace-changes-diff` | **已** | `app/lib/bridge/workspace_changes.dart:380-392`、`:411-427`；UI `app/lib/ui/turn_changes.dart`；位门控 `workspace_changes.dart:373`。 |
| 47 | `tool-result-images-v1`（149） | 事件帧 `tool/result` 等的 `images` 字段（字节走 attachment 帧） | **未** | 工具结果解析只读 `content[].type=='text'`（`app/lib/bridge/models.dart:238-245`），`images` 字段从未读取，也没有工具结果图渲染路径。 |
| 48 | `device-tools-v1`（152） | WS `device-tools-register` / `-status` / `-invoke` / `-result` / `-cancel` / `-permissions` | **已**（部分模块） | 登记编排 `app/lib/bridge/device_tools_binder.dart:138-153`；帧 `app/lib/bridge/device_tools_controller.dart:96`；原生通道 Android `DeviceToolsChannel.kt`（health 模块显式不可用）。 |
| 49 | `plugin-management-v1`（155） | WS `plugin-install-cancel` / `plugin-bundle-set-enabled` / `plugin-entry-set-enabled` / `plugin-settings-mutate` / `plugin-version-exemptions` 等 | **已** | 16 帧封装 `app/lib/bridge/plugin_frames.dart:75-360`；位门控 `:63`；面板 `app/lib/ui/plugins_panel.dart`。 |
| 50 | `plugin-updates-v1`（159） | WS `plugin-update-state` + `plugin-update-result` | **已** | 请求 `app/lib/bridge/plugin_frames.dart:222`；进度帧 `app/lib/bridge/gateway.dart:646-651`；进度模型 `app/lib/bridge/plugin_progress.dart`。 |
| 51 | `schedule-management-v2`（163） | WS `schedule-list`（分页）/ `schedule-edit`（CAS）/ `schedule-delete-inactive`（confirm） | **已**（功能级） | 帧实现 `app/lib/bridge/gateway_schedule.dart:248`、`:286`、`:307`、`:321`。注意：入口仍按 `chat-schedules-v1` 门控、未单独判 `schedule-management-v2`（`schedule_sheet.dart:27-28`）。 |
| 52 | `speech-input-v1`（168） | WS `speech-catalog` / `-subscribe` / `-configure` / `-prepare` / `-transcribe` / `-cancel` | **已** | 订阅与配置 `app/lib/bridge/speech_subscribe.dart:199-221`；转写 `app/lib/bridge/speech.dart:170`；状态机 `speech.dart`。 |
| 53 | `split-channels-v1`（173） | WS `X-DSH-Channel: control \| conversation` 头 + `wrong-channel` 错误帧 | **未** | 仅定义了 `MobileChannel` 枚举与 `headers()`（`app/lib/bridge/mobile_channel.dart:14-43`），但网关恒用默认 `legacy`（`app/lib/bridge/gateway.dart:126`、`:143`），全仓没有传 `control`/`conversation` 的调用点——分信道未启用。 |
| 54 | `binary-framing-v1`（176） | WS 二进制块（DSHB 帧头 64 字节） | **已** | 收发 `app/lib/bridge/gateway.dart:316-333`、`:731`、`:1060`；编解码 `app/lib/bridge/binary_frames.dart`；文件面 `files_frames.dart:176` 按位选择二进制。 |
| 55 | `image-binary-v1`（182） | WS `image-upload-open` → 二进制块 → `image-upload-finish`；`image-download-open` → `-read` | **已** | `app/lib/bridge/image_transfer.dart:177-189`、`:261`；发送链路 `app/lib/ui/chat_state.dart:761`、`:889`（失败回落内联）。 |
| 56 | `turn-outline-v1`（191） | WS `turn-outline-updated` | **已** | 事件分派 `app/lib/bridge/gateway.dart:593-609`；模型 `app/lib/bridge/gateway_events.dart:196`；消费 `app/lib/ui/chat_state_events.dart:218`。 |
| 57 | `translation-v1`（204） | 运行时：`KERNEL_ALLOWLIST` 含 `cotTranslation/limits` + `cotTranslation/translate` | **已** | `app/lib/bridge/cot_translation.dart:150`（位 + 两端点 + kernel-call 三重判定）；UI `app/lib/ui/translate_block.dart`。 |
| 58 | `session-read-v1`（207） | WS `session-read-subscribe` / `-unsubscribe` / `-mark` → `session-read` / `-marked` / `-end`（内核 0.3.0 `sessionStatus`） | **未** | 桥侧新增、**尚未发版**（issue IL2FG6，随 3.0.0 出）。客户端未接：未读仍是内存 `Set<String>`（`app/lib/ui/sessions_drawer.dart`），无跨设备共享、重启即清。 |
| 59 | `ds-bot-v1`（226） | WS `ds-bot-call` / `ds-bot-feed-subscribe` / `ds-bot-feed-unsubscribe` → `ds-bot-result` / `ds-bot-feed` / `ds-bot-feed-end`（内核 `dsBot` Remote，ds-bot 0.4.x） | **未** | 桥侧新增、尚未发版（issue IL2S3S）。客户端未接：Bot 模式界面在 `dsh-Chat` 侧尚无对应帧消费。 |
| 60 | `ds-bot-write-v1`（229） | WS `ds-bot-write` → `ds-bot-write-result`（团队协作写面，需 `chat.write`） | **未** | 桥侧新增、尚未发版（issue IL2S3S）。客户端未接：待客户端接入 Bot 模式后按此位门控。 |
| 61 | `mobile-timeline-v1`（capabilities.ts） | WS `timeline`（读帧应答）/ `timeline-updated`（整份快照推送） | **已**（dsh-Chat 已实现，尚未发版） | 桥侧新增、尚未发版（issue IL00L4）。桥读 `session/projections` 的 `values.timeline` 原样透传；dsh-Chat 已接只读 TimelineDock（首屏从 history projections 解析、推送整份落状态、两 tab 任务树/报告+详情+变更历史+讨论），能力位门控宿主没挂实验插件时入口隐藏。`flutter analyze` + 全量单测通过。 |

## 2. 汇总计数

| 分类 | 数量 | 位 |
| --- | ---: | --- |
| **已消费** | **49** | 1–18（其中 3、18 为部分）、20、24–26、28–30、32–46、48–52、54–57（4.5.x 删 21、22 两位后） |
| **未消费** | **7** | 19 `provider-settings-v1`、23 `settings-namespaces-v1`、47 `tool-result-images-v1`、53 `split-channels-v1`、58 `session-read-v1`、59 `ds-bot-v1`、60 `ds-bot-write-v1` |
| **不可消费** | **2** | 27 `history-byte-budget-v1`、31 `interaction-replay-v1` |
| 合计 | **60** | 与 `src/host/capabilities.ts` 的 `BRIDGE_CAPABILITIES` 逐条对齐 |

拆细一点：

- 已消费 49 条里，**部分消费 3 条**：`file-write-v1`（改名/删除已接，根内写只有协议封装）、
  `workspace-manage-v1`（建/改名/删除协议面齐，UI 只用改名）、`device-tools-v1`
  （Android 原生模块已登记，health 模块显式不可用，属能力自身的平台差异）。
- 已消费里有两类「等价通道」需要点名，避免把 REST 零命中误判成未消费：
  `speech-transcription-v1` 走 WS `speech-transcribe`（桥侧 REST `speech/transcriptions` 客户端没直接用）。
  插件清单/启停原由 `plugin-inventory-v1` / `plugin-toggle-v1` 两位标出，4.5.x 已随 REST 删除两位，
  客户端现走插件帧 `plugin-catalog` / `plugin-settings` 等（`plugin_center.dart` / `plugin_frames.dart`）。
- 按位门控已从旧表的 3 条扩到 `capability_gate.dart` 登记的 22 条 + 若干模块内直判；
  仍未单独判位的已消费能力主要是 `schedule-management-v2`（随 `chat-schedules-v1`）与
  `history-compact-v1` / `history-questions-v1`（靠 `hasFrame` 而不是位）。
- 未消费 7 条（19、23、47、53、58–60）是当前真缺口：服务端设置面 2 条、工具结果图片、分信道，
  以及尚未接入的 session-read / ds-bot 两位。`dsh-companion` 已停止更新，不再作为任何一条的判定依据。
- **历史脚注**：`dsh-companion` 当年按位探测过 11 条，本文不再逐条列它；
  它没探测过的位也不代表「未消费」——这个维度已经随该仓停止更新而作废。

## 3. 分组结论与契约缺口（桥 ↔ 客户端）

**已收口的旧缺口**：`session-pin` 的客户端迁移已完成——`gateway_api.dart:87-91` 现在
能力位在就先发 `session-pin`/`session-unpin`，只在老桥回落 kernel-call；
AsyncAPI 帧与 `PIN-AND-UNREAD.md` 对应的那一段不再是缺口。

仍在的缺口：

1. ~~**`schedule-*` 直通帧在桥侧不校验 scope**~~（3.0 已收口，不再是缺口）：权限体系已取消，
   配对设备全权限，原「文档说需 `chat.*`、实现不校验」的偏差随 scope 一并作废
   （见 `CLIENT-INTEGRATION.md` §1.9）。
2. **`schedule/input-invalid` 的细分码在 WS 路径上丢失**：内核错误带 `details.code`
   （`invalid_rule` / `not_future` / `time_out_of_range` …，`@deepseek-ai/dsh-schedule/src/types.ts:598-602`），
   但 `ws-schedule.ts:163-170` 只转发 `{code, message}`；REST 侧保留为 `details.reason`
   （`src/host/bff-schedule.ts:660-668`）。同一台桥，两条通道的错误信息量不等。
3. **`file-upload-*` 帧与附件分块上传不是同一件事**：`API.md:59` 把 `…/attachments/uploads`
   六条映射到 `file-upload-open/chunk/finish/cancel`，但后者这套帧在桥里同时服务
   「工作区文件上传」（`src/host/ws-file-transfer.ts:1-20`）与「会话附件」（客户端
   `files_frames.dart` / `gateway_upload.dart` 按 attachment 语义使用），两条语义的
   spool 归属不同（3.0 起 scope 已取消）。客户端按 `API.md` 迁移仍可能写错，需要文档分栏。
4. **`tool-result-images-v1` 客户端未解析**（客户端缺口）：桥已在 `tool/result` 事件里
   交付 `images` 持久附件引用，但客户端 `ToolCallOutcome.from` 只拼 `type=='text'` 的
   content（`app/lib/bridge/models.dart:238-245`），工具结果图在界面上不可见。
5. **`split-channels-v1` 客户端未启用**（客户端缺口）：桥已支持
   `X-DSH-Channel: control | conversation`，客户端只定义了枚举、握手仍恒 legacy
   （`app/lib/bridge/gateway.dart:126`、`:143`）。是否值得按信道拆分帧流，需要先有用例证明
   单信道在大会话下确实过载，暂不接不算阻塞。

## 4. 怎么复核这张表

```sh
# 位全集与顺序（应为 57 条，且顺序与本文 §1 一致）
sed -n '54,205p' src/host/capabilities.ts | grep -c "^  '"
grep -n "^  '" src/host/capabilities.ts | head -57

# 客户端按位门控：登记表 22 条 + 模块内直判
grep -rn "hasCapability(" ../dsh-Chat/app/lib
grep -n "CapabilityFeature(" ../dsh-Chat/app/lib/bridge/capability_gate.dart

# 未消费 4 条，逐个确认零调用点（三条应回 0，一条只回常量）
cd ../dsh-Chat
grep -rn "\.providersSnapshot()" app/lib
grep -rn "settings/namespaces" app/lib
grep -rn "MobileChannel.control\|MobileChannel.conversation" app/lib
grep -rn "\\['images'\\]" app/lib/bridge/models.dart

# 等价通道抽查（应命中真实请求行，而不是只有常量）
grep -rn "pluginManager/listBundles\|pluginManager/setBundleEnabled" app/lib
grep -rn "speech-transcribe" app/lib/bridge/speech.dart

# 桥侧测试文件数（基线 134 / 1618，2026-12-12）
find tests -name '*.spec.ts' | wc -l
```

---

**汇总：58 条 = 已消费 49（含部分消费 3）+ 未消费 7 + 不可消费 2。**（原 60 条，4.5.x 删 `plugin-inventory-v1` / `plugin-toggle-v1`）
桥 `3.0.0` 快照 / dsh-Chat 1.0.64 / 2026-12-13；2026-12-29 注 4.5.x 变动。
