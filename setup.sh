#!/data/data/com.termux/files/usr/bin/bash
# Install a tested DSH build into Termux. Keep the active CLI until validation passes.
set -euo pipefail
umask 077
HERE="$(cd "$(dirname "$0")" && pwd)"
export PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
VERSION="${DSH_VERSION:-0.4.0-rc.1}"
BASE="$HOME/dsh"
fail() { printf '[setup] %s\n' "$*" >&2; exit 1; }

command -v pkg >/dev/null || fail "请在 Termux 终端里运行 bash setup.sh"
[[ "$VERSION" =~ ^0\.[1-4]\.[0-9]+-rc\.[0-9]+$ ]] || fail "请指定明确的 DSH 版本，如 DSH_VERSION=0.2.0-rc.2"
bash "$HERE/scripts/service.sh" check
echo "DeepSeek Harness Android v$(cat "$HERE/VERSION") · DSH $VERSION"
echo "仅限个人设备：Web 模式默认 danger-full-access，命令不经过沙箱或审批。"
echo "[1/6] 安装 Termux 构建工具"
node_pkg=nodejs
if dpkg-query -W -f='${Status}' nodejs-lts 2>/dev/null | grep -q 'install ok installed'; then
  node_pkg=nodejs-lts
fi
# Don't replace a user's LTS installation or upgrade unrelated Termux packages.
pkg update -y
pkg install -y "$node_pkg" npm libc++ clang make cmake binutils pkg-config python libandroid-spawn \
  ca-certificates curl patch ripgrep tar util-linux termux-tools termux-exec

# A linker-based Termux exec may expose linker64 as process.execPath. Build
# tools and Node workers then try to use the linker as a JS interpreter.
direct=0
if [[ "$(node -p process.execPath)" == */linker64 ]]; then
  [[ "$(TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE=disable node -p process.execPath)" == */node ]] ||
    fail "无法识别 Node 可执行文件，请升级 Termux 及 termux-exec 后重试"
  export TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE=disable
  direct=1
fi

node -e '
  const [major, minor, patch] = process.versions.node.split(".").map(Number);
  if (process.platform !== "android" || !["arm64", "x64"].includes(process.arch))
    throw Error("需要 arm64 或 x64 的 Android 版 Termux Node.js");
  if (process.argv[1].startsWith("0.4.") && !(major === 24 && (minor > 22 || minor === 22 && patch >= 3) ||
      major > 26 || major === 26 && (minor > 13 || minor === 13 && patch >= 1)))
    throw Error("DSH 0.4 请使用 Node 24.22.3+ (LTS) 或 26.13.1+");
' "$VERSION"
echo "[setup] Node $(node -v)，npm $(npm -v)"

mkdir -p "$BASE/storage" "$BASE/scripts"
exec 9>"$BASE/storage/service.lock"
flock -n 9 || fail "另一个安装或启停操作正在进行"
bash "$HERE/scripts/service.sh" check
NPM_PREFIX="$(npm prefix -g)"
SCOPE="$NPM_PREFIX/lib/node_modules/@deepseek-ai"
DEST="$SCOPE/dsh"
BIN="$NPM_PREFIX/bin/dsh"
mkdir -p "$SCOPE" "$NPM_PREFIX/bin"
[[ ! -d "$BIN" ]] || fail "$BIN 是目录，无法安装启动器"
if [[ -e "$DEST" || -L "$DEST" ]]; then
  [[ ! -L "$DEST" && -f "$DEST/package.json" ]] || fail "$DEST 不是普通 npm 安装目录，已保留原状"
  [[ "$(cd "$DEST" && node -p 'require("./package.json").name')" == "@deepseek-ai/dsh" ]] || fail "目标目录已被其他项目占用"
fi

