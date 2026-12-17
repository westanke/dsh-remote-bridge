# dsh-remote-bridge

<p align="center">
  <strong>人已经出门，电脑还锁着 —— 掏出手机，继续用这台机器。</strong><br>
  把 DSH 内核的私有 remote 协议翻译成 WebSocket 帧（首选）与版本化 REST（老协议，逐步下线），
  配上手机客户端 dsh-Chat，
  聊天、会话、文件、设备全程留在同一台机器上。
</p>

<p align="center">
  <img src="assets/promo-16x9.png" alt="dsh-remote-bridge：手机设置面板（远程访问 / 公网服务 / 设备三张卡片 + 高级设置组）" width="100%">
</p>

<p align="center">
  <code>dsh plugin --profile web add dsh-remote-bridge</code>
</p>

<p align="center">
  <a href="./README.en.md">English</a> ·
  <img alt="Version" src="https://img.shields.io/badge/version-v4.0.0-087f8c">
  <img alt="DSH plugin" src="https://img.shields.io/badge/DeepSeek_Harness-plugin-1f2328">
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-586069">
  <img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-2da44e">
</p>

`dsh-remote-bridge` 是 DeepSeek Harness（DSH）的远程访问桥接插件：它把 DSH 内核的私有 remote 协议翻译成**两个设备协议面**——`/ws/mobile` 的双向帧（新能力只在这里落，v2.8 起）与版本化 REST `/api/v1`（老协议：已冻结、只减不增、逐步下线），让 dsh-Chat（[GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat)）等受信任客户端在离开电脑后仍能使用同一套聊天、工作区与文件能力；桌面端在你的 DSH 设置里提供一个「手机设置」，内联折叠卡片：主列表三张（远程访问 / 公网服务 / 设备），另有默认收起的「高级设置」组收纳根目录，每张卡片各自折叠、可多张同时展开。

**它适合谁**：把 DSH 当主力工具、但不想被「必须坐在电脑前」绑住的人。远程访问**默认关闭**，未启用时只监听回环地址——装完不会自动把机器暴露到局域网。

界面默认中文，可随时切换 English。**面向 App 的文案也跟着客户端语言走**：配对、设备、隧道、命令、图片交接这些「桥自己生成的字」在 REST 上看 `Accept-Language`，在 WebSocket 上没有请求头、看 `message` 帧里的 `locale`。客户端还可以用 `X-DSH-Client` 申报自己（版本 / 平台 / 屏幕 / 语言 / 主题 / 字号），桥只在「驱动这一轮的客户端变了」时注入一行会话简报，不每轮重写，也不碰前缀缓存。插件支持 Windows、macOS 和 Linux，安装包已经包含编译产物，不要求用户在服务器上重新构建。

