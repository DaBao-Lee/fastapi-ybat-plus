"""视觉大模型提示词、模型列表与推理路由。"""

from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import PlainTextResponse

from ..config import VLM_MAX_IMAGE_SIDE
from ..services.vlm import (
    list_vlm_models,
    parse_class_names,
    predict_vlm_boxes,
    read_vlm_prompt,
)

router = APIRouter()


@router.get("/api/vlm/prompt")
def read_vlm_prompt_text():
    """返回 backend 目录下的系统提示词，供面板只读展示。"""
    return PlainTextResponse(
        read_vlm_prompt(), headers={"Cache-Control": "no-store"}
    )


@router.post("/api/vlm/models")
def read_vlm_models(base_url: str = Form(...), api_key: str = Form("")):
    """代理 OpenAI 兼容的模型列表，顺带验证服务地址是否可达。"""
    return list_vlm_models(base_url, api_key)


@router.post("/api/vlm/predict")
def predict_vlm_image(
    file: UploadFile = File(...),
    base_url: str = Form(...),
    api_key: str = Form(""),
    model: str = Form(""),
    class_names: str = Form(""),
    max_tokens: int = Form(2048),
    max_image_side: int = Form(VLM_MAX_IMAGE_SIDE),
    enable_thinking: str = Form(""),
    reasoning_effort: str = Form(""),
    extra_prompt: str = Form(""),
):
    """接收单张图片，调用通用 OpenAI 兼容服务返回检测框。"""
    image_bytes = file.file.read()
    enable_thinking_text = enable_thinking.strip().lower()
    enable_thinking_value = None

    # 空字符串表示调用方未使用思考参数，不能默认发成 false 影响其他服务
    if enable_thinking_text != "":
        enable_thinking_value = enable_thinking_text in {"1", "true", "yes", "on"}

    return predict_vlm_boxes(
        image_bytes,
        base_url,
        api_key,
        model,
        parse_class_names(class_names),
        max_tokens,
        max_image_side,
        enable_thinking_value,
        reasoning_effort,
        extra_prompt,
    )
