# 客户端接入指南（帧优先）

> 面向：写客户端的人（Flutter / Kotlin / ArkTS 都适用）。
> 版本口径：桥 `3.0.0`；定时任务的 wire 形状以 DSH 内核 `0.2.2` 的
> `@deepseek-ai/dsh-schedule/src/types.ts` 为准（桥只做透传，见 `src/host/ws-schedule.ts:52-58`）。
>
> 先读 [API.md](API.md) §移动端网关（帧列表、握手、错误帧）与
> [CAPABILITY-CLIENT-MATRIX.md](CAPABILITY-CLIENT-MATRIX.md)（哪些位客户端已经在用）。
> 本文只讲三件最容易接错的事：**定时任务的帧形状**、**后台任务重连**、**附件分块上传的进度**。

## 0. 三个通用约定（后面反复用到）

**能力位探测**：`hello`（以及重连后的 `connection.ready`）返回 `capabilities: string[]`，
客户端应据位决定入口是否显示，而不是据「桥版本 ≥ x.y」猜（`src/host/capabilities.ts:1-52`）。
本文涉及三个位：`chat-schedules-v1`、`job-list-v1`、`attachment-chunked-upload-v1`。

**`requestId` 回显**：客户端帧里的 `requestId`（非空字符串）会原样带回应答，
请求级应答在 `data.requestId`，错误帧在 `data.requestId`
（`src/host/ws-schedule.ts:71-72`、`:133-135`）。**它是客户端唯一的关联句柄**——别用帧序。

**两种错误通道**，必须都处理：

| 通道 | 形状 | 什么时候出现 |
| --- | --- | --- |
| 错误帧 | `{"kind":"error","data":{"code","message","statusCode"?,"requestType"?,"requestId"?}}` | 桥自己拒绝（缺字段、无此能力）或 `schedule/unavailable` 这类传输级失败 |
| 结果帧里的失败 | `{"kind":"<原帧名>","data":{"ok":false,"error":{"code","message"}}}` | 内核调用抛错（业务错误） |

> 桥的取舍：定时任务的内核业务错误**故意走结果帧**而不是 `error` 帧，因为「任务没建成」
> 不是传输失败（`src/host/ws-schedule.ts:142-148`）。

---

## 1. 定时任务：`schedule-create` / `schedule-edit`

### 1.1 链路

```
客户端                      桥 (ws-schedule.ts)                内核 schedule Remote
  │  {type:'schedule-create',     │                                  │
  │   requestId:'r-1',            │  remote.call('create',           │
  │   request:{...}}  ──────────► │    {request:{...}})  ──────────► │ 校验 + 落库
  │                               │                                  │
  │  {kind:'schedule-create',     │  ◄────────────────────────────── │ {id,...} 或抛错
  │   data:{ok:true,value:{...},  │
  │   requestId:'r-1'}} ◄──────── │
```

- 帧名：`schedule-create`、`schedule-edit`（另有 `schedule-view` / `schedule-run` /
  `schedule-delete-inactive`，同一套透传逻辑，`src/host/ws-schedule.ts:52-58`）。
- 桥**不裁剪、不补字段**：`request` 原样作为内核入参（`src/host/ws-schedule.ts:149-171`）。
  也就是说，字段拼错不会在桥上被纠正，会由内核以 `schedule/input-invalid` 拒绝。
- `request` 必须是对象，否则错误帧 `code:"BAD_REQUEST"`：
  `"schedule-create requires a request object."`（`src/host/ws-schedule.ts:151-155`）。
- **新帧不需要 `sessionId`**。会话由 `request.target` 决定；只有老的
  `schedule-catalog/list/history/update/delete` 才在帧顶层要 `sessionId`
  （`src/host/ws-schedule.ts:95-98`）。

### 1.2 `schedule-create` 的请求字段

