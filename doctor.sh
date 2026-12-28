#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd)"
export PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
root="${DSH_DIR:-$(npm root -g)/@deepseek-ai/dsh}"
node --expose-internals "$here/scripts/check.mjs" "$root"
