#!/data/data/com.termux/files/usr/bin/bash
# Apply only optimizations whose target is present on this DSH version.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DSH_PACKAGES_DIR="${DSH_PACKAGES_DIR:-$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai}"
cd "$DSH_PACKAGES_DIR"
version="$(node -p 'require("./dsh-host-frontend-static/package.json").version')"

# These three patches share one wire format. Preflight all of them before
# changing any file. 0.2+ has a different history protocol and client store.
apply_group() {
  local name file
  local pending=()
  for name in "$@"; do
    file="$HERE/patches/$name.patch"
    [[ -r "$file" ]] || { echo "[cache] 缺少 $name" >&2; return 1; }
    if patch --dry-run -s -f -R -p1 -i "$file" >/dev/null 2>&1; then
      echo "[cache] 已应用 $name"
    elif patch --dry-run -s -f -p1 -i "$file" >/dev/null 2>&1; then
      pending+=("$file")
    else
      echo "[cache] $version 不匹配 $name，跳过该组可选优化" >&2
      return 0
    fi
  done
  for file in "${pending[@]}"; do
    patch -s -f -p1 --no-backup-if-mismatch -i "$file"
    echo "[cache] 已应用 $(basename "$file")"
  done
}
if [[ "$version" == 0.1.* ]]; then
  apply_group 01-apiproxy-history-slim 02-runtime-incremental-resync 03-connection-history-schema
  apply_group 05-client-modules-cache
fi

# 0.4 already honors ETags and caches rev-addressed plugins. Keep the native
# 304 path. On older versions only fingerprinted /assets/ files are immutable.
static=dsh-host-frontend-static/lib/index.js
if grep -q 'if-none-match' "$static"; then
  echo "[cache] $version 使用上游 ETag 缓存"
elif grep -q 'res.writeHead(200, { "content-type": type });' "$static"; then
  node - "$static" <<'JS'
const fs = require("node:fs");
const file = process.argv[2];
const src = fs.readFileSync(file, "utf8");
const anchor = 'res.writeHead(200, { "content-type": type });';
if (src.split(anchor).length !== 2 || !src.includes("function serveStatic(pathname,")) {
  throw new Error("静态资源响应结构不匹配");
}
const replacement = [
  'const hashedAsset = /^\\/assets\\/[^/]+-[\\w-]{8,}\\.[\\w.]+$/.test(pathname);',
  '\tres.writeHead(200, { "content-type": type, "cache-control": hashedAsset ? "public, max-age=31536000, immutable" : "no-cache" });'
].join("\n");
fs.writeFileSync(file, src.replace(anchor, () => replacement));
JS
elif ! grep -q 'const hashedAsset =' "$static"; then
  apply_group 04-frontend-static-cache
fi
