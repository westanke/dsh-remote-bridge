# dsh-remote-bridge

<p align="center">
  <strong>人已经出门，电脑还锁着 —— 掏出手机，继续用这台机器。</strong><br>
  手机远程操控 DeepSeek Harness：看会话、继续聊、点审批、管文件，无需公网 IP。<br>
  装上这个插件和 <a href="https://github.com/westanke/dsh-Chat">dsh-Chat</a>，
  聊天、会话、文件全程留在你自己的电脑上。
</p>

<p align="center">
  <img src="assets/promo-16x9.png" alt="dsh-remote-bridge：手机设置面板（远程访问 / 公网服务 / 设备三张卡片 + 高级设置组）" width="100%">
</p>

<p align="center">
  <code>dsh plugin --profile web add dsh-remote-bridge</code>
</p>

<p align="center">
  <a href="https://github.com/westanke/dsh-Chat/releases"><img alt="Android / iOS / 鸿蒙" src="https://img.shields.io/badge/dsh--Chat-Android%20%7C%20iOS%20%7C%20HarmonyOS-087f8c?style=for-the-badge"></a>
  <a href="https://gitee.com/westanke/dsh-Chat/releases"><img alt="Gitee 下载" src="https://img.shields.io/badge/Gitee-%E5%9B%BD%E5%86%85%E4%B8%8B%E8%BD%BD-2da44e?style=for-the-badge"></a>
  <a href="./docs/landing.html"><img alt="落地页" src="https://img.shields.io/badge/%E4%BA%86%E8%A7%A3%E5%85%A8%E8%B2%AF-%E8%90%BD%E5%9C%B0%E9%A1%B5-1f2328?style=for-the-badge"></a>
</p>

<p align="center">
  <img src="assets/app-qr-chat-github.png" alt="扫码下载 dsh-Chat（GitHub Releases）" width="110">
  <img src="assets/app-qr-chat-gitee.png" alt="扫码下载 dsh-Chat（Gitee Releases）" width="110">
</p>

<p align="center">
  本仓是电脑端插件；手机端请装 <strong><a href="https://github.com/westanke/dsh-Chat">dsh-Chat</a></strong>（扫码或点上方徽章，GitHub / Gitee Releases 均指向最新版）。
</p>

<p align="center">
  <a href="./README.en.md">English</a> ·
  <img alt="Version" src="https://img.shields.io/badge/version-v4.5.2-087f8c">
  <img alt="DSH plugin" src="https://img.shields.io/badge/DeepSeek_Harness-plugin-1f2328">
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-586069">
  <img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-2da44e">
</p>

`dsh-remote-bridge` 是 DeepSeek Harness（DSH）的手机远程控制插件：在手机上看会话、接着聊、点审批、管文件，不用公网 IP，也不用在路由器上开端口 —— 同网段直连，出门走中继或 iroh / Cloudflare 隧道，数据始终留在你自己的电脑上。配 `dsh-Chat`（[GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat)，Android / iOS / 鸿蒙）使用；桌面端在 DSH 设置里的「📱 手机设置」面板管理配对、设备与隧道。

实现上，它把 DSH 内核的私有 remote 协议翻译成两个设备协议面：`/ws/mobile` 双向帧（首选，新能力只在这里落）与版本化 REST `/api/v1`（老协议，已冻结、只减不增、逐步下线）。

远程访问**默认关闭**，未启用时只监听回环地址 —— 装完不会自动把机器暴露到局域网。支持 Windows、macOS 和 Linux，安装包已包含编译产物。

## 快速安装

### 环境要求

- 已安装并能正常启动的 DeepSeek Harness WebUI
- DSH 内核 **`>=0.3.0-rc.1`**（`0.3.0-rc.1` 把模型目录从 `session` 命名空间搬到 `models`、从 `SessionController` 搬到 `modelController`，属破坏性变更；**内核仍低于 `0.3.0-rc.1` 的部署建议使用桥 `2.28.0`**。`0.4.0` 起的多目录工作区环境、会话内容搜索与历史分页变更已按内核能力适配，基线 `0.4.0-rc.1` 已适配）。`package.json` 的 `engines.dsh` 声明同一范围 —— 内核按 semver 裁决，不满足时该插件被**禁用**（宿主进程不退出），用户可按内核提示授予精确版本豁免。
- Node.js `^22.19.0` 或 `>=24.0.0`
- 默认端口 `3090` 可用，或准备一个其他端口

