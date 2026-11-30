"""检测器加载与推理：选中 .onnx 走 ONNX Runtime，否则用 ultralytics（PyTorch）。"""

# torch 必须先于 onnxruntime 导入：它会提前加载 CUDA/cuDNN DLL，否则 ONNX Runtime 拿不到 GPU
import torch  # noqa: F401

import ast
import logging
from pathlib import Path

import cv2
import numpy as np
from fastapi import HTTPException
from PIL import Image
from ultralytics import YOLO

logger = logging.getLogger(__name__)

try:
    import onnxruntime as onnx_runtime
except Exception as error:
    # 可选依赖：DLL 缺失等错误不能让后端启动失败，直接降级 PyTorch 推理
    onnx_runtime = None
    logger.warning("onnxruntime 导入失败，ONNX 引擎不可用：%s", error)

ONNX_MAX_DETECTIONS = 300
ONNX_PAD_VALUE = 114


def resolve_onnx_path(weights_path: Path):
    """返回可用的 ONNX 路径：选中文件是 .onnx 且存在时返回自身，否则返回 None。"""
    if weights_path.suffix.lower() == ".onnx" and weights_path.is_file():
        return weights_path

    return None


def create_onnx_session(onnx_path: Path):
    """按可用性优先 CUDA 创建 ONNX Runtime 会话。"""
    if onnx_runtime is None:
        raise RuntimeError("onnxruntime 未安装")

    available_providers = onnx_runtime.get_available_providers()
    providers = [
        provider
        for provider in ("CUDAExecutionProvider", "CPUExecutionProvider")
        if provider in available_providers
    ]

    if len(providers) == 0:
        raise RuntimeError("onnxruntime 没有可用 provider")

    return onnx_runtime.InferenceSession(str(onnx_path), providers=providers)


def read_onnx_names(session):
    """读取 ONNX 元数据里的类别名，缺失或损坏时返回 None。"""
    raw_names = session.get_modelmeta().custom_metadata_map.get("names")

    if raw_names is None:
        return None

    try:
        names = ast.literal_eval(raw_names)
    except (ValueError, SyntaxError):
        return None

    if not isinstance(names, dict) or len(names) == 0:
        return None

    try:
        # 个别导出器会把类名当 key，解析不了就按缺失处理
        return {int(key): str(value) for key, value in names.items()}
    except (TypeError, ValueError):
        return None


def resolve_static_input_size(input_shape):
    """静态图返回模型自身 (高, 宽)，动态图返回 None。"""
    height, width = input_shape[2], input_shape[3]

    if isinstance(height, int) and isinstance(width, int):
        return height, width

    return None


def load_detector(weights_path: Path) -> dict:
    """加载权重：选中 .onnx 时建 ONNX 会话，失败或选中 .pt 时用 PyTorch。"""
    detector = {
        "file_name": weights_path.name,
        "kind": "torch",
        "native_path": weights_path,
        "model": None,
        "session": None,
        "input_name": None,
        "input_size": None,
        "names": None,
        "providers": [],
        "onnx_path": None,
        "onnx_mtime": None,
        "onnx_error": "",
        "onnx_disabled": False,
    }

    onnx_path = None

    if weights_path.suffix.lower() == ".onnx":
        sibling_pt = weights_path.with_suffix(".pt")

        if sibling_pt.is_file():
            detector["native_path"] = sibling_pt

        onnx_path = resolve_onnx_path(weights_path)

    if onnx_path is not None:
        detector["onnx_path"] = onnx_path
        detector["onnx_mtime"] = onnx_path.stat().st_mtime

        try:
            session = create_onnx_session(onnx_path)
        except Exception as error:
            detector["onnx_error"] = f"ONNX 加载失败：{error}"
            logger.warning("ONNX 加载失败，回退 PyTorch 推理：%s", error)
        else:
            input_shape = session.get_inputs()[0].shape
            detector["kind"] = "onnx"
            detector["session"] = session
            detector["input_name"] = session.get_inputs()[0].name
            detector["input_size"] = resolve_static_input_size(input_shape)
            detector["names"] = read_onnx_names(session)
            detector["providers"] = list(session.get_providers())

            if detector["names"] is None and detector["native_path"].suffix.lower() == ".pt":
                detector["names"] = load_native_class_names(detector)

            if detector["names"] is None:
                raise HTTPException(
                    status_code=400,
                    detail="ONNX 权重缺少类名，无法与标注类别匹配",
                )

            return detector

    try:
        model = YOLO(str(detector["native_path"]))
    except Exception as error:
        raise HTTPException(status_code=500, detail=f"权重加载失败：{error}")

    detector["model"] = model

    if detector["names"] is None:
        detector["names"] = model.names

    return detector


