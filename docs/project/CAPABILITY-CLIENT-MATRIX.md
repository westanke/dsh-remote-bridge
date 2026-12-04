# 能力位 ↔ 客户端消费矩阵

> **注：`dsh-companion` 已停止更新。** 本文不再把它作为目标客户端，右列仅作历史对照，
> 不再要求与它同步或验证；新能力只需 `dsh-Chat` 消费即可。

> 生成时间：2026-11-28。桥版本：`2.18.1`（`package.json`）。
> **2026-12-04 增量**：新增 `history-questions-v1`（提问目录窄口帧，桥面已就绪、客户端**尚未消费**
> —— 客户端目前仍用 `compact` 历史逐页自己扫）。**本表的位序与三档计数仍是 2026-11-28 快照**，
> 其后新增的位未重排；要看当前全集请直接读 `src/host/capabilities.ts`（`tests/capabilities.spec.ts`
> 逐条核对它提到的契约）。
> 「客户端」一列的主证据来自同工作区的 `dsh-Chat`（Flutter `app/`，2026-11-28 快照，含置顶/未读 P0-3）；
> 副证据来自 `dsh-companion`（Kotlin/Compose，**已停止更新，仅历史对照**；只统计它当年**按位探测**的那些）。
>
> `dsh-Chat` 与历史仓 `dsh-companion`（已停止更新）曾是兄弟目录，本文里的 `dsh-Chat/...`、`dsh-companion/...` 均相对
> `/media/wangke/OFFICE/workspace/`；不带前缀的路径相对本仓库根。
>
> 为什么要有这张表：能力位是「桥做了、客户端不知道要不要用」的**唯一运行时判据**
> （`src/host/capabilities.ts:1-52` 的设计说明）。位在 `hello` / `connection.ready` 里发出去，
> 没有对应客户端代码就是死重量；反过来，客户端没探测就调用，只会在老桥上拿到
> `NOT_IMPLEMENTED` 或 404。这张表把两边对齐一次。

## 0. 口径（先看这一节，否则数字对不上）

**能力位全集**：`src/host/capabilities.ts:53-130` 的 `BRIDGE_CAPABILITIES`，共 **43** 条，
顺序即文件顺序。每条位旁的注释就是桥自报的契约依据（OpenAPI 路径或 AsyncAPI 帧），
`tests/capabilities.spec.ts` 会拿它去 `docs/api/openapi.yaml` / `docs/api/asyncapi.yaml` 逐条核对
（`src/host/capabilities.ts:49-51`；`session-pin-v1` 是第一个只认 AsyncAPI 帧名的位）。

**三分类**（本文的判定，不是协议定义）：

| 分类 | 判据 |
| --- | --- |
| **已消费** | `dsh-Chat/app/lib` 里有真实请求或解析路径落到该能力（帧、REST 或 kernel-call 等价通道）。允许「部分消费」（只用了能力的一部分），在备注里写明。 |
| **未消费** | 客户端没有任何代码路径；但能力本身对客户端**可用**，属于「桥能提供、客户端还没接」。 |
| **不可消费** | 该位描述的是服务端单方面保证或握手前置事实，客户端拿到它也没有可执行分支（不改变客户端行为）。 |

**两个容易混淆的维度**，本文分列，不合并：

- **功能是否走这条通道**：客户端有没有实现这个功能。
- **是否按位门控**：客户端有没有 `hasCapability('x-v1')` 这类分支。
  dsh-Chat 真正按位门控的只有两处：`chat-schedules-v1`（`dsh-Chat/app/lib/bridge/gateway_schedule.dart:19`，
  在 `dsh-Chat/app/lib/ui/schedule_sheet.dart:27` 判入口）与 `kernel-call-v1`
  （`dsh-Chat/app/lib/bridge/gateway_kernel.dart:175`）。其余能力都是「直接调，失败再降级」。
  这不违反协议——能力位是**可选**探测面——但它意味着「位发了、客户端没读」是常态，
  所以本表以**功能级消费**为主判据。

