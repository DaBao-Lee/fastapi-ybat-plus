# fastapi-ybat-plus

基于 ybat 的 YOLO 标注工具：纯 HTML/CSS/JS 前端 + FastAPI 后端，支持图片标注与视频逐帧标注。自动标注支持双推理引擎——选中 `.onnx` 时用 ONNX Runtime（CUDA 可用时加速），选中 `.pt` 时用 ultralytics（PyTorch），ONNX 失败自动回退；也可接入视觉大模型（本地 llama.cpp 或任意 OpenAI 兼容服务）辅助标注。

## 项目介绍

- 图片标注：手画框、缩放平移、撤销/重做，导入 YOLO、VOC、COCO 标注，导出 YOLO（可选连同原图）。
- 视频标注：上传视频后逐帧标注，支持上一帧、播放/暂停、下一帧、跳转；导出带图片的标注 zip。
- 自动标注（YOLO）：
  - 图片：自动标注当前图 / 全部图片。
  - 视频：自动标注当前帧 / 指定范围 / 全部帧（前端每块 30 帧，后端单次上限 60 帧）。
  - 只替换上一次自动生成的框（`isPredicted`），手画框保留；一次运行只占一个撤销步。
- 视觉大模型标注：
  - 两条路由：`llama.cpp 本地` 与 `通用 OpenAI 兼容`；通用路由内置千问、DeepSeek 服务地址预设，也可手填任意地址。
  - 思考模式按服务自动适配参数（llama.cpp / DeepSeek / 千问各不相同，见下文）。
  - 可上传标注提示词（`.txt`），追加在系统提示词之后生效，系统提示词保持不变。
  - 结果同样是「只替换自动框、保留手画框、一次运行一个撤销步」。
- 权重：页面上传 `.pt` / `.onnx`、下拉选择、预热；选中 `.onnx` 时走 ONNX Runtime（CUDA 可用时加速），选中 `.pt` 时走 ultralytics（PyTorch），ONNX 失败自动回退；后端按文件名与修改时间缓存模型（最多 3 个）。
- 类名：默认读取 `backend/weights/coco_80_classes.txt`（回退 `classes.txt`），也可在页面「类别:」上传自己的 classes.txt；权重类别与类名按归一化规则匹配（小写、空格转下划线），对不上的跳过并提示。

### 目录结构

```
fastapi-ybat-plus/
├── backend/
│   ├── app.py              # FastAPI 应用组装入口
│   ├── config.py           # 路径、目录与推理相关常量
│   ├── schemas.py          # 视频导出请求体模型
│   ├── routers/            # 接口路由：pages / weights / images / llama / videos / vlm
│   ├── services/           # 业务逻辑：model_cache / detector / weights / images / videos / vlm
│   ├── weights/            # 预置与页面上传的 .pt / .onnx、类名文件
│   ├── videos/             # 页面上传的视频（同名覆盖）
│   └── vlm_prompt.txt      # 视觉大模型系统提示词
├── frontend/
│   ├── ybat.html
│   ├── ybat.css
│   ├── ybat.js
│   ├── canvas.min.js
│   ├── jszip.min.js
│   ├── filesaver.min.js
│   └── favicon.ico         # 站点图标（后端在 /favicon.ico 托管）
├── install/
│   ├── requirements.txt        # Python 依赖清单
│   ├── install_dependency.bat  # Windows 双击安装依赖
│   └── install_dependency.sh   # Linux/macOS 安装依赖
├── demo/                   # 示例图片与视频（可选）
├── start.bat               # Windows 开发启动，reload 开启，就绪后自动打开浏览器
├── start_build.bat         # Windows 生产启动，单 worker，不开 reload
├── start_only_ybat.bat     # Windows 直接用浏览器打开 frontend/ybat.html，无后端
├── start.sh                # Linux/macOS 开发启动，支持 start / stop / restart
├── start_build.sh          # Linux/macOS 生产启动，单 worker，不开 reload
├── start_only_ybat.sh      # Linux/macOS 直接用浏览器打开 frontend/ybat.html，无后端
└── README.md
```

## 环境配置

### 依赖安装

Python 3.12（实测环境）。Windows 双击 `install/install_dependency.bat`，Linux/macOS 执行 `./install/install_dependency.sh`，或手动执行：

```bash
python -m pip install -r install/requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
```

两个安装脚本都会先切到 `install/` 目录再执行，调用与启动脚本一致的 Python，结束后提示成功或失败。Windows 版执行完会暂停，方便双击运行时查看输出。

