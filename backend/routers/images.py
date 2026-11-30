"""单张图片推理路由。"""

from fastapi import APIRouter, File, Form, UploadFile

from ..services.images import predict_boxes

router = APIRouter()


@router.post("/api/predict")
def predict_image(
    file: UploadFile = File(...),
    weights_file_name: str = Form(...),
    confidence_threshold: float = Form(0.25),
    image_size: int = Form(640),
    iou_threshold: float = Form(0.7),
):
    """接收单张图片与权重名，返回检测框。"""
    image_bytes = file.file.read()

    return predict_boxes(
        image_bytes,
        weights_file_name,
        confidence_threshold,
        image_size,
        iou_threshold,
    )
