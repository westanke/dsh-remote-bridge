# 发版与发布流程

本文档记录**怎么发一版**，以及每一次实际发版中学到的教训。状态类事实见 [STATUS.md](STATUS.md)，
变更记录见 [CHANGELOG-DEV.md](CHANGELOG-DEV.md)。

## 0. 推荐路径：`bash scripts/release.sh`

发版是**七件事的清单**，不是「记得的那几件」。用户 2026-10-19 定的规矩：

> **打包一律用 npm；git 和 npm 要一起发，缺一不可。**

脚本按顺序做完并逐步回读：

```
0) 前置检查（版本号两处一致、工作区干净）
1) 门禁 npm run check
2) 打包 npm pack（产出带 v 与不带 v 两份 + SHA256SUMS）
2.5) **提交** `artifacts/SHA256SUMS.txt`（产物哈希只有打完包才知道，而它必须落在 tag 指的那次提交里）
3) 打 tag v<ver>（打完立刻 `git show $TAG:artifacts/SHA256SUMS.txt | cmp -s - artifacts/SHA256SUMS.txt` 自检）
4) git 双推（Gitee 主 + AtomGit 备，分支与 tag；复用 scripts/push-all.sh）
5) 两站 Release + 附件（Gitee + AtomGit）
6) npm 发布（npm@12 + registry 轮询）
7) 全渠道回读（npm 可读、两个下载 URL 都 200、两站 tag 就位）
```

**渠道拓扑（2026-10-20 起，当时与姊妹仓 dsh-companion 对齐；该仓已停止更新，此处仅记录渠道口径）**：

```
gitee    -> Gitee    gitee.com/westanke/dsh-remote-bridge.git        （主站）
atomgit  -> AtomGit  atomgit.com/westanke163/dsh-remote-bridge.git      （备站）
origin   -> GitHub   github.com/westanke/dsh-remote-bridge.git       （从站，自动同步）
```

GitHub 是**从站**：本机到 github.com:443 长期被阻断（实测 `Empty reply from server` /
`TLS handshake failed`，间歇性），故不手工推；由 `.github/workflows/mirror-sync.yml`
每 3 小时从 Gitee 自动同步 refs 与 Release（`scripts/ci/mirror-push.sh` +
`scripts/ci/sync-releases.py`）。

> 手工推送用 `bash scripts/push-all.sh`（默认只推 Gitee + AtomGit；
> `PUSH_TAGS=1` 加推指向 HEAD 的 tag；`INCLUDE_GITHUB=1` 尽力推 GitHub）。
> 远端命名用 `bash scripts/setup-remotes.sh` 整理（幂等）。

**每一步都幂等**：tag 在就跳过、Release 在就跳过、附件在就跳过、npm 版本已发就跳过。
中途失败修完再跑一遍即可，不会重复创建或重复上传。

`DRY_RUN=1` 只打印计划。`SKIP_NPM=1` 是排障用的，**正常发版绝不能跳**——
v2.4.2 那次就是漏了 npm，被用户追问才补的。

> 为什么值得做成脚本：同类问题已经栽过两次 —— 一次漏发 npm，一次把「registry CDN 延迟」
> 误判成发布失败（`npm view` 查不到就以为没发，其实已经发了）。
> 两次都是「靠人记住清单」失效，而不是知识缺失。

---

## 0. 前置

- 工作区干净、`pnpm check` 全绿（含 `docs:check`），浏览器层 `pnpm test:e2e` 通过。
- 想清楚这一版是 **minor 还是 major**：动到对外 API 或契约就是 major；只删网页入口、不动
  API 与存储契约的，算 minor。
- 版本号落在这些地方，**一处都不能漏**（`docs:check` 会抓版本一致性）：

| 位置 | 说明 |
| --- | --- |
| `package.json` 的 `version` | 唯一真源 |
| `src/shared/version.ts` 的 `PLUGIN_VERSION` | 界面与 `/healthz` 显示 |
| `docs/api/openapi.yaml` | `info.version` 与 `pluginVersion` 的 `const` |
| `docs/api/asyncapi.yaml` | `info.version` |
| `kotlin-sdk/build.gradle.kts` | 客户端 SDK 版本（**独立版本线**，当前 `2.4.2`；`docs:check` 不校验它与桥同号） |
| `tests/http-api.spec.ts` | `/healthz` 的版本断言 |