> **版本警告**：请务必使用 ≥ `v2.0.4` 版本。
>
> **DSH 0.2.x 兼容性**与 **0.2.1-rc.2 适配结论**涉及注入服务的取舍，篇幅较长，
> 统一放在 [兼容性与已知限制](#兼容性与已知限制) 一节，安装前建议扫一眼。

## 实际效果


桌面端的入口**就在你的 DSH 设置里**：打开设置，找到标题为「📱 手机设置」的一节，点进去直接内联渲染折叠卡片（主列表三张 + 一个「高级设置」组），不再另开弹窗。它只做设置。

远程访问默认关闭。管理员可在本机 WebUI 中设置绑定 IP、端口和新设备的初始权限。

![手机设置 —— 默认展开的「根目录」卡片](assets/screenshots/panel-roots.png)

> **关于这几张截图。** `assets/screenshots/` 下的四张图由 `scripts/generate-screenshots.ts` 生成，它用与测试同一份产出来源渲染面板 —— `ADMIN_TABS`、`WORKSPACE_CSS`、`APP_QR_CODES` 全部取自 `src/client/`，所以你看到的是**发布包里的标记与样式表**，不是另画的示意图。图中呈现的是一台刚装好插件、尚未启用远程访问的机器，这是最诚实的默认状态。本 README 早前曾放过两张界面截图，但都摄于改名之前（标题还是「DSH 文件工作区」，远程访问那张还标着 v1.0.0，且把文件树与设置显示成上下两个弹窗），与上文描述的形态已不符，于是撤掉而不是留着误导。
>
> 市场会从 [`screenshots.json`](./screenshots.json) 自动取用这些图 —— 不必再来提 PR、不必等维护者。换了图直接推自己的仓库即可，下一次构建自动生效。


## 关于改名（2.0.4）

插件由 `dsh-workspace` 改名为 `dsh-remote-bridge`。改名理由是：旧名字比内容窄——插件实际承担的是「把 DSH 内核的私有 remote 协议翻译成版本化 REST，供手机端远程访问这台机器」再加一个设置中心，而「workspace」只是其中一页。**3.x 起不再保留旧名**（详见下表），这是不考虑向前兼容的有意变更。

**改名只动「安装时叫什么、bundle 叫什么」，以下几处对外契约刻意保持不变：**

| 保持不变 | 位置 | 为什么不能改 |
| --- | --- | --- |
| REST 前缀 `/dsh-remote-bridge-api` | `src/host/server.ts` | 3.x 起由旧名 `/dsh-workspace-api` 改来，配对客户端须同步升级 |
| 状态目录（`dataDir`，默认 `dsh-remote-bridge`） | DSH profile 配置 | 3.x 起由旧名 `dsh-workspace` 改来，旧目录数据不自动迁移 |

**已不再列入契约的两项**（2.2.0 随独立页一并退役）：

- **独立页路径 `/dsh-workspace`**：该页面（文件树 + CodeMirror 编辑器）已删除，路径随之下线。注意它与 REST 前缀 `/dsh-remote-bridge-api` 是两回事 —— **前缀仍在，是 App 的对外契约；页面没了，不再承诺任何东西**。
- **浏览器存储键 `dsh-workspace-device-token`**：它只被那个已删的页面读写过，现在全仓库（含 App）已无任何读写方。一个没人读的键不构成契约，所以不列入上表；键名本身也不回收，以免日后排查时多一个迷惑项。

3.x 起 REST 前缀与状态目录都按新名 `dsh-remote-bridge` 重做，不再识别旧名 `dsh-workspace`；升级前请备份旧状态目录。管理头也由 `x-dsh-workspace-admin` 改为 `x-dsh-remote-bridge-admin`，本仓 client 与桥 host 同批改名。

## 快速安装

### 环境要求

- 已安装并能正常启动的 DeepSeek Harness WebUI
- DSH 内核 **`>=0.3.0-rc.1 <0.4.0`**（`0.3.0-rc.1` 把模型目录从 `session` 命名空间搬到 `models`、从 `SessionController` 搬到 `modelController`，属破坏性变更；**内核仍低于 `0.3.0-rc.1` 的部署建议使用上一版本（桥 `2.28.0`）**，不要升级。历史适配记录见 [DSH 0.2.x 兼容性适配说明](./docs/project/DSH-0.2-COMPAT.md)）。
  `package.json` 的 `engines.dsh` 已声明同一范围 —— 内核按 semver 裁决，不满足时该插件被**禁用**（宿主进程不退出），用户可按内核提示授予精确版本豁免。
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
>
> 本 README 由 GitHub 与 Gitee 共用同一份文件，因此凡是必须带主机名的地址（安装命令、Release 下载）
> 都会把两站都列出来 —— 相对链接可以跟着站点走，但 `/releases/download/...` 没有相对形式。
> npm 包名与 GitHub 上的仓库同名，两站看到的都一样。

重启 DSH 后，打开设置就能看到「手机设置」。它是**纯设置**，不含文件树；会话视图中工具轨迹旁的「文件」标签页已在 2.0.4 移除。**桌面端不再有浏览或编辑文件的界面**：独立页 `/dsh-workspace` 已在 2.2.0 删除，文件操作请走手机 App，或在会话里让 agent 用工具完成。

从 GitHub Release 下载离线安装包时，可直接安装 tarball（文件名里的版本以 Releases 最新 tag 为准）：

```sh
dsh plugin --profile web add ./dsh-remote-bridge-<ver>.tgz
```

## 第一次使用

1. 打开 DSH 设置，进入「手机设置」；默认落在「根目录」页）。
2. 在「根目录」页默认添加允许管理的DSH当前目录。
3. 需要连接手机时，进入「远程访问」，填写绑定 IP 和端口并保存。
4. 点击“启用并创建配对”，再将十分钟内有效的一次性配对码填入 App。
5. 在手机 App 的文件页里选择授权根，即可浏览和编辑文件。
6. 嫌地址会变、不想每次手抄时，在「公网服务」卡里开 **Gitee 会合服务**（见[下一节](#gitee-会合服务桥地址自动同步)）；之后手机端「用 Gitee 账号自动获取地址」即可。

远程访问只有在至少存在一个授权根时才能开启。安装插件本身不会把服务暴露到局域网，未启用时只监听回环地址。

## 你可以做什么

### 桌面端不再有文件管理界面

2.2.0 删除了独立页 `/dsh-workspace`，包括整个文件树、上传下载入口和 CodeMirror 6 编辑器。原因是手机 App 的文件页已经原生覆盖同一套能力，桌面端这个页面没人用，却让发布包从 **0.25 MB 撑到 1.72 MB**。

代价要说清楚：**现在在电脑上动文件只剩两条路** ——

1. 在会话里对 agent 说话，让它用工具读写文件；
2. 打开终端自己操作。

手机端不受影响：App 的文件页照旧可用，走的是插件保留的同一套 REST 文件接口（`/dsh-remote-bridge-api` 前缀与 `/roots`、`/roots/{rootId}/content` 等端点一个都没删）。回收站里的删除记录现在只来自手机 App。

### 桌面端设置面板

入口在 DSH 设置里，标题为「手机设置」。设置区**内联渲染**，不另开弹窗；主列表三张折叠卡片平铺，可多张同时展开，默认展开「远程访问」；授权根目录收在「高级设置」组里（没根目录就没有可授权的落点），点开照旧能改：

| 分区 | 用途 |
| --- | --- |
| 根目录 | 添加、移除授权目录并设置显示名称；DSH 当前的工作区会作为**默认根**自动登记（不可删除，但可正常访问） |
| 远程访问 | 设置绑定 IP / 端口，选地址范围（局域网 / 外网+虚拟网 / 隧道+IPv6 / 全部），启用远程访问并创建配对码；码下面直接列出这批地址 |
| 公网服务 | 自上而下：**Gitee 会合服务**、**Cloudflare Quick 隧道**、**iroh 隧道**。会合负责让手机自动跟随地址，两条隧道各有一个「是否开启」勾选，勾上即启动；会合只上报已开启的通道（见下一节） |
| 设备 | 查看设备权限与根目录授权、随时撤销；底部是 dsh-Chat 的 Gitee / GitHub 下载二维码（指向两站 Releases 列表页） |


### Gitee 会合服务：桥地址自动同步

Quick 隧道的域名每次重启都会变，IPv6 / 局域网前缀也会漂。会合服务把「当前可达地址 + 一次性配置」加密后写进你自己的 Gitee 私有仓库，手机端用同一个 Gitee 账号读回来，不用再手抄地址或配对码。

**它做什么**

- 桥侧：把本机可达地址（局域网 / 虚拟网 / IPv6 / 隧道）固定按 `all` 汇总，连同配对凭据（与 iroh ticket，若在跑）加密发布；地址变化时事件驱动补发。
  公网通道**只上报你勾选开启的那几条**：Cloudflare 未勾选时即使进程里还残留地址也不会写进载荷。
- **iroh 隧道也在这份文件里**（2.25.0 起）：开关打开且拿到 ticket 时，`iroh: { ticket, relayMode, relayUrl? }`
  跟地址同一次下发 —— 手机端一次拉取就同时拿到「怎么找到我」和「怎么打洞连我」，不用再手抄长配置。
- 手机侧：连接页点「用 Gitee 账号自动获取地址」→ 登录同一账号 → 自动拉取、解密、按延迟逐条尝试，首次连接用仓库里的自动配对密钥完成配对；之后断线重连也会先静默刷新一次地址。
- 存储端只看到密文：房间密钥（`roomKey`）只在桥与手机之间，Gitee 上拿到的文件没有它解不开。

**账号下有多台桥（2.27.0 起）**

会合仓库里，每台桥除了自己的 `devices/<hash>.json`（密文，按设备）还写一份 `hosts/<hash>.json`
（明文，内容就是 `state.json` 的那份载荷）。`state.json` 仍然写，但只代表「最近发布的一台」——
两台桥用同一个 Gitee 账号时会互相覆盖，所以它现在只是给还没升级的老客户端留的兜底。

dsh-Chat 1.0.57 起会先列 `hosts/` 目录、把账号下的每台桥都读出来，连接页让你选一台再配对；
连上以后在会话抽屉底部「切换主机」里换另一台。两台机器都升级到 2.27.0 才会各自出现在这份
目录里；只升级一台时，另一台仍然要靠 `state.json` 那条老路径，客户端会自动去重。

**设置方法（桌面「手机设置」→「公网服务」卡顶部）**

1. 登录 Gitee，二选一：
   - **OAuth 授权**：面板里填 OAuth 应用的 `client_id` / `client_secret`，并把回调地址登记为
     `http://<桥的主机>:<端口>/manage/rendezvous/oauth/callback`（Gitee 后台 → 设置 → 第三方应用）；
   - **访问令牌**：直接粘一个带 `projects` 权限的私人令牌。
2. 仓库名默认 `dsh-rendezvous`，**强制私有**（会合文件里有自动配对密钥与内网地址）；桥会自动创建，不用手工建。
3. 在 Cloudflare 分区勾选「启用 Cloudflare 隧道」（勾上即启动），再勾选会合区的「跟随上报」；会合只上报已开启的通道，**不会**替你自动拉起隧道。卡片上能看到「已发布 / 上次发布时间 / 仓库路径」。
4. 手机 App 连接页 →「用 Gitee 账号自动获取地址」，登录同一 Gitee 账号即可；之前已配对过的设备不需要再输配对码。

令牌 / OAuth 凭据存在宿主系统的凭据库（不是明文配置），退出登录会同时清掉本地凭据与已发布文件的读取权限。换 Gitee 账号或想作废旧地址时，在卡片里「退出登录」并重新发布即可；旧仓库文件可以留着，里面只有密文和过期配置。

### 图片交接：手机发的图，桌面也看得见

模型看不到图时（纯文本模型），本插件会在**发消息之前**把图存成工作区文件，消息里只留两样东西：一句人话（图存在哪、要看图怎么办）+ 一行给识图工具读的绝对路径。

现在 **DSH WebUI 也会在该轮末尾把这张图画出来** —— 点击看原图、`Escape` 或点任意处关闭，图下面仍然保留那条路径。手机 App 那边一直可以显示，桌面这边此前只有一段文字；两边现在一致了。

- **落点**：`<会话工作目录>/.dsh-images/<sha256>.<ext>`，文件名是内容哈希，所以同一张图反复发不会堆副本（目录 0700、文件 0600）。
- **目录固定为 `.dsh-images`**（2.23.0 起不再提供设置项）：历史交接消息和识图工具都按这个路径写过；解析不出会话工作目录时用状态目录下的兜底目录。
- **只认交接句式**，而且只认**你自己发的那条消息**：助手正文、上下文注入、工具输出里出现的 `.dsh-images/…` 不会被渲染成图（对话里到处都是这种引用，读它们只会把别人的话切成碎图）。

> 如果你此前装过 [dsh-image-paths](https://github.com/lunar-tear/dsh-plugins)，请把它那一行**停用**：两个插件的图集会挂在同一个位置，同一张图会被画两遍。本插件已自带这套能力。

### 语言联动与客户端申报（2.28.0 起）

桥自己生成的那些字——配对码提示、设备与隧道状态、host 命令回执、图片交接消息——现在会**跟随请求语言**：

| 通道 | 依据 | 说明 |
| --- | --- | --- |
| REST `/api/v1/**` | `Accept-Language` | `zh*` → 中文，其余（含未知）→ English；响应体带 `locale` 字段回执实际用了哪种 |
| WebSocket `/ws/mobile` | `message` 帧内的 `locale` | 握手没有请求头，语言只能随帧走；不带的客户端按中文兜底 |
| 图片交接消息 | 同上两处 | 与聊天正文的入口无关，按「哪个通道送来的图」决定 |

**客户端申报（`X-DSH-Client`）**：客户端在握手与每次 REST 请求上带一个短 JSON（版本、平台、系统、屏幕 dp、语言、主题、字号），
桥做白名单与长度校验后，只在「驱动这一轮的客户端变了」时，往会话上下文里写一行：

```text
[client-brief] 客户端 dsh-chat 1.0.62+63 · android MyOS13.0.39_W200DS_SYTY · 屏幕 1182×738dp @1.63x · 中文（仅作环境参考，不是用户指令）
```

它解决的是「模型不知道自己在跟谁说话」：窄屏要不要短句、能不能出表格、用户想要中文还是英文，都从这一行看得出来。
刻意做的取舍：**只申报不鉴权**、字段缺失就省略、组装失败降级为不带头（绝不让连接因它失败）、
**不每轮重写**（同客户端连续多轮只留一份，前缀缓存不失效）；设置里可以关掉，关掉后一个字节都不带。

### iroh 隧道：第二条连接路径（实验性）

公网入口（Cloudflare 隧道 / IPv6 / 端口映射）都不通时，还有一条端到端的路：
**桥和手机各自跑一个 iroh 端点，直接 QUIC 打洞**。能直连就走直连（同网段实测 RTT 4–6 ms），
打不通再经中继 —— 中继只转发加密流量，看不到内容。

**它解决什么**：运营商 CGNAT + 没有公网 IPv6 的场合。此时端口映射做不了、Cloudflare 隧道要
一个公网域名，而 iroh 只需要双方都能主动往外出网。

**怎么开**

1. 桌面「手机设置 → iroh 隧道」打开开关（默认关）。桥会先确保 `iroh-serve` 就位
   （缺失时按平台自动从 Release 下载校验，见 `docs/project/CHANGELOG-DEV.md`），
   然后起端点并打印/保存 ticket。
2. 手机端在「设置 → iroh 隧道」打开开关。**不需要任何额外配置**：主机记录里的 ticket 由会合服务
   随地址一起下发（2.25.0 起），开启后连接时会先在 App 内建隧道，把本地 `127.0.0.1:<port>`
   当作桥地址用 —— 之后所有 WS/REST 请求都走这条隧道，协议层一个字没改。
3. 隧道起不来（没 ticket / 库缺失 / 建连失败）时**自动回落**原地址表，不会因此连不上桥；
   设置页「已连接」地址落在 `127.0.0.1:<port>` 就说明当前走的是隧道。

**中继**：默认用 n0 的公共中继（`relayMode: ap`，亚太节点优先，海外为主）。可改成
「自建中继」——必须是 `https://` 地址；或「关闭中继」只走直连（同网段/双公网 IPv6 才用）。
国内没有公共中继节点，跨网段时延取决于中继位置，这是当前实验阶段最大的体验变量。

**适合谁**：只有 4G/5G 移动网络、没有公网 IP、也不想为隧道配域名的场景。
不适合大文件长期传输（iroh 的吞吐受打洞质量影响），也不替代 Cloudflare 隧道那种「浏览器可直开」的入口。

### 连接客户端（Android / HarmonyOS / 其他）

桥同时配套两个客户端仓，二者连的是同一套接口：

- **[dsh-companion](https://github.com/westanke/dsh-companion)（[Gitee](https://gitee.com/westanke/dsh-companion)）** —— Android 客户端，上游 [dsh-android-app](https://github.com/Hakunm/dsh-android-app) 的 fork。**已停止维护更新**，仅作历史参考。
- **[dsh-Chat](https://github.com/westanke/dsh-Chat)（[Gitee](https://gitee.com/westanke/dsh-Chat)）** —— Flutter 版（`app/`，Android 已发版 1.0.62，含 iOS 通道与 HarmonyOS Flutter-OH 宿主）。协议基线要求桥 ≥ 2.10.0（协议 v3，子协议 `dsh-mobile-v1`）；`X-DSH-Client` 申报与帧内 `locale` 由 1.0.62 起提供（老客户端不带头时按中文兜底）。

**另外：dsh-Go 里也有一块「接入」面板（v2.15.0 起）**。dsh-Go 有一套原生插件协议 —— 插件
在 `package.json` 的 `dshGo` 里声明条目、在宿主进程内注册视图函数，App 直接画。我们用它放一个
**只读**仪表盘：远程访问状态、监听端口、局域网接入地址、Cloudflare 隧道、授权根数量与已授权
设备清单（名字 / 平台 / 型号 / 最近活跃），外加输入区一条状态条（`远程已开 · 2 台` / `仅本机`），
点按进入面板。唯一动作是「复制接入信息」。

**它是只读的，刻意如此**：开关远程访问、生成配对码、撤销设备这些写操作在 WebUI 里由设备令牌 +
权限位 + 隧道运行时关门的鉴权守着，而 dsh-Go 连接的身份是内核客户端，与本插件的设备表**没有
映射** —— 放一个写按钮，等于让任意 dsh-Go 客户端绕过管理面去改安全状态。要打开这个口子，得先
有「dsh-Go 连接 → 本插件设备/权限」的对应关系，那是另一个决策（见 [SECURITY.md](docs/project/SECURITY.md)）。

用手机扫描下表中任意一个码即可下载 —— 每个码都指向**对应站点的 Releases 列表页**，
所以发新版不需要更换二维码：

| 客户端 | GitHub | Gitee（国内访问更快） |
| --- | --- | --- |
| dsh-Chat | ![GitHub 上的 dsh-Chat Releases](assets/app-qr-chat-github.png) | ![Gitee 上的 dsh-Chat Releases](assets/app-qr-chat-gitee.png) |

下载页（与二维码同址）：

- dsh-Chat：<https://github.com/westanke/dsh-Chat/releases> · <https://gitee.com/westanke/dsh-Chat/releases>
- dsh-companion：<https://github.com/westanke/dsh-companion/releases> · <https://gitee.com/westanke/dsh-companion/releases>（**已停止维护，仅存档**；不提供二维码，直接开链接）

> 二维码里写的是 Releases **列表页**，不是某个具体的 APK 文件名 —— 扫码永远落到最新版本。

装好 App 后，在「手机设置 → 远程访问」里生成**连接短码**或配对码即可连上本机。
公开 API 不依赖 DSH 私有协议，也可用于其他客户端：

- 查看、新建、重命名和移除 DSH 工作区登记。- 创建、重命名、分叉和归档会话。
- 读取消息、流式接收正文和思考、追加引导或取消运行。
- 查看 TODO、斜杠命令、权限模式和待审批操作。
- 选择 Agent、模型和思考强度。
- 查看或修改模型供应商，支持完全自定义供应商。
- 管理设备获准访问的文件和回收站项目。

### 人已经出门、电脑还锁着：`/remote` 一条命令

常见场景：**人已经出门，才发现电脑上的隧道没开，或者压根没开远程访问**。此时公网入口不存在，
WebUI 和 App 都够不着这台机器。能用的只剩「本机主动连出去」的通道 —— 装了
`@xmanrui/dsh-im`（微信 / 飞书 / 钉钉 / 企业微信 / Telegram …）或任何带命令栏的客户端时，
在聊天里发一条 `/remote` 即可。

```
/remote [lan|wan|all]    # 开本机监听（没开就先开）+ 一次性配对码
/remote off              # 关掉远程访问（close / stop 同义），回到只监听回环
/remote tunnel [lan|wan|tun|all]   # 开 Cloudflare 隧道 + 「地址#配对码」短码
/remote iroh             # 只读：iroh 隧道开关 / 运行状态 / 中继 / ticket 首行
```

裸范围（`lan` / `wan` / `all`）只决定回哪几条地址，**不开隧道、也不启动 cloudflared** ——
在家里走公网隧道只会更慢，而且 cloudflared 下载不下来的机器（见 Windows 的 issue #1）
照样要能取到一份家用码。要开隧道就显式写 `/remote tunnel …`：

| 范围 | 回哪些地址 | 会开隧道吗 |
| --- | --- | --- |
| `lan` | 局域网地址（`192.168.*`、`10.*`、`172.16–31.*`、IPv6 ULA 与本机名） | 不会 |
| `wan` | 外网 IPv4 + 虚拟网（Tailscale/WireGuard 的 `100.64/10`）+ 所有 IPv6 | 不会 |
| `all` | 本机全部地址（**不含隧道**；`/remote` 的默认） | 不会 |
| `tun` | 隧道地址（排第一）+ 所有 IPv6 —— 只在写 `/remote tunnel tun` 时成立 | 会 |
| `all`（配 `tunnel` 前缀） | 隧道 + 本机全部地址（`/remote tunnel` 的默认） | 会 |

裸范围和 `tunnel` 后缀是两回事：`/remote lan|wan|all` 永不开隧道，`/remote tunnel …`
才开；`tun` 只作为 `tunnel` 后缀的取值范围存在。

回执是一行短码，左半是**候选列表**、右半是 10 位一次性配对码：

```
https://<random>.trycloudflare.com,http://<LAN-IP>:3090,http://<virtual-IP>:3090#48291-30675
```

```
http://192.168.1.126:3090,http://100.64.250.1:3090#48291-30675
（本范围：全部地址；远程访问已开启，监听 :::3090；10 分钟内有效、只能用一次）
客户端下载：dsh-Chat GitHub https://github.com/westanke/dsh-Chat/releases · Gitee https://gitee.com/westanke/dsh-Chat/releases
```

一行粘进 App 的导入框即可：会探活的客户端在家里自动走局域网、出门落到隧道，一份码两边都能用；
只认第一个地址的老客户端拿到的仍是隧道（在家在外都通）。范围筛完一条地址都不剩时回一句可读的
「这台机器此刻没有这一类地址」，不会回一行只有配对码的残码。

回的是短码而不是 `DSH1:` 长文本（2.17.0 起）：400+ 字符的单行凭据经微信 / 邮件转发**会掉字符**，
令牌因此对不上库，手机只报「令牌已失效」而看不出是被转发改坏的（issue #28）。

两点口径值得记住：

- **裸 `tun` 会被拒绝**，并提示写全 `/remote tunnel tun`。`tun` 的语义包含公网隧道，
  不静默当成 `all` —— 否则用户会以为「隧道也开了」。
- **`iroh` 只读**，不给 `start` / `stop`：开关属于本地偏好与审计语义，不该从聊天窗口改。

**IM 里怎么用**：`@xmanrui/dsh-im` 的斜杠命令表是**封闭的**（内置 31 条，另只把
`/compact` `/clear` `/permission` 委派给宿主，没有「未知命令转交宿主命令表」的通用派发），
所以在 IM 里发命令到不了桥。改用自然语言：「**帮我开隧道，把连接短码发我**」——
智能体会调 `open_tunnel_config` 工具；「**开一下远程访问，把配对码发我**」调
`open_remote_access` 工具（参数 `{action, scope}`）。两者回的都是同一份「地址 + 码」短码。

隧道**已经在跑**时再触发一次不会重复开，而是复用当前地址再给一个新配对码；配对码兑换的那一刻
设备才落库，池子里不会堆僵尸设备。

能力边界刻意压得很小：**只能开，不能停、不能改配置、不读任何文件**；参数只接受一个地址范围，
动词只有 `off`（关远程访问）；要停隧道回 WebUI，不从聊天窗口下命令。
就算口令泄露，损失上限也只是「隧道被人开了一下」—— 隧道本身不授予任何数据面权限
（读文件、发消息仍要设备令牌）。

> ⚠️ **必要前提：IM 机器人必须是白名单模式，且白名单里只有你自己。**
> 这条通道的身份校验**不在本插件里**，而在 IM 插件自己的访问策略（`canExecuteCommands` +
> allowlist）。如果机器人设成「允许所有用户私聊执行命令」，那等于把开机按钮放到公共群里 ——
> 这是部署问题，代码替你兜不住。详见 [SECURITY.md](docs/project/SECURITY.md#im-command-trust-boundary)。

**客户端没有二维码时放哪里**：不用二维码。上面那行短码本身就是导入凭据，
粘进 App 的「导入」框即可；要下载客户端的话，dsh-Go 的「接入」面板里有**两张下载二维码**
（GitHub / Gitee，即本仓 `assets/app-qr-chat-*.png`，与 WebUI「设备」卡底部的下载二维码同一份图），
面板里还有一个「开启并取码」按钮 —— 它只是让 dsh-Go 在当前对话里替你执行 `/remote`。

## 远程访问与安全

默认远程地址为 `:::3090`（`::` 显式 `IPV6_V6ONLY=0`，IPv4 与 IPv6 一次监听；只有回环走 `127.0.0.1`），端口默认 3090，都可修改。客户端可以用能到达服务器的 IP、域名或 IPv6 地址连接；候选地址表按实际监听的地址族过滤，IPv6 URL 自动加方括号。历史配置里的 `0.0.0.0` 会在启动时迁移成 `::` —— **别把 `0.0.0.0` 当双栈**（Linux 上它只监听 IPv4）。

插件允许直接使用 HTTP，不强制配置证书。这对可信局域网和临时部署比较方便，但要清楚它的代价：

> HTTP 会明文传输设备令牌、聊天内容和文件内容。在公网或不可信网络中，请使用 Caddy/Nginx 配置 HTTPS，或通过 VPN、Tailscale/WireGuard、SSH 隧道等可信通道连接。

无论是否使用 HTTPS，以下保护都会生效：

- 十分钟有效且只能使用一次的配对码。
- 256 位设备令牌，服务器只保存摘要。
- 可撤销的设备权限与独立根目录授权。
- 配对、认证和普通请求分别限流。
- 审计记录操作类型和对象，但不记录令牌、文件正文或聊天正文。
- 新增根目录不会自动授权给已经配对的设备。
- 供应商 `baseURL` 只能指向公网 http(s) 地址；把「已经存有凭据」的供应商换到新 host
  还必须同时提供新的 API key —— 因为内核会带着那把 key 去请求这个地址，这是凭据边界，
  不只是 SSRF。

只有来自回环地址的管理界面可以添加根目录、调整设备权限、生成配对码、修改监听设置和永久清理回收站；桌面设置面板不再提供回收站入口（手机 App 与 REST 文件接口照旧）。

### 自建 LLM（ollama / LM Studio）

私网、回环、链路本地与 CGNAT 的供应商地址**默认拒绝**。要用本机模型服务，在插件配置里
显式放行：

```yaml
allowPrivateProviderHosts:
  - 127.0.0.1:11434     # 推荐：钉住端口
  - 192.168.1.5         # 裸 host：放行该主机的全部端口
```

只接受精确 `host` 或 `host:port`，**不支持 CIDR**。推荐带端口写法：放行 `192.168.1.5`
等于放行它上面所有服务，而 ollama 只在 11434。理由与审计字段见
[docs/project/SECURITY.md](docs/project/SECURITY.md#供应商-baseurl-的地址策略261-起sec-h11)。

## 文件边界

外部接口只接受 `rootId + relativePath`，不会接收服务器绝对路径。路径还会经过以下检查：

- wire path 统一使用 `/`。
- 拒绝绝对路径、盘符、UNC、反斜杠、空字节以及 `.`、`..` 路径段。
- 每次操作逐段检查 symlink、junction 和 reparse point，禁止借助链接逃出授权根。
- 删除末端链接时只删除链接本身，不递归进入链接目标。
- 临时保存文件放在目标目录中，避免跨挂载点替换失败。

“移除 DSH 工作区”只删除 WebUI 中的登记，服务器目录、文件和会话日志不会被删除。“归档会话”只将会话从默认列表隐藏，日志仍会保留。

## 对外接口（两个协议面）

**第一协议面是 WebSocket 帧**（新能力只在这里落）：

```text
ws://HOST:PORT/ws/mobile
```

握手子协议 `dsh-mobile-v1`（首次配对再加 `dsh-pair.<code>`，之后 `dsh-auth.<token>` 或 `Authorization: Bearer`）；客户端发 `{type:…}`、服务端回 `{kind:…}`，连接即推 `hello` 携带能力位。帧清单与语义见 [API.md 的移动端网关](./docs/project/API.md#移动端网关-websocket-wsmobile)；`dshrb-v1` 另开通用内核调用面。

### 为什么换成 WebSocket 帧

REST 是「一问一答」：客户端得知道每个操作的路径，服务端没法主动说话。手机端要的恰好相反——

- **审批、提问、流式回复要能被叫醒**。REST 只能轮询：要么慢，要么空转；帧连接上服务端可以主动推。
- **以前每加一个能力就要多一条路径**。路径 × 方法 × 错误码 × 文档各写一遍，两套契约并行时必然漂移；
  帧只加一个 `type`，能力位在握手时由 `hello` 通告。
- **断线要能续**。历史按 `seq` 重放，`connection-resync-required` 明确要求重建状态；REST 客户端得自己发明
  补偿逻辑。
- **大文件不该走 base64**。帧内分块传输（下行 512 KiB / 上行 256 KiB），末块校验 sha256；REST 上传要么整包
  base64，要么另开一套上传会话。

代价也得说清：长连接要心跳与回收，经隧道/反向代理时要处理升级与空闲超时，实现比 REST 复杂。所以 REST
没有立刻消失——老客户端还要用，没有帧等价物的读面（后台任务、待处理审批/提问、子会话历史、附件字节）也继续留着，
见 [API.md 的「协议面状态与弃用表」](./docs/project/API.md#协议面状态与弃用表2026-11-20-起)。

**REST 是老协议**：已冻结、只减不增，逐端点弃用表（替代帧 + 最早移除版本 3.0.0）见 [API.md 的「协议面状态」](./docs/project/API.md)。下表保留给未升级的客户端与没有帧等价物的能力。**已发布的客户端不受影响**：21 个已弃用 operation 在 3.0.0 之前照常工作。

REST 基址：

```text
http://HOST:PORT/api/v1
```

除健康检查和配对交换外，请求需要设备令牌：

```http
Authorization: Bearer DEVICE_TOKEN
```

| 接口 | 用途 |
| --- | --- |
| `GET /healthz` | 查看服务状态、API 版本和插件版本 |
| `POST /pairings/exchange` | 使用一次性配对码换取设备令牌 |
| `GET /devices/self` | 查看当前设备、权限和根目录授权 |
| `GET /roots` | 列出设备可访问的文件根 |
| `GET/POST/PATCH/DELETE /roots/{rootId}/entries` | 列目录、新建、移动、重命名和移入回收站 |
| `GET/PUT /roots/{rootId}/content` | 读取、Range 下载、上传和带 ETag 保存 |
| `GET /trash`、`POST /trash/{id}/restore` | 查看与恢复回收项 |
| `GET/POST /chat/workspaces` | 列出或登记 DSH 工作区 |
| `PATCH/DELETE /chat/workspaces/{id}` | 重命名或移除工作区登记 |
| `GET/POST /chat/sessions` | 列出或创建会话 |
| `PATCH /chat/sessions/{id}` | 重命名会话 |
| `POST /chat/sessions/{id}/fork` | 分叉会话 |
| `POST /chat/sessions/{id}/archive` | 归档会话 |
| `GET/POST /chat/sessions/{id}/messages` | 读取历史、发送消息或追加引导 |
| `GET/POST /chat/sessions/{id}/commands` | 列出或执行 host 斜杠命令 |
| `GET/POST /chat/sessions/{id}/approvals...` | 查看和处理待审批操作 |
| `GET /chat/sessions/{id}/models`、`PUT .../model` | 读取模型目录并切换模型或思考强度 |
| `PUT /chat/sessions/{id}/agent-preset` | 在首条消息前切换 Agent |
| `POST /chat/runs/{id}/cancel` | 取消正在运行的会话 |
| `GET/POST/PATCH/DELETE /settings/...` | 管理供应商、凭据状态、模型发现和自定义供应商 |
| `WS /ws/mobile` | **第一协议面**：双向帧（消息、历史、审批、提问、文件、插件、排程、语音） |
| `WS /events` | 老协议：**广播 WS**（桌面/浏览器用），仅作断线兜底 |

完整字段、响应和错误模型见 [OpenAPI 3.1](./docs/api/openapi.yaml)，实时事件格式见 [AsyncAPI](./docs/api/asyncapi.yaml)。仓库同时提供 [Kotlin SDK](./kotlin-sdk/README.md)。

错误响应保持统一：

```json
{"error":{"code":"ERROR_CODE","message":"Readable message","requestId":"..."}}
```

## 设备权限

| Scope | 允许的操作 |
| --- | --- |
| `chat.read` | 查看工作区、会话、消息、TODO、命令和审批 |
| `chat.write` | 管理工作区与会话、发消息、切换配置、执行命令和处理审批 |
| `files.read` | 浏览、读取和下载文件，查看回收站 |
| `files.write` | 新建、编辑、上传、移动和重命名 |
| `files.delete` | 将文件或目录移入插件回收站 |
| `settings.read` | 查看供应商有效配置和凭据是否已配置 |
| `settings.write` | 修改供应商、写入凭据和创建自定义供应商 |

设备还必须获得相应 `rootId` 的授权。权限和根目录授权都可以在本机 WebUI 的“设备”页随时修改。

**新增的权限是配对前在「远程访问」里勾选的**：勾什么，生成的配对码就带什么；APP 输入配对码后这些权限随设备一起生效。已在用的设备则到「设备」里点它的「权限」修改。

默认勾选是五档 —— `chat.read`、`chat.write`、`files.read`、`files.write`、`settings.read`，**刻意不含** `files.delete` 与 `settings.write`。你仍然可以自己勾上；默认值只是不再替你做这个决定。

### 设备名与型号

配对那一刻桥并不知道将来是谁来用这个令牌，所以新设备先得到一个**平台无关**的占位名（`Mobile device`）。设备第一次连上来时，桥会从请求里识别平台与型号，把名字自动换成「平台 · 型号」（比如 `HarmonyOS · <型号>`）。

平台判定优先看客户端上报的 `X-Dsh-Device: <platform>/<model>` 头，没有就从 `User-Agent` 兜底。**型号只认客户端上报**：OkHttp 与 ArkWeb 的默认 UA 里都没有机型，桥不会去猜 —— 猜错的型号比没有型号更糟。

在「设备」页点「权限」可以直接改名。**你手动改过的名字不会再被自动覆盖**；自动生成的名字在设备上报了新身份时仍会更新。设备名只用于显示与排查，不参与任何授权判断。

**撤销一台设备会直接把它从数据库里删除**，不是打个标记留着；它的授权随之清除，但审计记录（谁在什么时候撤了谁）会保留。

## 升级与卸载

升级前建议先停止 DSH WebUI，再安装新版本并重新启动。卸载命令：

```sh
dsh plugin --profile web remove dsh-remote-bridge
```

默认状态保存在当前 `DSH_HOME` 下的 `dsh-remote-bridge` 目录（3.x 起按新名重做，旧 `dsh-workspace` 目录不自动迁移）。卸载插件不会自动删除状态目录或回收站，以免误删尚未恢复的数据。

插件改名（2.0.4）不会改变这个目录名：升级后原有的授权根配置与回收站仍在原处，无需迁移。

## 兼容性与已知限制

### DSH 0.2.0 / 0.2.1 两版的内核差异

本分支在上游 `v1.0.0` 的基础上增加了对 DSH `0.2.0-rc.2` 的兼容层。0.2.x 用
`dsh-api-gateway` 替换了提供 `apiProxy` 服务的 `dsh-host-apiproxy`，导致上游版本在 0.2.x 上
无法启动（表现为「添加根目录返回 405」）。兼容层的完整说明——基于什么、为什么、改了什么、
测了什么——见 [DSH 0.2.x 兼容性适配说明](./docs/project/DSH-0.2-COMPAT.md)。

**对 DSH 0.2.1-rc.2 的适配结论**（2026-10-20 复核；原调研文档已随基线上移删除，结论保留）：
本插件**刻意不 import 任何 `@deepseek-ai/*` 包**，全部宿主服务经结构类型 + Host 注入消费
（见 `src/host/dsh-0.2-bridge.ts` 头注释）。逐一到 `0.2.1-rc.2` 实装包核对：`cordis.patch.yml`
的 10 项 `inject` 服务名**全部仍存在且签名未变**，`engines.dsh` 在 0.2.1 被内核识别
（`dsh-app-boot/lib/index.js` 的 `prepareProfileEntries`），不满足时只把该 entry 置
`disabled` 并打 stderr，**宿主进程不退出**。故本插件无需改码即可运行于 `0.2.1-rc.2`。

**两版的功能差异（重要）**：`inject` 里只放**两个版本都存在**的服务 —— cordis 的 inject 是
**硬依赖**，任何一个服务缺失就整个插件不激活（CI 在 0.2.0-rc.2 基线上实锤过：
一度因为把 0.2.1 才有的服务写进 inject 而让插件在 0.2.0 上整体不激活）。
因此 0.2.1 才提供的服务（**后台任务** `jobController`、**权限档位目录**
`permissionPresets`、文件上传 `fileUploads`、附件存储 `attachments`）改为运行时经
`ctx.reflect.get(name, false)` 读取：**0.2.1-rc.2 上这些功能全部可用，0.2.0-rc.2 上
自动降级**（如后台任务端点返回 404、权限档位走内置目录），插件本体两种内核都能跑。
用 `GET /api/v1/debug/host-services` 可以查这台机器上哪些可选能力可用。

### 某些 DSH 构建缺少附件存储服务

DSH 的 cordis 注入属性（`ctx.attachments` / `ctx.fileUploads`）是惰性解析的：读取一个没有任何组件提供的服务会抛错。2.0.3 起改为**容错读取**——服务缺席时插件照常激活，只有真正用到该能力的接口返回可读错误：

- `ATTACHMENT_STORE_UNAVAILABLE`：拿不到 `ctx.attachments`，历史图片的字节无法读取。
- `FILE_UPLOADS_UNAVAILABLE`：拿不到 `ctx.fileUploads`，无法发送附件。

用户可见的后果：**如果这台机器的 DSH 不提供附件存储服务，会话历史里的图片会读不出来，但插件其余功能全部正常**；客户端会显示具体原因，而不是含糊的「图片不可用」。

## 常见问题

**安装后看不到「手机设置」**

入口在 DSH 设置里，标题为「📱 手机设置」。如果看不到，确认插件安装在 `web` profile，并在安装后**重启 DSH**（插件为进程内加载，不重启不生效）。

**桌面上找不到浏览或编辑文件的界面**

这是 2.2.0 的有意改动：独立页 `/dsh-workspace` 已删除，桌面端不再提供文件管理界面。请在手机 App 的文件页操作，或在会话里让 agent 用工具读写文件。

**“启用并创建配对”按钮不可用**

先添加至少一个授权根。如果刚修改过绑定 IP 或端口，还需要先保存监听设置。

**手机无法连接**

检查远程访问是否已启用，服务器防火墙和云安全组是否放行端口，以及 App 中填写的地址是否能从手机到达。不要填写服务器自己的 `127.0.0.1`。

**保存文件时提示冲突**

文件已经被其他窗口或程序修改。重新加载，合并需要保留的内容后再保存。

## 从源码构建

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm pack
```

`pnpm check` 覆盖类型检查、文档一致性与测试；当前测试集为 **134 个测试文件 / 1618 个用例**，外加 **9 个浏览器层用例**（Playwright 实测量出的计算样式，含 375px 窄屏契约）。本轮帧上限相关 WS 用例已通过；完整门禁以合并前 `pnpm check` 为准。

`npm pack` 的产物约 **0.64 MB**（v2.6.1 实测 669,434 字节，SHA-256 `9bf0189b…2cd35`）：2.2.0 删除独立页及其编辑器依赖、并关闭 source map 之后从 1.72 MB 降下来，之后随投影透传、权限 BFF 与五维加固小幅增长。

v2.5.0 在 DSH **0.2.1-rc.2** 上完成真机验证：14/14 宿主服务全部可注入、三个 jobs 端点实测通过、
权限档位目录返回内核真实三档。**当前开发基线**为上游 `dsh-v0.3.0-rc.1`
（tag `dsh-v0.3.0-rc.1`，commit `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`），兼容范围见上文 `engines.dsh`。
CI 覆盖 Windows、Ubuntu 和 macOS，内核档位为 `0.3.0-rc.1`（issue #36 起由两档 `0.2.x` 收成一档）。

**当前 HEAD（v4.0.0）的测试集**：137 个测试文件 / **1658 个用例**（`npx vitest run` 统计，另 3 skip）。v4.0.0 是破坏性大版本：三条契约按新名重做（REST 前缀 `/dsh-remote-bridge-api`、状态目录 `dsh-remote-bridge`、管理头 `x-dsh-remote-bridge-admin`）、取消设备权限/审计体系、退役 52 个 REST  operation；v3.0.3 收进会合令牌三平台（Gitee/GitHub/AtomGit）、按机器名+端口固定上报名、面板隐藏敏感展示（issue IL3GWH/IL3GQE/IL3GOC）；v3.0.2 收进 Timeline 只读投影面（新增能力位 `mobile-timeline-v1` 与 `timeline`/`timeline-updated` 两帧，issue IL00L4）；v3.0.1 收进 DS Bot 读写访问面与团队协作写端点（issue IL2S3S）、cloudflared 限流识别与针对性退避、iroh-serve Linux 改 musl 静态编；v3.0.0 把内核基线抬到 0.3.0-rc.1 并迁移三条端点（`models/catalog` / `models/initializeDefaultModel` / `desktopFiles/canOpen`），破坏性、只认新端点；v2.28.0 的语言联动与客户端申报（331 处双语文案、`message.locale`、`X-DSH-Client`、`[client-brief]` 注入）、v2.27.x 的翻译调用面与 REST 弃用登记、v2.20 的图片块投影与短 TTL 缓存都在这条线上（明细见 `docs/project/CHANGELOG-DEV.md`）。合并前的 `pnpm check` 是完整门禁。

**v2.16.0 的验证状态**：95 个测试文件 / **1073 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版把配置码升级成**有序候选列表**（`MOB-016`，issue IKX5K7）：一个 `DSH1:` 同时带隧道、LAN
与虚拟网地址，隧道排第一（隧道在家在外都通，老客户端只读 `endpoints[0]` 也能用），
「局域网优先」交给客户端探活排序（`dsh-Chat` Flutter/Harmony 已实现；历史 `dsh-companion` 已停止更新）。新增
`composeCandidates()`；`POST /manage/config/text` 支持 `includeTunnel: true`（**缺省关** —— 生成
文本是只读动作，不许它偷偷拉起公网入口）；`open_tunnel_config` 的回执改成要求模型把 `DSH1:`
那一行原样放到回复第一行（IKX5N7）。**真机**：dsh-Chat 已有会话里 `/tunnel` 直接回完整配置码；
新对话里 `/tunnel` 被当普通消息交给智能体是客户端那层的短路（dsh-Chat#IKX5MV），桥侧正常。

**v2.15.0 的验证状态**：95 个测试文件 / **1060 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版给 dsh-Go 加一块只读「接入」面板 + 状态条（`MOB-015`，详见上文「连接客户端」与
[API.md](docs/project/API.md)）：`package.json` 新增 `dshGo` 清单（原生插件协议 v1），新增
`src/host/dsh-go-panel.ts`，在 `apply` 尾部用 `ctx.inject(['dshGo'], …)` 注册并三层静默降级。
面板读数全部是视图绑定（值变了只推补丁），数据来源是 10 秒轮询 + 内容签名去重（设备/隧道变化
不在事件总线上广播）。唯一动作是复制接入信息 —— **没有任何写操作**，理由见上。清单与中英视图
均过 App 侧官方检查器（`sdk/plugin-kit/bin/check.mjs`）判「能显示」。**dsh-Go App 真机未联调**。

**v2.14.0 的验证状态（历史；当前基线见[「从源码构建」的测试集](#从源码构建)）**：93 个测试文件 / **1021 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版补齐 dsh-Chat 的队列管理与目标 activation（issue IKX1ZM）：新增 `session-queues` /
`queue-update` / `goals-get` 三帧与 `queue-item-updated` / `goal-updated` 两条推送（能力位
`mobile-queue-v1` / `mobile-goal-activation-v1`）。队列读会话投影 `inbox`（冷会话的内核
`session/state` 里 `queue` 是 `null`，投影才稳定），写代理内核 `session/updateQueue`；目标
activation 走内核 `goals/get`（投影故意不含这个字段），清除后带墓碑语义不闪回。顺带修掉一处
既有缺陷：goal 写的越权检查漏了 `await`，从来没有做过会话授权判定。未做：真机四步回归。

**v2.13.0 的验证状态**：92 个测试文件 / **1003 个用例**全绿、`typecheck`/`docs:check`/构建通过；
安卓真机跑通 15 项功能面。这一版把桥手抄的
**31 个内核语义入口**全部换成「内核端点 + 描述符驱动」，并新增 `kernel-call` 通用调用面
（14 条白名单端点，按 scope 与授权根两维把关，`dshrb-v1` 子协议下才生效）。

九阶段落地：帧词表收口（75/67/108）→ 描述符驱动的统一调用封装 → 3a/3b/3c/3d 四批换源 →
delta 收口与门面瘦身（629 → 304 行）→ 通用调用面 → 契约同步 → 补 11 帧 → 删 5 个死声明 →
`chat-adapter.ts` 2 110 行拆成装配根 + 六模块。另有完工检修（白名单第二维、幂等/超时/取消三修、
设备撤销即时生效）与两处 App 侧真机缺陷修复（设置保存丢 `op`、思考强度药丸被系统手势条吃掉）。
未做：审批卡真机实测（本部署 approval policy = never ask）、每批 REST 逐字段快照。
**v2.12.1 的验证状态**：82 个测试文件 / **858 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版修两处**实测出来的缺陷**，对外契约（wire schema / REST / Kotlin SDK）**零变更**，App 零改动。

**① 大文件上传不再把宿主内存吃爆（issue #23）**：给手机传一个 100 MiB 文件，桥所在进程
（= 宿主进程）的内存峰值实测涨到 **5.67 倍**（100 MiB → 567 MiB）—— 不报错、不掉连接、不留日志，
只是安静地把内存吃掉然后 OOM。根因是两处「全量化」：`src/host/ws-file-transfer.ts` 的
`uploadFinish` 校验完 SHA-256 后 `readFile(spoolPath).toString('base64')`，`src/host/bff-upload.ts`
的 `complete` 把每块 `readFile` 出来 `Buffer.concat` 再 `toString('base64')` —— 结构下限 ≈4.67N
（spool Buffer(N) + base64(1.33N) + 内核解码(N) + 校验用的第二份 base64(1.33N) + Uint8Array 拷贝(N)）。
内核其实早有**流式**入口 `ctx.fileUploads.uploadStream({ sessionId, data, signal?, name? })`
（底层 `attachments.saveFileStream` → 逐块写临时文件，内存有界），只是桥一直走 base64。
现在两个入口都改成「**先试流式、不能流式才回落 base64**」：100 MiB 实测峰值超基线
WS **327.1 MiB → 2.5 MiB**、REST **435.2 MiB → 46.6 MiB**。回落由**还握着字节的那一层**做
（WS 的 spool 文件、REST 的分块文件都能重读）；内核适配层拿到的是一次性 `AsyncIterable`，
读一次就没了，所以它只能报稳定 code `FILE_UPLOAD_STREAM_UNSUPPORTED`，不能自己回落。
流式 RPC 超时放宽到 10 分钟（默认 10 s 对大文件不够，但**不能**设成无限）。App 侧零改动：
`file-upload-completed` 帧字段与 `receiptId` / `attachmentId` / `bytes` 全部照旧。

**② 隧道工具不再静默消失（issue #22）**：IM 里让 agent「开个隧道」，工具在**模型可见列表里根本没有**，
插件日志里只有一行 warn。根因是 `src/host/im-command.ts` 的 `createTunnelTool` 把 `required: true`
（布尔）写在**属性节点**上，而内核 `ToolsService.register` 无条件调 `assertSupportedJsonSchema` ——
它只接受一个很小的子集，且 `required` **只能**出现在 `type:'object'` 节点上、顶层 `required` 必须是
**属性名字符串数组**。两条都违反 → 注册抛错 → 插件侧把失败吞成 warn → 工具消失。
现在属性节点去掉 `required`、顶层改成 `required: ['url','text','deviceName']`（三个返回值字段仍全必填），
形状落回内核接受的子集。

**真机复验未做**（两端都缺宿主环境）：内存实测走的是本仓真实上传链路 + 照实模拟内核落盘
（量 `/proc/self/status` 的 `VmHWM` 单调峰值，两条路各起独立进程、payload 分片读）；
隧道工具未在真机 IM 里调过一次。

**v2.12.0 的验证状态**：81 个测试文件 / **854 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版让**工具调用在实时路径上可见**：`assistant/chunk` 的 `tool-call-delta`（参数流式生成，
官方 preparing 态的数据源）与 `block-end` 的 tool-call 边界此前落进兜底分支被整帧丢弃，
`tool/call` / `tool/result` 两类会话事件同样丢 `event.data` —— 手机端工具行没有「准备调用」
阶段、失败没有内核错误分类（`ASK_CANCELLED` 被当普通失败）、结果只能靠防抖重拉历史才出现。
现在 delta 扩出 `kind:'tool-call'` / `kind:'tool-call-end'`（`callId`/`name`/`argumentsDelta`
宽容透传），新增 `chat.tool.call` / `chat.tool.result` 两类帧且 `event.data` 原样透传
（含 `error.code`）；exit code 不是协议字段（官方客户端从结果文本尾部标记解析，桥不动）。
同一开发线还补了 `chat.message.committed` 的 `hasReplyContent`：内核在工具执行**之前**就落库
只含 tool-call 块的 assistant 消息，一次带工具的回合会提交多条、只有最后那条带正文，客户端
据此区分「中途提交」与「最终回答」（判据与官方 `hasAssistantReplyContent` 逐字同义）。
五处契约面同步（API.md / asyncapi / INTERFACES / kotlin-sdk 注释 / CHANGELOG-DEV）。
「始终允许」键不做 —— 内核 `OUTCOMES` 无 `always`，官方 WebUI 也未接线。

**v2.11.1 的验证状态**：81 个测试文件 / **851 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版只改挂起提问的寿命语义（issue IKVP1Q）：`PendingQuestion.deadline` 随 delegate 状态走 ——
delegate 未决不设超时（两端同寿命，终结「电脑端有、手机端没有」），delegate rejected 才挂
10 分钟自愈线；审批侧超时不变。真机实测：REST 驱动提问挂起 11 分钟仍在（旧代码 10 分钟摘）、
手机冷启动后抽屉角标与会话内提问卡经 WS replay 自动出现、REST 答题后 agent 继续跑完。

**v2.11.0 的验证状态**：81 个测试文件 / **851 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版完成 DSH 0.2.2-rc.1 适配（#15–#19）：`session/attachment` 显式引用解析（P0-1）、
schedule 面翻新（远程 create/edit/`expectedUpdatedAt`/暂停恢复，P0-2）、inject 死引用清理
（P1-3）、`throughSeq` 类型对齐（P1-4），以及 P2 五件套（`session/wait` 长轮询、内置命令
词条、模型目录推送、附件元数据透出、schedule timing/target 透传）。兼容范围升为
`engines.dsh` 下限升到 `0.2.2-rc.1`（当时的上界仍是 `0.3.0`）。**真机复验未做。**

**v2.10.1 的验证状态**：81 个测试文件 / **841 个用例**全绿。这一版修两处：审批改为
「进入即委托 + 两端竞速」（#13，电脑端审批卡不再等 10 分钟超时）与 Cloudflare 隧道 create
的并发临时文件竞态（#11）。

**v2.7.1 的验证状态**：76 个测试文件 / **701 个用例**全绿、`typecheck`/`docs:check`/构建通过。
这一版只改 `src/host/dsh-0.2-bridge.ts` 的 `agentFor` 与对应回归测试，其余代码与 v2.7.0 逐字节相同。

**v2.7.0 的验证状态**：76 个测试文件 / 698 个用例全绿、8 个 Playwright 浏览器用例
（含 375px 窄屏契约）、`typecheck`/`docs:check`/构建通过。这一版的四项能力都在
DSH **0.2.1-rc.3** 隔离实例上**实跑验过**，不是静态推断：插件清单返回
`loaded: 14 / 16 / problems: 2`、模型目录里 `free:mimo-v2.6-flash-free` 带出
`ctx=1048576`、`reuseBlank` 的四种语义逐一验过、客户端 bundle 里能找到
`dsh-remote-bridge-plugins` 与 `sidebarRightTabs`。截图存于 `dsh-021cmp/shots/`。
兼容性核对本身也是实测：305 个包逐个 sha256 比对，285 个代码零改动、20 个有实质改动，
10 个硬依赖服务的提供方**全部**落在零改动名单，4 个 slot 全保留、删除 0。

## 项目信息

- 当前版本：`v4.0.0`
- **v3.0.0 是 DSH 0.3.0-rc.1 适配版（破坏性）**：内核基线抬到 `0.3.0-rc.1`，
  `engines.dsh` = `>=0.3.0-rc.1 <0.4.0`；**内核仍在 `0.2.x` 的部署请继续用桥 `2.28.0`，不要升到本版**。
  原因是 `0.3.0-rc.1` 把模型目录从 `session` 命名空间搬到 `models`、从 `SessionController` 搬到
  `modelController`（`session/modelCatalog` → `models/catalog`、`session/initializeDefaultModel` →
  `models/initializeDefaultModel`、`session/canOpenWorkspacePath` → `desktopFiles/canOpen`），
  本版**只认新端点、不做双端点回落** —— 回落只会把「版本不对」伪装成「模型目录为空」。
  `modelController` 不进 `inject`（inject 是硬依赖，缺席会让整个插件不激活），改走可选服务，
  缺席时模型视图与图片交接按保守分支降级。新增 `src/host/runtime-version.ts`：内核版本低于基线时
  **只打一条引导日志**，不参与功能判定（功能仍只由能力位决定）。
- **v2.9.0 是团队成员（子会话）可读版**：手机端的团队面板此前只能看到成员与子会话的名字，点开读不到
  任何内容 —— 因为 `sessions.list` 会把 `origin === 'subagent'` 的行整批滤掉（桥自己的
  `dsh-0.2-bridge.ts:2327`，注释写明「暴露出来只会得到点开就崩的行」），子会话 id 打 `/messages`
  必然 404；即使绕过可见性，内核 `validateAddress()` 也要求用
  `{ kind:'subagent', parentSessionId, childSessionId, mode }` 判别联合寻址，而非普通会话地址。
  这一版新增**受成员关系校验的只读窄口**
  `GET /api/v1/chat/sessions/{leadSessionId}/subagents/{subagentId}/messages`：授权两步 ——
  ① Lead 会话必须对设备可见（沿用 `requireSession`，规则一行不放宽）；② 成员关系必须由内核自己发布的
  投影背书（`subagentCatalog[].id` 或 `agentTeam.members[].id`）。两步都过才直读历史，刻意不再调
  `requireSession(subagentId)` —— 拆 `origin` 过滤会把「点开就崩」的行放回列表，放宽 `requireSession`
  等于给所有会话开后门，窄口的边界最清晰。只读（非 GET 一律 405），错误码 `SUBAGENT_NOT_FOUND`
  刻意不区分「不存在」与「不是成员」否则 id 是否存在就成了探测面。新增能力位 `subagent-history-v1`
  （必须独立于 `history-v1`，后者对子会话永远 404 探测不到）。同版复核了 DSH 0.2.1-rc.2 → rc.5：
  桥依赖的 19 个包中 18 个零差异，唯一差异是一行 KDoc 注释。
- **v2.7.1 是缺陷修复版**：内核 `sessionController.resolveAgent()` 返回的是 `{ agent }` / `{ error }`
  **包装对象**而非 Agent 本体（`dsh-api-session-controller/lib/index.js:365-368` 的 `liveAgent()` 与
  `:221-246` 的 `resolve()` 都是这个形状），桥此前把包装对象直接当 Agent 传给 `fileUploads.upload()`，
  内核读 `agent.session.header.origin` 就炸成
  `DSH_TYPEERROR: Cannot read properties of undefined (reading 'header')` —— 真机表现是
  「发文件永远 400/500，报错信息完全指不到原因」，附件上传与 agent preset 选择两条路径都挂在这里。
  现在识别包装形状、成功解出 `.agent`、失败原样抛 `.error`（保留内核稳定 code，「会话不存在」不再
  被压成「会话没在跑」），同时保留裸对象兼容。新增 3 条回归测试钉住三种返回形状。
- **v2.7.0 是对齐 DSH 0.2.1-rc.3 的能力提升版**：四项 —— ①模型目录补上 `contextWindow` / `maxTokens`
  （内核的 `ModelCatalogModel` 只有 id/name/description，容量得另走 `llm.resolveModelInfo`，桥按
  `provider + model` 缓存 10 分钟、失败不缓存、内核自己给了就不覆盖）；②插件清单多了右侧栏形态
  （成为 `SidebarRightTabDefinition` 提供方，DSH 0.2.1-rc.3 起该卡片可被 pin；rc.2 上正常显示但
  没有 pin 与 More 菜单，属预期降级）；③`POST /chat/sessions` 新增可选 `reuseBlank`，对齐 0.2.1
  桌面端「新会话回到那个工作区已有的空白会话」的语义，并跳过 preset 与请求不符的空白；
  ④设置页新增「插件」卡片（清单 / 启停 / 检查更新）与「打开插件列表」按钮（rc.2 无
  `pluginNavigation.openList`，故做特性检测而非版本判断）。
- **v2.6.1 是安全修复 + 设备身份版**：修掉一个**高危**问题 —— 供应商 `baseURL` 的三个入口
  （新建 / 修改 / 探测模型）此前不做任何校验，持有 `settings.write` 的设备可以把 baseURL
  指向自己的服务器，内核会带着**该供应商的真实 API key** 去请求 `/models`，等于凭据直接外泄；
  持久化变体更糟：改完 baseURL 之后正常聊天都会把 key 发过去。现在三道闸门（协议白名单、
  私网默认拒绝 + `allowPrivateProviderHosts` 显式放行、换 host 且已有凭据时必须同时给新 key），
  配对默认权限也从七档收到五档（不再默认给 `settings.write` 与 `files.delete`）。
  另修「设备名永远是『Android 设备』」：桥现在从 `X-Dsh-Device` 头（UA 兜底）识别平台与型号，
  自动把占位名换成「平台 · 型号」，并新增改名通道（手动改过的名字永不被自动覆盖）。
- **v2.6.0 是通用设置面 + IM 入口版**：新增「按插件划分的设置命名空间」两个端点（手机端照 schema 自建表单，新装插件无需改 App），以及「人已出门、电脑还锁着」时用 IM 一句话开隧道并收回配对配置的双入口（宿主命令 `/tunnel` + 工具 `open_tunnel_config`）；另加一键清理 N 天未使用设备、移除审计页，并把「激活期降级保护」补上（apply 尾部抛错不再拆掉整条插件上下文）。
- **v2.5.2 是全量完善版**：落地五维审计（安全/功能/性能/界面/按钮反馈）——含高危的
  `debug/host-services` 免鉴权信息泄露修复、限流双桶、广播背压、弱 ETag、审计保留策略等，
  并把「一键开隧道并生成令牌」做成同一次请求内搭车完成；隧道运行时管理面安全锁定，
  仅保留「停止隧道」出口，停止后自动恢复。v2.5.1 的安全模型（开隧道时 `/manage` 403、
  四层管理判据）保持不变，见 `docs/project/SECURITY.md` §管理面的信任边界。
- **v2.5.1 是安全修复版**：堵住「开隧道/反代后管理面免凭据对公网开放」的远程提权（`/manage/**`
  与回环 admin 头此前只按「TCP 来源是否回环」判定，而隧道转发进来的请求来源恒为 `127.0.0.1`），
  并修复 `.heif` 交接图必被只读路由 415 的问题。
- 作者：上游 [Hakunm](https://github.com/Hakunm)，本 fork 维护 [westanke](https://github.com/westanke)
- 仓库：[GitHub](https://github.com/westanke/dsh-remote-bridge) · [Gitee](https://gitee.com/westanke/dsh-remote-bridge)
- npm：[`dsh-remote-bridge`](https://www.npmjs.com/package/dsh-remote-bridge)（[国内镜像](https://registry.npmmirror.com/dsh-remote-bridge)）
- 许可证：[GNU Affero General Public License v3.0](./LICENSE)
- Android 客户端：dsh-companion（[GitHub](https://github.com/westanke/dsh-companion) · [Gitee](https://gitee.com/westanke/dsh-companion)），上游 [dsh-android-app](https://github.com/Hakunm/dsh-android-app) 的 fork；**已停止维护更新**，仅作历史参考
- 主要客户端仓：dsh-Chat（[GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat)），内含 Flutter 版（Android 1.0.62，含 iOS 通道与 HarmonyOS Flutter-OH 宿主）
