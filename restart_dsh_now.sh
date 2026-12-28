#!/data/data/com.termux/files/usr/bin/bash
set -eu
exec bash "$(dirname "$0")/scripts/service.sh" restart "$@"
