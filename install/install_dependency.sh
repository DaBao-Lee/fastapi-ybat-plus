#!/usr/bin/env bash
# 安装 requirements.txt 中的 Python 依赖（清华 PyPI 镜像）。
# 执行前自动切到脚本所在目录，结束后提示安装结果。
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if command -v python3 >/dev/null 2>&1; then
    PYTHON="python3"
elif command -v python >/dev/null 2>&1; then
    PYTHON="python"
else
    echo "[ERROR] 未找到 Python，请先安装 Python 3.10+" >&2
    exit 1
fi

if "$PYTHON" -m pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple; then
    echo "[OK] 依赖安装完成。请在上级目录执行 ./start.sh 或 ./start_build.sh 启动后端。"
else
    echo "[ERROR] 依赖安装失败，请查看上方 pip 输出。" >&2
    exit 1
fi
