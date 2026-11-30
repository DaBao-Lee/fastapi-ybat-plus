"""视频标注导出接口的请求体模型。"""

from pydantic import BaseModel


class ExportFrame(BaseModel):
    frame_index: int
    lines: list[str]


class ExportVideoRequest(BaseModel):
    video_name: str
    frames: list[ExportFrame]
