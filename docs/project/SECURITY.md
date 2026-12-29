# 安全模型

## 信任边界

> **3.0 起模型变更**：设备权限体系（scope / rootIds / allowAllPaths）与审计已取消——配对即全权限，
> 所有已登记根对每台配对设备可见；`audit()` 为 no-op。下文凡涉及 scope / 授权位 / 审计的
> 「可证伪断言」多为 2.x 历史安全模型记录，仅作背景，不再适用于当前版本；令牌 SHA-256、
> 路径越界与符号链接校验、错误脱敏、实体可见性过滤等与设备权限无关的断言仍然有效。

- 安装后 listener 默认只绑定回环地址（Windows 上回环固定 `127.0.0.1`；远程启用时才按配置绑 `::` 双栈，IPv4 仍可达）。远程启用成功后才绑定管理员配置的数值 IPv4/IPv6 地址并生成配对码；默认远程目标为 `0.0.0.0:3090`。
- 绑定 IP 和端口只能由回环管理面修改。远程已启用时必须先关闭再修改；重绑定失败会恢复原监听地址，不提交错误配置。
- 登记根、授权设备、撤销、切换监听和永久清理只接受回环 socket 与可信本机 Origin；`Origin: null` 被拒绝。内部文件调用还必须携带插件管理头。不信任 `X-Forwarded-For`，普通本机 API 请求不会自动提升为管理员。
- **管理身份的判据不是「来源是回环」，而是四层同时成立**（2.5.1 起，见下节「管理面的信任边界」）。判据实现在 `src/host/auth.ts` 的 `adminRefusal`，`requireAdmin`（`/manage`）与 `principal({allowAdmin})`（`/api/v1`）**共用同一份**，两者对同一请求必须给出同一结论。
- 外部文件操作在 3.0 起对每台配对设备放行全部已登记根（不再按 scope / root grant 过滤）。
- 令牌由 256 位随机数生成，数据库只保存 SHA-256 摘要；撤销即时生效。
- 审计在 3.0 起已取消（`audit()` 为 no-op），不再产生审计记录；令牌由 256 位随机数生成，数据库只保存 SHA-256 摘要。
- host 斜杠命令在 3.0 起配对设备即可调用（原 `chat.write` + root grant 门槛已取消）；服务端只允许执行当前 DSH command registry 已列出的命令。
- 未分类系统错误统一脱敏，不把绝对路径或底层数据库错误发给外部客户端。未知异常经 `asApiError`（`src/host/errors.ts`）归一为固定文案的 500 `INTERNAL_ERROR`；cloudflared 下载/解包错误在 `src/host/cloudflared.ts` 的 `sanitizeDownloadError` 先过一遍（完整 URL → 仅保留 host、绝对路径 → 仅保留 basename），`router.ts` 的 `TUNNEL_DOWNLOAD_FAILED` 出口再固定兜底文案并附结构化 `errorKey`，两层脱敏（2.5.2 / SEC-H7）。
- cloudflared 二进制的查找范围是**固定三条**（`src/host/cloudflared.ts` 的 `findExistingCloudflared`）：`<dataDir>/cloudflared[.exe]` → DSH 生态缓存 `cloudflared-bin/`（`<dataDir>/../cloudflared-bin` 与 `~/.dsh/cloudflared-bin`，文件名必须匹配 `-<platform>-<arch>[.exe]` 后缀）→ `PATH` 上的 `cloudflared[.exe]`；只认普通文件（`isFile`），不接受目录、不做 `glob`、不从环境变量指到任意路径。**可证伪断言**：这三条任一路径命中时，`ensureCloudflared` **不发起任何网络请求、不查远程哈希**（复用即信任），回归 `tests/cloudflared.spec.ts` › `ensureCloudflared reuse`（三个用例：dataDir 已有 / 生态缓存 / `PATH`）。写清楚收益与代价：能改这三处的人本来就能在当前用户下直接执行任意命令，插件因此不多给一分权限；代价是本地那份二进制不再校验来源，发行方要保证的是「下载来的那份」走 TLS + 可选 `CLOUDFLARED_SHA256`（2.18.0 起的三平台下载）。
- DSH 工作区列表在 3.0 起对每台配对设备返回全部已登记根下的工作区（原 `chat.read` + root grant 门槛已取消）；响应使用 `workspaceId` 与根内相对路径，不返回 DSH 工作区绝对路径。Agent Preset 只暴露选择所需元数据，损坏详情等宿主内部诊断不进入外部响应。
- **会话置顶的授权边界（2026-11-28 起，`session-pin-v1`）**：`session-pin` / `session-unpin` 在调用内核
  `workspace/pinSession` / `workspace/unpinSession` 之前必须先过 `requireSession(principal, sessionId)`
  —— 会话必须在可见集合（已登记根 + 未归档）内（3.0 起不再按设备授权根过滤）。**可证伪断言**：
  ① 传一个不在可见集合里的 `sessionId` 时，应答为 `error` 帧 `SESSION_NOT_FOUND`，且**内核调用次数不增加**
  （不是「内核拒了所以也算安全」——桥自己必须先拒）；
  ② `workspaces` 应答的 `pinnedSessionIds` 只来自注册表/`workspace/follow` baseline，不回显任何请求参数；
  ③ 重复置顶/取消是 no-op，返回完整集合（幂等不改变授权结论）。
  回归钉子：`tests/mobile-ws.spec.ts` › `pins and unpins a visible session over frames, idempotently`
  （越权后 `kernelCalls` 仍为 4）与 `tests/chat-adapter.spec.ts` › `projects only authorized DSH workspaces and selectable Agent presets`
  （`pinSession(principal, 'session-hidden')` 抛 `SESSION_NOT_FOUND` 且内核桩未被调用）。
- **DS Bot 只读访问面的授权边界（2026-12-14 起，`ds-bot-v1`，issue IL2S3S）**：
  `/ws/mobile` 的 `ds-bot-call` / `ds-bot-feed-subscribe` / `ds-bot-feed-unsubscribe` 在 3.0 起对配对设备全权限（原 `chat.read` 门槛已取消），
  且本层只读（端点白名单 `hello` / `state` / `chat` / `room-chat` / `notices` / `avatar`，无写端点）。
  内核远程调用按 owner 身份发出、**不做设备过滤**，因此过滤责任在桥：
  `src/host/ds-bot-filter.ts` 按 `state` 中 `bots` / `rooms` / `agents` 的会话归属用
  `chat.isSessionAuthorized`（`includeHidden: true`，DS Bot 数据面不受普通会话隐藏集合一票否决）与
  DS Bot 工作区授权（`chat.listWorkspaces` 命中 `state.workspaceId`）共同构造可见性，
  再裁剪 state/live/notices 与所有应答数据、推送事件，并剥离敏感键。
  **可证伪断言**：① 旧版「缺 `chat.read` 回 `ds-bot-forbidden` / `FORBIDDEN_SCOPE`」的权限断言在 3.0 已随 scope 体系取消（配对即全权限）；
  ② 传入不在可见集合里的 `botId` / `roomId` / `chat` 会话时，桥回 `ds-bot/not-found`，
  与实体根本不存在**同一应答**（不可靠错误码探测存在性）；
  ③ 返回数据中不可见实体被剔除、敏感键（令牌/密钥/owner 会话等）不出现；
  ④ `ds-bot-feed` 推送的未知事件与不可见归属事件被丢弃，不落客户端；
  ⑤ 参数白名单外字段、超过 16KB 的载荷分别回 `ds-bot/invalid-params` / `ds-bot/payload-too-large`；
  ⑥ 全局库与无 `botId` 的结构不能绕过归属判断：`state.capabilities` 按 `createdBy` 只留可见 Bot 且剥离
  `env`/`headers`/`args`/`url`/`content`/`items`，`work.paused` 必须 `to` 与 `from`（非空时）都在可见集合内，
  `notices` 无归属条目整条丢弃且只输出 `boot`/`seq`/`reset`/`notices`。
  回归钉子：`tests/ds-bot-*.spec.ts`（与本能力位同批新增）。
- **DS Bot 写访问面的授权与幂等边界（2026-12-15 起，`ds-bot-write-v1`，issue IL2S3S）**：
  `/ws/mobile` 的 `ds-bot-write` 在 3.0 起对配对设备全权限（原 `chat.write` scope 门槛已取消）。
  只接受 `src/host/ds-bot-write.ts` 的团队协作写端点白名单，任意未知端点/字段直接拒绝，且必须先过
  `buildDsBotVisibility` + `authorizeDsBotWrite` 才调用内核。原「团队结构端点另需 `allowAllPaths`、
  可由 `dsBotAutoGrantAllRoots` 豁免」的准入差异已随权限体系取消；**实体归属校验仍生效**，隐藏目标照样
  `ds-bot/not-found`。**可证伪断言**（去掉 scope 维度后仍有效）：
  ① 隐藏 bot/room/session/卡片/审批/暂停工作的写请求回 `ds-bot/not-found`（与不存在相同），内核未被调用；
  ② `callId` 缺失/非法回 `ds-bot/invalid-params`，同一设备同端点同 callId 成功结果 24h 幂等回放（且回放仍按**当前**
  可见性重裁，绑定他人 id 不可重放泄漏）；③ 冲突的并发同 callId 只发一次上游（`inflightWrites`）；
  ④ 写后 state-like 响应按写后可见性重裁；上游 `bot/stale` 映射 `ds-bot/conflict`，超时/断开映射
  `ds-bot/outcome-unknown`（不可自动换 callId 重试）；⑤ `send` 只接受纯文本字段，上游 `requestId` 强制等于 `callId`（复用去重）。
  回归钉子：`tests/ws-ds-bot-write.spec.ts`（与本能力位同批新增）。
