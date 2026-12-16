# 接口说明（契约与签名）

本文回答：**对外接口长什么样、模块之间怎么调用、改接口要同步什么**。

- **外部 REST/流的权威仍在** [`docs/api/openapi.yaml`](../api/openapi.yaml) +
  [`docs/api/asyncapi.yaml`](../api/asyncapi.yaml) + [API.md](API.md)。
  本文与它们**不互为替代**：那三份是给客户端与第三方看的正式契约，本文是给
  改代码的人（与 AI）看的**模块调用地图**。两者冲突时以源码为准，然后两边都改。
- 签名一律**逐字照抄源码**。本文没写到的符号不代表不存在 —— 只收「跨模块会用到」的那些。
- 目录与分层见 [STRUCTURE.md](STRUCTURE.md)；设计动机见 [ARCHITECTURE.md](ARCHITECTURE.md)。

> **同步纪律**：改导出符号、签名、REST 路由或流事件字段，**同一提交**内更新本文与文末锚点，
> 否则 `pnpm docs:check` 变红（见 [AGENTS.md](../../AGENTS.md) §3.4）。

---

## 1. 接口分层总览

| 层 | 代表接口 | 权威文件 |
| --- | --- | --- |
| **移动端网关（第一协议面，新能力落点）** | `/ws/mobile` 的 `{type}` / `{kind}` 帧 | `docs/api/asyncapi.yaml`、[API.md](API.md) §移动端网关 |
| 对外 REST（老协议，逐步下线） | `GET/POST /api/v1/…` | `docs/api/openapi.yaml`、[API.md](API.md) |
| 对外管理面（仅回环） | `GET/POST /manage/…` | 本文 §3.2、`workspace.tsx` 调用处 |
| 事件流（WebSocket） | `/api/v1/events` 的 `WorkspaceEvent` | `docs/api/asyncapi.yaml` |
| 只读图片路由 | `GET /plugin/dsh-remote-bridge/raw` | [ARCHITECTURE.md](ARCHITECTURE.md)、`image-handoff.ts` |
| 跨仓 SDK | `kotlin-sdk` 的 `DshWorkspaceClient` | `kotlin-sdk/README.md` |
| 内部模块 | 各 adapter / 服务类的导出 | 本文 §4 |

### 1.1 wire schema 五处同步（跨仓铁律）

改任何 REST 形状或事件字段，**五处一起改**，缺一处就是下游静默失配：

1. `docs/project/API.md`（文字说明）
2. `docs/api/openapi.yaml` / `docs/api/asyncapi.yaml`（机器契约，`docs:check` 核对路径与版本）
3. `kotlin-sdk/`（给 App 的 SDK）
4. `tests/` 的合约测试（`http-api` / `approval-api` / `command-api` / `job-api` 等）
5. 本文 [INTERFACES.md](INTERFACES.md) 的正文与文末锚点

---

## 2. 对外 REST：路径前缀与鉴权

### 2.1 两个入口，两套信任模型

| 入口 | 前缀 | 挂载方式 | 鉴权 |
| --- | --- | --- | --- |
| 版本化 API | `/api/v1` | 独立监听器（默认 `3090`）+ DSH 同源嵌入 `/dsh-workspace-api` | 设备 token 或 loopback admin |
| 回环管理面 | `/manage` | 同上 | **必须是本机来源**（四层判据，见 2.1.1） |
| 只读图片 | `/plugin/dsh-remote-bridge/raw` | 只挂 DSH 同源嵌入 | 回环 + 同源 + 裸文件名白名单 + 字节自证 |

- **`/dsh-workspace-api` 前缀是已发布 App 写死的契约，不可改**（`server.ts:320` 注释）。
  嵌入路由把它在 DSH WebUI 同源上再暴露一次，`stripPrefix` 后走同一套 router。
- 鉴权头：`Authorization: Bearer <device-token>`；回环管理用 `X-Dsh-Workspace-Admin: 1`。
- 能力位与 `connection.ready` 见 §3.4。

#### 2.1.1 「本机管理请求」的四层判据（v2.5.1 起）

实现在 `src/host/auth.ts` 的 `adminRefusal` / `isLocalAdminRequest`，
`requireAdmin`（`/manage`）与 `principal({allowAdmin})`（`/api/v1`）**共用同一份** ——
一严一松就是这次修复要消灭的那类 bug。

| # | 判据 | 拒绝时的 `error.code` |
| --- | --- | --- |
| 0 | 没有自管隧道在运行（`CloudflaredTunnelManager.tunnelActive === false`） | `TUNNEL_MODE_ADMIN_DISABLED` |
| 1 | 不带任何转发头（`forwarded` / `x-forwarded-for` / `x-forwarded-host` / `x-forwarded-proto` / `x-real-ip`） | `ADMIN_PROXY_FORWARDED` |
| 2 | `Host` 是回环（`127.0.0.1` / `localhost` / `[::1]`；**缺失也拒**） | `ADMIN_HOST_NOT_LOOPBACK` |
| 3 | socket 来源回环；`Origin` 存在时必须回环（**缺失仍放行**，见下） | `ADMIN_LOOPBACK_REQUIRED` |

- **`Origin` 缺失仍放行是刻意的**：它不再构成信任来源，真正确立信任的是判据 0/1/2。
  翻严只会打死 `curl` 与本机脚本调试，挡不住隧道（隧道流量先撞判据 0）。
- **豁免判据 0 的端点**：`GET /manage/cloudflare/status|activity`（只读、无副作用）、
  `POST /manage/cloudflare/stop`（停机出口），以及会合服务卡片下的全部
  `/manage/rendezvous/*` 管理端点（status/oauth-app/login/token/logout/enable/code/publish/oauth/start/oauth/callback；
  隧道开启后整卡可操作）。判据 1/2/3 对全部豁免路径**照旧生效**，隧道来源的请求仍是 403。
  详见 `SECURITY.md` §管理面的信任边界。
- 隧道模式下 `POST /manage/cloudflare/create` 与 `POST /manage/config/text` **仍然 403**
  （create 只能在隧道起来之前调用；config/text 能签发令牌，绝不豁免）。一键「开隧道并出令牌」
  改由 create 请求体 `configText:true` 在隧道启动前的同一调用里搭车完成。

### 2.2 REST 路由总表

`auth` 列的取值：`—` 无鉴权 · `token` 设备 token · `admin` 回环 admin ·
`scope:<x>` 需要该 scope · `root` 还需请求的 rootId 在该设备授权范围内。

| 方法 | 路径 | auth | 说明 | handler |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/healthz` | — | 存活探针，只回 `{ok,version,pluginVersion}` | `router.ts` dispatch 健康探针分支 |
| GET | `/api/v1/debug/host-services` | `scope:settings.read` | 宿主服务注入面报告（不可用时 404）。2.5.2 起移到鉴权之后（SEC-H1） | `router.ts` dispatch host-services 分支 |
| POST | `/api/v1/pairings/exchange` | — | 配对码换设备 token（按对端限流） | `router.ts` dispatch pairing 分支 |
| GET | `/api/v1/devices/self` | token | 当前设备身份与 scope（admin 得 `rootIds:'all'`）；设备另有 `platform` / `model` / `nameSource` | `router.ts` dispatch devices 分支 |
| GET | `/api/v1/roots` | `scope:files.read` | **只含 id/label/createdAt**，刻意不返回绝对路径 | `router.ts` dispatch roots 分支 |
| GET | `/api/v1/roots/resolve?path=` | `scope:files.read` | 绝对路径 → `{rootId,path,kind,size,modifiedAt,contentType}`；非绝对路径 400，越界 404 | `router.ts` dispatch resolve 分支 |
| GET | `/api/v1/roots/{rootId}/entries?path=&limit=&cursor=` | `scope:files.read`+root | 列目录（分页） | `dispatchEntries` |
| POST | `/api/v1/roots/{rootId}/entries` | `scope:files.write`+root | 新建文件/目录 `{path, kind}` | `dispatchEntries` |
| PATCH | `/api/v1/roots/{rootId}/entries` | `scope:files.write`+root | 移动/改名 `{path, destinationPath}` | `dispatchEntries` |
| DELETE | `/api/v1/roots/{rootId}/entries?path=` | `scope:files.delete`+root | 移入回收站 | `dispatchEntries` |
| GET | `/api/v1/roots/{rootId}/content?path=` | `scope:files.read`+root | 读文件（支持 Range / ETag） | `dispatchContent` |
| PUT | `/api/v1/roots/{rootId}/content?path=` | `scope:files.write`+root | 写文件（`If-Match` / `If-None-Match`） | `dispatchContent` |
| GET | `/api/v1/trash` | `scope:files.read` | 回收站列表（按设备 root 过滤） | `router.ts` dispatch trash 分支 |
| POST | `/api/v1/trash/{trashId}/restore` | `scope:files.delete` | 恢复 | `router.ts` dispatch restore 分支 |
| GET | `/api/v1/image-handoff?sessionId=&name=` | `scope:files.read` | 取交接图片字节（`name` 为裸文件名，哈希+扩展白名单） | `router.ts` dispatch image-handoff 分支 |
| GET | `/api/v1/attachments/{attachmentId}?sessionId=` | `scope:files.read` | 取会话附件字节。attachmentId 通常是 `sha256:<hex>`，冒号必须 percent-encode（`sha256%3A…`） | `router.ts` dispatch attachment 分支 |
| POST | `/api/v1/chat/sessions/{sessionId}/attachments` | `scope:chat.write` | 上传附件：body `{data: base64, name?}`（≤24 MiB），回 `{receiptId,name, attachment?}`（0.2.2 起 `attachment` 在内核回出 `file` 元数据时透出，P2-D） | `router.ts` dispatch attachments 分支 |
| GET | `/api/v1/chat/workspaces` | `scope:chat.read` | 工作区列表（按设备可见范围） | `router.ts` dispatch workspaces 分支 |
| POST | `/api/v1/chat/workspaces` | `scope:chat.write` | 新建工作区 `{rootId, path}` | 同上 |
| PATCH | `/api/v1/chat/workspaces/{workspaceId}` | `scope:chat.write` | 改名 `{title}` | `router.ts` workspaceRoute 块 |
| DELETE | `/api/v1/chat/workspaces/{workspaceId}` | `scope:chat.write` | 删除工作区 | 同上 |
| GET | `/api/v1/chat/agent-presets` | `scope:chat.read` | 智能体预设清单 | `router.ts` dispatch agent-presets 分支 |
| GET | `/api/v1/chat/permission-presets` | `scope:chat.read` | 权限档位清单 + 默认档 | `router.ts` dispatch permission-presets 分支 |
| GET | `/api/v1/chat/sessions` | `scope:chat.read` | 会话列表（`archived=true` 列出归档） | `router.ts` dispatch sessions 分支 |
| POST | `/api/v1/chat/sessions` | `scope:chat.write` | 新建会话（`clientRequestId` 幂等） | 同上 |
| PATCH | `/api/v1/chat/sessions/{sessionId}` | `scope:chat.write` | 改名 `{title}` | `router.ts` sessionRoute 块 |
| POST | `/api/v1/chat/sessions/{sessionId}/fork` | `scope:chat.write` | 从 `atSeq` 分叉 | `router.ts` fork 分支 |
| POST | `/api/v1/chat/sessions/{sessionId}/archive` | `scope:chat.write` | 归档 | `router.ts` archive 分支 |
| POST | `/api/v1/chat/sessions/{sessionId}/wait` | `scope:chat.read` | 长轮询会话状态（0.2.2 `session/wait`，P2-C）：`{timeoutMs?, afterSeq?, maxMessages?}` → `{wait:{reason,state,output}}`；timeoutMs 钳 1–120000（缺省 30000）、maxMessages 1–200；内核无该方法 503 | `router.ts` chatSessionWaitRoute 块 → `chat-adapter.ts` |
| GET | `/api/v1/chat/sessions/{sessionId}/jobs` | `scope:chat.read` | 后台任务 roster | `matchJobRoute` 消费处 |
| GET | `/api/v1/chat/sessions/{sessionId}/jobs/{jobId}/output` | `scope:chat.read` | 任务输出（增量） | 同上 |
| POST | `/api/v1/chat/sessions/{sessionId}/jobs/{jobId}/kill` | `scope:chat.write` | 人类取消 | 同上 |
| GET | `/api/v1/chat/sessions/{sessionId}/messages` | `scope:chat.read` | 历史（`beforeSeq` 分页、字节预算） | `router.ts` messagesRoute 块 |
| POST | `/api/v1/chat/sessions/{sessionId}/messages` | `scope:chat.write` | 发消息 / prompt（`queue` 或 `steer`） | 同上 |
| GET | `/api/v1/chat/sessions/{sessionId}/approvals` | `scope:chat.read` | 待处理审批 | `router.ts` approvalsRoute 块 |
| POST | `/api/v1/chat/sessions/{sessionId}/approvals/{approvalId}/decision` | `scope:chat.write` | 审批决定（`allowed-once` / `rejected`） | `router.ts` approvalDecisionRoute 块 |
| GET | `/api/v1/chat/sessions/{sessionId}/questions` | `scope:chat.read` | 待答问题 | `router.ts` questionsRoute 块 |
| POST | `/api/v1/chat/sessions/{sessionId}/questions/{callId}/answer` | `scope:chat.write` | 提交答案 | `router.ts` questionAnswerRoute 块 |
| GET | `/api/v1/chat/sessions/{sessionId}/commands` | `scope:chat.read` | 斜杠命令清单 | `router.ts` commandsRoute 块 |
| POST | `/api/v1/chat/sessions/{sessionId}/commands` | `scope:chat.write` | 执行命令 | 同上 |

**隧道入口（2.6.0 起，2026-12-10 起并入 `/remote tunnel`）** 与工具 `open_tunnel_config` 都不在上表里：它不是 REST 路由，而是注册进内核命令表
（`ctx.commands.register`，全局层）的一条人类命令，供 IM 适配器（`@xmanrui/dsh-im`）在聊天窗口里直接执行。
语义：开 Cloudflare 隧道 → 等随机域名 → 回**一行短码 `<url1>,<url2>,…#<pairingCode>`**（候选地址表与配置文本同源 `composeCandidates`：隧道在前、其后 LAN/虚拟网；配对码 10 位 hex、10 分钟、单次；工具返回 `{addresses, pairingCode, expiresAt}`，`addresses` 为逗号分隔）；
隧道已在运行时复用当前地址。**2.18.0 起接受一个地址范围参数**（`lan` / `wan` / `tun` / `all`，缺省 `all`，issue #2）：`filterCandidatesByScope()` 只裁剪回哪几条地址，`lan`/`wan` 不启动 cloudflared（审计记 `cloudflare.pairing`），`tun`/`all` 才建隧道（审计记 `cloudflare.create`，meta 带 `scope`）；范围筛完为空回可读错误而不是一行残码。**刻意不回 `DSH1:` 长文本**：400+ 字符单行经 IM 转发会掉字符，令牌变成库里不存在的一枚（issue #28）。
两者共用 `ApiRouter.openTunnelForCommand()`；命令给「能发斜杠命令的客户端」，
工具给「IM 里只会说自然语言」的场景（dsh-im 的斜杠命令表封闭，无通用派发）。
实现 `src/host/im-command.ts`（`handleTunnelInvocation` 是共用执行体），宿主侧入口
`ApiRouter.openTunnelForCommand(scope)`（与 `POST /manage/cloudflare/create` 共用 `createTunnel()`）；
审计 `action=cloudflare.create`、来源标签 `im-command`。
**2026-12-10 起没有独立的 `/tunnel` 命令**（用户定：`/` 命令不增加，用功能后缀），写法是 `/remote tunnel [lan|wan|tun|all]`。

