# 置顶（pin）与未读（unread）：现状与口径

> 初稿写于 2026-11-28（桥 `2.18.1`），2026-12-13 按 `v2.29.0` 校对（未读部分仍为客户端本地语义，见 §0）。
> 这份文档要解决的是两类误会：
> 1. 以为「桥没做置顶」——其实内核有真值、桥有两条通道；
> 2. 以为「未读是协议字段」——其实协议里**没有**任何已读位置，未读完全由客户端推导。
>
> **2026-12-13 补充**：未读这一格**已经有协议面了**（能力位 `session-read-v1`，issue IL2FG6，
> 尚未发版，与 `2.29.0` 同批发布）—— 桥接上了内核 0.3.0 的 `sessionStatus` 服务，见本文 §2.3 与 §4。
> 下面「协议里没有已读位置」说的是**到 2.29.0 为止**的实况，保留作背景。
>
> **状态**：置顶的帧化实现自 **v2.19.0 起已发布**（能力位 `session-pin-v1`），
> dsh-Chat 已接线：先按能力位探测走 `session-pin` / `session-unpin` 帧，
> 老桥才退回 kernel-call（`app/lib/bridge/gateway_api.dart:80-110`）。
> 下面契约按「已发布」读；仍没发布的只有「跨设备已读位置」那一类（§2.3）。

## 0. 一页结论

| 事项 | 权威来源 | 现状 | 客户端当前做法 |
| --- | --- | --- | --- |
| 置顶的真值 | 内核 `WorkspaceRegistry.pinnedSessionIds`（注册表级、全局，非按设备） | 稳定 | 经桥读取 |
| 置顶的写 | 旧：kernel-call `workspace/pinSession` / `workspace/unpinSession`；新：帧 `session-pin` / `session-unpin` | 旧通道可用；**新帧自 2.19.0 起已发布** | dsh-Chat 先按 `session-pin-v1` 走帧，老桥退回 kernel-call（`gateway_api.dart:80-110`） |
| 置顶的读 | 帧 `workspaces` 的 `data.pinnedSessionIds`（顶层字段，恒为数组） | **已发布**（≥2.19.0；此前字段缺席） | 解析顶层字段，缺席时保留本地值（`gateway_api.dart:34-36`、`chat_state.dart:365-380`） |
| 未读（2.29.0 及以前） | **没有协议字段**；客户端本地集合 | 协议层面不承诺 | 内存 `Set<String>`，重启即清（`chat_state.dart:155`、`:346-358`） |
| 未读（2.29.0 起） | 内核 `sessionStatus` 的宿主内存记录（`{sessionId,completedTurn,failed,readTurn,manualUnread}`） | **未发版**（能力位 `session-read-v1`，随 2.29.0 出） | 已读位跨设备共享；宿主重启仍丢（内核不持久化） |
| 已读位置 | 不存在（没有 `lastReadSeq`，没有 `POST /read`） | 不实现 | 客户端自己按事件流记账 |

---

# 1. 置顶

## 1.1 三层事实

**内核层（唯一真值）**：置顶是**注册表级**的会话 id 集合，顺序即「最近置顶在前」。
桥从两处读它，互为兜底：

- `workspace/follow` 的 `baseline` 帧带 `pinnedSessionIds`（`src/host/bridge/kernel-views.ts:278-296`）；
- 读取器缺失时退回注册表 getter（`src/host/bridge/host-reads.ts:76-90` 的 `readPinnedSessionIds`）；
- 内核本地替身也构造同一字段（`src/host/bridge/kernel-local.ts:342-356`）。

读不到时**归一成空数组**，不让整帧失败——置顶是界面偏好，不是数据完整性
（`host-reads.ts:78-90` 注释、`src/host/chat/sessions.ts:133-158`）。

**桥层，旧通道（已发布，稳定）**：kernel-call，两个端点在白名单里：

