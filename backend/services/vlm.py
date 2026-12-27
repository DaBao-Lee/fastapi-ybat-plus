"""视觉大模型提示词、接口请求与检测框归一化。"""

import base64
import http.client
import io
import json
import urllib.error
import urllib.request

from fastapi import HTTPException
from PIL import Image, ImageOps

from ..config import (
    DEFAULT_VLM_PROMPT,
    VLM_MAX_ATTEMPTS,
    VLM_MAX_IMAGE_SIDE,
    VLM_MAX_RETRY_TOKENS,
    VLM_PROMPT_PATH,
    VLM_REQUEST_TIMEOUT,
)


def read_vlm_prompt() -> str:
    """读取 backend 目录下的系统提示词，缺失时补一份默认内容。"""
    if not VLM_PROMPT_PATH.is_file():
        VLM_PROMPT_PATH.write_text(DEFAULT_VLM_PROMPT, encoding="utf-8")

    return VLM_PROMPT_PATH.read_text(encoding="utf-8")


def build_vlm_endpoint(base_url: str, api_path: str) -> str:
    """把用户填的服务地址补成 OpenAI 兼容接口地址。"""
    base = (base_url or "").strip().rstrip("/")

    if not (base.startswith("http://") or base.startswith("https://")):
        raise HTTPException(status_code=400, detail="服务地址需以 http:// 或 https:// 开头")

    for suffix in ("/v1/chat/completions", "/v1/models"):
        if base.endswith(suffix):
            base = base[: -len(suffix)]
            break

    if base.endswith("/v1"):
        return f"{base}/{api_path}"

    return f"{base}/v1/{api_path}"


def request_vlm_json(
    url: str, api_key: str, payload: dict | None = None, timeout: int = VLM_REQUEST_TIMEOUT
) -> dict:
    """向大模型服务发 JSON 请求，网络与 HTTP 错误统一转成 502/504。"""
    headers = {}

    if api_key.strip() != "":
        headers["Authorization"] = f"Bearer {api_key.strip()}"

    data = None
    method = "GET"

    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
        method = "POST"

    request = urllib.request.Request(url, data=data, headers=headers, method=method)

    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:300]
        raise HTTPException(status_code=502, detail=f"大模型服务返回 {error.code}：{detail}")
    except urllib.error.URLError as error:
        raise HTTPException(status_code=502, detail=f"无法连接大模型服务：{error.reason}")
    except TimeoutError:
        raise HTTPException(status_code=504, detail="大模型服务响应超时")
    except (OSError, http.client.HTTPException) as error:
        # 连接中途被断开（RemoteDisconnected / ConnectionReset）等非 HTTP 错误
        raise HTTPException(status_code=502, detail=f"大模型服务连接中断：{error}")

    try:
        return json.loads(body)
    except json.JSONDecodeError:
        raise HTTPException(status_code=502, detail=f"大模型返回内容不是 JSON：{body[:200]}")


def _format_vlm_model(raw_model: object) -> dict | None:
    """把 /models 的单项整理成名称与能力信息，无法取名字时返回 None。"""
    if isinstance(raw_model, dict):
        model_name = raw_model.get("id") or raw_model.get("name")
        input_modalities = raw_model.get("input_modalities")
        effort = raw_model.get("effort")
    else:
        model_name = raw_model
        input_modalities = None
        effort = None

    if not isinstance(model_name, str) or model_name.strip() == "":
        return None

    modalities = []

    if isinstance(input_modalities, list):
        for modality in input_modalities:
            if not isinstance(modality, str):
                continue

            normalized_modality = modality.strip().lower()

            if normalized_modality != "":
                modalities.append(normalized_modality)

    # 提供方没返回 modalities 时保持未知，前端不据此禁用模型
    supports_image = None

    if len(modalities) > 0:
        supports_image = "image" in modalities

    return {
        "name": model_name.strip(),
        "input_modalities": modalities,
        "supports_image": supports_image,
        "effort": effort if isinstance(effort, dict) else None,
    }


def list_vlm_models(base_url: str, api_key: str) -> dict:
    """拉取 OpenAI 兼容的模型列表与能力信息，供面板下拉选择。"""
    response_data = request_vlm_json(
        build_vlm_endpoint(base_url, "models"), api_key, timeout=15
    )
    raw_models = response_data.get("data")

    if not isinstance(raw_models, list):
        raw_models = response_data.get("models")

    if not isinstance(raw_models, list):
        raw_models = []

    model_details = []
    seen_names = set()

    for raw_model in raw_models:
        model_detail = _format_vlm_model(raw_model)

        if model_detail is None or model_detail["name"] in seen_names:
            continue

        seen_names.add(model_detail["name"])
        model_details.append(model_detail)

    return {
        # models 保持字符串数组，兼容只读旧字段的调用方
        "models": [model_detail["name"] for model_detail in model_details],
        "model_details": model_details,
    }


