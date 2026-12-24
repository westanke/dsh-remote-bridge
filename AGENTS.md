# AGENTS.md — dsh-remote-bridge 工程宪法

> 本文件是每次会话**必然读到**的那份约定。规矩写在这里，不靠记忆、不靠口头。
> 与姊妹仓库 `dsh-companion` 的 `AGENTS.md` 同源同制度（2026-10-15 一起立），
> 但按本项目（DSH 服务端插件 / TypeScript）的特色裁剪——**两边职责不同，不要照抄**。
> **`dsh-companion` 已停止更新（2026-11-28）**：本文件中与它对照的条款只作历史参考，
> 不再要求与它同步；当前唯一在更新的客户端是 `dsh-Chat`。
>
> **体积纪律**：本文件只写**命令、契约、触发词与一两行的铁律**；
> 「说不清、要摆证据」的内容一律进 `docs/project/`（坑位 → `PITFALLS.md`，
> 设计 → `decisions/`），这里只留指针。超长会被静默截尾，读者就丢了末尾的规矩。

---

## 0. 一分钟上手

| 我想… | 先读 |
|---|---|
| 知道现在到哪了 | `docs/project/STATUS.md` → `ROADMAP.md` |
| 知道某文件/目录干什么、新文件该放哪 | `docs/project/STRUCTURE.md` |
| 知道某模块导出什么、接口签名长什么样 | `docs/project/INTERFACES.md` |
| 知道某个接口长什么样 | `docs/project/API.md` + `docs/api/openapi.yaml` + `docs/api/asyncapi.yaml` |
| 加新能力 / 改协议面 | **先读 §1.1**：新能力只进 `/ws/mobile` 帧，REST 只减不增 |
| 知道为什么这么设计 | `docs/project/ARCHITECTURE.md` → `docs/project/decisions/`（9 条 ADR） |
| 改 wire schema | 先改 `API.md` + OpenAPI + AsyncAPI + Kotlin SDK + 测试，**再**改实现 |
| 改代码前避坑 | `docs/project/PITFALLS.md`（名字 = 触发词 = 锚点） |
| 发版 | `docs/project/RELEASE.md` |
| 某功能「一直不工作」 | `docs/project/RETRO-question-card.md` 的「该记住的」一节 |

> **本文档目录是开发事实来源**。聊天记录可以帮助讨论，但不得替代这里的状态、接口和决策记录。
> **调查报告**：所有与桥相关的调查一律写到仓库根 `调查报告/`（该目录已在 `.gitignore` 里忽略，不纳入 git），不要再散落到工作区根目录或 `文档归档/`。

---

## 1. 本项目是什么（一句话与边界）

- **定位**：把 DSH 内核的私有 remote 协议翻译成**两个对外协议面** —— `/ws/mobile` 的双向帧
  （**新能力的唯一落点**，WS 优先）与版本化 REST `/api/v1`（**老协议，逐步下线**，只服务已发布客户端）；
  同时在 DSH WebUI 设置里提供「📱 手机设置」面板（**只做设置**：主列表 3 张卡
  —— 远程访问 / iroh 隧道 / 设备，加默认收起的「高级设置」组 1 张（根目录），
  见 `docs/project/STRUCTURE.md` 的 `client/cards/` 一节）。
- **起源**：历史上 fork 自 `Hakunm/dsh-workspace` v1.0.0（AGPL-3.0），现已独立演进、
  与该项目基本无关联；`dsh-workspace` → `dsh-remote-bridge` 是完成已久的改名。
- **与谁配**：当前唯一在更新的客户端是 `dsh-Chat`。历史 Android 客户端 `dsh-companion`
  （**已停止更新**）曾要求 bridge ≥ 2.3.7；客户端会解析 `connection.ready` 的能力位做**运行时**探测
  （见 `src/host/capabilities.ts`），因此「最低版本」是**安装门槛**，不是功能判据。
- **并列收录**：`dsh-Chat`（Flutter `app/`，Android / iOS / 鸿蒙 Flutter-OH；协议基线
  bridge ≥ 2.10.0、子协议 `dsh-mobile-v1`）。它与历史客户端 `dsh-companion`（已停止更新）连同一个桥，下载入口在设备卡底部的下载二维码。