使用运行 DSH WebUI 的同一系统用户执行。**推荐用 npm 包名**（三种方式装的是同一份产物）：

```sh
# ① npm 包名（推荐：装的是预构建产物，不需要 pnpm 的构建授权）
dsh plugin --profile web add dsh-remote-bridge

# 国内镜像更快时，指定 registry
dsh plugin --profile web add dsh-remote-bridge --registry https://registry.npmmirror.com

# ② GitHub Release 的 tarball（把 <ver> 换成 Releases 页最新 tag，不写死版本）
dsh plugin --profile web add https://github.com/westanke/dsh-remote-bridge/releases/download/v<ver>/dsh-remote-bridge-v<ver>.tgz

# ③ Gitee Release 的 tarball（国内访问更快）
dsh plugin --profile web add https://gitee.com/westanke/dsh-remote-bridge/releases/download/v<ver>/dsh-remote-bridge-v<ver>.tgz

npx @deepseek-ai/dsh web
```

> `dsh plugin add` 底层就是 `pnpm add`，因此 `--registry` 等 pnpm 选项可直接使用。
> 本 README 由 GitHub 与 Gitee 共用同一份文件，凡是必须带主机名的地址（安装命令、Release 下载）都会把两站都列出来 —— 相对链接可以跟着站点走，但 `/releases/download/...` 没有相对形式。npm 包名与 GitHub 上的仓库同名，两站看到的都一样。

重启 DSH 后，打开设置就能看到「手机设置」。它是**纯设置**，不含文件树；桌面端不再有浏览或编辑文件的界面（独立页 `/dsh-workspace` 已在 2.2.0 删除，详见 [历史文档](./docs/project/HISTORY.md)），文件操作请走手机 App，或在会话里让 agent 用工具完成。

## 第一次使用

1. 打开 DSH 设置，进入「手机设置」；默认展开「远程访问」卡片。
2. 在「高级设置 → 根目录」确认 DSH 当前工作区已作为默认根登记（可按需添加更多目录）。
3. 进入「远程访问」，填写绑定 IP 和端口并保存。
4. 点击“启用并创建配对”，再将十分钟内有效的一次性配对码填入 App。
5. 配对即全权限：手机 App 可直接访问全部已登记根下的文件，无需逐设备勾选目录或权限。
6. 嫌地址会变、不想每次手抄时，在「公网服务」卡里开 **Gitee 会合服务**（见下节）；之后手机端「用 Gitee 账号自动获取地址」即可。

远程访问需要至少存在一个已登记根，且先保存绑定 IP 与端口。安装插件本身不会把服务暴露到局域网，未启用时只监听回环地址。

## 你能做什么

### 桌面端设置面板

入口在 DSH 设置里，标题为「手机设置」。设置区内联渲染，不另开弹窗；主列表三张折叠卡片（远程访问 / 公网服务 / 设备）平铺，可多张同时展开，根目录收在「高级设置」组里：

| 分区 | 用途 |
| --- | --- |
| 根目录（高级设置） | 添加、移除已登记根目录并设置显示名称；DSH 当前工作区自动登记为默认根（不可删除，但可正常访问） |
| 远程访问 | 设置绑定 IP / 端口，选地址范围（局域网 / 外网+虚拟网 / 隧道+IPv6 / 全部），启用远程访问并创建配对码；码下面直接列出这批地址 |
| 公网服务 | 自上而下：**Gitee 会合服务**、**Cloudflare Quick 隧道**、**iroh 隧道**；两条隧道各有一个「是否开启」勾选，勾上即启动；会合只上报已开启的通道 |
| 设备 | 查看已配对设备（名称 / 平台 / 型号 / 最近活跃）、改名与随时撤销；底部是 dsh-Chat 的 Gitee / GitHub 下载二维码 |

![手机设置 —— 默认展开的「根目录」卡片](assets/screenshots/panel-roots.png)

### 远程访问通道