| 字段 | 必填 | 形状 | 备注 |
| --- | --- | --- | --- |
| `title` | 是 | 字符串，trim 后非空，≤120 | 客户端负责生成（取 prompt 首行即可，与 REST 的 `titleOf` 同口径，`src/host/bff-schedule.ts:468-472`） |
| `prompt` | 是 | 非空字符串（trim 后） | 到点投递给会话的内容 |
| `timing` | 是 | 见 §1.3 七种 | 请求侧字段名是 **snake_case** |
| `target` | 否 | 见 §1.4 三种 | 省略 = 首次投递时建一个会话并复用（内核 `types.ts:483-485`） |

### 1.3 七种 `timing`（请求 JSON）

时间点字段是 `time`（`HH:mm:ss`，可带 1–3 位小数），时区字段是 `time_zone`
（显式 IANA，如 `Asia/Shanghai`，或 `UTC`）——注意是下划线，和应答里的 `timeZone` 不一样。

```json
{"kind":"after","after_seconds":600}
```
```json
{"kind":"at","at":"2026-12-01T01:30:00Z"}
```
```json
{"kind":"at","at":{"date":"2026-12-01","time":"09:30:00","time_zone":"Asia/Shanghai"}}
```
```json
{"kind":"every","every_seconds":900}
```
```json
{"kind":"daily","daily":{"time":"09:00:00","time_zone":"Asia/Shanghai"}}
```
```json
{"kind":"weekly","weekly":{"time":"09:00:00","time_zone":"Asia/Shanghai","weekdays":[1,3,5]}}
```
```json
{"kind":"cron","cron":{"expression":"0 9 * * 1-5","time_zone":"Asia/Shanghai"}}
```
```json
{"kind":"rrule","rrule":"DTSTART;TZID=Asia/Shanghai:20261201T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO"}
```

口径（全部来自内核 `types.ts`，桥不二次校验内部字段，`src/host/bff-schedule.ts:421-433`）：

- `after_seconds` / `every_seconds` 是**秒**，不是毫秒。
- `at` 有两种：RFC 3339 绝对时刻字符串，或 `{date,time,time_zone}` 结构体。
- `weekly.weekdays` 是 **ISO 星期**：周一 `1` … 周日 `7`，非空、不重复。
- `cron.expression` 是**五段** Vixie 表达式（分 时 日 月 周）。
- `rrule` 是**两行**：一行 `DTSTART` + 一行 `RRULE`（`\n` 分隔），不是单行 RRULE。

### 1.4 三种 `target`

```json
{"kind":"session","sessionId":"<已有会话 id>"}
```
```json
{"kind":"new_once","create":{"cwd":"/path/to/workspace","agentPreset":"code"}}
```
```json
{"kind":"new","create":{"cwd":"/path/to/workspace","agentPreset":"code"}}
```

| kind | 含义 | `create` |
| --- | --- | --- |
| `session` | 投递进指定会话；会话已归档时内核报 `schedule/target-archived` | 不允许 |
| `new_once` | 首次投递时建会话，之后复用同一个 | 可选 `{cwd?, agentPreset?}` |
| `new` | 每次投递都建新会话 | 可选 `{cwd?, agentPreset?}` |

（`types.ts:376-393`；`session` 目标下 `create` 无意义，别传。）

### 1.5 创建：完整请求与成功应答

请求：

```json
{
  "type": "schedule-create",
  "requestId": "r-1",
  "request": {
    "title": "每日构建巡检",
    "prompt": "检查昨晚的构建结果，失败就列出失败用例并给出最小修复建议。",
    "timing": {"kind":"daily","daily":{"time":"09:00:00","time_zone":"Asia/Shanghai"}},
    "target": {"kind":"session","sessionId":"<会话 id>"}
  }
}
```

成功应答（`kind` 与请求帧同名，`value` 是内核条目，`src/host/ws-schedule.ts:163`）：

