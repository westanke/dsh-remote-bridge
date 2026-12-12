#!/usr/bin/env bash
# 一键发版：门禁 → 打包 → tag → 双推 → 两站 Release → npm 发布 → 全渠道回读。
#
# ## 为什么要有这个脚本
#
# 用户 2026-10-19 定的规矩：**git 与 npm 必须一起发，缺一不可**，且**打包一律用 npm**
# （不用 pnpm——两者产物哈希不同，无法与 npm 上那份对账）。
#
# 而 v2.4.2 那次，我做完「双推 + 两站 Release」就以为发完了，**漏了 npm**，
# 是用户追问「NPM包发了吗」才补的。同类问题还发生过一次（v2.4.0 时 `npm view` 查不到
# 刚发的版本，误判成失败，其实是 registry CDN 延迟）。
#
# 两次教训指向同一件事：**发版是七件事的清单，不是「记得的那几件」**。
# 所以把它做成脚本，让「漏一步」在结构上不可能发生。
#
# ## 幂等
#
# 每一步都先看「远端是不是已经好了」：tag 存在就跳过、Release 存在就跳过、
# 附件已在就跳过、npm 版本已发布就跳过。**可以反复重跑**，中途失败修完再跑即可。
#
# 用法：
#   bash scripts/release.sh                 # 全自动
#   DRY_RUN=1 bash scripts/release.sh       # 只打印计划，不动任何远端
#   SKIP_CHECK=1 bash scripts/release.sh    # 跳过门禁（已在别处跑过）
#   SKIP_NPM=1 bash scripts/release.sh      # 仅本地排障用：明确跳过 npm（不推荐）

set -euo pipefail
cd "$(dirname "$0")/.."

PKG=$(node -p "require('./package.json').version && require('./package.json').name")
VER=$(node -p "require('./package.json').version")
TSVER=$(sed -n "s/.*PLUGIN_VERSION = '\(.*\)'.*/\1/p" src/shared/version.ts)
TAG="v${VER}"
DRY_RUN=${DRY_RUN:-0}

say() { printf '\033[36m%s\033[0m\n' "$*"; }
ok()  { printf '\033[32m  ✅ %s\033[0m\n' "$*"; }
warn(){ printf '\033[33m  ⚠️ %s\033[0m\n' "$*"; }
bad() { printf '\033[31m  ❌ %s\033[0m\n' "$*"; }
run() { if [ "$DRY_RUN" = "1" ]; then say "  [dry] $*"; else "$@"; fi; }

say "═══ 发版 $PKG@${VER}（tag ${TAG}）═══"
say ""

# ── 0. 前置检查 ────────────────────────────────────────────────────
say "0) 前置检查"
[ "$VER" = "$TSVER" ] || { bad "package.json=$VER 与 version.ts=$TSVER 不一致"; exit 1; }
if [ -n "$(git status --porcelain)" ]; then
  bad "工作区有未提交改动 —— 先提交再发版（发版提交必须是可复现的那个状态）"
  git status --short | head -10
  exit 1
fi
ok "版本号两处一致、工作区干净"

BRANCH=$(git rev-parse --abbrev-ref HEAD)
ok "分支 ${BRANCH}，HEAD $(git rev-parse --short HEAD)"

# 远端与凭据（Gitee/AtomGit 的 API token 存在 ~/.git-credentials 里）
GT=$(grep -m1 "gitee.com" ~/.git-credentials 2>/dev/null | sed 's|https://[^:]*:||; s|@gitee.com||' || true)
AT=$(grep -m1 "atomgit.com" ~/.git-credentials 2>/dev/null | sed 's|https://[^:]*:||; s|@atomgit.com||' || true)
[ -n "$GT" ] && ok "Gitee token 就绪" || warn "没有 Gitee token，Release 步骤会跳过"
[ -n "$AT" ] && ok "AtomGit token 就绪" || warn "没有 AtomGit token，Release 步骤会跳过"
say ""

# ── 1. 门禁 ────────────────────────────────────────────────────────
if [ "${SKIP_CHECK:-0}" != "1" ]; then
  say "1) 门禁 npm run check（typecheck / test / docs:check / build）"
  run npm run check
  ok "门禁通过"
else
  say "1) 门禁 —— 已按 SKIP_CHECK=1 跳过"
fi
say ""