**宿主命令 `/remote` 与工具 `open_remote_access`（issue #4 起）** 同样不在 REST 表里：不打开 WebUI 也能开启远程访问并取配对码。
`/remote [lan|wan|all|off|tunnel|iroh]`（缺省 `all`；`off`/`close`/`stop` 关闭；
`tunnel [范围]` = 原 `/tunnel`；`iroh` = 只读隧道状态与 ticket）；工具收 `{action?: 'enable'|'disable', scope?: 'lan'|'wan'|'all'}`。
回执形状与 `/tunnel` 一致：第一行 `<url1>,<url2>…#<pairingCode>`（**原样回给用户**），第二行注明范围/监听位置/有效期，
关时只报监听位置。**裸 `tun` 明确不接受**：要公网隧道写全 `/remote tunnel tun`；本命令**不启动 cloudflared**（家用访问不该依赖它能否下载，见 issue #1）。
`/remote iroh` 只读（`IrohTunnelManager.publicState`）：回 ticket 第一行 + 中继一句；没在跑就指回 WebUI「手机设置 → iroh 隧道」，不开不停。
未开启时走 `remote.enable(rootIds, DEFAULT_DEVICE_SCOPES, scope)` 并用 operation 的 `pairingCode`/`pairingUrls`
（审计 `listener.enable`）；已开启时直接 `createPairing()` 补齐新码（审计 `remote.pairing`）。没有授权根目录时先报错，不改监听。
实现 `src/host/remote-command.ts`，宿主侧入口 `ApiRouter.openRemoteForCommand(scope, via?)` / `closeRemoteForCommand()`；
`via` 进审计（默认 `im-command`，dsh-Go 面板传 `dsh-go-panel`，见 issue #7）。
**身份校验不在这里**：由 IM 插件的访问策略（allowlist + `canExecuteCommands`）在派发前完成，见 SECURITY.md。
| GET | `/api/v1/chat/sessions/{sessionId}/models` | `scope:chat.read` | 会话可选模型 | `router.ts` sessionModelsRoute 块 |
| GET | `/api/v1/chat/sessions/{sessionId}/model` | `scope:chat.read` | 同上的别名（路由正则 `model(?:s)?$` 同时收两种拼法，新客户端请用 `/models`） | 同上 |
| PUT | `/api/v1/chat/sessions/{sessionId}/model` | `scope:chat.write` | 选择模型 `{provider, model, reasoningEffort?}` | 同上 |
| PUT | `/api/v1/chat/sessions/{sessionId}/agent-preset` | `scope:chat.write` | 选择智能体预设（仅空白会话可改） | `router.ts` sessionAgentPresetRoute 块 |
| POST | `/api/v1/chat/runs/{id}/cancel` | `scope:chat.write` | 取消当前轮（路径段语义为 sessionId） | `router.ts` cancelRoute 块 |
| POST | `/api/v1/chat/sessions/{sessionId}/attachments/uploads` | `scope:chat.write` | 开/续分块上传票据：`{name,size,contentType?}` → `{uploadId,chunkSize,expiresAt,alreadyReceived}`；同 name+size 未过期即复用（断点续传）；size >256 MiB → 413 | `router.ts` bff uploads 分支 → `bff-rest.ts` |
| GET | `/api/v1/chat/sessions/{sessionId}/attachments/uploads` | `scope:chat.read` | 本会话未完成票据列表 `{items:[…]}`（过期即隐去） | 同上 |
| GET | `/api/v1/chat/sessions/{sessionId}/attachments/uploads/{uploadId}` | `scope:chat.read` | 上传进度 `{receivedCount,count,missing[]}`；未知/过期/跨会话一律 404 | 同上 |
| PUT | `/api/v1/chat/sessions/{sessionId}/attachments/uploads/{uploadId}/chunks/{index}` | `scope:chat.write` | 写一块（`application/octet-stream`，≤`chunkSize`；重复 PUT 幂等；长度不符 400、超块 413、index 越界 400） | 同上 |
| POST | `/api/v1/chat/sessions/{sessionId}/attachments/uploads/{uploadId}/complete` | `scope:chat.write` | 合并落库成附件 → 201（缺块 409 + `details.missing`；成功后票据作废） | 同上 |
| DELETE | `/api/v1/chat/sessions/{sessionId}/attachments/uploads/{uploadId}` | `scope:chat.write` | 丢弃票据与 spool → 204 | 同上 |
| GET | `/api/v1/chat/schedules?sessionId=` | `scope:chat.read` | 定时任务列表（P2-E 起全 kind 回：`kind` 必带，daily/weekly 折算 cron，其余 `cron:null`+规则字段；0.2.2 起 `createdAt` 为真实 epoch；内核无 schedule Remote → 503） | `router.ts` bff schedules 分支 → `bff-rest.ts` |
| POST | `/api/v1/chat/schedules` | `scope:chat.write` | 新建：经典 `{sessionId,text,cron,timezone}` 或 P2-E 新形态 `{text,timing,target?}`（timing 七种原样，target new_once/new 内核建会话；两组互斥 400；0.2.2 起走远程 `schedule/create`，网关缺席 503） | 同上 |
| PATCH | `/api/v1/chat/schedules/{id}` | `scope:chat.write` | 只改传入字段（`enabled`/`text`/`cron`/`timezone`/`timing`）；`enabled:false` 暂停 / `true` 恢复（0.2.2 起 `patch.active`）；`timing` 与 `cron`/`timezone` 互斥 400；ended 恢复 409 `SCHEDULE_ENDED` | 同上 |
| DELETE | `/api/v1/chat/schedules/{id}` | `scope:chat.write` | 删除 → 204（未知 id 404） | 同上 |
| GET | `/api/v1/chat/speech/catalog` | `scope:chat.read` | 官方语音目录；内核无 speech 服务 → **200** `{available:false,providers:[],reason}`（不是 404） | `router.ts` bff speech 分支 → `bff-rest.ts` |
| POST | `/api/v1/chat/speech/transcriptions` | `scope:chat.write` | 转写 `{audio:base64,language?,providerId?}`：解码 ≤4 MiB（超限 413）、180 s 超时、空识别 200 `{text:''}` | 同上 |
| PUT | `/api/v1/chat/speech/config` | `scope:chat.write` | 改选中 `{providerId?,language?}`（至少一项）→ 回目录视图 | 同上 |
| GET | `/api/v1/settings/providers` | `scope:settings.read` | 提供商配置 | `router.ts` dispatch providers 分支 |
| POST | `/api/v1/settings/providers` | `scope:settings.write` | 新建自定义提供商 | 同上 |
| PATCH | `/api/v1/settings/providers/{providerId}` | `scope:settings.write` | 改提供商 | `router.ts` providerRoute 块 |
| DELETE | `/api/v1/settings/providers/{providerId}` | `scope:settings.write` | 删提供商 | 同上 |
| POST | `/api/v1/settings/providers/{providerId}/discover` | `scope:settings.write` | 发现可用模型 | `router.ts` discoverProviderRoute 块 |
| GET | `/api/v1/settings/models` | `scope:settings.read` | 模型目录 | `router.ts` dispatch settings/models 分支 |
| GET | `/api/v1/settings/namespaces` | `scope:settings.read` | 全部插件设置命名空间（按 schema 生成表单） | `router.ts` dispatch settings/namespaces 分支 |
| PATCH | `/api/v1/settings/namespaces/{ns}` | `scope:settings.write` | 按路径改一个命名空间（`ui-*` / `*locale` 默认可写） | `router.ts` settingsNamespaceRoute 块 |
| GET | `/api/v1/settings/plugins` | `scope:settings.read` | 插件清单（`checkUpdates=1`） | `router.ts` dispatch settings/plugins 分支 |
| PATCH | `/api/v1/settings/plugins` | `scope:settings.write` | 插件启停 `{name, loaded}` | 同上 |

> handler 列只指分支名，不抄行号（行号随提交漂移，AGENTS.md §3.2）。
> 路径与方法的机器真值：`docs/api/openapi.yaml` 的 `paths`，与 `src/host/router.ts`
> 由 `scripts/docs-contract.ts` 在 `docs:check` 中双向 diff（少一条/多一条/豁免集不一致都红）。
> `tests/capabilities.spec.ts` 还会拿能力位宣称的路径去 openapi 逐条核对。
> **改路由先改契约三处（openapi/asyncapi/API.md），再改 `router.ts`。**

### 2.3 回环管理面 `/manage`（仅 `admin`）

先 `requireAdmin`，再进 `dispatchManagement`（`router.ts:848`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/manage/status` | 远程访问状态与运行中的操作 |
| GET / POST | `/manage/roots` | 列/加授权根 |
| DELETE | `/manage/roots/{rootId}` | 删授权根 |
| GET | `/manage/devices` | 设备清单 |
| PATCH / DELETE | `/manage/devices/{deviceId}` | 改 scope/root、**只改名**（`{name}`）· 撤销（直接删行） |
| POST | `/manage/pairings` | 生成配对码 |
| POST | `/manage/config/text` | 生成**一行短码** `<url1>,<url2>,…#<pairingCode>`（`{shortCode, displayName, deviceName, endpoints}`；只建配对码、不预建设备，2.17.0 起不再回 `DSH1:` 长文本） |
| POST | `/manage/remote/enable` · `/disable` | 开关远程监听 |
| PUT | `/manage/remote/listener` | 改绑定 IP/端口（失败回滚） |
| GET | `/manage/audit` | 审计日志 |
| GET / PUT | `/manage/image` | 识图路径设置 |
| DELETE | `/manage/trash/{trashId}` | 彻底删除回收站条目 |
| GET / HEAD | `/manage/cloudflare/status` · `/activity` | 隧道状态与活动（豁免判据 0，供本机面板读取；判据 1/2/3 仍生效） |
| POST | `/manage/cloudflare/create` | 建隧道（仅隧道未运行时；可选 body `configText:true` 搭车返回同一行短码） |
| POST | `/manage/cloudflare/stop` | 停隧道（豁免判据 0 的停机出口；判据 1/2/3 仍生效，边缘调用 403） |
| GET / POST | `/manage/rendezvous/*` | 会合服务卡片（豁免判据 0 整卡可操作；判据 1/2/3 仍生效，边缘调用 403） |

