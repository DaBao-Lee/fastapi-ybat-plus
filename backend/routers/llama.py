"""llama.cpp 本地部署的视觉大模型推理路由。"""

from fastapi import APIRouter, File, Form, UploadFile

from ..config import DEFAULT_LLAMA_BASE_URL
from ..services.vlm import parse_class_names, predict_llama_boxes

router = APIRouter()


@router.post("/api/llama/predict")
def predict_llama_image(
    file: UploadFile = File(...),
    base_url: str = Form(DEFAULT_LLAMA_BASE_URL),
    api_key: str = Form(""),
    model: str = Form(""),
    class_names: str = Form(""),
    enable_thinking: str = Form("false"),
    extra_prompt: str = Form(""),
):
    """接收单张图片，调用本地 llama.cpp 返回检测框。"""
    image_bytes = file.file.read()

    return predict_llama_boxes(
        image_bytes,
        base_url,
        api_key,
        model,
        parse_class_names(class_names),
        enable_thinking.strip().lower() in {"1", "true", "yes", "on"},
        extra_prompt,
    )