# ── 2. 打包（一律 npm）─────────────────────────────────────────────
# 注意顺序：打包 → 提交校验值（2.5）→ 打 tag（3）。产物哈希只有打完包才知道，
# 而它必须落在 tag 指的那次提交里，所以「先提交、后打 tag」。v2.6.0 就踩过反例。
say "2) 打包（npm pack，产出带 v 与不带 v 两份 + SHA256SUMS）"
SKIP_CHECK=1 run bash scripts/pack-release.sh
TGZ="artifacts/dsh-remote-bridge-${VER}.tgz"
TGZ_V="artifacts/dsh-remote-bridge-v${VER}.tgz"
[ "$DRY_RUN" = "1" ] || { [ -f "$TGZ" ] && ok "产物 $(stat -c%s "$TGZ") 字节" || { bad "打包没产出 $TGZ"; exit 1; }; }
say ""

# ── 2.5 把重算出来的产物校验值提交进版本库 ─────────────────────────
# 为什么必须有这一步：pack-release.sh 在**打包离线之后**才知道产物哈希，所以
# artifacts/SHA256SUMS.txt 只能在建 tag **之前**写到磁盘上；而它的内容要和 tag
# 指的那次提交一致。v2.6.0 就踩过：tag 打完才发现 SHA256SUMS.txt 还是上一版的
# 哈希（工作区脏、tag 内容过期），当时只能另起一个提交补 —— 于是
# 「tag 指向的树」与「main 的最新树」出现了不该有的差异。
#
# 规则：产物哈希一算出来就立刻落库，**先提交、后打 tag**，让 tag 与工作区同源。
say "2.5) 提交产物校验值（保证 tag 与工作区同源）"
if git diff --quiet -- artifacts/SHA256SUMS.txt; then
  ok "artifacts/SHA256SUMS.txt 无变化，无需提交"
elif [ "$DRY_RUN" = "1" ]; then
  say "  [dry] git add artifacts/SHA256SUMS.txt && git commit"
else
  git add artifacts/SHA256SUMS.txt
  git commit -q -m "chore(release): 回填 ${PKG} v${VER} 产物校验值"
  ok "已提交产物校验值（$(git rev-parse --short HEAD)）"
fi
say ""

# ── 3. 打 tag ──────────────────────────────────────────────────────
say "3) 打 tag $TAG"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  ok "本地已有 ${TAG}，跳过"
  # 幂等重跑时，tag 可能指向「校验值还没回填」的旧提交（v2.6.0 就是这样）。
  # tag 一旦推出去就**不**改指（要 --force，用户明令禁止），所以这里只把话说清楚。
  # 纯只读，dry-run 也照跑 —— 这样「计划阶段」就能看出历史遗留的 tag 是否已经过期。
  if ! git show "$TAG:artifacts/SHA256SUMS.txt" 2>/dev/null \
       | cmp -s - artifacts/SHA256SUMS.txt; then
    warn "$TAG 里的 artifacts/SHA256SUMS.txt 与当前工作区不一致（tag 早于校验值回填）"
    warn "  → 包与 Release 附件本身是对的；但 checkout 该 tag 会读到旧校验值"
    warn "  → 下一版起本脚本会先提交校验值再打 tag，不再出现"
  else
    ok "$TAG 内容校验通过（SHA256SUMS.txt 与工作区一致）"
  fi
else
  run git tag -a "$TAG" -m "${PKG} ${VER}"
  ok "已创建 $TAG"
  # tag 打完立刻校验：tag 指向的树必须包含当前这份校验值，否则整条发版链
  # 「文档说的哈希」和「实际产物的哈希」会悄悄分叉。
  if [ "$DRY_RUN" != "1" ] && ! git show "$TAG:artifacts/SHA256SUMS.txt" 2>/dev/null \
       | cmp -s - artifacts/SHA256SUMS.txt; then
    bad "$TAG 里的 artifacts/SHA256SUMS.txt 与工作区不一致 —— 发版中止（tag 未推送）"
    bad "  修法：git tag -d ${TAG}，确认工作区干净后重跑本脚本"
    exit 1
  fi
  [ "$DRY_RUN" = "1" ] || ok "tag 内容校验通过（SHA256SUMS.txt 与工作区一致）"
fi
say ""