```json
{
  "kind": "schedule-create",
  "data": {
    "ok": true,
    "requestId": "r-1",
    "value": {
      "id": "<内核分配的 id>",
      "kind": "daily",
      "title": "每日构建巡检",
      "prompt": "检查昨晚的构建结果，失败就列出失败用例并给出最小修复建议。",
      "time": "09:00:00.000",
      "timeZone": "Asia/Shanghai",
      "scheduledAt": "2026-11-29T01:00:00Z",
      "target": {"kind": "session", "sessionId": "<会话 id>"},
      "involvedSessionIds": ["<会话 id>"],
      "status": "active",
      "createdAt": "2026-11-28T09:12:00Z",
      "updatedAt": "2026-11-28T09:12:00Z"
    }
  }
}
```

**陷阱：请求 snake_case ↔ 应答 camelCase。** 请求里是 `time_zone` / `after_seconds`，
应答记录里是 `timeZone` / `afterSeconds`（`types.ts:20-29`、`:62-76`）。
`time` 应答会被规范成 `HH:mm:ss.SSS`；`scheduledAt` 是 UTC 绝对时刻（下次/末次触发）。

两点健壮性提醒（dsh-Chat 的实际做法，`gateway_schedule.dart:332-338`）：

- `value` 可能**直接是条目**，也可能包一层 `{"task": <条目>}`——两种都取
  （`value.task ?? value`）。这是内核版本差异，不是桥的行为。
- 条目里的 `target` / `involvedSessionIds` / `status` / `createdAt` / `updatedAt`
  属于目录投影字段，个别内核版本可能缺席；客户端应按「可选」处理，别让缺字段导致整条解析失败。
`status` 会多出一个 `paused`/`ended`（应用层映射见 `src/host/ws-schedule.ts:274-280`：
`target` 折成 `sessionId`，`paused`/`ended` 折成 `inactive`——**只影响老帧**，新帧返回原样条目）。

### 1.6 编辑：`schedule-edit`

`request` 是二选一的联合体（`types.ts:545-563`）：

**update**：

```json
{
  "type": "schedule-edit",
  "requestId": "r-2",
  "request": {
    "id": "<任务 id>",
    "action": "update",
    "patch": {"timing": {"kind":"every","every_seconds":1800}},
    "expectedUpdatedAt": "2026-11-28T09:12:00Z"
  }
}
```

`patch` 可含 `title` / `prompt` / `timing` / `target` / `active`（全部可选，至少一个）：

- `active: false` = 暂停，`active: true` = 恢复；恢复从**下一个未来触发点**开始，不补投递。
- `expectedUpdatedAt` 是**乐观锁**：与库里 `updatedAt` 不一致时内核回 `schedule_conflict`，
  客户端应重读再改。老客户端可不传（相当于无条件写）。

**delete**：

```json
{"id":"<任务 id>","action":"delete","expectedUpdatedAt":"2026-11-28T09:12:00Z"}
```

**应答**（`value` 是三种之一）：

```json
{"ok":true,"value":{"id":"<id>","kind":"every","everySeconds":1800,"status":"active", "...":"其余条目字段"}}
```
```json
{"ok":true,"value":{"deleted":true}}
```
```json
{"ok":true,"value":{"id":"<id>","deleted":false,"code":"schedule_not_found"}}
```

### 1.7 三种「失败」形态，必须分别处理

1. **错误帧**（桥拒绝 / 内核服务不可用）：

```json
{"kind":"error","data":{
  "code":"schedule/unavailable",
  "message":"The kernel schedule service is unavailable on this host; use REST /api/v1/* as fallback.",
  "requestType":"schedule-create",
  "requestId":"r-1"
}}
```

2. **结果帧 `ok:false`**（内核抛错）：

```json
{"kind":"schedule-create","data":{
  "ok":false,
  "error":{"code":"schedule/input-invalid","message":"<内核原文>"},
  "requestId":"r-1"
}}
```

