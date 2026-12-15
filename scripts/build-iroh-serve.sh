#!/usr/bin/env bash
# 编 iroh-serve：桌面 5 个目标（CI 负责全量）+ 本机 Android 的 .so。
#
# 用法:
#   bash scripts/build-iroh-serve.sh                 # 只编本机平台，产物放 artifacts/iroh-serve/
#   bash scripts/build-iroh-serve.sh --dist          # 同上，并写 <asset>.sha256（发版用）
#   bash scripts/build-iroh-serve.sh --android       # 另编 aarch64-linux-android，拷进 dsh-Chat jniLibs
#   bash scripts/build-iroh-serve.sh --target linux-arm64   # 交叉编指定目标（本机要装 rust target）
#   bash scripts/build-iroh-serve.sh --target x86_64-unknown-linux-musl  # musl 静态（无 glibc 依赖，推荐）
#
# Linux 目标优先用 musl 静态链接：本机 glibc 2.28（UOS），而 ubuntu-latest 编的动态产物
# 要求 GLIBC_2.34，在低版本发行版上 code=1 退出（见 PITFALLS「iroh-serve 的 glibc 版本兼容」）。
#
# 为什么要这个脚本：`iroh-serve` 是**我们自己的** Rust 产物（不是 iroh 官方 CLI），
# 版本号写在 `iroh-serve/Cargo.toml`，资产名由 `src/host/iroh-bin.ts` 的
# `irohServeAssetName()` 决定 —— 两边必须同时改，所以命名逻辑在这里复刻一份并做冲突检查。
#
# 依赖：`~/.cargo/bin` 里的 cargo/rustup；Android 变体还要 NDK 的 clang（默认取
# `$ANDROID_HOME/ndk/<ver>`，可 `ANDROID_NDK_HOME` 覆盖）。
set -euo pipefail

cd "$(dirname "$0")/.."   # 仓库根
CRATE_DIR="iroh-serve"
OUT_DIR="artifacts/iroh-serve"
ANDROID_TARGET="aarch64-linux-android"
CHAT_JNILIBS="../dsh-Chat/app/android/app/src/main/jniLibs/arm64-v8a"

DIST=0
ANDROID=0
TARGET=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dist) DIST=1; shift ;;
    --android) ANDROID=1; shift ;;
    --target) TARGET="${2:?--target 需要参数}"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done

export PATH="$HOME/.cargo/bin:$PATH"
command -v cargo >/dev/null || { echo "找不到 cargo（预期在 ~/.cargo/bin）" >&2; exit 1; }

# 版本号只有一个事实来源：Cargo.toml。JS 侧 IROH_SERVE_VERSION 必须与它相同，
# 否则客户端会去下不存在的标签。
VERSION="$(sed -n 's/^version = "\(.*\)"/\1/p' "$CRATE_DIR/Cargo.toml" | head -1)"
JS_VERSION="$(sed -n "s/.*IROH_SERVE_VERSION = '\(.*\)'.*/\1/p" src/host/iroh-bin.ts | head -1)"
[[ -n "$VERSION" ]] || { echo "读不到 $CRATE_DIR/Cargo.toml 的 version" >&2; exit 1; }
[[ "$VERSION" == "$JS_VERSION" ]] || {
  echo "版本不一致：Cargo.toml=${VERSION}，src/host/iroh-bin.ts=${JS_VERSION:-<缺>}" >&2
  echo "两处要一起改（Release 标签是 iroh-serve-v${VERSION}）" >&2
  exit 1
}

# 本机平台 → 资产后缀（与 iroh-bin.ts 的 irohServePlatformKey 同形）
host_key() {
  local os arch
  os="$(uname -s)"; arch="$(uname -m)"
  [[ "$arch" == "x86_64" ]] && arch="amd64"
  case "$os" in
    Linux) echo "linux-$arch" ;;
    Darwin) echo "darwin-$arch" ;;
    *) echo "不支持的本机平台 $os" >&2; exit 1 ;;
  esac
}

build_target() {
  local target="${1:-}" suffix="$2"
  local -a args=(--release --manifest-path "$CRATE_DIR/Cargo.toml")
  [[ -n "$target" ]] && args+=(--target "$target")
  echo ">> cargo build ${args[*]}"
  cargo build "${args[@]}"
  local built="$CRATE_DIR/target/${target:+$target/}release/iroh-serve"
  [[ -f "$built" ]] || { echo "没找到产物 $built" >&2; exit 1; }
  mkdir -p "$OUT_DIR"
  local asset="iroh-serve-$VERSION-$suffix"
  cp "$built" "$OUT_DIR/$asset"
  if [[ "$DIST" == "1" ]]; then
    ( cd "$OUT_DIR" && sha256sum "$asset" > "$asset.sha256" )
  fi
  printf '   %s  %s\n' "$(du -h "$OUT_DIR/$asset" | cut -f1)" "$OUT_DIR/$asset"
}

if [[ -n "$TARGET" ]]; then
  build_target "$TARGET" "${TARGET/unknown-/}"
else
  build_target "" "$(host_key)"
fi

if [[ "$ANDROID" == "1" ]]; then
  # NDK 只提供链接器，不提供 Rust 标准库 —— 目标必须事先装好（rustup target add）。
  if ! rustup target list --installed | grep -qx "$ANDROID_TARGET"; then
    echo "缺 rust target ${ANDROID_TARGET}：rustup target add $ANDROID_TARGET" >&2
    exit 1
  fi
  NDK_HOME="${ANDROID_NDK_HOME:-${ANDROID_HOME:-$HOME/Android/Sdk}/ndk/28.2.13676358}"
  CLANG="$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android31-clang"
  [[ -x "$CLANG" ]] || { echo "找不到 NDK clang：${CLANG}（设 ANDROID_NDK_HOME）" >&2; exit 1; }
  TOOLBIN="$(dirname "$CLANG")"
  export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CLANG"
  export CC_aarch64_linux_android="$CLANG"
  # cc-rs 还要 ar：NDK 里只叫 llvm-ar（没有 aarch64-linux-android-ar 这个别名），
  # 不显式给就会报 `failed to find tool "aarch64-linux-android-ar"`。
  export AR_aarch64_linux_android="$TOOLBIN/llvm-ar"
  echo ">> cargo build --release --target ${ANDROID_TARGET}（cdylib）"
  cargo build --release --target "$ANDROID_TARGET" --manifest-path "$CRATE_DIR/Cargo.toml"
  SO="$CRATE_DIR/target/$ANDROID_TARGET/release/libiroh_serve.so"
  [[ -f "$SO" ]] || { echo "没找到 $SO" >&2; exit 1; }
  # 客户端按固定名加载（DshIrohPlugin.kt 里 System.loadLibrary("iroh_bridge")），
  # 所以这里必须改名，不能直接用 libiroh_serve.so。
  mkdir -p "$CHAT_JNILIBS"
  cp "$SO" "$CHAT_JNILIBS/libiroh_bridge.so"
  printf '   %s  %s\n' "$(du -h "$CHAT_JNILIBS/libiroh_bridge.so" | cut -f1)" "$CHAT_JNILIBS/libiroh_bridge.so"
fi

echo "完成（版本 ${VERSION}）"
