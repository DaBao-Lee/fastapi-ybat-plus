
(() => {
    "use strict"

    // 参数配置
    const saveInterval = 60 // 标注自动存档间隔（秒）
    const fontBaseSize = 30 // 文字基准字号（像素）
    const fontColor = "#001f3f" // 普通框文字颜色
    const borderColor = "#001f3f" // 普通框边框颜色
    const backgroundColor = "rgba(0, 116, 217, 0.2)" // 普通框填充颜色
    const markedFontColor = "#FF4136" // 选中框文字颜色
    const markedBorderColor = "#FF4136" // 选中框边框颜色
    const markedBackgroundColor = "rgba(255, 133, 27, 0.2)" // 选中框填充颜色
    const minBBoxWidth = 5 // 框最小宽度（像素）
    const minBBoxHeight = 5 // 框最小高度（像素）
    const scrollSpeed = 1.1 // 滚轮缩放倍率
    const minZoom = 0.1 // 允许的最小缩放
    const maxZoom = 5 // 允许的最大缩放
    const edgeSize = 5 // 框边缘缩放触发区宽度（像素）
    const resetCanvasOnChange = true // 切换图片时是否复位位置与缩放
    const defaultScale = 0.5 // 默认缩放，fittedZoom 开启时被覆盖
    const drawCenterX = true // 是否在框中心画十字
    const drawGuidelines = true // 是否画光标参考线
    const fittedZoom = true // 是否按最长边适配画布，覆盖 defaultScale
    const undoLimit = 50 // 撤销栈最大步数

    // 主数据容器
    let canvas = null
    let images = {}
    let classes = {}
    let previousClasses = {}
    let bboxes = {}
    let undoStack = []
    let redoStack = []
    let deletedImageNames = []

    const extensions = ["jpg", "jpeg", "png", "webp", "JPG", "JPEG", "PNG", "WEBP"]

    // Bootstrap 5 风格的轻量 toast：右上角堆叠，超时淡出，可手动关闭
    const toastTitles = { info: "提示", warning: "注意", success: "成功", error: "错误" }

    const inferToastType = (message) => {
        if (/失败|错误|中断/.test(message)) {
            return "error"
        }

        if (/请先|不能|不支持|请输入|不在/.test(message)) {
            return "warning"
        }

        return "info"
    }

    const ensureToastContainer = () => {
        let container = document.getElementById("toastContainer")

        if (container === null) {
            container = document.createElement("div")
            container.id = "toastContainer"
            container.className = "toast-container"
            // 脚本在 head 中执行时 body 可能还没解析出来
            ;(document.body || document.documentElement).appendChild(container)
        }

        return container
    }

    const showToast = (message, type = "") => {
        const toastType = type !== "" ? type : inferToastType(String(message))
        const container = ensureToastContainer()
        const toast = document.createElement("div")

        toast.className = `toast toast-${toastType}`
        toast.setAttribute("role", "alert")
        toast.setAttribute("aria-live", "assertive")
        toast.setAttribute("aria-atomic", "true")

        const header = document.createElement("div")
        const title = document.createElement("strong")
        const closeButton = document.createElement("button")

        header.className = "toast-header"
        title.className = "toast-title"
        title.textContent = toastTitles[toastType] || toastTitles.info
        closeButton.type = "button"
        closeButton.className = "toast-close"
        closeButton.setAttribute("aria-label", "关闭")
        closeButton.textContent = "×"
        header.append(title, closeButton)

        const body = document.createElement("div")

        body.className = "toast-body"
        body.textContent = message
        toast.append(header, body)
        container.appendChild(toast)

        // 最多同时显示 4 条，超出的先移除最早的
        while (container.children.length > 4) {
            container.firstElementChild.remove()
        }

        // 强制回流后加类，保证进入动画触发（后台标签页里 rAF 不会执行）
        toast.getBoundingClientRect()
        toast.classList.add("is-show")

        const hideToast = () => {
            if (toast.classList.contains("is-show") === false) {
                return
            }

            toast.classList.remove("is-show")
            toast.addEventListener("transitionend", () => toast.remove(), { once: true })
            // 动画被系统禁用时兜底移除
            setTimeout(() => toast.remove(), 300)
        }

        closeButton.addEventListener("click", hideToast)

        // 内容越长停留越久，最多 8 秒；悬停暂停自动关闭
        const duration = Math.min(3000 + String(message).length * 40, 8000)
        let timer = setTimeout(hideToast, duration)

        toast.addEventListener("mouseenter", () => clearTimeout(timer))
        toast.addEventListener("mouseleave", () => {
            timer = setTimeout(hideToast, 2000)
        })
    }

    // Bootstrap 5 风格的确认弹窗，替代 confirm；返回 Promise<boolean>
    const confirmDialog = (message, options = {}) => {
        return new Promise((resolve) => {
            const overlay = document.createElement("div")

            overlay.className = "modal-overlay"
            overlay.setAttribute("role", "alertdialog")
            overlay.setAttribute("aria-modal", "true")

            const dialog = document.createElement("div")
            const content = document.createElement("div")
            const header = document.createElement("div")
            const title = document.createElement("strong")
            const closeButton = document.createElement("button")

            dialog.className = "modal-dialog"
            content.className = "modal-content"
            header.className = "modal-header"
            title.className = "modal-title"
            title.textContent = options.title || "确认"
            closeButton.type = "button"
            closeButton.className = "modal-close"
            closeButton.setAttribute("aria-label", "关闭")
            closeButton.textContent = "×"
            header.append(title, closeButton)

            const body = document.createElement("div")

            body.className = "modal-body"
            body.textContent = message

            const footer = document.createElement("div")
            const cancelButton = document.createElement("button")
            const confirmButton = document.createElement("button")

            footer.className = "modal-footer"
            cancelButton.type = "button"
            cancelButton.className = "btn btn-secondary"
            cancelButton.textContent = options.cancelText || "取消"
            confirmButton.type = "button"
            confirmButton.className = "btn btn-primary"
            confirmButton.textContent = options.confirmText || "确定"
            footer.append(cancelButton, confirmButton)

            content.append(header, body, footer)
            dialog.appendChild(content)
            overlay.appendChild(dialog)
            document.body.appendChild(overlay)

            const handleKeyDown = (event) => {
                if (event.key === "Escape") {
                    finish(false)
                }
            }

            const finish = (result) => {
                document.removeEventListener("keydown", handleKeyDown)
                overlay.remove()
                resolve(result)
            }

            document.addEventListener("keydown", handleKeyDown)
            closeButton.addEventListener("click", () => finish(false))
            cancelButton.addEventListener("click", () => finish(false))
            confirmButton.addEventListener("click", () => finish(true))
            // 点遮罩空白处等同取消，点弹窗内部不关闭
            overlay.addEventListener("mousedown", (event) => {
                if (event.target === overlay) {
                    finish(false)
                }
            })
            confirmButton.focus()
        })
    }

    // 隐藏文本框复制，供 Clipboard API 不可用或被拒时回退
    const copyTextWithTextarea = (text) => {
        const textarea = document.createElement("textarea")

        textarea.value = text
        textarea.style.position = "fixed"
        textarea.style.top = "-1000px"
        textarea.style.opacity = "0"
        document.body.appendChild(textarea)
        textarea.select()

        const copied = document.execCommand("copy")

        textarea.remove()

        if (copied === false) {
            throw new Error("execCommand copy failed")
        }
    }

    // 复制文本到剪贴板：优先 Clipboard API，file:// 等环境回退到隐藏文本框
    const copyTextToClipboard = async (text) => {
        if (text === "") {
            showToast("没有可复制的内容")

            return
        }

        try {
            if (navigator.clipboard !== undefined && window.isSecureContext === true) {
                try {
                    await navigator.clipboard.writeText(text)
                } catch (error) {
                    copyTextWithTextarea(text)
                }
            } else {
                copyTextWithTextarea(text)
            }

            showToast(`已复制 ${text}`, "success")
        } catch (error) {
            showToast("复制失败，请手动选中文本复制")
        }
    }

    let currentImage = null
    let currentClass = null
    let currentBbox = null
    let imageListIndex = 0
    let classListIndex = 0

    // 缩放与平移状态
    let scale = defaultScale
    let canvasX = 0
    let canvasY = 0
    let screenX = 0
    let screenY = 0

    // 鼠标状态
    const mouse = {
        x: 0,
        y: 0,
        realX: 0,
        realY: 0,
        buttonL: false,
        buttonR: false,
        startRealX: 0,
        startRealY: 0
    }

    // 屏蔽右键菜单——右键用于平移
    document.addEventListener("contextmenu", function (e) {
        e.preventDefault()
    }, false)

    // 右键拖动易被浏览器鼠标手势当成“后退”，把本页钉在历史里使返回落回本页
    try {
        history.pushState({ ybatPage: true }, "")
        window.addEventListener("popstate", () => history.pushState({ ybatPage: true }, ""))
    } catch (e) {
        // file:// 等环境不支持 pushState 时忽略
    }

    // “先左后下”关标签页、“先右后下”刷新：网页拦不住手势，只能用离页确认给一次反悔机会
    window.addEventListener("beforeunload", (event) => {
        event.preventDefault()
        event.returnValue = ""
    })

    const isSupported = () => {
        try {
            const key = "__some_random_key_1234%(*^()^)___"

            localStorage.setItem(key, key)
            localStorage.removeItem(key)

            return true
        } catch (e) {
            return false
        }
    }

    // 每 saveInterval 秒把标注写入 localStorage，视频帧标注不参与以免超限
    if (isSupported() === true) {
        setInterval(() => {
            const imageBboxes = {}

            for (let imageName in bboxes) {
                if (imageName.indexOf("#") === -1) {
                    imageBboxes[imageName] = bboxes[imageName]
                }
            }

            try {
                if (Object.keys(imageBboxes).length > 0) {
                    localStorage.setItem("bboxes", JSON.stringify(imageBboxes))
                } else {
                    // 标注清空后同步清掉旧存档，避免「恢复存档」找回已删的框
                    localStorage.removeItem("bboxes")
                }
            } catch (error) {
                // 配额不足时放弃本次存档
            }
        }, saveInterval * 1000)
    } else {
        showToast("当前浏览器不支持恢复存档功能。如需要，请改用 Chrome 或 Firefox。")
    }

    // 页面就绪后启动全部监听
    document.onreadystatechange = () => {
        if (document.readyState === "complete") {
            listenCanvas()
            listenCanvasMouse()
            listenImageLoad()
            listenAppendImages()
            listenClearImages()
            listenImageNameCopy()
            listenImageSelect()
            listenClassLoad()
            listenClassSelect()
            listenBboxLoad()
            listenBboxSave()
            listenBboxVocSave()
            listenBboxCocoSave()
            listenBboxRestore()
            listenKeyboard()
            listenImageSearch()
            listenImageIndexChange()
            listenImageCrop()
            listenVideoLoad()
            listenAutoLabelPanel()
            enableAutoLabelPanelIfAvailable()
        }
    }

    const listenCanvas = () => {
        canvas = new Canvas("canvas", document.getElementById("right").clientWidth, window.innerHeight - 20)

        canvas.on("draw", (context) => {
            if (currentImage !== null) {
                drawImage(context)
                drawNewBbox(context)
                drawExistingBboxes(context)
                drawCross(context)
            } else {
                drawIntro(context)
            }
        }).start()
    }

    const drawImage = (context) => {
        context.drawImage(currentImage.object, zoomX(0), zoomY(0), zoom(currentImage.width), zoom(currentImage.height))
    }

    const drawIntro = (context) => {
        setFontStyles(context, false)
        context.fillText("用法:", zoomX(20), zoomY(50))
        context.fillText("1. 加载图片（jpg、png、webp），图多或图大时会慢。", zoomX(20), zoomY(100))
        context.fillText("2. 加载类别（yolo *.names 格式）。", zoomX(20), zoomY(150))
        context.fillText("3. 加载或恢复已有标注（yolo/voc/coco 压缩包）。", zoomX(20), zoomY(200))
        context.fillText("注意:", zoomX(20), zoomY(300))
        context.fillText("1: 先加载图片和类别，才能加载标注。", zoomX(20), zoomY(350))
        context.fillText("2: 追加图片不清空标注；加载标注文件会替换现有标注。", zoomX(20), zoomY(400))
        context.fillText("3: 裁剪保存 - 已加载图片的全部框抠出打包 crops.zip。", zoomX(20), zoomY(450))
        context.fillText("4: 恢复存档 - 读回 60 秒自动存档（浏览器本地），覆盖当前标注。", zoomX(20), zoomY(500))
    }

    const drawNewBbox = (context) => {
        if (mouse.buttonL === true && currentClass !== null && currentBbox === null) {
            const width = (mouse.realX - mouse.startRealX)
            const height = (mouse.realY - mouse.startRealY)

            setBBoxStyles(context, true)
            context.strokeRect(zoomX(mouse.startRealX), zoomY(mouse.startRealY), zoom(width), zoom(height))
            context.fillRect(zoomX(mouse.startRealX), zoomY(mouse.startRealY), zoom(width), zoom(height))

            drawX(context, mouse.startRealX, mouse.startRealY, width, height)

            setBboxCoordinates(mouse.startRealX, mouse.startRealY, width, height)
        }
    }

    const drawExistingBboxes = (context) => {
        const currentBboxes = bboxes[currentImage.name]

        for (let className in currentBboxes) {
            currentBboxes[className].forEach(bbox => {
                setFontStyles(context, bbox.marked)
                context.fillText(className, zoomX(bbox.x), zoomY(bbox.y - 2))

                setBBoxStyles(context, bbox.marked)
                context.strokeRect(zoomX(bbox.x), zoomY(bbox.y), zoom(bbox.width), zoom(bbox.height))
                context.fillRect(zoomX(bbox.x), zoomY(bbox.y), zoom(bbox.width), zoom(bbox.height))

                drawX(context, bbox.x, bbox.y, bbox.width, bbox.height)

                if (bbox.marked === true) {
                    setBboxCoordinates(bbox.x, bbox.y, bbox.width, bbox.height)
                }
            })
        }
    }

    const drawX = (context, x, y, width, height) => {
        if (drawCenterX === true) {
            const centerX = x + width / 2
            const centerY = y + height / 2

            context.beginPath()
            context.moveTo(zoomX(centerX), zoomY(centerY - 10))
            context.lineTo(zoomX(centerX), zoomY(centerY + 10))
            context.stroke()

            context.beginPath()
            context.moveTo(zoomX(centerX - 10), zoomY(centerY))
            context.lineTo(zoomX(centerX + 10), zoomY(centerY))
            context.stroke()
        }
    }

    const drawCross = (context) => {
        if (drawGuidelines === true) {
            context.setLineDash([5])

            context.beginPath()
            context.moveTo(zoomX(mouse.realX), zoomY(0))
            context.lineTo(zoomX(mouse.realX), zoomY(currentImage.height))
            context.stroke()

            context.beginPath()
            context.moveTo(zoomX(0), zoomY(mouse.realY))
            context.lineTo(zoomX(currentImage.width), zoomY(mouse.realY))
            context.stroke()
        }
    }

    const setBBoxStyles = (context, marked) => {
        context.setLineDash([])

        if (marked === false) {
            context.strokeStyle = borderColor
            context.fillStyle = backgroundColor
        } else {
            context.strokeStyle = markedBorderColor
            context.fillStyle = markedBackgroundColor
        }
    }

    const setBboxCoordinates = (x, y, width, height) => {
        const roundBboxValue = (value) => Math.round(value * 100) / 100
        const x2 = x + width
        const y2 = y + height

        document.getElementById("bboxInformation").innerHTML = `${roundBboxValue(width)}x${roundBboxValue(height)} (${roundBboxValue(x)}, ${roundBboxValue(y)}) (${roundBboxValue(x2)}, ${roundBboxValue(y2)})`
    }

    const setFontStyles = (context, marked) => {
        if (marked === false) {
            context.fillStyle = fontColor
        } else {
            context.fillStyle = markedFontColor
        }

        context.font = context.font.replace(/\d+px/, `${zoom(fontBaseSize)}px`)
    }

    const listenCanvasMouse = () => {
        canvas.element.addEventListener("wheel", trackWheel, { passive: false })
        canvas.element.addEventListener("mousemove", trackPointer)
        canvas.element.addEventListener("mousedown", trackPointer)
        canvas.element.addEventListener("mouseup", trackPointer)
        canvas.element.addEventListener("mouseout", trackPointer)
    }

    const trackWheel = (event) => {
        if (event.deltaY < 0) {
            scale = Math.min(maxZoom, scale * scrollSpeed)
        } else {
            scale = Math.max(minZoom, scale * (1 / scrollSpeed))
        }

        canvasX = mouse.realX
        canvasY = mouse.realY
        screenX = mouse.x
        screenY = mouse.y

        mouse.realX = zoomXInv(mouse.x)
        mouse.realY = zoomYInv(mouse.y)

        event.preventDefault()
    }

    const trackPointer = (event) => {
        mouse.bounds = canvas.element.getBoundingClientRect()
        mouse.x = event.clientX - mouse.bounds.left
        mouse.y = event.clientY - mouse.bounds.top

        const xx = mouse.realX
        const yy = mouse.realY

        mouse.realX = zoomXInv(mouse.x)
        mouse.realY = zoomYInv(mouse.y)

        if (event.type === "mousedown") {
            mouse.startRealX = mouse.realX
            mouse.startRealY = mouse.realY

            if (event.which === 3) {
                mouse.buttonR = true
            } else if (event.which === 1) {
                mouse.buttonL = true
            }
        } else if (event.type === "mouseup" || event.type === "mouseout") {
            if (mouse.buttonL === true && currentImage !== null && currentClass !== null) {
                const movedWidth = Math.max((mouse.startRealX - mouse.realX), (mouse.realX - mouse.startRealX))
                const movedHeight = Math.max((mouse.startRealY - mouse.realY), (mouse.realY - mouse.startRealY))

                if (movedWidth > minBBoxWidth && movedHeight > minBBoxHeight) { // 框足够大才新建
                    if (currentBbox === null) { // 且当前没有选中其他框
                        storeNewBbox(movedWidth, movedHeight)
                    } else { // 框被移动或缩放——回写原始数据
                        updateBboxAfterTransform()
                    }
                } else { // 单击：选中/取消选中框
                    setBboxMarkedState()

                    if (currentBbox !== null) { // 框被移动或缩放——回写原始数据
                        updateBboxAfterTransform()
                    }
                }
            }

            mouse.buttonR = false
            mouse.buttonL = false
        }

        moveBbox()
        resizeBbox()
        changeCursorByLocation()

        panImage(xx, yy)
    }

    const storeNewBbox = (movedWidth, movedHeight) => {
        pushBboxSnapshot()

        const bbox = {
            x: Math.min(mouse.startRealX, mouse.realX),
            y: Math.min(mouse.startRealY, mouse.realY),
            width: movedWidth,
            height: movedHeight,
            marked: true,
            class: currentClass
        }

        if (typeof bboxes[currentImage.name] === "undefined") {
            bboxes[currentImage.name] = {}
        }

        if (typeof bboxes[currentImage.name][currentClass] === "undefined") {
            bboxes[currentImage.name][currentClass] = []
        }

        bboxes[currentImage.name][currentClass].push(bbox)

        currentBbox = {
            bbox: bbox,
            index: bboxes[currentImage.name][currentClass].length - 1,
            originalX: bbox.x,
            originalY: bbox.y,
            originalWidth: bbox.width,
            originalHeight: bbox.height,
            moving: false,
            resizing: null
        }
    }

    const updateBboxAfterTransform = () => {
        if (currentBbox.resizing !== null) {
            if (currentBbox.bbox.width < 0) {
                currentBbox.bbox.width = Math.abs(currentBbox.bbox.width)
                currentBbox.bbox.x -= currentBbox.bbox.width
            }

            if (currentBbox.bbox.height < 0) {
                currentBbox.bbox.height = Math.abs(currentBbox.bbox.height)
                currentBbox.bbox.y -= currentBbox.bbox.height
            }

            currentBbox.resizing = null
        }

        currentBbox.bbox.marked = true
        currentBbox.originalX = currentBbox.bbox.x
        currentBbox.originalY = currentBbox.bbox.y
        currentBbox.originalWidth = currentBbox.bbox.width
        currentBbox.originalHeight = currentBbox.bbox.height
        currentBbox.moving = false
    }

    const setBboxMarkedState = () => {
        if (currentBbox === null || (currentBbox.moving === false && currentBbox.resizing === null)) {
            const currentBboxes = bboxes[currentImage.name]

            let wasInside = false
            let smallestBbox = Number.MAX_SAFE_INTEGER

            for (let className in currentBboxes) {
                for (let i = 0; i < currentBboxes[className].length; i++) {
                    const bbox = currentBboxes[className][i]

                    bbox.marked = false

                    const endX = bbox.x + bbox.width
                    const endY = bbox.y + bbox.height
                    const size = bbox.width * bbox.height

                    if (mouse.startRealX >= bbox.x && mouse.startRealX <= endX
                        && mouse.startRealY >= bbox.y && mouse.startRealY <= endY) {

                        wasInside = true

                        if (size < smallestBbox) { // 嵌套时选中最内层的小框
                            smallestBbox = size
                            currentBbox = {
                                bbox: bbox,
                                index: i,
                                originalX: bbox.x,
                                originalY: bbox.y,
                                originalWidth: bbox.width,
                                originalHeight: bbox.height,
                                moving: false,
                                resizing: null
                            }
                        }
                    }
                }
            }

            if (wasInside === false) { // 点击空白处：取消选中
                currentBbox = null
            }
        }
    }

    const moveBbox = () => {
        if (mouse.buttonL === true && currentBbox !== null) {
            const endX = currentBbox.bbox.x + currentBbox.bbox.width
            const endY = currentBbox.bbox.y + currentBbox.bbox.height

            // 仅当起点在框内部且非缩放时才移动（缩放优先于移动）
            if (currentBbox.resizing === null
                && mouse.startRealX >= (currentBbox.bbox.x + edgeSize) && mouse.startRealX <= (endX - edgeSize)
                && mouse.startRealY >= (currentBbox.bbox.y + edgeSize) && mouse.startRealY <= (endY - edgeSize)) {

                if (currentBbox.moving === false) {
                    pushBboxSnapshot()
                }

                currentBbox.moving = true
            }

            if (currentBbox.moving === true) {
                currentBbox.bbox.x = currentBbox.originalX + (mouse.realX - mouse.startRealX)
                currentBbox.bbox.y = currentBbox.originalY + (mouse.realY - mouse.startRealY)
            }
        }
    }

    const resizeBbox = () => {
        if (mouse.buttonL === true && currentBbox !== null) {
            const wasResizing = currentBbox.resizing
            const topLeftX = currentBbox.bbox.x
            const topLeftY = currentBbox.bbox.y
            const bottomLeftX = currentBbox.bbox.x
            const bottomLeftY = currentBbox.bbox.y + currentBbox.bbox.height
            const topRightX = currentBbox.bbox.x + currentBbox.bbox.width
            const topRightY = currentBbox.bbox.y
            const bottomRightX = currentBbox.bbox.x + currentBbox.bbox.width
            const bottomRightY = currentBbox.bbox.y + currentBbox.bbox.height

            // 判定起点落在哪个角
            if (mouse.startRealX >= (topLeftX - edgeSize) && mouse.startRealX <= (topLeftX + edgeSize)
                && mouse.startRealY >= (topLeftY - edgeSize) && mouse.startRealY <= (topLeftY + edgeSize)) {

                currentBbox.resizing = "topLeft"
            } else if (mouse.startRealX >= (bottomLeftX - edgeSize) && mouse.startRealX <= (bottomLeftX + edgeSize)
                && mouse.startRealY >= (bottomLeftY - edgeSize) && mouse.startRealY <= (bottomLeftY + edgeSize)) {

                currentBbox.resizing = "bottomLeft"
            } else if (mouse.startRealX >= (topRightX - edgeSize) && mouse.startRealX <= (topRightX + edgeSize)
                && mouse.startRealY >= (topRightY - edgeSize) && mouse.startRealY <= (topRightY + edgeSize)) {

                currentBbox.resizing = "topRight"
            } else if (mouse.startRealX >= (bottomRightX - edgeSize) && mouse.startRealX <= (bottomRightX + edgeSize)
                && mouse.startRealY >= (bottomRightY - edgeSize) && mouse.startRealY <= (bottomRightY + edgeSize)) {

                currentBbox.resizing = "bottomRight"
            }

            if (wasResizing === null && currentBbox.resizing !== null) {
                pushBboxSnapshot()
            }

            if (currentBbox.resizing === "topLeft") {
                currentBbox.bbox.x = mouse.realX
                currentBbox.bbox.y = mouse.realY
                currentBbox.bbox.width = currentBbox.originalX + currentBbox.originalWidth - mouse.realX
                currentBbox.bbox.height = currentBbox.originalY + currentBbox.originalHeight - mouse.realY
            } else if (currentBbox.resizing === "bottomLeft") {
                currentBbox.bbox.x = mouse.realX
                currentBbox.bbox.y = mouse.realY - (mouse.realY - currentBbox.originalY)
                currentBbox.bbox.width = currentBbox.originalX + currentBbox.originalWidth - mouse.realX
                currentBbox.bbox.height = mouse.realY - currentBbox.originalY
            } else if (currentBbox.resizing === "topRight") {
                currentBbox.bbox.x = mouse.realX - (mouse.realX - currentBbox.originalX)
                currentBbox.bbox.y = mouse.realY
                currentBbox.bbox.width = mouse.realX - currentBbox.originalX
                currentBbox.bbox.height = currentBbox.originalY + currentBbox.originalHeight - mouse.realY
            } else if (currentBbox.resizing === "bottomRight") {
                currentBbox.bbox.x = mouse.realX - (mouse.realX - currentBbox.originalX)
                currentBbox.bbox.y = mouse.realY - (mouse.realY - currentBbox.originalY)
                currentBbox.bbox.width = mouse.realX - currentBbox.originalX
                currentBbox.bbox.height = mouse.realY - currentBbox.originalY
            }
        }
    }

    const changeCursorByLocation = () => {
        if (currentImage !== null) {
            const currentBboxes = bboxes[currentImage.name]

            for (let className in currentBboxes) {
                for (let i = 0; i < currentBboxes[className].length; i++) {
                    const bbox = currentBboxes[className][i]

                    const endX = bbox.x + bbox.width
                    const endY = bbox.y + bbox.height

                    if (mouse.realX >= (bbox.x + edgeSize) && mouse.realX <= (endX - edgeSize)
                        && mouse.realY >= (bbox.y + edgeSize) && mouse.realY <= (endY - edgeSize)) {

                        document.body.style.cursor = "pointer"

                        break
                    } else {
                        document.body.style.cursor = "default"
                    }
                }
            }

            if (currentBbox !== null) {
                const topLeftX = currentBbox.bbox.x
                const topLeftY = currentBbox.bbox.y
                const bottomLeftX = currentBbox.bbox.x
                const bottomLeftY = currentBbox.bbox.y + currentBbox.bbox.height
                const topRightX = currentBbox.bbox.x + currentBbox.bbox.width
                const topRightY = currentBbox.bbox.y
                const bottomRightX = currentBbox.bbox.x + currentBbox.bbox.width
                const bottomRightY = currentBbox.bbox.y + currentBbox.bbox.height

                if (mouse.realX >= (topLeftX + edgeSize) && mouse.realX <= (bottomRightX - edgeSize)
                    && mouse.realY >= (topLeftY + edgeSize) && mouse.realY <= (bottomRightY - edgeSize)) {

                    document.body.style.cursor = "move"
                } else if (mouse.realX >= (topLeftX - edgeSize) && mouse.realX <= (topLeftX + edgeSize)
                    && mouse.realY >= (topLeftY - edgeSize) && mouse.realY <= (topLeftY + edgeSize)) {
                    document.body.style.cursor = "nwse-resize"

                } else if (mouse.realX >= (bottomLeftX - edgeSize) && mouse.realX <= (bottomLeftX + edgeSize)
                    && mouse.realY >= (bottomLeftY - edgeSize) && mouse.realY <= (bottomLeftY + edgeSize)) {

                    document.body.style.cursor = "nesw-resize"
                } else if (mouse.realX >= (topRightX - edgeSize) && mouse.realX <= (topRightX + edgeSize)
                    && mouse.realY >= (topRightY - edgeSize) && mouse.realY <= (topRightY + edgeSize)) {

                    document.body.style.cursor = "nesw-resize"
                } else if (mouse.realX >= (bottomRightX - edgeSize) && mouse.realX <= (bottomRightX + edgeSize)
                    && mouse.realY >= (bottomRightY - edgeSize) && mouse.realY <= (bottomRightY + edgeSize)) {

                    document.body.style.cursor = "nwse-resize"
                }
            }
        }
    }

    const panImage = (xx, yy) => {
        if (mouse.buttonR === true) {
            canvasX -= mouse.realX - xx
            canvasY -= mouse.realY - yy

            mouse.realX = zoomXInv(mouse.x)
            mouse.realY = zoomYInv(mouse.y)
        }
    }

    const zoom = (number) => {
        return Math.floor(number * scale)
    }

    const zoomX = (number) => {
        return Math.floor((number - canvasX) * scale + screenX)
    }

    const zoomY = (number) => {
        return Math.floor((number - canvasY) * scale + screenY)
    }

    const zoomXInv = (number) => {
        return Math.floor((number - screenX) * (1 / scale) + canvasX)
    }

    const zoomYInv = (number) => {
        return Math.floor((number - screenY) * (1 / scale) + canvasY)
    }

    // 加载图片文件，追加到现有列表，不清空已有图片与标注
    // 标注进行中时不允许改动图片列表，被拦截时提示并返回 true
    const isImageEditingBlocked = () => {
        if (isVideoBatchRunning === true) {
            showToast("正在标注视频，请先停止")

            return true
        }

        if (isAutoLabelBatchRunning === true) {
            showToast("正在标注图片，请先停止")

            return true
        }

        if (isVlmBatchRunning === true) {
            showToast("正在用大模型标注图片，请先停止")

            return true
        }

        if (isSingleLabelRunning === true) {
            showToast("正在标注，请稍候")

            return true
        }

        return false
    }

    // 把选中的文件追加到图片列表末尾
    const addImageFiles = (files) => {
        const imageList = document.getElementById("imageList")
        const candidates = new Map()

        for (let i = 0; i < files.length; i++) {
            const nameParts = files[i].name.split(".")

            if (extensions.indexOf(nameParts[nameParts.length - 1]) === -1) {
                continue
            }

            if (typeof images[files[i].name] !== "undefined") {
                continue
            }

            candidates.set(files[i].name, files[i])
        }

        const newImageNames = Array.from(candidates.keys())

        if (newImageNames.length === 0) {
            return
        }

        document.body.style.cursor = "wait"

        for (let i = 0; i < newImageNames.length; i++) {
            const imageName = newImageNames[i]

            // index 即列表位置，搜索跳转与 COCO id 依赖它
            images[imageName] = {
                meta: candidates.get(imageName),
                index: imageList.options.length
            }

            const option = document.createElement("option")

            option.value = imageName
            // textContent 不解析 HTML 实体，文件名含 & 等字符时读取仍与 key 一致
            option.textContent = imageName
            imageList.appendChild(option)
        }

        updateImageIndexInfo() // 追加后即使不切图，总数也要立刻反映新列表

        let async = newImageNames.length
        let failedCount = 0
        const loadedNames = []

        const finishOne = () => {
            if (--async !== 0) {
                return
            }

            document.body.style.cursor = "default"

            if (failedCount > 0) {
                showToast(`${failedCount} 张图片无法解码，可选中后删除`, "error")
            }

            // 视频模式下上传图片时直接切到新图，退出视频模式；
            // 优先切到解码成功的图片，全部失败时保持当前状态
            const firstLoaded = newImageNames.find((name) => loadedNames.indexOf(name) !== -1)

            if (firstLoaded !== undefined && (currentImage === null || currentVideo !== null)) {
                jumpToImage(images[firstLoaded].index + 1)
            }

            if (Object.keys(classes).length > 0) {
                document.getElementById("bboxes").disabled = false
                document.getElementById("restoreBboxes").disabled = false
            }
        }

        for (let imageName of newImageNames) {
            const reader = new FileReader()

            reader.addEventListener("error", () => {
                failedCount++
                finishOne()
            })

            reader.addEventListener("load", () => {
                const imageObject = new Image()

                imageObject.addEventListener("load", (event) => {
                    images[imageName].width = event.target.width
                    images[imageName].height = event.target.height
                    loadedNames.push(imageName)
                    finishOne()
                })

                imageObject.addEventListener("error", () => {
                    failedCount++
                    finishOne()
                })

                imageObject.src = reader.result
            })

            reader.readAsDataURL(candidates.get(imageName))
        }
    }

    // 选择图片：清空当前列表后用本次选择的图片替换
    const replaceImages = async (files) => {
        if (isImageEditingBlocked() === true) {
            return
        }

        const imageList = document.getElementById("imageList")
        const count = imageList.options.length

        if (count > 0) {
            const hasBboxes = Object.keys(images)
                .some((imageName) => typeof bboxes[imageName] !== "undefined")

            if (hasBboxes === true
                && (await confirmDialog(`将清空已加载的 ${count} 张图片及其标注，并替换为本次选择的图片，是否继续？`)) === false) {
                return
            }

            resetImageSet()
        }

        addImageFiles(files)
    }

    const listenImageLoad = () => {
        const imagesElement = document.getElementById("images")

        imagesElement.addEventListener("click", () => {
            imagesElement.value = null
        })

        imagesElement.addEventListener("change", (event) => {
            // 先复制 FileList：替换流程会清空 file input，live 的 FileList 会一起变空
            const files = Array.from(event.target.files)

            if (files.length > 0) {
                replaceImages(files)
            }
        })
    }

    const listenAppendImages = () => {
        const appendElement = document.getElementById("appendImages")

        document.getElementById("appendImagesButton").addEventListener("click", () => {
            if (isImageEditingBlocked() === true) {
                return
            }

            appendElement.click()
        })

        appendElement.addEventListener("change", (event) => {
            const files = Array.from(event.target.files)

            // 清空选择框，之后再次选择同一批文件也能触发加载
            event.target.value = ""

            if (files.length === 0) {
                return
            }

            if (isImageEditingBlocked() === true) {
                return
            }

            addImageFiles(files)
        })
    }

    // 清空图片列表与标注（不含确认与提示），视频模式下只清图片不打断视频
    const resetImageSet = () => {
        const imageList = document.getElementById("imageList")

        for (let imageName in images) {
            delete bboxes[imageName]
        }

        images = {}
        imageList.innerHTML = ""
        imageListIndex = 0

        // 清空文件选择框，保证再次选中同名文件也能触发加载
        document.getElementById("images").value = ""
        document.getElementById("imageSearch").value = ""
        document.getElementById("imageInformation").innerHTML = ""

        // 视频模式下 currentImage 指向当前帧，不能清掉
        if (currentVideo === null) {
            currentImage = null
            currentBbox = null
            undoStack = []
            redoStack = []
            setCurrentImageName(null)
            document.getElementById("bboxInformation").innerHTML = ""
            document.getElementById("bboxes").disabled = true
            document.getElementById("restoreBboxes").disabled = true
            updateAutoLabelButtonState()
            updateVlmAutoLabelButtons()
        }

        updateImageIndexInfo()
    }

    // 清空已加载图片，图片标注随之移除；视频模式下只清图片列表，不打断视频标注
    const clearImages = async () => {
        if (isImageEditingBlocked() === true) {
            return
        }

        const imageList = document.getElementById("imageList")
        const count = imageList.options.length

        if (count === 0) {
            // 图片已经删完时，清空操作顺带清掉「已删除」记录
            if (deletedImageNames.length > 0) {
                deletedImageNames = []
                renderDeletedImageList()
                showToast("已清空删除记录")

                return
            }

            showToast("当前没有已加载的图片")

            return
        }

        const hasBboxes = Object.keys(images)
            .some((imageName) => typeof bboxes[imageName] !== "undefined")

        if (hasBboxes === true
            && (await confirmDialog(`将清空已加载的 ${count} 张图片及其标注，是否继续？`)) === false) {
            return
        }

        resetImageSet()

        // 整批清空后删除记录一并重置
        deletedImageNames = []
        renderDeletedImageList()

        showToast(`已清空 ${count} 张图片`)
    }

    // 刷新「已删除」页签里的图片名单
    const renderDeletedImageList = () => {
        const list = document.getElementById("deletedImageList")
        const empty = document.getElementById("deletedImageEmpty")
        const hint = document.getElementById("deletedImageHint")
        // 列表增删会改变面板高度，记录当前底边以便继续向上生长
        const panel = document.getElementById("autoLabelPanel")
        const bottom = panel.getBoundingClientRect().bottom

        list.innerHTML = ""

        for (let imageName of deletedImageNames) {
            const item = document.createElement("li")

            item.textContent = imageName
            item.title = imageName
            list.appendChild(item)
        }

        empty.hidden = deletedImageNames.length > 0
        hint.hidden = deletedImageNames.length === 0
        clampAutoLabelPanel(bottom)
    }

    // 删除当前图片及其标注：只从当前会话移除，不删除磁盘文件
    const deleteCurrentImage = () => {
        if (isImageEditingBlocked() === true) {
            return
        }

        if (currentVideo !== null) {
            showToast("视频模式下不能删除图片，请先退出视频模式")

            return
        }

        const imageList = document.getElementById("imageList")

        if (imageList.options.length === 0) {
            showToast("当前没有已加载的图片")

            return
        }

        if (imageList.selectedIndex === -1) {
            showToast("请先选中一张图片")

            return
        }

        // 删除目标以列表选中项为准：解码失败的图片 currentImage 为 null，也能删掉
        const imageName = imageList.options[imageList.selectedIndex].value

        // 连点或切图未完成时可能指向已移除的图片
        if (typeof images[imageName] === "undefined") {
            return
        }

        const removedIndex = images[imageName].index

        delete images[imageName]
        delete bboxes[imageName]
        imageList.remove(removedIndex)

        // 列表位置即索引，删除后后面的图片整体前移
        for (let name in images) {
            if (images[name].index > removedIndex) {
                images[name].index--
            }
        }

        // 清空选择框，之后重新选中同一文件也能触发加载
        document.getElementById("images").value = ""

        const count = imageList.options.length

        if (count === 0) {
            currentImage = null
            currentBbox = null
            undoStack = []
            redoStack = []
            setCurrentImageName(null)
            document.getElementById("imageInformation").innerHTML = ""
            document.getElementById("bboxInformation").innerHTML = ""
            document.getElementById("bboxes").disabled = true
            document.getElementById("restoreBboxes").disabled = true
            updateImageIndexInfo()
            updateAutoLabelButtonState()
            updateVlmAutoLabelButtons()
        } else {
            // 优先选中删除位置上的下一张，删的是最后一张则选中新的最后一张
            jumpToImage(Math.min(removedIndex, count - 1) + 1)
        }

        // 最新删除的排在最前，同一文件重复删除只保留一条
        deletedImageNames = [
            imageName,
            ...deletedImageNames.filter((name) => name !== imageName),
        ]
        renderDeletedImageList()

        showToast(`已删除 ${imageName}（未删除磁盘文件）`)
    }

    const listenClearImages = () => {
        document.getElementById("clearImages").addEventListener("click", () => {
            clearImages()
        })

        document.getElementById("deleteImage").addEventListener("click", () => {
            deleteCurrentImage()
        })
    }

    // 名称复制入口：当前图片名称按钮 +「已删除」列表点击
    const listenImageNameCopy = () => {
        document.getElementById("copyImageName").addEventListener("click", () => {
            copyTextToClipboard(document.getElementById("currentImageName").textContent)
        })

        document.getElementById("deletedImageList").addEventListener("click", (event) => {
            const item = event.target.closest("li")

            if (item !== null) {
                copyTextToClipboard(item.textContent)
            }
        })
    }

    const setCurrentImageName = (name) => {
        const element = document.getElementById("currentImageName")

        if (element === null) {
            return
        }

        element.textContent = name === null ? "" : name
        element.title = element.textContent
    }

    const setCurrentImage = (image) => {
        if (isVideoBatchRunning === true) {
            showToast("正在标注视频，请先停止")

            return
        }

        exitVideoMode()

        updateImageIndexInfo()
        setCurrentImageName(image.meta.name)

        if (resetCanvasOnChange === true) {
            resetCanvasPlacement()
        }

        // 解码失败的图片没有宽高，不能参与缩放计算
        if (fittedZoom === true
            && typeof image.width === "number"
            && typeof image.height === "number") {
            fitZoom(image)
        }

        const reader = new FileReader()

        reader.addEventListener("load", () => {
            const dataUrl = reader.result
            const imageObject = new Image()

            imageObject.addEventListener("load", () => {
                currentImage = {
                    name: image.meta.name,
                    object: imageObject,
                    width: image.width,
                    height: image.height
                }

                document.getElementById("imageInformation")
                    .innerHTML = `${image.width}x${image.height}, ${formatBytes(image.meta.size)}`
                updateVlmAutoLabelButtons()
            })

            // 无法解码时不能保留上一张的 currentImage，否则删除/标注会作用于上一张
            imageObject.addEventListener("error", () => {
                currentImage = null
                document.getElementById("imageInformation").innerHTML = "图片无法解码"
                showToast(`${image.meta.name} 无法解码，请删除该图片`, "error")
                updateAutoLabelButtonState()
                updateVlmAutoLabelButtons()
            })

            imageObject.src = dataUrl
        })

        reader.readAsDataURL(image.meta)

        if (currentBbox !== null) {
            currentBbox.bbox.marked = false // 通过引用取消选中标记
            currentBbox = null // 再清空当前框引用
        }

        // 切图后框坐标读数属于上一张图，清掉避免误读
        document.getElementById("bboxInformation").innerHTML = ""
    }

    const fitZoom = (image) => {
        if (image.width > image.height) {
            scale = canvas.width / image.width
        } else {
            scale = canvas.height / image.height
        }
    }

    const formatBytes = (bytes, decimals) => {
        if (bytes === 0) {
            return "0 Bytes"
        }

        const k = 1024
        const dm = decimals || 2
        const sizes = ["Bytes", "KB", "MB"]
        const i = Math.floor(Math.log(bytes) / Math.log(k))

        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i]
    }

    const listenImageSelect = () => {
        const imageList = document.getElementById("imageList")

        imageList.addEventListener("change", () => {
            imageListIndex = imageList.selectedIndex

            setCurrentImage(images[imageList.options[imageListIndex].value])
        })
    }

    // 解析类名文本并填充类列表，手动上传与预置类文件共用
    const applyClassNamesText = (text) => {
        const rows = text.split(/[\r\n]+/)

        if (rows.length > 0) {
            const classList = document.getElementById("classList")

            for (let i = 0; i < rows.length; i++) {
                rows[i] = rows[i].trim()

                if (rows[i] !== "") {
                    classes[rows[i]] = i

                    const option = document.createElement("option")

                    option.value = i
                    option.innerHTML = rows[i]

                    if (i === 0) {
                        option.selected = true
                        currentClass = rows[i]
                    }

                    classList.appendChild(option)
                }
            }

            setCurrentClass()
            remapBboxClasses(previousClasses)
            previousClasses = {}

            if (Object.keys(images).length > 0) {
                document.getElementById("bboxes").disabled = false
                document.getElementById("restoreBboxes").disabled = false
            }
        }
    }

    // 重载类名文件时按类别序号迁移已有框，让画布标签跟着新类名走
    const remapBboxClasses = (oldClasses) => {
        if (Object.keys(oldClasses).length === 0) {
            return
        }

        const newClassNames = []

        for (let className in classes) {
            newClassNames[classes[className]] = className
        }

        for (let imageName in bboxes) {
            const remapped = {}

            for (let className in bboxes[imageName]) {
                const oldIndex = oldClasses[className]
                const newClassName = oldIndex !== undefined && newClassNames[oldIndex] !== undefined
                    ? newClassNames[oldIndex]
                    : className

                for (let bbox of bboxes[imageName][className]) {
                    bbox.class = newClassName

                    if (typeof remapped[newClassName] === "undefined") {
                        remapped[newClassName] = []
                    }

                    remapped[newClassName].push(bbox)
                }
            }

            bboxes[imageName] = remapped
        }
    }

    const listenClassLoad = () => {
        const classesElement = document.getElementById("classes")

        classesElement.addEventListener("click", () => {
            classesElement.value = null
        })

        classesElement.addEventListener("change", (event) => {
            const files = event.target.files

            if (files.length > 0) {
                document.getElementById("classesFileName").textContent = files[0].name
                resetClassList()

                const nameParts = files[0].name.split(".")

                if (nameParts[nameParts.length - 1] === "txt") {
                    const reader = new FileReader()

                    reader.addEventListener("load", () => {
                        applyClassNamesText(reader.result)
                    })

                    reader.readAsText(files[0])
                }
            }
        })
    }

    const resetClassList = () => {
        previousClasses = classes
        document.getElementById("classList").innerHTML = ""

        classes = {}
        currentClass = null
        undoStack = []
        redoStack = []
    }

    // 后端预置类名文件时自动加载，失败则保持手动上传
    const loadDefaultClasses = () => {
        if (Object.keys(classes).length > 0) {
            return Promise.resolve()
        }

        return fetch("/api/classes")
            .then((response) => {
                if (response.ok === false) {
                    return null
                }

                return response.text()
            })
            .then((text) => {
                if (text === null || Object.keys(classes).length > 0) {
                    return
                }

                resetClassList()
                applyClassNamesText(text)
                updateAutoLabelButtonState()
            })
            .catch(() => {
                // 没有预置类名文件时保持手动上传
            })
    }

    const setCurrentClass = () => {
        const classList = document.getElementById("classList")

        // 类名文件为空或全是空行时没有可选项
        if (classList.selectedIndex < 0) {
            currentClass = null

            return
        }

        currentClass = classList.options[classList.selectedIndex].text

        if (currentBbox !== null) {
            currentBbox.bbox.marked = false // 通过引用取消选中标记
            currentBbox = null // 再清空当前框引用
        }
    }

    const listenClassSelect = () => {
        const classList = document.getElementById("classList")

        classList.addEventListener("change", () => {
            classListIndex = classList.selectedIndex

            setCurrentClass()
        })
    }

    const listenBboxLoad = () => {
        const bboxesElement = document.getElementById("bboxes")

        bboxesElement.addEventListener("click", () => {
            bboxesElement.value = null
        })

        bboxesElement.addEventListener("change", (event) => {
            const files = event.target.files

            if (files.length > 0) {
                resetBboxes()

                for (let i = 0; i < files.length; i++) {
                    const reader = new FileReader()

                    const extension = files[i].name.split(".").pop()

                    reader.addEventListener("load", () => {
                        if (extension === "txt" || extension === "xml" || extension === "json") {
                            storeBbox(files[i].name, reader.result)
                        } else {
                            const zip = new JSZip()

                            zip.loadAsync(reader.result)
                                .then((result) => {
                                    for (let filename in result.files) {
                                        result.file(filename).async("string")
                                            .then((text) => {
                                                storeBbox(filename, text)
                                            })
                                    }
                                })
                        }
                    })

                    if (extension === "txt" || extension === "xml" || extension === "json") {
                        reader.readAsText(files[i])
                    } else {
                        reader.readAsArrayBuffer(event.target.files[i])
                    }
                }
            }
        })
    }

    const resetBboxes = () => {
        bboxes = {}
    }

    // 切换标注模式时丢弃另一模式在内存里的标注，撤销栈一并清空
    const discardModeBboxes = (isVideoFrame) => {
        let hasDiscarded = false

        for (let imageName in bboxes) {
            if ((imageName.indexOf("#") !== -1) === isVideoFrame) {
                delete bboxes[imageName]
                hasDiscarded = true
            }
        }

        if (hasDiscarded === false) {
            return
        }

        undoStack = []
        redoStack = []
        currentBbox = null
        document.body.style.cursor = "default"

        // 图片标注的自动存档同步删掉，避免「恢复」把已丢弃的标注找回来
        if (isVideoFrame === false) {
            try {
                localStorage.removeItem("bboxes")
            } catch (error) {
                // 隐私模式下 localStorage 不可用时忽略
            }
        }
    }

    const storeBbox = (filename, text) => {
        let image = null
        let bbox = null

        const extension = filename.split(".").pop()

        if (extension === "txt" || extension === "xml") {
            for (let i = 0; i < extensions.length; i++) {
                const imageName = filename.replace(`.${extension}`, `.${extensions[i]}`)

                if (typeof images[imageName] !== "undefined") {
                    image = images[imageName]

                    if (typeof bboxes[imageName] === "undefined") {
                        bboxes[imageName] = {}
                    }

                    bbox = bboxes[imageName]

                    if (extension === "txt") {
                        const rows = text.split(/[\r\n]+/)

                        for (let i = 0; i < rows.length; i++) {
                            const cols = rows[i].split(" ")

                            cols[0] = parseInt(cols[0])

                            for (let className in classes) {
                                if (classes[className] === cols[0]) {
                                    if (typeof bbox[className] === "undefined") {
                                        bbox[className] = []
                                    }

                                    // 由 yolo 归一化格式反算像素位置与尺寸
                                    const width = cols[3] * image.width
                                    const x = cols[1] * image.width - width * 0.5
                                    const height = cols[4] * image.height
                                    const y = cols[2] * image.height - height * 0.5

                                    bbox[className].push({
                                        x: Math.floor(x),
                                        y: Math.floor(y),
                                        width: Math.floor(width),
                                        height: Math.floor(height),
                                        marked: false,
                                        class: className
                                    })

                                    break
                                }
                            }
                        }
                    } else if (extension === "xml") {
                        const parser = new DOMParser()
                        const xmlDoc = parser.parseFromString(text, "text/xml")

                        const objects = xmlDoc.getElementsByTagName("object")

                        for (let i = 0; i < objects.length; i++) {
                            const objectName = objects[i].getElementsByTagName("name")[0].childNodes[0].nodeValue

                            for (let className in classes) {
                                if (className === objectName) {
                                    if (typeof bbox[className] === "undefined") {
                                        bbox[className] = []
                                    }

                                    const bndBox = objects[i].getElementsByTagName("bndbox")[0]

                                    const bndBoxX = bndBox.getElementsByTagName("xmin")[0].childNodes[0].nodeValue
                                    const bndBoxY = bndBox.getElementsByTagName("ymin")[0].childNodes[0].nodeValue
                                    const bndBoxMaxX = bndBox.getElementsByTagName("xmax")[0].childNodes[0].nodeValue
                                    const bndBoxMaxY = bndBox.getElementsByTagName("ymax")[0].childNodes[0].nodeValue

                                    bbox[className].push({
                                        x: parseInt(bndBoxX),
                                        y: parseInt(bndBoxY),
                                        width: parseInt(bndBoxMaxX) - parseInt(bndBoxX),
                                        height: parseInt(bndBoxMaxY) - parseInt(bndBoxY),
                                        marked: false,
                                        class: className
                                    })

                                    break
                                }
                            }
                        }
                    }
                }
            }
        } else {
            const json = JSON.parse(text)

            for (let i = 0; i < json.annotations.length; i++) {
                // 每条标注单独定位图片，上一条命中的 bbox 不能带到这一条
                image = null
                bbox = null
                let imageName = null
                let categoryName = null

                for (let j = 0; j < json.images.length; j++) {
                    if (json.annotations[i].image_id === json.images[j].id) {
                        imageName = json.images[j].file_name

                        if (typeof images[imageName] !== "undefined") {
                            image = images[imageName]

                            if (typeof bboxes[imageName] === "undefined") {
                                bboxes[imageName] = {}
                            }

                            bbox = bboxes[imageName]

                            break
                        }
                    }
                }

                for (let j = 0; j < json.categories.length; j++) {
                    if (json.annotations[i].category_id === json.categories[j].id) {
                        categoryName = json.categories[j].name

                        break
                    }
                }

                // COCO 里引用了未加载的图片时跳过该条标注
                if (bbox === null) {
                    continue
                }

                for (let className in classes) {
                    if (className === categoryName) {
                        if (typeof bbox[className] === "undefined") {
                            bbox[className] = []
                        }

                        const bboxX = json.annotations[i].bbox[0]
                        const bboxY = json.annotations[i].bbox[1]
                        const bboxWidth = json.annotations[i].bbox[2]
                        const bboxHeight = json.annotations[i].bbox[3]

                        bbox[className].push({
                            x: bboxX,
                            y: bboxY,
                            width: bboxWidth,
                            height: bboxHeight,
                            marked: false,
                            class: className
                        })

                        break
                    }
                }
            }
        }
    }

    // 将框裁剪到图像范围内，裁剪后宽或高非正则返回 null
    const clampBbox = (bbox, imageWidth, imageHeight) => {
        const x = Math.max(0, Math.min(bbox.x, imageWidth))
        const y = Math.max(0, Math.min(bbox.y, imageHeight))
        const endX = Math.max(0, Math.min(bbox.x + bbox.width, imageWidth))
        const endY = Math.max(0, Math.min(bbox.y + bbox.height, imageHeight))

        if (endX <= x || endY <= y) {
            return null
        }

        return { x: x, y: y, width: endX - x, height: endY - y }
    }

    const listenBboxSave = () => {
        document.getElementById("saveBboxes").addEventListener("click", () => {
            if (currentVideo !== null) {
                exportVideoLabels()

                return
            }

            const zip = new JSZip()

            for (let imageName in bboxes) {
                const image = images[imageName]

                if (typeof image === "undefined") {
                    continue
                }

                const name = imageName.split(".")

                name[name.length - 1] = "txt"

                const result = []

                for (let className in bboxes[imageName]) {
                    for (let i = 0; i < bboxes[imageName][className].length; i++) {
                        const bbox = clampBbox(bboxes[imageName][className][i], image.width, image.height)

                        if (bbox === null) {
                            continue
                        }

                        // 换算为 yolo 归一化格式
                        const x = (bbox.x + bbox.width / 2) / image.width
                        const y = (bbox.y + bbox.height / 2) / image.height
                        const width = bbox.width / image.width
                        const height = bbox.height / image.height

                        result.push(`${classes[className]} ${x} ${y} ${width} ${height}`)
                    }
                }

                zip.file(name.join("."), result.join("\n"))
            }

            zip.generateAsync({ type: "blob" })
                .then((blob) => {
                    saveAs(blob, "bboxes_yolo.zip")
                })
        })
    }

    const listenBboxVocSave = () => {
        document.getElementById("saveVocBboxes").addEventListener("click", () => {
            const folderPath = document.getElementById("vocFolder").value

            const zip = new JSZip()

            for (let imageName in bboxes) {
                const image = images[imageName]

                if (typeof image === "undefined") {
                    continue
                }

                const name = imageName.split(".")

                name[name.length - 1] = "xml"

                const result = [
                    "<?xml version=\"1.0\"?>",
                    "<annotation>",
                    `<folder>${folderPath}</folder>`,
                    `<filename>${imageName}</filename>`,
                    "<path/>",
                    "<source>",
                    "<database>Unknown</database>",
                    "</source>",
                    "<size>",
                    `<width>${image.width}</width>`,
                    `<height>${image.height}</height>`,
                    "<depth>3</depth>",
                    "</size>",
                    "<segmented>0</segmented>"
                ]

                for (let className in bboxes[imageName]) {
                    for (let i = 0; i < bboxes[imageName][className].length; i++) {
                        const bbox = clampBbox(bboxes[imageName][className][i], image.width, image.height)

                        if (bbox === null) {
                            continue
                        }

                        result.push("<object>")
                        result.push(`<name>${className}</name>`)
                        result.push("<pose>Unspecified</pose>")
                        result.push("<truncated>0</truncated>")
                        result.push("<occluded>0</occluded>")
                        result.push("<difficult>0</difficult>")

                        result.push("<bndbox>")
                        result.push(`<xmin>${bbox.x}</xmin>`)
                        result.push(`<ymin>${bbox.y}</ymin>`)
                        result.push(`<xmax>${bbox.x + bbox.width}</xmax>`)
                        result.push(`<ymax>${bbox.y + bbox.height}</ymax>`)
                        result.push("</bndbox>")

                        result.push("</object>")
                    }
                }

                result.push("</annotation>")

                if (result.length > 15) {
                    zip.file(name.join("."), result.join("\n"))
                }
            }

            zip.generateAsync({ type: "blob" })
                .then((blob) => {
                    saveAs(blob, "bboxes_voc.zip")
                })
        })
    }

    const listenBboxCocoSave = () => {
        document.getElementById("saveCocoBboxes").addEventListener("click", () => {
            const zip = new JSZip()

            const result = {
                images: [],
                type: "instances",
                annotations: [],
                categories: []
            }

            for (let className in classes) {
                result.categories.push({
                    supercategory: "none",
                    id: classes[className] + 1,
                    name: className
                })
            }

            for (let imageName in images) {
                result.images.push({
                    id: images[imageName].index + 1,
                    file_name: imageName, //eslint-disable-line camelcase
                    width: images[imageName].width,
                    height: images[imageName].height
                })
            }

            let id = 0

            for (let imageName in bboxes) {
                const image = images[imageName]

                if (typeof image === "undefined") {
                    continue
                }

                for (let className in bboxes[imageName]) {
                    for (let i = 0; i < bboxes[imageName][className].length; i++) {
                        const bbox = clampBbox(bboxes[imageName][className][i], image.width, image.height)

                        if (bbox === null) {
                            continue
                        }

                        const segmentation = [
                            bbox.x, bbox.y,
                            bbox.x, bbox.y + bbox.height,
                            bbox.x + bbox.width, bbox.y + bbox.height,
                            bbox.x + bbox.width, bbox.y
                        ]

                        result.annotations.push({
                            segmentation: segmentation,
                            area: bbox.width * bbox.height,
                            iscrowd: 0,
                            ignore: 0,
                            image_id: image.index + 1, //eslint-disable-line camelcase
                            bbox: [bbox.x, bbox.y, bbox.width, bbox.height],
                            category_id: classes[className] + 1, //eslint-disable-line camelcase
                            id: ++id
                        })
                    }
                }

                zip.file("coco.json", JSON.stringify(result))
            }

            zip.generateAsync({ type: "blob" })
                .then((blob) => {
                    saveAs(blob, "bboxes_coco.zip")
                })
        })
    }

    // 恢复自动存档前要求确认并压撤销快照，误点或恢复错了还能 Ctrl+Z 找回
    const listenBboxRestore = () => {
        document.getElementById("restoreBboxes").addEventListener("click", () => {
            const item = localStorage.getItem("bboxes")

            if (item === null) {
                showToast("没有可恢复的自动存档")

                return
            }

            let savedBboxes = null

            try {
                savedBboxes = JSON.parse(item)
            } catch (error) {
                showToast("自动存档已损坏，无法恢复", "error")

                return
            }

            if (JSON.stringify(savedBboxes) === JSON.stringify(bboxes)) {
                showToast("当前标注与自动存档一致，无需恢复")

                return
            }

            confirmDialog(`恢复存档会覆盖当前所有标注（存档含 ${Object.keys(savedBboxes).length} 张图），确定继续吗？`, {
                title: "恢复存档"
            }).then((isConfirmed) => {
                if (isConfirmed === false) {
                    return
                }

                pushBboxSnapshot()
                bboxes = savedBboxes
                showToast("已从自动存档恢复标注")
            })
        })
    }

    // 将当前标注快照压入撤销栈，与栈顶相同则跳过
    const pushBboxSnapshot = () => {
        const snapshot = JSON.stringify(bboxes)

        if (undoStack.length > 0 && undoStack[undoStack.length - 1] === snapshot) {
            return
        }

        undoStack.push(snapshot)

        if (undoStack.length > undoLimit) {
            undoStack.shift()
        }

        redoStack = []
    }

    // 撤销上一步标注改动，跳过与当前状态相同的快照
    const undoBboxes = () => {
        const current = JSON.stringify(bboxes)

        while (undoStack.length > 0) {
            const snapshot = undoStack.pop()

            if (snapshot !== current) {
                bboxes = JSON.parse(snapshot)
                redoStack.push(current)

                if (redoStack.length > undoLimit) {
                    redoStack.shift()
                }

                currentBbox = null
                document.body.style.cursor = "default"

                return
            }
        }
    }

    // 重做被撤销的标注改动
    const redoBboxes = () => {
        if (redoStack.length === 0) {
            return
        }

        undoStack.push(JSON.stringify(bboxes))

        if (undoStack.length > undoLimit) {
            undoStack.shift()
        }

        bboxes = JSON.parse(redoStack.pop())
        currentBbox = null
        document.body.style.cursor = "default"
    }

    // 将选中框的类别按 direction 循环切换，同步类列表高亮与当前画框类别
    const changeSelectedBboxClass = (direction) => {
        const classList = document.getElementById("classList")

        if (currentBbox === null || classList.length < 2) {
            return
        }

        const options = Array.from(classList.options)
        const oldClassName = currentBbox.bbox.class
        const oldIndex = options.findIndex(option => option.text === oldClassName)
        const newIndex = (oldIndex + direction + classList.length) % classList.length
        const newClassName = options[newIndex].text

        if (newClassName === oldClassName) {
            return
        }

        pushBboxSnapshot()

        const bbox = currentBbox.bbox

        bboxes[currentImage.name][oldClassName].splice(currentBbox.index, 1)

        if (typeof bboxes[currentImage.name][newClassName] === "undefined") {
            bboxes[currentImage.name][newClassName] = []
        }

        bboxes[currentImage.name][newClassName].push(bbox)

        bbox.class = newClassName
        currentBbox.index = bboxes[currentImage.name][newClassName].length - 1

        options[oldIndex].selected = false
        options[newIndex].selected = true
        classList.selectedIndex = newIndex
        classListIndex = newIndex
        currentClass = newClassName
    }

    const listenKeyboard = () => {
        const imageList = document.getElementById("imageList")
        const classList = document.getElementById("classList")

        document.addEventListener("keydown", (event) => {
            const key = event.keyCode || event.charCode
            const activeElement = document.activeElement
            // 文本输入框内保留浏览器原生编辑行为（方向键移动光标、Delete 删字等）
            const isTextTyping = activeElement !== null
                && (activeElement.tagName === "INPUT"
                    || activeElement.tagName === "TEXTAREA"
                    || activeElement.isContentEditable === true)
            const isSelectFocused = activeElement !== null && activeElement.tagName === "SELECT"

            if ((key === 37 || key === 39) && currentVideo !== null) {
                if (isTextTyping === false && isSelectFocused === false) {
                    stepVideoFrame(key === 37 ? -1 : 1)
                    event.preventDefault()

                    return
                }
            }

            // 正在输入文字时不接管方向键、Delete、Ctrl+Z 等快捷键
            if (isTextTyping === true) {
                return
            }

            if (key === 90 && (event.ctrlKey === true || event.metaKey === true)) {
                const active = document.activeElement
                const isTyping = active !== null && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")

                if (isTyping === false) {
                    if (event.shiftKey === true) {
                        redoBboxes()
                    } else {
                        undoBboxes()
                    }

                    event.preventDefault()
                }
            }

            if (key === 46 || (key === 8 && event.metaKey === true)) {
                if (currentBbox !== null) {
                    pushBboxSnapshot()

                    bboxes[currentImage.name][currentBbox.bbox.class].splice(currentBbox.index, 1)
                    currentBbox = null

                    document.body.style.cursor = "default"
                }

                event.preventDefault()
            }

            if (key === 37) {
                if (imageList.length > 1) {
                    imageList.options[imageListIndex].selected = false

                    if (imageListIndex === 0) {
                        imageListIndex = imageList.length - 1
                    } else {
                        imageListIndex--
                    }

                    imageList.options[imageListIndex].selected = true
                    imageList.selectedIndex = imageListIndex

                    setCurrentImage(images[imageList.options[imageListIndex].value])

                    document.body.style.cursor = "default"
                }

                event.preventDefault()
            }

            if (key === 39) {
                if (imageList.length > 1) {
                    imageList.options[imageListIndex].selected = false

                    if (imageListIndex === imageList.length - 1) {
                        imageListIndex = 0
                    } else {
                        imageListIndex++
                    }

                    imageList.options[imageListIndex].selected = true
                    imageList.selectedIndex = imageListIndex

                    setCurrentImage(images[imageList.options[imageListIndex].value])

                    document.body.style.cursor = "default"
                }

                event.preventDefault()
            }

            if (key === 38) {
                if (currentBbox !== null) {
                    changeSelectedBboxClass(-1)
                } else if (classList.length > 1) {
                    classList.options[classListIndex].selected = false

                    if (classListIndex === 0) {
                        classListIndex = classList.length - 1
                    } else {
                        classListIndex--
                    }

                    classList.options[classListIndex].selected = true
                    classList.selectedIndex = classListIndex

                    setCurrentClass()
                }

                event.preventDefault()
            }

            if (key === 40) {
                if (currentBbox !== null) {
                    changeSelectedBboxClass(1)
                } else if (classList.length > 1) {
                    classList.options[classListIndex].selected = false

                    if (classListIndex === classList.length - 1) {
                        classListIndex = 0
                    } else {
                        classListIndex++
                    }

                    classList.options[classListIndex].selected = true
                    classList.selectedIndex = classListIndex

                    setCurrentClass()
                }

                event.preventDefault()
            }
        })
    }

    const resetCanvasPlacement = () => {
        scale = defaultScale
        canvasX = 0
        canvasY = 0
        screenX = 0
        screenY = 0

        mouse.x = 0
        mouse.y = 0
        mouse.realX = 0
        mouse.realY = 0
        mouse.buttonL = 0
        mouse.buttonR = 0
        mouse.startRealX = 0
        mouse.startRealY = 0
    }

    const listenImageSearch = () => {
        document.getElementById("imageSearch").addEventListener("input", (event) => {
            const value = event.target.value

            for (let imageName in images) {
                if (imageName.indexOf(value) !== -1) {
                    document.getElementById("imageList").selectedIndex = images[imageName].index
                    // 同步方向键使用的游标，否则搜索后按左右键会从旧位置继续
                    imageListIndex = images[imageName].index

                    setCurrentImage(images[imageName])

                    break
                }
            }
        })
    }

    // 刷新"当前图片索引 / 总数"显示，索引以列表位置为准（1 起算）
    const updateImageIndexInfo = () => {
        const imageList = document.getElementById("imageList")
        const imageIndex = document.getElementById("imageIndex")
        const imageTotal = document.getElementById("imageTotal")

        const count = imageList.options.length

        imageTotal.innerHTML = "/ " + count
        imageIndex.max = count
        imageIndex.value = count === 0 ? 0 : imageList.selectedIndex + 1
    }

    // 跳转到第 index 张（1 起算），越界夹到边界，非数字与空列表只回填真实值
    const jumpToImage = (index) => {
        const imageList = document.getElementById("imageList")
        const count = imageList.options.length

        if (isNaN(index) === true || count === 0) {
            updateImageIndexInfo()

            return
        }

        const target = Math.min(Math.max(index, 1), count) - 1

        if (imageList.selectedIndex !== -1) {
            imageList.options[imageList.selectedIndex].selected = false
        }

        imageList.options[target].selected = true
        imageList.selectedIndex = target
        imageListIndex = target // 同步，否则左右方向键会从跳转前的位置继续

        setCurrentImage(images[imageList.options[target].value])
    }

    // 索引框的值一提交（回车、失焦、点击微调箭头）就跳到对应图片
    const listenImageIndexChange = () => {
        document.getElementById("imageIndex").addEventListener("change", (event) => {
            jumpToImage(parseInt(event.target.value, 10))
        })
    }

    const listenImageCrop = () => {
        document.getElementById("cropImages").addEventListener("click", () => {
            if (isImageEditingBlocked() === true) {
                return
            }

            const zip = new JSZip()
            let boxCount = 0

            for (let imageName in bboxes) {
                if (typeof images[imageName] === "undefined") {
                    continue
                }

                for (let className in bboxes[imageName]) {
                    boxCount += bboxes[imageName][className].length
                }
            }

            if (boxCount === 0) {
                showToast("当前没有可裁剪的标注框")

                return
            }

            let remaining = boxCount

            // 图片解码或编码失败也要递减，否则光标不恢复、zip 永远不会生成
            const finishOne = () => {
                if (--remaining !== 0) {
                    return
                }

                document.body.style.cursor = "default"

                zip.generateAsync({ type: "blob" })
                    .then((blob) => {
                        saveAs(blob, "crops.zip")
                    })
            }

            document.body.style.cursor = "wait"

            for (let imageName in bboxes) {
                const image = images[imageName]

                if (typeof image === "undefined") {
                    continue
                }

                for (let className in bboxes[imageName]) {
                    for (let i = 0; i < bboxes[imageName][className].length; i++) {
                        const bbox = bboxes[imageName][className][i]

                        const reader = new FileReader()

                        reader.addEventListener("error", finishOne)

                        reader.addEventListener("load", () => {
                            const dataUrl = reader.result
                            const imageObject = new Image()

                            imageObject.addEventListener("error", finishOne)

                            imageObject.addEventListener("load", () => {
                                const temporaryCanvas = document.createElement("canvas")

                                temporaryCanvas.style.display = "none"
                                temporaryCanvas.width = bbox.width
                                temporaryCanvas.height = bbox.height

                                temporaryCanvas.getContext("2d").drawImage(
                                    imageObject,
                                    bbox.x,
                                    bbox.y,
                                    bbox.width,
                                    bbox.height,
                                    0,
                                    0,
                                    bbox.width,
                                    bbox.height
                                )

                                temporaryCanvas.toBlob((blob) => {
                                    if (blob === null) {
                                        finishOne()

                                        return
                                    }

                                    const imageNameParts = imageName.split(".")

                                    imageNameParts[imageNameParts.length - 2] += `-${className}-${i}`

                                    zip.file(imageNameParts.join("."), blob)
                                    finishOne()
                                }, image.meta.type)
                            })

                            imageObject.src = dataUrl
                        })

                        reader.readAsDataURL(image.meta)
                    }
                }
            }
        })
    }

    // 类名归一化：小写、空白转下划线
    const normalizeClassName = (className) => {
        return className.trim().toLowerCase().replace(/\s+/g, "_")
    }

    // 归一化类名 → classes.txt 原文，bboxes 的键必须用原文
    const buildClassTextByKey = () => {
        const classTextByKey = {}

        for (let className in classes) {
            classTextByKey[normalizeClassName(className)] = className
        }

        return classTextByKey
    }

    let isWarmingUp = false
    let warmUpRequestId = 0
    let isAutoLabelBatchRunning = false
    let stopAutoLabelBatch = false
    let isVlmBatchRunning = false
    let stopVlmBatch = false
    // 按 baseUrl|modelName 缓存模型能力，用于阻止纯文本模型直接标图
    let vlmModelCapabilities = {}
    // 用户上传的标注提示词，随请求发送，后端追加在系统提示词之后
    let extraVlmPrompt = ""
    // 任一单图/单帧标注请求进行中，避免并发改动同一批标注
    let isSingleLabelRunning = false

    let currentVideo = null
    let currentFrameIndex = 0
    let currentFrameBlob = null
    let currentFrameUrl = null
    let frameRequestId = 0
    let isVideoPlaying = false
    let videoPlayTimer = null
    let isVideoBatchRunning = false
    let stopVideoBatch = false
    let videoBatchButton = null

    const updateAutoLabelButtonState = () => {
        const weightsSelect = document.getElementById("weightsSelect")
        const autoLabelButton = document.getElementById("autoLabelButton")
        const autoLabelAllButton = document.getElementById("autoLabelAllButton")

        const hasWeight = weightsSelect.value !== ""
        const hasClasses = Object.keys(classes).length > 0
        const isReady = hasWeight && hasClasses && isWarmingUp === false
            && isVlmBatchRunning === false && isSingleLabelRunning === false

        // 批量运行中当前图按钮禁用，全部图片按钮保持可点（用于停止）
        autoLabelButton.disabled = isReady === false || isAutoLabelBatchRunning === true
        autoLabelAllButton.disabled = isReady === false && isAutoLabelBatchRunning === false
        updateVideoAutoLabelButtons()
    }

    // 预热权重：首次加载模型并跑一次空图推理，预热期间禁用自动标注
    const warmUpWeight = (weightsFileName) => {
        const requestId = ++warmUpRequestId
        const formData = new FormData()

        formData.append("weights_file_name", weightsFileName)

        isWarmingUp = true
        updateAutoLabelButtonState()

        return fetch("/api/warmup", { method: "POST", body: formData })
            .then((response) => {
                return response.json().then((result) => {
                    return { isOk: response.ok, result: result }
                })
            })
            .then((payload) => {
                if (requestId !== warmUpRequestId) {
                    return
                }

                if (payload.isOk === false) {
                    throw new Error(payload.result.detail || "预热失败")
                }

                // 实际参与推理的文件可能和下拉值不同（例如选中 .onnx 回退）
                const loadedFileName = payload.result.loaded_file_name || weightsFileName

                if (payload.result.is_warm === true) {
                    showToast(`权重已就绪：${loadedFileName}`)
                } else {
                    showToast(`预热完成，耗时 ${payload.result.warm_up_seconds} 秒：${loadedFileName}`)
                }
            })
            .catch((error) => {
                if (requestId !== warmUpRequestId) {
                    return
                }

                showToast(`预热失败：${error.message}`, "error")
            })
            .finally(() => {
                // 连续切换权重时只认最后一次预热的结果
                if (requestId !== warmUpRequestId) {
                    return
                }

                isWarmingUp = false
                updateAutoLabelButtonState()
            })
    }

    // 文件名标签跟随下拉框，切换权重时同步显示当前文件
    const syncWeightsFileName = () => {
        const selectedName = document.getElementById("weightsSelect").value
        const weightsFileName = document.getElementById("weightsFileName")

        weightsFileName.textContent = selectedName !== "" ? selectedName : "未选择权重"
    }

    const fillWeightOptions = (weightFiles, selectedName) => {
        const weightsSelect = document.getElementById("weightsSelect")

        weightsSelect.innerHTML = ""

        let isSelected = false

        for (let weightFile of weightFiles) {
            const option = document.createElement("option")

            option.value = weightFile.file_name
            option.text = weightFile.file_name
            option.selected = weightFile.file_name === selectedName

            if (option.selected === true) {
                isSelected = true
            }

            weightsSelect.appendChild(option)
        }

        if (isSelected === false) {
            const placeholderOption = document.createElement("option")

            placeholderOption.value = ""
            placeholderOption.text = weightFiles.length === 0 ? "（无权重，请先上传）" : "（未选择）"
            weightsSelect.insertBefore(placeholderOption, weightsSelect.firstChild)
            weightsSelect.value = ""
        }

        syncWeightsFileName()
    }

    const refreshWeightOptions = (selectedName) => {
        return fetch("/api/weights")
            .then((response) => {
                if (response.ok === false) {
                    throw new Error("权重列表请求失败")
                }

                return response.json()
            })
            .then((result) => {
                fillWeightOptions(result.weights, selectedName)
                updateAutoLabelButtonState()
            })
            .catch((error) => {
                showToast(`权重列表获取失败：${error.message}`, "error")
            })
    }

    const uploadWeightsFile = (file) => {
        const formData = new FormData()

        formData.append("file", file)

        fetch("/api/weights", { method: "POST", body: formData })
            .then((response) => {
                return response.json().then((result) => {
                    return { isOk: response.ok, result: result }
                })
            })
            .then((payload) => {
                if (payload.isOk === false) {
                    throw new Error(payload.result.detail || "上传失败")
                }

                return refreshWeightOptions(payload.result.file_name)
                    .then(() => warmUpWeight(payload.result.file_name))
            })
            .catch((error) => {
                showToast(`权重上传失败：${error.message}`, "error")
            })
    }

    const countPredictedBboxes = (imageName) => {
        let count = 0
        const imageBboxes = bboxes[imageName]

        if (typeof imageBboxes === "undefined") {
            return 0
        }

        for (let className of Object.keys(imageBboxes)) {
            count += imageBboxes[className].filter((bbox) => bbox.isPredicted === true).length
        }

        return count
    }

    const buildPredictedBboxKey = (className, bbox) => {
        return `${className}#${bbox.x}#${bbox.y}#${bbox.width}#${bbox.height}`
    }

    // 按当前 classes 过滤预测框，类别不在 classes 中的计入 skippedCounts
    const buildMatchedPredictedBboxes = (predictedBboxes) => {
        const classTextByKey = buildClassTextByKey()
        const matchedBboxes = []
        const skippedCounts = {}

        for (let predictedBbox of predictedBboxes) {
            const classText = classTextByKey[normalizeClassName(predictedBbox.class_name)]

            if (typeof classText === "undefined") {
                skippedCounts[predictedBbox.class_name] = (skippedCounts[predictedBbox.class_name] || 0) + 1
            } else {
                matchedBboxes.push({
                    x: predictedBbox.x,
                    y: predictedBbox.y,
                    width: predictedBbox.width,
                    height: predictedBbox.height,
                    marked: false,
                    class: classText,
                    isPredicted: true
                })
            }
        }

        return { matchedBboxes, skippedCounts }
    }

    // 本次预测与图上现有自动框的类别、坐标完全一致时视为无变化
    const hasSamePredictedBboxes = (imageName, matchedBboxes) => {
        const existingKeys = []
        const imageBboxes = bboxes[imageName]

        if (typeof imageBboxes !== "undefined") {
            for (let className of Object.keys(imageBboxes)) {
                for (let bbox of imageBboxes[className]) {
                    if (bbox.isPredicted === true) {
                        existingKeys.push(buildPredictedBboxKey(className, bbox))
                    }
                }
            }
        }

        if (existingKeys.length !== matchedBboxes.length) {
            return false
        }

        const matchedKeys = matchedBboxes.map((bbox) => buildPredictedBboxKey(bbox.class, bbox))

        existingKeys.sort()
        matchedKeys.sort()

        return existingKeys.every((key, index) => key === matchedKeys[index])
    }

    // 预测结果是否会真正改变标注，无变化的批次不压撤销快照
    const willPredictedBboxesChange = (imageName, predictedBboxes) => {
        const { matchedBboxes } = buildMatchedPredictedBboxes(predictedBboxes)

        if (countPredictedBboxes(imageName) === 0 && matchedBboxes.length === 0) {
            return false
        }

        return hasSamePredictedBboxes(imageName, matchedBboxes) === false
    }

    // 用本次预测替换指定图上一次自动标注生成的框，手动框保留；批量时由调用方统一压快照
    const replacePredictedBboxes = (imageName, predictedBboxes, pushSnapshot = true) => {
        const { matchedBboxes, skippedCounts } = buildMatchedPredictedBboxes(predictedBboxes)
        const imageBboxes = bboxes[imageName]
        let removedCount = 0

        if (typeof imageBboxes !== "undefined") {
            for (let className of Object.keys(imageBboxes)) {
                removedCount += imageBboxes[className].filter((bbox) => bbox.isPredicted === true).length
            }
        }

        if (removedCount === 0 && matchedBboxes.length === 0) {
            return { addedCount: 0, removedCount: 0, unchanged: false, skippedCounts: skippedCounts }
        }

        if (hasSamePredictedBboxes(imageName, matchedBboxes) === true) {
            return { addedCount: 0, removedCount: 0, unchanged: true, skippedCounts: skippedCounts }
        }

        if (pushSnapshot === true) {
            pushBboxSnapshot()
        }

        if (typeof bboxes[imageName] === "undefined") {
            bboxes[imageName] = {}
        }

        for (let className of Object.keys(bboxes[imageName])) {
            bboxes[imageName][className] = bboxes[imageName][className]
                .filter((bbox) => bbox.isPredicted !== true)

            if (bboxes[imageName][className].length === 0) {
                delete bboxes[imageName][className]
            }
        }

        for (let matchedBbox of matchedBboxes) {
            if (typeof bboxes[imageName][matchedBbox.class] === "undefined") {
                bboxes[imageName][matchedBbox.class] = []
            }

            bboxes[imageName][matchedBbox.class].push(matchedBbox)
        }

        if (Object.keys(bboxes[imageName]).length === 0) {
            delete bboxes[imageName]
        }

        // 旧框被移除后原选中项可能已失效，只有改动当前图时才需要清掉选中状态
        if (currentImage !== null && currentImage.name === imageName) {
            currentBbox = null
            document.body.style.cursor = "default"
        }

        return {
            addedCount: matchedBboxes.length,
            removedCount: removedCount,
            unchanged: false,
            skippedCounts: skippedCounts
        }
    }

    const readAutoLabelParameters = () => {
        let confidenceThreshold = parseFloat(document.getElementById("confidenceThreshold").value)

        if (isNaN(confidenceThreshold) === true) {
            confidenceThreshold = 0.50
        }

        confidenceThreshold = Math.min(Math.max(confidenceThreshold, 0.01), 1)

        let imageSize = parseInt(document.getElementById("imageSize").value, 10)

        if (isNaN(imageSize) === true) {
            imageSize = 640
        }

        imageSize = Math.min(Math.max(imageSize, 32), 4096)

        let iouThreshold = parseFloat(document.getElementById("iouThreshold").value)

        if (isNaN(iouThreshold) === true) {
            iouThreshold = 0.70
        }

        iouThreshold = Math.min(Math.max(iouThreshold, 0.01), 1)

        return {
            confidenceThreshold: confidenceThreshold,
            iouThreshold: iouThreshold,
            imageSize: imageSize,
        }
    }

    const predictImageBoxes = (imageName, weightsFileName, confidenceThreshold, imageSize, iouThreshold) => {
        const formData = new FormData()

        formData.append("file", images[imageName].meta)
        formData.append("weights_file_name", weightsFileName)
        formData.append("confidence_threshold", confidenceThreshold)
        formData.append("image_size", imageSize)
        formData.append("iou_threshold", iouThreshold)

        return fetch("/api/predict", { method: "POST", body: formData })
            .then((response) => {
                return response.json().then((result) => {
                    return { isOk: response.ok, result: result }
                })
            })
            .then((payload) => {
                if (payload.isOk === false) {
                    throw new Error(payload.result.detail || "预测失败")
                }

                return payload.result.boxes
            })
    }

    const autoLabelCurrentImage = () => {
        if (isSingleLabelRunning === true) {
            return
        }

        if (currentImage === null) {
            showToast("请先加载并选择图片")

            return
        }

        const weightsFileName = document.getElementById("weightsSelect").value

        if (weightsFileName === "") {
            showToast("请先选择或上传权重")

            return
        }

        if (Object.keys(classes).length === 0) {
            showToast("请先加载或上传 classes.txt")

            return
        }

        const parameters = readAutoLabelParameters()
        const imageName = currentImage.name
        const videoAtStart = currentVideo

        isSingleLabelRunning = true
        updateAutoLabelButtonState()
        document.body.style.cursor = "wait"

        predictImageBoxes(imageName, weightsFileName, parameters.confidenceThreshold,
            parameters.imageSize, parameters.iouThreshold)
            .then((predictedBoxes) => {
                // 请求期间切到视频模式会丢弃图片标注，晚到的结果不再写回
                if (currentVideo !== videoAtStart) {
                    showToast("已切换模式，本次预测结果已丢弃", "warning")

                    return
                }

                const replaceResult = replacePredictedBboxes(imageName, predictedBoxes)

                if (replaceResult.unchanged === true) {
                    showToast("自动标注结果无变化")

                    return
                }

                const skippedClassNames = Object.keys(replaceResult.skippedCounts)
                const skippedText = skippedClassNames
                    .map((className) => `${className}（${replaceResult.skippedCounts[className]} 个框）`)
                    .join("、")
                const statusParts = [`新增 ${replaceResult.addedCount} 个框`]

                if (replaceResult.removedCount > 0) {
                    statusParts.push(`清除旧自动框 ${replaceResult.removedCount} 个`)
                }

                if (skippedClassNames.length > 0) {
                    statusParts.push(`跳过 ${skippedClassNames.length} 类`)
                }

                showToast(statusParts.join("，"))

                if (skippedText !== "") {
                    showToast(`权重中有类别不在 classes.txt 中，已跳过：${skippedText}`)
                }
            })
            .catch((error) => {
                showToast(`预测失败：${error.message}`, "error")
            })
            .finally(() => {
                isSingleLabelRunning = false
                document.body.style.cursor = "default"
                updateAutoLabelButtonState()
            })
    }

    // 顺序标注全部图片，结果先收集再统一应用；整批只压一次撤销快照
    const autoLabelAllImages = async () => {
        if (isAutoLabelBatchRunning === true) {
            return
        }

        const weightsFileName = document.getElementById("weightsSelect").value

        if (weightsFileName === "") {
            showToast("请先选择或上传权重")

            return
        }

        if (Object.keys(classes).length === 0) {
            showToast("请先加载或上传 classes.txt")

            return
        }

        const imageNames = Object.keys(images)
            .sort((nameA, nameB) => images[nameA].index - images[nameB].index)

        if (imageNames.length === 0) {
            showToast("请先加载图片")

            return
        }

        const parameters = readAutoLabelParameters()
        const videoAtStart = currentVideo
        const failedResults = []
        const allButton = document.getElementById("autoLabelAllButton")
        let processedCount = 0
        let hasSnapshot = false
        let addedCount = 0
        let removedCount = 0
        let isModeSwitched = false
        const skippedCounts = {}

        isAutoLabelBatchRunning = true
        stopAutoLabelBatch = false
        updateAutoLabelButtonState()
        document.body.style.cursor = "wait"

        for (let index = 0; index < imageNames.length; index++) {
            if (stopAutoLabelBatch === true || currentVideo !== videoAtStart) {
                isModeSwitched = currentVideo !== videoAtStart
                break
            }

            const imageName = imageNames[index]

            allButton.value = `停止标注（${index}/${imageNames.length}）`

            try {
                const predictedBoxes = await predictImageBoxes(
                    imageName, weightsFileName, parameters.confidenceThreshold,
                    parameters.imageSize, parameters.iouThreshold)

                // 请求期间切换到视频模式时，图片标注已被丢弃，结果不再写回
                if (currentVideo !== videoAtStart) {
                    isModeSwitched = true
                    break
                }

                const willChange = willPredictedBboxesChange(imageName, predictedBoxes)

                if (willChange === true && hasSnapshot === false) {
                    pushBboxSnapshot()
                    hasSnapshot = true
                }

                const replaceResult = replacePredictedBboxes(imageName, predictedBoxes, false)

                addedCount += replaceResult.addedCount
                removedCount += replaceResult.removedCount
                processedCount++

                for (let className of Object.keys(replaceResult.skippedCounts)) {
                    skippedCounts[className] = (skippedCounts[className] || 0)
                        + replaceResult.skippedCounts[className]
                }

                // 画布跟着切到刚标完的图，让标注结果立即可见
                jumpToImage(images[imageName].index + 1)
            } catch (error) {
                failedResults.push({ imageName: imageName, message: error.message })
            }
        }

        const skippedClassNames = Object.keys(skippedCounts)
        const skippedText = skippedClassNames
            .map((className) => `${className}（${skippedCounts[className]} 个框）`)
            .join("、")
        const statusParts = [`完成 ${processedCount}/${imageNames.length} 张`]

        if (addedCount === 0 && removedCount === 0) {
            statusParts.push("结果无变化")
        } else {
            statusParts.push(`新增 ${addedCount} 个框`)
        }

        if (isModeSwitched === true) {
            statusParts.push("已切换模式，提前结束")
        }

        if (removedCount > 0) {
            statusParts.push(`清除旧自动框 ${removedCount} 个`)
        }

        if (skippedClassNames.length > 0) {
            statusParts.push(`跳过 ${skippedClassNames.length} 类`)
        }

        if (failedResults.length > 0) {
            statusParts.push(`失败 ${failedResults.length} 张`)
        }

        showToast(statusParts.join("，"))

        if (skippedText !== "") {
            showToast(`权重中有类别不在 classes.txt 中，已跳过：${skippedText}`)
        }

        if (failedResults.length > 0) {
            const failedText = failedResults.slice(0, 5)
                .map((failedResult) => `${failedResult.imageName}：${failedResult.message}`)
                .join("\n")
            const extraText = failedResults.length > 5 ? `\n…共 ${failedResults.length} 张` : ""

            showToast(`以下图片标注失败（已跳过）：\n${failedText}${extraText}`)
        }

        isAutoLabelBatchRunning = false
        stopAutoLabelBatch = false
        allButton.value = "自动标注全部图片"
        document.body.style.cursor = "default"
        updateAutoLabelButtonState()
    }

    // ---------------- 视频标注 ----------------

    const buildFrameKey = (frameIndex) => {
        return `${currentVideo.file_name}#${String(frameIndex).padStart(6, "0")}`
    }

    const updateVideoControls = () => {
        if (currentVideo === null) {
            return
        }

        const frameIndexInput = document.getElementById("videoFrameIndex")

        frameIndexInput.max = currentVideo.frame_count
        frameIndexInput.value = currentFrameIndex + 1
        document.getElementById("videoFrameTotal").textContent = `/ ${currentVideo.frame_count}`
        document.getElementById("videoPlayToggle").value = isVideoPlaying === true ? "暂停" : "播放"
    }

    const updateVideoAutoLabelButtons = () => {
        const frameButton = document.getElementById("autoLabelFrameButton")
        const rangeButton = document.getElementById("autoLabelRangeButton")
        const allButton = document.getElementById("autoLabelVideoAllButton")
        const hasWeight = document.getElementById("weightsSelect").value !== ""
        const hasClasses = Object.keys(classes).length > 0
        const isReady = currentVideo !== null && hasWeight && hasClasses
            && isWarmingUp === false && isVlmBatchRunning === false
            && isSingleLabelRunning === false

        if (isVideoBatchRunning === true) {
            frameButton.disabled = true
            rangeButton.disabled = videoBatchButton !== rangeButton
            allButton.disabled = videoBatchButton !== allButton
            updateVlmAutoLabelButtons()

            return
        }

        frameButton.disabled = isReady === false
        rangeButton.disabled = isReady === false
        allButton.disabled = isReady === false
        updateVlmAutoLabelButtons()
    }

    const pauseVideoPlayback = () => {
        isVideoPlaying = false

        if (videoPlayTimer !== null) {
            clearTimeout(videoPlayTimer)
            videoPlayTimer = null
        }

        if (currentVideo !== null) {
            updateVideoControls()
        }
    }

    const fetchVideoFrame = (frameIndex) => {
        const query = `video_name=${encodeURIComponent(currentVideo.file_name)}&frame_index=${frameIndex}`

        return fetch(`/api/videos/frame?${query}`, { cache: "no-store" })
            .then((response) => {
                if (response.ok === false) {
                    return response.json()
                        .catch(() => ({}))
                        .then((result) => {
                            throw new Error(result.detail || "帧读取失败")
                        })
                }

                return response.blob()
            })
    }

    const showVideoFrame = (frameIndex) => {
        frameRequestId++
        const requestId = frameRequestId

        return fetchVideoFrame(frameIndex)
            .then((blob) => {
                return new Promise((resolve, reject) => {
                    const frameUrl = URL.createObjectURL(blob)
                    const imageObject = new Image()

                    imageObject.addEventListener("load", () => {
                        if (requestId !== frameRequestId) {
                            URL.revokeObjectURL(frameUrl)
                            resolve()

                            return
                        }

                        if (currentFrameUrl !== null) {
                            URL.revokeObjectURL(currentFrameUrl)
                        }

                        currentFrameUrl = frameUrl
                        currentFrameBlob = blob
                        currentFrameIndex = frameIndex
                        currentImage = {
                            name: buildFrameKey(frameIndex),
                            object: imageObject,
                            width: currentVideo.width,
                            height: currentVideo.height
                        }

                        setCurrentImageName(currentImage.name)
                        updateVlmAutoLabelButtons()

                        if (currentBbox !== null) {
                            currentBbox.bbox.marked = false
                            currentBbox = null
                        }

                        // 切帧后框坐标读数属于上一帧，清掉避免误读
                        document.getElementById("bboxInformation").innerHTML = ""
                        updateVideoControls()
                        resolve()
                    })

                    imageObject.addEventListener("error", () => {
                        URL.revokeObjectURL(frameUrl)
                        reject(new Error("帧图片解码失败"))
                    })

                    imageObject.src = frameUrl
                })
            })
    }

    const stepVideoFrame = (delta) => {
        if (currentVideo === null) {
            return
        }

        pauseVideoPlayback()

        const target = Math.min(Math.max(currentFrameIndex + delta, 0), currentVideo.frame_count - 1)

        if (target === currentFrameIndex) {
            return
        }

        showVideoFrame(target)
            .catch((error) => {
                showToast(`视频取帧失败：${error.message}`)
            })
    }

    const jumpVideoFrame = () => {
        if (currentVideo === null) {
            return
        }

        const target = parseInt(document.getElementById("videoFrameIndex").value, 10)

        if (isNaN(target) === true) {
            updateVideoControls()

            return
        }

        pauseVideoPlayback()

        const frameIndex = Math.min(Math.max(target - 1, 0), currentVideo.frame_count - 1)

        showVideoFrame(frameIndex)
            .catch((error) => {
                showToast(`视频取帧失败：${error.message}`)
            })
    }

    const scheduleNextVideoFrame = () => {
        if (isVideoPlaying === false || currentVideo === null) {
            return
        }

        const frameDelay = Math.max(Math.round(1000 / currentVideo.fps), 30)

        videoPlayTimer = setTimeout(() => {
            videoPlayTimer = null

            if (currentFrameIndex >= currentVideo.frame_count - 1) {
                pauseVideoPlayback()

                return
            }

            showVideoFrame(currentFrameIndex + 1)
                .then(scheduleNextVideoFrame)
                .catch((error) => {
                    pauseVideoPlayback()
                    showToast(`播放失败：${error.message}`)
                })
        }, frameDelay)
    }

    const toggleVideoPlayback = () => {
        if (currentVideo === null) {
            return
        }

        if (isVideoPlaying === true) {
            pauseVideoPlayback()

            return
        }

        const startPlayback = () => {
            isVideoPlaying = true
            updateVideoControls()
            scheduleNextVideoFrame()
        }

        if (currentFrameIndex >= currentVideo.frame_count - 1) {
            showVideoFrame(0)
                .then(startPlayback)
                .catch((error) => {
                    showToast(`播放失败：${error.message}`)
                })

            return
        }

        startPlayback()
    }

    const enterVideoMode = (metadata) => {
        if (isVideoBatchRunning === true) {
            showToast("正在标注视频，请先停止")

            return Promise.resolve()
        }

        // 进入视频模式后图片标注不再保留
        discardModeBboxes(false)
        // 换视频时上一个视频的帧标注也不保留，避免内存残留或同名视频撞键
        discardModeBboxes(true)

        // 图片标注已丢弃，图片列表一并清空，切回图片模式时重新选择
        images = {}
        document.getElementById("imageList").innerHTML = ""
        imageListIndex = 0
        document.getElementById("images").value = ""
        document.getElementById("imageSearch").value = ""
        setCurrentImageName(null)
        updateImageIndexInfo()

        pauseVideoPlayback()
        currentVideo = metadata
        currentFrameIndex = 0
        currentFrameBlob = null

        document.getElementById("videoControls").hidden = false
        document.getElementById("videoAutoLabelGroup").hidden = false
        document.getElementById("imageAutoLabelGroup").hidden = true
        document.getElementById("vlmVideoAutoLabelGroup").hidden = false
        document.getElementById("vlmImageAutoLabelGroup").hidden = true
        document.getElementById("saveBboxes").value = "导出视频标注"
        document.getElementById("saveVocBboxes").disabled = true
        document.getElementById("saveCocoBboxes").disabled = true
        document.getElementById("cropImages").disabled = true

        const rangeStart = document.getElementById("videoRangeStart")
        const rangeEnd = document.getElementById("videoRangeEnd")

        rangeStart.max = metadata.frame_count
        rangeEnd.max = metadata.frame_count
        rangeStart.value = 1
        rangeEnd.value = metadata.frame_count

        document.getElementById("imageInformation").innerHTML =
            `视频：${metadata.file_name}（${metadata.width}x${metadata.height}, `
            + `${metadata.frame_count} 帧, ${metadata.fps} fps）`

        // 进入视频模式时按视频尺寸适配一次画布，之后切帧保持缩放与位置
        resetCanvasPlacement()
        fitZoom({ width: metadata.width, height: metadata.height })
        updateVideoControls()
        updateVideoAutoLabelButtons()

        return showVideoFrame(0)
            .catch((error) => {
                showToast(`视频取帧失败：${error.message}`)
            })
    }

    const exitVideoMode = () => {
        if (currentVideo === null) {
            return
        }

        // 离开视频模式后视频帧标注不再保留
        discardModeBboxes(true)

        pauseVideoPlayback()
        currentVideo = null
        currentFrameIndex = 0
        currentFrameBlob = null
        frameRequestId++

        if (currentFrameUrl !== null) {
            URL.revokeObjectURL(currentFrameUrl)
            currentFrameUrl = null
        }

        document.getElementById("videoControls").hidden = true
        document.getElementById("videoAutoLabelGroup").hidden = true
        document.getElementById("imageAutoLabelGroup").hidden = false
        document.getElementById("vlmVideoAutoLabelGroup").hidden = true
        document.getElementById("vlmImageAutoLabelGroup").hidden = false
        document.getElementById("saveBboxes").value = "保存 YOLO"
        document.getElementById("saveVocBboxes").disabled = false
        document.getElementById("saveCocoBboxes").disabled = false
        document.getElementById("cropImages").disabled = false
        updateVideoAutoLabelButtons()
    }

    const predictFrameBoxes = (frameBlob, frameIndex, weightsFileName, confidenceThreshold, imageSize, iouThreshold) => {
        const formData = new FormData()

        formData.append("file", frameBlob, `frame_${frameIndex}.jpg`)
        formData.append("weights_file_name", weightsFileName)
        formData.append("confidence_threshold", confidenceThreshold)
        formData.append("image_size", imageSize)
        formData.append("iou_threshold", iouThreshold)

        return fetch("/api/predict", { method: "POST", body: formData })
            .then((response) => {
                return response.json().then((result) => {
                    return { isOk: response.ok, result: result }
                })
            })
            .then((payload) => {
                if (payload.isOk === false) {
                    throw new Error(payload.result.detail || "预测失败")
                }

                return payload.result.boxes
            })
    }

    const autoLabelVideoFrame = () => {
        if (isSingleLabelRunning === true) {
            return
        }

        if (currentVideo === null || currentFrameBlob === null) {
            showToast("请先加载视频并等待帧就绪")

            return
        }

        const weightsFileName = document.getElementById("weightsSelect").value

        if (weightsFileName === "") {
            showToast("请先选择或上传权重")

            return
        }

        if (Object.keys(classes).length === 0) {
            showToast("请先加载或上传 classes.txt")

            return
        }

        const frameBlob = currentFrameBlob
        const frameIndex = currentFrameIndex
        const frameKey = buildFrameKey(frameIndex)
        const parameters = readAutoLabelParameters()
        const videoAtStart = currentVideo

        pauseVideoPlayback()
        isSingleLabelRunning = true
        updateVideoAutoLabelButtons()
        document.body.style.cursor = "wait"

        predictFrameBoxes(frameBlob, frameIndex, weightsFileName,
            parameters.confidenceThreshold, parameters.imageSize, parameters.iouThreshold)
            .then((predictedBoxes) => {
                // 请求期间切换视频或切回图片模式后，帧键已失效，丢弃晚到的结果
                if (currentVideo !== videoAtStart) {
                    showToast("已切换模式，本次预测结果已丢弃", "warning")

                    return
                }

                const replaceResult = replacePredictedBboxes(frameKey, predictedBoxes)

                if (replaceResult.unchanged === true) {
                    showToast(`第 ${frameIndex + 1} 帧：自动标注结果无变化`)

                    return
                }

                const skippedClassNames = Object.keys(replaceResult.skippedCounts)
                const skippedText = skippedClassNames
                    .map((className) => `${className}（${replaceResult.skippedCounts[className]} 个框）`)
                    .join("、")
                const statusParts = [`第 ${frameIndex + 1} 帧：新增 ${replaceResult.addedCount} 个框`]

                if (replaceResult.removedCount > 0) {
                    statusParts.push(`清除旧自动框 ${replaceResult.removedCount} 个`)
                }

                if (skippedClassNames.length > 0) {
                    statusParts.push(`跳过 ${skippedClassNames.length} 类`)
                }

                showToast(statusParts.join("，"))

                if (skippedText !== "") {
                    showToast(`权重中有类别不在 classes.txt 中，已跳过：${skippedText}`)
                }
            })
            .catch((error) => {
                showToast(`第 ${frameIndex + 1} 帧预测失败：${error.message}`, "error")
            })
            .finally(() => {
                isSingleLabelRunning = false
                document.body.style.cursor = "default"
                updateVideoAutoLabelButtons()
            })
    }

    const predictVideoRange = (startFrame, endFrame, weightsFileName, confidenceThreshold, imageSize, iouThreshold) => {
        const formData = new FormData()

        formData.append("video_name", currentVideo.file_name)
        formData.append("start_frame", startFrame)
        formData.append("end_frame", endFrame)
        formData.append("weights_file_name", weightsFileName)
        formData.append("confidence_threshold", confidenceThreshold)
        formData.append("image_size", imageSize)
        formData.append("iou_threshold", iouThreshold)

        return fetch("/api/videos/predict_range", { method: "POST", body: formData })
            .then((response) => {
                return response.json().then((result) => {
                    return { isOk: response.ok, result: result }
                })
            })
            .then((payload) => {
                if (payload.isOk === false) {
                    throw new Error(payload.result.detail || "预测失败")
                }

                return payload.result
            })
    }

    // 顺序标注一段帧（含全部帧），整段只压一次撤销快照，可中途停止
    const autoLabelVideoRange = async (startFrame, endFrame, button) => {
        if (isVideoBatchRunning === true || currentVideo === null) {
            return
        }

        const weightsFileName = document.getElementById("weightsSelect").value

        if (weightsFileName === "") {
            showToast("请先选择或上传权重")

            return
        }

        if (Object.keys(classes).length === 0) {
            showToast("请先加载或上传 classes.txt")

            return
        }

        if (isNaN(startFrame) === true || isNaN(endFrame) === true) {
            showToast("请输入有效的起止帧")

            return
        }

        const frameCount = currentVideo.frame_count
        const start = Math.min(Math.max(startFrame, 1), frameCount)
        const end = Math.min(Math.max(endFrame, 1), frameCount)

        if (start > end) {
            showToast("起始帧不能大于结束帧")

            return
        }

        if (button.id === "autoLabelVideoAllButton"
            && (await confirmDialog(`将标注第 1-${frameCount} 帧（共 ${frameCount} 帧），可能耗时较长，是否继续？`)) === false) {
            return
        }

        const parameters = readAutoLabelParameters()
        const chunkSize = 30
        const totalFrames = end - start + 1
        let processedFrames = 0
        let addedCount = 0
        let removedCount = 0
        let hasSnapshot = false
        let isDecodeFailed = false
        const skippedCounts = {}
        const failedChunks = []

        pauseVideoPlayback()
        isVideoBatchRunning = true
        stopVideoBatch = false
        videoBatchButton = button
        document.body.style.cursor = "wait"
        button.value = `停止标注（0/${totalFrames}）`
        updateVideoAutoLabelButtons()

        for (let chunkStart = start; chunkStart <= end; chunkStart += chunkSize) {
            if (stopVideoBatch === true) {
                break
            }

            const chunkEnd = Math.min(chunkStart + chunkSize - 1, end)

            button.value = `停止标注（${processedFrames}/${totalFrames}）`

            let rangeResult = null

            try {
                rangeResult = await predictVideoRange(
                    chunkStart - 1,
                    chunkEnd - 1,
                    weightsFileName,
                    parameters.confidenceThreshold,
                    parameters.imageSize,
                    parameters.iouThreshold
                )
            } catch (error) {
                failedChunks.push({ range: `${chunkStart}-${chunkEnd}`, message: error.message })

                if (failedChunks.length >= 3) {
                    break
                }

                continue
            }

            const chunkHasChange = rangeResult.frames.some((frame) => {
                return willPredictedBboxesChange(buildFrameKey(frame.frame_index), frame.boxes)
            })

            if (chunkHasChange === true && hasSnapshot === false) {
                pushBboxSnapshot()
                hasSnapshot = true
            }

            for (let frame of rangeResult.frames) {
                const replaceResult = replacePredictedBboxes(buildFrameKey(frame.frame_index), frame.boxes, false)

                addedCount += replaceResult.addedCount
                removedCount += replaceResult.removedCount
                processedFrames++

                for (let className of Object.keys(replaceResult.skippedCounts)) {
                    skippedCounts[className] = (skippedCounts[className] || 0)
                        + replaceResult.skippedCounts[className]
                }
            }

            // 画布跟着切到本块最后一帧，让标注结果立即可见
            if (rangeResult.frames.length > 0) {
                const lastFrame = rangeResult.frames[rangeResult.frames.length - 1]

                await showVideoFrame(lastFrame.frame_index)
                    .catch(() => { })
            }

            if (rangeResult.is_complete === false) {
                failedChunks.push({ range: `${chunkStart}-${chunkEnd}`, message: "帧解码中断" })
                isDecodeFailed = true
                break
            }
        }

        const skippedClassNames = Object.keys(skippedCounts)
        const skippedText = skippedClassNames
            .map((className) => `${className}（${skippedCounts[className]} 个框）`)
            .join("、")
        const statusParts = [`完成 ${processedFrames}/${totalFrames} 帧`]

        if (addedCount === 0 && removedCount === 0) {
            statusParts.push("结果无变化")
        } else {
            statusParts.push(`新增 ${addedCount} 个框`)
        }

        if (removedCount > 0) {
            statusParts.push(`清除旧自动框 ${removedCount} 个`)
        }

        if (skippedClassNames.length > 0) {
            statusParts.push(`跳过 ${skippedClassNames.length} 类`)
        }

        if (failedChunks.length > 0) {
            statusParts.push(`失败 ${failedChunks.length} 块`)
        }

        showToast(statusParts.join("，"))

        if (skippedText !== "") {
            showToast(`权重中有类别不在 classes.txt 中，已跳过：${skippedText}`)
        }

        if (failedChunks.length > 0) {
            const failedText = failedChunks
                .map((failedChunk) => `第 ${failedChunk.range} 帧：${failedChunk.message}`)
                .join("\n")

            showToast(`以下区间标注失败${isDecodeFailed === true ? "（视频解码中断）" : ""}：\n${failedText}`)
        }

        isVideoBatchRunning = false
        stopVideoBatch = false
        videoBatchButton = null
        button.value = button.id === "autoLabelVideoAllButton" ? "自动标注全部帧" : "自动标注范围"
        document.body.style.cursor = "default"
        updateVideoAutoLabelButtons()
    }

    const buildVideoYoloLines = (frameKey) => {
        const lines = []
        const frameBboxes = bboxes[frameKey]

        if (typeof frameBboxes === "undefined") {
            return lines
        }

        for (let className in frameBboxes) {
            for (let bbox of frameBboxes[className]) {
                const clampedBbox = clampBbox(bbox, currentVideo.width, currentVideo.height)

                if (clampedBbox === null) {
                    continue
                }

                const x = (clampedBbox.x + clampedBbox.width / 2) / currentVideo.width
                const y = (clampedBbox.y + clampedBbox.height / 2) / currentVideo.height
                const width = clampedBbox.width / currentVideo.width
                const height = clampedBbox.height / currentVideo.height

                lines.push(`${classes[className]} ${x} ${y} ${width} ${height}`)
            }
        }

        return lines
    }

    const exportVideoLabels = () => {
        if (currentVideo === null) {
            return
        }

        const videoFileName = currentVideo.file_name
        const framePrefix = `${videoFileName}#`
        const frames = []

        for (let frameKey in bboxes) {
            if (frameKey.indexOf(framePrefix) !== 0) {
                continue
            }

            const frameIndex = parseInt(frameKey.slice(framePrefix.length), 10)

            if (isNaN(frameIndex) === true) {
                continue
            }

            const lines = buildVideoYoloLines(frameKey)

            if (lines.length === 0) {
                continue
            }

            frames.push({ frame_index: frameIndex, lines: lines })
        }

        if (frames.length === 0) {
            showToast("当前视频没有可导出的标注帧")

            return
        }

        document.body.style.cursor = "wait"

        fetch("/api/videos/export", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ video_name: videoFileName, frames: frames })
        })
            .then((response) => {
                if (response.ok === false) {
                    return response.json()
                        .catch(() => ({}))
                        .then((result) => {
                            throw new Error(result.detail || "导出失败")
                        })
                }

                return response.blob()
            })
            .then((blob) => {
                const stem = videoFileName.replace(/\.[^.]+$/, "")

                saveAs(blob, `${stem}_labels.zip`)
                showToast(`已导出 ${frames.length} 帧标注`, "success")
            })
            .catch((error) => {
                showToast(`导出失败：${error.message}`)
            })
            .finally(() => {
                document.body.style.cursor = "default"
            })
    }

    const listenVideoLoad = () => {
        const videoInput = document.getElementById("video")

        // 选文件前先清空，这样重复选同一个视频也能触发 change，上传后仍显示文件名
        videoInput.addEventListener("click", () => {
            videoInput.value = ""
        })

        videoInput.addEventListener("change", (event) => {
            const file = event.target.files[0]

            if (typeof file === "undefined") {
                return
            }

            if (isVideoBatchRunning === true) {
                showToast("正在标注视频，请先停止")

                return
            }

            if (isAutoLabelBatchRunning === true) {
                showToast("正在标注图片，请先停止")

                return
            }

            if (isVlmBatchRunning === true) {
                showToast("正在用大模型标注图片，请先停止")

                return
            }

            const formData = new FormData()

            formData.append("file", file)
            document.body.style.cursor = "wait"

            fetch("/api/videos", { method: "POST", body: formData })
                .then((response) => {
                    return response.json().then((result) => {
                        return { isOk: response.ok, result: result }
                    })
                })
                .then((payload) => {
                    if (payload.isOk === false) {
                        throw new Error(payload.result.detail || "视频上传失败")
                    }

                    return enterVideoMode(payload.result.video)
                        .then(() => {
                            // 视频上传成功后清空图片选择框，避免显示旧图片名
                            document.getElementById("images").value = ""
                            showToast(`视频已就绪：${file.name}`)
                        })
                })
                .catch((error) => {
                    showToast(`视频上传失败：${error.message}`, "error")
                })
                .finally(() => {
                    document.body.style.cursor = "default"
                })
        })

        document.getElementById("videoPrevFrame").addEventListener("click", () => stepVideoFrame(-1))
        document.getElementById("videoNextFrame").addEventListener("click", () => stepVideoFrame(1))
        document.getElementById("videoPlayToggle").addEventListener("click", toggleVideoPlayback)
        document.getElementById("videoJump").addEventListener("click", jumpVideoFrame)
        document.getElementById("videoFrameIndex").addEventListener("change", jumpVideoFrame)
    }

    // ---------------- 视觉大模型标注 ----------------

    const setAutoLabelTab = (tabName) => {
        const panel = document.getElementById("autoLabelPanel")
        const rect = panel.getBoundingClientRect()
        const tabs = { guide: "guideTab", deleted: "deletedTab", yolo: "yoloTab", vlm: "vlmTab" }
        const bodies = { guide: "guideTabBody", deleted: "deletedTabBody", yolo: "yoloTabBody", vlm: "vlmTabBody" }

        for (let name in tabs) {
            document.getElementById(tabs[name]).classList.toggle("is-active", name === tabName)
            document.getElementById(bodies[name]).hidden = name !== tabName
        }

        updateVlmAutoLabelButtons()
        clampAutoLabelPanel(rect.bottom)
    }

    const isDeepSeekVlmService = (baseUrl, model) => {
        const normalizedBaseUrl = String(baseUrl || "").toLowerCase()
        const normalizedModel = String(model || "").toLowerCase()

        return normalizedBaseUrl.includes("deepseek") || normalizedModel.startsWith("deepseek")
    }

    const isQianwenVlmService = (baseUrl, model) => {
        const normalizedBaseUrl = String(baseUrl || "").toLowerCase()
        const normalizedModel = String(model || "").toLowerCase()

        return normalizedBaseUrl.includes("qianwen")
            || normalizedBaseUrl.includes("dashscope")
            || normalizedModel.startsWith("qwen")
    }

    const getVlmSelectedModel = () => {
        let model = document.getElementById("vlmModelInput").value.trim()

        // 手填模型名优先，为空时才用下拉选择
        if (model === "") {
            model = document.getElementById("vlmModelSelect").value
        }

        return model
    }

    const resolveVlmBaseUrl = () => {
        // 通用 OpenAI 兼容模式：手填地址优先，为空时用下拉预设
        if (document.getElementById("vlmApiType").value === "openai") {
            const customUrl = document.getElementById("vlmBaseUrlCustom").value.trim()

            if (customUrl !== "") {
                return customUrl
            }

            return document.getElementById("vlmBaseUrlPreset").value
        }

        return document.getElementById("vlmBaseUrl").value.trim()
    }

    const updateVlmTypeControls = () => {
        const isLlama = document.getElementById("vlmApiType").value === "llama"
        const isDeepSeek = isLlama === false
            && isDeepSeekVlmService(resolveVlmBaseUrl(), getVlmSelectedModel())
        const isQianwen = isLlama === false
            && isQianwenVlmService(resolveVlmBaseUrl(), getVlmSelectedModel())
        const isThinkingEnabled = document.getElementById("vlmEnableThinking").checked

        // llama 模式用本地地址输入框，OpenAI 兼容模式用预设下拉 + 自定义地址
        document.getElementById("vlmBaseUrl").hidden = isLlama === false
        document.getElementById("vlmBaseUrlPreset").hidden = isLlama
        document.getElementById("vlmBaseUrlCustom").hidden = isLlama
        // 千问只有开关没有强度，强度下拉仅 DeepSeek 显示
        document.getElementById("vlmThinkingRow").hidden = isLlama === false
            && isDeepSeek === false && isQianwen === false
        document.getElementById("vlmReasoningEffortLabel").hidden = isDeepSeek === false
        document.getElementById("vlmReasoningEffort").hidden = isDeepSeek === false
        document.getElementById("vlmReasoningEffort").disabled = isDeepSeek === false
            || isThinkingEnabled === false
    }

    const readVlmParameters = () => {
        return {
            apiType: document.getElementById("vlmApiType").value,
            baseUrl: resolveVlmBaseUrl(),
            apiKey: document.getElementById("vlmApiKey").value.trim(),
            model: getVlmSelectedModel(),
            // 最大输出长度固定 2048，不再提供界面调整
            maxTokens: 2048,
            enableThinking: document.getElementById("vlmEnableThinking").checked,
            reasoningEffort: document.getElementById("vlmReasoningEffort").value
        }
    }

    const getVlmModelCapabilityError = (parameters) => {
        const capability = vlmModelCapabilities[`${parameters.baseUrl}|${parameters.model}`]

        if (capability && capability.supports_image === false) {
            return `模型 ${parameters.model} 不支持图片输入，请换用视觉模型`
        }

        return ""
    }

    const updateVlmAutoLabelButtons = () => {
        const currentButton = document.getElementById("vlmAutoLabelButton")
        const allButton = document.getElementById("vlmAutoLabelAllButton")
        const frameButton = document.getElementById("vlmAutoLabelFrameButton")
        const isImageMode = currentVideo === null
        const hasClasses = Object.keys(classes).length > 0
        const hasCurrentSource = isImageMode ? currentImage !== null : currentFrameBlob !== null
        const isReady = hasClasses && hasCurrentSource
            && isAutoLabelBatchRunning === false
            && isVideoBatchRunning === false
            && isSingleLabelRunning === false

        if (isVlmBatchRunning === true) {
            currentButton.disabled = true
            frameButton.disabled = true
            allButton.disabled = false

            return
        }

        currentButton.disabled = isReady === false
        frameButton.disabled = isReady === false
        allButton.disabled = isReady === false || isImageMode === false
    }

    const getVlmImageSource = () => {
        if (currentVideo !== null) {
            if (currentFrameBlob === null) {
                return null
            }

            return {
                blob: currentFrameBlob,
                imageKey: buildFrameKey(currentFrameIndex),
                uploadName: `frame_${currentFrameIndex}.jpg`,
                label: `第 ${currentFrameIndex + 1} 帧`
            }
        }

        if (currentImage === null) {
            return null
        }

        const image = images[currentImage.name]

        if (typeof image === "undefined") {
            return null
        }

        return {
            blob: image.meta,
            imageKey: currentImage.name,
            uploadName: image.meta.name,
            label: currentImage.name
        }
    }

    const predictVlmBoxes = (source, parameters) => {
        const capabilityError = getVlmModelCapabilityError(parameters)

        if (capabilityError !== "") {
            return Promise.reject(new Error(capabilityError))
        }

        const formData = new FormData()
        const isLlama = parameters.apiType === "llama"
        const isDeepSeek = isLlama === false
            && isDeepSeekVlmService(parameters.baseUrl, parameters.model)
        const isQianwen = isLlama === false
            && isQianwenVlmService(parameters.baseUrl, parameters.model)

        formData.append("file", source.blob, source.uploadName)
        formData.append("base_url", parameters.baseUrl)
        formData.append("api_key", parameters.apiKey)
        formData.append("model", parameters.model)
        formData.append("class_names", Object.keys(classes).join("\n"))
        formData.append("extra_prompt", extraVlmPrompt)

        if (isLlama === true) {
            formData.append("enable_thinking", parameters.enableThinking === true ? "true" : "false")
        } else {
            formData.append("max_tokens", String(parameters.maxTokens))

            // 仅 DeepSeek/千问发送思考字段，其他 OpenAI 兼容服务保持原请求
            if (isDeepSeek === true) {
                formData.append("enable_thinking", parameters.enableThinking === true ? "true" : "false")

                if (parameters.enableThinking === true) {
                    formData.append("reasoning_effort", parameters.reasoningEffort)
                }
            } else if (isQianwen === true) {
                formData.append("enable_thinking", parameters.enableThinking === true ? "true" : "false")
            }
        }

        return fetch(isLlama === true ? "/api/llama/predict" : "/api/vlm/predict", { method: "POST", body: formData })
            .then((response) => {
                return response.json().then((result) => {
                    return { isOk: response.ok, result: result }
                })
            })
            .then((payload) => {
                if (payload.isOk === false) {
                    throw new Error(payload.result.detail || "大模型标注失败")
                }

                return payload.result
            })
    }

    const refreshVlmModels = () => {
        const parameters = readVlmParameters()

        if (parameters.baseUrl === "") {
            showToast("请先填写服务地址")

            return
        }

        const modelSelect = document.getElementById("vlmModelSelect")
        const selectedModel = modelSelect.value
        const formData = new FormData()

        formData.append("base_url", parameters.baseUrl)
        formData.append("api_key", parameters.apiKey)

        fetch("/api/vlm/models", { method: "POST", body: formData })
            .then((response) => {
                return response.json().then((result) => {
                    return { isOk: response.ok, result: result }
                })
            })
            .then((payload) => {
                if (payload.isOk === false) {
                    throw new Error(payload.result.detail || "模型列表获取失败")
                }

                const modelNames = Array.isArray(payload.result.models) ? payload.result.models : []
                const modelDetails = Array.isArray(payload.result.model_details) ? payload.result.model_details : []
                const detailByName = new Map()
                const capabilityPrefix = `${parameters.baseUrl}|`

                // 先清掉同一服务地址的旧能力，避免模型列表变化后残留
                for (let capabilityKey of Object.keys(vlmModelCapabilities)) {
                    if (capabilityKey.startsWith(capabilityPrefix)) {
                        delete vlmModelCapabilities[capabilityKey]
                    }
                }

                for (let detail of modelDetails) {
                    if (detail && typeof detail.name === "string") {
                        detailByName.set(detail.name, detail)
                    }
                }

                const placeholderOption = document.createElement("option")
                let unsupportedCount = 0
                let hasSelectedModel = false

                modelSelect.innerHTML = ""
                placeholderOption.value = ""
                placeholderOption.text = "（不指定，用服务默认）"
                modelSelect.appendChild(placeholderOption)

                for (let modelName of modelNames) {
                    const option = document.createElement("option")
                    const detail = detailByName.get(modelName)
                    const supportsImage = detail ? detail.supports_image : null

                    option.value = modelName
                    option.text = modelName

                    if (detail) {
                        vlmModelCapabilities[`${capabilityPrefix}${modelName}`] = detail
                    }

                    if (supportsImage === false) {
                        option.disabled = true
                        option.text = `${modelName}（不支持图片）`
                        unsupportedCount++
                    } else if (modelName === selectedModel) {
                        option.selected = true
                        hasSelectedModel = true
                    }

                    modelSelect.appendChild(option)
                }

                if (modelNames.length === 0) {
                    placeholderOption.text = "（服务未返回模型）"
                    modelSelect.value = ""
                } else if (selectedModel !== "" && hasSelectedModel === false) {
                    // 原选择被禁用或已不存在时，退回不指定
                    modelSelect.value = ""
                }

                const statusParts = [`连接成功，共 ${modelNames.length} 个模型`]

                if (unsupportedCount > 0) {
                    statusParts.push(`${unsupportedCount} 个不支持图片`)
                }

                showToast(statusParts.join("，"))
                updateVlmTypeControls()
            })
            .catch((error) => {
                showToast(`模型列表获取失败：${error.message}`, "error")
            })
    }

    const autoLabelCurrentImageWithVlm = () => {
        if (isVlmBatchRunning === true || isSingleLabelRunning === true) {
            return
        }

        const source = getVlmImageSource()

        if (source === null) {
            showToast(currentVideo !== null ? "请先加载视频并等待帧就绪" : "请先加载并选择图片")

            return
        }

        if (Object.keys(classes).length === 0) {
            showToast("请先加载或上传 classes.txt")

            return
        }

        const parameters = readVlmParameters()

        if (parameters.baseUrl === "") {
            showToast("请先填写服务地址")

            return
        }

        const capabilityError = getVlmModelCapabilityError(parameters)

        if (capabilityError !== "") {
            showToast(capabilityError)

            return
        }

        const startTime = Date.now()
        const videoAtStart = currentVideo

        isSingleLabelRunning = true
        updateAutoLabelButtonState()
        document.body.style.cursor = "wait"

        predictVlmBoxes(source, parameters)
            .then((result) => {
                // 请求期间切换图片/视频模式后，旧键可能已被丢弃，不再写回
                if (currentVideo !== videoAtStart) {
                    showToast("已切换模式，本次大模型标注结果已丢弃", "warning")

                    return
                }

                const replaceResult = replacePredictedBboxes(source.imageKey, result.boxes)

                if (replaceResult.unchanged === true) {
                    showToast(`${source.label}：大模型标注结果无变化`)

                    return
                }

                const skippedClassNames = Object.keys(replaceResult.skippedCounts)
                const elapsedSeconds = ((Date.now() - startTime) / 1000).toFixed(1)
                const attempts = Number(result.attempts) || 1
                const reasoningTokens = Number(result.reasoning_tokens) || 0
                const maxTokensUsed = Number(result.max_tokens_used) || 0
                const statusParts = [`${source.label}：新增 ${replaceResult.addedCount} 个框`]

                if (replaceResult.removedCount > 0) {
                    statusParts.push(`清除旧自动框 ${replaceResult.removedCount} 个`)
                }

                if (skippedClassNames.length > 0) {
                    statusParts.push(`跳过 ${skippedClassNames.length} 类`)
                }

                if (attempts > 1) {
                    const budgetText = maxTokensUsed > 0 ? `，预算 ${maxTokensUsed}` : ""

                    statusParts.push(`重试 ${attempts - 1} 次${budgetText}`)
                }

                if (reasoningTokens > 0) {
                    statusParts.push(`思考 ${reasoningTokens} tokens`)
                }

                if (result.finish_reason === "length") {
                    statusParts.push("输出可能截断")
                }

                statusParts.push(`用时 ${elapsedSeconds} 秒`)
                showToast(statusParts.join("，"))
            })
            .catch((error) => {
                showToast(`大模型标注失败：${error.message}`, "error")
            })
            .finally(() => {
                isSingleLabelRunning = false
                document.body.style.cursor = "default"
                updateAutoLabelButtonState()
            })
    }

    // 顺序标注全部图片，整批只压一次撤销快照，可中途停止
    const autoLabelAllImagesWithVlm = async () => {
        if (isVlmBatchRunning === true || isSingleLabelRunning === true) {
            return
        }

        if (currentVideo !== null) {
            showToast("请先切回图片模式")

            return
        }

        if (Object.keys(classes).length === 0) {
            showToast("请先加载或上传 classes.txt")

            return
        }

        const parameters = readVlmParameters()

        if (parameters.baseUrl === "") {
            showToast("请先填写服务地址")

            return
        }

        const capabilityError = getVlmModelCapabilityError(parameters)

        if (capabilityError !== "") {
            showToast(capabilityError)

            return
        }

        const imageNames = Object.keys(images)
            .sort((nameA, nameB) => images[nameA].index - images[nameB].index)

        if (imageNames.length === 0) {
            showToast("请先加载图片")

            return
        }

        const allButton = document.getElementById("vlmAutoLabelAllButton")
        const startTime = Date.now()
        const videoAtStart = currentVideo
        const failedResults = []
        let processedCount = 0
        let hasSnapshot = false
        let addedCount = 0
        let removedCount = 0
        let reasoningTokens = 0
        let retryCount = 0
        let isModeSwitched = false
        const skippedCounts = {}

        isVlmBatchRunning = true
        stopVlmBatch = false
        updateAutoLabelButtonState()
        document.body.style.cursor = "wait"

        for (let index = 0; index < imageNames.length; index++) {
            if (stopVlmBatch === true || currentVideo !== videoAtStart) {
                isModeSwitched = currentVideo !== videoAtStart
                break
            }

            const imageName = imageNames[index]
            const source = {
                blob: images[imageName].meta,
                imageKey: imageName,
                uploadName: images[imageName].meta.name,
                label: imageName
            }

            allButton.value = `停止标注（${index}/${imageNames.length}）`

            try {
                const result = await predictVlmBoxes(source, parameters)

                // 请求期间切换到视频模式时，图片标注已被丢弃，结果不再写回
                if (currentVideo !== videoAtStart) {
                    isModeSwitched = true
                    break
                }

                const willChange = willPredictedBboxesChange(imageName, result.boxes)

                if (willChange === true && hasSnapshot === false) {
                    pushBboxSnapshot()
                    hasSnapshot = true
                }

                const replaceResult = replacePredictedBboxes(imageName, result.boxes, false)

                addedCount += replaceResult.addedCount
                removedCount += replaceResult.removedCount
                processedCount++
                reasoningTokens += Number(result.reasoning_tokens) || 0
                retryCount += Math.max(0, (Number(result.attempts) || 1) - 1)

                for (let className of Object.keys(replaceResult.skippedCounts)) {
                    skippedCounts[className] = (skippedCounts[className] || 0)
                        + replaceResult.skippedCounts[className]
                }

                jumpToImage(images[imageName].index + 1)
            } catch (error) {
                failedResults.push({ imageName: imageName, message: error.message })
            }
        }

        const skippedClassNames = Object.keys(skippedCounts)
        const elapsedSeconds = ((Date.now() - startTime) / 1000).toFixed(1)
        const statusParts = [
            `完成 ${processedCount}/${imageNames.length} 张`
        ]

        if (addedCount === 0 && removedCount === 0) {
            statusParts.push("结果无变化")
        } else {
            statusParts.push(`新增 ${addedCount} 个框`)
        }

        statusParts.push(`用时 ${elapsedSeconds} 秒`)

        if (isModeSwitched === true) {
            statusParts.push("已切换模式，提前结束")
        }

        if (removedCount > 0) {
            statusParts.push(`清除旧自动框 ${removedCount} 个`)
        }

        if (skippedClassNames.length > 0) {
            statusParts.push(`跳过 ${skippedClassNames.length} 类`)
        }

        if (retryCount > 0) {
            statusParts.push(`重试 ${retryCount} 次`)
        }

        if (reasoningTokens > 0) {
            statusParts.push(`思考 ${reasoningTokens} tokens`)
        }

        if (failedResults.length > 0) {
            statusParts.push(`失败 ${failedResults.length} 张`)
        }

        showToast(statusParts.join("，"))

        if (failedResults.length > 0) {
            const failedText = failedResults.slice(0, 5)
                .map((failedResult) => `${failedResult.imageName}：${failedResult.message}`)
                .join("\n")
            const extraText = failedResults.length > 5 ? `\n…共 ${failedResults.length} 张` : ""

            showToast(`以下图片大模型标注失败（已跳过）：\n${failedText}${extraText}`)
        }

        isVlmBatchRunning = false
        stopVlmBatch = false
        allButton.value = "自动标注全部图片"
        document.body.style.cursor = "default"
        updateAutoLabelButtonState()
    }

    // 本地模式没有自动标注能力，面板只保留快捷键说明
    const showLocalModePanel = () => {
        document.getElementById("autoLabelPanel").hidden = false
        document.getElementById("yoloTab").hidden = true
        document.getElementById("vlmTab").hidden = true
        // 本地模式没有后端预置类名，不能显示"默认加载"的提示
        document.getElementById("classesFileName").textContent = "未选择文件，需手动上传"
        setAutoLabelTab("guide")
    }

    // 手势防护是页面级脚本，本地模式和后端模式都生效，提示也要一致
    const showGestureToast = () => {
        showToast("部分浏览器手势已禁用：向左滑返回、先左后下关闭、先右后下刷新，误触时会留在本页。")
    }

    // 仅后端托管（http/https）且接口可用时显示完整面板，文件直开只显示快捷键页签
    const enableAutoLabelPanelIfAvailable = () => {
        const protocol = window.location.protocol

        if (protocol !== "http:" && protocol !== "https:") {
            showLocalModePanel()
            showToast("本地模式：未检测到后端，仅提供手动标注与快捷键说明；需要自动标注请用 start.bat 启动后端")
            showGestureToast()
            return
        }

        fetch("/api/weights")
            .then((response) => {
                if (response.ok === false) {
                    throw new Error("后端未就绪")
                }

                return response.json()
            })
            .then((result) => {
                document.getElementById("autoLabelPanel").hidden = false
                document.getElementById("video").disabled = false

                const defaultWeightName = result.default_weight_file_name || ""

                fillWeightOptions(result.weights, defaultWeightName)

                if (defaultWeightName !== "") {
                    warmUpWeight(defaultWeightName)
                }

                updateAutoLabelButtonState()
                loadDefaultClasses()
                showGestureToast()
                showToast("后端模式：自动标注（YOLO / 视觉大模型）与视频标注可用", "success")
            })
            .catch(() => {
                // 后端未启动时只提供本地手动标注与快捷键说明
                showLocalModePanel()
                showToast("本地模式：后端不可用，仅提供手动标注与快捷键说明；请确认后端已启动")
                showGestureToast()
            })
    }

    // 面板高度变化时以底边为基准：底边保持不动、顶边随高度伸缩；
    // anchorBottom 为变化前的底边位置，不传则用当前底边；顶边会超出视口时再整体下移
    const clampAutoLabelPanel = (anchorBottom) => {
        const panel = document.getElementById("autoLabelPanel")

        // 未拖动过时仍由 CSS 固定在右下角，向上生长不会溢出
        if (panel.hidden === true || panel.style.left === "") {
            return
        }

        const rect = panel.getBoundingClientRect()
        const maxLeft = Math.max(window.innerWidth - panel.offsetWidth, 0)
        const maxTop = Math.max(window.innerHeight - panel.offsetHeight, 0)
        const bottom = typeof anchorBottom === "number" ? anchorBottom : rect.bottom

        panel.style.left = Math.min(Math.max(rect.left, 0), maxLeft) + "px"
        panel.style.top = Math.min(Math.max(bottom - panel.offsetHeight, 0), maxTop) + "px"
    }

    const toggleAutoLabelPanel = () => {
        const panel = document.getElementById("autoLabelPanel")
        const toggle = document.getElementById("autoLabelToggle")
        const rect = panel.getBoundingClientRect()

        panel.classList.toggle("is-collapsed")
        toggle.value = panel.classList.contains("is-collapsed") ? "▸" : "▾"
        clampAutoLabelPanel(rect.bottom)
    }

    // 拖动标题栏移动面板，限制在视口内
    const listenAutoLabelDrag = () => {
        const panel = document.getElementById("autoLabelPanel")
        const header = document.getElementById("autoLabelHeader")

        let dragStartX = 0
        let dragStartY = 0
        let panelLeft = 0
        let panelTop = 0

        const movePanel = (event) => {
            const maxLeft = Math.max(window.innerWidth - panel.offsetWidth, 0)
            const maxTop = Math.max(window.innerHeight - panel.offsetHeight, 0)

            panel.style.left = Math.min(Math.max(panelLeft + event.clientX - dragStartX, 0), maxLeft) + "px"
            panel.style.top = Math.min(Math.max(panelTop + event.clientY - dragStartY, 0), maxTop) + "px"
        }

        const stopDrag = () => {
            document.removeEventListener("mousemove", movePanel)
            document.removeEventListener("mouseup", stopDrag)
            document.body.style.cursor = "default"
        }

        header.addEventListener("mousedown", (event) => {
            if (event.target.id === "autoLabelToggle") {
                return
            }

            const rect = panel.getBoundingClientRect()

            dragStartX = event.clientX
            dragStartY = event.clientY
            panelLeft = rect.left
            panelTop = rect.top

            panel.style.left = rect.left + "px"
            panel.style.top = rect.top + "px"
            panel.style.right = "auto"
            panel.style.bottom = "auto"

            document.addEventListener("mousemove", movePanel)
            document.addEventListener("mouseup", stopDrag)
            document.body.style.cursor = "move"
            event.preventDefault()
        })

        window.addEventListener("resize", clampAutoLabelPanel)
    }

    const listenAutoLabelPanel = () => {
        const weightsFileInput = document.getElementById("weightsFile")

        // 选文件前先清空，这样重复选同一个权重也能触发 change，上传后仍显示文件名
        weightsFileInput.addEventListener("click", () => {
            weightsFileInput.value = ""
        })

        weightsFileInput.addEventListener("change", (event) => {
            if (event.target.files.length > 0) {
                document.getElementById("weightsFileName").textContent = event.target.files[0].name
                uploadWeightsFile(event.target.files[0])
            }
        })

        document.getElementById("weightsSelect").addEventListener("change", () => {
            const weightsFileNames = document.getElementById("weightsSelect").value

            syncWeightsFileName()
            updateAutoLabelButtonState()

            if (weightsFileNames !== "") {
                warmUpWeight(weightsFileNames)
            }
        })

        document.getElementById("weightsRefresh").addEventListener("click", () => {
            refreshWeightOptions(document.getElementById("weightsSelect").value)
        })

        document.getElementById("autoLabelButton").addEventListener("click", autoLabelCurrentImage)
        document.getElementById("autoLabelAllButton").addEventListener("click", () => {
            if (isAutoLabelBatchRunning === true) {
                stopAutoLabelBatch = true
                showToast("正在停止，处理完当前图片后结束…")

                return
            }

            autoLabelAllImages()
        })

        document.getElementById("autoLabelFrameButton").addEventListener("click", autoLabelVideoFrame)
        document.getElementById("autoLabelRangeButton").addEventListener("click", () => {
            if (isVideoBatchRunning === true) {
                stopVideoBatch = true
                showToast("正在停止，处理完当前块后结束…")

                return
            }

            autoLabelVideoRange(
                parseInt(document.getElementById("videoRangeStart").value, 10),
                parseInt(document.getElementById("videoRangeEnd").value, 10),
                document.getElementById("autoLabelRangeButton")
            )
        })
        document.getElementById("autoLabelVideoAllButton").addEventListener("click", () => {
            if (isVideoBatchRunning === true) {
                stopVideoBatch = true
                showToast("正在停止，处理完当前块后结束…")

                return
            }

            if (currentVideo === null) {
                showToast("请先加载视频")

                return
            }

            autoLabelVideoRange(1, currentVideo.frame_count, document.getElementById("autoLabelVideoAllButton"))
        })

        document.getElementById("autoLabelToggle").addEventListener("click", toggleAutoLabelPanel)

        document.getElementById("guideTab").addEventListener("click", () => setAutoLabelTab("guide"))
        document.getElementById("deletedTab").addEventListener("click", () => setAutoLabelTab("deleted"))
        document.getElementById("yoloTab").addEventListener("click", () => setAutoLabelTab("yolo"))
        document.getElementById("vlmTab").addEventListener("click", () => setAutoLabelTab("vlm"))
        document.getElementById("vlmApiType").addEventListener("change", updateVlmTypeControls)
        document.getElementById("vlmBaseUrl").addEventListener("input", updateVlmTypeControls)
        document.getElementById("vlmBaseUrlPreset").addEventListener("change", updateVlmTypeControls)
        document.getElementById("vlmBaseUrlCustom").addEventListener("input", updateVlmTypeControls)
        document.getElementById("vlmModelInput").addEventListener("input", updateVlmTypeControls)
        document.getElementById("vlmModelSelect").addEventListener("change", updateVlmTypeControls)
        document.getElementById("vlmEnableThinking").addEventListener("change", updateVlmTypeControls)
        updateVlmTypeControls()
        document.getElementById("vlmModelRefresh").addEventListener("click", refreshVlmModels)

        const vlmPromptFileInput = document.getElementById("vlmPromptFile")

        // 选文件前先清空，重复选同一个提示词也能触发 change
        vlmPromptFileInput.addEventListener("click", () => {
            vlmPromptFileInput.value = ""
        })

        vlmPromptFileInput.addEventListener("change", (event) => {
            const file = event.target.files[0]

            if (typeof file === "undefined") {
                return
            }

            const reader = new FileReader()

            reader.addEventListener("load", () => {
                extraVlmPrompt = String(reader.result || "")
                document.getElementById("vlmPromptFileName").textContent = file.name
            })
            reader.addEventListener("error", () => {
                extraVlmPrompt = ""
                document.getElementById("vlmPromptFileName").textContent = "读取失败，仅用系统提示词"
                showToast("提示词文件读取失败", "error")
            })
            reader.readAsText(file)
        })

        document.getElementById("vlmAutoLabelButton").addEventListener("click", autoLabelCurrentImageWithVlm)
        document.getElementById("vlmAutoLabelFrameButton").addEventListener("click", autoLabelCurrentImageWithVlm)
        document.getElementById("vlmAutoLabelAllButton").addEventListener("click", () => {
            if (isVlmBatchRunning === true) {
                stopVlmBatch = true
                showToast("正在停止，处理完当前图片后结束…")

                return
            }

            autoLabelAllImagesWithVlm()
        })

        listenAutoLabelDrag()

        // classes.txt 由 FileReader 异步解析，监听类列表变化来刷新按钮状态
        const classListObserver = new MutationObserver(() => {
            updateAutoLabelButtonState()
        })

        classListObserver.observe(document.getElementById("classList"), { childList: true })
    }
})()
