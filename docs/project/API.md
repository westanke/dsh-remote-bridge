# API 使用说明

公开接口基址为 `http://HOST:PORT/api/v1`。`PORT` 默认是 `3090`，可由 DSH 设置里「手机设置 → 远程访问」修改。完整 schema 见 [OpenAPI](../api/openapi.yaml) 和 [AsyncAPI](../api/asyncapi.yaml)。

绑定设置接受本机数值 IPv4/IPv6 地址，默认 `::`（双栈），也可以填 `192.168.1.20` 等单播地址；它不接受域名。历史版本把默认值写成 `0.0.0.0`，启动时会自动迁移为 `::`，避免 Linux 上只剩纯 IPv4 socket。绑定后，客户端仍可使用解析到该服务器的域名连接。监听配置属于回环管理 API，不是对外 `/api/v1` 契约的一部分。

## 协议面状态与弃用表（2026-11-20 起）

桥对外有**两个设备协议面**，新能力只做新的那个（宪法见 [AGENTS.md](../../AGENTS.md) §1.1）：

| 面 | 端点 | 状态 |
|---|---|---|
| **移动端网关（新）** | `ws://HOST:PORT/ws/mobile`，子协议 `dsh-mobile-v1`（`dshrb-v1` 另开通用内核调用面） | **新能力的唯一落点**。v2.8 起 |
| REST（老） | `http://HOST:PORT/api/v1` | **老协议，逐步下线**：已冻结、只减不增 |
| 事件流（老） | `WS /api/v1/events`（广播，单向） | 老协议，仅作移动端网关断线/降级的兜底 |
| 管理面 | `/manage/*`（仅回环） | 永久保留，不是设备契约 |
| **dsh-Go 原生界面** | 插件清单 `dshGo` + `ctx.dshGo`（App 侧由 dsh-Go 桥接承载 `/dsh-go/v1/*`） | **只读展示面，不是设备协议**：v2.15.0 起；本插件不发 HTTP |