def load_native_class_names(detector: dict):
    """ONNX 缺类名时从同名 .pt 权重里取，取不到返回 None。"""
    if detector["model"] is None:
        try:
            detector["model"] = YOLO(str(detector["native_path"]))
        except Exception as error:
            raise HTTPException(status_code=500, detail=f"读取 ONNX 类名失败：{error}")

    return detector["model"].names


def detector_engine(detector: dict) -> str:
    """返回引擎标签：onnx-cuda / onnx-cpu / torch。"""
    if detector["kind"] == "onnx":
        has_cuda = "CUDAExecutionProvider" in detector["providers"]

        return "onnx-cuda" if has_cuda else "onnx-cpu"

    return "torch"


def detector_weight_file_name(detector: dict) -> str:
    """返回实际参与推理的权重文件名。"""
    if detector["kind"] == "onnx" and detector["onnx_path"] is not None:
        return detector["onnx_path"].name

    return detector["native_path"].name


def detect_boxes(
    detector: dict,
    image: Image.Image,
    confidence_threshold: float,
    image_size: int,
    iou_threshold: float,
) -> list:
    """对单张图推理，返回原图像素坐标的框列表；ONNX 失败时回退 PyTorch。"""
    if detector["kind"] == "onnx" and detector["onnx_disabled"] is False:
        try:
            return detect_boxes_with_onnx(
                detector, image, confidence_threshold, image_size, iou_threshold
            )
        except Exception as error:
            detector["onnx_disabled"] = True
            detector["kind"] = "torch"
            detector["onnx_error"] = f"ONNX 推理失败：{error}"
            logger.warning("ONNX 推理失败，回退 PyTorch 推理：%s", error)

    return detect_boxes_with_native(
        detector, image, confidence_threshold, image_size, iou_threshold
    )


def detect_boxes_with_native(
    detector: dict,
    image: Image.Image,
    confidence_threshold: float,
    image_size: int,
    iou_threshold: float,
) -> list:
    """用 ultralytics（PyTorch）推理并格式化结果。"""
    if detector["model"] is None:
        try:
            detector["model"] = YOLO(str(detector["native_path"]))
        except Exception as error:
            raise HTTPException(status_code=500, detail=f"权重加载失败：{error}")

    try:
        results = detector["model"].predict(
            source=image,
            conf=confidence_threshold,
            iou=iou_threshold,
            imgsz=image_size,
            verbose=False,
        )
    except Exception as error:
        raise HTTPException(status_code=500, detail=f"推理失败：{error}")

    return format_detection_boxes(results)


def format_detection_boxes(results) -> list:
    """把 ultralytics 检测结果整理为原图像素坐标的框列表。"""
    if results[0].boxes is None:
        raise HTTPException(
            status_code=400, detail="该权重不是检测模型，没有检测框输出"
        )

    class_names = results[0].names
    boxes = []

    for coordinates, confidence, class_id in zip(
        results[0].boxes.xyxy.tolist(),
        results[0].boxes.conf.tolist(),
        results[0].boxes.cls.tolist(),
    ):
        x1, y1, x2, y2 = coordinates
        boxes.append(
            {
                "class_name": str(class_names[int(class_id)]),
                "confidence": round(float(confidence), 4),
                "x": round(float(x1), 2),
                "y": round(float(y1), 2),
                "width": round(float(x2 - x1), 2),
                "height": round(float(y2 - y1), 2),
            }
        )

    return boxes


def detect_boxes_with_onnx(
    detector: dict,
    image: Image.Image,
    confidence_threshold: float,
    image_size: int,
    iou_threshold: float,
) -> list:
    """用 ONNX Runtime 推理并解码为原图像素坐标的框列表。"""
    input_height, input_width = detector["input_size"] or (image_size, image_size)
    canvas, scale, pad_x, pad_y = letterbox_image(image, input_width, input_height)
    tensor = np.ascontiguousarray(
        canvas.transpose(2, 0, 1)[np.newaxis], dtype=np.float32
    ) / 255.0

    outputs = detector["session"].run(None, {detector["input_name"]: tensor})

    return decode_detections(
        outputs[0],
        detector["names"],
        confidence_threshold,
        iou_threshold,
        scale,
        pad_x,
        pad_y,
    )


