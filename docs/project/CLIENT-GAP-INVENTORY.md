# 客户端接入缺口清单（桥已提供 · dsh-Chat 未消费）

> 生成时间：2026-12-03。桥版本：`2.21.0`（`package.json`）。
> 桥侧口径：`src/host/ws-protocol.ts`（`ClientFrameType` 118 项 / `ServerFrameKind` 128 项 /
> `REQUEST_ID_ECHO_EXCLUDED` 17 项）、`src/host/capabilities.ts`（`BRIDGE_CAPABILITIES` 54 位）。
> 客户端口径：`dsh-Chat/app/lib/**`（Flutter，2026-12-03 快照）。
>
> **为什么要有这份清单**：能力位是「桥做了、客户端不知道要不要用」的唯一运行时判据。
> 桥这一侧在 2026-12-03 补了三批能力（设备工具 / 工作区变更 / 插件管理 / 轮次大纲 /
> 图片二进制 / 分信道 / 二进制消息流），客户端侧还没跟上。这张表把「桥有什么、客户端接了什么、
> 差在哪、怎么接」一次对齐，**免得下次再靠人肉对两边词表**。
>
> 与 [CAPABILITY-CLIENT-MATRIX.md](CAPABILITY-CLIENT-MATRIX.md) 的分工：那篇按**能力位**逐条记
> 「这个位对应哪些帧、客户端为什么这么判」；本篇按**缺口**记「哪些帧/位客户端一次都没碰过」，
> 并给出接入顺序。篇末附完整清单，便于逐条勾销。
>
> **口径提醒（先看，否则数字对不上）**：
> - `dsh-Chat/harmony/` 下**只有签名与证书文件，没有 ArkTS 客户端源码** ⇒ 鸿蒙侧消费情况为空，
>   本文所有判定基于 Flutter 端。鸿蒙端接入时以本文帧清单为准。
> - 客户端 `switch (kind)` 只有 11 个显式分支（`app/lib/bridge/gateway.dart:402` 起），
>   其余应答走 **default 分支的 requestId 回显**（`:531-538`）——**不读 kind**。
>   所以「某个 kind 没出现在 switch 里」**不等于**没消费；本清单据此把缺口分成两级：
>   - **真缺口**：桥主动推送、客户端**没有处理分支**，功能在客户端不可见；
>   - **可回显消费**：靠 requestId 关联就接住了，只是没有按 kind 分支。

---

## 0. 计数总览

| 面 | 桥侧总量 | 客户端已消费 | 缺口 |
| --- | --- | --- | --- |
| 客户端请求帧（`ClientFrameType`） | 118 | 61（客户端实发 65 种，含 4 个非桥帧） | **57** |
| 服务端 kind（`ServerFrameKind`） | 128 | 51 | **77** |
| 能力位（`BRIDGE_CAPABILITIES`） | 54 | 15 | **39** |

> 客户端实发帧 65 种：`request(...)` / `requestWithTimeout(...)` / `sendRawFrame({'type':...})` /
> `hasFrame(...)` 全量 grep（`app/lib/**/*.dart`）。

---

## 1. P0 — 真缺口：桥在推，客户端没有处理分支（6 项）

这 6 项全部**不回显 requestId**（在 `REQUEST_ID_ECHO_EXCLUDED` 里，`src/host/ws-protocol.ts:1052`），
所以客户端**没法靠 default 分支兜住**——功能在客户端界面上就是看不见。