3. **`ok:true` 但 `value` 里带 `code`**（内核的「未命中/冲突」是非异常返回值）：

```json
{"kind":"schedule-edit","data":{"ok":true,"requestId":"r-2",
  "value":{"id":"<id>","code":"schedule_conflict"}}}
```

> 第 3 种是最容易漏的：HTTP 时代 `404/409` 会变成 `ok:true` 的返回值。
> dsh-Chat 的 `_unwrap` 就是「`ok:true` 时若 value 内有 `code` 就抛 RequestException」
> （`dsh-Chat/app/lib/bridge/gateway_schedule.dart:339-369`）。

### 1.8 常见错误码（以 `src/host/ws-schedule.ts` + `docs/project/API.md` 为准）

| code | 出现形态 | 触发 | 客户端应对 |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 错误帧（400） | `request` 不是对象；老帧缺 `sessionId`/`id` | 修请求，不要重试 |
| `schedule/unavailable` | 错误帧（503） | 内核没有 schedule Remote，或 gateway 服务不可用（`ws-schedule.ts:250-255`） | 降级 REST，或提示主机不支持 |
| `SCHEDULE_FAILED` | 错误帧（500） | 桥内未预期异常（`ws-schedule.ts:136`） | 报错 + 可重试一次 |
| `schedule/input-invalid` | 结果帧 `ok:false` | 字段校验失败（title/prompt/timing 内部字段/时区/时间在过去…） | 展示 `message`；**WS 上没有细分码** |
| `schedule/target-archived` | 结果帧 `ok:false` | `target.sessionId` 指向已归档会话 | 换会话或先恢复 |
| `schedule/failed` | 结果帧 `ok:false` | 内核抛错但无 `code` 时的兜底（`ws-schedule.ts:165-170`） | 展示 `message`，可重试 |
| `schedule_not_found` | `value.code` | 编辑/删除/查看的目标已不存在 | 刷新列表 |
| `schedule_conflict` | `value.code` | `expectedUpdatedAt` 不匹配 | 重读后重试 |
| `schedule_execution_pending` | `value.code` | `schedule-run` 时同任务已有投递在跑 | 等完成或稍后重试 |

**WS 与 REST 的信息量不同**（已确认的缺口）：内核在 `schedule/input-invalid` 上带
`details.code`（`invalid_rule` / `not_future` / `time_out_of_range` / `frequency_too_high` /
`invalid_time_zone` / `invalid_selector` / `invalid_prompt` / `subagent_session`，
`types.ts:301`、`:598-602`），但 `ws-schedule.ts:165-170` 只转发 `{code,message}`，
**细分码丢失**；REST 侧保留为 `details.reason`（`src/host/bff-schedule.ts:660-668`）。
需要细分提示的客户端目前只能解析 `message`（旧版可回落 REST，但 REST 对等端点 3.0 已退役）。

### 1.9 权限口径（3.0 起）

3.0 起设备权限体系（scope/rootIds/allowAllPaths）已取消：配对即全权限，桥不再按 scope 过滤。
旧文档「需 `chat.*` scope、但 `ws-schedule.ts` 不做校验」的偏差随权限体系一并作废——
客户端不要再按旧文档申请或推断权限，也不要依赖「没授权就必然被拒」做安全判断。
该历史偏差曾记入 [CAPABILITY-CLIENT-MATRIX.md](CAPABILITY-CLIENT-MATRIX.md) §3。

### 1.10 回落 REST（3.0 已退役）

3.0 已删除定时任务/语音的 `/api/v1` REST 对等端点（含 `POST /api/v1/chat/schedules`），
`BFF-REST-CONTRACT.md` 已作废。客户端不应再按「连不上 WS 就回落 REST」实现，定时任务与
语音统一走 `/ws/mobile` 帧。下表是 2.x 的字段差异，仅作对接老桥的历史参考，当前版本不再适用：