- **DS Bot 内部会话不进入普通会话面（2026-12-15 起，issue IL2S3S）**：
  `src/host/ds-bot-sessions.ts` 从 DS Bot raw `state` 聚合 Bot / 群聊 / 成员的 sessionId，且只在桥自己
  调用 `dsBot/call state` 时更新；`DshChatAdapter` 的 `listSessions`、`isSessionAuthorized` 与事件授权共用
  同一隐藏集合，因此内部会话不会出现在普通 `sessions` 列表、不会触发普通 `chat.*` 推送，也不会补推为普通
  HITL 卡片（DS Bot 自己的 `state.work` / 写端点才暴露它们）。DS Bot 数据面用 `isSessionAuthorized`
  的 `includeHidden: true` 分支，并把授权边界落到 **DS Bot 工作区**：`state.workspaceId` 命中设备可见
  工作区时，该工作区里属于 DS Bot 的 Bot / 群聊 / 成员会话仍可见。**可证伪断言**：① 隐藏集合内的
  `listSessions` 结果不包含该会话；② 同一会话 `isSessionAuthorized` 返回 false；③ DS Bot 探测失败/
  卸载时索引清空，普通会话恢复可见；④ DS Bot 读写面用 `includeHidden: true` 时，未在内核会话列表里的
  DS Bot 内部会话，仍只在能看见 DS Bot 工作区时放行（`buildDsBotVisibility` 的 `authorizeWorkspace`）。
  回归钉子：`tests/ds-bot-sessions.spec.ts`、`tests/ws-ds-bot.spec.ts`。
- **定时任务帧的授权边界（2026-11-28 起）**：`/ws/mobile` 的十种 `schedule-*` 帧按读写分档 ——
  3.0 起已无 scope 概念，配对设备对读面（catalog/list/history/view）与写面
  （create/edit/update/delete/run/delete-inactive）均为全权限；旧版「缺 scope 回 `FORBIDDEN_SCOPE`、
  单 scope 设备权限分档」的可证伪断言已取消。内核缺服务仍回 `error code:'schedule/unavailable'`
  （带 `requestId`/`requestType`）。回归锚：`tests/ws-schedule-passthrough.spec.ts` 的透传用例。
- **文件写/回收站/工作区/子会话历史帧的授权边界（2026-11-28 起）**：`file-write`/`file-rename` 要
  3.0 起这些 scope 门槛均已取消，配对设备全权限；旧版「缺 scope 回 `FORBIDDEN_SCOPE`」的断言不再适用。
  **仍然有效的可证伪断言**：① 写类四帧（write/rename/delete/restore）只接受根内**相对**路径，绝对路径/盘符/`..` 回
  `PATH_INVALID`，未授权或不存在的 `rootId` 回 `ROOT_NOT_FOUND`，根外绝对路径回
  `PATH_OUTSIDE_ROOTS`，符号链接逃逸回 `LINK_TRAVERSAL_FORBIDDEN`；
  ② `trash-list` 与 `trash-restore` 仍按已登记根校验（3.0 起所有配对设备可见全部已登记根）
  （REST `POST /trash/{id}/restore` 已在 4.5.x 删除，帧路径沿用同一判据）；
  ③ 以上错误帧的 `message` 都不含宿主绝对路径。回归钉子：`tests/ws-file-frames.spec.ts` 的路径校验与符号链接用例。
- WebSocket 使用 Upgrade Authorization 或 `bearer.<token>` 子协议，不接受会进入代理日志的 query token。每条事件重新读取设备状态（3.0 起不再按 root grant / scope 过滤，配对即全权限；设备撤销仍即时生效）。连接级闸口（真值在 `src/host/server.ts`）：默认最多 32 条连接（可配置），**鉴权先于计数**——超额连接在通过鉴权后才于 Upgrade 阶段收到 HTTP 429（`Retry-After: 5`），未鉴权请求不消耗名额；单帧上限 1 MiB，超限 close(1009)；30 秒 ping 心跳，连续 2 个周期缺 pong 即 terminate；每连接发送队列 512 帧，背压溢出时优先丢可重建的 `chat.message.delta` 并补发 `connection.resyncRequired` 通知客户端改走 REST 补历史，状态帧也塞不进时 close(1013,'Backpressure')。
- Provider 列表只返回凭据的 `configured/source/writable` 元数据，绝不读取或回传 API 密钥。3.0 起配对设备对供应商读写全权限（旧版 `settings.read`/`settings.write` 门槛已取消）；密钥只通过 DSH credential service 写入或清除。
- 供应商 `baseURL`（三个写入口：创建、修改、`discover`）必须过地址策略：协议限 `http`/`https`，私网/回环/链路本地/CGNAT **默认拒绝**，且已有凭据的供应商换 host 必须同时给新 key。理由是内核会带着真实凭据去请求这个地址——实测能直接收到 `Bearer sk-…`（2.6.1 / SEC-H11）。放宽只走部署方配置 `allowPrivateProviderHosts`。详见下节「供应商 `baseURL` 的地址策略」。
- 3.0 起已无 scope 概念，配对设备对全部已登记根与能力全权限；旧版「默认五档 scope、刻意不含 `files.delete`/`settings.write`」的约定已作废。
- 通用设置命名空间（3.0 起 REST `GET /settings/namespaces` 已退役，改走 `settings-namespaces` 读帧）的**默认可写范围不变**：只有 `ui-*` 与以 `locale` 结尾的命名空间可写；`llm-*`、`permission`、`agent-default-model`、`subagent-*` 等一律只读。旧版 `settings.read`/`settings.write` 门槛已取消；理由与两道脱敏见下节「通用设置命名空间的写权限（2.6.0 起）」。
- 3.0 起配对设备对待审批查询与决定均为全权限（旧版 `chat.read`/`chat.write` + root grant 门槛已取消）；会话可见性判据仍保留。插件仅在 Host 内保存 DSH `rpcId`，向设备返回独立审批 ID；工具参数按 API Key、token、密码、Bearer 等常见形式脱敏并限长。`danger-full-access` 标记为高风险，Android 必须二次确认且只允许单次授权。
- **审批的降级方向是「拒」不是「准」（2026-11-11 起，#13）**：审批请求现在**进入即委托**给官方 WebUI
  那条远端 answerer（不调 `next()` 在 Cordis waterfall 里等于否决整条链，电脑端就永远收不到这张卡），
  然后与手机端 `Promise.race`，**谁先答谁赢**。三条可证伪的断言：
  ① **挂起超时不自动批准** —— 超时按内核兜底 `'unavailable'` 结算（= 没有审批通道 → 工具被拒），
  **绝不** `'allowed-once`；「没人回答 = 默认批准」等于把安全判据交给一个定时器。
  ② **内核兜底值 `'unavailable'` 不是答复** —— 下游给这个值时必须继续等手机端，
  当成答复等于手机端还没答就被拒掉。
  ③ **落败端的响应一律 `not-pending`**（409 APPROVAL_NOT_PENDING），不得二次结算。
  认下来的代价：两端各一张卡，手机端先赢时电脑端那张卡没有外部撤销通道，要用户点一下才消失。
  回归钉子：`tests/approval-timeout.spec.ts`（超时回落 `'unavailable'` / 下游兜底值不算答复 /
  电脑端先赢后迟到响应 `not-pending`）。
