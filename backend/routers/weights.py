"""权重上传、列表、预置类名与预热路由。"""

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import PlainTextResponse

from ..config import DEFAULT_CLASSES_FILE_NAMES, DEFAULT_WEIGHT_FILE_NAME, WEIGHTS_DIR
from ..services.model_cache import warm_up_model
from ..services.weights import list_weight_files, save_weight_file

router = APIRouter()


@router.get("/api/weights")
def read_weights():
    """返回已上传的权重列表，并标出预置的默认权重名。"""
    weights = list_weight_files()
    has_default = any(
        weight["file_name"] == DEFAULT_WEIGHT_FILE_NAME for weight in weights
    )

    return {
        "weights": weights,
        "default_weight_file_name": DEFAULT_WEIGHT_FILE_NAME if has_default else "",
    }


@router.get("/api/classes")
def read_default_classes():
    """返回 weights 目录下预置的类名文件内容。"""
    for file_name in DEFAULT_CLASSES_FILE_NAMES:
        classes_path = WEIGHTS_DIR / file_name

        if classes_path.is_file():
            return PlainTextResponse(classes_path.read_text(encoding="utf-8"))

    raise HTTPException(status_code=404, detail="没有预置的类名文件")


@router.post("/api/weights")
def upload_weight(file: UploadFile = File(...)):
    """保存上传的权重文件并返回最新列表。"""
    file_name = save_weight_file(file)

    return {"file_name": file_name, "weights": list_weight_files()}


@router.post("/api/warmup")
def warm_up_weight(weights_file_name: str = Form(...)):
    """加载并预热指定权重，返回本次耗时。"""
    return warm_up_model(weights_file_name)