| 概念 | 帧（`schedule-create`） | REST（`POST /api/v1/chat/schedules`） |
| --- | --- | --- |
| 内容 | `prompt` | **`text`**（服务端据此截标题，`bff-schedule.ts:137-168`、`:468-472`） |
| 时间 | `timing`（七种全支持） | `timing` 七种全支持；老的 `cron`+`timezone` 两字段也兼容（只能表达 cron） |
| 目标 | `target` 三种 | `timing` 路径支持 `target` 三种；老的 `sessionId` 路径只支持已有会话 |
| 编辑 | `schedule-edit` `{id,action,patch}` | `PATCH /chat/schedules/{id}`，`text`/`timing`/`cron`/`timezone`/`enabled` |
| 暂停/恢复 | `patch.active` | `enabled: false/true`（`ended` 不能恢复，409 + `details.reason:"SCHEDULE_ENDED"`） |

（原 REST 语义见已作废的 BFF-REST-CONTRACT.md §2；当前版本请以 `/ws/mobile` 帧契约为准。）

### 1.11 客户端实现清单

- [ ] 入口按 `hasCapability('chat-schedules-v1')` 显示，而不是按版本号。
- [ ] `request` 里 `title` 自己生成（≤120，取首行）。
- [ ] 七种 `timing` 至少能原样透传；UI 只做其中几种也可以，但**别把 kind 改写成 cron**
      （会丢掉 `rrule`/`after` 的语义）。
- [ ] 处理三种失败形态（§1.7），尤其 `ok:true` 里的 `code`。
- [ ] 编辑带 `expectedUpdatedAt`，冲突时重读。
- [ ] 时间一律按用户时区生成 `time_zone`，不要把本地时间直接当 UTC。

---

## 2. 后台任务：重连检查清单

### 2.1 三个拉帧（请求/应答）

```json
{"type":"job-list","requestId":"j-1","sessionId":"<会话 id>"}
→ {"kind":"job-list","data":{"sessionId":"<会话 id>","jobs":[...]}}
```

```json
{"type":"job-output","requestId":"j-2","sessionId":"<会话 id>","jobId":"<任务 id>","cursor":0}
→ {"kind":"job-output","data":{"jobId":"<任务 id>","output":"...","nextCursor":123,"truncated":false}}
```

```json
{"type":"job-kill","requestId":"j-3","sessionId":"<会话 id>","jobId":"<任务 id>"}
→ {"kind":"job-kill","data":{"jobId":"<任务 id>","killed":true}}
```

（`src/host/ws-jobs.ts:43-79`；`docs/project/API.md:622-628`。）

- 三个帧都要 `sessionId`；`job-output` 的 `cursor` 必须是**非负整数**，缺省从头。
- `job-list` 15s 超时、`job-output` 30s 超时（桥侧常量，`ws-jobs.ts:48`、`:61`）。
- `killed:true` 只表示**受理**，不表示进程已停；`killed:false` 是正常返回（任务已结束），
  不是错误。
- `truncated:true` 表示这段输出被截断，继续用 `nextCursor` 往下拉，不要重置。

### 2.2 `chat.job.*` 是变化通知，没有回放

这是整条链路唯一的硬约束：

- 推送复用**既有事件总线**，服务端没有新增帧类型；帧形是
  `{"kind":"event","event":{"type":"chat.job.updated"|"chat.job.finished", ...}}`
  （`src/host/ws-jobs.ts:4-18`）。
- 桥为每个被订阅会话保留内核 `jobController.list()` 的花名册流：**首帧是完整真相，
  之后每个生命周期提交一帧**；桥比对 `status/progress/finishedAt` 后择一发出
  （`ws-jobs.ts:190-201`：`completed|killed|failed` → `chat.job.finished`，其余 → `chat.job.updated`）。
- **首帧只建 baseline**，不会重发客户端已经能通过 `job-list` 拿到的状态
  （`ws-jobs.ts:18`、`:102`、`:162-188` 的 `previous === undefined` 分支）。