- 诊断面 `host-diagnostics` 帧（4.5.x 起替代已删除的 `GET /api/v1/debug/host-services`）只在已鉴权的 `/ws/mobile` 连接上可达：建连前先过 `principal()`，未带凭据的连接被 `4001 AUTH_REQUIRED` 关闭、一帧报告都发不出（3.0 起无 `settings.read` scope 分档，配对设备即可读；本构建未注入报告时回 `NOT_FOUND` 404）。2.5.2 修复（SEC-H1）：原 REST 端点此前位于 `principal()` 之前、无需任何凭据即可读到宿主注入面与内核原始错误文本，而 openapi 全局 `bearerAuth` 从未给它豁免——属于契约违约。新增的运行期 metrics 字段挂在这份报告上而**不另开路由**（另开一条就再造一个要单独守的鉴权面）。**可证伪断言**：未带凭据的 WS 连接发 `host-diagnostics` 收不到任何报告帧、连接以 4001 `AUTH_REQUIRED` 关闭；鉴权后的配对设备能拿到报告且报告不含宿主绝对路径。回归断言见 `tests/security-h1.spec.ts` 与 `tests/ws-roots-frames.spec.ts`；免设备令牌的端点集合由 `scripts/docs-contract.ts` 在 `docs:check` 中与 openapi 的 `security: []` 集合双向核对，目前恰好只有 `GET /healthz`、`POST /pairings/exchange` 与 `POST /devices/auto-pair`。
- `roots-list` / `root-resolve` → `root-resolved` 帧（4.5.x 起替代已删除的 `GET /api/v1/roots`、`GET /api/v1/roots/resolve`）**绝不回显宿主绝对路径**：`roots-list` 只回 `{id,label,createdAt}`；`root-resolve` 只接受宿主绝对路径（相对路径 `PATH_NOT_ABSOLUTE` 400、越界 `PATH_OUTSIDE_ROOTS` 404），返回只有 `rootId` 与根内相对路径 + 元数据，且复用 `inspectResolvedPath` 的逐段符号链接校验。**可证伪断言**：三帧的应答与错误文本里都不含授权根的绝对路径。回归断言见 `tests/ws-roots-frames.spec.ts`。
- 图片交接的**只读**路由（`GET /plugin/dsh-remote-bridge/raw`）不要求设备令牌 —— 浏览器不会给 `<img>` 加 `Authorization`，这条口子也无法进 REST 前缀（那条前缀上的每个请求都需要令牌或回环管理身份）。它的守门条件是：`Host` 必须回环（DNS 重绑定防护）、**浏览器带 `Sec-Fetch-Site` 时跨站一律 403**（仅 `same-origin` 与 `none` 放行）、同源 `/plugin/` 前缀页面的 `Referer` 放行、文件名必须匹配 `^[0-9a-f]{64}\.(png|jpe?g|webp|gif|heic|heif|bmp|avif)$`、**目录永远由宿主按会话推出**（客户端只递会话与裸文件名，递不进目录或绝对路径）、扩展名声明必须与魔术字节一致、体积上限 32 MiB。取不到一律 404 且不区分「会话不存在」与「文件不存在」。**刻意的口子（SEC-H8，与代码对齐）**：无 `Sec-Fetch-Site` 且无 `Origin` 的调用方不是浏览器页面（`curl`、脚本、测试），此时回环可达性本身就是访问模型（与本地 GUI 其余部分一致），直接放行——浏览器一定发这两个头之一，所以这条口子对网页攻击不成立。判定真值在 `image-handoff.ts` 的 `sameOrigin()`。把 GUI 绑到非回环网卡时必须同步放宽 `image-handoff.ts` 的 `loopbackHost`。
- 识图路径（交接目录名）只接受**单段**目录名：空值、超长、`/`、`\`、NUL、`.`、`..` 一律拒绝（`400 IMAGE_SUBDIR_INVALID`）。因此它无法把图片落点带出会话工作目录。

## 通用设置命名空间的写权限（2.6.0 起）

DSH 的设置是一份**按插件命名空间划分**的文档。桥把它整份暴露给手机端是必要的
（否则每装一个插件都要为它加一个专用接口），但**能读**不等于**能写**：

| 命名空间 | 默认 | 为什么 |
|---|---|---|
| `ui-*`（如 `ui-chat`、`ui-theme`） | 可写 | 改的是界面偏好（`transcriptView`、`fontSize`），最坏结果是界面难看 |
| 以 `locale` 结尾 | 可写 | 语言/区域偏好，可随时改回 |
| `llm-*`（供应商、模型、Base URL） | **只读** | 手机能改 Base URL = 把模型请求引到攻击者的端点；令牌泄露后这是最直接的数据外泄路径。**注意**：供应商还有一条专用路由，不经过本策略 —— 它的守门是下节的地址策略 |
| `permission`（审批档位/策略） | **只读** | 手机能改权限 = 把审批闸门拆掉，之后所有危险工具调用都无人拦截 |
| `agent-default-model` / `subagent-*` | **只读** | 同样是把「用哪个大脑、放多少自主权」交给远端 |

一句话：**让手机改模型和权限，等于把遥控器连同保险柜钥匙一起交出去。** 这些设置
仍然可以读（客户端要显示当前值），只在写入侧拒绝。

放宽只能由部署方在插件配置里显式做：`settingsWriteNamespaces` 接受精确 ns 或
`前缀*`，默认空数组。它是**唯一的**放宽入口，不经客户端、不进 REST 请求体。

可证伪的判据与回归断言：

- `GET` 对每个不可写 ns 返回 `writable: false` 与 `reason`；`reason` 只有
  `HOST_READONLY`（整份宿主文档只读）与 `HIGH_RISK_NAMESPACE`（策略拒绝）两值。
- `PATCH` 不在策略内的 ns 返回 403 `SETTINGS_NAMESPACE_READONLY`，**且一次内核
  `settings.mutate` 都不会发生**（否则「先写后拒」等于已经改坏）；由
  `tests/settings-namespaces.spec.ts` 的「拒绝非允许命名空间」用例盯着。
- 密钥有两道脱敏：内核以 `redactSecrets` 报告 `value`/`user`；桥再按内核给出的
  `secrets[].path` **与**键名正则 `apiKey|secret|token|password|credential|apiKeyEnv`
  把字符串值替换成 `***`（`apiKeyEnv` 是变量名不是密钥，但它暴露供应商配置）。
- 3.0 起审计已取消，旧版「成功写入记一条 `settings.namespace.mutate`，`details` 只含 `ns`/`fields`/`credentialChanged`、绝不记录值」的约束不再产生记录；两道脱敏仍然有效。

### 供应商 `baseURL` 的地址策略（2.6.1 起，SEC-H11）

上表的 `llm-*` 只读挡的是**命名空间那条路**。供应商还有一条专用路由
（`POST /settings/providers`、`PATCH /settings/providers/{id}`、
`POST /settings/providers/{id}/discover`），它写的是同一批字段，却**不经过**
`isSettingsNamespaceWriteAllowed` —— 也就是说，只要设备拿到 `settings.write`，
上面那句「手机不能改 Base URL」就形同虚设。这是 2.6.0 及之前版本的真实状态。

更严重的是，`discover` 会把 `baseURL` 交给内核去发 `GET {baseURL}/models`，而内核
**带着该供应商已配置的真实 API key**。实测（2.6.0）：把 `baseURL` 指向自己的服务器，
就能在服务端日志里收到 `authorization: Bearer sk-…`。所以这条不只是 SSRF，是
**凭据外泄**。`PATCH` 改 `baseURL` 的持久化变体更彻底：配置真的被改掉，此后每次
聊天都把 key 打到新地址，而审计只记 `providerId` 不记地址，事后无法追溯。

三道闸门（策略本体在 `src/host/provider-url-policy.ts`，接线在
`src/host/settings-adapter.ts`）：

| # | 判据 | 拒绝码 | 为什么 |
|---|---|---|---|
| 1 | 必须是绝对 URL，协议限 `http`/`https` | `400 PROVIDER_BASE_URL_INVALID` | 挡 `file:`、`gopher:`、`data:` 这类由 URL 解析器自己发起的协议 |
| 2 | 私网 / 回环 / 链路本地 / CGNAT 默认拒绝 | `403 PROVIDER_BASE_URL_FORBIDDEN` | 挡 SSRF：内网探测与云元数据 `169.254.169.254` |
| 3 | 已有凭据的供应商换 host 时必须同时提供新 `apiKey` | `403 PROVIDER_BASE_URL_REPOINT_FORBIDDEN` | 挡「换成攻击者的**公网**域名」——闸门 2 对公网地址无能为力 |

三条都在 `createProvider`、`updateProvider`、`discover` **三个入口**生效，缺一即留后门
（`tests/settings-adapter.spec.ts` 每个入口都有拒绝用例）。闸门 3 只在 `baseURL` 的
host 真的变了、且该供应商**确实存有凭据**（`credentials.describe` 报
`configured: true`）时才查 —— 所以改模型列表、改显示名、同 host 内改 path 都是零额外
开销的日常操作，不会被误伤。

**放行自建 LLM**：默认拒绝会打死本机 ollama / LM Studio。部署方用插件配置
`allowPrivateProviderHosts` 显式放行，接受两种粒度：

```yaml
allowPrivateProviderHosts:
  - 127.0.0.1:11434     # 推荐：只放行这一个端口
  - 192.168.1.5         # 裸 host：放行该主机任意端口