---

## 3. 事件流、能力位与跨仓契约

### 3.1 WebSocket 事件

- 端点：`/api/v1/events`（AsyncAPI channel `events`），升级时 Bearer 鉴权。
- 帧形状：`{ id, type, time, data }`（`WorkspaceEvent`，见 `src/shared/contracts.ts:62`）。
- 事件类型（`type`）：
  `file.changed` · `file.trashed` · `chat.message.delta` · `chat.message.committed` ·
  `chat.tool.call` · `chat.tool.result` ·
  `chat.session.status` · `chat.session.snapshot` · `chat.deliverables.presented` ·
  `chat.approval.requested` · `chat.approval.resolved` · `chat.turn.failed` ·
  `connection.ready`（首帧）· `connection.resyncRequired`（背压丢帧后补发）·
  `chat.userQuestions/requested`。
  `chat.tool.call` / `chat.tool.result`（bridge ≥ tool-stream）：内核 `tool/call` /
  `tool/result` 会话事件的 `data` 原样透传（此前落兜底分支整段被丢）；`chat.message.delta`
  的 `kind` 扩展 `tool-call`（参数流式生成中）/ `tool-call-end`（参数定稿边界）——
  语义见 `docs/project/API.md` §工具调用的实时事件。
  `chat.message.committed`（assistant）带 `hasReplyContent`：`false` 表示这是一次
  **中途提交**（内容只有 reasoning/tool-call 块，工具即将执行），客户端不得据此清流式状态
  或收起过程组；判据与官方 WebUI 的 `hasAssistantReplyContent` 同义，见同文档同名段。
- 授权过滤在 `server.ts` 的 `eventAllowed`：按 scope（`files.read` / `chat.read`）、
  设备 root 范围、会话归属三层判；设备被撤销时该连接以 `4001` 关闭。
- `seq` 只表示**会话持久事件序号**；流式 delta 不输出它（ADR-0008）。
- 连接级行为（真值在 `src/host/server.ts`，AsyncAPI 有同条记录）：
  30s ping 心跳、连续 2 个周期缺 pong 即 terminate；默认最多 32 条连接（可配置），
  第 33 条在**鉴权通过之后**于 Upgrade 阶段收到 HTTP 429；单帧上限 1 MiB，超限 close(1009)；
  每连接发送队列 512 帧，溢出时优先丢 `chat.message.delta` 并补发
  `connection.resyncRequired`（`data: {dropped, reason:'backpressure'}`），
  状态帧也塞不进时 close(1013,'Backpressure')。

### 3.2 订阅基线与补推

| 事件 | 作用 |
| --- | --- |
| `chat.session.snapshot` | 订阅基线：`cursor` 是增量起点。**不带正文**（双通道会造两份基线） |
| `chat.approval.requested` / `chat.userQuestions/requested` | 连接建立时**只补推给这条连接**仍待处理的交互，`data.replayed = true` |

### 3.3 只读图片路由

`GET /plugin/dsh-remote-bridge/raw?sessionId=&name=` —— 走
`createImageRouteHandler`（`image-handoff.ts:239`），信任模型是
「回环 + 插件页 Referer/同源 + 64 位 hex 文件名白名单 + 字节嗅探」，
**不接受目录参数**（目录由宿主按会话工作目录推出）。

### 3.4 能力位（`connection.ready`）

- 载荷：`{ bridgeVersion, capabilities: string[] }`（`capabilities.ts` 的 `connectionReadyData()`）。
- 能力位的**清单与数量以 `src/host/capabilities.ts`（`BRIDGE_CAPABILITIES`）源码为准**，
  不在文档里抄数字（AGENTS.md §3.2）；命名固定 `<能力>-v<主版本>`；只增不撤，语义变更升 `-v2`。
- **每项必须能指出契约依据**（一个 AsyncAPI 帧，或一个 OpenAPI operation；已标
  `deprecated: true` 的端点只算**历史依据**，新增能力位不得再指向它），`tests/capabilities.spec.ts` 逐条核对。
- 客户端只把 `approvals-v1` / `questions-v1` 当必需项（详见
  `dsh-companion` 的 `BridgeCapabilities.kt`）；其余全是特性探测。
- **运行时探测面**（无 REST/AsyncAPI 字面量可指）：`kernel-endpoint-catalog-v1` 与
  `kernel-call-v1`（issue #26 阶段 2）依据写 `{}`，语义由 `tests/kernel-endpoints.spec.ts`
  的 `kernelCapabilityFlags` 用例与 `tests/capabilities.spec.ts` 两侧钉住：
  **目录非空才给目录位**；调用面要等端点白名单（阶段 5），在此之前恒不给。
- 最高频的新增动作：加帧 → 加能力位 → 写依据 → 跑 `capabilities.spec`（**新能力不再加 REST 路由**，见 [AGENTS.md](../../AGENTS.md) §1.1）。
- **2026-12-03 新增三位（issue IKZX7G）**：
  - `workspace-changes-v1`：依据 = AsyncAPI 帧 `workspace-changes-summary` / `workspace-changes-diff`；
    运行时绑内核可选服务 `workspaceChanges`，服务缺席时该位被剔除（`CAPABILITY_REQUIREMENTS`）。
  - `tool-result-images-v1`：依据 = AsyncAPI 的 `tool/result` 与 `tool/ptc-dispatch` /
    `tool/code-dispatch` 事件携带 `images`（持久附件引用）；固定声明，不探测。
  - `device-tools-v1`：依据 = AsyncAPI 帧 `device-tools-register` / `device-tools-status` /
    `device-tool-result` / `device-tool-cancelled`（客户端向）与 `device-tools-registered` /
    `device-tools-status` / `device-tool-invoke` / `device-tool-cancel` /
    `device-tools-permissions`（服务端向）；运行时绑内核可选服务 `tools`（工具注册表），缺席时剔除。

### 3.5 移动端网关 WebSocket (/ws/mobile)

- 端点：`/ws/mobile`（双向请求/响应，挂主 HTTP server upgrade），端口默认 `3090`。
  **这是第一协议面**：新能力只在这里落帧；`/api/v1/events` 是老协议，仅作断线兜底
  （弃用与例外见 [API.md](API.md) 的「协议面状态与弃用表」）。
- 子协议（`Sec-WebSocket-Protocol`）：`dsh-mobile-v1, dsh-pair.<code>`（首次配对，随请求带 `X-DSH-Device-ID`；成功后推 `paired` 再推 `hello`）；`dsh-mobile-v1, dsh-auth.<token>` 或 HTTP 头 `Authorization: Bearer <token>`（后续连接）。不允许 URL query 带 token。
- **协商与位置无关**（issue #26 阶段 2）：`server.ts` 的 `handleProtocols` 只认 `dsh-mobile-v1`
  （`pickMobileSubprotocol`），客户端把 `dsh-auth.*` 排前面也照样连得上；协商结果恒为
  `dsh-mobile-v1`。清单里一个都没有时仍握手成功，再由 `onConnection` 关 4001（与改动前一致）。
- **`dshrb-v1`（issue #26 阶段 5）**：客户端清单里提供它时连接启用通用内核调用面
  （`kernel-call` / `kernel-call-cancel` / `kernel-call-result` / `kernel-endpoints`）。
  能力面按**客户端声明**判定（`ws-handler.ts` 的 `offersKernelSubprotocol`），握手回执仍是
  `dsh-mobile-v1`；能力位 `kernel-call-v1` 只在「白名单 ∩ 内核目录 非空」时才发。
  已发布客户端清单里没有它 ⇒ 帧词表与行为逐字不变（发这两帧只会拿到 `NOT_IMPLEMENTED`）。
  授权是**两维**的：`scope`（设备 scope，`auth.ts` 的 `requireScope`）与会话可见性
  （`KernelCallGuard.sessionVisible` → `chat.isSessionAuthorized`，即授权根）。白名单里带
  `sessions` 的端点先判会话可见性（不可见回 `chat/session-not-found`，**不碰内核**），
  `filtersSessions` 端点对结果逐条过滤（`hasMore` 不变）。单次调用 30 s 硬上限
  （`call/timeout`）；`cancel()` 只对声明了 `cancellation` 的端点生效，其余回 `call/not-found`。
  幂等键含端点（`kernel-call:<principal>:<endpoint>:<callId>`）、只缓存成功、24 h 窗口由读取侧判。