- **不做什么**：不跑内核、不做移动端 UI 适配。
  WebUI 的移动端适配是 `dsh-web-mobile` 那条线，**与本项目的「手机设置」面板不是一回事**——
  我们的面板是给原生客户端配套的**桌面端设置入口**，不与它竞争。

### 三条对外契约（3.x 起按新名重做，不保留旧名）

| 契约 | 位置 | 口径 |
|---|---|---|
| REST 前缀 `/dsh-remote-bridge-api` | `src/host/server.ts` | 3.x 起由旧名 `/dsh-workspace-api` 改来，**不考虑向前兼容**；配对客户端须同步升级 |
| 状态目录 `dsh-remote-bridge` | `cordis.patch.yml` | 3.x 起由旧名 `dsh-workspace` 改来；旧目录数据不自动迁移，升级前自行备份 |
| 端口默认 `3090` | `src/host/config-text.ts` | 客户端示例与 DSHA 生态都认它；改要双站文档同步 |

> 用户 2026-12-17 定：插件改名多个版本后仍留旧名，3.x 起**不再保留** `/dsh-workspace-api`
> 与状态目录 `dsh-workspace` 旧名。管理头 `x-dsh-remote-bridge-admin` 由本仓 client 写入、
> 桥 host 读取，已同批改名。页面 `/dsh-workspace`（2.2.0 已删）与 REST 前缀是两回事。

### 1.1 两个协议面：帧是唯一落点，REST 只减不增（2026-11-20 用户定）

桥对外**只有两个设备协议面**，新能力只进新的那个：

| 面 | 长什么样 | 状态 | 权威契约 |
|---|---|---|---|
| **移动端网关（新）** | `ws://HOST:PORT/ws/mobile`：客户端发 `{type:…}` 帧、服务端回 `{kind:…}` 帧，`hello` 携带能力位；子协议 `dsh-mobile-v1`，`dshrb-v1` 另开通用内核调用面 | **首选；新能力的唯一落点**。v2.8 起 | `docs/api/asyncapi.yaml` + `API.md` §移动端网关 |
| **REST（老）** | `http://HOST:PORT/api/v1` | **老协议，逐步下线**：已冻结，只减不增 | `docs/api/openapi.yaml` + `API.md` |
| 事件流（老） | WebSocket 广播通道 `/api/v1/events`（不是 SSE；帧形 `{id,type,time,data}`） | 老协议；只作 `/ws/mobile` 断线/降级的兜底 | `docs/api/asyncapi.yaml` |
| 管理面 | `/manage/*`（仅回环） | 永久保留，不是设备契约 | `API.md` |

**四条铁律**：

1. **新能力 = 帧 + 能力位**，不再新增 REST 路径。要加 REST，必须先在 issue 里说明
   「为什么做不成帧」（例：浏览器 `<img>` 直连、只有 HTTP 语义的服务）。
2. **REST 只减不增**。能换成帧的端点，按**三步弃用**走（另在 `CHANGELOG-DEV.md` 记一句）：
   `openapi.yaml` 该 operation 标 `deprecated: true` → `COMPATIBILITY.md` 写替代帧与最早移除版本
   → `API.md` 的「协议面状态」表登记。**最早移除版本 3.0.0**（弃用至少要跨一个 minor，让已发布
   App 有迁移窗口）。
3. **换不掉的必须登记为例外**，不许默认永远保留：浏览器直连只读图片路由、`/manage/*`、
   没有帧等价物的读面（后台任务、待处理审批/提问列表、子会话历史、附件字节）、
   `ADR-0010` 的 4 条永久留桥。例外清单在 `COMPATIBILITY.md`。
4. **客户端先帧、后 REST**。回落只允许两个条件：连不上 WS，或对端老桥回 `NOT_IMPLEMENTED`；
   回落路径必须能说清是哪一种（`API.md` 的「内核可选服务与 REST 兜底」是范例）。