def letterbox_image(image: Image.Image, target_width: int, target_height: int) -> tuple:
    """按 ultralytics 同款 letterbox 缩放，返回画布、缩放比例与左上偏移。"""
    source = np.asarray(image)
    source_height, source_width = source.shape[:2]
    scale = min(target_width / source_width, target_height / source_height)
    resized_width = int(round(source_width * scale))
    resized_height = int(round(source_height * scale))
    resized = cv2.resize(
        source, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR
    )
    pad_width = (target_width - resized_width) / 2
    pad_height = (target_height - resized_height) / 2
    left, right = int(round(pad_width - 0.1)), int(round(pad_width + 0.1))
    top, bottom = int(round(pad_height - 0.1)), int(round(pad_height + 0.1))
    canvas = cv2.copyMakeBorder(
        resized,
        top,
        bottom,
        left,
        right,
        cv2.BORDER_CONSTANT,
        value=(ONNX_PAD_VALUE, ONNX_PAD_VALUE, ONNX_PAD_VALUE),
    )

    return canvas, scale, pad_width, pad_height


def decode_detections(
    output,
    class_names: dict,
    confidence_threshold: float,
    iou_threshold: float,
    scale: float,
    pad_x: int,
    pad_y: int,
) -> list:
    """把 ONNX 原始输出解码为框列表，坐标为原图像素。"""
    predictions = np.asarray(output)
    predictions = predictions[0] if predictions.ndim == 3 else predictions

    if predictions.ndim != 2:
        raise ValueError(f"无法识别的 ONNX 输出维度：{predictions.shape}")

    expected_channels = len(class_names) + 4

    if predictions.shape[0] == expected_channels:
        predictions = predictions.T
    elif predictions.shape[1] != expected_channels:
        raise ValueError(f"无法识别的 ONNX 输出形状：{predictions.shape}")

    class_scores = predictions[:, 4:]
    class_ids = class_scores.argmax(axis=1)
    confidences = class_scores[np.arange(class_scores.shape[0]), class_ids]
    keep = confidences > confidence_threshold

    if not keep.any():
        return []

    centers_x = predictions[keep, 0]
    centers_y = predictions[keep, 1]
    widths = predictions[keep, 2]
    heights = predictions[keep, 3]
    class_ids = class_ids[keep]
    confidences = confidences[keep]

    x1 = (centers_x - widths / 2 - pad_x) / scale
    y1 = (centers_y - heights / 2 - pad_y) / scale
    x2 = (centers_x + widths / 2 - pad_x) / scale
    y2 = (centers_y + heights / 2 - pad_y) / scale

    kept_indices = non_max_suppression(
        x1, y1, x2, y2, confidences, class_ids, iou_threshold
    )

    return [
        {
            "class_name": str(class_names[int(class_ids[index])]),
            "confidence": round(float(confidences[index]), 4),
            "x": round(float(x1[index]), 2),
            "y": round(float(y1[index]), 2),
            "width": round(float(x2[index] - x1[index]), 2),
            "height": round(float(y2[index] - y1[index]), 2),
        }
        for index in kept_indices
    ]


def non_max_suppression(
    x1, y1, x2, y2, confidences, class_ids, iou_threshold
) -> np.ndarray:
    """按类别做贪心 NMS，返回按置信度降序的保留下标。"""
    kept_indices = []

    for class_id in np.unique(class_ids):
        class_indices = np.where(class_ids == class_id)[0]
        order = class_indices[np.argsort(-confidences[class_indices])]

        while order.size > 0:
            current = order[0]
            kept_indices.append(current)

            if order.size == 1:
                break

            remaining = order[1:]
            overlaps = compute_iou(
                x1[current],
                y1[current],
                x2[current],
                y2[current],
                x1[remaining],
                y1[remaining],
                x2[remaining],
                y2[remaining],
            )
            order = remaining[overlaps <= iou_threshold]

    kept = np.asarray(kept_indices, dtype=int)
    kept = kept[np.argsort(-confidences[kept])]

    return kept[:ONNX_MAX_DETECTIONS]


def compute_iou(x1, y1, x2, y2, other_x1, other_y1, other_x2, other_y2) -> np.ndarray:
    """计算一个框与一组框的 IoU。"""
    inner_x1 = np.maximum(x1, other_x1)
    inner_y1 = np.maximum(y1, other_y1)
    inner_x2 = np.minimum(x2, other_x2)
    inner_y2 = np.minimum(y2, other_y2)
    intersection = np.clip(inner_x2 - inner_x1, 0, None) * np.clip(
        inner_y2 - inner_y1, 0, None
    )
    area = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    other_area = np.clip(other_x2 - other_x1, 0, None) * np.clip(
        other_y2 - other_y1, 0, None
    )
    union = area + other_area - intersection

    return np.where(union > 0, intersection / union, 0.0)
