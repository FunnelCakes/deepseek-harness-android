#!/data/data/com.termux/files/usr/bin/bash
# Only manage the loopback process that this launcher started.
set -euo pipefail
umask 077
base="$HOME/dsh"
storage="$base/storage"
log="$storage/dsh.log"
state="$storage/dsh.pid"
mkdir -p "$storage"
chmod 700 "$storage"
# setup runs the same ownership check before installing tools and again
# while holding this lock. The check itself never changes any process.
if [[ "${1:-}" != check ]]; then
  exec 9>"$storage/service.lock"
  flock -n 9 || { echo "[dsh] 另一个启动、停止或安装操作正在进行" >&2; exit 1; }
fi

fail() { printf '[dsh] %s\n' "$*" >&2; exit 1; }

# /proc/<pid>/stat field 22 is the start time. A recycled PID must never
# let a stale state file stop another app, another profile or a second dsh.
started_at() {
  local stat
  IFS= read -r stat < "/proc/$1/stat" || return 1
  stat="${stat##*) }"
  local fields=()
  read -ra fields <<< "$stat"
  [[ "${fields[0]}" != Z ]] || return 1
  printf '%s\n' "${fields[19]}"
}

ours() {
  [[ "$pid" =~ ^[1-9][0-9]*$ && "$start" =~ ^[0-9]+$ && "$port" =~ ^[1-9][0-9]{0,4}$ ]] || return 1
  [[ "$(started_at "$pid" 2>/dev/null)" == "$start" ]] || return 1
  local args=()
  mapfile -d '' -t args < "/proc/$pid/cmdline" || return 1
  [[ "${args[2]:-}" == */@deepseek-ai/dsh/lib/bin.js && "${args[*]:3}" == "web --no-open --host 127.0.0.1 --port $port" ]]
}

stop() {
  if ! ours; then
    echo "[dsh] 未发现由本脚本启动的服务"
    return 0
  fi
  kill -TERM "$pid"
  for _ in {1..60}; do
    if ! ours; then
      rm -f "$state"
      echo "[dsh] 已停止 (pid $pid)"
      return 0
    fi
    sleep 0.25
  done
  fail "进程 $pid 尚未退出，请查看 $log"
}

entry_url() {
  [[ -r "$log" ]] || return 1
  # 0.2+ prints a private login URL. Only accept the local address we bound.
  awk -v url="http://127.0.0.1:$port" '
    $1 == "dsh" && $2 == "web:" && ($3 == url || index($3, url "/") == 1) { print $3; exit }
  ' "$log"
}

show() {
  local url="$1"
  if [[ "${1:-}" == "" ]]; then fail "未找到本机登录地址，请检查 $log"; fi
  if [[ "$show_url" == 1 ]]; then
    printf '%s\n' "$url"
  elif [[ "${DSH_NO_OPEN:-0}" != 1 ]]; then
    if ! termux-open-url "$url" 9>&-; then
      echo "[dsh] 请运行 bash ~/dsh/start_dsh.sh --url 查看私有登录地址"
    fi
  fi
}

start_web() {
  if ours; then
    echo "[dsh] 已在本机端口 $port 运行"
    show "$(entry_url)"
    return
  fi
  port="${DSH_PORT:-3080}"
  if [[ ! "$port" =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
    fail "DSH_PORT 必须是 1 到 65535 的整数"
  fi
  command -v dsh >/dev/null || fail "找不到 dsh，请先运行 bash setup.sh"
  if curl --noproxy '*' --max-time 2 -s -o /dev/null "http://127.0.0.1:$port/"; then
    fail "端口 $port 已被其他服务占用。请用 DSH_PORT 指定空闲端口，例如 DSH_PORT=$((port % 65535 + 1)) bash ~/dsh/start_dsh.sh"
  fi

  # The URL in this log is equivalent to a login. Replace any old log
  # instead of following symlinks or inheriting permissive file modes.
  local tmp
  tmp="$(mktemp "$storage/dsh.log.XXXXXX")"
  mv -Tf "$tmp" "$log"
  nohup dsh web --no-open --host 127.0.0.1 --port "$port" >"$log" 2>&1 </dev/null 9>&- &
  pid=$!
  start="$(started_at "$pid")" || fail "进程启动失败，请检查 $log"
  printf '%s %s %s\n' "$pid" "$start" "$port" > "$state"
  echo "[dsh] 启动中 (pid $pid)，日志 $log"
  for _ in {1..90}; do
    if [[ "$(started_at "$pid" 2>/dev/null)" != "$start" ]]; then
      rm -f "$state"
      fail "服务已退出，请查看 $log 和 ~/.dsh/logs/（分享前请移除登录链接）"
    fi
    local url
    url="$(entry_url)"
    if [[ -n "$url" ]] && ours && curl --noproxy '*' --max-time 2 -s -o /dev/null "http://127.0.0.1:$port/"; then
      echo "[dsh] 已就绪 (127.0.0.1:$port)"
      show "$url"
      return
    fi
    sleep 1
  done
  fail "等待登录地址超时，请检查 $log，可用 bash ~/dsh/stop_dsh.sh 停止"
}

pid="" start="" port="" show_url=0
if [[ -f "$state" ]]; then read -r pid start port < "$state" || true; fi
if [[ "${2:-}" == "--url" ]]; then show_url=1; fi
case "${1:-}" in
  check)
    if ours; then fail "请先停止正在运行的服务：bash ~/dsh/stop_dsh.sh"; fi ;;
  start) start_web ;;
  stop) stop ;;
  restart)
    if ours; then export DSH_PORT="${DSH_PORT:-$port}"; fi
    stop
    start_web ;;
  *) fail "用法: bash service.sh {start|stop|restart} [--url]" ;;
esac