- 在 `CHANGELOG-DEV.md` 顶部按既有格式加一段（日期 · 版本 + 标题）。**写清为什么**，
  不是只列改了哪几个文件。
- README 中英两份的版本徽章、安装命令、当前版本、构建基线同步（2.x 时代的「版本警告」段已删除，
  不再检查）；`docs/landing.html` 页脚版本与配套客户端版本同步。

## 0.5 顺序铁律：**先改文档与版本号，再 build，最后同步**

这一条是踩过坑才写的（2026-10-13 发 v2.3.1 时）：

```
改代码 → 改文档 → 改版本号 → pnpm check（含 build） → 同步实装目录 → 打包发布
```

**为什么不能反过来**：`PLUGIN_VERSION` 在 `src/shared/version.ts` 里，**它是会被打进 `lib/index.js`
的**，`/healthz` 就靠它显示版本。如果先 `pnpm build` + 同步实装目录、之后才改版本号与文档，
那么：

- 实装目录里躺的是**旧版本号的产物**（`/healthz` 会老老实实报旧版本）；
- 而你手上用于打包发版的是新产物 —— 两边不是同一份字节，真机验证的东西和发出去的东西不一致。

**同步是最后一道动作，紧邻打包**，且必须逐项对账：

```sh
SRC=/media/wangke/OFFICE/workspace/dsh-remote-bridge/lib
DST=~/.dsh/profiles/web/node_modules/dsh-remote-bridge/lib
cp "$SRC/index.js" "$SRC/index.d.ts" "$SRC/client.cjs" "$DST/"
for f in index.js index.d.ts client.cjs; do
  a=$(sha256sum "$SRC/$f" | cut -d' ' -f1); b=$(sha256sum "$DST/$f" | cut -d' ' -f1)
  [ "$a" = "$b" ] && echo "✓ $f" || echo "✗ $f 不一致"
done
curl -s http://127.0.0.1:3090/api/v1/healthz   # 版本号应对得上
```

> ⚠️ **同步只写文件，不等于生效**：插件是进程内加载的，**必须重启 dsh 进程**。
> 重启前 `/healthz` 仍会报旧版本 —— 那不是没同步，是没重启。

## 1. 产出正式产物：用 `npm pack`，不要用 `pnpm pack`

这是**发过一版之后才明白的一条**，代价是两个哈希对不上。

插件既发到 GitHub/Gitee Release，也发到 npm。两个渠道各自打包，而 `pnpm pack` 与 `npm pack`
是**两个打包器**，产物不同：

| | `pnpm pack` | `npm publish` 产出的 |
| --- | --- | --- |
| 文件清单 | 22 个 | 22 个（完全一致） |
| 除 `package.json` 外的每个文件 | 逐字节相同 | 逐字节相同 |
| `packageManager` 字段 | 被剥掉 | 保留 |
| `prepack` 脚本 | 保留 | 移除 |
| 键顺序 | 不同 | 不同 |

2.2.0 实测：Release 产物 265,426 字节 `66914e58…`，npm 上的 260,347 字节 `130d126c…` ——
**内容等价但哈希不同**。这本身不是错误（是打包器的差），但它让「同一版本两个产物」这件事
无法用哈希对账，也让人怀疑内容是否真的一致。

所以：

```sh
npm pack                       # 产出 dsh-remote-bridge-<version>.tgz
mv dsh-remote-bridge-*.tgz artifacts/
sha256sum artifacts/dsh-remote-bridge-*.tgz
```

用同一个打包器，Release 产物与 npm 上那份就是同一串字节，哈希可以直接对账。

先把 `prepack`（= `npm run check`）跑完再打包：`npm pack` 会自己触发它。

> **2026-10-19 收成脚本**：`bash scripts/pack-release.sh` 一次做完
> 门禁 → pack → **重命名成带 v 的副本** → 写 `SHA256SUMS.txt`。
> 用它的理由见下面「两个名字」那条 —— `npm pack` 的产物名没有 v 前缀，
> 而 README 的安装命令有，两边不手动对齐就必然 404。

## 2. 发布到 npm

```sh
bash scripts/publish-npm.sh    # 推荐：查重 → 门禁 → npm@12 发布 → 轮询 registry 确认
```

它比手敲 `npm publish` 多做的三件事，每件都是踩出来的（详见 `PITFALLS.md`
§npm 发布：本地 npm 不支持 staged，报错方向还相反）：

