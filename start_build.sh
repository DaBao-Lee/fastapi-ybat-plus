#!/usr/bin/env bash
# 生产模式启动：单 worker、不开 reload、限时优雅关闭，前端由后端静态托管。
# 后端依赖进程内模型缓存与推理锁，因此保持单 worker。
# 环境变量覆盖: APP_HOST / APP_PORT / APP_PYTHON
# 用法: ./start_build.sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_NAME="ybat"
BACKEND_MODULE="backend.app:app"
HOST="${APP_HOST:-127.0.0.1}"
PORT="${APP_PORT:-8000}"
PYTHON="${APP_PYTHON:-python3}"

cd "$ROOT_DIR"
command -v "$PYTHON" >/dev/null 2>&1 || { echo "[$PROJECT_NAME] 错误：未找到 Python：$PYTHON" >&2; exit 1; }

echo "[$PROJECT_NAME] 启动后端（单 worker，静态托管 frontend）…"
echo "      访问地址：http://$HOST:$PORT"
exec "$PYTHON" -m uvicorn "$BACKEND_MODULE" --host "$HOST" --port "$PORT" --workers 1 --timeout-graceful-shutdown 5