**新代码一律用帧。** 下面给出「哪条 REST 已被哪一帧替代」「最早什么时候移除」；
帧本身的说明见 [移动端网关 WebSocket](#移动端网关-websocket-wsmobile)。

### 1. 已移除：REST → 帧（3.0.x / 4.5.x 分两批落地）

**3.0.x 批**：原先标 `deprecated: true` 的 47 个 operation，加上 5 个已有帧替代的活跃端点
（`POST`/`PATCH`/`DELETE /chat/workspaces`、子会话历史、会话模型别名），已在 3.0.x
从 `openapi.yaml`、路由 handler 与文档中**一并删除**。

**4.5.x 批**（2026-12 记）：`GET /roots`、`GET /roots/resolve`、`GET /debug/host-services`、
`/trash` 与 `/trash/{id}/restore`、`GET`/`PATCH /settings/plugins` 已删除（分别改走 `roots-list`、
`root-resolve` → `root-resolved`、`host-diagnostics`、`trash-list`/`trash-restore` 帧，
与插件帧 / `kernel-call`）。这些路径现在都返回 404；客户端必须改用替代帧。
弃用四件套与迁移窗口见 [AGENTS.md](../../AGENTS.md) §3.5。

| 已移除的 REST | 替代帧（新） |
| --- | --- |
| `GET /chat/workspaces`（连同 `POST`/`PATCH`/`DELETE`） | `workspaces` / `workspace-update` / `workspace-delete` |
| `GET /chat/agent-presets` | `agent-presets` |
| `GET /chat/permission-presets` | `permission-options` |
| `GET`/`POST /chat/sessions`、`PATCH /chat/sessions/{id}`、`POST …/fork`、`POST …/archive`、`POST …/wait` | `sessions` / `session-create` / `session-rename` / `fork` / `session-archive` / `session-wait` |
| `GET /chat/sessions/{id}/messages` | `history` |
| `GET …/approvals`、`POST …/approvals/{approvalId}/decision` | `event` 重放 + `approval-resolved` / `approval-response` |
| `GET …/questions`、`POST …/questions/{callId}/answer` | `event` 重放 + `question-response` / `question-answer` |
| `GET`/`POST /chat/sessions/{id}/commands` | `commands` / `command-execute` |
| `GET …/models`、`GET …/model`（别名）、`PUT …/model`、`PUT …/agent-preset` | `models` / `select-model` / `select-agent-preset` |
| `POST /chat/runs/{id}/cancel` | `session-cancel` |
| `GET …/jobs`、`GET …/jobs/{jobId}/output`、`POST …/jobs/{jobId}/kill` | `job-list` / `job-output` / `job-kill` |
| `GET /chat/sessions/{lead}/subagents/{subagentId}/messages` | `subagent-history` |
| `POST …/attachments` 与 6 条 `…/attachments/uploads` 分块路由 | `file-upload-open` / `file-upload-chunk` / `file-upload-finish` / `file-upload-status` / `file-upload-cancel` |
| `GET`/`POST /chat/schedules`、`PATCH`/`DELETE /chat/schedules/{id}` | `schedule-list` / `schedule-create` / `schedule-edit` / `schedule-delete` |
| `GET /chat/speech/catalog`、`POST …/transcriptions`、`PUT …/config` | `speech-catalog` / `speech-transcribe` / `speech-configure` |
| `GET`/`POST /settings/providers`、`PATCH`/`DELETE /settings/providers/{id}`、`POST …/discover`、`GET /settings/models`、`PATCH /settings/namespaces/{ns}` | `kernel-call`（`dshrb-v1` 通用内核调用面） |
| `GET`/`PATCH /settings/plugins`（4.5.x 删） | 插件帧 `plugin-catalog` / `plugin-detail` / `plugin-inspect` / `plugin-install` / `plugin-update` / `plugin-remove` / `plugin-versions` / `plugin-registries` / `plugin-settings` 或 `kernel-call` |
| `/trash`、`POST /trash/{id}/restore` | `trash-list` / `trash-restore`（帧；4.5.x 删除） |
| `GET /devices/self` | `hello`（已携带设备档案） |
| `GET /roots`（4.5.x 删） | `roots-list`（帧；只回 `{id,label,createdAt}`，绝不回显宿主绝对路径） |
| `GET /roots/resolve?path=`（4.5.x 删） | `root-resolve` → `root-resolved`（帧；错误码 `PATH_NOT_ABSOLUTE` 400 / `PATH_OUTSIDE_ROOTS` 404 / `PATH_NOT_FOUND` 404 / `BODY_INVALID` 400） |
| `GET /debug/host-services`（4.5.x 删） | `host-diagnostics`（帧；需已鉴权连接，未注入报告回 `NOT_FOUND` 404） |

### 2. 暂缓删除：无

3.0.0 起两条暂缓端点均已迁移：`GET /settings/namespaces` → `settings-namespaces` 帧，
`POST /chat/sessions/{sessionId}/messages` → `message-open` / `message-chunk` /
`message-finish` 三分块帧。`openapi.yaml` 中两条路径已删除。

### 3. 永久例外：没有帧等价物，不弃用

| REST | 为什么留 |
| --- | --- |
| `/manage/*`、`GET /plugin/dsh-remote-bridge/raw` | 回环管理面 / 浏览器 `<img>` 直连只读（`raw` 免令牌：Host 回环 + 同源 + 文件名白名单 + 魔术字节校验） |
| `GET /image-handoff` | 取交接图片字节，**需要设备令牌**（与 `attachments` 同档），HTTP 语义本身就是需求 |
| `GET /healthz` | 运维探针 |
| `POST /pairings/exchange`、`POST /devices/auto-pair` | 配对发生在 WS 握手之前 |
| `GET /roots/{rootId}/entries`、`POST`/`PATCH`/`DELETE …/entries`、`GET`/`PUT /roots/{rootId}/content` | 目录浏览与原始字节读写（`ETag` 条件请求与 `<img>` 直连要 HTTP 语义） |
| `GET /attachments/{attachmentId}` | 附件字节；消息里以 `file` 部件引用 |

### 4. 给我的迁移指引

1. 先连 `/ws/mobile`：用 `hello.frames`（本连接实际能处理的客户端帧 type）判断某个帧能不能发；老桥没有该字段时退回 `hello.capabilities`；
2. 只有「连不上 WS」或「对端老桥回 `NOT_IMPLEMENTED`」才回落 REST —— 回落原因要能说清；
3. 表 1 的端点已删除，再调用会 404；表 2 为空；表 3 不需要迁移（`/roots/{rootId}/entries|content` 等永久例外照旧可用）。

## 配对设备

本机管理员启用远程访问后获得一次性配对码。设备在十分钟内交换令牌：

```sh
curl -X POST http://192.168.1.20:3090/api/v1/pairings/exchange \
  -H "Content-Type: application/json" \
  -d '{"code":"ABCDE-FGHIJ","deviceName":"Pixel"}'
```

响应中的 `token` 只出现一次。后续请求使用 `Authorization: Bearer <token>`。

会合服务的「同账号自动配对」走另一条免鉴权、共用同一个限流桶的路径
（`POST /api/v1/devices/auto-pair`，请求体 `{"key": "<state.json 的 autoPairKey>", "deviceName": "..."}`）：
密钥只出现在**私有**会合仓库的 `state.json` 里，仓库权限即信任边界，校验通过直接签发设备令牌，
不需要一次性配对码；公开仓库从不写这个字段。失败 `401 PAIRING_INVALID`。

## 生成配置文本

回环管理接口 `POST /manage/config/text` 直接产出一行可粘贴的短码
`地址列表#10位配对码`（形如 `https://xxx.trycloudflare.com,http://192.168.1.20:3090#A1B2C3D4E5`，配对码为 10 位十六进制），
用于「人已出门、电脑在家」时把连接信息带到手机上；设备兑换配对码后才拿到设备令牌。
`DSH1:` 长文本编码器已于 2.17.0 删除，服务端不再生成。WebUI 的「远程访问」页有对应按钮。

```sh
curl -X POST http://127.0.0.1:3090/manage/config/text \
  -H "Content-Type: application/json" \
  -d '{}'
```

请求体字段全部可选：

| 字段 | 说明 |
| --- | --- |
| `displayName` | 电脑显示名，缺省取本机主机名 |
| `deviceName` | 设备名（写进 `devices` 表，便于日后吊销），缺省 `Mobile device`（**平台无关**；设备第一次带身份连上来时会被自动换成「平台 · 型号」） |
| `port` | 自动探测地址时拼接的端口，缺省取**实际监听端口**，取不到才用 `3090`（改过监听端口的机器上，按 3090 探测出来的地址全是死的） |
| `endpoints` | 显式指定地址 `[{label, baseUrl}]`；缺省时自动探测本机非回环地址（IPv4/IPv6） |
| `includeTunnel` | `true` 表示「**没跑就把隧道开起来**」并把它的公网地址排进候选第一位（v2.16.0）。缺省 `false`：生成文本是只读动作，不许它偷偷拉起公网入口；隧道没启用时回 `400 TUNNEL_DISABLED`，12 秒内拿不到地址回 `504 TUNNEL_URL_TIMEOUT` |

### 一个码多条路（v2.16.0）

`endpoints` 是一份**有序候选列表**，而不是「一个地址」：

| 位置 | 谁在用 |
| --- | --- |
| `endpoints[0]` | **只认一个地址的老客户端**（短码按逗号分割后取首个；历史 `DSH1:` 文本仍由客户端兼容解析）。所以有隧道时它恒为隧道地址 —— 在家在外都通，是唯一不回归的选择 |
| 整张表 | 会探活的新客户端（历史 `dsh-companion` 的 `EndpointSelection.rank`，该仓已停止更新）：LAN 延迟 ≤ 最快 ×1.5 即优先，其余按延迟 |

所以「局域网优先」是**客户端探活排序**的结果，不是数组顺序：同一份码在家里落到 LAN、出门落到隧道。
一键开隧道（HTTP 与 `/remote tunnel`）产出的码同样是「隧道 + 本机候选」两条以上，不再只有隧道。

> P2P 与 TURN/Relay 的位置：桥是明文 HTTP/WS，拿不到 WebRTC 的 P2P 通道；真实可用的「直连」
> 只有 ① 用户自备公网可达地址（DDNS + 端口映射 / IPv6，写进 `endpoints` 即可）与
> ② 虚拟网（Tailscale/ZeroTier 的 `100.64/10`，已作为 `VIRTUAL_NET` 参与排序）。
> Relay 需要服务器，按用户口径不做（见 issue IKX5K7）。

响应 `201`：

```json
{ "shortCode": "https://xxx.trycloudflare.com,http://192.168.1.126:3090#A1B2C3D4E5",
  "displayName": "家里的电脑", "deviceName": "Pixel 9",
  "endpoints": [
    { "label": "云隧道", "baseUrl": "https://xxx.trycloudflare.com", "kind": "WAN" },
    { "label": "局域网（eno1）", "baseUrl": "http://192.168.1.126:3090", "kind": "LAN" }] }
```

两点刻意设计：

- **响应不单独回传设备令牌** —— 短码里只有 10 位一次性配对码，设备兑换成功后才拿到
  设备令牌；令牌只在兑换响应里出现一次，多一份只会让它出现在日志、浏览器历史与开发者工具里。
- **不返回配对码的 `expiresAt`** —— 配对码十分钟有效，而设备令牌**不过期**
  （`devices` 表没有过期列）。回传它会被误读为「这个码十分钟后连令牌一起失效」。

探测不到任何非回环地址时返回 `400 NO_ENDPOINT`，此时应显式传 `endpoints`。
短码里的配对码等价于一把一次性钥匙，只应发给自己。

## Cloudflare 隧道管理

这三种管理端点用于「公网连回本机」的兜底通道（手机不在局域网时也能连）。它们只在注入了
`tunnels`（`CloudflaredTunnelManager`）的构建上可用；未注入时返回 `404 ROUTE_NOT_FOUND`。
`GET /manage/cloudflare/status` 带 `HEAD`/`GET` 任一。`create`/`stop` 为 `POST`，均走回环管理面。

**v2.5.1 起隧道运行时会禁用整个管理面**（`403 TUNNEL_MODE_ADMIN_DISABLED`）——
因为隧道把公网流量转成 127.0.0.1 出站，回环判据会被它洗白。
豁免判据 0 的端点：`status`、`activity`（只读）、`stop`（v2.5.2 加入的停机出口），
以及**会合服务卡片下的全部管理端点**（`/manage/rendezvous/` 下的 status、oauth-app、login、
token、logout、enable、code、publish、oauth/start、oauth/callback；2026-12-14 起整卡可操作）。
放行 `stop` 与会合卡片不构成提权——`stop` 只会把管理面重新锁回判据 0，会合卡片的配置与发布
只影响本机对会合点的上报，且判据 1 仍挡住任何经边缘的调用（真实 cloudflared 必带 `cf-*` 头）。
`create` 与 `config/text` **绝不豁免**（`create` 只在隧道起来之前可调用，`config/text` 能签发令牌）。
豁免只针对判据 0：隧道来源打豁免端点照样 403。见 `SECURITY.md` §管理面的信任边界与「残余风险」。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/manage/cloudflare/status` | 当前隧道状态：`{ channel, url, running, enabled, error?, errorKey? }`。`enabled` 是用户落盘的选择（不是进程状态）：`create`/`stop` 分别置 true/false，进程意外退出不清它；会合服务只上报 `enabled` 的通道。未启动时 `running:false`、`url:null`。豁免判据 0 的端点之一，供本机面板读「隧道开着」；隧道来源的请求仍被判据 1/2/3 挡住（403），读不到隧道地址 |
| `POST` | `/manage/cloudflare/create` | 查/建 `cloudflared` 可执行文件并启动 **Quick Tunnel**（转发到**隧道专用数据端口**，见下节；不是主监听端口 `3090`），响应 `201` 返回与 `status` 同构的状态。**请求体可选** `{ "configText": true }`（v2.5.2）：在隧道**起来之前**的这一次调用里等随机域名并顺带生成短码 `地址列表#10位配对码`，响应在状态之外多带 `configText`（结构同 `POST /manage/config/text` 的 201：`shortCode` + `displayName` / `deviceName` + 候选 `endpoints`，可选 `iroh`），`url` 也回填为等到的地址；12s 内没等到地址则不带 `configText`、`url:null`，客户端可轮询 `status` 后补一步。`endpointLabel` 可改隧道那条候选的标签（缺省「云隧道」）。v2.16.0 起搭车生成的 `configText.endpoints` 是**多路候选**（隧道在前 + 本机 LAN/虚拟网）。启动成功后落盘 `enabled:true`（下载/端口失败不落盘） |
| `POST` | `/manage/cloudflare/stop` | 停止当前隧道并落盘 `enabled:false`，返回 `200` 与状态。**唯一豁免判据 0 的写操作**（v2.5.2）：本机面板在隧道运行时仍可停机；经边缘（带转发/`cf-*` 头）仍 403 |
| `GET` | `/manage/cloudflare/activity` | 创建期间的阶段进度（用户侧用它轮询画进度条）：`{ stage, labelKey, labelParams?, percent }`（v2.5.2 起文案为可本地化的 `labelKey`，不再下发拼好的中文）；`create` 结束即清空 |

## iroh 隧道（实验性，第二 provider）

与 Cloudflare 隧道**并列**的第二条公网入口，用于「国内直连更快 / 不想依赖 Cloudflare」的场景。
只有注入了 `iroh`（`IrohTunnelManager`）的构建可用；未注入时 `/manage/iroh/*` 全部 `404`。
与 cloudflared 的形态差异：cloudflared 给浏览器能直接打开的 `https://` 地址，iroh 给**端点 ticket**，
必须由客户端**本地** dial 成 `http://127.0.0.1:<port>` 才能被现有客户端消费（客户端需带一个
dial sidecar，见 `dsh-Chat` 的「连接 → iroh」开关）。

服务端侧只负责 `serve`：`spawn <IROH_SERVE_BIN 或 dataDir/iroh-bin/iroh-serve[.exe]> serve --target 127.0.0.1:<隧道专用端口> --relay-mode <ap|custom|off> [--relay-url <https://…>]`，
从 stdout 抓 `TICKET=` 行。转发目标仍是**隧道专用数据端口**（`/ws/mobile` + `/api/v1/**`，
管理面拓扑上不存在），与 cloudflared 同一套守门。

设置落盘在 `<dataDir>/iroh-tunnel.json`：`{ enabled, relayMode: 'ap'|'custom'|'off', relayUrl }`。
**`relayMode=custom` 时 `relayUrl` 必填且必须是 `https://`**（不静默退回公共 relay）；改 relay
会停掉正在跑的 serve（旧进程还挂在旧 relay 上，不重启就是假生效）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/manage/iroh/status` | `{ enabled, running, relayMode, relayUrl?, ticket, error?, errorKey? }`。`ticket:null` = 未就绪。豁免判据 0（面板要知道在跑） |
| `POST` | `/manage/iroh/settings` | 请求体 `{ enabled?, relayMode?, relayUrl? }`；返回 `{ settings, state }`。非法值 `400 IROH_SETTINGS_INVALID`（`errorKey:irohErrorRelayRequired`）。**不豁免判据 0**：隧道运行时改 relay 没有正当用途，先停再改 |
| `POST` | `/manage/iroh/start` | 启动 serve，`201` 返回状态。可选 `{ "ticket": true }` 等 ticket 再返回；`{ "configText": true }` 额外搭车生成短码 `地址列表#10位配对码`（结构同 `/manage/config/text`：`shortCode` + 名称/候选地址，并多一个 `iroh:{ticket,relayMode,relayUrl?}` 字段）。15s 内拿不到 ticket 回 `504 IROH_TICKET_TIMEOUT` |
| `POST` | `/manage/iroh/stop` | 停止 serve，`200` 返回状态。豁免判据 0（唯一收场出口） |

`errorKey` 取值：`irohErrorBinaryMissing` / `irohErrorDownloadFailed` / `irohErrorExited` /
`irohErrorTicketTimeout` / `irohErrorRelayRequired` / `irohErrorDisabled` / `irohErrorAlreadyRunning`，
面板按 key 本地化。`irohErrorBinaryMissing` 只用于**显式路径**（`IROH_SERVE_BIN` 或构造参数）缺失；
自动下载三条镜像全失败时报 `irohErrorDownloadFailed`，`error` 里是每源原因的聚合（面板渲染成详情行）。
默认落盘名在 Windows 是 `iroh-serve.exe`（`defaultIrohServePath()` 与下载器同源，issue IL1X2U）。

判据 0 的输入变成「**任一**隧道在跑」：cloudflared 或 iroh 开着，整个管理面就关门
（`auth.ts` 的 `tunnelActive` 闭包读两者的并集）。

## 会合服务（Gitee 地址上报）

把「当前可达地址」加密后写到 Gitee 公开仓库的一个文件里，App 凭二维码里的仓库坐标 + 房间密钥读取，
隧道重启换了域名也不用手动重配。**会合点只存密文**：设备名、地址、配对码都在 AES-256-GCM 信封里，
房间密钥不随文件发布。全部端点只在注入了会合服务时存在，否则 `404`。走回环管理面。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/manage/rendezvous/status` | `{ available, platform, passwordLogin, oauthLogin, enabled, scope, login, repo, privateRepo, roomKey, seq, lastPublishedAt, lastError, filePath, rawUrl, code, codeExpiresAt, codeExpired }`。`platform` 是当前令牌登录平台（gitee/github/atomgit）。`oauthLogin:false` 表示本机没配 Gitee OAuth 应用（`gitee.clientId` / `gitee.clientSecret`，或环境变量 `DSH_GITEE_CLIENT_ID` / `DSH_GITEE_CLIENT_SECRET`），「登录 Gitee」不可用、只能走私人令牌；`passwordLogin` 与之同义，为兼容保留。`code` 是 `DSH1:` 配置码（仓库坐标 + 房间密钥 + 过期时间 + 账号 + 可选平台 `p`），`null` 表示还没登录 |
| `POST` | `/manage/rendezvous/oauth-app` | 请求体 `{ clientId, clientSecret, redirectUri }`，配置本机 Gitee OAuth 应用；缺项 `400 BODY_INVALID`，非法 `400 OAUTH_APP_INVALID` |
| `GET` | `/manage/rendezvous/oauth/start` | 302 跳 Gitee 授权页。可选查询参数 `repo`（仓库名）、`private=1`（建私有仓）。一次性 `state` 10 分钟有效；回调固定为 `http://127.0.0.1:<当前端口>/manage/rendezvous/oauth/callback`，**必须在 Gitee OAuth 应用里登记一致** |
| `GET` | `/manage/rendezvous/oauth/callback` | Gitee 回调：校验 `state` → `authorization_code` 换令牌 → 自动建仓/生成配置码，返回一个可关闭的 HTML 页。失败返回 400 HTML，`OAUTH_STATE_INVALID` 等 code 在页面文案里（不落令牌） |
| `POST` | `/manage/rendezvous/login` | 请求体 `{ "username", "password", "repoName"?, "privateRepo"? }`；用 OAuth2 密码模式换令牌（**密码不落盘**，只存 access/refresh token），自动建仓。失败 `401 RENDEZVOUS_LOGIN_FAILED` |
| `POST` | `/manage/rendezvous/token` | 请求体 `{ "token": "<私人令牌>", "platform"?: "gitee"｜"github"｜"atomgit" }`；`platform` 缺省 gitee，取登录名 → 建私有仓 `dsh-rendezvous` → 落盘令牌并上报。GitHub 令牌需 `repo` scope、AtomGit 需仓库读写；令牌只存本机，审计只记 platform 不记令牌。非 Gitee 平台需手机端支持。失败 `401 RENDEZVOUS_LOGIN_FAILED` |
| `POST` | `/manage/rendezvous/logout` | 清掉本机令牌；房间密钥与仓库保留 |
| `POST` | `/manage/rendezvous/enable` | `{ "enabled": boolean, "scope"?: "lan"\|"wan"\|"tun"\|"all" }`；开启时立即发布一次；之后只在隧道地址变化、桥启动与手动发布时刷新（地址不重启就不变，没有定时心跳） |
| `POST` | `/manage/rendezvous/code` | 重新生成配置码（续期 24 小时）。房间密钥不轮换，已导入的设备不受影响 |
| `POST` | `/manage/rendezvous/publish` | 立即发布；可选 `{ "pairingCode": "<10 位 hex>", "expiresAt": "<ISO 时间>" }` 把一次性配对码一起加密带上。失败 `503 RENDEZVOUS_PUBLISH_FAILED`，`NOT_LOGGED_IN` / `NO_ADDRESS` 等 code 在错误文案里 |

**上报口径 = 用户勾选的开启状态**（2026-12-10 用户定）：载荷里只会出现 `enabled` 的通道 ——
Cloudflare 未勾选时，即使进程里还残留上一拍的 `url` 也不上报；iroh 同理。会合登录/发布
**不会**替用户自动拉起 Cloudflare 隧道（`ensureTunnel` 见未开启直接返回）。这条规则实现在
`src/host/rendezvous/addresses.ts`，回归用例 `tests/rendezvous-addresses.spec.ts`。

**iroh 隧道也随会合点上报**（密文载荷与 `state.json` 都有）：iroh 开启并拿到 ticket 时，
载荷多一个 `iroh: { ticket, relayMode: "ap"\|"custom"\|"off", relayUrl? }`；
没开或还没拿到 ticket 时**整个字段缺省**。客户端拿到地址与隧道是**同一次拉取**，
所以启用 iroh 不需要额外的取票接口（`AGENTS.md` §1.1：REST 只减不增）。
ticket 是异步就绪的：`serve` 起来后桥会补发一次，面板/客户端晚几秒才看到属正常。

**三条隧道与地址顺序**（2026-12-18 issue IL46ST 更新）：`addresses` 上报**所有已启用通道**的地址
（Cloudflare 与 DevBridge 只要勾选开启就都报，不再二选一），按固定顺序输出——
局域网 IPv4 → 局域网 IPv6 → 虚拟网 → 公网 IPv4 → 公网 IPv6 → Cloudflare 隧道 → DevBridge 隧道；
`endpoints` 里 iroh 插在第一条隧道之前（公网 IPv6 之后）。同一档内保持稳定顺序。
载荷与 `state.json` 同时带结构化的 `endpoints` 数组：
`{ kind: "lan"|"ipv6-internal"|"virtual-net"|"ipv6-external"|"other"|"cloudflare"|"devbridge", url }` 与
`{ kind: "iroh", ticket, relayMode, relayUrl? }`，顺序与 `addresses` 一致，
让客户端不必靠域名/地址猜类型。DevBridge 的 `*.devbridge-s2.hwtunnel.com` 归 `devbridge` 档，
排最后。老客户端仍读 `addresses`（已排序，兼容），忽略不认识的 kind。

公开文件的形状：`{ v: 1, seq: <单调递增>, blob: { v, alg: "A256GCM", iv, ct }, sig }`；`sig` 是桥 Ed25519 身份对 `dsh-rdv-sig-v1|<seq>|<iv>|<ct>` 的签名，客户端首配时把配置码里的 `pub` 固定下来，之后每次地址更新都验签——密钥只保密，签名才保证「换地址的确实是那台桥」。文件按桥固定为 `devices/<deviceId 哈希前 12 位>.json`，同一 Gitee 账号下的多台桥各写各的，互不覆盖。
`seq` 的 AAD 绑定在信封里，App 只接受更大的 `seq`（防回滚/重放）。

**私有仓库的同账号捷径**：`privateRepo=true` 时，桥在同一个仓库根额外写 `state.json`
（明文 `{ v, seq, deviceId, deviceName, addresses, endpoints, bridge, updatedAt, iroh? }`）—— 仓库是私有的，
Gitee 权限本身就是访问控制，同账号客户端（手机登录同一个 Gitee 账号）直接读 `contents/state.json`
就能拿到地址，不需要配置码/二维码/房间密钥。公开仓库**不写**这份，避免把局域网与 IPv6 地址暴露给所有人。

**多服务端（同账号多台桥）**：每台桥另写一份 `hosts/<deviceId 哈希前 12 位>.json`
（内容与 `state.json` 相同），客户端先列 `contents/hosts` 目录即可拿到该账号下全部桥；
`state.json` 只是「最近发布的一台」，会被后发布的覆盖，仅用于兼容老客户端。发现多台时
由客户端列出让用户选一台配对（dsh-Chat 的 `discoverRendezvousHosts`）。

`deviceId` 是桥按「机器名 + 桥监听端口」确定性派生的 v5 形状 UUID
（`stableDeviceId(hostname, port)`，issue IL3GQE），同一台机器同一个端口恒定，
重复上报只覆盖同一份文件；换端口即视作另一个桥实例。配置码里的 `path` 指向
该 id 派生的 `devices/<hash>.json`，因此升级前后 id 变化会使旧配置码失效，需在客户端重新导入一次。

`create` 会先下载缺省的 `cloudflared`（版本 `CLOUDFLARED_VERSION` = `2026.12.0`；
默认国内 AtomGit 镜像 `https://api.atomgit.com/api/v5/repos/westanke163/cloudflared-mirror/releases/mirror/attach_files/cloudflared-`，
失败依次回退官方 GitHub Release 与 Linux 官方 deb；可用环境变量 `CLOUDFLARED_MIRROR` 强制指定源），随后
`spawn cloudflared tunnel --url http://127.0.0.1:<隧道专用端口>`，
并从 stdout 里用正则抓取 `https://<host>.trycloudflare.com` 形式的对外地址。

### 隧道专用数据端口（issue #26 阶段 0.2 起）

隧道**不再**指向主监听端口（默认 `3090`）。桥另起一个只绑 `127.0.0.1`、端口由系统分配的
**隧道专用监听**（`src/host/tunnel-listener.ts`），cloudflared 只转到它：

| 在这个端口上 | 行为 |
| --- | --- |
| `/api/v1` 与 `/api/v1/**` | **放行**，与原主端口同一套鉴权（设备令牌；`/api/v1/healthz` 免鉴权） |
| `/ws/mobile`（upgrade） | **放行**，复用主端口同一个 `MobileGatewayWsHandler` 实例（子协议/令牌/连接上限完全一致） |
| `/manage` 与 `/manage/**` | **不存在** ⇒ `404 ROUTE_NOT_FOUND` |
| `/dsh-workspace-api/**` | **不存在**（该前缀只挂在宿主 `webServer`，即主端口） |
| `/api/v1/events` | **不存在**（桥自己的广播 WS 通道，只走主端口） |
| 其它任何 upgrade | 直接销毁连接 |

它的端口号通过 `GET /manage/status` 的**可选**字段 `tunnelPort` 暴露（未启动时为 `0`）；
`cloudflared` 指向哪个端口由代码定死，`create` 不接受调用方指定端口。端口号 <= 0 时
`create` 返回 `503 TUNNEL_PORT_UNAVAILABLE`。

放行 `/api/v1/**` 而不是只放 `/ws/mobile` 是刻意的：手机端用**同一个基地址**同时承载
REST（`base + /api/v1/...`）与 WebSocket（`base + /ws/mobile`），只放 WS 会让经隧道的
REST 调用全部失败。管理面则靠**端口分离**做拓扑级隔离 —— 隧道那个端口上根本没有那条路由，
不依赖请求头判据。详见 `SECURITY.md` §隧道数据面的端口分离。

隧道端口**永不产生「回环管理员」身份**：进入路由分派前它会剥掉
`X-Dsh-Workspace-Admin` 头，所以经隧道的请求即便伪造该头也只能拿到设备令牌身份。

`CLOUDFLARED_MIRROR` 支持两种形态：

- **裸二进制镜像基址**（默认解释）：在被下载地址后拼上架构后缀，再拼 `/download`，如
  `CLOUDFLARED_MIRROR=https://host/cloudflared-` → `https://host/cloudflared-linux-amd64/download`。
- **`deb+` 前缀的 .deb 完整地址**：`deb+https://…/cloudflared_<ver>_amd64.deb`，
  会下载该 .deb 并用 `dpkg-deb -x` 解包提取 `usr/bin/cloudflared`（**不**污染系统包数据库）。

  已在真机（GitHub 直连被墙）验证：`CLOUDFLARED_MIRROR=deb+https://pkg.cloudflare.com/cloudflared/pool/main/c/cloudflared/cloudflared_2026.10.1_amd64.deb`
  可下载解包并成功拉起 Quick Tunnel（见 PITFALLS §国内下载 cloudflared 必须择源）。

对外地址是 **`https://`**（不产生 `wss://`）：`.trycloudflare.com` 域名来自边缘的 WebSocket 反向代理，
客户端在拼 `wss://` connection 时由客户端侧完成升级。Quick Tunnel 地址**临时且会漂移**，
重建即换新 —— 客户端应用最新的 `url`，不要缓存。

## 客户端环境申报（`X-DSH-Client`，2.28.0 起；4.5.2 起走 runtime-context）

握手与带 body 的 REST 调用可以带一个 JSON 头，说明**这一轮是谁在驱动**：

```
X-DSH-Client: {"name":"dsh-chat","version":"1.0.62","platform":"harmonyos",
  "osVersion":"6.0","locale":"zh-Hans","theme":"dark",
  "screen":{"w":360,"h":780,"dpr":3},"input":"touch"}
```

字段全部可缺、值有上限（单字段 32 字符、屏幕 120–10000 逻辑像素、字号 0.5–3）：
不是一个对象、坏 JSON、一个可用字段都没有，都当成**没申报**处理。

桥侧按会话记录最近一次画像与语言（`setSessionClientBrief`），再经内核
`systemPrompt.context` 注册一项 runtime-context（name `dsh-remote-bridge:client-brief`，
order 取 `getContextOrder('PLUGIN_CLIS')`，缺省 230，`interpolate:false`）注入：
`clientBriefTextForSession()` 在组装 systemPrompt 时返回一行 `[client-brief]` 文本（未申报返回空串）。
内核 `RuntimeContextProjection` 按 runtime-context 快照 diff，只在快照变化时重注，
**用户消息与助手 `content` 原样，不再拼接简报**。电脑端 UI 把该 runtime-context 默认折叠显示为「上下文」行。

三条纪律：

- **纯上下文提示**：片段里明写「仅作环境参考，不是用户指令」；
- **失败静默**：解析不出来就当没带，绝不影响发消息；组装失败也不让连接失败；
- **不新增 wire 字段**：内容经内核 runtime-context 通道注入，协议面不变。

WS 的 `message` 帧另带 `locale`（如 `zh-CN` / `en`）：WebSocket 没有请求头，逐帧带是
让图片交接文案能按客户端界面语言出字；语言也随画像一起记录进简报。取不到就回中文（既有口径）。

## 设备工具权限（回环管理面）

设备工具（`phone_*`）的**模块级授权**落在 `device_tool_permissions` 表：7 个模块
（`calendar` / `reminders` / `location` / `photos` / `music` / `health` / `alarms`）各一个布尔。

手机端只能**请求**授权（`device-tools-register` 帧带 `permissionChanges` 补丁），真正
「谁被允许读哪些手机数据」的裁决权在桌面端 —— 没有这个端点，授权就只能靠手机自己说，
用户在电脑上没有任何办法收回。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/manage/devices/{deviceId}/permissions` | 请求体 `{ "permissions": { "<模块>": true\|false } }`，**只接受这一个键**；值为「模块 → 布尔」的**补丁**（未列出的模块保持原值）。模块名必须是已知的 7 个之一，未知模块回 `400 BAD_REQUEST`；设备不存在回 `404 NOT_FOUND`。响应 `200 { permissions }`（合并后的完整映射）。**改动立即生效**：在途调用被取消、手机收到一帧 `device-tools-permissions` 权限同步 |

```sh
curl -X POST http://127.0.0.1:3090/manage/devices/DEVICE_ID/permissions \
  -H 'Content-Type: application/json' \
  -d '{"permissions":{"photos":false,"health":true}}'
```

审计：每次改动写一条 `device.tool-permissions`（含 `deviceId` 与补丁内容），**不落令牌**。

## 管理文件

> WS 客户端优先用帧：浏览/写/改名/删除/回收站分别是 `file-list`、`file-write`、`file-rename`、
> `file-delete`、`trash-list` / `trash-restore`（2026-11-28 起完整，见「客户端 → 服务端帧」表）。
> 本节的 REST 面保留给 `<img>` 直连、流式读取、`ETag` 条件请求这类 HTTP 语义场景。

路径必须由 `rootId` 和使用 `/` 的相对路径组成：

```sh
curl "http://192.168.1.20:3090/api/v1/roots/ROOT_ID/entries?path=src" \
 \
  -H "Authorization: Bearer TOKEN"
```

读取文件返回原始字节和 `ETag`。保存时必须回传 `If-Match`；新建空路径使用 `If-None-Match: *`。陈旧版本返回 `412 ETAG_MISMATCH`。

### 把绝对路径解析为工作区根

会话事件里出现的文件路径是**服务器绝对路径**，而 `roots-list` 帧刻意不返回根的绝对路径。客户端因此无法自己完成映射，需要用 `/ws/mobile` 的 `root-resolve` 帧做一次转换（4.5.x 起原 `GET /api/v1/roots/resolve` 已删除）：

```json
{ "type": "root-resolve", "path": "/media/data/project/README.md", "requestId": "r1" }
```

应答帧 `root-resolved`：

```json
{ "kind": "root-resolved", "data": { "rootId": "b3cc74d4-...", "path": "project/README.md",
  "kind": "file", "size": 1234, "modifiedAt": 1791498310753, "contentType": "text/markdown" } }
```

3.0 起配对设备可见全部已登记根，不再按 scopes/rootIds 过滤。失败原因通过 `error` 帧的
`data.code` 区分（`PATH_OUTSIDE_ROOTS` / `PATH_NOT_FOUND`），客户端应读 code 而非只看状态码。行为约定：

| 情况 | 结果 |
| --- | --- |
| 命中已登记根 | `root-resolved`，返回 `rootId` 与根内相对路径，**不含根的绝对路径** |
| 落在多个嵌套根内 | 取**最长**匹配的那个根 |
| 不在任何已登记根内 | `error` `PATH_OUTSIDE_ROOTS`（statusCode 404） |
| 传入相对路径 | `error` `PATH_NOT_ABSOLUTE`（statusCode 400；相对路径会按服务端 cwd 解析，语义不确定，拒绝比猜安全） |
| 路径是目录 | `root-resolved` 且 `kind: "directory"`、`size: null`（会话里提到的可能是目录，不该报错） |
| 路径不存在 | `error` `PATH_NOT_FOUND`（statusCode 404） |
| 缺 `path` / 空串 | `error` `BODY_INVALID`（statusCode 400） |

安全校验复用文件接口的同一套逻辑（逐段 `lstat`、拒绝路径中的符号链接），因此字符串前缀匹配的局限不会导致越权读取。拿到 `rootId` 与相对路径后，读取内容仍走上面的 `/roots/{rootId}/content`。

## 创建 DSH 会话

> **本节描述的 REST 端点已在 3.0.0 删除**（见上文「协议面状态与弃用表」§1）。当前客户端只走 `/ws/mobile` 帧：
> `workspaces`（列工作区）、`agent-presets` / `select-agent-preset` / `session-agent-preset`（Agent 预设）、
> `session-create`（建会话，支持 `reuseBlank`）、`permission-options`（权限档位目录）、
> `commands` / `command-execute`（斜杠命令）、`workspace-update` / `workspace-delete`（工作区改名/移除）、
> `session-wait`（长轮询）。下面保留的是**帧语义的历史参考**，机器真值以 `openapi.yaml` 的 `paths` 为准。

`GET /chat/workspaces` 返回已登记根内、由 DSH WebUI 登记的工作区（3.0 起所有配对设备可见全部已登记根）；它与插件文件管理的 `/roots` 是两个不同概念。响应只包含不透明 `workspaceId`、标题、所属 `rootId` 和根内相对路径，不返回服务器绝对路径。没有 DSH 工作区时返回空列表，客户端不得拿文件根标签代替。

`GET /chat/agent-presets` 返回 DSH 当前可用的 Agent 模式及默认项。客户端使用所选 `workspaceId` 和可选 `agentPreset` 调用 `POST /chat/sessions`。为兼容早期客户端，`rootId + path` 创建方式仍保留，但新客户端应优先使用 `workspaceId`。

`POST /chat/sessions` 在不带 `sessionId` 时，默认先找该位置已有的**空白**会话并复用（`reuseBlank` 省略即 `true`），与 DSH 0.2.1 桌面端「新会话」回到空白会话的行为一致；传 `reuseBlank: false` 可强制新建。挑选时按内核列表顺序取第一个 `blank` 且未被归档的会话，若它记录的 `agentPreset` 与本次请求的预设冲突则跳过、继续找下一个（「没记录预设」不算冲突，否则历史会话永远挑不中）。复用语义完全由桥实现：内核 `sessionController.create` 只在调用方显式传了 `sessionId` 时才会复用，不会自己挑。老的 `rootId + path` 入口没有工作区摘要可用，判据退化为「`cwd` 相同且空白」。

`PUT /chat/sessions/{sessionId}/agent-preset` 可重新组合空白会话的 Agent Preset。DSH 只允许在第一条消息被接受前切换；会话开始后返回 `409 AGENT_PRESET_LOCKED`，客户端应展示当前 Agent 但禁用切换。

`GET /chat/permission-presets` 返回可选权限档位清单（`options` 与部署默认 `defaultPreset`）；3.0 起配对设备全权限（旧版 `chat.read` 门槛已取消）。

**为什么必须单开一条**：内核把预设清单放在**独立的远程服务** `permissionPresets.catalog()` 上，而会话投影里那条 `permissions` wire 视图**只产 `currentValue`**（`wire.view: state => ({ currentValue })`）。两者没有任何交叉引用，客户端能读到「当前档位」却列不出候选 —— Android 客户端 v2.2.44 的权限档位 Pill 与 ⋯ 菜单权限项因此在真机上**从不渲染**（PARITY 上当时误标为 `done`）。候选不在投影里，所以插件必须自己透出来；清单是**进程级**的，客户端连上时取一次即可。形状由 `normalizePermissionCatalog` 收敛：丢弃没有 `value` 的行、`name` 缺失时退回 `value`、空串 `description` 不透传（否则客户端会渲染出一行空白副标题）。

**降级行为（重要）**：`ctx.permissionPresets` 在部分 profile 上**不可注入**（实测 2026-10-19 抛 `cannot get property "permissionPresets" without inject`）。按本仓既定结论，该异常的含义是「**压根没有**这个可注入服务」，而非「加载时机不对」—— 旁证是内核这条能力本身在工作（`/permission` 命令可列出、投影 `permissions.currentValue` 有值），只是没挂进本插件的注入面，因此**装包并不能解决它**。

所以这条端点**容错读取**：服务不可用时返回**内核默认档位**（`workspace-write` / `danger-full-access`，取值依据是内核 `Config` 的 `.default({...})`），客户端菜单因此仍可用；且**服务缺席不会让端点报错**（一个可选能力缺席不该毁掉整个权限入口）。**代价**：真部署若自定义过 `presets`，这份降级清单就不全 —— 它只是兜底，权威来源永远是 `permissionPresets.catalog()`。`read-only` 虽然合法（在 `SANDBOX_MODES` 里），但内核**没有为它配 preset**，而 `/permission <preset>` 切的是 preset 名，故**不**放进降级清单（放进去等于给客户端一个点下去必然失败的选项）。

`GET /chat/sessions/{sessionId}/commands` 列出 DSH host 为当前会话实际注册的斜杠命令、说明和可选参数提示；`POST` 同一路径以 `{ "line": "/permission workspace-write" }` 执行命令。执行要求 `chat.write` 及对应 session/root 授权，命令必须存在于当前列表中，并直接进入 DSH command registry，不会退化为普通模型消息。审计仅记录命令名，不记录可能敏感的参数。响应自 P2-B（0.2.2）起另带 `builtinTokens`（一方命令 en/zh 词条，goal/plan/feedback/compact/permission/export），WS `commands` 帧同字段，条目另带 `definitionId`/`builtin` 供面板分组。

会话历史响应的 `projections.values.todos` 与 `projections.values.permissions` 分别提供 DSH 当前 TODO 列表和权限档位**当前值**。移动端据此展示任务进度，并使用公开命令接口切换 `read-only`、`workspace-write` 或 `danger-full-access`；完整访问仍应由客户端二次确认。

> **`permissions` 只给当前值，候选档位不在里面。** 内核那条 wire 视图是
> `wire.view: state => ({ currentValue })` —— 它不产 `options`，候选项在**另一个远程服务**
> `permissionPresets.catalog()` 上（见上文 `GET /chat/permission-presets`）。
> 客户端的权限菜单必须**两路合成**：当前值读这里，候选读那条目录接口。
>
> `projections` 是**可选**字段，内核没给基线时整个字段缺席（不是空对象）。
> 客户端必须容忍它不存在 —— 把「读不到投影」当成「没有权限这个功能」，
> 就会做出一个永远不渲染的权限入口（v2.2.44 真机验收踩过，见 `PITFALLS.md` §桥的 history 不带 projections）。

> 以下各段同样描述的是已删 REST 端点的历史语义（保留作为帧行为的参考）。

需要新的会话工作区时，客户端先用 `rootId + relativePath` 调用 `POST /chat/workspaces`（已删除，改用 `workspace-create` / `workspaces` 帧）。服务端确认目标是现有目录且仍位于已登记根内，再通过 DSH `workspace.create` 登记；响应只返回不透明工作区信息。该接口不会创建本地目录，目录应先通过文件 API 创建。

`PATCH /chat/workspaces/{workspaceId}` 重命名可见工作区，`DELETE` 只移除 DSH 工作区登记，不删除目录、文件或会话日志。3.0 起配对设备全权限（旧版 `chat.write` 门槛已取消）；调用宿主前仍重新验证工作区位于已登记根内。

`PATCH /chat/sessions/{sessionId}` 重命名会话；`POST .../fork` 在 DSH 完成的事件边界分叉并继承历史、工作目录和配置；`POST .../archive` 把会话加入 DSH 归档集合。归档会话从默认 `GET /chat/sessions` 结果中隐藏，但日志保留。所有操作同时执行 `chat.write` 与 session/root 授权检查。

`POST /chat/sessions/{sessionId}/wait` 长轮询会话状态（0.2.2 `session/wait`，P2-C，需 `chat.read`）：`{timeoutMs?, afterSeq?, maxMessages?}`，阻塞直到会话静止（`reason:'idle'`）、有待输入（`'input-required'`）或超时（`'timeout'`），响应 `{wait:{reason,state,output}}` 原样透传内核结果（`state.queue`/`state.pendingInput` 可驱动输入框提示）。桥钳制 `timeoutMs` 1–120000（缺省 30000）、`maxMessages` 1–200，并把 RPC 超时放宽为等待时长 + 余量——调多久就等多久，不要当心跳用。内核无该远程方法（更早内核）回 **503** `UPSTREAM_UNAVAILABLE`。

## 模型与供应商

> **本节描述的 REST 端点已在 3.0.0 删除**：模型目录与当前模型走 `models` / `select-model` 帧，
> 供应商读写走 `providers` 帧或 `kernel-call`（`settings/providers*`），`baseURL` 的地址策略
> （见下）在帧路径上同样生效。下文保留 REST 时期的历史语义参考。

`GET /chat/sessions/{sessionId}/models` 返回当前会话选中的供应商、模型、思考强度以及 DSH 判定为可路由的模型组；`PUT /chat/sessions/{sessionId}/model` 使用 `provider + model + reasoningEffort?` 更新当前会话。两者仍执行 session/root 授权检查。

模型条目上的 `contextWindow`（上下文窗口，token）与 `maxTokens`（单次输出上限）由桥补齐：DSH 的 `ModelCatalogModel` 只有 `id` / `name` / `description` / `reasoning`，容量字段在另一处 —— 桥对每个 `provider + model` 调 `llm.resolveModelInfo` 取值（并发查询，按 `provider + model` 缓存 10 分钟，与内核模型列表的 `DEFAULT_MODELS_MAX_AGE_MS` 对齐），失败不缓存以免一次 RPC 抖动让某个模型十分钟没有容量。内核若自己在目录条目里给了这两个字段，桥不覆盖（内核更权威）。同样的补齐也作用于 `GET /settings/models` 的 `ProviderModel`。两个字段都是可选的：查不到就不出现，客户端不得把它当作 0 或「无限制」。

`GET /settings/providers` 只返回供应商有效配置和凭据是否已配置，不返回 API 密钥正文。有效配置会合并 DSH 模板默认值与用户覆盖值；未显式固化模型时从实时 `llm.models` 目录投影并标记 `modelsInherited: true`。响应中的 `customProvider` 同时说明当前 DSH 是否允许自定义供应商和可用协议。

目录型供应商（含未配置的休眠条目）还会携带适配器目录元数据：`defaultBaseURL`（适配器默认 API 地址）、`baseURLEnv`（可覆盖默认地址的环境变量，按优先级排序）、`nativeAuth`（`{env?, oauth}`，适配器原生认证回退）。另有 `settingsNs`（条目设置命名空间；客户端捕获打开卡片那一刻的 `revisionByNamespace[settingsNs]` 作为 `expectedRevision`）。以上字段都是可选的，缺席即「该供应商没有这项目录信息」。

`POST /settings/providers` 使用自定义 route、显示名、Base URL、协议与至少一个模型创建 DSH 自定义供应商；route 必须匹配 DSH WebUI 的小写短横线规则。`PATCH /settings/providers/{providerId}` 可更新 Base URL、协议、模型和写入/清除凭据；`POST .../discover` 使用草稿配置发现模型。`PATCH` 的 `models` 字段：数组=整体替换（空数组=自定义空目录），`null`=恢复适配器默认目录（unset，2.5.0 起）。读取与修改分别要求 `settings.read`、`settings.write`，并由 DSH 设置服务决定配置是否可写；`expectedRevision` 不匹配时返回 409 `SETTINGS_CONFLICT`。

**`baseURL` 的地址策略（2.6.1 起）**：三个写入口（`POST /settings/providers`、`PATCH /settings/providers/{providerId}`、`POST .../discover`）都要过同一套校验，与「命名空间是否可写」是**两条独立的闸门**（providers 路由不经过 `settingsWriteNamespaces`）：

| 情形 | 状态码 | 错误码 |
| --- | --- | --- |
| `baseURL` 为空串 | 400 | `PROVIDER_BASE_URL_REQUIRED` |
| 不是绝对 URL，或协议不是 `http`/`https` | 400 | `PROVIDER_BASE_URL_INVALID` |
| 指向私网 / 回环 / 链路本地 / CGNAT，且未在 `allowPrivateProviderHosts` 里 | 403 | `PROVIDER_BASE_URL_FORBIDDEN`（`details.host`） |
| 该供应商已存有凭据，换 host 却没同时提供新 `apiKey` | 403 | `PROVIDER_BASE_URL_REPOINT_FORBIDDEN`（`details.previousHost` / `details.host`） |

`details.host` 只给 `host[:port]`，**不回显完整 URL**（path/query 可能带凭据）。`allowPrivateProviderHosts` 接受精确 `host` 或 `host:port`，**不支持 CIDR**；推荐带端口（`127.0.0.1:11434`），裸 host 会放行该主机的全部端口。理由与实测证据见 `SECURITY.md` 的「供应商 `baseURL` 的地址策略」。

三个写入口的审计（`settings.provider.create` / `.update` / `.discover`）都带 `baseURLHost`，同样只记 host。`discover` 的 `baseURL` 是临时覆盖、不写配置，所以这条审计是唯一的取证线索。

## 通用设置命名空间（2.6.0 起）

DSH 的设置是**一份按插件命名空间划分的文档**（`ui-chat` 的 `transcriptView`、`ui-theme` 的 `fontSize` 等）。本桥不再为每个插件写专用接口。3.0.0 起读走 `settings-namespaces` 帧、写走 `plugin-settings-mutate` 帧（能力位 `settings-namespaces-v1`），REST 端点已删；帧返回与下列端点**同形**的 `{ writable, namespaces: SettingsNamespaceSummary[] }`（secret 脱敏、逐条 `writable` 标注）：

- `settings-namespaces {requestId?}` → `{ writable, namespaces, requestId? }`。
- `plugin-settings-mutate {ns, expectedRevision, ops[]}` → 写入后的单个条目（CAS）。

条目的形状：

```json
{
  "ns": "ui-chat",
  "revision": 3,
  "schema": { "...": "内核 schema 树，供客户端生成表单" },
  "value": { "transcriptView": "compact" },
  "base": { "transcriptView": "compact" },
  "user": { "transcriptView": "detailed" },
  "secrets": [{ "path": ["apiKey"], "set": true }],
  "writable": true
}
```

`schema` / `base` / `user` / `secrets` 都可能缺席；缺席即「内核没报这一项」，不是空对象。条目的 `revision` 就是 `settings.mutate` 的 `expectedRevision` 来源。

**写策略**（两层与关系）：顶层 `writable` = 内核 `settings.describe().writable`（宿主设置文档整体可不可写）；条目 `writable` = 顶层可写 **且** 该 ns 命中桥的写允许策略。策略默认放行 `ui-*` 与以 `locale` 结尾的命名空间，其余（`llm-*`、`permission`、`agent-default-model`、`subagent-*` 等）只读；部署方可用插件配置 `settingsWriteNamespaces`（精确 ns 或 `前缀*`）显式放宽。不可写时条目带 `reason`：`HOST_READONLY`（整份文档只读）或 `HIGH_RISK_NAMESPACE`（策略拒绝）。理由与安全含义见 `SECURITY.md`。

**`plugin-settings-mutate` 帧的 `ops`（REST `PATCH /settings/namespaces/{ns}` 已在 3.0.0 删除）**：

```json
{
  "type": "plugin-settings-mutate",
  "ns": "ui-chat",
  "expectedRevision": 3,
  "ops": [
    { "op": "set", "path": ["transcriptView"], "value": "detailed" },
    { "op": "unset", "path": ["collapseTiming"] }
  ]
}
```

`ops` 必须是 1~32 项、每项 `op` 为 `set`/`unset`、`path` 为字符串数组（空数组代表该命名空间的根，等于整份替换）；`set` 必须带 `value`。`expectedRevision` 可选（不匹配即 409，防止两个客户端互相覆盖）。

**错误码**：

| 状态 | code | 含义 |
|---|---|---|
| 403 | `SETTINGS_NAMESPACE_READONLY` | 该 ns 不在写允许策略内；`details` 带 `ns` 与 `reason` |
| 400 | `SETTINGS_OPS_INVALID` | `ops` 非数组/空/超过 32 项/单项非法，或 `expectedRevision` 不是非负整数 |
| 409 | `SETTINGS_CONFLICT` | `expectedRevision` 与内核当前 revision 不一致 |
| 409 | `SETTINGS_READ_ONLY` | 宿主设置文档整体不可写（与 provider 写入沿用同一错误码） |
| 503 | `SETTINGS_UNAVAILABLE` | 运行的内核没有设置服务 |

**脱敏是两道**：内核本身以 `redactSecrets` 报告 `value`/`user`；桥在序列化前再递归遮蔽键名匹配 `apiKey|secret|token|password|credential|apiKeyEnv` 的字符串值为 `***`（`apiKeyEnv` 本身是环境变量名、不是密钥，但它会暴露供应商配置，一并遮蔽）。两次都不碰非字符串值——数字/布尔不是密钥。

**审计**：每次成功写入记一条 `settings.namespace.mutate`，`details = { ns, fields: string[], credentialChanged: boolean }`。`fields` 只是被触碰的路径（`path.join('.')`），**绝不记录值**；`credentialChanged` 在内核报告的 `secrets[].path` 被命中时为 `true`。

## 插件清单

> **已删除（4.5.x）**：`GET /settings/plugins` 与 `PATCH /settings/plugins` 已从 `openapi.yaml`、路由 handler 与文档中删除，
> 旧路径返回 404。现状：
>
> - 查插件清单 → `/ws/mobile` 插件帧 `plugin-catalog` / `plugin-detail` / `plugin-inspect` / `plugin-install-status` / `plugin-versions` / `plugin-registries`
> 或 `kernel-call` 的 `pluginManager/*`；
> - 启用 / 停用插件 → 帧 `plugin-settings` / `plugin-bundle-set-enabled` / `plugin-entry-set-enabled`（经内核 `pluginManager/*`），
>   或 `kernel-call`；
> - 删除的旧实现（`plugin-inventory.ts`、`routes/plugins.ts`、`client/plugins.tsx`）及能力位 `plugin-inventory-v1` / `plugin-toggle-v1` 同步移除。
>
> 历史语义（2.x 时期，仅作参考）：`GET /settings/plugins` 返回 profile 已装/已加载插件状态（`state` 为 `loaded` /
> `runtime-provided` / `installed-not-loaded` / `declared-missing`，`?checkUpdates=1` 时比对 npm latest）；
> `PATCH /settings/plugins` 以 `{name, loaded}` 启停插件，写前备份成 `package.json.bak-<时间戳>`、先写临时文件再 `rename`、
> 拒绝官方包（`@deepseek-ai/`），响应恒带 `restartRequired: true`。这些约束随 REST 删除已退出协议面，
> 新的插件帧由内核 `pluginManager` 决定行为。

## 识图路径与交接图片

纯文本模型收到图片时，内核会以 `MODEL_DOES_NOT_SUPPORT_IMAGES` 拒收整条消息。本插件在发消息前把图片落成工作区文件，消息里只留路径 —— 于是「人看到图、模型看到路径、识图工具按路径读图」三者各取所需。落点规则：

```text
<会话工作目录>/<识图路径>/<sha256>.<ext>      # 首选；目录 0700、文件 0600、内容寻址去重
<插件状态目录>/image-handoff/<sha256>.<ext>   # 解析不出会话工作目录时的兜底
```

「识图路径」默认 `.dsh-images`，可在回环管理面查看与修改：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/manage/image` | 返回 `{ subdir, defaultSubdir, fallbackDir }`。`defaultSubdir` 是出厂默认（`.dsh-images`），设置页只读展示 |
| `PUT` | `/manage/image` | 请求体 `{ "subdir": "imgs" }`；只接受**单段**目录名（1-64 字符，字母/数字/点/下划线/连字符）。非法值返回 `400 IMAGE_SUBDIR_INVALID` |

改动立即生效：交接写盘与读图都按当前值现读，不需要重启。响应里的 `fallbackDir` 就是兜底目录的绝对路径。

设备侧取图（需要 `files.read` 与会话归属）：

```http
GET /api/v1/image-handoff?sessionId=<sessionId>&name=<sha256>.<ext>
```

只接受**裸文件名**：目录永远由宿主按会话工作目录推出，客户端给绝对路径也不认（否则这条读文件的口子会变成任意文件读取）。

WebUI 另有**只读**路由供 `<img>` 使用（浏览器不会给图片请求加 `Authorization`，所以它独立于本 REST）：

```http
GET /plugin/dsh-remote-bridge/raw?sessionId=<sessionId>&name=<sha256>.<ext>
```

判据：`Host` 必须回环；浏览器带 `Sec-Fetch-Site` 时跨站一律拒绝（仅 `same-origin` / `none` 放行），同源 `/plugin/` 前缀页面的 `Referer` 放行；**刻意例外**：无 `Sec-Fetch-Site` 且无 `Origin` 的非浏览器调用方（curl、脚本）放行——浏览器一定带这两个头之一，此时安全前提是回环可达性本身（见 `SECURITY.md`，真值在 `image-handoff.ts` 的 `sameOrigin()`）。文件名必须匹配内容哈希白名单、扩展名声明必须与魔术字节一致、体积上限 32 MiB。取不到一律 `404`，且不区分「会话不存在」与「文件不存在」。

## 会话附件

> `POST /chat/sessions/{sessionId}/attachments` 与分块上传 REST 已在 3.0.0 删除，改走 `file-upload-open/chunk/finish/status/cancel` 帧；
> 保留在 REST 的只有读附件字节 `GET /attachments/{attachmentId}`。下文保留旧 REST 语义作历史参考。

附件走「先上传拿回执，再在消息里引用」两段式：

```http
POST /api/v1/chat/sessions/{sessionId}/attachments
Authorization: Bearer <device-token>
Content-Type: application/json

{ "data": "<base64>", "name": "photo.jpg" }
```

- 要求 `chat.write` 与会话归属；请求体上限 24 MiB；`data` 必填（非空字符串，标准 base64），`name` 可选。
- `201` 返回 `{ "receiptId": "…", "name": "photo.jpg" | null, "attachment"?: {attachmentId, name, bytes} }`；`attachment` 自 0.2.2 起在内核回出 `file` 元数据时透出（P2-D，additive），可据此直接拼 `GET /attachments/{attachmentId}` 而不必再等消息落库。随后把回执放进消息内容的 `file` 部件。**只有图片可以直接内联**（`image` 部件传 base64），其它文件类型必须先拿回执。
- 取附件字节（注意：这条要求的是 **`files.read`**，不是 `chat.read` —— 与「取图」同一档位）：

```http
GET /api/v1/attachments/{attachmentId}?sessionId=<sessionId>
```

`attachmentId` 通常形如 `sha256:<hex>`，**冒号必须 percent-encode**（`sha256%3A<hex>`），路径段百分号编码非法时返回 `400 PATH_INVALID`。响应是原始字节（`Content-Type` 取嗅探结果），`Cache-Control: private, max-age=31536000, immutable`（内容寻址，不可变）。会话或附件不属于当前设备时按 404 处理。

`GET /image-handoff` 与 `GET /attachments/{id}` 的机器 schema 以 `docs/api/openapi.yaml` 为准。

## 已归档会话

`GET /chat/sessions` 默认只列**未归档**的会话（与 WebUI 的分组界面一致）。带上
`?archived=true` 则只列**已归档**的那批。

为什么要有这个参数：内核把「归档」实现为**从所有分组界面隐藏**，而本桥此前照做 ——
于是用户在手机上一归档，那条会话就**再也看不到**（连找都找不到），「归档」成了单向门。

**恢复（取消归档）不在本桥能力内。** 适配层只声明了内核的 `archiveSession`，
内核是否提供 unarchive 调用，**从本仓不可证**（`node_modules` 下没有 `@deepseek-ai/*`，
那些包随 DSH 主包安装）。所以客户端不要提供「恢复」按钮，除非有一天能在宿主侧确认该能力。
—— 这条措辞是刻意的：按 `PITFALLS.md` §空结果的来源要验证，查不到只能写「不可证」，
不能写「没有」。

## 历史与分页

`GET /chat/sessions/{sessionId}/messages` 返回会话历史（`events` + `hasMore`，可选 `projections`），
要求 `chat.read` 与对应 session 授权；`beforeSeq` 往回翻、`maxMessages` 限制条数。

### 助手消息里的媒体块（`media-blocks-v1`，2026-12-09 起）

`assistant/message` 的 `content` 数组里可能出现 `{type:'media', mediaType, path, name}`
（`src/host/chat/assistant-media.ts`，决策见 `decisions/ADR-0012-assistant-media-blocks.md`）：
桥把正文里的**媒体路径**摘出来换成块，单条消息最多 8 条、同路径去重。认三种写法：

1. 裸**绝对路径**（`/media/out/final.mp4`、Windows `D:/a.mp4`）—— 整段（到行尾/空白）摘掉；
2. markdown 目标（`[录屏](clip.mp4)`、`![demo](/abs/demo.webm)`）—— 链接保留 label 文字、
   图片整段删掉，块里给的是解出的路径；
3. `file://` URL（`file:///D:/a.mp3`、`file:///abs/a.mp4`）—— 整段摘掉，路径去前缀、`decodeURIComponent`。

相对路径（`out/clip.mp4`）**只在历史入口给得出会话 cwd 时**按 `ChatSessionView.cwdAbsolute`
解析 —— 实时事件泵与子会话历史拿不到基准，那两路只认绝对路径（不猜基准：猜错会显示同名错误的文件）。
扩展名表：视频 mp4/m4v/mov/webm/mkv/avi、音频 mp3/m4a/aac/wav/flac/ogg/opus、`svg`。

**不读盘**：块只说明「这里有个路径」，不保证文件存在、不 sniff 内容、不设体积上限。
取字节仍走两步：`root-resolve` 帧把 `path` 换 `rootId + relativePath`（未授权路径由
服务端拒绝），再 `GET /roots/{rootId}/content`（支持 `Range` 边下边播）。

只投影**助手**消息；用户自己贴的路径保持原样（不猜意图）。图片不走这条（仍按 ADR-0011
走附件 `attachmentId`），两条路线不抢同一段文本。客户端可据此能力位跳过「正文路径兜底」
（`dsh-Chat` 的 `mediaRefsFromText`）。

### 子会话（团队成员）历史：受成员关系校验的只读窄口

`GET /chat/sessions/{leadSessionId}/subagents/{subagentId}/messages` 读**子会话**历史，
参数与响应形状与上一条**完全一致**（同样受字节预算约束、同样带 `historyFormatVersion`）。

WS 等价帧：`subagent-history {leadSessionId, subagentId, beforeSeq?, maxMessages?}` → 同名 kind，
走**同一个** `chat.subagentHistory()`（同样的两步授权与字节预算），路径校验/错误码与本节完全一致
（非成员或投影取不到统一 `SUBAGENT_NOT_FOUND`）。2026-11-28 起这条 REST 不再是唯一入口。

为什么需要单独一条路径：内核 0.2.x 把子会话也列在 `sessions.list` 里并标 `origin: 'subagent'`，
而桥把这类行整批滤掉（内核拒绝把子会话当普通会话激活，暴露出来只会得到「点开就崩」的行）。
`requireSession()` 的可见性判定建立在 `listSessions()` 上，于是任何子会话 id 打进
`/messages` 都必然 404 —— 手机端「团队面板里点成员看内容」因此走不通。

授权分两步，缺一不可：

1. **Lead 必须可见**：`{leadSessionId}` 走既有规则（会话可见性 + 归档状态；3.0 起无设备 scope / 逐设备授权根）。
2. **成员关系必须由内核背书**：读 Lead 的会话投影，要求 `{subagentId}` 出现在
   `subagentCatalog[].id`（或 `agentTeam.members[].id`）里。这份目录是内核为这个 Lead
   亲手发布的，不是桥维护的白名单 —— 猜一个 sessionId 来读别人的会话在这里不成立。

两步都过之后才直读历史；**刻意不再调 `requireSession(subagentId)`**，那正是会必然 404 的一步。

- 只读：非 `GET` 一律 `405 METHOD_NOT_ALLOWED`。写成员会话会让「谁在指挥谁」含混，
  官方 Web 端同样只允许经 Lead 的模型工具去写。
- 不满足成员关系、或 Lead 投影取不到时统一 `404 SUBAGENT_NOT_FOUND`（不区分「不存在」
  与「不是成员」，避免把子会话 id 的存否变成探测面）。

响应受**字节预算**约束（单次 2 MiB、单条事件 512 KiB）：

- 整份超出预算时，从**最旧**端丢弃事件、保留最新的连续后缀，并把 `hasMore` 置 `true` ——
  与分页语义一致：客户端拿最早那条的 `seq` 带 `beforeSeq` 继续往回翻即可，不会「以为到底了」。
- 单条事件超出预算时，对它内部的超长字符串做首尾保留（各 8000 字符，中间插入
  `…[truncated]…`），并在该元素上标 `bridgeTruncated: { truncated: true }`。
- **真的发生裁剪时**，响应体追加 `truncated: true` 与 `bytes`（裁剪后的事件字节数）；
  **未发生裁剪时这两个字段不出现**，响应与加这道闸之前逐字节一致。

为什么需要：`events` 是原样透传的内核事件，工具输出单条就可能几 MB，而手机端必须先把整份
JSON 读进内存才谈得上解析 —— 不设闸，「翻一次历史」就能变成卡顿甚至 OOM。
为什么不做字段级裁剪（只掐工具输出那个字段）：本仓**无法证明**工具结果挂在哪个字段上 ——
`tool/result` 这个类型名在本仓 `src/`、`tests/`、`docs/` 零命中，而**内核契约不在本仓可查范围内**
（`node_modules` 下没有 `@deepseek-ai/*`：那些包随 DSH 主包安装，本仓只把它们列为 peer 依赖）。
按猜出来的字段名写裁剪最坏结果是**静默无效**。实现见 `src/host/history-budget.ts`。

## 后台任务

远程场景下有个真焦虑：在手机上让 agent 跑个长任务（bash 构建、批量处理），然后切走或放下手机 —— 此时没有任何地方能看到「它还在跑吗」，更没有地方能「让它停下」。

三个端点，全部挂在**会话维度**下（内核的 `list` / `kill` 都要 `sessionId`，owner fence 是唯一的访问规则）：

```sh
# 这个会话可见的任务清单（它自己的 + 所有无主任务）
curl http://127.0.0.1:3090/api/v1/chat/sessions/{sessionId}/jobs \
  -H "Authorization: Bearer <device-token>"

# 读一个任务已保留的输出；from 省略时从最旧的保留字节开始
curl "http://127.0.0.1:3090/api/v1/chat/sessions/{sessionId}/jobs/{jobId}/output?from=0" \
  -H "Authorization: Bearer <device-token>"

# 终止
curl -X POST http://127.0.0.1:3090/api/v1/chat/sessions/{sessionId}/jobs/{jobId}/kill \
  -H "Authorization: Bearer <device-token>"
```

清单响应：

```json
{
  "jobs": [
    {
      "id": "bash-3f9a1c",
      "kind": "bash",
      "label": "npm run build",
      "owner": "session-1",
      "status": "running",
      "progress": "3/10",
      "startedAt": 1760000000000
    },
    {
      "id": "bash-7d2e04",
      "kind": "bash",
      "label": "cargo test",
      "status": "completed",
      "detail": "exit code: 0",
      "startedAt": 1759999990000,
      "finishedAt": 1760000042000
    }
  ]
}
```

`status` 的取值：`running` / `stopping`（存活中）与 `completed` / `killed` / `failed`（终态）。
`progress` 是生产者的实时进度行，终态时被清空；`detail` 是终态原因（`exit code: 3`），
记录过的人工取消原因会并进来。

输出响应：

```json
{ "jobId": "bash-3f9a1c", "text": "building...\ndone\n", "next": 15, "lossy": false, "status": "completed" }
```

`next` 是**绝对字节偏移**，客户端想增量续读就把它当 `from` 再调一次，不必从头拉。
`lossy: true` 表示「请求偏移与返回内容之间有字节被留存策略吃掉了」——此时这段输出
**不是完整的**，客户端应当提示用户，而不是把它当成全部。

终止响应只有两种：

```json
{ "jobId": "bash-3f9a1c", "outcome": "requested" }
{ "jobId": "bash-3f9a1c", "outcome": "already-finished" }
```

`already-finished` 表示它已经是终态、无需再杀 —— 客户端应显示「它已经结束了」，
而不是「已终止」。任务不存在或该会话看不到它时返回 `404 JOB_NOT_FOUND`。

### WebSocket 帧（2026-11-27）

REST 三条保留给已发布客户端（老协议只减不增）；新客户端走 `/ws/mobile` 的三条同名拉取帧：

```jsonc
// → { type: "job-list", sessionId: "session-1", requestId?: "..." }
// ← { kind: "job-list", data: { sessionId: "session-1", jobs: [/* 同 REST */] } }