- **插件族与排程直通（issue #26 阶段 7）**：十种插件帧（`plugin-catalog/inspect/install/settings`
  升级 + `plugin-detail/install-status/remove/update/versions/registries` 新增）与五种排程帧
  （`schedule-create/edit/view/run/delete-inactive`）的应答**与请求同名**，`data` 统一是
  `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（可带 `requestId` 回显）；插件帧
  经 `kernel-allowlist.ts` 的 `KERNEL_FRAME_CALLS` 落到 `pluginManager/*`，scope 判据与
  `kernel-call` 帧同源（同一份 `KernelCallService`）。这十帧在**任何**子协议下都收，但未协商
  `dshrb-v1` 或内核服务缺席时回 `NOT_IMPLEMENTED`。
- 连接即推 `hello`：`{kind:'hello', protocol:3, capabilities, frames, authenticated, device, port, clients, maxFrameBytes}`；能力位与 §3.4 同源（`src/host/capabilities.ts`）。`frames`（2026-11-28）是**本连接实际能处理的客户端帧 type**，去重 + 字典序（`availableClientFrames()`；`dsh-mobile-v1` 连接不含 `kernel-call`/`kernel-call-cancel`），给客户端一个帧级可用性判据，不必拿能力位反推 REST 面。协商到 `dshrb-v1` 时，`hello` **之后**再推一帧 `kernel-endpoints`（白名单 ∩ 目录，含每个端点的 `scope`/`stream`/`wires`/`summary`）。
- **帧面补齐（2026-11-28）**：`file-write` / `file-rename` / `file-delete`（能力位 `file-write-v1`）、`trash-list` / `trash-restore`（`file-trash-v1`）、`workspace-update` / `workspace-delete`（`workspace-manage-v1`）、`subagent-history`（`subagent-history-v1`）全部落在既有域处理器里（`ws-files.ts` / `ws-sessions.ts` / `ws-team.ts`，不新增文件），背后是 REST 同一套 `FileService`/`chat.*Workspace`/`chat.subagentHistory`。写类帧只收根内相对路径；`file-list` 以「`rootId` + 相对 `path`」为主，宿主绝对路径仅作兼容且仍过授权根 realpath 校验。`SHA256_MISMATCH` 是 `file-write` 的 `expectedSha256` 前置条件不满足码（`error-codes.ts` 的 state 组）。
- 客户端帧 `{type:…}`：**清单不在此抄第二份**（抄了必漂 —— 本行此前就漏过 file-upload-*、agent-team/subagents、speech-* 与 schedule-* 家族）。权威是
  `src/host/ws-protocol.ts` 的 `ClientFrameType` 联合类型，逐条说明见 [API.md](API.md) 的
  「客户端→服务端帧」表。只有两条子协议专属项需要在这里点名：`kernel-call` /
  `kernel-call-cancel` 仅在协商到 `dshrb-v1` 时被受理（否则 `NOT_IMPLEMENTED`）。
- 服务端帧 `{kind:…}`：**清单不在此抄第二份**（抄了必漂）—— 权威是
  `src/host/ws-protocol.ts` 的 `ServerFrameKind` 联合类型，逐条说明见 [API.md](API.md) 的
  「服务端→客户端帧」表，两侧一致性由 `docs:check` 的帧对账段与
  `tests/mobile-frame-contract.spec.ts` 共同钉住（issue #26 阶段 1 起白名单为空 = 零差异）。
  三个易错点：① `search` 已在 issue #26 阶段 8 从词表删除（再发只回 `UNKNOWN_TYPE`，
  不是 `NOT_IMPLEMENTED`）；
  ② 审批/提问的**主动推送走 `event` 帧**（`chat.approval.*` / `chat.userQuestions/*` 载荷），
  不是 `approval-requested` / `question-requested` 这类专用 kind；③ `connection-resync-required`
  是真帧（反压溢出后提示全量重同步）。
- `message` 帧：`sessionId` 可选（省略自动建会话）、`mode:'queue'|'steer'`、`content`（PromptContentPart[]，图片 Base64 无 `data:` 前缀）、`clientTimeZone`、`locale?`（客户端语言，为空时桥按 `Accept-Language` 兜底，见 `API.md:351`）、`workspaceId`/`cwd`。
- `history` 帧：`beforeSeq`/`maxMessages`（`maxBytes`/`view` 虽在类型里声明但**服务端不读**，字节上限是服务端固定的 2 MiB，见 `API.md` 的 `history` 帧脚注）；响应带 `hasMore`，**不带** `nextBeforeSeq`。
- `history-questions` 帧（2026-12-02，能力位 `history-questions-v1`，`history-questions.ts`）：**只列每轮的用户提问**，回 `{sessionId, questions(升序), hasMore, nextBeforeSeq?, scannedPages}`，条目 `{seq,time,text,images?,truncated?}`。抽取判据（`source.kind` 缺省或 `user`、`{event:{…}}` 双层包装、parts 里的 `image`/`media` 只计数）与客户端 `dsh-Chat` 的正文目录逐字对齐；分页在桥内完成（内部每页 200 条 + `compact` 投影，默认 32 页 / 上限 200 页，默认 1000 条 / 上限 2000 条），要 `chat.read`。
- HITL：`question-answer` / `question-cancel` / `approval-response` 由客户端发起；`questions`（只读，2026-11-27）拉会话待处理提问的**并集**（本桥前台接管 + 内核 `continued`），与 REST `GET /chat/sessions/{id}/questions` 同一实现，供重连后补齐、替掉那条 3.0.0 要删的 REST；**待处理项的推送走 `event` 帧**（`chat.userQuestions/*` / `chat.approval.*` 载荷），`outcome: 'allowed-once'|'rejected'`，**不支持始终允许**；重放待处理项 `replayed=true`，客户端按 `approvalId`/`callId` 去重。
- 后台任务（2026-11-27，`ws-jobs.ts`）：`job-list` / `job-output` / `job-kill` 三条拉取帧，应答**与请求同名**：`{sessionId,jobs}`、`{jobId,output,nextCursor,truncated}`、`{jobId,killed}`。字段与 REST 三条 jobs 端点等价，但做了归一（`output`=REST `text`，`nextCursor`=REST `next`，`truncated`=REST `lossy`；`killed`=REST `requested`）。`job-list`/`job-output` 要 `chat.read`，`job-kill` 要 `chat.write`，三者都要 `isSessionAuthorized`；未注入 `jobController` 时回 `error NOT_FOUND`。**状态推送不新增 kind**：`subscribe` 后桥为该会话启动 `JobWatchers`（按连接引用计数），消费内核 `list` 流的后续帧，变化发 `event` 帧 `chat.job.updated` / `chat.job.finished`（载荷 `{sessionId,jobId,status,progress?,finishedAt?}`）；只对已订阅且授权通过的连接推送，无回放，重连后先 `job-list` 拉基线。
- 背压与关闭：同 §3.1（单帧 1 MiB、发送队列 512 帧、30s ping、连续错过 2 周期 terminate、设备撤销 close(4001)）；`connection.resyncRequired` 通知客户端改走 REST 重取基线。
- 鉴权与授权：复用 `principal()` 与 `eventAllowed`（scope/root/session 三层）；会话级操作再用 `isSessionAuthorized` 过滤；未带凭据 401，越权 scope 403，系统错误不回显绝对路径。

### 3.6 与 `dsh-companion` 的门槛

README 双站的「要求 bridge ≥ X.Y.Z」是**安装门槛**，不是功能判据；
功能判据一律走能力位。改门槛要同步：根 README 双站两处、`docs/project/PITFALLS.md`
的 bridge 版本基线表、姊妹仓同款文案（`docs:check` 会比对 README 双站与基线表）。

---

## 4. 内部模块接口

> 只列跨模块会用到的导出。私有实现细节请看源码，别在这里抄。

### 4.1 插件入口 `src/index.ts`

```ts
export const name = 'dsh-remote-bridge'
export const inject = [/* 10 项硬依赖，必须与 cordis.patch.yml 双向对齐 */]
export interface Config { dataDir?: string; port?: number; remoteHost?: string; maxUploadBytes?: number; maxPayloadBytes?: number }
export async function apply(ctx: HostContext, config: Config = {}): Promise<void>
export default apply
```

- `inject` **只能放两个支持版本上都存在的服务**；可选服务（`permissionPresets` /
  `jobController` / `fileUploads` / `attachments`）用 `ctx.reflect.get(name, false)` 运行时读。
- `apply` 的装配顺序：数据库 → 内置根 → 事件总线 → 鉴权 → 文件服务 →
  `apiProxy`（适配层）→ chat/settings adapter → 注入面探针 → 监听器 → 图片路由 → 生命周期注册。

### 4.2 `src/host/server.ts`

```ts
export class RemoteApiServer implements RemoteControl
export interface EmbeddedRoute { kind: 'exact' | 'prefix'; path: string; handler: (req, res) => void | Promise<void> }
export function attachEmbeddedRoutes(webServer, router, remote, extraRoutes?): () => void
```

`RemoteApiServer` 方法：`start()` / `stop()` / `status(operationId?)` /
`enable(rootIds, scopes, candidateScope?)` / `disable()` / `configure(host, port)` / `setCapabilityResolver(resolver)`
—— 前六个返回或操作 `RemoteOperationView`。`attachEmbeddedRoutes` 负责挂
`/dsh-workspace-api` 与图片路由。

`setCapabilityResolver(resolver: () => CapabilityFlags)`（2026-11-19）把「能力位」从**构造期快照**
改成**每次现算**：它同时登记到 `RemoteApiServerOptions.capabilityResolver` 与
`MobileHostServices.setCapabilityResolver`。原因见 `PITFALLS.md` §apply 期读出来的目录，是把「空」
钉成事实 —— `/ws/mobile` 的 `hello` 由 `MobileHostServices` 自己发，所以两侧必须一起注入。
`attachMobileRemoteServices(remote, catalog?)` 的 `catalog` 现在也接受
`() => KernelEndpointCatalog`（惰性 provider），值与函数两种写法等价。

`status()` 里另有**可选**字段 `tunnelPort`（issue #26 阶段 0.2）：隧道专用数据端口的实际端口，
未启动时为 `0`。`start()` 会一并起那个监听，`stop()` 一并停。

### 4.2b `src/host/tunnel-listener.ts`

```ts
export interface TunnelListenerMobile  // ownsPath / connectionCount / connectionLimit / onConnection
export interface TunnelListenerOptions // { handle, mobile, maxPayloadBytes? }
export class TunnelListener {
  get port(): number
  start(): Promise<number>
  stop(): Promise<void>
}
```

隧道专用数据端口（issue #26 阶段 0.2）：只绑 `127.0.0.1`、端口由系统分配，
只放行 `/api/v1/**` 与 `/ws/mobile`；`/manage/**`、`/dsh-workspace-api/**`、
`/api/v1/events` 在这个端口上**不存在**（`404`）。放行前剥掉
`X-Dsh-Workspace-Admin`，所以经隧道永远拿不到回环管理员身份。`mobile` 传的是主端口
同一个 `MobileGatewayWsHandler` 实例 ⇒ 鉴权/子协议/连接上限完全一致。

### 4.3 `src/host/router.ts`

```ts
export interface RemoteOperationView   // 远程操作的对外视图（id/state/target/code/pairingCode…）
export interface RemoteControl         // 管理面依赖的控制接口（status/enable/disable/configure）
export type JobRouteMatch              // { kind: 'list' | 'output' | 'kill' | 'detail', … }
export function matchJobRoute(pathname: string): JobRouteMatch | null
export class ApiRouter {
  constructor(options: RouterOptions)
  handle(req, res, stripPrefix = ''): Promise<void>
}
```

新增路由 = 在 `dispatch`（版本化 REST）或 `dispatchManagement`（`/manage`）里加分支；
文件子路由走 `dispatchEntries` / `dispatchContent`。

### 4.4 `src/host/dsh-0.2-bridge.ts`（适配层）

```ts
export interface Dsh02HostServices        // 全部宿主服务的结构类型集合
export function createDsh02ApiProxy(ctx: Dsh02HostServices, options): DshApiProxy
export async function readHandoffImageFile(ctx, roots, fallbackDir, subdir, sessionId, name)
export function normalizePermissionCatalog(raw: unknown)
export const FALLBACK_PERMISSION_CATALOG
export function projectionsOf(...) / export async function readSessionProjections(...)
export function handoffLocaleOf(acceptLanguage: string | undefined): HandoffLocale
export type PromptContentPartLike / FileUploadsLike / AttachmentStoreLike / SessionControllerLike /
  WorkspaceControllerLike / WorkspaceRegistryLike / SettingsControllerLike /
  CredentialsControllerLike / AgentPresetsLike / PermissionPresetsLike / JobControllerLike / LlmLike /
  UserQuestionsLike / UserQuestionRequestLike
```

**这个文件的任何内核适配补丁都必须带 `@patch` 四要素**（for/why/until/test），
`tests/patch-discipline.spec.ts` 校验五要素齐全且 `test` 指向的用例真实存在。

### 4.5 `src/host/chat-adapter.ts` 与 `src/host/chat/` 五族

`DshChatAdapter` 的公开方法，全部以 `principal: Principal` 开头做授权。issue #26 阶段 9 起
`chat-adapter.ts` 是**装配根**（`chat-adapter.ts:39` 的 class 骨架 + `chat-adapter.ts:77` 的同名
`interface` 合并声明 + `Object.assign`），方法体按端点族在五个模块里，`this` 统一标注为
`ChatAdapterInternals`（`chat-contracts.ts:553`）：

| 家族文件 | 方法 |
| --- | --- |
| `chat/access.ts` | `isSessionAuthorized` / `startEvents` + 私有 `requireSession` / `rememberVisibility` / `requireWorkspace` / `visibleWorkspaces`（Promise，根匹配走 `matchRootResolved`） / `requireAuthorizedRoot` / `authorizedRoots` / `sessionRootId` / `commandAgent` |
| `chat/sessions.ts` | `listSessions` / `listWorkspaces` / `listWorkspaceState` / `createWorkspace` / `renameWorkspace` / `deleteWorkspace` / `createSessionInWorkspace` / `createSession` / `history` / `subagentHistory` / `cancel` / `renameSession` / `forkSession` / `archiveSession` / `pinSession` / `unpinSession` / `sessionWait` / `sessionProjections` |
| `chat/content.ts` | `prompt` / `uploadAttachment` / `uploadAttachmentStream` / `readAttachment` / `readHandoffImage` |
| `chat/hitl.ts` | `listPendingApprovals` / `replayPendingApprovals` / `replayPendingQuestions` / `decideApproval` / `listUserQuestions` / `answerUserQuestion` / `cancelUserQuestion` |
| `chat/models-commands.ts` | `listAgentPresets` / `listPermissionPresets` / `selectAgentPreset` / `models` / `selectModel` / `listCommands` / `executeCommand` |

私有方法（`requireSession` 等）**不在** `DshChatAdapter` 的合并接口里，只出现在
`ChatAdapterInternals` 与各家族的 `*InternalMethods` 上；跨模块导入仍可照旧从
`src/host/chat-adapter.ts` 拿全部旧导出（`export *` + 具名 re-export）。

```txt
listSessions(principal, { archived? })        listWorkspaces(principal)      createWorkspace(principal, rootId, relativePath)
listWorkspaceState(principal)                 // { workspaces, pinnedSessionIds }（同一次 workspace.list）
renameWorkspace(principal, workspaceId, title) deleteWorkspace(principal, workspaceId)
listAgentPresets()                            listPermissionPresets()        selectAgentPreset(principal, sessionId, agentPreset)
createSessionInWorkspace(principal, workspaceId, …)  createSession(principal, rootId, …)
history(principal, sessionId, { beforeSeq, maxMessages })
prompt(principal, sessionId, parts, mode)     uploadAttachment(principal, sessionId, bytes, name)
uploadAttachmentStream(principal, sessionId, bytes, name)  // 流式；宿主不支持时抛 FILE_UPLOAD_STREAM_UNSUPPORTED（issue #23）
readAttachment(principal, sessionId, attachmentId)   readHandoffImage(principal, sessionId, name)
cancel(principal, sessionId)                  renameSession(principal, sessionId, title)
forkSession(principal, sessionId, atSeq?)     archiveSession(principal, sessionId)
pinSession(principal, sessionId)              unpinSession(principal, sessionId)  // 均先过 requireSession
listPendingApprovals(principal, sessionId)    replayPendingApprovals(principal)
replayPendingQuestions(principal)            decideApproval(principal, sessionId, approvalId, allowOnce)
listUserQuestions(principal, sessionId)      answerUserQuestion(principal, sessionId, callId, answers)
models(principal, sessionId)                  selectModel(principal, sessionId, selection)
listCommands(principal, sessionId)            executeCommand(principal, sessionId, line)
isSessionAuthorized(principal, sessionId)     startEvents(signal, emit)
```

模块级导出（拆分后仍在 `src/host/chat-adapter.ts` 的导出面上，实体位置见括号）：
`unwrapDsh`（拆 DSH RPC 壳并映射错误，`chat-contracts.ts`）、`normalizeDshEvent`（帧归一，`chat/access.ts`）、
`turnFailureOf`（`chat/access.ts`）、`approvalReplayEvents` / `questionReplayEvents`（`chat/hitl.ts`）、
`redactApprovalText`（`chat-contracts.ts`）、`isRecord` / `approvalRisk`（`chat-contracts.ts`）、
`matchRoot` / `matchRootResolved`（`root-resolver.ts` 的实现，`chat-contracts.ts` 再导出，导入路径不变）。

### 4.6 `src/host/database.ts`

```ts
export class WorkspaceDatabase {  // node:sqlite；构造参数 dataDir
  close() / dumpSchema()
  getSetting(key) / setSetting(key, value)
  addRoot(inputPath, label?, options?) / listRoots() / getRoot(id) / ensureBuiltinRoot(realPath, label) / removeRoot(id)
  createPairing(rootIds, scopes, ttlMs?) / exchangePairing(code, deviceName) / authenticate(token)
  getActiveDevice(id) / listDevices() / isDeviceActive(id) / updateDevice(id, scopes, rootIds)
  revokeDevice(id) / purgeRevokedDevices()
  insertTrash(record) / getTrash(id) / listTrash(rootIds?) / updateTrashStatus(id, status) / deleteTrashRecord(id)
  audit(...) / listAudit(limit?) / readIdempotent(deviceId, key) / saveIdempotent(deviceId, key, status, body)
}
export function hashSecret(secret: string): string
export interface StoredRoot / AuthenticatedDevice / TrashRecord
```

### 4.7 `src/host/file-service.ts`

```ts
export class FileService {  // 构造 (database, emit)
  list(root, relativePath, limit?, cursor?) / inspectContent(root, relativePath) / streamContent(descriptor, range?)
  writeContent(root, relativePath, bytes, opts) / createEntry(root, relativePath, kind)
  contentSha256(root, relativePath)  // 64 KiB 分块摘要，file-write 的 expectedSha256 前置条件用
  moveEntry(root, sourcePath, destinationPath) / trashEntry(root, relativePath)
  listTrash(rootIds?) / restoreTrash(root, trashId) / purgeTrash(trashId)
}
```

### 4.8 其余宿主模块（一行一条，签名以源码为准）

| 导出 | 位置 | 用途 |
| --- | --- | --- |
| `AuthService`（`principal` / `requireAdmin` / `requireScope` / `requireRoot`） | `auth.ts` | 身份与 scope 校验、限流桶；`tunnelActive` 注入驱动判据 0 |
| `adminRefusal` / `isLocalAdminRequest` / `hasForwardingHeader` | `auth.ts` | 「本机管理请求」四层判据（§2.1.1），两个入口共用 |
| `BRIDGE_CAPABILITIES` / `HISTORY_FORMAT_VERSION` / `connectionReadyData()` | `capabilities.ts` | 能力位与历史格式版本 |
| `DshSettingsAdapter`（`listProviders` / `catalog` / `updateProvider` / `createProvider` / `removeProvider` / `discover` / `describeNamespaces` / `mutateNamespace`） | `settings-adapter.ts` | 提供商与模型目录、通用设置命名空间读写 |
| `isSettingsNamespaceWriteAllowed` / `settingsNamespaceReason` / `redactSettingsSecrets` / `parseSettingsNamespaceOps` / `settingsNamespaceOpFields` / `settingsNamespaceCredentialChanged` / `projectSettingsNamespace` | `settings-namespace.ts` | 命名空间写策略、密钥脱敏、ops 校验与响应投影（纯函数） |
| `readPluginInventory` / `withUpdateCheck` / `resolveState` / `togglePlugin` / `PluginToggleError` / `resolveDshHome` / `resolveProfileName` / `normalizeProfileName` | `plugin-inventory.ts` | 插件清单与启停 |
| `JobAdapter`（`list` / `follow` / `watch` / `kill`）、`JobApiError` | `job-adapter.ts` | 后台任务（`watch` 只给 WS 推送消费内核 `list` 的后续帧，REST 仍只读首帧） |
| `JobsHandler` / `JobWatchers` | `ws-jobs.ts` | 后台任务 WS 拉取帧 + 状态推送 watcher（引用计数、授权过滤） |
| `WorkspaceEventBus`（`emit` / `subscribe`） | `event-bus.ts` | 进程内事件总线 |
| `FixedWindowLimiter`（`consume`） | `rate-limit.ts` | 限流 |
| `ApiError` / `asApiError` | `errors.ts` | 错误载体 |
| `ErrorFrameGroup` / `errorFrameGroup` / `errorFrameRetryable` | `error-codes.ts` | error 帧错误码语义表（五组 + retryable；issue #IKXGYS） |
| `stringifyWire` / `sanitizeLoneSurrogates` / `parseWireJson` / `WireParseResult` / `WIRE_JSON_INVALID` | `wire-json.ts` | 出网安全序列化 + 入站严格解析（重复键拒绝，issue #IKXGYR） |
| `validateRelativePath` / `canonicalRoot` / `resolveAuthorizedPath` / `isPathInside` / `wireRelative` / `parentWirePath` | `path-policy.ts` | 路径策略 |
| `matchAuthorizedRoot` / `matchAuthorizedRootResolved` / `inspectResolvedPath` | `root-resolver.ts` |
| `allowAllPathsFor` / `rootsForPrincipal` / `rootsForResolution` / `isAllPathsRootId` / `syntheticRootFor` / `allPathsRoots` / `rootById` | `all-paths.ts` | 绝对路径 → 授权根（文件路径侧） |
| `matchRoot` / `matchRootResolved` | `root-resolver.ts` | 绝对路径 → 授权根（会话侧：取最长匹配 + realpath 归一） |
| `HISTORY_BYTE_BUDGET` / `HISTORY_EVENT_BYTE_BUDGET` / `HISTORY_KEEP_CHARS` / `HISTORY_COMPACT_KEEP_CHARS` / `clampHistoryEvents` / `selectWithinBudget` / `applyHistoryBudget` / `compactHistoryEvents` | `history-budget.ts` | 历史字节预算与 compact 摘要投影（`history-compact-v1`） |
| `normalizeHandoffSubdir` / `readHandoffSubdir` / `saveHandoffSubdir` / `imageHandoffView` / `declaredMediaType` / `sniffMediaType` / `loopbackHost` / `pluginPageReferer` / `sameOrigin` / `createImageRouteHandler` / `IMAGE_ROUTE` / `HANDOFF_FILE_NAME` / `HANDOFF_MEDIA_TYPES` | `image-handoff.ts` | 识图路径与只读图片路由 |
| `IrohTunnelManager` / `IrohSettingsStore` / `parseIrohSettings` / `relayArgs` / `extractTicket` / `isValidRelayUrl` | `iroh.ts` | iroh 隧道（实验性第二 provider）：serve 生命周期、relay 设置校验与落盘、ticket 解析 |
| `ensureIrohServe` / `probeMirrors` / `mirrorBases` / `irohServeAssetName` / `defaultIrohServePath` / `parseSha256File` / `IROH_SERVE_VERSION` | `iroh-bin.ts` | `iroh-serve` 分发：平台资产名（`iroh-serve-<ver>-<os>-<arch>`）、三站并发 `GET Range: bytes=0-0` 探活择源、跟 302 下载 + sha256 校验 + 原子落盘 |
| `CloudflaredTunnelManager` / `ensureCloudflared` / `downloadUrlFor` / `archSuffix` / `cloudflaredBinaryName` / `writeFromDeb` / `writeFromTgz` / `extractQuickTunnelUrl` / `downloadHttps` / `isDebSource` | `cloudflared.ts` | 隧道管理（三平台归档：linux 裸二进制 / windows `.exe` / darwin `.tgz`；先复用本机/DSH 缓存/PATH 再下载，issue #1） |
| `classifyHost` / `detectEndpoints` / `normalizeBaseUrl` / `composeCandidates` / `filterCandidatesByScope` / `parseCandidateScope` / `candidateUrlsFor` / `defaultDisplayName` / `DEFAULT_PORT` / `KIND_LABEL` / `EndpointKind` / `CandidateSources` / `CandidateScope` / `CANDIDATE_SCOPES` / `DEFAULT_CANDIDATE_SCOPE` / `CANDIDATE_SCOPE_LABEL` | `config-text.ts` | 候选地址表与多路候选（`composeCandidates`：隧道在前 + 本机 LAN/虚拟网，地址去重）；`filterCandidatesByScope` 按 `/remote` 的范围参数裁剪（issue #2）；`candidateUrlsFor` 是「配对码下面列哪些地址」的唯一出口（issue #3）。2.17.0 起不再导出 `DSH1:` 编码器（issue #28：IM 长文本掉字符） |
| `defaultRemoteHost` / `resolveListenerHost` / `listenOptionsFor` / `normalizeListenerHost` / `normalizeListenerPort` / `loopbackFor` / `DEFAULT_REMOTE_HOST` | `listener-config.ts` | 监听配置（Windows 默认 `::` 双栈并迁移历史 `0.0.0.0`，回环仍绑 `127.0.0.1`，issue #1） |
| `probeHostServices` / `INJECTED_SERVICE_NAMES` / `OPTIONAL_SERVICE_NAMES` / `HostServiceReport` | `host-service-probe.ts` | 注入面探针 |
| `BffRest` / `createBffRest` / `BffRoute` / `BffRestOptions` / `RestIo` / `ScheduleCreatePort` | `bff-rest.ts` | App 侧 REST BFF 的薄分发层（九条路由 → 三个域模块；JSON 体 32 KiB、chunk 体 1 MiB+4 KiB、speech 体 8 MiB） |
| `ChunkedUploadStore`（`open` / `writeChunk` / `complete` / `status` / `list` / `cancel` / `dispose`）/ `UPLOAD_CHUNK_BYTES` / `MAX_CHUNKED_UPLOAD_BYTES` / `CHUNKED_UPLOAD_TTL_MS` | `bff-upload.ts` | 分块上传票据与 spool 落盘（1 MiB 切片、1 小时、alreadyReceived 续传、缺块 409）；提交优先流式喂内核，不可流式才回落 base64（issue #23） |
| `BffSchedule`（`list` / `create` / `patch` / `remove`）/ `validateCron` / `validateTimeZone` / `SCHEDULE_TEXT_MAX` / `SCHEDULE_TITLE_MAX` | `bff-schedule.ts` | cron 与时区校验、内核 ScheduleRecord ↔ REST cron 视图映射 |
| `BffSpeech`（`catalog` / `transcribe` / `configure`）/ `unavailableView` / `SPEECH_UNAVAILABLE_REASON` / `SPEECH_REQUEST_MAX_BYTES` | `bff-speech.ts` | REST 官方语音：复用 ws-speech 的上限归一，缺服务回 200 available:false |

### 4.9 共享层 `src/shared/`

```ts
export const DEVICE_SCOPES         // 'files.read' | 'files.write' | 'files.delete' | 'chat.read' | 'chat.write' …
export type DeviceScope
export interface RootView / DeviceView / FileEntryView / ImageHandoffSettings / WorkspaceEvent / AdminPrincipal / DevicePrincipal
export type Principal = AdminPrincipal | DevicePrincipal
export const ADMIN_PRINCIPAL
export const PLUGIN_VERSION: string          // shared/version.ts，与 package.json 同步
```

### 4.10 浏览器半边 `src/client/`

| 导出/入口 | 位置 | 用途 |
| --- | --- | --- |
| `WorkspaceApiError` / `DirectoryPage` / `ContentResult` | `api.ts` | 浏览器侧 REST 客户端 |
| 客户端插件入口（slot 注册） | `index.tsx` | 面板与图片交接渲染的注册点 |
| 手机设置面板外壳 | `workspace.tsx` | 分区常量（`ADMIN_TABS` 3 张 / `ADVANCED_TABS` 1 张）、共享状态（refresh / 隧道 / 通知）、`CardsProvider` 接线 |
| 卡片共享上下文 | `cards/context.ts` | `CardsContext` / `useCards()`：至少两卡共用的状态与动作 |
| 卡片外壳 | `cards/shell.tsx` | `SettingsCard` / `AdvancedGroup` / `tabIcon` / `tabLabelKey` / `tabDescKey` / `TAB_DESC_KEYS` |
| 跨卡小部件与纯函数 | `cards/shared.tsx` | `CopyButton` / `formatBytes` / `formatEndpoint` / `messageOf` / `apiErrorKey` / `pluginStateKey` / `delay` |
| 六张设置卡/分区 | `cards/{devices,iroh,remote,rendezvous,roots,tunnel}.tsx` | 每卡一个文件，签名统一 `{ open, onToggle }`；主列表 devices / iroh / remote / tunnel，高级组 roots，另有 rendezvous 分区 |
| `PLUGINS_TAB_ID` / `PLUGINS_TAB_KIND` / `pluginsTabDefinition` / `PluginsTabTitle` / `makePluginsTabBody` | `plugins.tsx` | 插件清单的右侧栏 tab：`SidebarRightTabDefinition` + guide 卡片（rc.3 起可 pin） |
| 交接消息解析 | `handoff.tsx` | 用户消息行首标记 → 图片 |
| 语言 store 与文案 | `i18n.tsx` | `zh-CN` / `en` |
| `AppQrCode` / `APP_QR_CODES` | `app-qr.ts` | 应用下载二维码（生成物）：`client`（当前只有 `dsh-Chat`）、`key`、`label`、`url`、`dataUrl` |

---

### 4.11 dsh-Go 原生界面 `src/host/dsh-go-panel.ts`

**不是**第三个设备协议面：这一份跑在**宿主进程内**，由 dsh-Go 的桥接服务（`ctx.dshGo`）调用，
走的是 App 自己的 `/dsh-go/v1/*`，本插件不发一个 HTTP 请求。它只消费本插件已有的状态。

| 导出 | 签名要点 |
| --- | --- |
| `attachDshGoPanel(ctx, source, logger?)` | `ctx.inject(['dshGo'], scoped => …)` 注册面板与状态条；没有注入器 / 桥接缺席 / 注册抛错 → 只 `warn`，**绝不让 `apply` 抛错** |
| `AccessSource` | 四个只读 getter：`status()` / `tunnel()` / `roots()` / `devices()`；另加唯一的写入口 `openRemote(scope)`（转调 `ApiRouter.openRemoteForCommand`，issue #7），由 `index.ts` 接到现有实例上 |
| `readState(source, now?)` | `AccessState`：远程未开启时 `endpoints` 为空数组（不枚举网卡） |
| `accessView(locale)` / `accessData(state, locale, pairingState?)` | 视图树与数据模型；读数一律 `{$: 'data.*'}` 绑定。配对码一节（标题 + 码 + 地址）也按 `data.pairingCode` / `data.pairingUrls` 绑定，`pairingState` 缺省时给「还没有配对码」的占位（空绑定在 App 里会画破折号）（issue #7） |
| `stripData(state, locale)` | 状态条一行（≤ 24 字，协议上限） |
| `copyText(state, locale, pairing?)` | 「复制接入信息」的正文（≤ 8000 字）；有码时把 `地址#码` 一起放进去 |
| `PANEL_ID` / `STRIP_ID` | `access` / `remote` —— 必须与 `package.json` 的 `dshGo.contributes` 一致 |

调用方只有 `index.ts`（`apply` 尾部，`remote.start()` 之后）。**面板自己不写状态**：它不调 `remote.enable()` / `createPairing()`，
只回两种效果 —— `copy`/`toast`（本地）与 `command`（issue #4 起的「开启并取码」按钮，把执行 `/remote` 交回**当前对话**，
由内核 `commands/execute` 派发，写操作落在用户自己的会话身份上）。dsh-Go 的 `/dsh-go/v1/invoke` 没有回环判据，
在面板里直接调 enable 才是后门 —— 理由与可证伪断言见 SECURITY.md；测试 `tests/dsh-go-panel.spec.ts` 对效果形态有断言。

## 5. 改接口的检查清单

按顺序做，**不要跳步**：

1. **先改契约文档**：`docs/project/API.md` + `docs/api/openapi.yaml` / `asyncapi.yaml`。
2. **能力位**：若客户端要据此分支，加 `<能力>-v1` 并在注释里写出契约依据；
   不需要分支的（收到就用、没有就晚一点）**不要加**。
3. **Kotlin SDK**：`kotlin-sdk/src/main/kotlin/ai/deepseek/dsh/workspace/DshWorkspaceClient.kt`。
4. **实现**：`router.ts` 分支 + 对应 adapter。
5. **合约测试**：`tests/` 下补正向与拒绝路径；修 bug 必须带回归用例。
6. **本文与锚点**：更新上面相应小节 + 文末 `interfaces-check` 区。
7. **`pnpm check`**：typecheck → test → docs:check → build，全绿再提交。
8. 跨仓影响：需要历史客户端（已停更）跟进的，先在本仓发版，再改 App（App 只消费公开 API）。

---

## 6. 机检锚点（docs:check 读取，勿改格式）

> 本区由 `scripts/check-project-docs.ts` 解析：第二列文件必须存在，
> 且该文件包含第一列里提取出的标识符（取最后一串 `[A-Za-z_][A-Za-z0-9_]*`）。
> 改导出名或搬文件时同步这里，否则 `pnpm docs:check` 变红。

<!-- interfaces-check:begin -->
| 符号 | 位置 | 类型 |
| --- | --- | --- |
| `export const name` | `src/index.ts` | const |
| `export const inject` | `src/index.ts` | const |
| `export interface Config` | `src/index.ts` | interface |
| `export async function apply` | `src/index.ts` | function |
| `export class RemoteApiServer` | `src/host/server.ts` | class |
| `export interface EmbeddedRoute` | `src/host/server.ts` | interface |
| `export function attachEmbeddedRoutes` | `src/host/server.ts` | function |
| `export class ApiRouter` | `src/host/router.ts` | class |
| `export class RendezvousService` | `src/host/rendezvous/service.ts` | class |
| `export interface RendezvousStatus` | `src/host/rendezvous/service.ts` | interface |
| `export type RendezvousPayload` | `src/host/rendezvous/payload.ts` | interface |
| `export type RendezvousEndpoint` | `src/host/rendezvous/payload.ts` | type |
| `export function orderRendezvousAddresses` | `src/host/rendezvous/payload.ts` | function |
| `export function classifyRendezvousAddress` | `src/host/rendezvous/payload.ts` | function |
| `export class GiteeClient` | `src/host/rendezvous/gitee.ts` | class |
| `export class GiteeError` | `src/host/rendezvous/gitee.ts` | class |
| `export function seal` | `src/host/rendezvous/crypto.ts` | function |
| `export function open` | `src/host/rendezvous/crypto.ts` | function |
| `export function stableDeviceId` | `src/host/rendezvous/crypto.ts` | function |
| `export type RendezvousPlatform` | `src/host/rendezvous/crypto.ts` | type |
| `export function parseRendezvousPlatform` | `src/host/rendezvous/crypto.ts` | function |
| `export interface RendezvousClient` | `src/host/rendezvous/gitee.ts` | interface |
| `export class GitHubClient` | `src/host/rendezvous/github.ts` | class |
| `export class AtomGitClient` | `src/host/rendezvous/atomgit.ts` | class |
| `export function buildQr` | `src/host/rendezvous/crypto.ts` | function |
| `export function buildConfigCode` | `src/host/rendezvous/crypto.ts` | function |
| `export function parseConfigCode` | `src/host/rendezvous/crypto.ts` | function |
| `export function regenerateCode` | `src/host/rendezvous/service.ts` | method |
| `export const OAUTH_STATE_TTL_MS` | `src/host/rendezvous/service.ts` | const |
| `export async function manageRendezvous` | `src/host/routes/rendezvous.ts` | function |
| `export interface RemoteControl` | `src/host/router.ts` | interface |
| `export class TunnelListener` | `src/host/tunnel-listener.ts` | class |
| `export interface TunnelListenerOptions` | `src/host/tunnel-listener.ts` | interface |
| `export interface TunnelListenerMobile` | `src/host/tunnel-listener.ts` | interface |
| `export function matchJobRoute` | `src/host/router.ts` | function |
| `export interface Dsh02HostServices` | `src/host/dsh-0.2-bridge.ts` | interface |
| `export function createDsh02ApiProxy` | `src/host/dsh-0.2-bridge.ts` | function |
| `export async function readHandoffImageFile` | `src/host/dsh-0.2-bridge.ts` | function |
| `export function normalizePermissionCatalog` | `src/host/dsh-0.2-bridge.ts` | function |
| `export interface DshApiProxy` | `src/host/chat-contracts.ts` | interface |
| `export class DshChatAdapter` | `src/host/chat-adapter.ts` | class（装配根） |
| `export interface ChatAdapterInternals` | `src/host/chat-contracts.ts` | interface（五族混入对象的 `this`） |
| `export function unwrapDsh` | `src/host/chat-contracts.ts` | function |
| `export function normalizeDshEvent` | `src/host/chat/access.ts` | function |
| `export const accessMethods` | `src/host/chat/access.ts` | const（混入对象） |
| `export const sessionsMethods` | `src/host/chat/sessions.ts` | const（混入对象） |
| `export const contentMethods` | `src/host/chat/content.ts` | const（混入对象） |
| `export const hitlMethods` | `src/host/chat/hitl.ts` | const（混入对象） |
| `export const modelsCommandsMethods` | `src/host/chat/models-commands.ts` | const（混入对象） |
| `export const FILE_UPLOAD_STREAM_UNSUPPORTED` | `src/host/bridge/file-upload-stream.ts` | const |
| `export interface KernelEndpoint` | `src/host/bridge/kernel-endpoints.ts` | interface |
| `export function describeKernelEndpoint` | `src/host/bridge/kernel-endpoints.ts` | function |
| `export function readKernelEndpoints` | `src/host/bridge/kernel-endpoints.ts` | function |
| `export function readTypertRegistry` | `src/host/bridge/kernel-endpoints.ts` | function |
| `export function kernelCapabilityFlags` | `src/host/bridge/kernel-endpoints.ts` | function |
| `export function assertKernelArguments` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function invokeKernelEndpoint` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function streamKernelEndpoint` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function kernelRpcError` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function invokeRequestEndpoint` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function streamRequestEndpoint` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function invokeBareEndpoint` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function streamBareEndpoint` | `src/host/bridge/kernel-invoke.ts` | function |
| `export function isKernelServiceUnavailable` | `src/host/bridge/kernel-invoke.ts` | function |
| `export class KernelCallDeniedError` | `src/host/bridge/kernel-allowlist.ts` | class |
| `export const KERNEL_ALLOWLIST` | `src/host/bridge/kernel-allowlist.ts` | const |
| `export const KERNEL_DENIED_NAMESPACES` | `src/host/bridge/kernel-allowlist.ts` | const |
| `export const BRIDGE_OWNED_ENDPOINTS` | `src/host/bridge/kernel-allowlist.ts` | const |
| `export function kernelAllowlistIndex` | `src/host/bridge/kernel-allowlist.ts` | function |
| `export function isKernelEndpointAllowed` | `src/host/bridge/kernel-allowlist.ts` | function |
| `export function authorizeKernelEndpoint` | `src/host/bridge/kernel-allowlist.ts` | function |
| `export function singlePathViolations` | `src/host/bridge/kernel-allowlist.ts` | function |
| `export interface KernelFrameCall` | `src/host/bridge/kernel-allowlist.ts` | interface |
| `export const KERNEL_FRAME_CALLS` | `src/host/bridge/kernel-allowlist.ts` | const |
| `export function kernelFrameCall` | `src/host/bridge/kernel-allowlist.ts` | function |
| `export class KernelFrameHandler` | `src/host/ws-kernel-frames.ts` | class |
| `export function createKernelCallService` | `src/host/bridge/kernel-call.ts` | function |
| `export interface KernelCallService` | `src/host/bridge/kernel-call.ts` | interface |
| `export type KernelCallResult` | `src/host/bridge/kernel-call.ts` | type |
| `export interface KernelCallGuard` | `src/host/bridge/kernel-call.ts` | interface |
| `export interface KernelIdempotencyStore` | `src/host/bridge/kernel-call.ts` | interface |
| `export interface KernelEndpointSummary` | `src/host/bridge/kernel-call.ts` | interface |
| `export class KernelCallHandler` | `src/host/ws-kernel-call.ts` | class |
| `export interface KernelGateway` | `src/host/bridge/proxy-options.ts` | interface |
| `export function createLocalKernelGateway` | `src/host/bridge/kernel-local.ts` | function |
| `export function localEndpointDescriptors` | `src/host/bridge/kernel-local.ts` | function |
| `export function visibleSessionItems` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function withSystemTrust` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function providerActivity` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function markProvidersActive` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function capacityPatch` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function agentScopeSkip` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function historyAddress` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function historyPageQuery` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function pickProjections` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function stripKernelUnsupportedFields` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function handoffKeepsMessageDeliverable` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function questionAnswerOutcome` | `src/host/bridge/kernel-deltas.ts` | function |
| `export function questionAnswerTerminal` | `src/host/bridge/kernel-deltas.ts` | function |
| `export type { Dsh02HostServices }` | `src/host/bridge/kernel-contracts.ts` | type |
| `export interface Dsh02HostServices` | `src/host/bridge/kernel-contracts.ts` | interface |
| `export interface ModelCatalogLike` | `src/host/bridge/kernel-contracts.ts` | interface（`{ default, routableProviders, groups, failures }`，与 rc.1 `models/catalog` 返回同形） |
| `export interface ModelControllerLike` | `src/host/bridge/kernel-contracts.ts` | interface（`catalog()`；DSH 0.3.0-rc.1 起模型目录的**唯一**来源，issue #36） |
| `export function pickMobileSubprotocol` | `src/host/ws-protocol.ts` | function |
| `export async function uploadAttachmentStreamToKernel` | `src/host/bridge/file-upload-stream.ts` | function |
| `export class WorkspaceDatabase` | `src/host/database.ts` | class |
| `export function hashSecret` | `src/host/database.ts` | function |
| `export class FileService` | `src/host/file-service.ts` | class |
| `FileService.contentSha256` | `src/host/file-service.ts` | method（64 KiB 分块 sha256，`file-write` 的 `expectedSha256` 前置条件用） |
| `export const CLIENT_FRAME_TYPES` | `src/host/ws-protocol.ts` | const（客户端帧词表的运行时副本，与 `ClientFrameType` 联合逐条一致） |
| `export function availableClientFrames` | `src/host/ws-protocol.ts` | function（`hello.frames`：去重 + 字典序，按内核调用面开关剔除 kernel-call 两帧） |
| `export class AuthService` | `src/host/auth.ts` | class |
| `export function adminRefusal` | `src/host/auth.ts` | function |
| `export function isLocalAdminRequest` | `src/host/auth.ts` | function |
| `export function hasForwardingHeader` | `src/host/auth.ts` | function |
| `export const BRIDGE_CAPABILITIES` | `src/host/capabilities.ts` | const |
| `export function connectionReadyData` | `src/host/capabilities.ts` | function |
| `export class DshSettingsAdapter` | `src/host/settings-adapter.ts` | class |
| `export interface SettingsNamespaceView` | `src/host/settings-namespace.ts` | interface |
| `export interface SettingsNamespacesView` | `src/host/settings-namespace.ts` | interface |
| `export function isSettingsNamespaceWriteAllowed` | `src/host/settings-namespace.ts` | function |
| `export function parseSettingsNamespaceOps` | `src/host/settings-namespace.ts` | function |
| `export class JobAdapter` | `src/host/job-adapter.ts` | class |
| `export class JobsHandler` | `src/host/ws-jobs.ts` | class（job-list/job-output/job-kill 三帧） |
| `export class JobWatchers` | `src/host/ws-jobs.ts` | class（订阅会话的内核 list 流 watcher，变化发 chat.job.* 事件） |
| `export class WorkspaceEventBus` | `src/host/event-bus.ts` | class |
| `export class FixedWindowLimiter` | `src/host/rate-limit.ts` | class |
| `export class ApiError` | `src/host/errors.ts` | class |
| `export type ErrorFrameGroup` | `src/host/error-codes.ts` | type |
| `export function errorFrameGroup` | `src/host/error-codes.ts` | function |
| `export function errorFrameRetryable` | `src/host/error-codes.ts` | function |
| `export function stringifyWire` | `src/host/wire-json.ts` | function |
| `export function sanitizeLoneSurrogates` | `src/host/wire-json.ts` | function |
| `export function parseWireJson` | `src/host/wire-json.ts` | function（入站严格解析：对象内重复键拒绝，含转义后同名；失败统一泛化 `WIRE_JSON_INVALID`） |
| `export class MobileGatewayWsHandler` | `src/host/ws-handler.ts` | class |
| `attachHostServices` | `src/host/ws-handler.ts` | method（注入全局模型目录与文件浏览依赖） |
| `attachRemoteServices` | `src/host/ws-handler.ts` | method（注入内核可选 typert 远程服务，定时任务/语音代理） |
| `export class TeamHandler` | `src/host/ws-team.ts` | class |
| `export class GoalsHandler` | `src/host/ws-goals.ts` | class（投影读 + goals Remote 写；goals-get 读 activation，goal-clear 回墓碑 ref） |
| `export type GoalChangeNotice` | `src/host/ws-goals.ts` | type（目标变更回调：clear 带墓碑，其余不带） |
| `export interface MessageTextPart` | `src/host/chat/message-text.ts` | interface（type: 'text' \| 'quote'，text） |
| `export function serializeMessageText` | `src/host/chat/message-text.ts` | function（text 与 textParts 互斥、1..100 项、quote 段 `> ` Markdown 化 → 规范化文本） |
| `export function messageTextParts` | `src/host/chat/message-text.ts` | function（规范化文本 → MessageTextPart[] \| undefined，反向解析保留代码围栏） |
| `export class PhoneRequestSources` | `src/host/phone-request-sources.ts` | class（capture/originOf/has/clear：会话 → 来源设备） |
| `export class PluginSettingsHandler` | `src/host/ws-plugin-settings.ts` | class（plugin-settings-mutate 帧：白名单 → ops 校验 → CAS → 审计只记路径） |
| `export function isTailscaleIp` | `src/host/tailscale-addresses.ts` | function（IPv4 的 100.64/10 与 IPv6 的 `fd7a:115c:a1e0:` 段判据） |
| `export function tailscaleAddresses` | `src/host/tailscale-addresses.ts` | function（只认 Tailscale 接口 → {addresses（IPv4 在前）, interfaces}） |
| `export function tailscaleUrls` | `src/host/tailscale-addresses.ts` | function（按监听地址生成 ws:// URL；未监听或地址族不匹配则空） |
| `export class QueueHandler` | `src/host/ws-queues.ts` | class（session-queues 读 inbox 投影，queue-update 代理内核 session/updateQueue） |
| `export function queueEntriesFromInbox` | `src/host/ws-queues.ts` | function（inbox 投影值 → QueueEntry[]，坏项丢弃） |
| `export interface QueueEntry` | `src/host/ws-queues.ts` | interface（inboxId/requestId/slot/mode/text/resendable/sourceKind） |
| `export class SessionPushes` | `src/host/ws-pushes.ts` | class（队列/目标快照推送：去抖 + 每连接签名去重 + 订阅过滤 + 墓碑） |
| `export function attachDshGoPanel` | `src/host/dsh-go-panel.ts` | function |
| `export function readState` | `src/host/dsh-go-panel.ts` | function |
| `export function accessView` | `src/host/dsh-go-panel.ts` | function |
| `export interface PanelPairing` | `src/host/dsh-go-panel.ts` | interface |
| `export interface PanelPairingState` | `src/host/dsh-go-panel.ts` | interface |
| `export const EMPTY_PAIRING_STATE` | `src/host/dsh-go-panel.ts` | const |
| `export function accessData` | `src/host/dsh-go-panel.ts` | function |
| `export function stripData` | `src/host/dsh-go-panel.ts` | function |
| `export function copyText` | `src/host/dsh-go-panel.ts` | function |
| `export const PANEL_ID` | `src/host/dsh-go-panel.ts` | const |
| `export const QR_ASSETS` | `src/host/dsh-go-panel.ts` | const（面板最底部并排的两张客户端下载二维码：`asset:` 引用 + 短标签 `caption`，须与 `package.json` 的 `dshGo.assets` 并存） |
| `export function createRemoteCommand` | `src/host/remote-command.ts` | function（`/remote` 命令：空参=all，off/close/stop=关闭，`tunnel`/`iroh` 为功能后缀，裸 tun 指路 `/remote tunnel`） |
| `export async function handleTunnelInvocation` | `src/host/im-command.ts` | function（旧 `/tunnel` 执行体：命令已不注册，仅测试引用；范围校验 + 回执 + 单飞） |
| `export function formatIrohSuffix` | `src/host/remote-command.ts` | function（`/remote iroh` 回执：ticket 首行 + 中继一句） |
| `export function formatRemoteReply` | `src/host/remote-command.ts` | function（回执：第一行短码，第二行范围/监听/有效期；`rootCount === 0` 时追加一句「码能用但手机看不到文件」，issue #8） |
| `export async function openRemoteForCommand` | `src/host/remote-command.ts` | function（宿主半侧：未开→enable+轮询 operation；已开→createPairing；库里没有根时先按 `RouterOptions.ensureWorkspaceRoot()` 补登记一次，仍为空也照发码，issue #8） |
| `export async function closeRemoteForCommand` | `src/host/remote-command.ts` | function |
| `export const NO_ROOT_HINT` | `src/host/remote-command.ts` | const（空根配对时追加的那句提醒，issue #8） |
| `export interface RemoteCommandResult` | `src/host/remote-command.ts` | interface（`enabled` / `urls` / `pairingCode` / `expiresAt` / `host` / `port` / `scope` / `rootCount`，issue #8） |
| `export function createRemoteTool` | `src/host/remote-command.ts` | function（`open_remote_access` 工具） |
| `export const CLIENT_DOWNLOADS` | `src/host/remote-command.ts` | const（客户端下载入口，须与 `src/client/app-qr.ts` 的 URL 一致） |
| `export const STRIP_ID` | `src/host/dsh-go-panel.ts` | const |
| `export interface AccessSource` | `src/host/dsh-go-panel.ts` | interface |
| `export interface AccessState` | `src/host/dsh-go-panel.ts` | interface |
| `export interface DshGoHost` | `src/host/dsh-go-panel.ts` | interface |
| `export interface DshGoService` | `src/host/dsh-go-panel.ts` | interface |
| `export interface PushTarget` | `src/host/ws-pushes.ts` | interface（一条推送连接的稳定句柄） |
| `export class ScheduleHandler` | `src/host/ws-schedule.ts` | class |
| `export class SpeechHandler` | `src/host/ws-speech.ts` | class |
| `export class SessionReadHandler` | `src/host/ws-session-read.ts` | class |
| `export class DsBotHandler` | `src/host/ws-ds-bot.ts` | class |
| `export class DsBotProbe` | `src/host/ws-ds-bot.ts` | class |
| `export class DsBotSessionIndex` | `src/host/ds-bot-sessions.ts` | class |
| `export interface DsBotVisibility` | `src/host/ds-bot-filter.ts` | interface |
| `export const DS_BOT_READ_ENDPOINTS` | `src/host/ds-bot-filter.ts` | const |
| `export const DS_BOT_PAYLOAD_FIELDS` | `src/host/ds-bot-filter.ts` | const |
| `export type DsBotCallNormalization` | `src/host/ds-bot-filter.ts` | type |
| `export function isRecord` | `src/host/ds-bot-filter.ts` | function |
| `export function idOf` | `src/host/ds-bot-filter.ts` | function |
| `export function stringsOf` | `src/host/ds-bot-filter.ts` | function |
| `export function normalizeDsBotCall` | `src/host/ds-bot-filter.ts` | function |
| `export function sanitizeDsBotValue` | `src/host/ds-bot-filter.ts` | function |
| `export function filterDsBotState` | `src/host/ds-bot-filter.ts` | function |
| `export function filterDsBotLive` | `src/host/ds-bot-filter.ts` | function |
| `export function filterDsBotNotices` | `src/host/ds-bot-filter.ts` | function |
| `export function filterDsBotFeedEvent` | `src/host/ds-bot-filter.ts` | function |
| `export async function buildDsBotVisibility` | `src/host/ds-bot-access.ts` | function |
| `export function authorizeDsBotWrite` | `src/host/ds-bot-access.ts` | function |
| `export const DS_BOT_WRITE_ENDPOINTS` | `src/host/ds-bot-write.ts` | const |
| `export const DS_BOT_WRITE_ALL_ROOTS_ENDPOINTS` | `src/host/ds-bot-write.ts` | const |
| `export type DsBotWriteNormalization` | `src/host/ds-bot-write.ts` | type |
| `export function normalizeDsBotWrite` | `src/host/ds-bot-write.ts` | function |
| `export function createHostRemoteServices` | `src/host/ws-host-services.ts` | function |
| `export interface HostRemoteHandle` | `src/host/ws-host-services.ts` | interface |
| `sessionProjections` | `src/host/chat/sessions.ts` | method（读会话投影基线，agent-team/subagents 用） |
| `export class FilesHandler` | `src/host/ws-files.ts` | class |
| `FilesHandler.handleDirectoryCreate` | `src/host/ws-files.ts` | method |
| `FilesHandler.handleFileWrite` | `src/host/ws-files.ts` | method（`file-write`：base64 → `writeContent`，上限与 REST `maxUploadBytes` 同源） |
| `FilesHandler.handleTrashRestore` | `src/host/ws-files.ts` | method（`trash-restore`：`overwrite` 时先收站再重试） |
| `export class FileTransferHandler` | `src/host/ws-file-transfer.ts` | class（分块下载/上传，连接隔离 + 并发上限 + SHA-256） |
| `export class ImageTransferHandler` | `src/host/ws-image-transfer.ts` | class（图片分块上传/下载，会话面归属 + 连接隔离 + 上限 + SHA-256） |
| `handleBinaryChunk` | `src/host/ws-image-transfer.ts` | method（图片二进制块入站，kind=BINARY_KIND_IMAGE） |
| `closeConnection` | `src/host/ws-image-transfer.ts` | method（连接关闭清理该连接全部图片传输） |
| `DEFAULT_IMAGE_MAX_BYTES` | `src/host/ws-image-transfer.ts` | const（单张图片上限 8 MiB） |
| `DEFAULT_IMAGE_CHUNK_BYTES` | `src/host/ws-image-transfer.ts` | const（图片块上限 256 KiB） |
| `DEFAULT_IMAGE_MAX_TRANSFERS` | `src/host/ws-image-transfer.ts` | const（每连接并发图片上传上限 4） |
| `closeConnection` | `src/host/ws-file-transfer.ts` | method（连接关闭清理该连接全部传输） |
| `mediaTypeOf` | `src/host/ws-file-transfer.ts` | function |
| `UPLOAD_RESULT_TTL_MS` | `src/host/ws-file-transfer.ts` | const（`file-upload-status` 已结束上传结果保留时长，2 分钟，issue #IKXGYW） |
| `speechAudioLimit` | `src/host/ws-speech.ts` | function |
| `normalizeSpeechCatalog` | `src/host/ws-speech.ts` | function |
| `normalizeSpeechTranscript` | `src/host/ws-speech.ts` | function |
| `MAX_AUDIO_BYTES` | `src/host/ws-speech.ts` | const |
| `TRANSCRIPTION_TIMEOUT_MS` | `src/host/ws-speech.ts` | const |
| `class ChunkedUploadStore` | `src/host/bff-upload.ts` | class |
| `class BffSchedule` | `src/host/bff-schedule.ts` | class |
| `validateCron` | `src/host/bff-schedule.ts` | function |
| `validateTimeZone` | `src/host/bff-schedule.ts` | function |
| `class BffSpeech` | `src/host/bff-speech.ts` | class |
| `class BffRest` | `src/host/bff-rest.ts` | class |
| `createBffRest` | `src/host/bff-rest.ts` | function |
| `expire` | `src/host/ws-file-transfer.ts` | method（空闲传输回收） |
| `dispose` | `src/host/ws-file-transfer.ts` | method（停机清理全部传输） |
| `export class SettingsHandler` | `src/host/ws-settings.ts` | class |
| `export class CommandsHandler` | `src/host/ws-commands.ts` | class（commands/execute + model/permission 通用二级菜单 + permission 档位切换） |
| `export class HostHandler` | `src/host/ws-host.ts` | class（host 主机快照；dshVersion 报真实内核版本，解析不到为空串） |
| `export function dshRuntimeVersion` | `src/host/runtime-version.ts` | function（从 dsh 进程入口解析内核版本，供 host 帧 dshVersion） |
| `export const MIN_KERNEL_VERSION` | `src/host/runtime-version.ts` | const（`'0.3.0-rc.1'`，`engines.dsh` 的下界，issue #36） |
| `export const LAST_KERNEL_0_2_BRIDGE_VERSION` | `src/host/runtime-version.ts` | const（`'2.28.0'`，内核 0.2.x 上应停留的桥版本） |
| `export function compareKernelVersion` | `src/host/runtime-version.ts` | function（semver 子集比较：core 三段数值 + 预发布按规范，无依赖） |
| `export type MobileChannel` | `src/host/mobile-channel.ts` | type（legacy/control/conversation） |
| `export const MOBILE_CHANNEL_HEADER` | `src/host/mobile-channel.ts` | const（升级头名 x-dsh-channel） |
| `export function parseMobileChannel` | `src/host/mobile-channel.ts` | function（精确匹配；缺省/不认识一律 legacy） |
| `export function channelAcceptsRequest` | `src/host/mobile-channel.ts` | function（跨道请求判据） |
| `export function channelAcceptsEvent` | `src/host/mobile-channel.ts` | function（会话流事件分流判据） |
| `export function channelAcceptsPush` | `src/host/mobile-channel.ts` | function（推送帧分流判据） |
| `export function wrongChannelPayload` | `src/host/mobile-channel.ts` | function（跨道错误帧载荷） |
| `export const BINARY_MAGIC` | `src/host/binary-framing.ts` | const（DSHB） |
| `export const BINARY_HEADER_BYTES` | `src/host/binary-framing.ts` | const（64） |
| `export function encodeBinaryChunk` | `src/host/binary-framing.ts` | function（二进制块编码） |
| `export function decodeBinaryChunk` | `src/host/binary-framing.ts` | function（二进制块解码 + 坏头拒绝） |
| `export class BinarySequence` | `src/host/binary-framing.ts` | class（每连接单调序号发号器） |
| `export const BINARY_KIND_DELTA` | `src/host/binary-framing.ts` | const（帧类型 3：消息增量） |
| `export interface DeltaMeta` | `src/host/binary-framing.ts` | interface（会话标识 / 增量种类 / 序号 / 轮次 / 步） |
| `export function encodeBinaryDelta` | `src/host/binary-framing.ts` | function（消息增量的二进制块编码） |
| `export function decodeBinaryDelta` | `src/host/binary-framing.ts` | function（消息增量的二进制块解码） |
| `export class MobileEventBridge` | `src/host/ws-event-bridge.ts` | class（attach/detach/setFilter/clearFilter，连接级订阅白名单） |
| `export function makeEventAuthorizer` | `src/host/ws-event-bridge.ts` | function |
| `export function makeSessionFilter` | `src/host/ws-event-bridge.ts` | function（subscribe 会话白名单谓词） |
| `export const WS_PERMESSAGE_DEFLATE` | `src/host/ws-protocol.ts` | const（WS 压缩参数：threshold 1 KiB、双端 noContextTakeover） |
| `export const WS_PATH` | `src/host/ws-protocol.ts` | const |
| `export const WS_PROTOCOL` | `src/host/ws-protocol.ts` | const |
| `export const PROTOCOL_PAIR_PREFIX` | `src/host/ws-protocol.ts` | const |
| `export const PROTOCOL_AUTH_PREFIX` | `src/host/ws-protocol.ts` | const |
| `export type ClientFrameType` | `src/host/ws-protocol.ts` | type |
| `export type ServerFrameKind` | `src/host/ws-protocol.ts` | type |
| `export interface ServerFrame` | `src/host/ws-protocol.ts` | interface |
| `export type SendFrame` | `src/host/ws-protocol.ts` | type |
| `export function encodeFrame` | `src/host/ws-protocol.ts` | function |
| `export function decodeFrame` | `src/host/ws-protocol.ts` | function（走 `parseWireJson` 严格解析：重复键帧 → null → 调用方回 `INVALID_FRAME`） |
| `export function makeServerFrame` | `src/host/ws-protocol.ts` | function |
| `export function validateRelativePath` | `src/host/path-policy.ts` | function |
| `export function matchAuthorizedRoot` | `src/host/root-resolver.ts` | function |
| `export function matchRoot` | `src/host/root-resolver.ts` | function（会话侧授权根匹配，取最长匹配） |
| `export async function matchRootResolved` | `src/host/root-resolver.ts` | function（会话侧授权根匹配，realpath 归一 + 解析最深已存在祖先） |
| `export function allowAllPathsFor` | `src/host/all-paths.ts` | function（「授权全部路径」唯一判据：设备看 principal 快照，admin 恒真） |
| `export function isAllPathsRootId` | `src/host/all-paths.ts` | function |
| `export function allPathsRoots` | `src/host/all-paths.ts` | function（合成盘符根，30s 缓存） |
| `export function syntheticRootFor` | `src/host/all-paths.ts` | function |
| `export function rootById` | `src/host/all-paths.ts` | function（已登记根优先，退合成根） |
| `export function rootsForResolution` | `src/host/all-paths.ts` | function（**永远**含合成根，与授权位无关） |
| `export function rootsForPrincipal` | `src/host/all-paths.ts` | function（可见根的唯一来源） |
| `export function clampHistoryEvents` | `src/host/history-budget.ts` | function |
| `export function compactHistoryEvents` | `src/host/history-budget.ts` | function |
| `export function questionsFromEvents` | `src/host/history-questions.ts` | function（一页事件 → 提问清单，纯函数） |
| `export async function scanUserQuestions` | `src/host/history-questions.ts` | function（往前翻页拼出升序清单 + `nextBeforeSeq` 游标） |
| `export interface UserQuestion` | `src/host/history-questions.ts` | interface（`{seq,time,text,images?,truncated?}`） |
| `export function createImageRouteHandler` | `src/host/image-handoff.ts` | function |
| `export class CloudflaredTunnelManager` | `src/host/cloudflared.ts` | class |
| `export class IrohTunnelManager` | `src/host/iroh.ts` | class |
| `export class IrohSettingsStore` | `src/host/iroh.ts` | class |
| `export function parseIrohSettings` | `src/host/iroh.ts` | function |
| `export function relayArgs` | `src/host/iroh.ts` | function |
| `export function extractTicket` | `src/host/iroh.ts` | function |
| `export function isValidRelayUrl` | `src/host/iroh.ts` | function |
| `export async function ensureIrohServe` | `src/host/iroh-bin.ts` | function |
| `export async function probeMirrors` | `src/host/iroh-bin.ts` | function |
| `export function mirrorBases` | `src/host/iroh-bin.ts` | function |
| `export function irohServeAssetName` | `src/host/iroh-bin.ts` | function |
| `export function irohServePlatformKey` | `src/host/iroh-bin.ts` | function |
| `export function irohServeBinaryName` | `src/host/iroh-bin.ts` | function |
| `export function parseSha256File` | `src/host/iroh-bin.ts` | function |
| `export async function sha256OfFile` | `src/host/iroh-bin.ts` | function |
| `export function defaultIrohServePath` | `src/host/iroh-bin.ts` | function |
| `export const IROH_SERVE_VERSION` | `src/host/iroh-bin.ts` | const |
| `export async function manageIroh` | `src/host/routes/iroh.ts` | function |
| `export function composeCandidates` | `src/host/config-text.ts` | function |
| `export interface CandidateSources` | `src/host/config-text.ts` | interface |
| `export function filterCandidatesByScope` | `src/host/config-text.ts` | function |
| `export function parseCandidateScope` | `src/host/config-text.ts` | function |
| `export function candidateUrlsFor` | `src/host/config-text.ts` | function |
| `export type CandidateScope` | `src/host/config-text.ts` | type |
| `export const CANDIDATE_SCOPES` | `src/host/config-text.ts` | const |
| `export const DEFAULT_CANDIDATE_SCOPE` | `src/host/config-text.ts` | const |
| `export const CANDIDATE_SCOPE_LABEL` | `src/host/config-text.ts` | const |
| `export function buildConfigText` | `src/host/routes/cloudflare.ts` | function |
| `export function ensureTunnelUrl` | `src/host/routes/cloudflare.ts` | function |
| `export function normalizeListenerPort` | `src/host/listener-config.ts` | function |
| `export function defaultRemoteHost` | `src/host/listener-config.ts` | function |
| `export function resolveListenerHost` | `src/host/listener-config.ts` | function |
| `export function listenOptionsFor` | `src/host/listener-config.ts` | function |
| `export function archSuffix` | `src/host/cloudflared.ts` | function |
| `export async function ensureCloudflared` | `src/host/cloudflared.ts` | function |
| `export function cloudflaredBinaryName` | `src/host/cloudflared.ts` | function |
| `export async function writeFromTgz` | `src/host/cloudflared.ts` | function |
| `export function probeHostServices` | `src/host/host-service-probe.ts` | function |
| `export async function readPluginInventory` | `src/host/plugin-inventory.ts` | function |
| `export async function togglePlugin` | `src/host/plugin-inventory.ts` | function |
| `export const DEVICE_SCOPES` | `src/shared/contracts.ts` | const |
| `export interface WorkspaceEvent` | `src/shared/contracts.ts` | interface |
| `export const PLUGIN_VERSION` | `src/shared/version.ts` | const |
| `export class WorkspaceApiError` | `src/client/api.ts` | class |
| `export interface AppQrCode` | `src/client/app-qr.ts` | interface |
| `export const PLUGINS_TAB_ID` | `src/client/plugins.tsx` | const |
| `export function pluginsTabDefinition` | `src/client/plugins.tsx` | function |
| `export function makePluginsTabBody` | `src/client/plugins.tsx` | function |
<!-- interfaces-check:end -->