| kind | 作用 | 桥侧实现 | 客户端现状 | 接入点 |
| --- | --- | --- | --- | --- |
| `approval-resolved` | 审批终态广播（含 view） | `src/host/ws-hitl.ts:51` | 只有注释（`gateway.dart:534`、`hitl_state.dart:121`），无分支。审批卡片现在靠 `chat.approval.resolved` **事件**收 | `gateway.dart` 的 `switch (kind)` 加分支 → 转成 `GatewayApprovalEvent` 推 UI；否则「审批在别处被拒」客户端永远不知道 |
| `goal-updated` | 目标整份快照主动推送 | `src/host/ws-pushes.ts:280` | 客户端只读 `goal` / `goals-get` 的**请求应答**（`gateway_api.dart:406`、`:414`），无推送分支 | 目标在别的会话/别的窗口改了，客户端看不到 |
| `turn-outline-updated` | 轮次大纲快照 | `src/host/ws-pushes.ts:315` | 能力位 `turn-outline-v1` 客户端 0 次出现 | 大纲是「这轮聊了啥」的入口，没有它客户端没有大纲视图 |
| `subscribed` | 订阅确认 | `src/host/ws-handler.ts:1212` | 客户端只置 `_subscribedSessionId`（`gateway.dart:438`、`:899`），不读 kind | 功能上够用（状态已置），但**订阅失败**（比如会话不存在）客户端无感知 → 建议加分支看 `ok` |
| `file-upload-chunk-accepted` | 上传块确认（含 `nextOffset`） | `src/host/ws-file-transfer.ts:715` | 客户端靠 requestId 拿 `uploadId`，不按 kind 匹配 | 断点续传需要 `nextOffset` 做校验；现在客户端无法确认「服务端收到到哪」 |
| `file-download-chunk` | 下载块元数据 | `src/host/ws-file-transfer.ts:533` | 客户端下载走 REST `/api/v1/roots/{rootId}/content`（`gateway_rest.dart:342`） | 只在客户端改用 WS 下载时才需要 |

**结论**：`approval-resolved` / `goal-updated` / `turn-outline-updated` 三项是**功能不可见**级别，
其余三项是**可观测性**级别。前三项建议一次做完（改动都在 `gateway.dart` 的 `switch` 里）。

---

## 2. P0 — 白捡的：客户端已经在用其帧，但没做能力位判断（22 位）

这 22 个能力位在客户端**一次都没出现过**，但对应帧**客户端早就在发**。
纯加 `hasCapability('x-v1')` 判断即可，零协议改动。

| 能力位 | 对应帧（客户端已发） | 桥侧能力 |
| --- | --- | --- |
| `session-list-v1` | `sessions` / `session-create` | 会话列表 |
| `session-rename-v1` | `session-rename` | 会话改名 |
| `session-fork-v1` | `fork` | 分叉会话 |
| `session-archive-v1` | `session-archive` | 归档会话 |
| `session-archive-list-v1` | `sessions`（带 archived） | 归档列表 |
| `turn-cancel-v1` | `session-cancel` | 中断当前轮 |
| `commands-v1` | `commands` / `command-execute` | 斜杠命令 |
| `workspace-list-v1` | `workspaces` | 工作区列表 |
| `model-catalog-v1` | `models` / `default-model` / `select-model` | 模型目录 |
| `approvals-v1` | `approval-response` | 审批应答 |
| `questions-v1` | `question-answer` / `question-cancel` | 提问应答 |
| `job-list-v1` | `job-list` | 后台任务列表 |
| `job-output-v1` | `job-output` | 任务输出 |
| `job-kill-v1` | `job-kill` | 杀任务 |
| `attachment-chunked-upload-v1` | `file-upload-open` / `-chunk` / `-finish` | 分块上传 |
| `speech-transcription-v1` | `speech-prepare` / `speech-transcribe` | 语音转写 |
| `kernel-endpoint-catalog-v1` | `kernel-endpoints`（客户端**已处理**该 kind，`gateway.dart:455`） | 内核端点目录 |
| `mobile-goal-read-v1` | `goal` / `goals-get` | 目标读取 |
| `history-v1` | `history` | 会话历史 |
| `device-pairing-v1` | 配对流程（REST） | 设备配对 |
| `interaction-replay-v1` | HITL 事件重放 | 断线后补审批/提问 |
| `turn-failure-v1` | `chat.turn.failed` 事件 | 轮次失败事件 |