**能力位与传输解耦**：`<能力>-vN` 只增不撤；同一个能力从 REST 迁到帧**不重命名**能力位，
只把 `tests/capabilities.spec.ts` 的 `EVIDENCE` 从 OpenAPI 路径改为 AsyncAPI 帧（两侧都认）。

**给客户端的弃用表**在 `API.md`「协议面状态」；**版本口径、例外表与迁移矩阵**在 `COMPATIBILITY.md`。

---

## 2. 命令（本地唯一可信口径）

```sh
bash scripts/release.sh   # 一键发版：门禁→npm 打包→tag→双推→两站 Release→npm 发布→全渠道回读
bash scripts/push-all.sh  # 手工推送：Gitee 主 + AtomGit 备（GitHub 从站自动同步，不用手推）
bash scripts/setup-remotes.sh  # 整理三远端命名（幂等）
pnpm check          # typecheck → test → docs:check → build（提交前跑这个）
pnpm test           # vitest run
pnpm typecheck      # tsc --noEmit
pnpm docs:check     # 文档一致性（12 必需文档 + ROADMAP 状态 + STATUS 引用 + ADR 索引 + 根 README 双站与 CHANGELOG + patch inject 对齐 + 目录/接口锚点双向）
pnpm build          # clean + tsdown
pnpm test:e2e       # playwright
```

**铁律**：
- **提交前跑 `pnpm check`**，不是 `pnpm build`。`build`（tsdown）**不查类型**——
  见 `PITFALLS.md` §build 不查类型（`RETRO-question-card.md` 坑 B 的实锤）。
- 发版前**必须先 dry-run 一次**：`npm pack` / `npm publish --dry-run` 会触发
  `prepack → pnpm check`，那是发布前最后一道闸，比单独 `build` 严格得多。
- 产物用 `npm pack --pack-destination artifacts`，**不用 `pnpm pack`**——
  目的是让本地产物与 npm 上那份的 shasum/integrity 哈希一致（`RELEASE.md` 新规矩）。
- **发版时 git 与 npm 必须同批**：只推 git + 建 Release 不算发完，`npm publish` 是同一件事的一部分。
  一键脚本 `scripts/release.sh` 已把两者串起来并逐步回读——**别再手敲清单，会漏**（v2.4.2 漏过一次）。
- `docs:check` 有**四段**：`docs/project/` 的必需清单式校验（12 份文档 + ADR 索引齐全，
  新增文档不会让它红）；根 **README 双站 + CHANGELOG** 的关键口径校验
  （内核版本范围双语一致且对上 `engines.dsh`、当前版本对上 `package.json`、变更记录有当前版本条目）；
  以及 **`cordis.patch.yml` 与 `src/index.ts` 的 inject 双向对齐**（见 `PITFALLS.md`
  §patch 的 inject 覆盖插件 inject —— 漏一项服务就读不到，报错与「内核没这服务」一模一样）。
  **第四段**（2026-10-21 加）是 `STRUCTURE.md` / `INTERFACES.md` 的**双向**锚点校验，
  见 §3.4。
  注意 `requiredDocs` 里的 `README.md` 指的是 `docs/project/README.md`（文档索引），
  与仓库根的对外 README 不是一份 —— 前者归 ADR 索引查，后者归第二段查。

---

## 2.5 开工口径：先 issue，再动手（2026-10-31 用户定）

**改 bug、加新功能之前，先在仓库开一条 issue，然后再写代码。**

- issue 里写清：现象或需求、影响面、打算怎么做、怎么验。**不给方案的 issue 不算数** ——
  它是给自己看的工单，不是写给别人的祈使句。
- 单行注释级别的修复、纯文档订正、纯格式调整**不需要 issue**。判据是：**这次改动会不会
  改变用户可见的行为或对外契约**，会才需要。
- 提交信息里带 issue 编号（`fix(...#12)` / `feat(...#13)`），让「为什么改这行」能从
  `git blame` 一路走到动机，而不是停在一个只有作者懂的提交标题上。
- 关闭 issue 时把验证结果贴进去（跑了什么、看到什么）。**「已修」不是证据**。

