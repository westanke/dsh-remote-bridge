# 历史与版本沿革

本文记录从对外 README 迁出的历史、改名史、旧版本说明与实现细节。当前行为、安装门槛与协议面请以 [根 README](../../README.md) 与 [API.md](API.md) 为准。

## 改名史（2.0.4）

插件由 `dsh-workspace` 改名为 `dsh-remote-bridge`。改名理由：旧名字比内容窄 —— 插件实际承担的是「把 DSH 内核的私有 remote 协议翻译成版本化 REST / 帧，供手机端远程访问这台机器」再加一个设置中心，而「workspace」只是其中一页。**3.x 起不再保留旧名**，这是不考虑向前兼容的有意变更。

改名只动「安装时叫什么、bundle 叫什么」，以下对外契约刻意保持不变：

| 保持不变 | 位置 | 为什么不能改 |
| --- | --- | --- |
| REST 前缀 `/dsh-remote-bridge-api` | `src/host/server.ts` | 3.x 起由旧名 `/dsh-workspace-api` 改来，配对客户端须同步升级 |
| 状态目录（`dataDir`，默认 `dsh-remote-bridge`） | DSH profile 配置 | 3.x 起由旧名 `dsh-workspace` 改来，旧目录数据不自动迁移 |

2.2.0 起不再列入契约的两项：

- **独立页路径 `/dsh-workspace`**：该页面（文件树 + CodeMirror 编辑器）已删除，路径随之下线。它与 REST 前缀 `/dsh-remote-bridge-api` 是两回事 —— **前缀仍在，是 App 的对外契约；页面没了，不再承诺任何东西**。
- **浏览器存储键 `dsh-workspace-device-token`**：只被那个已删的页面读写过，全仓库（含 App）已无任何读写方；键名本身不回收。

3.x 起 REST 前缀与状态目录都按新名 `dsh-remote-bridge` 重做，不再识别旧名 `dsh-workspace`；升级前请备份旧状态目录。管理头由 `x-dsh-workspace-admin` 改为 `x-dsh-remote-bridge-admin`。

## 独立页删除（2.2.0）

2.2.0 删除了独立页 `/dsh-workspace`，包括整个文件树、上传下载入口和 CodeMirror 6 编辑器（`src/standalone/`、`assets/workspace.html`、`src/client/editor.tsx`、`WorkspaceApp`/`DirectoryNode`/`CommandDialog`/`AdminOverlay`，连同 8 个 `@codemirror/*` 与 `@lezer/highlight` 依赖）。原因是手机 App 的文件页已经原生覆盖同一套能力，桌面端这个页面没人用，却让发布包从 **0.25 MB 撑到 1.72 MB**。

桌面端设置面板改为内联渲染在 DSH 设置页里的「📱 手机设置」（主列表三张折叠卡片 + 高级设置组），会话视图里的「文件」标签页在 2.0.4 已移除，侧栏齿轮按钮也已删除 —— 桌面端不再有文件管理界面。

## DSH 0.2.x 兼容结论（历史）

本分支在上游 `v1.0.0` 的基础上增加过对 DSH `0.2.0-rc.2` 的兼容层：0.2.x 用 `dsh-api-gateway` 替换了提供 `apiProxy` 服务的 `dsh-host-apiproxy`，导致上游版本在 0.2.x 上无法启动（表现为「添加根目录返回 405」）。完整说明见 [DSH 0.2.x 兼容性适配说明](./DSH-0.2-COMPAT.md)。

**对 DSH 0.2.1-rc.2 的适配结论**（2026-10-20 复核）：本插件**刻意不 import 任何 `@deepseek-ai/*` 包**，全部宿主服务经结构类型 + Host 注入消费。逐一到 `0.2.1-rc.2` 实装包核对：`cordis.patch.yml` 的 `inject` 服务名全部仍存在且签名未变，`engines.dsh` 不满足时内核只把该 entry 置 `disabled` 并打 stderr，**宿主进程不退出**。