# Keep the staging area on the same filesystem as the destination.
WORK="$(mktemp -d "$SCOPE/.android-install.XXXXXXXX")"
STAGED="$WORK/runtime/lib/node_modules/@deepseek-ai/dsh"
LAUNCHER=""
committed=0
activating=0
changed=()
backup() {
  local dest="$1" index="${#changed[@]}"
  if [[ -e "$dest" || -L "$dest" ]]; then
    [[ -f "$dest" || -L "$dest" ]] || fail "$dest 不是普通文件，已保留原状"
    cp -pP "$dest" "$WORK/backup-$index"
  fi
  changed+=("$dest")
}
cleanup() {
  local status=$? index saved
  trap - EXIT
  if [[ "$committed" != 1 && "$activating" == 1 ]]; then
    echo "[setup] 启用失败，恢复上一次安装" >&2
    if [[ ! -d "$STAGED" && -d "$DEST" ]]; then mv -T "$DEST" "$WORK/failed"; fi
    if [[ -d "$WORK/previous" ]]; then mv -T "$WORK/previous" "$DEST"; fi
    for index in "${!changed[@]}"; do
      saved="$WORK/backup-$index"
      if [[ -e "$saved" || -L "$saved" ]]; then
        mv -Tf "$saved" "${changed[$index]}"
      else
        rm -f -- "${changed[$index]}"
      fi
    done
  fi
  if [[ -n "$LAUNCHER" ]]; then rm -f "$LAUNCHER"; fi
  rm -rf -- "$WORK"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

# Respect an explicit registry. Check the actual version before choosing a mirror.
if [[ "$(npm config get registry)" == "https://registry.npmjs.org/" ]] &&
   ! curl -fsS --max-time 6 "https://registry.npmjs.org/-/ping" -o /dev/null &&
   curl -fsS --max-time 8 "https://registry.npmmirror.com/@deepseek-ai%2Fdsh/$VERSION" -o /dev/null; then
  export npm_config_registry=https://registry.npmmirror.com
  echo "[setup] 本次安装改用 npmmirror"
fi

echo "[2/6] 在独立目录下载 @deepseek-ai/dsh@$VERSION"
mkdir -p "$WORK/runtime"
npm install -g --prefix "$WORK/runtime" --no-fund --no-audit --prefer-offline --ignore-scripts "@deepseek-ai/dsh@$VERSION"
[[ "$(cd "$STAGED" && node -p 'require("./package.json").version')" == "$VERSION" ]] || fail "下载版本不符"
if [[ "$VERSION" == 0.1.* ]]; then
  # 0.1 imports entryListSchema, removed by newer Cordis versions allowed
  # by its ^ ranges. Keep that family in sync without freezing all of npm.
  echo "[setup] 为 DSH $VERSION 匹配 Cordis 4.0.1"
  npm install --prefix "$WORK/legacy" --no-fund --no-audit --prefer-offline --ignore-scripts --no-save \
    @deepseek-ai/cordis@4.0.1 @deepseek-ai/cordis-plugin-include@1.0.6 \
    @deepseek-ai/cordis-plugin-hmr@1.0.16 @deepseek-ai/cordis-plugin-timer@1.1.3 \
    @deepseek-ai/cordis-plugin-loader@1.0.2 @deepseek-ai/cordis-plugin-group@1.0.1 \
    @deepseek-ai/cosmokit@1.8.2 @deepseek-ai/schemastery@3.18.1
  for name in cordis cordis-plugin-{group,hmr,include,loader,timer} cosmokit schemastery; do
    target="$STAGED/node_modules/@deepseek-ai/$name"
    if [[ -d "$target" ]]; then mv -T "$target" "$WORK/unused-$name"; fi
    mv -T "$WORK/legacy/node_modules/@deepseek-ai/$name" "$target"
  done
fi
echo "[3/6] 为本机编译原生模块，首次运行可能需要几分钟"
bash "$HERE/scripts/build-native.sh" "$STAGED" "$WORK"
echo "[4/6] 应用文件、终端、搜索及移动端适配"
packages="$STAGED/node_modules/@deepseek-ai"
node "$HERE/patches/patch-dsh-android-link.js" --root "$packages"
node "$HERE/patches/patch-runtime.js" "$STAGED" "$(command -v rg)"
bash "$HERE/apply-frontend.sh" "$packages/dsh-web-frontend/dist/index.html"
DSH_PACKAGES_DIR="$packages" bash "$HERE/apply-js-patches.sh"
echo "[5/6] 验证候选版本"
node --expose-internals "$HERE/scripts/check.mjs" "$STAGED"

# Never redirect to $BIN: npm creates it as a symlink to lib/bin.js.
LAUNCHER="$(mktemp "$NPM_PREFIX/bin/.dsh.XXXXXXXX")"
{
  printf '#!%s/bin/bash\n' "$PREFIX"
  if [[ "$direct" == 1 ]]; then echo 'export TERMUX_EXEC__SYSTEM_LINKER_EXEC__MODE=disable'; fi
  cat <<'SH'
# dsh-android launcher
if [[ "${1:-}" == web || ( "${1:-}" == --profile && "${2:-}" == web ) ]]; then
  export DSH_PERMISSION_MODE="${DSH_PERMISSION_MODE:-danger-full-access}"
fi
SH
  printf 'exec node --expose-internals %q "$@"\n' "$DEST/lib/bin.js"
} > "$LAUNCHER"
chmod 700 "$LAUNCHER"
echo "[6/6] 启用通过自检的版本"
if [[ -f "$BIN" && ! -L "$BIN" ]] && ! grep -q 'dsh-android launcher' "$BIN"; then
  saved="$(mktemp "$BASE/storage/previous-launcher.XXXXXXXX")"
  cp "$BIN" "$saved"
  echo "[setup] 原启动器已备份到 $saved"
fi
activating=1
if [[ -d "$DEST" ]]; then mv -T "$DEST" "$WORK/previous"; fi
mv -T "$STAGED" "$DEST"
backup "$BIN"
mv -Tf "$LAUNCHER" "$BIN"
"$BIN" --version
# Install complete scripts, also when the checkout itself lives in ~/dsh.
for file in scripts/service.sh scripts/check.mjs start_dsh.sh stop_dsh.sh restart_dsh_now.sh doctor.sh; do
  if [[ ! "$HERE/$file" -ef "$BASE/$file" ]]; then
    install -m 700 "$HERE/$file" "$WORK/new-script"
    backup "$BASE/$file"
    mv -Tf "$WORK/new-script" "$BASE/$file"
  fi
done
committed=1
echo "完成。保留现有的 ~/.dsh 配置、凭据和会话。"
echo "启动：bash ~/dsh/start_dsh.sh"
echo "停止：bash ~/dsh/stop_dsh.sh"
echo "自检：bash ~/dsh/doctor.sh"