def parse_class_names(class_names: str) -> list:
    """把前端传来的多行类别名去空去重，保持原顺序。"""
    names = [line.strip() for line in class_names.splitlines() if line.strip() != ""]

    return list(dict.fromkeys(names))


def build_vlm_system_prompt(
    prompt_template: str,
    class_names: list,
    image_width: int,
    image_height: int,
    extra_prompt: str = "",
) -> str:
    """注入类别与图片尺寸；提示词没写类别占位符时自动补在末尾。"""
    classes_text = "\n".join(f"- {class_name}" for class_name in class_names)
    has_class_marker = "{{classes}}" in prompt_template
    prompt = prompt_template.replace("{{classes}}", classes_text)
    prompt = prompt.replace("{{image_width}}", str(image_width))
    prompt = prompt.replace("{{image_height}}", str(image_height))

    if has_class_marker is False and classes_text != "":
        prompt = f"{prompt.rstrip()}\n\n可选类别：\n{classes_text}"

    # 用户上传的标注提示词追加在系统提示词之后，系统规则保持不变
    extra_prompt = extra_prompt.strip()

    if extra_prompt != "":
        prompt = f"{prompt.rstrip()}\n\n补充标注要求：\n{extra_prompt}"

    return prompt


def _read_vlm_content(response_data: dict) -> tuple:
    """读取文本内容与完成原因；响应结构缺失时抛 502，不判断内容是否为空。"""
    try:
        choice = response_data["choices"][0]
        content = choice["message"]["content"]
    except (KeyError, IndexError, TypeError):
        raise HTTPException(
            status_code=502, detail="大模型响应缺少 choices/message/content"
        )

    if isinstance(content, list):
        content = "".join(
            part.get("text", "") for part in content if isinstance(part, dict)
        )

    if not isinstance(content, str):
        raise HTTPException(status_code=502, detail="大模型响应内容格式不支持")

    return content, choice.get("finish_reason", "")


def parse_vlm_content(response_data: dict) -> str:
    """从 chat/completions 响应里取出非空文本内容。"""
    content, finish_reason = _read_vlm_content(response_data)

    if content.strip() == "":
        raise HTTPException(
            status_code=502,
            detail=(
                f"大模型返回空内容（finish_reason={finish_reason}），"
                "请检查模型是否支持图片输入，或增大输出长度"
            ),
        )

    return content


def _read_reasoning_tokens(response_data: dict) -> int:
    """读取响应里的 reasoning_tokens，缺失或格式异常时返回 0。"""
    usage = response_data.get("usage")

    if not isinstance(usage, dict):
        return 0

    completion_details = usage.get("completion_tokens_details")

    if not isinstance(completion_details, dict):
        return 0

    reasoning_tokens = completion_details.get("reasoning_tokens")

    if isinstance(reasoning_tokens, int):
        return max(reasoning_tokens, 0)

    return 0


def extract_vlm_box_items(content: str) -> list:
    """从模型文本里抠出 JSON 数组，容忍代码块包裹与前后解说。"""
    start = content.find("[")
    end = content.rfind("]")

    if start == -1 or end == -1 or end < start:
        raise HTTPException(
            status_code=502,
            detail=f"大模型未返回 JSON 数组：{content.strip()[:200]}",
        )

    try:
        parsed = json.loads(content[start : end + 1])
    except json.JSONDecodeError as error:
        raise HTTPException(
            status_code=502, detail=f"大模型返回的 JSON 无法解析：{error}"
        )

    if not isinstance(parsed, list):
        raise HTTPException(status_code=502, detail="大模型返回的 JSON 不是数组")

    return parsed


def normalize_vlm_boxes(raw_boxes: list, image_width: int, image_height: int) -> list:
    """把模型给出的 0-1000 归一化框换算成像素并裁剪，非法项直接丢弃。"""
    boxes = []

    for raw_box in raw_boxes:
        if not isinstance(raw_box, dict):
            continue

        class_name = str(raw_box.get("class_name", "")).strip()

        if class_name == "":
            continue

        try:
            x = float(raw_box.get("x"))
            y = float(raw_box.get("y"))
            width = float(raw_box.get("width"))
            height = float(raw_box.get("height"))
        except (TypeError, ValueError):
            continue

        try:
            confidence = float(raw_box.get("confidence", 1.0))
        except (TypeError, ValueError):
            confidence = 1.0

        # 提示词约定 0-1000 归一化坐标，这里统一换算成原图像素
        x1 = min(max(x / 1000.0 * image_width, 0.0), float(image_width))
        y1 = min(max(y / 1000.0 * image_height, 0.0), float(image_height))
        x2 = min(max((x + width) / 1000.0 * image_width, 0.0), float(image_width))
        y2 = min(max((y + height) / 1000.0 * image_height, 0.0), float(image_height))

        if x2 - x1 < 1.0 or y2 - y1 < 1.0:
            continue

        boxes.append(
            {
                "class_name": class_name,
                "confidence": round(min(max(confidence, 0.0), 1.0), 4),
                "x": round(x1, 2),
                "y": round(y1, 2),
                "width": round(x2 - x1, 2),
                "height": round(y2 - y1, 2),
            }
        )

    return boxes