**两版的功能差异**：`inject` 里只放两个版本都存在的服务 —— cordis 的 inject 是**硬依赖**，任何一个服务缺失就整个插件不激活。因此 0.2.1 才提供的服务（后台任务 `jobController`、权限档位目录 `permissionPresets`、文件上传 `fileUploads`、附件存储 `attachments`）改为运行时经 `ctx.reflect.get(name, false)` 读取：0.2.1-rc.2 上这些功能全部可用，0.2.0-rc.2 上自动降级。用 `/ws/mobile` 的 `host-diagnostics` 帧可查这台机器上哪些可选能力可用。

**某些 DSH 构建缺少附件存储服务**（2.0.3 起容错）：`ctx.attachments` / `ctx.fileUploads` 是惰性解析的，读取没有任何组件提供的服务会抛错；服务缺席时插件照常激活，只有真正用到该能力的接口返回可读错误：

- `ATTACHMENT_STORE_UNAVAILABLE`：拿不到 `ctx.attachments`，历史图片的字节无法读取。
- `FILE_UPLOADS_UNAVAILABLE`：拿不到 `ctx.fileUploads`，无法发送附件。

用户可见的后果：**如果这台机器的 DSH 不提供附件存储服务，会话历史里的图片会读不出来，但插件其余功能全部正常**；客户端会显示具体原因。

## 版本沿革（摘要）

更细的逐版本变更见 [CHANGELOG-DEV.md](CHANGELOG-DEV.md)，本表只留读者可能关心的转折点：

| 版本 | 变化 |
| --- | --- |
| 2.0.0 | DSH 0.2.x 下游适配版；新增插件清单、配置文本、绝对路径解析、附件读取 |
| 2.0.4 | 由 `dsh-workspace` 改名为 `dsh-remote-bridge`；会话内「文件」标签页移除 |
| 2.2.0 | 删除独立页 `/dsh-workspace`（文件树 + 编辑器），设置面板内联到 DSH 设置页 |
| 2.16.0 | 短码从单地址变为有序候选列表（隧道在前 + LAN / 虚拟网） |
| 2.17.0 | 删除 `DSH1:` 长文本编码，短码改为 `地址列表#10位配对码`；新增 `/remote` 命令与 `open_remote_access` 工具 |
| 2.23.0 | 识图路径固定为 `.dsh-images`，不再提供设置项 |
| 2.25.0 | iroh ticket 随会合文件一起下发 |
| 2.27.0 | 会合仓库新增 `hosts/<hash>.json`，支持同账号多台桥 |
| 2.28.0 | 客户端申报 `X-DSH-Client` 与语言联动（按 `Accept-Language` / `locale`） |
| 3.0.0 | 配对即全权限（取消 scope 与逐设备根授权）；删除 52 条 REST；REST 只留永久例外 |
| 4.5.x | 0.4.0-rc.1 适配（环境三帧）；`GET /roots`、`/roots/resolve`、`/debug/host-services`、`/trash`、`/settings/plugins` 改走帧 |
| 4.5.2 | 本版：0.4.0-rc.1 适配收尾、client-brief 迁 `systemPrompt.context`、REST 再退役 |

2.x 时代 README 曾保留的「请务必使用 ≥ `v2.0.4` 版本」版本警告与 DSH `0.2.x` 兼容性长节，已随基线抬升删除，结论并入本文与 [DSH-0.2-COMPAT.md](./DSH-0.2-COMPAT.md)。

## 细节补充（从 README 迁出）

### 语言联动与客户端申报

桥自己生成的字（配对码提示、设备与隧道状态、host 命令回执、图片交接消息）跟随请求语言：REST 看 `Accept-Language`（`zh*` → 中文，其余 → English，响应带 `locale` 回执）；WebSocket 看 `message` 帧里的 `locale`（握手没有请求头；不带按中文兜底）；图片交接消息按实际送图通道决定。

**客户端申报（`X-DSH-Client`）**：客户端在握手与每次 REST 请求上带一个短 JSON（版本、平台、系统、屏幕 dp、语言、主题、字号）。桥做白名单与长度校验后，按会话记录画像与语言，经内核 `systemPrompt.context`（name `dsh-remote-bridge:client-brief`，order `getContextOrder('PLUGIN_CLIS')`，缺省 230，`interpolate:false`）注入 runtime-context；内核 `RuntimeContextProjection` 按快照 diff 只在变化时重注，电脑端 UI 默认折叠显示「上下文」行。用户与助手的 `content` 原样，不再拼接简报。