`install/requirements.txt` 已包含 `onnxruntime`（CPU 版），装完即可用 ONNX 推理；`torch` 由 `ultralytics` 自动安装，需要 GPU 时请自行安装与显卡匹配的 CUDA 版本 torch。

需要 ONNX CUDA 加速时，用 `onnxruntime-gpu` 覆盖 CPU 版（两者装在同一目录、只能保留一个，版本需与 CUDA / cuDNN 匹配）：

```bash
pip install --force-reinstall --no-deps onnxruntime-gpu -i https://pypi.tuna.tsinghua.edu.cn/simple
```

覆盖后无需改代码：后端会检测 `CUDAExecutionProvider` 并优先使用。反过来不要再单独 `pip install onnxruntime`，它会把 GPU 版的文件覆盖掉；`onnxruntime` 导入失败时后端仍能启动，ONNX 加载失败会回退到同名 `.pt` 权重。

### 启动

首次先安装依赖。Windows 双击 `start.bat` 进入开发模式，uvicorn 默认开启 reload 方便改代码后自动生效；需要关闭 reload 的单 worker 生产模式时双击 `start_build.bat`。两者都在**同一个窗口**里启动后端，等 `/api/health` 就绪后直接用默认浏览器打开 `http://127.0.0.1:8000/ybat.html`。后端日志和报错都显示在这一个窗口里，按 Ctrl+C 或关闭窗口即停止；后端退出后窗口会停在 `Backend stopped` 提示，方便查看错误输出。这两个脚本支持通过 `APP_HOST`、`APP_PORT`、`APP_PYTHON` 环境变量覆盖默认配置。

Linux/macOS 对应 `start.sh` 与 `start_build.sh`，同样支持 `APP_HOST`、`APP_PORT`、`APP_PYTHON`。`start.sh` 支持 `start`、`stop`、`restart` 三个命令，默认 `start`，以后台方式启动后端并把日志写到 `logs/backend.log`，同时递归清理 reload 子进程；`start_build.sh` 前台运行，保持单 worker 且不开 reload。桌面环境会自动打开标注页，无桌面环境时只打印访问地址。

等价的手动后端启动命令：

```bash
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

只想做本地手动标注时，Windows 双击 `start_only_ybat.bat`，Linux/macOS 执行 `./start_only_ybat.sh`，直接用默认浏览器打开 `frontend/ybat.html`，不启动后端。

所有启动脚本都会先切到自己所在目录再执行，从任意路径调用不受影响。对应两种打开方式：

- 后端托管（`http://127.0.0.1:8000`）：全部功能可用。
- 直接打开 `frontend/ybat.html`（`file://`）：仅本地手动标注，标注工具面板只保留「快捷键」「已删除」页签，「视频:」不可用。

### 权重与文件

- 预置权重放在 `backend/weights/`，页面下拉会列出目录内所有 `.pt` 与 `.onnx`（按修改时间倒序）；存在 `yolov8n.pt` 时页面自动选中并预热。
- 页面上传权重直接写入 `backend/weights/`，同名覆盖；覆盖后旧缓存与预热记录失效（同 stem 的 `.pt` / `.onnx` 一起失效）。
- 上传视频写入 `backend/videos/`，同名覆盖。
- 页面只托管 `frontend/` 下的白名单文件（`ybat.html`、`ybat.css`、`ybat.js`、`canvas.min.js`、`jszip.min.js`、`filesaver.min.js`），另在 `/favicon.ico` 提供 `frontend/favicon.ico`，其他路径返回 404。

## 使用说明

### 图片标注