- 流断开时 watcher **静默退出**，不补发（`ws-jobs.ts:183`，注释明说「客户端下一次 job-list 拉基线」）。
- 官方文档同口径：`docs/project/API.md:639-643`「事件是变化通知，没有回放：断线重连后先
  job-list 拉基线」。

### 2.3 检查清单（按顺序做）

1. **每次进入 `ready` 都拉基线**，包括首次连接、断线重连、心跳恢复后重订阅
   （dsh-Chat 的做法：`dsh-Chat/app/lib/bridge/jobs.dart:413-419`，`GatewayState.ready` → `refresh()`）。
2. **不要把首帧推送当增量**：它只是订阅生效信号，状态以 `job-list` 为准。
3. **不要假设断线期间的变化会补**：断开 N 分钟再回来，只信新基线。
4. **`job-list` 是唯一权威**：它返回该会话当前全部任务；用它**整表替换**本地状态，
   不要做「保留本地有、列表没有的项」这种合并（那种项已经不在内核花名册里了）。
5. **并发去重**：多个入口同时触发 `job-list` 时合并成一次（dsh-Chat `jobs.dart:331-366`），
   避免重连风暴。
6. **`requestId` 关联**：三个拉帧都回显 `data.requestId`，用它而不是帧序匹配
   （`ws-jobs.ts:4-13` 的类注释）。
7. **按订阅收推送**：watcher 只为「有订阅的会话」存在，最后一个订阅者退出即释放
   （`API.md:644-646`）。客户端切走会话后仍想收，就得保持订阅。
8. **推送不可靠是设计内的**：watcher 静默退出意味着「没收到 finished」不代表「没结束」，
   回到前台/重连时必须重新拉基线兜底。
9. **`job-output` 用 `nextCursor` 续读**，别用字节偏移猜；`truncated` 只影响展示，不影响游标。
10. **kill 后等结果**：`killed:true` 后不要立刻把 UI 标成「已结束」，等
    `chat.job.finished` 或下一次基线。

### 2.4 错误码

| HTTP 语义 | code | 触发 |
| --- | --- | --- |
| 404 | `NOT_FOUND` | `jobId` 不属于该会话（`ws-jobs.ts:232-235`，message: `The job was not found in this session.`） |
| 502 | `UPSTREAM_UNAVAILABLE` | 内核 `JOB_*` 系列其他错误（`ws-jobs.ts:236-240`） |
| 400 | `BAD_REQUEST` | 缺 `sessionId`/`jobId`，或 `cursor` 不是非负整数 |

---

## 3. 附件分块上传：进度语义

> 3.0 已退役 `attachments/uploads` 六条 REST 端点（见 `src/host/routes/files.ts` 的退役注释），
> 以下六步端点表是 2.x 历史参考，当前版本请勿据此实现。附件字节改走 `/ws/mobile` 的
> `message-open` / `message-chunk` / `message-finish` 分块帧或 `file-upload-*` 帧；
> `attachment-chunked-upload-v1` 位仍保留声明，但其 REST 依据已不存在。

### 3.1 六步端点

前缀 `/api/v1/chat/sessions/{sessionId}/attachments/uploads`（`src/host/routes/files.ts:153-215`；
`docs/project/API.md:1158-1163`）：

| # | 方法与路径 | scope | 成功 | 用途 |
| --- | --- | --- | --- | --- |
| 1 | `POST …/uploads` | `chat.write` | 201 `UploadOpenView` | 开票据（或复用未过期票据） |
| 2 | `PUT …/uploads/{uploadId}/chunks/{index}` | `chat.write` | 200 | 传第 `index` 块（从 0 起） |
| 3 | `POST …/uploads/{uploadId}/complete` | `chat.write` | 201 `UploadCompleteView` | 校验齐全后交给内核 |
| 4 | `GET …/uploads/{uploadId}` | `chat.read` | 200 `UploadStatusView` | 查已收/缺失块 |
| 5 | `DELETE …/uploads/{uploadId}` | `chat.write` | 204 | 取消并丢弃 |
| 6 | `GET …/uploads` | `chat.read` | 200 `{items:[…]}` | 列本会话未过期票据（续传发现） |

