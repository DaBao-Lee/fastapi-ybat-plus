"""权重文件列表与上传写入。"""

from datetime import datetime
from pathlib import Path

from fastapi import HTTPException, UploadFile

from ..config import WEIGHT_EXTENSIONS, WEIGHTS_DIR
from .model_cache import invalidate_cached_model


def list_weight_files() -> list:
    """列出 weights 目录下的 .pt/.onnx 文件，按修改时间倒序。"""
    weight_paths = [
        path
        for path in WEIGHTS_DIR.iterdir()
        if path.is_file() and path.suffix.lower() in WEIGHT_EXTENSIONS
    ]
    weight_paths.sort(key=lambda path: path.stat().st_mtime, reverse=True)

    return [
        {
            "file_name": path.name,
            "size_bytes": path.stat().st_size,
            "modified_at": datetime.fromtimestamp(path.stat().st_mtime).isoformat(
                timespec="seconds"
            ),
        }
        for path in weight_paths
    ]


def save_weight_file(upload_file: UploadFile) -> str:
    """把上传的权重写入 weights 目录，同名覆盖并清掉缓存，返回文件名。"""
    file_name = Path(upload_file.filename or "").name

    if file_name == "":
        raise HTTPException(status_code=400, detail="上传文件名为空")

    if Path(file_name).suffix.lower() not in WEIGHT_EXTENSIONS:
        raise HTTPException(status_code=400, detail="只支持 .pt 或 .onnx 权重文件")

    weights_path = WEIGHTS_DIR / file_name

    with weights_path.open("wb") as file_handle:
        while True:
            chunk = upload_file.file.read(1024 * 1024)

            if not chunk:
                break

            file_handle.write(chunk)

    invalidate_cached_model(file_name)

    return file_name