1. 「图片:」选择文件会用本次选中的图片替换当前列表（已有标注时先弹确认）；点「追加图片」则把新图片追加到列表末尾，当前选中不变。列表顺序即图片编号；「当前图片」索引旁的「清空图片」一次移除全部已加载图片及其标注（有标注时先弹确认），清空后可再次选择同名图片；列表已空时点它只清「已删除」记录。「清空图片」右边的「删除」直接移除当前选中的这张图及其标注（仅影响本次会话，不删除磁盘文件，删除后 toast 会注明），删完自动选中原位置的下一张，删除记录可在「已删除」页签查看（「清空图片」时一并重置）。无法解码的图片会提示并在列表中保留，选中后显示「图片无法解码」，可直接删除。
2. 「类别:」上传自己的 classes.txt；后端可用且未上传时，页面会自动载入 `backend/weights/coco_80_classes.txt`（未选择文件时提示「未选择文件，默认加载coco_80_classes.txt」）。
3. 右下角「标注工具」面板分「快捷键」「已删除」「YOLO」「视觉大模型」四个 tab，默认显示快捷键说明（滚轮缩放、右键平移、方向键切换、Ctrl+Z 撤销等），「已删除」列出本次会话里删掉的图片名。YOLO tab 里权重标签与下拉框同步显示当前权重，存在 `yolov8n.pt` 时自动选中并预热；也可上传 `.pt` / `.onnx`。调整置信度、尺寸与 IOU 阈值后，点「自动标注当前图」或「自动标注全部图片」。批量运行中按钮变为「停止标注」，当前图处理完即停，已完成的结果保留。面板标题栏可拖动移动、右侧箭头收起/展开；拖动过的面板在切换 tab、收起/展开或缩小窗口时以底边为基准伸缩，超出屏幕时自动收回。
4. 「保存 YOLO」导出标注，旁边的「同时保存图片」默认勾选，勾选时把有标签的原图一起打进 zip，没有标签的图片连图带标注一起丢弃；「保留无标签图片并补全空标签」与它相互独立：勾选后无标签图片会生成空 `.txt`（负样本），同时保存图片时连原图一起保留，不保存图片时只输出空标签；「标注框:」可导入已有标注（单文件或 zip）。

### 视频标注

1. 「视频:」上传视频（后端可用时启用），进入视频模式后图片列表与图片标注一并清空，画布下方出现控制条，面板切换为视频自动标注组。
2. 控制条：上一帧、播放/暂停、下一帧、帧号输入（1 基）/总帧数、跳转；播放按视频 fps 逐帧拉取，到末帧自动暂停。
3. 自动标注当前帧 / 指定范围 / 全部帧；范围与全部帧分块推理，每块完成后面画切到该块最后一帧。
4. 视频模式下「保存 YOLO」变为「导出视频标注」，导出所有有框帧的 zip：`视频名_000123.jpg` + `视频名_000123.txt`（帧号 0 基、6 位补零）。

### 视觉大模型标注

1. 「接口类型」可选 `llama.cpp 本地`（默认）或 `通用 OpenAI 兼容`。

2. 服务地址：
   
   - 本地：输入框，默认 `http://127.0.0.1:8080`。
   - 通用：下拉预设「千问 `https://maas.qianwenaiapi.com/compatible-mode/v1`」「DeepSeek `https://api.deepseek.com`」，下方还可手填任意地址，手填非空时优先。

3. API Key 默认空。模型下拉可「刷新」拉取 `/v1/models`，也可手填模型名（手填优先，留空用服务默认）；服务返回 `input_modalities` 时，不支持图片的模型在下拉中标注「（不支持图片）」并禁用。

4. 思考模式按服务自动适配，界面上只显示该服务支持的选项：
   
   | 服务                                            | 界面                   | 请求字段                                                                          |
   | --------------------------------------------- | -------------------- | ----------------------------------------------------------------------------- |
   | llama.cpp 本地                                  | 开启思考模式               | `chat_template_kwargs.enable_thinking`；不传 `max_tokens`，输出长度由 llama.cpp 启动参数控制 |
   | DeepSeek（地址或模型名含 `deepseek`）                  | 开关 + 强度 low/high/max | `thinking: {"type": "enabled"/"disabled"}`，开启时附 `reasoning_effort`            |
   | 千问（地址含 `qianwen`/`dashscope`，或模型名以 `qwen` 开头） | 只有开关                 | 顶层 `enable_thinking: true/false`                                              |
   | 其他通用服务                                        | 不显示                  | 不发送任何思考字段                                                                     |

5. 图片尺寸：本地 llama.cpp 按原尺寸发送；通用服务长边超过 1024 像素时等比缩小为 JPEG 再发送，返回的框换算回原图像素坐标。

6. 输出长度：通用服务固定 `max_tokens=2048`；返回空内容或 `finish_reason=length` 时按 2048 → 4096 → 8192 逐次翻倍重试，最多 3 次、单次上限 32768。标注完成的 toast 会显示重试次数、思考 tokens 与「输出可能截断」。

7. 系统提示词：后端读取 `backend/vlm_prompt.txt`，文件缺失时自动生成默认内容，页面可只读查看。支持 `{{classes}}` 占位符注入类别列表，可选 `{{image_width}}` / `{{image_height}}` 注入发送图片的像素尺寸；模板没写类别占位符时，类别会自动附在提示词末尾。