```
workspace/pinSession   { request: { sessionId } }   scope: chat.write
workspace/unpinSession { request: { sessionId } }   scope: chat.write
```

（`src/host/bridge/kernel-allowlist.ts:128-129`；会话授权提取器读 `args.request.sessionId`，
所以**多一个顶层键都会被内核拒绝**。）

**桥层，新通道（自 2.19.0 发布）**：`session-pin` 帧。见 §1.3。

**客户端层**：dsh-Chat 目前只用旧通道；它已经**预留**了新通道的读法：

- `workspaceListing()` 发 `workspaces` 帧并解析顶层 `pinnedSessionIds`
  （`dsh-Chat/app/lib/bridge/gateway_api.dart:49-63`）；
- 字段缺席时**不覆盖**本地集合，注释明说「缺席 ≠ 用户清空了置顶」
  （`dsh-Chat/app/lib/ui/chat_state.dart:365-380`；同义说明在 `gateway_api.dart:29-33`）；
- 写成功后用应答里的集合即时更新，再拉一次清单对齐并发修改（`chat_state.dart:380-393`）。

> 这段「缺席 ≠ 空」的防御马上就有回报：新实现让 `data.pinnedSessionIds` **恒为数组**
> （无置顶时 `[]`），客户端无需改代码就能切过去；但**别把老桥的缺席当空集**。

## 1.2 为什么置顶不能走 REST

`AGENTS.md §1.1`：新能力只进 `/ws/mobile` 帧，REST 冻结。置顶是 2026-11-28 新增的能力，
所以**只有帧，没有 REST**，也没有计划补 REST。客户端不要等 `POST /chat/sessions/{id}/pin`。

## 1.3 契约（**已发布**：v2.19.0 起）

> 依据：`src/host/ws-protocol.ts:494-505`（帧类型）、`src/host/ws-sessions.ts:125-152`（处理器）、
> `src/host/ws-basic.ts:74-78`（`workspaces` 应答）、`src/host/capabilities.ts:66-69`（能力位）。
> AsyncAPI 侧契约先于实现存在：`docs/api/asyncapi.yaml:633-645`。
> **注意**：面向人的文档也已收录：`docs/project/API.md:884`（能力位）、`:1048`（帧表）、
> `:1106`（应答类型）；授权边界的可证伪断言在 `docs/project/SECURITY.md` 的
> 「会话置顶的授权边界（2026-11-28 起，`session-pin-v1`）」一节，回归钉子是
> `tests/mobile-ws.spec.ts` › `pins and unpins a visible session over frames, idempotently`。

### 1.3.1 帧与应答

| 方向 | 帧 | 字段 | 应答 |
| --- | --- | --- | --- |
| C→S | `session-pin` | `sessionId`（必填）、`requestId?` | `session-pinned` |
| C→S | `session-unpin` | `sessionId`（必填）、`requestId?` | `session-unpinned` |
| S→C | `session-pinned` | `data.sessionId`、`data.pinnedSessionIds` | — |
| S→C | `session-unpinned` | `data.sessionId`、`data.pinnedSessionIds` | — |

请求：

```json
{"type":"session-pin","requestId":"p-1","sessionId":"<会话 id>"}
```

应答（`pinnedSessionIds` 是**全量**集合，不是增量）：

```json
{"kind":"session-pinned","data":{
  "sessionId":"<会话 id>",
  "pinnedSessionIds":["<刚置顶的 id>","<此前置顶的 id>"]
}}
```

### 1.3.2 语义（实现即契约，逐条可验）

1. **全量集合**：应答给的是注册表当前完整置顶集合，顺序 = 最近的在前。
   客户端应**整表替换**本地集合，不要做「append」。
2. **幂等**：重复 pin 已置顶的会话、unpin 未置顶的会话，都成功返回**未变化的集合**。
   内核集合语义保证不产生重复项，桥不额外去重（否则会出现两套真值）。