> **`session-pin-v1` 是个特例**：客户端**已经**按位门控（`gateway_api.dart:86`），
> 但它出现在「已用」列 —— 这条是**已消费**，不要重复加。
> 另有一个**已消费但别忘**的：`file-write-v1` / `file-trash-v1` / `agent-presets-v1` /
> `history-byte-budget-v1` / `history-compact-v1` / `session-config-v1` /
> `session-snapshot-v1` / `mobile-tasks-v1` / `mobile-session-stats-v1` /
> `mobile-queue-v1` / `mobile-goal-activation-v1` / `chat-schedules-v1` / `kernel-call-v1`
> —— 客户端已按位门控。

**做法**：在 `app/lib/bridge/gateway.dart` 附近加一个常量表（像现有的
`gateway_schedule.dart:19` 的 `scheduleCapability` 那样），把上表 22 个位挂到对应 UI 入口的
`hasCapability` 判断上。**老桥没有这些位时入口隐藏** —— 这正是能力位存在的意义。

---

## 3. P1 — 整组空白：需要客户端新实现

### 3.1 设备工具（7 请求帧 + 5 服务端 kind）

**这是 2026-12-03 增量的最大项**：桥现在能**反向调用手机**的能力。

| 方向 | 帧 | 桥侧 |
| --- | --- | --- |
| 手机 → 桥 | `device-tools-register` | `src/host/device-tools.ts:214` |
| 手机 → 桥 | `device-tools-status` | `src/host/device-tools.ts:197` |
| 手机 → 桥 | `device-tool-result` | `src/host/device-tools.ts:279` |
| 手机 → 桥 | `device-tool-cancelled` | `src/host/device-tools.ts:287` |
| 桥 → 手机 | `device-tool-invoke` | `src/host/device-tools.ts:370` |
| 桥 → 手机 | `device-tool-cancel` | `src/host/device-tools.ts:168` |
| 桥 → 手机 | `device-tools-permissions` | `src/host/device-tools.ts:305` |

**协议要点**（详见 `docs/project/API.md` 与 `src/host/device-tool-validation.ts`）：
- 手机注册时带 `capabilityRevision`（安全整数 ≥1）与 `modules[]`（7 个模块：
  calendar / reminders / location / photos / music / health / alarms）；
- 桥回 `device-tools-registered` 带 `connectionLeaseId`（UUID，**每次注册换新租约**）；
- 桥调手机用 `device-tool-invoke`（带 `invocationId` / `connectionLeaseId` /
  `sessionId` / `toolCallId` / `tool` / `arguments` / `timeoutMs:120000`）；
- 手机回 `device-tool-result`（`status:'success'|'error'`）；
- **写入类工具断线时结果为 `outcome_unknown`**（写入已派发、无法确认落库）——
  客户端**不能自动重试**，也不许当成失败。
- 工具清单 29 个，入参/出参有白名单校验（`src/host/device-tool-validation.ts`）。

### 3.2 插件管理（16 请求帧 + 21 服务端 kind）

**整组空白**：客户端 REST 侧 `/api/v1/settings/plugins` 也是 0 次调用。

请求帧：`plugin-catalog` / `-inspect` / `-install` / `-install-status` / `-install-cancel` /
`-detail` / `-remove` / `-update` / `-versions` / `-registries` / `-settings` /
`-settings-mutate` / `-bundle-set-enabled` / `-entry-set-enabled` /
`-version-exemptions` / `-version-exemption-set`（桥侧 `src/host/bridge/kernel-allowlist.ts`）。

**三个必须注意的语义**（按移动端协议 v0.12.2，别自己发明）：
1. **应答分两种形状**：平铺（`plugin-catalog` / `-registries` / `-settings` /
   `-settings-mutate` / `-version-exemptions`）与 `{result}` 包装（其余）。
2. **另有 kind**：`plugin-inspect` → `plugin-inspection`、`plugin-install` →
   `plugin-install-result`、`plugin-update` → `plugin-update-result`。
3. **`plugin-update-state` 是进度推送**（step ∈ checking / removing / installing /
   restoring），**只发给发起方**（桥按 requestId 找 owner 连接）。