1. **发布前先查重**：版本已存在就直接早退 —— 否则会依次撞上
   `E409 Cannot publish over previously staged version`（本地 npm 10）
   和 `You cannot publish over the previously published versions`（npm@12）两个**方向相反**的报错。
2. **强制用 `npx npm@12`**：本地 npm 10 对 staged 流程支持不完整。
3. **不看 `npm publish` 的退出码，只看 registry 的实际状态**，每 15 秒轮询、最多 8 分钟。
   命令说成功 ≠ 包真的在了；反过来，报「已经发过」也可能就是真的发过了。

手动等价命令（脚本不可用时）：

```sh
npm whoami                     # 确认登录态
npx npm@12 publish             # package.json 已配 publishConfig.access: public
curl -s https://registry.npmjs.org/dsh-remote-bridge/<version> | head -c 200   # 回读确认
```

**两条硬性事实**（都实测过）：

1. **发布必须有第二因素。** 账号没开 2FA 也会被拒：
   `E403 Two-factor authentication or granular access token with bypass 2fa enabled is required`。
   两条路：给账号开 TOTP（`npm publish --otp=<六位码>`），或用带 **Bypass 2FA** 的
   Granular Access Token。
   ⚠️ npm 已公告这类 token 的豁免在收口：**账号变更 2026-08 结束，直接发布 2027-01 结束**。
   长期方案是给账号开真 2FA，token 只做兜底。
2. **新包的首次发布要走暂存审核。** 第一次 `npm publish` 之后 registry 上出现的是一个
   `0.0.0-stage` 占位包，`npm view` 只会看到它 —— 真版本 `0.0.0-stage` 之外的条目要等审核通过
   （实测约 3 分钟）。这不是发错了：npm 页面会写
   *"An operational version to replace this has been submitted for review and is awaiting a staged release."*
   审核期间 `npm stage publish` 会报 `409 Cannot stage previously published version` —— 同样正常。
   npm 11+ 才有 `npm stage list/approve/reject`；本机 npm 10 没有，必要时用
   `npx npm@12 stage list`。

### 2.1 可信发布者（trusted publishing / OIDC 自动发布）

> **状态：工作流已就位（`.github/workflows/publish.yml`），但 npm 网页端的账号 2FA 设备还没配好，
> 因此自动发布目前**尚未**跑通一次。下面是前置与配法。**

CI 里**不存任何 npm 凭据**：GitHub Actions 用一次性 OIDC 身份换短时效令牌，npm CLI 会自动
探测并优先使用它（`npm/lib/utils/oidc.js`：有 `ACTIONS_ID_TOKEN_REQUEST_URL/TOKEN` 才换，
换到的令牌写进 `opts`，最终 PUT 带 `authorization: Bearer <oidc token>`；这一步发生在
`ENEEDAUTH` 检查**之前**，所以仓库里不需要 `NODE_AUTH_TOKEN` 之类的占位变量）。

**前置一：账号要有「可交互」的 2FA 设备。** npm 的两档模式是 `auth-only` 与
`auth-and-writes`；设备形态是 **security key（WebAuthn：Touch ID / Face ID / Windows Hello
或 Yubikey / Thetis / Feitian 硬件钥匙）** 或 **TOTP 认证器 App**。
⚠️ **只收邮箱验证码不算 2FA 设备** —— 邮箱码只是登录时的补充验证。可信发布者接口
（`POST /-/package/<pkg>/trust`）对这类账号一律回
`403 {"message":"Please enable 2fa for your account"}`。
配法：npm 网页 → 头像 → Account → Two-Factor Authentication → Enable 2FA → 输密码 →
Add security key（**抄下恢复码**，用恢复码登录会触发 72 小时安全冻结，期间不能发布）。
网页配不了就用终端 `npm profile enable-2fa auth-and-writes` 配 TOTP 认证器 App
（会打印二维码 + secret，需手机装认证器 App）。

**前置二：在 npm 网页登记「可信的发布者」。**
`https://www.npmjs.com/package/dsh-remote-bridge/settings/trusted-publishers` → 新增：

| 字段 | 填什么 |
| --- | --- |
| 出版者 | GitHub Actions |
| 组织或用户 | `westanke` |
| 仓库 | `dsh-remote-bridge` |
| 工作流文件名 | `publish.yml`（**只写文件名**，必须与 `.github/workflows/publish.yml` 完全一致，大小写敏感） |
| 环境名称 | 留空 |
| 允许的操作 | 勾「允许 npm publish」 |

