#!/usr/bin/env bash
# 把 `iroh-serve-v<ver>` 的资产从 GitHub Release 同步到 **Gitee Release**（国内主站）。
#
# 用法:
#   bash scripts/sync-iroh-serve.sh iroh-serve-v0.1.0            # 先只看差异（--dry-run 默认？否，直接传）
#   bash scripts/sync-iroh-serve.sh iroh-serve-v0.1.0 --dry-run  # 只打印将要上传的文件
#
# 为什么不在 GitHub Actions 里顺手传：GitHub runner 到 gitee.com 长期不通（与
# `dsh-Chat/scripts/sync-gitee-release.sh` 同一个原因），所以 Gitee 附件一律在本机补传。
# AtomGit 那边由 `.gitcode/workflows/iroh-serve.yml` 在 AtomGit 自己的 runner 上镜像，不归本脚本。
#
# 令牌：不读文件、不回显，走 `git credential fill`（host=gitee.com）。
# 坑：Gitee 的附件上传接口**只认 form 字段的 access_token**，放 Header 会 401
# （见 PITFALLS「Gitee API 的 token 必须放 form 字段」）。
set -euo pipefail

cd "$(dirname "$0")/.."   # 仓库根

TAG="${1:?用法: $0 <iroh-serve-vX.Y.Z> [--dry-run]}"
DRY_RUN=0
[[ "${2:-}" == "--dry-run" ]] && DRY_RUN=1

[[ "$TAG" == iroh-serve-v* ]] || { echo "标签必须形如 iroh-serve-vX.Y.Z：$TAG" >&2; exit 2; }
VER="${TAG#iroh-serve-v}"

GH_REPO="${GITHUB_REPO:-westanke/dsh-remote-bridge}"
GE_REPO="${GITEE_REPO:-westanke/dsh-remote-bridge}"
GH_BASE="https://github.com/${GH_REPO}/releases/download/${TAG}"
GE_API="https://gitee.com/api/v5/repos/${GE_REPO}"

# 版本三方一致性（Cargo.toml / iroh-bin.ts / 标签），错一个就会发布出客户端下不到的资产名。
CARGO_VER="$(sed -n 's/^version = "\(.*\)"/\1/p' iroh-serve/Cargo.toml | head -1)"
JS_VER="$(sed -n "s/.*IROH_SERVE_VERSION = '\(.*\)'.*/\1/p" src/host/iroh-bin.ts | head -1)"
if [[ "$CARGO_VER" != "$VER" || "$JS_VER" != "$VER" ]]; then
  echo "版本不一致：标签=$VER Cargo.toml=$CARGO_VER iroh-bin.ts=$JS_VER" >&2
  exit 1
fi

TOKEN="$(printf 'protocol=https\nhost=gitee.com\n\n' | git credential fill | sed -n 's/^password=//p')"
[[ -n "$TOKEN" ]] || { echo "git credential 缺 gitee.com 的 token" >&2; exit 1; }

# 产物暂存：仓库内 build/（AGENTS 禁 /tmp）
STAGE="build/iroh-serve-sync/$TAG"
rm -rf "$STAGE"; mkdir -p "$STAGE"

ASSETS=()
for suffix in linux-amd64 linux-arm64 darwin-amd64 darwin-arm64 windows-amd64.exe; do
  ASSETS+=("iroh-serve-${VER}-${suffix}")
done
ASSETS+=("SHA256SUMS.txt")

# 直连 github.com:443 在本机长期被阻断 —— dry-run 时只标记缺失，真跑时再硬失败。
MISSING=()
fetch() {  # fetch <url> <dest>
  local src="$1" dst="$2"
  # 超时必须给：本机到 github.com:443 被阻断时，裸 curl 会挂到 TCP 超时（2min+/个）。
  if curl -fsSL --connect-timeout 5 --max-time 60 --retry 1 -o "$dst" "$src" 2>/dev/null; then return 0; fi
  if [[ "$DRY_RUN" == "1" ]]; then MISSING+=("$(basename "$src")"); return 0; fi
  echo "拉不到 $src" >&2; exit 1
}