4. **更新是两层结果**：外层 `PluginUpdateResult{from,to,step,result,restore?}`，
   内层 `ChangeResult{changed,application,stage,target,...}`；
   `restore.application==='failed'` 表示**旧版本已被移除且恢复失败**——要显式提示用户。
5. **断线核实**：没有专门帧；重连后**重查 `plugin-catalog`**，且 `plugin-install-status`
   只代表**安装子任务**、不代表整体更新完成。客户端必须保留「结果待核实」状态，
   断线**既不能当成功也不能当失败，更不能自动重发更新**（已写进 `docs/project/API.md`）。

> 客户端现有 `app/lib/bridge/plugin_center.dart` 走的是 **kernel-call**（`pluginManager/listBundles`
> 等端点），与 WS 插件帧是**两条通道**，不冲突。

### 3.3 工作区变更（2 请求帧 + 2 kind）

`workspace-changes-summary` / `workspace-changes-diff`（`src/host/ws-workspace-changes.ts`）：
轮次级文件改动摘要与单文件行级 diff。REST 侧无对应端点。
错误码：`bad-request` / `workspace-changes-unavailable` / `workspace-changes-missing` /
`workspace-changes-failed` / `workspace-changes-response-too-large`。

### 3.4 图片二进制（5 请求帧 + 6 kind）

`image-upload-open` / `-finish` / `-cancel`、`image-download-open` / `-read`，
字节走 `BINARY_KIND_IMAGE=4` 的二进制帧（`src/host/ws-image-transfer.ts`）。
客户端现状：图片是 **base64 内联**（`chat_state.dart:585` 起），超 1 MiB 整帧上限时
改走 REST 大消息通道（`gateway_rest.dart:112` 的 `restMessageLimitBytes = 12000000`）。

### 3.5 定时任务（3 请求帧 + 3 kind）

`schedule-catalog`（全局目录）、`schedule-update`（旧式改任务）、`schedule-delete-inactive`
（清理已停用任务，**必须带 `confirm: true`**）。
客户端改任务走的是 `schedule-edit` 直通帧（`gateway_schedule.dart:289`），宿主级分页已可用。

### 3.6 语音（4 请求帧 + 5 kind）

`speech-subscribe` / `-unsubscribe` / `-configure` / `-cancel-preparation`
（客户端只有 `speech-catalog` / `-prepare` / `-transcribe` / `-cancel`）。

### 3.7 团队投影（2 请求帧 + 2 kind）

`agent-team` / `subagents`（`src/host/ws-team.ts`）。
客户端现有做法：从 `subagent-history` 应答的 `projections.values.agentTeam` 里取
（`app/lib/bridge/projections.dart:273`）——**间接可用**，这 2 帧是更直接的路。

---

## 4. P2 — 客户端缺的三样基础设施（前置）

这三条是 3.4 / 分信道 / 二进制消息流的**前置**，缺了它们下面几组能力接不上。

### 4.1 无二进制 WS 帧支持

`app/lib/bridge/gateway.dart` 只处理文本帧，`IOWebSocketChannel`（`:340`）没有 binary 分支。
桥侧已在发二进制帧：`BINARY_KIND_UPLOAD`(1) / `DOWNLOAD`(2) / `DELTA`(3) / `IMAGE`(4)，
帧头 64 字节（`src/host/binary-framing.ts`）。
**客户端要加**：接收侧按首字节判断文本/二进制 → 解析帧头 → 按 `id` 归到对应传输。

### 4.2 无 `X-DSH-Channel` 头

客户端握手只发 `X-DSH-Device-ID` / `X-DSH-Device-Name`（`gateway.dart:295`、`:296`）。
桥侧 `X-DSH-Channel: control | conversation`（`src/host/mobile-channel.ts`）用于把
**控制面**（会话/工作区/文件/插件）与**会话面**（消息流）拆成两条连接，
避免一条连接承载全部推送。

### 4.3 子协议只声明 `dsh-mobile-v1`