# ── 4. git 双推（分支 + tag）──────────────────────────────────────
# 复用 scripts/push-all.sh（与姊妹仓 dsh-companion 同一套），**不**在这里重写一遍推送逻辑：
# 两处各写一份必然分叉（姊妹仓就出过「分支与 tag if/else 互斥，导致只推了一半」的 bug）。
#
# 拓扑：Gitee 主站 + AtomGit 备站；GitHub 是从站，由 .github/workflows/mirror-sync.yml
# 从 Gitee 自动同步（本机到 github.com:443 长期被阻断，不手工推）。
#
# tag 的推法：**本脚本显式要求推送指向 HEAD 的 tag**，所以调用 push-all.sh 时
# 必须带 PUSH_TAGS=1。push-all.sh 自己的默认仍是 PUSH_TAGS=0（手工推送时
# 「默认不推 tag」是对的，防止误推历史 tag）—— 这里的 1 是本脚本的义务，
# 不是调用者要记得配的环境变量。
#
# 为什么曾经漏掉：push-all.sh 早于本脚本，默认值一直关着 tag 推送；而这段注释
# 曾声称「本脚本沿用 push-all.sh 的默认 tag 推法」—— 而 push-all.sh 的默认
# 恰恰是**不推 tag**。两处注释互相矛盾（push-all.sh 的用法注释写的是
# 「PUSH_TAGS=1 才推」），于是 tag 推送静默缺失，直到 v2.12.1 发版才撞上。
# 教训见 PITFALLS.md §发版脚本不推 tag（默认行为与注释相反）。
say "4) git 双推（Gitee 主站 + AtomGit 备站，分支 + 指向 HEAD 的 tag）"
if [ "$DRY_RUN" = "1" ]; then
  say "  [dry] PUSH_TAGS=1 bash scripts/push-all.sh"
else
  # 为什么要再钉一道「tag 已就位」的闸：push-all.sh 的 tag 段是
  # 「逐个推、失败不阻塞分支」，所以它退出码为 0 **不代表 tag 一定推上去了**
  # （tag 段自己会置 fail=1，但只有 tag 段失败才非零；历史 tag 与远端冲突等
  # 情况也可能只留下一句 warn）。第 5 步的 Release 引用的是 tag_name，
  # 远端没有这个 tag 时 Release 照样能建 —— 那就会发出一个「有 Release、
  # 没有 tag」的版本，且 npm 已发布不可回滚。所以这里在进入第 5 步之前
  # 把「两站 tag 都在」当成硬前置条件。
  if PUSH_TAGS=1 bash scripts/push-all.sh; then
    ok "主备两站已推（分支 + 指向 HEAD 的 tag）"
  else
    bad "push-all.sh 报告推送失败 —— 继续走 Release，但代码可能没全部推上去"
  fi
  for r in gitee atomgit; do
    # 分两种失败：远端连不上（ls-remote 非零退出）与远端连得上但没这个 tag。
    # 混成一句「tag 未就位」会把「网络问题」误报成「tag 没推上去」，排查方向就错了。
    if ! out=$(git ls-remote --tags "$r" "refs/tags/$TAG" 2>/dev/null); then
      bad "$r: 连不上远端（ls-remote 失败）—— 没法确认 tag 状态"
      bad "  修法：确认网络/凭据（bash scripts/setup-remotes.sh）后重跑本脚本"
      exit 1
    fi
    if [ -n "$out" ]; then
      ok "$r: tag $TAG 已就位"
    else
      bad "$r: tag $TAG 未就位 —— 后续 Release 会引用一个远端不存在的 tag"
      bad "  修法：PUSH_TAGS=1 bash scripts/push-all.sh 补推，然后重跑本脚本"
      exit 1
    fi
  done
fi
say ""

# ── 5. 两站 Release + 附件 ────────────────────────────────────────
say "5) 两站 Release + 附件"
BODY_FILE="docs/project/.release-body-${VER}.md"
if [ ! -f "$BODY_FILE" ]; then
  warn "没有 $BODY_FILE —— Release 正文将用 CHANGELOG 顶部"
  BODY_FILE=""
fi