命令行等价物（npm CLI ≥11.5.1）：
`npm trust github dsh-remote-bridge --file publish.yml --repo westanke/dsh-remote-bridge --allow-publish --allow-stage-publish`。
⚠️ **npm 不会在保存时校验这条配置**，填错了要到发布那一刻才暴露。

**三个必查项**（错了都是发布失败，不是配置报错）：

1. `package.json` 的 `repository.url` 必须与 GitHub 仓库完全一致 —— 本仓是
   `git+https://github.com/westanke/dsh-remote-bridge.git` ✅。
2. 工作流必须写 `permissions: id-token: write`，否则 npm 跳过 OIDC 并报 `ENEEDAUTH`。
3. **只能用 GitHub 托管 runner**（`ubuntu-latest`），自托管 runner 不支持。

**触发时机与延迟**：工作流监听 tag `v*`。tag 由 `scripts/release.sh` 打、先推 Gitee，
再由 `.github/workflows/mirror-sync.yml` 每 3 小时从 Gitee `push --mirror` 同步到 GitHub
（用 secret `MIRROR_PAT`；PAT 推送会触发工作流，`GITHUB_TOKEN` 推送不会），
所以 **GitHub 侧自动发布有 0–3 小时延迟**。要立刻发，走本地路线
（`bash scripts/release.sh`，用本机 90 天 GAT 直发）。

**取舍**：本机路线（`scripts/publish-npm.sh`）已验证可用，但依赖长期令牌；npm 已公告
**直接发布的令牌豁免 2027-01 结束**，届时 bypass-2FA 令牌发不动。可信发布者没有这个期限，
但要求账号把 2FA 设备配齐，且发布依赖 GitHub 可用性。**长期方案是可信发布者为主、
本机令牌为兜底**：本机那把 `dsh-local` 令牌 2027-02-09 到期，到期前重新签发一把
（签发脚本是开发机上的 `~/.local/bin/dsh-npm-token`，它会申请一把 90 天的细粒度令牌并
写回 `~/.npmrc`；**仓库里不要提交任何脚本或凭据**）。

### 2.2 国内镜像

`registry.npmmirror.com` 是官方源的镜像，**不要往它发布**（它另有「非官方包」通道，代价是
只有把源指向它的机器能装、无备份、CI 直接失败）。发到官方源后：

```sh
curl -X PUT https://registry.npmmirror.com/-/package/<name>/syncs   # 手动催一次，201 {ok:true}
npm view <name> version --registry=https://registry.npmmirror.com   # 验证
```

自动同步通常几分钟内完成；手动催一次更快。**注意：催的时候官方源必须已经有那个版本**，
否则催的是一次带旧缓存的同步。

## 3. 双站 Release

`main` 与 tag 先推 Gitee + AtomGit（`scripts/push-all.sh`）。GitHub 由
`.github/workflows/mirror-sync.yml` 单向镜像：refs 与 Release 元数据/正文都同步，**二进制资产不搬**
（GitHub 侧的产物由 `release.yml` 在 tag 上自建自传，`scripts/ci/attach-release-asset.sh` 负责挂到 Release）。
本机 `github.com:443` 不通、`api.github.com` 通，要立刻催一次镜像就
`POST /repos/westanke/dsh-remote-bridge/actions/workflows/mirror-sync.yml/dispatches`。
然后两站各建 Release，附件是第 1 步的产物 + `SHA256SUMS.txt`（AtomGit 附件由 `scripts/release.sh`
的 `atomgit_upload()` 补传，取不到上传地址时只 warn、CI 会兜底）。

> **附件名要传两份（2026-10-19 踩到）**：`npm pack` 产出的是 `dsh-remote-bridge-<ver>.tgz`
> （**没有 v 前缀**），而 README 里两条安装命令写的是 `dsh-remote-bridge-v<ver>.tgz`（带 v）。
> 两个名字从 v2.2.x 起就一直对不上，结果是 README 的下载链接**长期 404** ——
> 只是没人点过。所以发布时**把产物 cp 一份带 v 的**，两份都上传；
> 或者反过来改 README，但改文档等于改已发布页面的说明，不如多传一个 558 KB 的副本稳妥。
> 校验：`curl -sL -o /dev/null -w '%{http_code}' <两个 URL>` 都要 200。

**双站链接规则**（全局规矩）：安装命令、Release 下载这类**必须带主机名**的地址一律两份并列，
不能只写 GitHub —— 同一个 README 由两站共用，写死一处另一处就指错。仓库内文件用相对链接。