`gateway.dart:315` 的子协议清单里 `dshrb-v1` 是**可选增量**，客户端没声明 →
**通用内核调用面四帧不可用**（`gateway.dart:224` 明确说「没协商就恒为空」）。
加进清单即可解锁 `kernel-call-v1` 之外的内核调用能力。

---

## 5. 其余零散未消费帧（低优先）

| 帧 | 桥侧 | 说明 |
| --- | --- | --- |
| `file-write` / `file-renamed` / `file-deleted` / `file-written` | `src/host/ws-files.ts` | 写文件/改名/删除；客户端走 REST |
| `trash-list` / `trash-restore` / `trash-restored` | `src/host/ws-files.ts` | 回收站；客户端 REST `/api/v1/trash` 也是 0 调用 |
| `file-download-open` / `-read` / `-cancel` / `-opened` / `-cancelled` | `src/host/ws-file-transfer.ts` | WS 文件下载；客户端走 REST `/api/v1/roots/{id}/content` |
| `file-resolve` / `file-resolved` | `src/host/ws-file-transfer.ts` | 路径 → 授权根+相对路径；客户端 REST `/api/v1/roots/resolve` 覆盖 |
| `file-upload-cancel` / `-status` / `-cancelled` | `src/host/ws-file-transfer.ts` | 上传取消/查结果 |
| `attachment` | `src/host/ws-basic.ts:149` | 附件元信息；客户端 REST `GET /api/v1/attachments/{id}` 只取字节 |
| `command-options` / `command-select` / `command-selected` / `command-executed` | `src/host/ws-commands.ts` | 斜杠命令二级菜单；客户端只发 `command-execute` |
| `host` | `src/host/ws-host.ts:32` | 主机自检快照；REST `/api/v1/debug/host-services` 也未调用 |
| `providers` / `save-default-model` | `src/host/ws-settings.ts` / `ws-models.ts` | provider 列表 / 落盘默认模型 |
| `session-pin` / `session-unpin` / `session-pinned` / `session-unpinned` | `src/host/ws-sessions.ts` | **已用但被能力位挡着**（`hasCapability('session-pin-v1')` 才发，`gateway_api.dart:86`）——**能力位已在用** |
| `workspace-create` / `workspace-update` / `workspace-delete` / `-created` / `-updated` / `-deleted` | `src/host/ws-sessions.ts` | REST `POST/PATCH /api/v1/chat/workspaces` 已覆盖（`mobile_workspace.dart:45` 注释「仍走 REST」） |
| `question-response` | `src/host/ws-hitl.ts` | 提问回执；靠 requestId 回显消费 |
| `queue-updated` | `src/host/ws-queues.ts` | 队列写回执；客户端写后靠 `session-queues` 重读 |
| `sent` | `src/host/ws-basic.ts` 等 | 通用受理回执 |
| `session-created` / `-archived` / `-renamed` / `-waited` | `src/host/ws-sessions.ts` | 靠 requestId 回显消费 |

---

## 6. 建议接入顺序

| 序 | 做什么 | 成本 | 收益 |
| --- | --- | --- | --- |
| **1** | 补 `approval-resolved` / `goal-updated` / `turn-outline-updated` 三个推送分支 | 小（`gateway.dart` 的 `switch`） | 功能从「不可见」变「可见」 |
| **2** | 把 §2 的 22 个能力位加进客户端 `hasCapability` 判断 | 小（集中一张常量表） | 老桥上入口自动隐藏；新桥上入口自动出现 |
| **3** | 客户端加二进制帧支持 + `X-DSH-Channel` 头 + `dshrb-v1` 子协议 | 中（`gateway.dart` 传输层） | 解锁图片二进制、消息流二进制、分信道、内核调用面 |
| **4** | 设备工具 7 帧 | 中大（新增 `app/lib/bridge/device_tools.dart`） | 桥能反向调手机（相册/健康/位置/音乐/提醒） |
| **5** | 插件管理 16 帧 | 大（新增 `app/lib/bridge/plugin_frames.dart` + UI） | 插件目录/装卸/更新/启停 |
| **6** | 工作区变更 2 帧、语音 4 帧、团队 2 帧、定时 3 帧 | 小到中 | 补齐剩余空白 |