**为什么是这条规矩**：这个仓的改动从来不只影响一个客户端 —— 桥的端点是 App 的契约，
事件是 SDK 的契约。先写 issue 逼自己把「影响到谁」说清楚，比事后在 PR 描述里补理由便宜。
更实际的一条：`git blame` 到一条没有任何背景的提交时，唯一能做的判断是「删了重写」；
有 issue 的改动才敢被人改。

> 用户 2026-10-31 原话：「给仓库宪法加个要求，改bug增加新功能前先发个 issue。」

---

## 3. 架构纪律

### 3.1 分层与边界

```
src/host/            ← 宿主侧：router / chat-adapter / dsh-0.2-bridge / database /
                       file-service / settings-adapter / plugin-inventory / image-handoff / server
kotlin-sdk/          ← 给 App 的 SDK（与 wire schema 同步变更）
docs/api/            ← OpenAPI + AsyncAPI（wire schema 的权威）
```

- **wire schema 是跨仓契约**：改它必须同步 `API.md` + `openapi.yaml` + `asyncapi.yaml`
  + `kotlin-sdk` + 合约测试，五处一起。只改实现不改 schema 文档 = 下游 SDK 静默失配。
- **`src/host/dsh-0.2-bridge.ts`（约 1 790 行）是适配层，不是业务层**：它重建 0.1.x 的
  `apiProxy` 面容（0.2.x 起 `@deepseek-ai/dsh-host-apiproxy` 被
  `@deepseek-ai/dsh-api-gateway` 替换，Cordis 服务名 `apiProxy` → `typertGateway`，
  0.2.x 上**没有任何东西再提供 `apiProxy`**）。适配代码见下节 `@patch` 制度。
- 路由鉴权分两类：`/dsh-workspace-api` 前缀上的请求要**设备 token 或 loopback admin**；
  另一条不能并进该前缀（`server.ts:320` 注释）。
- **「loopback admin」不是「来源是回环」**（2.5.1 起）：判据是四层（隧道未运行 / 无转发头 /
  `Host` 回环 / socket 与 Origin 回环），实现在 `auth.ts` 的 `adminRefusal`，
  `requireAdmin` 与 `principal({allowAdmin})` **共用同一份**。改它必须同时看这两条路径，
  并跑 `tests/admin-loopback-escalation.spec.ts`。见 `PITFALLS.md` §隧道让回环判据失效。

### 3.2 债务台账（只许收紧）

台账放 `docs/project/TECH-DEBT.md`：

- 每条含：位置、为什么是债、清账阶段。
- **只许收紧**：债务消失，同一提交里删条目（自证非空转）。
- 当前行数预算：**600 行/文件**（TS 单文件心智负担低于 Kotlin，故比历史 companion 的 800 更紧；该仓已停止更新）。
  基线在册（**以 `docs/project/TECH-DEBT.md` 为准，这里只给大致量级**）：
  `dsh-0.2-bridge.ts` ≈1 790、`router.ts` ≈1 250、`chat-adapter.ts` ≈1 370。
  > 不要把精确数字抄进本文件：2026-10-17 就发生过「AGENTS 与 TECH-DEBT 各自记着半年前的
  > 行数、三个文件全部对不上」的事。数字只有一个事实来源。
  > 这三个是**已登记的债，不是许可**。新增超预算文件必须先入台账再写码。

### 3.3 兼容补丁四要素（`@patch`）

凡因 DSH 内核/上游行为而写的适配代码（本项目的重灾区就是 `dsh-0.2-bridge.ts`），
必须在源码里自报四要素：

```ts
// @patch
// id: short-kebab-id
// for: 适配什么（内核哪个服务/哪一代）
// why: 为什么不能用正规写法（没理由 = 债务）
// until: 什么条件达成就能删（如「上游恢复 apiProxy」）
// test: 哪个测试盯着它（必须真实存在）
```

- `test` 指向的测试**必须存在**——这条**已可机检**：`tests/patch-discipline.spec.ts`
  会校验五要素齐全、`test` 里的文件与**用例名**都真实存在（含下限断言防「零解析被当成零问题」）。