# 本地已有（刚编过）就复用；否则从 GitHub 拉。
for name in "${ASSETS[@]}"; do
  local_file="artifacts/iroh-serve/$name"
  if [[ "$name" == "SHA256SUMS.txt" ]]; then
    if ls artifacts/iroh-serve/*.sha256 >/dev/null 2>&1; then
      cat artifacts/iroh-serve/*.sha256 > "$STAGE/$name"
      continue
    fi
    fetch "${GH_BASE}/$name" "$STAGE/$name"
    continue
  fi
  if [[ -f "$local_file" && -f "$local_file.sha256" ]]; then
    cp "$local_file" "$STAGE/$name"
    cp "$local_file.sha256" "$STAGE/$name.sha256"
  else
    for f in "$name" "$name.sha256"; do
      fetch "${GH_BASE}/$f" "$STAGE/$f"
    done
  fi
done
echo "本地已备（${STAGE}）："; ls -lh "$STAGE" | tail -n +2 || true

if [[ "$DRY_RUN" == "1" ]]; then
  if [[ ${#MISSING[@]} -gt 0 ]]; then
    echo "缺这些资产（GitHub 上还没有 $TAG 的 Release，或本机没编过对应平台）："
    printf '  - %s\n' "${MISSING[@]}"
    echo "做法：先推标签让 GitHub Actions 编出来（.github/workflows/iroh-serve.yml），再真跑本脚本。"
  fi
  echo "dry-run：不上传。"
  exit 0
fi

# 建/复用 Gitee Release（tag 必须已经推到 Gitee，否则 Gitee 会拒）。
REL_JSON="$(curl -s -H "Authorization: token $TOKEN" "$GE_API/releases/tags/$TAG")"
REL_ID="$(printf '%s' "$REL_JSON" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('id') or '')" 2>/dev/null || true)"
if [[ -z "$REL_ID" ]]; then
  echo "Gitee 上没有 $TAG 的 Release，创建…"
  BODY_FILE="$STAGE/.body.json"
  python3 - "$TAG" "$VER" > "$BODY_FILE" <<'PY'
import json, sys
tag, ver = sys.argv[1], sys.argv[2]
body = "\n".join([
    f"## iroh-serve v{ver}",
    "",
    "`iroh-serve` 是 dsh-remote-bridge 自带的 iroh 隧道端点（serve 把本机 TCP 端口桥成 iroh 流），",
    "**不是** iroh 官方 CLI 的替代品。资产由 GitHub Actions 编译后同步到本站，逐字节一致。",
    "",
    "| 平台 | 资产 |",
    "|---|---|",
    f"| Linux x86_64 | `iroh-serve-{ver}-linux-amd64` |",
    f"| Linux arm64 | `iroh-serve-{ver}-linux-arm64` |",
    f"| macOS Intel | `iroh-serve-{ver}-darwin-amd64` |",
    f"| macOS Apple Silicon | `iroh-serve-{ver}-darwin-arm64` |",
    f"| Windows x64 | `iroh-serve-{ver}-windows-amd64.exe` |",
    "",
    "校验和见 `SHA256SUMS.txt` 与各资产同名 `.sha256`。",
    "",
    "> 由 scripts/sync-iroh-serve.sh 同步。",
])
print(json.dumps({"tag_name": tag, "name": f"iroh-serve v{ver}", "body": body,
                  "target_commitish": "main", "prerelease": False}, ensure_ascii=False))
PY
  # body 必须走**字符串字段**：`body=@file` 会被当成附件上传，Gitee 那边 Release 正文就空了。
  REL_ID="$(curl -fsS -X POST "$GE_API/releases" \
      -F "access_token=$TOKEN" \
      -F "tag_name=$TAG" \
      -F "name=iroh-serve v$VER" \
      -F "target_commitish=main" \
      --form-string "body=$(cat "$BODY_FILE")" \
      | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")"
  echo "已创建 Release id=$REL_ID"
fi

# 已有附件先查（幂等：重复跑只补缺的）
EXISTING="$(curl -s -H "Authorization: token $TOKEN" "$GE_API/releases/$REL_ID" \
  | python3 -c "import json,sys;d=json.load(sys.stdin);print('\n'.join(a.get('name','') for a in d.get('assets',[]) or []))" 2>/dev/null || true)"

for name in "${ASSETS[@]}"; do
  if grep -qx "$name" <<<"$EXISTING"; then
    echo "已存在，跳过：$name"
    continue
  fi
  echo -n "上传 $name … "
  curl -fsS -X POST "$GE_API/releases/$REL_ID/attach_files" \
    -F "access_token=$TOKEN" \
    -F "file=@$STAGE/$name" > /dev/null
  echo "ok"
done

echo "Gitee 同步完成：https://gitee.com/${GE_REPO}/releases/tag/${TAG}"
