# 架构

## 组件

```mermaid
flowchart LR
  Web["DSH WebUI plugin"] --> Embedded["DSH same-origin route"]
  APK["dsh-Chat (Flutter: Android / iOS / 鸿蒙)"] --> Listener["Configurable workspace listener"]
  Embedded --> Router["Versioned API router"]
  Listener --> Router
  Router --> Auth["Pairing and devices"]
  Router --> Files["Authorized-root file service"]
  Router --> Chat["DSH ApiProxy and command adapter"]
  Router --> Settings["DSH settings and credential adapter"]
  Auth --> DB["node:sqlite state"]
  Files --> Disk["Authorized local roots"]
  Files --> Trash["Plugin trash data"]
  Chat --> DSH["ctx.apiProxy + ctx.agents + ctx.commands"]
  Settings --> DSH
```

包同时声明 `dsh.bundle` 和 `dsh.client`。Profile patch 插入一个 Host row；DSH client module scanner 从同一包发现 `./client`，因此安装者只需执行一次 `dsh plugin add`。

Web Client 使用独立的外部语言 store 跨多个 DSH slot React 根同步界面语言，默认值为 `zh-CN`。语言按钮切换 `zh-CN`/`en` 并写入浏览器存储；slot 注册会随语言变化刷新标签。（2.2.0 删除了独立页，原先「独立工作区同时更新文档标题和 `lang` 属性」这条行为随之消失。）

桌面端的「手机设置」**内联渲染在 DSH 自带设置页里**：入口是 `settings.section` 插槽（`id: dsh-remote-bridge`、`order: 2`，紧跟 pocket-relay 的「📱 手机访问」之下）。

为什么不套弹窗：早先的版本在设置页里放一个「打开手机设置面板」按钮，真正的设置藏在按钮后面的模态框里。用户点进去只看到一句话，直接问「其他的可以设置的东西那去了」—— **入口看起来是空的，因为内容在下一层**。设置页本身就是容器，把弹窗嵌进设置页是设计错误。所以 `PhoneSettingsBody`（导航栏 + 内容区，无对话框外壳）被抽出来，由设置页内联渲染；原先的 `shell.overlay` 弹窗链路、`WorkspacePanel` 与 `dsh-remote-bridge:open-panel` 事件已随之一并删除 —— 没有任何东西会再打开那个弹窗。

原先侧边栏 `sidebar.footer.action` 的齿轮按钮已删除：入口分散在侧栏图标和设置页两处会让同一件事有两个起点，现在远程访问、配对与客户端下载都收在设置页一处。面板现在是 **3 张主卡**（远程访问 / iroh 隧道 / 设备）+ **1 张默认收起的高级卡**（根目录，卡内四个分区）—— **不含文件树**：文件工作区已在 2.2.0 整体删除；下载入口在设备卡底部的下载二维码。历史沿革（旧七卡：根目录 / 远程访问 / 设备 / 识图 / 回收站 / 审计 / App 下载）见 CHANGELOG。

**独立页已于 2.2.0 删除。** 此前 `WorkspaceApp` 与 `AdminOverlay` 导出给 `/dsh-workspace`（移动 WebView、直链、故障排查），提供文件树与 CodeMirror 6 编辑器；现在 `src/standalone/`、`assets/workspace.html`、`src/client/editor.tsx` 以及 `workspace.tsx` 里的 `WorkspaceApp`/`DirectoryNode`/`CommandDialog`/`AdminOverlay` 全部移除，连同 8 个 `@codemirror/*` 与 `@lezer/highlight` 依赖。删除的理由是手机 App 的文件页已原生覆盖同一套能力，桌面上这个页面无人使用，却让发布包从 0.25 MB 涨到 1.72 MB。

**保留的是接口，不是页面**：`/dsh-workspace-api` 代理前缀与 REST 文件字节端点（`/roots/{rootId}/entries`、`/roots/{rootId}/content`）保留（4.5.x 起 `/roots` 清单与 `/roots/resolve` 改走 `/ws/mobile` 帧 `roots-list` / `root-resolve`），手机 App 靠它们管理文件；设置面板的 3 张主卡 + 1 张高级卡（四个分区）也都在。因此「桌面端没有文件管理界面」是产品取舍，不是接口退化。

`conversation.view` 插槽（会话内文件标签）不再注册。二维码来自 `src/client/app-qr.ts`（由 `scripts/generate-app-qr.mjs` 生成，勿手改）：以 data URL 内联 SVG，客户端零依赖、零网络请求，且指向 Releases **列表页**而非具体文件，所以发新版不必重新生成。

## 第三个展示面：dsh-Go 原生界面（v2.15.0）

