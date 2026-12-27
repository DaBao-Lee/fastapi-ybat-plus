"""后端路径、目录与推理相关常量。"""

from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIR = PROJECT_ROOT / "frontend"
FAVICON_PATH = FRONTEND_DIR / "favicon.ico"
WEIGHTS_DIR = Path(__file__).resolve().parent / "weights"
VIDEOS_DIR = Path(__file__).resolve().parent / "videos"
MODEL_CACHE_LIMIT = 3
WEIGHT_EXTENSIONS = {".pt", ".onnx"}
VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
VIDEO_CHUNK_LIMIT = 60
VIDEO_FRAME_QUALITY = 95
DEFAULT_WEIGHT_FILE_NAME = "yolov8n.pt"
DEFAULT_CLASSES_FILE_NAMES = ["coco_80_classes.txt", "classes.txt"]
VLM_PROMPT_PATH = Path(__file__).resolve().parent / "vlm_prompt.txt"
VLM_REQUEST_TIMEOUT = 300
VLM_MAX_IMAGE_SIDE = 1024
VLM_MAX_ATTEMPTS = 3
VLM_MAX_RETRY_TOKENS = 32768
DEFAULT_LLAMA_BASE_URL = "http://127.0.0.1:8080"
DEFAULT_VLM_PROMPT = """你是图像目标检测标注助手。请只检测图片中属于下列类别的目标：
{{classes}}

输出要求：
1. 只输出一个 JSON 数组，不要输出解释、Markdown 代码块或任何多余文字。
2. 每个目标是一个对象，字段固定为：
   {"class_name": "类别名", "confidence": 0.0, "x": 0, "y": 0, "width": 0, "height": 0}
3. class_name 必须与上面列出的类别名完全一致，不要自造名称、中文别名或同义词。
4. 坐标使用 0-1000 的归一化坐标，与图片实际像素尺寸无关：
   x、y 是目标框左上角，0 表示图片最左/最上，1000 表示最右/最下；
   width、height 是框的宽高，1000 表示整幅图片的宽/高；
   坐标取 0-1000 之间的整数，框不要超出图片。
5. confidence 是你对该目标判断的把握，取 0 到 1 之间的小数。
6. 看不清、被严重遮挡或不属于上述类别的目标不要输出。
7. 图中没有目标时输出 []。
"""

STATIC_FILES = [
    "ybat.html",
    "ybat.css",
    "ybat.js",
    "canvas.min.js",
    "jszip.min.js",
    "filesaver.min.js",
]

WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
VIDEOS_DIR.mkdir(parents=True, exist_ok=True)