```

**不支持 CIDR** —— 只接受精确 `host` 或 `host:port`。带端口的条目按 `host:port` 精确
比对，裸 host 条目匹配该主机任意端口。**推荐永远带端口**：放行 `192.168.1.5` 等于放行
它上面所有服务，而 ollama 只在 11434。这是部署方的显式决定，不进 REST 请求体、不经客户端。

**刻意不做 DNS 解析**：校验时解析一次、内核发请求时再解析一次，两次之间可以变
（TOCTOU），而且会给出一层「已经校验过」的错觉。所以攻击面被收窄到「攻击者必须
控制一个公网域名」，而不是「攻击者必须控制 DNS」。

**审计（2.x 历史）**：旧版三个写入口的审计都带 `baseURLHost`（`host[:port]`，**不记完整 URL** ——
path/query 可能带凭据）；3.0 起审计已取消，这条追溯手段不再存在，地址策略本身仍生效。

**回归断言**：`tests/provider-url-policy.spec.ts`（29 例：协议白名单、12 种私网形态、
白名单粒度、`::ffff:` 十六进制映射绕过）与 `tests/settings-adapter.spec.ts` 的
「credential repoint guard」6 例。其中 `::ffff:127.0.0.1` 一例是实施时发现的真绕过：
`new URL()` 会把 IPv4 映射地址归一化成 `[::ffff:7f00:1]`，只匹配点分十进制等于完全没挡。

### 配对的默认权限（2.6.1 起，3.0 已取消）

3.0 起设备权限体系（scope / rootIds）已取消，配对即全权限。本节原有的「默认五档 scope、
刻意不含 `files.delete`/`settings.write`、三条配对路径共用 `DEFAULT_DEVICE_SCOPES`」是 2.x 历史约定。

### 配对码的熵与形状（issue #3 起）

码从「10 位十六进制」改成「10 位纯数字」（`48291-30675`）。这是**有意的熵降级**，
只在限流与有效期叠加下成立，三件事必须一起看：

| 约束 | 值 | 实现在哪 |
| --- | --- | --- |
| 码空间 | 10^10（约 2^33.2） | `src/host/db/pairings.ts` 的 `createPairingCode` |
| 有效期 | 10 分钟，一次有效 | `createPairing` 的 `ttlMs` 默认值 + `used_at` |
| 兑换限流 | 每对端 10 次 / 10 分钟 | `AuthService.pairingAttemptsByPeer`（`local` / `tunnelled` 两桶） |

隧道侧所有公网请求都经过 cloudflared，`remoteAddress` 恒为 `127.0.0.1`，因此**公网整体
只有一个桶**：10 次 / 10 分钟。按上限估，一天 1440 次 × 10 分钟窗口，命中概率
`1440 / 10^10` ≈ 1.4×10^-7，且还得正好落在这个码尚未被真主人兑换的那 10 分钟里。

**为什么不再加长**：码是给人念的。位数一多，用户就回到「对着屏幕抄」的状态，而 `0/O`、
`1/I` 这类形近字符正是原先十六进制码最容易出错的地方。若将来放宽限流（例如给每台设备
独立桶或提高阈值），**必须同步把位数加回来** —— 这两者是同一条安全断言的两半。

**空根配对（issue #8 起）**：库里一条授权根都没有时，`/remote` **照发码**（空根不再拦路），
但设备连上来**看不到任何文件**，直到有人在设置面板里加了根目录。可证伪断言：空根时
`RemoteCommandResult.rootCount === 0`、回执里带 `NO_ROOT_HINT`；有根时 `ensureWorkspaceRoot()` 一次都不调用（不重复 stat）。
（3.0 起 `rootIds` 授权概念已取消，空根的含义是「没有已登记根」。）
新增权限面为零：能加根的人本来就有管理面。

**回归断言**：`tests/database-auth.spec.ts`（10 位数字形状、前导零不丢 ⇒ 空间真的是 10^10）、
`tests/tunnel-create-config.spec.ts`（`/manage/pairings` 回码 + 地址，未知范围 400）、
`tests/http-api.spec.ts`（兑换路径 + operation 带 `pairingUrls`）、
`tests/remote-command.spec.ts`（空根照发码 + 补登记一次 + 已有根不重复登记）。

## 管理面的信任边界（2.5.1 起）

管理面 `/manage/**` 与「回环管理员」身份（`X-Dsh-Workspace-Admin: 1`）的判据是**四层**，
任意一层不成立就拒绝。实现在 `src/host/auth.ts` 的 `adminRefusal`，两个入口共用。

| # | 判据 | 拒绝时的错误码 | 为什么 |
|---|---|---|---|
| 0 | 我们自管的隧道**没有**在运行（三条 provider 的 `tunnelActive` 全为 `false`） | `TUNNEL_MODE_ADMIN_DISABLED` | 唯一与请求头无关的判据：隧道是我们自己拉的进程，状态握在手里，伪造不了 |
| 1 | 请求不带任何转发头（`Forwarded` / `X-Forwarded-For` / `X-Forwarded-Host` / `X-Forwarded-Proto` / `X-Real-IP`） | `ADMIN_PROXY_FORWARDED` | 本机浏览器与 `curl 127.0.0.1` 都不会发这些头；发了就说明前面有一层不认识的反代 |
| 2 | `Host` 是回环（`127.0.0.1` / `localhost` / `[::1]`，缺失也拒） | `ADMIN_HOST_NOT_LOOPBACK` | 公网域名与 **DNS 重绑定**都只能靠 Host 露馅 |
| 3 | socket 来源是回环，且 `Origin` 存在时必须是回环 | `ADMIN_LOOPBACK_REQUIRED` | 修复前就有的那条，保留作兜底 |

四条错误码是**分别可证伪**的对外契约：客户端按码给不同提示，不要把它们糊成一个码。
`ADMIN_LOOPBACK_REQUIRED` 是 2.5.0 就存在的码，安卓端只消费它的文案，因此升级不受影响。

### `Origin` 缺失仍然放行（刻意的取舍）

`isLoopbackOrigin(undefined) === true` 这一行**保留**。修复前它是漏洞的地基
（「不带 Origin = 可信」直接换来管理员身份），修复后它不再有决定权：真正确立信任的是
判据 0/1/2。保留它是为了不切断 `curl` 与本机脚本调试 —— 而那些进程本来就能直接读这些文件。
**不要把它「顺手改严」**：改了只会打死本机调试，挡不住任何一条隧道攻击（隧道流量先撞判据 0）。

### 隧道模式下的规则

- 隧道运行时 `/manage/**` 一律 403（判据 0），管理操作只能在本机 WebUI 做。
- **例外（用户 2026-12-18 口径：会合设置 + 三条隧道设置在任意开启组合下都可操作）**：
  `GET /manage/cloudflare/status`、`/activity`、`POST /manage/cloudflare/stop`；
  `/manage/iroh/{status,stop,start,settings}`；`/manage/devbridge/{status,stop,start,settings}`；
  以及会合卡片下全部 `/manage/rendezvous/*`
  （status/oauth-app/login/token/enable/code/publish/logout/oauth/start/oauth/callback）。
  三条入口并列的理由同 2026-12-15 iroh 那次：cloudflared 在跑时本机面板必须仍能启动/配置
  另两条，否则「会合能并存、面板启不来」。**面板侧不得用 `managementLocked` 或自身
  `running` 把这些控件灰掉**（`tests/tunnel-settings-always-actionable.spec.ts` 机检）；
  iroh 保存时若服务在跑且仍启用，服务端自动用新配置重启 serve，保证「点了就生效」。
  豁免的仍只是判据 0：判据 1/2/3 对这些端点照旧，真实隧道/反代来源照样 403；
  `config/text` 绝不进豁免集。状态端点让面板读到「隧道开着」的信号并给出人话提示。
- `stop` 是 v2.5.2 加入的停机出口；2026-12-14 起会合卡片整卡也豁免判据 0（用户要求隧道开启后
  卡片内容仍可操作）。起因是真机回归：隧道一开连停机端点
  也 403，本机面板没有任何体面出口（只能杀进程），同时 status 403 导致根列表刷空、主按钮
  永久禁用——「开了就关不掉、按钮全灰」。它不构成提权：①唯一效果是把管理面**重新锁回**
  判据 0（一个让系统更安全、且让隧道自身下线的动作，对隧道外攻击者毫无收益）；
  ②判据 1 仍然生效，真实隧道来源必带 `cf-*` 边缘头，打 stop 照样 403；
   ③`config/text`（能签发令牌）绝不豁免。
 - **`create` 自 2026-12-18（issue IL46RQ）起也只豁免判据 0**：三条隧道由用户指定，
   iroh/DevBridge 在跑不应挡住本机再开一条 Cloudflare。本机管理面请求在 `tunnelActive=true`
   时对 `/manage/cloudflare/create` 返回 201；判据 1/2/3 照旧，带 `cf-connecting-ip`/`cf-ray`
   的隧道来源对 create 仍 403 `ADMIN_PROXY_FORWARDED`。可证伪断言：
   `tests/tunnel-create-config.spec.ts` 的「隧道已在运行时：本机可再开 Cloudflare（判据0 已豁免），
   但隧道来源仍被判据1 挡 403」一条同时钉死两面。UI 侧 Cloudflare 勾选框不再被
   `roots.length===0` 锁死（判据 0 下 `/manage/status` 403 会让 roots 刷空），由
   `tests/tunnel-settings-always-actionable.spec.ts` 机检。

### DevBridge 的安全边界（第三个 provider，2026-12-17 实测后确立）

- **判据 0 覆盖三条隧道**：`src/index.ts` 的探针是
  `() => tunnels.tunnelActive || iroh.tunnelActive || devbridge.tunnelActive`，
  任一隧道在跑主端口管理面即关门。可证伪断言：只启动 DevBridge 时
  `adminRefusal(req, { tunnelActive: devbridge.tunnelActive }).code === 'TUNNEL_MODE_ADMIN_DISABLED'`
  （`tests/devbridge.spec.ts` 的 "start 拿到隧道 ID 与带 ANSI 的 URL，stop 后判据 0 的输入归零" 认领）。
- **拓扑隔离**：DevBridge 的 `host` 只指向 `src/host/tunnel-listener.ts` 的隧道专用端口，
  不碰主端口；隧道端口上不存在 `/manage/**`，这是与请求头无关的结构性保证。可证伪断言：
  `tests/admin-loopback-escalation.spec.ts` 的
  "has no management route at all on the tunnel port (端口分离，issue #26 阶段 0.2)"。
- **特征头不可用**：实测 DevBridge 网关把 `Host` 改写成 `127.0.0.1:<port>`，且**不注入**
  `X-Forwarded-*` / `cf-*` 请求头（它只在**响应**里给 `x-served-by` 等头），
  所以判据 1 对它无效。不要把 DevBridge 头加进 `FORWARDING_HEADERS` 冒充防线。
- **凭据边界（2026-12-18 用户口径调整）**：API Key 由用户在面板填一次，落
  `<dataDir>/devbridge-tunnel.json`（0600，仅本机可读）。`publicState` 只回
  `apiKeyConfigured` 与脱敏串 `apiKeyMasked`，完整 Key 不进状态帧、日志、审计或会合载荷。
  `start()` 检测未登录时用保存的 Key 自动 `auth login --api-key`，并每次复用隧道前
  `update -e` 续满有效期（默认 720 小时，公网域名过期即失效）。execFile 参数会在本机进程表里
  短暂可见，这是 CLI 接口的限制；Key 本身不落任何日志或普通数据库设置。
  可证伪断言：`tests/devbridge.spec.ts` 的「公开状态不泄露完整 Key，只出配置状态与脱敏串」与
  「未登录时用保存的 Key 自动 login，并每次把隧道有效期续满」。
- 豁免**只针对判据 0**。判据 1/2/3 对全部豁免端点照旧生效，所以隧道来源的请求连状态端点
  也是 403 —— 它读不到隧道地址（Quick Tunnel 地址本身就是一次对外入口），
  也读不到任何其他东西。「远程能读到 running 但读不到 url」被明确**否决**了：
  那需要为状态端点在判据 1 上再开一个口子，而那正是这次修复要消灭的东西。
  见 `tests/admin-loopback-escalation.spec.ts` 的
  “still refuses a real tunnel caller on the exempt status endpoints” 与
  “lets the LOCAL panel STOP the tunnel … but still blocks edge callers”。
  2026-12-14 新增回归用例
  “lets the LOCAL panel operate the whole rendezvous card while a tunnel is active”：
  在 `tunnelActive=true` 时本机面板对会合卡片全部端点不返回 `TUNNEL_MODE_ADMIN_DISABLED`，
  带 `cf-connecting-ip` 的边缘调用仍 403，`config/text` 仍 403。
  2026-12-15 新增回归用例
  “lets the LOCAL panel start/configure iroh while another tunnel is active”：iroh 的
  `status/stop/start/settings` 四条在 `tunnelActive=true` 时本机面板均越过判据 0，
  带 `cf-connecting-ip` 的边缘调用对 `start/settings` 仍 403，`config/text` 仍 403。
- 判据 1 里的 **Cloudflare 边缘头**（`Cf-Connecting-IP` / `Cf-Ray` / `Cf-IpCountry` /
  `Cf-Visitor`）是必要的：**cloudflared 的 `httpHostHeader` 默认为空，会把 `Host`
  改写成源站地址**，真实隧道下判据 2 挡不住它。实测确认（
  `.local-backup/security-audit/verify-fix-tunnel-admin.mjs`：只改 Host 能拿到 200，
  加上边缘头才被挡住）。
- 隧道只用于 `/api/v1` 数据面；管理面永不暴露。隧道地址是**公开可猜的**（会出现在日志与
  配置文本里），必须与「管理面不可达」配合，不能只靠地址保密。
- **issue #26 阶段 0.2 起这条从「规则」变成「拓扑」**：cloudflared 只转到隧道专用数据端口，
  管理面在主端口，两者不在同一个监听上。见下节 §隧道数据面的端口分离。

<a id="im-command-trust-boundary"></a>

### 开隧道 / 开远程访问：命令与工具的信任边界（2.5.2 起；2.25.0 起命令并进 `/remote`）

两条能力各有一个宿主命令和一个工具，两两共用同一份执行体：

| 能力 | 宿主命令 | 工具 | 共用实现 |
| --- | --- | --- | --- |
| 开远程访问（本机监听 + 配对码） | `/remote [lan\|wan\|all]`、`/remote off` | `open_remote_access` | `ApiRouter.openRemoteForCommand()` → `remote.enable()` / `createPairing()` |
| 开 Cloudflare 隧道（回短码） | `/remote tunnel [lan\|wan\|tun\|all]` | `open_tunnel_config` | `ApiRouter.openTunnelForCommand(scope)` → `createTunnel()` |

> 2026-12-10 起不再注册独立的 `/tunnel` 命令：它并进 `/remote` 的 `tunnel` 后缀（v2.25.0），
> 命令面不增宽。本节讲的是这两条能力与它们的判据，与命令叫什么无关。

它们让用户把隧道 / 远程访问拉起来并取回一行 `<url1>,<url2>,…#<pairingCode>` 短码
（2.17.0 起不再回 `DSH1:` 长文本，issue #28）。存在的理由是它绕开了本插件的整个入站面：
IM 机器人是**本机主动连出去**的长连接，所以「没有隧道 / 没开远程」时这条路照样通。

两个入口都要有，是因为 `@xmanrui/dsh-im` 5.4.0 的斜杠命令表是**封闭的**（内置 31 条 +
`/compact` `/clear` `/permission` 三条固定委派，没有通用派发，也从不调用 `commands.list`）：
IM 里发 `/remote` 只会当成普通消息交给智能体。所以命令服务于「能发命令的客户端」，
工具服务于「只会说话的 IM 窗口」。

它对管理面判据 **没有任何豁免**，也不新增任何 REST 端点：

- 命令在插件进程内直接调用 `ApiRouter.openTunnelForCommand(scope)` /
  `openRemoteForCommand(scope)`，走的是与 `POST /manage/cloudflare/create`、
  `remote.enable()` **同一套**实现（审计标签为 `im-command`，便于和本机管理面的
  `loopback-admin` 分开查）。因此它不需要、也不应该给 `/manage` 开口子。
- 隧道**已在运行时**复用当前地址出短码，不再 `startQuick` —— 这一条同样不是提权：
  它签发的新设备令牌与面板上点一次「生成配置文本」完全等价（一样的 scope、一样要落审计）。
- **能力边界**：只开不停、只收一个地址范围参数（`lan` / `wan` / `tun` / `all`，issue #2）、不读文件。
  范围参数**只裁剪候选地址**，不构成第二入口：`stop` / `open` 这类动词一律仍是用法错误
  （关远程访问用 `/remote off`；停隧道回 WebUI）。`lan` / `wan` 分支连 cloudflared 都不启动
  （审计记 `cloudflare.pairing`），因此它们**不新增任何入站面**——签出的配对码与面板
  「生成配对码」同 scope、同审计口径。

> ⚠️ **本命令的身份校验不在本仓**。它依赖 `@xmanrui/dsh-im` 的访问策略
> （`canExecuteCommands` / `defaultCanExecuteCommands` + allowlist）：非白名单发送者的消息
> 在 IM 插件里就被拒，根本到不了命令处理函数。因此**部署前提**是机器人保持 allowlist 模式，
> 且白名单只包含自己。若把机器人设为「允许所有用户执行命令」，本命令就是一个公开的开机按钮 ——
> 这一点写进 README「在聊天窗口里开远程访问与隧道」一节的告警框。

### `/remote` 与 dsh-Go 面板：两条入口、同一份写实现（issue #4 起，#7 修正）

不开 WebUI 也能开远程访问、取配对码，于是有两个新入口要考虑：宿主命令 `/remote`（+ 工具
`open_remote_access`）与 dsh-Go 原生面板上的「开启并取码」按钮。两者的信任成色**不一样**，所以处理方式也不一样：

- **命令/工具**跑在用户自己的会话里：能发一句话的人，本来就能让智能体在这台机器上执行命令，
  因此 `/remote` 没有比「对智能体说：把远程打开」多给任何东西。它不新增 REST 端点，
  复用 `ApiRouter.openRemoteForCommand()` → `remote.enable()` / `createPairing()`，与面板上点一次
  「开启 + 生成配对码」同一套实现、同一套审计（`listener.enable` / `remote.pairing`，标签 `im-command`）。
  能力边界：只开不停到 `off` 为止、只收 `lan`/`wan`/`all`、**不启动 cloudflared**、不读文件；`tun` 明确拒绝并指路 `/remote tunnel`。
- **dsh-Go 面板**（issue #7 起可以写，但只走上面那条实现）：2.18.0 时的判断是「native 路由没有
  回环判据，面板一律不写」。核对 `dsh-go-bridge` 源码后这条不成立 —— 桥接的 native 路由在进
  handler 前过的是 `Connection` 守卫（`lib/index.js` 头注释：与 `/api` 同一套 Host/Origin 栅栏 +
  浏览器 cookie），**能加载这一屏的客户端，本来就能在这个内核里发命令**，面板写操作不是新增的门。
  因此面板的「开启并取码」调 `openRemoteForCommand(options, 'all', 'dsh-go-panel')`：权限固定
  根目录用内置根（3.0 起 scope 与审计已取消，不再固定 scope / 带审计标签）；**破坏性写一概不放**
  （关闭远程、撤销设备仍只留 WebUI 与 `/remote off`）。从对话里打开时按钮仍交回会话
  （`command` 效果），两种入口落在同一份实现上。

**可证伪断言**（任一条不成立就是回归）：

1. `tests/dsh-go-panel.spec.ts` › `enable 在对话里打开时只把「执行 /remote」交回会话，面板自己不改状态`：
   有 `sessionId` 时返回值**恰好**是 `[{type:'command', name:'remote', args:'all'}]`，且 `openRemote` 一次都没被调用。
2. `AccessSource` 里**没有** `enable`/`disable`/`createPairing` 这类原始写接口，只有 `openRemote(scope)`
   这一个已经定死权限与根目录的入口 —— 面板拿不到「关掉远程」「撤销设备」的句柄。
3. `tests/dsh-go-panel.spec.ts` › `开得慢就先把「正在开」回给 App，别撞 3 秒预算（issue #7）`：
   handler 不会因为等监听起来而超过桥接的 3 秒预算（`lib/native/limits.js`）。
4. `tests/remote-command.spec.ts` › `via 参数进审计`：面板发起的动作在审计里带 `via: 'dsh-go-panel'`。
5. `tests/remote-command.spec.ts`：没有授权根目录时 `/remote` **报错且不碰监听**（`enable` 未被调用）。

### 信任边界的两个前提（2.5.1）

管理面的安全性建立在**两个**前提之上，缺一个都不成立：

1. **拓扑不可达**：监听口（默认 `3090`）没有暴露给任何能把请求转进本机回环的第三方；
2. **来源判据**：四层判据把关本机来源。

**只要有第三方反代 / SSH 端口转发 / 他人的 frp 把请求转进回环，前提 1 就破了，
而前提 2 在这条路径上原理上不可能成立**（理由见下节）。所以：

- **不要在 listener 前挂任意反代 / SSH 转发来访问管理面**。
- 要远程连，用**本插件自己的 Cloudflare 隧道**：它受判据 0 管辖（进程状态在我们手里），
  且隧道只应服务于数据面 `/api/v1`。
- 已经挂过第三方转发的：检查 `/manage/audit`（`root.add` / `pairing.create` / `config.text`）、
  `/manage/roots`（陌生目录）、`/manage/devices`（多余设备，有则撤销）。

### 残余风险（如实记录，不要因为「已经修了」就跳过）

**准确表述：本插件自带的隧道已堵死；外部反代 / SSH 转发在特定配置下仍可提权。**
以下都不是「已经修好了不用管」，而是**在「认来源」框架内原理上无法修掉**的部分。

1. **外部反代 / SSH 端口转发可绕过全部四层判据（已实测 201）。**
   可复现条件：`tunnelActive === false`（插件不知道它在跑）+ 客户端自控 `Host`
（填 `127.0.0.1:PORT`）+ 不带 `Origin` + 不带任何转发头。逐条原因：
   - 判据 0 只反映**本插件自己 `spawn` 的 cloudflared 进程**，对 SSH `-L`、别人的 frp、
     剥了头的 Caddy 一无所知；
   - 判据 1：SSH 转发的是**裸 TCP**，不会加任何 `X-Forwarded-*`；反代也可以配置成不加；
   - 判据 2：`Host` 是**客户端自己填的**，攻击者填回环地址即可通过
     （真实 cloudflared 会改写 Host，SSH 转发不会）；
   - 判据 3：`Origin` 缺失仍放行（为保住 `curl`，刻意的）。

   实测（`.local-backup/security-audit/probe-external-proxy-residual.mjs`）：
   `POST /manage/pairings` → **201**，兑换后设备数 0 → 1。
   对照：同一请求在 `tunnelActive=true` 时 → **403 `TUNNEL_MODE_ADMIN_DISABLED`**。

   **限制这条洞**：不要给监听口挂第三方转发；本插件自带隧道的场景由判据 0 兜住。

2. **判据 1/2/3 全都可以被伪造，只有判据 0 是硬防线。**
   让反代把 `Host` 改写成 `127.0.0.1`、自己设一个回环 `Origin` 就能拿到 200。
   → **判据 0 必须永远保留**：一旦有人删掉「隧道运行时禁用管理面」，管理面立刻回到
   2.5.0 的敞口状态。真实 cloudflared 场景是被判据 0 + 判据 1 的 `Cf-*` 双重覆盖的。

3. **「认来源」的原理性极限**。
   「本机进程能做的事，SSH 转发进来的攻击者也能做」—— 两者在 socket 层面无法区分。
   所以**任何基于请求头 / Host / Origin / socket 的加固在这条路径上都是无效的**
   （包括「缺失 Origin 时额外要求一个标记头」这类想法：头本身就能伪造）。
   已在报告里明确否决了这种「看起来很美但无效」的加固。
   **根治只有两条**：① 管理面改「**认凭据**」（独立管理令牌）；
   ② **端口分离**（管理面只绑独立回环端口，拓扑上让隧道打不到）。
   **②已在 issue #26 阶段 0.2 落地**（见下节）；①仍未做，记为后续项，
   见 `CHANGELOG-DEV.md` 的「未做的事」与实施记录 §7。

### 隧道数据面的端口分离（issue #26 阶段 0.2 起）

以上残余风险的 ①② 是「认来源」框架唯一可能的出路。②已落地：桥另起一个只绑
`127.0.0.1`、端口由系统分配的**隧道专用监听**（`src/host/tunnel-listener.ts`），
cloudflared 只转到它，主监听端口（默认 `3090`）不再被隧道触及。

**可证伪断言（有测试认领，改这里必须同时改测试）**：

1. **隧道端口上不存在管理面**：`/manage`、`/manage/status`、`/manage/roots`、
   `/manage/audit`、`/manage/config/text`、`/manage/pairings`、
   `/manage/cloudflare/status` 经隧道端口一律 `404 ROUTE_NOT_FOUND`
   —— **即便**请求伪造了 `X-Dsh-Workspace-Admin: 1`、`Host: 127.0.0.1`、回环 `Origin`
   且不带任何转发头。这不是「判据挡住了」，而是**那条路由在这个端口上不存在**。
   → `tests/admin-loopback-escalation.spec.ts`
   "has no management route at all on the tunnel port (端口分离，issue #26 阶段 0.2)"
2. **隧道端口不产生回环管理员身份**：经隧道端口带 `X-Dsh-Workspace-Admin: 1` 访问
   `/api/v1/image-handoff` ⇒ `401 AUTH_REQUIRED`（头在进入路由分派前就被剥掉）。
   → 同文件同用例的后半段。
3. **数据面照旧可用**：隧道端口上 `/api/v1/healthz` ⇒ `200`；`/api/v1/image-handoff` 无令牌 ⇒ `401`；
   带有效设备令牌访问 `roots/{rootId}/entries` ⇒ `200`；`/ws/mobile` 能用设备令牌完成握手并收到 `hello`
   （复用主端口同一个 handler 实例，鉴权口径完全一致）。
   → 同文件 "keeps the data plane working on the tunnel port (issue #26 阶段 0.2)"
4. **隧道端口不放行别的 upgrade**：除 `/ws/mobile` 以外的 upgrade 直接销毁连接
   （`/api/v1/events` 也不通 —— 它是桥自己的广播通道，只走主端口）。
5. **端口由代码定死**：`cloudflared` 的 `--url` 取自 `status().tunnelPort`，
   调用方不能指定；端口号 <= 0 时 `create` 返回 `503 TUNNEL_PORT_UNAVAILABLE`，
   绝不回落到主端口。

**这为什么比「加判据」强**：残余风险第 1 条里，攻击者靠「自控 `Host` + 无 `Origin` +
无转发头 + 插件不知道外部转发在跑」拿 201。端口分离把攻击面从「有没有识别出代理」
换成「那个端口上有没有这条路由」—— 后者不依赖任何可伪造的请求属性，也没有
「插件不知道」的盲区。**但前提 1 仍然要守**：别给主监听端口挂第三方反代 / SSH 转发，
否则管理面还是在公网上。

**未覆盖的部分（如实记录）**：手机端要用隧道，就仍需要 `/api/v1/**` 跟着隧道出去，
所以数据面本身（设备令牌 + 限流，3.0 起 scope/root 授权已取消）仍是隧道暴露面。端口分离只解决
**管理面**，不解决「数据面被公网可达」。

### 桌面端为什么不受影响

桌面端面板（`src/client/api.ts`）通过 `/dsh-workspace-api/manage` + `X-Dsh-Workspace-Admin: 1`
访问管理面，它跑在只绑 `127.0.0.1` 的 DSH WebUI 里 —— 浏览器发出的 Origin 与 Host
**必然都是回环**，且不带任何转发头，于是判据 0/1/2/3 全过，照常放行。
`tests/admin-loopback-escalation.spec.ts` 有一条「桌面端仍然放行」的专门断言钉住这条红线。
安卓端 dsh-companion **完全不调用 `/manage`**（全仓 grep 证实，只消费
`ADMIN_LOOPBACK_REQUIRED` 这个错误码文案），所以无需任何改动。

## HTTP 与 HTTPS

HTTP 是受支持的连接方式，不会被强制跳转或拒绝。但 Bearer token、聊天和文件内容都可能被同网段监听者读取或修改。公网、不可信 Wi-Fi 和共享局域网应在 listener 前使用 Caddy/Nginx HTTPS 或 VPN。

> **这条建议在 2.5.1 之前是反向的，别再照抄旧版本**：旧版这里写的是「…或**可信隧道**」。
> 但隧道恰恰是管理面越权的放大器 —— 任何把外部请求转到本机回环的拓扑（cloudflared、
> ngrok、frp、Caddy/Nginx `proxy_pass 127.0.0.1`、SSH 端口转发、Tailscale Serve）都会让
> `socket.remoteAddress` 恒为 `127.0.0.1`，而修复前的管理面就只看这一条。照旧版建议开隧道
> 等于把管理面无凭据敞到公网（v2.5.0 实测 200/201）。隧道仍可用于**数据面**，
> 但只在 2.5.1 及之后、并且遵守下一节的规则。

## 入站 wire JSON 纪律（issue #IKXGYR，2026-11-23 起）

`/ws/mobile` 入站帧与 `/api/v1` REST body 的 JSON 解析走同一条严格路径
（`src/host/wire-json.ts` 的 `parseWireJson`）：对象内**重复键一律拒绝**——包括
JSON 转义后同名（`{"a":1,"\u0061":2}`）——REST 侧还要求 body 是**严格 UTF-8**
（fatal 解码，坏字节不再静默替换成 U+FFFD）。为什么是安全性质而不只是「洁癖」：
重复键在不同语言的 JSON 解码器里行为各不相同（取末值 / 报错 / 合并），同一份载荷
在服务端与客户端可能解析成**不同对象**，鉴权与业务判据读到的字段就可能不一致；
把它在边界上钉死，才谈得上「两端看到同一个请求」。

**可证伪断言（有测试认领，改这里必须同时改测试）**：

1. **重复键帧被拒且不断链**：`/ws/mobile` 上发送含重复键（直名或转义同名）的帧
   ⇒ 收到 `error` 帧 `INVALID_FRAME`，同一连接随后仍能正常收发（拒帧 ≠ 断链）。
   → `tests/wire-json.spec.ts`（单元：直名 / 转义同名 / 嵌套 / 数组元素）
   + `tests/mobile-ws.spec.ts`
   "answers a duplicate-key frame with INVALID_FRAME and keeps the connection usable"
2. **REST body 重复键 / 坏字节 ⇒ 400 JSON_INVALID**：合法载荷不受影响。
   → （原回归锚 `tests/bff-rest.spec.ts` 已随 3.0 REST 端点删除而移除；JSON_INVALID 语义由 `tests/wire-json.spec.ts` 覆盖）
3. **失败文案泛化**：解析失败对外只给统一文案（`Invalid wire JSON.` /
   `The request body is not valid JSON.`），不回显解析器内部细节（位置、栈、V8 报错）。
   → `tests/wire-json.spec.ts` 对 `reason` 不含解析器细节的断言。

## REST BFF：分块上传 / 定时任务 / 官方语音（3.0 已退役，历史参考）

> 3.0 已删除这三项的 `/api/v1` REST 端点，本节仅作 2.x 历史参考；当前统一走 `/ws/mobile` 帧。

这三项原本只在 `/ws/mobile` 上提供，2.x 曾增设同语义的 `/api/v1` 端点。新增对外端点必须重新过一遍
信任边界，不能因为「WS 那边已经安全」就默认 REST 也安全：

- **权限**：3.0 起 scope 已取消，配对即全权限；旧版「读 `chat.read` / 写 `chat.write`、逐端点过 `requireScope`」的断言不再适用。
- **归属校验**：分块票据绑定开票时的 `sessionId` 与 principal 的授权范围；`sessionId` 不匹配、
  票据过期或不存在**一律 404**（不区分「别人的」与「没有的」，避免枚举）。定时任务每次请求都
  用当前 principal 重新判会话可见性，不复用跨请求缓存。
- **落盘**：spool 在 `<dataDir>/uploads-rest/<uploadId>/`，目录 0700、块文件 0600，`open` 用
  `O_EXCL` 防预置；合并成功后立即删除，票据取消/过期/停机也删除。文件名只接受裸名
  （拒绝路径分隔符与控制字符），不参与磁盘路径拼接。
- **请求体上限**：JSON ≤ 32 KiB、单个 chunk ≤ `chunkSize`（1 MiB）+ 4 KiB、语音 base64 ≤ 8 MiB
  （解码后仍≤ 4 MiB，与 WS 同一硬线）。超限一律 413，**不**读完整请求再判。
- **不回显上游细节**：内核 speech/schedule 的原始错误消息可能带主机路径，REST 只回稳定的
  `code` + 自写的 `details.reason`；`503 UPSTREAM_UNAVAILABLE` 不区分内核是「没装」还是「坏了」的
  内部堆栈。
- **既有约束不变**：分块上传不放宽单条附件的 24 MiB 体限制，走独立的票据与 spool 路径；旧版「复用既有七个 scope、不开新权限位」的分档已取消。
- **429 / 限流**：沿用设备 token 桶；分块上传每连接不设独立并发闸（票据有 1 小时 TTL 与 256 MiB
  上限兜底），语音转写沿用 WS 同源的 4 MiB/180 s 约束，避免单个设备持锁。

对应的拒绝路径断言原在 `tests/bff-rest.spec.ts`（未带凭据 401、缺 scope 403、跨会话 404、
缺块 409、超限 413、内核缺服务 503/200 两种退化形状），该文件已随 3.0 REST 端点删除而移除。

## 内核端点归一：4 条永久留桥与 5 条可证伪断言（issue #26，2026-11-19）

issue #26 把桥手抄的 31 条内核语义入口换成了「内核端点 + 描述符驱动」（手机协议零改动）。
换源之后，**桥对手机的安全责任没有变**，但执行点变了：原来每条入口各自判，现在全部经
`kernel-invoke` 的参数预校验与（阶段 5 起）白名单。这五条是那次改造的验收断言，任何一条
不再成立都说明「安全面被换掉了一部分」：

1. **白名单之外的内核端点不可达。** 通用调用面只接受白名单里的端点，其余一律
   `METHOD_NOT_ALLOWED`，且错误码与白名单内**同样形状** —— 不能让客户端靠错误码差异
   枚举出「内核有这个端点、只是桥没开」。
2. **会话可见性不可绕过。** 3.0 起设备 scope / 授权根已取消，配对设备对白名单端点全权限；**保留判据**是会话可见性：会话类端点先过
   `chat.isSessionAuthorized(principal, sessionId)`，`session/search` 的结果在返回前按同一判据
   过滤 —— 内核网关看到的是 owner 主体，它自己的过滤恒放行，所以这一维只有桥能判。
   已建立的连接同样受约束：设备被撤销后，下一条帧就会被复核并 `close(4001,'Device revoked')`。
3. **`kernel-call` 路径不产生交互。** owner peer 以 `interactions:'none'` 建立，
   通用调用面拿不到审批/提问交互入口 —— 一个被脚本化的客户端不能替人点「允许」。
4. **桥不再持有内核端点的 DTO 副本。** 门面里没有端点名常量表；端点名的唯一来源是
   内核描述符（wire 键、参数 schema 都从描述符读，不手写）。
5. **4 条永久留桥仍由桥执行。** `approvals.respond` / `userQuestions.cancel` /
   `sessions.readHandoffImage` / `sessions.uploadAttachmentStream` 的内核等价物不存在
   或语义更差（见 [ADR-0010](decisions/ADR-0010-kernel-endpoint-unification.md) 的落地登记表），
   它们仍在桥里，且流式上传的内存峰值不退化。

> **2026-11-19 检修补充（issue #26 后续）**：一审发现三处「单测测不到、线上会中」的缺口，
> 已修并各带回归用例 —— ①跨根读会话（上面断言 2 的第二维）②幂等键不含 endpoint 且失败也落表
> （同 callId 换个端点会回放上一条的结果；瞬时失败被缓存 24 h）③`retention` 的清理器没有生产
> 定时调用方，24 h 窗口必须由读取侧判。另修：`plugin-install-status` 缺 `installId` 时不再发
> `{requestId: undefined}`、未声明 `cancellation` 的端点不再假装「已取消」、整链补 30 s 截止时间。
> 路径探测端点 `session/workspacePathApplications` 已**移出**白名单（`chat.read` 即可拿任意宿主
> 绝对路径做存在性探测，属不必要的攻击面）。
>
> **按设计保留的两处暴露面**（不是漏，写在这里避免下次审计再报一遍）：①`kernel-endpoints`
> 帧会把白名单内每个端点的 `wires`/`scope`/`stream`/`summary` 广播给**任何**协商到 `dshrb-v1`
> 的连接（默认配对设备也算）—— 这是为了让客户端不必硬编码 wire 键，代价是低权限设备能看见
> 「白名单里有什么」（看不见内核全量，也看不见被拒端点）；②`ws-host.ts` 的 `canOpenPath`
> 仍恒 `false`（桌面侧「能否打开路径」的能力探测），与白名单里的 `session/canOpenWorkspacePath`
> 不是同一件事，前者不改。

**认领**（删掉哪条，红的就是哪条）：

| 断言 | 测试 |
|---|---|
| 1 | `tests/kernel-allowlist.spec.ts` › raises one indistinguishable error for a real-but-unlisted endpoint and for a nonexistent one；`tests/kernel-call.spec.ts` › denies an endpoint outside the allowlist before touching the catalog / reports an allowlisted endpoint that the catalog does not know |
| 2 | `tests/kernel-allowlist.spec.ts` › does not swallow a scope failure；`tests/kernel-call.spec.ts` › maps a missing device scope to 403-shaped failures / refuses a session outside the authorized roots without calling the kernel / filters search hits down to the sessions this device may read；`tests/mobile-ws.spec.ts` › closes an established connection once the device is revoked |
| 3 | `tests/kernel-call.spec.ts` › never lets the call surface reach an interaction（owner peer 由 `ws-host-services.ts` 以 `interactions:'none'` 建立） |
| 4 | `tests/kernel-deltas.spec.ts` › machine check（门面 ≤450 行；门面零端点名常量表） |
| 5 | `tests/dsh-0.2-bridge.spec.ts` › claims an approval request… / cancels a bridged front-of-house question…；`tests/handoff-hardening.spec.ts` › reads the bytes of an existing handoff file…；`tests/ws-file-transfer.spec.ts` › hands the kernel a byte stream… / falls back to the base64 path… |

> 写在这里的每一条都必须是**能跑红的**，不是「已具备」。断言 1~3 属阶段 5 的通用调用面
> （`kernel-allowlist.ts` 是唯一执法点、`kernel-call.ts` 是执行器）：默认拒绝先于目录查找、
> 默认拒绝先于参数校验 —— 顺序反过来就等于送攻击者一个免费的存在性探针（3.0 起 scope 判定已取消）。

## 插件帧（issue #26 阶段 7）：把「装插件」暴露成一次 WS 调用

手机侧新增的十个插件帧（`plugin-catalog` / `plugin-detail` / `plugin-inspect` /
`plugin-install` / `plugin-install-status` / `plugin-remove` / `plugin-update` /
`plugin-versions` / `plugin-registries` / `plugin-settings`）最终调用的是内核
`pluginManager/*`，其中 `installBundle` / `updateBundle` 会让宿主**执行新代码**。
这条攻击面不是新开的（`REST /api/v1/settings/plugins` 在 4.5.x 前一直允许有 `settings.write` 的设备这么做，现已删除），但阶段 7 把它挪到了通用面上，因此约束必须写清楚：

- **权限**：3.0 起已无 scope 概念，配对设备对全部十条帧全权限；旧版 `settings.read`/`settings.write` 门槛与 `DEFAULT_DEVICE_SCOPES` 已取消。
- **单一路径**：帧 → 端点只有 `kernel-allowlist.ts` 的 `KERNEL_FRAME_CALLS` 一张表，
  与 `kernel-call` 共用同一个 `KernelCallService` ⇒ 默认拒绝、在飞表、
  幂等全部同源；`tests/ws-kernel-frames.spec.ts` 断言「帧表里每个端点都在白名单内」，
  往表里塞一个没进白名单的端点会先红。
- **`inspect` 会出网（3.0 起权限门槛已取消）**：它收任意 spec（可含远端 URL），解析会出网 ——
  旧版按 `settings.write` 判以防 `settings.read` 设备借宿主发请求；3.0 起无 scope，配对设备均可调用。
- **不扩大内核能力**：`pluginManager` 不在钉死命名空间里是刻意选择 —— 它改的是
  profile 的插件配置，够不到本机凭据、也不起本桥的进程；安装脚本由内核自己的
  白名单执行，桥只做参数校验，不做二次判定（3.0 起 scope 判定已取消）。
- **能力面**：未协商 `dshrb-v1`（或宿主无该服务）时这十帧回 `NOT_IMPLEMENTED`，
  老客户端行为逐字不变。

## 设备工具帧（issue IKZX7G，2026-12-03 起）：把手机的能力变成宿主可调的能力

手机设备工具帧（`device-tools-register` / `device-tools-status` / `device-tool-result` /
`device-tool-cancelled`）让**手机侧的连接器**变成宿主 Agent 可调的能力。这条面能读到
日历、待办、位置、照片、曲库与健康摘要，也能写入闹钟、日程、待办与地图标记。约束如下：

- **权限**：设备工具的模块权限存在设备表（`device_tool_permissions`，随设备撤销级联
  清理），七个模块各自一个布尔，默认**全关**。授权只能由手机侧在 `device-tools-register`
  的 `permissionChanges` 里做布尔补丁，且**只能给已同时 `enabled` 且 `available` 的模块**；
  越权授权回 `permission_save_failed` 且不落库。撤销随时可做，撤销时先取消该模块在飞调用。
- **能力面**：能力位 `device-tools-v1` 绑内核可选服务 `tools`（工具注册表）；宿主无该
  服务时能力位被剔除，工具也不注册 —— 桥不会凭空造出手机能力。
- **租约**：每次登记换新的 `connectionLeaseId`，回包必须同时匹配 `invocationId` 与租约；
  旧租约的回包按 `stale_lease` 拒。`capabilityRevision` 必须单调递增，回退按
  `stale_revision` 拒 —— 防止旧版连接器降级后仍主张旧能力。
- **写操作不盲目重试**：写入类工具（13 个）一旦派发、结果未回而连接断开，结果降级为
  `outcome_unknown`，含义是「可能已写入」。Agent 侧**不得换新 operationId 重试**
  （会产生重复写入）。
- **入参严格键集**：29 个工具的入参/出参都按严格键集校验（`device-tool-validation.ts`），
  越界键直接 `invalid_request`；出参超 128 KiB 按 `result_too_large` 拒。
- **不扩大宿主权限**：设备工具是**宿主调用手机**（出站），不是手机调用宿主；它不碰
  授权根、不读文件、不调内核端点。`photos.select` 的存图只落会话 cwd 的交接子目录，
  文件名是内容摘要，且走的是与助手图片同一套交接路由（免令牌只读路由的守门条件不变）。

## 工作区变更投影（issue IKZX7G，2026-12-03 起）：只回摘要，不回宿主路径

`workspace-changes-summary` / `workspace-changes-diff` 两帧读内核可选服务
`workspaceChanges` 的会话改动投影：

- **权限**：3.0 起配对设备对两帧全权限（原 `chat.read` scope 门槛已取消）；会话可见性判据仍保留（否则回
  `SESSION_NOT_FOUND`，不泄露会话存在性）。
- **不回显宿主绝对路径**：摘要**不返回 cwd 与快照 ID**，差异里的路径是根内相对路径；
  响应体不得出现宿主绝对路径（`tests/workspace-changes-frame.spec.ts` 有断言）。
- **体积预算**：摘要 1 MiB、差异 4 MiB，超出回 `workspace-changes-response-too-large`；
  差异查询 30 秒超时。差异按摘要 `files` 数组的**原始下标**定位，服务端不重排。

## 插件管理补齐帧与更新进度（issue IL00L0，2026-12-03 起）

**可证伪的断言**（每条都有测试认领）：

- **写面权限（3.0 起）**：配对设备对六个新增插件帧（`plugin-install-cancel` /
  `plugin-bundle-set-enabled` / `plugin-entry-set-enabled` / `plugin-settings-mutate` /
  `plugin-version-exemption-set`）与 `plugin-version-exemptions` 均为全权限；旧版 `settings.write`/`settings.read` 分档与「缺 scope 回 `FORBIDDEN_SCOPE`」断言已取消。其余约束不受影响。
- **布尔入参不做隐式转换**：`enabled` 必须是真正的布尔。`"false"` 这类字符串在进内核前
  就被拒（`BAD_REQUEST`），否则会把「关掉」当成「打开」。
- **设置写入必须带 CAS token**：`plugin-settings-mutate` 的 `expectedRevision` 是必填的
  非负安全整数 —— 缺省即拒。并发两次改同一命名空间时，后到的那次因版本不符被拒，
  不会静默覆盖前一次。
- **系统错误不回显宿主路径**：设置写入失败时，响应体只给一句人话 + 稳定错误码，
  **不得**出现宿主绝对路径或配置目录名（`tests/ws-plugin-settings.spec.ts` 有断言）。
- **更新进度只发给发起方**：内核的 `plugin-manager/update-state` 事件只带 `requestId`；
  桥按 requestId 查归属表，**只**把 `plugin-update-state` 发给发起这次更新的那条连接，
  别的连接收不到（同一进程里的其他手机不该看到别人装插件的进度）。
- **进度事件依赖 requestId 透传**：桥把帧的 `requestId` 透传给内核 `updateBundle` 的
  `options.requestId` —— 内核**只在带这个 requestId 时**才 emit 进度事件。不透传的后果
  是「更新永远没有进度」，静默失败，所以这是必检项。

## 消息来源绑定与隐式 deviceId（issue IL00L0，2026-12-03 起）

- **来源按会话聚合，不进全局槽**：手机发的消息在**会话**上留一条「来自哪台设备」的记录。
  刻意不用 `globalThis` 的 Symbol 槽 —— 宿主进程可能同时装多份桥，全局槽会跨插件互相
  看见对方的来源，进而把 A 手机的会话认成 B 手机的设备。
- **多来源不猜**：一个会话里出现两个及以上来源设备时，手机工具**不选任何一个**，回
  `request_source_ambiguous`。让模型拿错设备的工具结果去回答，比明说「说不清」更坏。
- **显式 deviceId 仍然优先**：调用方给了 `deviceId` 就用它（这是有意覆盖）；没给才回落
  到会话来源设备；两者都没有回 `device_not_bound`。
- **来源可清除**：会话轮次结束或会话关闭时清掉来源记录，避免陈旧来源让后续轮次绑到
  已经不在的设备上。

## 设备工具权限的桌面端裁决（2026-12-03 起）

设备工具（`phone_*`）读的是手机上的日历、位置、相册、音乐、健康数据。这些授权的
**裁决权必须在桌面端** —— 手机端只能*请求*，不能自己给自己开。

- **管理面是回环 + 四层拓扑判据**：`POST /manage/devices/{deviceId}/permissions` 走
  `/manage/*` 的既有鉴权（隧道运行中拒 / 出现转发头拒 / `Host` 必须回环 / socket+Origin 回环）。
  经 cloudflared、nginx、frp、SSH 端口转发进来的请求，即使 socket 仍是回环，也会被
  转发头或非回环 `Host` 挡下（`tests/device-tool-permissions.spec.ts` 有这两条断言）。
- **只认已知的 7 个模块**：`calendar` / `reminders` / `location` / `photos` / `music` /
  `health` / `alarms`。写入未知模块回 `400` —— 往库里塞垃圾键，客户端以后会把它
  当成「有个模块没授权」显示出来。
- **坏请求不半写**：请求体形状错（不是 `{permissions:{…}}`、多带键、值不是对象）时
  整条拒绝，**库里的映射保持原样**。
- **改动即时生效**：落库后立刻通知设备工具 broker —— 取消该设备在途的调用，并给手机
  推一帧 `device-tools-permissions`。不通知的后果是「用户已经在电脑上撤了权，手机上
  的调用还在继续」。
- **不落令牌（原则仍有效，审计已取消）**：旧版每次改动写一条 `device.tool-permissions`（`deviceId` + 补丁内容），不含任何令牌或凭据；3.0 起审计不再产生记录，但「持久化记录不得含令牌/凭据」的原则不变。

## 分信道与二进制分帧（2026-12-03 起）

### 分信道

1. **通道由客户端在升级头里声明，服务端只做精确匹配**：缺省、空值、不认识的值一律 `legacy`，
   绝不「猜」成 control/conversation（猜错道会让请求落到错误的授权面）。
2. **跨道请求一律被拒**（错误帧 `wrong-channel`，不关连接）：control 通道不得发会话面四帧
   （`message` / `history` / `subscribe` / `unsubscribe`），conversation 通道不得发控制面请求
   （`ping` 例外）。断言：`tests/mobile-channel.spec.ts`。
3. **推送按通道分流**：会话流事件只发 conversation + legacy；交互类与投影快照只发 control + legacy。
   断言：同文件的三类分流用例。

### 二进制分帧

4. **坏头一律被拒**：魔数、版本、flags（只允许 `EOF` 位）、reserved（必须 0）、帧长与 `size` 一致、
   `id` 必须是 16 字节 UUID —— 六项任一不合即回错误帧，**不回显字节**（避免二进制噪声进日志）。
   断言：`tests/binary-framing.spec.ts` 的坏头用例。
5. **入站上传块必须归属本连接**：`uploadId` 必须是这条连接在跑的传输（否则 `file-upload-not-found`），
   `offset` 必须等于下一个期望字节（否则 `file-upload-offset`），长度非空且不超 `chunkBytes`，
   且不得超过声明的总大小。断言：`tests/binary-framing.spec.ts` 与文件传输层的 offset 连续性用例。
6. **二进制路径不改变授权判据**：文件字节走二进制帧，仍受会话可见性与已登记根限制、仍做 SHA-256 校验（3.0 起 `files.read`/`files.write` scope 门槛已取消）—— 二进制只是**取字节的方式**，不是新的权限面。

### 消息增量的二进制副本（2026-12-03 起）

7. **二进制增量不改变授权判据**：增量块在**事件授权通过之后**才生成（`ws-event-bridge.ts` 的
   `fanOut` 先 filter 再 authorize，两者都过才产出二进制块）。未授权会话的增量不会因为
   「多了一条二进制通道」而泄露。断言：`tests/delta-binary.spec.ts`。
8. **只转文本增量**：`reasoning` / `tool-call` 类增量**不产生**二进制块 —— 思维链与工具调用
   的可见性判据与正文不同，多一条通道就多一处可能漏判的地方。断言：同文件的非文本增量用例。
9. **非增量事件不产生二进制块**：`chat.approval.requested` / `chat.message.committed` 等
   只走文本帧。断言：同文件的非增量事件用例。
10. **二进制块是副本，不是权威**：文本帧照发，块丢了不影响正确性；块直接 `send(binary:true)`，
    不进反压队列，也不参与 512 深度队列的丢帧策略 —— 可丢的副本不占权威通道的额度。

### 图片的二进制通道（2026-12-03 起）

11. **图片的授权面与会话归属绑定，不靠路径**：图片走会话面（`sessionId` + `attachmentId`），
    不接受授权根路径 —— 根路径那条（文件）判据不能套到图片上。断言：
    `tests/ws-image-transfer.spec.ts` 的「会话不可见时拒绝，且不碰内核」。
12. **上传与下载判据（3.0 起）**：scope 已取消，配对设备对上传/下载均全权限；旧版「上传 `files.write`、下载 `files.read` 互不顶替」的分档断言不再适用。其余完整性校验仍然有效。
13. **完整性校验与跨连接隔离**：上传结束核对 SHA-256（不符即拒并清理 spool）；
    块必须 `offset` 连续且属本连接 —— 另一条连接不能接手进行中的上传。
    断言：同文件的校验与跨连接两例。
14. **交到内核的是字节流，不是 base64**：避免 N 字节膨胀成 1.33N 的字符串再被 JSON 转义一次
    （桥在宿主进程里，这个放大砸的是宿主）。断言：同文件的「交到内核手上的是字节流」用例。
15. **回落是显式的，不假装成功**：宿主不支持流式图片上传时回
    `fallback:'inline-base64'`，由客户端决定怎么改；桥不在服务端悄悄换协议。
    断言：同文件的回落用例。

## 团队动作会话开关（team-mode-v1，2026-12-18 起）

新增写帧 `team-mode-set` 经 owner peer 调内核 `agentTeams/setEnabled`，内核**不做设备过滤**，
所以可见性必须在桥侧判定。可证伪的断言（每条都有测试认领）：

1. **不可见会话绝不触达内核**：`team-mode-set` 在参数校验后先过 `chat.isSessionAuthorized`
   （与 session-read / ds-bot 同一注入面）；不可见统一回 `SESSION_FORBIDDEN`，假 remote 的
   `invoke` 调用数必须为 0。断言：`tests/ws-team-mode.spec.ts` 的越权用例。
2. **没有第二把钥匙**：`agentTeams` 在 `KERNEL_DENIED_NAMESPACES` 里，客户端不能借
   `kernel-call` 通用面绕过专用帧；能力位只在 `agentTeams` 服务在场且内核 **Remote**
   注册表真有 `agentTeams/setEnabled` 时声明（它在 `typert.remotes`，不是 `typert.local`）。
   断言：`tests/ws-team-mode.spec.ts` 的探测用例 + 现有 `kernel-allowlist` 用例。
3. **上游错误不透原文**：内核 `ok:false` 或抛错一律回固定码 `team-mode-set/failed` + 固定
   文案，不回显可能带宿主绝对路径的 upstream message。断言：同文件的内核失败用例。
4. **无 Remote 不静默**：缺 owner 句柄时写帧回 `team-mode-set/unavailable`，能力位也不发；
   只读的 `agent-team` 帧仍可用。断言：同文件的 unavailable 用例与能力过滤用例。

## 路径威胁

wire path 拒绝绝对路径、盘符、UNC、反斜杠、空字节、空段、`.` 和 `..`。服务从已解析的真实根开始逐段 `lstat`；中间 symlink/junction 一律拒绝，末端链接不能读取内容，删除时只处理链接本身。

逐段检查用于阻止静态链接逃逸，但 Node 当前没有覆盖三平台的 `openat` 等目录句柄相对 API；同权限本机进程若在检查与操作之间持续竞态改名，仍存在窄 TOCTOU 残余风险。该进程本就能直接访问用户文件，因此首期不把它视作插件可独立防御的攻击者。

## 非目标

- 插件不充当多租户隔离边界；DSH 主机管理员仍能访问主机文件。
- 首期不签发 TLS 证书，不实现云账户或互联网中继。
- 聊天正文和工具输出是用户可见内容，不对其中的自然语言路径做破坏性重写。

## Android 客户端

> （历史客户端 `dsh-companion`，已停更；现行客户端安全口径见 dsh-Chat AGENTS.md §2。）

- App 允许用户显式连接 `http://`，但连接页和设置持续提示明文令牌风险；不会把 HTTP 静默升级为强制 HTTPS。
- 设备令牌使用 Android Keystore 中的应用专属 AES-GCM 密钥加密后落盘，不写日志、崩溃报告、剪贴板或明文偏好。
- Release APK 使用独立生成的正式 keystore；keystore、别名和密码文件位于 App 仓库外且不得提交。Debug 构建不作为交付物。
- App 在 3.0 起不再按 scope 请求权限（配对即全权限）；Provider 设置与会话内审批仍受 session 可见性、单次结果、服务端脱敏约束，不能形成通用主机管理能力。
- DSH 黑色鲸鱼图标取自 MIT 许可的上游 `apps/web/public/favicon.svg`，保留来源与许可说明。