桥对外的两个**设备协议面**（`/ws/mobile` 帧、老 REST）之外，v2.15.0 起多了一个**展示面**：
dsh-Go 的原生插件协议。它跑在宿主进程内 —— 插件在 `package.json` 的 `dshGo` 里声明条目，
在 `apply` 尾部用 `ctx.inject(['dshGo'], …)` 注册视图/数据/动作，App 的桥接服务调它们，本插件
不发任何 HTTP。所以它既不是新端点，也不新增鉴权面：**能看到的，是这台机器上的用户本来就能看到的
东西**（监听地址、接入地址、隧道状态、设备清单）。

这一面**只有一个动作**（复制接入信息），没有任何写操作。理由写在 `dsh-go-panel.ts` 头注释里：
远程访问的开关、配对、撤销都在 WebUI 的管理面鉴权之后，而 dsh-Go 连接的身份是「内核客户端」，
与本插件的设备表没有映射 —— 给它一个写按钮，就等于给所有 dsh-Go 客户端开了一个绕过管理面的后门。
数据用 10 秒轮询而不是事件，是因为设备/隧道的变化不在 `WorkspaceEventBus` 上广播，而为一个只读
面板改事件总线不划算。

## 图片交接的两半

纯文本模型发图时，图片在**发消息前**被换成「工作区文件 + 路径文本」（写盘见
`handoffImagesForTextOnlyModel`），落点由「会话工作目录 + 识图路径」推出。显示这条链路分两截：

| 谁 | 怎么拿到图 |
| --- | --- |
| 手机 App | `GET /api/v1/image-handoff?sessionId=…&name=…`（设备令牌 + `files.read` + 会话归属） |
| DSH WebUI | `GET /plugin/dsh-remote-bridge/raw?sessionId=…&name=…`（回环 + 同源 + 文件名白名单 + 字节自证） |

两条路都**不接受目录参数**：宿主按会话工作目录自己推出目录，用的是与写盘同一个
`sessionWorkspaceDir()`。WebUI 那条为什么不能并进 REST 前缀：`<img>` 带不了
`Authorization` 头，而 `/dsh-workspace-api` 上每个请求都要令牌或回环管理身份 ——
所以它是 `attachEmbeddedRoutes` 的第二个注册项，各有各的信任模型。

浏览器半边（`src/client/handoff.tsx`）由两截组成，缺一不可：Conversation Definition 把
「那条交接消息」变成 Chat store 里的一个节点；`conversation.chat.turnTail` 座位把它画出来。
座位选 Turn 尾而不是 Chat 节点，理由与 dsh-image-paths 一致：Chat 节点座位会把这个 kind 收进
**过程分组**，standard 模式一折叠，DOM 里有、肉眼没有；Turn 尾在独立成行的白名单内，
任何工作详情模式下都可见。解析只认**用户消息**里的行首标记（`🖼️ 图片 N` / `🖼️ Image N`），
助手正文、上下文注入、工具输出里引用的路径一律不渲染。

识图路径可在设置页修改（`settings.image_handoff_subdir`），交接写盘与两条读图路由都通过
getter 现读 —— 改完立即生效，不需要重启 dsh。

## 能力位与事件面（2026-10-17）

**客户端不再比版本号**。每条被接受的 WebSocket 连接，第一帧 `connection.ready` 都会带上
`bridgeVersion` 与**能力清单**（`src/host/capabilities.ts` 的 `BRIDGE_CAPABILITIES`；
清单与数量以源码为准，文档不抄数字——AGENTS.md §3.2）。这是架构级的取舍：

- 版本号回答的是「这份代码是什么年代的」，而客户端要知道的是「**这台服务端现在能做什么**」——
  同一个版本完全可能因配置差异关掉某条能力；
- 能力位是**对外承诺**：只增不撤，语义变更要升 `-v2`，且**每一项都必须能指出契约依据**
  （一条 OpenAPI 路径+方法，或一个 AsyncAPI 事件）—— `tests/capabilities.spec.ts` 会拿依据
  逐条去契约文件里核对，防止「文档说支持、契约里没有」；
- **只在客户端需要据此分支时才加位**。`seq` 语义单一化（ADR-0008）、订阅基线
  （`chat.session.snapshot`）、交付物事件（`chat.deliverables.presented`）都**没有**加位 ——
  客户端收到就用、没有就晚一点，不存在分支。

同期补齐的事件面（都在 `API.md` 有专节）：

| 事件 | 作用 |
|---|---|
| `chat.session.snapshot` | **订阅基线**：`cursor` 是这条订阅接增量的起点，客户端据此判断「REST 拉取」与「WS 订阅」之间有没有漏事件。**不带正文**（双通道会造出两份基线，先后无法保证） |
| `chat.deliverables.presented` | 交付物的**实时**通知（历史里它一直原样透传，客户端文件卡片早已在读） |
| `chat.approval.requested` / `chat.userQuestions/requested` | 连接建立时**只补推给这一条连接**仍待处理的交互，`data.replayed = true` |