**`latest/download/` 会腐烂**：它只在请求时解析 `latest`，**文件名是照字面取的**。若资产名带版本号，
该链接提交当天有效、下次发版即 404。要么资产名不带版本，要么钉住 tag。

### 3.5 `iroh-serve` 资产（与 npm/插件的版本号**独立**）

`iroh-serve` 有自己的版本线（`iroh-serve/Cargo.toml` 的 `version`），标签形如
`iroh-serve-v0.1.0`，**与插件版本 `v2.24.x` 不是一回事**，不需要同步 bump。

四步（顺序固定，因为每个站的能力不同）：

1. **改版本**：`iroh-serve/Cargo.toml` 与 `src/host/iroh-bin.ts` 的 `IROH_SERVE_VERSION` 一起改。
   `scripts/build-iroh-serve.sh` 与 `scripts/sync-iroh-serve.sh` 都会校验两处一致（不一致直接拒跑）。
2. **本机自检**：`bash scripts/build-iroh-serve.sh --dist` → 编本机平台 + 写 `.sha256`；
   必要时 `--android` 顺手更新客户端的 `libiroh_bridge.so`。
3. **推标签，让 GitHub 编全量**：`git tag iroh-serve-v<ver> && git push gitee iroh-serve-v<ver>`
   （经 mirror-sync 到 GitHub 后触发 `.github/workflows/iroh-serve.yml`，5 个目标矩阵）。
   标签必须先到 Gitee 再到 GitHub —— 与其余发版同纪律（AGENTS §5「禁止未经同意推送」仍适用）。
4. **补传两站**：
   - Gitee：`bash scripts/sync-iroh-serve.sh iroh-serve-v<ver>`（先 `--dry-run` 看缺哪些；
     用 `git credential` 里的 gitee token，附件的 token 必须放 **form 字段**）；
   - AtomGit：`.gitcode/workflows/iroh-serve.yml` 在标签到站后自动从 GitHub 拉资产再镜像，
     不需要本机操作；失败时看该站的 Actions 日志（`secrets.ATOMGIT_TOKEN` 未配会直接报）。

**验证**（三站都要能下到同一份字节）：

```sh
for base in https://atomgit.com/westanke163/dsh-remote-bridge/releases/download \
            https://gitee.com/westanke/dsh-remote-bridge/releases/download \
            https://github.com/westanke/dsh-remote-bridge/releases/download; do
  curl -fsSL "$base/iroh-serve-v<ver>/iroh-serve-<ver>-linux-amd64.sha256"
done
```

三者应输出同一串哈希；客户端侧的择源逻辑由 `tests/iroh-bin.spec.ts` 盯着。

## 4. 发完必须实测

不要只看状态码，也不要用本机能否访问当作判定：

- **本机连不上 github.com 是常态**（`curl` 返回 `000`），这不代表链接坏了。
  GitHub 侧用 API 验证资产存在且大小正确：
  `gh api repos/<owner>/<repo>/releases/tags/<tag> --jq '.assets[] | "\(.name) \(.size)"'`
- Gitee 侧直接下载并**回读哈希**，与本地比：

  ```sh
  curl -sL <download-url> -o artifacts/verify.tgz && sha256sum artifacts/verify.tgz
  ```

  本轮就因为「只看到 HTTP 200 就收工」差点漏掉打包器差异。
- 最后把产物装回本机 profile，确认 `dsh plugin list` 里是新版本，并提醒**重启 DSH**
  （插件进程内加载，不重启不生效；浏览器还可能缓存旧的 client bundle，要强刷）。

## 5. 平台侧元数据（不在 git 里）

这些 `git push` 改不到，必须另外设置，而且**改名/删功能后最容易漏**：

| 项 | 位置 | 漏了会怎样 |
| --- | --- | --- |
| 仓库描述 | GitHub + Gitee 各自一处 | 描述与代码不符；对外投稿会被打回 |
| 默认分支 | 两站各自一处 | 指向旧分支时，首页渲染的是旧内容 |
| Topics | GitHub | 对外清单（如 awesome 列表）会校验 `dsh-plugin` |
| npm 的 `description`/`keywords` | `package.json` | npm 页面第一眼就是它，最显眼也最容易过期 |

**改名会丢 topic**：仓库改名后 GitHub 的 topics 可能不再出现在查询结果里，改完名顺手复查一次。
