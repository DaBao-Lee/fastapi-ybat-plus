#!/usr/bin/env bash
# 开发模式启动/停止：仅启动 FastAPI 后端（uvicorn --reload），前端由后端静态托管。
# 环境变量覆盖: APP_HOST / APP_PORT / APP_PYTHON
# 用法: ./start.sh [start|stop|restart]
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_NAME="ybat"
HOST="${APP_HOST:-127.0.0.1}"
PORT="${APP_PORT:-8000}"
LOG_DIR="$ROOT_DIR/logs"

mkdir -p "$LOG_DIR"

log() { printf '[%s] %s\n' "$PROJECT_NAME" "$*"; }
fail() { printf '[%s] 错误：%s\n' "$PROJECT_NAME" "$*" >&2; exit 1; }

# 先递归结束子进程（uvicorn reload 的子进程等），再结束自身
kill_tree() {
  local pid="$1" signal="${2:-TERM}" child
  while IFS= read -r child; do
    [[ -n "$child" ]] && kill_tree "$child" "$signal"
  done < <(pgrep -P "$pid" 2>/dev/null || true)
  kill -"$signal" "$pid" 2>/dev/null || true
}

stop_process() {
  local name="$1" pid i
  local pid_file="$LOG_DIR/$name.pid"
  [[ -f "$pid_file" ]] || return 0
  pid="$(cat "$pid_file")"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    kill_tree "$pid" TERM
    for i in {1..25}; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.2
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill_tree "$pid" KILL
      log "已强制停止 $name（PID $pid）"
    else
      log "已停止 $name（PID $pid）"
    fi
  fi
  rm -f "$pid_file"
}

wait_for_health() {
  local url="http://$HOST:$PORT/api/health" i
  for i in $(seq 1 60); do
    if "$PYTHON" -c 'import sys, urllib.request; urllib.request.urlopen(sys.argv[1], timeout=1).close()' "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

open_browser() {
  local url="http://$HOST:$PORT/ybat.html"
  if [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "$url" >/dev/null 2>&1 &
  else
    log "无桌面环境或未找到浏览器打开命令，请手动访问：$url"
  fi
}

case "${1:-start}" in
  stop) stop_process backend; exit 0 ;;
  start|restart) ;;
  *) fail "未知参数：$1（可用：start / stop / restart）" ;;
esac

if [[ -n "${APP_PYTHON:-}" ]]; then
  PYTHON="$APP_PYTHON"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON="python"
else
  fail "未找到 Python，请先安装 Python 3.10+"
fi
command -v "$PYTHON" >/dev/null 2>&1 || fail "未找到指定的 Python：$PYTHON"
[[ -f "$ROOT_DIR/backend/app.py" ]] || fail "后端入口不存在：$ROOT_DIR/backend/app.py"

stop_process backend

log "启动后端（http://$HOST:$PORT，开发模式 reload）…"
(
  cd "$ROOT_DIR" || exit 1
  nohup "$PYTHON" -m uvicorn backend.app:app --host "$HOST" --port "$PORT" --reload >"$LOG_DIR/backend.log" 2>&1 &
  echo $! >"$LOG_DIR/backend.pid"
)

if wait_for_health; then
  open_browser
else
  log "后端暂未就绪，请查看日志：$LOG_DIR/backend.log" >&2
fi
log "启动完成。日志：$LOG_DIR/backend.log"