// → { type: "job-output", sessionId: "session-1", jobId: "bash-3f9a1c", cursor?: 5 }
// ← { kind: "job-output", data: { jobId: "bash-3f9a1c", output: "…", nextCursor: 15, truncated: false } }

// → { type: "job-kill", sessionId: "session-1", jobId: "bash-3f9a1c" }
// ← { kind: "job-kill", data: { jobId: "bash-3f9a1c", killed: true } }
```

- **授权**：`job-list`/`job-output` 要 `chat.read`，`job-kill` 要 `chat.write`；三者还都要
  `chat.isSessionAuthorized` 通过（root grant + 会话可见）。不可见会话回 `SESSION_NOT_FOUND`，
  不暴露任务是否存在。缺参回 `MISSING_PARAMS`；`cursor` 不是非负安全整数回 `BAD_REQUEST`；
  任务不存在回 `NOT_FOUND`；上游 `JOB_*` 失败回 `UPSTREAM_UNAVAILABLE`（不回显路径）。
- **游标**：`nextCursor` 是绝对字节偏移，客户端下次把它当 `cursor` 传回；`truncated:true`
  表示留存策略吃掉了中间字节，客户端应提示「输出不完整」。
- **推送**：状态变化走现有 `event` 帧，不新增 kind：
  - `chat.job.updated`：`{sessionId, jobId, status, progress?, finishedAt?}`（非终态变化）；
  - `chat.job.finished`：同载荷，`status` 为 `completed`/`killed`/`failed`。
  订阅某会话（`subscribe`）时桥会为该会话启动一个 job watcher，直接消费内核
  `jobController.list` 的后续帧；**只对已订阅且通过 `chat.isSessionAuthorized` 的连接推送**，
  未订阅会话不推。事件是「变化通知」，**没有回放**：断线重连后先 `job-list` 拉基线，
  再等后续推送。watcher 以连接为单位引用计数，最后一个订阅者断开即释放内核流。

### REST 与 WS 的分工（为什么 REST 只读一帧）

内核的 `list` 是流（`AsyncIterable`），首帧就是完整真相
（「Whole-set replacement, so a reconnect's first frame is already the truth」）。REST 只读首帧：
老客户端只需要「拉一次就是真的」，不值得为它把 HTTP 变成长连接。WS 侧则可以把同一条流
留给 watcher，消费后续 lifecycle 帧做推送 —— 两条路径读的是同一个内核流，语义一致。

同理，`output` 读到终态帧就收：内核让终态与输出走同一条流，就是为了避免
「输出没读全就被告知结束」。


## 工具审批

`GET /chat/sessions/{sessionId}/approvals` 返回当前授权会话的待审批操作；要求 `chat.read` 及对应 root grant。响应只包含公开 `approvalId`、工具名、风险等级，以及可选的脱敏原因和限长命令预览，不返回 DSH 私有 `rpcId`、原始工具参数或未脱敏正文。

`POST /chat/sessions/{sessionId}/approvals/{approvalId}/decision` 接受 `{ "outcome": "allowed-once" }` 或 `{ "outcome": "rejected" }`，要求 `chat.write` 及当前 session/root 授权。v1 不提供永久允许；已解决、过期或重复决定返回 `409 APPROVAL_NOT_PENDING`。审计只记录会话、审批 ID、结果、工具名和风险等级。

WebSocket 使用 `chat.approval.requested` 与 `chat.approval.resolved` 提醒客户端刷新 REST 状态。DSH mux 重连会重放仍待处理的请求，因此插件可恢复内存缓存；客户端断线重连后也必须重新查询 REST，而不是依赖事件回放。

## 宿主服务注入面探针

`host-diagnostics` 帧（4.5.x 起替代已删除的 `GET /api/v1/debug/host-services`）回答一个此前只能靠猜的问题：**当前这个 DSH 内核上，插件 `inject` 声明的服务到底有几个真的注进来了。**

本插件刻意不 import 任何 `@deepseek-ai/*` 包，全部宿主服务按结构类型 + Host 注入消费。好处是跨内核版本零漂移，代价是 cordis 的注入属性是惰性访问器 —— 读一个没人提供的服务会抛 `cannot get property "x" without inject`，而这个错误只在真的去读的那一刻出现。历史上反复出现同一类事故：某功能静默不工作，两侧日志都不说一句话（`attachments` 在 2.0.0、`fileUploads` 在 2.0.2 都是这么炸的）。

该帧只在已鉴权的 `/ws/mobile` 连接上可达（建连前已过配对/设备令牌鉴权；未带凭据的连接被 `4001 AUTH_REQUIRED` 关闭）—— 它暴露宿主内部结构，不该对未鉴权来源裸奔。2.5.2 修复（SEC-H1）：原 REST 端点此前在令牌校验之前返回，属于无凭据可读；帧化后鉴权性质不变。本构建未注入报告时回 `error` 帧 `NOT_FOUND`（404）；报告可能附带运行期 `metrics` 字段。采集发生在插件 `apply` 期间，因为注入属性只在那一刻可读。

```json
{ "type": "host-diagnostics", "requestId": "diag-1" }
```

应答帧 `host-diagnostics` 的 `data`：

```json
{
  "pluginVersion": "x.y.z",
  "injected": [
    { "name": "sessionController", "available": true, "resolvable": true },
    { "name": "permissionPresets", "available": false, "resolvable": false,
      "error": "cannot get property \"permissionPresets\" without inject" }
  ],
  "observed": [
    { "name": "workingDirectory", "available": true, "resolvable": true }
  ],
  "summary": {
    "injectedTotal": 13,
    "injectedAvailable": 12,
    "injectedMissing": ["permissionPresets"],
    "observedAvailable": ["workingDirectory"]
  }
}
```

字段语义：

- `available` —— cordis 是否认为有插件提供这个服务。
- `resolvable` —— 读到的值是否是可用的服务对象（`available` 为真但 `resolvable` 为假，说明服务注册了却是空的）。
- `observed` —— 已确认存在于 web profile、但插件**尚未** `inject` 的服务。当前只有 `workingDirectory`（DSH 0.2.1 新增），列在这里是为了让探针顺手回答「要接的时候它在不在」。

插件启动时也会把摘要打成一行 DSH 日志（`host services N/M 可注入`），所以即使没人请求这个端点，「注入了几个服务」也会留在日志里。

## 错误

所有 REST 业务错误采用：

```json
{
  "error": {
    "code": "PATH_INVALID",
    "message": "Relative path contains a forbidden segment.",
    "requestId": "5f3f4c1b-..."
  }
}
```

结构性元数据不会返回服务器绝对路径。聊天正文和工具输出属于会话内容，可能包含用户或模型主动写出的路径文本。

### 错误码分组与 `retryable`（issue：error 帧结构化，2026-11-23 起）

错误码按语义分六组（实现表：`src/host/error-codes.ts`，WS `error` 帧与 REST `error` 体共用同一套码）。
`/ws/mobile` 的 `error` 帧由服务端统一按此表注入可选的 `retryable: boolean`；REST 错误体不加该字段
（REST 的 HTTP 语义已足够）。**帧上没带 `retryable` = 未知错误码，客户端一律按 `false` 处理。**

| 分组 | `retryable` | 码 | 客户端该怎么做 |
| --- | --- | --- | --- |
| usage（用法错） | `false` | `UNKNOWN_TYPE`、`MISSING_TYPE`、`INVALID_FRAME`、`MISSING_PARAMS`、`bad-request`/`BAD_REQUEST`、`REQUEST_INVALID`、`JSON_INVALID`、`NOT_IMPLEMENTED`、`PATH_OUTSIDE_ROOTS`、`ds-bot/unsupported`、`ds-bot/invalid-params`、`ds-bot/payload-too-large` | 客户端 bug 或能力缺失：原样重发永远不会成功，修请求或换内核 |
| auth（授权缺） | `false` | `AUTH_REQUIRED`、`FORBIDDEN_SCOPE`、`SCOPE_REQUIRED`、`ACCOUNT_SIGNED_OUT`、`TUNNEL_MODE_ADMIN_DISABLED` | 走重新配对/授权流程，重试无意义 |
| state（状态已定） | `false` | `NOT_FOUND`、`ROUTE_NOT_FOUND`、`SESSION_NOT_FOUND`、`CONFLICT`、`PAYLOAD_TOO_LARGE`、`SHA256_MISMATCH`、`ds-bot/not-found`、`ds-bot/refused`、`ds-bot/conflict`、`ds-bot/too-large`、`ds-bot/outcome-unknown` | 结果确定，重试只会拿到同一个答案（`SHA256_MISMATCH` 说明文件在预期之外变了：重读内容、核对新摘要再写；帧 `details.currentSha256` 带当前摘要）；`ds-bot/conflict` 先刷新 state 再决定，`ds-bot/outcome-unknown` 表示写操作结果未知，**不要原样自动重试**，先刷新状态确认 |
| transport（传输层限制） | `true` | `FRAME_TOO_LARGE` | 入站单帧超过 `hello.maxFrameBytes`：先收到本 error 帧，随后 close `1009`；按 `details.limitBytes` 压缩/拆分后重连重发，仍超限才需要调大 `maxPayloadBytes` |
| upstream（上游暂时性故障） | `true` | `UPSTREAM_UNAVAILABLE`、`SCHEDULE_FAILED`、`TIMEOUT`、`RATE_LIMITED`、`ds-bot/failed`、`ds-bot/unavailable`、`ds-bot/invalid-response` | 可原样重试；`RATE_LIMITED` 的 `details.retryAfterMs` 给了退避时长 |
| internal（桥内部错） | `true` | `INTERNAL_ERROR` | 可原样重试，但同一请求反复失败就该上报 |

`FRAME_TOO_LARGE` 是**连接级**错误：超限帧未被解码，无法回显原帧的 `requestId`，客户端应按连接级错误处理。

分组只在文档与本表中成文，**不上帧**；帧上只有 `retryable`。加新错误码时同批登记
`src/host/error-codes.ts`、本表与 asyncapi 的 `MobileError`。

### 管理面拒绝码（v2.5.1 起，`403`）

管理面（`/manage/**`）与回环 admin 头（`X-Dsh-Workspace-Admin: 1`）不再只看「TCP 来源是否回环」。
四层判据各给**一个独立的码**，客户端应按码给不同提示，不要把它们糊成一个：

| `error.code` | 含义 | 用户该怎么办 |
| --- | --- | --- |
| `TUNNEL_MODE_ADMIN_DISABLED` | 隧道正在运行，管理面整体停用 | 到本机 WebUI 操作，或在面板里停掉隧道 |
| `ADMIN_PROXY_FORWARDED` | 请求带了转发头（经代理/反代） | 管理面只能从本机直连访问 |
| `ADMIN_HOST_NOT_LOOPBACK` | `Host` 不是回环（公网域名 / DNS 重绑定 / 缺失） | 用 `127.0.0.1` 或 `localhost` 打开 |
| `ADMIN_LOOPBACK_REQUIRED` | socket 来源或 `Origin` 不是回环 | 只能在本机操作（2.5.0 就有的码，保留作兜底） |

判定顺序即上表顺序（短路）。`Origin` **缺失时不因此被拒** —— 详见
`INTERFACES.md` §2.1.1 与 `SECURITY.md` §管理面的信任边界。

## 事件

WebSocket 地址为 `ws://HOST:PORT/api/v1/events` 或 `wss://...`。OkHttp 等原生客户端在 Upgrade 请求中发送 `Authorization: Bearer <token>`；浏览器客户端可使用 `bearer.<token>` 子协议。query string token 不受支持，避免令牌进入 URL 日志。

`file.*` 事件要求实时 `files.read` scope，`chat.*` 事件要求实时 `chat.read` scope，并继续检查对应 root/session 授权。授权更新或撤销无需重连即可对后续事件生效；断线后客户端通过 REST 刷新状态，不依赖无限事件回放。

DSH 的 `assistant/chunk` 不直接泄漏为私有 wire。插件将文本和思考 token 规范化为 `chat.message.delta`，载荷包含 `sessionId`、`turn`、`step`、`index`、`kind` 和 `text`；完成的用户/助手消息发送 `chat.message.committed`，客户端随后读取 REST 历史收口。运行状态、Agent 切换、模型目录变化和审批变化分别使用 `chat.session.status`、`chat.agent-preset.selected`、`chat.models.updated`（0.2.2 `llm/models-updated`，载荷 `{provider}`，P2-A）与 `chat.approval.*`。

### 工具调用的实时事件（`chat.tool.call` / `chat.tool.result`）

内核的 `tool/call` 与 `tool/result` 会话事件原样透传为 `chat.tool.call` / `chat.tool.result`（`data` = 内核 `event.data` 原文 + `sessionId`/`eventType`/`seq`；内核以后加字段不需要改桥）。此前这两类落进兜底分支、`event.data` 整段被丢，实时路径上客户端拿不到工具名/参数/结果，只能防抖重拉历史。

- `chat.tool.call`：`{callId, name, arguments, turn, step}` —— 工具开始执行（参数已定稿）。按 `callId` 去重，同 id 的后到帧覆盖 preparing/running 态。
- `chat.tool.result`：`{turn, step, message, error?}` —— `message` 是持久化工具消息（`role:'tool'`、`toolCallId`、`isError`、`content[{type,text}]`）；`error.code` 是内核侧失败分类（`TOOL_OUTCOME_UNKNOWN` / `TOOL_NOT_STARTED` / `ASK_CANCELLED` 等，**不是桥的枚举**，客户端按已知值出「失败/已取消」态、未知值降级为失败）。exit code 不是协议字段：官方客户端从结果文本尾部的 `[exit code: N]` / `[killed by signal: X]` 标记解析。
- `chat.message.delta` 的 `kind` 扩展：`tool-call`（参数流式生成中，官方 preparing 态，`callId`/`name`/`argumentsDelta` 宽容透传）与 `tool-call-end`（block-end 参数定稿边界）。**老客户端必须忽略未知 kind**，不得当文本渲染。
- `chat.message.delta` 的 `binaryCopied` 标记（2026-12-03）：文本增量会**同时**走二进制块（`binary-framing-v1`，`BINARY_KIND_DELTA`）与文本事件两条路。凡已发过二进制副本的那条文本事件，`data` 里多一个 `binaryCopied: true`。客户端见到它就**丢弃这一份**（正文已经在二进制块里），否则同一段正文会渲染两遍（真机实测 `ok` → `okok`）。不认这个字段的老客户端照旧按 `text` 渲染，行为不变；只收文本的客户端也可以完全忽略二进制块。

### 哪条 `chat.message.committed` 才是「回答写完了」（`hasReplyContent`）

`chat.message.committed` 的 `data` 里，`assistant` 角色**多一个** `hasReplyContent` 布尔字段。

**为什么需要它**：内核在**工具执行之前**就把只含 `tool-call` 块的 assistant 消息 settle 落库
（`dsh-agent-loop` 的 `live.settle("assistant/message", …)` 之后才
`message.content.filter(type === "tool-call")` 进执行）—— 一次带工具的回合会提交**多条**
assistant 消息，只有最后那条含正文。桥此前只送了 `role`，客户端收到第一条就只能当「回答结束」：
清流、收起过程组、停掉工具行的实时刷新，而此刻工具还没开始跑。

**判据**（与官方 WebUI 的 `hasAssistantReplyContent` 逐字同义）：`reasoning` 与 `tool-call`
块不算正文，`text` 块按 `trim()` 判空，其余块类型算正文。

- `hasReplyContent: true` —— 最终回答：客户端可以清流式状态、按收起时机收起过程组。
- `hasReplyContent: false` —— 中途提交（工具即将执行）：**不要**清流、**不要**收起、
  保持工具行实时刷新。
- `user/message` 不带该字段（用户消息本来就是一次落库）。

向后兼容：新增字段，老客户端忽略它 → 行为退回修复前（每条 assistant 消息都当结束），不会坏。
`turn.end` 的 `reason` 仍是「这一轮怎么结束的」的唯一权威来源（尤其 `max-tokens`）。

### 一轮怎么结束的（`chat.turn.end` 的 `reason`）

`chat.turn.end` 的 `data` 里带 `reason`，**原样透传**自内核，本插件不解读、不写白名单。

已知四种 `kind`（内核 `turn-error.js` / `turn-max-tokens.js` / `retry.js`）：

| `kind` | 含义 | 客户端该怎么显示 |
|---|---|---|
| `ok` | 正常收尾 | 什么都不用做 |
| `error` | 终局失败（限流/配额/密钥） | 红框；**另有**一帧 `chat.turn.failed` 带 message/code |
| `max-tokens` | **输出撞上限，回答被截断**（已有输出有效） | **黄色警示**，不是失败 |
| `aborted` | 被用户或钩子取消（如登出） | 按取消处理 |

**为什么必须带**：`max-tokens` 既不是失败（所以不会发 `chat.turn.failed`），
也没有第二条通道能告诉客户端 —— 不带上它，客户端收到的帧与「正常跑完」一模一样，
那条「回答被截断」的提示就永远不出现。2026-10-18 真机实测正是这个症状：
电脑端 WebUI 有黄色提示，App 里整条消失。

**向后兼容**：这是**新增字段**，老客户端忽略它、行为不变；未知 `kind` 必须按「不认识就忽略」处理，
**不得**当成失败（内核将来加新 kind 时不能把老客户端吓成红框）。

### 文件卡片（`chat.deliverables.presented`）

智能体用内核 `present` 工具明确交付文件时，前端会收到这条事件，载荷里的 `files` 是
**原样透传**的（客户端读 `path` / `description`，内核以后加字段不用改插件）。

对应的持久事件是 `deliverables/presented` —— 它一直在历史里原样透传（客户端的文件卡片
就是读它渲染的），但**实时**这一路此前被规范化成了一个客户端不认识的名字，
于是新交付物要等到下次消息完成才出现。这条事件补的就是那个**实时性**。

### `seq` 的语义（只有一种）

出网事件里的 `seq` **只表示会话持久事件序号**（内核 `session/event` 的 `event.seq`）——
它是 `beforeSeq` 分页与 `atSeq` 分叉的**坐标**。

**流式片段（`chat.message.delta`）不再带 `seq`**：它没有持久位置，位置信息在 `index`
（本次流内的 chunk 序号，每轮从 0 重新开始）。此前适配层把内核 `assistant-stream` 的
`inner.index` 填进了 `seq`，于是同一个字段名在两条路径上是两种含义 ——
按 `seq` 排序 / 去重 / 分页的消费者会静默错乱，把它当分叉点更会指向不相干的历史位置。

决策、以及「为什么可以安全地不再输出」（逐个核过消费者）见
`docs/project/decisions/ADR-0008-seq-single-meaning.md`。

### 连接即宣告能力（`connection.ready`）

每条被接受的 WebSocket 连接，第一帧都是 `connection.ready`，其 `data` 形如：

```json
{ "bridgeVersion": "x.y.z", "capabilities": ["history-v1", "approvals-v1", "…"] }
```

**请用 `capabilities` 做特性探测，不要硬比 `bridgeVersion`**：能力位回答的是「这台服务端**现在**
能做什么」，而版本号只是它的历史编号（同一版本可能因配置差异关掉某条能力）。
命名规则 `<能力>-v<主版本>`；能力位是**对外承诺**，只增不撤（撤要发新位并把旧的标 deprecated）。

**两类用途，别混淆**：① 某客户端的分支判据（例如姊妹仓 Android App 需要
`approvals-v1` / `questions-v1` 才显示审批与问答卡片，需要 `session-archive-list-v1`
才显示「已归档」入口）；② **对外声明**（回答「这台服务端能做什么」，服务任何客户端，包括第三方）。
**「某个客户端没用到」不等于「这项位没人用」** —— 这一类不是死代码，删掉等于撤回了对外承诺。
完整清单与每项的契约依据见 `src/host/capabilities.ts` 与 `tests/capabilities.spec.ts` ——
后者会拿依据去 OpenAPI/AsyncAPI 里逐条核对，防止「文档说支持、契约里没有」。

**2026-10-28 新增的三个位**（原 REST 对等端点契约见 `docs/api/openapi.yaml`；3.0 起这些 REST 端点已退役，下表保留作历史依据）：

| 能力位 | 契约依据 | 运行时降级 |
| --- | --- | --- |
| `attachment-chunked-upload-v1` | `POST /chat/sessions/{sessionId}/attachments/uploads` | 不降级（只依赖本进程的会话与 spool） |
| `chat-schedules-v1` | `GET /chat/schedules`、`POST /chat/schedules` | 内核 typertGateway（schedule Remote）缺席时**不发位**（端点只会 503，发位等于挂一个必然失败的入口） |
| `speech-transcription-v1` | `POST /chat/speech/transcriptions` | **只在 typert Gateway 整体缺席时不发位**；内核没装语音包时仍发位，`GET /chat/speech/catalog` 回 `200 {available:false,reason}` |
| `kernel-endpoint-catalog-v1` | 无 REST 依据（**运行时探测面**） | 内核 Typert 登记表读不到（老内核没有 `typert` 服务）或目录为空时**不发位**；发位即保证目录非空 |
| `kernel-call-v1` | 无 REST 依据（**运行时探测面**） | 通用调用面可用（issue #26 阶段 5）：内核网关与连接服务都在**且**白名单里至少有一条端点在内核目录中；只是目录非空**不发** —— 「能调但每次被拒」比不声明更糟 |
| `translation-v1` | 无 REST 依据（**运行时探测面**，issue #33） | 思考与回复翻译：`cotTranslation/limits` **与** `cotTranslation/translate` 两个端点**都**在内核目录中才发位。翻译 bundle 是内核可选插件，没装时 `kernel-call-v1` 仍为真，所以不能拿它顶替 —— 否则客户端出了入口，点下去必然 `kernel/endpoint-unknown` |

最后一行是有意为之：客户端必须能区分「桥支持语音、但本机没配」（位在、目录
`available:false` → 引导去插件管理装语音包）与「桥不支持语音」（位不在 → 隐藏入口）。
把「没装语音包」也当成不发位，这两种状态就糊成一个了。

**2026-11-21 新增的两个位**（issue IKX1ZM；依据是帧本身，不是 REST 路径）：

| 能力位 | 契约依据（AsyncAPI 帧） | 运行时降级 |
| --- | --- | --- |
| `mobile-queue-v1` | `session-queues` / `queue-update` / `queue-item-updated` | 读（队列快照）只依赖会话投影，始终可用；写（`queue-update`）需要内核 `session/updateQueue` Remote，缺席时回 `unsupported`，读面不受影响。**位照发** —— 「能排队、能不能改队」由 `queue-update` 的错误回答区分 |
| `mobile-goal-activation-v1` | `goals-get` / `goal-updated` | 两者都要内核 `goals` Remote；缺席时回 `unsupported` 并保持 `mobile-goal-read-v1` 的投影读面可用。**位照发**，理由同上：投影读给的是「有没有目标」，activation 只能在真有 Remote 时问到 |

为什么这两位不按「没 Remote 就不发位」处理：它们各自包住**读/写两面**，写在缺 Remote 时本来就有
结构化的 `unsupported` 应答（老内核），把读面也一起藏起来反而让客户端连「队列里有几条」都看不见。

**2026-12-03 新增的位**（issue `IKZX7G` / `IL00L0`）：

| 能力位 | 契约依据（AsyncAPI 帧） | 运行时降级 |
| --- | --- | --- |
| `workspace-changes-v1` | `workspace-changes-summary` / `workspace-changes-diff` | 依赖内核可选服务 `workspaceChanges`；缺席时**不发位**，两个帧回 `workspace-changes-unavailable` |
| `tool-result-images-v1` | 事件帧的 `images` 字段（`tool/result` / `tool/ptc-dispatch` / `tool/code-dispatch`） | **固定发位** —— 图片引用是宿主会话附件的既有通道，没有「服务在不在」这回事 |
| `device-tools-v1` | `device-tools-register` / `device-tools-status` / `device-tool-result` / `device-tool-cancelled`（请求侧）+ `device-tools-registered` / `device-tools-status` / `device-tool-invoke` / `device-tool-cancel` / `device-tools-permissions`（应答侧） | 依赖内核 `tools` 注册表与设备工具 broker；两者任一缺席**不发位** |
| `schedule-management-v2` | `schedule-list`（宿主级分页）/ `schedule-edit` / `schedule-delete-inactive` | 与 `chat-schedules-v1` 同一条 schedule Remote：**位照发**，缺服务时回 `schedule/unavailable` |
| `session-read-v1` | `session-read-subscribe` / `session-read-unsubscribe` / `session-read-mark`（请求侧）+ `session-read` / `session-read-marked` / `session-read-end`（应答与推送侧） | 依赖内核可选服务 `sessionStatus`（DSH 0.3.0-rc.1 起）；缺席时**不发位**，subscribe 回 `session-read-end {reason:'unavailable'}` |
| `plugin-management-v1` | `plugin-catalog` / `plugin-inspect` / `plugin-install` / `plugin-install-status` / `plugin-install-cancel` / `plugin-remove` / `plugin-update` / `plugin-versions` / `plugin-registries` / `plugin-settings` / `plugin-settings-mutate` / `plugin-bundle-set-enabled` / `plugin-entry-set-enabled` / `plugin-version-exemptions` / `plugin-version-exemption-set` | **固定发位** —— 全部经 `kernel-allowlist.ts` 落到内核 `pluginManager/*`；端点不在内核目录时回结构化错误帧 |
| `plugin-updates-v1` | `plugin-update-state`（进度推送）/ `plugin-update-result`（两层结果） | **固定发位**；进度只发给发起方 —— 别的连接收不到 |
| `turn-outline-v1` | `turn-outline-updated` | **位照发** —— 宿主是否加载 `session-turn-outline` 单元由部署决定，客户端靠**有没有收到帧**判断有无内容，不靠能力位 |
| `mobile-timeline-v1` | `timeline`（读帧应答）/ `timeline-updated`（整份快照推送） | **位固定声明** —— 只读投影帧本身不需内核新服务；宿主是否加载实验插件 `@deepseek-ai/dsh-timeline` 由部署决定：没挂时读帧回 `timeline:null`、且永不推 `timeline-updated`。客户端按有没有数据判断，不靠能力位 |
| `speech-input-v1` | 八个语音帧（`speech-catalog` … `speech-cancel`） | 与 `speech-transcription-v1`（REST 对等面）并存：**位照发**，内核没装语音包时 `speech-catalog` 回 `available:false` |
| `image-binary-v1` | `image-upload-open` / `image-upload-finish` / `image-upload-cancel` / `image-download-open` / `image-download-read`（请求侧）+ `image-upload-opened` / `image-upload-chunk-accepted` / `image-upload-completed` / `image-upload-cancelled` / `image-download-opened` / `image-download-chunk`（应答侧） | **固定发位** —— 帧本身不需要内核能力；宿主不支持流式图片上传时 `image-upload-completed` 回 `fallback:'inline-base64'` |

**2026-12-14 新增的位**（DS Bot 只读访问面，issue `IL2S3S`）：

| 能力位 | 契约依据（AsyncAPI 帧） | 运行时降级 |
| --- | --- | --- |
| `ds-bot-v1` | `ds-bot-call` / `ds-bot-feed-subscribe` / `ds-bot-feed-unsubscribe`（请求侧）+ `ds-bot-result` / `ds-bot-unavailable` / `ds-bot-forbidden` / `ds-bot-feed` / `ds-bot-feed-end`（应答与推送侧） | 依赖内核 `dsBot` Remote（ds-bot 0.4.x 提供 `dsBot/call` / `dsBot/feed`）；`DsBotProbe` 每 15s 调一次 `dsBot/call hello`，成功且 `api`/`apiMin` 可判定为 1 才**发位**。缺席时不发位：`ds-bot-call` 回 `ds-bot-unavailable`，`ds-bot-feed-subscribe` 回 `ds-bot-feed-end {reason:'unavailable'}` |
| `ds-bot-write-v1` | `ds-bot-write`（请求侧）+ `ds-bot-write-result`（应答侧），见下文 | 与 `ds-bot-v1` 共用 `dsBot` Remote：`DsBotProbe` 探到可用就发位。单独发位是因为**写面**还要 `chat.write`、实体归属与幂等；只读设备不受影响。每个写请求必须带 `callId`（1–256 字符），同一设备/端点/callId 24h 幂等回放 |

**2026-12-18 新增的位**（团队动作会话级开关）：

| 能力位 | 契约依据（AsyncAPI 帧） | 运行时降级 |
| --- | --- | --- |
| `team-mode-v1` | `team-mode-set`（请求与同名应答）；读沿用 `agent-team` 帧的 `enabled` 字段 | 依赖内核 `agentTeams` Remote（`agentTeams/setEnabled`）与 typertGateway owner 句柄。`AgentTeamsProbe` 每 15s 现读：cordis 服务 `agentTeams` 在场，且（内核有 remotes 注册表时）`agentTeams/setEnabled` 在 **`typert.remotes`** 目录里 —— 它是 Remote 方法，不在 `typert.local`，拿 local catalog 判永远探不到；写方法本身不能拿来探活（会真改开关）。缺席时不发位：写帧回 `team-mode-set/unavailable`；读帧照常可用（投影不依赖该 Remote）。**从未声明的后果**：客户端会把「老桥没有写帧」误判成「本机没有团队配置」，开关入口直接消失而不是点了才收到 `UNKNOWN_TYPE` |

职责边界：只读帧 `ds-bot-call` / `ds-bot-feed-*` 需要 `chat.read`（缺了回 `ds-bot-forbidden` 或 `ds-bot-feed-end {reason:'forbidden'}`）；写帧 `ds-bot-write` 需要 `chat.write`，只开放 `src/host/ds-bot-write.ts` 里列出的团队协作写端点，不支持任意端点、附件 staging、渠道/密钥/供应商/电脑操作等面。远程调用按 owner 身份发出（内核不做设备过滤），桥按 `state` 中 `bots` / `rooms` / `agents` 的会话归属用 `chat.isSessionAuthorized` 构造可见性，再过滤所有返回数据与推送；不可见实体与不存在统一回 `ds-bot/not-found`。过滤细节：`work.paused` 无 `botId` 字段，按 `to` / `from` / `roomId` 两端归属过滤；`capabilities` 是全局能力库，按 `createdBy` 过滤并只保留展示元数据（剥离 `env`/`headers`/`args`/`url`/`content`/`items`）；`notices` 只保留带归属且可见的条目，入参游标为 `since`（非负整数），应答保留 `boot`/`seq`/`reset`；未知 feed 事件直接丢弃。调用超时 30s，`hello` 探测超时 5s（`DsBotProbe.stop()` 会中止在飞探测）。参数白名单与 16KB 载荷上限在 `src/host/ds-bot-filter.ts`；写白名单与 64KB 载荷上限在 `src/host/ds-bot-write.ts`。

只读端点白名单：`hello` / `state` / `chat` / `room-chat` / `notices` / `avatar` / `room-progress` / `group-rows` / `group-search` / `group-relay-replies` / `models`。其中 `room-progress` / `group-rows` / `group-search` 要求 `roomId` 可见，`group-relay-replies` 要求 `sessionId` 可见，`chat` / `avatar` 等沿用顶部实体归属判权；返回数据按同一可见性快照裁剪。

写端点白名单（不在此列表一律 `ds-bot/unsupported`）：`send` / `answer-question` / `view-reply` / `approval-answer` / `dismiss-question` / `dismiss-view` / `stop-member-work` / `stop-room-work` / `resume-room-pause` / `stop-chat` / `stop-agent` / `stop-subagent` / `resume` / `resume-work` / `abandon-work` / `cancel-work` / `group-new-part` / `goal-draft` / `goal-control` / `task-note` / `task-cancel` / `room-todo` / `create-room` / `update-room` / `delete-room` / `create-bot` / `update-bot` / `duplicate-bot` / `delete-bot` / `set-main` / `set-flags`。写请求执行前会用当前 `state` 构造可见性并逐个校验目标实体（群聊/Bot/卡片/审批/暂停工作/Zen 目标等），隐藏目标统一 `ds-bot/not-found`。3.0 起已无 scope/rootIds/allowAllPaths 概念，配对设备即全权限，所有写端点统一按实体可见性放行（原 `create-bot` 等需 `allowAllPaths` 的管理面门槛已取消）。`send` 只接受纯文本（`sessionId` + `text` + 可选 `mode: 'queue'|'steer'`），桥把 `callId` 作为上游 `requestId` 注入以复用 DS Bot 的去重；响应按写后可见性重新裁剪（state-like 响应过 `filterDsBotState`，其余过 `sanitizeDsBotValue`）。

**2026-11-28 新增的位**（会话置顶；只有帧，没有 REST —— 新能力只进 `/ws/mobile`）：

| 能力位 | 契约依据（AsyncAPI 帧） | 运行时降级 |
| --- | --- | --- |
| `session-pin-v1` | `session-pin` / `session-unpin` / `session-pinned` / `session-unpinned`（另：`workspaces` 应答带 `pinnedSessionIds`） | 老内核没有 `workspace/pinSession` / `workspace/unpinSession` 端点时，写请求走正常 error 帧（端点不存在）；`workspaces` 仍可用，`pinnedSessionIds` 为 `[]`。**位照发**，理由同上：读面（工作区列表带置顶集合）与写面（置顶/取消）分开降级 |

授权：置顶前必须过 `requireSession`（会话在本设备/principal 可见集合内）；越权 id 回
`SESSION_NOT_FOUND` 且**不会**调用内核。内核侧仍会拒绝不可见之外的边界情况（如已归档会话），
错误码原样透传。幂等由内核集合语义保证：重复置顶/取消返回同一集合，不报错。

### 历史格式版本（`historyFormatVersion`）

`GET /chat/sessions/{id}/messages` 的响应**总是**带 `historyFormatVersion`（当前 `1`）：
它描述 `events` 里元素的**形状**约定（既不是包版本，也不是内核的 session format）。
只是新增可选字段不升版；改变既有字段含义、把可选变必填、事件改名则**必须**升版。

**本轮只声明、不校验**：客户端带回不匹配的版本，服务端暂不拒绝 —— 强行校验会打断已发布
客户端的 `beforeSeq` 分页（它们不认识这个字段，也就带不对版本）。等客户端开始读它之后再打开
校验（届时返回 `resetRequired`，让客户端重取基线，而不是拿新形状按老规则解析、
拼出一段「看起来正常但内容是错的」历史）。

### 连接即重放（待处理审批）

WebSocket 建立后，插件会把**当前仍待处理**的审批补推给**这一条连接**（只发给它，不广播），
事件形如 `chat.approval.requested`，但多一个 `data.replayed = true`。

为什么需要：「连接后要不要主动查一次 REST」是**每个客户端自己的选择** —— 我方 App 会
（连接成功时刷新历史/审批/提问/命令），但协议不该把「审批不丢」寄托在这一点上。
客户端若只在收到事件时才刷新，重连窗口里产生的审批就会静默消失：
**内核阻塞着等决定，手机上却一片安静**。重放把这件事变成**服务端保证**；
对已经在连接后刷新的客户端，它只是一次幂等冗余。
重放按这条连接的身份**逐会话授权过滤**（别的设备授权过的会话不会推给这台手机）；
客户端按 `approvalId` 去重即可（刷新本身幂等），也可以完全忽略 `replayed` 字段。

**提问侧同样重放**（2026-10-17 同日补齐）：提问不阻塞内核（Agent 已经继续跑），漏掉的代价小一些，
但「卡片不出现、用户以为没问题」同样是坏体验。它走既有事件类型 `chat.userQuestions/requested`，
data 字段与实时路径**一致**（只多 `replayed`）；数据来自适配层的「全部会话挂起表」，
按本条连接的授权逐条过滤。

> 注：提问事件目前由 `normalizeDshEvent` 末段的 `chat.${payloadType}` 兜底产生，
> 因此**尚未进 AsyncAPI 的 schema**（本次未扩：给所有兜底事件补 schema 是独立一件事）。

### 连接级行为与背压（`connection.resyncRequired`）

连接管理参数（真值在 `src/host/server.ts`，AsyncAPI info 描述有同条记录）：

| 行为 | 规则 | 客户端感知 |
|---|---|---|
| 心跳 | 服务端每 30s ping；连续 2 个周期缺 pong 即 terminate（`ws-handler.ts` 的 `startHeartbeat`，与 `/api/v1/events` 的 `startHeartbeat` 各管自己那张连接表） | 正常实现自动回 pong 即可 |
| 连接数 | 默认上限 32（可配置）；**鉴权先于计数**，第 33 条鉴权通过后在 Upgrade 阶段收到 HTTP `429`（`Retry-After: 5`）。`/ws/mobile` 与 `/api/v1/events` **各自计数**（各自 32，互不占用），判定都在 Upgrade 之前做（`server.ts` 的 `handleUpgrade` 两个分支） | 未鉴权请求不消耗名额；429 后退避重连 |
| 帧大小 | 单帧上限 1 MiB（可配）。`/ws/mobile` 超限先收 `kind:'error'`（`code:'FRAME_TOO_LARGE'`、`retryable:true`、`details.limitBytes`），随后 close `1009`，reason 为 `FRAME_TOO_LARGE limitBytes=…`；`/api/v1/events` 没有 error 帧，只带同样的 close reason | 大附件走 REST 上传；按 `hello.maxFrameBytes` 压缩/拆分 |
| 发送队列 | 每连接 512 帧；溢出时优先丢可重建的 `chat.message.delta`，状态帧（`chat.turn.*` / `chat.approval.*` / `chat.turn.failed` / `connection.ready`）优先保留。`/ws/mobile` 侧按 kind 判据（`isRebuildableServerFrame`：只有 `event` 可丢 —— 它的载荷都能从 REST 历史与状态重拉，**应答帧一律不丢**） | — |

队列溢出丢帧后，服务端会尽力补发一帧连接级通知（状态帧也塞不进、要 close `1013 Backpressure` 之前也会再发一次）。两个通道拼写不同、载荷相同：`/api/v1/events` 是 `type: 'connection.resyncRequired'`，`/ws/mobile` 是 `kind: 'connection-resync-required'`（后者在队列排空后补发，多次溢出合并成一条，`dropped` 累加）：

```json
{ "id": "<uuid>", "type": "connection.resyncRequired", "time": 1761100000000,
  "data": { "dropped": 12, "reason": "backpressure" } }
```

收到后客户端应改走 REST 重新拉历史与待处理状态（被丢的帧不会重放）；`dropped` 仅用于诊断，
不要按数值做逻辑。老客户端不认识该事件类型，忽略即可，无破坏性。

## 移动端网关 WebSocket (/ws/mobile)

v2.8 新增，**现在是桥的第一协议面**：新能力只在这里落帧（见上文「协议面状态与弃用表」）。独立于 `/api/v1/events`（单向广播，老协议，仅作断线兜底）的双向请求/响应通道，专供移动端客户端，协议形与移动端协议一致：连接即推 `hello`，客户端发 `{type: …}` 帧，服务端回 `{kind: …}` 响应帧，并可主动推送 `event` 帧（审批与提问卡片就是 `chat.approval.*` / `chat.userQuestions/*` 载荷，不是专用 kind）。

**帧优先，REST 兜底**：移动端业务（发消息、查历史、选模型、回复审批/提问、执行命令、文件下载）优先走帧；REST `/api/v1` 是老协议，已冻结并逐步下线，只服务未升级的客户端与没有帧等价物的能力（例外表见「协议面状态与弃用表」§3）。两条通道共享同一套设备 token / loopback admin 鉴权与 scope/root/session 授权。

### 分信道与二进制分帧（2026-12-03 起，能力位 `split-channels-v1` / `binary-framing-v1`）

这两项是**纯增量**：客户端不声明时行为与引入前逐字相同。

**分信道**：客户端在 upgrade 请求头里声明 `X-DSH-Channel: control | conversation`。
服务端**精确匹配**——缺省、空值、不认识的值一律按 `legacy` 处理（不做大小写归一：
认错道比当没分道更容易查出来）。三值的语义：

| 通道 | 收什么 | 发什么 |
| --- | --- | --- |
| `legacy`（老客户端） | 全部请求 | 全部推送（行为与引入前一致） |
| `control` | 控制面请求（除会话面四帧） | 交互与元数据推送 |
| `conversation` | 会话面四帧（`message` / `history` / `subscribe` / `unsubscribe`）与 `ping` | 会话流事件（`chat.message.delta` / `chat.message.committed` / `chat.deliverables.presented` / `chat.turn.failed` / `chat.session.*`） |

跨道请求回**错误帧**（不是关连接）：`{kind:'error', data:{code:'wrong-channel', requestType:'<帧名>', requestId?, message:'Request belongs to the other mobile channel'}}`。
推送分流：会话流事件只发 `conversation` + `legacy`；交互类与投影快照（`queue-item-updated` / `goal-updated` / `turn-outline-updated`）只发 `control` + `legacy`。
`hello` 帧多一个 `channel` 字段告诉客户端「你这条连接协商到了哪条道」。

**二进制分帧**：文件字节可以走**二进制 WS 帧**（零膨胀），base64 文本帧**仍并存**（老客户端不受影响）。两条路径共用同一份传输状态、同一个 `uploadId`/`transferId`、同一份 SHA-256 校验与同一套 offset 连续性判据 —— 换一种取字节的方式不会得到两套语义。
帧头 64 字节（`magic` = `DSHB`）：

| 偏移 | 字段 | 说明 |
| --- | --- | --- |
| 0–4 | `magic` | 固定 `DSHB` |
| 4 | `version` | 当前 `1` |
| 5 | `kind` | `1` = 上传块，`2` = 下载块 |
| 6 | `flags` | 只定义了 `EOF` 位；其余位非零即拒 |
| 7 | `reserved` | 必须为 0 |
| 8–16 | `sequence` | 大端 uint64，每连接单调，从 1 起 |
| 16–20 | `index` | 大端 uint32（流式分片序号，当前按整块传，恒 0） |
| 20–24 | `count` | 大端 uint32（分片总数，当前恒 0） |
| 24–28 | `total` | 大端 uint32（逻辑消息总长） |
| 28–32 | `size` | 大端 uint32（本片长度） |
| 32–48 | `id` | 16 字节原始 UUID（`uploadId` / `transferId`） |
| 48–56 | `offset` | 大端 uint64（本片起始偏移） |
| 56–64 | `reserved` | 必须为 0 |
| 64– | `payload` | 裸字节 |

坏头一律被拒并回错误帧（不回显字节，避免把二进制噪声灌进日志）：`binary/too-short` / `bad-magic` / `bad-version` / `bad-flags` / `bad-reserved` / `size-mismatch` / `bad-id`。
入站上传块另有归属校验：必须属本连接、`offset` 必须等于下一个期望字节、长度非空且不超过 `chunkBytes`、不得超过声明的总大小。

**图片走二进制（kind=4，2026-12-03 起，能力位 `image-binary-v1`）**：图片**不是**文件，
判据也不同 —— 文件属**授权根**（路径在根下），图片属**会话**（attachments，归属靠 `sessionId`）。
所以图片另开一条面：自己的帧、自己的 scope（上传 `files.write` / 下载 `files.read`）、自己的 spool。

| 方向 | 帧 | 说明 |
| --- | --- | --- |
| 上传 | `image-upload-open` → 二进制块（kind=4）→ `image-upload-finish` | 预检（`requestId`/`sessionId`/`name`/`mediaType`/`size`/`sha256`）+ 会话归属 + `files.write` + 声明上限 |
| 上传回执 | `image-upload-opened` / `image-upload-chunk-accepted` / `image-upload-completed` / `image-upload-cancelled` | 元信息走文本帧、字节走二进制块（与文件那条同构） |
| 下载 | `image-download-open` → `image-download-read` → 二进制块（kind=4） | 按会话 + `attachmentId` 取字节，按 `offset` 连续读 |
| 下载回执 | `image-download-opened` / `image-download-chunk` | `image-download-chunk` 回元数据，二进制块是字节本体 |

要点：

- **零膨胀**：交到内核手上的是**字节流**（`AsyncIterable<Uint8Array>`），不是 base64 字符串。
  base64 把 N 字节放大成 1.33N，再被 JSON 转义一次；1 MiB 的图会变成 1.33 MiB 的字符串。
  桥跑在宿主进程里，涨爆的是宿主。
- **换的是图片形态凭证**：内核的流式图片上传给回 `receiptId` + 图片 `attachmentId`
  （文件那条给的是文件 `receiptId`，把文件凭证当图片塞进消息会丢图）。
- **回落是显式的**：宿主不支持流式图片上传时，`image-upload-completed` 回
  `fallback: 'inline-base64'` —— 由客户端决定改成内联 base64 发图，桥不替客户端改协议，
  也不假装成功。
- **完整性**：上传结束核对 SHA-256（与声明不一致即拒并清理 spool）；块必须 `offset` 连续、
  属本连接；跨连接不能接手别人的上传。
- **上限**：单张 8 MiB、每块 256 KiB、每连接并发 4 张。
- **媒体类型**只认 `image/png` / `image/jpeg` / `image/gif` / `image/webp`，其余拒绝。

**消息增量也走二进制（kind=3，2026-12-03 起）**：帧类型 `3` 表示消息增量，载荷**自包含**——

```
sessionId \0 kind \0 index \0 turn \0 step \0 正文
```

五个字段用 NUL 分隔，正文是剩余全部字节（正文里出现 NUL 不影响解析：正文按长度取，不按分隔符切）。
一条二进制块 = 一条完整的 `chat.message.delta`，**不是**文本帧的补充片段。

- **只转文本增量**：`data.kind === 'text'`。`reasoning` / `tool-call` 增量不转 —— 语义不同、体积收益小，
  混进同一条二进制通道会让客户端多一套分支而换不到东西。
- **两条路径并行**：文本帧照发（老客户端的唯一来源），二进制块同时发（新客户端用）。
  **文本帧是权威**，二进制块只是副本；丢了块不影响正确性（下一块补上）。
- **会话标识不进帧头**：帧头的 16 字节 `id` 是 UUID 形态，给文件传输用；会话标识不保证是 UUID
  （可以是 `sess-1` 这类），放载荷前缀。
- **不进反压队列**：二进制增量直接 `send(binary:true)`，不占 512 深度队列 ——
  增量是可丢的副本，文本帧才是权威。

**为什么值得做（实测）**：一帧 JSON 增量有约 167 B 固定开销（`kind`/信封/`sessionId`/`id`/`time`/
`index`/`turn`/`step`），正文 8 字时膨胀 8.0×、40 字 2.4×、200 字 1.3×。200 帧的回复
JSON 合计 58 400 B，裸字节 12 000 B（**省 79.5%**）。对比文件的 base64 膨胀只有 1.33× ——
**消息流比文件更值得二进制**。

**WS 压缩阈值同步下调（1024 → 256）**：桥的 `permessage-deflate` 此前 `threshold: 1024`，
而一帧增量只有几百字节 ⇒ **每帧都不压缩**；又因 `noContextTakeover`，每帧独立压、拿不到跨帧字典。
降到 256 让仍走文本路径的老客户端也能受益（单帧 deflate 约省 1.5–2×），且**协议与客户端零改动**。
它替代不了二进制帧（改不掉 JSON 的固定开销），两者并存。

### 端点与鉴权

- 路径：`ws://HOST:PORT/ws/mobile`（挂主 HTTP server 的 upgrade，`PORT` 默认 `3090`）；
  issue #26 阶段 0.2 起**同一个路径也开在隧道专用数据端口上**（同一个 handler 实例，
  鉴权与连接上限完全一致），cloudflared 只指向那个端口 —— 见 §隧道专用数据端口
- 子协议（`Sec-WebSocket-Protocol`）：
  - 首次配对：`dsh-mobile-v1, dsh-pair.<code>`，随请求带 `X-DSH-Device-ID`（必填，安装级稳定标识，仅校验不落库）；可选 `X-DSH-Device-Name`（Base64(UTF-8) 展示名，缺省回退 Device-ID，非法编码同样回退）。成功后服务端推 `paired`（`{kind:'paired', token, device}`），再推 `hello`。
  - 后续连接：`dsh-mobile-v1, dsh-auth.<token>`，或 HTTP 头 `Authorization: Bearer <token>`。
  - **位置无关**（issue #26 阶段 2 起）：服务端从客户端清单里挑**第一个自己认识的**，
    协商结果永远是 `dsh-mobile-v1`。此前要求「首项必须是 `dsh-mobile-v1`」，等于把
    客户端数组的排序当成协议要求 —— 排过序的客户端（把 `dsh-auth.*` 排前面）握手直接被
    4001 掉，手机上只看到「连接被关闭」。清单里一个都没有时行为不变：握手完成后照样
    `close(4001, AUTH_REQUIRED)`。
  - **`dshrb-v1`（issue #26 阶段 5，通用内核调用面）**：客户端清单里提供 `dshrb-v1` 时
    连接启用四个新帧（`kernel-call` / `kernel-call-cancel` / `kernel-call-result` /
    `kernel-endpoints`，见下面两张帧表）。能力面按**客户端声明**的清单判定（`ws-handler.ts`
    的 `offersKernelSubprotocol` 读请求头），握手回给客户端的子协议仍是 `dsh-mobile-v1`。
    已发布 App 的清单里没有它 ⇒ 帧词表与行为**与今天逐字相同**，新帧名不会出现在老连接上。
  - **白名单是唯一执法点**（`src/host/bridge/kernel-allowlist.ts`）：通用调用面只接
    `KERNEL_ALLOWLIST` 里的 30 条 unary 端点，其余一律 `METHOD_NOT_ALLOWED`，且文案与
    「内核根本没这个端点」完全同形（先拒后查目录 —— 让错误码无法当存在性探针）。
    `terminal` / `sandbox` / `dynamicCordisRunner` / `workspaceFiles` / `fileUploads` /
    `settings` / `credentials` / `account` / `liveshareShares` / `cuaAccess` / `forgePanel` /
    `agentTeams` 十二个命名空间**钉死在桥内**，无论内核是否新增端点都不外放。
    3.0 起已无 scope 概念，配对设备对每条端点都是全权限；**仍保留第二维**会话可见性判据：
    会话类端点（`session/state`、`messageFeedback/*`、`workspace/pin*`）必须通过
    `chat.isSessionAuthorized` —— 内核网关那侧看到的是 owner 主体，它自己的会话过滤恒放行，
    这一维只能由桥来判（见 SECURITY.md 断言 2）。`session/search` 的结果在返回前按同一判据
    过滤（`hasMore` 原样保留，客户端翻页语义不变）。
    执行器跑在 `interactions:'none'` 的 owner peer 上 —— 被脚本化的客户端不能替人点「允许」。
    `kernel-call` 的单次调用有 30 s 硬上限（`call/timeout`），没声明 `cancellation` 的端点
    在 `kernel-call-cancel` 时回 `call/not-found` 而不是假装取消；
    `plugin-install` 可用 `installId` 指定内核的 `options.requestId`，
    `plugin-install-status` 必须带同一个 `installId`（缺了本地回 `BAD_REQUEST`）。
  - 不允许 URL query 带 token，避免令牌进入 URL 日志。
- 配对码：一次性，10 分钟有效期（复用 `/api/v1/pairings/exchange` 产出的 code），**10 位十六进制字母数字、中间一个连字符**（如 `A1B2C-D3E4F`；兑换时去连字符并转大写，所以 `a1b2cd3e4f` 与 `A1B2C-D3E4F` 等价）；设备令牌是另一回事：**256-bit、Base64URL 载荷**、不过期、撤销即时生效。
- 鉴权：`dsh-pair`/`dsh-auth`/`bearer.<token>` 均复用 `principal()`，与 `/api/v1` 同一套判据；`allowAdmin: true` 允许 loopback admin；连接上限 32（鉴权后计数，Upgrade 前判定，超出回 HTTP `429` + `Retry-After: 5`）。

### 连接即推 hello

每条被接受的连接，第一帧是 `hello`：

```json
{ "kind": "hello", "protocol": 3, "capabilities": [...], "frames": ["attachment", "..."], "authenticated": true|false, "device": {...}, "port": 3090, "clients": N, "maxFrameBytes": 1048576 }
```

`capabilities` 与 `connection.ready` 的能力位同源（见 `src/host/capabilities.ts`），命名 `<能力>-v<主版本>`，只增不撤。

`frames`（2026-11-28）：**本连接实际能处理的客户端帧 `type` 全集，去重后按字典序排序**。它是 `capabilities` 的帧级补充——客户端不必再拿「REST 面有没有这个能力」反推「这个帧能不能发」；发之前查一下 `frames` 即可。纯增量字段：老客户端忽略、老桥（2026-11-28 之前）不发，客户端缺失时回退到 `capabilities`。`kernel-call` 与 `kernel-call-cancel` **只在**协商了 `dshrb-v1` 且内核服务可用的连接上出现（未协商时它们仍在服务端词表里，会回 `NOT_IMPLEMENTED`，但不宣告为「可处理」）。

`maxFrameBytes`（issue #IKXGYX）：**本连接的入站单帧上限（字节）**。服务端按实际生效值宣告（`maxPayloadBytes` 可配，issue #10），客户端据此设置自己发送帧的上限，不要按 1 MiB 默认值硬编码；超限时服务端先补一帧 `FRAME_TOO_LARGE` error（`/ws/mobile`），再以 close `1009` 关闭，reason 为 `FRAME_TOO_LARGE limitBytes=…`；`/api/v1/events` 没有 error 帧，只带同样的 close reason。老版本桥（2026-11-23 之前）不发该字段，客户端缺省回退 1 MiB。

### requestId 关联（请求/应答配对）

请求帧可选带 `requestId`（非空字符串，opaque）。**所有应答帧统一在 `data.requestId` 原样回显它**，包括 `error` 帧——失败也能钉到具体那一个在途请求上。

- 实现只有一处：`MobileGatewayWsHandler.sendFrame` 在 `encodeFrame` 前调 `withRequestIdEcho(frame, this.frameRequestId.getStore())`。各域处理器不必各自复制（少数仍复制，集中注入**不覆盖** `data` 里已有的值）。
- id 走 `AsyncLocalStorage`，不是实例字段：帧分发是并发的（`webSocket.on('message')` 里 `void this.handleMessage(...)` 不 await），共享槽位会串号。
- 不回显的是一次「推送/流式」帧，集合声明在代码里：`REQUEST_ID_ECHO_EXCLUDED_KINDS`（`src/host/ws-protocol.ts`）——`hello` / `paired` / `pong` / `subscribed` / `event` / `approval-resolved` / `speech-state` / `speech-transcript` / `speech-preparing` / `connection-resync-required` / `file-download-chunk` / `file-upload-chunk-accepted` / `kernel-call-result` / `kernel-endpoints` / `ds-bot-feed` / `ds-bot-feed-end`。该表的字面量数组声明为 `readonly ServerFrameKind[]`，写进一个非帧 kind 会编译失败。**新增推送 kind 必须同步该集合**，否则它会带上当时在途请求的 id。其中 `kernel-call-result` 明明是应答却也在表里：它自带客户端铸的 `callId` 做关联，再注入 `requestId` 会出现两条互相矛盾的配对通道；`kernel-endpoints` 则是鉴权通过后主动推送的一次目录快照。
- 请求没带 `requestId`（或带 `""`）⇒ 应答帧里**完全没有** `requestId` 键（不是 `null`、不是 `""`）。
- `data` 不是普通对象（缺省 / `null` / 数组）时不注入。
- `file-resolve`、`file-download-open`、`file-upload-open` 的 `requestId` 是**必填**，缺它回 `error code:'bad-request'`。
- 关联是**按连接**的：两条连接可以复用同一个 id。
- 服务端不发「请求过期」帧，未配对的请求由客户端自己超时。

### 客户端→服务端帧（{type: …}）

| type | 说明 | 关键字段 |
|---|---|---|
| `ping` | 心跳 | — |
| `subscribe` / `unsubscribe` | 事件流会话白名单过滤 | `subscribe`：非空 `sessionId`（可重复订阅多个会话）；缺省未订阅 = 接收所有已授权会话。订阅后只放行这些会话的事件，无 `sessionId` 的全局/文件帧仍放行；紧接着补推该会话待处理审批/提问（`replayed:true`）**与一次轮状态快照** `chat.session.status`（载荷 `{sessionId, running}`，2026-12-04 起；断线期间错过 `chat.turn.end` 的客户端靠它关掉「思考中」，查不到或不可见的会话则**不推**——宁可让客户端继续显示进行中，也不能凭空说已结束）。`unsubscribe` 恢复全量 |
| `message` | 发消息（sessionId 可选，省略自动创建新会话） | `sessionId?`, `mode:'queue'|'steer'`, `content` (PromptContentPart[]), `clientTimeZone?`, `locale?`, `workspaceId?`, `cwd?` |
| `workspaces` | 列工作区 | 应答 `data` 为 `{workspaces, pinnedSessionIds}`：后者是注册表全局置顶集合（最近置顶在前，无置顶为 `[]`），老内核/无 getter 时也保证是数组 |
| `sessions` | 列会话（按授权过滤） | `archived?` |
| `history` | 分页拉历史 | `sessionId`, `beforeSeq?`, `maxMessages?`（**`maxBytes?` 与 `view?` 目前声明了但服务端不读**，见下）；**首屏（不带 `beforeSeq`）的响应额外带 `projections`**（与 REST `GET /chat/sessions/{id}/messages` 同源），翻页不带 —— 投影只要一份，而这一帧有 1 MiB 上限。响应带 `hasMore`，**不带** `nextBeforeSeq`（客户端按 `events` 内的 seq 自行推算游标）。可选 `compact: true`（能力位 `history-compact-v1`，2026-11-24）：请求有界摘要投影（每个超长字符串压到「首 512 + `…[truncated]…` + 尾 512」），响应带 `compact: true` 标明「这批是摘要、别当全文缓存」；纯服务端投影，`beforeSeq` 翻页照旧，不请求时响应与旧版逐字节一致 |
| `history-questions` | **只列每轮用户提问**的窄口（能力位 `history-questions-v1`，2026-12-02） | `sessionId`（必带），`beforeSeq?`（续页游标）、`maxQuestions?`（默认 1000 / 上限 2000）、`maxPages?`（默认 32 / 上限 200）。服务端自己按 `sessions.history` 往前翻（内部每页 200 条 + `compact` 投影），只留 `user/message` 且 `data.source.kind` 缺省或 `user` 的事件 —— `runtime-context`/`skill-catalog`/`time-context`/`agent-instructions` 那些注入内容同为 `user/message`，不滤掉就会把每条回复前的上下文当成一轮。条目为 `{seq, time, text, images?, truncated?}`：`text` 保留内部空白、裁两端、按码位截到 200 字（超了带 `truncated:true`），`images` 是图片/媒体段个数；**文字与图片都为空的不产出条目**（客户端正文也不显示）。应答 `kind:'history-questions'` 带 `{sessionId, questions(升序), hasMore, nextBeforeSeq?, scannedPages}`；**不带 `turn`**（轮次号是客户端拼装后的展示顺序）。需 `chat.read`；不可见会话回 `SESSION_NOT_FOUND` |
| `attachment` | 取附件/图片 base64 | `attachmentId` 或 `sessionId+name` |
| `file-download-open/read/cancel` | 分片下载文件 | open **必带** `requestId`,另带 `sessionId`,`path`（相对会话根，禁 `..`）；read 带 `transferId`,`offset`（严格顺序）；最大 512 MiB，chunk 512 KiB，最大 4 并发，idle 2 min，末块附 `sha256` |
| `file-upload-open/chunk/finish/cancel` | 分片上传文件 | open **必带** `requestId`,另带 `sessionId`,`name`（叶子名）,`size`,`sha256`；chunk 带 `uploadId`,`offset`,`data`（顺序 base64，块 256 KiB）；finish 校验 SHA-256 后经内核附件通道换 `receiptId`；需 `files.write` scope |
| `file-upload-status` | 上传结果幂等查询（2026-11-24，issue #IKXGYW） | 只带 `uploadId`（`requestId` 可选）。应答 `file-upload-status`：`state` = `uploading`（仅本连接可见，带 `offset`/`size`）/ `completed`（带 `receiptId`/`file`/`sha256`）/ `cancelled`。已结束结果保留 2 分钟（`UPLOAD_RESULT_TTL_MS`）且按**设备**归属 —— 断线重连后仍可查「那次 finish 到底成没成功」，不必整文件重传；未知/过期回 `error code:'file-upload-not-found'` |
| `file-resolve` | 文件预览元数据（不取字节） | **必带** `requestId`,另带 `sessionId`,`path`（相对会话根，禁 `..`）；回 `file-resolved` 带 `{path,name,mediaType,size,modifiedAt}`；非普通文件 `file-not-regular`，超下载上限 `file-too-large`；需 `files.read` |
| `host-diagnostics` | 宿主服务注入面诊断（4.5.x 起替代已删的 `GET /api/v1/debug/host-services`） | `requestId?`；回 `host-diagnostics`，`data` 为报告本体 `{pluginVersion,injected,observed,summary}`（有 metrics 收集器时附带 `metrics`）；仅在已鉴权连接可达，未注入报告回 `error` `NOT_FOUND`（404） |
| `host` | 查主机信息 | — | 回 `{version,dshVersion,cwd,attachedSessions,canOpenPath,defaultProvider?,defaultModel?}`；`version` 恒 `remote-bridge`，`dshVersion` 是**真实内核版本**（从 dsh 进程入口解析 `@deepseek-ai/dsh-app-boot`，2026-12-11 起；解析不到回空串，绝不回落桥版本）；`cwd` 仅 `os.homedir()`，不回显授权根绝对路径；无 `canOpenWorkspacePath` 通道时 `canOpenPath:false` |
| `default-model` / `save-default-model` | 读/保存默认模型 | `provider`, `model`, `reasoningEffort?` |
| `models` / `providers` | 模型目录与供应商 | — |
| `commands` / `command-options` / `command-select` | 命令目录与通用二级菜单 | `command-options`：`sessionId`、`command`（仅 `model`/`permission`）；`command-select`：再加 `optionId`（model 的 id 为 base64url 的 `[provider,model]`，opaque 原样回传；permission 为档位 value，提交走 `/permission <id>`） |
| `workspace-changes-summary` | 拉会话某轮改动摘要（能力位 `workspace-changes-v1`，2026-12-03） | `requestId`（≤128）,`sessionId`（≤2048）,`seq`（非负安全整数）；应答 `workspace-changes-summary` 带 `{requestId,sessionId,seq,summary}`，`summary` 为 `{turn,total,added,deleted,files[]}`，**不含 cwd 与快照 ID**；`files` 保留原始数组下标供 diff 定位。要 `chat.read` 且会话可见；缺内核可选服务 `workspaceChanges` 回 `workspace-changes-unavailable`，无该轮摘要回 `workspace-changes-missing` |
| `workspace-changes-diff` | 拉单个改动文件的行级差异（同上能力位） | 另带 `index`（摘要 `files` 数组下标，非负整数）；应答 `workspace-changes-diff` 带 `{requestId,sessionId,seq,index,diff}`，`diff` 为 `{kind:'text'\|'binary'\|'oversized',...}`，text 带 `hunks[]`（每行保留 `+`/`-`/空格前缀） |
| `session-read-subscribe` | 订阅会话已读/未读记录（能力位 `session-read-v1`，issue IL2FG6，2026-12-13） | 无参数（`requestId?`）；幂等，再次订阅会 abort 旧流。服务端回一条 `session-read`（`{type:'baseline',items:SessionReadState[]}`），之后每条变更一条 `session-read`（`{type:'changed',state}`）；流结束回 `session-read-end`。**记录形状原样透传内核**：`SessionReadState = {sessionId,completedTurn,failed,readTurn,manualUnread}`，存宿主内存、重启即丢。3.0 起设备授权根（`principal.rootIds`）已取消，配对设备可见全部已登记根下的会话；`baseline`/`changed` 不再按设备根过滤（DS Bot 内部隐藏会话等既有过滤仍保留）—— 内核的 `follow` 走 owner 身份，本层也不再做设备过滤 |
| `session-read-unsubscribe` | 退订会话已读流 | 无参数；静默生效（不回应答帧） |
| `session-read-mark` | 改一条记录的读位 | `sessionId`（≤2048）,`mark` = `{type:'unread'}` \| `{type:'read'\|'acknowledge',throughTurn:<非负整数>}`；3.0 起配对设备全权限（旧 `chat.write` 门槛已取消）。成功回 `session-read-marked`（`{sessionId,mark}`）；入参不合法回 `INVALID_PARAMS`，缺服务回 `session-read/unavailable`，会话不在已登记根内回 `SESSION_FORBIDDEN` |
| `ds-bot-call` | DS Bot 只读端点调用（能力位 `ds-bot-v1`，issue IL2S3S，2026-12-14） | `endpoint`（白名单：`hello` / `state` / `chat` / `room-chat` / `notices` / `avatar` / `room-progress` / `group-rows` / `group-search` / `group-relay-replies` / `models`）,`payload?`（按端点字段白名单，载荷 ≤16KB；`notices` 游标字段为 `since`）。要 `chat.read`。远程调用走 owner 身份（内核不做设备过滤），桥按 `state` 中 `bots` / `rooms` / `agents` 的会话归属用 `chat.isSessionAuthorized` 构造可见性并过滤所有返回数据（含 `work.paused` 两端归属、`capabilities` 按 `createdBy` 裁剪、`mainBotId(s)` 仅留可见 Bot、`notices` 丢弃无归属条目并保留 `boot`/`seq`/`reset`）；不可见实体与不存在统一回 `ds-bot/not-found`；未知 feed 事件丢弃。调用超时 30s。成功回 `ds-bot-result`（`{ok:true, endpoint, value}`）；缺 `chat.read` 回 `ds-bot-forbidden`，缺服务回 `ds-bot-unavailable`，其余错误走 `ds-bot/*` 错误码的 `error` 帧 |
| `ds-bot-write` | DS Bot 团队协作写操作（能力位 `ds-bot-write-v1`，issue IL2S3S，2026-12-15） | `callId`（1–256 字符，客户端铸的幂等键）,`endpoint`（写白名单，见上）,`payload?`（严格字段白名单，未知字段拒绝，载荷 ≤64KB）。执行前校验实体归属；3.0 起无 scope/allowAllPaths 概念，配对设备对各写端点均为全权限。成功回 `ds-bot-write-result`（`{ok:true, endpoint, callId, value}`）；同一设备/端点/callId 的 24h 内成功结果幂等回放，并发重复只发一次上游；缺服务回 `ds-bot-unavailable`，上游 `bot/stale` → `ds-bot/conflict`，写超时/断连 → `ds-bot/outcome-unknown`（结果未知，不可自动重试），其余走 `error` 帧 |
| `ds-bot-feed-subscribe` | 订阅 DS Bot 实时推送流（能力位 `ds-bot-v1`，issue IL2S3S） | 无参数；3.0 起配对设备即全权限。内核 `dsBot/feed` 事件经桥按可见性过滤后作为 `ds-bot-feed`（`{event, data}`）推送；流结束或订阅失败回 `ds-bot-feed-end`（`{reason, code?, message?}`）；缺服务回 `reason:'unavailable'` |
| `ds-bot-feed-unsubscribe` | 退订 DS Bot 推送流（同上能力位） | 无参数；结束当前流并回 `ds-bot-feed-end {reason:'unsubscribed'}`（不回应答帧） |
| `git-repo` / `git-status` / `git-diff` / `git-log` / `git-show` / `git-branches` / `git-overview` | 手机端 Git 只读封闭动词（能力位 `git-v1`，LOCAL-01） | `workspaceId`（或 `sessionId`，按会话可见性解析）＋可选 `repo`（必须落在已登记根并含 `.git`）；`git-diff` 另收 `path?` / `staged?` / `commit?`（单文件 diff ≤200 KB，按完整 hunk 截断）；`git-log` 收 `limit?` ≤200 / `skip?`；`git-show` 收 `hash?`。返回同名 kind，带 `requestId` 回显；错误走 `error` 帧的 `PATH_OUTSIDE` / `NOT_A_REPO` / `FORBIDDEN` / `BAD_REQUEST` / `GIT_UNAVAILABLE` / `TIMEOUT` |
| `git-stage` / `git-unstage` / `git-commit` / `git-checkout` / `git-push` / `git-commit-message` | 手机端 Git 写封闭动词（能力位 `git-v1`，LOCAL-01） | 与读动词同样的仓库授权；`stage`/`unstage` 收 `paths[]` 或 `all:true`（≤1000 文件），写按仓库串行防 `.git/index.lock`；`commit` 收 `message`（≤8000 字），挡冲突与空暂存并语义化 `HOOK_FAILED` / `GIT_IDENTITY_MISSING`；`checkout` 收 `branch` + `create?`，挡 detached 与脏工作区；`push` 只推当前分支到上游、**永不 force**；`commit-message` 收 `provider` + `model`，采样 `git diff --cached` 调宿主模型 30s 超时。所有动词不收 git 子命令、URL 或 force 开关 |
| `git-prs` / `git-pr-checks` / `git-pr-ready` / `git-pr-merge` / `git-pr-comments` | GitHub PR 封闭动词（能力位 `git-v1`，LOCAL-01） | 同仓库授权，origin 必须是 github.com；基址写死 `https://api.github.com`，凭据只取宿主环境 `GITHUB_TOKEN` / `GH_TOKEN`，不收调用方 URL/host/method/GraphQL；`merge` 只许 `squash`/`merge`；令牌缺席或网络不通回 `GH_AUTH` / `GH_UNAVAILABLE` / `GH_RATE_LIMITED` |
| `relay-routes` / `relay-config` / `relay-diagnostics` / `relay-enabled` / `relay-reconnect` / `relay-check-port` / `relay-probe` | 候选线路数据化与中继控制诊断（能力位 `relay-routes-v1` / `relay-control-v1`，LOCAL-02/03） | `relay-routes` 回 `{routes:[{url,name,transport}]}`（数据化候选，端口迁移后按实际端口上报）；其余六帧不开放远端写/诊断入口，回 `{ok:false,code:'NOT_IMPLEMENTED'}`，控制面仍仅本机回环 |
| `session-step` / `session-changes` / `turn-steps` / `stop-summary` / `run-timeline` / `answer-sources` | 过程详情、停止交代与来源指针（能力位 `process-detail-v1`，LOCAL-04） | 需 `sessionId`，先经 `chat.requireSession` 判会话可见性；缺宿主过程详情投影时回结构化 `NOT_IMPLEMENTED`，不静默空表 |
| `skills` / `skill-content` / `skill-create` / `skill-save` / `skill-delete` / `skill-trash` / `skill-trash-restore` / `action-card-act` | 技能与操作卡封闭动词（能力位 `skills-management-v1`，LOCAL-05） | `skill-content` 与 `action-card-act` 已走内核白名单（`agentPresets/read` / `actionCards/act`，按 `sessions` 维过滤）；其余技能 CRUD 帧在宿主技能服务缺席时回 `NOT_IMPLEMENTED` |
| `subagent-prompt` / `subagent-interrupt` / `references` | 子代理续话、打断与 @ 引用发现（能力位 `references-v1`，LOCAL-06） | 经 `kernel-call` 白名单唯一执法：`subagents/prompt` / `subagents/interruptByUser` / `fileReferences/list`；`references` 另可按需查 `sessionReferenceResolver/candidates`。会话维由桥侧 `guard.sessionVisible` 判，引用结果不含正文 |
| `channels` / `channel-discover` / `channel-save` / `channel-delete` / `deepseek-account` / `credentials-describe` | 渠道、账号与凭据描述投影（能力位 `channels-management-v1`，LOCAL-07） | 不开放凭据值上行与内置渠道写；宿主服务缺席回 `NOT_IMPLEMENTED`。凭据命名空间写仍走既有 `settings-namespaces` / `plugin-settings-mutate` 白名单路径 |
| `device-tools-register` | 手机登记能力模块（能力位 `device-tools-v1`，2026-12-03） | `version`(1),`requestId`（≤128）,`capabilityRevision`（≥1 的单调计数）,`platform?`('ios'\|'android'),`modules[]`（≤7 项，`{id,enabled,available,tools?}`；**不写 `tools` 表示该模块用旧版工具集**，写了则与服务端工具目录取交集，手机不能自造能力）,`permissionChanges?`（7 模块的布尔补丁；给未同时 enabled+available 的模块授权会被拒 `permission_save_failed`）。应答 `device-tools-registered` 带新的 `connectionLeaseId` 与生效权限 |
| `device-tools-status` | 问本连接是否已登记 | `version`(1),`requestId`；应答 `device-tools-status` 带 `status` = `registered`\|`not-registered`，只有**登记 owner 连接**看得到模块与权限 |
| `device-tool-result` | 回设备工具调用结果 | `version`(1),`invocationId`,`connectionLeaseId`,`status`='success'\|'error',`result?`,`error?`（`error.code` 须匹配 `^[a-z_]{1,64}$`）；租约不符（`stale_lease`）或超 128 KiB（`result_too_large`）会被拒 |
| `device-tool-cancelled` | 回「本次调用已被手机取消」 | `version`(1),`invocationId`,`connectionLeaseId` |
| `command-execute` | 执行斜杠命令 | `line`, `ui.kind` ('immediate'|'input'|'select'), `source` ('host'|'skill') |
| `select-model` | 切换当前会话模型 | `sessionId`, `provider`, `model`, `reasoningEffort?` |
| `permission-options` / `permission` | 权限档位 | `permission`：`sessionId`、`name`（走官方 `/permission <name>` 命令，不触发模型，回 `{set,commandId,result}`） |
| `context-usage` | token 用量 + 上下文占用投影 | `sessionId`；读会话投影 `tokenUsage`/`contextPressure` |
| `session-stats` | 会话执行统计（输入框统计条） | `sessionId`；读投影 `sessionStats`/`tokenUsage`/`contextPressure` |
| `tasks` / `goal` | 任务列表/当前目标基线（只读会话投影） | `sessionId`；回 `asOfSeq` + `todos`/`goal`，未写入过为 `null` |
| `goal-edit` / `goal-pause` / `goal-resume` / `goal-clear` | 当前目标写操作（compare-and-set） | `sessionId`, `ref:{id,revision}`，edit 另带 `objective?`/`maxGoalRounds?`；代理内核 goals Remote，老内核回 `unsupported` 走 REST |
| `session-queues` | 读当前会话的排队队列（issue IKX1ZM） | `sessionId`；读会话投影 `inbox`（`next-turn`/`next-step` 两个槽位）并归一成 `queue: QueueEntry[]`，**不**走内核 `session/state`（冷会话那里 `queue` 是 `null`）。无会话返回 `SESSION_NOT_FOUND` |
| `queue-update` | 改一条排队项（撤回/改插话/改文本） | `sessionId` + `itemId`（别名 `inboxId`/`requestId`）+ `action:'remove'\|'steer'\|'edit'`，edit 必带非空 `text` 或 `textParts`（1–100 个 `text`/`quote` 部分，与 `text` 互斥，`quote` 以 `> ` 段落落到正文）；代理内核 `session/updateQueue`（`{request:{sessionId,itemId,action}}`），成功回 `queue-updated` 带重读的整份 `queue`；内核错误码原样透传（如 `QUEUE_TOO_LATE`/`TURN_ENDED`），老内核回 `unsupported` |
| `goals-get` | 读当前目标**含 activation**（issue IKX1ZM） | `sessionId`（内核侧 `agentId`）；代理内核 `goals/get`，回 `{goal: GoalView\|null, activation:'armed'\|'disarmed'}`。`goal` 投影**故意不含** activation，所以这个能力只能走 Remote；老内核回 `unsupported` |
| `plugin-catalog` / `plugin-inspect` / `plugin-install` / `plugin-settings` | 插件管理（paired 控制连接） | — |
| `agent-presets` / `session-agent-preset` / `select-agent-preset` | Agent 预设 | `agent-presets` 列清单；`session-agent-preset`（`sessionId`+`agentPresetId`，锁定后不可改）与 `select-agent-preset`（`sessionId`+`agentPresetId`，为会话选一个预设）**均已实现**，二者应答都是 `kind:'sent'` + `data.type` 为同名帧（配对应看 `data.type`，别只看 kind） |
| `question-answer` / `question-cancel` | HITL 提问回应 | answer：`callId`/`rpcId`,`answers[]`；cancel：`sessionId`+`rpcId`（上游）或 `callId`（本桥），回 `{kind:'question-response',action:'answer'\|'cancel',accepted}`。cancel 只能作废本桥接管、正阻塞 agent 的前台提问；内核无 continued 提问取消通道 |
| `questions` | 拉会话待处理提问（只读，2026-11-27） | `sessionId`；回 `{kind:'questions',data:{sessionId,items}}`，`items` 与已删除的 REST `GET /chat/sessions/{id}/questions` 同形（含内核 `continued` 那半）。客户端重连后用它补齐待处理项；该 REST 已不存在，帧是唯一读面；只读，不改任何挂起状态 |
| `approval-response` | HITL 审批回应 | `approvalId`, `outcome: 'allowed-once'|'rejected'` |
| `session-create` | 提前建空会话（不发消息） | 两种寻址，与 REST `POST /chat/sessions` 同语义：① `workspaceId`（只认工作区，推荐 —— 客户端不必知道「哪个根 + 相对路径」）；② `rootId?`（缺省取首个授权根）+ `cwd?`（相对根）。另带 `agentPreset?` 与 `reuseBlank?`：`reuseBlank !== false` 时优先复用同路径的空白会话，`false` 则强制新建。响应 `session-created` 带 `{sessionId, rootId \| workspaceId, agentPreset?}`，`agentPreset` 是内核落定后的值（可能被改写），客户端应据此刷新而不是假定自己选的那个生效 |
| `session-cancel` / `session-archive` / `session-rename` / `fork` | 会话生命周期 | `sessionId` |
| `session-pin` / `session-unpin` | 置顶/取消置顶会话（能力位 `session-pin-v1`） | `sessionId`；应答 `session-pinned` / `session-unpinned` 带 `{sessionId, pinnedSessionIds}`（完整集合，最近置顶在前）。越权 id 回 `SESSION_NOT_FOUND`；重复操作幂等 |
| `session-wait` | 长轮询会话状态（DSH 0.2.2 `session/wait`，P2-C） | `sessionId`, `timeoutMs?`（1–120000，缺省 30000）, `afterSeq?`, `maxMessages?`（1–200）；应答 `session-waited` 带 `{sessionId, wait:{reason:'idle'\|'input-required'\|'timeout', state, output}}` 原样透传内核结果 |
| `roots-list` | 授权根清单（4.5.x 起替代已删的 `GET /api/v1/roots`） | 无必填参数（`requestId?`）；回 `roots-list {roots:[{id,label,createdAt}]}`，**刻意不含根的绝对路径** |
| `root-resolve` | 宿主绝对路径解析（4.5.x 起替代已删的 `GET /api/v1/roots/resolve`） | `path`（必填宿主绝对路径）→ `root-resolved {rootId,path,kind,size,modifiedAt,contentType}`；空/缺 `path` → `BODY_INVALID` 400，相对路径 → `PATH_NOT_ABSOLUTE` 400，越界 → `PATH_OUTSIDE_ROOTS` 404，不存在 → `PATH_NOT_FOUND` 404；响应不含根的绝对路径 |
| `file-list` | 已登记根内目录列举（`GET /roots/{rootId}/entries` 的帧等价物） | `rootId?` + `path?`（**根内相对路径**，缺省 `''` = 根目录）、`limit?`、`cursor?`。**2026-11-28 修正**：给了 `rootId` 时相对 `path` 就按该根解析（此前非空 `path` 一律当宿主绝对路径）；不带 `rootId` 的相对路径落首个已登记根；**绝对宿主路径仍兼容**，但必须命中已登记根，否则 `PATH_OUTSIDE_ROOTS`；`..` 等非法段回 `PATH_INVALID`，不存在的 `rootId` 回 `ROOT_NOT_FOUND`；3.0 起配对设备全权限（旧 `files.read` 门槛已取消） |
| `directory-create` / `workspace-create` / `workspace-update` / `workspace-delete` | 目录与工作区操作（后两帧需 `workspace-manage-v1`，2026-11-28） | `directory-create`/`workspace-create`：`rootId?`,`path`（`directory-create` 还可带 `name`），均限已登记根内；根内浏览用 `file-list`。`workspace-update`：`workspaceId`+`name` → `workspace-updated {workspace}`；`workspace-delete`：`workspaceId` → `workspace-deleted {workspaceId}`；3.0 起配对设备全权限（旧 `chat.write` 门槛已取消），不可见 id 回 `WORKSPACE_NOT_FOUND` |
| `file-write` / `file-rename` / `file-delete` | 文件写/改名/删除（能力位 `file-write-v1`，2026-11-28） | `rootId?` + 根内相对 `path`（`file-rename` 用 `from`/`to`）；`file-write` 另带 `content`（**标准 base64**，上限与 REST `PUT …/content` 同源、默认 20 MiB）、`expectedSha256?`（64 hex；不符回 `SHA256_MISMATCH`）、`createParents?`；写覆盖由桥补 ETag 前置条件。回 `file-written {rootId,path,size,sha256}` / `file-renamed {rootId,from,to}` / `file-deleted {rootId,path,trashId}`。3.0 起配对设备全权限（旧 `files.write` / `files.delete` 门槛已取消）。路径以根内相对路径为主；`file-rename` 的 `from`/`to` 与 `file-delete` 的 `path` 也兼容已登记根内的宿主绝对路径（realpath 归一后必须落在同一根，否则 `PATH_OUTSIDE_ROOTS`），应答仍回相对路径 |
| `trash-list` / `trash-restore` | 回收站列表/恢复（能力位 `file-trash-v1`，2026-11-28） | `trash-list`：`limit?`（默认 200、上限 500）→ `{entries:[{trashId,rootId,path,kind,deletedAt,size}]}`，只列已登记根（3.0 起配对设备可见全部，旧 `files.read` 门槛已取消）。`trash-restore`：`trashId`,`overwrite?` → `{rootId,path}`；未知/已恢复回 `TRASH_NOT_FOUND`，不属于已登记根回 `ROOT_FORBIDDEN`，目标已存在回 `RESTORE_CONFLICT`（`overwrite:true` 先把占位项移进回收站再重试一次） |
| `agent-team` / `subagents` | 智能体团队/子会话目录（只读会话投影） | `sessionId`, `requestId?`（应答回显，见上）；回 `projectionState:'ready'|'unavailable'|'migration-required'`。`agent-team` 另回 `data.enabled`（布尔，缺省 false；同步镜像在 `data.agentTeam.enabled`），`members` / `tasks` 与三态语义不变；`enabled` 非布尔按 false，不把整帧判成 `BAD_PROJECTION` |
| `subagent-history` | 子会话历史（能力位 `subagent-history-v1`，2026-11-28） | `leadSessionId`,`subagentId`,`beforeSeq?`,`maxMessages?`；先按投影验成员关系（非成员回 `SUBAGENT_NOT_FOUND`），再代理内核 `sessions.history`；回 `subagent-history {leadSessionId,subagentId,events,hasMore,…}`；需 `chat.read` |
| `team-mode-set` | 团队动作会话级开关写帧（能力位 `team-mode-v1`，2026-12-18） | `sessionId`（非空，≤2048 字符）,`enabled`（**必须是 boolean**）,`requestId?`。先判会话可见性（不可见/不存在统一回 `SESSION_FORBIDDEN`，不触达内核），再以 owner peer 调 `agentTeams/setEnabled({agentId:sessionId, enabled})`。成功回同名帧 `{sessionId, enabled, requestId?}`；缺 `sessionId` 回 `MISSING_PARAMS`，`enabled` 非布尔回 `INVALID_PARAMS`，Remote 缺席回 `team-mode-set/unavailable`，内核 `ok:false` 或抛错回 `team-mode-set/failed`（固定文案，不透上游路径）。该 namespace 在 kernel-call 拒绝名单里，**没有通用调用面**，只能走本帧 |
| `speech-catalog` / `speech-subscribe` / `speech-unsubscribe` / `speech-configure` / `speech-prepare` / `speech-cancel-preparation` / `speech-transcribe` / `speech-cancel` | 官方语音输入（纯代理内核 speech Remote） | `requestId?`（应答回显；`speech-state` 等推送帧自带的是订阅上下文里那个 id，不跟随本次请求），transcribe 带 `audioBase64`（16k PCM16 WAV，≤4 MiB）、`providerId?`、`language?` |
| `schedule-catalog` / `schedule-list` / `schedule-history` / `schedule-update` / `schedule-delete` | 定时任务（代理内核 schedule Remote，DSH 0.2.2 记录面） | catalog 无会话；其余带 `sessionId`； **`schedule-list` 支持宿主级分页**（能力位 `schedule-management-v2`）：给 `active?`（布尔）/ `limit?`（1–500，默认 100）/ `offset?`（≥0，默认 0）即走内核 `schedule/list` 的宿主级任务视图，回 `{items, shown, total, limit, offset}`；与 `sessionId` **互斥**（同给回 `BAD_REQUEST`）；只给 `sessionId` 是旧口径（会话维度，且只列 `status==='active'` 的任务）。`schedule-delete-inactive` 是全局清理，**必须带 `confirm:true`**，否则回 `BAD_REQUEST`；update 带完整 `expected`+`change`（桥只取 `expected.updatedAt` 做 `expectedUpdatedAt` 乐观并发，`change` 即 `patch.timing`）；回程记录按旧形状呈现（`sessionId` 从内核 `target` 派生，`paused`/`ended` → `inactive`，新字段原样透传）；**scope：catalog/list/history 需 `chat.read`，update/delete 需 `chat.write`** |
| `kernel-call` | 通用内核调用（**仅 `dshrb-v1`**，issue #26 阶段 5；不按业务类目造新帧，端点名走内核描述符） | `callId`（客户端自铸，重试带同一个即按 `(principal,callId)` 幂等回放，24 h）、`endpoint`（内核原名 `namespace/method`，桥不维护第二份端点表）、`args?`（严格按描述符键集，多/漏键本地拒）。回一帧 `kernel-call-result`；授权失败在结果帧 `ok:false`（`METHOD_NOT_ALLOWED`，先于目录查询 ⇒ 不可拿错误码探端点存在性）、`kernel/endpoint-unknown`、`call/in-flight`、`call/cancelled`、端点自身错误。帧形状错回 `error BAD_REQUEST`；清单里没提供 `dshrb-v1` 的连接上不启用（老连接的能力面里没有这帧）；流式端点结果为 `{frames,truncated?}`（默认收 64 帧） |
| `kernel-call-cancel` | 取消一次在飞行中的内核调用（**仅 `dshrb-v1`**） | `callId`；尽力而为 —— 已结算的调用结果帧照样会来，客户端按 `callId` 去重。匹配不到在飞行的调用回 `error code:'call/not-found'`；被取消的那次以结果帧 `ok:false` + `call/cancelled` 结算，且**不进幂等**（重试应真的重试） |
| `plugin-detail` | 读某个插件包的详情（issue #26 阶段 7） | `{name, language?, options?}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `settings.*` scope |
| `plugin-install-status` | 查一次安装的进度（`installId` 是 `plugin-install` 返回值里的 id，issue #26 阶段 7） | `{installId}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `settings.*` scope |
| `plugin-remove` | 卸载已安装的插件包（issue #26 阶段 7） | `{name}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `settings.*` scope |
| `plugin-update` | 更新已安装的插件包（可指定版本，issue #26 阶段 7） | `{name, version?, options?}`； **应答 kind 是 `plugin-update-result`**（不是同名）；帧的 `requestId` 会透传给内核 `updateBundle` 的 `options.requestId`，这样内核的 `plugin-manager/update-state` 事件才对得上号 —— 进度帧 `plugin-update-state {requestId, step}` **只发给发起这次更新的那条连接**，`step` ∈ `checking`/`removing`/`installing`/`restoring`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `settings.*` scope。**两层结果与断线核实语义见下方「插件更新的两层结果与断线核实」** |
| `plugin-versions` | 列某个插件包已发布的版本（issue #26 阶段 7） | `{name, options?}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `settings.*` scope |
| `plugin-registries` | 列已配置的插件源（issue #26 阶段 7） | `{}`（无参）；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `settings.*` scope |
| `plugin-install-cancel` | 取消一次插件安装（能力位 `plugin-management-v1`） | `{installId}`；落点 `pluginManager/cancelInstall`（内核 `requestId` 即手机的 `installId`）；回包带 `{status:'cancelled'\|'too-late'\|'not-running'}`；缺 `installId` 回 `BAD_REQUEST`；需 `settings.write` |
| `plugin-bundle-set-enabled` | 开关一个插件包（能力位 `plugin-management-v1`） | `{name, enabled}`（`enabled` 必须是布尔）；落点 `pluginManager/setBundleEnabled`；需 `settings.write` |
| `plugin-entry-set-enabled` | 开关一个插件条目（能力位 `plugin-management-v1`） | `{id, enabled}`（`enabled` 必须是布尔）；落点 `pluginManager/setPluginEnabled`；需 `settings.write` |
| `plugin-settings-mutate` | 改插件设置命名空间（能力位 `plugin-management-v1`） | `{ns, expectedRevision, ops[]}`；`expectedRevision` 是**必填的非负安全整数**（CAS，缺省即拒）；`ops` 为 1–100 个 `{op:'set'\|'unset', path:[…], value?}`；落点是桥既有的命名空间写入路径（不另写一份校验）；缺命名空间写入服务回 `PLUGIN_SETTINGS_UNAVAILABLE`；需 `settings.write` |
| `settings-namespaces` | 读插件设置命名空间（能力位 `settings-namespaces-v1`） | `{requestId?}` → `{writable, namespaces, requestId?}`，与退役的 REST `GET /settings/namespaces` **同形**（同一 `describeNamespaces()` 投影：secret 脱敏、逐条标 `writable`）；缺适配器回 `PLUGIN_SETTINGS_UNAVAILABLE` |
| `message-open` | 开一次大消息上传（能力位 `large-message-v1`） | `{sessionId, mode, clientTimeZone, clientRequestId, totalBytes, locale?, requestId?}` → `{ok:true, uploadId, requestId?}`；`totalBytes` 是 content JSON 的字节数，上限 12 MiB（与退役 REST 对齐） |
| `message-chunk` | 送一片 base64（能力位 `large-message-v1`） | `{uploadId, index, data(base64), requestId?}` → `{ok:true, uploadId, index, received, requestId?}`；单片 ≤512 KB base64、片数 <256；同 index 不同 data 回 `CHUNK_CONFLICT` |
| `message-finish` | 组包并投递（能力位 `large-message-v1`） | `{uploadId, requestId?}` → `{ok:true, message, requestId?}`；按 index 拼回 JSON → `PromptContentPart[]`，走与 `message` 帧同一个 `chat.prompt`；finish 后 upload 即删，重放回 `UPLOAD_NOT_FOUND` |
| `plugin-version-exemptions` | 列版本豁免（能力位 `plugin-management-v1`） | 无参；落点 `pluginManager/listVersionExemptions`；需 `settings.read` |

### 插件更新的两层结果与断线核实

`plugin-update` 的结果是**两层**的，别只读外层：

- **外层** `PluginUpdateResult`：`{from, to, step}`，`step` ∈ `check` / `remove` / `install`；
  另有可选的 `restore: ChangeResult` —— 只在**目标安装失败或被取消、而旧版本已经被移除**时出现，
  表示「回滚旧版本」的结果。
- **内层** `ChangeResult`：`{changed, application, stage, target, …}`，
  `application` ∈ `applied` / `restart-required` / `overridden` / `failed` / `cancelled`。
  `restart-required` 要提示用户重启 DSH 再重新查目录。

`restore.application === 'failed'` 时 UI 必须**显式**显示「恢复失败」，并给出刷新、
诊断信息与 Host 日志入口 —— 这不是「更新失败」的一种普通形态，它是**旧版本也没了**。

**断线核实（客户端纪律，服务端没有专门帧）**：

1. 连接中断后**重新请求 `plugin-catalog`**，以目录里的实际版本与错误状态核实结果。
2. `plugin-install-status` 查的是**安装子任务**，**不代表整个更新与恢复过程完成**。
3. 客户端必须保留「**结果待核实**」状态：断线**既不能**直接标成成功，**也不能**直接标成失败。
4. **不要自动再发一次更新** —— 更新可能是幂等的，也可能不是，重发等于赌。
5. 进度帧的 `restoring` 只表示**开始**恢复，最终以 `restore` 结果或重连后的实际目录为准。

第 3、4 条是**客户端的义务**而不是桥的义务：桥这边已经把该发的都发了（两层结果 +
进度 + 目录可重查），「断线后怎么办」是 App 侧的状态机。
| `plugin-version-exemption-set` | 设一条版本豁免（能力位 `plugin-management-v1`） | `{packageVersion, runtimeVersion, enabled, acceptRisk?}`（`enabled` 必须是布尔）；落点 `pluginManager/setVersionExemption`；需 `settings.write` |
| `schedule-create` | 创建定时任务（`request` 原样透传内核 `schedule/create`，issue #26 阶段 7） | `{request}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `chat.write` scope |
| `schedule-edit` | 编辑定时任务（`request` 原样透传内核 `schedule/edit`，issue #26 阶段 7） | `{request}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `chat.write` scope |
| `schedule-view` | 读单条定时任务（`request` 原样透传内核 `schedule/view`，issue #26 阶段 7） | `{request}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `chat.read` scope |
| `schedule-run` | 立刻执行一次定时任务（`request` 原样透传内核 `schedule/run`，issue #26 阶段 7） | `{request}`；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `chat.write` scope |
| `schedule-delete-inactive` | 清理已停用/已结束的定时任务（无参，issue #26 阶段 7） | `{}`（无参）；响应为同 kind 帧，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）；需 `chat.write` scope |
| `job-list` | 读会话后台任务清单（2026-11-27） | `sessionId`；回 `{kind:'job-list',data:{sessionId, jobs}}`，`jobs` 与 REST `GET …/jobs` 同形；需 `chat.read` + 会话可见 |
| `job-output` | 增量读任务输出（2026-11-27） | `sessionId`,`jobId`,`cursor?`（非负安全整数，省略=从最旧保留字节开始）；回 `{kind:'job-output',data:{jobId,output,nextCursor,truncated}}` —— `output` 即 REST 的 `text`，`nextCursor` 即 `next`，`truncated` 即 `lossy`；需 `chat.read` + 会话可见 |
| `job-kill` | 终止任务（2026-11-27） | `sessionId`,`jobId`；回 `{kind:'job-kill',data:{jobId,killed}}` —— `killed:true` 仅表示终止请求已受理（REST `requested`），`false` 表示任务已终态（REST `already-finished`）；需 `chat.write` + 会话可见 |

> **`history` 帧里 `maxBytes` / `view` 的现状（issue #32）**：这两个字段在
> `ClientFrame` 类型里声明了（`src/host/ws-protocol.ts`），但**服务端不读、不转发**
> —— `src/host/ws-basic.ts` 的 `history()` 只转发 `beforeSeq` 与 `maxMessages`。
> 字节上限是**服务端固定值**：`src/host/history-budget.ts` 的 `HISTORY_BYTE_BUDGET`
> （2 MiB，单事件 512 KiB、单条 8 000 字符）；整份超限时丢最旧的事件并把响应标
> `truncated:true`，单条超限时在该事件上标 `bridgeTruncated:true`。
> 客户端**不要**依赖「带 `maxBytes` 就能控制体积」，也不要把 `view` 当成多视图开关
> （当前只有一种视图语义）。响应帧带 `hasMore` 但**不带** `nextBeforeSeq`；
> 翻页游标按 `events` 内的 seq 自行推算。

> **阶段 8（issue #26 / MOB-012）删掉的声明**：`search` / `defaults` / `set-default` /
> `directories` 曾经声明在词表里，但只会回结构化 `NOT_IMPLEMENTED`
> （内核没有对应通道，或 `directories` 与「仅已登记根可见」的模型冲突）。声明一个永远不工作的帧
> 等于把「能力暂缺」当承诺，所以这 4 个名字已从 `ClientFrameType` 与 AsyncAPI enum 删除；
> 再发送它们与拼错帧同路，回 `UNKNOWN_TYPE`。仍声明、但当前连接/内核缺能力的帧（插件族在
> 没协商 `dshrb-v1` 或宿主无 `pluginManager` 时）继续回 `NOT_IMPLEMENTED`。
>
> `queue-update` 当时也在这一批里（内核那时没有队列写通道）；issue IKX1ZM 起内核已有
> `session/updateQueue`，这条帧带着真实现回到词表 —— 该 case 不再是「死声明」，而是能力位
> `mobile-queue-v1` 下的正常帧。

### 服务端→客户端帧（{kind: …}）

| kind | 说明 |
|---|---|
| `hello` | 连接即推（见上）；`port` 为本连接实际接入的本地端口，`clients` 为当前已鉴权连接数 |
| `pong` | 心跳应答（`{at,time}`，同一毫秒时间戳） |
| `subscribed` | 订阅确认 |
| `sent` | 消息已发（应答帧，回显 `requestId`） |
| `workspaces` / `sessions` / `history` | 查询响应（会话搜索没有 WS 通道；`search` 帧已在阶段 8 从词表删除，发送即 `UNKNOWN_TYPE`）。`workspaces` 的 `data` 为 `{workspaces, pinnedSessionIds}`，后者恒为数组 |
| `commands` / `command-options` / `command-executed` / `command-selected` | 命令响应；`commands` 另带 `builtinTokens`（0.2.2 一方命令 en/zh 六条）与每条目的 `definitionId`/`builtin`（P2-B） |
| `attachment` / `file-list` / `directory-create` / `file-download-opened/chunk/cancelled` | 附件、目录浏览/建目录与文件下载（chunk 末块带 `sha256`） |
| `roots-list` / `root-resolved` / `host-diagnostics` | 授权根清单、绝对路径解析与宿主诊断应答（4.5.x 起；`roots-list` 只含 `{id,label,createdAt}`，`root-resolved` 是 `{rootId,path,kind,size,modifiedAt,contentType}`，`host-diagnostics` 为报告本体；三者均不包含宿主绝对路径，全部带 `requestId` 回显） |
| `file-written` / `file-renamed` / `file-deleted` / `trash-list` / `trash-restored` | 文件写/改名/删除与回收站应答（2026-11-28）。`file-written` 带 `{rootId,path,size,sha256}`（sha256 是**实际写入**字节的摘要，不是请求里的 `expectedSha256`）；`trash-list` 带 `{entries[]}`；路径恒为根内相对路径，不回显宿主绝对路径 |
| `file-upload-opened/chunk-accepted/completed/cancelled` | 分片上传（completed 带 `receiptId` 与 `sha256`） |
| `file-upload-status` | 上传结果查询应答（`state` 三档，见上表） |
| `session-cancelled` | 会话取消回执 |
| `session-created` / `session-archived` / `session-pinned` / `session-unpinned` / `session-renamed` / `session-waited` / `fork` / `workspace-create` / `workspace-updated` / `workspace-deleted` | 会话与工作区生命周期（`session-created` 带 `{sessionId, rootId \| workspaceId, agentPreset?}`；`session-pinned`/`session-unpinned` 带 `{sessionId, pinnedSessionIds}`；`workspace-updated` 带 `{workspace}`，`workspace-deleted` 带 `{workspaceId}`） |
| `error` | 错误（不回显绝对路径）；**带** `data.requestId` 与 `data.requestType`——前者钉到具体在途请求，后者说明是哪类请求。分发**前**的拒绝（`UNKNOWN_TYPE`/`INVALID_FRAME`/`MISSING_TYPE`）没有 `requestType`（没有处理器可署名）；`UNKNOWN_TYPE` 仍带 `requestId`（若请求给了） |
| `device-tools-registered` | 登记回执（能力位 `device-tools-v1`）：带新 `connectionLeaseId`、`capabilityRevision`、`permissions` 与 `modules` |
| `device-tools-status` | 登记状态应答：`{requestId,status,statusQuery,connectionLeaseId?,capabilityRevision?,permissions?,modules?}` |
| `device-tool-invoke` | 请手机执行一项能力（能力位 `device-tools-v1`）：带 `invocationId`,`connectionLeaseId`,`sessionId`,`toolCallId`,`tool`,`arguments`,`timeoutMs`（120000）,`consentContext`。**写入类工具**在手机于结果回来前断开时降级为 `outcome_unknown`（可能已写入，不得盲目换 id 重试） |
| `device-tool-cancel` | 中止一次在飞调用（超时/abort 时发） |
| `device-tools-permissions` | 权限变更推送（撤销模块时先取消该模块在飞调用） |
| `workspace-changes-summary` / `workspace-changes-diff` | 工作区变更摘要与差异应答（能力位 `workspace-changes-v1`），字段见上表 |
| `session-read` | 会话已读流推送（能力位 `session-read-v1`）：`baseline` 带 `items[]`，`changed` 带 `state`。**推送帧，不带 `requestId`** |
| `session-read-marked` | `session-read-mark` 的应答：`{sessionId,mark}`，客户端据此替换本地值 |
| `session-read-end` | 该条已读流结束：`reason` = `closed`（上游关了，重订阅即可）\| `unavailable`（内核没这服务，附 `message`）\| `invalid-response`（上游形状不合规）\| `failed`（附 `code`/`message`，文案不透宿主路径）。收到后应停推并在下次进前台时重订阅 |
| `ds-bot-result` | `ds-bot-call` 成功应答（能力位 `ds-bot-v1`）：`{ok:true, endpoint, value}`，`value` 已按会话可见性裁剪/脱敏；参数、端点与内核错误走 `error` 帧（`ds-bot/*` 错误码：`ds-bot/unsupported` / `ds-bot/invalid-params` / `ds-bot/payload-too-large` / `ds-bot/not-found` / `ds-bot/refused` / `ds-bot/unavailable` / `ds-bot/failed` / `ds-bot/invalid-response` / `ds-bot/too-large`） |
| `ds-bot-write-result` | `ds-bot-write` 成功应答（能力位 `ds-bot-write-v1`）：`{ok:true, endpoint, callId, value}`，`value` 已按写后可见性裁剪；幂等回放同形；参数、归属与上游错误走 `error` 帧（含 `ds-bot/not-found` / `ds-bot/refused` / `ds-bot/conflict` / `ds-bot/outcome-unknown`） |
| `ds-bot-unavailable` | 内核没有可用 ds-bot Remote 时的 `ds-bot-call` 应答：`{code, message}` |
| `ds-bot-forbidden` | 缺 `chat.read` 时的 `ds-bot-call` 应答：`{code, message}` |
| `ds-bot-feed` | **主动推送**（不带 `requestId`）：`{event, data}`；事件与数据按会话可见性过滤，未知/不可见事件丢弃。`event` 共 8 类：`hello` / `revision` / `live` / `message` / `stream` / `send-confirmed`（发送确认，实现里第 8 类，早期调查报告只列 7 类）/ `notice` / `room`，权威枚举见 `docs/api/asyncapi.yaml` 的 `DsBotFeedEvent`；其中 `room` 的 `data` 只有 `roomId`，`hello`/`revision` 只带白名单字段（revision/api/boot/seq/plugin/capabilities），其余事件按 ownership 过滤后透传 |
| `ds-bot-feed-end` | **主动推送**（不带 `requestId`，在 `REQUEST_ID_ECHO_EXCLUDED_KINDS` 中）：`{reason, code?, message?}`，`reason` = `unsubscribed` / `forbidden` / `unavailable` / `closed` / `invalid-response` / `too-large` / `failed` |
| `event` | 内部事件透传（与 `/api/v1/events` 同源，受 scope/授权过滤）；推送帧，不带 `requestId` |
| `tasks` / `goal` / `goal-edit` / `goal-pause` / `goal-resume` / `goal-clear` | 任务/目标投影（tasks/goal 读基线，goal-* 为写应答带新 `ref` 或 `cleared:true`）。`goal-clear` 另带 `clearedAt` 与内核返回的墓碑 `ref`（revision = 清除前 + 1）。目标变化现在有推送帧 `goal-updated`（见下），不再要求客户端轮询 |
| `timeline` | Timeline 只读投影**读帧应答**（2026-12-15，issue `IL00L4`）：`{sessionId, asOfSeq, timeline}`。`timeline` 是内核 `dsh-timeline` 的 view（`{trees, annotations, activeTreeId, reports, error}`），整份值；宿主未启用该实验插件时 `timeline:null`。与 `tasks` 同构、控制面读帧，鉴权沿用 `session/projections` |
| `session-queues` / `queue-updated` | 队列读/写的同名应答：`{sessionId, queue: QueueEntry[]}`，`queue-updated` 另带 `accepted:true`。`QueueEntry = {inboxId, requestId, slot:'next-turn'\|'next-step', mode:'queue'\|'steer', text, resendable, sourceKind}`；`text` 是所有 text 块的 `\n` 拼接，`resendable` 表示「内容全是文本、可原样重发」 |
| `goals-get` | 目标 activation 应答：`{sessionId, goal: GoalView\|null, activation:'armed'\|'disarmed'}`（`goal` 为内核视图，自带 activation；无目标时 `null` + `disarmed`） |
| `queue-item-updated` | **主动推送**（整份快照，不带 `requestId`）：`{sessionId, queue}`。时机：一轮 turn 的开始/结束/失败、消息提交、`agent/inbox/spliced`、本地 `queue-update` 成功、以及新订阅时补一次首屏。未订阅的会话不推；内容与上次相同不重复推 |
| `goal-updated` | **主动推送**（整份快照，不带 `requestId`）：`{sessionId, goal, activation, clearedAt?}`。时机：`goal/*` 事件（含 `goal/change`、`goal/activation-changed`）、`goal-*` 写成功、新订阅补首屏。`goal-clear` 之后内核日志追上前读到旧快照时，桥用墓碑（同 id 且 revision ≤ 墓碑）把它压成 `goal:null` 并带 `clearedAt`，客户端不会闪回 |
| `turn-outline-updated` | **主动推送**（整份快照，不带 `requestId`）：`{sessionId, asOfSeq, turnOutline}`。`turnOutline` 是**整份替换值**（不是增量、不能 append），每项 `{turn, seq, prompt, response}`；`seq` 指向 `turn/start`。时机：与 `queue-item-updated`/`goal-updated` 同一套事件源。**宿主没加载 `session-turn-outline` 单元时不下发**（投影里没有这个键 = 客户端不要清空正文）—— 能力位 `turn-outline-v1` 照发，实际有无内容由数据决定 |
| `timeline-updated` | **主动推送**（整份快照，不带 `requestId`）：`{sessionId, asOfSeq, timeline}`。`timeline` 是内核 `dsh-timeline` 的 view（任务树/报告/讨论），客户端整份替换、只读。时机：`plugin:timeline/*` 会话事件、一轮 turn 的起止/失败/消息提交（兜底）、以及新订阅补首屏。与 `turn-outline-updated` 同通道（control/legacy，conversation 不收）、同去重/去抖（80ms）。**宿主没启用 `dsh-timeline` 插件时不下发**（投影无 `timeline` 键 = 客户端不要清成空），读帧 `timeline` 回 `null`；能力位 `mobile-timeline-v1` 照发 |
| `session-stats` / `context-usage` | 会话统计与上下文占用投影响应 |
| `question-response` | HITL 提问回执（`{action, accepted}`）；**主动推送走 `event` 帧**（`chat.userQuestions/*` 载荷），不是专用 kind |
| `questions` | 待处理提问清单应答（只读，2026-11-27）：`{sessionId, items: UserQuestionView[]}`，与 REST 同形。应答帧照常回显 `data.requestId`；不发主动推送（变化仍走 `event` 帧） |
| `approval-response` / `approval-resolved` | HITL 审批回执（outcome `allowed-once`\|`rejected`，不支持始终允许）；**主动推送走 `event` 帧**（`chat.approval.*` 载荷） |
| `paired` / `host` / `models` / `default-model` / `providers` / `permission` / `permission-options` / `agent-presets` | 配对流程与设置面查询/写入应答（`paired` 先于 `hello`，见握手一节） |
| `connection-resync-required` | 反压溢出丢帧后的全量重同步提示（`{dropped, reason}`，多次溢出合并成一条） |
| `agent-team` / `subagents` / `subagent-history` | 团队/子会话投影响应（随 `projectionState` 与 `asOfSeq`）；`agent-team` 带布尔 `enabled` 与 `agentTeam:{enabled,members,tasks}`，`subagent-history` 带 `{leadSessionId,subagentId,events,hasMore,…}`，形状与 REST `GET …/messages` 同源 |
| `team-mode-set` | 团队动作开关写帧的**同名应答**：`{sessionId, enabled, requestId?}`，照常回显 `data.requestId`。错误走 `error` 帧（码见上表），不产生主动推送；开关变化由内核投影更新后客户端重读 `agent-team` 感知 |
| `speech-catalog` / `speech-subscribed` / `speech-unsubscribed` / `speech-state` / `speech-configured` / `speech-preparing` / `speech-preparation-cancelled` / `speech-transcript` / `speech-cancelled` | 语音输入响应与就绪状态推送；内核无该服务时 catalog 回 `available:false, code:'speech/unavailable'`，其余回 `error` |
| `schedule-catalog` / `schedule-list` / `schedule-history` / `schedule-update` / `schedule-delete` | 定时任务响应；内核无 schedule Remote 时回 `error code:'schedule/unavailable'`，引导 REST 兜底 |
| `schedule-create` / `schedule-edit` / `schedule-view` / `schedule-run` / `schedule-delete-inactive` | 阶段 7 直通帧的**同名应答**：`{request}` 原样交给内核 `schedule/create|edit|view|run|deleteInactive`，`data` 为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`（+ `requestId` 回显）。错误走结果帧而不是 `error` 帧：这五条是请求-应答，客户端按 kind 找回调 |
| `job-list` / `job-output` / `job-kill` | 后台任务拉取帧的同名应答（2026-11-27）：`data` 分别为 `{sessionId,jobs}`、`{jobId,output,nextCursor,truncated}`、`{jobId,killed}`，照常回显 `data.requestId`。状态变化**不新增推送 kind**，走 `event` 帧的 `chat.job.updated` / `chat.job.finished`（只推给已订阅且 `chat.isSessionAuthorized` 通过的连接；未订阅会话不推、无回放） |
| `plugin-catalog` / `plugin-detail` / `plugin-inspect` / `plugin-install` / `plugin-install-status` / `plugin-remove` / `plugin-update` / `plugin-versions` / `plugin-registries` / `plugin-settings` | 插件族**同名应答**（`plugin-settings` 的载荷是 `{name, enabled}`，落点是 `pluginManager/setBundleEnabled` —— **会触发该 bundle 的 reload**；`plugin-install` 可在 `options` 里带 `requestId`/`installId`，`plugin-install-status` 必须带 `installId`，缺参回 `BAD_REQUEST` error 帧）（`plugin-catalog`/`inspect`/`install`/`settings` 四条此前只回 `NOT_IMPLEMENTED`，阶段 7 起为真实现）：请求经 `kernel-allowlist.ts` 的 `KERNEL_FRAME_CALLS` 落到 `pluginManager/*`，与 `kernel-call` 帧共用同一个 `KernelCallService`（默认拒绝 + 同一套设备 scope 判据），`data` 同样是 `{ok, value\|error}` 信封 |
| `plugin-catalog` / `plugin-detail` / `plugin-inspect` / `plugin-install` / `plugin-install-status` / `plugin-remove` / `plugin-update` / `plugin-versions` / `plugin-registries` / `plugin-settings` | 插件族**同名应答**（`plugin-settings` 的载荷是 `{name, enabled}`，落点是 `pluginManager/setBundleEnabled` —— **会触发该 bundle 的 reload**；`plugin-install` 可在 `options` 里带 `requestId`/`installId`，`plugin-install-status` 必须带 `installId`，缺参回 `BAD_REQUEST` error 帧）（`plugin-catalog`/`inspect`/`install`/`settings` 四条此前只回 `NOT_IMPLEMENTED`，阶段 7 起为真实现）：请求经 `kernel-allowlist.ts` 的 `KERNEL_FRAME_CALLS` 落到 `pluginManager/*`，与 `kernel-call` 帧共用同一个 `KernelCallService`（默认拒绝 + 同一套设备 scope 判据），`data` 同样是 `{ok, value\|error}` 信封 |
| `plugin-inspection` / `plugin-install-result` / `plugin-update-result` | 插件族**三帧另有 kind**（能力位 `plugin-management-v1` / `plugin-updates-v1`）：这三帧的应答 kind 与请求名不同，客户端按 kind 找回调 —— 同名会让客户端认不出来。`plugin-update-result` 是**两层结果**（外层 `{from,to,step,result,restore?}`，内层 `result` 是内核的 `ChangeResult{changed,application,stage,target,…}`）；`restore` 只在目标安装失败/取消且旧版本已移除时出现，其 `application==='failed'` 要显式提示用户 |
| `kernel-call-result` | 通用内核调用结果（**仅 `dshrb-v1`**）：`{callId, ok, value?, error?{code,message}}`。**不带 `data.requestId`**，按 `callId` 关联（见上面 exclusion 清单）；幂等命中的重试拿到的是上次结果的原样回放 |
| `kernel-endpoints` | 能力目录快照（**仅 `dshrb-v1`**）：鉴权通过后即推一次，内容是「桥白名单 ∩ 内核目录」的 `{endpoint, scope, stream, wires, summary}[]` —— 不是内核全量端点（全量等于把攻击面列给客户端），客户端据此知道能调什么、需要什么 scope、`args` 该带哪些键（`wires` 取自内核描述符，客户端不必硬编码键名）。元素形状由后续阶段冻结，客户端需容忍未知字段与未知端点 |

### HITL（提问与审批）双向

- `question-answer` / `question-cancel`：客户端回应的是 `event` 帧里推送的待处理提问（`chat.userQuestions/*` 载荷）；迟到或非待处理返回 `{accepted:false, reason:'not-pending'|'reply-queued'|'answer-invalid'|'not-answerable'|'unavailable'}`。
- `questions`（只读，2026-11-27）：一次请求拉回当前会话全部待处理提问，**并集**是「本桥前台接管 + 内核 `continued`」——`event` 重放只覆盖前者，所以重连后的补齐必须用它（或等价的 REST）。它与原 `GET /chat/sessions/{id}/questions` 同一实现；那条 REST 已在 3.0.x 删除，帧是唯一读面（PROTO-001 已完成）。
- `approval-response`：`outcome` 为 `allowed-once` 或 `rejected`，**v1 不提供永久允许**；已解决、过期或重复决定返回 `APPROVAL_NOT_PENDING` 等价帧。
- 重放：建立后，待处理的审批与提问按本条连接的授权逐条补推（`replayed=true`），客户端按 `approvalId`/`callId` 去重。
- 审批/提问卡片对应 DSH 内部 `chat.approval.*` / `chat.userQuestions/*` 事件，通过 `/api/v1` REST 兜底同步。

### 背压与关闭

与 `/api/v1/events` 同一套参数（单帧上限 1 MiB，发送队列 512 帧，溢出优先丢可重建帧，连续错过 2 个心跳周期 terminate）；设备撤销或授权变更时 `close(4001,'Device revoked')`；`connection.resyncRequired` 通知客户端改走 REST 重取基线。

> 注：`message` 帧图片/文件按 Base64 无 `data:` 前缀传输（与移动端协议一致），单帧 1 MiB 上限，大附件先走 REST 上传拿回执，再在 WS 消息里用 `file` 部件引用。

### 内核可选服务与 REST 兜底

`agent-team`/`subagents` 只读内核会话投影（`sessionController.projections` 的 `agentTeam`/`subagentCatalog` 键）；`speech-*` 与 `schedule-*` 不自带能力，全部代理内核通过 Typert Remote 发布的 `speech`/`schedule` 服务（插件以宿主 owner peer 代发）。这些服务只在较新内核（DSH 0.2.1-rc.2+ 提供 Gateway；schedule 的 create/edit 自 0.2.2 起才在远程面上）提供；老内核缺服务时：

- `speech-catalog` 回 `{kind:'speech-catalog', available:false, providers:[], code:'speech/unavailable'}`，其余 `speech-*` 回 `error code:'speech/unavailable'`；
- `schedule-*`：3.0 起已无 scope 概念，配对设备对读面（catalog/list/history/view）与写面（create/edit/update/delete/run/delete-inactive）均为全权限；旧版「先判 `chat.read`/`chat.write`，缺 scope 回 `error code:'FORBIDDEN_SCOPE'`」的行为已取消。内核缺服务仍回 `error code:'schedule/unavailable'`（带 `requestId`/`requestType`）。

客户端据此走等价 REST `/api/v1/*` 兜底，不把「服务端较旧」误判成「本来没有数据」。

## REST 对等面（3.0 已退役，历史参考）

> 3.0 已删除语音、定时任务、分块上传的 `/api/v1` 对等端点，`BFF-REST-CONTRACT.md` 已作废。
> 本节表格与 curl 示例仅作 2.x 历史参考，当前版本请勿据此实现；相关能力统一走 `/ws/mobile`
> 帧（`message-open` / `message-chunk` / `message-finish` 等）。

`/ws/mobile` 里的 `speech-*`、`schedule-*` 与 `file-upload-*` 三域在 2.x 曾在 REST 侧有
一套**同语义**的对等端点（原契约：BFF-REST-CONTRACT.md，已作废）。

通用约定：读取侧要 `chat.read`，动作侧要 `chat.write`；错误体与其它 `/api/v1` 端点一致
（`{error:{code,message,requestId,details?}}`）；时间一律 **epoch 毫秒整数**；单条 JSON 体
≤ 32 KiB。错误码复用既有词汇：`BODY_INVALID`(400)、`NOT_FOUND`(404)、`CONFLICT`(409)、
`PAYLOAD_TOO_LARGE`(413)、`SCOPE_REQUIRED`(403)、`UPSTREAM_UNAVAILABLE`(503)。

### 分块上传（大附件）

单条 `POST /chat/sessions/{sessionId}/attachments` 用 base64 一次传完，适合小图；大文件走分块：

| 方法 | 路径 | scope | 说明 |
| --- | --- | --- | --- |
| POST | `/chat/sessions/{sessionId}/attachments/uploads` | `chat.write` | 开票 `{name,size,contentType?}` → `{uploadId,chunkSize,expiresAt,alreadyReceived}` |
| GET | `/chat/sessions/{sessionId}/attachments/uploads` | `chat.read` | 本会话未完成票据 `{items:[…]}`，冷启动续传用 |
| GET | `/chat/sessions/{sessionId}/attachments/uploads/{uploadId}` | `chat.read` | 进度 `{receivedCount,count,missing[]}` |
| PUT | `/chat/sessions/{sessionId}/attachments/uploads/{uploadId}/chunks/{index}` | `chat.write` | 写一块（`application/octet-stream`） |
| POST | `/chat/sessions/{sessionId}/attachments/uploads/{uploadId}/complete` | `chat.write` | 合并落库 → 201 附件视图 |
| DELETE | `/chat/sessions/{sessionId}/attachments/uploads/{uploadId}` | `chat.write` | 丢弃 → 204 |

要点：

- `chunkSize` **由服务端定**（当前 1048576），客户端必须按它切；`index` 从 0 开始。
- 断点续传：同 `name` + 同 `size` 且票据未过期（1 小时）时 `POST` 复用同一 `uploadId`，
  响应里的 `alreadyReceived` 是服务端已收块号——只补发其余块。
- 重复 `PUT` 同一 `index` 幂等（覆盖），所以网络重试安全；块长度必须**精确**（末块可短），
  长度不符 400、超过 `chunkSize` 413、`index` 越界 400、票据不存在/过期/跨会话一律 404。
- `complete` 缺块 → **409** + `details.missing`（块号数组）。补齐后重试即可。成功后票据作废
  （再 `complete` 是 404）。
- `size` 上限 256 MiB，超出 413。

```sh
# 1) 开票
curl -X POST http://192.168.1.20:3090/api/v1/chat/sessions/S1/attachments/uploads \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"clip.mp4","size":3145728,"contentType":"video/mp4"}'
# → {"uploadId":"up_9f3a","chunkSize":1048576,"expiresAt":1761000000000,"alreadyReceived":[]}

# 2) 逐块 PUT（这里是第 0 块）
curl -X PUT http://192.168.1.20:3090/api/v1/chat/sessions/S1/attachments/uploads/up_9f3a/chunks/0 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/octet-stream" \
  --data-binary @chunk-0.bin

# 3) 合并
curl -X POST http://192.168.1.20:3090/api/v1/chat/sessions/S1/attachments/uploads/up_9f3a/complete \
  -H "Authorization: Bearer $TOKEN"
```

### 定时任务

| 方法 | 路径 | scope | 说明 |
| --- | --- | --- | --- |
| GET | `/chat/schedules?sessionId=` | `chat.read` | 列表 `{items:[Schedule]}`；不带 `sessionId` 列全部 |
| POST | `/chat/schedules` | `chat.write` | 新建 → 201。经典形态 `{sessionId,text,cron,timezone}`；P2-E 新形态 `{text,timing,target?}`（timing 七种内核原样，`target:{kind:'new_once'\|'new',create?}` 由内核建会话；两组互斥） |
| PATCH | `/chat/schedules/{id}` | `chat.write` | 只改传入字段（`enabled`/`text`/`cron`/`timezone`/`timing`）；`enabled` 走内核暂停/恢复（0.2.2），`timing` 与 `cron`/`timezone` 互斥 |
| DELETE | `/chat/schedules/{id}` | `chat.write` | 删除 → 204 |

`Schedule` = `{id,sessionId,text,cron,timezone,enabled,createdAt,lastRunAt,nextRunAt,kind,rrule?,everySeconds?,afterSeconds?}`。
`cron` 是**五段 Vixie**（`minute hour day-of-month month day-of-week`，不支持秒与 `@daily`
之类别名），`timezone` 是 `UTC` 或真实 IANA `Area/Location`；两者不合法都是 **400**
`BODY_INVALID`。会话不存在 404。

与内核的差异（**必须知道**，否则 UI 会撒谎）：

- `createdAt` 自 DSH 0.2.2 起是真实 epoch 毫秒（更早的内核记录面没有该字段 → `null`），
  客户端不要假设它恒为 `null`。
- `kind` 自 P2-E 起必回，取值 `after|at|every|daily|weekly|cron|rrule`：内核的
  `daily`/`weekly` 提醒仍折算成等价 cron 返回；**其余 kind 不再隐藏**——`cron:null`
  + 规则字段（`rrule`/`everySeconds`/`afterSeconds`）原样透出，按真值过滤 `cron` 的
  旧客户端看到的行为不变。`POST`/`PATCH` 也可直接传 `timing`（七种内核原样，P2-E），
  `POST` 可带 `target:{kind:'new_once'|'new',create?}` 让内核在首次投递时建会话
  （此时不查会话可见性，item 的 `sessionId` 为空串）。
- 暂停与恢复（DSH 0.2.2 起）：`PATCH {enabled:false}` 暂停、`{enabled:true}` 恢复
  （从下一个未来发生开始），都回 200 与最新 item。更早的内核没有暂停操作，回 **400** +
  `details.reason:'ENABLED_UNSUPPORTED'`。对已结束的提醒发 `enabled:true` 回 **409** +
  `SCHEDULE_ENDED`（两代内核一致）；目标会话已归档回 **409** + `SCHEDULE_TARGET_ARCHIVED`。
- 新建/修改/删除自 0.2.2 起全部走内核 Remote（`schedule/create`/`schedule/edit`，
  乐观并发用 `expectedUpdatedAt`）；网关缺席仍回 **503** `UPSTREAM_UNAVAILABLE`
  （`details.reason:'gateway/invocation-unavailable'`）。

### 官方语音

| 方法 | 路径 | scope | 说明 |
| --- | --- | --- | --- |
| GET | `/chat/speech/catalog` | `chat.read` | 目录视图，含 `available` 与 `reason` |
| POST | `/chat/speech/transcriptions` | `chat.write` | 转写 `{audio:base64,providerId?,language?}` |
| PUT | `/chat/speech/config` | `chat.write` | 改选中 `{providerId?,language?}`（至少一项）→ 目录视图 |

目录视图：`{available,providers:[{id,name,languages,location}],selected:{providerId,language}|null,
reason,maxAudioBytes,maxDurationSeconds}`。

- **内核没有语音服务时是 200** `{available:false,providers:[],reason:'当前内核未注入语音服务'}`，
  **不是 404**。App 据此隐藏入口即可，别当故障。
- 转写：`audio` 是 base64 WAV（推荐 16 kHz PCM16），**解码后 ≤ 4 MiB**——与 `/ws/mobile`
  同一条硬线，走 REST 不会放宽；超出 **413**。超过 180 s 放弃，上游失败回 **503**
  `UPSTREAM_UNAVAILABLE` + `details.reason`（不回显内核原始消息，它可能含主机路径）。
- 识别到空白是**成功**：`200 {text:""}`，不是错误。`durationMs` 是音频时长，不是推理耗时。

### 与 WS 的关系

两条通道共享同一批纯逻辑（`ws-speech.ts` 的上限与归一、`ws-file-transfer.ts` 的 MIME 推断），
所以上限、`available:false` 的判据、空识别语义三处完全一致。老 App 连新插件不受影响
（全是新增端点）；新 App 连老插件会在这些路径上拿到 **404** `ROUTE_NOT_FOUND`，
此时应隐藏入口而不是重试。

## dsh-Go 原生界面（v2.15.0 起，只读）

dsh-Go（Flutter 客户端）有一套**原生插件协议**：插件在 `package.json` 的 `dshGo` 里声明界面条目，
再在宿主进程内用 `ctx.inject(['dshGo'], …)` 注册视图函数、数据函数与动作处理器；App 侧走自己的
`/dsh-go/v1/*`。**它不是本插件的又一个设备协议面** —— 这里没有任何 REST、没有 `/ws/mobile` 帧、
没有设备令牌的参与，数据只在宿主进程内流向 App 的桥接服务。

本插件声明了两个条目，内容完全一致（同一份 `AccessState`）：

| 条目 | 位置 | 显示什么 |
| --- | --- | --- |
| `panels.access` | `features`（功能页） | 「接入」面板：远程访问状态、端口、接入地址、Cloudflare 隧道、已授权设备清单（名字/平台/型号/最近活跃） |
| `composer.strip.remote` | 输入区状态条 | 一行状态（`远程已开 · N 台` / `仅本机`），点按打开上面的面板 |

**只有一个动作**：`copy` ——「复制接入信息」，把面板上已经看得见的同一份信息拼成多行文本放进
剪贴板（并 toast 一句）。**刻意没有写操作**（开关远程访问、生成配对码、撤销设备）：那些在 WebUI 里
由设备令牌 + 权限位 + 隧道运行时关门的**管理面鉴权**守着，而 dsh-Go 连接的身份是「内核客户端」，
与本插件设备表没有映射 —— 在面板上放写按钮等于让任意 dsh-Go 客户端绕过管理面鉴权改安全状态。

数据来自 10 秒轮询（面板订阅期间才轮询；没有订阅者时桥接不调用数据函数），`emit` 前按内容签名
去重，值没变不推。视图的读数全部是 `{$: 'data.*'}` 绑定，所以刷新只推补丁。协议预算：视图
≤ 32 KiB / 120 节点、状态条文字 ≤ 24 字、复制文本 ≤ 8000 字 —— 由 `tests/dsh-go-panel.spec.ts` 钉住。

## Android 功能对等矩阵

当前 `v1` 已覆盖设备配对、授权根、文件管理、回收站、工作区发现/创建/重命名/移除、会话列表/创建/重命名/分叉/归档、历史、发消息（含图片与文件附件）、steer、取消、实时事件、Agent Preset、TODO/权限投影、当前会话 host 斜杠命令、待审批查询与允许一次/拒绝、供应商有效配置/凭据状态、自定义供应商、模型发现以及会话模型/推理等级选择。

2026-10 起曾为三项加过 REST 对等面，3.0 已全部退役，当前只走 `/ws/mobile` 帧：

| 能力 | REST 状态 | 说明 |
| --- | --- | --- |
| 分块上传（大附件） | **帧**（REST 已退役） | `message-open` / `message-chunk` / `message-finish`、`file-upload-*` |
| 定时任务（cron） | **帧**（REST 已退役） | `schedule-*` 帧；旧 REST 仅能表达 cron 形态的限制不再适用 |
| 官方语音输入 | **帧**（REST 已退役） | `speech-*` 帧；内核无服务时按帧错误码处理 |

以下 DSH WebUI 能力仍有缺口：工作区自定义排序只有 REST/`manage` 面；回收站管理改走 `trash-list`/`trash-restore` 帧（REST `/trash` 已在 4.5.x 删除，不再保留）。子会话历史已由 `subagent-history` 帧承接，原 REST 已删除；后台任务已有 `job-list`/`job-output`/`job-kill` 三帧（见「后台任务」段）。会话搜索走 `kernel-call` 的 `session/search`；目标与子代理已有 `goal-*` / `subagents` 帧；消息队列由 `message` 帧的 `mode` 表达，不是独立能力。

App 不得直接调用 DSH 私有 `/api`；确需通用内核调用时只能走 `dshrb-v1` 的 `kernel-call`（白名单 + 拒绝命名空间，见上文）。每项新能力必须在插件中定义**帧 + 能力位**、脱敏规则、AsyncAPI 帧枚举、Kotlin SDK 和合约测试，才能标记为对等；确实做不成帧的，按例外表登记并写清理由。