3. **先鉴权、后调内核**：桥先 `requireSession`（该 principal/设备可见性），
   不可见的 id 回 `error` 帧 `code:"SESSION_NOT_FOUND"`，**不会**到达内核
   （`src/host/chat/sessions.ts:430-447`）。
   为什么要这步：置顶键是**全局**集合，不先判可见性就能拿别人的 sessionId 往列表里塞一条
   ——置顶不读内容，但它会向该设备确认「这个 id 存在」，属于跨设备信息泄露。
4. **归档会话**：可见但已归档的会话可能被内核以 `gateway/bad-request` 拒绝，
   桥按普通错误帧上报（`asyncapi.yaml:641-643`）。客户端按「会话已归档」提示即可。
5. **没有 push**：置顶变化**不广播**给其它连接/设备。多端同时操作时，各自以应答为准，
   下一次 `workspaces` 刷新对齐。这是当前设计，不是遗漏。
6. **`workspaces` 帧同时带**：`data.pinnedSessionIds` **恒为数组**
   （无置顶 / 老内核无字段 → `[]`），客户端不必判空
   （`src/host/ws-basic.ts:74-78` 的注释即此约定）。
   这意味着**一次连接只需一次往返**就能拿到工作区 + 置顶。

### 1.3.3 错误

| code | 形态 | 触发 | 客户端 |
| --- | --- | --- | --- |
| `MISSING_PARAMS` | `error` 帧 | 缺 `sessionId`（`ws-sessions.ts:128`、`:143`） | 修请求 |
| `SESSION_NOT_FOUND` | `error` 帧（404） | 会话不可见/不存在 | 从列表移除该项 |
| `UPSTREAM_UNAVAILABLE` / 其它 | `error` 帧 | 内核 `gateway/*` 失败 | 展示 message，可重试 |

### 1.3.4 能力位与迁移

新位：`session-pin-v1`（`src/host/capabilities.ts:69`），语义是「这四个帧 + `workspaces`
的 `pinnedSessionIds` 都在」。

客户端迁移顺序（**这是建议，不是桥的强制**）：

1. 先按位探测：`hasCapability('session-pin-v1')` 为真 → 用帧；否则走旧 kernel-call
   （还需 `kernel-call-v1` + 端点目录里有 `workspace/pinSession`）。
2. 读路径：始终解析 `workspaces.data.pinnedSessionIds`；**缺席**（老桥）才退回
   「以 kernel-call 应答为准」的本地集合。
3. 写路径：帧可用后删掉 kernel-call 分支，但保留 `SESSION_NOT_FOUND` 的 UI 处理。

> 迁移期两条通道可以并存：它们写的是**同一个内核集合**，不会分叉。

## 1.4 桥**不**承诺的东西（别按想象接）

- **没有按设备的置顶**：置顶是注册表级的，同一台桥的所有设备看到同一份。
  想让「手机置顶、电脑不置顶」在协议层做不到——需要新能力 + 新字段，目前没有。
- **没有置顶变化的推送**：`chat.*` 事件里没有 `pin` 相关类型。
- **没有 REST 端点**，也没有「置顶排序权重」字段；顺序只由内核集合顺序决定。
- **不保证**跨设备实时一致：只保证「下一次读」一致。

---

# 2. 未读

## 2.1 一句话：未读是**客户端本地推导**，协议里没有它

桥不存「已读位置」，也不下发未读数。可验证的事实：

- `ChatSessionView` 没有 `unread` / `lastReadSeq` / `lastReadMessageId` 字段
  （`src/host/chat-contracts.ts:338-363`，字段到 `workspaceTitle` 为止）；
- `sessions` 帧只回 `{sessions}`（`src/host/ws-basic.ts:81-85`）；
- `workspaces` 帧只回 `{workspaces, pinnedSessionIds}`（`ws-basic.ts:74-78`）；
- 全仓 `src/` 无 `lastRead` / `readSeq` / `unread` 的实现（唯一命中是
  `ws-file-transfer.ts` 里 `file-unreadable` 这种无关词）。

