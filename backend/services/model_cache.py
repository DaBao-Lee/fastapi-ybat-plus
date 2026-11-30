"""YOLO 权重加载、预热与进程内模型缓存。"""

import threading
import time
from collections import OrderedDict
from pathlib import Path

from fastapi import HTTPException
from PIL import Image

from ..config import MODEL_CACHE_LIMIT, WEIGHTS_DIR
from .detector import (
    detect_boxes,
    detector_engine,
    detector_weight_file_name,
    load_detector as build_detector,
)

_model_cache = OrderedDict()
_warmed_models = set()
_model_lock = threading.Lock()
predict_lock = threading.Lock()


def resolve_weight_path(weights_file_name: str) -> Path:
    """定位 weights 目录里的权重文件，不存在时抛 404。"""
    weights_path = WEIGHTS_DIR / Path(weights_file_name).name

    if not weights_path.is_file():
        raise HTTPException(
            status_code=404, detail=f"权重文件不存在：{weights_file_name}"
        )

    return weights_path


def compute_weight_signature(weights_path: Path) -> tuple:
    """缓存签名：.pt 取自身修改时间，.onnx 另外带上同名 .pt（类名兜底与回退用）。"""
    if weights_path.suffix.lower() != ".onnx":
        return (weights_path.stat().st_mtime, 0.0)

    sibling_pt = weights_path.with_suffix(".pt")
    sibling_modified_time = sibling_pt.stat().st_mtime if sibling_pt.is_file() else 0.0

    return (weights_path.stat().st_mtime, sibling_modified_time)


def load_detector(weights_file_name: str) -> dict:
    """按文件名与修改时间加载并缓存检测器，超出上限淘汰最久未用。"""
    weights_path = resolve_weight_path(weights_file_name)
    file_name = weights_path.name
    signature = compute_weight_signature(weights_path)

    with _model_lock:
        cached = _model_cache.get(file_name)

        if cached is not None and cached[0] == signature:
            _model_cache.move_to_end(file_name)

            return cached[1]

        detector = build_detector(weights_path)

        _model_cache[file_name] = (signature, detector)
        _model_cache.move_to_end(file_name)

        while len(_model_cache) > MODEL_CACHE_LIMIT:
            evicted_name = next(iter(_model_cache))
            _model_cache.popitem(last=False)
            stale_keys = [key for key in _warmed_models if key[0] == evicted_name]
            _warmed_models.difference_update(stale_keys)

        return detector


def warm_up_model(weights_file_name: str) -> dict:
    """加载权重并做一次 dummy 推理，提前摊掉首帧的初始化开销。"""
    weights_path = resolve_weight_path(weights_file_name)
    file_name = weights_path.name
    signature = compute_weight_signature(weights_path)
    warm_key = (file_name, signature)

    with _model_lock:
        cached = _model_cache.get(file_name)

        if (
            cached is not None
            and cached[0] == signature
            and warm_key in _warmed_models
        ):
            detector = cached[1]

            return {
                "file_name": file_name,
                "loaded_file_name": detector_weight_file_name(detector),
                "warm_up_seconds": 0.0,
                "is_warm": True,
                "engine": detector_engine(detector),
                "providers": detector["providers"],
            }

    start_time = time.perf_counter()
    detector = load_detector(file_name)

    with predict_lock:
        try:
            detect_boxes(detector, Image.new("RGB", (640, 640)), 0.25, 640, 0.7)
        except HTTPException:
            raise
        except Exception as error:
            raise HTTPException(status_code=500, detail=f"预热失败：{error}")

    with _model_lock:
        _warmed_models.add(warm_key)

    return {
        "file_name": file_name,
        "loaded_file_name": detector_weight_file_name(detector),
        "warm_up_seconds": round(time.perf_counter() - start_time, 2),
        "is_warm": False,
        "engine": detector_engine(detector),
        "providers": detector["providers"],
    }


def invalidate_cached_model(weights_file_name: str) -> None:
    """清掉指定权重及其同 stem 伙伴（.pt/.onnx）的缓存与预热记录。"""
    weights_path = Path(weights_file_name)
    other_suffix = ".onnx" if weights_path.suffix.lower() == ".pt" else ".pt"
    related_names = {
        weights_path.name,
        weights_path.with_suffix(other_suffix).name,
    }

    with _model_lock:
        for file_name in related_names:
            _model_cache.pop(file_name, None)

        stale_keys = [key for key in _warmed_models if key[0] in related_names]
        _warmed_models.difference_update(stale_keys)
