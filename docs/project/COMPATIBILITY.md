# 兼容性

## 运行矩阵

| 组件 | 支持范围 | 验证方式 |
| --- | --- | --- |
| Node.js | `^22.19.0 || >=24.0.0` | CI 22.19 和 24 |
| DSH | `0.3.0-rc.1` 起（`engines.dsh` 声明 `>=0.3.0-rc.1`，含 `0.4.0-rc.1` 及后续）。**`0.2.x` 内核不再支持，请继续用桥 `2.28.0`** —— `0.3.0-rc.1` 把模型目录从 `session` 命名空间搬到 `models`、从 `SessionController` 搬到 `modelController`（issue #36），桥按破坏性变更处理，不做双端点回落；`0.4.0` 的 `Workspace.path` 移除、`session/search`→`session/searchStream`、`session/page` 移除、`workspace/follow` environments 已按运行时能力适配 | tarball profile 安装、配置组合和真实启动；CI 内核档位 `0.3.0-rc.1` 与 `0.4.0-rc.1`（0.4.0-rc.1 已本地单测/类型验证，真机激活待验） |
| Windows | Windows Server 2022 / Windows 11 | `windows-latest` |
| macOS | GitHub 当前 macOS runner | `macos-latest` |
| Linux | Ubuntu 当前 LTS runner | `ubuntu-latest` |
| Android | Android 7.0（API 24，Flutter `minSdk`）及以上；compile/target SDK 36 | 真机装机（vivo / 华为）、签到与聊天端到端；CI `flutter analyze` + `flutter test` |
| dsh-Chat | Flutter `app/`：**当前 3.4.x**（Android；iOS 由 GitHub Actions 出未签名 IPA；HarmonyOS 走 Flutter-OH 同一套 Dart 代码） | 与 bridge **≥ 4.5.2** 配合（局域网 / 公网隧道 / iroh 三路、三档语言、`X-DSH-Client` 简报）；鸿蒙与 Android 均真机验证 |
| dsh-Go | 原生插件协议 `v: 1`；开发基线 App `1.2.0+1`（清单未写 `minApp`，桥接按自身能力裁决） | 清单与中英视图过 App 侧 `node sdk/plugin-kit/bin/check.mjs`；**真机联调待实测** |