def _prepare_vlm_image(image_bytes: bytes, max_image_side: int = 0) -> dict:
    """解码并按 EXIF 校正图片；长边超过限制时等比缩小，返回原图尺寸与 JPEG base64。"""
    try:
        image = Image.open(io.BytesIO(image_bytes))
        # 与 YOLO 分支一致，按 EXIF 校正后浏览器与模型看到的是同一方向
        image = ImageOps.exif_transpose(image).convert("RGB")
    except Exception:
        raise HTTPException(status_code=400, detail="图片解码失败")

    original_width, original_height = image.size
    sent_image = image

    if max_image_side > 0 and max(original_width, original_height) > max_image_side:
        scale = max_image_side / float(max(original_width, original_height))
        sent_width = max(1, round(original_width * scale))
        sent_height = max(1, round(original_height * scale))
        sent_image = image.resize((sent_width, sent_height), Image.LANCZOS)

    image_buffer = io.BytesIO()
    sent_image.save(image_buffer, format="JPEG", quality=90)
    image_base64 = base64.b64encode(image_buffer.getvalue()).decode("ascii")

    return {
        "original_width": original_width,
        "original_height": original_height,
        "sent_width": sent_image.width,
        "sent_height": sent_image.height,
        "image_base64": image_base64,
    }


def _request_vlm_response(
    prepared_image: dict,
    system_prompt: str,
    base_url: str,
    api_key: str,
    model: str,
    extra_fields: dict,
) -> dict:
    """按给定附加字段发送一次视觉请求，返回文本、完成原因与思考用量。"""
    payload = {
        "messages": [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": "请标注这张图片，严格按要求只输出 JSON 数组。",
                    },
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": (
                                "data:image/jpeg;base64,"
                                f"{prepared_image['image_base64']}"
                            )
                        },
                    },
                ],
            },
        ],
        "temperature": 0,
        "stream": False,
    }
    payload.update(extra_fields)

    if model.strip() != "":
        payload["model"] = model.strip()

    response_data = request_vlm_json(
        build_vlm_endpoint(base_url, "chat/completions"), api_key, payload
    )
    content, finish_reason = _read_vlm_content(response_data)

    return {
        "response_data": response_data,
        "content": content,
        "finish_reason": finish_reason,
        "reasoning_tokens": _read_reasoning_tokens(response_data),
    }


def _build_token_budgets(max_tokens: int) -> list:
    """生成逐次翻倍的重试预算；不传 max_tokens 时只尝试一次。"""
    if max_tokens <= 0:
        return [0]

    budgets = []
    budget = max_tokens

    while len(budgets) < VLM_MAX_ATTEMPTS and budget <= VLM_MAX_RETRY_TOKENS:
        budgets.append(budget)
        budget *= 2

    return budgets if len(budgets) > 0 else [max_tokens]


def _format_vlm_boxes(
    prepared_image: dict,
    response_result: dict,
    attempts: int,
    max_tokens_used: int,
) -> dict:
    """把最终响应格式化成前端需要的框与诊断信息。"""
    content = parse_vlm_content(response_result["response_data"])
    original_width = prepared_image["original_width"]
    original_height = prepared_image["original_height"]

    return {
        "image_width": original_width,
        "image_height": original_height,
        "boxes": normalize_vlm_boxes(
            extract_vlm_box_items(content), original_width, original_height
        ),
        "raw_response": content[:4000],
        "finish_reason": response_result["finish_reason"],
        "reasoning_tokens": response_result["reasoning_tokens"],
        "attempts": attempts,
        "max_tokens_used": max_tokens_used,
    }


def _request_vlm_boxes(
    image_bytes: bytes,
    base_url: str,
    api_key: str,
    model: str,
    class_names: list,
    extra_fields: dict,
    max_image_side: int = 0,
    extra_prompt: str = "",
) -> dict:
    """按调用方给定的附加字段请求一次大模型，返回归一化后的框。"""
    if not class_names:
        raise HTTPException(status_code=400, detail="请先加载 classes.txt")

    prepared_image = _prepare_vlm_image(image_bytes, max_image_side)
    system_prompt = build_vlm_system_prompt(
        read_vlm_prompt(),
        class_names,
        prepared_image["sent_width"],
        prepared_image["sent_height"],
        extra_prompt,
    )
    response_result = _request_vlm_response(
        prepared_image, system_prompt, base_url, api_key, model, extra_fields
    )

    return _format_vlm_boxes(prepared_image, response_result, 1, 0)