请求/应答体（`src/host/bff-upload.ts:41-68`）：

```jsonc
// 1) open
{"name":"build.log","size":5242880,"contentType":"text/plain"}
→ 201 {"uploadId":"<id>","chunkSize":1048576,"expiresAt":1764400000000,"alreadyReceived":[0,1]}

// 4) status
→ 200 {"uploadId":"<id>","name":"build.log","size":5242880,"chunkSize":1048576,
        "receivedCount":2,"count":5,"expiresAt":1764400000000,"missing":[2,3,4]}

// 3) complete（成功后票据作废，uploadId 再访问是 404）
→ 201 {"id":"<附件 id>","receiptId":"<回执>","name":"build.log","size":5242880,
        "contentType":"text/plain","uploadedAt":"2026-11-28T09:30:00Z"}
```

### 3.2 常量（源码为准）

| 常量 | 值 | 位置 |
| --- | --- | --- |
| `chunkSize` | `1024*1024` = **1 MiB** | `src/host/bff-upload.ts:34` |
| 最大文件 | `256*1024*1024` = **256 MiB** | `src/host/bff-upload.ts:36` |
| 票据 TTL | `60*60*1000` = **1 小时** | `src/host/bff-upload.ts:38` |
| 单块请求体上限 | `1 MiB + 4 KiB`（给编码/头部留余量） | `src/host/bff-rest.ts:30` |
| 普通 JSON 体上限 | 32 KiB | `src/host/bff-rest.ts:25` |

`chunkSize` 以 `open` 应答为准，别在客户端写死 1 MiB——主机可以调小（客户端应读字段）。

### 3.3 流程

```
open ──► 若 alreadyReceived 非空，跳过这些 index（续传）
  │
  ├─ 对每个缺失 index 循环 PUT（可并发，建议 2–3 路；见 §3.4）
  │
  ├─ 全部 2xx 后 POST complete
  │     └─ 409 + details.missing → 补传 missing 再 complete
  │
  └─ 失败/取消 → DELETE（可选；TTL 到点也会回收）
```

块长度必须**精确等于** `min(chunkSize, size - index*chunkSize)`
（`src/host/bff-upload.ts:173-206`）：短了多一个字节都 400，长了 413。

### 3.4 `alreadyReceived` 与并发（别把它当锁）

- `alreadyReceived` 是「**服务端当前已落盘的块号**」，不是「你上次传到哪」。
  同一 `sessionId + name + size` 在票据未过期时 **`open` 会复用同一张票据**
  （`src/host/bff-upload.ts:132-165`，`:140-148` 返回排序后的 `alreadyReceived`）。
  所以两台设备同时传同一个文件、或客户端重启后重传，都会拿到同一 `uploadId` 与已收块列表。
- **重复 PUT 同一 index 是幂等的**（覆盖写，`bff-upload.ts:168` 注释）。并发重复不会损坏数据，
  但会浪费带宽——客户端应按 `alreadyReceived` 跳过。
- **票据是进程内内存态**（`bff-upload.ts:108-115` 附近），没有跨实例共享；
  桥重启后 `uploadId` 全部 404，客户端要重新 `open`。
- **`complete` 与在途 `PUT` 竞争**：`complete` 会重新 stat 所有块，缺任何一块就
  **409 CONFLICT + `details.missing`**，票据**不释放**；补齐后可重试 `complete`。
- **`complete` 成功后票据立即作废**：迟到的 `PUT`/`GET`/`DELETE` 都是 **404**（不是 409）。
  这是刻意的（未知与过期同码，`bff-upload.ts:386-394`）。
