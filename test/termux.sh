#!/data/data/com.termux/files/usr/bin/bash
# Exercise the installed DSH adapters in a temporary directory. No model or network required.
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd)"
cd "${DSH_DIR:-$(npm root -g)/@deepseek-ai/dsh}"
node --expose-internals --input-type=module < "$here/../scripts/termux-smoke.mjs"