- 没有 `@patch` 的适配代码 = 没人认领的补丁，后来者不敢删，只会在上面继续堆。
- 本项目已有先例可照：`cordis.patch.yml` 的 patch 行、`DSH-0.2-COMPAT.md` 的适配说明。

### 3.4 目录结构与接口说明的同步纪律

用户要求（2026-10-21）：「加目录结构与接口说明，方便 AI 阅读改代码，**后期改代码要同步改**。」
「请记得同步」没有门禁等于没写（README 双站漂移就是这么漂了三版），所以它是**机检**的。

| 改动 | **同一提交**内必须同步 |
|---|---|
| 新增 / 移动 / 删除 `src/` 下的 `.ts` / `.tsx` | `docs/project/STRUCTURE.md` 的 `<!-- structure-check -->` 锚点 |
| 改导出符号名、签名、搬模块 | `docs/project/INTERFACES.md` 的 `<!-- interfaces-check -->` 锚点与正文 |
| 加 / 改 / 删 REST 路由或流事件 | `INTERFACES.md` §2/§3 + 上面 §3.1 的 wire schema 五处 |
| 新增一类文件（测试 / 脚本 / 文档） | `STRUCTURE.md` 的「新增东西放哪里」表与对应小节 |

门禁是**双向**的，`pnpm docs:check` 的第四段：

1. **文档 → 源码**：锚点里的路径必须存在且类型对得上（`file` / `dir`）；
   `INTERFACES.md` 锚点声明的标识符必须真能在指出的文件里 grep 到。
2. **源码 → 文档**：`src/` 下每个源文件都必须登记在 `STRUCTURE.md` 锚点里。
   这条才是「新增文件必须同步文档」的兑现 —— 只查第一向的话，新文件根本不会被发现。
3. **下限断言**：锚点解析出的条目数低于阈值（STRUCTURE < 30 / INTERFACES < 25）时**直接红**，
   报「表格格式可能变了」。防的是「解析失败 → 两个集合双双为空 → 被当成一致」的假绿。

**铁律**：
- **先改文档再提交，不允许「下个提交补」**。门禁红着提交等于把红转给下一个人。
- 明细只写在 `STRUCTURE.md` / `INTERFACES.md` 一处；本文件**不抄文件清单和签名**
  （抄了必然漂，见 §3.2 行数那段的教训）。
- 锚点区的标题与标记是**机器契约**，改格式要同批改 `scripts/check-project-docs.ts`。

### 3.5 协议演进的施工口径

方向与铁律在 §1.1，这里只写「动一次要改哪几处」——**不要在 issue 里重新论证方向**。

**弃用一条 REST**（同一提交四件事，缺一件就是「口头弃用」）：

1. `docs/api/openapi.yaml`：该 operation 加 `deprecated: true`、`x-dsh-replaced-by: <帧名>`、
   `x-dsh-removal-not-before: '3.0.0'`；
2. `docs/project/API.md` 的「协议面状态」表加一行（替代帧、最早移除版本、登记成例外的要写理由）；
3. `docs/project/COMPATIBILITY.md` 的迁移矩阵同步；
4. `docs/project/CHANGELOG-DEV.md` 的「未发布」段写一句「REST `X` 已弃用，改用帧 `Y`」。

**移除一条 REST**：只许在大版本（≥ 3.0.0），且三条前置缺一不可 —— `ROADMAP.md` 已公告至少一个
minor、`openapi.yaml` 里 `deprecated` 已存在至少一个 minor、`dsh-Chat` 确认不再调用。历史客户端
`dsh-companion` 已停止更新，它的旧安装不再作为移除阻塞。**「发了公告」不等于「没人用」**：动手前在
`dsh-Chat` 侧 grep 确认，再跑一遍 `pnpm test`。

**新增一帧**：§3.1 的五处同步 + 能力位（`src/host/capabilities.ts`）+ AsyncAPI 的
`MobileClientFrame.type.enum`（`docs:check` 的帧对账会红）+ `INTERFACES.md` §3.5。