- **大小校验**：块齐全但总字节与 `size` 不符 → 409（不是 400）。
- 超过 256 MiB 在 `open` 就被 413 拒绝；`size` 为 0 或负数 400。

### 3.5 没有「上传中」事件，进度怎么显示

**协议里没有任何进度推送帧**（`chat.job.*` 是后台任务，不是上传）。桥能给的只有：
`open` 的 `alreadyReceived`、`PUT` 的 2xx/4xx、`GET status` 的 `receivedCount/count/missing`。
因此：

1. **默认：本地算法进度**。`已上传字节 = Σ 已成功 PUT 的块长度`，
   进度 = `已上传 / size`。每次 `PUT` 成功就推进，不需要额外请求。这是唯一 0 延迟且不增流量的做法。
2. **校正点：`complete` 失败时**用 409 的 `details.missing` 精确补齐（服务端视角的真相）。
3. **可选：低频轮询 `GET status`**。**建议间隔 1–2 秒、只在「多设备/多标签同时传同一文件」
   这种并发场景开启**；单设备上传轮询是纯浪费（每次 `PUT` 的应答已经足够）。
   仓库里**没有**轮询间隔常量——这是客户端侧的展示策略，不是桥的契约，别在文档里写成桥的承诺。
4. **UI 建议**：进度条用块数（`receivedCount/count`）比字节更稳（最后一块可能不满）；
   失败块单独标红并允许单块重试；`expiresAt` 是 epoch 毫秒，可用来显示「票据剩余时间」。
5. **超过 TTL（1h）后**：所有端点 404，进度归零；重新 `open`（同名同大小）会得到**新的
   `uploadId` 与空的 `alreadyReceived`**——本地已传块没用，要从头传。所以长传要提示用户
   「闲置超过 1 小时需重传」。

### 3.6 错误码

| HTTP | code | 触发 | 客户端 |
| --- | --- | --- | --- |
| 400 | `BODY_INVALID` | 缺 `name`/`size`；`size<0`；块长度不等于期望值；`index` 越界 | 修请求，别重试 |
| 401 | `UNAUTHORIZED` | 令牌失效 | 重新配对 |
| 403 | `SCOPE_REQUIRED` | 缺 `chat.read`/`chat.write` | 提示权限 |
| 404 | `NOT_FOUND` | `uploadId` 不存在/已过期/已 complete；`sessionId` 不存在 | 重新 `open` |
| 409 | `CONFLICT` | 缺块（`details.missing`）/ 总字节不符 | 补块后重试 |
| 413 | `PAYLOAD_TOO_LARGE` | 文件 >256 MiB，或单块 >`chunkSize` | 换路径（拆文件/走工作区上传） |
| 503 | `UPSTREAM_UNAVAILABLE` | 内核附件通道不可用 | 重试；持续失败提示主机异常 |

（`src/host/bff-rest.ts:332-337` 是 2.x 把超限翻译成 413 的历史位置；错误体统一
`{error:{code,message,requestId,details?}}` 的契约见 `docs/api/openapi.yaml`，
原 `BFF-REST-CONTRACT.md` 已作废。）

---

## 4. 三个协议面的取舍（写给评审）

- 定时任务：3.0 起**只有 `/ws/mobile` 帧**，REST 对等端点已删除（旧桥才可能回落 REST）。
  七种 `timing`、三种 `target` 均以帧为准；REST 的 `text` vs 帧的 `prompt` 只是历史包袱。
- 后台任务：帧优先，REST 的 output 字段叫 `text/next/lossy`，帧叫 `output/nextCursor/truncated`
  ——同一份数据两套名字，客户端别混用（`API.md:546-650`）。
- 附件上传：3.0 起改走 `message-open` / `message-chunk` / `message-finish` 分块帧
  （大消息）与 `file-upload-*` 帧（工作区文件），不再有「只有 REST」的例外。