## 1. 逐位矩阵

图例：`已` = 已消费，`未` = 未消费，`不可` = 不可消费，`部分` = 部分消费。

| # | 能力位 | 行 | 桥侧契约依据（位旁注释） | dsh-Chat | 客户端证据 / 未消费原因 | dsh-companion（已停止更新，仅历史） |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `device-pairing-v1` | 55 | `POST /pairings/exchange`、`GET /devices/self` | **已** | 配对走 WS 子协议 `dsh-pair.<code>`，不走 REST：`dsh-Chat/app/lib/bridge/gateway.dart:248-263`。位本身在 hello 之后才可见，无法用于门控配对流程。 | 未知（未按位探测） |
| 2 | `file-browse-v1` | 57 | `GET /roots`、`GET /roots/{rootId}/entries`、`GET /roots/{rootId}/content` | **已** | `file-list` 帧：`dsh-Chat/app/lib/bridge/gateway_api.dart:236-250`；REST 根/条目/字节：`dsh-Chat/app/lib/bridge/gateway_rest.dart:218-250`、`:263-316`、`:336-346`。 | 未知 |
| 3 | `file-write-v1` | 58 | WS `file-write` / `file-rename` / `file-delete`（**2026-11-28 桥侧 WS 已完整**）；REST `POST/PATCH/DELETE /roots/{rootId}/entries`、`PUT /roots/{rootId}/content` | **部分** | 只用了「建目录」：`directory-create` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:252-260`。不写文件、不改名/移动/删除条目 —— 桥侧 `file-write`/`file-rename`/`file-delete` 已就绪，**待客户端消费**。 | 未知 |
| 4 | `file-trash-v1` | 59 | WS `trash-list` / `trash-restore`（**2026-11-28 桥侧 WS 已完整**）；REST `GET /trash`、`POST /trash/{trashId}/restore` | **未** | 全仓 `trash` 零命中；没有回收站 UI，删除入口也没做（见 #3）。桥侧 WS 已完整，**待客户端消费**。 | 未知 |
| 5 | `session-list-v1` | 61 | `GET /chat/sessions`、`POST /chat/sessions` | **已** | `sessions` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:109-117`；建会话 `session-create` `:190-233`。 | **探测**：`dsh-companion/.../data/ws/WsFrames.kt:334`（P2 必需集） |
| 6 | `session-rename-v1` | 62 | `PATCH /chat/sessions/{sessionId}` | **已** | `session-rename` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:119-129`。 | 未知 |
| 7 | `session-fork-v1` | 63 | `POST /chat/sessions/{sessionId}/fork` | **已** | `fork` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:141-150`。 | 未知 |
| 8 | `session-archive-v1` | 64 | `POST /chat/sessions/{sessionId}/archive` | **已** | `session-archive` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:131-139`；批量归档 `dsh-Chat/app/lib/ui/chat_state.dart:396-430`。 | 未知 |
| 9 | `session-archive-list-v1` | 65 | `GET /chat/sessions?archived=true` | **已** | `sessions(archived: true)` `dsh-Chat/app/lib/ui/chat_state.dart:327-343`。 | **探测**：`dsh-companion/.../data/BridgeCapabilities.kt:84-85` |
| 10 | `session-pin-v1` | 69 | WS: `session-pin` / `session-unpin` → `session-pinned` / `session-unpinned`；`workspaces` 帧带 `pinnedSessionIds` | **已** | 客户端已有能力位时优先发 `session-pin` / `session-unpin` 帧，老桥才回退 kernel-call：`dsh-Chat/app/lib/bridge/gateway_api.dart:75-110`（测试 `test/drawer_org_test.dart`）。 | 未知 |
| 11 | `history-v1` | 70 | `GET/POST /chat/sessions/{sessionId}/messages` | **已** | `history` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:396-433`（`beforeSeq` 翻页、`truncated`/`bytes` 解析）。 | **探测**：`dsh-companion/.../data/ws/WsFrames.kt:334` |
| 12 | `subagent-history-v1` | 74 | WS `subagent-history`（**2026-11-28 桥侧 WS 已完整**）；REST `GET /chat/sessions/{leadSessionId}/subagents/{subagentId}/messages` | **已** | REST：`dsh-Chat/app/lib/bridge/gateway_api.dart:435-457`。帧 `subagent-history` 已于 2026-11-28 补齐（与 REST 同一 `chat.subagentHistory()`），**待客户端消费**。 | 未知 |
| 13 | `turn-cancel-v1` | 75 | `POST /chat/runs/{id}/cancel` | **已** | `session-cancel` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:485-498`。 | **探测**：`dsh-companion/.../data/ws/WsFrames.kt:334` |
| 14 | `session-config-v1` | 76 | `GET /chat/sessions/{id}/models`、`PUT …/model`、`PUT …/agent-preset` | **已** | `models`/`select-model` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:548-562`、`:579-597`；Agent 预设走 REST PUT `:656-666`（实现拆在 `gateway_rest.dart:422-445`）。 | 未知 |
| 15 | `commands-v1` | 77 | `GET/POST /chat/sessions/{sessionId}/commands` | **已** | `commands`/`command-execute` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:564-577`。 | 未知 |
| 16 | `agent-presets-v1` | 78 | `GET /chat/agent-presets` | **已** | REST：`dsh-Chat/app/lib/bridge/gateway_api.dart:652-654` → `gateway_rest.dart:346-400`。 | 未知 |
| 17 | `workspace-list-v1` | 80 | `GET/POST /chat/workspaces` | **已** | `workspaces` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:49-73`；登记工作区 REST `:262-266`。 | 未知 |
| 18 | `workspace-manage-v1` | 81 | WS `workspace-update` / `workspace-delete`（**2026-11-28 桥侧 WS 已完整**）；REST `PATCH/DELETE /chat/workspaces/{workspaceId}` | **部分** | 只有改名 PATCH：`dsh-Chat/app/lib/bridge/gateway_rest.dart:44-66`（`gateway_api.dart:268-270` 同义入口）。DELETE 无调用点——没有「移除工作区」入口。桥侧两帧已就绪，**待客户端消费**。 | 未知 |
| 19 | `provider-settings-v1` | 82 | `GET/POST /settings/providers`（含 PATCH/DELETE 与 discover） | **未** | 明确不做：`dsh-Chat/app/lib/ui/settings_page.dart:4-10` 与 `settings_sections.dart:73-76` 说明 provider 设置只在 REST 且设备默认 scope 无 `settings.write`，因此不提供任何服务端写入入口。 | 未知 |
| 20 | `model-catalog-v1` | 83 | `GET /settings/models` | **已** | 走等价帧而非 REST：`default-model` / `models` `dsh-Chat/app/lib/bridge/gateway_api.dart:548-562`；模型面板 `dsh-Chat/app/lib/ui/model_sheet.dart`。**REST `/settings/models` 客户端零命中**。 | 未知 |
| 21 | `plugin-inventory-v1` | 84 | `GET /settings/plugins` | **已** | 走 kernel-call：`pluginManager/listBundles` `dsh-Chat/app/lib/bridge/plugin_center.dart:243`、`:260`、`:354`；面板挂在会话信息页 `dsh-Chat/app/lib/ui/session_info_sheet.dart:351`。**REST `/settings/plugins` 零命中**。 | 未知 |
| 22 | `plugin-toggle-v1` | 85 | `PATCH /settings/plugins` | **已** | 走 kernel-call：`pluginManager/setBundleEnabled` `dsh-Chat/app/lib/bridge/plugin_center.dart:245`（`API.md:1120` 说明该落点会触发 bundle reload）。 | 未知 |
| 23 | `settings-namespaces-v1` | 89 | `GET /settings/namespaces`、`PATCH /settings/namespaces/{ns}` | **未** | 同 #18：`settings_page.dart:4-10` 明说不做服务端设置（含命名空间）；`settings_sections.dart:73-76` 是给用户看的说明文字，不是请求代码。 | 未知 |
| 24 | `approvals-v1` | 91 | `GET …/approvals` + `POST …/decision` + `chat.approval.*` | **已** | `approval-response` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:633-650`；事件归并 `dsh-Chat/app/lib/ui/hitl_state.dart`。 | **探测（必需）**：`dsh-companion/.../data/BridgeCapabilities.kt:37` |
| 25 | `questions-v1` | 92 | `GET …/questions` + `POST …/answer` | **已** | `questions` 帧（REST 兜底）`dsh-Chat/app/lib/bridge/gateway_api.dart:285-312`；应答 `:599-617`。 | **探测（必需）**：`dsh-companion/.../data/BridgeCapabilities.kt:37` |
| 26 | `turn-failure-v1` | 93 | `chat.turn.failed` | **已（被动）** | 事件分派 `dsh-Chat/app/lib/bridge/gateway.dart:497-500`；`TurnFailedEvent` 参与未读记账 `dsh-Chat/app/lib/ui/chat_state.dart:943-947`。无按位门控：事件到就处理。 | 未知 |
| 27 | `history-byte-budget-v1` | 95 | `history-budget.ts`：超预算从最旧端丢并置 `hasMore` | **不可** | 客户端按载荷字段处理（`dsh-Chat/app/lib/bridge/gateway_api.dart:418-424`、`chat_state.dart:482-490`），探测该位不会改变任何分支——截断语义由 `truncated`/`bytes`/`hasMore` 自带。 | 未知 |
| 28 | `history-compact-v1` | 99 | WS `history` 帧 `compact: true`（`compactHistoryEvents`） | **未** | `history()` 只发 `sessionId`/`beforeSeq`/`maxMessages`，从不发 `compact: true`：`dsh-Chat/app/lib/bridge/gateway_api.dart:396-410`。全仓无 `compact: true` 调用。 | 未知 |
| 29 | `interaction-replay-v1` | 100 | `chat-adapter.replayPending*`：新连接补推待处理审批/提问 | **不可** | 客户端无条件按 `approvalId`/`callId` 去重（`dsh-Chat/app/lib/ui/hitl_state.dart:5-30`、`chat_state_events.dart:130`），重放与否是同一段代码；探测该位没有分支可写。 | 未知 |
| 30 | `session-snapshot-v1` | 101 | `chat.session.snapshot`（订阅基线，断档检测） | **未** | 全仓 `chat.session.snapshot` 零命中；客户端断档恢复靠 `connection-resync-required` 后全量重拉（`dsh-Chat/app/lib/bridge/gateway.dart` 的 resync 分支），没有按快照切点比对 seq。 | 未知 |
| 31 | `mobile-tasks-v1` | 103 | WS `tasks`（todos 投影，只读） | **未** | 客户端不发 `tasks` 帧（`'tasks'` 只出现在团队投影解析 `dsh-Chat/app/lib/bridge/projections.dart:280`，是别的对象字段）。待办清单 UI 未接。 | 未知 |
| 32 | `mobile-goal-read-v1` | 104 | WS `goal`（目标投影读基线） | **已** | `goal` 帧 `dsh-Chat/app/lib/bridge/gateway_api.dart:339-345`。 | 未知 |
| 33 | `mobile-session-stats-v1` | 105 | WS `session-stats` / `context-usage` | **已** | `dsh-Chat/app/lib/bridge/gateway_api.dart:329-337`。 | 未知 |
| 34 | `mobile-queue-v1` | 108 | WS `session-queues` / `queue-update` / `queue-item-updated` | **已** | `dsh-Chat/app/lib/bridge/gateway_api.dart:152-188`；推送分派 `gateway.dart:585-592`。 | 未知 |
| 35 | `mobile-goal-activation-v1` | 110 | WS `goals-get` / `goal-updated` 的 activation | **已** | `goals-get` `dsh-Chat/app/lib/bridge/gateway_api.dart:347-354`。 | 未知 |
| 36 | `job-list-v1` | 114 | `GET /chat/sessions/{sessionId}/jobs` | **已** | `job-list` 帧 `dsh-Chat/app/lib/bridge/jobs.dart:331-366`（重连基线 `:413-419`）。 | **探测**：`dsh-companion/.../data/BridgeCapabilities.kt:99-100`（注释说明三项同批发布，只查这一个） |
| 37 | `job-output-v1` | 115 | `GET …/jobs/{jobId}/output` | **已** | `job-output` 帧 `dsh-Chat/app/lib/bridge/jobs.dart:376-390`（60s 超时）。 | 同上（经 `job-list-v1` 代表） |
| 38 | `job-kill-v1` | 116 | `POST …/jobs/{jobId}/kill` | **已** | `job-kill` 帧 `dsh-Chat/app/lib/bridge/jobs.dart:392-410`。 | 同上 |
| 39 | `attachment-chunked-upload-v1` | 120 | `POST /chat/sessions/{sessionId}/attachments/uploads` | **未** | 全仓 `attachments/uploads`、`chunk` 零命中；客户端发图走 `message` 帧的 base64 content parts（`dsh-Chat/app/lib/bridge/gateway_api.dart:458-484`）。大文件分块上传未接。 | **探测**：`dsh-companion/.../data/BridgeCapabilities.kt:113`、`:119` |
| 40 | `chat-schedules-v1` | 121 | `GET /chat/schedules`、`POST /chat/schedules` | **已** | 整个 `dsh-Chat/app/lib/bridge/gateway_schedule.dart`（能力常量 `:19`，入口门控 `dsh-Chat/app/lib/ui/schedule_sheet.dart:27`）。 | **探测**：`dsh-companion/.../data/BridgeCapabilities.kt:114`、`:128` |
| 41 | `speech-transcription-v1` | 122 | `POST /chat/speech/transcriptions` | **未** | 全仓 `speech` 零命中；语音输入/转写未做。 | **探测**：`dsh-companion/.../data/BridgeCapabilities.kt:115`、`:137` |
| 42 | `kernel-endpoint-catalog-v1` | 128 | 运行时：`ctx.typert.local.list()` 非空 | **已** | `kernel-endpoints` 帧解析 `dsh-Chat/app/lib/bridge/gateway.dart:410-413`。 | 未知 |
| 43 | `kernel-call-v1` | 129 | 运行时：目录非空 + 白名单非空 | **已** | `hasCapability('kernel-call-v1')` `dsh-Chat/app/lib/bridge/gateway_kernel.dart:175`；调用面 `:191-232`；落点：插件 `plugin_center.dart:243-245`。 | **探测**：`dsh-companion/.../data/BridgeCapabilities.kt:116`、`:152` |

## 2. 汇总计数

| 分类 | 数量 | 位 |
| --- | ---: | --- |
| **已消费** | **33** | 1、2、3（部分）、5、6、7、8、9、10、11、12、13、14、15、16、17（部分）、18、20、21、22、24、25、26、32、33、34、35、36、37、38、40、42、43 |
| **未消费** | **8** | 4 `file-trash-v1`、19 `provider-settings-v1`、23 `settings-namespaces-v1`、28 `history-compact-v1`、30 `session-snapshot-v1`、31 `mobile-tasks-v1`、39 `attachment-chunked-upload-v1`、41 `speech-transcription-v1` |
| **不可消费** | **2** | 27 `history-byte-budget-v1`、29 `interaction-replay-v1` |
| 合计 | **43** | 与 `src/host/capabilities.ts:55-129` 逐条对齐 |
| 桥侧 WS 已完整 / 待客户端消费 | **4** | 3 `file-write-v1`、4 `file-trash-v1`、12 `subagent-history-v1`、18 `workspace-manage-v1`（2026-11-28 补齐帧面；**分类仍按客户端消费判定**，所以上面三档计数不变） |

拆细一点：

- 已消费 33 条里，**部分消费 2 条**（`file-write-v1` 只建目录、`workspace-manage-v1` 只改名）。
- 这 4 条（3/4/12/18）的共同状态是「**桥侧 WS 已完整、客户端还没消费**」：帧已经可用（`hello.frames` 里能查到），
  客户端接上就能删掉对应的 REST 回落分支。
- 已消费 33 条里，**按位门控 3 条**（`chat-schedules-v1`、`session-pin-v1`、`kernel-call-v1`），其余 30 条是「直接调」。
- 未消费 8 条都是真缺口。
- 下文的客户端缺口只针对 `dsh-Chat`；`dsh-companion` 已停止更新，不再计入。
- 「桥面已就绪、客户端没接」的 8 条功能级缺口：回收站、设置面（providers / namespaces）、历史摘要、会话快照、任务清单、附件分块上传、语音转写（其中设置面 2 条按 `settings.write` scope 设计上就不该给默认设备）。
- **历史**：`dsh-companion` 已停止更新；它当年明确按位探测 **11 条**：`approvals-v1`、`questions-v1`、`session-list-v1`、`history-v1`、`turn-cancel-v1`、`session-archive-list-v1`、`job-list-v1`（代表 jobs 三件套）、`attachment-chunked-upload-v1`、`chat-schedules-v1`、`speech-transcription-v1`、`kernel-call-v1`。其余 32 条它可能经 REST 使用但没按位探测，本文记「未知」而不是「未消费」——没探测不等于没用。

## 3. 发现的契约缺口（桥 ↔ 客户端）

1. **`session-pin` 的客户端迁移还没跟上（桥侧文档已齐）**：实现与文档已于 2026-11-28
   落进工作区（`src/host/ws-sessions.ts:125-152`、`src/host/ws-basic.ts:77-78`、
   `src/host/capabilities.ts:69`；AsyncAPI `docs/api/asyncapi.yaml:633-645`；API.md `:884`/`:1048`/`:1106`；
   SECURITY.md 新增授权边界断言），但 dsh-Chat 仍走 kernel-call。只差客户端最后一公里。
   详见 [PIN-AND-UNREAD.md](PIN-AND-UNREAD.md)。
2. **`schedule-*` 直通帧在桥侧不校验 scope**：`ws-schedule.ts:79` 是 `void principal`，
   与 `API.md:1051-1055` 的「需 `chat.*` scope」表述不一致。客户端仍应按 `chat.write` 申请授权，
   但「没有 chat.write 的设备能不能建定时任务」目前没有判据（见 `CLIENT-INTEGRATION.md` §1.9）。
3. **`schedule/input-invalid` 的细分码在 WS 路径上丢失**：内核错误带 `details.code`
   （`invalid_rule` / `not_future` / `time_out_of_range` …，`@deepseek-ai/dsh-schedule/src/types.ts:598-602`），
   但 `ws-schedule.ts:163-170` 只转发 `{code, message}`。REST 侧保留为 `details.reason`
   （`src/host/bff-schedule.ts:660-668`）。同一台桥，两条通道的错误信息量不等。
4. **`file-upload-*` 帧与附件分块上传不是同一件事**：`API.md:59` 把 `…/attachments/uploads`
   六条映射到 `file-upload-open/chunk/finish/cancel`，但后者是**工作区文件上传**
   （`src/host/ws-file-transfer.ts:1-20`：授权根内落盘 + `files.write` scope），
   与 REST 的附件分块票据（spool + `chat.write` + `alreadyReceived`）语义不同。
   客户端按 `API.md:59` 迁移会写错。

## 4. 怎么复核这张表

```sh
# 位全集与顺序（43 条）
grep -n "^  '" src/host/capabilities.ts

# 客户端是否按位门控（应只命中两处）
grep -rn "hasCapability(" ../dsh-Chat/app/lib

# 未消费的几条，逐个确认零命中
cd ../dsh-Chat && grep -rn "trash\|speech\|attachments/uploads\|'tasks'\|session.snapshot\|compact: true" app/lib

# companion 的按位探测（历史；该仓已停止更新，仅留作追溯）
cd ../dsh-companion && grep -rn "\"-v1\"" app/src/main --include=*.kt
```