所以 dsh-Chat 用一个**内存集合**记账：`Set<String> unreadSessionIds`
（`dsh-Chat/app/lib/ui/chat_state.dart:155`），提供 `isSessionUnread` / `markSessionUnread` /
`clearSessionUnread` 三个方法（`:346-358`）。**不落盘**：进程重启 = 全部已读。

## 2.2 判定口径（dsh-Chat 现行实现，可作为参考实现）

记账入口在事件到达时、且在「是否当前会话」早退**之前**执行
（`chat_state.dart:927-947`，注释解释了为什么必须早于早退）：

| 事件 | 条件 | 结果 |
| --- | --- | --- |
| `turn.end`（`TurnEndedEvent`） | 会话**不是**当前会话，且 `reasonKind` **不在** `{aborted, interrupted, error}` | 标未读 |
| `turn.failed`（`TurnFailedEvent`） | 会话**不是**当前会话 | 标未读（失败也要提醒） |
| 历史回放 / 启动加载 | 一律不计 | 否则「启动即全未读」 |

清除点：

- **打开会话即已读**：`openSession()` 里 `unreadSessionIds.remove(id)`
  （`chat_state.dart:450`；`openSessionById` 走同一条路 `:431-443`）；
- **归档即失效**：批量归档里逐个 `unreadSessionIds.remove(id)`
  （`chat_state.dart:404-417`）；
- 用户「看到内容」时也可主动 `clearSessionUnread`。

UI 侧只把集合当布尔用：抽屉行尾圆点仅在「没有运行徽标、不在运行、id 在集合里」时显示
（`dsh-Chat/app/lib/ui/drawer_org.dart:20`、`:302-303`），`unread` 筛选同理。

## 2.3 为什么不用 `seq` 当「已读位置」

事件带持久 `seq`，它**可以**做本地比较键，但不够格当协议字段：

- 桥没有「这个会话读到哪」的存储，也没有写入口；加一个就是新能力（新帧 + 能力位），
  而当前没有这个计划。
- 多设备之间本来就不共享已读位置：A 手机读完，B 平板仍显示未读。这是**已知且接受**的现状。
- 把 `seq` 当「已读」还会把「历史回放」和「新事件」混在一起——dsh-Chat 的注释专门警告过
  （`chat_state.dart:935-947`）。

如果将来要做跨设备已读，最小新增是：`session-read` 帧（写 `lastReadSeq`）+
`session-read-v1` 位 + `sessions` 应答加字段。

**2026-12-13 实况更新**：内核 0.3.0 自己提供了宿主侧阅读记录
（`@deepseek-ai/dsh-client-ui-session-status`，服务名 `sessionStatus`），桥**不再自造**一套，
改为原样转发它的 `follow` 流与 `mark`（能力位 `session-read-v1`，issue IL2FG6）：

| 帧 | 方向 | 载荷 |
| --- | --- | --- |
| `session-read-subscribe` / `-unsubscribe` | 客户端 → 桥 | 无参数；幂等 |
| `session-read-mark` | 客户端 → 桥 | `{sessionId, mark: {type:'unread'} \| {type:'read'\|'acknowledge', throughTurn}}` |
| `session-read` | 桥 → 客户端 | `{type:'baseline', items[]}` 或 `{type:'changed', state}` |
| `session-read-marked` | 桥 → 客户端 | `{sessionId, mark}` |
| `session-read-end` | 桥 → 客户端 | `{reason: 'closed'\|'unavailable'\|'invalid-response'\|'failed'}`；`unavailable`/`failed` 另带 `message`（不透宿主路径） |