> 顺序 3 之前，顺序 4/5 都能做（它们是文本帧）；顺序 4/5 依赖 3 的是「图片二进制」那一组。

---

## 附录 A：客户端从未发送的请求帧（57 项，按域）

```
文件 / 图片 / 附件
  attachment
  file-download-open  file-download-read  file-download-cancel
  file-resolve  file-write
  file-upload-cancel  file-upload-status
  trash-list  trash-restore
  image-upload-open  image-upload-finish  image-upload-cancel
  image-download-open  image-download-read

会话 / 工作区
  session-pin  session-unpin
  workspace-create  workspace-delete

模型 / 命令 / 设置 / 主机
  host  providers  save-default-model
  command-options  command-select

插件（16）
  plugin-catalog  plugin-inspect  plugin-install  plugin-install-status
  plugin-install-cancel  plugin-detail  plugin-remove  plugin-update
  plugin-versions  plugin-registries  plugin-settings  plugin-settings-mutate
  plugin-bundle-set-enabled  plugin-entry-set-enabled
  plugin-version-exemptions  plugin-version-exemption-set

语音（6）
  speech-catalog  speech-subscribe  speech-unsubscribe
  speech-configure  speech-cancel-preparation  speech-transcribe

定时任务（3）
  schedule-catalog  schedule-update  schedule-delete-inactive

团队 / 子代理（2）
  agent-team  subagents

工作区变更（2）
  workspace-changes-summary  workspace-changes-diff

设备工具（4）
  device-tools-register  device-tools-status
  device-tool-result  device-tool-cancelled

```

## 附录 B：客户端代码里一次都没出现的能力位（39 位）

```
approvals-v1           attachment-chunked-upload-v1   binary-framing-v1
commands-v1            device-pairing-v1              device-tools-v1
file-browse-v1         history-v1                     image-binary-v1
interaction-replay-v1  job-kill-v1                    job-list-v1
job-output-v1          kernel-endpoint-catalog-v1     mobile-goal-read-v1
model-catalog-v1       plugin-inventory-v1            plugin-management-v1
plugin-toggle-v1       plugin-updates-v1              provider-settings-v1
questions-v1           schedule-management-v2         session-archive-list-v1
session-archive-v1     session-fork-v1                session-list-v1
session-rename-v1      settings-namespaces-v1         speech-input-v1
speech-transcription-v1 split-channels-v1              tool-result-images-v1
turn-cancel-v1         turn-failure-v1                turn-outline-v1
workspace-changes-v1   workspace-list-v1              workspace-manage-v1
```

> 其中 §2 列的 22 位是「**帧已在用、只是没按位门控**」；其余 17 位需要客户端新实现。
> `history-v1` 归在「帧已在用」：客户端发 `history` 帧（`gateway_api.dart`），
> 但没有 `hasCapability('history-v1')` 判断。

## 附录 C：复算方法（口径可复现）

```sh
# 桥侧词表
python3 - <<'PY'
import re
L=open('src/host/ws-protocol.ts',encoding='utf-8').read().split('\n')
def seg(a,b): return '\n'.join(L[a-1:b])
print(sorted(set(re.findall(r"'([a-z][a-z0-9-]*)'", seg(144,295)))))   # 客户端帧
print(sorted(set(re.findall(r"'([a-z][a-z0-9-]*)'", seg(357,516)))))   # 服务端 kind
PY

# 客户端实发帧
cd ../dsh-Chat && grep -rhoE "request[WithTimeout]*\(\s*'[a-z][a-z0-9-]*'" app/lib --include=*.dart \
  | grep -oE "'[a-z][a-z0-9-]*'" | tr -d "'" | sort -u
```

> 行号会随代码变动；本清单的**结论**（哪些组整组空白）比行号更重要。