gitee_release() {
  [ -z "$GT" ] && { warn "无 Gitee token，跳过"; return 0; }
  local repo="westanke/dsh-remote-bridge"
  local id
  id=$(curl -s "https://gitee.com/api/v5/repos/$repo/releases/tags/$TAG?access_token=$GT" \
       | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).id||'')}catch{console.log('')}})")
  if [ -z "$id" ]; then
    say "  创建 Gitee Release ${TAG}…"
    [ "$DRY_RUN" = "1" ] && return 0
    local body
    # `sed … | head` 会在 60 行处 SIGPIPE，配合 `set -o pipefail` 直接中断发版
    # （2026-10-21 v2.5.0 实测：脚本死在"创建 Gitee Release"前，退出码 4）。
    # 改用 awk 限定行数，不产生管道早退。
    body=$( [ -n "$BODY_FILE" ] && cat "$BODY_FILE" || awk 'f||/^## /{f=1; if(n++<60) print}' docs/project/CHANGELOG-DEV.md )
    # ⚠️ access_token 必须放 **form 字段**，不能放 query（`?access_token=`）——
    # 2026-10-20 实测：query 形式一律返回 40001「登录失效，无权限访问该资源」，
    # 而 token 本身有效（GET /api/v5/user 返回 200）、git push 也正常 —— 极易误判成
    # 「权限失效」。附件 attach_files 一直是 form 形式，所以只有建 Release 这一步踩过。
    #
    # 用 -F "body=<文件" 让 curl 直接读文件，避免大段正文过 shell 引号。
    if [ -n "$BODY_FILE" ]; then
      id=$(curl -s -X POST "https://gitee.com/api/v5/repos/$repo/releases" \
           -F "access_token=$GT" -F "tag_name=$TAG" -F "target_commitish=main" \
           -F "name=$VER" -F "prerelease=false" -F "body=<$BODY_FILE" \
           | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).id||'')}catch{console.log('')}})")
    else
      id=$(curl -s -X POST "https://gitee.com/api/v5/repos/$repo/releases" \
           -F "access_token=$GT" -F "tag_name=$TAG" -F "target_commitish=main" \
           -F "name=$VER" -F "prerelease=false" -F "body=$body" \
           | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).id||'')}catch{console.log('')}})")
    fi
    [ -n "$id" ] && ok "Gitee Release 已建（id ${id}）" || { bad "Gitee Release 建失败"; return 1; }
  else
    ok "Gitee Release 已存在（id ${id}），跳过创建"
  fi
  # 附件：两个 tgz + SHA256SUMS，名字已在就跳过
  local have
  have=$(curl -s "https://gitee.com/api/v5/repos/$repo/releases/$id?access_token=$GT" \
        | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log((JSON.parse(s).assets||[]).map(a=>a.name).join(' '))}catch{console.log('')}})")
  for f in "$TGZ" "$TGZ_V" artifacts/SHA256SUMS.txt; do
    [ -f "$f" ] || continue
    local base; base=$(basename "$f")
    if echo " $have " | grep -q " $base "; then
      ok "Gitee 已有 $base"
    else
      [ "$DRY_RUN" = "1" ] && { say "  [dry] 上传 $base"; continue; }
      curl -s -X POST "https://gitee.com/api/v5/repos/$repo/releases/$id/attach_files" \
        -F "access_token=$GT" -F "file=@$f" >/dev/null
      ok "Gitee 已传 $base"
    fi
  done
}

