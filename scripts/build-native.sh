#!/data/data/com.termux/files/usr/bin/bash
# Build only the native dependencies used by this installation. No npm lifecycle scripts.
set -euo pipefail
DSH_DIR="$1"
WORK="$2"
BUNDLE="$(cd "$(dirname "$0")/.." && pwd)"
MOD="$DSH_DIR/node_modules"
ARCH="$(node -p process.arch)"
case "$ARCH" in
  arm64) target=aarch64-linux-android30 ;;
  x64)   target=x86_64-linux-android30 ;;
  *) echo "仅支持 arm64 / x64 Termux（当前 $ARCH）" >&2; exit 1 ;;
esac

# Termux ships headers matching its patched Node and its Android sysroot.
# Do not download vanilla headers or modify a user's node-gyp cache.
test -f "$PREFIX/include/node/node_api.h" || { echo "缺少 Termux Node 头文件" >&2; exit 1; }
GYP="$(npm root -g)/npm/node_modules/node-gyp/bin/node-gyp.js"
if [[ ! -f "$GYP" ]]; then
  npm install --prefix "$WORK/gyp" --no-audit --no-fund --ignore-scripts --no-save node-gyp@12.4.0
  GYP="$WORK/gyp/node_modules/node-gyp/bin/node-gyp.js"
fi
echo "[native] node-pty"
(
  cd "$MOD/node-pty"
  GYP_DEFINES="android_ndk_path=''" node "$GYP" rebuild --nodedir="$PREFIX" -j 2
)
echo "[native] koffi"
(
  cd "$MOD/koffi"
  export CFLAGS="-target $target -I$PREFIX/include"
  export CXXFLAGS="$CFLAGS" CMAKE_BUILD_PARALLEL_LEVEL=2 MAKEFLAGS=-j2
  node ./cnoke.cjs -P . -D src/koffi --prebuild --release
)

if [[ -d "$MOD/@deepseek-ai/node-addon-system" ]]; then
  echo "[native] flock"
  # Build upstream's own asynchronous LOCK_EX|LOCK_NB binding for bionic.
  (
    cd "$MOD/@deepseek-ai/node-addon-system"
    clang -shared -fPIC -DNAPI_VERSION=8 -I"$PREFIX/include/node" src/flock.c -o lib/system.node
  )
fi

echo "[native] sharp WebAssembly"
sharp_version="$(cd "$MOD/sharp" && node -p 'require("./package.json").version')"
npm install --prefix "$WORK/wasm" --no-audit --no-fund --ignore-scripts --no-save "@img/sharp-wasm32@$sharp_version"
# Keep the wasm package and its whole dependency tree private to sharp.
mkdir -p "$MOD/sharp/node_modules"
cp -R "$WORK/wasm/node_modules/." "$MOD/sharp/node_modules/"

# 0.1.x can load the internals with --expose-internals alone.
if ! grep -q 'node-addon-require-builtin' "$MOD/@deepseek-ai/dsh-app-boot/lib/index.js"; then exit 0; fi
echo "[native] node-addon-require-builtin"
narb="$MOD/node-addon-require-builtin"
version="$(cd "$narb" && node -p 'require("./package.json").version')"
case "$version" in
  0.1.10)
    rev=3f5cb21f502d5bba1869da55d38958ecab32499e
    digest=4310a0a3991e5d4cbe97fa218894ffb43d4e3c97a244866e9983b81be972edbc ;;
  *) echo "尚未验证 node-addon-require-builtin $version，停止安装以保护旧版本。" >&2; exit 1 ;;
esac
archive="node-addon-require-builtin-$version.tar.gz"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/dsh-android"
mkdir -p "$cache" "$WORK/narb"
verify() { [[ -f "$1" ]] && [[ "$(sha256sum "$1" | cut -d' ' -f1)" == "$digest" ]]; }
if verify "$BUNDLE/vendor/$archive"; then
  src_archive="$BUNDLE/vendor/$archive"
elif verify "$cache/$archive"; then
  src_archive="$cache/$archive"
else
  src_archive="$WORK/$archive"
  curl -fLsS --retry 2 --connect-timeout 15 --max-time 120 \
    "https://codeload.github.com/deepseek-ai/dsh-node-addon-require-builtin/tar.gz/$rev" -o "$src_archive"
  verify "$src_archive" || { echo "原生模块源码 SHA256 校验失败" >&2; exit 1; }
  cp "$src_archive" "$cache/$archive"
fi
tar -xzf "$src_archive" -C "$WORK/narb" --strip-components=1
npm install --prefix "$WORK/headers" --ignore-scripts --no-save --no-audit --no-fund node-addon-api@8.9.0
# Equivalent to upstream scripts/build.ts's N-API 9, require-builtin target.
# This release already handles both bionic architectures in platform.cc.
src="$WORK/narb/packages/native/src"
out="$narb/build/napi/napi-v9-android-$ARCH"
mkdir -p "$out"
clang++ -shared -fPIC -pthread -std=c++17 -fno-exceptions -fvisibility=hidden \
  -DNAPI_VERSION=9 -DNARB_BACKEND=1 -DNARB_PRODUCT=1 \
  -DNODE_ADDON_API_DISABLE_CPP_EXCEPTIONS -DNODE_GYP_MODULE_NAME=require_builtin \
  -I"$PREFIX/include/node" -I"$WORK/headers/node_modules/node-addon-api" \
  "$src"/{node_api_addon,debug_trace,native_types,runtime_symbol,require_builtin_probe,runtime_compat_napi}.cc \
  "$src"/runtime_context/*.cc "$src"/runtime_probe/*.cc -o "$out/require_builtin.node"