**判断「换得掉」**：客户端已有帧路径，且帧的授权、上限、错误语义与 REST 等价。不等价就登记例外，
不要为了「端点数量好看」硬换 —— 换出功能缺口比多留一条端点贵得多。

**为什么有这条**：`API.md` 原来的「WS 优先，REST 兜底」只说了运行时取舍，没说**长期方向**，
于是每次「加个端点吧」都像低成本选项，两年后就是两套并行契约各自漂移。§1.1 把默认值定死，
这一节保证它可执行：**弃用 = openapi + API.md + COMPATIBILITY + CHANGELOG 四件套**。

> 用户 2026-11-20 原话：「在桥的宪法中加一条『REST 协议将逐步下线，客户端能弃用该协议的弃用，
> 能用已有的其他协议替换的替换』。」

---

## 4. 测试纪律

| 层 | 命令 | 说明 |
|---|---|---|
| 类型 | `pnpm typecheck` | `tsc --noEmit` |
| 单元 | `pnpm test` | vitest；当前 37 个测试文件 / 275 用例（随代码变化，勿当常量） |
| 文档 | `pnpm docs:check` | 12 文档 / ROADMAP 状态 / STATUS 引用 / ADR 索引 / 根 README 双站 + CHANGELOG 口径 / 目录与接口锚点双向 |
| e2e | `pnpm test:e2e` | playwright；**4 个样式契约用例**，渲染真实 DOM 量计算样式，**不需要服务器**（插件已无可访问的独立页），只需 chromium。本机 `pnpm` 坏时用 `node_modules/.bin/playwright test` |
| 真机 | 人工 | **单测绿 ≠ 行为对**。涉及内核交互、审批、问答卡片的一律真机确认 |
| 推送 | `bash scripts/push-all.sh` | **Gitee 主 + AtomGit 备**；GitHub 是从站，由 `.github/workflows/mirror-sync.yml` 从 Gitee 自动同步（本机到 github.com:443 长期被阻断，不手工推） |

**铁律**：
- 修 bug 必须带回归用例（`TESTING.md` 记录演进）。
- `prepack` 比 `build` 严格——发版前务必 dry-run。
- 不许为凑数加空断言测试。
- **改桥必测安全**（用户 2026-10-21 定下，长期纪律）：任何对 bridge 的调整或修改，
  提交前**必须**把安全面纳入测试，不能只跑功能用例。最低要求：

  | 触发 | 必须复核 |
  |---|---|
  | 动 `auth.ts` / `router.ts` / `server.ts` 的任何判据分支 | `/manage` 与 `principal({allowAdmin})` 两处**同时**生效、不出现一严一松 |
  | 新增或修改对外端点 | 未带凭据必须 401/403；越权 scope 必须 403；系统错误不回显绝对路径 |
  | 动隧道 / 反代 / 监听地址 | 回环判据是否被转发流量「洗白」（本仓踩过，见 `PITFALLS.md` §隧道让回环判据失效） |
  | 动令牌 / 配对 / 设备撤销 | 256 位随机、库内只存 SHA-256、撤销即时生效、审计不落令牌 |
  | 动图片交接 / 文件路由 | 免令牌路由的每条守门条件（Host 回环、跨站 403、文件名正则、魔术字节一致、体积上限）仍有断言 |

  跑法：`pnpm test` 中与安全相关的 spec（`security` / `websocket-security` / `database-auth` /
  `device-revocation` / `path-policy` / `admin-loopback-escalation` / `token-storage` /
  `handoff-extension-consistency` / `rate-limit-tunnel`）必须全绿。
  **新增安全性质必须同步在 `docs/project/SECURITY.md` 写成一条可证伪的断言并有测试认领** ——
  宁可少写一条，也不许写「已具备」而实际没有判据：2026-10-21 的审计就是这么漂出 28% 覆盖率的，
  而漏掉的那条恰好是「谁算管理员」。

---

## 5. 对外表述纪律

- **「已合并」≠「已发布」≠「用户吃到了」**。三态必须分清，未发版前明说「等下个 release」。
  （本仓有过实测教训：把「已合并」说成「已处理」，用户拍板纠正。）
