"""视频上传、取帧、区间推理与标注导出路由。"""

from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import Response

from ..schemas import ExportVideoRequest
from ..services.videos import (
    build_video_labels_zip,
    extract_video_frame,
    get_video_path,
    predict_video_frames,
    save_video_file,
)

router = APIRouter()


@router.post("/api/videos")
def upload_video(file: UploadFile = File(...)):
    """保存上传的视频并返回帧数与尺寸。"""
    return {"video": save_video_file(file)}


@router.get("/api/videos/frame")
def read_video_frame(video_name: str, frame_index: int):
    """返回视频指定帧的 JPEG 图片。"""
    frame_bytes = extract_video_frame(get_video_path(video_name), frame_index)

    return Response(
        content=frame_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store"},
    )


@router.post("/api/videos/predict_range")
def predict_video_range(
    video_name: str = Form(...),
    start_frame: int = Form(...),
    end_frame: int = Form(...),
    weights_file_name: str = Form(...),
    confidence_threshold: float = Form(0.25),
    image_size: int = Form(640),
    iou_threshold: float = Form(0.7),
):
    """对视频的一段帧做分块推理。"""
    return predict_video_frames(
        video_name,
        start_frame,
        end_frame,
        weights_file_name,
        confidence_threshold,
        image_size,
        iou_threshold,
    )


@router.post("/api/videos/export")
def export_video_labels(request: ExportVideoRequest):
    """导出视频标注帧与 YOLO 标签压缩包。"""
    zip_bytes, _ = build_video_labels_zip(request.video_name, request.frames)

    return Response(content=zip_bytes, media_type="application/zip")