dsh-Chat 的协议基线为 bridge ≥ 2.10.0（协议 v3，子协议 `dsh-mobile-v1`），Android 产物名 `dsh-Chat-v<VER>.apk`；下载页见 [GitHub Releases](https://github.com/westanke/dsh-Chat/releases) · [Gitee Releases](https://gitee.com/westanke/dsh-Chat/releases)。收录本身不新增协议能力，也不代表上表之外已完成实测。

### dsh-Go 原生界面（v2.15.0 起）

`dshGo` 清单缺失 / 协议版本不认识 / `ctx.dshGo` 不可用时，**插件其余部分完全照常**：面板与状态条
只是不出现（`attachDshGoPanel` 三层静默失败，`apply` 不抛错）。反过来，老版本本插件（< 2.15.0）
没有 `dshGo` 字段，dsh-Go 只是看不到这个面板，不影响任何既有客户端。

**2.18.0 起两处加法**（都对老 App / 老插件是可选能力）：① 清单新增 `assets: './assets'` 与
面板里的两张 `asset:` 二维码（协议 v1 的 `image` 节点）；App 不认识 `assets` 或取不到资产时，
面板其余部分照常渲染 —— 图掉一张不影响读数。② 面板多一个 `enable` 动作，返回值是协议 §5 的
`command` 效果（`/remote`）：App 若忽略 `command`，按钮点下去只是没反应，**不会**误改监听状态
（写操作本来就不在面板里）。

### 多路配置码（v2.16.0 起）

短码里的地址列表变成**有序候选列表**（隧道在前 + 本机 LAN / 虚拟网）。
对老客户端是**加法**：它们读 `endpoints[0]`，而 `[0]` 恒为隧道地址（隧道在家在外都通）；
不会出现「老客户端拿到一条用不了的 LAN 地址」的情况。会探活的新客户端（历史 `dsh-companion`，已停止更新）
按 `EndpointSelection.rank` 排序：LAN 延迟 ≤ 最快 ×1.5 即优先，其余按延迟。

`dsh-Chat` 已实现探活排序（`app/lib/bridge/endpoint_select.dart`：LAN / 虚拟网 / IPv6 / 隧道四类识别、
2.5s 并发探活、按延迟与偏好挑选，`app/lib/bridge/host_connect.dart` 逐条回落），`MOB-017` 已完成。`POST /manage/config/text` 的 `includeTunnel` 是新字段，
老客户端不传即维持旧行为（只探测本机网卡）。

## 协议面与弃用迁移矩阵（2026-11-20 起）

桥的**第一协议面**是 `/ws/mobile` 的双向帧（子协议 `dsh-mobile-v1`；`dshrb-v1` 另开通用内核调用面）。
`/api/v1` REST 与 `/api/v1/events` 广播 WS 是**老协议**：已冻结、只减不增、逐步下线。
规则见 [AGENTS.md](../../AGENTS.md) §1.1，逐端点表见 [API.md](API.md) 的「协议面状态与弃用表」。

| 项 | 现状 | 最早移除 |
| --- | --- | --- |
| REST 已弃用端点 **47 个** + 有帧替代的活跃端点 **5 个**（工作区写、子会话历史、会话模型别名） | 3.0.x 已从 `openapi.yaml`、路由 handler 与文档中一并删除，旧路径返回 404；替代帧逐条见 [API.md](API.md) §1。迁移窗口已随 3.0.0 结束 | **已移除（3.0.x）** |
| REST 暂缓删除 **2 个**：`POST /chat/sessions/{sessionId}/messages`（大消息）、`GET /settings/namespaces` | 3.0.x 已删除，改走 `message-open`/`message-chunk`/`message-finish` 与 `settings-namespaces` 帧 | **已移除（3.0.x）** |
| `GET /roots`、`GET /roots/resolve`、`GET /debug/host-services`、`/trash`、`/trash/{id}/restore`、`GET`/`PATCH /settings/plugins` | 4.5.x 已从 `openapi.yaml`、路由 handler 与文档删除，旧路径返回 404；替代帧 `roots-list` / `root-resolve` → `root-resolved` / `host-diagnostics` / `trash-list` / `trash-restore` 与插件帧或 `kernel-call`（见 [API.md](API.md) §1） | **已移除（4.5.x）** |
| `/api/v1/events`（广播 WS，非 SSE） | 只作 `/ws/mobile` 断线兜底 | 不早于 3.0.0，与 REST 同步评估 |
| 例外（`/manage/*`、图片与裸路由、roots 字节读写 `entries`/`content`、附件字节、`healthz` 探针、配对交换与 auto-pair） | 没有帧等价物，或 HTTP 语义本身就是需求，保留；roots 清单/解析与 debug 探针已改走帧，设置面/子会话历史/工作区写已随本次删除出表 | 不计划移除 |

**已发布客户端的现状**：`dsh-Chat` 已接 `dshrb-v1`，是当前唯一在更新的客户端；历史 `dsh-companion`
（已停止更新）v2.2.x 曾以帧为主、REST 仅回落。本次删除前已确认 `dsh-Chat` 主路径不再调用被删端点
（历史 `dsh-companion` 安装不作为阻塞，见 `AGENTS.md` §3.5）。2026-12-29 复核发现 `dsh-Chat` 里仍保留
5 处**对已删端点的死回落**（`PATCH /chat/workspaces/{id}`、`GET /chat/sessions/{id}/questions`、
`GET /chat/sessions/{lead}/subagents/{id}/messages`、`agent-presets`、`settings/plugins`），一律返回 404，
已在 `dsh-Chat` 侧同步删除；桥侧 `openapi.yaml` 登记的 7 条路径全部为永久例外（见 `API.md` §3）：`/healthz`、`/pairings/exchange`、
`/devices/auto-pair`、`/roots/{rootId}/entries`、`/roots/{rootId}/content`、`/image-handoff`、
`/attachments/{attachmentId}`，没有可继续下线的 REST。

当前 npm 上的旧版 DSH 包存在未发布的内部依赖，独立插件开发仓库设置 `auto-install-peers=false`；插件不在运行时导入这些包，而由已启动的 DSH Host 通过 Cordis service 注入 `apiProxy` 和 `webServer`。

Windows 11 / Node 24.18.0 已完成本地全套验证。GitHub Actions 已配置 Node 22.19/24 核心矩阵、三系统 tarball profile 安装、Ubuntu DSH 真实启动和 JDK 17 SDK 编译；远程仓库创建后才能取得 hosted macOS/Linux 结果。

## 网络监听

- Windows、macOS 和 Linux 均通过 Node `net` 数值地址语义绑定 IPv4/IPv6；指定地址必须属于本机接口；`::` 表示全部接口（双栈），`0.0.0.0` 会被归一成 `::`（2026-12-06 起所有平台一致，见 `PITFALLS.md`）。
- Linux 非 root 服务建议选择 `1024–65535` 端口；低端口可能因 `CAP_NET_BIND_SERVICE` 缺失而失败并回滚。
- Docker/Podman 中的绑定只作用于容器网络命名空间，仍需通过 Compose `ports` 或启动参数发布所选端口。
- 云服务器还需在主机防火墙和云安全组中允许所选 TCP 端口；插件不会自动修改防火墙。

## 文件系统规则

- Windows：保留盘符和 UNC 根，wire path 禁止盘符、UNC、反斜杠、冒号、尾随点/空格和保留设备名。junction/reparse point 不得作为穿透路径。
- macOS：不更改真实 Unicode 文件名，不假设大小写敏感或不敏感。
- Linux：保持大小写和权限位，处理 symlink、挂载点及 `EXDEV`。
- 所有平台：路径逐段 `lstat`；内容保存的临时文件与目标同目录；跨卷回收执行复制、摘要校验、清单提交和源删除。

Node 标准库没有跨平台 `openat`/目录句柄相对文件操作，逐段检查与最终操作之间仍存在本机并发改名的窄 TOCTOU 窗口。插件不是恶意本机管理员或同权限进程之间的隔离边界；该残余风险记录在安全模型中。

客户端为 Flutter（`app/`，Android / iOS / 鸿蒙同一套 Dart 代码）。HTTP/HTTPS 都可连接；HTTP 需显式 cleartext 网络配置并持续显示风险提示。Android 真机（vivo V2080A、华为 Mate X6 鸿蒙）已验证发布版通过 HTTP listener 配对、恢复与聊天；iOS 目前只出未签名 IPA，实机矩阵仍待扩大。手机 / 平板 / 折叠屏按 `MediaQuery` 宽度自适应，Android 7.0 以下不承诺支持。
