"""页面、健康检查与前端静态文件路由。"""

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from ..config import FAVICON_PATH, FRONTEND_DIR, STATIC_FILES

router = APIRouter()


@router.get("/")
def read_index():
    """返回标注工具主页面。"""
    return FileResponse(
        FRONTEND_DIR / "ybat.html", headers={"Cache-Control": "no-store"}
    )


@router.get("/api/health")
def read_health():
    """健康检查，供页面探测后端是否就绪。"""
    return {"status": "ok"}


@router.get("/favicon.ico")
def read_favicon():
    """返回项目根目录的 favicon.ico。"""
    if FAVICON_PATH.is_file() is False:
        raise HTTPException(status_code=404, detail="文件不存在")

    return FileResponse(
        FAVICON_PATH,
        media_type="image/x-icon",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/{file_name}")
def read_static_file(file_name: str):
    """仅托管前端白名单文件，避免暴露 backend 目录。"""
    if file_name not in STATIC_FILES:
        raise HTTPException(status_code=404, detail="文件不存在")

    return FileResponse(FRONTEND_DIR / file_name, headers={"Cache-Control": "no-store"})
