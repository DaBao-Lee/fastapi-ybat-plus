"""视频上传、元数据读取、取帧、区间推理与标注导出。"""

import io
import zipfile
from pathlib import Path

import cv2
from fastapi import HTTPException, UploadFile
from PIL import Image

from ..config import (
    VIDEO_CHUNK_LIMIT,
    VIDEO_EXTENSIONS,
    VIDEO_FRAME_QUALITY,
    VIDEOS_DIR,
)
from .detector import detect_boxes, detector_engine
from .images import validate_predict_parameters
from .model_cache import load_detector, predict_lock


def read_video_metadata(video_path: Path) -> dict:
    """读取视频帧数、帧率与尺寸，无法解码时抛 400。"""
    capture = cv2.VideoCapture(str(video_path))

    if not capture.isOpened():
        capture.release()
        raise HTTPException(
            status_code=400, detail="视频无法解码，请换用 H.264 编码的 mp4"
        )

    frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = float(capture.get(cv2.CAP_PROP_FPS))
    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    capture.release()

    if frame_count <= 0 or width <= 0 or height <= 0:
        raise HTTPException(status_code=400, detail="读取视频帧数或尺寸失败")

    if not (0.0 < fps <= 240.0):
        fps = 25.0

    return {
        "file_name": video_path.name,
        "frame_count": frame_count,
        "fps": round(fps, 3),
        "width": width,
        "height": height,
    }


def save_video_file(upload_file: UploadFile) -> dict:
    """把上传的视频写入 videos 目录，同名覆盖，返回元数据。"""
    file_name = Path(upload_file.filename or "").name

    if file_name == "":
        raise HTTPException(status_code=400, detail="上传文件名为空")

    if Path(file_name).suffix.lower() not in VIDEO_EXTENSIONS:
        raise HTTPException(status_code=400, detail="只支持 mp4/avi/mov/mkv/webm 视频")

    video_path = VIDEOS_DIR / file_name

    with video_path.open("wb") as file_handle:
        while True:
            chunk = upload_file.file.read(1024 * 1024)

            if not chunk:
                break

            file_handle.write(chunk)

    try:
        return read_video_metadata(video_path)
    except HTTPException:
        video_path.unlink(missing_ok=True)
        raise


def get_video_path(video_name: str) -> Path:
    """按文件名定位 videos 目录里的视频，不存在时抛 404。"""
    video_path = VIDEOS_DIR / Path(video_name).name

    if not video_path.is_file():
        raise HTTPException(status_code=404, detail=f"视频文件不存在：{video_name}")

    return video_path


def encode_frame_jpeg(frame) -> bytes:
    """把 BGR 帧编码为 JPEG 字节。"""
    is_encoded, encoded = cv2.imencode(
        ".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), VIDEO_FRAME_QUALITY]
    )

    if not is_encoded:
        raise HTTPException(status_code=500, detail="帧编码失败")

    return encoded.tobytes()


def extract_video_frame(video_path: Path, frame_index: int) -> bytes:
    """定位并读取视频指定帧，返回 JPEG 字节。"""
    capture = cv2.VideoCapture(str(video_path))

    if not capture.isOpened():
        raise HTTPException(status_code=400, detail="视频无法解码")

    frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))

    if frame_count <= 0:
        capture.release()
        raise HTTPException(status_code=400, detail="读取视频帧数失败")

    if frame_index < 0 or frame_index >= frame_count:
        capture.release()
        raise HTTPException(status_code=400, detail=f"帧号超出范围：{frame_index + 1}")

    capture.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
    is_read, frame = capture.read()
    capture.release()

    if not is_read or frame is None:
        raise HTTPException(status_code=400, detail=f"第 {frame_index + 1} 帧解码失败")

    return encode_frame_jpeg(frame)


def predict_video_frames(
    video_name: str,
    start_frame: int,
    end_frame: int,
    weights_file_name: str,
    confidence_threshold: float,
    image_size: int,
    iou_threshold: float,
) -> dict:
    """按帧号区间解码并推理，返回每帧的检测框；解码中断时返回已处理部分。"""
    validate_predict_parameters(confidence_threshold, image_size, iou_threshold)

    if start_frame < 0 or end_frame < start_frame:
        raise HTTPException(status_code=400, detail="帧区间不合法")

    if end_frame - start_frame + 1 > VIDEO_CHUNK_LIMIT:
        raise HTTPException(
            status_code=400, detail=f"单次最多预测 {VIDEO_CHUNK_LIMIT} 帧"
        )

    video_path = get_video_path(video_name)
    metadata = read_video_metadata(video_path)

    if end_frame >= metadata["frame_count"]:
        raise HTTPException(status_code=400, detail="帧号超出视频范围")

    detector = load_detector(weights_file_name)
    capture = cv2.VideoCapture(str(video_path))

    if not capture.isOpened():
        raise HTTPException(status_code=400, detail="视频无法解码")

    frames = []
    is_complete = True

    try:
        capture.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

        with predict_lock:
            for frame_index in range(start_frame, end_frame + 1):
                is_read, frame = capture.read()

                if not is_read or frame is None:
                    is_complete = False
                    break

                image = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))

                try:
                    boxes = detect_boxes(
                        detector, image, confidence_threshold, image_size, iou_threshold
                    )
                except HTTPException as error:
                    raise HTTPException(
                        status_code=error.status_code,
                        detail=f"第 {frame_index + 1} 帧：{error.detail}",
                    )
                except Exception as error:
                    raise HTTPException(
                        status_code=500,
                        detail=f"第 {frame_index + 1} 帧推理失败：{error}",
                    )

                frames.append({"frame_index": frame_index, "boxes": boxes})
    finally:
        capture.release()

    return {
        "frames": frames,
        "processed_count": len(frames),
        "is_complete": is_complete,
        "engine": detector_engine(detector),
        "providers": detector["providers"],
    }


def build_video_labels_zip(video_name: str, frames: list) -> tuple:
    """按帧号解码视频，打包标注帧图片与 YOLO 标签，返回字节与文件名。"""
    if len(frames) == 0:
        raise HTTPException(status_code=400, detail="没有可导出的标注帧")

    video_path = get_video_path(video_name)
    metadata = read_video_metadata(video_path)
    lines_by_index = {frame.frame_index: frame.lines for frame in frames}
    frame_indices = sorted(lines_by_index)

    if frame_indices[0] < 0 or frame_indices[-1] >= metadata["frame_count"]:
        raise HTTPException(status_code=400, detail="导出帧号超出视频范围")

    capture = cv2.VideoCapture(str(video_path))

    if not capture.isOpened():
        raise HTTPException(status_code=400, detail="视频无法解码")

    zip_buffer = io.BytesIO()
    stem = video_path.stem

    try:
        with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            for frame_index in frame_indices:
                capture.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
                is_read, frame = capture.read()

                if not is_read or frame is None:
                    raise HTTPException(
                        status_code=400, detail=f"第 {frame_index + 1} 帧解码失败"
                    )

                base_name = f"{stem}_{frame_index:06d}"
                archive.writestr(f"{base_name}.jpg", encode_frame_jpeg(frame))
                archive.writestr(
                    f"{base_name}.txt", "\n".join(lines_by_index[frame_index])
                )
    finally:
        capture.release()

    return zip_buffer.getvalue(), f"{stem}_labels.zip"
