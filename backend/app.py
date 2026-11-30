"""ybat 后端应用组装入口。"""

from fastapi import FastAPI

from .routers import images, llama, pages, videos, vlm, weights


def create_app() -> FastAPI:
    """创建并挂载全部后端路由。"""
    app = FastAPI()
    app.include_router(weights.router)
    app.include_router(images.router)
    app.include_router(llama.router)
    app.include_router(vlm.router)
    app.include_router(videos.router)
    # 静态文件兜底最后挂载，避免单段路径抢先匹配接口
    app.include_router(pages.router)

    return app


app = create_app()