def _is_qianwen_vlm_service(base_url: str, model: str) -> bool:
    """按服务地址或模型名识别千问（DashScope 兼容模式）。"""
    normalized_base_url = str(base_url or "").lower()
    normalized_model = str(model or "").lower()

    return (
        "qianwen" in normalized_base_url
        or "dashscope" in normalized_base_url
        or normalized_model.startswith("qwen")
    )


def _is_deepseek_vlm_service(base_url: str, model: str) -> bool:
    """按服务地址或模型名识别 DeepSeek。"""
    normalized_base_url = str(base_url or "").lower()
    normalized_model = str(model or "").lower()

    return (
        "deepseek" in normalized_base_url
        or normalized_model.startswith("deepseek")
    )


def _build_vlm_thinking_fields(
    enable_thinking: bool | None,
    reasoning_effort: str,
    base_url: str = "",
    model: str = "",
) -> dict:
    """按服务约定生成思考字段；None 或未适配的服务不发送任何字段。"""
    if enable_thinking is None:
        return {}

    # 千问 Chat Completions 用顶层 enable_thinking，没有强度概念
    if _is_qianwen_vlm_service(base_url, model):
        return {"enable_thinking": enable_thinking}

    # thinking 是 DeepSeek 专有字段，其他通用服务保持原请求
    if _is_deepseek_vlm_service(base_url, model) is False:
        return {}

    if enable_thinking is False:
        return {"thinking": {"type": "disabled"}}

    thinking_fields = {"thinking": {"type": "enabled"}}
    normalized_effort = str(reasoning_effort or "").strip().lower()

    if normalized_effort in {"low", "high", "max"}:
        thinking_fields["reasoning_effort"] = normalized_effort

    return thinking_fields


def predict_vlm_boxes(
    image_bytes: bytes,
    base_url: str,
    api_key: str,
    model: str,
    class_names: list,
    max_tokens: int = 2048,
    max_image_side: int = VLM_MAX_IMAGE_SIDE,
    enable_thinking: bool | None = None,
    reasoning_effort: str = "",
    extra_prompt: str = "",
) -> dict:
    """调用通用 OpenAI 兼容视觉服务标注单张图片，支持 DeepSeek 思考参数并自动重试。"""
    if not class_names:
        raise HTTPException(status_code=400, detail="请先加载 classes.txt")

    prepared_image = _prepare_vlm_image(image_bytes, max_image_side)
    system_prompt = build_vlm_system_prompt(
        read_vlm_prompt(),
        class_names,
        prepared_image["sent_width"],
        prepared_image["sent_height"],
        extra_prompt,
    )
    token_budgets = _build_token_budgets(max_tokens)
    last_result = None
    attempts = 0

    for attempt_index, token_budget in enumerate(token_budgets):
        extra_fields = _build_vlm_thinking_fields(
            enable_thinking, reasoning_effort, base_url, model
        )

        if token_budget > 0:
            extra_fields["max_tokens"] = token_budget

        last_result = _request_vlm_response(
            prepared_image, system_prompt, base_url, api_key, model, extra_fields
        )
        attempts = attempt_index + 1
        should_retry = (
            last_result["content"].strip() == ""
            or last_result["finish_reason"] == "length"
        )

        if should_retry is False or attempt_index == len(token_budgets) - 1:
            break

    if last_result["content"].strip() == "":
        raise HTTPException(
            status_code=502,
            detail=(
                f"大模型返回空内容（finish_reason={last_result['finish_reason']}，"
                f"已尝试 {attempts} 次，最终 max_tokens={token_budgets[attempts - 1]}），"
                "请检查模型是否支持图片输入，或增大输出长度"
            ),
        )

    return _format_vlm_boxes(
        prepared_image, last_result, attempts, token_budgets[attempts - 1]
    )


def predict_llama_boxes(
    image_bytes: bytes,
    base_url: str,
    api_key: str,
    model: str,
    class_names: list,
    enable_thinking: bool,
    extra_prompt: str = "",
) -> dict:
    """调用本地 llama.cpp 标注单张图片，保留其专有思考开关。"""
    extra_fields = {
        # 是否思考由 llama.cpp 启动参数控制，这里不传 max_tokens
        "chat_template_kwargs": {"enable_thinking": enable_thinking}
    }

    return _request_vlm_boxes(
        image_bytes,
        base_url,
        api_key,
        model,
        class_names,
        extra_fields,
        max_image_side=0,
        extra_prompt=extra_prompt,
    )