- 公开文本（PR / issue / Release notes）只写事实：改了什么、为什么、门验结果。
  私聊验收口语、内部原话、自封头衔一律不进公开文本。
- 双站链接三类处理：上游引用（`Hakunm/*`）保持 GitHub 不改；本仓库自身/姊妹仓库的
  绝对地址双列「GitHub · Gitee」；仓库内相对链接两站自动解析。
- **禁止**：推送（push / release / tag / 上传产物）未经用户明确同意。
  本地 commit、构建、测试、清理、写文档可直接做。
- **隐私内容一律不公开（2026-12-20 用户定）**：账号、密码、真实 IP（含 IPv6）、手机号码、
  Git 令牌/配对码等隐私或凭据，**不得出现在代码、文档、图片/截图、提交信息或 Release 正文中**；
  确需本机留档放仓库根 `private/`（`.gitignore` 已拉黑，不纳入 git 管理），对外一律脱敏成
  占位符或文档示例地址。历史万一已入库，须彻底清理 git 历史，不要只 `git rm` 了事。

---

## 6. 坑位索引（名字 = 触发词 = 锚点）

正文在 `docs/project/PITFALLS.md`，动手前按名字读对应条目。**不看就改 = 重踩。**

- `客户端环境简报只在画像变化时注一次`
- `REST 退役期间不为它补本地化`
- `build 不查类型`
- `README 双站漂移`
- `patch 的 inject 覆盖插件 inject`
- `inject 是硬依赖：只放「所有支持版本都存在」的服务`
- `apiProxy 消失`
- `前缀契约`
- `端口 3090 归属`
- `归档点了不消失`
- `审批与提问卡片全灭`
- `抢答与 next() 委托`
- `waterfall 不 prepend 就等于没注册`
- `审批否决下游：电脑端审批卡要等 10 分钟才出现`
- `挂起提问寿命：桌面卡片无超时，手机端不得单方面摘卡`
- `wait.callId 判据过严`
- `npm pack 与 pnpm pack`
- `Gitee Release 死链`
- `Gitee API 的 token 必须放 form 字段`
- `npm 发布：本地 npm 不支持 staged，报错方向还相反`
- `孤立代理项打死整条连接`
- `pnpm store 打不开数据库`
- `截断标记与内容必须同源`
- `论证要先追到消费侧`
- `空结果的来源要验证`
- `wss 端点必须归一成 https`
- `国内下载 cloudflared 必须择源`
- `Quick 隧道地址漂移后不会自动更新`
- `dsh-Go 面板的写操作只走既有那条实现`
- `面板放图要先声明 dshGo.assets`
- `配对码别用 toString 拼位数`
- `删一张设置卡要连清四处`
- `创建隧道无提示`
- `CI 判活把 401 当没起来`
- `CI 矩阵上的跨平台路径规范化假失败`
- `bash 3.2 把中文吃进变量名`
- `目录结构与接口说明漂移`
- `idle 即 abort 丢尾帧`
- `IM 长文本掉字符：连接凭据不能走聊天窗口`
- `隧道让回环判据失效`
- `改 node_modules 里的插件产物不生效（pnpm 硬链接）`
- `绑 0.0.0.0 不是双栈（所有平台，不只 Windows）`
- `cloudflared 归档名只按 linux 拼`
- `隧道候选不能靠 kind 认`
- `tunnel 候选表必须带实际端口`
- `apply 尾部抛错会留下「半死桥」`
- `产物校验值必须在打 tag 之前提交（否则 tag 里的哈希是上一版的）`
- `发版脚本不推 tag（默认行为与注释相反）`
- `把事件信封的外层 rpcId 当成结算句柄（approval 决策恒 409）`
- `可信发布者只认「2FA 设备」，邮箱验证码不算（403 Please enable 2fa for your account）`
- `Gitee issue 写 API 路径不含 repo 段（PATCH 404 Not Found Project）`
- `晚挂拒绝处理器 = 未处理拒绝（用例随机红）`
- `kernel-call 白名单是唯一执法点`
- `owner peer 没有设备概念`
- `服务方法 ≠ 内核端点`
- `agent scope 会隐式 resume 冷会话`
- `workspace/follow 会被 remoteAccess 过滤`
- `apply 期读出来的目录，是把「空」钉成事实`
- `端点缺席 ≠ 服务缺席`
- `幂等表：键不带端点、失败也落表、窗口只靠清理器`
- `压缩让 bufferedAmount 失效：背压判据不能建在压缩过的字节上`
- `宽根排在前面，会话全归它`
- `授权根是解析过的路径：拿外部路径去比，两边都要先 realpath`
- `订阅不补推轮状态`
- `在线降权只改快照：三处消费者仍用建连时的旧 principal`
- `授权位塞进解析：先解析、后授权，缓存里留下空结论`
- `整份会话列表：没有单飞就把宿主自己压死`
- `历史事件是包装过的：只认扁平形状就一个图都长不出来`
- `媒体块投影摘掉正文路径`
- `媒体传输的三处暗坑`
- `重注册槽位换文案：整节重复`
- `草稿态只读一次 props：界面停在旧值`
- `协议里的 row 不保证横排`
- `command 效果在非会话入口不执行`
- `内置根的登记只在 apply 期间读得到注册表`
- `测试依赖真实网卡地址`
- `测试占位文件名必须跟生产口径走`
- `源码文本机检不能依赖 LF 行尾`
- `浏览器 bundle 引了 Node 的 fs（客户端入口整条不激活）`
- `Windows 的 process.platform 是 win32，资产名是 windows`
- `Release 资产 302 不跟跳，自动下载必然全失败`
- `e2e 样式契约跟着面板收敛一起漂（CI 连红数天）`
- `Windows 不能 spawn .sh：测试替身要写 .mjs`
- `AtomGit Release 没有 id：上传走 upload_url + PUT`
- `AtomGit issue 关闭用 state=close（不是 closed / state_event）`
- `macos-13 runner 已下线：挂上去的 job 永远 queued`
- `本机到 github.com:443 被阻断时，裸 curl 会挂到 TCP 超时`
- `iroh-serve 的 glibc 版本兼容：Linux 目标必须 musl 静态编`