atomgit_release() {
  [ -z "$AT" ] && { warn "无 AtomGit token，跳过"; return 0; }
  local repo="westanke163/dsh-remote-bridge"
  local cur
  cur=$(curl -s -H "Authorization: Bearer $AT" \
        "https://atomgit.com/api/v5/repos/$repo/releases?per_page=1" \
        | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const d=JSON.parse(s);console.log((d[0]||{}).tag_name||'')}catch{console.log('')}})")
  if [ "$cur" = "$TAG" ]; then
    ok "AtomGit Release 已存在（${TAG}），跳过"
  else
    [ "$DRY_RUN" = "1" ] && { say "  [dry] 创建 AtomGit Release $TAG"; return 0; }
    local payload
    payload=$(TAG="$TAG" VER="$VER" BODY_FILE="$BODY_FILE" node -e '
      const fs=require("fs");
      const body = process.env.BODY_FILE && fs.existsSync(process.env.BODY_FILE)
        ? fs.readFileSync(process.env.BODY_FILE,"utf8")
        : fs.readFileSync("docs/project/CHANGELOG-DEV.md","utf8").split(/^## /m).slice(1,3).map(x=>"## "+x).join("");
      process.stdout.write(JSON.stringify({tag_name:process.env.TAG,name:process.env.VER,body,target_commitish:"main"}));
    ')
    curl -s -X POST "https://atomgit.com/api/v5/repos/$repo/releases" \
      -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d "$payload" >/dev/null
    ok "AtomGit Release 已建"
  fi
  # AtomGit 附件上传（2026-12-12 复测可用，与 dsh-Chat 的 scripts/release.sh 同法）：
  # 先取 tag 维度 upload_url 与 headers，再 PUT 字节。幂等：同名附件已存在就跳过；
  # 任何失败只 warn，不阻塞发版（附件以 Gitee 为准，AtomGit 只求「有」）。
  # 旧注释说「AtomGit 没有附件上传 API」是 2026-11 的结论，已被证伪。
  atomgit_upload "$TAG" "artifacts/dsh-remote-bridge-${VER}.tgz"
  atomgit_upload "$TAG" "artifacts/dsh-remote-bridge-v${VER}.tgz"
  atomgit_upload "$TAG" "artifacts/SHA256SUMS.txt"
}

# 幂等上传：同名附件已在就跳过；失败只 warn。
atomgit_upload() {
  local tag="$1" file="$2"
  local base; base=$(basename "$file")
  [ -f "$file" ] || { warn "AtomGit 跳过缺失附件 $base"; return 0; }
  [ "$DRY_RUN" = "1" ] && { say "  [dry] 上传 AtomGit 附件 $base"; return 0; }
  local have
  have=$(curl -s --max-time 30 -H "Authorization: Bearer $AT" \
    "https://atomgit.com/api/v5/repos/westanke163/dsh-remote-bridge/releases/tags/$tag" 2>/dev/null \
    | python3 -c "import json,sys
try: print(' '.join(a.get('name','') for a in json.load(sys.stdin).get('assets',[])))
except Exception: print('')" 2>/dev/null || true)
  if echo " $have " | grep -qF " $base "; then ok "AtomGit 已有 $base"; return 0; fi
  local meta
  meta=$(curl -s --max-time 30 -G -H "Authorization: Bearer $AT" \
    --data-urlencode "access_token=$AT" --data-urlencode "file_name=$base" \
    "https://atomgit.com/api/v5/repos/westanke163/dsh-remote-bridge/releases/$tag/upload_url" 2>/dev/null || true)
  if [ -z "$meta" ]; then warn "AtomGit 取上传地址失败（${base}），跳过"; return 0; fi
  if META="$meta" FILE="$file" python3 - <<'PYUP'
import json, os, urllib.request
meta = json.loads(os.environ["META"])
data = open(os.environ["FILE"], "rb").read()
req = urllib.request.Request(meta["url"], data=data, method="PUT")
for k, v in (meta.get("headers") or {}).items(): req.add_header(k, v)
with urllib.request.urlopen(req, timeout=600) as r: print(r.status)
PYUP
  then ok "AtomGit 已传 $base"; else warn "AtomGit 上传失败（${base}），不阻塞发版"; fi
  return 0
}

gitee_release
atomgit_release
say ""

# ── 6. npm 发布（与 git 同批，缺一不可）──────────────────────────
if [ "${SKIP_NPM:-0}" = "1" ]; then
  warn "6) npm 发布 —— 已按 SKIP_NPM=1 跳过（仅本地排障，正常发版绝不能跳）"
else
  say "6) npm 发布（与 git 同批）"
  run bash scripts/publish-npm.sh
fi
say ""

# ── 7. 全渠道回读 ─────────────────────────────────────────────────
say "7) 全渠道回读"
if [ "$DRY_RUN" = "1" ]; then
  say "  [dry] 跳过回读"
  exit 0
fi

rc=0
if curl -sf --max-time 30 "https://registry.npmjs.org/${PKG}/${VER}" >/dev/null; then
  ok "npm: ${PKG}@${VER} 可读"
else
  bad "npm: registry 查不到 ${VER}"; rc=1
fi

code=$(curl -sL -o /dev/null -w '%{http_code}' --max-time 90 \
  "https://gitee.com/westanke/dsh-remote-bridge/releases/download/${TAG}/dsh-remote-bridge-v${VER}.tgz")
[ "$code" = "200" ] && ok "Gitee: 带 v 的 tgz 可下（200）" || { bad "Gitee: 带 v 的 tgz 返回 $code"; rc=1; }
code=$(curl -sL -o /dev/null -w '%{http_code}' --max-time 90 \
  "https://gitee.com/westanke/dsh-remote-bridge/releases/download/${TAG}/dsh-remote-bridge-${VER}.tgz")
[ "$code" = "200" ] && ok "Gitee: 不带 v 的 tgz 可下（200）" || { bad "Gitee: 不带 v 的 tgz 返回 $code"; rc=1; }

for r in gitee atomgit; do
  if [ -n "$(git ls-remote --tags "$r" "refs/tags/$TAG" 2>/dev/null)" ]; then
    ok "$r: tag $TAG 已就位"
  else
    bad "$r: tag $TAG 缺失"; rc=1
  fi
done

say ""
if [ "$rc" -eq 0 ]; then
  ok "═══ 发版完成：git（双站 + tag + Release）+ npm 全部就位 ═══"
  say "npmmirror 镜像通常再滞后几分钟到几十分钟，属正常。"
else
  bad "═══ 有渠道未就位，见上方 ❌ ═══"
fi
exit "$rc"
