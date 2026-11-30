"""单张图片的 YOLO 推理。"""

import io

from fastapi import HTTPException
from PIL import Image, ImageOps

from .detector import detect_boxes, detector_engine
from .model_cache import load_detector, predict_lock


def validate_predict_parameters(
    confidence_threshold: float, image_size: int, iou_threshold: float
) -> None:
    """校验置信度、推理尺寸与 IOU，不合法时抛 400。"""
    if confidence_threshold <= 0.0 or confidence_threshold > 1.0:
        raise HTTPException(status_code=400, detail="置信度阈值需在 (0, 1] 区间")

    if image_size < 32 or image_size > 4096:
        raise HTTPException(status_code=400, detail="图片尺寸需在 32-4096 之间")

    if iou_threshold <= 0.0 or iou_threshold > 1.0:
        raise HTTPException(status_code=400, detail="IOU 阈值需在 (0, 1] 区间")


def predict_boxes(
    image_bytes: bytes,
    weights_file_name: str,
    confidence_threshold: float,
    image_size: int,
    iou_threshold: float,
) -> dict:
    """对单张图片推理，返回原图像素坐标的检测框。"""
    validate_predict_parameters(confidence_threshold, image_size, iou_threshold)

    try:
        image = Image.open(io.BytesIO(image_bytes))
        # 浏览器 <img> 会按 EXIF 旋转，这里同步校正，否则框会整体错位
        image = ImageOps.exif_transpose(image).convert("RGB")
    except Exception:
        raise HTTPException(status_code=400, detail="图片解码失败")

    detector = load_detector(weights_file_name)

    with predict_lock:
        boxes = detect_boxes(
            detector, image, confidence_threshold, image_size, iou_threshold
        )

    return {
        "image_width": image.width,
        "image_height": image.height,
        "boxes": boxes,
        "engine": detector_engine(detector),
        "providers": detector["providers"],
    }