**「原样转发」指的是形状，不是实参名**：客户端帧里那一项叫 `mark`，桥调内核时必须落成
`sessionStatus/mark(sessionId, action)` 的 **`action`**。2026-12-13 真机验收踩过：实参名写成
`mark` 时内核按缺参拒绝，桥只回一句 `session-read/failed`，客户端表现为「打开会话未读清不掉、
重启 App 又全变未读」—— 单测当时把错的形状一起断言了，所以绿着也能错。改这行时同时看
`tests/session-read.spec.ts` 的实参断言。

**授权是逐条判的**：`follow` 的远程句柄以 owner 身份建立，内核不按设备过滤，
所以桥在每条记录上都过 `isSessionAuthorized(principal, sessionId)` —— baseline 逐条过滤
（全不可见回 `items:[]`，客户端不会卡在「等基线」），changed 不可见整帧丢弃，
`session-read-mark` 越权直接回 `SESSION_FORBIDDEN`。漏了这层就是跨授权根读别人的读位。

**记录形状完全由内核定义**，桥一个字段都不改：`SessionReadState =
{sessionId, completedTurn, failed, readTurn, manualUnread}`。注意它记的是**轮次**（`readTurn`
/ `completedTurn`），不是 `seq` —— 上面 §2.3 的「别把 seq 当已读」仍然成立。
内核把记录放在**宿主内存 Map**，重启即丢；所以「跨设备共享」成立，「跨重启持久」仍不成立。

## 2.4 桥侧**暂不承诺**的字段（客户端别读）

| 客户端可能想要的 | 桥的现状 | 结论 |
| --- | --- | --- |
| `sessions[].unread` / `unreadCount` | 无此字段（`chat-contracts.ts:338-363`） | 不承诺 |
| `sessions[].lastReadSeq` / `lastReadMessageId` | 无 | 不承诺 |
| `workspaces[].unread*` | 无 | 不承诺 |
| `history` 事件上的 `read: true/false` | 无 | 不承诺 |
| `POST /chat/sessions/{id}/read` 或读回执帧 | 无 | 不承诺（且 REST 冻结，真要做得走帧） |
| 未读数的推送事件 | 无（`chat.job.*`/`chat.approval.*`/`chat.turn.*` 都与未读无关） | 不承诺 |

## 2.5 客户端实现建议（不被协议约束）

1. **内存集合足够**做「本次运行内的未读圆点」；要跨重启保留，自己持久化
   `Map<sessionId, lastSeenSeq>`，**不要**把它当协议字段上传。
2. **只对真实收尾记账**：`turn.end`（正常原因）+ `turn.failed`；`aborted/interrupted/error`
   不算「有新内容」。
3. **先记账再判当前会话**：顺序反了会漏掉「用户正在看别的会话，另一个会话跑完」这种场景。
4. **历史回放必须排除**：连接建立/重连时桥会重放活跃事件，按它记账会立刻全未读。
5. **打开即清**，归档即清；这两条与 dsh-Chat 一致，换客户端也建议照做。

---

# 3. 已知不一致（写在这里，别在客户端代码里猜）

1. **客户端已迁移**：`dsh-Chat` 现在先按能力位探测 `session-pin-v1`、走专用帧，
   老桥（无位）才退回 kernel-call（`app/lib/bridge/gateway_api.dart:80-110`）；
   `workspaces` 帧的 `pinnedSessionIds` 恒为数组，字段缺席才保留本地集合，注释已同步。
2. **`session-pin` 无 scope 校验**：与 `session-archive` 等会话帧一致，桥只做会话可见性校验
   （`chat/sessions.ts:430-447`），不要求 `chat.write`；而 kernel-call 那条路要求
   `chat.write`（`kernel-allowlist.ts:128-129`）。迁移时**别把「帧不需要 scope」理解成
   「旧通道也不需要」**——旧通道的 scope 仍在执法。
3. **以能力位为准**：`session-pin-v1` 自 2.19.0 随桥发布，本文契约即已发布行为；
   但客户端仍应探测能力位而不是判桥版本号 —— 老桥没有这个位，走 kernel-call 兜底。