8. 标注提示词：「提示词:」可上传 `.txt`，内容以「补充标注要求：」追加在系统提示词之后发送，系统提示词本身不变；不传或清空文件输入时不追加。该提示词对「当前图 / 全部图片 / 当前帧」的单图请求都生效。

9. 模型按 0-1000 归一化坐标输出，服务端换算像素并裁剪到图内，小于 1 像素的框直接丢弃；类别名按 YOLO 的归一化规则与 classes.txt 匹配。

10. 标注范围：当前图 / 全部图片 / 当前帧；批量中途可停止，已完成结果保留。

### 模式切换

图片与视频标注互斥。上传视频会丢弃当前全部图片标注并清空图片列表（回到图片模式需重新选择图片），再上传图片会丢弃全部视频帧标注；丢弃时撤销/重做记录与当前选中框一并清空。需要保留时请先导出。

## 备注

### 推理引擎

| 引擎 | 何时使用 | 说明 |
| ---- | ---- | ---- |
| ONNX Runtime | 直接选择/上传 `.onnx` | 自动优先 `CUDAExecutionProvider`，没有 CUDA 时用 CPU |
| PyTorch（ultralytics） | 选中 `.pt`，或 ONNX 加载/推理失败 | 失败自动回退并在控制台告警，该权重锁定为 PyTorch 直到重新上传或重启服务 |

- 输入尺寸：静态 ONNX 按模型自身输入尺寸推理（面板「尺寸」对静态图无效）；动态 ONNX 跟随面板「尺寸」；PyTorch 引擎始终跟随面板「尺寸」。
- IOU 阈值（默认 0.70）：PyTorch 传给 `predict(iou=...)`；ONNX 用于自带的按类别 NMS，两种引擎都生效。
- 类名：ONNX 取元数据 `names`，缺失时取同名 `.pt`，仍没有则返回 400。
- 响应字段：预热 / 单图推理 / 视频区间推理都带 `engine`（`onnx-cuda` / `onnx-cpu` / `torch`）与 `providers`；面板预热状态只显示权重文件名，不显示引擎。

### 接口

| 方法   | 路径                          | 说明                |
| ---- | --------------------------- | ----------------- |
| GET  | `/`                         | 标注主页面             |
| GET  | `/api/health`               | 健康检查              |
| GET  | `/api/weights`              | 权重列表与默认权重名        |
| POST | `/api/weights`              | 上传 `.pt` / `.onnx` 权重 |
| GET  | `/api/classes`              | 预置类名文件内容          |
| POST | `/api/warmup`               | 加载并预热权重，返回引擎与 providers |
| POST | `/api/predict`              | 单张图片推理            |
| GET  | `/api/vlm/prompt`           | 读取系统提示词           |
| POST | `/api/vlm/models`           | 代理模型列表            |
| POST | `/api/vlm/predict`          | 通用 OpenAI 兼容图片推理  |
| POST | `/api/llama/predict`        | llama.cpp 本地图片推理  |
| POST | `/api/videos`               | 上传视频并返回帧数/尺寸      |
| GET  | `/api/videos/frame`         | 取视频指定帧 JPEG       |
| POST | `/api/videos/predict_range` | 按帧区间推理（单次最多 60 帧） |
| POST | `/api/videos/export`        | 导出视频标注帧 zip       |
| GET  | `/{file_name}`              | 前端白名单静态文件         |

### 其他说明

- 所有推理接口为同步 `def`，由 FastAPI 线程池执行，推理本身串行。
- ONNX Runtime 在 torch 之后导入，先加载 CUDA / cuDNN DLL；`onnxruntime-gpu` 的 `CUDAExecutionProvider` 不可用时自动落到 CPU，不影响功能。
- 图片推理会按 EXIF 方向校正，检测框坐标与原图像素坐标一致。
- 模型缓存在进程内存中，重启服务后首次推理需重新加载；页面上传/切换权重后可先「预热」以摊掉首帧开销。
- 通用大模型接口走 `/v1/chat/completions`；服务地址填到 `/v1`、`/v1/models` 或 `/v1/chat/completions` 均可，后端会自动补全。响应必须是 OpenAI 兼容的 `choices[0].message.content`（暂不支持 Responses API 的 `output` 结构）。
- Edge 的鼠标手势（左滑后退、先左后下关标签页、先右后下刷新）在浏览器层执行，页面只能兜底：拦截右键菜单、把本页重新压回历史、离开页面时由浏览器弹出确认，误触后仍留在本页。彻底关闭需在 Edge 设置 → 外观 → 鼠标手势中调整。