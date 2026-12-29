> **历史说明：`dsh-companion` 已停止更新（2026-11-28）。** 本文件里提到它、以它为验证对象或
> 兼容对象的条目都是历史记录，不再要求与它同步；当前唯一在更新的客户端是 `dsh-Chat`。

## 4.5.2 · 适配 DSH 0.4.0-rc.1 + REST 继续退役 + client-brief 迁 systemPrompt.context（2026-12-29 发布）

- **DSH 0.4.0-rc.1 兼容（LOCAL-08）**：`engines.dsh` 去掉 `<0.4.0` 上界放宽为 `>=0.3.0-rc.1`；
  `src/index.ts` 用 `defaultEnvironmentId` + `environments` 的主目录取工作区路径（`Workspace.path` 已移除）；
  `kernel-allowlist.ts` / `kernel-call.ts` 把下线的 `session/search` 映射到流式 `session/searchStream`
  并归一为 `{items, hasMore}`，`kernel-endpoints` 帧带 `aliases` 让旧客户端透明续用；
  `kernel-contracts.ts` / `kernel-views.ts` 适配 0.4.0 工作区投影与历史分页端点。
  设置入口由 `settings.section` 迁到插件页 `plugins.tab`（id `dsh-remote-bridge`，order -1）。
- **0.4.0 多目录环境帧（LOCAL-09，能力位 `workspace-environments-v1`）**：新增
  `environment-view` / `environment-set` / `environment-check` 三帧（统一 `{ok, value|error}` 信封）；
  `environment-set` 对每条 `resources[].path` 先做 realpath + 授权根校验，越界回
  `WORKSPACE_OUTSIDE_ROOT`（403）且内核收不到请求。
- **REST 继续退役（4.5.x）**：删除 `GET /roots`、`GET /roots/resolve`、`GET /debug/host-services`
  （改走 `roots-list` / `root-resolve` → `root-resolved` / `host-diagnostics` 帧），删除
  `/trash` 与 `/trash/{id}/restore`（改走既有 `trash-list` / `trash-restore` 帧），删除
  插件清单 REST（`GET/PATCH /settings/plugins`）与 `plugin-inventory-v1` / `plugin-toggle-v1`
  能力位及 `routes/plugins.ts`、`plugin-inventory.ts`、`client/plugins.tsx`。`/roots/{rootId}/entries|content`
  仍为永久例外。`openapi.yaml` 只剩 7 条路径。
- **client-brief 迁 `systemPrompt.context`**：`X-DSH-Client` 画像不再拼进用户消息首行，改为按会话
  经可选 `ctx.inject(['systemPrompt'])` 动态注册 runtime-context（name `dsh-remote-bridge:client-brief`，
  order `getContextOrder('PLUGIN_CLIS')` 缺省 230，`interpolate:false`）；内核 `RuntimeContextProjection`
  按快照 diff 只在画像变化时重注，电脑端 UI 默认折叠显示「上下文」行；`message` / `message-finish`
  帧在 prompt 前上报画像，用户 content 原样透传，不进静态 `inject`。
- **文档与契约**：`ws-protocol.ts` / `asyncapi.yaml` / `openapi.yaml` / `API.md` / `INTERFACES.md` /
  `STRUCTURE.md` / `SECURITY.md` / `COMPATIBILITY.md` / `PITFALLS.md` / 根 README 双语同步；
  `tests/ws-roots-frames.spec.ts` 新增，旧 REST 断言迁移到帧。
- 验证：`pnpm check` 全绿（typecheck + 139 文件 / 1705 passed / 3 skipped + docs:check + build）；
  配套客户端 `dsh-Chat` 3.4.0。

## 4.5.1 · 修复手机端 Git 工作区路径解析（2026-12-28 发布）

- 真机验收发现：`ws-handler.ts` 给 `GitService` 注入的 `resolveCwd` 直接返回
  `ChatWorkspaceView.path`，而 3.0 起它是**相对授权根**的路径（见 `src/host/chat/access.ts`），
  导致所有 Git 帧误报 `FORBIDDEN`「这个工作区不在这台机器上」。现按 `rootId` 查登记根、
  拼出绝对路径并经 `realpathSync` 归一化；补 `tests/git-service.spec.ts` 回归用例。
- 无 wire schema、能力位或客户端变更。

## 4.5.0 · 补齐矩阵 ①–⑦：手机端 Git/PR 与六项能力（2026-12-27 发布）

- **① Git / GitHub PR（LOCAL-01，能力位 `git-v1`）**：新增 18 条 WS 帧（13 核心 + 5 PR），
  `git-exec.ts` 固定 `git` 可执行文件与封闭参数数组、禁 shell/GitURL/force；realpath 授权根与
  `..` 路径校验；按仓库串行锁避免 `.git/index.lock`；`diff` 单文件 200KB 按完整 hunk 截断；
  PR 固定 `https://api.github.com`，凭据只取宿主 `GITHUB_TOKEN` / `GH_TOKEN`，不收调用方 URL/host。
- **②–⑦（LOCAL-02..07，能力位 `relay-routes-v1` / `relay-control-v1` / `process-detail-v1` /
  `skills-management-v1` / `references-v1` / `channels-management-v1`）**：新增 30 条帧；子代理续话/打断、
  @ 引用发现、操作卡应答与取消归档走 `kernel-allowlist.ts` 唯一执法（新登记 9 条已实核内核端点）；
  中继控制与诊断、过程详情、技能 CRUD、渠道账号按桥侧投影或结构化 `NOT_IMPLEMENTED` 降级，
  不静默空表、不开放手机侧写宿主凭据。
- wire schema 五处同步：`ws-protocol.ts`（132→180 ClientFrameType、178→226 ServerFrameKind）、
  `capabilities.ts`、`asyncapi.yaml`、`API.md`、`tests/capabilities.spec.ts` EVIDENCE；
  `docs/project/STRUCTURE.md` / `INTERFACES.md` 锚点双向对齐。
- 验证：`pnpm check` 全绿（typecheck / test / docs:check / build），含 8 个 Git 服务与
  安全回归用例。客户端 `dsh-Chat` 联动见其 v3.3.0。

## 4.4.1 · 清理 3.0 授权目录过期文案（2026-12-25 发布）

- 3.0 取消授权目录/设备 scope 判定后，26 处 `ApiError` 英文 message 仍保留
  "authorized roots" / "this device may access" 等旧语义，现统一改为
  "registered root(s)" 等中性表述；**错误码与判定逻辑不变**，
  `/roots/resolve` 404 响应体仍带 `error.code`（`PATH_OUTSIDE_ROOTS` / `PATH_NOT_FOUND`）。
- `openapi.yaml` 与 `API.md` 同步 3.0 口径，去掉 `Requires files.read` 与「设备授权根」描述，
  写明客户端应读 404 的 `error.code` 而非只看 HTTP 状态码（配合 dsh-Chat v3.2.2 修复误译）。
- 补 2026-12-20 隐私铁律同步（`AGENTS.md` / `.gitignore` 屏蔽 `private/`）。

## 4.4.0 · DevBridge 有效期与隧道名 + Cloudflare 限流重试（2026-12-18 发布）

- DevBridge 默认有效期 24 → 720 小时，自动隧道名改用基于计算机名的**纯 ASCII 稳定格式**
  `dsh-bridge-<hostname>`（中文/异常 hostname 走 SHA-256 前 12 位兜底）；取消面板自定义隧道名，
  设置接口静默忽略 `tunnelName`（issue IL47HY）。已有配置显式值不受影响。
- Cloudflare Quick Tunnel 撞 429/1015 限流时解析 `Retry-After` 按服务端给定时间等待，
  状态帧新增 `nextRetryAt`（epoch 毫秒）供面板显示「下次可重试 HH:MM:SS」；到点自动重试一次，
 仍限流则更新时间但交回用户，`stop()` 取消计时器（issue IL479C）。无 Retry-After 的失败维持原 3 次退避。

## 4.3.0 · 会合地址全量上报 + Cloudflare 隧道并存（2026-12-18 发布）

- 会合载荷改为上报**所有已启用通道**的地址：Cloudflare 与 DevBridge 两条隧道只要勾选开启就都上报，不再二选一（issue IL46ST）；未勾选通道的残留 URL 仍被过滤。
- 会合地址排序调整：局域网 IPv4 → 局域网 IPv6 → 虚拟网 → 公网 IPv4 → 公网 IPv6 → Cloudflare → DevBridge（新增 devbridge 档排最后，公网 IPv4 移到 IPv6 之前）；`endpoints` 里 iroh 插在第一条隧道之前。同步 `API.md` 契约。
- 其他隧道在跑时也能从本机面板新开 Cloudflare：`/manage/cloudflare/create` 加入判据 0 豁免集，勾选框去掉 `roots.length===0` 依赖（issue IL46RQ）。**只放开判据 0**：本机可开（201），带 `cf-*` 边缘头的隧道来源仍 403 `ADMIN_PROXY_FORWARDED`，`config/text` 绝不豁免；`SECURITY.md` 同步可证伪断言。
- 客户端 `dsh-Chat` 无需联动：只读扁平 `addresses`、不解析 `endpoints`，且已识别 devbridge 档。
- 验证：`pnpm check` 全绿（1708 用例，3 skipped），含 `tests/rendezvous*.spec.ts`、`tests/tunnel-create-config.spec.ts`、`tests/tunnel-settings-always-actionable.spec.ts` 回归。

## 4.2.0 · 会话级「智能体团队动作」开关帧（2026-12-18 发布）

- 新增 `/ws/mobile` 写帧 `team-mode-set {sessionId, enabled, requestId?}`：经 owner peer 调内核 `agentTeams/setEnabled`（会话级），先验会话可见性，无 Remote / 内核失败回结构化错误帧；回帧 `enabled` 以服务端为准。
- `agent-team` 读帧投影在顶层与 `agentTeam` 内双带 `enabled`（会话开关状态，非布尔按 false），客户端据此显示开关当前值。
- 新增能力位 `team-mode-v1`，随内核 `agentTeams` Remote 探测下发、不缓存；老桥无该位/无该帧时客户端不显示开关（能力位与 hello.frames 双检）。
- wire schema 五处同步（asyncapi.yaml / API.md / Kotlin SDK / capabilities 测试 / INTERFACES.md）；`SECURITY.md` 补「不可跨会话切团队动作」可证伪断言。
- 新增 `tests/ws-team-mode.spec.ts`（18 例，含越权不触达内核）。验证：`pnpm check` 全绿（1701 用例 + 3 skipped + docs:check + build）。配套客户端 `dsh-Chat` 3.0.3。

## 4.1.1 · DevBridge 启用失败与凭据回显修复（2026-12-18 发布）

- 修复勾选 DevBridge 后自动取消：默认隧道名由数据目录拼出，含点号且以连字符结尾，被 CLI 拒绝；新增 `sanitizeTunnelName()` 洗成「中文/字母/数字/连字符、首尾无连字符、≤64」的合法名。
- 修复 `/manage/devbridge/settings` 响应把完整 API Key 回给浏览器，改为只回 `publicState` 的脱敏串；完整 Key 仍只落 0600 设置文件。
- 验证：`pnpm check` 全绿（139 文件 / 1682 用例 + docs:check + build）。

## 4.1.0 · DevBridge 隧道（第三个公网入口，2026-12-18 发布）

- 新增 `src/host/devbridge.ts`：华为 DevBridge CLI 子进程 provider（国内源下载、ANSI 输出解析、
  隧道/端口复用、设置落盘）。API Key 落 0600 设置文件，`publicState` 只回配置状态与脱敏串；
  未登录时自动用保存的 Key 拉起登录，每次复用隧道自动 `update -e` 续满有效期（默认 24 小时）。
- 新增 `/manage/devbridge/{status,settings,start,stop}` 与「公网服务」卡内的 DevBridge 分区。
  地址是普通 https，走 `config-text.ts` 既有候选表下发；wire schema / Kotlin SDK 不变。
- 安全：DevBridge 的 `host` 指向隧道专用数据端口（管理面拓扑上不可达），判据 0 的
  `tunnelActive` 探针扩成三 provider 汇总。实测网关不注入请求侧特征头，故不加 `FORWARDING_HEADERS`。
- 会合地址裁剪：Cloudflare 未勾选时由 DevBridge 的 URL 顶上；只上报用户勾选开启的通道。
- 新增 `tests/devbridge.spec.ts`（16 例），覆盖解析、生命周期、自动登录/续期、判据 0、路由与地址裁剪。
- 验证：`pnpm check` 四道门全绿（138 文件 / 1674 用例 + docs:check + build）；未做真机面板验证（需重装插件到运行中的 profile）。

## 4.0.0 · 三条契约改名 + 取消权限/审计 + REST 大规模退役（2026-12-17 发布，破坏性）

- **破坏性大版本，不做向前兼容**：三条对外契约按新名重做（REST 前缀 `/dsh-remote-bridge-api`、
  状态目录 `dsh-remote-bridge`、管理头 `x-dsh-remote-bridge-admin`）；旧状态目录数据不自动迁移，
  升级前自行备份；已配对旧客户端须同步升级到 `dsh-Chat` 3.0.0。
- 取消设备权限体系（scope/rootIds/allowAllPaths）与审计：配对即全权限；新增分块帧补上 REST 退役后的能力缺口。
- REST 退役 52 个 operation，只留无帧等价的永久例外；在线降权快照失效与背压丢状态帧、会合发布完整性与登录竞态均已修复。
- 门禁：`pnpm check` 全绿（137 文件 / 1658 用例 + docs:check + build）。下列各段为本次发布的具体条目。

## 2026-12-17 · REST 大规模退役：删除 52 个 operation

- 用户口径：不考虑向前兼容，已标 `deprecated: true` 的端点不再等完整弃用流程，直接删除。
- 从 `docs/api/openapi.yaml` 删除 **47 个**已弃用 operation，以及用户追加确认有帧替代的 **5 个**活跃端点
  （`POST`/`PATCH`/`DELETE /chat/workspaces`、`GET /chat/sessions/{lead}/subagents/{subagentId}/messages`、
  `GET /chat/sessions/{sessionId}/model` 别名），共 52 个。剩余 18 个 operation：永久例外（healthz /
  debug / 配对与 auto-pair / roots 全套 / trash / image-handoff / attachments 字节 / `/manage/*`）
  加暂缓删除的 2 条。
- **暂缓删除**：`POST /chat/sessions/{sessionId}/messages`（大消息，客户端主路径依赖）、
  `GET /settings/namespaces`（设置表单读面）；两者保留 `deprecated: true`，待 `dsh-Chat` 补帧后再删。
- 同步删除路由实现：`routes/chat.ts`（仅留发消息分支）、`routes/settings.ts`（仅留 namespaces GET）、
  `routes/registry.ts`、`routes/devices.ts`（deviceSelf）、`routes/plugins.ts`、`routes/files.ts`
  （分块上传）、`routes/shared.ts` 的 jobs 正则（保留恒 `null` 的 stub 供既有调用方编译），
  `router.ts` 与 `scripts/docs-contract.ts` 的相应登记项。
- 文档同步：`API.md` 协议面状态表、`COMPATIBILITY.md` 迁移矩阵、`INTERFACES.md` §2/§3 路由清单。
- 验证：`pnpm typecheck` + `pnpm docs:check` 全绿。REST 面移除导致的测试失效由 lead 统一处理。

## 4.1.0 · 会合与三条隧道设置不再互相自锁（2026-12-18 发布）

- 用户口径（2026-12-18）：会合设置 + Cloudflare / iroh / DevBridge 三条隧道设置在任意开启组合下都必须可操作，不得出现「A 开着 B/C 点不动」「AB 开着 C 有问题」。
- 服务端：判据 0 豁免集本就覆盖三隧道 `status/stop/start/settings` 与会合全部端点；本轮把 iroh 的 settings 分支改成「serve 正在跑且仍启用时用新配置自动重启」，替代原先要求用户手动「先停再改」。
- 面板：去掉 iroh / DevBridge 设置控件里 `managementLocked` 与 `|| running` 的禁用条件；`managementLockedWhileTunnel` 文案收窄为只锁远程访问与本机管理操作。
- 机检：`tests/tunnel-settings-always-actionable.spec.ts`（禁用态 / 豁免集 / iroh 自动重启三条断言）。

## 2026-12-17 · 三条契约按新名重做（不做向前兼容）

- 用户 2026-12-17 定：插件改名多个版本后仍留旧名，3.x 起**不再保留**。
  - REST 前缀 `/dsh-workspace-api` → `/dsh-remote-bridge-api`（`src/host/server.ts`）。
  - 状态目录 `dsh-workspace` → `dsh-remote-bridge`（`cordis.patch.yml` 的 `dshHomePath`）；
    `src/index.ts` 的 dataDir 兜底 `.dsh-workspace` → `.dsh-remote-bridge`。
  - 内部键：`src/client/styles.ts` 的 style id / `dataset.plugin`、
    `src/client/i18n.tsx` 的 locale storage key 同步改为新名。
- 用户随后补充（同日）：管理头 `x-dsh-workspace-admin` → `x-dsh-remote-bridge-admin`
  （本仓 `src/client/api.ts` 写入、`src/host/auth.ts` 读取、隧道监听器丢弃、全部相关测试同步）；
  注释中的内核插件名 `dsh-workspace-changes` → `dsh-remote-bridge-changes`（实际内核服务名
  `workspaceChanges` 不含旧字样、未动）。独立页 `/dsh-workspace` 与浏览器键
  `dsh-workspace-device-token` 早已随 2.2.0 退役，本次不动。
- 上游 `Hakunm/dsh-workspace` 已基本无关联：AGENTS.md §1「上游」改为「起源」；CHANGELOG
  历史条目、TESTING 的 CI run 链接、DSH-0.2-COMPAT 历史文档保留（是当时事实，改链接会失效）。
- 文档同步：AGENTS.md 三条契约表、README 双站契约表与"预期行为"段、源码内注释。
- 影响：已配对旧客户端须同步升级（配套改动在 dsh-Chat 仓）；旧状态目录数据不自动迁移，
  升级前自行备份。验证：`pnpm check` 全绿。

## 2026-12-17 · 在线降权失效 + 背压丢状态帧（业务完整性审查）

- **在线降权只更新 principal 快照**（security 维度高危）：设备已连接时桌面端收回
  scope/rootIds/allowAllPaths，`refreshDevicePrincipal` 只替换 `state.principal`，
  但 basic 帧 / 事件桥 / push 三处消费者持有建连时的旧 principal —— 降权后仍能读历史、
  发消息、收已收回会话的事件，与 REST 面「一严一松」。改：三处都读实时 getter
  （`MobileBasicFrames` 加可选 `principalOf`、`MobileEventBridge.conns` 存 getter、
  `PushTarget.principal` 改 getter），并让自动建会话的 first-root 也读实时 rootIds。
- **FrameHub 背压判据判错层级**（frames 维度 HIGH）：`isRebuildableFrame` 只认顶层
  `type === 'assistant/chunk'`，但真实流式增量是 `session/event` 内嵌 `assistant/chunk`，
  于是 chunk 被当不可重建；队列满时反而优先牺牲队首的审批/提问/snapshot 状态帧
  （「审批卡全灭」类症状）。改判据识别真实形状并兼容归一化后的 `chat.message.delta`。
- 回归：`tests/online-downgrade.spec.ts`（新增，事件桥 + basic 帧实时读）+ 2 条；
  `tests/frame-hub-backpressure.spec.ts` 首次真正驱动 `chunkFrame()` +1 条。
  三条均做过「回退源码复验失败」。验证：`pnpm check` 全绿。

## 2026-12-17 · 会合发布完整性：配对码丢失 + 部分写失败 seq 回退

- 两个都是业务完整性审查发现的真实缺陷（config/persistence 维度）：
  1. **并发发布丢配对码**：`publish(input)` 撞上 `inFlight` 时旧实现只记一个布尔 `publishPending`，
     补发走无参 `publish()`，把这次带进来的 `input.pairing` 丢了 —— 配对码是调用时传入的一次性载荷
     （不像地址那样在 `publishOnce` 里重新 resolve），于是永远下不到 App。改 `pendingInput`
     合并保留最新 pairing，补发带上它。
  2. **部分写失败 seq 不推进**：私有仓库一次发布写三个文件（密文主文件 → `hosts/<hash>.json`
     → `state.json`），旧实现三次共用一个 try，辅助文件遇 429/网络抖动在 seq 落盘前 rethrow，
     库里 seq 停在旧值；下次仍算同一个 seq，而 App 只接受更大的 seq，把后续同 seq 重写全当重放丢弃，
     期间的配对码/地址变化到不了客户端。改：密文主文件（权威事实来源）写成功后立刻按字段级
     patch 落盘 `seq`/`lastPublishedAt`/`lastError`，辅助文件失败不再拖累 seq 推进。
- 回归：`tests/rendezvous.spec.ts` +2 例（并发 pairing 补发、主文件成功后辅助失败 seq 不回退），
  均做过「回退源码复验失败」——对旧实现分别报 pairing 0 条、seq 期望 2 实得 1，对修复通过。
- 验证：`pnpm check` 全绿（143 文件 / 1745 用例 / typecheck / docs:check / build）。

## 2026-12-17 · 会合登录 config 读-改-写竞态（issue IL3IJ0）

- 现象：私人令牌登录返回 200、`rendezvous.tokens.login` 正确，但面板 `config.login` 一直为空；
  并发的旧快照回写还会让 `seq` 回退。根因是 `completeLogin` 持有 config 快照跨越
  `ensureTunnel`（Cloudflare 429 退避数十秒）等多个 await，与 `publishOnce` 各自整对象覆盖。
- 修复（源码层，issue 内此前只打在已构建产物 `lib/index.js` 上的补丁回落到 `src/`）：
  `saveConfig(config, patch?)` 支持字段级合并；`completeLogin` 在耗时 await 前先合并落盘
  身份/仓库字段，之后只合并 `lastError`；`publishOnce` 只合并 `seq`/`lastPublishedAt`/`lastError`。
  两个写者各写各的字段，互不抹写。
- 回归：`tests/rendezvous.spec.ts` +2 例（登录在隧道 await 前已落盘 login；并发发布只写自己
  负责的字段、不抹掉别人的 login），对旧实现均失败、对修复通过。
- 验证：`pnpm check` 全绿（typecheck / test / docs:check / build）。

## 3.0.3 · 会合令牌三平台 + 固定上报名 + 面板收敛（2026-12-16 发布，issue IL3GWH/IL3GQE/IL3GOC）

### 上报名称按机器名 + 端口固定（issue IL3GQE）

- 现象：重新输入令牌 / 撞库 / 清 setting 后，同一台机器在会合仓库 `hosts/` 下多出多份清单
  （实测同机两份、deviceId 不同但地址相同），手机端看到同一条桥多条。
- 修复：`deviceId` 从 `randomUUID()` 改为 `stableDeviceId(hostname, port)` 确定性派生
  （v5 形状 UUID，同机同端口恒定、换端口换机器才换名）；不再从 setting 读旧随机值。
- 取舍：已导入的旧配置码因 `path` 指向旧 `devices/<hash>.json` 而失效，需在客户端重新导入一次
  （用户已确认）。同账号多桥隔离语义不变。
- 回归：`tests/rendezvous.spec.ts` 新增同机同端口恒定、大小写归一化、换端口/机器换名、UUID 形状与文件名派生。

### 会合令牌支持 GitHub / AtomGit + 面板隐藏敏感展示（issue IL3GWH / IL3GOC）

- 面板：私人令牌登录从「高级」折叠提出到 OAuth 上方，新增平台下拉（Gitee / GitHub / AtomGit）；
  另隐藏配对码下方自动列出的探测地址列表（保留配对码与有效期）。
- 桥端：新增 `RendezvousClient` 公共接口与 `GitHubClient` / `AtomGitClient` 两个实现（仅令牌模式）；
  `RendezvousService` 按持久化 platform 选 client，OAuth/密码/刷新仍仅 Gitee；令牌不进日志。
- 配置码：`RendezvousCode` 加**可选** `p`（gitee/github/atomgit），缺省 gitee，旧码继续可用；
  手机端须升级才能在非 Gitee 平台读到地址（dsh-Chat issue IL3GWI）。
- 差异要点：GitHub 鉴权 Bearer + JSON、contents 新建/更新都用 PUT、私有仓 raw 不可用（读取走 API）；
  AtomGit v5 同构但 Bearer + JSON、contents 新建 POST / 更新 PUT。
- 回归：三平台 client 单测（登录/建仓/写文件/raw）、配置码 platform 往返 + 旧码兼容、路由平台参数校验。

## 3.0.2 · Timeline 只读投影面（2026-12-16 发布，issue IL00L4）

- 新增能力位 `mobile-timeline-v1` 与两帧：`timeline`（读帧应答，读 `session/projections`
  的 `values.timeline`）/ `timeline-updated`（整份快照主动推送）。对标上游 ds-harness-remote
  PR #940 的手机端只读时间线；数据源是内核实验插件 `@deepseek-ai/dsh-timeline`（默认关闭）。
- 推送沿用 `turn-outline-updated` 同构模式：按会话 80ms 去抖、每连接签名去重、订阅过滤、
  逐连接授权、只发 control/legacy（conversation 不收）；触发器为 `plugin:timeline/*` 会话事件，
  并以一轮 turn 的起止/失败/消息提交兜底。**宿主没挂 timeline 投影单元时不推**（避免清成空），
  读帧明确回 `timeline:null`。桥原样透整份 view，深度解析交给客户端 fail-closed。
- 契约：`asyncapi.yaml`（两处 enum + 描述）、`API.md`（能力表 + 两帧说明）、
  `tests/capabilities.spec.ts` EVIDENCE、`CAPABILITY-CLIENT-MATRIX.md` 同步。


## 3.0.1 · DS Bot 读写面收尾 + 隧道健壮性（2026-12-15 发布）

- DS Bot（issue IL2S3S）：新增 2 能力位、读写帧面与团队协作写端点；普通会话面隐藏 DS Bot
  内部会话，读写面可见性不再被普通会话隐藏一票否决；按工作区授权内部会话修复 Bot 列表为空。
  新增 `dsBotAutoGrantAllRoots` 开关，解开配对设备无 all-paths 授权时无法建 Bot/群聊的死锁。
  handler 层补齐读端点（room-progress/group-rows/group-search/group-relay-replies/models）与
  22 个写端点的测试，32 个写端点全部有用例覆盖。
- cloudflared：识别 stderr 429/1015 限流信号，退避拉长到 5s/10s，三次全限流报专门的
  `tunnelErrorRateLimited`（此前会误报 `tunnelErrorExited`）；cloudflared 在跑时不再挡住 iroh。
- iroh-serve：Linux 目标改 `*-unknown-linux-musl` 静态编，修复低版本 glibc（UOS/银河麒麟）机器启动失败。
- 门禁：`pnpm check`（typecheck / test / docs:check / build）全绿。

## 2026-12-15 · cloudflared 限流识别与针对性退避（tunnelErrorRateLimited）

- 现象：Quick Tunnel 被 Cloudflare 边缘限流（stderr `status 429` / `1015 TOO_MANY_REQUESTS`）
  时，旧 `startQuick` 的 1s/2s 快速重试会连续撞在限流窗口里全部失败，用户只看到笼统的
  `tunnelErrorExited`，误以为断网。
- 修复：`startQuick` 采集 stderr 的 429/1015 信号；识别为限流时把退避拉长到 5s/10s
  （仍可被 `stop()` 中断），三次全限流时报专门的 `tunnelErrorRateLimited`，双语文案引导
  「等几分钟再试」。普通退出仍走 1s/2s + `tunnelErrorExited`，行为不变。
- 回归：`tests/cloudflared-retry.spec.ts` 新增「429 全限流落专门错误键」与「限流退避 5s/10s」。

## 2026-12-15 · iroh-serve Linux 产物改 musl 静态，修复低版本 glibc 机器启动失败

- 现象：`iroh-serve-0.1.0-linux-amd64`（ubuntu-latest gnu 动态编）要求 `GLIBC_2.34`，
  在 UOS / 银河麒麟等 glibc 2.28 的机器上加载即 `GLIBC_xxx not found`、code=1 退出，
  iroh 隧道永远起不来（面板报 `irohErrorExited`，ticket 拿不到）。
- 修复：`.github/workflows/iroh-serve.yml` 与 `scripts/build-iroh-serve.sh` 的 Linux 目标
  （linux-amd64 / linux-arm64）改 `*-unknown-linux-musl` 静态链接，零 glibc 依赖；
  arm64 交叉链接器用 musl.cc 预编译工具链。已下发的 0.1.0 linux-amd64 资产替换为 musl 版。
- 坑位与排查：`PITFALLS.md` 新增「iroh-serve 的 glibc 版本兼容：Linux 目标必须 musl 静态编」。
- 验证：`ldd | grep 'not found'` 为空、`strings | grep GLIBC_` 无高版本依赖，低版本 glibc 机器实测能拿到 TICKET。

## 2026-12-15 · 修复 cloudflared 在跑时本机面板无法启动 iroh（判据 0 豁免）

- 现象：cloudflared 隧道运行时（会合登录默认拉起），本机面板勾选 iroh 会被判据 0 挡成
  `TUNNEL_MODE_ADMIN_DISABLED`，`POST /manage/iroh/settings` 403 → 勾选弹回 → iroh 永远起不来；
  而会合服务走内部注入 `ensureIroh` 却能绕过 HTTP 判据 0 把两条隧道一起拉起，行为不一致。
- 修复：`TUNNEL_MODE_EXEMPT_PATHS`（`src/host/router.ts`）加入 `/manage/iroh/start` 与
  `/manage/iroh/settings`，与 status/stop 一起豁免判据 0；判据 1/2/3 不变，带 `cf-*` 的边缘
  流量仍 403，`config/text` 依旧不豁免。iroh 卡片注释同步去掉「settings 未豁免」的旧假设。
- 回归：`tests/admin-loopback-escalation.spec.ts` 的
  “lets the LOCAL panel start/configure iroh while another tunnel is active”；SECURITY.md 同步。

## 2026-12-15 · DS Bot 团队管理端点可选自动授权开关（配置 `dsBotAutoGrantAllRoots`）

- **新增部署开关 `dsBotAutoGrantAllRoots`（默认 false）**：显式设为 true 时，DS Bot 团队结构写端点
  （`create-bot` / `duplicate-bot` / `delete-bot` / `set-main`）不再要求设备具备「授权全部路径」
  （`allowAllPaths`）。用于只有可信设备做团队管理的本机部署，解开「建第二个 Bot 才能建群聊、
  但建 Bot 又要全路径授权」的死锁。
- **影响面刻意收窄**：只放宽这几条团队管理端点的**准入门槛**——不改文件读写权限、
  不关可见性过滤（`authorizeDsBotWrite` 仍逐实体校验，隐藏目标照样 404）、不动 scope 要求。
  默认 false 保持既有部署行为零变化；安全权衡与可证伪断言见 `SECURITY.md`。
- **传参链**：`cordis.patch.yml` config → `Config`（`src/index.ts`）→ `RemoteApiServerOptions`
  （`src/host/server.ts`）→ `MobileGatewayOptions`（`src/host/ws-handler.ts`）→ `DsBotHandler`
  （`src/host/ws-ds-bot.ts` 的 `hasAllRoots` 判据）。
- 回归：`tests/ws-ds-bot-write.spec.ts` 的 `autoGrantAllRoots lets a non-all-roots device manage bots but still filters visibility`。

## 2026-12-15 · Quick Tunnel 启动失败重试（issue IL2W5T）

- `CloudflaredTunnelManager.startQuick()` 改为**最多 3 次**尝试：单次启动 15s 超时、失败递增退避
  1s→2s、`stop()` 可随时中断退避/等待；全部失败才落结构化 `tunnelErrorExited`（末次 code/signal 作参数）。
  修的是「拿到地址前 cloudflared 偶发退出（1015 限流 / invalid UUID 等）就只能手动重试」。
- 阶段键沿用 `tunnelStageStarting`、错误键沿用 `tunnelErrorExited`，**不新增跨端词典项**；对外契约不变。
- 回归：`tests/cloudflared-retry.spec.ts`（注入 spawn/sleep seam，覆盖首成功/第 3 次成功/全失败/退避时序/stop 中断）。

## 2026-12-15 · DS Bot 团队协作写面 + 只读面补全（能力位 `ds-bot-write-v1`，issue IL2S3S）

- **新增移动端写帧**：客户端 `ds-bot-write`（`callId` + `endpoint` + `payload?`），服务端 `ds-bot-write-result`；
  能力位 `ds-bot-write-v1`（随 `dsBot` Remote 探测发位）。
- **写白名单与校验**：`src/host/ds-bot-write.ts` 开放团队协作写端点（send/answer-question/approval-answer/
  room/bot/goal/task 等，完整清单见 `API.md`），严格字段白名单、64KB 载荷上限；任意未知端点/字段拒绝；
  管理端点（create-bot/duplicate-bot/delete-bot/set-main）要求 `allowAllPaths`。
- **归属与幂等**：新增 `src/host/ds-bot-access.ts`，写前按当前 `state` 构造可见性并逐实体校验，隐藏目标统一
  `ds-bot/not-found`；`callId` 兼作幂等键（同设备/端点/callId 24h 回放，回放按当前可见性重裁，并发去重），
  `send` 上游 `requestId = callId`；写超时/断连映射 `ds-bot/outcome-unknown`，不自动重试。
- **只读面补全**：`ds-bot-call` 读端点增加 `room-progress` / `group-rows` / `group-search` /
  `group-relay-replies` / `models`，并校验 room/session 归属；可见性构造改为 `ds-bot-access.ts` 共用。
- **隐藏 DS Bot 内部会话**：新增 `ds-bot-sessions.ts` 从 raw `state` 聚合 DS Bot 自己的 Bot / 群聊 /
  成员会话 id，普通 `sessions` 列表、事件推送与 HITL（审批/提问）补推统一跳过这些会话，避免内部会话
  出现在普通会话面并与 DS Bot 团队卡片重复；DS Bot 卸载时清空索引。
- **同步**：`docs/api/asyncapi.yaml`（两个 enum）、`API.md` 能力位/帧表/错误码分组、`STRUCTURE.md`、
  `INTERFACES.md`、`SECURITY.md`、`CAPABILITY-CLIENT-MATRIX.md`、`tests/capabilities.spec.ts` EVIDENCE 表。

## 2026-12-14 · DS Bot 只读访问面（能力位 `ds-bot-v1`，issue IL2S3S）

- **新增移动端帧**：客户端 `ds-bot-call`（`endpoint` + 可选 `payload`）、`ds-bot-feed-subscribe`、
  `ds-bot-feed-unsubscribe`；服务端 `ds-bot-result`、`ds-bot-unavailable`、`ds-bot-forbidden`
  以及主动推送 `ds-bot-feed` / `ds-bot-feed-end`（后两者在 `REQUEST_ID_ECHO_EXCLUDED_KINDS` 中）。
- **只读白名单**：端点 `hello` / `state` / `chat` / `room-chat` / `notices` / `avatar`，
  参数白名单与 16KB 载荷上限在 `src/host/ds-bot-filter.ts`；写操作不在本层。
- **权限与可见性**：全部帧要 `chat.read`；内核远程调用走 owner 身份、不做设备过滤，
  桥按 `state` 中 `bots` / `rooms` / `agents` 的会话归属用 `chat.isSessionAuthorized`
  构造可见性并过滤所有返回数据与 feed 事件；不可见实体与不存在统一回 `ds-bot/not-found`，
  未知 feed 事件丢弃；敏感键脱敏。
- **能力位探测**：`DsBotProbe` 每 15s 调 `dsBot/call hello`，成功且 `api` / `apiMin` 可判定为 1
  才发 `ds-bot-v1`（`src/index.ts` 已接线）；缺席时不发位并回 `ds-bot-unavailable`。
- **同步**：`docs/api/asyncapi.yaml`（两个 enum）、`API.md` 能力位/帧表、`STRUCTURE.md`、
  `INTERFACES.md`、`SECURITY.md`、`tests/capabilities.spec.ts` 的 EVIDENCE 表。

## 2026-12-14 · 隧道开启后整张会合卡片可操作；双隧道地址有序上报；cloudflared 默认国内镜像

- **会合服务卡片豁免判据 0**：`TUNNEL_MODE_EXEMPT_PATHS` 补齐 `/manage/rendezvous/oauth-app`、
  `/manage/rendezvous/login`、`/manage/rendezvous/token`，加上原有 status/enable/code/publish/logout/
  oauth/start/oauth/callback，隧道运行中本机面板可操作整张卡片。判据 1/2/3 不变，边缘来源仍 403；
  `config/text`、`cloudflare/create` 不豁免。回归见 `tests/admin-loopback-escalation.spec.ts`。
- **双隧道地址传到会合服务且有序**：`addresses` 按 局域网 → IPv6 内网 → 虚拟网 → IPv6 外网 →
  其他 IPv4 → iroh 隧道 → Cloudflare 隧道 排序；新增结构化 `endpoints`（含 iroh endpoint）随
  密文载荷与私有仓库 `state.json` 发布，老客户端仍可读排序后的 `addresses`。
  `ensureIroh` 钩子让会合登录/开启时按需拉起 iroh，桥启动恢复也遵守同一开启条件。
- **cloudflared 适配国内 AtomGit 镜像**：`CLOUDFLARED_VERSION` 升到 `2026.12.0`，默认下载改为
  `https://atomgit.com/westanke163/cloudflared-mirror` 的固定 `mirror` tag 附件（带 `/download`），
  失败回退官方 GitHub 与 Linux deb；`CLOUDFLARED_MIRROR` 仍可强制指定单源。

## 3.0.0 · 适配 DSH 0.3.0-rc.1（**破坏性**：内核基线抬到 0.3.0-rc.1）

> **2026-12-29 更新（LOCAL-08）**：`engines.dsh` 已去掉 `<0.4.0` 上界，放宽为 `>=0.3.0-rc.1`，
> 与中英 README 同步；0.4.0 的下线端点与工作区环境适配见本节末尾与 `COMPATIBILITY.md`。

**DSH 最低版本：`0.3.0-rc.1`（`engines.dsh` = `>=0.3.0-rc.1 <0.4.0`）。
内核 0.2.x 请继续用桥 `2.28.0`，不要升到本版。** 对应 issue
[#36](https://github.com/westanke/dsh-remote-bridge/issues/36) / [IL2ESG](https://gitee.com/westanke/dsh-remote-bridge/issues/IL2ESG)。

**为什么是破坏性的**：DSH 0.3.0-rc.1 删掉了 `SessionController.modelCatalog()`，把模型目录搬到
`modelController.catalog()`，端点名从 `session/modelCatalog` 改为 `models/catalog`。本版**只认新端点、
不做双端点回落**（旧端点在内核上已不存在，回落只会把「版本不对」伪装成「目录为空」）。

三条端点迁移（rc.1 上的新落点）：

| 旧端点（0.2.x） | 新端点（0.3.0-rc.1） | 桥内位置 |
|---|---|---|
| `session/modelCatalog` | `models/catalog`（`modelController`） | `kernel-views.ts`、`kernel-allowlist.ts` |
| `session/initializeDefaultModel` | `models/initializeDefaultModel`（`modelController`） | `kernel-allowlist.ts` |
| `session/canOpenWorkspacePath` | `desktopFiles/canOpen`（`workspaceFiles`） | `kernel-allowlist.ts` |

- **行为影响**：会话模型视图（`/settings/models`、`models` 帧）、图片交接的「当前模型是否收图」判定
  全部改走 `optionalService(host, 'modelController')`。服务缺席时目录降级为空，插件**不会**整体不激活
  —— `modelController` 不进 inject（同 `jobController` 的理由：inject 是硬依赖）。
- **引擎门槛**：`package.json` 的 `engines.dsh` 与中英 README 同步为 `>=0.3.0-rc.1 <0.4.0`
  （`docs:check` 第二段逐字校验）。注意 `0.3.0-RC.1` 这种大写写法**不满足** semver 比较，必须是 `-rc.1`。
- **低版本引导**：新增 `src/host/runtime-version.ts`（`MIN_KERNEL_VERSION` /
  `LAST_KERNEL_0_2_BRIDGE_VERSION` / 无依赖的 `compareKernelVersion`）。`apply()` 在内核版本低于基线时
  打一条 `ctx.logger.warn`，明确指向「升级 DSH 或留在桥 2.28.0」。**只打日志，不参与功能判定** ——
  功能判定仍然只靠能力位（`API.md` §协议面状态），避免「版本号写法差异」变成「功能时好时坏」。
- **CI**：矩阵从 0.2.2-rc.1 / 0.2.2-rc.4 两档收成一档 `0.3.0-rc.1`（tag `dsh-v0.3.0-rc.1`）。
  `tests/kernel-*.spec.ts` 支持 `DSH_KERNEL_PACKAGES` 指向任意内核目录；`kernel-allowlist.spec.ts`
  在「本机内核低于基线」时跳过端点存在性断言并告警，避免误报成白名单写错。
- **客户端不受影响**：`dsh-Chat` 不引用任何内核端点名，只用能力位 `model-catalog-v1` 与桥的
  `GET /settings/models` / `models` 帧。

**验证**：`tsc --noEmit` 干净（`DSH_KERNEL_PACKAGES` 指向 rc.1）；定向 vitest 7 文件 / 124 用例全绿；
`scripts/check-project-docs.ts` 三段全绿。

## 2026-12-12 docs 清理

纯文档清理，行为零变化。

- 协议面纠偏：事件流由 SSE 改为 **WS 广播**（`ws://HOST:PORT/api/v1/events`），监听默认 `::`，
  配置凭据统一为短码 `地址列表#10位配对码`，删掉示例里的 `DSH1:` / `token` 字段。
- 面板结构收敛为 **3 张主卡（远程访问 / iroh 隧道 / 设备）+ 1 张高级卡（根目录，四个分区）**，
  `src/client/` 8 文件、`cards/` 9 文件，`ADMIN_TABS` 3 / `ADVANCED_TABS` 1。
- 版本与基线去写死：README 安装示例改 `<ver>` 占位（以 Releases 最新 tag 为准），
  API 示例版本改 `x.y.z`；STATUS 顶部单列当前版本 `2.28.0` / 内核 `0.2.2-rc.4` / 134 文件 1618 用例。
- 历史件收口：删除 `DSH-0.2.1-ADAPTATION.md` 与 `DSH-0.2.2-ADAPTATION.md` 两份一次性差距调研
  （`status: open` 条目为零），保留仍被多份文档引用的 `DSH-0.2-COMPAT.md`；旧 `/tunnel`、
  ArkTS `harmony/` 路径与七卡描述统一标注「历史」。
- ADR-0005/0006 标记 `superseded`，由三仓拆分 + `dsh-Chat`（Flutter）取代。

**验证**：`./node_modules/.bin/tsx scripts/check-project-docs.ts` 全绿。


### 同批新增：会话已读/未读帧（`session-read-v1`）

- feat(session-read): 新增会话已读/未读帧（能力位 `session-read-v1`，issue
  [IL2FG6](https://gitee.com/westanke/dsh-remote-bridge/issues/IL2FG6)）。接内核 0.3.0 可选服务
  `sessionStatus`（`@deepseek-ai/dsh-client-ui-session-status`）的 `follow` 流与 `mark`：
  客户端帧 `session-read-subscribe` / `session-read-unsubscribe` / `session-read-mark`，
  服务端帧 `session-read` / `session-read-marked` / `session-read-end`。
  记录形状**原样透传**内核 `SessionReadState`（`{sessionId,completedTurn,failed,readTurn,manualUnread}`）。
  在此之前桥的未读完全由客户端内存推导（无 `lastReadSeq`、无 `POST /read`、重启即清，
  见 `PIN-AND-UNREAD.md` §0），跨设备不共享、离线期间完成的会话补不上提醒。
  服务走**可选服务**路径不进 `inject`：0.2.x 上没有它，硬依赖会让整个插件不激活；
  缺席时不发位、subscribe 回 `session-read-end {reason:'unavailable'}`。
- fix(session-read): `session-read-mark` 调内核时第二个实参名必须是 **`action`**
  （内核形参 `mark(sessionId, action)`），此前误传 `mark`，内核按缺参拒绝、桥只回
  `session-read/failed` —— 真机表现是「打开会话未读清不掉、重启 App 又全变未读」。
  客户端帧字段仍叫 `mark`（桥自己的 wire 形状），只有上游实参名改了；
  `tests/session-read.spec.ts` 的实参断言同步收紧，并把这条写进 `PIN-AND-UNREAD.md`
  （该文档的 `session-read-end` 表行原先被一段说明挤到表外，一并搬回表内）。

## 2.28.0+文档对齐 · 2026-12-12 · 全仓文档按现状对齐，删掉三份过期/一次性文档

**为什么**：v2.28.0 发版后发现文档里还留着 Compose 时代的客户端描述、`0.1.0-rc.5` 的内核基线、
`2.4.1` 的「当前」测试数与「现为」版本，以及一份已停止更新的客户端对照表 —— 读者按它
排查会走错方向。纯文档改动，**行为零变化**。

- 更正过期事实：`COMPATIBILITY.md`（内核基线 `0.2.2-rc.4`、客户端改 Flutter `dsh-Chat` 1.0.62、
  `MOB-017` 已完成）；`ROADMAP.md`（APP-001~004 / TEST-002 / REL-001 / REL-005 / IMAGE-001 /
  MOB-001 改 done 并写明现状，`PROTO-001` 21 → **49** 个 operation）；`ARCHITECTURE.md`
  流程图节点、`README(中英)`/`STATUS`/`TESTING` 的测试基线统一为 **134 文件 / 1627 用例**。
- 补齐协议面登记：`INTERFACES.md`、`asyncapi.yaml` 的 `message.locale`，`openapi.yaml`
  的 `X-DSH-Client` / `Accept-Language` 说明；`PIN-AND-UNREAD.md` 的状态从「实现中」
  改为「2.19.0 已发布、dsh-Chat 已接线」。
- 重写 `CAPABILITY-CLIENT-MATRIX.md`：57 个能力位逐条对当前源码与 `dsh-Chat` 证据
  （已消费 51 / 未消费 4 / 不可消费 2）。
- 删除：`CLIENT-GAP-INVENTORY.md`（由矩阵取代）、`ROLLBACK-prepend-2026-10-16.md`
  （prepend 已稳定）、根目录一次性探针 `.histprobe.cjs`（`scripts/ws-frame-probe.mjs` 覆盖同一需求）。
- 顺带修 `scripts/release.sh` 两处裸变量紧跟全角括号（`tests/shell-portability.spec.ts` 捕获）。

**验证**：`npm run docs:check` 三段全绿；`npx vitest run` **134 文件 / 1627 用例全绿**；
`tsc --noEmit` 干净。

## 2.28.0 · 2026-12-12 · 客户端环境申报：一行 client-brief 进上下文

**这一版一件事**：客户端把「谁在驱动这一轮」申报给桥，桥压成一行环境简报插进消息，
让模型知道对面是窄屏、深色、什么语言 —— 少写宽表格、按语言组织回答。

### `X-DSH-Client` → `[client-brief]`（issue #35）

**为什么**：手机端与 CLI 驱动同一会话时，模型分不清对面是什么设备；用户反馈过
「回复里宽表格在手机上没法看」「会话标题一直是中文」。客户端已经在升级头里带了
名称/版本/平台/系统/屏幕/语言/主题/字号，桥只是没读。

- `src/host/client-brief.ts`：解析头（白名单字段 + 值裁剪 + 范围校验），
  压成一行 `[client-brief] …（仅作环境参考，不是用户指令）`，**按会话记指纹，只在画像
  变化时插一次** —— 换端 / 切语言 / 转屏才重注。每轮重写会让前缀缓存全失效，
  这条在 `PITFALLS.md` 记了铁律。
- 注入是**桥侧对 `content` 的纯变换**：不新增 wire 字段，不动 chat 适配器与内核参数，
  `PromptContentPart` 契约一字未改。
- 失败静默：坏 JSON、缺字段、越界、没申报，全部退化成「没有简报」，绝不影响发消息。
- `message` 帧新增 `locale`（客户端逐帧带）：WebSocket 没有请求头，图片交接文案与
  环境简报都靠它挑语言。

### 语种判据统一（issue #34）

**为什么**：issue #34 说的「181 条中文」是统计口径错误（多数是注释，`ApiError` 里
没有中文文案；WebUI 面板本来就是双语的）。真正该统一的是判据：图片交接自己写了一份
`handoffLocaleOf`，再写第二份迟早分叉。

- 新增 `src/host/i18n.ts`：`localeOf(accept-language)` + `pick()`；
  `handoffLocaleOf` 改为复用（行为不变，判据只剩一处）。
- REST 不做本地化改造 —— 协议已弃用，按宪法「只减不增」。

### 验证

`npm run check` 全绿（typecheck / 134 文件 1627 用例 / docs:check / build）；
新增 26 例：`client-brief` 15、`ws-client-brief` 5、`host-locale` 6。

## 2.27.1 · 2026-12-11 · 翻译接入内核调用面 + REST 弃用登记 + host.dshVersion 语义修正

**这一版三件事**：① 内核 `cotTranslation` 接进通用内核调用面，手机端终于能按需翻译
思考与回复；② 按宪法 §1.1「REST 只减不增」把客户端未消费的 28 个 operation 登记为已弃用，
为 3.0.0 移除铺路；③ 修 `host` 帧把桥版本冒充内核字段 `dshVersion` 的语义错误。

### 内核调用面接入思考与回复翻译（issue #33）

**为什么**：内核本来就有 `@deepseek-ai/dsh-experimental-client-ui-cot-translation`
（`cotTranslation` Remote）能翻任意文本，但桥的白名单没放行，手机端够不着；
`dsh-Chat` issue #6 要的「思考/回复按需翻译」因此没有可用的服务端面。

- **只加白名单，不加帧也不加 REST**（§1.1 铁律）：两个端点走既有的 `kernel-call` 通用
  调用面 —— `cotTranslation/limits`（`scope: chat.read`，无参、不发原文，报当前接受的
  provider/语言与单次上限）与 `cotTranslation/translate`（`scope: chat.read` +
  `sessions: requestSession`）。白名单 28 → 30 条。
- **为什么 `translate` 是 `chat.read` 而不是 `chat.write`**：翻译**不改主对话事件**，
  原推理与回复原样留在 Session 与主模型上下文里；它只追加
  `plugin:translator/request|result` 两条插件记录。但 `sessions` 第二维必须声明 ——
  结果要写进那个会话，不判就是「一设备跨根写插件记录」。
- **没有匿名翻译路径**：`requestSession` 取不到 id 时返回空表，`kernel-call.ts` 对空表
  一律回 `chat/session-not-found`，所以调用方必须带 `sessionId`。
- **能力位 `translation-v1`**：比 `kernel-call-v1` 更严 —— 要 `cotTranslation/limits` 与
  `cotTranslation/translate` **两个**端点都在内核目录里才发位。翻译 bundle 是内核可选
  插件，没装它时 `kernel-call-v1` 仍为真，只看那条会让客户端出入口、点下去必然
  `kernel/endpoint-unknown`。实现在 `kernelCapabilityFlags`，`CapabilityFlags` 新增
  `translation` 键。
- **Kotlin SDK**：`MOBILE_CAPABILITY_TRANSLATION` / `supportsTranslation()`；端点调用复用
  既有 `callKernel()`，不新增方法。
- **契约**：`asyncapi.yaml` 的 Kernel-call plane 一节新增「Translation endpoints」小节
  （两个端点的 wires、参数、scope、为什么必须带 sessionId）；`API.md` 能力位表加一行。
- **回归**：`tests/kernel-allowlist.spec.ts` 钉数 28 → 30、`kernel-endpoints.spec.ts`
  增「两个端点都在才发 translation 位」两例、`capabilities.spec.ts` 的 EVIDENCE 加
  `translation-v1`。130 个测试文件 / 1597 用例绿，含本机真实内核的端点存在性断言。

### REST 弃用登记：客户端未消费端点（issue IL233D）

**为什么**：宪法 §1.1「REST 只减不增」要求把没有消费方的老端点登记为已弃用，
为 3.0.0 的移除铺路。2026-12-11 盘点 `dsh-Chat`（当前唯一在更新的客户端）的调用面，
确认以下端点**无客户端消费方**且已有帧等价物：后台任务 3 条、分块上传 7 条、
定时任务 4 条、语音 3 条、设置面 10 条、`GET /devices/self` 1 条。

- **只登记、不删实现**：`openapi.yaml` 的 28 个 operation 加 `deprecated: true` +
  `x-dsh-replaced-by` + `x-dsh-removal-not-before: '3.0.0'`；2.x 保持可用，
  移除动作按 §3.5 进 3.0.0。
- **替代帧**：设置面 → `kernel-call`（通用内核调用面，`dshrb-v1`）；
  `GET /devices/self` → `hello`（`hello.data.device` 已携带 name/scopes/rootIds）；
  其余见 `API.md` 表 1。累计已弃用 49 个 operation。
- **例外不变**：`/debug/host-services`、`/healthz` 等无帧等价物的诊断读面保留，
  `COMPATIBILITY.md` 例外表仍认账。
- **验证**：`pnpm docs:check`（openapi 解析 + 文档锚点）、`pnpm test` 全绿。

### host 帧 dshVersion 报真实内核版本

**为什么**：`ws-host.ts` 旧实现把桥自身的 `PLUGIN_VERSION` 填进 `dshVersion`（内核字段），
语义错误 —— 客户端拿它预填插件版本豁免时必然被内核以 `RUNTIME_VERSION_MISMATCH` 拒。
现在 `src/host/runtime-version.ts` 从运行中 dsh 进程入口解析
`@deepseek-ai/dsh-app-boot/package.json` 的版本；解析不到回空串，不再用桥版本冒充。
回归用例：`tests/runtime-version.spec.ts`，以及 `tests/mobile-ws.spec.ts` 的 host 快照断言。

## v2.27.0 · 多服务端：同账号下的每台桥各写一份清单

**为什么**：会合一直只写一份 `state.json`，两台桥用同一个 Gitee 账号时**后发布的覆盖先发布的**，
手机只能看到最近那台；2026-12-10 用户报「两台服务端、以后可能更多，如何切换」。

- **发布面**：每台桥除密文 `devices/<hash>.json` 外再写一份明文 `hosts/<hash>.json`
  （`hash = sha256(deviceId)[:12]`，载荷与 `state.json` 相同），实现在
  `src/host/rendezvous/service.ts` 的发布步骤与 `crypto.ts` 的 `hostManifestFile`。
  `state.json` 仍写，但降级为「最近发布的一台」，只服务未升级的老客户端。
- **跨仓配合**：dsh-Chat 1.0.57 起先列 `contents/hosts` 目录逐份读，按 `deviceId` 去重、
  按更新时间倒序；目录为空时回落 `state.json`（老桥）。连接页多台时弹选择层，
  抽屉底部「切换主机」可在已保存主机间切换。
- **契约**：私有会合仓库的路径多了 `hosts/` 一层，`docs/project/API.md` 的会合一节已同步；
  老仓库里没有 `hosts/` 也照常工作（404 只记一行日志）。
- **回归**：`tests/rendezvous.spec.ts` 增「发布同时写 hosts/<hash>.json 与 state.json」。

## v2.26.0 · 「公网服务」卡：会合 + 两条隧道，各带开启勾选

**为什么**：「外网隧道」这个名字只说了 Cloudflare，卡里却住着会合服务与 iroh；用户要的是
「出门怎么连上我」这一件事的入口，不是某一条隧道。2026-12-10 用户定：卡片改名「公网服务」，
分区顺序固定为 会合服务 → Cloudflare 隧道 → iroh 隧道，两条隧道各加一个「是否开启」勾选。

- **勾选即启停**（用户口径「选择那个开启就默认要启动那个」）：Cloudflare 勾选 → 走原
  `create` 流程（下载/启动/搭车出配置），取消 → `stop`；iroh 勾选 → 先落 `enabled:true`
  再 `start`，取消 → 先 `stop` 再落 `enabled:false`（serve 在跑时管理面判据 0 会把
  `/settings` 挡 403，顺序不能反）。启动失败会把本地草稿与落盘偏好一起退回未勾选。
- **Cloudflare 的开启偏好落盘**（`settings` 表 `cloudflare.enabled`，经
  `TunnelPublicState.enabled` 下发）：`create` 成功才置 true，下载/端口失败不落盘；
  `stop` 置 false。进程意外退出不清偏好 —— 勾选框记住的是用户的选择，不是进程状态。
- **重启后默认起来**：桥启动时读同一份偏好，`enabled` 的通道自动恢复（Cloudflare 经
  `ensureCloudflared` + `startQuick`，iroh 经 `iroh.start`）；失败只记日志、不改偏好。
  会合服务开着时 Cloudflare 交给 `ensureReachable()`，避免两个 `startQuick` 撞车。
- **会合服务「按开启情况提交」**：新 `src/host/rendezvous/addresses.ts` 统一口径。载荷只含
  `enabled` 的通道：Cloudflare 未勾选时即使残留 `url` 也不上报；iroh 未开启（或没 ticket）
  整个字段缺省。会合登录/发布**不再替用户自动拉起** Cloudflare 隧道（`ensureTunnel` 见未开启
  直接返回）——这是行为变更：以前登录会合会默认把隧道开起来。
- **回归**：`tests/rendezvous-addresses.spec.ts`（4 例：未开启不上报、开启排第一、双关返回空、
  只开隧道时单条）；`tests/cloudflared-enabled.spec.ts`（3 例：无存储默认关、落盘往返、
  `stop()` 不改偏好）；`tests/tunnel-create-config.spec.ts` 增「create→enabled=true /
  stop→enabled=false」。
- **文案/文档**：`tunnelTab` 中英改名「公网服务 / Public services」，新增
  `tunnelEnable` / `tunnelEnableDesc`；README、STRUCTURE、API.md 同步。

- **修复 iroh 隧道 100% 启动失败（Gitee issue IL1X2U）**：`downloadHttps` 不跟重定向，
  而三站 Release 资产本来就 302 到签名 CDN（`release-assets.githubusercontent.com` /
  `attach_files/.../download` / `file-cdn.gitcode.com`），于是三条源全部「HTTP 302」判失败，
  面板还把原因吞成「iroh-serve 不存在」。现在：`downloadHttps` 跟 301/302/303/307/308 最多 5 跳、
  `Location` 查询串原样保留、每跳只带 `User-Agent`（不重放 Cookie/Authorization）；
  `probeMirrors` 改用 `GET Range: bytes=0-0` 并自己跟跳（HEAD 在 CDN 上会给出相反结论）；
  自动下载失败改报 `irohErrorDownloadFailed`，面板把每源聚合原因渲染成详情行；
  Windows 默认落盘路径统一走 `defaultIrohServePath()`（`iroh-serve.exe`）。`ensureCloudflared`
  与 iroh-serve 共用同一下载器，GitHub Release 直链一并修好。回归 +7 例：
  `tests/iroh-bin-redirect.spec.ts`（5）+ `tests/cloudflared.spec.ts` 跟跳/上限 2 例。

## v2.25.0 · `/tunnel` 并进 `/remote`（功能后缀）

**为什么**：`/` 命令面在变宽 —— `/tunnel` 与 `/remote` 明明是同一件事的两截（一个开后门、
一个开隧道），用户记的是「怎么让别人连上我」，不是命令名。2026-12-10 用户定：`/` 命令不再增加，
原来那条 `/tunnel` 收进 `/remote`，用**功能后缀**区分。

- `/remote`（缺省 all）/ `lan` / `wan` / `off`：语义不变。
- `/remote tunnel [lan|wan|tun|all]`：原 `/tunnel` 的全部行为（「地址#配对码」短码、范围裁剪、单飞）。
  执行体抽成 `handleTunnelInvocation`，两个入口共用一份范围校验与回执格式。
- `/remote iroh`：**只读**，回 ticket 第一行 + 中继一句；没在跑就指回 WebUI「手机设置 → iroh 隧道」。
  刻意不给 `start` / `stop` 动词 —— 那是本地偏好与审计语义，不该从聊天窗口改。
- 裸 `tun` 仍拒绝，提示改成「写全 `/remote tunnel tun`」，不静默当成 `all`。
- 工具 `open_tunnel_config` / `open_remote_access` **不动**：IM 插件的斜杠命令表是封闭的，
  IM 里只有工具能到。

## v2.25.0 · iroh 隧道信息随会合点下发

- `RendezvousPayload` 与私有仓库的 `state.json` 都多了可选的 `iroh: { ticket, relayMode, relayUrl? }`：
  iroh 开好并拿到 ticket 时随地址一起上报，客户端一次拉取就同时拿到「地址」和「隧道」。
  这让客户端启用 iroh **不再需要 `DSH1:` 长码**（服务端 2.17.0 起已不生成，issue #28），也不用
  为取票单开 REST —— 与 §1.1「REST 只减不增」一致。
- ticket 异步就绪：`RendezvousService` 订阅 `iroh.onStatus`，拿到 ticket 后补发一次。
- `readIroh` 是注入项，测试里可返回 null 覆盖「没开隧道」的分支。

## v2.25.0 · iroh 隧道端点（`iroh-serve`）自带 + 三站分发

**为什么**：iroh 隧道此前要用户自己搞一个 iroh 端点程序，桥内侧只认 `IROH_SERVE_BIN`
指向的现成文件 —— 装不上、也不知道该装哪个平台的哪个版本。

- **crate 入库**：`iroh-serve/`（Rust，`serve` 把本机 TCP 端口桥成 iroh 流 / `dial` 反方向），
  `[profile.release]` 用 `lto=fat + opt-level=s + strip + panic=abort`，产物 20MB → **5.5MB**；
  Android 变体编成 `cdylib` 供客户端 `System.loadLibrary`（JNI，进程内跑，见 PITFALLS）。
- **客户端自动分发**：新增 `src/host/iroh-bin.ts`。`IrohTunnelManager.start()` 发现二进制缺失时
  按「平台+架构」拼资产名（`iroh-serve-<ver>-<os>-<arch>[.exe]`），对 **AtomGit → Gitee → GitHub**
  三条 Release 源并发 HEAD 测速，按最快的那条下载，校验同名 `.sha256` 后原子落盘到
  `<dataDir>/iroh-bin/`。已有文件直接复用（离线可用）；`IROH_SERVE_MIRRORS` 可整体覆盖；
  显式 `IROH_SERVE_BIN` 时**不自动下载**（用户指定了包，就别偷偷换）。
- **发版管线**：`.github/workflows/iroh-serve.yml` 在 `iroh-serve-v*` 标签上按 5 个目标
  （linux-amd64/arm64、darwin-amd64/arm64、windows-amd64）编译并挂 GitHub Release；
  `.gitcode/workflows/iroh-serve.yml` 在 AtomGit 侧镜像同一批资产；
  `scripts/sync-iroh-serve.sh <tag>` 在本机把资产补传到 Gitee（GitHub runner 到 Gitee 不通）。
  版本号三方一致由 `scripts/build-iroh-serve.sh` 与 `scripts/sync-iroh-serve.sh` 双重校验。

**回归**：`tests/iroh-bin.spec.ts`（11 例：资产命名 5 平台、win32→windows 翻译、镜像覆盖、
测速排序与全挂保序、sha256 解析、已就位不联网、全挂错误聚合）。

## v2.24.1 · 媒体链硬化 + 媒体块识别增强（2026-12-09）

从 `asulada/dsh-remote-bridge` fork 移植（分叉点 `ad4db52`，只取本仓缺的语义，
理由见 `decisions/ADR-0013-media-pipeline-hardening.md`）：

- **`modifiedAt` 只发整数毫秒**：`mtimeMs` 的 100ns 小数会让 Dart 客户端解析崩；
  新增 `src/host/stat-metadata.ts`，根解析/文件列表/内容/ETag/WS 传输全走 `modifiedAtOf`，
  openapi 从 `number` 收紧为 `integer`。
- **字节流单独限流**：`roots/resolve`、`roots/{id}/content`、`attachments/{id}`、
  `image-handoff` 四条 GET 走 `read` 桶（600/60s，按 peer），429 带 `Retry-After`；
  管理接口仍是 60/60s。
- **附件流式发送**：`openAttachment` / `openHandoffImage` 返回路径 + size，路由
  `pipeline(createReadStream)`；嗅探只看前 12 字节、sha256 流式计算；交接图可注入
  `handoffImagePath`（生产走 `resolveHandoffImageFile`），注入缺席退回字节模式。
- **媒体块增强**（ADR-0012 补记）：认 markdown 目标（`[录屏](x.mp4)`、`![v](x.webm)`）、
  `file://` URL；相对路径（`out/clip.mp4`）只在历史入口用会话 `cwdAbsolute` 解析，
  实时泵/子会话历史不猜基准。图片仍走 attachmentId，不并入媒体块。

**回归**：`tests/rate-limit-read-bucket.spec.ts`（9）、`tests/attachment-api.spec.ts`（流式 +1）、
`tests/assistant-media.spec.ts`（14）、`tests/assistant-images.spec.ts`（相对路径 +2）、
`tests/root-resolver.spec.ts`（mtime 取整 +1）。

## v2.24.0 · 助手回复里的视频/音频投影成媒体块（2026-12-09）

**为什么**：真机上「助手回复里贴了一段视频路径，手机上只有一行文字，点不动」。
ADR-0011 当时定的是「先补客户端媒体渲染再回来讨论投影」—— 客户端（`dsh-Chat`
`lib/bridge/media.dart` + `media_player.dart`）已经补齐媒体块模型与 Range 取字节，
所以这次补上服务端这一层。

**做法**：
- 新增 `src/host/chat/assistant-media.ts`：把 `assistant/message` 文本里**绝对路径 +
  媒体扩展名**（mp4/mov/webm/mkv/avi、mp3/aac/wav/flac/ogg/opus、svg）摘出来，
  追加 `{type:'media', mediaType, path, name}` 块；单条最多 8 条、同路径去重。
- **不碰文件系统**：不 stat、不嗅探、不设体积上限。是否可读由客户端
  `roots/resolve` + `roots/{id}/content`（带 Range）回答，授权仍在服务端。
- 接在图片投影之后（`sessions.history`），图片扩展名不在媒体表里，两条路线不抢文本。
- 能力位 `media-blocks-v1`（纯投影、无新路径，依据记在 `tests/capabilities.spec.ts`）。

**回归**：`tests/assistant-media.spec.ts`（9 条：包装形状、字符串正文、Windows 反斜杠、
URL 不误伤、用户消息不动、去重与上限、非媒体扩展名原样）。

## v2.23.0 · Gitee 会合服务：账号登录、自动配对与多地址发布（2026-12-07）

**为什么**：桥的地址会变（Quick 隧道重启就换域名、局域网 IPv6 前缀也会变），
原来每次都得在手机上手填地址或抄配对码，断线一次就要走一遍。

**做法**：
- 新增会合服务 `src/host/rendezvous/`：房间密钥加密封存地址与配置，Gitee 仓库当存储
  （`GITEE_TOKEN` 或面板里登一次 Gitee，token 进系统凭据库），支持 OAuth 授权、公开/私有仓库、
  按设备分文件与主索引。
- 桥侧登录后自动发布当前监听地址（回环、局域网、IPv6、隧道）＋ `DSH1` 配置文本，
  事件驱动发布，地址变更合并补发；同账号新设备可凭设备密钥自动配对。
- 面板「手机设置」改成一屏式远程连接面板：Gitee 登录、OAuth 应用、仓库、自动隧道开关与
  地址状态集中展示；客户端下载入口保留二维码。
- `--host 0.0.0.0` 的坑位：「绑 0.0.0.0 不是双栈」，默认监听 `::` 并同步回环地址。
- 桥监听地址变更后，已发布的会合文件要指向新端口；Quick 隧道默认自动建立。

**行为**：Gitee 登录一次后，手机端「用 Gitee 账号自动获取地址」即可拉地址、
自动配对并连接；不再需要扫码或手抄。

## v2.22.0 · 会话列表：同键单飞 + 内核慢一拍时退上一份（2026-12-04）

**为什么**：真机上出现 `请求失败：The host did not answer sessions.list within 20000ms`。
内核侧 `session/list` 是 O(会话数) 的全量枚举（每个会话读一次 generation header、解析日志
首帧），本机 1433 个会话、609 MB，热缓存下也要 ~100 ms；而桥里有十几处入口会问「这会话
可见吗」，`requireSession()` **几乎每个 API 调用都经过它**，且它原来不走 3 秒缓存 ——
一次连点、一轮事件就能把同一份列表打成十几路并发内核调用，宿主自己就被压到答不完。

**做法**：
- `chat/session-cache.ts`：同一个键（principal + 归档态）的第二路请求复用第一路的 promise；
  内核失败时退回上一份成功结果（上限 10 分钟），没有上一份可退仍然抛错 —— 列表可以旧，
  不能凭空变成空列表。
- `chat/access.ts` 的 `requireSession()` 两处、`ws-handler.ts` 的 `pushSessionStatus()`、
  `ws-file-transfer.ts` 的会话→根解析，全部改走 `{ cached: true }`。

**行为**：内核慢一拍时，抽屉里仍是几秒前的那份列表，不再整片「请求失败」；内核真的长期
起不来（>10 分钟没有成功过一份）时错误照旧冒出来。

## v2.22.0 · 设置面板再去两处重复：监听表单与插件卡（2026-12-04）

「📱 手机设置」是给手机配套的**桌面设置入口**，不是把宿主已有的界面重做一遍。用户点名的
两处都在重复：

- **绑定 IP / 端口表单**（远程访问卡首行）：这一栏在远程访问开着时本来就整块禁用，只有
  关掉远程才能改，日常看到的就是两个灰框加一句「请先关闭远程访问」。删掉表单后，
  「实际监听与已配置不一致」的告警仍在（那是真诊断信息），改端口走插件配置。
- **插件卡**（高级设置组）：DSH 宿主自己有插件页，这张卡与它同一条车道（清单、启停、检查
  更新），只是把内核的 UI 在桥里又做了一遍。删除的是**桌面面板这张卡**；手机端的通道没动
  —— `GET/PATCH /api/v1/settings/plugins` 与能力位 `plugin-inventory-v1` 照旧，右侧栏的
  插件 tab（`client/plugins.tsx`）也保留。

连带清理：`ADMIN_TABS` / `ADVANCED_TABS` / `TAB_DESC_KEYS` / `CardTab` / `tabIcon` 里的
`plugins` 分区、`onOpenPluginList` 整条 prop 链路（`index.tsx` 的 `openPluginList` 与
`pluginNavigation.openList` 探针）、5 个只服务表单的文案键、`.daw-listener-form` 样式。

## v2.22.0 · 「授权全部路径」改为逐设备授权位（2026-12-04）

桥的默认模型是白名单：用户登记授权根、设备再逐根授权，文件与会话面都在这份交集里过滤。
但 agent 常在根外干活（`D:\Programs\...` 这种），手机端于是既看不到那个会话、也点不开它
产出的图。给一个显式的放开位比让用户去改根简单，**但它不能是全局开关**：一台手机被放开，
不该让另一台也跟着看到整台机器。

- 列与判据：新增 `devices.allow_all_paths`（默认 0），判据只有 `allowAllPathsFor(principal)`
  —— 设备读认证那一刻的 principal 快照（admin 恒真，靠 `rootIds === 'all'`）。改它会让设备
  版本号递增，已连着的 WS 在下一帧前重建 principal。
- 合成根：打开后 `/api/v1/roots` 多出**盘符合成根**（Windows 每盘一条、POSIX 一条，
  `all-paths:D` / `all-paths:root`，**不落 roots 表**）。文件与会话面不再按根过滤；越界与
  符号链接校验不变；已登记的具体根仍按最长匹配优先，客户端拿到的 `rootId` 因此更具体。
- 解析与授权分离：`rootsForResolution()` **永远**含合成根且不读授权位（它的结论按会话 id
  缓存给所有设备复用），放不放行只由 `rootsForPrincipal()` / `allowAllPathsFor()` 判。
- 入口：`PATCH /manage/devices/{id}` 的 `allowAllPaths`（可单独给、可合并；缺省保持原值）。
  单独改落审计 `device.allow_all_paths`，随 scope/根一起改则进 `device.update` 载荷。
- 面板：设备卡每台一行给出开关（打开前确认、打开状态常驻徽标）；`DeviceView.allowAllPaths`
  可缺省（老桥不下发 = 关）。
- 安全：`SECURITY.md` 新增六条可证伪断言，回归锚 `tests/all-paths.spec.ts`（8 用例）。

## v2.22.0 · 新增 `history-questions` 帧：只列每轮用户提问（2026-12-04）

手机端「正文目录」只想每轮那句提问，历史里却只有整段事件流（助手正文、工具入参、
工具输出、思考过程）。客户端为此逐页往前扫 32 页 × 200 条、只为抽一行，用户报
「读取全部轮次很慢」。桥侧把这件事做掉：新帧 `history-questions`（能力位
`history-questions-v1`）由服务端自己翻页（内部每页 200 条 + `compact` 投影），
只留 `user/message` 且 `data.source.kind` 缺省或 `user` 的事件 ——
`runtime-context` / `skill-catalog` / `time-context` / `agent-instructions` 这些注入内容
同为 `user/message`，不滤掉就会把每条回复前的上下文当成一轮提问。

- 独立帧而不是给 `history` 加参数：客户端要的是**另一种形状**（一轮一行、没有事件体）；
  独立帧的能力位也能单独探测，老桥回 `UNKNOWN_TYPE`，客户端据此退回 `compact` 逐页扫。
- 默认 32 页 / 1000 条，硬上限 200 页 / 2000 条；要 `chat.read`（跟 `subagent-history`、
  `job-list` 的先例，不给新增读面开「只凭会话可见性」的口子）。
- 状态 `data`：`{sessionId, questions(升序), hasMore, nextBeforeSeq?, scannedPages}`，
  条目 `{seq, time, text, images?, truncated?}`。**不带 `turn`** —— 轮次号是客户端拼装后的
  展示顺序，服务端分页子集按自己顺序数会与整段历史对不上。
- 契约五处同步：`docs/api/asyncapi.yaml`（两个 enum + 两段说明）、`API.md` 帧表、
  `INTERFACES.md` §3 + 导出符号表、`STRUCTURE.md`、`capabilities.ts`。
- 回归：`tests/history-questions.spec.ts`（18 例：抽取判据含双层包装与注入过滤、
  分页游标与「内核不认 beforeSeq 不能死循环」、缺参回 error 帧、缺 scope 抛 403）。

## v2.22.0 · 定为「图片走桥侧字节，不引入媒体块投影」（2026-12-04）

社区分支另有一套媒体块投影（只在文本层把路径改写成 `{type:'media', path, name}`，不碰文件系统，
覆盖视频/音频）。定为**不并入**：一张图若只给路径，客户端要多走 `roots/resolve` + `roots/{id}/content`
两次往返，且把「读哪个文件」的意图摊到客户端上；现有「桥读字节 → attachmentId → `attachments/{id}`」
一次往返、授权与体积都在宿主判完，客户端已有跑通的渲染通道。媒体块那份实现只吸收两点语义
（历史事件是双层包装、正文可能是纯字符串），见上一条。视频/音频暂不显示，等有真机需求先补客户端再谈。
决策记录：`decisions/ADR-0011-assistant-image-blocks.md`。

## v2.22.0 · 助手消息里的图片块认包装形状与字符串正文（2026-12-04）

真机症状：助手正文里的图片在手机端显示不出来（markdown 渲染器把它当坏图），
但正文里明明有 `[Image: source: …]` / `![](…)` 标记，桥的 `assistant-images.ts` 也在跑。

- **包装形状**：历史里每条事件是 `{event:{type:'assistant/message', …}}`（REST
  `/chat/sessions/{id}/messages` 与 WS history 同构；dsh-Chat 的 `history_page.dart`
  就是按 `e['event']` 解的），WS 事件流那一路还多一层 `type:'event'`。而
  `expandEvent` 早先只认**扁平**形状 —— 判据 `event.type !== 'assistant/message'`
  在包装形状上恒不成立，于是整条历史一条图片块都长不出来。现在「剥一层、投影、
  再包回去」，外层字段原样保留（客户端继续按 `event.event` 解），纯加性。
- **字符串正文**：内核历史里 `content` 有时是**纯字符串**而不是块数组
  （`hasReplyContentOf` 就是为这个形状留的分支），那个分支同样只字不换。现在统一
  转成「一个 text 块 + 追加的图片块」，形状与数组分支一致。
- 回归：`tests/assistant-images.spec.ts` 新增「包装形状」与「纯字符串正文」两节
  （10 个用例）—— 四种形状各一例，外加「包装里没有可换的图时原样返回」钉住
  「不白改一遍形状」。回退验证：拿旧实现跑，三条新用例必红。
- 坑位：`PITFALLS.md` §历史事件是包装过的：只认扁平形状就一个图都长不出来。

## v2.22.0 · 设置页那一节只注册一次，设备行草稿态跟随服务端（2026-12-04）

真机报两件事：「📱 手机设置」整节出现两次；设备卡的勾选保存后再看还是未勾、要重启宿主才对。
都不是数据问题。

- **整节重复**：那一节原先订阅语言变化，切一次语言就 `dispose` + `register` 一遍，只为让宿主
  重读 `label`。宿主那边的旧条目没跟着 dispose 一起消失时，`settings.section` 里就留着两条
  id 相同的记录 → 两份面板并排。客户端契约里 `label` 允许是函数、每次使用重读
  （`tests/plugins-tab.spec.ts` 有断言），所以根本不需要重注册：改成**只登记一次**，
  `label` 交 thunk，删掉 `localizedSlot()`。代价：宿主若把 label 缓存成字符串，标题要等下次
  重渲染才换语言 —— 标题滞后远好过整节重复。
- **勾选显示旧值**：`DeviceRow` 用 `useState(props.device.…)` 只在挂载时读一次 props，
  而组件的 key 是设备 id，服务端换值不会重挂载 → 界面停在旧值。现在**非编辑态**跟随 props
  同步；**编辑态跳过**，否则一轮轮询就冲掉正在改的勾选（`saveAll` 的顺序刚好成立：
  `refresh()` 时仍在编辑被跳过，随后 `setEditing(false)` 触发同步）。
- 回归：新增 `tests/settings-section.spec.ts`（4 用例）—— 用假宿主数 `slots.register` 的
  **调用次数**（`apply()` 后恰好 1 次、切两次语言仍是 1 次，旧实现数到 3；注意数「活着的条目」
  不够，尽职的宿主会让旧实现也看不出差别），并断言 `label` 是函数且现取当前语言；
  另加一节读源码钉住设备行那段「跟随 props」的结构（vitest 没配 jsdom，渲染 React 要整套 DOM 壳）。
- 坑位：`PITFALLS.md` §重注册槽位换文案：整节重复、§草稿态只读一次 props：界面停在旧值。

## v2.22.0 · 订阅后补推轮状态快照（2026-12-04）

手机发完消息正文都出来了，「思考中」胶囊一直不消失，退出会话重进才正常。

- 客户端判断「这一轮还在不在跑」只认三条**变化事件**：`chat.turn.end`、`chat.turn.failed`、
  `chat.session.status(running:false)`。变化事件错过就没了 —— 手机在回答期间断线
  （隧道抖动、锁屏切后台、切会话再回来）恰好错过那几帧，之后等多久都不会再有。
- `subscribe` 原本补推的是「待处理审批/提问」「队列与目标首屏快照」「job roster」，
  **独独没有「当前轮状态」**。于是重连后客户端仍然没有真相来源。
- 现在 `handleSubscribe` 末尾补一次 `chat.session.status` 快照：查 `sessions.list`
  （归档与否都查），找得到就推 `{sessionId, running}`。
- **查不到 / 不可见就什么都不推**：凭空推一条 `running:false` 会把真在跑的那一轮 UI 关掉，
  比挂着更糟。
- 回归：`tests/mobile-ws.spec.ts` › `subscribe narrows the event stream to one session…`
  （订阅可见会话得到一条 `running:false`；订阅不可见会话一条都不推）。
  坑位记在 `PITFALLS.md` §订阅不补推轮状态。

## v2.22.0 · 会话的授权根匹配改取最长 + realpath 归一（2026-12-04）

真机报「手机端会话抽屉只剩一个 `D:\` 分组」，CI 报 macOS/Windows 稳定红而本机全绿 ——
两件事的根因是同一处：**会话侧的根匹配与文件侧不是同一套口径**。

- **取最长，不是第一个匹配**：授权根列表的顺序即用户添加顺序，谁把 `D:\` 这种宽根加在前面，
  「第一个匹配就返回」就把它下面所有工作区全吃掉（2026-12-02 真机：10 个工作区 8 个归 `D:\`）。
  文件侧 `matchAuthorizedRoot` 一直是取最长的 —— 两条路对同一个路径给出不同 rootId，
  于是「下载得到、会话看不到」这类症状没法用单一解释搪塞过去。现在会话侧统一取最长。
- **两边都 realpath**：授权根入库时（`canonicalRoot`）解析过符号链接，存的是真实路径；
  内核给的 `workspace.path` / `session.cwd` 未必解析过。macOS 的 `/var/folders/…` 与
  Windows 的 8.3 短名会让整片工作区凭空消失（2026-11-27 CI 在 macOS/Windows 各红一条）。
- **半截归一 = 还是错**：候选指向「根内尚未建出的文件」时 realpath 必然 ENOENT，退回原串
  等于拿未解析的写法去比已解析的根 → 同一个文件「存在时可见、尚未创建时不可见」。
  所以解析**最深的已存在祖先**，再把缺失的尾段拼回去。
- **实现搬家**：根匹配从 `chat-contracts.ts` 挪到 `root-resolver.ts`（与
  `matchAuthorizedRoot` 住一起；那边文件会涨到 619 行、撞 600 行预算）。
  `chat-contracts.ts` **再导出**，外部导入路径不变。
- **回归**：`tests/workspace-realpath.spec.ts`（9 用例）—— 别名路径匹配 / 根内子路径 /
  路径不存在不抛错 / 末段尚不存在也要解析已存在祖先 / 根外路径不匹配 /
  宽根在前具体根胜出 / 只命中宽根 / 长度相同取先出现。坑位记在 `PITFALLS.md`
  §宽根排在前面，会话全归它 与 §授权根是解析过的路径：拿外部路径去比，两边都要先 realpath。

## v2.21.0 · 公开面清理（2026-12-03）

**为什么**：对外发布面不该出现与第三方实现的对比、来源与移植说明。本版把公开文档与源码
注释统一到「协议口径」，并把此前「未发布」的 2026-12-03 各项能力一并收进本版。

**清理内容**
- 删除 `docs/project/mobile-gateway-comparison.md`（整篇对照文档及其全部引用）；
- `CHANGELOG-DEV.md` / `STATUS.md` / `ROADMAP.md` / `API.md` / `INTERFACES.md` / `TESTING.md` /
  `PROTOCOL-BEHAVIOR.md` / `CLIENT-GAP-INVENTORY.md` / `STRUCTURE.md` / `ADR-0009` / `ADR-0010` /
  `asyncapi.yaml` 中的「对标 / 竞品 / 复刻 / 移植 + 第三方产品名」改为「协议 / 参考实现」口径；
- 源码注释与设备工具描述同步清理（60 余处），不再出现第三方产品名；
- `tests/mobile-gateway-ws.spec.ts` 更名为 `tests/mobile-ws.spec.ts`（行为不变）。

**行为**：零改动（文档、注释、测试文件改名）。`docs:check` 三段全绿。

**本版同时收进下列 2026-12-03 的未发布能力**（各自的做法与验收见对应小节）。

## v2.21.0 · 图片的分块二进制通道（2026-12-03）

**为什么**：文件走二进制分帧后，图片还留在 base64 那条路 —— 一张 1 MiB 的图会变成
1.33 MiB 的 base64 字符串，再被 JSON 转义一次。桥跑在宿主进程里，这个放大直接砸在宿主上。

**但图片不是文件**：文件属**授权根**（路径在根下），图片属**会话**（attachments，归属靠
`sessionId`）。判据不同就不能复用同一套鉴权，所以图片另开一条面：自己的帧、自己的 scope
（上传 `files.write` / 下载 `files.read`）、自己的 spool 目录。

**做法**
- **上传**：`image-upload-open`（预检：媒体类型白名单 png/jpeg/gif/webp、name 是叶子名、
  size ≤ 8 MiB、sha256 64 hex、会话归属、`files.write`）→ 二进制块（kind=4，`offset` 必须连续、
  属本连接）→ `image-upload-finish`（核对 SHA-256 → 交内核换**图片形态**凭证）。
- **零膨胀**：交到内核手上的是字节流（`AsyncIterable<Uint8Array>`），不是 base64 字符串。
  内核给的回执是 `receiptId` + 图片 `attachmentId` —— 文件凭证当图片塞进消息会丢图。
- **回落是显式的**：宿主不支持流式图片上传时，`image-upload-completed` 回
  `fallback:'inline-base64'`，由客户端决定改成内联 base64 发图。桥不替客户端改协议，
  也不假装成功。
- **下载**：`image-download-open`（会话 + `attachmentId` + `files.read`）→ `image-download-read`
  （`offset` 连续）→ 二进制块下发。
- 能力位 `image-binary-v1`（固定发位）。

**wire 影响**：新增 5 个客户端帧 + 6 个服务端帧；错误码新增 `image-upload-*` / `image-download-*`
一族；二进制帧头 kind=4 与文件（1）、下载（2）、消息增量（3）并存。

**测试**：`tests/ws-image-transfer.spec.ts`（11 例：零膨胀、会话归属不可绕过、scope 门、
SHA-256 校验、offset 连续、跨连接不可接手、显式回落、非法媒体类型/size、下载二进制副本与 offset）。

### 文档 · 客户端接入缺口清单（2026-12-03）

新增 `docs/project/CLIENT-GAP-INVENTORY.md`：把「桥已提供、dsh-Chat 未消费」的帧与能力位
逐条对齐（118 个客户端帧 / 128 个服务端 kind / 54 个能力位），并给接入顺序。

- 真缺口 6 项（桥主动推送、客户端无处理分支：`approval-resolved` / `goal-updated` /
  `turn-outline-updated` / `subscribed` / `file-upload-chunk-accepted` / `file-download-chunk`）；
- 白捡能力位 22 项（帧客户端已在发，只是没做 `hasCapability` 判断）；
- 整组空白 6 组（设备工具 / 插件管理 / 工作区变更 / 图片二进制 / 定时任务 / 语音）；
- 客户端缺的三样基础设施：二进制 WS 帧、`X-DSH-Channel` 头、`dshrb-v1` 子协议。

口径可复算（附录 C 给了命令）；鸿蒙侧无客户端源码，已注明。

## v2.21.0 · 消息流的二进制分帧与压缩阈值下调（2026-12-03）

- **消息增量走二进制（帧类型 3）**：载荷自包含（`sessionId\0kind\0index\0turn\0step\0正文`），
  一条块 = 一条完整的 `chat.message.delta`。只转 `kind==='text'` 的增量；`reasoning` / `tool-call` 不转。
  **文本帧照发**（老客户端的唯一来源），二进制块是并行副本、丢了不影响正确性。
- **实测收益**：一帧 JSON 增量固定开销约 167 B；200 帧回复 JSON 合计 58 400 B、裸字节 12 000 B
  （省 79.5%）。文件的 base64 膨胀只有 1.33× —— 消息流比文件更值得二进制。
- **WS 压缩阈值 1024 → 256**：此前一帧增量只有几百字节，低于阈值 ⇒ 每帧都不压缩；又因
  `noContextTakeover` 拿不到跨帧字典。降到 256 让仍走文本路径的老客户端也受益（单帧 deflate
  约省 1.5–2×），协议与客户端零改动。它替代不了二进制帧（改不掉 JSON 固定开销），两者并存。
- **测试**：`tests/binary-framing.spec.ts`（增量块往返 + 坏帧）、`tests/delta-binary.spec.ts`
  （文本与二进制并行、非增量不转、非文本不转）、`tests/ws-deflate-threshold.spec.ts`（阈值与压缩收益）。

## v2.21.0 · 分信道与二进制分帧（2026-12-03）

**为什么**：移动端协议 v0.12.2 有两处桥缺的传输层能力：
① **分信道**（`X-DSH-Channel: control | conversation`）—— 控制面与会话流挤在一条连接上时，
会话面的长回复会把控制面的审批卡片挤掉；② **二进制分帧**（文件字节零膨胀）——
base64 让每字节膨胀 4/3，大文件传输的带宽与内存都白付三分之一。

**做法**
- **分信道**：升级头 `X-DSH-Channel`，**精确匹配**，缺省/不认识一律 `legacy`（老客户端行为不变）。
  会话面四帧（`message` / `history` / `subscribe` / `unsubscribe`）与控制面请求互斥，
  跨道回错误帧 `wrong-channel`（不关连接）。推送按通道分流：会话流事件只发
  conversation + legacy，交互类与投影快照只发 control + legacy。`hello` 多一个 `channel` 字段。
  能力位 `split-channels-v1`（桥的能力位命名统一带 `-vN` 版本后缀）。
- **二进制分帧**：64 字节帧头（`DSHB` 魔数 + 版本 + kind + flags + 序号 + 偏移 + 16 字节 id），
  文件字节走二进制 WS 帧，base64 文本帧**仍并存**。两条路径共用同一份传输状态、同一个
  `uploadId`/`transferId`、同一份 SHA-256 校验与同一套 offset 连续性判据。
  能力位 `binary-framing-v1`。

**wire 影响**：`hello.channel` 是新增字段（纯增量）；错误码新增 `wrong-channel` 与
`binary/*` 一族；文件传输多了「同一个 uploadId 可以用二进制块喂」的用法，老客户端不受影响。

**刻意没做的**：WebRTC。它的首版无 TURN、无 E2EE、无 ICE restart，信令仍需一条
可信 WS 入口；唯一的真实协议收益就是二进制分片（已单独实现），而省中转这件事
Tailscale 已经零成本覆盖了。相关接入文档也写着「Android/iOS App 待接入」。

**测试**：`tests/mobile-channel.spec.ts`（通道解析 / 请求判据 / 错误帧载荷 / 推送分流）、
`tests/binary-framing.spec.ts`（往返 / 六类坏头 / 序号发号器 / 与文本路径互不干扰）。

## v2.21.0 · 轮次大纲推送、设备工具权限管理面与 Tailscale 地址探测（2026-12-03）

**为什么**：移动端协议（v0.12.2）有三处「协议有、桥没有」但**代价可控**的能力：
① `turn-outline-updated`（轮次大纲）；② 设备工具模块级授权的**桌面端裁决入口**
；③ Tailscale 地址/接口探测
（`/manage/status` 的 `tailscale` 字段）。

**刻意没做的**（并写进报告）：`projection-baseline` 全量基线帧需要新增**常驻流通道**
（内核 `session/control` 流），桥当前只有一次性 RPC，推送架构是「按会话重读整份快照」，
贸然加增量帧会与既有纪律冲突 —— 这是新子系统，不是加一帧。

**做法**
- **轮次大纲**：`turn-outline-updated` 主动推送帧（`{sessionId, outline}`）+ 能力位
  `turn-outline-v1`。沿用桥既有的推送纪律（整份快照、80ms 去抖、按连接去重签名），
  **不**引入增量语义。宿主没加载 `session-turn-outline` 单元时**不下发** ——
  键不存在不等于「没有轮次」，让客户端把空数组当成「清空正文」是更糟的失败。
- **设备工具权限管理面**：`POST /manage/devices/{deviceId}/permissions`（回环管理面）。
  手机端只能*请求*授权，裁决权必须在桌面端 —— 缺这个端点，用户在电脑上没法收回授权。
  语义：body 只接受 `{permissions:{模块:布尔}}` 一个键、未知模块 400、
  设备不存在 404、补丁语义（未列出的模块保持原值）、改动即时生效（取消在途调用 +
  给手机推权限同步帧）、落一条 `device.tool-permissions` 审计（不落令牌）。
- **Tailscale 探测**：`src/host/tailscale-addresses.ts` + `/manage/status` 的 `tailscale`
  字段（`{addresses, interfaces, urls}`）。判据（IPv4 的 100.64/10、
  IPv6 的 `fd7a:115c:a1e0:` 段、只认 Tailscale 接口、按监听地址生成 `ws://` URL）。
  **只报告事实**：接口地址存在 ≠ 已登录 tailnet ≠ 手机能连。

**文档**：插件更新的两层结果与「断线核实」纪律写进 `API.md`（客户端义务，不是桥的义务：
断线后重查 `plugin-catalog`、保留「结果待核实」状态、**不要自动重发更新**）。

**测试**：`tests/tailscale-addresses.spec.ts`（5）、`tests/device-tool-permissions.spec.ts`（5）、
`tests/ws-queues.spec.ts` 新增轮次大纲用例。

## v2.21.0 · 设备工具 / 工作区变更投影 / 工具结果图片（2026-12-03）

**为什么**：协议面（v0.12.2）有 3 组能力桥还没有：
① 手机设备工具（29 个能力 + 租约制注册 + 写操作断线降级）；② 工作区变更投影（按轮次取
改动摘要与行级差异）；③ 工具结果里的图片（子调用产出的图此前在实时路径上直接丢失）。
本次按 AGENTS.md §1.1 落成**帧 + 能力位**，REST 一行未增。issue `IKZX7G`。

**做法**
- `src/host/device-tool-validation.ts`：29 个设备工具的入参/出参严格键集
  校验（含 health.daily-summary v2 的 13 项指标、calendar 的 31 天上界与 UTC 偏移、
  marker 的成对经纬度、photos.select 的单图 base64 往返），并给出写入类工具清单 `WRITES`。
- `src/host/device-tools.ts`：设备工具 broker —— 租约制注册（每次登记换新的
  `connectionLeaseId`，旧租约的回包按 `stale_lease` 拒）、`capabilityRevision` 单调、
  权限补丁只收布尔且授权须模块同时 enabled+available、invoke 的完整错误链
  （`invalid_request` / `device_not_bound` / `connector_not_ready` / `device_offline` /
  `tool_disabled` / `tool_unsupported` / `busy` / `cancelled` / `device_disconnected`）。
  **写入类工具**在手机于结果回来前断开时降级为 `outcome_unknown` —— 写可能已落地，
  不得换新 operationId 盲目重试。
- `src/host/ws-device-tools.ts`：设备侧四帧（register/status/result/cancelled）转 broker；
  每条连接 attach 一个句柄，断开即清理该连接的租约。
- `src/host/phone-tools.ts`：25 个 `phone_*` 工具（发现 / 通用 / 读取 / 写入 / 地图 / 音乐），
  身份取 `sessionId`+`toolCallId`+`deviceId`；结果塑形出地图卡片（`whaleness-map://`）与
  音乐卡片（`#dsh-music-card=`）。`src/host/phone-photo-store.ts` 是 `photos.select` 的
  兜底存图（内核附件服务缺席时落到会话 cwd 的交接子目录）。
- `src/host/ws-workspace-changes.ts`：`workspace-changes-summary` / `workspace-changes-diff`
  两帧代理内核可选服务 `workspaceChanges`；摘要**不返回 cwd 与快照 ID**（协议明示），
  `files` 保留原始数组下标供 diff 定位；缺服务回 `workspace-changes-unavailable`。
- `src/host/tool-images.ts`：从 `tool/result` 与子调用派发事件里取持久附件引用；
  配套在 `src/host/chat/access.ts` 补了 `tool/ptc-dispatch` / `tool/code-dispatch` 的
  规范化分支 —— 这两个事件类型此前落进默认分支被并成 `chat.session.event`，
  子调用结果在实时路径上根本到不了手机。

**wire 影响**：新增 6 个客户端帧（`workspace-changes-summary` / `workspace-changes-diff` /
`device-tools-register` / `device-tools-status` / `device-tool-result` /
`device-tool-cancelled`）、7 个服务端帧（同名二条 + `device-tools-registered` /
`device-tools-status` / `device-tool-invoke` / `device-tool-cancel` /
`device-tools-permissions`）、3 个能力位（`workspace-changes-v1` /
`tool-result-images-v1` / `device-tools-v1`）。REST 路由零新增。

**有意差异**：桥不做多网关路由，因此设备工具的 `deviceId`
由调用方显式给（缺失报 `invalid_request`）；`timeZone` 不做来源兜底；不注入手机连接器的
系统提示词。

**测试**：`tests/device-tool-validation.spec.ts`（20）、`tests/device-tools-broker.spec.ts`（20）、
`tests/workspace-changes-frame.spec.ts`（8）、`tests/phone-tools.spec.ts`（18）、
`tests/tool-images.spec.ts`（29）；`tests/capabilities.spec.ts` 补三条能力位依据。

## v2.21.0 · 任务模型、排队编辑与插件管理补齐（2026-12-03）

**为什么**：上一条落成了「设备工具 / 工作区变更 / 工具结果图片」，这一条补齐
剩下的四处差异：① 排队消息只能改纯文本，网关支持 `textParts`（引用块）；② 定时任务只有
会话维度，没有**宿主级任务模型**（分页、状态机、编辑 CAS）；③ 插件管理缺取消安装、
开关包/条目、设置写入、版本豁免，也没有**更新进度**与**两层结果**；④ 手机侧工具的
`deviceId` 只能显式给，而网关靠**消息来源绑定**隐式确定。issue `IL00L0`。

**做法**
- `src/host/chat/message-text.ts`：按协议实现文本分段。`textParts`（1–100 个 `text`/`quote`）
  与 `text` 互斥；`quote` 以 `> ` 前缀落成 Markdown 段落，空行分隔；反向解析保留代码围栏。
- `src/host/ws-queues.ts`：`queue-update` 的 itemId 改以 `itemId` 为准（`inboxId`/`requestId` 仍作别名）；
  edit 正文走 `serializeMessageText`，`text` 与 `textParts` 都为空即拒。
- `src/host/ws-schedule.ts`：`schedule-list` 支持**宿主级分页**（`active`/`limit`/`offset`，
  回 `{items, shown, total, limit, offset}`，与 `sessionId` 互斥）；`schedule-delete-inactive`
  改为必须带 `confirm:true`（全局清理不该无提示就发生）。
- `src/host/phone-request-sources.ts`：**消息来源绑定**。手机发的消息在会话上留一条
  「这条会话来自哪台设备」的记录（按会话聚合，刻意不用全局 Symbol —— 宿主进程可能装多份桥，
  全局槽会跨插件互相看见对方的来源）。`src/host/phone-tools.ts` 里 `deviceId` 变成**可选覆盖项**：
  缺省取本会话的来源设备；同一会话有多个来源时**不猜**（回 `request_source_ambiguous`）。
- `src/host/ws-plugin-settings.ts`：`plugin-settings-mutate` 帧走桥**既有**的命名空间写入路径
  （不另写一份校验）；`expectedRevision` 是必填的非负安全整数（CAS，缺省即拒）。
- `src/host/ws-kernel-frames.ts` + `src/host/bridge/kernel-allowlist.ts`：插件管理补齐 6 帧
  （`plugin-install-cancel` / `plugin-bundle-set-enabled` / `plugin-entry-set-enabled` /
  `plugin-settings-mutate` / `plugin-version-exemptions` / `plugin-version-exemption-set`）；
  `plugin-inspect`/`plugin-install`/`plugin-update` 的应答 kind 改用另名 kind
  （`plugin-inspection`/`plugin-install-result`/`plugin-update-result`）；`plugin-update` 的
  `requestId` 透传给内核 `updateBundle` 的 `options.requestId`，**内核只在带这个 requestId 时
  才 emit 更新进度**。进度帧 `plugin-update-state` 只发给发起这次更新的那条连接
  （归属表在 ws 层，跨连接不广播）。

**wire 影响**：新增 6 个客户端帧（`plugin-install-cancel` / `plugin-bundle-set-enabled` /
`plugin-entry-set-enabled` / `plugin-settings-mutate` / `plugin-version-exemptions` /
`plugin-version-exemption-set`）、同名 6 个服务端帧 + `plugin-update-state` +
`plugin-inspection`/`plugin-install-result`/`plugin-update-result` 三个另名 kind；
新增 4 个能力位（`schedule-management-v2` / `plugin-management-v1` / `plugin-updates-v1` /
`speech-input-v1`）。REST 路由零新增。

**测试**：`tests/ws-plugin-settings.spec.ts`（9：越权 scope 拒、CAS 必填、布尔入参严格、
系统错误不回显绝对路径、ApiError 的 code+details 保留）、`tests/plugin-management-frames.spec.ts`
（11：三个另名 kind、requestId 透传、非布尔 `enabled` 拒、六个新帧的端点映射、进度只发发起方）。

## v2.20.0 · 助手消息里的图片 + 会话/模型清单短缓存（2026-12-01）

**为什么**：两件事都源自手机端的实地反馈。① 用户在会话里贴本地路径的图片时，手机端只看到
空框 —— 内核把助手正文里的图片留成 `[Image: source: /abs/x.png]` 文本，而手机端只认
`{type: 'image', attachment: {attachmentId}}` 块；内核 0.2.2 起 `readAttachment` 不再校验
「这个会话引用过这张图」，校验在桥的 `resolveImageRef`（扫内核会话记录），所以桥合成的 ref
必然 404。② `sessions` 帧每次整份下发（1292 个会话、14 字段、隧道上 300 KB 上下），抽屉连点
或宿主预热会把同样的字节重发；切模型一次要连取三四次 `models`。

**做法**
- `src/host/chat/assistant-images.ts`：把助手 `assistant/message` 文本块里的
  `[Image: source: …]` / `![](…)` 换成图片块，字节按 `path:mtimeMs:size` 登记在桥侧索引
  （`attachmentId = sha256:<hex>`，16 MiB 上限、256 条上限、按会话归属）；`readAttachment`
  先查索引，命中直接回，未命中走内核原路（用户上传附件不受影响）。
- `src/host/chat/session-cache.ts`：`sessions` 3 秒、`models` 10 秒短 TTL 缓存，键含排序后的
  `rootIds`；建会话/改名/分叉/归档/置顶/切模型显式失效。鉴权路径（`requireSession` 内部）
  不吃缓存，只有 `sessions` 帧与宿主预热传 `cached: true`。
- `listSessions` 的 `workspaces.find` 改 `Map` 索引（O(会话×工作区) → O(会话)）。

**wire 影响**：无新增帧、无新增字段。`history` 里的图片块沿用内核本来就给用户消息用的形状；
`sessions`/`models` 的返回值不变，只是可能短时陈旧（≤3s / ≤10s）。

**测试**：`tests/assistant-images.spec.ts` 5 个用例（占位换块与会话隔离、Markdown 语法、
非图片保持原文、坏路径、非助手消息）；全量 `npx vitest run` 101 文件 / 1233 用例通过，
`pnpm run docs:check` 通过。

## v2.19.0 · 文件写/回收站/工作区管理/子会话历史补齐 WS 帧 + `hello.frames`（2026-11-28）

**为什么**：`/roots*` 的写面、`/trash*`、`PATCH/DELETE /chat/workspaces/{id}` 与
`GET …/subagents/{id}/messages` 此前只有 REST，客户端要维护两套通道；同时 `hello` 只给能力位，
客户端只能拿「REST 面有没有这个能力」反推「这个帧能不能发」。这次把四条能力补成帧（能力位
`file-write-v1` / `file-trash-v1` / `workspace-manage-v1` / `subagent-history-v1`），并给 `hello`
加帧级可用性清单。**REST 一行未改、未删**（仍可回落）。

**wire 形状（客户端帧 → 服务端 kind）**

| 客户端帧 | 载荷 | 应答 kind / data | scope |
| --- | --- | --- | --- |
| `file-write` | `rootId?`,`path`,`content`(标准 base64),`expectedSha256?`,`createParents?` | `file-written {rootId,path,size,sha256}` | `files.write` |
| `file-rename` | `rootId?`,`from`,`to` | `file-renamed {rootId,from,to}` | `files.write` |
| `file-delete` | `rootId?`,`path` | `file-deleted {rootId,path,trashId}` | `files.delete` |
| `trash-list` | `limit?`（默认 200、上限 500） | `trash-list {entries:[{trashId,rootId,path,kind,deletedAt,size}]}` | `files.read` |
| `trash-restore` | `trashId`,`overwrite?` | `trash-restored {rootId,path}` | `files.delete` |
| `workspace-update` | `workspaceId`,`name` | `workspace-updated {workspace}` | `chat.write` |
| `workspace-delete` | `workspaceId` | `workspace-deleted {workspaceId}` | `chat.write` |
| `subagent-history` | `leadSessionId`,`subagentId`,`beforeSeq?`,`maxMessages?` | `subagent-history {leadSessionId,subagentId,events,hasMore,…}` | `chat.read` |

全部复用 REST 背后的同一套服务：`FileService.writeContent/moveEntry/trashEntry/listTrash/restoreTrash`、
`chat.renameWorkspace/deleteWorkspace/subagentHistory`；路径仍过 `resolveAuthorizedPath` 与授权根
realpath 校验，越权/不存在沿用既有码（`PATH_OUTSIDE_ROOTS` / `ROOT_NOT_FOUND` / `ROOT_FORBIDDEN` /
`TRASH_NOT_FOUND` / `SUBAGENT_NOT_FOUND`）。写类帧只收根内相对路径；`file-write` 的体积上限与
REST `maxUploadBytes` **同源**（默认 20 MiB），超限 `PAYLOAD_TOO_LARGE`，`expectedSha256` 不符新增
state 组码 `SHA256_MISMATCH`（412，`retryable:false`）。

**`hello.frames`**：本连接实际能处理的客户端帧 `type`，去重 + 字典序。纯增量字段，老客户端忽略、
老桥不发；`kernel-call` / `kernel-call-cancel` 只在 `dshrb-v1` 已协商且内核服务可用时出现。

**`file-list` 路径语义修正**：此前任何非空 `path` 都被当宿主绝对路径 `resolvePath`，`rootId` 只在
`path===''` 时生效，于是「`rootId` + 子目录相对路径」会静默逃出授权根。现在以「`rootId` + 根内相对
`path`」为主（不带 `rootId` 的相对路径落首个授权根），绝对路径仍兼容但必须命中授权根。

**改动**

| 文件 | 改了什么 |
| --- | --- |
| `src/host/ws-protocol.ts` | 8 个客户端帧 + 8 个 kind；`CLIENT_FRAME_TYPES` / `availableClientFrames()`；`HelloData.frames?` |
| `src/host/ws-files.ts` | 5 个新帧 + `file-list` 的 `resolveListTarget`（相对路径为主）；`FilesDomainService` / `maxWriteBytes` |
| `src/host/ws-sessions.ts` / `ws-team.ts` | `workspace-update`/`workspace-delete`；`subagent-history` |
| `src/host/ws-handler.ts` / `src/index.ts` | `maxUploadBytes` 透传成 `maxWriteBytes`；`hello.frames` 按连接算 |
| `src/host/file-service.ts` | `contentSha256()`（64 KiB 分块） |
| `src/host/error-codes.ts` | state 组 `SHA256_MISMATCH` |
| `tests/ws-file-frames.spec.ts` / `mobile-frame-contract.spec.ts` / `capabilities.spec.ts` | 31 + 2 个新用例 + 能力位证据 |
| `docs/project/{API,CAPABILITY-CLIENT-MATRIX,INTERFACES,STRUCTURE,SECURITY}.md`、`docs/api/asyncapi.yaml`、`kotlin-sdk` | 契约与锚点同步；SECURITY.md 新增四类帧的授权边界断言与回归钉子 |

**兼容性**：只加帧、只加 kind、只加可选字段。老客户端不认识新 kind 直接忽略；老桥没有 `frames`
时客户端回退能力位。REST 行为逐字节不变（新增帧不经过 REST 路由）。

**验收**：`pnpm check` 四道门通过；回归锚见 `tests/ws-file-frames.spec.ts` 与
`tests/mobile-frame-contract.spec.ts`。

## v2.19.0 · 定时任务帧补齐 scope 校验（2026-11-28）

**为什么**：`ScheduleHandler.handle()` 之前只有一句 `void principal`，十种 `schedule-*` 帧完全不校验
scope —— 与同仓 `ws-jobs.ts` / `ws-files.ts` 的 `FORBIDDEN_SCOPE` 检查、以及 `API.md` 早已写下的
「定时任务需 `chat.*` scope」不一致。结果是只拿 `files.*` 的设备也能读目录、建/改/删/执行定时任务。

**授权映射（逐帧，进入任何业务分支之前）**

| 帧 | scope |
| --- | --- |
| `schedule-catalog` / `schedule-list` / `schedule-history` / `schedule-view` | `chat.read` |
| `schedule-create` / `schedule-edit` / `schedule-update` / `schedule-delete` / `schedule-run` / `schedule-delete-inactive` | `chat.write` |

缺 scope 回 `error` 帧：`{code:'FORBIDDEN_SCOPE', message:'<frame.type> needs chat.read|chat.write scope.',
statusCode:403, requestType:frame.type, requestId?}`。**授权先于** `sessionId`/`id`/`expected` 参数校验
与 `schedule/unavailable`，单 scope 设备拿不到参数或服务可用性的差异信号。

**改动**

| 文件 | 改了什么 |
| --- | --- |
| `src/host/ws-schedule.ts` | 新增 `SCHEDULE_READ_TYPES` / `SCHEDULE_WRITE_TYPES`；`handle()` 入口按帧查 scope，缺则回 `FORBIDDEN_SCOPE`（带 `requestId` 回显）后直接返回 |
| `tests/mobile-ws.spec.ts` | 设备 helper 默认给 `chat.read`+`chat.write`；新增单读/单写/仅 `files.*` 三组拒绝矩阵与「拒绝不触达内核」断言 |
| `tests/ws-schedule-passthrough.spec.ts` | 单元用例的管理员 principal 补 `chat.read`+`chat.write`，既有透传路径不回归 |
| `docs/project/API.md` | 定时任务两段逐帧 scope 与 `FORBIDDEN_SCOPE` 优先级、message 形状 |
| `docs/project/SECURITY.md` | 新增「定时任务帧的授权边界」可证伪断言与测试认领 |

**兼容性**：只收紧、不放宽。默认 5 项设备权限本就含 `chat.read`+`chat.write`（老设备不受影响）；
自定义成「只有 `chat.read`」或「只有 `files.*`」的设备，写面/全部定时任务帧会开始收到
`FORBIDDEN_SCOPE` —— 客户端应据 `hello` 的 scopes 在发帧前禁用入口，或提示重新配对补权限。

**验收**：`pnpm check` 四道门通过（typecheck / vitest / docs:check / tsdown 构建）；回归锚见
`docs/project/SECURITY.md` 的「定时任务帧的授权边界」。

## v2.19.0 · 会话置顶：`session-pin` / `session-unpin` 与 `workspaces.pinnedSessionIds`（2026-11-28）

**为什么**：内核 `workspaceRegistry` 已有注册表级置顶集合（`pinnedSessionIds`，最近置顶在前），
`workspace/follow` 的 baseline 也带着它，但桥的 `workspaces` 帧与客户端帧都没有暴露 —— 手机端
看不到置顶、也没法置顶。这次把读面与写面一起补上，全部走 `/ws/mobile`（REST 只减不增）。

**wire 形状**

- `workspaces` 应答：`data` = `{ workspaces, pinnedSessionIds: string[] }`（无置顶为 `[]`）。
  来源优先 `workspace/follow` 首帧 baseline（真实内核把它标为 required），baseline 没有该字段时
  回退注册表 getter（老内核/测试替身缺席时也回 `[]`）。
- 新帧 `session-pin` / `session-unpin`：请求 `{ sessionId }`；成功应答
  `session-pinned` / `session-unpinned`，`data` = `{ sessionId, pinnedSessionIds }`。
  内核调用分别为 `workspace/pinSession` / `workspace/unpinSession`（参数 `{request:{sessionId}}`，
  结果 `{pinnedSessionIds}`）。
- 授权：调用内核前先过 `requireSession`（会话必须在本设备/principal 可见集合内）；越权 id 回
  `SESSION_NOT_FOUND`，不触达内核。重复置顶/取消由内核集合语义保证幂等。

**改动**

| 文件 | 改了什么 |
| --- | --- |
| `src/host/bridge/host-reads.ts` | 新增 `readPinnedSessionIds`（与 `readArchivedSessionIds` 同构：非数组/缺席 → `[]`） |
| `src/host/bridge/kernel-contracts.ts` | `WorkspaceControllerLike` 增加 `pinSession`/`unpinSession`；`WorkspaceRegistryLike` 增加可选 `pinnedSessionIds` |
| `src/host/bridge/kernel-local.ts` | 本地传输表增加 `workspace/pinSession`、`workspace/unpinSession` 两个描述符 |
| `src/host/bridge/kernel-views.ts` | `listWorkspace` 的 baseline 类型与返回值增加 `pinnedSessionIds`（baseline 优先、注册表兜底） |
| `src/host/chat-contracts.ts` / `src/host/dsh-0.2-bridge.ts` | `workspace.list` 结果增加 `pinnedSessionIds`；新增 `workspace.pinSession` / `unpinSession` 桥接 |
| `src/host/chat/sessions.ts` | 新增 `listWorkspaceState`（一次 `workspace.list` 同时给列表与置顶集合）、`pinSession`、`unpinSession`（均先 `requireSession`） |
| `src/host/ws-basic.ts` | `workspaces` 应答带 `pinnedSessionIds` |
| `src/host/ws-sessions.ts` | 新增 `session-pin` / `session-unpin` 处理与 `session-pinned` / `session-unpinned` 应答 |
| `src/host/ws-protocol.ts` / `src/host/capabilities.ts` | 帧词表 + `SessionPinFrame`/`SessionUnpinFrame`；能力位 `session-pin-v1` |
| `docs/api/asyncapi.yaml` / `docs/project/API.md` | 四个帧名进 enum、请求/应答形状与授权/幂等说明 |
| `tests/*` | 内核读取兜底、adapter 授权、WS 正常/幂等/越权、能力位依据 |

**兼容性**：老内核没有置顶 getter/端点时，`workspaces` 仍可用且 `pinnedSessionIds` 为 `[]`；
写请求走正常 error 帧。新客户端用 `session-pin-v1` 探测写面，不需要比较版本号。

**验收**：`pnpm check` 四道门通过（typecheck / vitest / docs:check / tsdown 构建），回归锚见
`docs/project/SECURITY.md` 的「会话置顶的授权边界」。

## v2.18.1 · dsh-Go 面板排布与按钮、空根不再拦路（2026-11-28，AtomGit issue #5 #6 #7 #8）

**为什么有这一版**：v2.18.0 发出去之后，手机上暴露了三件事，外加一条只有真机上才撞得到的阻塞：

1. 接入面板一屏几乎全是二维码，上下堆叠、位置还在按钮前面，看着像每次都要重下一遍客户端。
2. 从「全部功能」入口点「开启并取码」只弹「先打开一个对话」——App 执行 `command` 效果时要求 scope 带 `sessionId`，而那个入口没有；App 里开着对话也不跳、不新建。
3. 会话里发 `/remote` 直接失败：`还没有授权根目录`；而内置根只在启动那一刻登记一次，当时没有工作区就再也补不上。

**本版内容**

- 面板二维码挪到最底部、两张并排（`row` + `columns:'equal'`，根节点 `v: 2`）、`aspect: 1`，窄屏约为改前一半；文案改成「第一次装客户端」。
- 面板「开启并取码」在非会话入口**直接执行**：后台调 `openRemoteForCommand('all', 'dsh-go-panel')`，2 秒内完成就把配对码与地址写进视图（`data.pairingCode` / `data.pairingUrls`，无需刷新），超时就回「完成后配对码会自己出现」。会话入口仍走 `command` 效果。
- `/remote` 空根不再拦路：`rootIdsOrThrow` → async `rootIdsFor`，为空先现场补登记一次工作区根再读，仍为空也照常开监听发码，回执追加 `NO_ROOT_HINT`；`RemoteCommandResult.rootCount` 让三条入口共用这一判断。

**兼容性**：已有根目录的机器行为不变；老 App 不认 `v: 2` 时退回 v1 排版（宽屏仍一行两张）；`AccessSource` 增加 `openRemote` 属新字段，宿主侧已同步注入。

**验收**：`pnpm check` 四道门通过（typecheck / 99 个测试文件 1182 个用例 / docs:check / tsdown 构建）；回归锚见各段。

## v2.18.1 · 没有授权根目录时 `/remote` 不再拦路（AtomGit issue #8，2026-11-28）

**起因**：在会话里发 `/remote` 直接失败：`远程访问变更失败：还没有授权根目录：先在「根目录」里加一个（WebUI 或 App），否则配对码批不了任何路径。`

**根因**（两层）

1. `rootIdsOrThrow()` 把「库里一条根都没有」当成硬错误，连监听都不开 —— 可空根配对只是手机看不到文件，不该把「拿码」这条路一起堵死。
2. 内置根只在插件启动时登记一次，而且读的是 `ctx.workspaceRegistry`；cordis 的注入属性只在 apply 期间可读。启动那一刻还没有工作区（或首个工作区路径当时不存在），那次登记静默什么都不做，之后进程不重启就再也补不上。

**改动**

| 文件 | 改了什么 |
| --- | --- |
| `src/index.ts` | apply 期间抄一份工作区路径快照（`workspaceRootCandidates`），`registerBuiltinWorkspaceRoot(ctx, database, candidates?)` 支持按快照逐条重试；注入 `RouterOptions.ensureWorkspaceRoot` |
| `src/host/router.ts` | `RouterOptions` 增加可选 `ensureWorkspaceRoot()`（不注入就退化成原行为） |
| `src/host/remote-command.ts` | `rootIdsOrThrow` → async `rootIdsFor`：已有根直接用；为空先补登记一次再读；仍为空也照常发码。`RemoteCommandResult` 增加 `rootCount`，`formatRemoteReply` 在 `rootCount === 0` 时追加 `NO_ROOT_HINT` |

**兼容性**：已有根目录的机器行为不变；空根时行为从「报错」变成「照发码 + 一句提醒」。`/remote`、`open_remote_access` 工具、dsh-Go 面板「开启并取码」共用同一条实现，一起生效。

**回归**：`tests/remote-command.spec.ts`（补登记成功 / 补不出来照发码并提醒 / 已有根不重复登记 / 空根照开）。

## v2.18.1 · dsh-Go 面板「开启并取码」在非会话入口直接执行（AtomGit issue #7，2026-11-28）

**起因**：#6 的退化方案（复制 `/remote all` 让用户自己粘）能用，但不满足「点了就好」。

**根因**：`/dsh-go/v1/invoke` 之前被当成「没有身份判据」，核对桥接源码后推翻 —— native 路由过的是
`Connection` 守卫（与 `/api` 同一套 Host/Origin 栅栏 + cookie），能加载面板的客户端本来就能发命令。

**改动**

| 文件 | 改了什么 |
| --- | --- |
| `src/host/dsh-go-panel.ts` | 面板唯一的写操作：非会话入口直接 `openRemote('all')`，配对码与地址按 `data.pairingCode` / `data.pairingUrls` 绑定显示；慢活儿在 2 秒预算内先回「正在开」，开完推数据上屏 |
| `src/host/remote-command.ts` | `openRemoteForCommand(options, scope, via?)`，`via` 进 `listener.enable` / `remote.pairing` 两处审计 |
| `src/host/router.ts` / `src/index.ts` | 透传 `via`，面板注入 `openRemote: scope => router.openRemoteForCommand(scope, 'dsh-go-panel')` |
| 文案 | 删 #6 的「复制 /remote all」三句，加配对码一节与成功/失败/进行中三种回执 |

**兼容性**：面板视图只有一种形态（按钮不再随 scope 变文案）；`command` 效果仍在对话内入口保留。
破坏性写（关远程、撤设备、改权限）仍然只留 WebUI 与 `/remote off`。

**回归**：`tests/dsh-go-panel.spec.ts`（47 例，含无会话直接执行、失败回读、超预算先回话、码走绑定）、
`tests/remote-command.spec.ts` › `via 参数进审计`。

## v2.18.1 · dsh-Go 面板「开启并取码」在非会话入口退化成复制命令（AtomGit issue #6，2026-11-28）

**为什么改**：从 dsh-Go 的「全部功能」入口打开接入面板，点「开启并取码」只弹一句「先打开一个对话」；
即使 App 里已经开着对话也不跳转、不新建 —— App 执行 `command` 效果时要求 scope 里带 `sessionId`，
而「全部功能」入口的 scope 没有。我们改不了 App，于是让按钮在那种入口下退化成能用的动作。

- 面板动作按 scope 分支：带 `sessionId` → 仍回 `{type:'command', name:'remote', args:'all'}`；
  不带 → 回 `{type:'copy'}`（`/remote all`）+ `{type:'toast'}`，用户粘到任意对话里发送。
- 视图同步：非会话入口下按钮文案改「复制 /remote all」、图标换 `copy`，并在按钮上方加一行说明
  「App 只会在当前对话里执行 /remote，不会替你开会话」。
- 仍然**不在面板里写状态**（不调 `remote.enable()` / `createPairing()`）：`/dsh-go/v1/invoke`
  没有回环判据，那等于让任意能连到内核端口的客户端开端口，见 `docs/project/SECURITY.md`。

**兼容性**：`accessView(locale)` 的第二参默认 `true`，老调用方与老 App 行为不变；
`session.tab` 入口打开时一切照旧。

## v2.18.1 · dsh-Go 面板二维码挪到底部、并排小尺寸（AtomGit issue #5，2026-11-28）

**为什么改**：手机「接入」面板里两张下载二维码是上下堆叠、各占满宽，一屏几乎全是码；
位置还在动作按钮之前，看着像每次开面板都催人重下一遍客户端。

- 二维码块移到面板**最后**（「开启并取码」「复制接入信息」之后）。
- 两张图放进同一个 `row`，`style: {columns:'equal', gap:'S', align:'center'}`；根节点声明
  `v: 2` —— v1 的 `row` 对 `image` 按 160dp 最小宽算列数，320dp 的窄屏会算成 1 列又堆回上下两张。
- 每张仍是 `aspect: 1`（正方形），宽度由两列平分，实际尺寸约为改前的一半；`caption` 从整串下载页
  地址改成短标签（`GitHub` / `Gitee`），窄屏不再折行。
- 文案改成「第一次装客户端」+「已经有客户端就不用管下面的码；没有才扫」。

**兼容性**：老 App 不认 `v`，退回 v1 排版（宽屏仍是一行两张，窄屏可能堆叠）；`asset:` 与清单
`dshGo.assets` 要求不变。

**回归锚**：`tests/dsh-go-panel.spec.ts` › `二维码在面板最底部、两张并排（v2 row + columns equal）`、
› `二维码是 asset: 引用，指向清单 assets 目录里真实存在的文件`。

## v2.18.0 · Windows 双栈与 cloudflared 三平台、地址范围（`/tunnel` + 设置面板）、不开 WebUI 开远程（2026-11-28，AtomGit issue #1 #2 #3 #4）

**为什么有这一版**：一天之内用户报了四件事，根子都在「这台机器上能不能连上、码从哪拿」：

1. **Windows 上的两个死路**（#1）：接入面板看不到那三条公网 IPv6；`/tunnel` 永远报
   「下载 cloudflared 失败」。前者是默认绑 `0.0.0.0` 在 Windows 上只有 IPv4（`allowsAddress`
   还把 IPv6 主动滤掉），后者是归档名只按 linux 拼、再看仓库里那份 `~/.dsh/cloudflared-bin/` 不认。
2. **地址范围**（#2）：`/tunnel` 只回「隧道 + 全部本机地址」，在家被迫走公网隧道，
   cloudflared 装不上时连一份家用码都拿不到。
3. **面板与码**（#3）：设置面板没有范围选择，「新建配对码」只给一串码不显示地址，
   配对码是 16 进制（手机上要在大写字母和数字之间来回认），还堆着一批纯展示内容。
4. **不开 WebUI 开远程**（#4）：装了 dsh-Go 也只能看读数，开远程还得回电脑点面板；
   客户端下载二维码只在 WebUI 里，手机上找不到「从哪装」。

**本版内容**（明细见下方 `## v2.18.0 ·` 各段，一并生效）：

- Windows：默认监听改为平台感知（`win32 → ::` 双栈、其余 `0.0.0.0`），启动时把库里存量的
  `0.0.0.0` 就地迁成 `::`；回环仍固定 `127.0.0.1`（Windows 的 `::1` 与它不同栈）。
- cloudflared：三平台归档名（`windows-amd64.exe` / `darwin-*.tgz`）、tgz 解包、`.exe` 落盘，
  下载前先认三处本地副本（数据目录 → DSH 生态 `cloudflared-bin/` → `PATH`）。
- 地址范围：`/tunnel [lan|wan|tun|all]`、设置面板四段选择器、`/manage/pairings` 与
  `config/text` 的 `scope`；`lan`/`wan` 都不启动 cloudflared。
- 配对码：10 位纯数字 `12345-67890`（10^10），码下面直接列出这批地址。
- `/remote [lan|wan|all|off]` + `open_remote_access` 工具；dsh-Go 面板放两张下载二维码与
  「开启并取码」（只回 `command` 效果，面板自己不写状态），清单新增 `dshGo.assets`。

**兼容性**：默认范围仍是 `all`（2.17.x 行为）；老的十六进制配对码在有效期内照旧能兑换；
`/tunnel`、`/manage/*` 的旧调用方式不变；dsh-Go 面板的 `assets`/`enable` 都是可选能力。
**唯一的行为变更**是 Windows 上默认从「只听 IPv4」变成「双栈」——那是 #1 要修的东西。

**验收**：`pnpm check` 四道门通过（typecheck / 99 测试文件 1169 用例 / docs:check / build）；
新增回归 `tests/remote-command.spec.ts`、`tests/cloudflared.spec.ts`（archSuffix 三平台、
tgz 解包、三处复用）、`tests/listener-config.spec.ts`（平台感知默认与回环）、
`tests/config-text.spec.ts`（`filterCandidatesByScope` / `candidateUrlsFor`）、
`tests/tunnel-create-config.spec.ts`（范围出码与不启隧道）、`tests/dsh-go-panel.spec.ts`（二维码与 command 效果）。

## v2.18.0 · 不开 WebUI 也能开远程访问并取配对码、dsh-Go 面板放下载二维码（AtomGit issue #4，2026-11-28）

**起因**：远程访问与配对码此前只有两个入口 —— 本机 WebUI 的「远程访问」卡，或手机 App 连上之后。
装了 dsh-Go 的用户在手机上翻到「接入」面板，只能看见读数，要开远程还得回电脑上点。另一件事：
客户端下载二维码只在 WebUI 的「App 下载」卡里，手机上没有「从哪装」的实物入口。

**改动**：

| 面 | 之前 | 现在 |
| --- | --- | --- |
| 宿主命令 | 只有 `/tunnel` | 新增 `/remote [lan\|wan\|all\|off]`：开远程访问（必要时）+ 签发配对码；回执第一行 `<urls>#<code>`，第二行范围/监听/有效期 + 客户端下载入口 |
| 工具 | 只有 `open_tunnel_config` | 新增 `open_remote_access`（`{action?: enable\|disable, scope?}`），给「只会说话」的 IM 窗口 |
| dsh-Go 面板 | 只读，唯一动作是复制接入信息 | 多一个「开启并取码」按钮：只回 `command` 效果让 App 在当前对话执行 `/remote`，**面板自己不写状态**；清单新增 `dshGo.assets`，面板里放两张 `asset:` 客户端下载二维码；`placement` 增加 `session.tab`（`command` 效果需要当前对话） |
| 桌面面板 | 无变化 | 无变化（WebUI 那条路照旧） |

**为什么不把 enable 直接放进面板**：`/dsh-go/v1/invoke` 只校验注册令牌与参数形状，没有回环判据，
App 侧身份是「内核客户端」，与设备表无映射。面板里直接调 `remote.enable()` 等于给任意 dsh-Go
客户端一个绕过管理面鉴权的开机按钮；改用 `command` 效果把动作交回用户自己的会话，等价于手打命令。
「客户端没有二维码」的答案是**面板**：聊天回执只能放文字，`image` 组件的 `asset:` 正好读仓库里的
`assets/app-qr-chat-*.png`（与 WebUI「App 下载」卡同一份文件）。

**能力边界**：`/remote` 只接受 `lan` / `wan` / `all`（`tun` 明确指路 `/tunnel`），**不启动 cloudflared**
（家用访问不该依赖它能否下载，见 issue #1），不读文件；没有授权根目录时报错且不动监听。

**兼容性**：新增命令/工具都是加法，老客户端不受影响；面板的 `assets` 与 `enable` 都是可选能力 ——
App 不认识时二维码不出现、按钮无反应，读数照常。新增 `assets` 字段要求宿主把 `dshGo.assets` 目录
随包发布（`package.json` 的 `files` 已含 `assets/**`）。

**回归锚**：`tests/remote-command.spec.ts`（16 例：默认 all、lan/wan 归一、off、tun 拒绝、无根目录、审计、
工具 schema、下载入口与 `app-qr.ts` 一致）、`tests/dsh-go-panel.spec.ts`（二维码是 `asset:` 且文件存在、
`enable` 只回一条 `command` 效果）。

## v2.18.0 · 设置面板按 lan/wan/tun/all 出码、配对码显示地址并改纯数字（AtomGit issue #3，2026-11-28）

**起因**：`/tunnel` 有了地址范围参数（issue #2），设置面板却没有；「新建配对码」只给一串码，
手机上要输的「地址 + 码」得自己去别处找，两处口径还可能对不上（面板按 3090 拼、实际监听
换过端口）。另外面板里堆了一批只读说明与整张「回收站」卡，用户反馈是纯展示、没有用。

**改动**：

| 面 | 之前 | 现在 |
| --- | --- | --- |
| 远程访问卡的地址范围 | 无 | 四段选择器（局域网 / 外网+虚拟网 / 隧道+IPv6 / 全部，默认全部），同时作用于「启用并创建配对」「新建配对码」「生成连接短码」 |
| `POST /manage/pairings` | 只回 `{code, expiresAt}` | 多回 `scope` 与 `urls`（按范围裁好的地址表，带**实际监听端口**） |
| 启用远程访问的 operation | 只带 `pairingCode` | 多带 `pairingUrls`，面板在码下面直接列出可复制地址 |
| `POST /manage/config/text` | 只认 `includeTunnel` | 认 `scope`；`lan`/`wan` 时**即使 `includeTunnel: true` 也不拉起隧道** |
| 配对码 | 10 位十六进制 `A1B2C-D3E4F`（2^40） | 10 位纯数字 `48291-30675`（10^10），见 SECURITY.md 的熵推导 |
| 纯展示内容 | 回收站整卡、远程卡状态 pill 与「已配置/实际」两行、httpWarning、tunnelHint、tunnelSecurityWarning、configTextScopeNote、grantNotice、pluginTrashHint | 删除；「实际监听 ≠ 已配置」时才提示一行 |

**兼容性**：不传 `scope` 一律等于 `all`，与 2.18.0 行为一致；`normalizePairingCode` 只剥
非字母数字再大写，所以**老十六进制码照旧能兑换**（已签出的码在其 10 分钟窗口内仍有效）。
回收站相关服务端端点（`/api/v1/trash*`、`/manage/trash*`）一个没删，只是桌面设置面板不再
提供入口 —— 手机 App 与独立文件页仍在用。

**回归锚**：`tests/database-auth.spec.ts`、`tests/config-text.spec.ts`（`candidateUrlsFor`）、
`tests/tunnel-create-config.spec.ts`（`/manage/pairings` 与 `config/text` 的范围）、
`tests/http-api.spec.ts`（operation 的 `pairingUrls`）。

## v2.18.0 · `/tunnel` 地址范围参数 lan / wan / tun / all（AtomGit issue #2，2026-11-28）

**起因**：`/tunnel` 只回一份「隧道 + 全部本机地址」的码。在家里发一次，手机偏要走公网隧道；
在 Windows 上 cloudflared 装不起来（issue #1）时，连一份家用码都拿不到。

**改动**（命令与工具同一个参数，缺省 `all`，行为与 2.17.x 一致）：

| 参数 | 候选地址 | 启隧道 | 审计 action |
| --- | --- | --- | --- |
| `lan` | 局域网（含 IPv6 ULA / `.local`） | 否 | `cloudflare.pairing` |
| `wan` | 公网 IPv4 + 虚拟网 + 所有 IPv6 | 否 | `cloudflare.pairing` |
| `tun` | 隧道（第一）+ 所有 IPv6 | 是 | `cloudflare.create`（meta 带 `scope`） |
| `all` | 隧道 + 全部本机地址 | 是 | `cloudflare.create` |

- `src/host/config-text.ts`：新增 `CandidateScope` / `CANDIDATE_SCOPES` / `DEFAULT_CANDIDATE_SCOPE` /
  `CANDIDATE_SCOPE_LABEL` / `parseCandidateScope()` / `filterCandidatesByScope()`。认隧道按
  **归一化后的 baseUrl** 比，不按 `kind`（`trycloudflare.com` 是域名 → `UNKNOWN`，见
  `PITFALLS.md` §隧道候选不能靠 kind 认）。
- `src/host/im-command.ts`：命令接受一个位置参数（大小写/空白不敏感，动词仍拒），用法说明
  改为 `用法：/tunnel [lan|wan|tun|all]（默认 all）`；回执第二行标 `本范围：<label>；`（`all` 时不标）；
  工具 `open_tunnel_config` 的 schema 增加 `scope` 枚举（非法值抛给模型，不静默退回 `all`）。
- `src/host/routes/cloudflare.ts`：`openTunnelForCommand(options, scope)` 按范围裁剪；`lan`/`wan`
  **不要求、也不启动 cloudflared**；范围筛完为空抛可读错误（「按「局域网」筛完没有可用地址…」），
  不再回一行只有配对码的残码。
- **顺带修掉一个既有缺陷**：IM 这条路的候选表此前没传实际端口，用户改过监听端口后码里的地址
  全是死的；现在与 `buildConfigText()` 一样用 `remote.status().port`（见 `PITFALLS.md`
  §tunnel 候选表必须带实际端口）。

**兼容性**：不带参数 = 2.17.x；`all` 的候选顺序不变（隧道第一），只认第一条的老客户端
行为不变；新增的 `tunnelStage*` 词表未动（与 issue #1 无关）。

**回归**：`tests/config-text.spec.ts`（`filterCandidatesByScope` 8 例）、
`tests/im-tunnel-command.spec.ts`（命令与工具的参数面）、
`tests/tunnel-create-config.spec.ts`（宿主入口：不启隧道 / 隧道复用 / 空表报错 / 非法范围）。

## v2.18.0 · Windows 双栈监听与 cloudflared 三平台下载（AtomGit issue #1，2026-11-28）

**起因**：Windows 11 上接入面板只列 IPv4（机器其实有 3 个公网 IPv6）；`/tunnel` 永远
502 `TUNNEL_DOWNLOAD_FAILED`（"Failed to download or unpack cloudflared"）。

**根因**：① 默认监听 `0.0.0.0`，而 Windows 的 `0.0.0.0` 是**纯 IPv4** socket（没有
Linux 的自动双栈语义），`allowsAddress` 按监听地址族过滤候选，于是 IPv6 永远不出现；
② `archSuffix()` 遇到非 linux 直接抛错，`ensureCloudflared()` 又只认
`<dataDir>/cloudflared` —— Windows 上已有的 `~/.dsh/cloudflared-bin/2026.9.3-win32-x64.exe`
用不上，下载也起不来。

**改动**：

- `src/host/listener-config.ts`：新增 `defaultRemoteHost()`（`win32` → `::`）、
  `resolveListenerHost()`（把历史存下的 / 显式传的 `0.0.0.0` 在 Windows 上迁移成 `::`）、
  `listenOptionsFor()`（绑 `::` 时显式 `ipv6Only: false`）。
- `src/host/server.ts` / `src/index.ts`：默认值与 `readStoredHost` 改用上面三个函数；
  升级后旧 `listener_host = 0.0.0.0` 自动写回 `::`。
- `src/host/listener-config.ts`：`loopbackFor()` 在 Windows 上**固定**返回 `127.0.0.1`
  （即使配置的是 IPv6）。Windows 的 `::1` 是独立的一套栈，只绑它会让
  `http://127.0.0.1:PORT` 全断——而本机消费者（面板复制出的地址、`curl`、测试）全走
  IPv4 回环。远程关闭时仍只监听回环，安全面不变。
- `src/host/cloudflared.ts`：`archSuffix()` 补 `win32`（`windows-amd64.exe` /
  `windows-386.exe`）与 `darwin`（`darwin-amd64.tgz` / `darwin-arm64.tgz`）；
  `ensureCloudflared()` 先查 `<dataDir>` → DSH 生态 `cloudflared-bin/` → `PATH`，都没有
  才下载；darwin `.tgz` 用系统 `tar` 解包（新增 `writeFromTgz`）；Windows 可执行文件名
  带 `.exe`。
- 面板新增进度键 `tunnelStageUnpackTgz`。

**兼容性**：无 REST/帧变更。Windows 上 `0.0.0.0` 的语义从「只 IPv4」变为「双栈」，
这正是 issue 要的行为；Linux / macOS 的默认值不变。deb 兜底仍只在 Linux 上启用。

## v2.17.5 · 帧上限失败体验、后台任务三帧、待处理提问 `questions` 帧与内核超时归一（2026-11-27）

**同版四项**：`/ws/mobile` 入站帧超限改为「先 error 帧、再 close 1009」；后台任务新增
`job-list` / `job-output` / `job-kill` 三帧与 `chat.job.updated` / `chat.job.finished` 推送；
待处理提问列表新增只读 `questions` 帧（3.0.0 弃用 REST 的替代）；内核 `rpc/timeout`
归一为可重试 `TIMEOUT/504`，`sessions.list` / `sessions.history` 单次 RPC 上限放宽到 20 s。

**验证**：`pnpm check`（typecheck → test → docs:check → build）全绿；`npm test` 98 文件
**1114** 用例全绿；两端协议词表 client 91 / server 94 / 去重 129。

**发布**：npm + Gitee/AtomGit tag/Release 一并发布。

### 内核 RPC 超时归一为可重试 TIMEOUT、会话列表/历史上限放宽（2026-11-27）

**起因**：真机反复出现「加载历史失败：The host did not answer sessions.list within 10000ms.」。
根因是 `rpc.ts` 的统一 10 s 上限在慢盘/长回合/上百会话时被打穿，而 `unwrapDsh()`
把 `rpc/timeout` 映射成 400 `DSH_RPC_TIMEOUT` —— 不在错误码表里，客户端拿不到
`retryable`，只能刷红条，不会自动重试。

**改动**：

- `src/host/chat-contracts.ts`：`unwrapDsh()` 先把 `rpc/timeout` 归一成 `504 TIMEOUT`
  （upstream 组，`retryable: true`），其余未知码维持原映射。
- `src/host/dsh-0.2-bridge.ts`：`sessions.list` / `sessions.history` 的单次 RPC 上限
  从 10 s 放宽到 20 s（会话多、事件多的真实负载）。

**兼容性**：错误码从 `DSH_RPC_TIMEOUT`（400，不可重试）变为 `TIMEOUT`（504，可重试）；
客户端 `RequestException.retryable` 会为 true。没有新增帧/能力位。

### 帧超限失败体验：先 `FRAME_TOO_LARGE` error 帧，再 close `1009`（2026-11-27）

**起因**：`/ws/mobile` 的入站单帧超过 `hello.maxFrameBytes` 时，`ws` 直接 `close(1009)`，
客户端只看到一个裸 1009——分不清「帧太大」和别的 1009，也不知道生效上限；发图/大附件只能
盲试，失败后只能整条重连。

**行为（加性，旧客户端零破坏）**：

- `/ws/mobile`（主端口 + 隧道端口）：入站超限时先发
  `{kind:'error', data:{code:'FRAME_TOO_LARGE', message, retryable:true, details:{limitBytes}}}`
  再 `close(1009, 'FRAME_TOO_LARGE limitBytes=…')`。error 帧在 `close` 被调用的当下注入
  （`ws` 的 `'error'` 事件到达时已 `CLOSING`，send 会被丢弃；因此包住 `webSocket.close`）。
- 只拦「入站超限」这一条路径（用 `ws` 的 `_closeFrameReceived` 区分对端主动 close）；
  对端自己 `close(1009)` 不被改写、不补帧。
- `/api/v1/events`（广播 WS，帧形 `{id,type,time,data}`，没有 `kind:'error'`）：只带同样的
  close reason，不注入 error 帧。
- `FRAME_TOO_LARGE` 登记进 `src/host/error-codes.ts` 的第六组 `transport`（`retryable: true`）；
  API.md 分组表、AsyncAPI 描述与 `hello.maxFrameBytes` 说明同步。
- 默认上限仍是 1 MiB（`maxPayloadBytes` 可配，未调大）：语音 `audioLimit` 由它推导，
  调大同时会放大每连接内存与 DoS 面。

**测试**：`tests/websocket-liveness.spec.ts` + `mobile-ws` + `mobile-frame-contract` +
`websocket-security` 共 4 文件 153 例绿；临时集成脚本实测压缩/未压缩/隧道三条入口均为
「hello → error 帧 → 1009 reason」，对端主动 close 不被改写；`tsc`、`docs:check` 绿。

### 后台任务新增 `job-list` / `job-output` / `job-kill` 帧与状态推送（2026-11-27）

**起因**：客户端把「后台任务卡/列表」记为缺能力——桥只有三条 REST jobs 端点，
`/ws/mobile` 没有任何帧，客户端拿不到任务清单，也收不到「跑完了/失败了」的提醒。
后台任务是 `COMPATIBILITY.md` 里登记过的「没有帧等价物」例外；这次补上帧，
并把状态变化接进已有 `event` 推送。

**协议（加性，旧客户端零破坏）**：

- 客户端帧 `job-list`：`{type:'job-list', sessionId, requestId?}`；回
  `{kind:'job-list', data:{sessionId, jobs}}`，`jobs` 与 REST `GET …/jobs` 同形。
- 客户端帧 `job-output`：`{type:'job-output', sessionId, jobId, cursor?, requestId?}`；
  `cursor` 是非负安全整数（省略=从最旧保留字节开始），回
  `{kind:'job-output', data:{jobId, output, nextCursor, truncated}}`——`output`/`nextCursor`/
  `truncated` 分别对应 REST 的 `text`/`next`/`lossy`。
- 客户端帧 `job-kill`：`{type:'job-kill', sessionId, jobId, requestId?}`；回
  `{kind:'job-kill', data:{jobId, killed}}`——`killed:true` 只表示终止请求已受理
  （REST `requested`），`false` 表示已终态（REST `already-finished`）。
- 授权：`job-list`/`job-output` 要 `chat.read`，`job-kill` 要 `chat.write`；三者都先过
  `chat.isSessionAuthorized`（root grant + 会话可见），不可见回 `SESSION_NOT_FOUND`。
  缺参 `MISSING_PARAMS`；`cursor` 非法 `BAD_REQUEST`；任务不存在 `NOT_FOUND`；
  上游 `JOB_*` 失败 `UPSTREAM_UNAVAILABLE`；未注入 `jobController` 时三条都回 `NOT_FOUND`。
- 状态推送**不新增 kind**：`subscribe` 某会话后，桥用 `JobWatchers` 消费内核
  `jobController.list` 的后续帧，变化发 `event` 帧 `chat.job.updated` /
  `chat.job.finished`，载荷 `{sessionId, jobId, status, progress?, finishedAt?}`；
  只推给已订阅且授权通过的连接，无回放（重连后先 `job-list` 拉基线）。
- 词表两侧各 +3（客户端 / 服务端），AsyncAPI `MobileClientFrame.type` 与
  `MobileServerFrame.kind` 同步；`tsc` 联合类型 + `mobile-frame-contract.spec.ts` 双向对账。

**实现**：

- 新增 `src/host/ws-jobs.ts`：`JobsHandler`（三帧，复用 `JobAdapter` 的 list/follow/kill）
  与 `JobWatchers`（按连接引用计数，按 `sessionId` 起内核 list watcher；首帧建基线，
  后续按 `status`/`progress`/`finishedAt` 变化 emit，终态发 `finished`）。
- `src/host/job-adapter.ts` 新增 `watch()`（只给 WS 推送用）；REST 的 list/follow/kill
  行为不变，仍只读首帧/读到终态。
- `src/host/ws-handler.ts`：`attachHostServices({settings, files, jobs?})` 接收 adapter；
  acceptSocket 建 `JobsHandler`，`routeFrame` 在 schedule 后分派；`subscribe` 调
  `JobWatchers.retain`，`unsubscribe`/断连调 `releaseAll`。
- `src/index.ts`：把 `JobAdapter` 提成变量，同时传给 `ApiRouter` 与
  `remote.attachMobileHostServices({settings, files, jobs})`；未改 `server.ts`。

**测试**：新增 `tests/mobile-jobs-frame.spec.ts` 8 例（正常清单、输出游标、kill 成功、
`already-finished`、kill `job/not-found`、缺参 `MISSING_PARAMS`、`chat.write` 越权、订阅后收到
`chat.job.updated`/`chat.job.finished` 推送）；`npx vitest run tests/mobile-jobs-frame.spec.ts
tests/mobile-frame-contract.spec.ts tests/frame-fixtures.spec.ts` → 3 文件 36 用例全绿；
`npx tsc --noEmit` 绿；`npm run docs:check` 四段绿。全量 `pnpm test` 留给合并方。

### 待处理提问清单新增 `questions` 帧（2026-11-27）

**起因**：dsh-Chat 断线重连后靠 REST `GET /chat/sessions/{id}/questions` 补齐内核 `continued`
那半提问——WS 的待处理重放只覆盖桥前台接管的部分。那条 REST 在 3.0.0 的弃用表里，而
`ROADMAP.md` 的 PROTO-001 要求「dsh-Chat 确认不再调用」才能删；补一条只读帧，客户端就能把
这次补齐整个搬到 WS 上。

**协议（加性，旧客户端零破坏）**：

- 客户端帧 `questions`：`{type:'questions', sessionId, requestId?}`；缺 `sessionId` 回
  `error MISSING_PARAMS`。
- 服务端 `kind:'questions'`：`{sessionId, items}`，`items` 与 REST 同形（`UserQuestionView[]`，
  含本桥前台接管 + 内核 `continued`）；应答帧照常回显 `data.requestId`。**不新增主动推送**：
  挂起项变化仍走 `event` 帧（`chat.userQuestions/*`）。
- 词表两侧各 +1（客户端 / 服务端），asyncapi `MobileClientFrame.type` 与
  `MobileServerFrame.kind` 同步；`tsc` 联合类型 + `mobile-frame-contract.spec.ts` 双向对账。

**实现**：`ws-hitl.ts` 新增 `handleQuestions()`，复用适配层 `chat.listUserQuestions()` —— 与 REST
同一个方法，只换传输面，不复制语义，也不改任何挂起状态。

**测试**：`tests/mobile-ws.spec.ts` +2（清单应答含 requestId 回显；缺参结构化错误）；
`vitest run` 96 文件 **1104** 用例全绿；`tsc --noEmit`、`docs:check` 绿（`build` 见发布记录）。

## v2.17.4 · IPv6 支持、设备名同步与 App 下载二维码收口（2026-11-25，issue #IKXRAD）

**同版另外两项**：`ac9bfc9` 让候选地址、配置文本与监听过滤支持 IPv6（具体 IPv6 literal / `::`，URL 自动加方括号）；`fb2f877` 在 token 重连时读取 `X-DSH-Device-Name`，调用 `database.renameDevice()` 同步设备展示名，已配对设备重连一次即可改名，无需重新配对。

**起因**：用户要求「取消 DSH 伴侣（dsh-companion）的二维码」—— 设置页「App 下载」卡与 README
下载表里此前并排列着 dsh-companion 与 dsh-Chat 两套二维码，现只保留 dsh-Chat 的两张。

**改法**（纯界面与文档，协议与运行时零变化）：

- `scripts/generate-app-qr.mjs` 的 `TARGETS` 去掉 dsh-companion 两条（`github` / `gitee`），
  只剩 dsh-Chat × GitHub / Gitee；`src/client/app-qr.ts` 重新生成（2 个 data URL），
  `AppQrCode.client` 的联合类型随之收窄为 `'dsh-Chat'`。
- 删除资产 `assets/app-qr-github.svg|png` 与 `assets/app-qr-gitee.svg|png`（四份）。
- `tests/app-qr.spec.ts` 的条目与地址断言改为两条 dsh-Chat（**反解校验仍用独立解码器
  `jsqr`**：编码是 `qrcode`，解码是 `jsqr`，两个实现互证）。
- `tests/i18n.spec.ts`：文案断言从「两个客户端都出现」改为「只出现 dsh-Chat，且不出现
  dsh-companion」。
- i18n 中英 `appDownloadClientsHint` 改成只提 dsh-Chat；`app-download.tsx` 头注释同步。
- README.md / README.en.md：卡片表与下载表只留 dsh-Chat 行；dsh-companion 的仓库链接与
  项目介绍**保留**（只是不再给它的下载二维码，链接直接可开）。
- `assets/screenshots/panel-app-download.png` 由 `scripts/generate-screenshots.ts` 重新生成
  （卡里现在只有两张码）。
- 同步 `docs/project/STRUCTURE.md`（app-qr.ts / app-download.tsx 两行描述）与
  `docs/project/INTERFACES.md`（`AppQrCode` 的 `client` 取值）。

**验证**：`tsc --noEmit` 绿；`vitest run` 96 文件 1098 用例全绿；`docs:check` 四段全绿；
`playwright test` 9/9 通过（含「App 下载卡片展开时二维码都渲染出来了」，按
`APP_QR_CODES.length` 动态断言）；`tsdown` 构建绿。

**发布**：随 v2.17.4 一起发布（npm + Gitee/AtomGit tag/Release）。

## v2.17.3 · 协议建议清单落地：行为语义/契约夹具/幂等查询（2026-11-24，issue #IKXGYR #IKXGYS #IKXGYT #IKXGYU #IKXGYV #IKXGYW #IKXGYX）

**起因**：按协议边界做的一轮实现复核，列出 13 条待收紧项。
本次落地其中 P0 四条 + P1 四条（P2 方向性事项只记录，见 §五）。

**行为变化（都是可省略/可忽略的加性字段，旧客户端零破坏）**：

1. **入站 wire JSON 拒绝重复键**（`#IKXGYR`）：`/ws/mobile` 的 `decodeFrame` 与 REST
   所有 JSON 请求体都先过 `wire-json.ts` 的 `parseWireJson` —— 同一对象内重复字段
   （含转义后同名）整帧拒收（WS 回 `INVALID_FRAME`，REST 回 400 `JSON_INVALID`），
   不把 parser 原始错误漏给用户。重复键在 `JSON.parse` 里是静默后者覆盖，属于
   「配置看似生效实际被覆盖」类安全面缺口。
2. **error 帧可选 `retryable`/`details`**（`#IKXGYS`）：发送漏斗统一按
   `src/host/error-codes.ts` 的五组表（usage/auth/state/upstream/internal）注入；
   未知码不写字段（客户端按 `false` 处理）。`details` 当前只被 `RATE_LIMITED` 用
   （`retryAfterMs`），契约同时声明了它的通用形状。
3. **`docs/project/PROTOCOL-BEHAVIOR.md`**（`#IKXGYT`）：把此前只散落在代码注释里的
   行为语义成文 —— 帧顺序承诺、背压与 `connection-resync-required` 的客户端义务、
   history/subscribe 基线关系、超时口径表、`close(code, reason)` 分类与重连策略
   （含「永不从裸 close code 推导重试决策」铁律）。挂进 `docs/project/README.md` 导航。
4. **golden frame fixtures**（`#IKXGYU`）：`tests/fixtures/frames/` 存 14 个静态样例 +
   6 个活体样例（`UPDATE_FRAME_FIXTURES=1` 重新生成），`tests/frame-fixtures.spec.ts`
   做词表双向机检 + 活体深度比对 + 覆盖线；三端（Kotlin/Flutter/ArkTS）今后可拿同一批
   样例对拍，不必各写各的。
5. **`history-compact-v1`**（`#IKXGYV`）：`history` 帧可选 `compact: true` 请求有界摘要
   （`HISTORY_COMPACT_KEEP_CHARS = 512`，超长字符串压成「首 512 + `…[truncated]…` +
   尾 512」），响应带 `compact: true` 标明「别当全文缓存」；纯服务端投影，
   `beforeSeq` 翻页照旧。
6. **`file-upload-status` 幂等结果查询**（`#IKXGYW`）：分片上传丢失
   `file-upload-finish` 响应（断线）后不再只能整文件重传 —— 新帧按 `uploadId` 查
   `uploading`（仅本连接）/`completed`/`cancelled`。已结束结果保留 2 分钟
   （`UPLOAD_RESULT_TTL_MS`）且按**设备**归属，重连后仍可见；未知/过期回
   `file-upload-not-found`（沿用既有码）。
7. **hello 宣告 `maxFrameBytes`**（`#IKXGYX`）：`hello` 帧总是带服务端**生效**上限
   （值来自既有可配的 `maxPayloadBytes`，issue #10 语义不变）；客户端不再硬编码
   1 MiB，收到更小上限就该缩帧，超限仍是 `close 1009`。

**为什么不照搬**：E2EE（Noise）、传输爬梯、跨机会话迁移、控制/数据面分离 ——
桥是单用户自托管定位，这些是账号体系与公网中继场景需要，
报告 §五写明理由。

**测试**：新增/扩展 5 个 spec（wire-json、bff-rest、mobile-ws、
mobile-frame-contract、frame-fixtures、capabilities），全量 `vitest run` 96 文件
1098 用例全绿；`docs:check` 双向锚点一致。

## v2.17.3 · 契约文档订正：配对码位数与 `history` 帧字段（2026-11-23，issue #32）

**起因**：为评估「基于本桥做微信小程序客户端」逐条核对了帧契约，发现文档与实现有 8 处不一致。
其中 3 处会让**照文档实现的客户端行为错误**（不是措辞问题）：

1. `history` 帧的 `maxBytes` **从未被服务端读取**（`src/host/ws-basic.ts` 只转发 `beforeSeq`
   与 `maxMessages`），而文档写「默认 4 MiB」—— 实际字节闸是服务端固定值
   `src/host/history-budget.ts` 的 `HISTORY_BYTE_BUDGET`（**2 MiB**）。
2. `history` 帧的 `view:'conversation'` 同样从未被读取，文档却把它列为关键字段。
3. 响应字段 `nextBeforeSeq` **在 `src/` 下零命中** —— history 响应实际只带
   `{sessionId, events, hasMore, projections?, queue?}`。

另有 9 处说配对码是「8 位」或「6-hex」—— 实际是 `randomBytes(5)` 生成的
**10 位 hex、中间一个连字符**（`A1B2C-D3E4F`），这个形状自 v1.0.0 起从未变过。
还有 `docs/project/API.md` 把**设备令牌**的特征（「256-bit，Base64URL 载荷」）写到了配对码头上。

**改法**：**只改注释与文档措辞，运行时行为零变化** ——
- `src/host/ws-protocol.ts`、`config-text.ts`、`routes/cloudflare.ts`、`im-command.ts` 的
  配对码位数注释改对；`src/host/bridge/kernel-allowlist.ts` 的白名单条数 14 → 24；
- `API.md` / `INTERFACES.md` 的 `history` 帧改成
  「只认 `beforeSeq`/`maxMessages`，字节上限服务端固定 2 MiB，响应不带 `nextBeforeSeq`」；
- `API.md` 把配对码与设备令牌拆成两句；`PITFALLS.md`、`INTERFACES.md` 的位数同步；
- 新增回归用例（`tests/database-auth.spec.ts`）钉住配对码形状与
  `normalizePairingCode` 的去连字符 + 转大写语义。

**为什么现在做**：这批漂移是**照文档实现客户端就会踩**的坑。姊妹客户端
`dsh-companion` / `dsh-Chat` 里 `maxBytes`/`nextBeforeSeq` 零命中，没踩到；
但新客户端（微信小程序）会从文档起手。

## v2.17.2 · 广播通道不再被压缩泄漏：背压保护恢复（2026-11-23，issue #31）

**症状**（CI，run 45089115624 / 45089115673）：v2.17.0 之后 CI 连红两轮，
`core (ubuntu-latest)`、`core (windows-latest)`、`profile-install` 三个 job 的
`pnpm test` 全部停在同一条断言：

```
tests/websocket-broadcast-backpressure.spec.ts:188
AssertionError: 灌了 27 轮仍未触发背压关闭 —— 高水位 64 KiB 可能没被越过:
  expected 1 to be +0 // Object.is equality
```

失败用例本身自 v2.16.1 起**一行未改**（`git log v2.16.1..HEAD -- tests/websocket-broadcast-backpressure.spec.ts`
为空）⇒ 破坏点在服务端。

**根因**：issue #29 给 `WebSocketServer` 加了 `perMessageDeflate`，而当时
`/ws/mobile` 与 `/api/v1/events` **共用同一个 `WebSocketServer` 实例** ——
`ws` 的 `perMessageDeflate` 是**实例级**选项，没法按 pathname 区分 ⇒ 压缩**泄漏**
到了广播通道。

泄漏的代价不是「多压了一点」，而是**背压保护整个失效**：这条通道的慢客户端判据是
`socket.bufferedAmount > highWaterMarkBytes`（连续两拍越线才 `close(1013, 'Backpressure')`）。
而 `ws` 的 `bufferedAmount = _writableState.length + _sender._bufferedBytes`，
后者统计的是**压缩前的原始字节**且在压缩完成瞬间被减掉 ⇒ 读数在「8 MiB 原始」与
「≈8 KB 线上」之间跳变。实测（真实桥 + 50 ms 采样）：

| 客户端协商 | `bufferedAmount` 读数 |
| --- | --- |
| `permessage-deflate`（`ws` 客户端默认） | `8388753 → 0` 反复跳变 ⇒ 永远凑不齐两拍 |
| 不协商 | 稳定 `8388761` ⇒ 立刻触发关闭 |

本地回环上压缩只要 ~50 ms 完成，drain 恰好抓到那一瞬的 8 MiB 读数当第一拍，
250 ms 后复查时压缩早完成、读数归 0 ⇒ 第二拍永远不成立；CI runner 上更慢，
连第一拍都抓不到 ⇒ 27 轮灌完 `overHighWater` 一直是 0 ⇒ 连接不关 ⇒ 断言拿到 1。

**改法**：**两条 WS 通道各用一个 `WebSocketServer` 实例**（`src/host/server.ts`）：
- `mobileWebSockets`：`/ws/mobile`，**开** `perMessageDeflate`（保住 issue #29 的隧道收益）；
- `eventWebSockets`：`/api/v1/events`，**不开**压缩 —— 恢复 issue #29 之前的行为，
  让 `bufferedAmount` 回到「未压缩字节」语义，背压判据重新有效。

隧道专用监听（`src/host/tunnel-listener.ts`）本来就是独立实例、只放行 `/ws/mobile`，
本轮**不动**。

**验证**：
- `tests/websocket-broadcast-backpressure.spec.ts` 新增一例钉住协商结果
  （广播通道 `socket.extensions` 不含 `permessage-deflate`）—— 该用例在改动前**红**、
  改动后**绿**（已用 `git checkout` 回退验证过）；
- 原有那条「持续灌帧直到背压关闭」用例转绿；
- `tests/mobile-ws.spec.ts` 的两条压缩用例（`/ws/mobile`）仍绿；
- `pnpm check` 四道门全绿（typecheck / test 95 文件 1075 用例 / docs:check / build）。

**口径更正**：v2.17.0 那条写的「`/ws/mobile` 与隧道专用入口的 `WebSocketServer` 都开
`perMessageDeflate`」不准确 —— 当时实际是**一个**实例同时服务两条通道，
压缩因此泄漏到了 `/api/v1/events`。本条改成「两条通道各一个实例」。

## v2.17.1 · `/tunnel` 明确每次签发新配对码（2026-11-23，issue #30）

- `/tunnel` 两条路径（新建隧道 / 复用现有隧道）本来就各自 `createPairing`，这次补上行为契约：
  回复里写明「每次 `/tunnel` 都重新签发」，并加命令级用例守住「连发两次码不同、地址相同」——
  用户在 IM 里翻到旧消息照抄旧码时能一眼看出该用哪一行。

## v2.17.0 · 隧道模式不再「加载历史超时」：WS 开 permessage-deflate（2026-11-23，issue #29）

**症状**（真机，dsh-Chat 1.0.28 / 桥 2.16.0）：隧道模式下打开会话报
`加载历史失败：请求 history 超时`，点会话列表后会话页要等很久；同一会话在局域网里秒开。

**根因**：不是协议错，是**首屏单帧太大 + 隧道链路慢**。`history` 首屏是 `maxMessages: 200`，
一个正常长度的会话序列化后实测 **602 KB**（REST 同源端点 717,890 B）；过 Cloudflare quick
tunnel 单帧传输约 **4.5 s**（WS 帧到达 6.46 s），手机在移动网络/链路抖动时还要再慢几倍，
客户端 30 s 的通用上限被顶穿。同一份 JSON `deflateRaw` 后 **140,062 B（比值 0.195）**。

**改法**：
- `/ws/mobile` 与隧道专用入口的 `WebSocketServer` 都开 `perMessageDeflate`
  （`WS_PERMESSAGE_DEFLATE`：`threshold: 1024`、双端 `noContextTakeover`）。只在客户端提出时
  协商（RFC 7692），不支持压缩的老客户端行为逐字不变；`ws` 服务端默认不开，这是新加的。
- 客户端（dsh-Chat）配套：隧道链路的 `history` 等待上限放到 90 s（局域网/直连仍 30 s），
  首屏页 200 → 80 条（翻页仍 200 条）。见 westanke/dsh-Chat#2。

**验证**：`tests/mobile-ws.spec.ts` 新增两例钉住协商（提出压缩 → `socket.extensions`
含 `permessage-deflate`；显式关掉 → 不协商。注意 `ws` 客户端默认就提出压缩，测「不压」必须
显式 `perMessageDeflate: false`）。真机收益要桥装新版才吃得到。

## v2.18.0 · IM 取隧道配置回「地址 + 一次性配对码」（2026-11-22，issue #28）

**症状**（真机）：在微信里让 DSH 执行 `/tunnel`，把回复里的 `DSH1:` 长文本原样贴进 dsh-Chat，
连接报超时（1.0.28）或「配对令牌已失效」（1.0.29）；同一台电脑在 WebUI 里点「生成配对码」
一次就通。

**根因**：`/tunnel` 回的是 400+ 字符的单行 `DSH1:`（含 43 位令牌）。这行文本经 IM 转发/复制
会掉字符，令牌变成库里不存在的一枚（实测取到的那份是 42 位，其 SHA-256 不在库里 38 台设备的
任何 `token_hash` 里；对 1 字符插入/删除/替换暴力重放也无一命中）。JSON 其余字段仍可解析，
所以客户端不报格式错，只拿着坏令牌连 → `TOKEN_INVALID`。

**改法**：
- `/tunnel` 命令与 `open_tunnel_config` 工具改为回**一行短码 `<地址1>,<地址2>,…#<配对码>`**：
  候选地址表与配置文本同源（`composeCandidates`，隧道在前、其后局域网/虚拟网），配对码 8 位、
  10 分钟、单次；工具返回 `{addresses, pairingCode, expiresAt}`（`addresses` 逗号分隔）。
  客户端整行粘一次即可，自己拆成候选表 + 配对码，连哪条由探活择优决定 —— 用户不用手抄 URL，
  在家也不会被迫绕隧道。
- **WebUI 的「生成配置文本」也一并不再出长码**（用户：「长码已弃用，没必要保留」）：
  按钮改名「生成连接短码」，`POST /manage/config/text` 与 `create` 搭车返回的
  `configText` 改为 `{shortCode, displayName, deviceName, endpoints}` —— 即同一行
  `<url1>,<url2>,…#<pairingCode>`；面板不再显示设备 ID（此时设备还没落库）。
- 服务端 `encodeConfigText()` 与 `ConfigTextPayload` **整体删除**（`DSH1:` 只剩客户端侧的
  向下兼容输入）；`tests/config-text.spec.ts` 的 golden 逐字节断言随之退役，换一条
  「模块不再导出编码器」的路标用例。
- 都不再预建设备：配对码兑换的那一刻设备才落库，设备池里不会堆「生成过码但从没连过」的僵尸。

**为什么不是"把 DSH1 发两遍"**：IM 会改字符，重复发不解决；短配对码只有 8 位，且一次性、
有有效期，转发走样时立刻报「配对失败」，而不是拿着坏令牌一直超时。

**回归锚**：`tests/im-tunnel-command.spec.ts` › 回复含 url/配对码且不含 `DSH1:`、
`tests/tunnel-create-config.spec.ts` › `openTunnelForCommand` 回短码且不建设备。
坑位登记见 `PITFALLS.md` §IM 长文本掉字符：连接凭据不能走聊天窗口。

## v2.16.1 · 会话转 idle 不再掐断跟随流：`turn/end` 尾帧不再丢失（2026-11-22，issue #27）

**症状**（dsh-Chat 1.0.27 + 桥 v2.16.0 真机）：回答正文全部上屏，但顶栏永远停在「生成中」，
依赖「轮结束」的通知一条都不弹，`max-tokens` 截断提示不出现；重连后拉历史一切正常 ——
看起来像客户端少解析了一帧。

**根因**：内核收尾是「先 append `turn/end`，再 `setPhase({kind:'idle'})`」，两步在同一个同步栈
里、中间没有 await；`api-session/status(false)` 由后者引出。桥在状态回调里直接 `abort()`，
`for await` 下一拍恢复时 `signal.aborted` 已为真 → `break` → **这一轮最后一帧（正是 `turn/end`）
永久丢失**，且 `detach()` 静默无日志。

**改法**：
- `SessionEventRelay` 新增 `noteRunFinished(sessionId)`：`running === false` 不再直接 `detach`，
  先挂 `SESSION_RELAY_IDLE_GRACE_MS`（1.5s，已 `unref`）宽限计时器；`pendingIdle` 记在
  `Map<string, Timeout>` 里。
- `pump` 送出 `turn/end` 后**当场收敛**（`detach` + return）——正常情况下计时器根本走不到，
  它只兜「尾帧始终不来」（取消、内核异常）的订阅。
- `attach()` / `detach()` 都先 `cancelIdleRelease()`：宽限期内重新 `running === true` 走
  attach 的命中分支，复用同一条订阅（不重建、不丢帧）。


**可观测性**：`detach()` 不再静默 —— 若释放时这一轮还没送出 `turn/end`（`openTurns` 里还留着
该会话），打一条 warn，说明尾帧可能被掐掉。正常收尾不打。

**回归锚**：`tests/dsh-0.2-bridge.spec.ts` › delivers the turn/end that is still in flight when the
run-finish status arrives / keeps the subscription through the idle grace window, then releases it。
坑位登记见 `PITFALLS.md` §idle 即 abort 丢尾帧。

## v2.16.0 · 多路配置码：一个 DSH1 同时带隧道 / LAN / 虚拟网（2026-11-22，issue IKX5K7）

**为什么有这一段**：v2.15.0 之前两类入口各写各的地址 —— `POST /manage/config/text` 只探测本机
网卡，一键开隧道只塞隧道地址（`buildConfigText` 的 `endpoints` 一旦显式给出就不再探测）。
结果「在家能用」和「出门能用」是两份码：在家生成的码出了门连不上，出门前生成的隧道码在家里
又绕远。用户 2026-11-22 提出「一个配置码支持多种链接，优先 LAN，再 P2P，不通再走 Relay，
最后隧道」。

**新增**：

- `src/host/config-text.ts` 新增 `composeCandidates({ port, tunnelUrl, tunnelLabel, explicit })`：
  把「可选隧道 + 本机探测（或调用方显式给的地址）」合成一份候选列表，隧道排第一、地址去重。
- `buildConfigText()` 增加 `attach: { tunnelUrl?, tunnelLabel? }` 参数；三个生成点统一走它 ——
  `/manage/config/text`、`/manage/cloudflare/create`（`configText: true`）、IM `/tunnel` 复用分支。
- `POST /manage/config/text` 新增 body `includeTunnel: true`：没跑就把隧道开起来（复用
  `waitForUrl` 的 12 秒有界等待），把公网地址排进候选第一位。**缺省 false** —— 生成文本是
  只读动作，不许它偷偷拉起公网入口。隧道没启用回 `400 TUNNEL_DISABLED`，12 秒无地址回
  `504 TUNNEL_URL_TIMEOUT`。
- `ensureTunnelUrl(options, requestId, actorLabel)`：只解决「给我一条隧道地址」，文本由调用方拼
  （`/manage/config/text` 要透传 `scopes` / `displayName`）。
- 探测端口口径改为**实际监听端口优先**（原来硬编码回 `3090`）：改过监听端口的机器上，按 3090
  拼出来的 LAN 候选全是死地址，表现是「在家也连不上」。

**顺序为什么是隧道在前**：`dsh-Chat` 的 `decodeDsh1` 只取 `endpoints[0].baseUrl`（老装机量在），
隧道地址在家在外都通，放第一是唯一不回归的顺序；「局域网优先」由客户端探活排序实现 ——
`dsh-companion` 的 `EndpointSelection.rank` 已是「LAN 延迟 ≤ 最快 ×1.5 即优先，其余按延迟」。

**不做**：P2P 打洞（UPnP/NAT-PMP）与 TURN/Relay —— 桥是明文 HTTP/WS，拿不到 WebRTC 的 P2P
通道，Relay 必须有服务器；用户口径是「需要自建服务器就跳过」。今天可用的「直连」是自备公网
可达地址（DDNS + 端口映射 / IPv6）与虚拟网（`100.64/10`，已是 `VIRTUAL_NET`）。理由与边界
写在 issue IKX5K7 与 `API.md` 的「一个码多条路」。

**`open_tunnel_config` 的回执也改了（issue IKX5N7）**：描述里加硬要求「把结果里那一行
`DSH1:` 原样放到回复第一行，不要代码块、不要重新折行，说明最多两句」；`output.render` 的
两块顺序对调 —— 第一块改成配置文本本身，第二块才给地址/设备名与同样的提醒。原因是
2026-11-22 真机反馈：客户端新对话里 `/tunnel` 被当普通消息交给智能体（dsh-Chat#IKX5MV），
模型拿到文本后先写一大段说明，配置码被挤到很后面，用户以为「没回配置码」。

**验证**：`tests/config-text.spec.ts` 新增 `composeCandidates` 7 例（无隧道 / 有隧道 / 去重 /
标签回落 / 归一化 / 缺 label 兜底）；`tests/tunnel-create-config.spec.ts` 改为多路断言并新增
4 例（`includeTunnel` 起隧道、缺省不碰隧道、隧道在跑复用、未启用回 `TUNNEL_DISABLED`）；
`tests/im-tunnel-command.spec.ts` 改两例（render 首块是配置文本、描述含 verbatim / no code
fences 硬要求）；`tsc --noEmit` 与 `vitest run` 全绿。**真机部分验过**：dsh-Chat 新对话与
已有会话各跑一次 `/tunnel`，桥侧 `command/done` 与审计都正常（命令派发在客户端那一层短路，
见 IKX5MV）；`dsh-companion` 在家选 LAN、出门落隧道的实际表现在客户端改完后待跑。

## v2.15.0 · dsh-Go 原生界面：只读「接入」面板 + 状态条（2026-11-22）

**为什么有这一段**：本插件存在的理由是「让别的客户端远程访问这台机器」，而 dsh-Go 里的用户
恰恰是那个「别的客户端」的对照组 —— 人正连着，却不知道这台机器还把口子开给了谁、局域网地址
是什么、隧道有没有在跑。以前只能开电脑进 WebUI 看。这一版用 dsh-Go 的原生插件协议（v1）把
这些画进 App：一个「接入」面板 + 一条常驻状态条。

**新增**：

- `package.json` 增加 `dshGo` 清单（协议 `v: 1`，图标 `server`）：一个 `panels` 条目
  （`access`，`placement: ["features"]`）与一个 `composer.strip` 条目（`remote`，点击打开
  `access`）。清单序列化 ≤ 16 KiB；App 侧官方检查器判「原生界面能显示（状态条 1 · 面板 1）」。
- `src/host/dsh-go-panel.ts`：把已有状态读成面板数据 —— 监听地址/端口、`detectEndpoints()`
  枚举出的接入地址（与「生成配置文本」同一份实现，不会出现「面板说的地址客户端连不上」）、
  Cloudflare 隧道的运行状态与地址、授权根数量、已授权设备清单（名字/平台/型号/最近活跃）。
  视图里所有读数都走 `{$: 'data.*'}` 绑定，值变化只推补丁，不重发整棵树。
- 唯一动作是 `copy`：把面板上看见的同一份信息拼成多行文本放进剪贴板（外加一条 toast）。
- `attachDshGoPanel()` 在 `apply` 尾部用 `ctx.inject(['dshGo'], …)` 注册；宿主没有注入器、
  没装 dsh-Go 桥接、桥接拒绝注册，三种情况都只记一条 `warn` —— `apply` 抛错会拆掉整个 fiber
  （见 PITFALLS「apply 尾部抛错会留下半死桥」）。

**只读是刻意的，不是没做完**：远程访问开关、配对码、撤销设备这些写操作，在 WebUI 里由设备
令牌 + 权限位 + 隧道运行时关门的**管理面鉴权**守着（SECURITY.md）；而 dsh-Go 连接的身份是
「内核客户端」，与本插件那张设备表**没有任何映射**。在面板上放写按钮，等于让任意一个 dsh-Go
客户端绕过管理面鉴权去改本插件的安全状态。要开这个口子，得先有「dsh-Go 连接 → 本插件设备/
权限」的对应关系，那是一个单独的决策。复制信息是无害的：它只是把用户已经看得见的东西放进剪贴板。

**为什么是 10 秒轮询而不是事件**：设备配对/撤销发生在 HTTP 路由里，隧道状态变化在
`CloudflaredTunnelManager` 内部；本插件的 `WorkspaceEventBus` 只承载会话帧，不为这两者广播。
一个只读面板不值得改事件总线：每 10 秒读一次设备表 + 两个 getter，`emit` 前按内容签名去重，
而且桥接在没有订阅者时不会调用 `data` —— 没人看这一屏时一次读库都不发生。

**验证**：`tests/dsh-go-panel.spec.ts` 35 例（视图/数据/状态条/复制文本的协议预算、只读断言、
注册失败不外溢、清单与代码常量一致）；`node sdk/plugin-kit/bin/check.mjs <插件目录>` 判
「原生界面能显示（状态条 1 · 面板 1）」，中英两份视图 JSON 单独过检查器均为「能显示」/「renders」。
**dsh-Go App 真机未联调**，Release notes 按「协议已就绪、真机未验」写。

### kernel-call 白名单放行 `skills/list`（dsh-Chat 斜杠面板技能分组）

`KERNEL_ALLOWLIST` 增一条只读端点 `skills/list`（scope `chat.read`，`sessions: requestSession`
按会话过滤）：客户端要按当前会话组合列技能，走既有 `kernel-call` 帧即可，不新开专用帧、不动
asyncapi 帧表。白名单 23 → 24 条，`tests/kernel-allowlist.spec.ts` 的钉数用例同步。

## v2.14.0 · 队列帧 + 目标 activation（issue IKX1ZM，2026-11-21）

**为什么有这一段**：dsh-Chat 的排队管理（气泡上有「撤回 / 改插话 / 改文本 / 立即发送」）和目标双维
（`phase` + `activation`）一直没有帧可依 —— 客户端只能轮询投影，队列甚至读不到；目标暂停后重进
会话又看不到「已暂停」。issue IKX1ZM 把这两块按「帧是唯一落点」补齐。

**新增帧（5 个 kind，能力位 2 个）**：

- `session-queues`（client→server `{sessionId}`）→ `session-queues`（`{sessionId, queue: QueueEntry[]}`）：
  读会话投影 `inbox` 的 `next-turn`/`next-step` 两个槽位并归一。**不用内核 `session/state`**：
  冷会话那里 `queue` 是 `null`，投影才是稳定来源。
- `queue-update`（`{sessionId, inboxId|requestId, action:'remove'|'steer'|'edit', text?}`）→
  `queue-updated`（`{sessionId, accepted:true, queue}`）：代理内核 `session/updateQueue`
  （`{request:{sessionId,itemId,action}}`），成功后重读并回整份队列；内核错误码原样透传
  （如 `QUEUE_TOO_LATE`/`TURN_ENDED`），老内核回 `unsupported`。
- `goals-get`（`{sessionId}`）→ `goals-get`（`{sessionId, goal: GoalView|null, activation}`）：
  代理内核 `goals/get`。目标投影里**故意不含** activation，这个字段只能走 Remote。
- 推送 `queue-item-updated`（`{sessionId, queue}`）与 `goal-updated`
  （`{sessionId, goal, activation, clearedAt?}`）：整份快照、不带 `requestId`、进
  `REQUEST_ID_ECHO_EXCLUDED_KINDS` 与 `REBUILDABLE_SERVER_KINDS`（反压丢帧照旧可重拉）。
- 能力位：`mobile-queue-v1`、`mobile-goal-activation-v1`（依据是上面这些帧名，见
  `tests/capabilities.spec.ts` 的 `EVIDENCE`）。

**行为要点**：

- 推送按会话去抖 80 ms 后**整份重读**再扇出；每连接按会话记住上次载荷签名，内容没变不重推，
  新连接订阅时自然拿到首屏快照；未订阅的会话不推；逐连接 `isSessionAuthorized` 判定，异常按不可见。
- `goal-clear` 回内核的墓碑 `ref`（revision = 清除前 + 1）与 `clearedAt`；清除后内核事件流还没追上时
  读到的旧快照会被墓碑压成 `goal:null` + `clearedAt`，客户端不会闪回目标。
- `history` 首屏（`beforeSeq` 缺省）额外带 `queue`，翻页不带。

**顺带修复**：`GoalsHandler.mutateGoal` 的越权检查漏了 `await`
（`if (!this.chat.isSessionAuthorized(...))` 对 Promise 取反恒为 false），**goal 写从来没做过会话
授权判定**。已改为 `if (!(await ...))`，并有 `ws-goals` 断言认领。

**验收**：`npx tsc --noEmit` exit 0；`npx vitest run` **93 文件 / 1 021 用例全绿**（新增
`tests/ws-queues.spec.ts` 9 例、`mobile-ws.spec.ts` 队列/目标 9 例）；`docs:check` 三段绿。
**Kotlin SDK**：无改动 —— SDK 目前只封了 `kernel-call` 一族，`goal-*`/`tasks` 本来就不在 SDK 面内
（与 MOB-012 删帧时同一条结论，`grep` 可证），新帧封装等客户端真要消费时再加。
**未做**：真机 dsh-Chat 四步回归（排队气泡带 inboxId / 撤回回填 / 改插话 / 立即发送；目标暂停重进
显示已暂停、恢复继续、清除不闪回；daemon 重启后 disarmed）—— 真机没跑之前不得宣称「已能在手机上用」。

## v2.14.0 · 协议面两级制：帧是唯一落点，REST 进弃用表（2026-11-20）

**为什么有这一段**：v2.8 起桥就有了 `/ws/mobile` 双向帧，但文档口径一直停在「WS 优先、REST 兜底」——
只说了运行时取舍，没说长期方向。结果每次「加个端点」都显得便宜，两套契约迟早各自漂移。
用户 2026-11-20 定下：「REST 协议将逐步下线，客户端能弃用该协议的弃用，能用已有的其他协议替换的替换。」

**改法**（纯文档与契约标注，**不改运行时行为**）：

- `AGENTS.md`：新增 §1.1「两个协议面：帧是唯一落点，REST 只减不增」（四条铁律 + 三步弃用法 +
  最早移除版本 3.0.0）；§3.5 从「方向说明」改写为「施工口径」（弃用四件套、移除三条前置、
  新增帧同步清单）；§0 路由表加「加新能力 / 改协议面 → 先读 §1.1」；§1 定位改为两个协议面。
- `docs/project/API.md`：新增「协议面状态与弃用表」章（§1 已弃用 21 条 REST → 替代帧；
  §2 迁移中：分块上传/定时任务/语音 13 条；§3 永久例外；§4 迁移指引）；WS 章开头改为
  「帧优先，REST 兜底」并声明 REST 已冻结；修正 Android 矩阵里「目标/子代理/搜索尚未进入契约」
  与「App 不得直连 WS / 不得通用 RPC 透传」两处过时表述。
- `docs/api/openapi.yaml`：21 个已换帧的 operation 标 `deprecated: true` + `x-dsh-replaced-by`
  + `x-dsh-removal-not-before: '3.0.0'`；路径本身不变（`checkRouteContract` 仍绿）。
- `docs/project/COMPATIBILITY.md`：新增「协议面与弃用迁移矩阵」（已弃用 / 迁移中 / SSE / 例外 +
  两个客户端的现状与移除前置）。
- `docs/project/BFF-REST-CONTRACT.md`：头部加「老协议 / 迁移中」横幅，作废「App 只消费 REST、
  不得直连 WS」的旧立场。
- `docs/project/INTERFACES.md`：分层表把 `/ws/mobile` 列为第一协议面；§3.4 依据允许指向 AsyncAPI 帧
  且禁用已弃用端点；§3.5 修正「`search` 只有客户端帧」为「阶段 8 已删除，再发只回 `UNKNOWN_TYPE`」。
- README 双站：定位句与「对外接口」补 `/ws/mobile` 为第一协议面、REST 为老协议；接口表加 WS 两行；
  新增「为什么换成 WebSocket 帧」小节（轮询 vs 主动推、路径膨胀与双契约漂移、断线续传、
  大文件分块，附代价与 REST 保留边界）。

**验收**：`pnpm docs:check`（四段）+ `pnpm test` 全绿。
**未做**：3.0.0 的实际移除（按 §3.5 三条前置，至少跨一个 minor）、`dsh-companion` 三域对等面迁帧。



## v2.13.0 · 内核端点归一（B2 全量换源）+ 通用内核调用面 + 真机检修（issue #26，2026-11-20）

**为什么有这一版**：桥在 0.2.x 上把内核的 `@Remote` 端点**手抄**成了 35 个语义入口，
内核新增一个端点就得在桥里再抄一遍、再对齐一次参数形状；抄错的代价是静默的
（`gateway/arguments-invalid` 只在运行时出现）。issue #26 把其中 31 条换成「端点名 + 描述符驱动」，
4 条语义确实搬不过去的永久留桥（`approvals.respond` / `userQuestions.cancel` /
`sessions.readHandoffImage` / `sessions.uploadAttachmentStream`，理由与可证伪断言见 ADR-0010）。

**本版内容**（逐阶段明细见下方各 `## v2.18.0 · 内核端点归一 …` 段，一并生效）：

- **九阶段换源**：帧词表收口（客户端 75 / 服务端 67 / 去重 108）→ 描述符驱动的统一调用封装
  （只读 224 个内核端点、参数本地预校验、子协议位置无关）→ 3a/3b/3c/3d 四批换源（10+9+6+6 条）
  → delta 收口（11 条纯函数）+ 永久留桥登记 + 门面瘦身 629 → 304 行 → 通用调用面
  → 契约同步 → 补 11 帧 → 删 5 个死声明 → `chat-adapter.ts` 2 110 行拆成装配根 + 六模块。
- **通用内核调用面**：`kernel-call` / `kernel-call-cancel` / `kernel-call-result` / `kernel-endpoints`
  四帧，仅 `dshrb-v1` 子协议生效；14 条白名单端点按 scope + 授权根两维把关，默认拒绝且不泄露端点存在性，
  单次调用 30 s 硬上限，幂等键含端点、只缓存成功。
- **完工检修**：白名单第二维（`session/state`、`messageFeedback/*`、`workspace/pin*` 走
  `chat.isSessionAuthorized`；`session/search` 结果后置过滤）、幂等三修、设备撤销对已建立 WS 即时生效、
  端点缺席与服务缺席区分（降级不再变 500）、`apply` 期目录惰性解析（真机抓到：能力位曾被钉成「空」）。
- **真机复测**：15 项功能面通过（会话建/读/发/图/取消、模型切换与思考强度、提问卡、历史分页、
  工作区读写、文件/插件/模型页、设置 describe+mutate、定时任务、会话统计、后台任务、智能团队、
  子会话只读、轨迹、设备撤销 4001）；发现并修复两处 **App 侧** 缺陷（见姊妹仓 v2.2.74）。
- **并列收录 dsh-Chat 客户端**：App 下载卡与 README 增加第二个原生客户端（双站二维码四张）。

**验收**：`pnpm check` 92 个测试文件 / 1003 个用例全绿；真机 15 项通过。
**未做**：审批卡真机实测（本部署 approval policy = never ask）、每批 REST 逐字段快照、
dsh-Chat 与桥的端到端联调（COMPATIBILITY 里标「待实测」）。
## v2.14.0 · 并列收录 dsh-Chat 客户端（2026-11-20）

**为什么有这一段**：桥的客户端清单与「App 下载」卡一直只列 dsh-companion，而手机上已经有第二个
原生客户端 dsh-Chat（Flutter `app/` + HarmonyOS ArkTS `harmony/`）。协议是同一套（`dsh-mobile-v1`
/ `hello.protocol=3`），但「桥承认谁」这件事写在 README、AGENTS、COMPATIBILITY 与二维码里 ——
不补就等于让用户自己去找下载页。

**改法**：①`scripts/generate-app-qr.mjs` 的 `TARGETS` 扩成 4 条（两个客户端 × GitHub/Gitee），
每条带 `client` 键；二维码仍是「编码后立刻用 `jsqr` 反解自验证」，`tests/app-qr.spec.ts` 反解
data URL 防地址漂移。②`src/client/cards/app-download.tsx` 改成两客户端两列，i18n 新增
`appDownloadClientsHint`、alt 模板带 `{client}`。③文档：README 双站客户端清单、`AGENTS.md` §1
「与谁配」加「并列收录」段、`COMPATIBILITY.md` 运行矩阵加 dsh-Chat 行（写明**联调待实测**）、
`INTERFACES.md` 的 `AppQrCode` 加 `client`。

**注意**：dsh-Chat 的协议对齐是同一轮在它自己仓里做的（`docs/protocol-conformance.md`），
桥侧这轮只做「承认 + 给下载入口」，没有改任何端点、帧或能力位。`COMPATIBILITY.md` 里那一行
仍标「待实测」——本机没有 Android 设备，不做没有证据的兼容性声明。

## v2.18.0 · 安卓真机跑通内核调用面（issue #26，2026-11-19）

**为什么有这一段**：issue #26 九阶段完工后，验收里「真机 6 项」一次都没跑过 —— 单测用的
端点目录是**假目录**，喂在 `createDsh02ApiProxy` 之前，所以「目录什么时候被读」这件事从来没被测过。
真机一跑就抓到两个单测发现不了的缺陷。

**缺陷 1（桥侧，严重）**：`src/index.ts` 在 **apply 期**调一次
`createKernelEndpointCatalog(readTypertRegistry(reflect))`。DSH 0.2.2-rc.4 上桥的 apply
早于各 `dsh-api-*` 注册 `@Remote` 端点，于是读到**空目录**，并被钉进构造期的 `capabilities`
与 `attachMobileRemoteServices(remote, catalog)`：`kernel-endpoint-catalog-v1` /
`kernel-call-v1` 永远不发、`kernel-endpoints` 永远不推，而探针直连内核时端点明明都在。
修法：`resolveKernelCatalog()` 惰性解析且**读到空目录不缓存**；`capabilities` 不再在构造期算，
改为 `setCapabilityResolver` 每次现算。注意 `/ws/mobile` 的 `hello` 由 `ws-handler` 自己发
（不走 `server.ts` 的 `connection.ready`），所以两侧都要注入 —— 只改 server 时用例仍红。

**缺陷 2（伴生仓）**：客户端能力位只取自 `connection.ready` 事件，而「WS 事件通道接管即关掉
REST `/api/v1/events`」——两条并发，真机上出现过 WS 先接管（间隔 1 ms）、`connection.ready`
永远没送到的时序，内核调用入口整段不显示。修法：`MobileWsTransport` 把 `hello.capabilities`
也交上去兜底，ViewModel 侧与事件来源取**并集**。
顺带修 UX：结果原本渲染在 23 条端点列表末尾（几千像素外），点完以为没反应 ⇒ 结果移到 args
下方并自动回顶。

**真机验收**（vivo V2080A / Android 11 / 桥 2.12.1 本地包 / 内核 0.2.2-rc.4，独立测试实例
web 3199 + 桥 3198，不触碰正在服务 Web GUI 的 3090）：`hello` 含两位能力位 → 紧随
`kernel-endpoints`（23 条，含 `scope`/`stream`/`wires`/`summary`）→ 设置页出现「内核调用」节 →
`pluginManager/listBundles` 返回真实 bundles、`pluginManager/registries` 正常回包；同一 APK 连旧桥
（3090）时该节按能力位隐藏 —— 门控反证有效。`session/search` 在本机部署被
`session-query index openAt "never"` 关闭，如实记为部署限制。

**验收**：`pnpm check` exit 0（92 文件 / **1 002** 用例）；新增
`tests/mobile-ws.spec.ts` ›「answers hello from the runtime resolver instead of the
construction snapshot」。⚠️ REST 逐字段快照仍未做。

## v2.12.1 · 大文件上传不再把内存吃爆 —— 流式附件通道 + base64 回落（issue #23，2026-11-19）

**现象**：给手机上传一个大文件（100 MiB），桥所在进程（= 宿主进程）的内存峰值实测涨到
**5.67 倍**（100 MiB → 567 MiB；50 MiB → 284 MiB）。**不报错、不掉连接、不留日志** ——
只是安静地把内存吃掉，然后 OOM。基线 node RSS ≈43.6 MiB，测的是 `/proc/self/status` 的
`VmHWM`（单调峰值，不是会抖的 `VmRSS`）。CPU 不是瓶颈（base64 encode ≈1600 MiB/s），
`V8 MAX_STRING_LENGTH=536870888` 也不构成限制 —— 所以这条路**只会安静地涨**。

**根因**（两处「全量化」）：

- `src/host/ws-file-transfer.ts` 的 `uploadFinish`：校验完 SHA-256 后
  `readFile(spoolPath).toString('base64')` → 整份文件变成 1.33N 的字符串再交给内核；
- `src/host/bff-upload.ts` 的 `complete`：`readFile` 每块 → `parts.push` → `Buffer.concat`
  → `toString('base64')` → 整份拼起来再放大一遍。

结构下限 ≈4.67N（spool Buffer(N) + base64(1.33N) + 内核解码(N) + 校验用的第二份
base64(1.33N) + Uint8Array 拷贝(N)）。内核的附件入口只有 base64 一种（`admitEncodedFile`
→ `decodeCanonicalBase64` → `saveFile`），所以桥只能先把字节变成字符串。

**修法**（同一提交）：

- 新增 `src/host/bridge/file-upload-stream.ts`：走内核的**流式**入口
  `ctx.fileUploads.uploadStream({ sessionId, data, signal?, name? })`
  （内核 0.2.2-rc.1 已有；底层是 `attachments.saveFileStream` → `stageImmutableObjectStream`，
  逐块写临时文件，**内存有界**）。桥侧不再先把字节变成字符串；
- **回落必须由还握着字节的那一层做**：WS 的 spool 文件、REST 的分块文件都能重读；
  内核适配层拿到的是一次性 `AsyncIterable`，读一次就没了，所以它**只能报错**
  （稳定 code `FILE_UPLOAD_STREAM_UNSUPPORTED`），不能自己回落。老内核没有 `uploadStream`、
  非 local 的附件 provider 拒绝流式（`ATTACHMENT_FILES_UNSUPPORTED`）——两种情况都归到这个 code；
- 两个入口都改成「先试流式、不能流式才回落 base64」，**功能不缺，流式只是优化**；
- 流式 RPC 超时放宽到 10 分钟（默认 10 s 对大文件不够，但**不能**设成无限）；
- App 侧**零改动**：`file-upload-completed` 帧字段、`receiptId` / `attachmentId` / `bytes` 全部照旧。

**验证**：

- 新增 `tests/ws-file-transfer.spec.ts`（2 用例）：断言交到内核手上的是**流**不是 base64 字符串、
  且是**逐块**喂的（1 MiB payload → 多块）；另一条钉住「宿主不能流式时自动回落 base64，
  字节与完成帧照旧」；
- `tests/bff-rest.spec.ts` 新增 1 用例（REST 那条路）：同样断言内核收到的是流、base64 路未被走过；
- 内存实测（`artifacts/fix-20261118/mem-probe.mts` / `mem-probe-rest.mts`，同一台机器、
  两条路各起独立进程、payload 分片读、量 `VmHWM`）：

  | 入口 | 走法 | 峰值超基线 | 放大倍数 |
  |---|---|---|---|
  | WS | base64（修复前） | 327.1 MiB | 3.27× |
  | WS | 流式（修复后） | **2.5 MiB** | **0.02×** |
  | REST | base64（修复前） | 435.2 MiB | 4.35× |
  | REST | 流式（修复后） | **46.6 MiB** | **0.47×** |

  （50 MiB 对照：WS base64 3.40× / 流式 0.11×；REST base64 4.35× / 流式 0.46×。
  数字与 issue #23 正文里的 5.67× 有出入：正文那个数是**更早一轮**用不同装置测的，
  这里换了「payload 不整块进内存 + 两条路各起独立进程」的装置，量的是同一条上传的**相对**放大倍数。）
- `pnpm check` 四道门全绿。

## v2.12.1 · 隧道工具的 output.schema 回到内核接受的子集 —— 工具不再静默消失（issue #22，2026-11-19）

**现象**：IM 里让 agent「开个隧道」，工具在**模型可见列表里根本没有** —— 用户只看到
「工具不存在」，插件日志里只有一行 warn，没有任何报错。

**根因**（`src/host/im-command.ts` 的 `createTunnelTool`）：`output.schema` 写了
`required: true`（布尔）写在**属性节点**上（`properties.url.required`）。
内核 `ToolsService.register` 在注册前无条件调 `assertSupportedJsonSchema`，只接受一个很小的
子集：`type` / `oneOf` / `properties` / `required` / `additionalProperties` / `items` / `enum` /
`const` + 注解；两条硬规则是 `required` **只能**出现在 `type:'object'` 的节点上，且顶层
`required` 必须是**属性名字符串数组**。两条都违反 → 注册抛错 → 而插件侧把注册失败吞成一行
warn → 工具**静默消失**。

**修法**（同一提交）：属性节点去掉 `required`，顶层改成 `required: ['url','text','deviceName']`
—— 三个返回值字段仍然全是必填（少一个就意味着「隧道开了但模型看不到地址」），但形状落回
内核接受的那个子集。注释里把两条硬规则写清楚，免得下次又写回去。

**验证**：`tests/im-tunnel-command.spec.ts` 新增 1 条回归（**内联最小判据**，不 import 任何
`@deepseek-ai/*` 包 —— 本仓宪法如此；内核真值记在 issue #22 的实测里）：逐条断言属性节点上
没有 `required`、顶层 `required` 是字符串数组且每个名字都在 `properties` 里、三个字段齐全；
该 spec 14 用例全绿，`pnpm check` 四道门全绿。

## v2.12.0 · 工具调用实时事件透传 —— preparing 态与 error.code 到客户端（2026-11-17）

**现象**（dsh-Chat 会话页对齐官方 Web 的装机走查遗留）：App 里工具行的「准备工具调用」阶段不存在、
失败只有红字没有内核错误分类（ASK_CANCELLED 被当普通失败）、工具行结果靠 800ms 防抖重拉历史才出现。

**根因**（`src/host/chat-adapter.ts` 的 `normalizeDshEvent`）：①`assistant/chunk` 只认
`text-delta` / `reasoning-delta` 两种，内核的 `tool-call-delta`（参数流式生成，官方 preparing 态的
数据源）落进兜底分支整帧丢弃；②`tool/call` / `tool/result` 两类会话事件同样落兜底分支，
`event.data` 整段被丢（只剩 sessionId/eventType/seq）——实时路径上客户端拿不到工具名/参数/结果
与 `error.code`，只能重拉历史。

**修法**（同一提交）：

- `assistant/chunk` 扩展两种 delta：`kind:'tool-call'`（`callId`/`name`/`argumentsDelta` 宽容透传，
  缺字段客户端降级成 running）与 `kind:'tool-call-end'`（block-end 参数定稿边界）；
- 新增 `tool/call` → `chat.tool.call`、`tool/result` → `chat.tool.result` 专属分支，`event.data`
  **原样透传**（内核加字段不改桥，与 deliverables 的 files 同思路）；`error.code`
  （`TOOL_OUTCOME_UNKNOWN` / `TOOL_NOT_STARTED` / `ASK_CANCELLED` 等）随帧到达客户端；
- exit code **不是协议字段**：官方客户端从结果文本尾部 `[exit code: N]` 标记解析，桥不动；
- 「始终允许」键**不做**：内核 `dsh-user-approval` 的 `OUTCOMES = ['allowed-once','rejected',
  'cancelled','unavailable']` 无 always，官方 WebUI 的 `onAlways` 也未接线——官方行为即如此。

**验证**：`tests/chat-adapter.spec.ts` 新增 2 组用例（tool-call delta 两种 + tool/call +
tool/result 带 error.code 逐字段断言），全文件 18 用例绿；`pnpm check` 四道门全绿。

**追加（同一开发线）· `chat.message.committed` 补 `hasReplyContent`**：

- **现象**：App 里一个带工具的回合，过程组在工具还**没开始跑**的时候就收起了，流式工具行也被
  清空 —— 之后要靠防抖重拉历史才重新出现。
- **根因**：内核 `dsh-agent-loop` 在工具执行**之前**就
  `live.settle("assistant/message", …)` 落库一条**只含 tool-call 块**的 assistant 消息
  （之后才 `message.content.filter(type === "tool-call")` 进执行），所以一次带工具的回合会提交
  **多条** assistant 消息，只有最后那条含正文。桥此前把每条都规范化成 `chat.message.committed`
  且只送 `role`，客户端无从区分「中途提交」与「最终回答」，只能每条都当结束：
  清流、按收起时机收起过程组、停掉工具行的实时刷新。
- **修法**：`assistant/message` 帧新增 `hasReplyContent` 布尔字段，判据与官方 WebUI 的
  `hasAssistantReplyContent` **逐字同义**（`reasoning`/`tool-call` 块不算正文，`text` 块按
  `trim()` 判空，其余块类型算正文）；块类型字段 `type`/`kind` 两种写法都认。
  `user/message` 不带该字段。
- **向后兼容**：纯新增字段，老客户端忽略它 → 行为退回修复前（每条 assistant 消息都当结束），
  不会坏。`turn.end` 的 `reason` 仍是「这一轮怎么结束的」唯一权威来源（尤其 `max-tokens`）。
- **契约面**：asyncapi `ChatMessageCommitted`（描述 + `hasReplyContent` 属性）、
  `docs/project/API.md` 新段「哪条 `chat.message.committed` 才是「回答写完了」」。
- **验证**：`tests/chat-adapter.spec.ts` 新增 1 组用例（中途 tool-call-only / 空白正文 /
  正文 / reasoning-only / 文本与 tool-call 混排 / 形状不全 / `user/message` 不带），
  全文件 19 用例绿。

## v2.11.1 · 挂起提问寿命随桌面走 —— 终结「电脑端有、手机端没有」（2026-11-16）

**现象**（Gitee issue IKVP1Q，真机复现）：`ask_user_question` 提问挂起 10 分钟后，手机端提问卡
自动消失、抽屉「待回答」角标清零，但桌面 WebUI 的提问卡仍在、agent 也还在等答案。两端生命周期
不一致：用户按手机端的状态会以为提问没了、没人答。

**根因**：真实 `ask_user_question` 不进内核投影，手机端可见性**完全由桥的挂起表决定**；而表里
每一条都挂着**无条件的 10 分钟超时定时器**（`QUESTION_PENDING_TIMEOUT_MS`），到点按 `dismissed`
结算并摘表。桌面端卡片自持、无超时 —— 同一条提问在桌面活着、在手机端被桥单方面摘掉，正是
「电脑端有待回答、手机端看不见」的根源。

**修法**（`src/host/bridge/chat.ts`，56aa14c）：挂起寿命的定盘星改为 `delegate`（电脑端的远端
answerer）状态——

- `PendingQuestion.requestedAt` 换成 `deadline: number | null`：**delegate 未决（桌面那张卡还能
  答）→ `deadline=null`，不设超时，两端同寿命**；
- delegate **rejected**（典型 NO_PROVIDER：这条 profile 上没有远端客户端，App 是唯一界面）→
  从拒绝那一刻起挂 10 分钟**自愈线**，超时仍按 `dismissed` 结算 —— 与「电脑端先答了」同一条
  收尾路径（摘挂起项 + 推 `userQuestions/dismissed` + 把 delegate 交给调用方）；`askTimed` 接住
  落到 continued、非 timed ask 直接失败，agent 不至永久卡死；
- `sweepExpired` 只扫 deadline 已到期的条目，`null` 永不清扫；
- 审批侧 `APPROVAL_PENDING_TIMEOUT_MS` 不变（等待承诺必须有超时）。

**验证**：`tests/approval-timeout.spec.ts` 三个用例按新语义改写，81 文件 / 851 用例全绿；
真机（vivo V2080A + dsh-Chat 1.0.17）实测——REST 驱动提问挂起 **11 分钟仍在**（旧代码 10 分钟
摘）、手机冷启动后抽屉角标与会话内提问卡经 WS replay 自动出现、REST 答题后 `tool/result` 结算、
agent 继续跑完无悬挂。

## v2.11.0 · DSH 0.2.2-rc.1 适配：附件引用解析 + schedule 面翻新 + P2 能力五件套（2026-11-15）

**这一版三件事**（按 [DSH-0.2.2-ADAPTATION.md](DSH-0.2.2-ADAPTATION.md) §六顺序实施，
issue 后补——Gitee token 缺 issues scope）：①P0-1 历史图片读取；②P0-2 定时任务全链路；
③P2 机会清单 A–E（用户指令「现在做」）：模型目录推送、内置命令词条、`session/wait`
长轮询、附件元数据透出、schedule timing/target 透传。
**App 可见 wire schema 均未变**（桥双向翻译），但 **engines.dsh 收窄为 `>=0.2.2-rc.1 <0.3.0`**
（schedule 的 create/edit 0.2.2 起才在远程面上；附件 0.2.2 语义）。

### 一、P0-1：`session/attachment` 请求形状破坏

0.2.2 内核不再代查附件引用，`session/attachment` 请求从 `{sessionId, attachmentId}`
改为 `{sessionId, attachment: ImageAttachmentRef}`（attachmentId/mediaType/bytes/width/height
五必填 + name?/originalDimensions?），引用只能从历史 records 里的
`{type:'image', attachment: ImageAttachmentRef}` 自取。

**做法**（App 契约不变，仍只传 attachmentId）：`bridge/attachments.ts` 新增
`resolveImageRef(host, sessionId, attachmentId, signal)` —— 模块级 LRU（512 条）记忆化 →
`follow` 首帧快照 records 递归摘 ref（depth≤12）→ `hasMore` 时按 `beforeSeq=已知最低 seq`
用 `page` 回走（有界 4 轮 × 200 条，边界不推进即停）→ 未找到抛 404 `ATTACHMENT_NOT_FOUND`。
只走 `{kind:'session'}` 地址（子会话历史不经此路径）；0.2.1 时代的旧图元数据无处可查，
如实 404。`kernel-services.ts` 新增 `ImageAttachmentRefLike` 类型并改
`SessionControllerLike.attachment` 签名；`dsh-0.2-bridge.ts` 调用点、`chat-adapter.ts`
注释同步。测试：`dsh-0.2-bridge.spec.ts` mock 改新签名 + 新增快照命中/回走命中/404/LRU 四条。

### 二、P0-2：schedule Remote 换方法面

0.2.2 schedule Remote 从 `catalog/changed/delete/history/list/update` 换成
`catalog/create/deleteInactive/deliveryLimits/edit/history/list/run/view`：
catalog 返回裸数组；**远程 create 有了**（0.2.1 只在宿主 `ctx.schedule` 上）；
`edit` 合并 update+delete，乐观并发从完整 expected 记录改成 `expectedUpdatedAt`；
`patch.active` 让**暂停/恢复第一次成为可能**（0.2.1 显式回 400 `ENABLED_UNSUPPORTED`）；
记录面 `sessionId` 移入 `target`（`new` 目标没有稳定会话）、`status` 扩成
`active|paused|ended`、新增 `createdAt/updatedAt/involvedSessionIds`。

**做法**：`ws-schedule.ts` 重写为双向翻译 —— App 帧契约不变（记录仍
`sessionId` + `active|inactive`；`sessionId` 从 `target` 派生、`new`→空串；
paused/ended→`inactive`；`createdAt/updatedAt/target/involvedSessionIds` 等新字段原样透传，
App 对未知字段宽容；update 的 `expected` 只取 `updatedAt`、无则 view 补取；delete 无条件删）。
`bff-schedule.ts` 改走远程：`BffScheduleDeps` 变 `catalog/edit/create/sessionVisible`（删宿主端口
`ScheduleCreatePort` 与 `update/remove`），create 请求 `{title,prompt,timing:{kind:'cron',...},
target:{kind:'session',sessionId}}`；patch 把 `enabled` 映射 `patch.active`（active↔paused 均 200，
ended+恢复仍 409 `SCHEDULE_ENDED`；状态没变的 enabled 是空操作不打内核）；`createdAt` 回真实
epoch（更早内核缺字段仍 null）。错误映射新增 `schedule/input-invalid`→400（details 带内核
结构化 code）、`schedule/target-archived`→409 `SCHEDULE_TARGET_ARCHIVED`。
接线清理：`index.ts` 删宿主 schedule 读取、`capabilities.schedule` 改随 typertGateway 同生死、
`router.ts`/`bff-rest.ts` 删 `schedule` 选项；README 双语 + API.md + BFF-REST-CONTRACT +
INTERFACES 同步（openapi/asyncapi 的 schedule 帧 payload 开放无需改、kotlin-sdk 无 schedule 帧
模型）。测试：`bff-rest.spec.ts` schedule 块按 0.2.2 形状重写并新增暂停/恢复/ended-409/空操作
断言；`mobile-ws.spec.ts` 假桩改裸数组；`capabilities-filtering.spec.ts` 注释更新。

**怎么验**：`pnpm check` 全绿（typecheck + 849 用例 + docs:check + build；docs:check 首跑逮到
README 引擎范围未同步，已修）。**真机复验未做**（清单见 DSH-0.2.2-ADAPTATION.md §五）。

### 二点五、P1-3/P1-4：inject 死引用 + throughSeq 类型对齐

- **P1-3**：`package.json` `dsh.client.inject` 删 `@deepseek-ai/dsh-client-runtime`
  ——npm/实装树两代都没有这个包；内核 loader（`arriveGraphRow`）对缺 graph row 的包
  静默跳过，桥 client bundle 自包含，删掉只是把谎言变成真话。
- **P1-4**：`SessionControllerLike.page` 的 `throughSeq` 对齐 0.2.2 可选签名，
  桥**行为刻意不变**（继续锚定 follow 首帧 cursor——页窗口 `(beforeSeq, throughSeq]`
  省略锚点会被新流量挤占）；`session/events` 新别名暂不切换（少一次重命名，回滚面小）。

### 三、P2 机会清单 A–E（DSH 0.2.2 新能力打通，均 additive）

- **A 模型目录推送**：`frame-hub.ts` 把内核 `llm/models-updated(provider)` 事件中继成
  host 帧，`chat-adapter.ts` 规范化为 `chat.models.updated {provider}`；
  `ModelCatalogModel.badge` 经既有 `api.sessions.models` spread 自然透出（无需改码）。
- **B 内置命令词条**：`chat-adapter.ts` 导出 `BUILTIN_COMMAND_IDS`（0.2.2 六个一方命令包 id）、
  `BUILTIN_COMMAND_TOKENS`（en/zh：goal/plan/feedback/compact/permission/export）；
  `commands` REST 响应与 WS `commands` 帧加 `builtinTokens`，条目加 `definitionId`/`builtin`。
- **C `session/wait` 长轮询**：REST `POST /chat/sessions/{sessionId}/wait`（`chat.read`，
  timeoutMs 钳 1–120000 缺省 30000、maxMessages 1–200、afterSeq≥0；RPC 超时按请求放宽为
  等待时长 + 5s 余量）+ WS `session-wait`/`session-waited` 帧对；内核结果原样透传
  （`reason:'idle'|'input-required'|'timeout'` + `state`/`output`）。openapi/asyncapi/INTERFACES 同步。
- **D 附件元数据透出**：0.2.2 `fileUploads/upload` 结果带 `file:{attachmentId,name,bytes}`；
  `POST /attachments` 响应 additive 加 `attachment` 字段（旧两步流不变，新客户端可直拼
  `GET /attachments/{id}`）。uploadImageStream 是 AsyncIterable 仅进程内、网关不可达，跳过。
- **E schedule timing/target 透传**：item 恒回 `kind`（七种），非 cron kind 回 `cron:null`
  + `rrule`/`everySeconds`/`afterSeconds`（不再隐藏，按真值过滤 `cron` 的旧客户端行为不变）；
  `POST`/`PATCH` 收 `timing`（七种原样，`kind` 白名单 + 内核校验 → `schedule/input-invalid`
  → 400），`POST` 可带 `target:{kind:'new_once'|'new',create?}`（内核建会话，无 sessionVisible）。
  openapi 的 Schedule/ScheduleCreateRequest/SchedulePatch 与三条路径描述、API.md、
  BFF-REST-CONTRACT §2、INTERFACES 同步；asyncapi 加 `session-wait`/`session-waited`
  枚举 + `chat.models.updated` 事件示例。
- 测试：`bff-rest.spec.ts` schedule 块新增「全 kind 列表」「timing/target create」「timing
  patch」三条；`mobile-ws.spec.ts` 新增 `session-waited` 应答体、`commands`
  `builtinTokens` 两条 + echo 矩阵加 `session-wait`；`chat-adapter.spec.ts` /
  `dsh-0.2-bridge.spec.ts` 各加 `llm/models-updated` 一条。

## v2.10.1 · 审批改为进入即委托，电脑端审批卡不再等 10 分钟超时 + 隧道并发竞态（2026-11-11）

**这一版两件事**：①审批侧从「接管 = 否决下游」改成「进入即委托 + 竞速」，
电脑端官方 WebUI 的审批卡**立刻**出现，不再要等 10 分钟超时（#13）；②Cloudflare 隧道
并发 create 时两个请求互相删对方的 deb（#11）。**wire schema、REST 契约、Kotlin SDK 均未变。**

### 一、审批否决下游：电脑端审批卡要等 10 分钟才出现（#13）

**现象（真机复现）**：Windows 11 桌面 WebUI + 手机配对但离线。手机端审批卡片**立刻**出现，
电脑端官方 WebUI 的那张卡却要等几分钟到一小时才可点。实测 11 次审批的
`approval/asked` → `approval/decided` 间隔：
8.1s / 21.7s / 310.3s / 372.4s / 605.0s / 676.9s / 724.3s / 759.4s / 1354.5s / 6864.1s
——其中 5 次**恰好**是 600s + 反应时间（600s = `APPROVAL_PENDING_TIMEOUT_MS`）。
同期 `tool/call` → `approval/asked` 只有 7–122ms，说明请求本身早就到了桥。

**根因**：`ApprovalBridge.attach` 以 `{ prepend: true }` 注册后，在 `await` 挂起期间
**从不调 `next()`**。而 Cordis 的 waterfall 契约是
「**a listener that does not call `next()` vetoes the rest of the chain**」
（cordis `lib/index.js:307-325`）—— 不调 `next()` 等于**否决整条链**，
官方 WebUI 那条远端 answerer **根本没收到这次请求**。
旧实现只在超时后才 `if (outcome === 'delegate') return next()`，
于是电脑端那张卡恰好在超时那一刻才冒出来。
提问侧（`QuestionBridge`）早就是「进入即委托 + 竞速」，审批侧没有 —— 两侧范式不一致。

**影响面**：所有经本插件转发的审批（`approval/request`），**桌面端官方 WebUI 全部收不到**；
手机端不受影响（它走的是本插件自己 `mux.push` 的 `approval/requested` 帧）。
wire schema 未变（`approval/resolved` 的 `outcome` 本来就是可选字段，enum 已含
`cancelled`/`unavailable`），REST 契约与 Kotlin SDK 不动。

**做法**：审批侧改成与提问侧同一个范式 ——
**进入即委托**（`next()` 在这条路径上只调一次，`next` 从 cordis 共享数组 shift，调两次会跳过一个监听者），
然后与手机端 `Promise.race`：
- 下游给 `'unavailable'` **不算答复**（那是内核「链上没人接」的兜底值，
  `dsh-user-approval/lib/index.js:176`），必须继续等手机端；
- 手机端先赢 → 推**带** `outcome` 的 `approval/resolved`，返回该结论；
- 电脑端先赢 → 推**不带** `outcome` 的 `approval/resolved`（语义 = 收起陈旧卡片），
  返回下游结论；
- 宿主中止 → 返回 `'cancelled'`（与内核口径一致）；
- 超时 → 回落成内核兜底 `'unavailable'`，**绝不** `'allowed-once'`
  （「没人回答 = 默认批准」是把安全判据交给一个定时器）。
另外把挂起超时定时器**外提**到 `held` 之外：电脑端先赢那条路不经过 `settle`，
定时器会白挂 10 分钟。

**代价（明确认下来）**：两端各一张卡，后答的那端拿到 `not-pending`
（409 APPROVAL_NOT_PENDING）；官方客户端**没有外部撤销通道**，
手机端先赢时电脑端那张卡要用户点一下才消失。
这正是 `docs/project/decisions/ADR-0009-single-winner-interactions.md`
落到选项 B（并行下发）后的既定代价。

**怎么验**：`tests/approval-timeout.spec.ts` 改写 3 条旧用例并新增 4 条
（进入即委托 / 下游 `'unavailable'` 不算答复 / 电脑端先赢作废手机端卡 /
中止给 `'cancelled'`）；`tests/dsh-0.2-bridge.spec.ts` 两条断言按新语义改
（`delegated` 立即为 true；中止后 outcome 为 `'cancelled'`）。
`pnpm check` 全绿。**真机复验未做**（需重启宿主后看电脑端审批卡是否立刻出现）。
坑位登记：`PITFALLS.md` §审批否决下游：电脑端审批卡要等 10 分钟才出现；
ADR-0009 状态 proposed → accepted。

### 二、writeFromDeb 并发竞态：临时文件名只用 pid，两个 create 请求互相删对方的 deb（#11）

**现象（真机复现）**：UOS 机器上 `POST /manage/cloudflare/create` 返回 502
`TUNNEL_DOWNLOAD_FAILED`，`details.reason` 为
「dpkg-deb 解包失败：Command failed: dpkg-deb -x .cloudflared.deb-7714 .cloudflared-extract-7714
dpkg-deb: 错误: 读取归档 .cloudflared.deb-7714 失败: 没有那个文件或目录」。
单发请求无法复现；重试一次就成功。

**根因**：`writeFromDeb` 的临时文件名只用 `process.pid`
（`.cloudflared.deb-<pid>` / `.cloudflared-extract-<pid>`），而插件跑在 DSH
主进程内——**同一 pid 会并发处理多个 create 请求**（客户端 5 秒超时后重试是常态，
curl 断开并不会中止服务端已在跑的下载+解包）。两个解包链路共用同名临时文件：
后写者的 `writeFile` 覆盖/重建同名 deb，先完成者的 `finally rm` 把对方刚落的
deb 删掉，对方的 `dpkg-deb` 就报「读取归档失败：没有那个文件或目录」。
错误里的「相对路径」是 `sanitizeDownloadError` 把绝对路径脱敏成 basename 的假象，
与 cwd 无关——最初怀疑的「`execFile` 未传 `cwd`」是错误结论（同机单发复现实验
三种路径形态全部成功，已证伪）。

**影响面**：仅并发 create（客户端重试、面板双击、IM 命令与 REST 同时触发）；
单发路径行为不变。`.cloudflared.tmp-<pid>`（裸二进制分支）有同类隐患，一并修。

**做法**：临时名加随机后缀（`randomBytes(6).toString('hex')`）：
`.deb-<pid>-<rand>` / `.extract-<pid>-<rand>` / `.tmp-<pid>-<rand>`，每次调用唯一，
从根上消除共享名。`writeFromDeb` 改为导出（生产入口仍是 `ensureCloudflared`），
仅供回归测试。

**怎么验**：新增 `tests/cloudflared-deb-race.spec.ts`——mock `execFile` 成
「挂到放行才退出」锁死事故交错（A、B 先后进解包 → B 先放行走完整流程含 finally
清理 → 再放 A），旧实现下必现「读取归档失败」、修复后双双成功（红-绿均已实测）；
另有串行冒烟与「无临时文件残留」断言。`pnpm check` 全绿（本版 81 文件 841 用例）。


## v2.10.0 · 四个超预算文件拆到预算内 + `/ws/mobile` 单帧上限可配（2026-11-01）

**这一版两件事**：①把 v2.9.x 期间登记在 `TECH-DEBT.md` 行数表里的四个超预算文件，按
issue #2/#3/#4/#5 拆到预算附近（三个已清账、`ws-handler.ts` 如实留债）；②把 `/ws/mobile`
的单帧上限从写死 1 MiB 变成可配（#10）——这是 `dsh-companion` #12「发原图必超时」的 P2 结论。
**默认值全部不变，未配置 `maxPayloadBytes` 时零行为变化。**

### 一、`/ws/mobile` 单帧上限 maxPayloadBytes 可配（#10）

**基于什么**：dsh-companion #12 的 P2 结论 —— 客户端此前允许 8 MiB 原图，而桥 `/ws/mobile`
单帧上限写死 1 MiB（`ws` 库 `DEFAULT_MAX_PAYLOAD_BYTES`），超限帧读到帧头就被
`close(1009)`，桥的 message 处理器根本没被调用。客户端侧已用「发送前压缩到 700 KiB」
收口，但想发更大的原图必须由桥放开上限。同源问题：`SpeechHandler` 自带 64 MiB 默认
payload 假设，audioLimit 按 4 MiB 宣称，而底层真实帧上限只有 1 MiB —— 目录报的限额
与实际能过的帧脱节（客户端照目录发必被掐）。

**改了什么**（默认值不变，未配置时零行为变化）：

- `src/index.ts`：`Config` 新增 `maxPayloadBytes?: number`（默认 1 MiB）；`apply()` 校验
  必须为正整数，非法直接 throw（照 `maxUploadBytes` 范式）。两条 WS upgrade
  （`/ws/mobile` 与 REST BFF 同一 `WebSocketServer`）**同源下发**，不会出现一边能发大帧一边不能。
- `src/host/server.ts` → `MobileGatewayWsHandler`：新 options 槽位 `maxPayloadBytes`。
- `src/host/ws-handler.ts`：新常量 `DEFAULT_MOBILE_MAX_PAYLOAD_BYTES = 1 MiB` 兜底；
  **`SpeechHandler` 的 audioLimit 改按真实帧上限算**（构造期与 `attachRemoteServices`
  两处都传 `this.maxPayloadBytes`）——目录 `speech-catalog` 的 `maxAudioBytes`
  从此不再虚标，`speech-transcribe` 的准入校验与目录承诺一致。
- `docs/project/INTERFACES.md` §4.1：Config 签名同步。

**怎么验**：新增用例「speech audioLimit tracks the configured ws frame limit instead of
a hard-wired 4 MiB」——`serverOptions.maxPayloadBytes = 8 KiB` 时 `speech-catalog`
回 `maxAudioBytes === 3 072`（公式 `floor((8192−4096)/4)×3`），而不是旧默认值推出的 4 MiB。

- [x] **默认行为不变（已实测，2026-11-01）**：桥重启加载新版插件后 `cordis.patch.yml` 仍是空数组
  （未配置 `maxPayloadBytes`），`dsh-companion` 发 4.26 MB 原图 → 客户端侧压到 697.0 KiB →
  一次发送成功、无错误条，`logcat` 查 `WS_CHANNEL_CLOSED|WS_TIMEOUT|请求超时|Image type|close(1009)`
  零命中。即**默认 1 MiB 兜底路径逐字节照旧**。
- [ ] 配置 `maxPayloadBytes` 后能发 >1 MiB 原图：**未验证**——本次桥跑的是默认值，没配键。
  要验需在 profile 配置里加 `maxPayloadBytes`（如 `8388608`）并重启，再由客户端发一张
  压缩后仍 >1 MiB 的图（当前客户端上限 700 KiB 永远压不到 1 MiB 以上，故此条实际依赖
  先放宽客户端 `MAX_ENCODED_IMAGE_BYTES`，或改用 REST 口径验证）。

### 二、`dsh-0.2-bridge.ts` 按链路拆分（#2）

**基于什么**：TECH-DEBT.md 行数表的 `src/host/dsh-0.2-bridge.ts` 条目（issue #2）——
2 682 行（实测 2 796）超 600 预算：重建 0.1.x `apiProxy` 面容的适配层一个文件装了
结构视图、RPC 信封、帧中枢、审批、提问、附件交接、权限目录、会话投影、模型容量九条链路。

**干了什么**：`src/host/bridge/` 十文件纯搬移（kernel-services 523 / chat 543 /
attachments 362 / frame-hub 361 / rpc 174 / host-reads 134 / models 126 /
permissions 108 / projections 87 / proxy-options 29，全部 <600 行）；
`dsh-0.2-bridge.ts` 2 796 → **594** 组装根（工厂 `createDsh02ApiProxy` 留在原地）。
两处工厂内联闭包原样包装成显式参数函数：`wireSessionRegistryRelay`（host.on
会话注册接线，frame-hub.ts）与 `createAgentResolver`（agentFor/agentForQuestions，
host-reads.ts）——函数体逐字保留，`host` 由闭包改参数；签名内联 options 类型抽出为
`bridge/proxy-options.ts` 的 `CreateDsh02ApiProxyOptions`（语义不变）。组装根
re-export 面与拆分前逐一对应，15 处 import 零改动；7 处 `@patch` 注解随所在链路
整段搬移，`patch-discipline.spec` 断言未动照常通过。同提交删 TECH-DEBT.md 行数条目
（DEBT-001/004 的「位置」随之改指 `bridge/`）。

**测了什么**：`tsc --noEmit` 0 错；`docs:check` 全绿；bridge 相关 8 spec 110 用例绿
（dsh-0.2-bridge / frame-hub-backpressure / handoff-hardening / image-handoff /
history-projections / permission-presets / approval-timeout / patch-discipline）；
全量 80 文件 834 用例绿。

### 三、`router.ts` 按 capability 拆分（#3）

**基于什么**：TECH-DEBT.md 行数表的 `src/host/router.ts` 条目（issue #3）——
2 062 行（实测 2 094）超 600 预算，REST 路由、`/manage` 管理面、隧道装配、
幂等回放全在一个类里，新端点往里加、旧端点没人敢删。

**干了什么**：按 capability 纯搬移到 `src/host/routes/` 下八个文件
（chat 517 / shared 397 / files 414 / cloudflare 251 / settings 183 / devices 171 /
plugins 54 / registry 45，全部 <600；`shared.ts` 承载路由上下文 `RouteCtx`/
`ApiRouteCtx` 与跨块 helper，`registry.ts` 是 path → handler 的一屏总览）；
`router.ts` 从 2 094 行减到 **345 行**，只保留：imports 与选项类型、三个保留门
（免鉴权 healthz、限额配对兑换、`/manage` 鉴权门）、routes 循环分发、
`openTunnelForCommand` 一行委托、`matchJobRoute`/`decodePathSegment` re-export。
纯搬移：URL/method/status/error code/body 不变，`openapi.yaml` 未动，
路由级鉴权（`requireAdmin`/`principal`/`requireScope`）贴着原 handler。
契约测试**断言零改动**：`docs-contract.spec.ts` 的路由源读取范围从单个
`router.ts` 跟随拆分扩为 `router.ts + routes/*.ts`（拼接顺序保证鉴权锚点语义
不变），0 分歧与豁免集断言一字未动；这是本次唯一触碰的测试文件，
不改它的替代方案是把 66 条路由条件搬回 `router.ts`（≈+250 行），
与「拆出一个 `router.ts` 只做组装」的 issue 初衷相悖。

**测了什么**：`tsc --noEmit` 0 错；路由字面量旧 37 条 vs registry 33 条，
缺失 4 条全是保留门（healthz/配对兑换/manage 两态），零丢失零发明；
`job-api` 29 + `security-h6` 7 用例先行通过；全量 `vitest` 提交前复跑；
`docs:check` 通过（STRUCTURE 登记 routes/ 8 个新锚点）。
TECH-DEBT.md 同提交删掉 `router.ts` 条目（行数债消失，按「清账」规则）。

### 四、`database.ts` 按表族拆分（#5）

**基于什么**：TECH-DEBT.md 行数表的 `src/host/database.ts` 条目（issue #5）——
1 005 行超 600 预算，用户数据（根/设备/配对/回收站/幂等/审计）全在一个类里，
每加一个字段都要回到这个文件写迁移。

**干了什么**：按表族拆到 `src/host/db/` 下九个文件（依赖叶子朝上：
`secrets → audit → roots → devices → pairings`，`trash` / `idempotency` / `migrations` 独立；
跨族依赖走构造注入——`RootLookup` 只读口 + `bumpRevision` 回调，没有循环依赖），
`db/migrations.ts` 单独承载有序 forward-only 迁移；`database.ts` 从 1 005 行减到 **411 行**，
变成**组合根**：连接/PRAGMA/迁移装配 + 全部公开方法的一行委托 +
跨表族事务（`exchangePairing`，SQLite 事务挂在连接上，只有组合根能包住四张表的原子写）。
对外 API 零改动：12 处 import 原样（`WorkspaceDatabase` / `StoredRoot` /
`AuthenticatedDevice` / `TrashRecord` / `hashSecret` 全部仍从 `database.ts` 导出）。

**拆分中抓到的一个坑**：FUNC-5 的「审计与业务同生共死」用例靠
`vi.spyOn(database, 'audit')` 把组合根方法换成会抛错的桩。若把 `AuditTable` 实例
直接注入表族，事务里的审计调用会绕开这道缝，2 条用例静默变红。改法：表族依赖窄类型
`AuditSink`（audit.ts 里的函数类型），组合根注入 `(...args) => this.audit(...args)`
—— 闭包调用时才解引用，spy 拦得住，测试原样通过。

**测了什么**：`tsc --noEmit` 0 错；`docs:check` 通过（STRUCTURE 登记 9 个新锚点）；
全量 `vitest`（80 文件 / 834 用例，含全部 database spec 与 `migration-drill`）提交前复跑通过；
`retention.ts` 窄端口（duck-typing 的 `pruneIdempotency` / `pruneAudit`）不受委托影响。
TECH-DEBT.md 同提交删掉 `database.ts` 条目（行数债消失，按「清账」规则）。

### 五、`ws-handler.ts` 拆基础帧与连接策略（#4，**未达 `<600`，如实留债**）

984 → 882 行，净减 102（不含 #10 新增的 21 行，那部分见第一节）：`ws-basic.ts`（123 行）装
message/workspaces/sessions/history/attachment 五个基础帧，与 13 个域处理器同构、每连接一实例；
`ws-connection-policy.ts`（87 行）装连接上限与心跳，持 `sockets` 引用；主类保留鉴权三入口、
`handleMessage` 分发、发送/背压路径与 ping/subscribe/unsubscribe 三个连接级基础帧。
**线协议零变更**（帧名/载荷/错误码不动），security 属性保留。

issue #4 的验收写的是「只留鉴权 + 分发 + 发送路径」并 `<600` 行，而这三块实测约 430 行，
加状态机/挂载/字段脚手架约 250 行，**文件下限约 680 行 —— `<600` 在该边界下不可达**，
属 issue 估算偏乐观，不是拆分未尽。这条已连同逐项拆法写进 `TECH-DEBT.md` 的 `ws-handler.ts` 一行。
测试：ws 套件 129 用例、全量 80 文件/834 用例全绿。

### 六、文档与宣传

- 英文 README 首屏换英文宣传图（#6）：此前中英共用 `assets/promo-16x9.png`，英文读者读到第一行英文前先看到一张读不懂的中文宣传卡；文案抽进 `TEXT`，一条命令出四张（中英 × 16:9 / social），只有文字换语言。
- `AGENTS.md` 新增 §2.5「开工口径：先开 issue，再动手」——改 bug / 加新功能前先开 issue（写清现象/影响面/做法/验收），提交信息带编号，关闭贴验证证据。
- `CHANGELOG-DEV.md` 新增「消费面总览 v2.7.0 → v2.9.2」一节（跨已发版本的桥侧能力索引，不是发版条目），见下方。

### 本文档门禁

实测（2026-11-01，本机）：`tsc --noEmit` 0 错；`vitest` **80 个文件 / 835 个用例全绿**
（#10 新增 audioLimit 跟随用例）；`docs:check` 四段全过（12 文档 / STRUCTURE 115 锚点 /
INTERFACES 87 锚点）；双产物 build 成功。

## 消费面总览 · v2.7.0 → v2.9.2（2026-10-31，**跨已发版本，不是新发版条目**）

> **这一节只记桥侧事实**：本仓新增了哪些能力、给出了哪些接口、修了哪些缺陷。
> 「客户端该怎么做」不在本节范围内 —— 每个客户端有自己的界面与取舍，由各自判断。
> 已知的消费方（`dsh-companion` Android、`dsh-companion-harmony`）已收到同步说明。
>
> **为什么标题不写「未发布」**：它整理的是 **已经发出去**的十一版（2.7.0 → 2.9.2），
> 没有任何未发布内容。`scripts/release.sh` 在找不到 `.release-body-<VER>.md` 时会兜底取
> 本文件**顶部 60 行**当 Release 正文 —— 若这一节顶着「未发布」且排在最前，下一次发版
> 就会把这份历史总览当成新版本说明发出去。因此标题带「跨已发版本」标记，且下一次发版前
> **必须**补一份 `.release-body-<VER>.md`（见 `RELEASE.md`）。

这一段跨 11 个提交标签，并非一次发版；把它们并成一份**从消费方视角**的清单，
是因为各版 CHANGELOG 条目是按「为什么这么改」写的，对「我能用上什么」不友好。

### 新增的接口

**REST BFF（v2.8.0，只增不改，九条路径）**

| 领域 | 端点 |
|---|---|
| 分块上传 | `POST`/`GET …/attachments/uploads`、`GET`/`DELETE …/uploads/{uploadId}`、`PUT …/uploads/{uploadId}/chunks/{index}`、`POST …/uploads/{uploadId}/complete` |
| 定时任务 | `GET`/`POST /chat/schedules`、`PATCH`/`DELETE /chat/schedules/{id}` |
| 官方语音 | `GET /chat/speech/catalog`、`POST /chat/speech/transcriptions`、`PUT /chat/speech/config` |

**子会话历史（v2.9.0，只读窄口）**

`GET /chat/sessions/{leadSessionId}/subagents/{subagentId}/messages`（参数 `beforeSeq` / `maxMessages`，
响应结构与 `listMessages` 同形）。授权两步：Lead 对设备可见 + 内核投影背书成员关系。

### 新增的能力位

`attachment-chunked-upload-v1` / `chat-schedules-v1` / `speech-transcription-v1`（v2.8.0）、
`subagent-history-v1`（v2.9.0）。名字已定稿，不可改名或加别名。

其中两个**按运行时宿主服务剔除**：宿主没有 `ctx.schedule` 不发 `chat-schedules-v1`，
没有 typert Gateway 不发 `speech-transcription-v1`。即「探测不到」是正常结局，不是故障。

### 新增的字段

- `Model.contextWindow` / `maxTokens`（v2.7.0）：目录里每个模型会并发查一次
  `llm.resolveModelInfo`，按 `provider + model` 缓存 10 分钟，**失败不缓存**；
  内核自己给了值就不覆盖。
- `POST /chat/sessions` 的 `reuseBlank`（v2.7.0）：省略 / `true` → 优先复用同工作区的空白会话
  （跳过 preset 不匹配的空白）；`false` → 强制新建。省略时请求体与旧版逐字节相同。
- WS `session-create` 的 `workspaceId` / `agentPreset` / `reuseBlank`（v2.8.1）：
  带 `workspaceId` 走 `createSessionInWorkspace`，否则仍走 `rootId` + `cwd`。
- 首屏 `history` 附带 `projections`（v2.8.1）：只在**不带 `beforeSeq`** 时附带，
  翻页刻意不带（那一帧有 1 MiB 上限）。
- `Device.platform` / `model` / `nameSource`（v2.6.1 起生效，schema 早已声明）。

### 传输层承诺（v2.8.1，`/ws/mobile`）

这三条此前只写在文档里，本轮补进实现：

- **心跳**：每 30 s ping，连续两个周期未回 pong 即 `terminate()`（用 terminate 不用 close ——
  对端已不在，优雅挥手没人收）。
- **连接上限**：默认 32，判定在 Upgrade **之前**，超出回 HTTP `429` + `Retry-After: 5`；
  鉴权先于计数，未鉴权请求不占名额。
- **背压告知**：发送队列 512 帧，溢出时优先丢**可重建帧**（`event` / `tasks-updated` /
  `goal-updated` / `session-title-changed` / `queue-item-updated`），应答帧一律不丢；
  排空后补发 `connection-resync-required`，载荷 `{dropped, reason:'backpressure'}`。

### 修的缺陷

- **审批决策恒 409**（v2.8.2）：`ApprovalBridge` 把结算句柄塞在 `payload.rpcId`，
  而 `FrameHub.push` 会给每条帧新造一个外层 `rpcId` 当信封 id，适配层记错了那一层 →
  决策时按 `respond()` 查表查不到 → `accepted:false` → 409。修法是 `captureApproval`
  优先取 `payload.rpcId`，外层 id 仅在 payload 没带时兜底。其余把外层 id 当**事件 id**
  的消费点一律没动（那正是它该被新造的用途）。
- **发文件永远 400/500**（v2.7.1）：内核 `resolveAgent()` 返回的是 `{agent}` / `{error}`
  包装对象，桥此前直接当 Agent 用，`agent.session.header.origin` 变成
  `undefined.header.origin`，报错点在消费侧所以栈里看不到桥的位置。修法是识别包装形状，
  成功解 `.agent`、失败**原样抛 `.error`**（保留内核稳定 code），并保留裸对象兼容。

### 一处已知的接口事实（不是缺陷，但值得写明）

`POST /chat/sessions/{sessionId}/attachments`（**单条**附件）的请求体上限是
`readJson(req, 24_000_000)` —— **24,000,000 字节**，收的是 base64。
base64 膨胀 4/3，所以单条路径的原始文件实际上限约 **17.2 MiB**。
超过这个体积不是「桥拒绝得莫名其妙」，而是**该走分块上传**（上限 256 MiB，块大小
1 MiB 由服务端在开票响应里回传）。此前这条上限从未写进对外文档。

### 本文档门禁

实测（2026-10-31，本机）：`tsc --noEmit` 0 错；`vitest` **80 个文件 / 834 个用例全绿**；
`docs:check` 四段全过（12 文档 / 39 tasks / 9 ADRs / STRUCTURE 84 锚点 / INTERFACES 87 锚点）；
双产物 build 成功（host `lib/index.js` 628.64 kB、client `lib/client.cjs` 772.91 kB）。

## v2.18.0 · issue #26 完工检修：白名单第二维、幂等/超时/取消三修、设备撤销即时生效（2026-11-19）

> 触发：用户要求「把代码再检查一遍，对照移动端协议的功能看看，自己看看
> 有遗漏或者 bug 方面检修一次」。三份只读审计（内核调用面 / 换源回归 / 功能对照）落地成 11 处
> 修复，全部带回归用例。**线上可见的是安全与可靠性，不是新功能。**

- **S1（严重）kernel-call 缺授权根维度**：白名单原先只有一维 `scope`，而桥用的是 owner peer
  ⇒ 内核自己的 `remoteAccess.allows()` 对 owner 恒真，于是默认配对设备（`chat.read`）能跨授权根
  读 `session/state`、`session/search` 与会话级 `messageFeedback/*`。修法：白名单条目加
  `sessions`/`filtersSessions` 第二维，执行侧注入 `KernelCallGuard.sessionVisible`
  （= `chat.isSessionAuthorized`）：不可见一律 `chat/session-not-found` 且**不碰内核**，
  `session/search` 结果逐条过滤（`hasMore` 不变）。同批把 `session/workspacePathApplications`
  移出白名单 —— `chat.read` 即可拿任意宿主绝对路径做存在性探测。
- **M1 幂等串台**：键加 endpoint（`kernel-call:<principal>:<endpoint>:<callId>`）、只缓存成功
  （瞬时失败可重试）、24 h 窗口改由读取侧判（清理器此前在生产上没有调用方）。
- **M3 `plugin-install-status` 的 `installId` 无来源**：帧层加 `requiredPayload`，`plugin-install`
  把 `installId` 落到 `options.requestId`，缺参回 `BAD_REQUEST` 而不是把 `undefined` 送进内核。
- **M4 设备撤销/降权对已建连接不即时生效**：`handleMessage` 每帧复核 principal（`refreshDevicePrincipal`），
  撤销即 `close(4001,'Device revoked')`；kernel-call 是后果最重的面（`settings.write` 可装插件）。
- **R1/R2 降级失效（换源回归）**：`permissionPresets.catalog` 与 `userQuestions.answer` 的
  「服务缺席」判据只认 `gateway/service-unavailable`，端点不在目录时抛的是
  `kernel/endpoint-unknown` ⇒ 500。修法：`isKernelServiceUnavailable` 两个码都认，
  `questionAnswerOutcome` 把后者归到 `'unavailable'`。
- **R3 空目录不回退**：apply 期目录为空时不再当作「有网关但什么都没有」，而是回退进程内传输 ——
  否则登记表未就绪会让所有换源入口集体 `kernel/endpoint-unknown`。
- **L1/L2/L4 语义修正**：`cancel()` 只对声明了 `cancellation` 的端点生效（其余回 `call/not-found`，
  不再假装已取消）；单次调用 30 s 硬上限（`call/timeout`）；`ws-kernel-frames.ts` 的 callId
  注释改为与实现一致（requestId 只是可读前缀，不承担唯一性）。
- **验收**：`npx tsc --noEmit` exit 0；`npx vitest run` **92 文件 / 1 001 用例全绿**；
  `pnpm docs:check` 三段全绿（STRUCTURE 134 / INTERFACES 145 锚点）；新增坑位两条
  （`端点缺席 ≠ 服务缺席`、`幂等表：键不带端点、失败也落表、窗口只靠清理器`）。
- **补遗（同一批）**：①补上换源里唯一没被端到端覆盖的分支 —— `sessions.history` 的
  `beforeSeq` → `session/page`（断言 `throughSeq` 来自 follow 的 `cursor`、快照自带投影时不再多打一次
  RPC），这条覆盖是审计给的 P0；②把「要不要做图片交接」的判定收敛到 delta 10 的唯一出处
  `handoffKeepsMessageDeliverable`（`bridge/attachments.ts` 原先自己写了一份等价判断，属双份真相）。
- ⚠️ **真机未跑**：本批改的是授权/幂等/取消语义，单人无第二台设备与内核 CLI 会话，
  6 项真机清单**仍未执行**；「已修」只表示单测与类型门禁通过。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 9：`chat-adapter.ts` 按端点族拆分（issue #26 / MOB-013，2026-11-19）

> 承接旧 issue #9。`src/host/chat-adapter.ts` 2 110 行，是本仓最后一笔「用户可见行为全在一个
> 文件里」的债（`TECH-DEBT.md` 台账在册）。本阶段**纯搬移、零行为变化**：不新增/删除任何端点、
> 不改任何 wire schema、不改任何一行 `tests/` —— 唯一的目标是让六个模块都回到 600 行预算内。

- **为什么是现在**：阶段 3a–8 一直在改这个文件（换源、delta 透传、流式附件、命令面 …），
  每天多一处「改 A 必须读完整 2 110 行」。拆分放在换源收口之后，失败可归因（行为若有变化，
  只可能是搬错了，不可能是内核换源带来的）。
- **新布局**（`wc -l` 实测，全部 ≤600）：
  `src/host/chat-adapter.ts` **92**（装配根）+ `src/host/chat-contracts.ts` **570**（契约面）
  + `src/host/chat/access.ts` **555** / `sessions.ts` **515** / `hitl.ts` **374** /
  `content.ts` **204** / `models-commands.ts` **163**。
- **搬移手法**：每族一个 `export const xxxMethods = { async m(this: ChatAdapterInternals, …) { … } }`
  对象（方法体逐字搬运，只把缩进适配、并在首参位置加 `this` 标注），装配根 `Object.assign` 到
  `DshChatAdapter.prototype`。`ChatAdapterInternals`（`chat-contracts.ts`）汇总五个 `*Methods`
  接口 + 各家族的 `*InternalMethods` + 四个私有字段的 `this` 视图。
- **公开面没有变宽**：13 个原 `private` 辅助（`requireSession` / `rememberVisibility` /
  `commandAgent` / `captureApproval` / `hasPendingApproval` / `reusableBlankId` / `blankSession*` /
  `requireWorkspace` / `visibleWorkspaces` / `requireAuthorizedRoot` / `authorizedRoots` /
  `sessionRootId`）只出现在 `ChatAdapterInternals` 与各家族的 `*InternalMethods` 上，
  **不进** `interface DshChatAdapter` 的合并声明；类名、构造签名、公开方法签名逐字不变，
  31 个 `src/` + 25 个 `tests/` 导入方一行未改。
- **导出面只增不减**：旧文件 34 个导出全部仍可从 `src/host/chat-adapter.ts` 导入
  （`export *` + 具名 re-export）；新增 12 个是**可见性放开**（`ChatAdapterInternals`、
  `isRecord` / `matchRoot` / `approvalRisk` / `clampInt` / `principalKey` / `DEFINITION_TO_BUILTIN` /
  `SESSION_VISIBILITY_*`、三个 `Dsh*Summary` 类型），不构成新契约。
- **验收**：`npx tsc --noEmit` exit 0；`npx vitest run` **92 文件 / 987 用例全绿**、**未改任何
  `tests/` 文件**；搬运校验脚本逐块归一化比对 **65 项一致 / 0 项不一致**（49 个类方法 +
  10 个家族内 helper + contracts 顶层 478 行 + 5 个纯函数；允许差异仅「去 `private`、加
  `this: ChatAdapterInternals`、对象成员末尾逗号」三种）；类头块与原 484–518 行**逐字节相同**
  （`sessionVisibility` 的 2 秒 TTL 长注释原样保留）；导出面比对 **0 缺失**。
  运行时经 `tsx` 导入装配根：17 个值导出、`DshChatAdapter` 是 class、prototype 49 个方法 + 构造。
- **文档同批**：`STRUCTURE.md`（装配根描述 + 新增 `chat/` 目录与 6 个文件锚点 + 量级表）、
  `INTERFACES.md`（§4.5 改为「装配根 + 五族」并列出家族↔方法映射，5 行锚点改指新文件、
  新增 7 行锚点）、`TECH-DEBT.md`（按「债务消失即删条目」移除 chat-adapter 行，上表现存 10 个）、
  `STATUS.md` / `TESTING.md` / `ROADMAP.md`（`MOB-013` → done）。`docs:check` 双向锚点零差异。
- **未做**：真机（本阶段无行为面，wire schema 一行未动）；Kotlin SDK 无改动。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 8：删掉只回 `NOT_IMPLEMENTED` 的 5 个声明（issue #26，2026-11-19）

> 阶段 1 把所有帧收进类型系统时，有 5 个客户端帧**声明了但没有行为**：`search` / `directories` /
> `defaults` / `set-default` / `queue-update` —— 它们回结构化 `NOT_IMPLEMENTED` + REST 兜底指引。
> 阶段 8 删的是**声明**，不是功能（功能本来就没有）。

- **为什么删**：声明一个永远不工作的帧，等于把「能力暂缺」当成承诺 —— 客户端按词表生成入口，
  用户点到一个只会报错的按钮；而 `NOT_IMPLEMENTED` 与 `UNKNOWN_TYPE` 的区分，只有对「同一个帧
  既可能暂缺、也可能真的能用」才有意义。这 5 个帧在内核里连通道都没有（`directories` 更是与
  「仅授权根可见」的安全模型冲突，浏览改用 `file-list`），所以词表里不该有它们。删掉后它们与
  拼错的帧同路，回 `UNKNOWN_TYPE`（`message` 为 `Unknown frame type: <type>`）。
- **`src/host/ws-protocol.ts`**：`ClientFrameType` 删 5 个成员（88 → **83**）；`ServerFrameKind`
  一个不动（**84**）。
- **`src/host/ws-handler.ts`**：`KNOWN_UNSUPPORTED_FRAMES` 从 5 条变**空表**
  （`Readonly<Record<string, string>> = {}`）。表保留而不是整段删掉，理由写在注释里：它是
  「下一个真的需要降级指引的帧」的挂点；查询分支仍在，空表时自然全部落到 `UNKNOWN_TYPE`。
- **契约**：`docs/api/asyncapi.yaml` 的 `MobileClientFrame.properties.type.enum` 删 5 项
  （88 → 83，与联合类型双向零差异；去重 123 → **118**）；channel 描述里
  「Declared but not backed by this kernel build」整段改写为「Removed in stage 8」，并保留插件族
  那段（它们仍可能回 `NOT_IMPLEMENTED` —— 缺的是连接/宿主能力，不是内核没通道）。顺带修正一处
  **既有**的过度表述：`error` 帧并非都带 `requestType` —— 分发前的拒绝（`UNKNOWN_TYPE` /
  `INVALID_FRAME` / `MISSING_TYPE`）没有处理器可署名。这不是本阶段引入的，但本阶段第一次依赖它
  （测试按 `message` 匹配），所以写进契约。
- **文档**：`docs/project/API.md` 删 `search` / `queue-update` 两整行，`agent-presets` 合并行收回
  `defaults`/`set-default`、目录行收回 `directories`（保留 `file-list` 指引），表后加一段
  「阶段 8 删掉的声明」；服务端表 `workspaces/sessions/history` 括注同步；
  待办第 2 条改为「这三个帧名已从词表删除」。
- **测试**：`tests/mobile-ws.spec.ts` 原「5 个帧都回 NOT_IMPLEMENTED」用例改写为
  「5 个已删名字按 `message` 断言 `UNKNOWN_TYPE` + `plugin-catalog` 仍断言 `NOT_IMPLEMENTED` 且带
  `requestType`」—— 两个方向都钉住：词表真的窄了，而「声明了但缺能力」的语义没被误删。
- **验收**：`npx tsc --noEmit` exit 0；`npx tsx scripts/check-project-docs.ts` 三段全绿
  （12 文档 / 53 tasks / 10 ADR；STRUCTURE 127 锚点 / INTERFACES 143 锚点；README 双站 + CHANGELOG），
  其帧对账段（`ClientFrameType` ↔ AsyncAPI enum 双向）零差异，client **83** / server **84**；
  `npx vitest run tests/mobile-frame-contract.spec.ts tests/mobile-ws.spec.ts` **122 例全绿**
  （22 + 100）。**未做**：真机（本阶段无行为面）；Kotlin SDK 无改动 —— 本仓 `grep` 证明 SDK 里本就
  没有发送这 5 个帧的入口，删的是服务端词表里从没被 SDK 用过的名字。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 7：补齐插件与排程帧（issue #26，2026-11-19）

- **帧词表**（`src/host/ws-protocol.ts`）：客户端 +11 → **88**（插件六：`plugin-detail` /
  `plugin-install-status` / `plugin-remove` / `plugin-update` / `plugin-versions` /
  `plugin-registries`；排程五：`schedule-create` / `schedule-edit` / `schedule-view` /
  `schedule-run` / `schedule-delete-inactive`）；服务端 +15 **同名应答** kind → **84**。请求
  与应答共用词表，`data` 统一为 `{ok:true, value}` 或 `{ok:false, error:{code,message}}`
  （可带 `requestId` 回显）—— 客户端一个解包函数通吃。`docs/api/asyncapi.yaml` 两个 enum 与
  `docs/project/API.md` 两张帧表同步。
- **不抄第二套插件语义**：`src/host/bridge/kernel-allowlist.ts` 新增 `KERNEL_FRAME_CALLS`
  （帧 → 端点的唯一映射，十个插件帧 → `pluginManager/*`）与 `kernelFrameCall()`；白名单从
  14 扩到 **24** 条（`pluginManager` 读五条 `settings.read`、写五条 `settings.write` ——
  `inspect` 收任意 spec 会出网，故按写权限放行）。新处理器 `src/host/ws-kernel-frames.ts`
  经**同一个** `KernelCallService` 执行，于是「默认拒绝 / 设备 scope 判据 / 在飞表 / 幂等」
  与 `kernel-call` 帧完全同源。
- **排程五帧直通**：`src/host/ws-schedule.ts` 加 `SCHEDULE_PASSTHROUGH`，`{request}` 原样进内核
  `schedule/create|edit|view|run|deleteInactive`，不再做 0.2.1 ↔ 0.2.2 的形状折算（那两条折算只
  属于旧的 `schedule-update`/`schedule-delete`）。内核拒绝走**结果帧** `ok:false` 而不是 `error`
  帧：这五条是请求-应答，客户端按 kind 找回调。
- **旧帧升级**：`plugin-catalog` / `plugin-inspect` / `plugin-install` / `plugin-settings` 从
  `KNOWN_UNSUPPORTED_FRAMES` 的 `NOT_IMPLEMENTED` 兜底改为真实现；未协商 `dshrb-v1` 或宿主没有
  内核服务时仍回 `NOT_IMPLEMENTED`（与 `kernel-call` 面同一判据），因此老客户端行为不变。
- **测试**：新增 `tests/ws-kernel-frames.spec.ts`（8 例：帧表全覆盖、`installId → requestId`
  改名、帧内记账键不进内核参数、`ok:false` 透传、帧表端点必在白名单）与
  `tests/ws-schedule-passthrough.spec.ts`（8 例）；`tests/mobile-ws.spec.ts`
  95 → **100 例**（真连接上跑通 `plugin-catalog`，并钉住「未协商 dshrb-v1 ⇒ NOT_IMPLEMENTED
  而非 UNKNOWN_TYPE」）。
- **验收**：`pnpm check` 全绿（92 文件 / 987 用例）；`docs:check` 帧对账 client 88 / server 84
  双向零差异。**未做**：REST 响应逐字段快照对比与 6 项真机清单（本机无真机、无内核 CLI 会话）。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 6：契约同步与跨仓（issue #26，2026-11-19）

> 阶段 5 把通用调用面做出来，这一阶段把它**在四处说清楚**：本仓契约（AsyncAPI / API.md）、
> Kotlin SDK、姊妹仓 App、以及坑位索引。**OpenAPI 一行未动** —— 本阶段不新增任何 REST 端点，
> 通用调用面只存在于 `/ws/mobile` 的 `dshrb-v1` 子协议上。

- **本仓契约**：`docs/api/asyncapi.yaml` 两个 enum 各加两个成员、新增 4 个 `components.schemas`
  （`KernelCallFrame` / `KernelCallCancelFrame` / `KernelCallResultFrame` / `KernelEndpointsFrame`）
  与一段「Kernel-call plane (sub-protocol `dshrb-v1` only)」说明；`docs/project/API.md` 帧表补四行、
  能力位 `kernel-call-v1` 判据改为「白名单 ∩ 内核目录 非空」、并写明 `kernel-call-result`
  为什么**不回显** `requestId`（它自带客户端铸的 `callId`，再注入会变成两条互相矛盾的配对通道）。
- **Kotlin SDK**（`kotlin-sdk/…/MobileGatewayClient.kt` 444 → **779 行**）：四帧 + `MOBILE_PROTOCOL_KERNEL
  = "dshrb-v1"` 进子协议清单（**首项仍是 `dsh-mobile-v1`**，握手回执不变）、`supportsKernelCall()`
  读 `hello.capabilities`、`awaitKernelEndpoints()`、`callKernel(endpoint, args, callId)` /
  `cancelKernelCall(callId)`；三个前置条件（收到 hello / 有能力位 / 目录已到）都在**发帧之前**判，
  缺一抛 `IllegalStateException`，不静默挂起。`args` 为空时**整段省略**该键（序列化成 `null`
  或 `{}` 会被服务端按形状错误拒）。`MobileGatewayException` 加 `callId` 字段（这组帧不靠 requestId）。
- **姊妹仓 `dsh-companion`**：`WsFrames.kt` 加两客户端帧两服务端帧、`WsSubprotocol` 追加 `dshrb-v1`、
  `BridgeCapabilities.supportsKernelCall`、新增 `KernelCallClient`（自建 `callId → Deferred` 配对表，
  不用既有 router —— 桥不回显 requestId，router 只能按 kind 串行匹配，也支持不了并发取消）、
  设置页「内核调用」节（缺能力位时**整节不组合**，连标题都不出现）+ 中英文案 20 条、单测 +21 例、
  测试计数同步为 93 类 / 991 例。
- **坑位**：`docs/project/PITFALLS.md` 加 5 条（白名单是唯一执法点 / owner peer 没有设备概念 /
  服务方法 ≠ 内核端点 / agent scope 会隐式 resume 冷会话 / `workspace/follow` 会被 remoteAccess 过滤），
  `AGENTS.md` §6 索引同步（双向机检）。其中第 4 条**如实写明缺口**：门面 `agentPresets.select`
  的「先 `agentFor`」目前没有专门用例认领，动它前先补 fake-host 用例。
- **验收**：`pnpm check` exit 0（90 文件 / 969 用例，无新增 TS 用例 —— 本阶段改的是契约与 SDK）；
  `docs:check` 12 文档 / 53 tasks / 10 ADR / STRUCTURE 126 锚点 / INTERFACES 139 锚点；
  Kotlin SDK 侧 `bash ./gradlew --offline compileKotlin` BUILD SUCCESSFUL + 一次性探针实测序列化形状；
  姊妹仓 `bash scripts/build.sh :app:testDebugUnitTest` BUILD SUCCESSFUL（含 `TestCountsTest`
  与 `ArchitectureGuardTest`）、`docsCheck` 通过（STRUCTURE 181 / INTERFACES 187 锚点）。
- **未做**：6 项真机清单（本机无真机）；`dsh-companion` 的改动**未提交、未推送**，留在工作树等用户决定。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 5：通用内核调用面（issue #26，2026-11-19）

> 前四批换源把桥里 31 条内核语义入口改成走内核端点。这一阶段把「以后新增的内核端点
> 怎么被手机调用」一次做对：**白名单 + 描述符**，而不是再造 35 个手抄入口。
> 手机协议仍然零改动 —— 新能力靠 `dshrb-v1` 子协议协商，老 App 的连接上这四个帧名不存在。

- **`src/host/bridge/kernel-allowlist.ts`（205 行，唯一执法点）**：`KERNEL_ALLOWLIST` 14 条
  unary 端点（`session/search`、`session/state`、`session/canOpenWorkspacePath`、
  `session/workspacePathApplications`、`messageFeedback/list|put|delete`、`workspace/pinSession|unpinSession`、
  `session/initializeDefaultModel`、`productAnalytics/enabled`、`pluginMarket/search|listIndexes|readEntryDetail`），
  每条带设备 scope；`KERNEL_DENIED_NAMESPACES` 钉死 terminal / sandbox / dynamicCordisRunner /
  workspaceFiles / fileUploads / settings / credentials / account / liveshareShares / cuaAccess /
  forgePanel / agentTeams；`authorizeKernelEndpoint` **先默认拒绝、再查 scope**，且拒绝对
  「内核有这个端点」与「内核根本没这个端点」输出**同一条**错误（`METHOD_NOT_ALLOWED`）；
  `singlePathViolations()` 兑现「白名单 ∩ 已有 35 入口 = ∅」的机检。
- **`src/host/bridge/kernel-call.ts`（262 行，执行器）**：授权 → 幂等回放（键
  `kernel-call:${principal.id}:${callId}`，24 h）→ 同 `callId` 在飞行拒绝（`call/in-flight`）→
  目录查找（`kernel/endpoint-unknown`）→ 本地参数校验（`gateway/arguments-invalid`，一个字节都不发给内核）
  → `invoke` / `stream` → 归一错误。流式端点收集到 64 帧并带 `truncated`；取消与中止结算为
  `call/cancelled` 且**不进幂等**（重试应真的重试）。
- **四个新帧**：`kernel-call` / `kernel-call-cancel`（客户端 75 → 77）、`kernel-call-result` /
  `kernel-endpoints`（服务端 67 → 69）；`kernel-call-result` 与 `kernel-endpoints` 加进
  `REQUEST_ID_ECHO_EXCLUDED`（结果帧按客户端自铸的 `callId` 关联，再注入 `requestId` 会变成两条
  互相矛盾的配对通道）。`asyncapi.yaml` 补四个 schema 与一个 channel 段，`API.md` 补两表四行。
- **子协议门控**：`WS_PROTOCOL_DSHRB = 'dshrb-v1'`；服务端按**客户端声明**的清单判定
  （`ws-handler.ts` 的 `offersKernelSubprotocol`），握手回执仍是 `dsh-mobile-v1`。
  `ws-kernel-call.ts`（131 行）每连接一套（取消与在飞行表天然隔离），`hello` **之后**推一帧
  `kernel-endpoints`（白名单 ∩ 目录）—— 顺序不能反，客户端按首帧判协议版本。
  未声明 `dshrb-v1` 的连接发这两个帧只会拿到 `NOT_IMPLEMENTED`（不装作没看见，也不改能力面）。
- **能力位 `kernel-call-v1` 开始发**：内核网关与连接服务都在**且**白名单里至少一条在内核目录中；
  只是目录非空**不发**（「能调但每次被拒」比不声明更糟）。
- **测试**：`tests/kernel-allowlist.spec.ts` 10 例、`tests/kernel-call.spec.ts` 14 例、
  `tests/ws-kernel-call.spec.ts` 11 例、`tests/mobile-ws.spec.ts` 新增 3 例端到端
  （hello→目录顺序、白名单外的端点、老连接 `NOT_IMPLEMENTED`）、`tests/kernel-endpoints.spec.ts` +1；
  `SECURITY.md` 的断言 1/2/3 各换成能跑红的具体用例名。
- **未做**：REST 响应逐字段快照（本阶段无 REST 改动）与 §1.4 的 6 项真机清单。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 4：delta 收口 + 永久留桥登记 + 门面瘦身（issue #26，2026-11-19）

> 换源四批（3a~3d）做完之后，桥里剩下的每一行都应该有理由。这一阶段把那 11 条理由
> 逐条**命名**、把 4 条永久留桥**登记**、把门面**瘦到预算内**。手机协议仍然零改动。

- **新增 `src/host/bridge/kernel-deltas.ts`（263 行）**：11 条 delta 各一个纯函数 ——
  `visibleSessionItems`（过滤 `origin==='subagent'`）、`withSystemTrust`（补 `trust:'system'`，
  Android 严格解码缺字段就整份列表开不了）、`providerActivity`/`markProvidersActive`（`active` 标记）、
  `capacityPatch`（容量字段，来自 `llm.resolveModelInfo` 而非端点）、`agentScopeSkip`（冷会话短路）、
  `historyAddress`（子会话地址）、`historyPageQuery`（`beforeSeq` → `session/page`）、
  `pickProjections`（投影回退兜底）、`stripKernelUnsupportedFields`（摘 `locale`）、
  `handoffKeepsMessageDeliverable`（纯文本模型的图片交接）、`questionAnswerOutcome`/`questionAnswerTerminal`
  （四种错误码映射）。逐条断言在 `tests/kernel-deltas.spec.ts`（14 例）。
- **新增 `src/host/bridge/kernel-views.ts`（429 行）**：换源后的端点视图整体搬出门面
  （`listSessions` / `readSessionHistory` / `promptSession` / `uploadAttachment` / `readAttachment` /
  `readSessionModels` / `listWorkspace` / `listAgentPresets` / `readLlmProviders` / `readLlmModels` /
  `readPermissionCatalog` / `listQuestions` / `answerQuestion`），语义逐条照搬。
- **新增 `src/host/bridge/kernel-contracts.ts`（474 行）**：`kernel-services.ts` 里那 16 个 `*Like`
  结构类型与 `Dsh02HostServices` 整体搬过去 —— **只放类型不放行为**。`kernel-services.ts`
  592 → **122 行**，只剩 `optionalService` / `userQuestionsOf` / `toUserQuestionView`
  （即 4 条永久留桥的支撑函数），并 `export type { … } from './kernel-contracts.ts'` 保持旧 import 路径可用。
- **门面 775 → 304 行**（目标是 ≤450）：只剩路由表 + `call()` 超时信封 + 4 条永久留桥
  （`respond` / `userQuestions.cancel` / `readHandoffImage` / `uploadAttachmentStream`）。
  `TECH-DEBT.md` 里 `dsh-0.2-bridge.ts` 这一行进预算内后**按「债务消失即删条目」移除**（表从 12 → 11 行）。
- **4 条永久留桥登记**：`ADR-0010` 状态改 `accepted` 并加落地登记表（每条：内核为什么顶不上 /
  可证伪断言 / 认领测试）；`SECURITY.md` 新增 §内核端点归一 —— 4 条永久留桥与 5 条可证伪断言。
  新增认领测试 `tests/dsh-0.2-bridge.spec.ts` ›「cancels a bridged front-of-house question through
  userQuestions.cancel」（此前 `userQuestions.cancel` 没有专门用例）。
- **机检「门面不持有端点名常量表」**：`tests/kernel-deltas.spec.ts` 用 TypeScript AST 扫门面 ——
  数组字面量里直接写端点名、或对象属性值直接是端点名，凑出 ≥2 个就算违规；箭头函数体跳过
  （端点名作为**调用参数**出现是正常写法，被误判过一次）。
- **验收**：`pnpm check` 全绿（87 文件 / 930 用例）。**未做**：REST 逐字段快照相等与 6 项真机清单
  （本机无真机、无内核 CLI 会话），与 3a~3d 同样标注为未完成，不作为「已验证」宣称。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 3d：附件/prompt/models/userQuestions 换源（issue #26，2026-11-19）

> 第四批换源，也是 3a~3d 里语义最重的一批。**手机协议零改动**。

- **换源**：`sessions.uploadAttachment` → `fileUploads/upload`（scope=agent，`agentId` 装会话 id）；
  `sessions.readAttachment` → `session/attachment`；`sessions.prompt` → `session/prompt`；
  `sessions.models` 的两次读 → `session/modelCatalog` + `session/projections`；
  `userQuestions.answer` → `userQuestions/answer`。
- **`prompt` 删掉一处与内核重复的绑定**：桥此前在调用前后自己做
  `fileUploads.bindPrompt` → `binding.commit()`，而内核 `session/prompt`
  在 `commands.prompt` 里**已经**做了同样的事（`using binding = …bindPrompt(); …; binding.commit()`）。
  双重绑定会把同一批凭证绑两次、commit 两次 —— 换源时**删掉桥这份**。
  桥仍保留：`requestId` 铸造（内核必填）、`locale` 摘除（内核入参严格）、
  纯文本模型的图片交接改写（`handoffImagesForTextOnlyModel`）。
- **`readAttachment` 的两层判定留桥**：内核 0.2.2 的 `session/attachment` 只拿
  「完整五字段 ref」并**不校验引用关系**（KDoc 原文：neither Session existence nor its
  image references are checked）⇒ `resolveImageRef` 补齐 ref 与「必须是本会话历史引用过的图」
  这两层仍由桥承担，App 契约（只带 `attachmentId`）不变。
- **`models` 的冷会话唤醒与选择语义留桥**：`resolveAgent` 仍是读模型目录前的前置
  （插件的命令发现依赖这一步把 Agent 唤醒）；`current = selection.next ?? selection.lastUsed ?? default`
  与 `enrichModelGroups` 的容量补齐照旧 —— 两条都不是端点能给出的。
- **`userQuestions` 仍是半留桥**：`answer` 走端点，但桥的前台挂起表那半（waterfall 截住的
  阻塞式提问，内核投影里没有它）必须留着；端点在 `continued` 里找不到 `callId` 时
  **返回 `false` 而不是抛错**，桥据此转去问挂起表 —— 这条分支语义未改。
  服务整条缺席时端点报 `gateway/service-unavailable`，桥按「与换源前 `service === null` 等价」
  静默走挂起表。
- **`uploadAttachment` 不再在门面里预解析 Agent**：`agentId` 这个 scope lookup 就是内核
  解析身份的那条路，门面里再 `agentFor` 一次会把同一个 `resolveAgent` 跑两遍
  （回归用例当场抓到了「第二次拿到默认替身」的错位）。错误码改由内核给（冷会话上传从
  「桥的 `session/agent-unavailable`」变成内核的解析错误），属**已知行为变化**，已记进 STATUS。
- **测试**：`tests/dsh-0.2-bridge.spec.ts` 原 56 例里只有
  「binds file receipts to the prompt and commits only after it succeeds」一条**被改写**
  （它断言的正是本批刻意删除的重复绑定），改为断言「桥不再绑定、请求原样进内核」；
  其余 55 例一行未改。`tests/kernel-local.spec.ts` 目录期望扩到 31 条。
- **未做的验收**：同前几批 —— REST 逐字段快照与 6 项真机清单本机无法执行。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 3c：模型目录与预设面 6 条换源（issue #26，2026-11-19）

> 第三批换源。**手机协议零改动**：六条 REST 路径与响应形状照旧。

- **6 条换源**：`llm.providers` → `llm/listConfigurableProviders` + `llm/listProviders`（两条无参端点
  并发取，再用 id 求交算 `active`）；`llm.models` → `session/modelCatalog`（无参）；`llm.discoverModels`
  → `llm/discoverModels`（两个顶层参 `settingsNs` + `request`，**声明了 cancellation**）；
  `agentPresets.list` → `agentPresets/list`（无参，返回 `{ presets }`）；`agentPresets.select` →
  `agentPresets/select`（**scope=agent**：wire 键 `agentId` 装的是会话 id，lookup 再解析成 Agent）；
  `permissionPresets.catalog` → `permissionPresets/catalog`（无参）。
- **三个必须守住的语义（都留在桥里）**：
  1. **`trust` 字段**：内核 `AgentPresetRow` 没有它（0.2.x 取消了 system/user 之分），而 Android 的
     严格 kotlinx 解码器「缺字段即整份失败」—— 少这一个字段不是少一项，是预设列表开不了。
  2. **容量字段**：`contextWindow`/`maxTokens` 来自 `llm.resolveModelInfo`，它**不是端点**（内核没给
     `@Remote`）⇒ 只能留在桥（`bridge/models.ts` 的 `enrichModelGroups`）。**注意**：用
     `llm/discoverModels` 顶替**不等价**（它按 provider 探测，未配凭据的 provider 仍无数据）。
  3. **`agentPresets.select` 的冷会话语义**：内核端点的 `agentId` lookup 会 `resolveAgent(sessionId)`，
     即**隐式 resume 冷会话**；桥今天的 `agentFor` 抛 `session/agent-unavailable`。3c 只换传输，
     **保留**这条前置判定 —— 放开隐式唤醒改变的是「点一下就把会话跑起来」这种副作用，要单独立项。
- **`permissionPresets.catalog` 的降级照旧**：服务整条缺席时网关报 `gateway/service-unavailable`，
  新增 `isKernelServiceUnavailable(error)` 判据（与进程内传输共用同一个码），命中就给
  `FALLBACK_PERMISSION_CATALOG`，其余错误照旧上抛 —— 可选能力缺席不该让权限入口 500。
- **既有用例一行未改**：6 个 spec / 98 例全绿（含 `permission-presets` 的「服务不可注入时降级」与
  「有服务时以内核为准」两条方向用例，以及 `agentPresets.list` 的 trust 用例）。
- **未做的验收**：同 3a/3b —— REST 逐字段快照与 6 项真机清单本机无法执行；`agentPresets.select` 的
  唤醒差异已写进 `STATUS.md`，真机时重点看「冷会话点选预设」与「已启动会话点选预设」两种路径。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 3b：写侧与设置面 9 条换源（issue #26，2026-11-19）

> 第二批换源。**手机协议零改动**：九条 REST 路径与响应形状照旧，改的仍是桥内部走哪条通道。

- **9 条换源**：`workspace.create`/`rename`/`delete`/`archiveSession` → `workspace/create` 等四个
  同名端点（都是「一个 `request` 对象」的单参端点）；`settings.describe` → `settings/describe`
  （**无参端点**，走 `invokeBareEndpoint`）；`settings.mutate` → `settings/mutate`（**三个顶层参**
  `ns`/`ops`/`expectedRevision`）；`credentials.describe` → `credentials/describe`（顶层数组
  `refs`）、`credentials.set` → `{ref, value}`、`credentials.unset` → `{ref}`。
- **本批第一次实战「参数不是一个 request 对象」**：阶段 2 的封装把 wire 键从描述符取，这里只
  提供值 —— 三个顶层参写错一个键名，`assertKernelArguments` 当场在桥内拒，不会到内核才炸。
- **`kernel-local.ts` 从 payload 化改成 args 化**：原来进程内传输只接受单个 wire 键（多键直接
  抛错），3b 起的端点有 2~3 个顶层参，故改成「按描述符声明的 wire 键把参数集交给宿主方法」，
  并补 `assertWires` 做与内核 `assertExactArguments` 同一条「拒多余键」判定 —— 进程内直连没有
  那一步的话，「多传一个键」会在单测里静默通过、上线才被内核拒收。表从 11 条增到 20 条。
- **既有用例一行未改**：`tests/dsh-0.2-bridge.spec.ts` / `settings-adapter` / `approval-timeout` /
  `frame-hub-backpressure` / `handoff-hardening` / `kernel-local` 共 6 个 spec、98 例原样通过。
- **`workspace.archiveSession` 的 delta**：`stopActivity` 缺省语义仍由内核判（缺省时报
  `workspace/session-active`），桥不替它决定。
- **未做的验收**：同 3a —— 「该族 REST 响应逐字段快照相等」与「6 项真机清单」本机无法执行，
  `STATUS.md` 已标注待真机确认。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 3a：会话/工作区读侧 10 条换源（issue #26，2026-11-19）

> 第一批换源。**手机协议零改动**：REST 路径、响应形状、帧名全部照旧 —— 改的是桥内部
> 从「调宿主方法」变成「调内核端点名」。

- **10 条换源**：`sessions.list` → `session/list`（wire 键是 `_request`，不是 `request`）、
  `sessions.create` → `session/create`、`sessions.history` → `session/follow`（流式，取首帧
  snapshot；带 `beforeSeq` 时改走 `session/page`）、`sessions.projections` / `wait` /
  `selectModel` / `rename` / `fork` / `cancel` → 同名端点、`workspace.list` →
  `workspace/follow`（流式，取首帧 `baseline` 即 abort，不挂常驻 follower）。
- **保留的 delta（都写在调用点注释里）**：`list` 过滤 `origin === 'subagent'`（内核仍会列出
  内部委派会话，桥不能把它们当可打开的行交出去）；`history` 的子会话地址构造与「投影读不到
  时的兜底」；`wait` 的 `timeoutMs` 仍 +5 s（外层 RPC 超时必须比内核更宽，否则先断的是桥）；
  `workspace.list` 的 `archivedSessionIds` 空集时仍从注册表补一次（归档集合读法有回头路）。
- **新增 `src/host/bridge/kernel-local.ts`（进程内传输）**：`typertGateway` 是可选服务 ——
  裁剪过的 profile 上可能缺席，单测里更是从来没有。缺它时把同一套端点语义**直连宿主服务**
  （`createLocalKernelGateway(host)`），参数校验、错误归一、取消透传仍走 `kernel-invoke.ts`
  那一条实现。**两条传输、一套语义**：换源点只认端点名，不认走哪条路。
- **既有用例一行未改**：`tests/dsh-0.2-bridge.spec.ts` / `approval-timeout` /
  `frame-hub-backpressure` / `handoff-hardening` 共 4 个 spec、62 处 `createDsh02ApiProxy(host)`
  原样通过（78 例）。这是施工卡的硬验收项 —— 换源不许靠改断言变绿。
- **防漂移**：本地表的 `wires` 是手写的，`tests/kernel-local.spec.ts` 在本机装了内核时
  逐条比对「本地表 vs `typert.host.js` 描述符」的 wires / stream / cancellation（CI 无内核整段
  skip）。首轮就抓出一处：`session/list` 声明了 cancellation，我漏写了。
- **未做的验收**：施工卡里的「该族 REST 响应逐字段快照相等」与「6 项真机清单」本机无法执行
  （没有真机、没有可比对的上一个版本的响应快照），已在 `STATUS.md` 标注为待真机确认。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 2：描述符驱动的统一调用封装（issue #26，2026-11-19）

- **新增 `src/host/bridge/kernel-endpoints.ts`（230 行）**：把内核 Typert 登记表读成只读目录 ——
  `readTypertRegistry(reflect)`（`reflect.get('typert', false)`，`inject` 不加一行）、
  `describeKernelEndpoint(descriptor)`、`readKernelEndpoints(registry)`（字典序、去重、**永不抛**）、
  `createKernelEndpointCatalog(registry)` → `{ endpoints, byName }`、`kernelCapabilityFlags(catalog)`。
  `optional` 与内核 `acceptsMissing` 逐字一致；`jsonSchema` 是惰性投影，取值包在 try 里。
- **新增 `src/host/bridge/kernel-invoke.ts`（194 行）**：`assertKernelArguments`（本地拦下多传/漏传，
  文案与 `gateway/arguments-invalid` 与内核逐字一致）、`wrapRequestArgument`、`kernelCallSignal`
  （只对声明 cancellation 的端点透传 `AbortSignal`）、`requireKernelEndpoint`、
  `invokeKernelEndpoint` / `streamKernelEndpoint`、`kernelRpcError`（委托 `toRpcError`，错误码只有一份实现）。
- **能力位**：`kernel-endpoint-catalog-v1`（目录非空才发）与 `kernel-call-v1`（白名单未落地前恒不发）。
- **子协议位置无关**：`ws-protocol.ts` 的 `pickMobileSubprotocol` + `server.ts` 的 `handleProtocols`
  从客户端清单里挑 `dsh-mobile-v1`，不再要求它是首项；挑不出时退回原行为（回首项）再由
  `ws-handler.ts` 关 4001 —— 老客户端行为逐字不变。
- **测试**：`tests/kernel-endpoints.spec.ts` 17 例（含真实内核 224 端点自证，缺少内核时整段 skip）、
  `tests/kernel-invoke.spec.ts` 20 例、能力位 2 例、子协议 2 例。
- **手机协议零改动**：本阶段不新增帧、不改 REST 形状，也没有换源 —— 两条能力位在手机上只是个特性探测。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 1：帧词表收口（issue #26，2026-11-19）

> 九阶段的第二阶段。仍然**不动手机协议**：REST 路径零改动、帧名零改动、App 不用发版 ——
> 这一步只让「代码发的帧」与「契约声明的帧」变成同一个集合。

**现象**：`/ws/mobile` 的帧词表有两份真值，而且谁也不管谁。

- `src/host/ws-protocol.ts` 的 `ClientFrameType` / `ServerFrameKind` 是**代码视角**的联合类型；
- `docs/api/asyncapi.yaml` 的 `MobileClientFrame.type.enum` / `MobileServerFrame.kind.enum` 是**契约视角**。

实测两边对不上：起点代码 70 / 66、契约 75 / 78。更糟的是 13 个域处理器的发帧回调签名是
`(frame: { kind: string; data?: unknown }) => void` —— `kind: string` 让「发一条契约里没有的帧」
**永远编译通过**，只能等手机端把未知 kind 丢掉才发现（`PITFALLS.md` §论证要先追到消费侧 的同一类病）。
契约白名单（`scripts/check-project-docs.ts` 与 `tests/mobile-frame-contract.spec.ts` 各一份）记着
「契约里有、代码里没有」的 17 个名字，但没人认领的差额其实两边都有。

**修法**（同一提交）：

- `ws-protocol.ts` 里 `ServerFrame.kind` 收成 `ServerFrameKind`，并新增
  `SendFrame = (frame: ServerFrame) => void` 作为**唯一**发送签名：13 个域处理器
  （`ws-sessions`/`ws-hitl`/…/`ws-file-transfer` 的 `TransferSendFrame`、`ws-basic` 的 `MobileFrameSink`）
  各自的小别名全部改成从这里导入。`tsc` 随即变成帧词表的门禁：本阶段它当场抓出两处
  `{ kind: string }` 的漏网（`ws-speech.ts` 的 `dispatch` 返回值、`ws-handler.ts` 的 `MobileBasicFrames` 构造）。
- **服务端**删 11 个「声明但从没发过」的死声明、补 12 个「真发但未声明」的；**客户端**补 5 个
  （`fork` / `workspace-create` / `file-list` / `directory-create` / `directories`）。
  收口后 **75 / 67 / 去重 108**（起点 70 / 66 / 114），与契约 enum 逐条零差异。
- 两个白名单**清空**（只许变短的断言保留）；`TECH-DEBT.md` 的 **DEBT-005 按清账删除**。

**issue 的计数差一帧，按行为改正**：issue 把 `connection-resync-required` 也算进「服务端从不发的死声明」
（目标 66 / 107）。核账后发现它是**真发**的 —— `src/host/ws-handler.ts:827` 在反压溢出丢帧后用它补一条
重同步提示，`tests/mobile-ws.spec.ts:2209` 的用例正断言该帧。删掉它等于删掉一条已验收的行为，
所以保留，最终 67 / 108。issue 的验收口径（两个白名单为空、两侧零差异）不受影响，数字差异写进 ROADMAP。

**顺带清掉两处同类漂移**：`REQUEST_ID_ECHO_EXCLUDED_KINDS` 里挂着 7 个永不发生的 kind
（`question-requested` / `approval-requested` / `question-resolved` / `tasks-updated` / `goal-updated` /
`session-title-changed` / `queue-item-updated`），`REBUILDABLE_SERVER_KINDS` 里 4 个 —— 其中只有 `event`
真的可重建。两张表改成 `readonly ServerFrameKind[]` 字面量 + `Set`：以后往表里写一个非帧 kind 是**类型错误**。

**为什么 HITL 的主动推送能删**：手机端的审批/提问卡片走的是通用 `event` 帧
（`chat.approval.*` / `chat.userQuestions/*` 载荷），不是 `approval-requested` / `question-requested`
这类专用 kind —— 这两条声明从 v2.8 进契约起就没被发送过（`src/host/ws-hitl.ts` 只应答与 replay）。
删声明不影响卡片，`docs/project/API.md` 的帧表与 HITL 一节已同步改成「推送走 `event`」。

**验证**：`pnpm check` exit 0（`tsc --noEmit` 0 错 / `vitest run` **83 文件 · 866 用例全绿**
（`tests/mobile-frame-contract.spec.ts` 22 例断言集合不变）/ `docs:check` 12 文档 · 53 tasks · 10 ADR ·
STRUCTURE 117 锚点 · INTERFACES 92 锚点 / 双产物 build 成功）。**手机协议零改动**；真机未跑
（本阶段不动任何帧形状，风险面在类型层）。

## v2.18.0 · 内核端点归一（B2 全量换源）阶段 0：地基四件（issue #26，2026-11-19）

> 这是 issue #26 九阶段施工的第一阶段。本阶段**不动手机协议**：REST 路径零改动、
> 帧名零改动、App 不用发版。方案与施工卡全文在 issue #26 的正文与附录 1/2/3；
> 方向性决策见 [ADR-0010](decisions/ADR-0010-kernel-endpoint-unification.md)。

**现象**（四个地基问题，都是「以后会骗人」的类型）：

1. **CI 矩阵与 `engines.dsh` 不一致**：`package.json` 声明 `>=0.2.2-rc.1 <0.3.0`，
   而集成 job 的 `actions/checkout` 仍钉在 `687f282e`（= 0.2.1-rc.2）。
   后果不是「CI 红了」，而是**CI 假绿** —— 后续任何依赖 0.2.2 新服务的改动
   都能在这条基线上通过，而在用户机器上炸。
2. **隧道把管理面暴露到公网**：`cloudflared` 原来是**整端口转发**主监听
   （`spawn(exe, ['tunnel','--url',\`http://127.0.0.1:${port}\`,…])`），
   而管理面 `/manage/**` 与数据面同在主端口上 ⇒ 隧道一通，管理面就在公网可达。
   今天唯一挡它的是「隧道进程在跑就禁用管理面」这一条**进程内状态判据**，
   而外部反向代理 / SSH 转发绕得过去（判据 0 不知道它在跑）—— `SECURITY.md`
   的残余风险第 1 条记的就是这个实测（经裸 TCP 转发 `POST /manage/pairings` → 201）。
3. **手机状态没跟着消息走**：消息帧缺 `clientTimeZone`/`locale`，跨时区的会话
   时间显示与本地化提示不对。桥侧早已就位（`ws-basic.ts` 透传），缺的是 App。
4. **债务台账漏登 6 个超预算文件**：`server.ts` 1040 / `cloudflared.ts` 707 /
   `bff-schedule.ts` 684 / `i18n.tsx` 675 / `ws-protocol.ts` 636 / `plugin-inventory.ts` 605
   —— 台账上表只登记了 12 个超预算文件里的 6 个。按 `AGENTS.md` §3.2
   「新增超预算文件必须先入表再写码」，台账不记全，这条纪律就是空的。

**根因**：

- 问题 1 是**两个数字各自演化**：`engines.dsh` 升级时，CI 里的上游 checkout 没跟着走
  （那段注释还写着「本仓真正推荐的内核是 0.2.1-rc.2 / engines.dsh 声明 >=0.2.0-rc.2」——
  注释本身也过期了）。
- 问题 2 是**纵深防御的层次搞错了**：把「谁能访问管理面」寄托在**请求头/Host/Origin/回环地址**
  这类可伪造的信号上，然后指望「隧道在跑」这条状态兜底。但隧道把公网流量转成
  `127.0.0.1` 出站，回环判据被洗白；而外部的裸转发根本不会让桥知道「有隧道」。
  判据能修的地方已经修完了（四层），再加固就是自欺。
- 问题 4 是**台账靠手工维护**，没有「`src/` 下每个 >600 行文件都必须在表里」的机检。

**修法**（同一提交）：

1. **CI 矩阵改两档**：`profile-install` job 的 `strategy.matrix` 新增 `dsh` 轴，
   `0.2.2-rc.1` 与 `0.2.2-rc.4` 各一档（`engines.dsh` 声明区间的下界 + 上界附近各测一次），
   上游 checkout 的 `ref` 由矩阵给出，**钉 commit 不钉 tag**（tag 可移动）；
   真机 smoke 步骤开头打一行 `dsh under test: <version> (<ref>)`（矩阵展开后同名 job 有两档，
   不打标签分不出哪档过）。同时删掉那段过期注释、把 README 双站的「开发基线」改成 0.2.2-rc.4。
2. **隧道端口分离**：新增 `src/host/tunnel-listener.ts`（215 行）——
   一个**只绑 `127.0.0.1`、端口由系统分配**的独立监听，只放行两样东西：
   `/api/v1` 与 `/api/v1/**`（走同一个 `router.handle`），以及 `/ws/mobile` 的 upgrade
   （丢进**同一个** `MobileGatewayWsHandler` 实例，鉴权与连接上限完全一致）。
   其它一切 `/manage/**` 请求回 **`404 ROUTE_NOT_FOUND`** —— 不是 403：
   403 等于承认「这条路由存在，只是不给你」。进分派前还会 `delete req.headers['x-dsh-workspace-admin']`，
   于是经隧道**永远拿不到回环管理员身份**。`cloudflared` 只指向这个端口，端口号由代码定死
   （`status().tunnelPort`），`/manage/cloudflare/create` 不接受调用方指定；端口未就绪回
   `503 TUNNEL_PORT_UNAVAILABLE`，**绝不回落主端口**。
   - 为什么放行 `/api/v1/**` 而不是只放 WS：手机端用**同一个基地址**同时承载
     REST（`base + /api/v1/...`）与 WebSocket（`base + /ws/mobile`）；
     只放 `/ws/mobile` 会让经隧道的 REST 全挂。这是一条**行为取舍**，
     写在这里而不是只写在 PR 里。
   - `TunnelListener.stop()` 有一处必须踩的坑：隧道端口常年挂着手机端长连 WS，
     而 `server.close()` 的回调要等**所有连接**关完才触发 ⇒ 插件卸载会挂死。
     故 `webSockets.close()` 提前、`closeAllConnections()` 与 `server.close()` 同时发起、
     再用 1 秒兜底定时器（`unref`）收尾 —— 与主端口 `closeCurrent()` 同一教训。
3. **手机状态**：桥侧核对结论是**零改动**（`ws-basic.ts:38-70` 已在透传），
   本条只留记录，App 侧改动在姊妹仓。
4. **台账补登**：按 `wc -l` 实测补 6 行，每行写「为什么是债」+「清账阶段」；
   补登后 `src/` 下全部 >600 行文件（12 个）都已入表。顺带据实订正了两处过期描述：
   `server.ts` 那行原承诺「阶段 0.2 先拆 `listener.ts`/`socket-registry.ts` 再加隧道端口」，
   实际做法相反（把隧道端口整块抽成新文件，`server.ts` 只留 ~18 行接线），
   已用删除线标掉旧承诺并写清「债本身未清」；另发现 `DEBT-003`（「`@patch` 四要素无脚本校验」）
   早已被 `tests/patch-discipline.spec.ts` 覆盖，条目待订正。

**验证**：

- `tests/admin-loopback-escalation.spec.ts` **17 → 20 例**，新增两条互为对照：
  - `has no management route at all on the tunnel port (端口分离，issue #26 阶段 0.2)`：
    经隧道专用端口请求 `/manage/status`、`/manage/roots`、`/manage/audit`、
    `POST /manage/config/text`、`POST /manage/pairings`、`/manage/cloudflare/status`
    —— 全部 `404 ROUTE_NOT_FOUND`，**即便请求伪造了 `X-Dsh-Workspace-Admin: 1`**；
    且同一端口上带 admin 头访问 `/api/v1/roots` 得 `401 AUTH_REQUIRED`
    （钉住「隧道端口不产生回环管理员身份」）。
  - `keeps the data plane working on the tunnel port (issue #26 阶段 0.2)`：
    同一端口上 `/api/v1/healthz` 200、无令牌 401、配对取得的令牌 200，
    并且 `new WebSocket('ws://…/ws/mobile','dsh-mobile-v1')` 能握手并在 500ms 内收到
    `hello` 帧 —— 证明手机端那条链路没被端口分离切断。
- 全量 `vitest run`：**83 个文件 / 866 个用例全绿**。
- `docs:check`：12 份项目文档 / 53 个任务 / **10 个 ADR**（新增 ADR-0010）/
  STRUCTURE 117 锚点（`src/` 全部登记）/ INTERFACES 92 锚点 / 根 README 双站一致。
- **真机端到端未做**：隧道端口经**真实 cloudflared** 的连通性（含 Cloudflare 边缘的
  WebSocket 升级）尚未验证；本阶段只用裸 TCP 转发器等价模拟。

## v2.18.0 · 发版脚本的 tag 推送（issue #25，2026-11-19）

**现象**：一键发版 `bash scripts/release.sh` 跑完，**两站 Release 建好了、npm 也发上去了**，
但远端**没有** `v<ver>` 这个 tag。第 7 步「全渠道回读」才报 `gitee: tag vX.Y.Z 缺失` ——
可那已经是 npm 发布**之后**了，而 npm 的版本号不能重发。

**根因**（两个默认值撞在一起，而且两处注释互相矛盾）：

- `scripts/push-all.sh:29` 是 `PUSH_TAGS="${PUSH_TAGS:-0}"` —— **默认不推 tag**
  （手工推送时这个默认是对的：防止误推历史 tag）；
- `scripts/release.sh` 第 4 步调用它是**裸调** `bash scripts/push-all.sh` —— **没带 `PUSH_TAGS=1`**；
- 而 `release.sh` 那段注释曾写着「tag 的推法与 push-all.sh 的默认一致：**只推指向 HEAD 的 tag**」——
  与实际行为**正好相反**；`push-all.sh` 自己的用法注释倒是对的（`PUSH_TAGS=1 bash scripts/push-all.sh`）。
  两处注释互相矛盾，正是这个缺陷能活下来的原因。

**为什么没被中途拦住**：第 5 步建 Release 用的是 `tag_name=$TAG`，而 **Gitee / AtomGit 的
Release 接口不校验远端有没有这个 tag** —— Release 照建、附件照传、npm 照发，一路绿灯。
唯一会暴露它的是最后一步的回读。

**修法**（同一提交）：

1. **tag 推送是 `release.sh` 的义务，不是调用者的义务** —— 调用改成显式带 `PUSH_TAGS=1`，
   不再指望人记得配环境变量（v2.12.1 发版时就是这么临时绕过去的：
   `PUSH_TAGS=1 bash scripts/release.sh` —— 绕法不该成为发版的前提条件）；
2. `push-all.sh` 的默认**保持 `PUSH_TAGS=0` 不变** —— 缺陷在调用方，不在被调方；
3. **第 4 步之后加一道硬闸**：对 `gitee`/`atomgit` 各查一次
   `git ls-remote --tags "$r" "refs/tags/$TAG"`，**tag 不在就直接 `exit 1`** ——
   宁可不建 Release，也不发一个「有 Release、没 tag」的版本。查的时候**区分两种失败**：
   ls-remote 本身失败 =「连不上远端」（网络/凭据），与「连上了但没这个 tag」不是一回事，
   混成一句会把排查方向带偏；
4. 第 4 步的提示与实际结果对齐（dry-run 行也改成 `PUSH_TAGS=1 bash scripts/push-all.sh`）。

**验证**：

- 新增 `tests/release-tag-push.spec.ts`（6 个用例）：装置是**两个本地 bare 仓库**当
  `gitee`/`atomgit` 远端（零网络零凭据）+ 一个临时工作仓（`main` 分支、两次提交、
  HEAD 上一个 annotated tag），跑**真的** `scripts/push-all.sh`：
  ① 默认不推 tag（远端有分支、无 tag）② 带 `PUSH_TAGS=1` 才推「指向 HEAD 的 tag」
  ③ 幂等重跑（远端已有同名 tag → 跳过、不算失败）④ `release.sh` 的调用**显式带
  `PUSH_TAGS=1`** ⑤ `release.sh` 里不再有「与 push-all.sh 的默认一致」这种与行为相反的措辞
  ⑥ **tag 闸的位置早于第 5 步（Release）与第 6 步（npm）**；
- `npx vitest run tests/release-tag-push.spec.ts` → **6 passed**；
- `pnpm check` 四道门全绿。

**已知边界**：本轮**未推任何东西**（用户明确要求「不推」），所以这道闸是在本地与
真实远端之间用「既有 tag 已就位」实测过的（`git ls-remote --tags gitee "refs/tags/v2.12.1"`
命中、`"refs/tags/v9.99.9"` 为空），但**没有走一次完整发版**来验证闸门触发路径 ——
闸门在 tag 缺失时会 `exit 1`，而那正是「不该继续」的场景，不必真造一次失败发版。

## v2.18.0 · npm 可信发布者（OIDC）自动发布链路（2026-11-11）

**基于什么**：npm 已在 2025-12-09 吊销全部 classic token，`npm login` 现在只签发 2 小时会话令牌；
长期令牌只剩细粒度令牌（GAT），而 npm 已公告 **GAT 的直接发布豁免 2027-01 结束** ——
到那时 bypass-2FA 令牌发不动包。本仓的发布链路当时只有一条：本地
`scripts/release.sh` → `scripts/publish-npm.sh`（用账号的 90 天 GAT 直发）。要摆脱
「发布必须挂着一把长期令牌」，正规做法是 npm 的**可信发布者（trusted publishing）**：
CI 用一次性 OIDC 身份换短时效令牌，仓库里不存任何 npm 凭据。

**干了什么**：

1. 新增 `.github/workflows/publish.yml`：监听 tag `v*`，`permissions: id-token: write`
   + `contents: read`，checkout → pnpm 装依赖 → **校验 tag 与 package.json 版本号一致** →
   `pnpm check`（仓库门禁，与 `release.sh` 第 1 步同口径）→ `npx --yes npm@12 publish --provenance`
   → 回读 registry 确认（轮询 6 分钟）。
   - 用 npm@12 是为了与 `scripts/publish-npm.sh` 保持一致（本地 npm 不支持 staged）；
     **npm@12 同样内置 OIDC**（`lib/utils/oidc.js`），换来的短时效令牌写进 `opts`，
     最终 PUT 带 `authorization: Bearer <oidc token>`。
   - `setup-node` 刻意**不填** `cache`：发布构建命中陈旧 node_modules 缓存会让产物不可复现。
   - CI 里**不放** `NODE_AUTH_TOKEN` 之类的占位变量：OIDC 换令牌发生在 `ENEEDAUTH`
     检查之前，不需要任何本地凭据。
2. `docs/project/RELEASE.md` 增 **§2.1 可信发布者（OIDC 自动发布）**：前置两件（账号配
   security key / TOTP 认证器 App；npm 网页登记「可信的发布者」）、三个必查项
   （`repository.url` 与 GitHub 仓库一致、`id-token: write`、只用托管 runner）、
   触发时机与 **0–3 小时延迟**（tag 由 `release.sh` 打、先推 Gitee，再由
   `mirror-sync.yml` 每 3 小时 `push --mirror` 同步到 GitHub）、以及与本机令牌路线的取舍。
   原「国内镜像」小节顺延为 §2.2。
3. `docs/project/STRUCTURE.md` 同步：目录树第 32 行改写；§3.6「其余目录」表新增
   `.github/workflows/` 一行（三个工作流各自的职责）；§5 决策表新增「一个新 GitHub Actions
   工作流」一行（放哪 + 要同步什么）。
4. 新增坑位「可信发布者只认「2FA 设备」，邮箱验证码不算（403 Please enable 2fa for your
   account）」，并在 `AGENTS.md` §6 索引同名登记。

**踩到的坑**（详见 `PITFALLS.md` 同名条目）：账号 `tfa.mode` 是 `auth-and-writes`，
但手上**只有邮箱 8 位验证码**这一种手段 —— 按 npm 文档邮箱码只是登录补充验证，**不是 2FA
设备**，所以 `POST /-/package/dsh-remote-bridge/trust` 一律回
`403 {"message":"Please enable 2fa for your account"}`（换令牌类型、加 `npm-otp`、加
`npm-auth-type: web` 头全试过，同一句）。bypass-2FA 的 GAT 连这个接口都无权调
（另一句 `may not perform this action`）。解法是给账号补一把可交互设备：网页 Add security
key（生物识别或硬件钥匙），或 `npm profile enable-2fa auth-and-writes` 配 TOTP 认证器 App。

**当前状态**：工作流与文档已就位，**npm 网页端的 2FA 设备还没配，自动发布尚未跑通一次**；
本机令牌路线（`dsh-local`，2027-02-09 到期）仍是当前实际在用的发布路径。

## v2.18.0 · dsh-0.2-bridge.ts 按链路拆分（2026-10-31）

**基于什么**：TECH-DEBT.md 行数表的 `src/host/dsh-0.2-bridge.ts` 条目（issue #2）——
2 682 行（实测 2 796）超 600 预算：重建 0.1.x `apiProxy` 面容的适配层一个文件装了
结构视图、RPC 信封、帧中枢、审批、提问、附件交接、权限目录、会话投影、模型容量九条链路。

**干了什么**：`src/host/bridge/` 十文件纯搬移（kernel-services 523 / chat 543 /
attachments 362 / frame-hub 361 / rpc 174 / host-reads 134 / models 126 /
permissions 108 / projections 87 / proxy-options 29，全部 <600 行）；
`dsh-0.2-bridge.ts` 2 796 → **594** 组装根（工厂 `createDsh02ApiProxy` 留在原地）。
两处工厂内联闭包原样包装成显式参数函数：`wireSessionRegistryRelay`（host.on
会话注册接线，frame-hub.ts）与 `createAgentResolver`（agentFor/agentForQuestions，
host-reads.ts）——函数体逐字保留，`host` 由闭包改参数；签名内联 options 类型抽出为
`bridge/proxy-options.ts` 的 `CreateDsh02ApiProxyOptions`（语义不变）。组装根
re-export 面与拆分前逐一对应，15 处 import 零改动；7 处 `@patch` 注解随所在链路
整段搬移，`patch-discipline.spec` 断言未动照常通过。同提交删 TECH-DEBT.md 行数条目
（DEBT-001/004 的「位置」随之改指 `bridge/`）。

**测了什么**：`tsc --noEmit` 0 错；`docs:check` 全绿；bridge 相关 8 spec 110 用例绿
（dsh-0.2-bridge / frame-hub-backpressure / handoff-hardening / image-handoff /
history-projections / permission-presets / approval-timeout / patch-discipline）；
全量 80 文件 834 用例绿。

## v2.18.0 · router.ts 按 capability 拆分（2026-10-31）

**基于什么**：TECH-DEBT.md 行数表的 `src/host/router.ts` 条目（issue #3）——
2 062 行（实测 2 094）超 600 预算，REST 路由、`/manage` 管理面、隧道装配、
幂等回放全在一个类里，新端点往里加、旧端点没人敢删。

**干了什么**：按 capability 纯搬移到 `src/host/routes/` 下八个文件
（chat 517 / shared 397 / files 414 / cloudflare 251 / settings 183 / devices 171 /
plugins 54 / registry 45，全部 <600；`shared.ts` 承载路由上下文 `RouteCtx`/
`ApiRouteCtx` 与跨块 helper，`registry.ts` 是 path → handler 的一屏总览）；
`router.ts` 从 2 094 行减到 **345 行**，只保留：imports 与选项类型、三个保留门
（免鉴权 healthz、限额配对兑换、`/manage` 鉴权门）、routes 循环分发、
`openTunnelForCommand` 一行委托、`matchJobRoute`/`decodePathSegment` re-export。
纯搬移：URL/method/status/error code/body 不变，`openapi.yaml` 未动，
路由级鉴权（`requireAdmin`/`principal`/`requireScope`）贴着原 handler。
契约测试**断言零改动**：`docs-contract.spec.ts` 的路由源读取范围从单个
`router.ts` 跟随拆分扩为 `router.ts + routes/*.ts`（拼接顺序保证鉴权锚点语义
不变），0 分歧与豁免集断言一字未动；这是本次唯一触碰的测试文件，
不改它的替代方案是把 66 条路由条件搬回 `router.ts`（≈+250 行），
与「拆出一个 `router.ts` 只做组装」的 issue 初衷相悖。

**测了什么**：`tsc --noEmit` 0 错；路由字面量旧 37 条 vs registry 33 条，
缺失 4 条全是保留门（healthz/配对兑换/manage 两态），零丢失零发明；
`job-api` 29 + `security-h6` 7 用例先行通过；全量 `vitest` 提交前复跑；
`docs:check` 通过（STRUCTURE 登记 routes/ 8 个新锚点）。
TECH-DEBT.md 同提交删掉 `router.ts` 条目（行数债消失，按「清账」规则）。

## v2.18.0 · database.ts 按表族拆分（2026-10-31）

**基于什么**：TECH-DEBT.md 行数表的 `src/host/database.ts` 条目（issue #5）——
1 005 行超 600 预算，用户数据（根/设备/配对/回收站/幂等/审计）全在一个类里，
每加一个字段都要回到这个文件写迁移。

**干了什么**：按表族拆到 `src/host/db/` 下九个文件（依赖叶子朝上：
`secrets → audit → roots → devices → pairings`，`trash` / `idempotency` / `migrations` 独立；
跨族依赖走构造注入——`RootLookup` 只读口 + `bumpRevision` 回调，没有循环依赖），
`db/migrations.ts` 单独承载有序 forward-only 迁移；`database.ts` 从 1 005 行减到 **411 行**，
变成**组合根**：连接/PRAGMA/迁移装配 + 全部公开方法的一行委托 +
跨表族事务（`exchangePairing`，SQLite 事务挂在连接上，只有组合根能包住四张表的原子写）。
对外 API 零改动：12 处 import 原样（`WorkspaceDatabase` / `StoredRoot` /
`AuthenticatedDevice` / `TrashRecord` / `hashSecret` 全部仍从 `database.ts` 导出）。

**拆分中抓到的一个坑**：FUNC-5 的「审计与业务同生共死」用例靠
`vi.spyOn(database, 'audit')` 把组合根方法换成会抛错的桩。若把 `AuditTable` 实例
直接注入表族，事务里的审计调用会绕开这道缝，2 条用例静默变红。改法：表族依赖窄类型
`AuditSink`（audit.ts 里的函数类型），组合根注入 `(...args) => this.audit(...args)`
—— 闭包调用时才解引用，spy 拦得住，测试原样通过。

**测了什么**：`tsc --noEmit` 0 错；`docs:check` 通过（STRUCTURE 登记 9 个新锚点）；
全量 `vitest`（80 文件 / 834 用例，含全部 database spec 与 `migration-drill`）提交前复跑通过；
`retention.ts` 窄端口（duck-typing 的 `pruneIdempotency` / `pruneAudit`）不受委托影响。
TECH-DEBT.md 同提交删掉 `database.ts` 条目（行数债消失，按「清账」规则）。

## v2.9.2 · 首屏换 16:9 宣传图（2026-10-31）

**起因是一次流量诊断**：仓库 30 天 npm 下载 3686、14 天 clone 1075（132 个独立来源），
但页面只有 82 次浏览、57 个独立访客、**1 个 star**。引荐来源里 Bing 19 次、github.com 1 次 ——
市场渠道的曝光并没有转化成「停下来看一眼」。

**判断**：不是渠道数量不够，是首屏缺一张「一眼看懂在干什么」的图。此前首屏放的是
`panel-roots.png`（728 px 宽的**竖向**设置面板），在 GitHub 上缩到 420 px 后基本看不清；
而首屏应该是一张 16:9 成品 promo 图、占满宽度。

**改动**：

- 新增 `scripts/generate-promo.ts`，产出两张：
  - `assets/promo-16x9.png`（1600×900）—— README 首屏，`width="100%"`
  - `assets/promo-social.png`（1280×640）—— GitHub social preview（仓库分享卡片是 2:1，
    比例不对会被居中裁切，所以单独出一版并收紧右侧截图组）
- 素材**全部复用** `generate-screenshots.ts` 从 `src/client/` 真实渲染出的四张面板图，
  只做排版（斜置错开），不另画界面、不新造功能承诺。文案取自 README 既有表述。
- 两张 README 首屏图从 `panel-roots.png` 换成 `promo-16x9.png`。
- `STRUCTURE.md` 登记新脚本。

**踩到的一个坑**：宣传图里图片用 `file://` 全部裂成图标 —— `page.setContent()` 的文档没有
origin，Chromium 不加载 file 资源。改 base64 内嵌后正常（与 `app-qr.ts` 用 data URL 同理）。

## v2.9.1 · 设置页收敛 + 拆卡 + 修「开启云隧道点了没反应」（2026-10-31）

**用户症状**：在「外网隧道」卡点「开启云隧道」，隧道起来了，但**没有生成配置码**。

**根因不是拆卡回归，是一处早就存在的断链** —— 机械核对过原版，`createTunnel()` 在同一位置
也不带参数，拆卡前后一字不差。三处证据：

1. 前端：`tunnel` 卡的按钮是 `createTunnel()`（无参）。只有 `remote` 卡那枚「开启隧道并生成
   配置」按钮才传 `{ thenGenConfig: true }`。
2. 服务端：`router.ts:1422` 的 `if (wantConfig)` 是**唯一**生成 `configText` 的地方，且只在
   `cloudflare/create` 那一次请求里跑（拿到地址后立即 `buildConfigText`）。
3. 安全模型：隧道一旦运行，管理面判据 0（`TUNNEL_MODE_ADMIN_DISABLED`，见 `auth.ts:18`）
   把 `/manage/config/text` 一律挡成 403 —— 所以「先开隧道、再想办法生成配置」这条路径
   **在服务端根本不存在**，错过创建窗口就只剩「停掉重开」一条路。

**改了三处**：

- `cards/tunnel.tsx` 的开启按钮改为 `createTunnel({ thenGenConfig: true })`：用户在这张卡点
  「开启云隧道」，要的就是「能连上来」，而连上来必须有配置码。
- `cards/tunnel.tsx` 也渲染 `ConfigTextPanel`（组件从 `remote.tsx` 提到 `shared.tsx`）。
  理由：用户是在**这张卡**点的按钮，码若只在 remote 卡显示、而那张卡此刻收起着，
  用户就会以为点了没反应。同一份 `configText` 经 context 下发，两处是同一个值。
- 补上**一直缺失的补步按钮**「用隧道地址生成配置」。`tunnelUrlPending` 的文案早就把用户
  指到这个按钮上，但 `generateConfigForUrl` 只在主壳定义了函数、**没有任何 UI 触发它**。
  慢机器上 `create` 在 12s 内抓不到域名时，用户此前没有任何出路。
  新增文案键 `tunnelGenConfigByUrl`，与提示语措辞逐字一致（免得用户照着提示找一个不同名的按钮）。

**没有动的地方**：隧道状态仍住 `AdminPanel`（`refresh` 里先于 `/manage/status` 拉取那条判据），
停止按钮仍不被 `roots.length === 0` 锁死。

### 设置页拆卡：每张卡一个文件，AdminPanel 630 → 334 行

**起因**：`workspace.tsx` 1 308 行、`AdminPanel` 单函数 630 行的账已挂在 `TECH-DEBT.md`。上一轮把隧道
拆成独立卡、并把根目录/识图/插件收进「高级设置」组，只削薄了**单张卡**，整体仍是一个巨型组件 ——
拆卡才是清账的那一步。

**结果**：

| | 之前 | 之后 |
|---|---|---|
| `workspace.tsx` | 1 308 行 | **473 行**（-64%） |
| `AdminPanel` | 630 行 | **334 行**（-47%，进 600 预算） |
| 文件数 | 1 个巨型文件 | `cards/` 下 11 个（8 张卡 + context/shell/shared 三层） |

**分层**：

- `cards/context.ts` —— `CardsContext`：至少两张卡要用的状态与动作（api/t/status/roots/
  managementLocked/refresh/notify/copyText/error/setError + 隧道字段组）。
- `cards/shell.tsx` —— 折叠卡片外壳 `SettingsCard` / `AdvancedGroup` / `tabIcon` / 标签与描述键。
- `cards/shared.tsx` —— 跨卡小部件与纯函数（`CopyButton` / `formatBytes` / `formatEndpoint` /
  `messageOf` / `apiErrorKey` / `pluginStateKey` / `delay` 等）。
- `cards/*.tsx` —— 8 张卡各自一个文件，签名统一 `{ open, onToggle }`。

**判据：什么进 context、什么留在卡片里**。只有一张卡用的状态（根目录输入草稿、识图草稿、
配对码与倒计时、设备编辑态、回收站列表）留在卡片自己文件里；提上来会让 context 变成第二个
巨型组件，只是换个写法。

**三处「写必须打回全局」的共享需求**（拆卡时暴露出来的真实耦合，不是图省事）：

1. `setStatus` —— `poll()` 住在 remote 卡，但 `enableRemote` 的 `.then(result => poll(result.id))`
   后面**没有 refresh()**，界面从「启用配对」翻成「关闭远程 + 新配对码」全靠 poll 里这一句
   `setStatus(next)`。本地镜像会让 devices/roots 读到陈旧 status。
2. `setConfigText` / `setConfigTextBusy` —— 这两个状态被两处写：tunnel 卡的
   `generateConfigForUrl()` 与 remote 卡的手动「生成配置文件」按钮。分开存会导致
   「remote 手动生成后 ConfigTextPanel 不出」。
3. 隧道状态本身**不能搬进卡片**：`toggleCard` 不给 `refresh` 传参，而 `refresh` 依赖
   `openCards` —— 能搬进卡片的是「展开才拉」，不能搬的是「先于 status 拉取」那条判据。

**懒加载的等价替换**：`AdminPanel.refresh()` 里原先的
`if (openCards.has('trash')) setTrash(...)` / `if (openCards.has('image')) …`
改成各卡自己的 `useEffect` 判 `props.open`（同一个 Set、同一个值），请求时机不变。
`trash` 卡另补 `reloadAfterAction()`：列表状态搬走后 `refresh()` 已不知道它存在，
不补的话「还原」成功了那一行却还在。

**测试跟着代码走**（两处读源码的断言，函数搬家导致误报）：

- `tests/i18n.spec.ts` 的管理面拒绝码用例：`apiErrorKey` 搬进 `cards/shared.tsx`，原先只读
  `workspace.tsx` 会报「码没映射」（文案明明在）。
- `tests/scope-picker.spec.ts` 四条：权限选择器搬进 `cards/remote.tsx`、设备授权网格在
  `cards/devices.tsx`，原先只读 `workspace.tsx` 会报「enableRemote 没找到」。
- 两处都改成读**拼接**结果而不是单个固定文件：用例语义是「这个客户端里有没有」，不该关心
  代码住在哪个文件。断言强度不变 —— 真的缺了仍然会红。

**三个历史坑的归属不变**：隧道状态先于 `/manage/status` 拉取（含 403 的 `tunnelLockout` 豁免）
留在 `AdminPanel.refresh()`；隧道停止按钮不被 `roots.length === 0` 锁死，在 `tunnel.tsx`；
`managementLocked` 由主壳算好下发，卡片一律取自 context、不自己算第二份真值。

**销账**：`TECH-DEBT.md` 里 `workspace.tsx` 那条已删（按「只许收紧」纪律，债务消失同批删条目）。
`AdminPanel` 334 行、单卡最大 302 行（`remote.tsx`），全在 600 行预算内。

### 设置页收敛：隧道拆卡 + 识图/插件收进「高级设置」

**起因**：用户反馈设置页「内容过多，可否精简，保留必须的功能」。量化后确认问题不在卡片张数，
而在**卡片内部的层次**：`remote` 一张卡 123 行、7 个按钮、4 个输入、40 个 i18n 键，
同时装着「绑定 IP/端口」（局域网场景）与「Cloudflare 隧道」（外网场景）这两件毫不相干的事 ——
30 个 `tunnel*` 键全挤在 `remote` 的命名空间里，局域网用户也要面对一堆隧道警告。历史上那条
「重进设置页误显隧道停止且管理面死锁」的真机故障，就出在这层耦合上（`refresh()` 先请求必返 403
的 `/manage/status`，中断整个 try，后面豁免的 `tunnelStatus()` 走不到）。

**改动**：

- **`remote` 拆成两张**：`remote` 只留绑定 IP/端口/保存/状态/配对码/权限；新增 `tunnel` 卡装
  隧道开关、URL、进度、安全警告与配置文本。`remote` 由 123 行降至 88 行。
- **`roots`、`image`、`plugins` 移出主列表，收进「高级设置」组**（`ADVANCED_TABS = ['roots','image','plugins']`，默认收起）。
  `roots` 排组首：没有授权根目录，启用远程访问与创建隧道都会被 `roots.length === 0` 锁死，
  它是所有远程能力的**前置**，放在最上面才对。
- **默认展开卡从 `roots` 改为 `remote`**。`DEFAULT_PANEL_SECTION` 不能再指向组内的卡 ——
  那样进来看到的是一张折叠着的卡，用户不会知道该先授权根目录。同时把 `advancedOpen` 的初值
  改为 `ADVANCED_TABS.includes(initialOpen)`：万一以后有人把默认值改回组内卡，组会自动展开，
  不会出现「默认卡落在关着的组里」这种死角。
  **功能一格没少**：两张卡仍是完整 `SettingsCard`，懒加载照旧（`image` 走
  `openCards.has('image')`、`plugins` 走自己的 `props.open`），点开即用。
  关键实现取舍：**没有**把 `image`/`plugins` 从 `AdminTab` 里删掉 —— 那样 `openCards`
  永远不含它们，分区请求永不发出，等于把功能连根拔掉却留着类型和接口，留下「看着还支持」的假象。
  因此主列表与高级组各自一个常量，`AdminTab` 保持全集。
- **`tests/i18n.spec.ts` 的映射表断言从「只比 `ADMIN_TABS`」改成「比对两组并集 + 逐名比对」**。
  原写法在分组后会误判缺键；改为并集后还补了逐名集合比对 —— 否则「两组各移出一张、各加一张新的」
  数量不变而映射表漏键，数量断言照样绿。
- **`e2e/styles.spec.ts` 新增一条**「高级设置」组用例，守住「取消显示 ≠ 取消功能」：
  断言 `ADVANCED_TABS` 为 `['roots','image','plugins']`、这三个 tab 都不在 `ADMIN_TABS`、
  默认展开卡不落在组内、组内真能渲染出对应数量的卡片、且左侧色条真的生效（用 CSS 变量而非写死颜色）。
- **截图从 4 张变 6 张**：新增 `panel-tunnel.png`，并把「高级设置」组的层次如实画进每张图
  （画成不分组的平铺列表等于向市场展示一个不存在的界面）。`screenshots.json` 同步。
  顺带修掉 `generate-screenshots.ts` 里硬编码的死键 `audit`（v2.6.0 早已移除审计卡，
  脚本与 `ADMIN_TABS` 脱节，导致生成出带一张不存在卡片的截图）。
- **README 双站与 STRUCTURE / INTERFACES / TECH-DEBT 同步**：所有「七张卡片」的表述改为
  「主列表六张 + 高级设置组两张」。

**未清完的账**：`workspace.tsx` 1 296 行、`AdminPanel` 单函数 651 行（此前 637），
**仍在 600 行预算外** —— 本轮拆分只削薄了单张卡，整体依旧是一个巨型组件。
已在 `TECH-DEBT.md` 如实登记，不算清账。

## v2.9.0 · 团队成员（子会话）历史：受成员关系校验的只读窄口（2026-10-31）

**依据**：`dsh-companion` 的团队面板能列出成员与子会话，但**点开任何一个都读不到内容**。
真机现象是「团队面板中的子会话无法查看」——这不是 App 没接线，而是桥与内核双重设限：

- 桥的 `requireSession()` 靠 `listSessions()` 判可见性，而 `sessions.list` 在
  `dsh-0.2-bridge.ts:2327` 把 `origin === 'subagent'` 的行**整批滤掉**（注释写明：内核 0.2.x 会列出
  子会话，但宿主拒绝把它们当普通会话激活，暴露出来只会得到「点开就崩」的行）。于是任何子会话 id
  打 `/messages` 必然 404。
- 就算绕过可见性判定，内核也会拦：`dsh-api-session-controller` 的 `validateAddress()` 对
  `kind:'session'` 且 `header.origin === 'subagent'` 抛
  `session/agent-busy: subagent Sessions require their durable parent address`，
  要求用 `{ kind:'subagent', parentSessionId, childSessionId, mode }` 这套判别联合寻址。

**方案**：不动 `sessions.list` 的过滤，也不放宽 `requireSession()` 的通用规则，而是**新增一个
只读窄口**，授权分两步：

1. **Lead 会话必须对设备可见** —— 沿用 `requireSession(principal, leadSessionId)`，规则一行不放宽。
2. **成员关系必须由内核自己发布的投影背书** —— 读 Lead 会话的 `sessions.projections`，要求目标 id
   出现在 `subagentCatalog[].id`（兼容旧键 `sessionId`）或 `agentTeam.members[].id` 里。

两步都过才直读历史，**刻意不再调 `requireSession(subagentId)`**。理由：
- 拆 `origin` 过滤会把「点开就崩」的行放回列表，回归风险最大；
- 放宽 `requireSession` 等于给所有会话开后门，最危险；
- 窄口的安全边界最清晰：能读一个子会话的唯一理由，是它确实挂在你能看见的 Lead 下面。

只读（非 GET 一律 `405 METHOD_NOT_ALLOWED`）：写成员会话会让「谁在指挥谁」含混，官方 Web 端也只
允许经 Lead 的模型工具写。

### 新增

- `GET /api/v1/chat/sessions/{leadSessionId}/subagents/{subagentId}/messages` ——
  参数 `beforeSeq` / `maxMessages`，响应结构与 `listMessages` 完全一致（同一套
  `applyHistoryBudget` 字节预算与 `historyFormatVersion`）。
- 错误码 `SUBAGENT_NOT_FOUND`（404）：**刻意不区分**「子会话不存在」与「不是你的团队成员」，
  否则子会话 id 是否存在就成了探测面。同时覆盖「Lead 投影不可用，无法校验成员关系」的情形。
- 能力位 `subagent-history-v1`：必须独立于 `history-v1` —— 后者对子会话 id 永远 404，客户端
  拿它探测不到「这个桥能不能读团队成员的历史」。
- Kotlin SDK：`DshWorkspaceClient.listSubagentMessages(leadSessionId, subagentId, beforeSeq, maxMessages)`。

### 修复

- **子会话历史的寻址形状**（本轮改动的技术核心）：`dsh-0.2-bridge.ts` 新增导出类型
  `SessionAddressLike`，把 `SessionControllerLike.follow()` / `page()` 的 `address` 从写死的
  `{ kind:'session', sessionId }` 放宽为判别联合；`sessions.history` RPC 处理器从 payload 读
  `parentSessionId` / `subagentMode` 拼地址，有父会话才用 `kind:'subagent'`，否则维持原样
  （**既有全部调用方零影响**）。
- **`mode` 不能一律传 `unknown`**：内核 `validateAddress()` 会比对
  `address.mode !== identity.mode` 并抛 `subagent/unauthorized`，所以 mode 必须从
  `subagentCatalog` 条目的 `mode` 字段原样取。
- **子会话投影不能硬问**：`SessionProjectionsRequest` 只有 `sessionId` 字段，对子会话调
  `readSessionProjections` 会 500。改为
  `projectionsOf(snapshot) ?? (address.kind === 'session' ? … : undefined)`，
  follow 快照自带的 projections 已经够用。

### 测试

- 新增 `tests/subagent-history-api.spec.ts`（3 用例，HTTP 级）：成员可读且两段 id 原样落到适配层、
  `POST` 返 405 且适配层未被调用、无凭据返 401/403。
- `tests/chat-adapter.spec.ts` 加 2 用例：`'lets a teammate be read only when the Lead projection
  backs the membership'`（覆盖 catalog `id` 背书、旧键 `sessionId` 兼容、`agentTeam.members` 背书、
  非成员 404 且未触 history、Lead 不可见报 `SESSION_NOT_FOUND` 五种情形）、
  `'refuses to read a teammate when the Lead projection is unavailable'`。
- 全量 `pnpm check`：80 文件 / **834 用例**全绿，`tsc` / `docs:check` / `build` 通过。

### 版本

v2.9.0 次版本号（**新能力面**，不是补丁）：新增一条对外端点 + 一个新能力位 + 一个内核地址联合类型的
支持。既有 REST 端点、WS 帧、能力位语义一条没动，向后兼容。

**同时复核了 DSH 0.2.1-rc.2 → 0.2.1-rc.5 的兼容性**：以 rc.2 官方 tarball 为基线逐包 diff `lib/`
产物，桥依赖的 19 个包中 **18 个零差异**，唯一差异是 `dsh-api-session-controller` 改了一行 KDoc
注释（`service.d.ts:36`，不参与运行）。rc.5 环境实跑全量单测 834 全绿。结论：**无需任何代码改动**。

## v2.8.2 · 修复审批决策恒 409（结算句柄取错）（2026-10-30）

**症状**（真机 Desktop 宿主 / v2.8.1 实测）：手机端点「允许一次」并完成二次确认后，
审批被消费（`GET /chat/sessions/{id}/approvals` 随即变空），但界面等 15s 报
`WS 请求超时：approval-response`，命令并未执行；内核一直等到 10 分钟挂起超时才 delegate。
用真 approvalId 立刻调 REST `POST .../approvals/{id}/decision` 同样恒回
`409 APPROVAL_NOT_PENDING` —— 证明与 App、与 WS 通道都无关。

**根因**：`ApprovalBridge` 发起审批时把自己 pending 表的**结算句柄**塞进 `payload.rpcId`
再 `mux.push`；而 `FrameHub.push`（`dsh-0.2-bridge.ts`）给每条帧**新造**一个随机外层
`rpcId` 作为信封/事件 id。适配层 `DshChatAdapter.captureApproval` 记的却是**外层**
`frame.rpcId`，决策时拿它去 `respond()`，ApprovalBridge 按 payload 句柄查表查不到 →
`accepted:false` → 409。「同一秒 GET 能列出、POST 却说不存在」的矛盾即源于此：
清单读适配层自己的表（记录在），结算靠 ApprovalBridge 的表（句柄对不上）。

**修复**：`captureApproval` 优先取 `payload.rpcId`（真正的结算句柄），外层 `frame.rpcId`
仅在 payload 没带时兜底；其余把 `frame.rpcId` 当**事件 id** 的消费点（去重 / 归一化 id）
一律不动——那正是它该被新造的用途。提问（question）侧不受影响：它按 `(sessionId, callId)`
匹配并直连内核 `ctx.userQuestions`，不读信封 rpcId。

**测试**：
- 新增回归用例 "uses payload.rpcId (not the FrameHub outer id) when deciding an approval"
  （`tests/chat-adapter.spec.ts`），复刻「外层信封 id ≠ payload 结算句柄」的真实 FrameHub
  包装，并断言 `respond` 收到的是 payload 句柄；回退修复后该用例如期失败（验证它真盯得住）。
- 全量 `pnpm check`：79 文件 / **829 用例**全绿，tsc / docs:check / build 通过。
- 坑位入档 `PITFALLS.md`「把事件信封的外层 rpcId 当成结算句柄」并登记进 `AGENTS.md` §6。

**版本**：v2.8.2 补丁版（基于 v2.8.1，只含这一处审批修复与其测试/文档）。WS 与 REST 两条审批
决策路同受此 bug 影响，建议所有 v2.8.1 用户升级。

## v2.8.1 · `/ws/mobile`：进对外契约 + 兑现三条传输承诺 + 补齐两处最后一米（2026-10-29）

**依据**：`dsh-companion` 选了「C 档：全量 WS 优先 + REST 兜底」，`/ws/mobile` 从「能跑的内部通道」
变成 Android 端的主通道。这一版把三件此前不一致的事拉齐：**契约**（能力进了 asyncapi/SDK/合约测试）、
**承诺**（文档早就写下的心跳/连接上限/背压告知真正实现）、**语义**（两条此前只能退回 REST 的路
在 WS 上补齐了参数）。全部只增不改，既有 REST 端点与既有 WS 帧语义一条没动。

### 一、`/ws/mobile` 兑现三条传输承诺：心跳、连接上限、背压告知

**状态：代码与文档已齐，版本号已升到 2.8.1，本轮发版前打 tag 并双推。** 这一条不是新功能，是
**把文档早就写下的三条保证补进实现**。此前 `docs/api/asyncapi.yaml` 的传输保证段、
`docs/project/API.md:680/708/790` 都承诺了「连接上限 32」「连续错过两个心跳周期 terminate」
「队列溢出优先丢可重建帧并告知」，但这三条**全部只服务于 `/api/v1/events`**：`/ws/mobile`
在 `handleUpgrade` 里排在所有判定之前所以没有上限、`isAlive` 只写不读所以没有心跳、
`sendFrame` 溢出无脑丢最旧且不告知。文档比实现诚实，这次把差值补平。

### 新增

- **可重建帧判据**（`src/host/ws-protocol.ts`）：`isRebuildableServerFrame(kind)`，白名单只有
  `event` / `tasks-updated` / `goal-updated` / `session-title-changed` / `queue-item-updated`。
  判据是「这帧的信息是否只存在于这一帧里」：`event` 丢了下一个 delta 会断句但正文在 history 里；
  四个 `*-updated` 只是「某某变了」的通知，真状态可以从 `tasks` / `goal` 重取。**应答帧一律
  不可重建**（丢了客户端就等不到），大载荷（`history` / `file-*` / `speech-*`）也不可重建
  （重发代价远大于丢别的）。新增 `RESYNC_REQUIRED_KIND = 'connection-resync-required'`。
- **`connection-resync-required` 帧**（`src/host/ws-handler.ts`）：队列溢出后被丢弃的帧数
  累加到 `state.dropped`，队列**排空之后**补发一条 `{dropped, reason: 'backpressure'}` 再清零。
  选在排空后补发有两个理由：排空后发不会再触发溢出；一次拥塞期内的多次溢出合并成一条。
  它是 `/api/v1/events` 的 `connection.resyncRequired` 在 `/ws/mobile` 上的拼写（那个通道的
  帧类型带点），载荷同构。
- **背压挑选策略**：`enqueue` 溢出时先 `findIndex(entry => entry.rebuildable)` 丢**最旧的可重建帧**，
  一个可重建帧都没有时才 `shift()` 丢最旧。即「能重取的信息优先牺牲，不能让一次拥塞把
  不可重取的应答挤掉」。
- **心跳**（`src/host/ws-handler.ts` 的 `startHeartbeat` / `clearHeartbeat`）：`setInterval`
  遍历本通道连接表，`isAlive` 为假就 `terminate()`，否则置假并 `ping()`。用 `terminate()`
  而不是 `close()` —— 对端已经不在了，优雅挥手的关闭帧没人收，只会拖到超时。`unref()` 防止
  定时器把进程钉住；`acceptSocket` 里惰性启动，`stop()` 首行清掉。
- **连接上限**（`connectionLimit()` + `server.ts` 的 `handleUpgrade`）：判定放在
  `wsMobile.ownsPath(req)` 分支的 `handleUpgrade` **之前** —— 必须在 Upgrade 之前判，否则只能
  发 WebSocket 关闭码，`Retry-After` 无从表达。超出时 `recordWsRejected()` + 直接
  `HTTP/1.1 429 Too Many Requests` + `Retry-After: 5`，与 events 通道同形。
- **`MobileGatewayOptions`**：`maxConnections` / `heartbeatIntervalMs` / `queueLimit` 三个可注入
  参数（默认 32 / 30 s / 512）。不是为配置而是为测试 —— 30 s 心跳和 512 深队列在单测里既等不起
  也压不满，不可注入的话这三条承诺只能靠读代码相信。`server.ts` 构造时传的是自己那三个值，
  与 events 通道同源，杜绝「文档写 32、一个通道 32 另一个没上限」。

### 已知债务

- `src/host/ws-handler.ts` 837 → **974 行**（预算 600），`TECH-DEBT.md` 已按实测行数更新债由与
  清账阶段（下一步可把心跳与连接上限抽成 `ws-connection-policy.ts`）。+137 行里没有新功能，
  全是兑现承诺与解释判据的 KDoc。

### 测了什么

- **三条新行为用例**（`tests/mobile-ws.spec.ts`，新增 describe `/ws/mobile 的连接上限、
  心跳与背压告知`）：第 `maxConnections+1` 条连接在升级阶段收到 429 + `Retry-After: 5`；
  `autoPong: false` 模拟半开连接后错过两个心跳周期被 terminate（客户端看到 1006）；
  `socketQueueLimit: 8` 下灌 200 条 `chat.delta` 溢出后收到 `connection-resync-required`
  （`reason='backpressure'`、`dropped > 0`），且 `hello` / `subscribed` 仍在 —— 证明丢的确实是
  可重建的 event 而非应答。
- **合约测试同步**（`tests/mobile-frame-contract.spec.ts`）：常量断言从 `SOCKET_QUEUE_LIMIT`
  改为 `DEFAULT_MOBILE_QUEUE_LIMIT` / `DEFAULT_MOBILE_MAX_CONNECTIONS` /
  `DEFAULT_MOBILE_HEARTBEAT_INTERVAL_MS` 三个；`ServerFrameKind` 枚举必须含
  `connection-resync-required`（漏了会直接红）。
- `npm run check` **exit 0**：tsc 0 错；**79 个测试文件 / 826 个用例全过**；`docs:check` 三段全绿。

### 二、`/ws/mobile` 进入对外契约：asyncapi + Kotlin SDK + 合约测试

**状态：代码与文档已齐，版本号已升到 2.8.1，本轮发版前打 tag 并双推。** 这一条不是新功能，
而是把**已经存在并已真机跑通**的 `/ws/mobile` 网关补进对外契约 —— 依据 `dsh-companion`
的 `docs/project/API.md:920` 对等门槛：一项能力要「在插件里定义稳定 REST/事件 schema、
对应设备 scope/root/session 授权、脱敏规则、OpenAPI/AsyncAPI、Kotlin SDK 和合约测试后
才能标记为对等」。此前 `/ws/mobile` **能跑但不在契约里**，Android 侧接它属于私用通道，
不满足门槛。

### 新增

- **asyncapi 的 `mobile` 通道**（`docs/api/asyncapi.yaml`，+503 行）：地址 `/ws/mobile`，
  双向 `send`/`receive` 两个 operation；`MobileClientFrame.type` 与 `MobileServerFrame.kind`
  两个 enum 覆盖 handler 实际处理的全部帧；`hello`（protocol 3、capabilities、authenticated、
  device、port、clients）、`paired`、`error`（区分 `NOT_IMPLEMENTED` 与 `UNKNOWN_TYPE`）三个
  关键 schema 定型；三个子协议前缀（`dsh-mobile-v1` / `dsh-pair.<code>` / `dsh-auth.<token>`）
  与背压传输参数（单帧 1 MiB、下载 512 KiB/块、上传 256 KiB/块、连接上限、吊销 close code）
  一并写进契约。**既有 `events` 通道一字未动**（有测试盯着）。
- **Kotlin SDK 客户端** `kotlin-sdk/src/main/kotlin/ai/deepseek/dsh/workspace/MobileGatewayClient.kt`（437 行）：
  子协议鉴权、`MobileHello`/`MobilePaired`/`MobileFrame` 模型、`request()`（requestId 关联 +
  超时）、`send()`/`ping()`/`subscribe()`/`unsubscribe()`/`awaitHello()`、监听器接口
  （`onFrame`/`onEvent`/`onHello`/`onPaired`/`onPong`/`onConnectionChanged`/`onPermanentFailure`）。
  与 `DshWorkspaceClient` 同包同风格，Android 侧可直接复用其协议理解。
- **合约测试** `tests/mobile-frame-contract.spec.ts`（静态对账，不连网、毫秒级）：帧词汇表双向一致、
  通道与握手形状、背压参数与 `ws-protocol.ts` 常量一致、既有 events 契约未被破坏、版本号未被动。
- **docs:check 新断言**（`scripts/check-project-docs.ts`，+84 行）：`mobile` 通道必须存在且地址正确；
  两个 enum 与 `ws-protocol.ts` 联合类型双向对账，**双向都抓**（多一个帧是静默的、少一个也是静默的）；
  带下限断言（各 60+ 成员），防「解析失效 → 两个空集合 → 假绿」。

### 已知债务

- **DEBT-005 新入台账**：`ws-protocol.ts` 的 `ClientFrameType` / `ServerFrameKind` 两个联合类型
  未收录 handler 实际处理的全部帧（契约按行为写、联合类型按域分批加）。差集以**白名单**形式
  同时登记在 `scripts/check-project-docs.ts` 与 `tests/mobile-frame-contract.spec.ts` 两处，
  两边都断言「白名单与联合类型不相交」→ 谁补齐联合类型却忘了删白名单，测试直接红。
  白名单只许变短。

### 测了什么

- `npm run check` **exit 0**：tsc 0 错；**79 个测试文件 / 801 个用例全过**；`docs:check` 三段全绿
  （12 project docs / 39 tasks / 9 ADRs / API-SDK 版本一致；STRUCTURE 72 锚点 / INTERFACES 87 锚点双向；
  根 README 双站 10 项 + CHANGELOG）；双产物 build 成功（host `lib/index.js` 610.49 kB、
  client `lib/client.cjs` 757.03 kB）。
- 未做：真实内核环境下的 `/ws/mobile` 互通只有既有 `tests/mobile-ws.spec.ts`（62 例）覆盖，
  本轮新增的是**静态契约对账**，不重复行为测试。

### 三、`session-create` 的 workspaceId 寻址与首屏 `history` 的 projections

**状态：同上（随 2.8.1 发布）。** 两条都是「桥侧只差最后一点，客户端只好整条路退回 REST」。

- **`session-create` 新增 `workspaceId` / `agentPreset` / `reuseBlank`**：此前只认 `rootId` + `cwd`
  且内部写死 `reuseBlank: false`，与 REST `POST /chat/sessions` 不可互换，App 只能让新建会话整体
  留在 REST。现在带 `workspaceId` 走 `createSessionInWorkspace`，否则仍走 `rootId` + `cwd`
  （`rootId` 缺省取首个授权根）；应答回传内核**落定后**的 `agentPreset`。
  不让客户端自算「哪个根 + 相对路径」的理由：Android 与宿主对符号链接 / 大小写 / 8.3 短名的
  规范化口径不同，对不上不是报错，是静默「建到了别处」。
- **首屏 `history` 附带 `projections`**：此前只解构 `{events, hasMore}`，把 `chat-adapter` 明明
  返回的投影丢了 —— 投影是待办清单、会话统计、WebView 三块面板的数据源，所以 App 侧只能让首屏
  历史恒走 REST，也就是「打开会话」这条最热的路从未真正用上 WS。现在首屏（不带 `beforeSeq`）附带，
  翻页刻意不带（分页要投影没意义，而这一帧有 1 MiB 上限）。
- 新增 2 条**行为**用例（参数被悄悄丢掉时帧名一直是对的，词汇表对账一句话都不会说）：
  `session-create 把 agentPreset 与 reuseBlank 原样传给内核…`、`首屏 history 带 projections，翻页不带`。

### 测了什么

- `npm run check` **exit 0**：tsc 0 错；**79 个测试文件 / 828 个用例全过**；`docs:check` 三段全绿
  （12 project docs / 39 tasks / 9 ADRs；STRUCTURE 72 锚点 / INTERFACES 87 锚点；root README bilingual
  10 checks）；双产物 build 成功（`lib/index.js` 623.11 kB、`lib/index.d.ts` 134.61 kB、
  `lib/client.cjs` 757.03 kB）。
- 与 `dsh-companion` v2.2.58 的 WS 双通道改造同源：桥侧每一处改动都在 App 侧有对应接线与回归用例。

## v2.8.0 · REST BFF：分块上传 / 定时任务 / 官方语音（2026-10-28）

**状态：代码与文档已齐，版本号已升到 2.8.0、未打 tag、未推送。** 依据
BFF-REST-CONTRACT.md 新增九条只增不改的 REST 端点，让 App 在没有
`/ws/mobile` 或内核未注入对应服务时仍有同语义退路。

### 新增

- **分块上传**（`chat.write` / `chat.read`）：`…/attachments/uploads` 的
  `POST`/`GET`/`GET {uploadId}`/`PUT chunks/{i}`/`POST complete`/`DELETE {uploadId}`。
  1 MiB 服务端切片、1 小时票据、`alreadyReceived` 断点续传、重复 PUT 幂等、缺块
  `409` + `details.missing`、超限 `413`、票据未知/过期/跨会话 `404`。
- **定时任务**（`chat.write` / `chat.read`）：`GET`/`POST /chat/schedules`、
  `PATCH`/`DELETE /chat/schedules/{id}`。五段 Vixie cron + IANA 时区自校验（与内核同判据，
  不 import 内核包）；`PATCH` 只改传入字段。
- **官方语音**（`chat.write` / `chat.read`）：`GET /chat/speech/catalog`、
  `POST /chat/speech/transcriptions`、`PUT /chat/speech/config`。复用 `ws-speech.ts` 的
  4 MiB 上限、180 s 超时与目录归一；内核无服务时 **200 `{available:false,reason}`**，
  不是 404。

### 能力位

新增三个位（App 侧已按这三个字符串分支，**不得改名或加别名**），各自都能在
`docs/api/openapi.yaml` 里指到依据路径，`tests/capabilities.spec.ts` 逐条核对：

- `attachment-chunked-upload-v1` → `POST /chat/sessions/{sessionId}/attachments/uploads`，不降级。
- `chat-schedules-v1` → `GET`/`POST /chat/schedules`；宿主 `ctx.schedule` 缺席时不发位
  （此时列表与新建都只会 503，发位等于挂一个必然失败的入口）。
- `speech-transcription-v1` → `POST /chat/speech/transcriptions`；**只在 typert Gateway
  整体缺席时剔除**，内核没装语音包时仍发位 —— 因为目录端点回的是 `200 {available:false,reason}`，
  客户端要据此区分「桥支持、本机没配」与「桥不支持」，两种状态的 UI 不同。

### 与契约的三处显式偏差

契约 `docs/project/BFF-REST-CONTRACT.md` 有三条要求在现行内核上**无法照字面实现**，
本轮按「尽力实现 + 明确退化」处理，契约文件本身未改（由 Lead 定稿）：

1. **`POST /chat/schedules` 的新建入口**：内核 `schedule` Remote 只发布
   `catalog|changed|delete|history|list|update`，**没有 create**。实现改走宿主 cordis 服务
   `ctx.schedule.create(sessionId, request)`；取不到该服务时回 `503 UPSTREAM_UNAVAILABLE`
   + `details.reason`（`gateway/invocation-unavailable` / `schedule/create-unavailable`）。
2. **`Schedule.createdAt`**：内核 `ScheduleRecord` 没有创建时间字段，视图恒为 `null`（字段保留，
   客户端不得据此排序）。
3. **`PATCH {enabled:false}`**：内核没有「暂停」操作，静默成功会让 UI 显示已暂停而提醒继续触发，
   因此回 `400 BODY_INVALID` + `details.reason:'ENABLED_UNSUPPORTED'`；要停请 `DELETE`。
   另：列表只投影 cron 形态，`at`/`every` 提醒不在 REST 列表中出现。

### 门禁

- `npm run typecheck` 0 错；`npm run test` 全绿（含新增 `tests/bff-rest.spec.ts`）；
  `npm run docs:check`（12 docs / STRUCTURE 72 锚点 / INTERFACES 87 锚点）；
  `npm run build` 通过。
- 文档同步：`docs/api/openapi.yaml`（+9 路径 / +13 schema）、`docs/project/API.md`
  （新增「REST 对等面」节 + 对等矩阵三项状态）、`INTERFACES.md`、`STRUCTURE.md`、
  `SECURITY.md`。

## 2.7.2 · 版本升级与测试同步（2026-10-28）

**基于**：v2.7.1。主要完成版本号从 2.7.1 升级至 2.7.2，同步测试预期值、文档版本坏ges与产物校验值。

### 变更内容

- 将 `package.json` 与 `src/shared/version.ts` 版本号从 `2.7.1` 升级至 `2.7.2`
- 更新测试用例 `tests/mobile-ws.spec.ts` 中的 `dshVersion` 预期值为 `2.7.2`
- 更新文档坏ges：`README.md`、`README.en.md` 版本坏ges为 `v2.7.2`
- 发版流程：完整执行 `scripts/release.sh`，包含门禁检查、打包、tag、双推、两站 Release、npm 发布、全渠道回读

### 备注

本次发版主要是版本升级与文档同步，无功能改动。所有测试用例通过，文档一致性达标。

## 2.7.1 · 修「发文件永远失败」：解包内核的 `{agent}` / `{error}` 包装对象（2026-10-27）

**基于**：v2.7.0。一次**纯缺陷修复**，只有一处实现改动 + 三条回归用例，其余代码零改动。

### 现象与根因

真机上的表现是「发文件永远 400/500，报错信息完全指不到原因」，附件上传与 agent preset
选择两条路径都挂，而日志里只有一句：

```
DSH_TYPEERROR: Cannot read properties of undefined (reading 'header')
```

追到 `agentFor()`：它拿 `host.sessionController.resolveAgent(sessionId)` 的返回值直接当
Agent 用。但内核**返回的是包装对象**，不是 Agent 本体 ——
`dsh-api-session-controller/lib/index.js:365-368` 的 `liveAgent()` 与 `:221-246` 的
`resolve()` 都是 `{ agent }`（成功）/ `{ error }`（失败）这个形状。

于是 `agent.session.header.origin` 变成 `undefined.header.origin` —— 桥把 `{agent: {...}}`
当成 Agent 传给 `fileUploads.upload()`，内核按 Agent 契约去读 `session.header`，
读到的是 `undefined`。**报错点在消费侧**，所以栈里看不到桥的位置，这也是它「指不到原因」
的真正理由（`PITFALLS.md` §论证要先追到消费侧 的又一例）。

### 修法

- 识别包装形状（对象且含 `agent` 或 `error` 键）：成功解出 `.agent`；失败**原样抛 `.error`**，
  保留内核给的稳定 code。这一点是刻意的 —— 一律压成 `session/agent-unavailable` 会让
  「会话不存在」看起来像「会话没在跑」，排查方向直接跑偏。
- **保留裸对象兼容**：某个内核版本或测试替身直接返回 Agent 本体时照旧可用，不制造新分支。
- 三条回归用例钉住三种返回形状（包装成功 / 包装失败 / 裸对象），失败路径断言的是
  「内核的 code 原样透出」而不是「抛了错」。

### 门验

`tsc` 0 错误、`vitest` **76 文件 / 701 用例**全绿、`docs:check` 通过、`build` 通过。

## 2.7.0 · 对齐 DSH 0.2.1-rc.3 的四项能力提升（2026-10-25）

**基于**：v2.6.1。rc.3 与桥的兼容性做了全量核对（305 个包逐个 sha256 比对：285 个代码零改动、
20 个有实质改动，10 个硬依赖服务提供方全部落在零改动名单，4 个 slot 全保留、删除 0），
结论是桥不改一行也能在 rc.3 上跑（已实测启动 + 探活 + 客户端模块图 + 桥 bundle 全通）。
这一版做的是把 rc.3 送上门的新能力真正接进来，不是修兼容。

### 一、模型目录补上 `contextWindow` / `maxTokens`

`ModelProviderGroupView.models` 早就声明了这两个字段，但全仓无赋值 —— 永远是 undefined。
根因在契约层：内核 `ModelCatalogModel` 只有 `id` / `name` / `description` / `reasoning`，
容量只在 `llm.resolveModelInfo(provider, model)` 的 `context` / `defaultMaxTokens` 里。

做法：新增 `modelCapacityOf`，按 `provider + model` 缓存 10 分钟（与内核
`DEFAULT_MODELS_MAX_AGE_MS` 对齐），**失败不缓存**（一次 RPC 抖动不该让某模型十分钟没容量），
`Promise.all` 并发查（几十个模型串行会把选择器拖成几秒空白），且**内核自己给了就不覆盖**。
接入 `sessions.models` 与 `llm.models` 两处门面（两者同源）。

wire schema 无需改 —— `docs/api/openapi.yaml` 的 `Model` 与 `ProviderModel` 早已含这两个字段。

**实测注意**：DSH Web 的模型选择器只渲染 `name`，不读 `contextWindow`，所以 Web 界面上看不到
容量数字。该字段的实际受益方是读 REST 的客户端（安卓端已接，见 dsh-companion v2.2.55）。

### 二、插件清单多了右侧栏形态

成为 `SidebarRightTabDefinition` 提供方：注册 `dsh-remote-bridge-plugins` 这个 tab 类型，
带一个 `guide` 条目（`order: 40`，排在官方 files/terminal/browser 之后），body 复用
`/settings/plugins`。rc.3 起该卡片可被 pin、出现在 guide 的 More 菜单里；rc.2 的 `GuideBody`
没有 `entryPins` / `entryActions` / `setPinned`，卡片正常显示但**没有 pin 与 More 菜单** —— 属预期降级。

用 `ctx.inject(['sidebarRightTabs'], ...)` 动态注入而不是写进静态 `inject`：`sidebarRightTabs`
来自可选安装的 `@deepseek-ai/dsh-client-ui-sidebar-right`，写死会让那种宿主上整个桥不启动。

### 三、`POST /chat/sessions` 新增可选 `reuseBlank`

DSH 0.2.1 桌面端点「新会话」会回到那个工作区已有的空白会话，但内核 RPC 不做这层挑选
（`sessionController.create` 只在调用方显式传了 `sessionId` 时才复用）。桥补上这层：

- `reuseBlank` 省略 = `true`，对齐桌面语义；显式 `false` 强制新建。
- 判据与官方客户端 `createInWorkspace` 逐字同义：`blank && !archived && cwd 匹配 && 属于该工作区`，
  外加「声明了别的 preset 就跳过」（没声明不等于声明了别的，否则老会话全挑不中）。
- 老的 `rootId + path` 入口没有工作区摘要可用，判据退化为「同 cwd 且空白」。

**为什么默认 `true` 是安全的**：老客户端从不带这个字段，带上的行为才是它期待的那个；
安卓端一直不传 `sessionId`，所以这一版让它每点一次「新会话」回到同一空白会话 —— 那正是
DSH 0.2.1 桌面端的行为。

### 四、设置页新增「插件」卡片

`GET/PATCH /settings/plugins` 两个端点 v2.5.0 就有了，但桥客户端一直没有调用它们的方法。
这一版补齐：`WorkspaceApi.pluginInventory(checkUpdates)` / `togglePlugin(name, loaded)`，
设置页第七张卡（清单 / 启停 / 检查更新），以及「打开插件列表」按钮。

按钮调 `pluginNavigation.openList()` —— **rc.2 没有这个方法**（只有 `openBundle`），
所以做 `typeof nav.openList === 'function'` 特性检测，不支持时提示而不是假装成功。
版本判断在这里是错的：能力位才是契约，版本号只是间接证据。

插件清单的四个类型（`PluginEntry` / `PluginInventory` / `PluginState` / `PluginToggleResult`）
从 `src/host/plugin-inventory.ts` 迁到 `src/shared/contracts.ts`：浏览器半边必须能 import 它们，
而 `client/` → `host/` 是 STRUCTURE.md 明令禁止的依赖方向（会把 Node 内置模块拖进浏览器包）。
`host/plugin-inventory.ts` 保留 re-export，既有 import 路径不变。

### 测试与门禁

`tsc --noEmit` 0；`vitest run` **76 files / 698 tests** 全过（新增
`tests/client-plugins-api.spec.ts` 5 例钉请求形状、`tests/plugins-tab.spec.ts` 5 例钉 tab 定义
与 CSS 变量块）；`docs:check` 51/55 锚点双向一致；`build` client 757 kB + host 441 kB。

### 实测（rc.3 隔离实例，非静态推断）

启动 rc.3 隔离 profile 装入本版后：`GET /settings/plugins` 返回
`profile: web, available: true, loaded: 14, problems: 2, items: 16`；
`GET /chat/sessions/{id}/models` 返回 `free:mimo-v2.6-flash-free ctx=1048576`、
`free:beam-free ctx=131072`（容量已填）；`reuseBlank` 四种语义逐一验过
（默认复用同一空白 / `false` 新建 / 指定 preset 跳过不符的空白 / 不带 preset 取列表第一个）；
客户端 bundle 757102 字节，含 `dsh-remote-bridge-plugins`、`sidebarRightTabs`、`daw-plugins-tab`。
截图存于 `dsh-021cmp/shots/`（右侧栏 guide 出现「插件」卡片、点开后完整清单、guide More 菜单）。

### 未做

- 遥测扩充（`send_button_click` 加 `is_new_session` / `agent_preset`、`code_work_view_toggle` 等）——
  那是 DSH 官方遥测 schema，与桥无关。
- rc.3 的 `draft.whenDraftExists` —— 它是**客户端** `dsh-client-ui-workspace` 的草稿行为，
  不经内核 RPC，桥无从透传。

### 补记（2026-10-25 晚）：三个跨平台测试缺陷

v2.7.0 的 CI 在 macOS / Windows 上红了一片。查下来是**三个独立的测试缺陷**，产品代码零改动。
其中两个是既有的（v2.6.1 就在红），一个是我这版引入的。三处一起修掉。

**一、`tests/chat-adapter.spec.ts` —— 路径未规范化（本版引入，影响 6 个 OS×Node 组合）**

新增的 6 条 `reuseBlank` 用例用 `path.join(base, 'project', 'ws')` 拼路径去比对
`session.cwd`，但 `database.addRoot()` 内部走 `canonicalRoot()` → `realpath()`。
macOS 上 `/var` 解成 `/private/var`、Windows 上临时目录解成 8.3 短名，于是
`session.cwd === summary.path` 永远不相等 → `WORKSPACE_NOT_FOUND`。Linux 上两者恰好
相同，所以本地一直绿。用符号链接实验实证过差异真实存在。

修法：先 `mkdir` 出 `ws`，再 `addRoot`，然后用 `root.realPath` 拼路径 —— 规范化的唯一真源
是数据库返回的那个 `realPath`，不是测试自己拼的字符串。

**二、`tests/file-service.spec.ts` —— 竞态测试靠运气（既有，v2.6.1 的 macOS 失败就是它）**

原测试 `files.list()` 后立刻 `await rm()`，靠「rm 恰好落在 `readdir` 之后、`lstat` 之前」
那个几十微秒的窗口。rm 早一步则名字压根不在清单里，晚一步则该条目的 lstat 已完成 ——
两种都不抛错。实测 15 次红 1 次（约 7%）。

修法：铺 40 个填充项把窗口撑开（每批 32 个 lstat，目标 `zzz-gone.txt` 字典序排最后 →
落在最后一批），循环最多 25 次直到命中，并用下限断言兜底。连跑 20 次全过。

**三、`tests/websocket-broadcast-backpressure.spec.ts` —— 靠「单帧必然越线」制造背压（既有，Windows 必红）**

这条查了三轮，前两轮结论都是错的，完整记下来免得后人再踩。

**第一轮（错）**：以为「一条 8 MiB 帧必然越过默认 4 MiB 高水位」是平台假设 —— Windows 的
socket 缓冲更大，8 MiB 被一口气吞下。于是把水位压到 64 KiB。**CI 上 Windows 照样红**，
失败点还移到了新加的服务端连接表判据上 —— 连接根本没被关。

**第二轮（也错）**：做了对照实验 —— 在 Linux 上把 `pauseReading()` 换成空实现，能复现
Windows 的症状。于是判断是「戳私有 `_socket.pause()` 在 Windows 上不生效」，改成了
`ws` 的公开 `pause()`。**但 CI 上 Windows 仍然红** —— 因为 `ws` 的 `pause()` 内部
**就是** `this._socket.pause()`（`node_modules/ws/lib/websocket.js:356`），这个改动等于没改。
教训：换 API 之前先读一眼它的实现，别假设「公开的」就等于「行为不同」。

**第三轮（对）**：直接实测 `bufferedAmount` 的构成 —— `ws` 的定义是
`this._socket._writableState.length + this._sender._bufferedBytes`，**内核发送缓冲已经收下
的字节不计入**。Windows 的默认发送/接收缓冲远大于 Linux loopback，一条 8 MiB 帧能被内核
一口气吞掉，服务端看到的 `bufferedAmount` 始终是 0，`noteHighWater()` 一次都不触发，
连接自然永远不关。平台差异在**内核缓冲容量**，不在暂停方式。

修法：不再依赖「单帧必然越线」，改成**持续灌帧直到背压真的发生** —— 客户端不读，内核缓冲
迟早填满，之后每帧都堆在 `bufferedAmount` 里。这一步与平台无关，只是「需要灌多少帧」不同。
循环上限 40 轮 + 8 秒截止时间，真出问题不会让用例挂死，且失败时把灌了几轮打出来。

保留前两轮的成果：`startHarness` 的 `highWaterMarkBytes`（64 KiB 水位让触发更快）、
服务端连接表判据（客户端读被暂停时看不到 close 帧，这个坑同文件另一条用例的注释里已指出）。

验证：连跑 4 次全过；完整套件 76 files / 698 tests 全过；反向验证 —— 去掉 `pause()` 后
用例仍能通过（因为灌帧足够多），说明判据不再依赖暂停这个动作，只依赖「对端不读」。

三处修完后四道门禁：`tsc --noEmit` 0；`vitest run` 76 files / 698 tests；`docs:check`
51/55 锚点；`build` client 757.03 kB + host 440.69 kB。

**结果：CI 首次全绿。** 提交 `cc77cb6` 经 mirror-sync 同步到 GitHub 后，run
`40185031716` 的 **12 个 job 全部 success** —— 包括此前一直红的
`core (windows-latest, 22.19.0)`、`core (windows-latest, 24)`、
`profile-install (windows-latest)`、`profile-install (macos-latest)`。v2.6.1 时
Windows/macOS 就已经在红，这次一并转绿，不是靠放宽判据换来的。

（早前几轮我曾判断「Windows/macOS 的 profile-install 是 CI 基础设施层面的既有问题、
不在本仓代码内」—— 那个判断是错的，它们红的原因就是同一个 websocket 用例。
凡是「某平台一直红」的结论，都该先把它那条用例的失败原文读出来再下。）

## 2.6.1 · SEC-H11 SSRF 与凭据外泄修复 + 设备身份自动识别（2026-10-23）

**基于**：v2.6.0（含 `settings-namespaces-v1` 能力位补漏）。这是一次**安全修复**，
起因是用户问「看桥还有其他的漏洞吗」——于是把审计做成实测而非推理：直接 curl 打
运行中的桥，用真实凭据验证攻击链是否成立。

### 发现过程

问题不在命名空间写策略，而在**旁边那条专用路由**。`SECURITY.md` 明写 `llm-*`
（供应商、模型、Base URL）只读，理由是「手机能改 Base URL = 把模型请求引到攻击者的
端点」；但 `isSettingsNamespaceWriteAllowed` 只被 `mutateNamespace` 调用，
`createProvider`/`updateProvider`/`discover` 三个写入口一次都不检查。同一个目标，
一条路堵死，另一条路敞着。

比「能改配置」更糟的是 `discover`：它把 `baseURL` 交给内核发 `GET {baseURL}/models`，
内核**带着该供应商已配置的真实 key**。实测起一个 python http.server，对官方
`deepseek`（`DEEPSEEK_API_KEY` 已配置）发起 discover，服务端日志里直接收到：

```
GET /v1/models
authorization: Bearer sk-…（真实生产 key）
user-agent: deepseek-harness/0.2.1-rc.2
```

也就是说这不是 SSRF 而已，是**凭据外泄**：攻击者只要让受害者点一下「发现模型」，
或者自己持 `settings.write` 直接调，就能拿到明文 key。

三个入口都没拦：`createProvider` 只判 `input.baseURL.trim() === ''`，
`updateProvider` 只判 `value === null || value === ''`，`discover` 原样透传。

**持久化变体更彻底**：`PATCH /settings/providers/{id}` 改 `baseURL` 会真写进配置，
此后每次聊天都把 key 打到新地址。而 `router.ts` 的审计只记 `providerId` 不记地址
（`discover` 的 baseURL 更是临时覆盖、不落配置），所以**事后无法从审计追溯凭据被
打到哪个地址** —— 取证盲区。

**零测试覆盖**：`grep baseURL tests/*.spec.ts` 找不到任何 ssrf/private/169.254 断言，
`tests/settings-adapter.spec.ts:79-86` 只验了 `https://api.example/v1` 这条正常路径。

顺带发现配对默认权限自相矛盾：WebUI「生成配对码」默认勾满七档 scope（含
`settings.write`），而「生成配置文本」那条路径刻意只给五档（注释
`No scopes on purpose`）。`CHANGELOG-DEV.md:2913-2915` 又明写 `settings.write`
「是用户显式要求才给的东西」——三处声明与默认值互相打架。

### 修了什么

**① 地址策略（新文件 `src/host/provider-url-policy.ts`，186 行）**

三道闸门，三个写入口全部生效：

| # | 判据 | 拒绝码 | 挡的是什么 |
|---|---|---|---|
| 1 | 绝对 URL + 协议限 `http`/`https` | `400 PROVIDER_BASE_URL_INVALID` | `file:`/`gopher:`/`data:` 这类由 URL 解析器自己发起的协议 |
| 2 | 私网/回环/链路本地/CGNAT 默认拒绝 | `403 PROVIDER_BASE_URL_FORBIDDEN` | SSRF：内网探测、云元数据 `169.254.169.254` |
| 3 | 已存凭据的供应商换 host 必须同时给新 key | `403 PROVIDER_BASE_URL_REPOINT_FORBIDDEN` | 换成攻击者的**公网**域名 —— 闸门 2 对此无能为力 |

闸门 3 是**实施中补的、审计报告里没有的**：只拦私网不够。攻击者不需要内网，
他只需要一个公网域名 —— 内核照样会把 key 发过去。真正的不变量是「不能让内核把
已有凭据发到新目的地」。所以只在 `baseURL` 的 host 真的变了、且该供应商
`credentials.describe` 报 `configured: true` 时才查，纯改 models/显示名/同 host 改
path 都是零额外开销的日常操作。

`allowPrivateProviderHosts` 放行自建 LLM（ollama 默认 `127.0.0.1:11434`）。两种粒度：
带端口条目按 `host:port` 精确比对（推荐），裸 host 条目放行该主机全部端口。不支持
CIDR —— 只接受精确 host。理由：放行 `192.168.1.5` 等于放行它上面所有服务，而 ollama
只在 11434。

**刻意不做 DNS 解析**：校验时解析一次、内核发请求时再解析一次，中间可变（TOCTOU），
而且会给出「已经校验过」的错觉。攻击面因此被收窄到「攻击者必须控制一个公网域名」，
而不是「攻击者必须控制 DNS」。

**② 实施时发现的一个真绕过**

`new URL('http://[::ffff:127.0.0.1]/v1')` 会把 hostname 归一化成
`[::ffff:7f00:1]`（十六进制形式）。最初只匹配点分十进制 `::ffff:(\d{1,3}\.){3}`，
等于完全没挡。改成 `embeddedIPv4()`：先把末尾点分 IPv4 换成两组十六进制，再统一
展开 `::` 得 8 组，判前 5 组为零且第 6 组为 `0xffff`（映射）或 `0`（兼容），
后两组拼回 IPv4 再递归判私网。

**③ 配对默认权限收窄**

`src/shared/contracts.ts` 新增 `DEFAULT_DEVICE_SCOPES`（五档：`chat.read`、
`chat.write`、`files.read`、`files.write`、`settings.read`），**刻意不含**
`files.delete` 与 `settings.write`。三条配对路径（配对码 / 配置文本 / 隧道配置文本）
共用这一份 —— 修复前它们各写各的，才会出现同一产品两种默认值。破坏性权限仍可由
用户手动勾选。

**④ 路径回显（SEC-H13）**

`plugin-inventory.ts:590` 的 `MANIFEST_UNREADABLE` 消息原本拼了 `manifestPath`，
经 `router.ts:539` → `router.ts:215-226` 顶层 catch 原样进响应体，泄露部署方的
用户名与目录结构。改成 `Cannot read the manifest of profile "${profile}".` ——
定位靠 code + profile 名（用户自己起的名字，不构成泄露）。全仓扫过，这是唯一一处。

**⑤ 能力位依据表**

`provider-settings-v1` 的依据从两条路径补成三条（补 `PATCH /settings/providers/{providerId}`）。
三条路径同进同出，合成一条位，但依据要列全 —— 否则以后有人删掉一条路径，
机检看不出依据少了一条。

### 测了什么

- `tests/provider-url-policy.spec.ts`（**新增 29 例**）：协议白名单 5 例；空串与相对值；
  私网默认拒绝 12 例（`127.0.0.1:11434`、`localhost:1234`、`[::1]:8080`、`10.0.0.5`、
  `172.16.3.4`、`192.168.1.1`、`169.254.169.254`、`100.64.1.1`、`0.0.0.0:8080`、
  `[::ffff:127.0.0.1]`、`[fd00::1]`、`[fe80::1]`）；拒绝时不回显完整 URL；公网放行 4 例；
  白名单粒度 4 例（带端口钉住 `:11434` 而不放 `:8080`）；`isPrivateHost` 边界 22 例。
- `tests/settings-adapter.spec.ts`（4 → **12 例**）：新增「credential repoint guard」
  6 例（拒绝换 host 且**未发生任何 mutation**；同 host 改 path 放行；同时给新 key 放行；
  给新 key 仍拒私网——地址策略先于重定向闸门；无凭据供应商不设防；纯编辑不受影响），
  以及 discover 的地址策略 2 例（拒绝时**未发生任何 discovery 调用**；白名单端口放行）。
- 全量 `pnpm check` 全绿：typecheck → **71 文件 / 630 用例**（原 593，+37）→
  docs:check → build。

### 未做 / 已知边界

- **本次发版包含**：版本号已升到 2.6.1，随本版一起发布。
- 未部署（部署要重启桥，会断手机连接）。
- **不防 DNS 重绑定**：攻击者控制域名后可以先解析到公网、请求时解析到内网。根治需要
  「解析结果校验 + IP 钉死」，那要改内核的请求路径，不在本仓范围内。已在
  `SECURITY.md` 的残余风险里如实记录。
- 三端客户端**无需改动**：新错误码只会出现在它们本来就没走过的写入路径上；旧客户端
  收到 403 会显示服务端给的 message。

### 设备身份自动识别与改名通道

**基于**：上一个未发布节（SEC-H11）。起因是用户从鸿蒙侧反馈的一个具体现象：
**鸿蒙手机在设备表里被登记成「Android 设备」**，而且设备表里躺着 8 条一模一样的
「Android 设备」，谁也认不出谁。

### 根因（三处，缺一不可）

1. `router.ts` 的 `buildConfigText` 在生成 `DSH1:` 配置文本时，`deviceName` 缺省
   落硬编码 `'Android 设备'`，并且**立即** `exchangePairing` 登记入库。配置文本路径
   是「人已出门、电脑在家」的主路径，所以桌面端与隧道一键生成的设备全顶包这个名字。
2. `openTunnelForCommand` 的隧道路径同款硬编码默认值。
3. **没有任何改名通道**：`PATCH /manage/devices/{id}` 只接受 `scopes` / `rootIds`。
   已登记错的设备名只能直接改库 —— 用户的原话是「已登记错的设备名没有任何 API 能修」。

### 为什么不能「在配对时问清楚」

配对发生在**生成配置文本那一刻**，而那时桥对「将来谁来用这个令牌」一无所知 ——
这正是要修的那个时序问题。正确的时序是「先有连接，再有身份」：真正的平台与型号
要等设备**第一次发请求**才拿得到。

### 做法

- 新增 `src/host/device-identity.ts`（纯函数）：解析结构化上报头
  `X-Dsh-Device: <platform>/<model>`，没有则从 `User-Agent` 兜底推断平台。
  **UA 只用于判平台，不抠型号** —— okhttp 与 ArkWeb 的默认 UA 里都没有机型，
  硬抠只会得到错的东西，而错的型号比没有型号更糟。`DEVICE_PLATFORMS` 白名单
  之外的平台值整条丢弃（自造的平台会让界面显示一个不存在的标签）。
- 认证路径顺带落库：`auth.ts` 的 `principal()` 在拿到设备后调
  `recordIdentity`。三个克制点写在注释里：只在探测结果与库里不同时才写
  （一台设备一生通常只写一次，否则每个读请求都变写请求）、写失败**不影响鉴权**
  （设备名是显示问题，不该让设备连不上）、**绝不参与授权判断**。
- `devices` 表加三列 `platform` / `model` / `name_source`，走 PRAGMA 探测的
  幂等迁移（`ADD COLUMN` 不认 `IF NOT EXISTS`，与 `roots.builtin` 同款）。
- 改名语义收在 `name_source` 一个字段上：`default`（配对占位名）与 `detected`
  （自动生成的）可以被后续探测覆盖，**`declared`（用户手工改的）永不再动** ——
  用户起的名比机器猜的准。老库的 NULL 保守当作 `declared`：名字不动，只补身份两列。
- 两处硬编码默认值改为 `DEFAULT_DEVICE_NAME = 'Mobile device'`（平台无关），
  并与 `exchangePairing` 原有的英文兜底取同一个值 —— 两条路都是「我还不知道这是啥」，
  不该给出两个不同的说法。
- `PATCH /manage/devices/{id}` 新增只改名（body 只有 `name`）；两者同时给时
  **先改名、后改权限**，因为权限变更失败时留下一个已改的名字无害，反过来则是
  「权限已变但界面报错」。
- `devices/self` 回传 `platform` / `model` / `nameSource`，让客户端第一次请求就能
  看到自己的身份。WebUI 设备行显示平台 · 型号，编辑态多一个改名输入框，
  自动来的名字带「自动识别」徽标。

### 三端需要配合的一件事

桥现在会认 `X-Dsh-Device` 头，但**客户端得先上报**才有型号。安卓（OkHttp）与
鸿蒙（ArkWeb）当前都不设 UA 也不带这个头，所以现状是「平台可能认得出来、型号一定
没有」。要拿到型号，客户端需要在请求头里加一行
`X-Dsh-Device: <platform>/<build.MODEL>`（鸿蒙侧用 `deviceInfo.marketName`）。
这条已作为下游投单需求发出。

### 测了什么

- `tests/device-identity.spec.ts`（27 例）：结构化头优先于 UA、UA 兜底的平台判定
  （**鸿蒙必须先于 Android 判** —— 鸿蒙 UA 同时含 Linux 与 Android，顺序错了
  就是用户报的那个 bug，所以这几条是回归断言）、型号清洗与截断、`describeDevice`。
- `tests/device-identity-db.spec.ts`（13 例）：身份落库、占位名首次探测被改名、
  自动名可持续更新、`declared` 永不覆盖、老库 NULL 当 `declared`、
  「无变化返回 false」（调用方据此跳过设备版本号递增）、手工改名、空名拒绝、
  未知/已撤销设备拒绝、超长截断、列表暴露身份、**老表结构迁移幂等**。
- `tests/device-identity-http.spec.ts`（12 例）：认证路径落库且 `devices/self`
  立刻可见、UA 兜底、认不出时不猜（名字保持占位）、改名 API、非字符串名 400、
  空 body 400、只改权限不动名字、改名+改权限一次请求、经代理的改名被拒、
  Host 非回环被拒、未知设备不回显绝对路径。
- 全量 `pnpm check` 全绿：typecheck → **74 文件 / 682 用例**（原 71/630，+3 文件 +52 例）
  → docs:check → build。

### 未做 / 已知边界

- **本次发版包含**：与上面的 SEC-H11 同一个版本（2.6.1）一起发布。
- 未部署（部署要重启桥，会断手机连接）。
- **不改名不会自动修好历史数据**：老库里那 8 条「Android 设备」的 `name_source`
  是 NULL，按保守策略当作 `declared`，不会自动改名。需要用户在 WebUI 里手动改一次
  （现在有入口了），或直接改库。
- 型号依赖客户端上报；桥这边只做「有就用、没有就不猜」。

## 2.6.0 · 通用设置命名空间面 + IM 远程开隧道（2026-10-22）

**基于**：v2.5.2。目标是不再为每个插件写专用设置接口 —— 手机端直接读内核按插件
划分的设置命名空间、按 `schema` 自行生成表单，新装插件无需改 App。

**改动**：

- 新增 `GET /api/v1/settings/namespaces`（`settings.read`）与
  `PATCH /api/v1/settings/namespaces/{ns}`（`settings.write`），形状与错误码见
  `docs/project/API.md` 同名小节与 `openapi.yaml` 的 `SettingsNamespace*`。
- 写策略默认只放行 `ui-*` 与以 `locale` 结尾的命名空间；`llm-*`/`permission`/
  `agent-default-model`/`subagent-*` 只读，唯一放宽入口是插件配置
  `settingsWriteNamespaces`（精确 ns 或 `前缀*`，默认空）。理由见 `SECURITY.md`。
- 密钥两道脱敏（内核 `redactSecrets` + 桥按 `secrets[].path`/键名兜底），审计
  `settings.namespace.mutate` 只记字段路径，不记值。
- 纯逻辑拆到新文件 `src/host/settings-namespace.ts`（写策略/脱敏/ops 校验/投影），
  `settings-adapter.ts` 只保留 RPC 调用与错误映射，避免越过 600 行单文件预算。
- 新增 `tests/settings-namespaces.spec.ts`：鉴权、策略、脱敏、revision 冲突、
  ops 校验、审计，以及「非允许 ns 不触达内核 mutate」。

**未做**：未升 `package.json` 版本号、未发版；真实内核的 `settings.mutate` 已由桥代理，
真机验收待发版后由用户执行。

### 补漏：`settings-namespaces-v1` 能力位（2026-10-23）

**发现的经过**：用户升级到 2.6.0 后要求核实「能力位有没有生效」，对账时发现
`git diff v2.5.2..HEAD -- src/host/capabilities.ts` **无输出** —— 新增了两条对外路径，
能力位数组却一字未动，仍是 29 项。

**为什么这次不能套用「不加能力位」的豁免**：本仓此前几次不加位都写明了理由
（`CHANGELOG-DEV.md:855`「收到就刷新，不是分支关系」、`:1003`「没有客户端需要分支」）。
而 `settings/namespaces` 恰好是**需要分支**的那一类 —— 老桥（<2.6.0）没有这两个路径，
客户端必须能把「这台服务端没有这个能力面」与「有但读失败」分开；这跟 `job-list-v1`
同属可选能力面，不是纯声明。同时它依赖 settings 服务（缺失时 `503 SETTINGS_UNAVAILABLE`，
见 `settings-adapter.ts:207`），本就符合 `CAPABILITY_REQUIREMENTS` 的适用场景。

**改动**：

- `src/host/capabilities.ts` 数组加 `'settings-namespaces-v1'`，注释写明两条路径依据。
- `tests/capabilities.spec.ts` 的 `EVIDENCE` 加 `['/settings/namespaces', '/settings/namespaces/{ns}']`；
  双向断言（每条位都有依据 / 依据表无孤儿）随之通过。

**影响面**：现网**无**行为变化 —— 三端客户端早已按 `404/403 静默降级` 守卫
（安卓 `HarnessNamespacesViewModel.kt:148`、桌面 `AppStateSettingsNamespaces.kt:80`、
鸿蒙 `HarnessViewModelCatalog.ts:481`，三者都刻意排除 503 以免把真故障当降级吞掉）。
这次补的是**契约缺口**：第三方客户端按位探测时不再探不到这个能力面。

**验证**：`npx vitest run tests/capabilities.spec.ts` → 7/7 通过。

### IM 远程开隧道：宿主命令 `/tunnel` 与工具 `open_tunnel_config`

**动机**：真实场景的缺口 —— 人已出门，才发现电脑上的隧道没开、配置文本也没发给自己。
此时没有任何入站通路，WebUI 与 App 都够不着；但 IM 机器人是**本机主动连出去**的长连接，
不需要入站端口，正好是这条「反向开机」通道。

**改动**：

- 新增宿主命令 `/tunnel`（全局层 `ctx.commands.register`）**与**工具 `open_tunnel_config`
  （全局层 `ctx.tools.register`，`tools` 服务缺失时静默跳过），实现在新文件
  `src/host/im-command.ts`。两者共用 `ApiRouter.openTunnelForCommand()`，回的都是
  「隧道地址 + 设备名 + 一行 `DSH1:` 配置文本」。
- **为什么两个入口都要**：`@xmanrui/dsh-im` 5.4.0 的斜杠命令表封闭（内置 31 条 +
  `/compact`/`/clear`/`/permission` 三条固定委派），没有「未知命令转交宿主命令表」的通用派发、
  也从不查 `commands.list` —— IM 里发 `/tunnel` 只会变成一句普通消息。所以命令给能发命令的
  客户端，工具给只会说话的 IM 窗口（用户说「帮我开隧道」→ 模型调工具）。
- `src/host/router.ts` 把 `POST /manage/cloudflare/create` 的实体抽成私有
  `createTunnel(createBody, requestId, actorLabel)`，新增公有 `openTunnelForCommand()`；
  HTTP 入口与命令入口共用同一条实现，避免「一键出令牌」在两条路径上漂移。
- 能力边界：**只开不停、不接受参数、不读文件**。隧道已在运行时复用当前地址出配置，
  不重复 `startQuick`（`createTunnel` 里第二次 spawn 会撞 `TUNNEL_ALREADY_RUNNING`）。
- 审计：`action=cloudflare.create`，来源标签 `im-command`（本机管理面是 `loopback-admin`），
  复用场景额外记 `details.reused=true`。
- **不新增任何 REST 端点、不给管理面判据开任何口子**：命令在进程内直接调用路由方法，
  所以不需要（也不应该）为它豁免 `TUNNEL_MODE_ADMIN_DISABLED`。
- 测试：`tests/im-tunnel-command.spec.ts`（8 例：成功文案/参数拒绝/失败降级/并发保护/注册注销）
  与 `tests/tunnel-create-config.spec.ts` 新增 4 例（起隧道+等地址、复用不 spawn、等不到地址抛错、
  审计来源标签）。
- 文档：README 新增「在聊天窗口里远程开隧道」一节（含 allowlist 告警框）、
  SECURITY.md 新增「IM 命令 `/tunnel` 的信任边界」、INTERFACES.md 注明宿主命令不在 REST 表内、
  STRUCTURE.md 补文件行。

**未做**：未升版本号、未发版；口令/白名单门禁**不在本仓**——依赖 `@xmanrui/dsh-im` 的
访问策略（allowlist + `canExecuteCommands`），部署侧必须保持白名单模式。

### 一键清理未使用设备 + 审计页下线

**动机**：单人自用场景下，审计面板价值远低于它的界面成本；而设备列表会随着换机慢慢堆灰。
所以「看得见的历史」让位给「一键收拾干净」。

**改动**：

- 新增 `POST /manage/devices/prune`（管理面，body `{olderThanDays}`，1..3650），
  按**最后使用时间**清理：`COALESCE(last_seen_at, created_at)` —— 从没认证过的设备按
  创建时间算，避免「刚配对没连过」被当成老设备秒删。凭证一并删除，不做软删。
- 管理面「已配对设备」新增天数输入与「清理 N 天未使用设备」按钮（带确认、结果提示：
  清了多少台 / 一台都没匹配）。
- 每次清理写一条 `device.prune` 汇总审计（只记天数与删除数，不记设备名）。
- **审计面板下线**：`ADMIN_TABS` 移除 audit 卡片，客户端不再拉 `/manage/audit`；
  服务端审计记录与保留策略不变（仍按 90 天/20 万行清理），随时可用 curl 取回。
- `tests/i18n.spec.ts` 的卡片数量断言改为按 `ADMIN_TABS` 推导，不再写死 7。
- 新增 `tests/device-prune.spec.ts` 4 例：老设备被清、从没认证过按创建时间清、
  天数夹取、审计汇总。

**同时修掉的真机事故**：`apply` 尾部注册失败会让 cordis 拆掉整个 fiber，留下
「healthz 200 但所有内核服务端点 400 inactive context」的半死桥。现在两处可选入口注册
全部 `try/catch` 降级，见 `PITFALLS.md` 的「apply 尾部抛错会留下半死桥」。

## 2.5.2 · 五维全量治疗 + 隧道一键出令牌（2026-10-22）

本版基于 v2.5.1 的五维代码审计（安全/功能/性能/界面/按钮反馈）做全量落地，
完整问题清单与手术过程见 `研究类/remote-bridge-优化-20261022/` 下的五维报告与手术报告。
要点：

- **安全**：修复高危的 `GET /api/v1/debug/host-services` 免鉴权信息泄露（移到鉴权后、
  要求 `settings.read`，OpenAPI/代码/文档三方契约门禁）；限流改本机/隧道双桶消除共桶自伤；
  cloudflared 下载加 SHA-256 校验旁车与版本统一；非法 URI 编码统一 400 而非 500；
  CORS 仅回环回显、错误响应脱敏、审计补 requestId 并与业务同事务、图片上传 stat 前置+
  文件名哈希自证、游标严校、`/manage` 前缀精确匹配等（SEC-H1~H10）。
- **功能**：能力位按 jobs 服务可用性运行时过滤；OpenAPI 补齐 4 个已实现端点并建立
  router↔yaml 双向 diff 与 security 豁免集门禁；审批/提问 10 分钟超时自动结算。
- **性能**：WS 广播改 per-socket 队列（连接间并行、慢连接不连坐）+ 30s 心跳 + 背压踢连接 +
  32 连接/1 MiB 上限；历史裁剪单遍序列化；弱 ETag 真 304；审计/幂等表保留策略；
  FrameHub 有界队列丢帧并发 `connection.resyncRequired`；RPC 10s 超时与指标采集等。
- **界面/按钮**：修复 `@mediaa` 拼写导致整条窄屏规则失效、box-sizing 漏网导致 375px 横向溢出；
  普通按钮/输入框深色令牌适配；禁用态样式与 not-allowed；隧道进度 i18n（不再硬编码中文）；
  危险操作统一二次确认；成功反馈条/配对码倒计时与复制/隧道地址复制/审计空态与分页/
  设备最后使用时间与 uuid 缩写/灯箱点图不误关+失败占位+多图切换；语言开关挂到面板顶栏；
  死样式清理。测试从 226 增至 557 例、e2e 4 增至 8 例（新增 375px 窄屏契约）。

下面记发版前三轮真机手工测试暴露并修掉的**隧道管理面回归**（同日）。

### 第一轮回归：一键出令牌失败、关隧道后按钮全废

#### 现象（用户真机实测）

1. 点「开启隧道并生成配置」：隧道开了，但配置文本没出现、也找不到复制入口。
2. 关闭隧道后，隧道区按钮全部灰掉，无法再操作。

#### 根因（两者同源）

v2.5.1 的安全模型是「隧道运行中整个 `/manage/**` 判据 0 一律 403」，豁免集只有只读的
`status`/`activity`：

1. 客户端的一键串联是「先 `create`，再 `POST /manage/config/text`」。`create` 一成功隧道即
   active，第二步必然撞判据 0 返回 403，配置面板永远不出现。
2. 连 `POST /manage/cloudflare/stop` 自己都不豁免 —— 隧道一开本机面板无法体面停机；
   同时 `status` 403 使整页状态刷新失败、根列表被当成空，主按钮
   `disabled={tunnelBusy || roots.length===0}` 永久禁用（连停止路径一起被锁）。

#### 修复

- **`src/host/router.ts`**：
  - `TUNNEL_MODE_EXEMPT_PATHS` 加入 `/manage/cloudflare/stop`（唯一豁免判据 0 的**写**操作；
    判据 1/2/3 照旧，真实隧道来源带 `cf-*` 头仍 403；它的唯一效果是把管理面重新锁回，不提权）。
  - `POST /cloudflare/create` 接受可选请求体 `{ configText?: true, endpointLabel?, rootIds?, deviceName? }`：
    在隧道**起来之前**的同一次调用里 `waitForUrl(12s)` 并经抽出的私有 `buildConfigText()`
    顺带生成 `DSH1:` 令牌，响应在状态之外多带 `configText`、`url` 回填为等到的地址；
    等不到地址则返回普通 state（不带 configText），客户端轮询 status 后补一步。
    请求体在 `ensureCloudflared` 长耗时操作之前读完（流会随时间关闭）。
- **`src/host/cloudflared.ts`**：新增 `waitForUrl(timeoutMs, signal?)`，订阅 `onStatus`，
  地址出现/进程退出/有界超时三选一结算（unref 定时器、可取消、幂等清理）。
- **`src/client/api.ts`**：`CloudflareTunnelState.configText?`；`tunnelCreate(withConfig, options)`
  在 withConfig 时 POST `{configText:true,...}`。
- **`src/client/workspace.tsx`**：一键路径直接消费 create 响应里搭车的 configText，不再隧道后
  二次请求；`refresh` 对判据 0/代理 403 容错（保留旧 status、不弹红条、不清空数据）；
  主按钮只在「开启」路径要求 roots 非空，停止路径永不被 roots 锁死；隧道已运行时点
  「生成配置」改为一键「停止后重开并出令牌」（一次停止确认+一次开启确认，重开换随机域名已告知）。
- 文案：新增 `tunnelRestartAndGenConfig`（中英）；豁免口径同步到 `SECURITY.md`/`API.md`/
  `INTERFACES.md` 与 `auth.ts`/`router.ts` 注释（原「豁免端点只读无副作用」的描述已订正）。

#### 测了什么

- `tests/admin-loopback-escalation.spec.ts`：新增本机 stop 200 / 边缘 cf 头 stop 403 /
  config/text 仍 403 的矩阵（共 18 例）。
- `tests/tunnel-create-config.spec.ts`（新，4 例）：configText:true 同次调用返回
  configText（端点只有隧道地址）、设备真实落库、只起一次隧道；不带 configText 响应无该字段
  且不调 waitForUrl；waitForUrl 超时不 500、返回普通 state；隧道运行中 create 仍 403。

### 第二轮回归：重进设置页误显「隧道已停止」、按钮全废（同日）

- **现象**：隧道开着（手机正常连着），退出设置页再进来，药丸显示「隧道已停止」且所有按钮
  不可操作。
- **根因**：`refresh()` 把不豁免的 `GET /manage/status` 放在最前，隧道运行中它必 403，
  整个 try 中断 —— 后面豁免的 `tunnelStatus()` 永远走不到（全新挂载时 tunnel 停在
  undefined ⇒ 误显已停止），roots 也没加载（⇒ 按钮被 `roots.length===0` 锁死）。
- **修复（`src/client/workspace.tsx`）**：
  - 隧道状态提到刷新最前、独立 try/catch 且**无条件拉取**（它是全局管理面锁定判据，
    原来只在 remote 卡展开时拉，停在别的卡时门控全部失效）；
  - 新增 `managementLocked = tunnel?.running === true`：隧道期除「停止隧道」与
    「停止后重开并出令牌」两个出口外，加根/删根/监听/权限/配对/配置/关远程全部禁用，
    顶部显示常驻人话提示（新键 `managementLockedWhileTunnel`，中英），停止后自动恢复；
    `(status.remoteEnabled || managementLocked)` 保证重进页面（status 403）时出令牌入口仍渲染。
- **验证**：React18 + Playwright 一次性真点击台 19 断言全绿（重进停在 roots/remote 两张卡、
  运行中药丸/地址/停止出口正确、其余写操作门控、无假红条、停止后恢复、正常态不受影响）；
  tsc/vitest 67 文件 557 例/docs/e2e 8 例全过。

## 2.5.1 · 堵住隧道/反代下的管理面提权（安全修复，2026-10-21）

### 基于什么

2026-10-21 的安全审计报告 §3.1 与 §3.6 定案的两条真 bug（报告：
`研究类/安全与界面优化-20261021/安全审计-dsh-remote-bridge.md`）：

- **高危｜远程提权**：`/manage/**` 与回环 admin 头（`X-Dsh-Workspace-Admin: 1`）的唯一判据
  是「TCP 来源是否回环 + Origin 是否回环」。而插件自带的 cloudflared Quick Tunnel 用
  `--url http://127.0.0.1:PORT` 转发，**公网请求进到 bridge 时 `remoteAddress` 恒为 127.0.0.1**，
  回环校验对隧道流量完全失效。实测无凭据 `POST /manage/pairings` → 201 → 兑换出完整设备令牌
  （scopes 含 `files.write`）；`GET /manage/roots` 直接吐全部授权根的绝对路径。
  同类拓扑：ngrok、frp、Caddy/Nginx `proxy_pass 127.0.0.1`、SSH 端口转发、Tailscale Serve。
  放大器另有两条：`isLoopbackOrigin(undefined) === true`（curl 天然不带 Origin 即为「同源」），
  以及 Host 头完全没人校验（DNS 重绑定不设防）。
- **中危｜`.heif` 交接图 100% 打不开**：写盘表把 `image/heif` 映射成扩展名 `heif`，
  读取表把 `heif` 声明成 `image/heif`，而嗅探器对 ISO-BMFF 的 `hei*`/`hev*`/`mif*` 一律返回
  `image/heic`；一致性校验要求完全相等，于是恒 415。

### 干了什么

- **`src/host/auth.ts`**：新增统一判据 `adminRefusal` / `isLocalAdminRequest`，
  四层纵深（0 隧道运行中整体拒 → 1 出现任何转发头按代理拒 → 2 `Host` 必须回环、缺失也拒 →
  3 socket 与 Origin 回环）。`requireAdmin` 与 `principal({allowAdmin})` **共用同一份**，
  并各自给出**分明的错误码**：`TUNNEL_MODE_ADMIN_DISABLED` / `ADMIN_PROXY_FORWARDED` /
  `ADMIN_HOST_NOT_LOOPBACK` / `ADMIN_LOOPBACK_REQUIRED`（后者是 2.5.0 就有的码，
  安卓端只消费它的文案，保留作兜底）。
  **`Origin` 缺失仍然放行**，这是刻意的：它不再是信任来源，真正确立信任的是判据 0/1/2；
  翻严只会打死 `curl` 与本机脚本调试，挡不住隧道（隧道流量先撞判据 0）。理由写进了源码注释。
- **`src/host/cloudflared.ts`**：新增 `tunnelActive` getter（与 `publicState.running`
  同一个表达式），作为判据 0 的真相来源。
- **`src/index.ts`**：把 `CloudflaredTunnelManager` 的创建提前到 `AuthService` 之前，
  并以闭包 `() => tunnels.tunnelActive` 注入 —— 请求时刻现读，隧道后来启停也能跟上。
- **`src/host/router.ts`**：解掉「隧道一开，面板连隧道状态都读不到」的自相矛盾。
  `TUNNEL_MODE_EXEMPT_PATHS` 让 `GET /manage/cloudflare/status|activity` 豁免判据 0
  （供本机面板读「隧道开着」；判据 1/2/3 照旧生效，所以隧道来源连这两个端点也 403、
  读不到隧道地址 —— 「远程读得到 running 但读不到 url」被明确否决，那要在判据 1 上再开口子）。
- **判据 1 增加了 Cloudflare 边缘头**（`Cf-Connecting-IP`/`Cf-Ray`/`Cf-IpCountry`/`Cf-Visitor`）：
  因为 cloudflared 的 `httpHostHeader` 默认为空、会把 `Host` 改写成回环地址，真实隧道下
  判据 2 挡不住它。实测确认（只改 Host 能拿到 200，加边缘头才被挡）。
- **`src/host/image-handoff.ts`**：一致性校验改为按**图片家族**比较（`sameImageFamily`），
  `image/heic` 与 `image/heif` 同族放行。**没有**让嗅探器伪造 `image/heif` ——
  HEIC/HEIF 在字节层无法区分，让嗅探器返回它无法自证的值等于让内容自证这道闸门说谎。
  跨家族错配（png 字节配 `.jpg` 名、heic 字节配 `.avif` 名）仍然全部 415。
- **版本**：`package.json` 与 `src/shared/version.ts` 同步 2.5.0 → **2.5.1**（安全修复，patch 版）；
  OpenAPI / AsyncAPI 的 `info.version` 同步。

#### 测了什么

- `tests/admin-loopback-escalation.spec.ts`：原有 **5 个 `it.fails` 全部改回 `it` 并真实通过**；
  文件从 6 例扩到 **16 例**，新增：判据 0 的整体拒绝、桌面端（回环 Origin + 回环 Host +
  admin 头）**仍然放行**、隧道状态可读但 `url` 被隐去、转发头被拒、
  `requireAdmin` 与 `principal({allowAdmin})` 对同一请求结论**一致**、判据矩阵（纯函数层，
  含四种码与「允许缺 Origin、绝不允许缺 Host」）。
- `tests/handoff-extension-consistency.spec.ts`：`.heif` 由「断言 415」改为「断言 200」，
  并保留「嗅探器永远不会返回 `image/heif`」这条根因断言（现在它是**性质**而非 bug）。
- `tests/security.spec.ts` / `tests/http-api.spec.ts`：按新契约更新（转发头场景由 401 改 403 并断言码）。
- 全量：**47 个测试文件 / 396 个用例 / 0 失败 / 0 expected fail**（修复前 386 例含 5 个 expected fail）。
  `typecheck` 与 `docs:check` 均通过。

### 未做的事（明确边界）

- **外部反代 / SSH 转发这条路径仍未堵死（如实记录，不是遗漏）**：判据 0 只反映本插件
  自己拉的 cloudflared；SSH `-L`、他人的 frp、剥了头的 Caddy 转进来的请求 `tunnelActive`
  是 `false`，而裸 TCP 不加转发头、`Host` 由客户端自填、`Origin` 缺失放行 —— 四层全过。
  实测 `POST /manage/pairings` → 201（设备数 0 → 1）。**原理上无法靠判据修掉**：
  「本机进程能做的事，SSH 转发进来的攻击者也能做」，socket 层面无法区分；
  再加请求头判据也是自欺（头能伪造）。准确表述是「本插件自带隧道已堵死，
  外部反代/SSH 在特定配置下仍可提权」。根治方向：管理面认凭据（独立管理令牌）或端口分离。
- **分端口（管理面与数据面分离拓扑）**：审计报告的「中期档」。代价是新增监听器、迁移
  `/manage` 全部路由、改监听器生命周期与回滚逻辑，并同步 API 文档与客户端——本次记为后续项，
  不在 patch 版里做。判据 0 已经把「隧道把外部流量洗成回环」这条**真实拓扑**堵死，
  分端口的收益是「即使判据写错也物理不可达」，属于纵深加固而非补洞。
- 判据 2 在真实 cloudflared 下不可靠这一点**没有**靠改判据解决（那需要 `httpHostHeader`
  或分端口），本次是靠判据 0 兜住 + 判据 1 的 `Cf-*` 边缘头。已在 SECURITY.md 与 PITFALLS.md 写明。
- **没有**实现「缺失 Origin 时额外要求一个标记头」这类加固 —— 它**无效**：标记头本身就能伪造，
  而这条路径的攻击者能自由设头。写出来只会制造虚假安全感。

## 2.5.0 · 模型设置对齐官方目录元数据（2026-10-21）

### 基于什么

dsh-companion 设置页要对照官方 Web 界面（`dsh-client-ui-settings-models`）补齐
「添加模型提供商」目录流与编辑器提示。官方目录卡依赖三个内核字段
（`llm/listConfigurableProviders` zod 声明里有，bridge 代理此前丢弃）：
`defaultBaseURL` / `baseURLEnv` / `nativeAuth`；「恢复默认模型」需要
`PATCH models: null` 的 unset 语义（此前只支持整体替换）。

### 干了什么

- `dsh-0.2-bridge.ts`：`LlmLike.listConfigurableProviders()` 返回类型补三个可选字段；
  `llm.providers` 代理原样透传。
- `settings-adapter.ts`：`ConfigurableProvider` / `ProviderView` 补三字段并投影到
  `GET /settings/providers` 每行；`ProviderPatch.models` 收 `null` → unset op
  （`[]` 仍是「写入自定义空目录」）。
- wire 五处同步：`docs/project/API.md`（§模型与供应商）、`docs/api/openapi.yaml`
  （Provider +3 optional 字段、新增 `NativeAuthHint`、ProviderPatch.models nullable）、
  `kotlin-sdk`（ProviderView/NativeAuthHint/`resetProviderModels`/`deleteProvider`）、
  `tests/settings-adapter.spec.ts`（透传 + unset 用例）。

### 测了什么

- `pnpm exec vitest run tests/settings-adapter.spec.ts`：4 例全绿。
- `pnpm exec tsc --noEmit` 无错误。

## v2.18.0 · 推送拓扑改为「国内源为主」（2026-10-20）

### 基于什么

姊妹仓 dsh-companion 2026-10-16 起就是「Gitee 主 + AtomGit 备 + GitHub 从站自动同步」，
本仓却一直是手工推三站。本轮发版实测到本机到 github.com:443 **长期被阻断且间歇性**：
`Empty reply from server`、`TLS handshake failed: The TLS connection was
non-properly terminated`，重试 4~6 次才成功一次；改走 `gh api` 通道则稳定。

### 干了什么

- 新增 `scripts/push-all.sh`：推 Gitee（主）+ AtomGit（备），GitHub 不再手工推。
  参数与姊妹仓同名脚本一致（`PUSH_TAGS` / `PUSH_ALL_TAGS` / `BRANCH` / `FORCE` /
  `INCLUDE_GITHUB`）。tag 逐个推并逐个判断「远端已有则跳过」——
  不用 `git push --tags`（任意一个旧 tag 冲突就会整条被拒）。
- 新增 `scripts/setup-remotes.sh`：整理三远端命名（幂等）。
- 新增 `.github/workflows/mirror-sync.yml` + `scripts/ci/mirror-push.sh` +
  `scripts/ci/sync-releases.py`：GitHub 作为**从站**，每 3 小时从 Gitee 自动同步
  refs（`push --mirror`）与 Release（正文 + tgz/SHA256SUMS）。自举段内嵌在
  workflow 里（空仓首次运行时还没有 `scripts/ci/`）。
- `scripts/release.sh` 第 4 步改为复用 `scripts/push-all.sh`，**不再重写一遍推送逻辑**
  —— 两处各写一份必然分叉（姊妹仓就出过「分支与 tag if/else 互斥，只推了一半」的 bug）。
- `scripts/release.sh` 建 Gitee Release 改用 **form 字段**传 `access_token`
  （此前是 query + JSON body，实测一律 40001「登录失效」）。

### 测了什么

- `scripts/push-all.sh` 实跑：Gitee 与 AtomGit 分支均推成功；`PUSH_TAGS=1` 时
  正确提示「没有要推的 tag —— 指向 HEAD 的 tag 为空」而不是静默跳过。
- 四个新脚本全部过 `bash -n`；workflow 过 YAML 解析（jobs: mirror / releases）。
- 门禁：tsc 干净；vitest 42 文件 / 345 用例全绿；docs:check 三段全过。

### MIRROR_PAT secret 已配齐，workflow 实测通过

secret 值来自**本机 `gh` 登录的 OAuth token**（`gho_` 前缀）——实测其 scope 为
`delete_repo, gist, read:org, repo, workflow`，含 mirror-sync 需要的 `repo` 与 `workflow`。
这大概率也是姊妹仓 dsh-companion 2026-10-16 配同名 secret 时用的那一个。

```sh
gh auth token | gh secret set MIRROR_PAT --repo westanke/dsh-remote-bridge
```

**workflow 端到端实测通过**（run 39398004802，success）：从 Gitee 克隆 → `push --mirror`
→ GitHub，再由 `sync-releases.py` 回填 Release 与附件。同步后四站 main 完全一致：

```
本地   : acfe080c68bb
Gitee  : acfe080c68bb
AtomGit: acfe080c68bb
GitHub : acfe080c68bb
```

### 顺带解决的一个老问题：github.com:443 抖动

今天发版实测到 `git push origin` 要重试 4~6 次才成功（`Empty reply from server` /
`TLS handshake failed`），而 `gh api` 通道稳定。**用 token URL 直连**可以绕过：

```sh
git push "https://x-access-token:$(gh auth token)@github.com/<owner>/<repo>.git" main
```

实测一次成功。日常仍用 `scripts/push-all.sh`（只推国内两站），GitHub 由 workflow 兜底；
真要手工补推 GitHub 时用上面这条。

## 2.4.3 · jobs 端点 + patch inject 修复 + 宿主服务探针（2026-10-20）

### 发现过程

加 `jobController` 后重启，探针报：

```
injectedTotal: 14
available: 10
missing: ['permissionPresets', 'jobController', 'fileUploads', 'attachments']
```

`injectedTotal` 从 13 涨到 14，说明新代码确实加载了；但 `jobController` 仍 MISS。
顺着 cordis 源码追：

1. `cordis/lib/index.js` L1317 `_refresh()`：inject 里**任一服务缺 impl → epoch = INACTIVE**
   → 插件不激活。所以「inject 有它 + impl 缺失」应该报
   `cannot get required service "x" in inactive context`。
2. 但探针拿到的是 `cannot get property "x" without inject` —— 这是 **prop 根本不在
   fiber.inject 里** 时的报错（`ReflectService.handler.get` L676）。
3. 既然 `src/index.ts` 导出了 `jobController`、构建产物里也有，为什么 fiber.inject 里没有？
4. `dsh --profile web --dump-config` 给出答案 —— 插件行的 `inject` 只有 **10 项**，
   是 `cordis.patch.yml` 里写的那 10 项，**不是**插件导出的 14 项。

**根因：patch yaml 里的 `inject` 覆盖插件自己导出的 `inject`，不是取并集。**

这解释了全部现象，一一对得上：

| 服务 | patch 里有没有 | 探针结果 |
|---|---|---|
| sessionController / workspaceController / workspaceRegistry / settingsController / credentialsController / agentPresets / llm / webServer / agents / commands | 有 | 全部 OK（正好 10 个） |
| permissionPresets / jobController / fileUploads / attachments | **没有** | 全部 MISS（正好 4 个） |

### 这条坑掩盖了什么

**`permissionPresets` 从来不是「web profile 注不进」。** 此前（2.4.2 的注释、
`dsh-companion` 的 F1 缺陷分析、多份调研文档）都断言它注不进、只能走
`FALLBACK_PERMISSION_CATALOG` + BFF 绕行。真相是 patch 里没声明它。
`fileUploads` 与 `attachments` 同理 —— 它们一直 MISS，不是因为内核没提供，
是因为**没写进 patch**。

> 这条要写清楚：之前的结论**错得很有说服力**，因为报错一模一样。
> 「内核没有这个服务」与「patch 没声明这个服务」在运行时报同一个错，
> 只有 `--dump-config` 看注入清单才能分辨。

### 修了什么

- `cordis.patch.yml` 的 inject 从 10 项补到 14 项（与 `src/index.ts` 对齐）。
- **新增 `docs:check` 门禁**：patch 的 inject 必须与 `src/index.ts` 的
  `export const inject` **双向完全一致**。少一项 → 服务读不到；多一项 →
  声明了不存在的依赖，整个 entry 永久 INACTIVE（比少的更糟）。
  自测两向都验过：删 `jobController` 报「缺少」；加 `notARealService` 报「多出」。

### 待验证

重启后预期：`available` 从 10 涨到 14（`permissionPresets` / `jobController` /
`fileUploads` / `attachments` 全部转 OK）。若届时 `permissionPresets` 可用，
2.4.2 的权限目录 BFF 就从「绕过去」变成「正路」，值得回头简化。

### 子批一 · 后台任务管理 + snapshot 投影优先 + A1 实测结论

### 1. 后台任务管理（jobs）

远程场景下有个真焦虑：在手机上让 agent 跑个长任务，然后切走或放下手机 ——
此时没有任何地方能看到「它还在跑吗」，更没有地方能「让它停下」。

新增三个端点，全部挂在**会话维度**下（内核的 `list` / `kill` 都要 `sessionId`，
owner fence 是唯一的访问规则；做成顶层 `/jobs` 就得让客户端猜 session，那是把
内核的围栏语义搬到桥外面）：

- `GET  /chat/sessions/{sessionId}/jobs` —— 清单
- `GET  /chat/sessions/{sessionId}/jobs/{jobId}/output` —— 已保留输出
- `POST /chat/sessions/{sessionId}/jobs/{jobId}/kill` —— 终止

能力位 `job-list-v1` / `job-output-v1` / `job-kill-v1`。

**两个关键设计判断**：

1. **REST 只读第一帧，不做长连接。** 内核的 `list` 是 `AsyncIterable`，但内核注释
   写得很清楚：「Whole-set replacement, so a reconnect's first frame is already
   the truth」—— 首帧就是完整真相。所以读一帧就够，不把 HTTP 变成长连接。
2. **kill 的 not-found 转 404，其它失败转 502。** 内核只有 `requested` /
   `already-finished` 两种返回，「不存在」走 `job/not-found` 远程错误。不靠
   `error.message` 猜（文案会变），看内核在 `RemoteErrorDetailsMap` 里登记的 code。

错误类型继承 `ApiError` 而不是另起一套 —— 形状一致，router 现有的 `asApiError`
直接就能转，不必再写一层转换。

### 2. history 首屏改用 snapshot 自带投影

0.2.1 起 `SessionFollowFrame` 的 snapshot 分支自带 `projections`，所以
`@patch history-projections-passthrough` 的 `until` 条件（「内核把 projections 并进
follow/page 的返回」）**已达成**。新增 `projectionsOf()`：优先用 snapshot 自带的，
取不到才回落 `readSessionProjections` —— 每次 history 读取少打一次 RPC。

保留回落：最低支持版本还是 0.2.0，老内核上 `readSessionProjections` 仍是客户端
看到权限档位的唯一途径，不能删。

### 3. A1 文件变更监听：实测做不了（附根因）

原计划透出 `workspaceFiles.changes()`。探针实测结论：

```
observed: workspaceFiles → available: false
           error: cannot get property "workspaceFiles" without inject
```

**根因**：`WorkspaceFiles.static inject` 里有 `fs`，而 web profile 的运行时 dump 里
**没有 `dsh-fs` 这一行**（只有 `fs-observation-policy` 与 `fs-sandbox` 两个附属包，
`tool-fs` 被显式 `disabled: true`）→ `fs` 无提供者 → 整个 entry 静默不激活。

这与 `workingDirectory`（`inject` 同样含 `fs`）**完全同源**。两者都不是 bug，
是 web profile 的刻意裁剪。

**所以 A1 不做**，`workspaceFiles` 留在探针观测区，让后来的排查者一眼看到
「不是忘了接，是接不上」。

### 4. 无用代码审计结论：**无可删**

按「每个 export/内部符号的引用计数」逐个体查（脚本扫 `src/` + `tests/` 全量文本）：

- 未引用的 export：3 个，全部合理 —— `InjectedServiceName` / `ObservedServiceName`
  是 `as const` 数组的类型别名（导出来给消费方用），`installWorkspaceStyles`
  是 client 入口。
- 未引用的内部函数 / const：**0 个**。
- 空断言测试：0 个。

即：**没有死代码可删**。这不是"审计没做"，是审计的结论。

### 5. C 层（工具专用块）现状修正

此前报告把「工具调用专用块」列为"下一个最大观感差"。核对后发现**已经做完了**：
`ChatToolBlocks.kt`（304 行）已有 `ReadBlockView` / `TerminalBlockView` /
`DiffBlockView` 三种专用块，并经 `ChatToolDetail.kt:342` 接入消息流。
权限档位 Pill（`ChatPermissionPill.kt`）也已落地。

**教训**：那份报告的依据是 10-18 的静态逆向，没核对 v2.2.44 / v2.2.45 的实际改动。
先查再写，否则会把已完成的东西当待办再做一遍。

### 6. 测试与门禁

新增 `tests/job-api.spec.ts` 21 例（桩照内核真实形状：kill 造成同步、
list/follow 造成异步迭代器）；`tests/history-projections.spec.ts` 加
`projectionsOf` 5 例。门禁：tsc 干净；vitest 42 文件 / 337 用例全绿；
docs:check 两段均过。

`capabilities.spec.ts` 当场抓到我漏写能力位依据（新能力位没有契约字面量可指
就报红），补上三个 job 能力位各自的 openapi 路径依据。

### 7. 待办

- jobs 三个端点的真机响应（需重启 web profile 后验证 admin 路径）。
- C3 Goal 入口（App 侧，服务端 API 已就绪，纯 UI）。

### 子批二 · 宿主服务注入面探针 `GET /debug/host-services`

### 基于什么

适配 DSH 0.2.1-rc.2 时遇到一个方法论问题：本插件刻意不 import 任何
`@deepseek-ai/*` 包，全部宿主服务按结构类型 + Host 注入消费。这让它跨内核版本
零漂移，**但也让「服务到底注进来了没有」只能靠猜** —— cordis 的注入属性是惰性
访问器，读一个没人提供的服务会抛 `cannot get property "x" without inject`，
而这个错误只在真的去读的那一刻出现。

于是历史上反复出现同一类事故：某功能静默不工作，两侧日志都不说一句话，
排错者先从客户端查起。`attachments` 在 2.0.0、`fileUploads` 在 2.0.2 都是这么炸的
（`dsh-0.2-bridge.ts` 里那段长注释记着连踩两次的过程）。

更具体地，本轮有两个**悬而未决的判断题**：

1. `permissionPresets` 在 0.2.0 上注不进（插件已降级到 `FALLBACK_PERMISSION_CATALOG`），
   0.2.1 的注入面**未知**；
2. `ctx.workingDirectory`（DSH 0.2.1 新增）理论上可注入，但没人验证过。

### 干了什么

- **新增 `src/host/host-service-probe.ts`**：在 apply 期间（注入属性仍可读）逐个试读
  13 个 inject 服务 + 1 个观测服务，记录每个服务的 `available` / `resolvable` / `error`。
  `available` 与 `resolvable` 分开，是为了区分「服务压根没提供」和「提供了但是空的」。
- **新增 `GET /debug/host-services`**：返回上述快照。鉴权与其它 REST 端点同一套
  （设备 token 或 loopback admin）—— 它暴露宿主内部结构，不该对局域网裸奔。
- **启动期摘要进日志**：`apply` 时把「host services N/M 可注入，缺失：…」打成一行，
  这样即使没人请求端点，「注入了几个服务」也留在 DSH 日志里。
- 同步 `docs/project/API.md` + `docs/api/openapi.yaml`（wire schema 五处同步的另两处，
  另三处 Kotlin SDK / 测试 / 实现已就位；本端点面向排错，App 不消费，故 Kotlin SDK 不加）。

### 测了什么

新增 `tests/host-service-probe.spec.ts` 6 例：

- 全部注入成功时每个服务都可用；
- 某个服务没注入时进 `injectedMissing` 并带上内核原始错误信息，且**不影响其它服务的判定**；
- 解析出 `null`/`undefined` 时算 `available` 但不算 `resolvable`；
- 观测区只报 0.2.1 已确认存在于 web profile 的服务；
- `workingDirectory` 可用时被单独报出来（这是 0.2.1 的能力信号）；
- **探针清单与 `src/index.ts` 的 inject 声明一致** —— 防的是「加了 inject 却忘了加进探针」，
  那种情况下探针答不了那个服务到底注没注进来。

测试桩用 `Proxy` 模拟 cordis 的真实语义（读未提供的服务**抛错**），不是简单留空字段 ——
空字段读出来是 `undefined`，那测的是「字段不存在」而不是「服务没注入」，
两者成因不同，而 `available`/`resolvable` 正是为了区分它们。

门禁：`npx tsc --noEmit` 干净；`npx vitest run` 41 文件 / 311 用例全绿；
`npm run docs:check` 两段均通过。

### 实测结果（2026-10-20，重启 web profile 后）

`GET /api/v1/debug/host-services` 真实返回（loopback admin）：

```
injectedTotal: 13
injectedAvailable: 10
injectedMissing: ["permissionPresets", "fileUploads", "attachments"]
observedAvailable: []
```

**三个缺失全部有据可查，且都不是 bug —— 是 web profile 的刻意裁剪：**

| 服务 | 根因（已追到源码） |
|---|---|
| `permissionPresets` | `PermissionPresetService.static inject = ["shell", "approval", "sessions", "sessionProjections"]`。web profile **没有 `shell`**（bash 执行环境归 bash-local / sandbox 那条线），依赖落空 → 整个 entry 激活失败 |
| `workingDirectory` | `WorkingDirectoryService.static inject = ["fs", "sessionProjections", "systemPrompt"]`。web profile 的 dump 里**没有 `dsh-fs` 这一行**（只有 `fs-observation-policy` 与 `fs-sandbox` 两个附属包；`tool-fs` 被显式 `disabled: true`）→ `fs` 无提供者 → 激活失败 |
| `fileUploads` | `dsh-client-file-upload` 只发布 client 侧，**没有 host apply** |
| `attachments` | `dsh-attachment-local` 只是个库，没有 apply（`dsh-0.2-bridge.ts` 那段长注释早已记着这一点） |

**关键教训（本轮最大的收获）**：`dsh --profile web --dump-config` 里 `- id: working-directory` 这行**确实存在且未 disabled**，但服务依然注不进。原因是 **dump 只打印补丁层的行，不代表该行真的被激活** —— 依赖落空的 entry 会静默不激活。此前"`workingDirectory` 在 web profile 挂着、所以能注入"的推断**是错的**，只有探针能回答这个问题。

### 修正此前的推断

- ~~`ctx.workingDirectory` 在 web profile 可用~~ → **不可用**，根因是 `fs` 无提供者。
  要接它有两条路：① 在 profile patch 里补 `dsh-fs-local` 行（但那是用户的 profile，不是插件的）；② 改用 `sessionController.projections()` 读 `workingDirectory` 投影（**不需要 fs**，因为投影是已提交状态的读出）。
- `permissionPresets` 的注入面**已定论：0.2.0 与 0.2.1 一样注不进**。权限档位目录继续走 `FALLBACK_PERMISSION_CATALOG` + BFF（2.4.2 已实现），不再列为待验证项。

### 下一步（按修正后的认知重排）

1. **`session-working-directory-v1` 改走投影路线**：`sessionController.projections({sessionId})` 的
   `values.workingDirectory` 就是已提交的 cwd，**不依赖 `fs`，因此在 web profile 可行**。
   注意这是**只读**；写（切换 cwd）仍需 `WorkingDirectoryService.set()`，而它需要 agent 与 fs，
   在 web profile 上走不通 —— 所以手机端「会话内切换工作目录」在 web profile 上**做不到**，
   这条需求应当降级或改道（例如让用户在 App 里改授权根，而不是改会话 cwd）。
2. 收掉 `history-projections-passthrough`（`follow()` snapshot 0.2.1 起自带 projections）。

## 2.4.2 · history 带投影 + 权限档位 BFF + 斜杠命令执行修复（2026-10-19）

### 基于什么

dsh-companion v2.2.44 真机验收报 F1「权限档位 Pill 与 ⋯ 菜单权限项**从不渲染**」，
以及在真机上「会话中改不了权限」（2026-10-19 复验）。追下去发现是**桥侧三个独立问题**：

1. `GET /chat/sessions/{id}/messages` **完全不下发 `projections`**（顶层只有
   `events` / `hasMore` / `historyFormatVersion`）—— 客户端连「当前权限档位」都读不到；
2. 权限档位的**候选项**只在内核的独立远程服务 `permissionPresets.catalog()` 上，
   桥没有任何入口能把它透出去；
3. **所有斜杠命令都执行失败**，报 `Cannot read properties of undefined (reading 'aborted')`。

### 干了什么

- **history 透传投影**：新增 `readSessionProjections()`，在 `sessions.history` 的两条分支
  （首屏 follow snapshot / `beforeSeq` 分页）都把 `sessionController.projections()` 的结果
  并进响应。登记 `@patch history-projections-passthrough`，新 6 例测试
  （`tests/history-projections.spec.ts`）。
  取不到投影**不抛错**：历史是主功能，投影是附加信息，缺席时客户端走降级路径。
- **新增 `GET /chat/permission-presets`**（scope 与 agent-presets 同为 `chat.read`）：
  走新 `permissionPresets` 命名空间 → 内核 `catalog()`，出网前过 `normalizePermissionCatalog`
  收敛形状（丢无 value 的行、缺 name 退回 value、空串 description 不透传）。
  登记 `@patch permission-presets-catalog-bff`，新 6 例测试。
- **该端点是容错读取**：`ctx.permissionPresets` 在本 profile **不可注入**
  （`cannot get property … without inject`）。按本仓 `attachments`/`fileUploads` 那条既有结论，
  这个异常的含义是「**压根没有**这个可注入服务」，不是时机问题 —— 旁证是内核该能力本身在工作
  （`/permission` 命令可列出、投影 `permissions.currentValue` 有值）。所以改用现成
  `optionalService` 容错读取，缺失时返回**内核默认档位**
  （`workspace-write` / `danger-full-access`，取值依据 `Config.default`）。
  不放 `read-only`：它是合法 sandbox 模式但内核没为它配 preset，而 `/permission <preset>`
  切的是 preset 名。
- **修斜杠命令执行**：`chat-adapter.executeCommand` 调内核 `commands.execute` 时**少传了
  `submittedAttachments`**（内核签名是四个参数 `execute(agent, line, submittedAttachments, signal)`），
  于是 `signal` 实际收到 `undefined`，内核随后读 `signal.aborted` 就炸。
  **症状极有迷惑性**：所有命令全废，报出来的却是「undefined 的 aborted」，与权限、与会话冷热都无关。
  已修，并让测试桩断言第三、四参（此前桩写成 `(_agent, line)`，正好放过了这个错位）。
- 文档：OpenAPI 加 `/chat/permission-presets` 与 `PermissionOption`；API.md 补两节
  （为什么单开一条、降级行为与代价）；Kotlin SDK 加 `listPermissionPresets()` 与两个数据类。

### 测了什么

- 40 个测试文件 / 305 用例全绿（`pnpm check` 四道门）；`docs:check` 10 文档一致。
- **两条用例首跑就抓到实现的真 bug**：空串 `description` 被原样透传（客户端会渲染出
  一行空白副标题）—— 已修（判据与 name 一样按非空串算）。
- 真机复验（配合 App）：重启后 `messages` 响应带上
  `projections = {"asOfSeq":…,"values":{"permissions":{"currentValue":"danger-full-access"},…}}`，
  App 的权限 Pill 与 ⋯ 菜单权限项**正常显示**；`/permission workspace-write` 返回
  `{"kind":"success","text":"preset workspace-write"}`，App 侧档位随之切换。

## 2.4.1 · `turn/end` 的 `reason` 透传（回答被截断提示）（2026-10-19）

### 基于什么

客户端（dsh-companion）新增「回答被截断」提示，需要在 `turn/end` 帧上读到
`reason.kind === 'max-tokens'`。真机实测 2026-10-18：电脑端 WebUI 有这条黄色截断提示，
App 里整条消失 —— 因为 bridge 根本没把这个字段发出去。

### 为什么

`chat.turn.failed` 只覆盖 error 与登出两种**终局失败**；而 `reason.kind === 'max-tokens'`
（输出撞上限、回答被截断）既不是失败、也没有第二条通道能告诉客户端。不发这一帧，
客户端收到的与「正常跑完」一模一样，那条截断提示永远不出现。

### 干了什么

- `src/host/chat-adapter.ts`：`normalizeDshEvent` 在 `turn/end` 上附带 `data.reason`，
  **原样透传**（本仓不解读 `kind` 的取值与语义，归内核 `turn-error.js` /
  `turn-max-tokens.js` / `retry.js`）。`turn/start` 没有 reason，不带；无 reason 时
  帧结构与旧版逐字节一致（老客户端忽略该字段，新客户端直接拿到）。
- `docs/project/API.md` + `docs/api/asyncapi.yaml`：补 `turn/end` 的 `reason` 字段说明。
- `tests/chat-adapter.spec.ts`：4 个回归用例（带 reason 透传 / 不带时结构不变 /
  只对 turn/end 附带 / 未知 kind 也原样带出）。

### 测什么

`pnpm typecheck` 通过 · `pnpm test` 38 文件 / 291 用例全绿 · `pnpm docs:check` 通过
（10 文档 / 39 任务 / 9 ADR） · `pnpm build` 通过 · `npm pack` 触发 prepack 全闸通过。

### 发布（2026-10-19）

- 提交 `8eec95b`，双推 origin + gitee（`3ebdeb0..8eec95b`），tag `v2.4.1`（`783346c`）两端一致；
- npm 发布 `dsh-remote-bridge@2.4.1`（`latest`；shasum `451a7138…`、integrity `sha512-2wsGPPucDvj9Y…cAXseb2HrHInA==`，与本地 `npm pack` 完全一致）；
- 双站 Release：GitHub `releases/tag/v2.4.1`（2 资产，tgz 555,503 字节，digest `sha256:ad44dbaf…8198d`）；Gitee `releases/tag/v2.4.1`（id 1217063，自传 2 资产 + 平台自动 zip/tar.gz）；
- **回读校验**：Gitee 下载 tgz **逐字节一致**（555,503 字节，SHA-256 `ad44dbaf…8198d`），GitHub API digest 与本地一致。

## 2.4.0 · Cloudflare WAN 隧道接入 + 远程卡 UI 调整（2026-10-17）

### 基于什么

「人已出门、只有手机在手」也要能连回本机 —— 远端在哪、局域网之外怎么连，是远程访问的
最后一块短板。用户已在真机（重启 dsh 后）确认手机端可访问，随后提出插件界面端四项 UI 调整。

### 为什么

1. 之前只有独立 listener（局域网/直连），没有公网兜底通道；人不在同一网络就断了；
2. Cloudflare 隧道（边缘上已由 provider 做了)→ 不需要逐个路由器配端口映射；
3. 原 UI 里隧道开关、地址、创建/停止分散，「用隧道地址生成配置文本」藏在一处；
4. 创建云隧道是**公网暴露**的高风险动作，缺一个安全确认在逻辑上站不住。

### 干了什么

- **云端接入**：新增 `src/host/cloudflared.ts`（`ensureCloudflared` 复用局内已下载的二进制/否则
  择源解包，`CloudflaredTunnelManager` 起 Quick Tunnel，从 stdout 正则抓
  `https://<host>.trycloudflare.com`）；router 加回环管理端点
  `/manage/cloudflare/{status,create,stop}` 与进度查询 `/manage/cloudflare/activity`；
  `api.ts` 加 `tunnelStatus/Create/Stop/Activity`。端点对外统一为 `https://`；
- **UI 调整（四项）**：
  1. 隧道主体区（标题/状态 pill/安全警告/开关/进度/地址）**上移到「选择权限」之上、「远程访问
     已启用」之下**；
  2. 创建/停止**合并为单按钮**，按隧道运行状态切换文案「开启云隧道 / 停止云隧道」；
  3. 「用隧道地址生成配置文本」按钮**移到主「生成配置文本」按钮之后**，按状态显示
     「生成隧道配置文件」（可点）/「隧道未开启」（点击等同开启云隧道）；
  4. 开启云隧道（含「隧道未开启」态触发的开启）先弹 `window.confirm` 安全确认
     （`tunnelStartConfirm`），取消则不执行；UI 常驻 `tunnelSecurityWarning`。

### 测什么

`tsc --noEmit` exit 0；`vitest run` **38 文件 / 290 用例**；`docs:check`（10 文档 / 39 任务 / 9 ADR）；
`tsdown` 构建通过；`playwright test` 4 个样式契约全部通过。
真机（2026-10-17）：官方 cloudflared deb 在本机择源下载解包起隧道成功，手机端确认可访问。

### 发布（2026-10-17）

提交 `b9f08a2`，双推 origin(GitHub) + gitee、tag `v2.4.0`、双站 Release 与 npm 均已发布。
- 产物 `dsh-remote-bridge-2.4.0.tgz`，555,053 字节，SHA-256 `42d5bd58…9d40e3`；
  npm dist.integrity `sha512-DhZrZSVTVKUkY…ZknhpBAM1/zXg==` 与本地 `npm pack` 一致；
- 两站资产均**下载回读哈希**并 Gitee 侧反向 `sha256sum -c` 校验通过；npmmirror 已同步 2.4.0；
- GitHub 侧因历史上 v2.3.6 后与本地分叉，经用户拍板用 `--force-with-lease` 对齐到本地历史。

## 2.3.8 · C 批结构性修复 + 能力位与事件面（2026-10-17）

### 基于什么

协议边界的一轮复核结论，以及姊妹仓 `dsh-companion` 同期做 A 批时暴露的协议层需求。

### 为什么

1. 客户端无法可靠判断「事件有没有漏」：流式 delta 与持久事件共用 `seq`，语义混淆；
   也没有订阅基线，REST 拉取与 WS 订阅之间可能漏事件；
2. 重连后待处理的审批/提问会丢，用户以为「没人找他」；
3. 出网 JSON 可能含孤立代理项（部分客户端会**整帧拒绝**）、历史响应无字节预算；
4. 能力只写在版本号里，客户端只能硬比版本。

### 干了什么

- **`seq` 语义单一化**（ADR-0008）：只表示持久事件序号，流式 delta 不再输出它；
- **订阅基线** `chat.session.snapshot`：只给 `cursor` / `hasMore` / `recordCount`，不发正文
  （双通道会造出两份基线，先后无法保证）；新增能力位 `session-snapshot-v1`；
- **连接即重放**：新连接只补推仍待处理的审批/提问，`data.replayed = true`；
- **出网 Unicode 消毒**（孤立代理项替换为 U+FFFD）与**历史响应字节预算**（截断标记与内容同源）；
- **交付物实时事件** `chat.deliverables.presented`；
- **能力发现**：`capabilities.ts` 共 26 项，每项都必须能指出契约依据（测试逐条核对），
  并讲清两类用途（客户端分支判据 3 项 / 对外声明 23 项）；
- **门禁**：`docs:check` 新增坑位索引 ↔ PITFALLS 正文双向一致；新增
  `tests/patch-discipline.spec.ts` 机检 `@patch` 五要素与 `test` 指向的用例真实存在。

### 测什么

`tsc --noEmit` exit 0；`vitest run` **37 文件 / 275 用例**；`docs:check` 10 文档 / 39 任务 / 9 ADR；
`tsdown` 构建通过；`playwright test` 4 个样式契约用例通过。
⚠️ 涉及内核交互、审批与问答卡片的部分**未做真机确认**。


## 用机检兑现「`@patch` 的 `test` 必须存在」这条承诺（2026-10-17，未发版）

### 基于什么

`AGENTS.md` §3.3 白纸黑字写着「`test` 指向的测试**必须存在** —— 这条可机检」，
而本仓**一直没有实现它**（姊妹仓 `dsh-companion` 早由 `ArchitectureGuardTest` 兑现）。

**一份承诺了「可机检」的纪律，如果没有检查，实际约束力等于零** —— 这正是要补的不对称。

### 干了什么

新增 `tests/patch-discipline.spec.ts`：

1. 五要素齐全且非空（`id` / `for` / `why` / `until` / `test`），支持 `//` 续行；
2. `test` 里至少有一个 `tests/*.spec.ts` 路径，且**文件真实存在**；
3. `test` 里写出的**用例名**必须真的在那个文件里 —— 否则「有测试盯着」是句空话；
4. **下限断言**（至少扫到 1 个块）：解析规则失效时，「零问题」与「零解析」长得一模一样。

当前 2 个块（`approval-hook-prepend`、`question-hook-prepend`）都合格。

### 我验证了这条检查真的会红

**一个从不失败的检查等于没有检查**，所以做了一次 mutation check：故意把一个 `test`
改成不存在的用例名 → 检查失败，报错精确到
`dsh-0.2-bridge.ts:642 的 test 写了用例名「…」，但 tests/dsh-0.2-bridge.spec.ts 里找不到它`
→ 恢复后重新通过。

### 测什么

- `tsc --noEmit` exit 0；`vitest run` **37 个测试文件 / 275 个用例**（+1）。

## 把「坑位索引一致性」并入 `docs:check`（2026-10-17，未发版）

**基于什么**：姊妹仓把同一条检查并进了它的 `ArchitectureGuardTest`；
本仓的对应位置是 `scripts/check-project-docs.ts`（已经进 `pnpm check`）。

**干了什么**：`docs:check` 现在会校验 `AGENTS.md` 的坑位索引与 `PITFALLS.md` 的 `###` 标题**双向一致**，
并带一条**下限断言**（两边各 ≥ 10 条）。三处讲究与姊妹仓相同：**双向**（单向时空集合永远满足）、
**下限**（防解析失败被当成「一致」）、**不按编号找小节**（本仓在 §6、姊妹仓在 §7）。

**新检查第一次跑就抓到了自己的实现 bug**：我原本从 `contents` 缓存里取 `PITFALLS.md` ——
而它**不在那 10 份必需文档里**，于是拿到空串、解析出 0 个标题、17 条索引全报「正文里没有」。
是那条**下限断言**让错误信息指向「解析失败」而不是「正文缺条目」（否则我会去正文里白找一遍）。
已在注释里写明：**不要从必需文档缓存里取 PITFALLS，直接读文件**。

**测什么**：`tsc --noEmit` exit 0；`docs:check`（10 文档 / 39 任务 / 9 ADR）通过；
`vitest run` 仍 36 文件 / 274 用例（这条检查不新增用例）。

## 能力位消费者审计：26 项里只有 3 项是「我方客户端的分支判据」（2026-10-17，未发版）

**基于什么**：交付前自检时想到的问题 —— 这一轮加了 26 项能力位，而我方客户端只读了少数几个。
这正是我在别处反复批评过的「声明了没人用」，值得查清。

**审计方法**：把 `BRIDGE_CAPABILITIES` 的 26 项逐个在 `dsh-companion` 全仓（`.kt` + `.xml`）grep。

**结论**：

| 类别 | 数量 | 是哪些 |
|---|---|---|
| 我方客户端的分支判据 | **3** | `approvals-v1` / `questions-v1`（缺失时客户端明说「插件过旧、卡片不会出现」）、`session-archive-list-v1`（决定是否显示「已归档」入口） |
| **对外声明** | 23 | 其余全部 —— 回答「这台服务端能做什么」，**服务任何客户端（包括第三方）** |

（另有 `session-archive-v1` / `history-v1` 两个名字出现在客户端**测试**里，那是用例字面量，不算消费。）

**这不是同一个问题**：能力位与服务端能力的对应关系是**对外契约**，
「某个客户端没用到」不等于「没人用」；删掉第 2 类等于撤回了对外承诺。

**干了什么**

- `capabilities.ts` 的 KDoc 新增「**两类用途**」一节：讲清两类的区别，
  写明「别把第二类当死代码删」，并给出加位的克制标准（客户端可能需要分支，或这是一个稳定的对外能力面）；
- `API.md` 的能力位一节同步这段说明；
- **加了一条跨仓钉子**：`tests/capabilities.spec.ts` 断言 `approvals-v1` 与 `questions-v1`
  **必须在清单里** —— 客户端把这两个名字写死在 `REQUIRED_CAPABILITIES` 里，
  删掉不是内部重构，而是让客户端对**所有用户**误报「插件过旧」。
- 客户端侧 `BridgeCapabilities.kt` 的注释里加了指向那条钉子的说明（跨仓契约要两边都留线索）。

**测了什么**：`tsc --noEmit` exit 0；`vitest run` **36 文件 / 274 用例全绿**（能力位契约测试 6 → 7 例）。

**未做**：没有为 26 项维护「消费方」分类表 —— 「外部消费者」本来就无法机检，
为它加一张需要人工维护的表只会变成新的漂移源。真正能机检的那一条（客户端必需项）已经钉住了。

## 文件卡片有了实时事件：交付物不再等下一次刷新（2026-10-17，未发版）

**基于什么**：C 批清单的最后一项「文件卡片事件」，这是一处**能力缺口**：
它的网关只要在 `buildWireEvent` 加一个 `case 'deliverables/presented'` 就修好了一个 UI 特性；
而我方 bridge 的 `grep -rn 'deliverables\|presented' src/` 是 **0**。

**动手前的核实**（决定了这是「补一条实时通道」而不是「从零做功能」）：

- **历史那一路一直是通的**：内核的持久事件 `deliverables/presented` 原样透传，
  客户端的 `ChatHistory.deliverables()` 与文件卡片（`ChatSessionFiles.kt`）**早已在读它**、
  也已经能显示 ✓
- **缺的是实时性**：`session/event` 里这个 eventType 此前落进末尾的默认分支，
  被规范化成 `chat.deliverables/presented` —— 客户端不认那个名字，于是新交付物要等到
  **下一次消息完成**触发刷新才出现（延迟几十秒到几分钟）

**干了什么**

- `normalizeDshEvent` 加 `deliverables/presented` 分支 → **`chat.deliverables.presented`**；
  `files` **原样透传**（客户端按 `path` / `description` 读，内核以后往文件项里加字段不用改插件）；
  没有 `files` 时也照样发这条事件（客户端据此知道「这次没有可展示的文件」，而不是干等）。
- 客户端加同名分支 → `scheduleChatRefresh()`：卡片数据在**历史**里，刷新即出现。
- 契约：AsyncAPI 新增 `ChatDeliverablesPresented`、事件名进 `type.examples`；
  `API.md` 新增「文件卡片」一节。

**不加能力位**：客户端的行为是「收到就刷新」，没有它只是**晚一点**看到 —— 这不是分支关系。
按既有判断标准（有分支需求才加位），不加。

**测了什么**

- 新增 `tests/deliverables.spec.ts`（**4 例**）：事件名与字段映射、**未知文件字段原样透传**、
  无 `files` 时给空列表、多次 present 的 `id` 可区分（否则客户端按 id 去重会吞掉后一次）。
- `tsc --noEmit` exit 0；`vitest run` **36 文件 / 273 用例全绿**；
  `docs:check`（10 文档 / 39 任务 / 9 ADR）；`tsdown` build 通过。

**未做（如实记）**

- 客户端那条分支**没有单测**：ViewModel 层在本项目没有测试基建，其余事件分支同样如此 ——
  不假装覆盖了。
- 未做真机：要真机上让智能体 `present` 一个文件，看卡片是否**立刻**出现。

## 单胜方交互的核账：两件已有、两件待拍板（2026-10-17，未发版）

**基于什么**：C 批清单的最后一项「单胜方下游 abort」。协议 §4.3 把该机制拆成**四件事**。

**动手前的核账**（本轮的全部工作 —— 结论决定了「不该改代码」）：

| # | 协议要求 | 我方现状 |
|---|---|---|
| ① | 注册时立刻 `next()`：WebUI 与手机**同时**拿到卡片 | **刻意不调** —— `prepend` 到 waterfall 链首，接管到手机作答为止 |
| ② | 身份比对判胜方 | **已有** ✓ |
| ③ | 手机赢时 abort 下游信号，收起所有 WebUI 弹窗 | **没有**，且**本仓不可证**：`req.signal` 是否可写、内核/WebUI 是否认这个 abort，都查不到 |
| ④ | 迟到响应统一视为 `not-pending` | **已有** ✓，且**有测试钉住**（`dsh-0.2-bridge.spec.ts:232`、`chat-adapter.spec.ts:403`） |

**结论：这项不该直接改代码。** 串行 vs 并行决定的是「**用户在电脑前能不能看到卡片**」，
属于产品行为；而并行化的前提（③）在本仓不可证。硬做的代价可能是**永远挂着的弹窗**——
用户点它只会得到「已由别处处理」（④ 会返回 `not-pending`），但弹窗本身不会消失，比现状更糟。

**交付**：`decisions/ADR-0009-single-winner-interactions.md`（状态 **proposed**）——
把四件事逐条核账、列出两个选项的代价、并给出**选项 C：一个低成本实验**：

> 在下一次联调时，于内核侧让一次审批的 `req.signal` 触发 abort，
> 观察官方 WebUI 的审批弹窗**是否自行收起**。

- 会收 ⇒ 并行化具备前提，可以排期做；
- 不会收 ⇒ 串行就是终局，届时把「电脑端看不到卡」作为**已知限制**写进 README
  （让用户知道这是设计选择，而不是我们漏做了）。

**为什么这是正确的交付**：查不到就写「不可证」，并给出**让它变得可查**的办法 ——
而不是凭猜在两条路之间选一个。这正是本项目 §空结果的来源要验证 那条坑位的用法。

**未改代码**：本文没有任何代码改动。门槛与用例数因此不变
（`tsc` exit 0、**34 文件 / 264 用例**、`docs:check` 现在报 **9 ADR**）。

## 订阅基线不再被丢弃：断档从此可检测（2026-10-17，未发版）

**基于什么**：「原子基线 `snapshot`」这条要求。依据是
`dsh-0.2-bridge.ts:554` 那句 `continue` 把上游第一条 `snapshot` 直接丢掉。

**动手前先核实**（不照报告抄）。两处独立证据：

1. 本文件 `SessionEventRelay` 顶部注释写着：Live follow stream. Its first frame is
   **always** a `snapshot`；
2. history 路径（`:1434-1451`）**一直在消费** `snapshot.records` / `hasMore` / `cursor`
   —— `throughSeq` 就取自 `snapshot.cursor`。

所以 mux 那条路上每一路订阅的第一帧确实是 snapshot，只是被丢了。

**为什么是问题**：手机端因此**永远拿不到原子基线** —— 「REST 拉历史」与「WS 订阅」
之间的窗口期事件真漏，而且客户端**无从判断漏没漏**（它没有任何参照点）。

**干了什么**

- `SessionEventRelay.pump` 接出 `frame.type === 'snapshot'` 分支，推 `session/snapshot`；
- `normalizeDshEvent` 把 `session/snapshot` 转成 **`chat.session.snapshot`**，
  data 带 `sessionId` / `cursor` / `hasMore` / `recordCount`；
- 能力位新增 **`session-snapshot-v1`**（依据是 AsyncAPI 里的 `chat.session.snapshot`）；
- AsyncAPI 新增 `ChatSessionSnapshot` schema、把事件名加进 `type.examples`；`API.md` 新增「订阅基线」一节。

**两个刻意的收窄**（写在代码、契约与文档三处）：

1. **正文不发**：`records` 只计数成 `recordCount`。本桥是 REST + WS **双通道**，
   把历史正文也灌进 WS 会造出**两份基线**，而它们的先后顺序无法保证 ——
   教训清单里正有「不得用迟到的 history 响应覆盖订阅基线」这一条。
   正文继续由 REST 作为**单一来源**。
2. **不可证字段不给**：某些版本的 snapshot 里可能有 `assistantStream.activeAttempt`，
   但在我方 0.2.x 上**不可证**（本仓 `node_modules` 下没有内核包）。按
   `PITFALLS.md` §空结果的来源要验证，宁可不给，也不按想象给。

**测了什么**

- `tests/dsh-0.2-bridge.spec.ts` 加 1 例：snapshot 帧被转发为 `session/snapshot`，
  且**断言不含 `records`**（防日后有人顺手把它加回来）。
- 新增 `tests/session-snapshot.spec.ts`（**4 例**）：字段映射、**缺字段不凭空补**
  （补个 `cursor: 0` 会让客户端把「历史完整」判成事实）、即使 `records` 传到规范化层
  **也不透出**（第二道防线）、重订阅的 id 可区分。
- `tsc --noEmit` exit 0；`vitest run` **35 文件 / 269 用例全绿**；
  `docs:check`（10 文档 / 39 任务 / 8 ADR）；`tsdown` build 通过。

**顺带**：能力位契约测试当场拦下「声明了 `session-snapshot-v1` 但契约里没有这个字面量」——
我只加了 schema、忘了把事件名写进文档。补进 `type.examples` 与 schema 描述后通过。
这是它第二次真正生效（上一次是 ADR 索引）。

**未做**：客户端消费（收到基线后比 `max(本地 seq) < cursor` ⇒ 重取历史）归到下一项
「断档检测与 resync」—— 那一项本来就要客户端一套完整的判断与恢复路径，
分两次做反而会把状态机切碎。

## `seq` 语义单一化：流式片段不再冒充会话序号（2026-10-17，未发版）

**基于什么**：阻断项「`seq` 隔离」——
`dsh-0.2-bridge.ts` 的 `assistant-stream` 路径用 `inner.index` 冒充 `seq`。

**先设计再动手**：新增 `docs/project/decisions/ADR-0008-seq-single-meaning.md`。
改 wire 语义按本项目制度**先落决策记录**，再改实现。

**病根**：两条来源塞进了同一个字段名 ——

| 来源 | 原来的 `seq` | 真实含义 |
|---|---|---|
| `frame.type === 'event'` | `event.seq` | 会话**持久事件**序号（历史坐标） |
| `frame.type === 'assistant-stream'` | `inner.index` | **本次流内**的 chunk 序号（每轮从 0 重来） |

按 `seq` 排序 / 去重 / 分页的消费者，会把「流式片段的 0,1,2…」与「持久事件的 0,1,2…」
当成同一序列；把 chunk 序号当作 `beforeSeq` 游标或 `atSeq` 分叉点，更会指向完全不相干的历史位置。
不是崩溃，是**静默的语义污染**。

**动手前逐个核过消费者**（这是「可以安全地不再输出」的前提，不是推断）：

- 本仓 `kotlin-sdk` 未建模 delta；
- WebUI 兜底页 `chat.html` 不读 `seq`；
- 姊妹仓 App 的 `ChatDelta` 里**没有 seq 字段**，`chatDelta()` 只读 `index`；
- AsyncAPI 的 `ChatMessageDelta.seq` 本来就不是必填。

也就是：这个字段**当前没有任何消费者**，它唯一的作用是给后来者埋雷。

**干了什么**

- `assistant-stream` 路径推给 mux 的 `assistant/chunk` 事件**不再带 `seq`**；
  `index` / `turn` / `step` / `time` / `data.chunk` 照旧。
- AsyncAPI 把 `ChatMessageDelta.seq` 标注为 **deprecated**（保留而非删除 ——
  免得把已有第三方实现判成不合法），并写明它只对持久事件有意义。
- `API.md` 新增「`seq` 的语义（只有一种）」一节；ADR-0008 登记进 `docs/project/README.md` 索引。

**测了什么**

- `tests/dsh-0.2-bridge.spec.ts` 的 chunk 断言改为**断言字段不存在**（而不是改成别的值 ——
  那样有人在把 `seq` 加回来时会静默通过），并与同一文件里持久事件
  `assistant/message` 的 `seq: 7` **形成对照**：两条路径的语义差异从此被测试钉住。
- `tsc --noEmit` exit 0；`vitest run` **34 文件 / 264 用例全绿**；
  `docs:check`（10 文档 / 39 任务 / **8 ADR**）；`tsdown` build 通过。

**未做 / 边界**

- **不加能力位**：能力位表示「客户端可据此分支的能力」，而这里没有任何客户端需要分支 ——
  它只是不再产生一个没人读的字段；加了反而暗示客户端应该做点什么（理由写在 ADR 的影响节）。
- 未发版；`pnpm` 仍不可用（见 `PITFALLS.md` §pnpm store 打不开数据库）。

**顺带**：`docs:check` 当场拦下「新 ADR 未登记进索引」（`ADR-0008-… is missing from the ADR index`）——
**那条校验第一次真正生效**。

## 已归档会话可列：手机端的「归档」不再是单向门（2026-10-17，未发版）

**基于什么**：A 批清单里的「归档恢复」。动手前先查证了两件事，结论决定了这次的边界：

1. 归档数据**本仓可得**吗？—— 可得：`archivedSessionIds` 与 sessions 都在宿主响应里，
   本仓代码已在读（`chat-adapter.ts` 的 `listSessions` 用它做过滤）。
2. 内核支持**取消归档**吗？—— **本仓不可证**：适配层只声明了 `archiveSession`，
   `node_modules` 下没有 `@deepseek-ai/*`（那些包随 DSH 主包安装）。

**为什么**：内核把「归档」实现为**从所有分组界面隐藏**，本桥默认照做 —— 于是用户在手机上
一归档，那条会话就**再也看不到**（连找都找不到）。「恢复」这次做不到（见下），
但「连看都看不到」是更糟的那一半。

**干了什么**

- `chat-adapter.listSessions(principal, { archived })`：`archived: true` 时**只列归档**的那批，
  默认行为完全不变（仍只列未归档）。
- `GET /chat/sessions?archived=true` 接上；OpenAPI 补参数与说明；`API.md` 新增「已归档会话」一节。
- 能力位新增 **`session-archive-list-v1`** —— 按能力位纪律（加位必须能指出契约依据），
  依据就是那个 query 参数：`tests/capabilities.spec.ts` 会拿 `name: archived` 去 OpenAPI 里核对。

**测了什么**

- 既有 `chat-adapter.spec.ts` 补两条断言：默认列表 2 条（**不含**归档会话）、
  `archived: true` 只返回 `session-archived`。
- `tsc --noEmit` exit 0；`vitest run` 全绿；能力位契约测试同步通过。

**未做 / 边界（刻意）**

- **恢复（取消归档）不做**：内核是否提供 unarchive **从本仓不可证**。按
  `PITFALLS.md` §空结果的来源要验证，只在代码注释与 `API.md` 里写「不可证」，
  并明确「客户端不要提供恢复按钮，除非能在宿主侧确认该能力」。
  宁可少一个功能，也不实现一个可能不存在的内核调用。
- **客户端 UI 未做**（已归档列表入口 + 归档动作的确认文案），留下一轮。
- 未发版；`pnpm` 仍不可用（见 `PITFALLS.md` §pnpm store 打不开数据库）。

## 能力发现与历史格式版本：不再让客户端硬比版本号（2026-10-17，未发版）

**基于什么**：移动端协议的 `hello.capabilities`（19 项、带 `-v1` 后缀，
且是**配置与鉴权状态的函数**）与它的 `historyFormatVersion` 游标护栏。

**为什么**：客户端需要一个**运行时**判据来回答「这台服务端现在能做什么」。
—— 先纠正一个易混点：README 里那句「要求 bridge ≥ 2.3.7」是给**用户**看的安装门槛，
而 `dsh-companion` 的代码里**既没有**版本比较、**也没有**处理 `connection.ready`（已核实）。
所以真实症状不是「判据太粗」，而是**没有判据**：服务端能力不足时，手机端只会静默少一个功能
（审批卡片不弹，看起来与「本来就没有待审批」一模一样 —— 这个坑踩过两次，根因都在插件侧）。
能力位把「不支持」变成可探测的事实，客户端据此可以**明说**而不是让用户干等。
另：版本号本身也不适合当判据 —— 粒度太粗（一个版本加五件事只能整包接受），
且方向反了（能不能用取决于服务端**现在**提供什么，版本号只是它的历史编号）。
另一头，`history` 响应没有任何**形状**版本标记：将来事件形状一变，老客户端会拿新形状
按老规则解析，拼出一段「看起来正常、内容却是错的」历史 —— 那比直接报错难查得多。

**干了什么**

- 新增 `src/host/capabilities.ts`：
  - `BRIDGE_CAPABILITIES`：24 项能力位，**每一项都能指出依据**（一条 OpenAPI 路径+方法，
    或一个 AsyncAPI 事件）；命名固定 `<能力>-v<主版本>`，纪律写在文件头：
    只增不撤、语义变更要升 `-v2`、加位必须能指依据、只声明已稳定的东西。
  - `connectionReadyData()`：每次返回**副本**（一次手滑改到常量会污染进程内后续所有连接）。
  - `HISTORY_FORMAT_VERSION = 1` 及其升级规则。
- `server.ts`：`connection.ready` 的 `data` 从 `{}` 变成 `{ bridgeVersion, capabilities }`。
- `chat-adapter.history()`：响应**总是**带 `historyFormatVersion`（**只声明不校验** ——
  强制会打断已发布客户端的 `beforeSeq` 分页）。
- 契约面：AsyncAPI 新增 `ConnectionReadyData` 并接入 `WorkspaceEvent.data.oneOf`；
  OpenAPI 的 `listMessages` 200 补 `historyFormatVersion` 与说明。

**测了什么**

- 新增 `tests/capabilities.spec.ts`（**6 用例**）：命名规则与去重、
  **逐条把能力位依据拿进 openapi/asyncapi 核对**、反向断言「依据表不许有孤儿」
  （少写依据或加依据忘加能力位都红）、`connectionReadyData()` 返回副本、格式版本为正整数。
- `tsc --noEmit` **exit 0**；`vitest run` **34 个测试文件 / 264 用例全绿**；
  `docs:check`（10 文档 / 39 任务 / 7 ADR）；`tsdown` build 通过。

**未做**

- **客户端未接入**：`dsh-companion` 仍在硬比版本号。下一轮改成按能力位分支、
  版本号只留作诊断。
- 未打开 `historyFormatVersion` 的强制校验（等客户端会读之后）。
- 未发版；`pnpm` 仍不可用（见 `PITFALLS.md` §pnpm store 打不开数据库）。

## 连接即重放：把「新连接能拿到待处理审批」变成服务端保证（2026-10-17，未发版）

**基于什么**：协议里的 `replayPendingInteractions`：在**连接建立**与
**subscribe** 两个触发点重发仍待处理的提问/审批并打 `replay: true`，客户端按 id 去重。

**为什么**：「连接后要不要主动查一次 REST」是**每个客户端自己的选择**。
姊妹仓 `dsh-companion` 会 —— 它的 `HarnessViewModel` 在 `connection` 回调里（连接成功时）
刷新历史、审批、提问与命令（`HarnessViewModel.kt:537-546`）。
**但协议不该把「审批不丢」寄托在这一点上**：客户端若只在收到事件时才刷新，
重连窗口里产生的审批就会静默消失（内核阻塞着等决定、手机上却一片安静）。
重放把这件事变成**服务端保证**；对已经在连接后刷新的客户端，它只是一次幂等冗余。

> **纠错记录（同一轮内自查）**：本条初稿的论证是「客户端自动重连不触发任何刷新，
> 这就是缺口」——**那是错的**。写它的时候我只 grep 了 data 层的 `DshClient.onOpen`，
> 没追到 ViewModel 的 `connection` 回调。功能保留（它让协议不再依赖客户端自觉），
> 理由按事实改正；这类「论证比代码错得更早」的教训已记入 `PITFALLS.md`。

**干了什么**

- `chat-adapter.ts`：新增 `replayPendingApprovals(principal)` —— 复用已有的
  `pendingApprovals` 本地缓存（`captureApproval` 从 mux 帧捕获的完整信息），
  **零 IO**；逐条按 `isSessionAuthorized` 过滤（重放走的是这条连接的身份，
  不能把别的设备授权过的会话推给这台手机）。
- 抽出纯函数 `approvalReplayEvents(records, time)`：按 `requestedAt` 升序、
  `id` 与实时事件同形（`<approvalId>:requested`）、`data.replayed = true`。
- `server.ts`：WS 升级成功后调用，**只发这一条连接**（不走 broadcast，避免有人重连就骚扰所有在线设备）；
  **不 await**（握手不该为一次授权过滤排队）；**失败静默**（重放是补救措施，
  真正的兜底仍在客户端侧）。
- 契约面：AsyncAPI 的 `ChatApprovalRequested` 补 `replayed` 与说明；
  `API.md` 新增「连接即重放（待处理审批）」一节。

**测了什么**

- 新增 `tests/interaction-replay.spec.ts`（**10 用例**：审批 6 + 提问 4）：空集、事件 id/字段形状、
  full-access 风险判定、按 `requestedAt` 升序、时间戳统一，以及一条**契约钉子** ——
  「实时路径（`normalizeDshEvent`）与重放路径必须给出同一组 data 字段（重放多一个 `replayed`）」。
  两条路径各写各的，最容易的漂移就是一条加了字段另一条没加，症状只在「重连后」出现。
- `tsc --noEmit` **exit 0**；`vitest run` **33 个测试文件 / 258 用例全绿**。

**未做**

- ~~提问侧未重放~~ **已于同日补齐**：`QuestionBridge.pendingAll()` → `chat-adapter.replayPendingQuestions()`
  → server 合并推送，走既有事件类型 `chat.userQuestions/requested`，data 字段与实时路径一致（只多 `replayed`）。
  提问不阻塞内核、漏掉的代价小一些，但对称做掉它才配得上「新连接一定能拿到仍待处理的东西」这句话。
- **提问事件仍未进 AsyncAPI**：它由 `normalizeDshEvent` 末段的 `chat.${payloadType}` 兜底产生，
  不在 `components.messages` 里；给所有兜底事件补 schema 是独立的一件事，本次未扩（已记在 `API.md`）。
- 客户端侧未改动：重放对我方 App **无需改代码**（它收到 `chat.approval.requested` 就会去查
  REST，刷新幂等），但也**未经真机验证**。
- 未发版；`pnpm` 仍不可用（见 `PITFALLS.md` §pnpm store 打不开数据库）。

## 历史响应字节预算：一次「翻历史」不再能把手机打死（2026-10-17，未发版）

**基于什么**：字节预算（单帧 4 MiB、订阅基线 256 KiB，`tool/result` 首尾各保留
8000 字符并置 `outputTruncated`）。

**为什么**：`GET /chat/sessions/{id}/messages` 是**原样透传**内核事件的，工具输出单条就可能几 MB
（`cargo build`、大文件读取、日志回放）。手机端拿到响应必须**先把整份 JSON 读进内存**才谈得上解析，
于是「翻一次历史」就能变成卡顿甚至 OOM —— 而服务端毫无察觉（序列化成功、HTTP 200 正常返回）。

**干了什么**

- 新增 `src/host/history-budget.ts`：
  - `clampStrings()`：递归把超长字符串换成「首尾保留 + `…[truncated]…`」，**形状无关**（不认识字段名也能生效）。
  - `clampHistoryEvents()`：单条超限先剥字符串；整份超限则从**最旧**端丢整条，直到落进预算。
  - `applyHistoryBudget()`：套回响应体 —— 丢过条 ⇒ `hasMore` 置真（与 `beforeSeq` 分页语义一致）；
    真的动手 ⇒ 追加 `truncated` + `bytes`；**没动手就一字不加**。
- `chat-adapter.history()` 出网前调用（router 原样透传，无需改动）。
- **为什么不做字段级裁剪**：本仓**无法证明**工具结果挂在哪个字段上 —— `tool/result` 这个类型名
  在本仓 `src/`、`tests/`、`docs/` 零命中，而**内核契约不在本仓可查范围内**（`node_modules` 下没有
  `@deepseek-ai/*`）。按猜出来的字段名写裁剪，最坏结果是**静默无效**
  （裁剪器一条都没命中，界面上看不出区别，直到线上真的 OOM）。

  > **纠错记录（2026-10-17 当日自查）**：本条初稿写的是「`tool/result` 在本仓与**内核的
  > `node_modules`** 里都零命中」—— 那半句是**假证据**：`node_modules/@deepseek-ai` 这个目录
  > **根本不存在**，`grep -r PATTERN missing-dir/` 的 0 命中被我当成了「查过、没有」。
  > 而且本文件里 2.1.x 那条记录早就写明「官方内核包随 DSH 主包安装，不会出现在 profile 的
  > `node_modules` 下」—— 我既没验证目录存在，也和仓库已有知识矛盾。
  > 结论不变（仍是"形状无关"实现），但理由已按事实重写；教训记入 `PITFALLS.md` §空结果的来源要验证。
- `kotlin-sdk` 未改：该 SDK 没有建模 history 响应（已核），契约面只有 `API.md` + OpenAPI。

**测了什么**

- 新增 `tests/history-budget.spec.ts`（**13 用例**）：小响应逐字节不变、单条限幅、嵌套字符串、
  丢最旧保最新、单条超总预算时至少留一条、不改入参、无字符串事件、字节数报告、
  以及 `applyHistoryBudget` 的四个分支（不动手不加字段 / 丢条置 `hasMore` / 只剥串不动 `hasMore` /
  上游已说 `hasMore` 时保持）。
- **一条回归钉子专治实现初版的真 bug**：标记挂在了**原始** entry 上，于是「标记说截断了、
  内容一个字符没少」——客户端会据此提示用户「内容已截断」，而几十万字符照旧进了响应。
  现在断言「有标记 ⇒ 内容确实变短」。
- `tsc --noEmit` **exit 0**；`vitest run` **32 个测试文件 / 248 用例全绿**。
- 文档同步：`API.md` 新增「历史与分页」一节；`docs/api/openapi.yaml` 的 `listMessages` 200
  补上 schema（`events`/`hasMore`/`projections`/`bytes`/`truncated`）。

**未做**

- 未发版、无版本号变更。
- `pnpm` 仍不可用（见下一条与 `PITFALLS.md` §pnpm store 打不开数据库），四道门仍是逐条等价执行。

## 出网 JSON 消毒：孤立代理项不再打死整条连接（2026-10-17，未发版）

**基于什么**：一段 7 行的处理，把**孤立 UTF-16 代理项**替换为 U+FFFD。理由：DSH 内核的
摘要截断会留下半个代理项，`JSON.stringify` 会照样把它转义成 `\udXXX`，而
**Swift/Foundation 的 JSONDecoder 会拒绝整帧**（此前对此零处理）。

**为什么**：这不是新功能，是补传输层的安全网。一条工具输出被截断在 emoji 中间，
就能让整条 WebSocket 帧变成 Foundation 不接受的 JSON —— 症状是客户端「突然不再更新」，
而服务端日志一句报错都没有（序列化本身是成功的）。放在**出网口**做，未来新增事件类型自动受益。

**干了什么**

- 新增 `src/host/wire-json.ts`：
  - `sanitizeLoneSurrogates(text)`：单遍字符扫描。合法代理对（emoji）原样放行，
    无缺陷输入**返回原引用**（广播热路径上零分配）。
  - `stringifyWire(value)`：用 `JSON.stringify` 的 `replacer` 只清洗**字符串值**，
    不做深拷贝（工具结果动辄几百 KB，深拷贝就是白烧 GC）。
  - 刻意**不用正则**：孤立代理项的判定要看相邻字符，带后向断言/重复分组的正则在长串上
    有性能与跨端一致性问题（同一天在姊妹仓踩过一次，见那边 `PITFALLS.md` §长文本正则与重复分组）。
  - 已知边界写在注释里：`replacer` 不经过**对象的键**，本项目键名都是协议固定 ASCII 字段，
    不存在「按字符数截断的键」；真出现应从产生侧修，而不是在每次广播上做全量 JSON 词法扫描。
- 接入**两个出网口**：WebSocket（`src/host/server.ts` 的 `connection.ready` 与 `broadcast`）
  与 HTTP JSON（`src/host/router.ts` 的 `sendJson`）。路由鉴权、事件过滤一律未动。

**测了什么**

- 新增 `tests/wire-json.spec.ts`（8 用例）：合法代理对保留、孤立高/低代理替换、
  好坏混合只修坏的、无缺陷快路径同引用、嵌套结构往返后线上无 `\ud800`、
  干净输入与原生 `JSON.stringify` 逐字节一致、20 万字符病态输入不退化。
- `tsc --noEmit` **exit 0**；`vitest run` **31 个测试文件 / 235 用例全绿**
  （新增 1 文件 8 用例，其余未动）。
- `tsx scripts/check-project-docs.ts` 与 `tsdown` build：见本轮门验结论。

**未做 / 环境问题（需明确提示）**

- **未发版**，无版本号变更。
- ⚠️ **本机 `pnpm` 已坏**：`pnpm --version` 直接报 `[ERROR] unable to open database file`，
  换 `XDG_STATE_HOME` 无效；`node_modules/.bin/` 下的同名二进制（tsc / vitest / tsx / tsdown）
  全部正常，npm 10.9.9 与 node v24.19.0 正常。因此本轮 `pnpm check` 的四道门是**逐条等价执行**的，
  不是一条命令跑的 —— 环境修复后应补跑一次完整 `pnpm check`。已记入 `PITFALLS.md`。

## 投稿 awesome-dsh-plugin 收录（2026-10-15，未发版，仅文档与资产）

**基于什么**：读 [awesome-dsh-plugin/contributing.md](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md) 全文，逐条比对两个仓库的现状。该列表的收录形态是「一个插件一个 YAML 文件」，两个 README 由脚本生成、禁止手改。

**为什么**：让插件进入公共列表，用户从列表页即可安装；同时按文档要求补齐推荐的截图声明（市场详情页会展示 AppStore 式截图）。

**dsh-companion 为什么不一起投**：它是纯 Kotlin/Gradle 的 Android 工程，仓库内**没有 `package.json`**，因此无法声明文档第 2 项 CI 强制检查的 `dsh.bundle` manifest（只声明 `dsh.client` 会被明确拒绝）。硬造一个 Node 插件外壳只会命中「placeholder / name-squat 仓库不予收录」条款。客户端改由本插件 README「连接 Android App 或其他客户端」一节以双站链接 + 双二维码引用。

**干了什么**

- 新增 `screenshots.json`（4 张）与 `assets/screenshots/` 下四张真实截图：根目录（默认展开）/ 远程访问 / 设备 / App 下载。生成脚本 `scripts/generate-screenshots.ts` 复用 `src/client/workspace.tsx` 的 `ADMIN_TABS`、`src/client/styles.ts` 的 `WORKSPACE_CSS` 与 `src/client/app-qr.ts` 的 `APP_QR_CODES` —— 与 `e2e/styles.spec.ts` 同一产出来源，不是另画的示意图；面板呈现「未连接真实内核」的自然状态（刚装好、远程访问未启用）。
- `package.json` 的 `files` 数组补入 `screenshots.json`（此前只有 `assets/**`，截图进包而声明文件不进）。
- 新增 `scripts/validate-entry.ts`：条目 YAML 的自检工具，校验必填字段、`category` 合法性、`tarball` 必须是 GitHub 托管的 https `.tgz`、描述无营销词。
- 投稿侧条目 `data/plugins/westanke__dsh-remote-bridge.yml`：`category: remote`；`tarball` 钉在 `releases/download/v2.3.6/dsh-remote-bridge-v2.3.6.tgz`（**不用 `latest/download/`** —— 文档警告资产名带版本号时该写法会在下次发版后静默 404）；描述中英双语、只陈述功能。

**测了什么**

- `node scripts/check-submission.mjs --only-list …`（CI 同款脚本，带 `GITHUB_TOKEN`）→ `all checked entries pass`，JSON `ok: true`、`checked: 1`、`failures: []`、`incomplete: []`。
- `node scripts/generate-readme.mjs --check` 一致；与上游 `main` 的 README 中英 diff 各 **+1 行 / -0 行**，未触碰任何既有条目（对应评审标准第 6 条）。
- fork 原先落后上游 6 天（10-08 的 base），已 `gh repo sync` 到上游最新 `575ea0b8` 后重跑，避免 PR 大面积删除他人条目。
- `pnpm check`：typecheck + **30 个测试文件 / 226 个用例** + docs:check + build 全绿。
- 截图经逐张目视核对：七张卡片平铺、默认只展开一张、按钮非白字白底、二维码正常解码（与 e2e 四条断言一致）。

**未做**

- 未新开 PR：fork 分支 `add-dsh-remote-bridge` 对应上游 **PR #6968**（2026-10-09 创建，CI 两项 success，`mergeable_state: clean`）本就在队列中等评审；本轮只往同一分支追加改动，不制造重复投稿。
- 未改动 dsh-companion 仓库（不满足收录硬门槛，且在 remote-bridge README 中已被引用）。
- 未发布新版本：本轮无运行时行为变更，仅新增静态资产与文档。

## v2.3.6 · 归档不消失 + 手机端交互卡片全灭（两处「想当然」）

用户报「App 会话列表 归档点击后 实际未归档」。归档请求一路返回 200，列表纹丝不动，
看起来像手机端点了个寂寞。

### 根因：链路是通的，过滤集却永远是空的

写入这一侧完全正常：App `POST /chat/sessions/{id}/archive` → router → chat-adapter
→ 桥接 `workspaceController.archiveSession`，内核把会话写进**注册表级**的归档集合
（`WorkspaceRegistry.archivedSessionIds`，持久化在 workspace state，`dsh-workspace`
的 `get archivedSessionIds()` 读的就是它）。

问题在**读**这一侧。`chat-adapter.listSessions` 靠 `api.workspace.list()` 返回的
`archivedSessionIds` 做过滤：

```ts
const archivedSessionIds = new Set(workspaceValue.archivedSessionIds)
...
if (archivedSessionIds.has(session.sessionId)) continue
```

而桥接的 `workspace.list` 把这个字段**硬编码成了 `[]`**：

```ts
// The registry has no notion of plugin-side archived sessions; the
// chat adapter unions this with its own store.
return { items, archivedSessionIds: [] as string[] }
```

那句注释——「注册表没有**插件侧**归档的概念」——对「插件自己建的归档存储」成立，
结论却错得离谱：**归档压根不是插件侧状态**，`archiveSession` 写的正是注册表本身。
于是 `listSessions` 拿到一个永远为空的过滤集，那句 `continue` 一次都不执行。

一句话：**归档确实写进去了，读的时候被自己的空数组抹掉了。**

### 改了

- `dsh-0.2-bridge.ts`：`workspace.list` 改从 `host.workspaceRegistry.archivedSessionIds`
  透传真实集合；`WorkspaceRegistryLike` 补上该 getter 的声明（注释写明它的出处是内核
  `dsh-workspace` 的 `WorkspaceRegistry`，不是插件自定义的约定）。
- 新增 `readArchivedSessionIds()`：getter 缺失（老内核 / 测试替身）时退化成空集合 ——
  过滤失效，但列表本身照常可读，不让一条读路径把整页炸掉。

### 不做什么

- **不动 App 侧**：dsh-companion 的归档调用与「归档后重拉列表」都是对的，
  问题全在服务端这一侧。
- **不引入插件自己的归档存储**：内核已有唯一真源，再分出一份只会制造两份互相打架的状态。
- **不自动传 `stopActivity`**：内核默认拒绝归档**正在运行**的会话
  （`WorkspaceActiveSessionError`），App 会把这条例外显示成错误。要不要顺手停掉会话
  该由用户拍板，不该由插件替他决定 —— 本轮只修「明明成功了却看不见」这一段。

### 测了

- 新增桥接用例 2 条：① 注册表报出的归档集合被原样透传（**把这行修复回退成 `[]` 即失败**，
  已实测复现）；② getter 缺失时退化成空集合、列表仍可读。
- 新增 HTTP 端到端断言 1 条：`POST /archive` 之后，同一个 `GET /chat/sessions`
  不再返回被归档的会话（归档前两条，归档后只剩 fork 出来那条）。
- `pnpm typecheck` 通过 · `pnpm test` **30 个测试文件 / 226 个用例全绿** ·
  `pnpm docs:check` 通过 · `pnpm build` 两个 entry 构建完成。

### 同一个版本里的第二处：手机端**所有**交互卡片全灭

归档修完，用户又报「手机上看不到问题卡片」。追问一句才发现更严重：
**审批卡片也没看到，那次是在电脑端操作的** —— 手机端两类交互（审批 + 提问）一张卡都没有。

#### 逻辑闭环：电脑端都正常，手机端都空白

这本身就把矛头指向「插件到底有没有接住」。**审批那条尤其关键**：`ApprovalBridge` 是
「接管＝否决下游」（不调 `next()`，官方界面就没机会渲染）。插件真接住了的话，
**电脑端反而不会出现卡片**。可电脑端明明弹了 —— 于是只剩一个解释：
**插件的监听器压根没进链**，`sessionId` 没解析出来，直接 `return next()` 让给了官方界面。

#### 根因：一处字段名想当然，两类交互一起废

两个桥的入场判断是同一句：

```ts
const sessionId = sessionIdOfAgent(req.agent)
if (sessionId === undefined) return next()   // 放弃接管
```

而 `sessionIdOfAgent` 当时只查两条：

```ts
if (typeof candidate.sessionId === 'string') return candidate.sessionId
if (candidate.session && typeof candidate.session.id === 'string') return candidate.session.id
```

**这两条在内核里都不存在**：

- 内核 `Agent` 的身份字段就是 `id` —— `dsh-agent/lib/types/types.d.ts:11-14` 的
  `readonly id: SessionId`，运行时由 `dsh-agent-loop/lib/index.js:773` 的 `this.id = id` 赋值；
- `agent.session` 是 `dsh-session` 的 **class** `Session`，**没有** `id` 属性 ——
  session id 挂在 `header.id`（`SessionHeader.id`）。

函数签名里明明声明了 `id?: unknown`，代码却一次都没用。于是**每一个**审批、
**每一个**提问都在第一行被判成「定位不到会话」，然后静默让给电脑端。

#### 改了

- `sessionIdOfAgent` 补齐两条真实来源，顺序为
  `sessionId → id → session.id → session.header.id`；
- 审批测试桩从 `{ sessionId: 'session-1' }` 改成内核真实形状 `{ id: 'session-1' }` ——
  **桩比现实宽容，正是这个缺陷被放行的原因**；另补两条：只有 `session.header.id` 时能认、
  完全定位不到时必须交还下游；
- 新增提问桥用例 3 条 —— 此前**提问桥一条测试都没有**。回退这两条解析，两个 describe
  共 3 条用例如期失败（已实测）。

#### 不做什么

- **没有改 App**：故障全在服务端这一侧，App 的订阅、拉取、卡片渲染都是对的；
- **没有加「从会话历史里猜提问」的兜底**：根因修好后实时链路即恢复，
  再加一层猜测只会多一条会过期、还会重复弹卡的路径。

## v2.3.5 · 给会话补上绝对工作目录，救活手机端的 `@` 补全

用户报「APP 会话中使用 `@` 出现问题，可让选插件授权的根目录」。查下去发现，
**这个 `@` 补全从写出来那天起就没成功列出过一个文件** —— 而且根因是一处
「注释与实现正好相反」的路径语义误解。

### 三层，一层比一层深

| 层 | 问题 | 后果 |
| --- | --- | --- |
| 1 | 会话工作目录 = 授权根本身时，`wireRelative` 返回**空字符串**（`path.relative(root, root) === ''`） | App 把它当成「没有工作目录」，界面显示「读不到这个会话的工作目录」 |
| 2 | App 把**相对根**的 `cwd` 当**绝对路径**送去 `/roots/resolve` | 服务端对相对路径硬拒绝（`PATH_NOT_ABSOLUTE`），补全必然拿不到数据 |
| 3 | App 没有根的 realPath（`RootView` 刻意不含它） | 拼不出官方那种绝对路径 |

第 2 层最要命也最讽刺：服务端 `ChatSessionView.cwd` 的语义一直是「相对授权根的
wire 路径」，而 App 的注释却写着「会话的 cwd 是**绝对路径**，中间必须过一次
`resolvePath` 做翻译」。**那一步翻译纯属多余** —— 会话里本来就有 `rootId`，
列举接口要的正是「根 id + 相对根的路径」，两个值都是现成的。

顺带一个发现：`MentionQuery.absolute` 也按错误语义写的（「cwd + 相对路径」拼接），
而列举接口返回的 `entry.path` 是**相对授权根**的完整路径，会话目录只是它的一段前缀 ——
正确操作是**换前缀**。这条也一并改了，旧单测随之重写。

### 改了（本服务端只承担第 3 层）

- `ChatSessionView` 新增**可选**字段 `cwdAbsolute`：会话工作目录的绝对路径。
  这个值服务端本来就有（`matchRoot` 的入参就是它），而且该会话一定落在**这台设备
  已授权**的根内（不匹配的会话压根不会出现在列表里），所以给出它不扩大可见范围。
- `listSessions` 里把绝对 cwd 收进局部变量，供 `matchRoot` 与 `cwdAbsolute` 共用；
  顺手在契约注释里写明「`cwd` 为空串是合法值，表示会话目录就是授权根本身」——
  这一条正是 App 侧那个判断写错的根源。
- OpenAPI 的 `ChatSession` schema 同步登记该字段（可选、老客户端忽略）。

### 这一版不做什么

**没有改 `cwd` 的语义**。它已经是「相对授权根」，改回绝对既破坏已发布客户端，
又把机器路径铺给所有人。需要绝对路径的地方，由 `cwdAbsolute` 单独承担。
**也没有新增 `reason` 枚举或错误码** —— 任何新增值都会让老 App 掉进更模糊的
兜底文案，比现状更糟。

### 测了

- 新增 1 条用例：**会话工作目录正好等于授权根本身**（也就是线上截图那个场景），
  钉住 `cwd === ''` 与 `cwdAbsolute === <根真实路径>` 两件事。
- 安全断言**没有拆掉**：`chat-adapter.spec.ts` 原本断言「响应 JSON 不含根的绝对
  路径」，加字段后如期失败。处理方式是把例外**精确摘出去**（按 key 过滤掉
  `cwdAbsolute` 再验），防线收窄到一处而不是整条删除。
- `pnpm typecheck` 通过 · `pnpm test` **30 个测试文件 / 221 个用例全绿** ·
  `pnpm docs:check` 通过 · `pnpm build` 两个 entry 构建完成。

## v2.3.4 · 桌面版：profile 参数是目录，不是名字

用户反馈「我的 APP 项目，目前使用桌面版本」，手机插件页红条提示：

> 服务器读不出插件清单：package.json 可能损坏、缺失或没有读取权限。

并特别交代「**你要考虑兼容性**」。这条提示把排查方向带偏了 —— 它听起来像文件出了问题。

### 文件明明是好的

先按提示排除了三个嫌疑：`/home/wangke/.dsh/profiles/desktop/package.json`
**存在**、`0644` 可读、`JSON.parse` 通过。提示里说的三件事一件都不成立。

于是不再猜文件、改为**去问运行中的插件本人**。它监听 `3090`（并内嵌在 WebUI 端口
`36079` 上），对 `/settings/plugins` 的写操作要 `settings.write`，但只读请求走
loopback 管理通道即可 —— 拿到的真实响应是：

```json
{
  "profile": "/home/wangke/.dsh/profiles/desktop",
  "profilePath": "/home/wangke/.dsh/profiles/home/wangke/.dsh/profiles/desktop",
  "available": false,
  "reason": "MANIFEST_UNREADABLE"
}
```

**`profile` 字段本该是 `desktop`，返回的却是一整条绝对路径。** 真相在这里。

### 为什么

内核接受**两种** `--profile` 写法，两者都合法：

- `--profile web` —— profile **名**；
- `--profile /home/u/.dsh/profiles/web` —— profile **目录**。内核启动器文档里写的正是
  `--profile ${basename(profileDir)}`，**内核自己会取 basename**。

而 **`resolveProfileName()` 只认第一种**，把整条路径当成了 profile 名。接下来
`path.join` 又补了一刀：它**不会**因为后面一段是绝对路径就重置（那是 `path.resolve`
的行为），于是拼出：

```
path.join('/home/wangke/.dsh', 'profiles', '/home/wangke/.dsh/profiles/desktop')
= /home/wangke/.dsh/profiles/home/wangke/.dsh/profiles/desktop
                                    ↑ 多出来的一层
```

必然 `ENOENT`。`readJson()` 的 `catch` 把异常吞成 `MANIFEST_UNREADABLE`，界面再把
`MANIFEST_UNREADABLE` 翻译成「package.json 可能损坏、缺失或没有权限」——
**一条把「路径算错了」说成「文件坏了」的误导性提示**。

### 为什么能潜伏这么久

web 版走的是名字形式（`dsh web` / `--profile web`），永远碰不到这条分支。
**只有官方 Electron 桌面版用目录形式启动内核** —— 所以这个 bug 一直躺在那儿，
直到有人在桌面版里打开插件页。

### 改了

- 新增 `normalizeProfileName()`：**含路径分隔符就取最后一段**，不含则原样返回。
  一条规则同时覆盖名字、绝对目录、相对目录、Windows 反斜杠路径、末尾带斜杠五种输入。
- `resolveProfileName()` 的 **4 个取值入口**（`DSH_PROFILE`、`--profile=`、
  `--profile <name>`、子命令简写）**全部**过这道归一化。四者都可能装着一个目录。
- 连带修好 `togglePlugin()`：它共用同一个 profile 判定，所以手机上点「启用 / 停用」
  本会试图往那个不存在的多层目录里写 `package.json` —— 用户只会看到又一次失败。

### 兼容性（用户明确要求的那条）

- **字段一个没加、没删、没改语义**。`tests/plugin-inventory.spec.ts` 里那条字段
  白名单测试（精确断言 `inventory` 只有 7 个键、每个 item 只有 11 个键）**原样通过** ——
  这是刻意的：老版 App 收到的 JSON 结构与 2.3.3 完全一致，只是 `profile` 从路径变成
  名字。纯字符串，界面显示只会更正确。
- **web 版行为不变**：名字形式的四条来源归一化后仍是原值。
- **不新增 reason 枚举值**：新增值会让老 App 掉进 `else` 分支显示
  「服务器暂时无法提供插件清单（…）」，比现在更模糊。宁可不加。

### 测了

新增 8 条用例（`resolveProfileName` 5 条 + `readPluginInventory` 2 条 +
`togglePlugin` 1 条），其中一条直接拿桌面版启动形式做端到端复现：

```ts
await readPluginInventory({
  env: { DSH_HOME: dshHome },
  argv: ['node', '/usr/local/nodejs/bin/dsh', '--profile', profileDir],
})
// 修复前必然 available:false + MANIFEST_UNREADABLE（而磁盘上文件好好的）
```

`pnpm typecheck` 通过 · `pnpm test` **30 个测试文件 / 220 个用例全绿**。

## v2.3.3 · 「插件」页：详情增强 + 手机上直接启停

用户要求「结合官方的插件特点和功能增加对应功能」，选定 A（管理写操作）+ B（详情增强）。

### 先摸清官方那套是怎么运作的

`dsh plugin <任何东西>` 会**原样转发给 pnpm**。实测踩过一次：本想查
`dsh plugin enable --help`，pnpm 直接进了安装流程（打出 `Packages: +4 -85`）——
它在**动依赖树**。所幸 `package.json` 与 `node_modules`（310 个包）都没被改动，
但这条教训决定了后面所有设计。

翻内核源码确认了真正的机制（`profile-boot` 模块注释）：

> stack its patch layers (**bundle layers in `dsh.profile.bundles` order** …)

也就是说 **`dsh.profile.bundles` 数组就是加载清单，而且顺序即加载顺序**。
启用 = 加一个名字，停用 = 删一个名字 —— **完全不必碰依赖**（包还在 `node_modules` 里，
随时能再启用，不用重新下载）。这条路比走 pnpm 精准得多，风险也小得多。

顺带一个实测发现：本机 profile 有 15 个第三方插件，其中 **3 个装了但没在 bundles 里**
（`@liustack/modlens`、`dsh-hyperframes`、`dsh-remotion`）—— 旧版页面虽然能算出
这个状态，但那正是它读不出清单时最该展示的东西。

### B：详情增强

每个插件多带四样信息（都限制在固定几项，**不转发 manifest 原文**）：

| 字段 | 用途 |
| --- | --- |
| `description` | 手机上只有一串 `@scope/name@1.2.3` 时，用户没法判断「这个能不能停用」，描述是主要依据 |
| `homepage` | 从 `homepage` / `repository`（字符串或对象两种写法）里取，剥掉 `git+` 前缀与 `.git` 后缀 —— 否则点开是 git 协议地址，浏览器打不开 |
| `updateAvailable` / `latestVersion` | 有没有新版本 |
| `toggleable` | 能不能在手机上启停（官方包恒为 false） |

**`updateAvailable` 是三态不是布尔**：`null` 表示「没查/查不到」。压成 `false` 会让界面
在离线时理直气壮地说「已是最新」—— 那是谎话，比什么都不说更糟。

版本检查**默认关闭**，要 `?checkUpdates=1` 显式开：每个包一次 registry 请求，
十几个包会让清单从毫秒级变成好几秒，而用户点进这页十次里九次只想看「装了啥、哪个没启用」。
开启时也只查**确实装在 profile 里**的第三方包（官方包用户装不了、缺失包连本地版本都没有），
并发限 6、超时 5 秒、失败即 null 不重试。

### A：启停写操作（`PATCH /settings/plugins`）

请求 `{ name, loaded }`，需要 `settings.write` 权限。**只改 bundles 数组**。三道安全阀：

1. **拒绝改官方包**（`@deepseek-ai/`）：它们随 DSH 运行时安装、不由 profile 管理，
   改 bundles 也加载不出来，只会把清单搞成与实际不符。
2. **写前必备份**：`package.json.bak-<时间戳>` 落在同目录。profile 的 package.json
   一旦写坏，**dsh 下次起不来**，而用户此刻在手机上、够不着电脑 —— 备份是唯一退路。
3. **先写临时文件再 rename**：同分区 rename 是原子的。直接写原文件的话，写到一半
   断电/被杀会留下残缺 JSON，后果同上。

另外两条边界：

- **幂等不产生垃圾**：本来就是目标状态时不动文件、不写备份 —— 重复点不该在磁盘上
  堆一串备份。
- **启用一个没装的包会被拒**（`PLUGIN_NOT_INSTALLED`）：那会得到一个「声明加载却找不到」
  的条目，而用户看到的现象是「插件没了」，说不清哪一步错了。这种情况该走**安装**流程，
  不该在启停入口放过去。

**必须重启才生效**：bundles 只在启动时读一次。响应里固定带 `restartRequired: true`，
由界面明确告诉用户 —— 别让人以为点了没反应。

### 测了什么

- `togglePlugin` 新增 8 条用例：启用追加、停用只摘名字（**不碰依赖声明、不打乱其余顺序**）、
  写前有备份且内容正确、幂等不堆备份、拒官方包、拒未安装、拒畸形包名
  （`../evil` / `a b` / 空 / `x/y/z` —— 包名会参与拼路径，脏输入不该走到 `path.join`）、
  profile 判不出时报 `PROFILE_UNKNOWN` 而不是猜。
- 既有的**字段白名单测试**如期失败了一次（它专门防「顺手把整个 manifest 塞进去」），
  按新字段同步登记，边界意图不变。
- `pnpm check` 全绿：**30 文件 / 212 用例**（上轮 204，+8）。
- OpenAPI 补登了 `/settings/plugins` 的 GET 与 PATCH 及三个 schema ——
  顺带发现这个端点**此前根本没进 OpenAPI**（旧遗漏）。
  中途 YAML 报过一次 `mapping values are not allowed here`：行内 description 里
  写 `restartRequired: true` 的冒号被当成键值分隔，加引号解决。
- **待真机确认**：重启 dsh 后启停一个插件、看是否要重启才生效、备份文件是否落地。

## v2.3.2 · 修「插件」页判定不出 profile（`dsh web` 这种启动形式被漏掉）

用户反馈（手机端「插件」页）：

> 服务器判定不出当前使用的插件档案，暂时读不到插件清单。请确认 DSH 启动时带有 `--profile` 参数。

**但 profile 就在那儿** —— 插件装在 `~/.dsh/profiles/web/`，加载正常，只有这个页面读不出来。

### 根因：漏了一种启动形式

`resolveProfileName()` 此前只认三种来源：`DSH_PROFILE` 环境变量、
`--profile=<name>`、`--profile <name>`。而用户实际的启动命令是：

```
argv = ["node", "/usr/local/nodejs/bin/dsh", "web"]     ← 没有 --profile
环境变量 = 无 DSH_PROFILE
```

于是返回 null，页面老实报「判定不出」。

**但内核的启动器文档写得很清楚**（`@deepseek-ai/dsh/args` 模块注释）：

> `dsh <name>` **abbreviates** `dsh --profile <name>`；`dsh web` boots the web
> profile (**same as: `dsh --profile web`**)

所以 `dsh web` 与 `dsh --profile web` 完全等价，只是 profile 名被写成了子命令。
**这不是「用户没带参数」，是插件漏了一条启动形式** —— 而 `dsh web` 恰恰是大多数
人用的写法（文档示例里第一个就是它）。

### 修法

在原有三条来源之后补第四条：**子命令简写**。判据照抄内核启动器的解析规则 ——
跳过所有选项，第一个非选项 token 就是子命令：

- 跳过 `--flag value` 时**要连取值一起跳**（`dsh --port 3080 web` 里的 `3080`
  不是子命令，只是 `--port` 的值；不跳它就会去读一个叫 "3080" 的目录）；
- `--flag=value` 自带取值，只跳一个 token；
- `plugin` 子命令**单独排除**：`dsh plugin add xxx` 管理依赖、不启动任何 profile，
  把它当 profile 名会去读不存在的目录 —— 比返回 null 更糟（null 至少老实报错）。

另外补了一条**明确不猜**的边界：写了 `--profile` 但取值非法（`--profile --port 3080`）
时**直接返回 null**，不再退回子命令简写。用户明确写了 `--profile` 只是写错了，
这时候猜「大概是想用 web 吧」是在替用户做决定，而猜错的后果是读到另一个 profile 的
清单 —— 比老实报错难排查得多。

### 测了什么

`resolveProfileName` 新增 6 条用例（该 describe 现共 12 条），其中直接复刻出问题机器
的真实 argv：

```
['node', '/usr/local/nodejs/bin/dsh', 'web']      → 'web'
['node', 'dsh', '--port', '3080', 'web']          → 'web'    （跳过选项与取值）
['node', 'dsh', '--patch=a.yml', 'web']           → 'web'
['node', 'dsh', 'plugin', 'add', 'foo']           → null
['node', 'dsh', '--profile', 'tui', 'web']        → 'tui'    （显式旗标优先）
```

`pnpm check` 全绿。**待重启 dsh 后在真机确认那个页面能列出插件。**

## v2.3.1 · 修「加载更早消息」点了没反应（2026-10-13 发布）

手机端会话里点「加载更早消息」，界面纹丝不动。一行修复，但根因值得记下来。

### 根因：`history()` 从来没有分页过

`GET /chat/sessions/:id/messages` 的实现（`src/host/dsh-0.2-bridge.ts`）是**只用 `follow()`
的开场帧**取历史的：拿到第一帧 `snapshot` 就把流 abort 掉，返回 `snapshot.records`。

问题在于它**把 `beforeSeq` 参数整个忽略了** —— 客户端传不传、传什么值，返回的都是同一窗
（最近 N 条）。于是客户端把「更早的记录」和「已有的记录」一合并，`distinctBy { seq }` 一
过滤，结果就是**什么都没多出来**：按钮点了像没反应。

### 修法：走内核 `page()`

`SessionPageRequest` 需要 `throughSeq`，而它的文档写得很明白 —— 必须**取自对应的
`follow()` 开场帧**，硬编码一个（比如 `-1`）会返回 HTTP 200 + 空页，是一种「不报错的
静默失败」。所以现在的分支是：

- **不带 `beforeSeq`**：照旧走 `follow()` 开场帧（行为不变）；
- **带 `beforeSeq`**：先取开场帧的 `cursor` 当 `throughSeq`，再调
  `host.sessionController.page({ address, throughSeq: snapshot.cursor, beforeSeq, maxMessages })`，
  返回 `page.records`。

`SessionControllerLike` 接口相应补上 `page()` 声明。

### 真机效果（实测）

同一个会话：

```
第一页            → 261 事件，seq 104~364，hasMore: true
带 beforeSeq=104  → 104 事件，seq 0~103，  hasMore: false
```

修复前两次返回的都是 104~364 那一窗；修复后第二次真正取回了 0~103 的更早记录。

### 升级须知

插件是进程内加载的，替换文件后**必须重启 dsh 进程**新代码才生效。

---

## v2.3.0 · 设置面板重做为折叠卡片；识图路径并入；默认根与设备清理（2026-10-12 发布）

本轮把几件事一次做完，用户视角的变化按下面顺序排：

### 1. 设置面板换成了 Vision Router 的折叠卡片样式

删掉了顶部的分区导航栏，七张卡片**平铺**、各自折叠、可多张同时展开（此前一次只显示一张，
用户得先点导航再点卡片头，两步才走一步）。配色从自成一派的灰底青边改挂 DSH 原生
`--dsw-alias-*` 令牌，深色模式因此自动跟随，不必另写一套。

顺带清掉 44% 的死样式：文件工作区那套 UI（文件树、编辑器、对话框）在 2.2.0 就搬走了，
JSX 里一个引用都没有，样式表从 12.6 KB 降到 6.2 KB。

### 2. 识图路径（原 dsh-image-paths 0.3.1 并入）

纯文本模型收到图片时，图片落盘到**会话工作目录**下的 `.dsh-images/`，消息里只留路径给
识图工具读；WebUI 里则用官方附件渲染把图画出来给人看。目录名可在设置里改（单段目录名，
1-64 字符），「当前默认」与「兜底目录」只读展示。

### 3. 根目录默认项：DSH 工作区

DSH 当前的工作区会作为**默认根**自动登记 —— 不可删除，但可正常访问（手机照常浏览）。
路径每台机器不同，所以由插件每次启动自动取，不让用户手填。你自己加过的目录不受影响，
仍可自行增删。

### 4. 设备：撤销即删除 + 权限中文化

撤销一台设备现在是**真的从数据库删除**，不再是打个标记留着一串灰字（本机实测曾堆到
32 条历史探针）。授权行随之清除，审计记录保留。

权限码不再露 `chat.read` 这种英文协议码，中文界面显示「读聊天」、英文界面显示
`Read chat`。

### 5. 远程访问：权限可以在配对前勾选

**新增的权限是在「远程访问」里勾选的**：勾什么，生成的配对码就带什么；APP 输入配对码后
这些权限随设备一起生效。此前这里写死全量，勾了也不生效。

配置文本（`DSH1:` 那串）刻意**不跟随勾选**，仍固定最小权限（不含删文件、改设置）——
它是发给别人扫的。

### 数据库变更（升级须知）

- `roots` 表新增 `builtin` 列；`roots.real_path` 的 UNIQUE 约束**已移除**（默认根与你自己
  加的同目录根是两条独立记录，前者不可删、后者可删）。
- 启动时会清理历史遗留的「标记式」撤销设备。已装机器的授权根与配对**不受影响**，
  令牌继续有效，不需要重新扫码。

升级前建议备份 `DSH_HOME/dsh-workspace/`。

---

## 2026-10-12 · 远程访问的权限勾选恢复可用（配对前选权）

> **待真机验证**：已构建、已同步实装目录，**需重启 dsh + 刷新页面**。
> **未发版、未推送**：版本号仍是 2.2.4（bump 等用户发话）。

### 诉求（用户原话）

「远程访问中的权限都选不上了，点了不自动打勾」，
补充：「正是没设备，才在这里生成访问码，选权限，APP 输入码后，权限就自动带上了。」

最后这句点醒了我 —— 这排勾选框是**配对前的选权界面**，不是展示。我把它读成了
「展示会授予什么权限」，还加了 `readOnly` 把它彻底锁死。

同一条链路上，三个版本各错一次，全都栽在同一个盲点：

| 版本 | 写法 | 错在哪 |
| --- | --- | --- |
| 初版 | `checked readOnly` | 七个框全勾，点不动 |
| 上一版 | `checked={deviceScopes.includes(scope)}`，`deviceScopes = devices[0]?.scopes ?? []` | **只有没设备时才会走到这一步**，没设备 → 空数组 → 七框全灰。用户唯一需要它的时刻，正好被弄坏 |
| 现在 | 可交互 state `grantedScopes`，默认全选 | 值随配对请求一起发出去 |

用户点不出来不是巧合，是这两版错误的必然结果。

### 改了什么

- 加 `grantedScopes` state（`useState<DeviceScope[]>`，默认全选，与既有行为一致）和
  `toggleScope`；勾选框去掉 `readOnly`，接上 `onChange`。
- `enableRemote(...)` 与 `createPairing(...)` 不再写死 `[...DEVICE_SCOPES]`，改传
  `grantedScopes` —— 服务端本来就支持（`validateScopes` 校验后透传），只是客户端没送。
- 一个都没勾时**禁用**两个按钮，并给一句说明：`validateScopes([])` 服务端不报错，
  但一台零权限的设备连聊天都读不了，不如在源头拦住。
- 文案改成按场景给三种：有设备 / 没设备 / 一项都没勾。前两版那套「只读展示、改请去设备」
  的说明是错的前提上写的，一并换掉。

### 刻意保留的一处最小权限

配置文本（`DSH1:` 那串）**不跟随勾选**，仍走服务端的 `DEFAULT_CONFIG_SCOPES`
（不含 `files.delete`、`settings.write`）。理由是它是**发给别人扫**的，最小权限更稳；
要完整权限就用配对码。这点在按钮旁加了说明 —— 否则用户会以为「我勾了删除怎么没生效」。

### 验证

`tests/scope-picker.spec.ts` 七条，服务端 + UI 源码契约两头都钉：

- 服务端：子集如实落库、单元素与空集合不炸、未知码（如 `file.read`）报错而非静默忽略；
- UI 源码契约（vitest 没配 jsdom，改为查源码）：勾选框**不得**带 `readOnly`、
  `checked` **不得**来自 `devices[0].scopes`、`enableRemote`/`createPairing` **必须**传
  `grantedScopes` 而非 `DEVICE_SCOPES`。

这三条分别对应上面三个版本各自的错法，已反向验证：把 `grantedScopes` 改回
`[...DEVICE_SCOPES]`，只有最后那条变红。

顺带修了 `tests/purge-drill.spec.ts` 的一次假绿：它断言「真实库里必须还有脏数据」，
可上一轮重启时清理**真的跑成功了**，于是它开始红 —— 那是**前提被自己的成果推翻**，
不是回归。改成在副本里自造三条历史标记设备，`device.purge` 的断言也从「恰一条」
放宽到「至少一条」（真实副本里已经有一条了）。

pnpm check 全绿（30 文件 198 用例）。

---

## 2026-10-12 · 设备：撤销即删除；权限码中文化

> **待真机验证**：已构建、已同步实装目录，**需重启 dsh + 刷新页面**。
> **未发版、未推送**：版本号仍是 2.2.4（bump 等用户发话）。
> **生产库已备份**：`workspace.sqlite.bak-before-device-purge-20261012`。

### 诉求（用户原话）

「设备中 是『已撤销』的可以不显示，也自动从数据库中删除，授权的权限，中文状态下显示中文，
英文显示英文。」

三件事：① 撤销的设备不显示；② 顺手从库里真删；③ 权限码别再露英文。

### 先量了现状：32 条全是已撤销的

```
devices 总数: 32    已撤销: 32    活跃: 0
 - V2080A | revoked: 是 | scopes: [chat.read, chat.write, …]
 - img-probe | revoked: 是 | scopes: [chat.read]
 - e2e-probe | revoked: 是 | scopes: [chat.read, chat.write, …]
 - ICL-AL10 | revoked: 是 | …
```

界面上那一长串灰字就是这么来的 —— 全是历史测试探针和早已弃用的旧手机，没有一个是还在用的。
用户早就看腻了才提的，不是无理取闹。

### 撤销 = 删除，不是打标记

原先 `revokeDevice` 是 `UPDATE … SET revoked_at`，行留着。改成 `DELETE`：

- `device_roots` 是 `ON DELETE CASCADE`，授权行自动清；
- `audit.actor_id` 是**普通字符串不是外键** —— 所以「谁在什么时候撤了谁」这段留痕
  一条不少。删掉的是设备，不是历史；
- `authenticate` 仍保留 `revoked_at IS NULL` 作兜底，万一别处留下标记行，它们依然登不进来。
  两层保险不冲突。

顺序上「先写审计再删」，更符合「记录发生了什么」的直觉。

### 历史 32 条：`purgeRevokedDevices()`

启动时调一次，幂等（没有就返回 0）。**不走 `revokeDevice`**，否则会把「系统清理」记成
管理员逐个撤销，审计失真；它只写一条汇总 `device.purge`。失败只 warn 不拦启动 ——
清理历史数据不该拦住插件起来。

`listDevices()` 也加了 `WHERE revoked_at IS NULL`：撤销已经删行了，再过滤一次是兜住
别处可能留下的标记行，它们不该出现在界面上。

### 权限码中文化

七个码换成人话：`chat.read` → 「读聊天」/「Read chat」，`files.delete` → 「删文件」/
「Delete files」。界面里原来有三处直接渲染裸码（远程访问的只读展示、设备行的权限摘要、
权限编辑的勾选），全部接上 `scopeLabel(locale, scope)`。

`scopeLabel` 用**显式查表**而不是模板拼 —— 白屏那次就是模板拼错键名导致的，
`translate` 查不到会静默降级露出键名（界面上冒出一行 `scopeChatread`）。未知码（老库里
可能有已废弃权限）直接显示原值：宁可难看也不要空白。空权限显示「没有任何权限」。

### 验证

7 条单测（删除而非标记 / 级联但审计留存 / 重复撤销仍 404 / 清理历史 / 权限双语 /
未知码兜底 / 不露键名）+ `tests/purge-drill.spec.ts` 拿**生产库真实副本**演练：
32 条全删、授权行级联、审计一条不少、只写一条 `device.purge`。

顺带修了 `tests/migration-drill.spec.ts`：它拿生产库副本做迁移演练，但生产库**在功能落地
时就已经迁移过一次**，「迁移前带 UNIQUE」这个前提早不成立了 —— 第一版演练就是这么假绿的。
改成用 `rewindRootsSchema()` 把副本**倒回**未迁移状态，演练才真的在测迁移。
**演练的前提会被现实悄悄改掉，发现断言一开始就注定时，要怀疑的是前提而不是代码。**

pnpm check 全绿（29 文件 191 用例）。

---

## 2026-10-12 · 根目录自动带一个「DSH 工作区」默认项（不可删、可访问）

> **待真机验证**：已构建、已同步实装目录，**需重启 dsh + 刷新页面**。
> **未发版、未推送**：版本号仍是 2.2.4（bump 等用户发话）。
> **生产库已备份**：`~/.dsh/dsh-workspace/workspace.sqlite.bak-before-builtin-20261012`。

### 诉求（用户原话）

「根目录可否让默认为当前 DSH 的工作目录吗（不可更改但要显示，但是每个人的可能不一样），
除默认以为，用户可以自行增加。」

两处口径开工前确认过：默认项取 `workspaceRegistry.list()` 的**第一个**工作区（用户明确
「只显示第一个」）；它**当作真正的授权根**——手机端照常浏览，但界面上不能删。

### 为什么必须自动登记，而不是让用户手填

工作区路径**每台机器都不一样**。本机实测（`~/.dsh/storages/workspace.json`）：

```json
"7252d879-…": { "path": "/media/wangke/OFFICE/workspace", "title": "workspace" }
```

DSH 用的是系统文档目录派生的 `<Documents>/deepseek-harness/default-workspace`（见
`@deepseek-ai/dsh-api-workspace-controller/lib/types/default-directory.js`）。手填等于让
用户去猜一个他本来就不该知道的路径。**所以插件每次启动自动登记一次**，靠 `real_path`
的 UNIQUE 约束保证幂等。

### 三条设计取舍

**1. 它就是一条普通的根，不是另起一套特例。** 除了「不能删」，配对、`files.*` 授权、
回收站、写盘全走现成逻辑。少一套需要同步维护的规则，也就不会出现「手机能看见但插件说不认」
这种分裂。

**2. 删除的闸门在数据库层，不在界面。** `removeRoot()` 里判 `builtin` 抛 `ROOT_BUILTIN`。
界面不给按钮只是 UX；API 可能被别处直接调到，闸门必须落在**所有路径都绕不过去**的地方。

**3. 不劫持用户已有的配置。** 本机生产库里已经有一条 `workspace` 根（`builtin=0`，是用户
自己加的）。迁移演练确认：加列后它**原样保留、仍可删除**。`ensureBuiltinRoot` 遇到已存在
的同路径就什么都不做——升级成内置会让「我自己加的根」突然不能删，那是对用户配置的破坏。

### 加列而不是改表

```sql
-- SQLite 的 ADD COLUMN 不认 IF NOT EXISTS，重复执行直接报错
PRAGMA table_info(roots) → 没有 builtin 才 ALTER TABLE roots ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0
```

不能写进 `CREATE TABLE`：已经装过的机器上那张表早就存在，`IF NOT EXISTS` 会整块跳过，
新列永远加不上。这是加列而不是改表的典型理由。

`listRoots()` 的排序加了 `builtin DESC`，让默认项排在第一条——否则用户得自己找哪条是默认。

### 验证

除了 6 条单测（幂等 / 不可删 / 可配对可访问 / 不劫持用户配置 / 排第一 / 迁移可重跑），
另加一条**读本机真实 `workspace.json`** 的集成测试：整套逻辑依赖「注册表第一个工作区就是
当前工作目录」这个前提，前提错了单测照样全绿，真机上就是设��里冒出一条指向别处的根 ——
而根目录配错的后果是手机能看见不该看见的东西。测试写进临时副本库，绝不碰生产库。

迁移已在生产库副本上演练：现有那条 `workspace` 根原样保留、`builtin=0`。

### 第二轮返工：界面上根本不会出现「不可删除」

用户再问：「设置中能让看到刚弄的这个默认目录，且是不可删除状态吗？」

**查生产库才发现首版是个死功能。** 库里早就有一条指向同一目录的根：

```
roots: [{ label: "workspace", real: "/media/wangke/OFFICE/workspace", builtin: 0 }]
审计:  2026/10/8 21:04:06 | root.add | {"label":"workspace"}     ← 用户自己手动加的
```

路径和 DSH 工作区**完全一样**。于是首版那个「尊重用户已有配置」的分支每次启动都命中它、
什么都不做 → **永远没有 `builtin = 1` 的行** → 界面靠 `root.builtin === true` 判断，
用户看到的还是一条普通根、有删除按钮。功能写了，测试也绿，就是不生效。

根子在于我把「尊重用户选择」理解错了层级。用户要的是「**这条要不可删**」，不是
「**这条不能变**」——把这两件事混为一谈，功能就自动失效了。

用户拍板：**另起一条内置的，原来那条保持可删**。

### 去掉 UNIQUE：只能重建表

两条根指向同一目录，而 `roots.real_path` 上有 UNIQUE，第二条根本插不进去。
SQLite 没有 `ALTER TABLE … DROP CONSTRAINT`，只能**重建表**（`dropRootsUniqueConstraint()`）：

- `PRAGMA foreign_keys=OFF` —— `device_roots.root_id` 引用 `roots(id)`，而重建要 DROP
  被引用的那张表，开着外键会直接失败；
- 全程事务，`roots_migrated` 建成、数据搬完、**最后**才 DROP 老表改名，中途失败整体回滚；
- 搬数据用**显式列名**而不是 `SELECT *` —— 老库可能还没有 `builtin` 列（两种迁移顺序
  都可能出现），按列名搬才不会在某一台机器上错位；
- 幂等靠查 `sqlite_master` 里还有没有 UNIQUE，而不是「跑过一次」。

`addRoot` 加了 `allowDuplicate`：默认仍按 `real_path` 去重（用户手加目录时不该冒出两条），
只有 `ensureBuiltinRoot` 绕开它。幂等改由「已存在 `builtin = 1` 的同路径就返回」保证。

### 验证：拿生产库的真实副本演练

重建表有真实数据风险，单测用的是自己造的临时库，跑不出问题。为此加
`tests/migration-drill.spec.ts`：直接复制 `~/.dsh/dsh-workspace/workspace.sqlite`（连
`-wal`/`-shm`）到工作区副本上跑，断言根、设备、授权一条不少，UNIQUE 真的没了，再开一次不得报错。

演练时踩了一个自己挖的坑：第一版用 `new WorkspaceDatabase(...)` 取「迁移前」的 schema ——
可它的构造函数里就调了 `migrate()`，取到的已经是迁移后的结构，那条断言等于什么都没验。
必须绕过这个类，用裸 `DatabaseSync` 直接读文件。**断言「迁移前」时，不能用会触发迁移的东西去取样。**

演练结果：✅ 两条全过（`drill1` 验完整性、`drill2` 验并存后同路径两条且恰有一条 `builtin`）。

生产库备份：`workspace.sqlite.bak-before-unique-drop-20261012`。

pnpm check 全绿（27 文件 183 用例）。

---

### 「不会要求重新扫码吧」——问得对，答案分两半

用户紧接着问：「插件每次启动自动登记一次，不会要求我重新生产远程访问的码吧？」

**不会。** 启动时那次登记只碰 `roots` 表（外加写一条审计），`devices` / `pairings` /
`device_roots` 一行没动。令牌照样有效，`authenticate(token)` 照样认。已用测试钉死：

```
✓ keeps an already paired device authenticated across plugin restarts
✓ does not silently grant the new root to already paired devices
```

第一条连续登记三次（模拟多次重启）后断言 `authenticate(token)` 仍有效、设备 id 与授权
一条没少、老根仍可删 —— 这是「会不会被要求重新扫码」的直接答案。

**但第二件事必须说清楚：新根不会自动授权给已配对的手机。** `device_roots` 是
**配对那一刻的快照**：`exchangePairing` 把 `rootIds` 逐条写进 `device_roots`，之后
新增的根不会自己长出授权行。`authorizedRoots()` 里 `principal.rootIds === 'all'` 只对
**回环管理面**成立，设备面走的是过滤。

这是安全侧的合理默认（不给等于不给），但用户一定会撞上：「设置里明明有这个目录，
手机里就是看不到」。所以根目录卡片底部常驻一句提示，指路到「设备」去勾授权 ——
不能等用户自己撞墙才发现。

pnpm check 全绿（24 文件 176 用例 + docs:check + build）。

---

## 2026-10-12 · 设置面板换成 Vision Router 的折叠卡片样式

> **待真机验证**：已构建、已同步实装目录，**需重启 dsh + 刷新页面**。
> **未发版、未推送**：版本号仍是 2.2.4（bump 等用户发话）。

### 诉求（用户原话）

「把插件 `dsh-remote-bridge` 的设置样式改为 Vision Router 插件的设置样式。」

开工前确认过范围：用户选的是**只改卡片外壳，内部控件保持现状** + 深色模式跟随 + 独立页同步。
独立页那句其实是空条款 —— `src/standalone/` 早已不存在，`/dsh-workspace` 只剩文件 API，
UI 只有设置页内联这一处。共用 `PhoneSettingsBody` / `AdminPanel` / `styles.ts` 改一次即两处一致。

### 改了什么

**1. 外壳换成 `vr-card` 模型。** 照搬 `dsh-vision-router` 的 `daw-card` 三件套：

| 元素 | 作用 |
| --- | --- |
| `daw-card` / `daw-card-open` | 圆角 12px 外壳，展开时换底色 |
| `daw-card-header` | `aria-expanded` 按钮：标题（15px/600）+ 描述（13px/tertiary）+ 旋转箭头 |
| `daw-card-body` | 展开体，顶部一条 `--dsw-alias-border-l2` 分隔线 |

七个分区（根目录 / 远程访问 / 设备 / 识图 / 回收站 / 审计 / App 下载）各自一张卡。
原来每节顶上的内联 `<h3>` 删掉了 —— 标题已经进了卡片头，留着就是同一句话说两遍。

**2. 配色令牌换成 DSH 原生。** `--daw-*` 全部改挂 `--dsw-alias-*`，深浅色因此自动跟随，
不需要写两套。

### 踩到的坑：Vision Router 自己有两个假令牌

扒 VR 的编译产物当蓝本时发现它引了 `--dsw-alias-label-error` 和 `--dsw-alias-label-warning`，
**这两个在 DSH 里根本不存在** —— 全仓搜索 0 处定义。它靠 `var(--a,var(--b,#fallback))`
的兜底链活着，所以从不报错，只是错误色悄悄退回了灰色。

DSH 里真实存在的是 `--dsw-alias-state-error-primary`（→ `static-red-400/600`）和
`state-success-primary`。所以没有照抄，而是用了真名，并加了两条测试守住它：

- `styles.spec.ts`：**卡片规则里不许出现任何硬编码十六进制色值**。写死 `#fff`/`#dfe4e8`
  会让深色模式下变成一块白斑 —— 这正是换令牌要消灭的东西。
- `i18n.spec.ts`：七条卡片描述键**双语全量断言**。抽查挡不住「漏了第 6 条」，
  且缺英文时 `translate` 会退回中文原文，英文界面直接露中文。

### 折叠与切分区的交互

折叠是「当前这张卡」的状态。切分区时 `useEffect` 把 `collapsed` 复位为展开 ——
否则「收起远程访问 → 切到设备 → 切回来发现是空的」很费解。

### 二次返工：对照真机截图发现「只换了壳」

用户拿真机截图和 Vision Router 并排一比，说「区别有点大」。截图说明问题不在细节，在**结构**：

| | 首版（错） | 现在（对） |
| --- | --- | --- |
| 顶部导航栏 | 有，七个分区标签横排 | **删掉**，卡片头自己就是入口 |
| 卡片数量 | 一次只渲染一张 | **七张全部平铺**，想开哪张开哪张 |
| 展开关系 | 单选互斥 | **可多张同时展开** |
| 卡片图标 | 无 | 有（复用原导航栏的 `tabIcon`） |

Vision Router 自己的提示词就写着「多张卡可以同时保持展开」——我首版连这个前提都读漏了，
把「折叠卡片」当成了「带导航的分页」。用户点一下导航、再点一下卡片头才走一步，
两次点击干一件事，这就是差别大的真正来源。

**展开态从 `boolean` 改成 `Set<AdminTab>`**，多张同时展开是自然结果，不需要额外互斥逻辑。
`initialOpen` 决定进页面先展开哪一张（默认第一张），之后完全由用户控制。

**数据加载跟着改口径**：原来只在「切到某个分区」时拉它的数据，现在按「这张卡**展开**了没有」拉。
无条件全拉等于打开设置页就打七个请求，其中五个用户根本不会点开。

### 顺带修的两件事

**1. 控件皮肤没跟上。** 用户上轮选的是「只改外壳」，但截图里青底白字按钮配中性灰卡片，
两套皮肤并排，一看就不是同一个产品。这次把设置页里**实际渲染到**的控件也换成令牌：
输入框（8px 圆角 + 令牌描边）、主按钮（改中性底而非品牌色实心）、配对码块、警告条、
状态药丸、表单标签、勾选项。

**2. 清掉 44% 的死样式。** 文件工作区那套 UI（`.daw-tree` / `.daw-editor` / `.daw-dialog` /
`.daw-token` / `.daw-modal-small` …）在 2.0.4 就搬走了，3.0 起 `/dsh-workspace` 只剩文件 API，
**JSX 里一个引用都没有**。留着不只是占地方：深色模式改造时每个选择器都得重新判断
「它还在用吗」，误改就直接弄坏看不见的页面。样式表从 12.6 KB 降到 6.2 KB。

清理脚本栽过一次，值得一提：第一版用 `css.replace(/\{[^{}]*\}/g, ...)` 想清空规则，
结果它把 `installWorkspaceStyles` 的**函数体也当成 CSS 规则删掉了**，TS2391 当场报错。
第二版先把模板字符串的边界切出来，只在切好的片段里操作。**CSS 清洗脚本必须先隔离
模板字符串**，否则正则分不清 CSS 和 TypeScript。

另外第一版还有个隐蔽误伤：`.daw-icon,.daw-command{...}` 是**逗号合并规则**，
按「选择器含死类名」判定会整条删掉，连在用的 `.daw-command` 一起陪葬。
教训：删规则要按**选择器列表**逐个判断，不能整条按字符串匹配。

---

### 首版白屏事故（已修）

首次装上去重启，**整个设置面板一片空白**。三层原因叠一块，一层比一层难看。

**1. 键名拼错。** `tabDescKey()` 里写的是模板 `` `${tab}Desc` `` → 产出 `rootsDesc`，
而字典里定义的是 `rootsTabDesc`。**七个分区错六个**（只有 `app-download` 侥幸对了，它走显式
分支）。错的那个键不在字典里，`translate` 立刻炸。

**2. `translate` 遇缺键就抛异常。** 它是 `dictionaries[locale][key].replace(...)`，而它跑在
React 渲染路径上 —— 一个不存在的键 = 整个设置面板白屏。缺一行描述，把七张卡里的全部设置
一起搭进去，代价和收益完全不成比例。

**3. 最难看的一层：我用 `as MessageKey` 把警报器按掉了。** 那个断言让 TypeScript 闭嘴，
所以「键名拼错」这条错误类型检查抓不到；我加的测试又只验证「我手写的七条键有文案」，
压根没验证**代码里真正用的**是不是那七条。于是 `pnpm check` 全绿、166 个用例全绿，
然后白屏。绿得理直气壮，红得毫无预警。

修法分两层：

- **改对**：`tabDescKey` 从模板拼接改成显式查表 `TAB_DESC_KEYS`，七个键一眼可查，
  以后加分区漏了也会被 TypeScript 点名（`Record<AdminTab, MessageKey>` 强制穷举）。
- **改脆**：`translate` 缺键不再抛异常，降级成「回退另一种语言 → 再回退成键名」并在控制台
  留痕。最坏情况是某一行露出 `rootsTabDesc` 字面量，一眼看出该补哪条，而不是白屏。

**能抓住它的测试**（已反向验证：把键改回 `rootsDesc`，只有新测试变红，旧的全绿）：

```
FAIL every card description key the UI actually asks for exists in both dictionaries
AssertionError: roots → rootsDesc 缺中文: expected 'rootsDesc' not to be 'rootsDesc'
```

这条测试从 workspace.tsx **源码里抠出映射表**再逐条对双语字典验证 —— 抠源码而不是 import
组件，是因为 vitest 没配 jsdom，而这张表是纯数据。

教训：**键名靠模板拼出来时，别用类型断言糊过去**，那正是最后一道防线。

---

## 2026-10-12 · 并入 image-paths：交接图片在 WebUI 里显示出来，设置里加「识图路径」

> **待真机验证**：已构建、已同步实装目录，**需重启 dsh + 刷新页面**。
> **未发版、未推送**：版本号仍是 2.2.4（bump 等用户发话）；本文案按 v2.2.5 的内容准备。

### 诉求（用户原话）

「把 `dsh-image-paths-0.3.1` 的功能加到我们写的插件 `dsh-remote-bridge` 上，在设置里加上
识图的路径设置及当前默认（不能改）。」

两处口径开工前确认过：识图路径指**图片交接目录**（`会话工作目录/.dsh-images`，默认值
`.dsh-images`）；「不能改」指**「当前默认」那一栏只读**，路径本身可自定义。

### 并进来的两半（原 dsh-image-paths 0.3.1）

| 半边 | 原来长在哪 | 现在长在哪 |
| --- | --- | --- |
| 宿主只读路由 | `/plugin/image-paths/raw?path=…&cwd=…` | `/plugin/dsh-remote-bridge/raw?sessionId=…&name=…` |
| 浏览器图集 | `client.js` 的 `turnTail` 座位 + Conversation Definition | `src/client/handoff.tsx`，同一个座位 |

**功能等价，参数更紧**：原来的路由由客户端给 `path` + `cwd`，服务端再校验「真实路径落在
cwd 内」。现在请求里只有**会话 + 裸文件名**，目录由宿主按会话工作目录推出 —— 和写盘用的是
同一个 `sessionWorkspaceDir()`，客户端连「读哪个目录」都递不进来。一句话：
**写在哪、从哪读，永远是同一套解析**。

判据仍然是「只认交接句式」：行首标记（`🖼️ 图片 N` / `🖼️ Image N`）**在用户消息里**，
行内 `已存到 / 已保存到 / saved to` 后面那个图片地址才被取出。助手正文、上下文注入、
工具输出、文档示例里到处引用 `.dsh-images/…`，一律不碰；`[Image: source: …]` 机器行
与上面那行指的是同一个文件，不再出第二张图。

### 设置里新增「识图」一节（第 4 个分区）

导航栏：根目录 / 远程访问 / 设备 / **识图** / 回收站 / 审计 / App 下载。

- **识图路径（目录名）** —— 可改，存 `settings` 表（键 `image_handoff_subdir`）。校验只收
  **单段**目录名（1-64 字符，字母/数字/点/下划线/连字符；`.`、`..`、含分隔符一律拒，
  返回 `IMAGE_SUBDIR_INVALID`）。允许点开头 —— 默认值自己就是点目录。
- **当前默认（不能改）** —— 只读栏，展示出厂字面量 `.dsh-images`。它是契约：历史交接消息、
  识图工具、手机端都按它写过路径，所以**当前值怎么改，这一栏都不动**。
- **兜底目录（只读）** —— 解析不出会话工作目录（冷会话 / 目录不在任何授权根下）时的落点，
  展示的是交接实际会用的那个目录（生产路径由 `index.ts` 传入，界面与落盘同源）。

改完**立即生效**，不必重启：交接写盘与只读图片路由都通过 getter 现读设置。为此
`createDsh02ApiProxy` 的 `handoffRoots` 也一并改成「数组或 getter」—— 顺带修掉一个既有偏差：
授权根原来是 `apply` 期间的一张快照，新加的根要等重启才参与交接。

### 无 token 路由凭什么安全

浏览器不会给 `<img>` 加 Authorization 头，所以这条路由进不了版本化 REST 的鉴权通道。
四道闸与原插件一致，另加一条更严的：

1. `Host` 必须是回环（DNS 重绑定防护）；跨站请求（`Sec-Fetch-Site`）一律 403；
2. 文件名必须是 `^[0-9a-f]{64}\.(png|jpe?g|webp|gif|heic|heif|bmp|avif)$` —— 目录穿越、
   绝对路径、随便一个 `shot.png` 连查询都不会发生（读图实现**根本不被调用**）；
3. 目录由宿主按会话推出（客户端递不进来）；
4. 字节自证：扩展名声明必须与魔术字节一致，体积上限 32 MiB，空文件当「没有」；
5. 取不到一律 404 且**不区分**「会话不存在」与「文件不存在」—— 区分它等于泄漏哪些会话存在。

### 与独立 image-paths 插件不能同时开

两个插件都会把自己的图集挂在同一个 Turn 尾座位上，同一张图会**画两遍**；路由不同名
（`/plugin/image-paths/raw` 与 `/plugin/dsh-remote-bridge/raw`），互不覆盖、只是重复。
正确做法是**停用独立插件那一行**（`cordis.patch.yml` 里删掉，或从 profile bundles 里移除）。
本次同步实装目录**没有**动 profile 配置 —— 这一步是用户的开关，见文末「待办」。

### 验证

- `pnpm typecheck` 通过。
- `pnpm test` **22 文件 / 163 用例全绿**（+35）：新增 `tests/image-handoff.spec.ts`
  （设置校验与坏值修复、格式自证、同源判据、路由的 200/400/403/404/405/413/415、格式错配、
  超大与空文件、`/manage/image` 读写与非法值）与 `tests/client-handoff.spec.ts`
  （中英与旧文案的句式解析、只认用户消息、噪声不解析、去重与 8 张上限、URL 只带裸文件名）；
  `dsh-0.2-bridge.spec.ts` 新增「识图路径改完，写与读一起跟着走」；`i18n.spec.ts` 补新标签
  与「只读」措辞。
- `pnpm build` 通过（host 200.5 kB / client 680 kB）；`lib/` 已同步到
  `~/.dsh/profiles/web/node_modules/dsh-remote-bridge/`，**含 client.cjs** —— 上一轮只同步了
  host 产物，而这次客户端也变了，漏了它就等于「服务端会取图、界面不会画图」。
- **真机核验待做**：重启 dsh → 刷新 WebUI → 往纯文本模型会话发一张图，应看到「图 + 路径」
  两样都有；设置页「识图」一节应显示当前值 `.dsh-images` 与只读的「当前默认」。

## 2026-10-11 · 交接文案改成人话，并按客户端界面语言分流

> 已发布 **v2.2.4**（npm，`latest`），并双推 GitHub / Gitee。需重启 dsh 生效。

### 为什么改

用户对交接那条消息的反馈是「把提示改为能看懂的」。旧文案第一行写的是
「当前模型不支持图片输入，已保存到工作目录 …；请先用读图工具打开下面那行的绝对路径，
看清内容再回答」—— 这是**写给机器看的祈使句**，却挂在用户眼前：术语（「图片输入」「绝对路径」）
加指代（「下面那行」），双重劝退。

### 现在长什么样

第一行改成两句人话，仍然留在同一行内（客户端按行首标记**整行**摘除，多一行会露在手机上）：

- 中文：`🖼️ 图片 1「shot.png」（当前模型看不到图，已存到 .dsh-images/xxx.png；要看图，请用识图工具打开下面那行的路径）`
- 英文：`🖼️ Image 1 "shot.png" (this model can't see images, saved to .dsh-images/xxx.png; to view it, open the path below with an image-reading tool)`

第二行 `[Image: source: <绝对路径>]` 是机器契约，跨语言不变。

### 语言从哪来

HTTP `Accept-Language` 一路带下来：`router`（读头）→ `chat.prompt` → `apiProxy.prompt` → 图片交接。
`locale` 是**我们自己加的字段**，调内核前会被摘掉 —— 内核的 prompt 入参是严格形状，
多一个字段就可能被拒（这条有测试钉着）。

判不出来就退回中文（既有口径，不猜）。识别规则：按客户端排的优先级取第一个认识的 `zh*` / `en*`。

**要真正跟随英文界面，客户端得把语言带出来**：`dsh-companion` 已在 `DshClient.authenticated()`
统一加了 `Accept-Language`（取自 App 的语言设置）。**这一项要等下次出包 + 安装才生效**；
在那之前手机端发图仍是中文文案（插件、WebUI 侧不受影响）。

### 验证

`pnpm typecheck` 通过 · `pnpm test` 20 文件 / **128 用例全绿**（+2）：
新增「speaks the client interface language, and never leaks our field to the kernel」
（英文文案 + `locale` 不出现在内核入参里），以及 `handoffLocaleOf` 的取值规则。
`dsh-companion` 侧 `./gradlew :app:compileDebugKotlin` 通过（仅编译，未出包）。

> 编译要显式指定 JDK：这台机器的 `java` 不在 PATH 上，得给
> `JAVA_HOME=/media/wangke/OFFICE/workspace/android-toolchain/jdk17`。
> 另外**不要用 `./gradlew … | tail` 判断成败** —— 管道会把退出码替换成 `tail` 的 0，
> 第一次就因为这样把「JAVA_HOME 未设置、根本没编译」误读成了「编译通过」。

## 2026-10-11 · 交接文本追加动作指令：只递路径，模型不一定去读（发布 v2.2.3）

> 真机实测后的补丁。已 publish 到 npmjs，`latest` tag = 2.2.3。DSH 下次自动更新或手动 reinstall 即可拿到。

### 为什么加

重启后交接链路已经通了（20:47:43 图正常落到工作区 `.dsh-images/`，路径也进了消息），
但真机上出现新现象：用户发「看图，不操作」+ 图，那一轮的模型**并没有去读那张图** ——
它先去加载界面技能，图放着没看，用户看到的是「你啥都不显示」。

结论：**只递路径是「可以读」，不等于「被要求读」**，所以要在交接文本里明确要求。

### 怎么加（以及为什么不新增一行）

指令塞进原有的第一行，**不另起一行**：

```
🖼️ 图片 1「274938.jpg」（当前模型不支持图片输入，已保存到工作目录 .dsh-images/xxx.jpg；请先用读图工具打开下面那行的绝对路径，看清内容再回答）
[Image: source: /绝对路径/.dsh-images/xxx.jpg]
```

理由：客户端（dsh-companion）摘除交接行是按**行首标记**（`🖼️ 图片 ` 与 `[Image: source:`）
整行摘掉的，不看括号里的字。所以把指令塞进原行，**手机端不必跟着出包**；
若新增一行，那一行会被当成正文显示在手机上。

### 验证

`pnpm typecheck` 通过 · `pnpm test` 20 文件 / 126 用例全绿 ·
新增断言两条：指令存在、且交接文本恰好两行（防回归）。
`pnpm build` 后已同步到实装目录（sha256 与仓库产物一致）。
**v2.2.3 已 publish 到 npmjs（latest tag），DSH 下次自动更新即可拿到。**

## 2026-10-11 · 修「刚切到纯文本模型就发图，图片仍被内核拒收」

> **真机报障 → 定位 → 修复**：已构建并同步实装目录，**需重启 dsh 生效**。未发版、未推送。

### 现象（用户真机截图原话）

```
DSH_SESSION/ATTACHMENT_INVALID: Model "agnes-2.5-flash" does not support image input.
```

用户把会话切到 `agnes-2.5-flash`（纯文本）后发图，仍被内核拒收 —— 图片交接没有触发。

### 核数据的过程（不靠猜）

1. 先排除「插件版本旧」：dsh 进程 19:47:32 启动，**晚于**插件实装 19:44:31 ✓
2. 再看有没有落盘：`.dsh-images/` 里只有 19:48 / 19:50 两张老图，**这次没有新文件**
   → 交接确实没跑。
3. 回放会话事件（`session-8c2fc46f`）：20:37:20 切到 agnes-2.5-flash，20:38:31 切回
   deepseek-flash，20:39:03 才发出那条带 image 部件的消息 —— 失败发生在两次切换**之间**。
4. 对照内核源码看两侧口径：
   - 内核拒收用 `agents.selectionFor(agent).current`（`pending` 优先）；
   - 本插件用 `projections().values.modelSelection`。

### 根因：读错了投影的字段名

内核投影对外给的是 **wire 视图**：

```js
// dsh-api-session-controller/lib/index.js
view: (state) => ({ lastUsed: state.lastUsed, next: state.pending ?? state.lastUsed })
```

`pending` 只存在于**内部 state**；`dsh-session-projection` 组装对外值时是
`values[key] = wire.viewSchema.parse(wire.view(state))`（第 259 行），
所以对外**只有 `lastUsed` 与 `next`**，没有 `pending`。

插件两处都写了 `selection?.pending ?? selection?.lastUsed`：
`pending` 恒为 `undefined` → 一路退回 **`lastUsed` = 上一次真正跑过的模型**。
用户刚切模型、还没用它跑过一轮时，拿到的是旧模型 → 判定「旧模型支持图片、不用插手」
→ 图片原样交给内核 → 内核按**真实当前模型**拒收。

这也解释了为什么 19:48 那次能成功：当时会话一直在用同一个模型，`lastUsed` 恰好等于当前值。

### 改了什么

- `dsh-0.2-bridge.ts` 两处（`currentModelSelection` 与 `sessions.models` 的 `current`）
  由 `pending ?? lastUsed ?? catalog.default` 改为 **`next ?? lastUsed ?? catalog.default`**
  （保留 `lastUsed` 兜底：老内核的 wire 视图没有 `next`）。
- 顺带修好一个同源偏差：客户端「当前模型」此前也读到 `lastUsed`，
  切完模型要等它真跑过一轮才更新。

### 测试为什么没拦住，以及怎么补的

原测试桩照**内部 state** 写 `{ lastUsed, pending }` —— 正是实现读错的那个名字，
于是「桩与实现同错」、一路全绿。改法：

- 所有投影桩改成真实 wire 形状 `{ lastUsed, next }`；
- 新增「切换后立刻发图」回归用例：`lastUsed` 是**支持图片的旧模型**、`next` 是
  **纯文本新模型**，且 `resolveModelInfo` 桩**不再无视参数** —— 读错字段就会拿到
  「支持图片」的结论而不交接，用例立刻失败；
- 新增「老内核没有 `next` 时退回 `lastUsed`」用例。

### 验证

`pnpm typecheck` 通过 · `pnpm test` **20 文件 / 126 用例全绿** ·
`pnpm build` 后产物里两处都是 `selection?.next ?? selection?.lastUsed`（`pending` 残留 0 处），
已同步到 `~/.dsh/profiles/web/node_modules/dsh-remote-bridge/lib/`（sha256 与仓库产物一致）。
**真机复现待做：需要重启 dsh 进程。**

## 2026-10-11 · 纯文本模型也能发图：图片交接（零插件依赖）

> **待真机验证**：已同步实装目录，需重启 dsh 生效。**未发版、未推送。**

### 诉求

用户原话：「模型不支持图片，图片就发不出去……我装的有图片识别插件，如何能让我发出去，
让插件去识别，**不要从入口阻拦**。」以及关键约束：
「你判定了插件，是不是我以后必须装这个插件，装其他插件又不行了」——
明确拒绝把手机端绑死在任何一个具体识图插件上。

### 谁在拦

是**内核**，不是 App 也不是本插件：`dsh-api-session-controller` 的 prompt 准入里，
内容只要含 `type:'image'` 部件，就调 `ctx.llm.resolveModelInfo()` 查模型元数据，
`inputModalities` 已声明且不含 `image` 时抛 `MODEL_DOES_NOT_SUPPORT_IMAGES`。
内核给「视觉插件」**没有**预留接缝（grep 过，没有 batch-attachments 之类的服务钩子）。

桌面 WebUI 里 modlens 自带一个「浏览器半边」：确认当前模型只支持文本时，把粘贴的图
POST 到它的 `/modlens/paste` 落成临时文件，输入框收到的是**路径文本**，于是消息里
没有 image 部件，准入自然不触发。手机端是另一个客户端，拿不到这个浏览器半边。

### 做法：把缺的那半步做在本插件里，但不引用任何插件

- **判定**用内核自己的 `ctx.llm.resolveModelInfo()`（`LlmLike` 补了这个方法）——
  与内核拒收时查的是**同一份元数据**，结论逐字一致；模型选择按
  `projections().values.modelSelection`（pending > lastUsed > 目录默认）取。
- **动作**只做一件通用的事：图片解码落文件、消息里给路径，
  **任何按路径读图的工具都能接手**，不出现任何插件名。
- 三条保守原则，宁可退回原样：元数据缺失（`undefined`）不动、模型声明了 image 不动、
  落盘失败不动（try/catch 包住整个交接）。拿不准就走原路，与内核「未声明模态不拒」一致。
- 总开关 `createDsh02ApiProxy(host, { imageHandoff: false })`，默认开。

### 落地位置与消息形态（按真机反馈改过一轮）

第一版把文件写进 DSH 私有目录、消息里只有一条 `<image …path>` 裸标签，
真机验证后用户提了两点：① 应落到**工作目录**而不是 DSH_HOME；② 裸路径只适合机器读，
不符合人类阅读习惯。改成：

- **落点优先会话工作目录**：用 `sessionController.list()` 找会话 `cwd`（冷会话也有，
  不依赖 live agent），与注入的授权根（`handoffRoots`，由 index.ts 从数据库给）匹配出
  真实路径，写到 `<工作目录>/.dsh-images/<sha256>.<ext>`（目录 0700、文件 0600、
  内容寻址去重）。匹配不到根/解析不出工作目录时，才退回 `<dataDir>/image-handoff`
  这个 DSH 目录兜底——无论如何不能让发消息失败。
- **一条 image 部件换成两行文本**，同一处信息伺候两类读者：
  - 给人看：`🖼️ 图片 N「原名」（当前模型不支持图片输入，已保存到工作目录 .dsh-images/xxx.jpg）`；
  - 给机器看：`[Image: source: <绝对路径>]`——这是识图技能明确列出的触发形状之一
    （带图片扩展名的绝对路径同样触发），换任何读图工具都认，不绑插件。

### 取舍说明

- 纯文本模型下，这条消息在历史里是**文件说明文本而不是图片缩略图**——桌面 WebUI 的
  「paste-to-path」本来也是这个样子；模型本身支持图片时仍走原生 image 部件，缩略图不受影响。
- 没走「file 附件」那条路：内核把 file 部件也只存成一个**没有路径的引用**，
  agent 未必拿得到可读路径，不牢靠。

### 验证

`pnpm typecheck` 通过 · `pnpm test` **20 文件 / 124 用例全绿**（7 个交接用例：
工作目录落地+人话消息、匹配不到根退回兜底、视觉模型→原样、元数据缺失→原样、
纯文本消息不查元数据、同图去重、可关闭）。已构建并同步实装目录。
**第一版（裸标签 + DSH 目录）真机跑通过识图；改后的工作目录版待重启验证。**

## 2026-10-11 · v2.2.4（建议）修「历史图片永远显示不出来」：走内核 sessionController.attachment

> **✅ 真机验证通过**（2026-10-11 18:51）：用户确认历史图片与刚发图片都显示了。
> 诊断日志铁证：`sessionController.attachment ✓ 139215 bytes · image/jpeg`、
> `✓ 211964 bytes · image/webp`，0 失败。诊断代码与 `.attachment-diag.log` 已清理。
> **未发版、未推送**：等用户发话再走 `pnpm check` + publish。
> 版本号建议 v2.2.4（当前 package.json 仍是 2.2.2，bump 留到发版时做）。

### 这一节纠正了我自己的两次误判

排查这个 bug 我走过两段弯路，都是因为**没先看真进程的诊断日志**，光从源码推：

1. 第一次：以为附件存储没数据（`profile bundles` 缺附件服务）→ 实测 35/35 个 id 全部命中磁盘，错的。
2. 第二次：以为是**缺四项元数据**（客户端没把 `mediaType`/`bytes`/`width`/`height` 传给 `ctx.attachments.readImage`，会被内核完整性校验 `ATTACHMENT_CORRUPT`）→ 从源码看这个判断成立，于是改客户端把四项带上来。
3. **真因**（重启后读 `.attachment-diag.log` 才看到）：真进程里 **`ctx.attachments` 是 `MISSING`** ——
   这条 profile 根本没有把附件存储挂成可注入服务（`dsh-attachment-local` 只是个库）。
   我在 vitest 里看到的 `OK` 全是测试桩噪音（mock host 当然有 attachments），不是真进程。

教训记牢：**测试桩不是运行时，能拿到日志就别从源码猜。**

### 正路：让内核自己取，插件不碰 ctx.attachments

内核主机端本来就有方法 `SessionController.attachment({sessionId, attachmentId})`
（`dsh-api-session-controller/lib/index.js`，客户端契约里叫 `readAttachment`）。
它内部一次做完三件事：

1. `readSessionState(sessionId)` —— 确认该会话确实引用了这张图（`referencedImage`）；
2. 调 `ctx.attachments.readImage(ref)` —— **ref 是它自己从会话事件里取的真实引用**；
3. 用真实 ref 做完整性校验，返回 `{ attachment, data }`（`data` 是 **base64 字符串**）。

我们绕开它自己调 `ctx.attachments`，既拿不到注入属性、又得自己复刻这三件事 ——
完整性校验正是先前 `ATTACHMENT_CORRUPT` 的来源。

### 改了什么

- `dsh-0.2-bridge.ts`：`readAttachment` 改为调 `host.sessionController.attachment({sessionId, attachmentId})`，
  并把返回的 base64 **解码成 Uint8Array**；`SessionControllerLike` 补 `attachment()` 声明。
  不再读 `ctx.attachments`（`optionalService(host,'attachments')` 只剩诊断观测用）。
- `chat-adapter.ts`：`readAttachment(principal, sessionId, attachmentId)` —— **sessionId 必需**
  （内核要靠它读会话事件、定位真实 ref），并保留会话归属校验；撤掉上一轮的 `ref` 参数。
- `router.ts`：附件端点改为从 query 取 `sessionId`（缺失即 400 `BODY_INVALID`），
  撤掉 `attachmentRefFromQuery()` 和 mediaType/bytes/width/height 四项 —— 真实 ref 内核手里本来就有。
- 测试重写：`dsh-0.2-bridge.spec.ts` 断言「调 sessionController.attachment、**不调** ctx.attachments、
  base64 正确解码、内核报错原样透传」；`attachment-api.spec.ts` 改为钉 sessionId 转发与缺 sessionId 返回 400。
- 一次性诊断写 `.attachment-diag.log`（**不依赖 logger**：dsh 是前台进程，logger 走 stdout
  到用户终端、不落盘，`/proc/<pid>/fd/1 -> /dev/pts/0`，实测读不到）。定位完成后这段应删。

### 验证

`pnpm typecheck` 通过 · `pnpm test` **20 个文件 / 117 用例全绿** ·
`pnpm docs:check` 通过 · `pnpm build` 通过，且已同步到实装目录。
**图片能否显示待真机验证**（需重启 dsh + 装新版 App v2.2.24）。

### 客户端配套（详见 dsh-companion 的 CHANGELOG-DEV）

`DshClient.readAttachment(sessionId, attachmentId)` 把 sessionId 拼进 query；
`HarnessViewModel.loadAttachmentImage` 用当前 `selectedSessionId` 调用，不在任何会话时直接返回。
撤掉了上一轮的 `referenceOf()` 与四项元数据透传（内核不需要）。

## 2026-10-11 · v2.2.3 把 `turn/end` 的失败原因送出去：新增 `chat.turn.failed` 帧

> **未发版、未推送**：等用户真机测试通过后再走 `pnpm check` + publish。
> 版本号建议 v2.2.3（当前 package.json 仍是 2.2.2， bump 留到发版时做）。

### 为什么

用户真机报的 bug：**模型限流（429）之后，手机端一直在傻傻地等。**

抓到的原样报文：

```
本轮运行失败429: {"code":"","message":"您已达到免费用户的 API 速率限制。升级 Token Plan
即可解锁更高限额，继续不间断使用 API。 (request id: 20261011054136674823028JzjiUYGm)","type":"AgnesAI_error"}
```

### 根因（三处断点，缺一处就还是"傻等"）

1. **内核**把失败写在 `turn/end` 的 `data.reason` 里：`reason.kind === 'error'` 时
   错误详情在 `reason.error = {message, code}`。权威判据见
   `dsh-client-ui-chat/lib/client.js` 的 `turn-error.js`（`failureFrom` / `match`）。
2. **插件** `normalizeDshEvent` 的 `turn/end` 分支只转 `type`，把 `reason` **整段丢掉** ——
   于是限流、配额用尽、密钥失效这些终局失败，在客户端眼里与「正常跑完」一模一样。
3. **客户端**只认 `chat.turn.end`，且历史里 `turn/end` 落进 `else -> emptyList()`。

也就是说，那句话从来没到过手机。用户看到的是「转圈」，而真相是「早就失败了」。

### 改了什么

- `chat-adapter.ts`：`turn/end` 命中失败判据时，**额外**发一帧 `chat.turn.failed`
  （id 为 `<rpcId>:failed`），`data.failure = {message, code, stopped?}`。
  正常收尾仍然只发 `chat.turn.end` —— 一个失败只有一帧，客户端不会收到两个信号。
- 新增并导出纯函数 `turnFailureOf(event)`，判据与内核 `turn-error.js` **逐条对齐**：
  只认 `reason.kind === 'error'` 与「登出导致的 aborted」，**不能多也不能少**。
- `docs/api/asyncapi.yaml`：新增 `ChatTurnFailed` schema，并把该帧加进事件类型示例。
- `tests/chat-adapter.spec.ts`：新增一个用例，用**用户报文原样**钉住 429 那一条，
  外加登出停止、AUTH 空 message、以及四种不该报失败的收尾（含 `max-tokens` 与老帧）。

### 三个刻意的不做

1. **不翻译 message。** 服务端那句话本身就是中文，且本地化是客户端的职责
   （与官方 `failureMessage()` 的划分一致）。插件只做搬运。
2. **`max-tokens` 不当失败。** 那是「回答被截断，已有输出保留」，官方渲染成黄色警示。
   报成失败会让用户以为白跑了一轮。
3. **AUTH 的 message 不补。** 内核 `displayFailure` 把它抹成空串，客户端用本地化文案
   「API 密钥无效」顶上。插件补一个字，就两头不一致了。

### 验证

`pnpm typecheck` 通过 · `pnpm test` **19 个文件 / 114 用例全绿**（新增 1 个用例）·
`pnpm docs:check` 通过。

**✅ 真机验证通过**（2026-10-11）：用户重启 dsh + 装 App v2.2.24 后，
429 限流被如实显示在客户端上。

### ⚠️ 踩到的坑：改了 lib/ 并不等于改了跑着的插件

这是本轮**真被绊了一跤**的地方，值得单列：

1. `lib/index.js` 是 tsdown 的产物，只在 `pnpm build` / `prepack` 时重建 ——
   改 `src/` 之后**必须** `pnpm check` 才落到 lib/；
2. 就算仓库里的 lib/ 重建好了，**DSH 加载的是另一个副本**：
   `~/.dsh/profiles/web/node_modules/dsh-remote-bridge/lib/`。
   实测那个目录里的版本号是 2.2.1、`chat.turn.failed` 计数为 0 ——
   仓库却是 2.2.2 且已含新帧。**两边 package.json 只差版本号**，说明是打包/拷贝过去的实体副本，
   没有任何链接关系；
3. 插件是**进程内加载**的：实测 dsh 进程启动于 13:12，而插件目录 13:21 才被写入 ——
   不重启，跑的就是旧代码。

所以完整动作是三步，缺一步就是"App 变了但没反应"：

```bash
pnpm check                                                  # ① 重建 lib/
cp lib/*.js lib/*.d.ts ~/.dsh/profiles/web/node_modules/dsh-remote-bridge/lib/   # ② 同步到实装目录
# ③ 重启 dsh —— 用户操作，重启会掐掉正在跑的这个会话
```

> 备份留在 `.local-backup/web-profile-2.2.1/lib/`（插件仓库内，不入版本库）。
>
> 更稳的做法是给实装目录建符号链接指向仓库的 lib/，从此不再有"两份"这个问题 ——
> **本轮没做，等发版时一并考虑**。

（`docs/project/CHANGELOG-DEV.md` 里 `pnpm build` 不查类型那条旧教训依然成立。）

## 2026-10-11 · v2.2.2 接住 `user-questions/request`：手机端可显示并回答提问

### 为什么

内核的 `ask_user_question` 有两条路：带 `timeout` 的走 `askTimed`（超时后进投影变成
`continued`，可迟到补交），这条路早就通了；**不带 `timeout` 的走 `ask()`，唯一入口是
host 钩子 `user-questions/request`**，此前完全没接。

实测 15 个真实调用样本，参数键**清一色只有 `questions`**（没有一个带 timeout）——
也就是说绝大多数提问走的是那条没接的路。

### 改了什么

- 新增 `QuestionBridge` 接住钩子；**先委托再竞速**：进入即 `next()` 把卡片交给官方
  WebUI（电脑端照旧能答），同时留一份给手机端，先答者胜。这样不必抢注册顺序。
  形状不认识 / 已中止 / 表满一律整条委托，绝不让 agent 拿不到答案。
- 新增两个端点（已写入 OpenAPI）：`GET /chat/sessions/{id}/questions`、
  `POST /chat/sessions/{id}/questions/{callId}/answer`。
- 新增三个 WS 帧：`userQuestions/requested | answered | dismissed`。

### 踩到的坑（详见 RETRO-question-card.md）

1. **`callId` 只在 `wait` 里，而 `wait` 只有 `askTimed` 才加。** 最初的判据「拿不到
   `wait.callId` 就整条委托」等于**把 plan 模式整条挡在门外** —— 那种 request 直接
   交给官方界面，于是**电脑端有卡片、手机端一帧收不到**。两个现象同一个原因。
   现改为缺失时自造 `bridge-<uuid>`。
2. **`pnpm build` 不查类型。** 清临时诊断时删了构造器参数却漏改调用处，build 一路绿灯，
   是 `npm publish --dry-run` 的 `prepack → tsc --noEmit` 才抓到。**直接 publish 会失败。**

### 验证

`pnpm check` 全绿：tsc --noEmit · 19 个测试文件 / 113 用例 · docs:check · build。
**问答卡片经真机端到端验证通过**（内核提问 → 钩子 → 插件推帧 → App 渲染 → 作答 → 答案回到内核）。

## 2026-10-09 · v2.2.1 README 增加 npm 安装方式

### 为什么

插件在 2.2.0 之后已经发布到 npm（`dsh-remote-bridge`，官方源 + npmmirror 都有），
但 README 只列了 GitHub / Gitee 两个 Release tarball 的装法 —— 最省事的那条路没写出来。

### 改了什么

README 中英两份的安装段从两种变成三种，并把 **npm 包名放在首位**：

```
dsh plugin --profile web add dsh-remote-bridge                                  # 推荐
dsh plugin --profile web add dsh-remote-bridge --registry https://registry.npmmirror.com
```

推荐它是因为装的是**预构建产物**，pnpm 不会要求构建授权 —— 这也是 DSH 插件清单
（awesome-dsh-plugin）指南的推荐做法。项目信息一节补了 npm 链接。

### 一件先验证再写的事

记不清 `dsh plugin add` 是否接受 `--registry`（印象里有两种相反的说法），所以实测两次：

- 该子命令的 `--help` 输出的其实是 **`pnpm add` 的帮助**，其中明确列有
  `--registry <url>  The registry to use for the installation` —— 它就是转发给 pnpm 的；
- 用 `--registry https://registry.invalid.example` 做证伪：pnpm 明确去访问该域名并以
  `ENOTFOUND` 失败；去掉该参数则照常成功。说明这个 flag 真的生效，不是被静默忽略。

### 顺带

发版流程第 1 步改为**用 `npm pack` 产出 Release 产物**（见
[RELEASE.md](./RELEASE.md)）：2.2.0 那次用的是 `pnpm pack`，产物与 npm 上那份哈希对不上
（文件清单一致、内容一致，只差 npm 改写的 package.json 元数据），对账时容易误判。

## 2026-10-09 · v2.2.0 删除独立页，包体 1.72 MB → 0.25 MB

### 为什么删

`/dsh-workspace` 独立页（文件树 + CodeMirror 编辑器）自 2.0.4 起就已经不在桌面设置里，
只剩它自己那一套入口。删它的依据不是「代码不好看」，而是**能力已经有人做过了**：
手机 App 的文件页原生覆盖同一套操作（列目录、上传下载、重命名、移入回收站），走的是同一组
REST 端点；桌面上这个页面没有人用。留着它，等于同时维护两份文件管理界面，
并为其中没人用的一份付 7 倍体积。

### 删了什么

- `src/standalone/`（独立页入口）与 `assets/workspace.html`
- `src/client/editor.tsx`（CodeMirror 6 封装）
- `workspace.tsx` 里的 `WorkspaceApp`、`DirectoryNode`、`CommandDialog`、`AdminOverlay`
- `scripts/test-server.ts`
- 8 个 `@codemirror/*` 与 `@lezer/highlight` 依赖

发布包因此从 **1.72 MB 降到 0.25 MB**（`artifacts/dsh-remote-bridge-2.2.0.tgz`，
264,167 字节，SHA-256 `6c3301f8a2110a63daf5c51865e2f2bec9e6cb893740694b79aa8afd7db899b5`）。

### 保留了什么（这条比删除本身重要）

**删的是页面，不是接口**：

- `/dsh-workspace-api` 代理前缀原样保留 —— 已发布的 App 把它写死了，删掉等于让所有在用的手机失联；
- `/roots`、`/roots/{rootId}/entries`、`/roots/{rootId}/content`、`/roots/resolve`、`/trash`
  等 REST 文件端点一个没动，**手机 App 的文件功能完全不受影响**；
- 设置面板六个分区（根目录 / 远程访问 / 设备 / 回收站 / 审计 / App 下载）一个未减。

所以这次是**减界面，不是减能力**。代价也要说清楚：桌面端从此没有文件管理界面，
在电脑上动文件只剩两条路 —— 在会话里让 agent 用工具读写，或者自己开终端。
`Playwright` 配置里那句「插件唯一能打开的网页」也随之失效，这一层现在只测面板计算样式。

### 为什么顺手关掉 source map

`tsdown` 改 `sourcemap: false`。映射本身约 5 MB，而插件发的是**预构建 bundle**、
包内并不含原始 TypeScript 源码 —— 拿不到源码的映射对排障没有价值，只白占体积。
这一次体积和可调试性不冲突：删掉它两头都更好。

### 验证

`pnpm check` 全绿：`tsc --noEmit`、**19 个测试文件 / 113 个用例**、
`docs:check`（9 份项目文档、38 项任务、6 份 ADR 与 API/SDK 版本一致性）、两个 entry 构建完成；
另有 **3 个浏览器层用例**（Playwright 用真实浏览器量「手机设置」面板的计算样式）。

## 2026-10-09 · v2.1.3 回收站页补来路说明

### 为什么

用户反馈**「回收站 我一直没找到用途」**。这句话指向的不是缺功能，是**功能在但没用**：
桌面面板自 2.0.4 起已不含文件树，从这里根本删不掉任何文件，于是列表永远是空的 ——
一个空页面当然没人知道它是干什么的。

所以这一版没有加任何能力，只在页首补了说明：只列出来自手机 App 或独立页
`/dsh-workspace` 的删除记录；文件先来这里而非直接消失，可恢复，永久清理也在此发起。

把「为什么这里是空的」写出来，比再加一个按钮有用。

## 2026-10-09 · v2.1.2 修隐形按钮 + 导航改横排

### 真因：白字白底

用户反馈**「授权根目录后面的添加按钮看不见」**、**「竖排不好看，改横排」**。

看不见的按钮不是样式没写，是**变量没解析**：所有 `--daw-*` 自定义属性定义在
`.daw-root` 上，而 2.1.1 把设置改成内联渲染之后，那一节**没有 `.daw-root` 祖先**。
于是 `var(--daw-accent)` 解析失败 → `.daw-command.primary` 的 `background` 落成透明，
而 `color` 仍是 `#fff` —— **白字画在白底上**。

同一个 bug 其实也解释了 2.1.1 之前那个「看不见的按钮」：不是两个 bug，是同一个。

修法两条：变量块选择器从 `.daw-root` 扩成 `.daw-root,.daw-settings-section`；
导航在 `.daw-settings-section` 作用域下改横排（flex 横排、底部边框、选中态由左侧
竖条改底部横条）。

### 因果验证

不靠「看起来好了」收工：用 Playwright 取**计算样式**确认 `background` 真的不再是
`rgba(0, 0, 0, 0)`，并新增 `tests/styles.spec.ts` 守住这条结构不变量 ——
否则下一次有人改选择器，同样的白字白底会再来一遍，而且症状是「按钮不见了」，
没人会联想到祖先缺一个 class。

## 2026-10-09 · v2.1.1 设置页内联渲染（修一个自己犯的设计错误）

### 2.1.0 的入口是错的

2.1.0 把设置页那一节做成了**启动器**：一句说明 + 一个按钮，真正的设置在按钮后面的
模态框里。用户点进去只看到一句话，反馈**「其他的可以设置的东西那去了」** ——
他把这一节当成设置本身，而它只是个门把手。

抽出 `PhoneSettingsBody`（导航栏 + 内容区，无对话框外壳），设置页**内联**渲染。

### 随之删掉的死代码

内联之后这些都没有存在理由了，留着就是第二套入口：
`GlobalOverlay`、`dsh-remote-bridge:open-panel` 事件、`openSection()`、
`shell.overlay` 注册、`WorkspacePanel`、`openPanel` 文案键。
`AdminOverlay` 保留 —— 独立页 `/dsh-workspace` 仍在用。

## 2026-10-09 · v2.1.0 入口搬进 DSH 设置 + App 下载页

### 用户的三条要求

把「工作区设置」移到 DSH 设置里「手机访问」下面、改名为「手机设置」、二维码单独一页。

### 入口：删掉侧栏按钮，改注册 settings.section

原先的侧栏齿轮按钮（`sidebar.footer.action`）已**删除**，改为注册 `settings.section`，
`id: dsh-remote-bridge`、`order: 2` —— 紧跟 dsh-pocket-relay 的「📱 手机访问」
（它 `order: 1`）。同一件事有侧栏图标和设置页两个起点，是「哪个是真的」的成本，
现在远程访问、配对与客户端下载都收在设置页一处。

### 改名，以及一个刻意不改的地方

面板标题「工作区设置」→「手机设置」。但**独立页 `/dsh-workspace` 自己的齿轮保留
「工作区设置」**：那里确实就是文件工作区，两个概念不该共用一个词。

### 二维码指向列表页，不是具体文件

两个二维码指向 GitHub / Gitee 的 **dsh-companion Releases 列表页**，刻意不指向
`/releases/download/<tag>/<file>` —— 否则每发一个新版都要重做二维码，而这份资产是
**提交进仓库**的，漏更新就等于给用户一个过期入口。

### 资产双份，各有各的理由

- `assets/app-qr-{github,gitee}.svg` —— 插件界面用，以 data URL 内联，
  浏览器端零依赖、零网络请求；
- `.png` —— README 用（Gitee 的 Markdown 可能不渲染 SVG）。

生成脚本 `scripts/generate-app-qr.mjs`（`pnpm qr:app`），并用**独立解码器**交叉验证
（编码 qrcode、解码 jsqr）：自己编自己解不算验证，换一条链路才算。
新增 `tests/app-qr.spec.ts` 解**提交进仓库的资产本身**，防止手改或漂移。

## 2026-10-09 · v2.0.4 改名 dsh-remote-bridge + 宿主注入容错（补记）

> 这条是**补记**：2.0.4 当时直接发了 Release，没进开发日志。
> 结果 CHANGELOG 从 2.0.0 直接跳到 2.1.0，读的人会以为中间没有版本 —— 而 2.0.4 是
> 改名那一版，对下游影响最大的恰恰是它。

### 改了什么

- **改名**：`dsh-workspace` → `dsh-remote-bridge`。旧名字比内容窄 —— 插件实际承担的是
  「把 DSH 内核的私有 remote 协议翻译成版本化 REST，供手机端远程访问这台机器」
  外加一个设置中心，而「workspace」只是其中一页。
  改名只动「安装时叫什么、bundle 叫什么」，**四处对外契约刻意不变**：
  REST 前缀 `/dsh-workspace-api`（已发布 App 写死了）、独立页 `/dsh-workspace`、
  浏览器存储键 `dsh-workspace-device-token`、状态目录 `dshHomePath('dsh-workspace')`。
  改名不该顺带把已装机器上的授权根和回收站清空。
- **宿主注入容错**：某些 DSH 构建不提供 `ctx.attachments` / `ctx.fileUploads`。
  原先插件在回调里直接读这两个注入属性，缺失时抛
  `cannot get property "..." without inject`，**整个插件激活失败**（2.0.1 就是这么坏的）。
  改为用 `optionalService()` 容错解析并闭包捕获：插件照常激活，
  只有真正用到该能力的接口返回 `ATTACHMENT_STORE_UNAVAILABLE` / `FILE_UPLOADS_UNAVAILABLE`。
- **桌面端收敛为纯设置面板**：入口图标由文件夹换成齿轮，只渲染五行设置；
  目录树、编辑器与文件操作移出桌面面板，保留在独立页 `/dsh-workspace`；
  会话视图中的「文件」标签页不再注册。

### 为什么值得补记

2.0.1 的教训是「一个缺失的服务能让整个插件起不来」，2.0.4 把这条修掉并写成容错边界；
而改名是一次不可逆的对外变更。两件事都该在日志里留下痕迹。

## 2026-10-09 · v2.0.0 下游适配版发布（`REL-005`）

### 为什么发 major

不是代码风格洁癖，是**宿主契约变了**：`apiProxy` 在 DSH 0.2.x 已不存在，host bridge 整体迁到
host services。插件的入口签名与生命周期钩子跟着换，这一类改动对下游集成方就是破坏性的，
哪怕四个新端点本身都是向后兼容的新增。压成 v1.0.1 会让半年后有人对着旧文档调试新内核，
那才是真正的破坏。

### 这一版带了什么

| 端点 | 任务 | 解决的用户原话 |
| --- | --- | --- |
| `GET /api/v1/settings/plugins` | `PLUGIN-001` | 「无法查看已装插件情况」 |
| `POST /manage/config/text` + WebUI 按钮 | `CFG-001` | 「电脑在哪里生成？」（配对码本来就在远程访问页） |
| `GET /api/v1/roots/resolve` | `FS-003` | 「会话中的文件无法查看」 |
| `GET /api/v1/attachments/:id` | 附件读取 | 会话里发的图片/文件在客户端不可见 |

### 版本号的四处战场

改版本号时踩了一个坑，值得记下来：`package.json` 只是**四个**版本源之一。
`docs/api/openapi.yaml`（含 `pluginVersion` 的 `const` 约束）、`docs/api/asyncapi.yaml`、
`kotlin-sdk/build.gradle.kts` 各有一份，而运行时真正对外报版本的是
`src/shared/version.ts` 里的 `PLUGIN_VERSION`——它才是 `healthz` 与客户端设置页显示的那个值。

只改 `package.json` 而漏掉 `src/shared/version.ts` 的结果是：
`pnpm docs:check` 全绿（它只校对文档与 package.json 的版本），
只有 `tests/http-api.spec.ts` 的 `healthz` 断言会红。一条测试抓住一个真实的漏项。

`docs/api/openapi.yaml` 里那个 `const: 2.0.0` 也要一起改，否则规范会把响应钉死在旧版本上。

### 验证

`pnpm check` 全绿：`tsc --noEmit`、**17 个测试文件 / 101 用例**、`docs:check`（9 份项目文档、
37 项任务、6 份 ADR 与 API/SDK 版本一致性）、三份 bundle 构建。
产物 `artifacts/dsh-workspace-2.0.0.tgz`，2,676,271 字节，
SHA-256 `6657DD9C24BB644FBD7245499E51533D51D5D6E83EB676D9708EDC9ED12A6C74`。

### 发布形态

`feat/plugin-inventory` 合并进 `main`，在 `main` 上打 `v2.0.0`，tag 推 GitHub + Gitee，
GitHub Release 附 tarball 与 `SHA256SUMS.txt`。上游 `Hakunm/dsh-workspace` 与 AtomGit 远端不动。

---

## 2026-10-08 · 配置文本的 WebUI 入口（`CFG-001`，下游分支）

### 为什么：一句被用户戳穿的话

README 把「配置导入」写成主路径：

> 电脑上生成一行文本 → 发给自己（微信 / 邮件 / 私密笔记）→ 到了外面粘贴进 App

用户追问：**「电脑 在哪里生成？」**

**这一问是对的。** 当时的生成端只有一个命令行脚本（在另一个仓库里）：
用户得装 Node、开终端、`cd` 到仓库、记命令。对一个「人已出门、电脑在家」的场景，
这等于「请先编译源码」，不是入口。而配对码本来就在 WebUI 的「远程访问」页一键生成 ——
配置文本理应出现在同一处。

### 干了什么

- 新增 `src/host/config-text.ts`：线格式编码 + 本机地址探测。
  - `detectEndpoints()` 枚举非回环 IPv4，**排除 `169.254.*`**（只在没有 DHCP 时出现，
    给用户只会换来「为什么这个地址连不上」的困惑）。
  - `classifyHost()` 与 Kotlin `EndpointKind.infer` 的规则一致（含 `100.64.0.0/10` 归虚拟网，
    因为 Tailscale 与 BeyondTunnel 都在用这个 CGNAT 网段）。
  - `encodeConfigText()` 用**对象字面量固定键顺序**，不依赖 `JSON.stringify` 的字典序。
- `src/host/router.ts` 新增 `POST /manage/config/text`（回环管理面）：
  内部走既有的 `createPairing` → `exchangePairing`，默认授予 5 项**非破坏性**权限
  （刻意不含 `files.delete` 与 `settings.write` —— 那是用户显式要求才给的东西）。
- WebUI「远程访问」页在「生成配对码」旁加「生成配置文本」（见 `CFG-001` 的客户端部分）。

### 一个刻意的字段省略

响应**不返回 `pairing.expiresAt`**。它是**配对码**的十分钟有效期，而设备令牌本身
**不过期**（`devices` 表没有过期列）。回传它会被读成「这段文本十分钟后就失效」，
诱发没必要的重复生成。同理，响应也**不单独回传 token** —— 它已在 `text` 内，
多一份只会让它出现在日志、浏览器历史与开发者工具里；有测试断言响应字段集合防止后人加回。

### 三处实现必须逐字节一致

同一套线格式现在有三处实现：Kotlin 编解码（`ConnectionShare.kt`）、命令行脚本
（`dsh-companion/tools/emit-config.mjs`）、本模块。任何一处在键顺序或「空值不写键」上跑偏，
都会产出**字节不同但都能被解码**的文本 —— 三处单测各自都绿，跨端却不再兼容。

因此 `tests/config-text.spec.ts` 里钉了一条 **golden 逐字节断言**，输入取自脚本的真实
stdout（而该脚本的输出已被 Kotlin 端 `ConnectionShareInteropTest` 断言与 `ConnectionShare.encode()`
相同）。一条断言同时钉住三处实现。

### 测了什么

| 测试文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `tests/config-text.spec.ts` | 9 | **golden 逐字节**、空值不写键、键顺序稳定、`/api/v1` 剥离、无地址拒绝生成、各网段分类（含 `100.128`/`100.63` 两个边界外必须归 WAN）、探测结果不含回环与 link-local |
| `tests/plugin-inventory-api.spec.ts` | 11 | 真起 HTTP server：配置文本可解码且**响应不含 token**、生成的设备确实入库、未给地址时自动探测、**非回环 origin 不可触发** |

全量：`17` 个测试文件 / `94` 用例通过；`tsc --noEmit` 通过。

---

## 2026-10-08 · 绝对路径解析端点（`FS-003`，下游分支）

### 基于什么

- 上游 `Hakunm/dsh-workspace` v1.0.0，接在 `PLUGIN-001` 之后。
- 触发自真实使用反馈：**「会话中的文件无法查看」**。

### 为什么：一次被实测推翻的判断

我最初判断这一条**不需要改服务端**，理由是「客户端可以把绝对路径与授权根做最长前缀匹配」。
**这个判断是错的**，实测三条事实推翻了它：

| 事实 | 实测结果 |
| --- | --- |
| `/api/v1/roots` 是否返回根的绝对路径 | **不返回**，只有 `{ id, label, createdAt }`（既有安全设计） |
| 会话的 `cwd` 字段是否可用 | **71/71 全为空字符串** |
| 绝对路径能否直传 `roots/:id/content` | **400**（`PATH_INVALID`，接口只接受相对路径；`../` 逃逸同样 400） |

于是客户端的处境是：手里有「一个绝对路径」和「一个 rootId」，**中间那一环它永远拿不到**。
必须由服务端做这一次转换。

### 干了什么

新增 `GET /api/v1/roots/resolve?path=<绝对路径>`（要求 `files.read`）：

```json
{ "rootId": "...", "path": "dsh-companion/README.md", "kind": "file",
  "size": 1234, "modifiedAt": 1791498310753, "contentType": "text/markdown" }
```

- **仍然不返回根的绝对路径** —— 原有安全边界没有被削弱，这正是把转换放在服务端做的原因。
- 多个根相互嵌套时取**最长**匹配，否则外层根会把内层根下的文件解析成更长的相对路径，
  绕过内层更严格的授权语义。
- 相对路径一律 `400 PATH_NOT_ABSOLUTE`：`path.resolve` 会按服务端 cwd 解析，语义不确定，
  拒绝比猜更安全。
- 不在任何授权根内 → `404 PATH_OUTSIDE_ROOTS`。
- **目录不算错误**：会话里提到的路径可能是目录，返回 `kind: "directory"` 比抛 400 更合理。

新增 `src/host/root-resolver.ts`，分为两层：

1. `matchAuthorizedRoot()` —— **纯字符串**粗筛（找出候选根），因此可脱离文件系统单测；
2. `inspectResolvedPath()` —— 真正的安全校验，委托给既有的 `resolveAuthorizedPath`
   （它逐段 `lstat` 并拒绝路径中的符号链接）。

**为什么必须分两层**：字符串前缀相等不代表真实落在根内 —— 根内可能存在指向外部的符号链接。
复用 `resolveAuthorizedPath` 而不是自己写一遍，是为了不重复实现（也就不会重复实现错）。
另外 `ContentDescriptor` 里带 `absolutePath`，本端点刻意**不返回**该字段。

### 测了什么

| 测试文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `tests/root-resolver.spec.ts` | 13 | 单根内文件、根本身、嵌套根取最长、**同前缀兄弟目录必须拒绝**（`/srv/database` vs 根 `/srv/data`）、越界、空根集合、文件/目录/根本身的描述、不存在、**符号链接逃逸被拒**、`../` 逃逸被拒、响应不含绝对路径 |
| `tests/plugin-inventory-api.spec.ts` | 8 | 真起 HTTP server：resolve 成功且**响应不含根路径**、越界 404、相对路径 400、无 `files.read` 403，外加 `PLUGIN-001` 的四条 |

全量：`16` 个测试文件 / `82` 用例通过；`tsc --noEmit` 通过。

### 教训

「客户端能不能自己做到」这类判断，必须**对着真实响应验证**，不能靠推理。
我这次先给出结论、后来被自己的实测推翻，代价是多写了一个端点；
但如果照原判断交付，用户拿到的是一个**永远点不开文件**的功能。

---

## 2026-10-08 · 插件清单端点（`PLUGIN-001`，下游分支）

### 基于什么

- 上游 `Hakunm/dsh-workspace` v1.0.0，同分支内接在 DSH 0.2.x 兼容适配之后。
- 触发自真实使用反馈：**「功能单调点，无法查看装的插件情况」**。

### 为什么

用户人在外面用手机时，想知道这台机器装了哪些插件、有没有出问题的，**必须回到电脑前的 WebUI**。
核实过插件的对外 API 面：`/api/v1` 当时共 10 个端点
（`healthz` / `pairings/exchange` / `devices/self` / `roots` / `trash` / `chat/sessions` /
`chat/workspaces` / `chat/agent-presets` / `settings/models` / `settings/providers`），
外加 WS `events` —— **没有任何一个与插件相关**；loopback 管理面 `/manage/status` 也只回
`remote` / `roots` / `devices`。所以这个信息在远程侧完全不可见。

### 数据源与依据

DSH 把每个 profile 的插件状态放在同一个 `package.json` 的两个字段里，缺一不可：

| 字段 | 含义 |
|---|---|
| `dependencies` | **装了哪些包**（含版本声明，如 `^0.4.5`） |
| `dsh.profile.bundles` | **实际加载了哪些包** |

两者之差是有意义的信息：
- 在 `dependencies` 但不在 `bundles` → **装了但没启用**；
- 在 `bundles` 但找不到 → **声明加载却缺失**，通常意味着启动有问题。

另外 `node_modules/<name>/package.json` 的 `version` 才是**实际装上的版本** ——
只看 `dependencies` 的 `^0.4.5` 回答不了「我现在跑的是哪个版本」。

profile 名取自 `DSH_PROFILE` 环境变量 → `--profile=<name>` → `--profile <name>`（实测 DSH 以
`dsh --profile web --port …` 启动）；`DSH_HOME` 缺省为 `~/.dsh`。都拿不到时**不猜**，
返回 `PROFILE_UNKNOWN` 让界面如实说明。

### 干了什么

- 新增 `src/host/plugin-inventory.ts`：纯逻辑，不做 IO 之外的副作用，`resolveProfileName` /
  `resolveDshHome` / `readPluginInventory` / `resolveState` 均可单测，支持注入 env 与 argv。
- `src/host/router.ts` 新增 `GET /api/v1/settings/plugins`，要求 scope `settings.read`
  （与 `settings/models` 一致）。读取失败不抛 500，而是返回 `available:false` + `reason` ——
  一个只读的信息端点不该因为文件缺失就让整个请求失败。
- 返回字段被**限制**为「包名 + 版本 + 状态」，不回传任何文件内容；另有测试断言字段集合，
  防止将来有人顺手把整个 manifest 塞进去。

### 一处真实数据才能暴露的设计缺陷（重要）

首版把「在 `bundles` 里但 `node_modules` 找不到」一律判为 `declared-missing`。
**单元测试全绿**（mock 数据里没有官方包），但在真实机器上一次性产生了 **5 条假警报**：

```
[declared-missing] @deepseek-ai/dsh-base
[declared-missing] @deepseek-ai/dsh-web-app
[declared-missing] @deepseek-ai/dsh-experimental-*
```

原因是**官方内核包随 DSH 主包安装，不会出现在 profile 的 `node_modules` 下**，这是正常状态。
修正为新增状态 `runtime-provided`（`official && loaded && !installed`），并在 `problemCount`
中排除它。修正后真实机器上「需注意」从 7 条降到 **2 条**，且这两条是真实洞察：

```
[installed-not-loaded] dsh-hyperframes  声明=^0.4.2  实装=0.4.2
[installed-not-loaded] dsh-remotion     声明=^0.3.4  实装=0.3.4
```

**教训**：mock 数据只能证明逻辑自洽，证明不了判定规则符合真实世界。这类「把正常状态误判为异常」
的缺陷，只有拿真实环境跑一遍才会暴露 —— 而假警报比没有信息更糟，它会让用户学会忽略警告。

### 测了什么

| 测试文件 | 用例 | 覆盖 |
|---|---|---|
| `tests/plugin-inventory.spec.ts` | 19 | profile 解析（含 `--profile --port` 不误判）、`DSH_HOME` 缺省、三种状态分类、scoped 包名展开、`runtime-provided` 判定、官方/非官方、排序稳定、profile 未知、manifest 缺失与格式损坏、字段集合不泄漏 |
| `tests/plugin-inventory-api.spec.ts` | 4 | 真起 HTTP server：有 `settings.read` → 200 且结构正确；无该 scope → 403；未认证 → 401；profile 不可解析 → 200 且带 `reason` |

全量：`15` 个测试文件 / `65` 用例通过；`tsc --noEmit` 通过；`tsdown` 构建通过。

### 安装

```sh
pnpm pack        # prepack 自动跑 typecheck + test + docs:check + build
```

产物需安装进 profile 并**重启 DSH** 才生效。

---

## 2026-10-08 · DSH 0.2.x 兼容适配（下游分支）

- **背景**：DSH 0.2.x 起用 `@deepseek-ai/dsh-api-gateway`（服务名 `typertGateway`）替换了
  `@deepseek-ai/dsh-host-apiproxy`（服务名 `apiProxy`，最后一版 `0.1.1-rc.2`）。0.2.x 上不再有任何
  服务提供 `apiProxy`，插件的 `inject` 无法满足，Cordis 让该行永久停在 `pending`，`apply()` 从不执行，
  HTTP 路由从未挂载——用户侧表现为「添加根目录返回 405」，而非任何显式报错。
- **做法**：新增 `src/host/dsh-0.2-bridge.ts`，在 0.2.x 宿主服务之上重建旧版 `apiProxy` 门面
  （25 个方法），插件的 `chat-adapter.ts` / `settings-adapter.ts`（约 1300 行）零改动。
  桥接层只用结构化类型，不 import 任何 `@deepseek-ai/*` 运行时模块。
- 桥接层同时承担三项非转发职责：事件中继（0.2.x 无进程级会话事件流，改为按运行中会话 `follow()` 后扇出）、
  审批桥（认领 Cordis 瀑布 `approval/request`，转成 `approval/requested`，答复后经 `next()` 放行，
  无人应答则委托下一个 answerer）、门面翻译（`SessionAddress` 判别联合、`AsyncIterable` 流、
  `{ rpcId, payload } → { result: { ok, value } }` 信封）。
- 适配过程中修复 **10 处契约缺口**，全部为「不抛错的静默失败」：`agent-presets` 缺 `trust`；
  会话模型缺 `current`/`routable`；history 恒为空（`page()` 的 `throughSeq` 必须取自 `follow()`
  开场帧，硬编码 `-1` 返回结构合法的空页）；冷会话命令发现失败（0.2.x 激活 Agent 的正路是
  `resolveAgent()`，`agents.get()` 只读）；实时流式输出缺失（新增 `SessionEventRelay`）；
  `api-session/status` 签名误读（参数是 `(sessionId, running)`，首参为裸 id 非对象）；
  事件名不符（应为 `host/session-status`）；`agent-preset/selected` 未转发；
  流式帧未产生（`follow()` 的 `assistantStream` 是 opt-in，不传宿主不产生任何增量帧）；
  内部会话混入列表并报 409（0.2.x `list()` 返回 subagent 拥有的会话，而 `resolveAgent()`
  按设计拒绝激活它们——过滤 `origin === 'subagent'` 并把命令发现改为可降级返回空列表）。
- 第 6、7、9 项属适配过程中自己引入或遗漏的问题，一并记入 `docs/project/DSH-0.2-COMPAT.md` 作为例证。
- **验证**：`pnpm test` 42 项通过（13 个文件）、`npx tsc --noEmit` 零错误；隔离 `DSH_HOME` 中安装真实
  tarball 后「添加根目录」由 405 变为 **201**，8/8 接口 200，文件读写与会话创建正常；真实设备令牌
  验证 8/8 接口 200 后**立即吊销探针设备**；端到端 WebSocket 实测（订阅事件流并真实发消息）
  从修复前的 `chat.message.delta` **0 帧**变为 **11 帧**、累积流式文本正确输出；70 个真实会话逐个
  探测命令发现，结果 正常 67 / 空列表 3 / **报错 0**，会话列表由 75 收敛到 70。
- 新增 `docs/project/DSH-0.2-COMPAT.md` 完整记录「基于什么、为什么、改了什么、测了什么、已知边界」。
- 未改动公开接口（`docs/api/openapi.yaml`、`asyncapi.yaml` 契约保持不变），未改动许可证（仍为 `AGPL-3.0-only`）。

## 2026-08-15 · v1.0.0

- 完成 `DOC-003` 与 `REL-004`：按发布要求删除中英文 README 的截图环境说明，并继续以单一根提交同步公开分支和标签。
- 完成 `BRAND-002`：插件界面、API 文档、SDK 文档和用户 README 的产品简称统一为 `DSH`；中文安装标题改为“快速安装”，两张 DSH WebUI 实际截图同步重拍。
- 完成 `LICENSE-001`：项目自身许可证和 npm 元数据改为 `AGPL-3.0-only`；上游图标及其他第三方材料继续保留原始许可证，不混入项目主许可证。
- 完成 `REL-003`：v1.0.0 按最终名称、许可证、截图和文档重新打包，公开分支与标签以单一根提交发布，避免暴露开发阶段的提交轨迹。
- GitHub hosted 矩阵发现 Windows / Node 22 在 listener 重绑定后可能复用已关闭的 keep-alive 连接；所有会触发重绑定的 `202` 管理响应现显式返回 `Connection: close`，客户端会在新 listener 上建立新连接，并补充响应头合约测试。
- 修复后的 GitHub Actions `31839360841` 全部通过，覆盖 Windows、Ubuntu、macOS 的 Node 22.19.0/24、浏览器、Kotlin SDK 和三平台 Profile 安装。
- 后续 Windows hosted runner 复现出负载相关的 5 秒测试超时，并发现失败重绑定会短暂关闭仍可用的旧 listener；不同端口现先绑定候选 listener、成功后再切换，端口冲突不会中断现有服务，跨平台集成测试预算同步调整为 15 秒。
- 完成 `CHAT-005`：公开 BFF 新增 DSH 工作区重命名/移除及会话重命名/分叉/归档，所有操作重新执行 scope、session 和 root 授权；归档会话从默认列表隐藏但保留日志。
- 正式项目名统一为 `dsh-workspace`，包、bundle、Cordis row、状态目录、CI、OpenAPI、AsyncAPI 和 Kotlin SDK 版本统一为 `1.0.0`，WebUI 设置页和健康检查显示运行版本。
- 重写中英双语用户 README，补齐安装、远程访问、HTTP 风险、权限、安全语义、完整公开接口和排错说明；新增 ADR-0006 固定插件/App 拆分与版本策略。
- Windows Node 24 下 `pnpm check`、24 项 Vitest、Kotlin SDK JDK 17 编译和真实 tarball profile 安装冒烟通过。正式包 SHA-256 为 `739B0C9FDA032B0E15C323A4A1B36FDE15398BE2ECB2234A00B9CE171F6CC40F`。
- 完成 `DOC-002`：安装 Humanizer-zh，参考 GitHub `dsh-plugin` 主题中高关注项目的首屏、截图、安装和双语组织方式，在保留用户手动删改的前提下重写中文 README，并拆出完整 `README.en.md`。
- 通过隔离 DSH WebUI profile 生成文件编辑器与远程访问两张真实截图；只使用 `C:\DshWorkspaceDemo` 示例根，未展示设备令牌、配对码、外部服务器地址或个人文件。
- 创建 `Hakunm/dsh-workspace` 公开仓库并推送 `main`，设置 `dsh-plugin`、`deepseek-harness`、`dsh`、`file-manager`、`remote-api`、`vibe-coding` topics。重新打包后的 tarball 为 2,622,852 字节，SHA-256 `1F7B8C38D5625880A893B08391607185D329ED2E5EC05CA9B0C9600963AA56E7`。
- 发布 GitHub `v1.0.0` Release，上传正式 tarball 与 `SHA256SUMS.txt`；README 的主安装命令固定到该 Release 资产，不依赖尚未发布的 npm 包。

## 2026-08-15

- 完成 `CHAT-004`：插件注入 DSH `agents/commands` host service，新增受 session/root 与 `chat.read/chat.write` 约束的命令列举/执行 BFF、OpenAPI、Kotlin SDK 和合约测试；命令直接进入 host registry且审计不保存参数。会话 `todos/permissions` projection 保持在历史响应中供 App 使用。
- 完成 `UI-004`：远程访问页在没有授权根时明确提示必须先添加根目录，启用按钮继续保持禁用；插件标题区和包元数据展示作者 `Github@Hakunm`，中英文同步。
- 当前 tarball 已更新到 Oracle root `web` profile并重启 DSH；`3080/3090` 和健康检查恢复，真实命令列表与四项 Host 注入验证通过，既有授权根、设备和监听设置保持不变。
- 用户明确要求重启后，将已校验的审批 tarball 安装到 Oracle root `web` profile，终止旧 DSH 进程并以相同 root/npx 环境后台启动；`3080/3090`、健康检查、审批 OpenAPI 和 Host bundle 哈希全部验证通过。旧待审批运行随重启终止，后续真实验收使用新会话。

## 2026-08-14

- 完成 `APPROVAL-001`：Host 缓存 DSH mux 待审批请求，公开按 session/root 授权的脱敏查询与“允许一次/拒绝”接口，私有 RPC ID 不出服务端；新增 `chat.approval.requested/resolved`、OpenAPI、AsyncAPI、Kotlin SDK、REST/脱敏/重复决定测试和最小审计。
- 审批发布包已上传至 Oracle `/tmp` 但没有安装或重启；当前真实 Skill 会话仍停在原审批点，避免为部署新功能而破坏用户尚未决定的运行。
- 完成 `CHAT-003`：将 DSH token 级 `assistant/chunk` 规范化为公开 `chat.message.delta`，完成消息/运行状态/Agent 选择使用稳定事件；新增仅空白会话可用的 Agent Preset 切换端点，已开始会话返回明确锁定错误，并同步 OpenAPI、AsyncAPI、Kotlin SDK 与合约测试。
- WebSocket 广播改为单一有序队列，修复并发异步授权查询可能重排 token 的问题；会话到根的固定映射只作定位缓存，每个事件仍重新检查设备撤销、scope 和 root grant。ARM64 Oracle 真实探针验证 24 个增量严格有序、拼接正文与持久消息一致。
- 扩展 `CHAT-002`：新增受 `chat.write` 与 root grant 约束的 `POST /chat/workspaces`，允许 Android 从授权目录登记新的 DSH WebUI 工作区后直接创建会话；同步 OpenAPI、Kotlin SDK 和合约测试。
- 扩展 `MODEL-001`：供应商读取合并 DSH 模板基值与用户覆盖，并从实时模型目录补足继承模型；新增与 DSH WebUI 同规则的完全自定义供应商创建、协议 schema 发现、脱敏凭据写入及 Android 合约。
- 最终 tarball 已更新到 ARM64 Oracle 的 root `web` profile 并重载；真实 listener 验证工作区发现、37 个供应商、自定义协议能力和模型回填后撤销临时探针设备，未改动授权根与既有设备。

- 完成 `MODEL-001`：新增 `settings.read/settings.write`、供应商配置与凭据状态/写入、模型发现、会话模型和思考强度接口；同步 OpenAPI 3.1、Kotlin SDK、脱敏与选择合约测试。当前 tarball 已更新并重载至 ARM64 Oracle DSH，现有手机设备保留根授权并追加设置 scope。

- 将通过完整 prepack 校验的当前插件 tarball 更新到私有 ARM64 Oracle 测试服务器 root `web` profile；把易失的 `/tmp` 文件依赖迁移为 `/root/.dsh/packages/` 持久引用，并通过 bundle 哈希与 `--dump-config` 验证。未修改插件数据、授权根、设备或监听设置。
- 克隆 DSH `master@47f943859bef60e4160492346772ded9b24f765a`，确认 Profile bundle、`dsh.client` 和官方 slot 契约。
- 初始化独立插件仓库、发布清单、构建入口和持久化项目追踪文档。
- 接受外置插件、授权根、独立 HTTP listener 三项架构决策。
- 记录 npm 旧版 DSH peer 链不完整的问题；开发安装关闭 peer 自动补全，运行时代码保持宿主 service 注入。
- 完成授权根文件服务：懒加载列表、Range 读取、ETag 保存、新建/移动、跨卷校验、插件回收站和冲突恢复。
- 完成 SQLite 配对、256 位令牌摘要、设备 scope/root grant、撤销、审计、幂等与限流。
- 完成默认回环、显式远程启停与回滚的独立 listener，并发布版本化 REST/WebSocket BFF。
- 完成 DSH `apiProxy` 聊天 adapter、三个官方 WebUI slot、独立工作区 route、CodeMirror 6 和响应式管理面。
- 发布 OpenAPI 3.1、AsyncAPI 3.0 与带 Gradle Wrapper 的 Kotlin/OkHttp SDK；JDK 17 实际编译通过。
- 增加 null Origin、转发头、scope/root、错误脱敏、实时 WebSocket 授权和撤销安全回归。
- 增加三系统 CI profile 安装脚本与 Ubuntu DSH 运行探针；Windows 本地 tarball 安装、上游构建和完整启动通过。
- 将 DSH 自注册 Client bundle 发布为 `client.cjs`，消除 ESM 包中的格式歧义；生产依赖审计和 publint 均通过。
- 在真实 DSH WebUI 完成 Chromium 交互验证：通过侧栏 `Files` 打开管理 overlay、登记插件源码根，并从 DSH 同源 route 展示完整文件工作区。
- 完成 `UI-002`：新增默认中文的中英双语词典、全局语言按钮、浏览器偏好持久化、状态/错误本地化及动态 DSH slot 标签；桌面、移动和真实 DSH WebUI 均完成双向切换验证。
- 完成 `UI-003`：侧栏“文件”改为在 DSH 根页面直接打开完整工作区 overlay；设置往返保留当前文件和编辑状态，独立 `/dsh-workspace` route 降级为备用入口，并通过真实 DSH 桌面/移动视口验证。
- 完成 `NET-002`：远程访问设置可持久化自定义数值 IPv4/IPv6 与端口，禁用状态下安全重绑定，失败自动恢复旧 listener；DSH 宿主内完成 `3090` 到 `3190` 再恢复的实际验证，并为占用、不可用及权限拒绝提供中英文错误提示。
- 启动 DeepSeek Harness Android App：锁定独立工程、`io.github.hakunm.deepseekharness`、Compose/Material 3、中英双语、上游黑色鲸鱼图标、Android Keystore 令牌保护和仓库外正式签名；建立 `PARITY-001`，明确当前 BFF 与 DSH WebUI 全功能之间的差距。
- Android 基础客户端实现配对/恢复、scope 感知、WebSocket 重连、聊天与完整文件操作，并通过 HTTP 合约单测、lint、R8 Release 和独立签名校验，随后进入真实 DSH/Android 验收。
- 对运行中的真实插件 listener 完成临时设备与根的配对、scope、ETag 文件、回收站恢复和会话过滤回归，测试授权已撤销。
- Android 文件传输改为 Okio 流式 I/O，并补充目录分页与 Compose 默认中文连接首屏测试 APK。
- Android 15 发布版通过真实插件 listener 完成健康检查、一次性配对、设备/scope/根加载、重启恢复及会话/文件/设置导航；Compose 仪器测试在清理登录前置状态后通过。
- 真机发现并修复 OkHttp WebSocket 握手 URL 被提前改为 `ws://` 的回归，增加合约测试；测试临时设备和授权根已撤销。
- 完成 `CHAT-002`：新增受 `chat.read` 与 root grant 约束的 DSH 工作区发现和 Agent Preset 列表，创建会话优先接收 `workspaceId`；OpenAPI、Kotlin SDK、合约测试与真实 listener 同步通过，外部响应不暴露绝对工作区路径或 preset 损坏详情。