> 新坑位：名字加进上面清单 + 原文写进 `PITFALLS.md` 并补 `### 同名` 锚点。

---

## 7. 与 dsh-companion 宪法的差异（历史对照；该仓已停止更新，别互相抄）

| 项 | dsh-remote-bridge（本仓） | dsh-companion |
|---|---|---|
| 语言 | TypeScript | Kotlin |
| 命令口径 | `pnpm check`（四道门一条命令） | `scripts/build.sh <task>` |
| 行数预算 | **600**/文件 | 800/文件 |
| 文档门禁 | `pnpm docs:check`（12 文档 + ADR 索引 + 根 README 双站/CHANGELOG + patch inject 对齐 + 目录/接口锚点双向） | `docsCheck`（10 文档 + 根 README 双站/CHANGELOG + 目录/接口锚点双向） |
| 独有坑位 | apiProxy 消失、前缀契约、抢答委托、pack 差异 | WebView 双实现、熄屏断流、图片附件元数据与字节读取 |
| 共有坑位 | README 双站漂移、端口 3090 归属、对外表述三态 | 同 |

> 两边**共有**的三条（README 双站漂移、端口 3090 归属、对外表述三态）措辞保持一致，
> 改一处记得改另一处。

---

## 8. 制度来源

本文件借鉴的 `AGENTS.md` 制度设计（文档路由表、补丁四要素、债务台账只许收紧、坑位索引），
与 `dsh-companion/AGENTS.md` 同批建立、按各自特色裁剪（该仓已停止更新，仅留作历史参照）。

**本项目已有的好底子**（立宪时保留并显式化）：`pnpm check` 四道门、
`docs:check` 含 ADR 索引校验、9 条 ADR、`RELEASE.md` 发版清单、`RETRO-question-card.md` 复盘，
以及 2026-10-21 新增的 `STRUCTURE.md` / `INTERFACES.md` 双向锚点门禁。
