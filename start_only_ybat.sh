#!/usr/bin/env bash
# 直接用默认浏览器打开 standalone 前端页面（file:// 模式，不启动后端）。
# 仅提供手动标注与快捷键说明，自动标注与视频导入不可用。
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PAGE_PATH="$ROOT_DIR/frontend/ybat.html"

[[ -f "$PAGE_PATH" ]] || { echo "[ybat] 错误：页面不存在：$PAGE_PATH" >&2; exit 1; }

if [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$PAGE_PATH"
elif command -v open >/dev/null 2>&1; then
  open "$PAGE_PATH"
else
  echo "[ybat] 无桌面环境或未找到浏览器打开命令，请手动打开：$PAGE_PATH" >&2
  exit 1
fi