- **局域网**：同网段直连；候选地址表按实际监听的地址族过滤，IPv6 URL 自动加方括号。
- **Cloudflare Quick 隧道**：一条命令开到公网，域名临时且会随重启变化。
- **iroh 隧道（实验性）**：桥和手机各自跑 iroh 端点，直接 QUIC 打洞，打不通再经中继；适合运营商 CGNAT、没有公网 IPv6 的场合。
- **Gitee 会合服务**：把当前可达地址与一次性配置加密写进你自己的 Gitee 私有仓库，手机端用同一账号读回，自动跟随地址变化；存储端只看到密文。账号下有多台桥时也能分别列出。
- **华为 DevBridge**：需要手机侧的华为 DevBridge 通道时可用，配置在面板里勾选。

### 手机端能做什么

`dsh-Chat` 覆盖：查看、新建、重命名、分叉、归档会话；读取消息、流式接收正文和思考、追加引导或取消运行；查看 TODO、斜杠命令、权限模式和待审批操作；选择 Agent、模型和思考强度；查看或修改模型供应商；管理已登记根下的文件与回收站；手机发送的图片交给桌面查看（图片交接）。

### 客户端

- **[dsh-Chat](https://github.com/westanke/dsh-Chat)（[Gitee](https://gitee.com/westanke/dsh-Chat)）** —— Flutter 版（Android / iOS / HarmonyOS Flutter-OH 三端同源，当前 v3.4.x）。协议基线要求桥 ≥ 2.10.0（协议 v3，子协议 `dsh-mobile-v1`），3.0 起按全权限模型对接。
- **[dsh-companion](https://github.com/westanke/dsh-companion)（[Gitee](https://gitee.com/westanke/dsh-companion)）** —— Android 客户端，**已停止维护更新**，仅作历史参考。
- **dsh-Go 的「接入」面板**（v2.15.0 起）—— 只读仪表盘：远程访问状态、端口、局域网地址、Cloudflare 隧道、已登记根数与设备清单；唯一动作是「复制接入信息」。写操作仍只在 WebUI 回环管理面。

下载页（二维码指向同一地址）：

- dsh-Chat：<https://github.com/westanke/dsh-Chat/releases> · <https://gitee.com/westanke/dsh-Chat/releases>
- dsh-companion：<https://github.com/westanke/dsh-companion/releases> · <https://gitee.com/westanke/dsh-companion/releases>（**已停止维护，仅存档**）

### `/remote` 一条命令

人已出门、电脑上的隧道没开时，装了 `@xmanrui/dsh-im` 或任何带命令栏的客户端，在聊天里发 `/remote` 即可（只能开，不能停、不读文件；IM 机器人必须是白名单模式且白名单里只有你自己）：

```
/remote [lan|wan|all]              # 开本机监听（没开就先开）+ 一次性配对码
/remote off                        # 关掉远程访问，回到只监听回环
/remote tunnel [lan|wan|tun|all]   # 开 Cloudflare 隧道 + 「地址#配对码」短码
/remote iroh                       # 只读：iroh 隧道开关 / 运行状态 / 中继 / ticket 首行
```

裸范围（`lan` / `wan` / `all`）只决定回哪几条地址，**不开隧道、也不启动 cloudflared**；要开隧道写 `/remote tunnel …`。回执是一行短码，左半候选列表、右半 10 位一次性配对码，粘进 App 的导入框即可。详见 [HISTORY.md 的 `/remote` 说明](./docs/project/HISTORY.md#remote-命令范围说明历史)。

## 远程访问与安全

默认远程地址为 `:::3090`（`::` 显式 `IPV6_V6ONLY=0`，IPv4 与 IPv6 一次监听；只有回环走 `127.0.0.1`），端口默认 3090，都可修改。历史配置里的 `0.0.0.0` 会在启动时迁移成 `::` —— **别把 `0.0.0.0` 当双栈**。

插件允许直接使用 HTTP，不强制配置证书。**HTTP 会明文传输设备令牌、聊天内容和文件内容**；在公网或不可信网络中，请使用 Caddy/Nginx 配置 HTTPS，或通过 VPN、Tailscale/WireGuard、SSH 隧道等可信通道连接。

无论是否使用 HTTPS，以下保护都会生效：

- 十分钟有效且只能使用一次的配对码；256 位设备令牌，服务器只保存摘要。
- 配对即全权限：3.0 起不再有设备级 scope / 逐设备根目录授权，撤销设备即时失效。
- 配对、认证和普通请求分别限流。
- 新增根目录对所有已配对设备立即可见。
- 供应商 `baseURL` 只能指向公网 http(s) 地址；把「已经存有凭据」的供应商换到新 host 还必须同时提供新的 API key（凭据边界，不只是 SSRF）。

只有来自回环地址的管理界面可以添加根目录、改名或撤销设备、生成配对码、修改监听设置和永久清理回收站。

自建模型服务（ollama / LM Studio）的私网地址默认拒绝，可在插件配置 `allowPrivateProviderHosts` 里显式放行（只接受精确 `host` 或 `host:port`，不支持 CIDR），理由见 [SECURITY.md](docs/project/SECURITY.md)。

## 文件边界

外部接口只接受 `rootId + relativePath`，不会接收服务器绝对路径。路径还会经过以下检查：

- wire path 统一使用 `/`。
- 拒绝绝对路径、盘符、UNC、反斜杠、空字节以及 `.`、`..` 路径段。
- 每次操作逐段检查 symlink、junction 和 reparse point，禁止借助链接逃出已登记根。
- 删除末端链接时只删除链接本身，不递归进入链接目标。
- 临时保存文件放在目标目录中，避免跨挂载点替换失败。

“移除 DSH 工作区”只删除 WebUI 中的登记，服务器目录、文件和会话日志不会被删除。“归档会话”只将会话从默认列表隐藏，日志仍会保留。

## 对外接口（两个协议面）

**第一协议面是 WebSocket 帧**（新能力只在这里落，REST 只减不增）：

```text
ws://HOST:PORT/ws/mobile
```

握手子协议 `dsh-mobile-v1`（首次配对再加 `dsh-pair.<code>`，之后 `dsh-auth.<token>` 或 `Authorization: Bearer`）；客户端发 `{type:…}`、服务端回 `{kind:…}`，连接即推 `hello` 携带能力位。帧清单与语义见 [API.md 的移动端网关](./docs/project/API.md#移动端网关-websocket-wsmobile)；`dshrb-v1` 另开通用内核调用面（`kernel-call`）。

**REST 是老协议**：已冻结、只减不增，3.0.0 已删除 52 个有帧替代或已弃用的端点，4.5.x 又删掉 `GET /roots`、`GET /roots/resolve`、`GET /debug/host-services`、`/trash` 与 `/settings/plugins`（分别改走 `roots-list`、`root-resolve`、`host-diagnostics`、`trash-list`/`trash-restore` 帧与插件帧 / `kernel-call`）。逐端点清单见 [API.md 的协议面状态](./docs/project/API.md#协议面状态与弃用表2026-11-20-起)。

REST 基址 `http://HOST:PORT/api/v1`，除健康检查和配对交换外请求需要 `Authorization: Bearer DEVICE_TOKEN`。当前只剩 7 条路径：

| 接口 | 用途 |
| --- | --- |
| `GET /healthz` | 查看服务状态、API 版本和插件版本 |
| `POST /pairings/exchange` | 使用一次性配对码换取设备令牌 |
| `POST /devices/auto-pair` | 会合点同账号自动配对（发生在 WS 握手前） |
| `GET/POST/PATCH/DELETE /roots/{rootId}/entries` | 列目录、新建、移动、重命名和移入回收站 |
| `GET/PUT /roots/{rootId}/content` | 读取、Range 下载、上传和带 ETag 保存 |
| `GET /image-handoff` | 交接图片字节（**需要设备令牌**） |
| `GET /attachments/{attachmentId}` | 附件字节 |

另有三类不属于 OpenAPI 的端点：回环管理面 `/manage/*`；老协议实时通道 `WS /api/v1/events`（仅作 `/ws/mobile` 断线兜底）；以及**免令牌只读**的 `GET /plugin/dsh-remote-bridge/raw`（供浏览器 `<img>` 直连，判据是回环 + 同源 + 文件名白名单 + 魔术字节校验）。

完整字段、响应和错误模型见 [OpenAPI 3.1](./docs/api/openapi.yaml)，实时事件格式见 [AsyncAPI](./docs/api/asyncapi.yaml)。仓库同时提供 [Kotlin SDK](./kotlin-sdk/README.md)。错误响应保持统一：

```json
{"error":{"code":"ERROR_CODE","message":"Readable message","requestId":"..."}}
```

## 升级与卸载

升级前建议先停止 DSH WebUI，再安装新版本并重新启动。卸载命令：

```sh
dsh plugin --profile web remove dsh-remote-bridge
```

默认状态保存在当前 `DSH_HOME` 下的 `dsh-remote-bridge` 目录（3.x 起按新名重做，旧 `dsh-workspace` 目录不自动迁移）。卸载插件不会自动删除状态目录或回收站，以免误删尚未恢复的数据。

## 常见问题

**安装后看不到「手机设置」**

入口在 DSH 设置里，标题为「📱 手机设置」。确认插件安装在 `web` profile，并在安装后**重启 DSH**（插件为进程内加载，不重启不生效）。

**桌面上找不到浏览或编辑文件的界面**

桌面端不再有文件管理界面（2.2.0 起）。请在手机 App 的文件页操作，或在会话里让 agent 用工具读写文件。

**“启用并创建配对”按钮不可用**

确认已登记至少一个根目录，且绑定 IP 与端口的监听设置已保存。

**手机无法连接**

检查远程访问是否已启用，服务器防火墙和云安全组是否放行端口，以及 App 中填写的地址是否能从手机到达。不要填写服务器自己的 `127.0.0.1`。

**保存文件时提示冲突**

文件已经被其他窗口或程序修改。重新加载，合并需要保留的内容后再保存。

## 从源码构建

```sh
pnpm install --frozen-lockfile
pnpm check
npm pack --pack-destination artifacts
```

`pnpm check` 覆盖类型检查、文档一致性与测试；当前测试集为 **139 个测试文件 / 1705 个用例**（另 3 skip），外加 **4 个浏览器层用例**（Playwright 实测量出的计算样式）。完整门禁以合并前 `pnpm check` 为准。

**当前开发基线**为上游 `dsh-v0.3.0-rc.1`，兼容范围见上文 `engines.dsh`；`0.4.0-rc.1` 已适配。CI 覆盖 Windows、Ubuntu 和 macOS。

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/project/HISTORY.md](./docs/project/HISTORY.md) | 改名史、旧版本结论、独立页删除、语言联动与客户端申报细节、会合/设备名实现说明 |
| [docs/project/DSH-0.2-COMPAT.md](./docs/project/DSH-0.2-COMPAT.md) | DSH 0.2.x 兼容性适配说明（历史） |
| [docs/project/API.md](./docs/project/API.md) | 两个协议面、帧与 REST 清单、错误模型 |
| [docs/project/COMPATIBILITY.md](./docs/project/COMPATIBILITY.md) | 运行矩阵、协议迁移矩阵、弃用规则 |
| [docs/project/SECURITY.md](./docs/project/SECURITY.md) | 安全判据与可证伪断言 |
| [docs/project/STATUS.md](./docs/project/STATUS.md) | 当前版本、基线、版本流水 |
| [docs/project/RELEASE.md](./docs/project/RELEASE.md) | 发版清单 |
| [docs/project/CHANGELOG-DEV.md](./docs/project/CHANGELOG-DEV.md) | 逐版本变更记录 |
| [docs/landing.html](./docs/landing.html) | 落地页 |

## 项目信息

- 当前版本：`v4.5.2`
- 作者：上游 [Hakunm](https://github.com/Hakunm)，本 fork 维护 [westanke](https://github.com/westanke)
- 仓库：[GitHub](https://github.com/westanke/dsh-remote-bridge) · [Gitee](https://gitee.com/westanke/dsh-remote-bridge)
- npm：[`dsh-remote-bridge`](https://www.npmjs.com/package/dsh-remote-bridge)（[国内镜像](https://registry.npmmirror.com/dsh-remote-bridge)）
- 许可证：[GNU Affero General Public License v3.0](./LICENSE)
- Android 客户端：dsh-companion（[GitHub](https://github.com/westanke/dsh-companion) · [Gitee](https://gitee.com/westanke/dsh-companion)），上游 [dsh-android-app](https://github.com/Hakunm/dsh-android-app) 的 fork；**已停止维护更新**，仅作历史参考
- 主要客户端仓：dsh-Chat（[GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat)），内含 Flutter 版（Android / iOS / HarmonyOS Flutter-OH 三端同源，当前 v3.4.x）