历史形态（2.28.0 至 4.5.1）：曾把一行 `[client-brief]` 拼进用户消息首行，仅在驱动客户端变化时注一次；4.5.2 起改为上述 runtime-context 形态。取舍不变：**只申报不鉴权**、字段缺失就省略、组装失败静默降级、不每轮重写；设置里可关闭。

### 设备名与型号

配对那一刻桥并不知道将来是谁来用这个令牌，新设备先得到一个**平台无关**的占位名（`Mobile device`）。设备第一次连上来时，桥从请求里识别平台与型号，把名字自动换成「平台 · 型号」（如 `HarmonyOS · <型号>`）。平台判定优先看客户端上报的 `X-Dsh-Device: <platform>/<model>` 头，没有就从 `User-Agent` 兜底。**型号只认客户端上报** —— 桥不会去猜。

「设备」页可改名；**你手动改过的名字不会被自动覆盖**，自动生成的名字在设备上报新身份时仍会更新。设备名只用于显示与排查，不参与任何授权判断。撤销设备会把它从数据库删除，令牌即时失效。

### 会合服务与多台桥

- 桥侧把本机可达地址（局域网 / 虚拟网 / IPv6 / 隧道）按 `all` 汇总，连同配对凭据（与 iroh ticket，若在跑）加密发布；地址变化时事件驱动补发。公网通道只上报你勾选开启的那几条。
- iroh 隧道：开关打开且拿到 ticket 时，`iroh: { ticket, relayMode, relayUrl? }` 随地址同一次下发。
- 手机侧登录同一 Gitee 账号后拉取、解密、按延迟逐条尝试，首次连接用仓库里的自动配对密钥完成配对；之后断线重连会先静默刷新一次地址。存储端只看到密文（房间密钥只在桥与手机之间）。
- 2.27.0 起每台桥除了 `devices/<hash>.json` 还写一份明文 `hosts/<hash>.json`；`state.json` 只代表「最近发布的一台」，留给未升级客户端兜底。dsh-Chat 1.0.57 起先列 `hosts/` 目录让用户选一台。两台机器都升级到 2.27.0 才会各自出现在目录里；只升级一台时另一台走 `state.json`，客户端自动去重。
- 凭据存在宿主系统凭据库（不是明文配置），退出登录会同时清掉本地凭据与已发布文件的读取权限。

### 二维码与截图

- README 里的二维码指向 Releases **列表页**，发新版不必换码；由 `scripts/generate-app-qr.mjs` 生成，测试会独立解码回读校验。
- `assets/screenshots/` 下的四张图由 `scripts/generate-screenshots.ts` 用与测试同一份来源（`ADMIN_TABS`、`WORKSPACE_CSS`、`APP_QR_CODES` 取自 `src/client/`）渲染；市场从 `screenshots.json` 自动取用。
- README 早前曾放两张摄于改名前的界面截图（标题还是「DSH 文件工作区」、远程访问标着 v1.0.0），与当前形态不符，已撤掉。

### 客户端与 dsh-Go 面板

- `dsh-companion`（Android，上游 `dsh-android-app` fork）**已停止维护更新**，仅作历史参考。
- `dsh-Chat` 为 Flutter 版（Android / iOS / HarmonyOS Flutter-OH 三端同源）；协议基线要求桥 ≥ 2.10.0（协议 v3，子协议 `dsh-mobile-v1`），3.0 起按全权限模型对接。
- dsh-Go 的「接入」面板（v2.15.0 起）是**只读**仪表盘：远程访问状态、监听端口、局域网地址、Cloudflare 隧道、已登记根数量与已配对设备清单，外加输入区状态条。唯一动作是「复制接入信息」—— dsh-Go 连接与本插件设备表没有映射，放写按钮会绕过管理面鉴权。

### `/remote` 命令范围说明（历史）

裸范围（`lan` / `wan` / `all`）只决定回哪几条地址，**不开隧道、也不启动 cloudflared**；要开隧道显式写 `/remote tunnel …`。`tun` 只作为 `tunnel` 后缀的取值范围存在，裸 `/remote tun` 会被拒绝；`iroh` 只读。IM 里 `@xmanrui/dsh-im` 的斜杠命令表封闭，改用自然语言触发 `open_tunnel_config` / `open_remote_access` 工具。
