function forceShowSingleGuideModal() {
  const modal = document.getElementById("single-guide-modal");
  if (!modal) return null;
  if (modal.parentElement !== document.body) {
    document.body.appendChild(modal);
  }
  modal.classList.remove("hidden");
  modal.style.setProperty("display", "block", "important");
  modal.style.setProperty("z-index", "9999", "important");
  modal.style.setProperty("background", "#000", "important");
  modal.style.setProperty("visibility", "visible", "important");
  modal.style.setProperty("opacity", "1", "important");
  return modal;
}

(function () {
  const MAX_CAPTURE_EDGE = 1920;
  const cameraDebugEnabled = new URLSearchParams(window.location.search).get("debug") === "1";
  let video = null;
  let singleStream = null;
  let singleMode = "post";
  let singleModeOptions = {};
  let streamRequestId = 0;
  let captureRequestId = 0;
  let captureInProgress = false;
  let capturePromise = null;
  let isSubmitting = false;
  let isCapturedPreview = false;
  let pendingCapture = null;
  let previewUrl = null;
  let cameraDebugPanel = null;
  let cameraDebugRafId = 0;

  function getVideoElement() {
    if (!video) video = document.getElementById("single-guide-vid");
    return video;
  }

  video = getVideoElement();
  if (!video && document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      video = getVideoElement();
    }, { once: true });
  }

  function updateCameraDebugPanel() {
    cameraDebugRafId = 0;
    if (!cameraDebugEnabled || !cameraDebugPanel) return;
    const modal = document.getElementById("single-guide-modal");
    if (!modal || modal.classList.contains("hidden") || isCapturedPreview) {
      cameraDebugPanel.hidden = true;
      return;
    }

    const activeVideo = getVideoElement();
    const detectorLoaded = typeof window.__cardFrameDetector?.detectCardQuad === "function";
    const corners = window.__detectedCardCorners;
    const detected = Array.isArray(corners) && corners.length === 4;
    const smartEnabled = window.GUIDE_CAMERA_CONFIG?.useSmartCardScanner === true;
    const smartLoaded = typeof window.SmartCardScanner?.open === "function";
    cameraDebugPanel.hidden = false;
    cameraDebugPanel.textContent = [
      `検出: ${detected ? "あり" : "なし"}`,
      `映像: ${activeVideo?.videoWidth || 0} x ${activeVideo?.videoHeight || 0} (readyState ${activeVideo?.readyState ?? 0})`,
      `card-frame-detector.js: ${detectorLoaded ? "読み込み済み" : "未読込"}`,
      `smart-card-scanner.js: ${smartLoaded ? "読み込み済み" : "未読込"} / useSmartCardScanner=${smartEnabled}`
    ].join("\n");
    cameraDebugRafId = window.requestAnimationFrame(updateCameraDebugPanel);
  }

  function startCameraDebugPanel() {
    if (!cameraDebugEnabled) return;
    if (!cameraDebugPanel) {
      cameraDebugPanel = document.createElement("pre");
      cameraDebugPanel.id = "single-guide-camera-debug";
      cameraDebugPanel.setAttribute("role", "status");
      cameraDebugPanel.setAttribute("aria-live", "polite");
      cameraDebugPanel.style.cssText = [
        "position:fixed",
        "top:calc(58px + var(--app-safe-top, env(safe-area-inset-top, 0px)))",
        "left:8px",
        "z-index:2147483000",
        "max-width:calc(100vw - 16px)",
        "margin:0",
        "padding:8px 10px",
        "border:1px solid rgba(255,255,255,.55)",
        "border-radius:8px",
        "background:rgba(0,0,0,.82)",
        "color:#fff",
        "font:11px/1.45 ui-monospace,monospace",
        "white-space:pre-wrap",
        "pointer-events:none"
      ].join(";");
      document.body.appendChild(cameraDebugPanel);
    }
    if (!cameraDebugRafId) cameraDebugRafId = window.requestAnimationFrame(updateCameraDebugPanel);
  }

  function stopCameraDebugPanel() {
    if (cameraDebugRafId) window.cancelAnimationFrame(cameraDebugRafId);
    cameraDebugRafId = 0;
    if (cameraDebugPanel) cameraDebugPanel.hidden = true;
  }

  function setVisible(element, visible, display = "block") {
    if (!element) return;
    element.classList.toggle("hidden", !visible);
    element.style.setProperty("display", visible ? display : "none", "important");
    if (visible) {
      element.style.removeProperty("visibility");
      element.style.removeProperty("opacity");
    }
  }

  function resetFullSizeCameraLayout(element, zIndex = 1) {
    if (!element) return;
    if (element.id === "single-guide-vid") {
      pinFullscreenCameraLayer(true);
      return;
    }
    element.style.setProperty("position", "absolute", "important");
    element.style.setProperty("z-index", String(zIndex), "important");
    element.style.setProperty("inset", "0", "important");
    element.style.setProperty("width", "100%", "important");
    element.style.setProperty("height", "100%", "important");
    element.style.setProperty("min-width", "100%", "important");
    element.style.setProperty("min-height", "100%", "important");
    element.style.setProperty("max-width", "none", "important");
    element.style.setProperty("max-height", "none", "important");
    element.style.setProperty("aspect-ratio", "auto", "important");
    element.style.setProperty("object-fit", "cover", "important");
    element.style.setProperty("object-position", "50% 50%", "important");
    element.style.setProperty("transform", "none", "important");
    element.style.setProperty("clip-path", "none", "important");
    element.style.setProperty("margin", "0", "important");
  }

  function pinFullscreenCameraLayer(visible = true) {
    const modal = document.getElementById("single-guide-modal");
    const activeVideo = getVideoElement();
    const stage = document.getElementById("single-guide-stage");
    if (!activeVideo) return;
    if (modal) {
      if (activeVideo.parentElement !== modal) modal.insertBefore(activeVideo, modal.firstChild);
      modal.style.setProperty("position", "fixed", "important");
      modal.style.setProperty("inset", "0", "important");
      modal.style.setProperty("width", "100vw", "important");
      modal.style.setProperty("height", "100dvh", "important");
      modal.style.setProperty("overflow", "visible", "important");
      modal.style.setProperty("transform", "none", "important");
      modal.style.setProperty("filter", "none", "important");
      modal.style.setProperty("clip-path", "none", "important");
      modal.style.setProperty("contain", "none", "important");
    }
    if (stage && stage.contains(activeVideo)) modal?.insertBefore(activeVideo, modal.firstChild);
    activeVideo.style.setProperty("position", "fixed", "important");
    activeVideo.style.setProperty("inset", "0", "important");
    activeVideo.style.setProperty("top", "0", "important");
    activeVideo.style.setProperty("right", "0", "important");
    activeVideo.style.setProperty("bottom", "0", "important");
    activeVideo.style.setProperty("left", "0", "important");
    activeVideo.style.setProperty("width", "100vw", "important");
    activeVideo.style.setProperty("height", "100dvh", "important");
    activeVideo.style.setProperty("min-width", "100vw", "important");
    activeVideo.style.setProperty("min-height", "100dvh", "important");
    activeVideo.style.setProperty("max-width", "none", "important");
    activeVideo.style.setProperty("max-height", "none", "important");
    activeVideo.style.setProperty("margin", "0", "important");
    activeVideo.style.setProperty("transform", "none", "important");
    activeVideo.style.setProperty("object-fit", "cover", "important");
    activeVideo.style.setProperty("object-position", "center center", "important");
    activeVideo.style.setProperty("aspect-ratio", "auto", "important");
    activeVideo.style.setProperty("clip-path", "none", "important");
    activeVideo.style.setProperty("filter", "none", "important");
    activeVideo.style.setProperty("z-index", "1", "important");
    activeVideo.style.setProperty("display", visible ? "block" : "none", "important");
    activeVideo.style.setProperty("visibility", visible ? "visible" : "hidden", "important");
    activeVideo.style.setProperty("pointer-events", "none", "important");
    activeVideo.removeAttribute("width");
    activeVideo.removeAttribute("height");
    activeVideo.classList.remove("hidden");
  }

  function scheduleFullscreenCameraLayerSync() {
    const apply = () => {
      const modal = document.getElementById("single-guide-modal");
      if (!modal || modal.classList.contains("hidden")) return;
      pinFullscreenCameraLayer(true);
      resetLiveVideoLayout(true);
    };
    apply();
    window.requestAnimationFrame(() => {
      apply();
      window.requestAnimationFrame(apply);
    });
    window.setTimeout(apply, 80);
    window.setTimeout(apply, 240);
  }

  function resetLiveVideoLayout(visible = true) {
    const activeVideo = getVideoElement();
    const stage = document.getElementById("single-guide-stage");
    if (!activeVideo) return;
    pinFullscreenCameraLayer(visible);
    if (stage) {
      stage.classList.remove("hidden");
      ["position", "inset", "top", "right", "bottom", "left", "width", "height", "min-width", "min-height", "max-width", "max-height", "transform", "clip-path", "overflow"].forEach((property) => {
        stage.style.removeProperty(property);
      });
      stage.style.setProperty("display", "block", "important");
      stage.style.setProperty("visibility", "visible", "important");
      stage.style.setProperty("background", "transparent", "important");
    }
    pinFullscreenCameraLayer(visible);
  }

  function resetGuideCameraLayers() {
    if (captureInProgress) return;
    clearPreview();
    window.__detectedCardNormBox = null;
    window.__detectedCardCorners = null;
    window.__autoCaptureFrame = null;
    window.__singleGuideAutoCapture = false;
    window.__singleGuideQuadCache = null;
    const frame = document.getElementById("single-guide-frame");
    if (frame) {
      frame.classList.remove("is-box-mode", "is-tracking");
      frame.style.border = "2px solid rgba(255,255,255,0.92)";
      frame.style.borderRadius = "16px";
      frame.style.background = "transparent";
      frame.style.setProperty("box-shadow", "none", "important");
      frame.style.opacity = "1";
      frame.style.visibility = "visible";
      const label = frame.querySelector("span");
      if (label) {
        label.textContent = "カードの四隅を枠に合わせる";
        label.style.setProperty("display", "none", "important");
        label.setAttribute("aria-hidden", "true");
      }
      const gauge = frame.querySelector("[data-card-lock-gauge]");
      if (gauge) {
        gauge.style.opacity = "0";
        gauge.style.background = "conic-gradient(#fb7185 0%,rgba(255,255,255,.24) 0)";
      }
    }
    const previewActions = document.getElementById("single-guide-preview-actions");
    if (previewActions) {
      previewActions.classList.add("hidden");
      previewActions.style.setProperty("display", "none", "important");
    }
    const stage = document.getElementById("single-guide-stage");
    if (stage) {
      const rect = stage.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = rect.width * dpr;
      const height = rect.height * dpr;
      stage.querySelectorAll("canvas").forEach((canvas) => {
        resetFullSizeCameraLayout(canvas);
        canvas.width = Math.max(1, Math.round(width > 0 ? width : window.innerWidth));
        canvas.height = Math.max(1, Math.round(height > 0 ? height : window.innerHeight));
        const context = canvas.getContext("2d");
        if (context) {
          context.setTransform(1, 0, 0, 1, 0, 0);
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      });
    }
    window.__cardFrameDetector?.resetOverlay?.();
  }

  function scheduleBackSideLayoutSync() {
    if (window.__singleGuideSide !== "back") return;
    window.requestAnimationFrame(() => {
      const modal = document.getElementById("single-guide-modal");
      if (!modal || modal.classList.contains("hidden")) return;
      resetLiveVideoLayout(true);
      resetGuideCameraLayers();
    });
  }

  function stopSingleStream() {
    const activeVideo = getVideoElement();
    const stream = singleStream;
    singleStream = null;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
    }
    if (activeVideo && activeVideo.srcObject) {
      if (activeVideo.srcObject !== stream) {
        activeVideo.srcObject.getTracks().forEach((track) => track.stop());
      }
      activeVideo.pause();
      activeVideo.srcObject = null;
      try { activeVideo.load(); } catch (error) {}
    }
  }

  function waitForVideoMetadata(video, stream, timeoutMs = 3000) {
    if (!video) return Promise.resolve(false);
    const hasMetadata = () => video.srcObject === stream
      && video.readyState >= HTMLMediaElement.HAVE_METADATA
      && video.videoWidth > 0
      && video.videoHeight > 0;
    return new Promise((resolve) => {
      let timeoutId = null;
      const finish = (ready) => {
        video.removeEventListener("loadedmetadata", onMetadata);
        video.removeEventListener("error", onError);
        if (timeoutId !== null) clearTimeout(timeoutId);
        resolve(ready);
      };
      const onMetadata = () => {
        if (hasMetadata()) finish(true);
      };
      const onError = () => {
        if (video.srcObject === stream) finish(false);
      };
      video.addEventListener("loadedmetadata", onMetadata);
      video.addEventListener("error", onError);
      timeoutId = setTimeout(() => {
        finish(hasMetadata());
      }, timeoutMs);
    });
  }

  function clearPreview() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    pendingCapture = null;
    const preview = document.getElementById("single-guide-preview");
    if (preview) {
      preview.removeAttribute("src");
      preview.removeAttribute("srcset");
      setVisible(preview, false);
      ["width", "height", "top", "left", "right", "bottom", "transform", "clip-path", "z-index"]
        .forEach((property) => preview.style.removeProperty(property));
    }
  }

  function resetModalInteractionState() {
    captureInProgress = false;
    isSubmitting = false;
    isCapturedPreview = false;
    singleModeOptions = {};
    window.__singleGuideCapturedPreview = false;
    window.__autoCaptureFrame = null;
    window.__singleGuideAutoCapture = false;
    window.__singleGuideQuadCache = null;
    window.__detectedCardNormBox = null;
    window.__detectedCardCorners = null;
    clearPreview();
    setPreviewActions("hidden");

    const snapButton = document.getElementById("single-guide-snap");
    if (snapButton) {
      snapButton.disabled = false;
      snapButton.style.setProperty("pointer-events", "auto", "important");
    }
    document.querySelectorAll("#single-guide-preview-actions button").forEach((button) => {
      button.disabled = false;
      button.style.setProperty("pointer-events", "auto", "important");
    });
    window.__cardFrameDetector?.setOverlayVisible?.(false);
  }

  function supportsImageFallback() {
    return true;
  }

  function syncFallbackLabel() {
    const fallback = document.getElementById("single-guide-fallback");
    if (!fallback) return;
    fallback.setAttribute("aria-label", "アルバムから選ぶ");
  }

  function showError(message) {
    const error = document.getElementById("single-guide-error");
    if (error) {
      error.textContent = message;
      setVisible(error, true);
    }
    setPreviewActions("hidden");
    const fallback = document.getElementById("single-guide-fallback");
    if (fallback) setVisible(fallback, singleMode === "post" || supportsImageFallback(), "inline-flex");
  }

  function showDeliveryError(message, cause) {
    console.error("ガイド枠カメラの画像追加に失敗しました:", cause);
    showError(message);
    const fallback = document.getElementById("single-guide-fallback");
    if (fallback) setVisible(fallback, false);
    setPreviewActions("retry");
  }

  function hideError() {
    const error = document.getElementById("single-guide-error");
    if (error) {
      error.textContent = "";
      setVisible(error, false);
    }
    setPreviewActions("hidden");
    const fallback = document.getElementById("single-guide-fallback");
    if (fallback) setVisible(fallback, true, "inline-flex");
  }

  function setPreviewActions(mode) {
    const actions = document.getElementById("single-guide-preview-actions");
    if (!actions) return;
    const useButtons = actions.querySelectorAll('[data-single-guide-action="use"]:not(#single-guide-retry-use)');
    const retakeButton = actions.querySelector('[data-single-guide-action="retake"]');
    const retryButton = document.getElementById("single-guide-retry-use");
    if (mode === "preview") {
      setVisible(actions, true, "flex");
      useButtons.forEach((button) => setVisible(button, true, "flex"));
      setVisible(retakeButton, true, "flex");
      setVisible(retryButton, false);
      return;
    }
    if (mode === "retry") {
      setVisible(actions, true, "flex");
      useButtons.forEach((button) => setVisible(button, false));
      setVisible(retakeButton, false);
      setVisible(retryButton, true, "flex");
      return;
    }
    setVisible(actions, false);
    useButtons.forEach((button) => setVisible(button, false));
    setVisible(retakeButton, false);
    setVisible(retryButton, false);
  }

  function setLiveView(visible) {
    resetLiveVideoLayout(visible);
    if (visible) resetGuideCameraLayers();
    else {
      window.__cardFrameDetector?.stopLoop?.();
      window.__cardFrameDetector?.setOverlayVisible?.(false);
      window.__detectedCardNormBox = null;
      window.__detectedCardCorners = null;
    }
    const frame = document.getElementById("single-guide-frame");
    const liveControls = document.getElementById("single-guide-live-controls");
    const previewActions = document.getElementById("single-guide-preview-actions");
    const snapButton = document.getElementById("single-guide-snap");
    setVisible(frame, visible);
    if (frame) frame.style.setProperty("visibility", visible ? "visible" : "hidden", "important");
    setVisible(liveControls, visible);
    if (visible) setPreviewActions("hidden");
    else if (isCapturedPreview) {
      hideError();
      setPreviewActions("preview");
    } else setPreviewActions("hidden");
    if (snapButton) {
      snapButton.hidden = !visible;
      snapButton.style.setProperty("display", visible ? "block" : "none", "important");
    }
    if (previewActions) {
      previewActions.style.setProperty("z-index", "50", "important");
      previewActions.style.setProperty("pointer-events", "auto", "important");
      previewActions.querySelectorAll("button").forEach((button) => {
        button.style.setProperty("pointer-events", "auto", "important");
        if (!isSubmitting) button.disabled = false;
      });
    }
    const preview = document.getElementById("single-guide-preview");
    if (!visible && isCapturedPreview && preview?.src) {
      setVisible(preview, true);
      preview.style.setProperty("z-index", "20", "important");
    }
    const modal = document.getElementById("single-guide-modal");
    if (modal) {
      modal.classList.toggle("is-captured-preview", !visible && isCapturedPreview);
      modal.style.setProperty("background", visible ? "transparent" : "#000", "important");
    }
  }

  async function startSingleStream({ showStartError = false } = {}) {
    video = getVideoElement();
    if (!video) return;
    const requestId = ++streamRequestId;
    if (capturePromise) await capturePromise.catch(() => {});
    if (requestId !== streamRequestId) return;
    stopSingleStream();
    resetLiveVideoLayout(true);
    hideError();

    let stream;
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
        throw new Error("この環境ではカメラを利用できません。画像を選択してください。");
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30, max: 30 },
            advanced: [{ focusMode: "continuous" }, { exposureMode: "continuous" }]
          },
          audio: false
        });
      } catch (error) {
        if (error?.name !== "OverconstrainedError" && error?.name !== "TypeError") throw error;
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, max: 30 }
          },
          audio: false
        });
      }
    } catch (error) {
      if (requestId === streamRequestId && showStartError && !isCapturedPreview) {
        console.error("ガイド枠カメラを起動できませんでした:", error);
        showError("カメラを起動できませんでした。カメラの使用を許可してから、もう一度お試しください。");
      } else {
        console.error("ガイド枠カメラの再起動に失敗しました:", error);
      }
      return;
    }

    try {
      const videoTrack = stream.getVideoTracks()[0];
      const capabilities = videoTrack?.getCapabilities?.();
      const continuousFocus = capabilities?.focusMode?.includes("continuous");
      const continuousExposure = capabilities?.exposureMode?.includes("continuous");
      const cameraAdvanced = [
        ...(continuousFocus ? [{ focusMode: "continuous" }] : []),
        ...(continuousExposure ? [{ exposureMode: "continuous" }] : [])
      ];
      if (cameraAdvanced.length && videoTrack?.applyConstraints) {
        try {
          await videoTrack.applyConstraints({ advanced: cameraAdvanced });
        } catch (error) {
          console.info("Continuous camera focus/exposure is unavailable:", error?.name || error);
        }
      }
      const modal = document.getElementById("single-guide-modal");
      if (requestId !== streamRequestId || !modal || modal.classList.contains("hidden")) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      singleStream = stream;
      const metadataReady = waitForVideoMetadata(video, stream);
      video.srcObject = stream;
      resetLiveVideoLayout(true);
      await video.play();
      if (!await metadataReady) {
        throw new Error("カメラ映像のサイズを取得できませんでした。");
      }
      if (requestId !== streamRequestId || modal.classList.contains("hidden")) return;
      resetLiveVideoLayout(true);
      video.getBoundingClientRect();
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      if (requestId === streamRequestId && !modal.classList.contains("hidden")) {
        resetLiveVideoLayout(true);
        resetGuideCameraLayers();
      }
    } catch (error) {
      if (requestId === streamRequestId) {
        stopSingleStream();
        console.error("ガイド枠カメラ映像の準備に失敗しました:", error);
      }
    }
  }

  function forceCloseModal() {
    streamRequestId += 1;
    captureRequestId += 1;
    stopCameraDebugPanel();
    stopSingleStream();
    window.__cardFrameDetector?.stopLoop?.();
    resetModalInteractionState();
    setLiveView(false);
    const modal = document.getElementById("single-guide-modal");
    if (modal) {
      modal.classList.remove("is-captured-preview");
      modal.classList.add("hidden");
      modal.style.setProperty("display", "none", "important");
      modal.style.setProperty("visibility", "hidden", "important");
    }
    document.body.style.overflow = "";
  }

  window.openSingleGuideCam = async function (mode, options = {}) {
    video = getVideoElement();
    window.SmartCardScanner?.close?.();
    streamRequestId += 1;
    captureRequestId += 1;
    resetModalInteractionState();
    document.getElementById("single-guide-modal")?.classList.remove("is-captured-preview");
    singleMode = mode || "post";
    singleModeOptions = options && typeof options === "object" ? options : {};
    window.__singleGuideMode = singleMode;
    window.__singleGuideSide = singleModeOptions.side === "back"
      || /(?:^|[-_])back(?:$|[-_])/i.test(String(singleMode))
      ? "back"
      : "front";
    window.__presetGuideBoxes = null;
    const bulkOv = document.getElementById("guide-cam-ov");
    if (bulkOv) bulkOv.innerHTML = "";
    const inlineCam = document.getElementById("inline-guide-cam-box");
    if (inlineCam && window.exchangeStyle === "single") inlineCam.style.display = "none";
    const singleFrame = document.getElementById("single-guide-frame");
    if (singleFrame) {
      singleFrame.style.aspectRatio = "55 / 85";
      singleFrame.querySelectorAll("[data-bulk-guide],[data-g]").forEach((el) => el.remove());
      if (!singleFrame.querySelector("span")) {
        singleFrame.innerHTML = '<span aria-hidden="true" style="display:none!important;">枠内に合わせると自動撮影</span>';
      }
    }

    const modal = forceShowSingleGuideModal();
    if (!modal) return;
    startCameraDebugPanel();
    resetGuideCameraLayers();
    hideError();
    resetLiveVideoLayout(true);
    const snapButton = document.getElementById("single-guide-snap");
    if (snapButton) snapButton.disabled = false;
    syncFallbackLabel();
    const fallback = document.getElementById("single-guide-fallback");
    if (fallback) setVisible(fallback, supportsImageFallback(), "inline-flex");
    window.__syncGuideCamShell?.();
    setLiveView(true);
    /* scheduleBackSideLayoutSync disabled */
    await startSingleStream({ showStartError: true });
    window.__cardFrameDetector?.startLoop?.();
  };

  window.closeSingleGuideCam = forceCloseModal;

  function guideShotInputForMode(mode) {
    if (singleModeOptions.inputElement instanceof HTMLInputElement) return singleModeOptions.inputElement;
    if (singleModeOptions.inputId) return document.getElementById(singleModeOptions.inputId);
    if (mode === "mycards") return document.querySelector("input[onchange*='runMyCardsImageSearch']");
    if (mode === "binder") return document.getElementById("digital-binder-files");
    if (mode === "binder-card") return document.getElementById("digital-binder-card-file");
    return document.getElementById("post-photo-input") || document.getElementById("post-camera-input");
  }

  window.chooseSingleGuideFallback = function () {
    const mode = window.__singleGuideMode || singleMode || "post";
    const options = singleModeOptions;
    const onComplete = options.onComplete;
    if (typeof onComplete === "function") {
      const side = window.__singleGuideSide || "front";
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.hidden = true;
      input.addEventListener("change", async () => {
        const file = input.files && input.files[0];
        input.remove();
        if (!file) return;
        try {
          await onComplete(file, { mode, side });
        } catch (error) {
          console.error("ガイド枠カメラのアルバム画像を処理できませんでした:", error);
          window.showToast?.("画像を読み込めませんでした。別の画像を選んでください。", "error");
        }
      }, { once: true });
      input.addEventListener("cancel", () => input.remove(), { once: true });
      document.body.appendChild(input);
      singleModeOptions = {};
      forceCloseModal();
      input.click();
      return;
    }
    const input = guideShotInputForMode(mode);
    if (!input) {
      showError("画像を選択できませんでした。画面を閉じて、もう一度お試しください。");
      return;
    }
    if (mode === "post") window._requestSellAiSearch = true;
    if (mode === "mycards" || mode === "post") window.__guideCamSearch = true;
    singleModeOptions = {};
    forceCloseModal();
    input.click();
  };

  async function dispatchGuideShotFile(file) {
    if (!file) return;
    const mode = window.__singleGuideMode || singleMode || "post";
    const side = window.__singleGuideSide || "front";
    const onComplete = singleModeOptions?.onComplete;
    if (singleModeOptions?.imageSearch === true
      || mode === "image-search"
      || mode === "listing-image-search") {
      if (typeof window.runListingImageSearch !== "function") {
        const error = new Error("画像検索を起動できません。画面を再読み込みしてください。");
        showDeliveryError(error.message, error);
        return;
      }
      const searchPromise = window.runListingImageSearch(file);
      singleModeOptions = {};
      forceCloseModal();
      Promise.resolve(searchPromise).catch((error) => {
        console.error("ガイド枠カメラ画像からの検索に失敗しました:", error);
        window.showToast?.(error.message || "画像検索に失敗しました。", "error");
      });
      return;
    }
    if (typeof onComplete === "function") {
      try {
        await onComplete(file, { mode, side });
      } catch (error) {
        showDeliveryError(error.message || "撮影した画像を読み込めませんでした。", error);
        return;
      }
      singleModeOptions = {};
      forceCloseModal();
      return;
    }
    const input = guideShotInputForMode(mode);
    if (!input) {
      const error = new Error("撮影画像の追加先が見つかりません。画面を再読み込みして再試行してください。");
      showDeliveryError(error.message, error);
      return;
    }
    if (typeof DataTransfer !== "function") {
      const error = new Error("このブラウザでは撮影画像を追加できません。別のブラウザで再試行してください。");
      showDeliveryError(error.message, error);
      return;
    }
    const dt = new DataTransfer();
    dt.items.add(file);
    window.__fromGuide = true;
    if (mode === "mycards" || mode === "post") window.__guideCamSearch = true;
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    singleModeOptions = {};
    forceCloseModal();
  }

  window.__dispatchGuideShotFile = dispatchGuideShotFile;

  function createBoundedJpeg(source, sourceWidth, sourceHeight, brightness) {
    const scale = Math.min(1, MAX_CAPTURE_EDGE / Math.max(sourceWidth, sourceHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("写真を描画できませんでした。");
    context.filter = "brightness(" + brightness + "%) contrast(104%)";
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function canvasToJpeg(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("写真データを作成できませんでした。"));
      }, "image/jpeg", 0.9);
    });
  }

  function hasVisibleVideoFrame(video) {
    if (!video) return false;
    const sample = document.createElement("canvas");
    sample.width = 32;
    sample.height = 32;
    const context = sample.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(video, 0, 0, sample.width, sample.height);
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
    let visiblePixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) visiblePixels += 1;
    }
    return visiblePixels > sample.width * sample.height * 0.01;
  }

  function isValidQuad(corners) {
    return Array.isArray(corners) && corners.length === 4
      && corners.every((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y)
        && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1);
  }

  async function createCapturedPhoto(video, frame, brightness) {
    if (!video) throw new Error("カメラ映像を取得できませんでした。");
    let outputCanvas;
    const autoCapture = window.__singleGuideAutoCapture === true;
    const quadCache = window.__singleGuideQuadCache;
    const autoFrame = window.__autoCaptureFrame || (autoCapture ? quadCache?.frame : null);
    const cachedAt = Number(quadCache?.capturedAt);
    const cacheIsRecent = Number.isFinite(cachedAt)
      && performance.now() - cachedAt <= 1500;
    const corners = autoFrame && isValidQuad(quadCache?.corners)
      ? quadCache.corners.map((point) => ({ ...point }))
      : isValidQuad(window.__detectedCardCorners)
        ? window.__detectedCardCorners.map((point) => ({ ...point }))
        : cacheIsRecent && isValidQuad(quadCache?.corners)
          ? quadCache.corners.map((point) => ({ ...point }))
          : null;
    const source = autoFrame || video;
    if (corners && typeof window.__warpCardFromVideo === "function") {
      try {
        const warped = window.__warpCardFromVideo(source, corners, brightness);
        if (warped && warped.width > 0 && warped.height > 0) {
          outputCanvas = createBoundedJpeg(warped, warped.width, warped.height, 100);
        } else {
          throw new Error("4点座標からカードを切り抜けませんでした。");
        }
      } catch (error) {
        console.warn("perspective warp failed:", error);
        throw error;
      }
    }

    if (!outputCanvas) {
      if (autoCapture) {
        window.__autoCaptureFrame = null;
        throw new Error("カードの4点座標を取得できませんでした。カードを枠に合わせて撮り直してください。");
      }
      const videoRect = video.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      const sourceWidth = video.videoWidth;
      const sourceHeight = video.videoHeight;
      if (!(videoRect.width > 0 && videoRect.height > 0 && sourceWidth > 0 && sourceHeight > 0)) {
        throw new Error("カメラ映像のサイズを読み取れませんでした。");
      }
      const coverScale = Math.max(
        videoRect.width / sourceWidth,
        videoRect.height / sourceHeight
      );
      const renderedWidth = sourceWidth * coverScale;
      const renderedHeight = sourceHeight * coverScale;
      const cropOffsetX = (videoRect.width - renderedWidth) / 2;
      const cropOffsetY = (videoRect.height - renderedHeight) / 2;
      const frameStyle = window.getComputedStyle(frame);
      const borderLeft = parseFloat(frameStyle.borderLeftWidth) || 0;
      const borderRight = parseFloat(frameStyle.borderRightWidth) || 0;
      const borderTop = parseFloat(frameStyle.borderTopWidth) || 0;
      const borderBottom = parseFloat(frameStyle.borderBottomWidth) || 0;
      const frameX = frameRect.left - videoRect.left + borderLeft;
      const frameY = frameRect.top - videoRect.top + borderTop;
      const frameWidth = Math.max(0, frameRect.width - borderLeft - borderRight);
      const frameHeight = Math.max(0, frameRect.height - borderTop - borderBottom);
      const sx = Math.max(0, Math.min(sourceWidth, (frameX - cropOffsetX) / coverScale));
      const sy = Math.max(0, Math.min(sourceHeight, (frameY - cropOffsetY) / coverScale));
      const ex = Math.max(0, Math.min(sourceWidth, (frameX + frameWidth - cropOffsetX) / coverScale));
      const ey = Math.max(0, Math.min(sourceHeight, (frameY + frameHeight - cropOffsetY) / coverScale));
      const sw = ex - sx;
      const sh = ey - sy;
      if (!(sw > 0 && sh > 0)) throw new Error("撮影範囲を読み取れませんでした。");

      const scale = Math.min(1, MAX_CAPTURE_EDGE / Math.max(sw, sh));
      outputCanvas = document.createElement("canvas");
      outputCanvas.width = Math.max(1, Math.round(sw * scale));
      outputCanvas.height = Math.max(1, Math.round(sh * scale));
      const context = outputCanvas.getContext("2d");
      if (!context) throw new Error("写真を描画できませんでした。");
      context.filter = "brightness(" + brightness + "%) contrast(104%)";
      context.drawImage(source, sx, sy, sw, sh, 0, 0, outputCanvas.width, outputCanvas.height);
    }

    try {
      return await canvasToJpeg(outputCanvas);
    } finally {
      window.__autoCaptureFrame = null;
      window.__singleGuideAutoCapture = false;
    }
  }

  window.snapSingleGuideCam = async function () {
    video = getVideoElement();
    const frame = document.getElementById("single-guide-frame");
    const brightnessInput = document.getElementById("single-cam-bright");
    const snapButton = document.getElementById("single-guide-snap");
    if (captureInProgress) return;
    if (!video || !frame || video.readyState < 2 || video.videoWidth <= 0) {
      showError("カメラ映像の準備ができていません。映像が表示されてから撮影してください。");
      return;
    }

    captureInProgress = true;
    const requestId = ++captureRequestId;
    if (snapButton) snapButton.disabled = true;
    hideError();
    let jpegPromise = null;
    try {
      if (!hasVisibleVideoFrame(video)) {
        showError("カメラ映像がまだ表示されていません。映像が表示されてから撮影してください。");
        return;
      }
      jpegPromise = createCapturedPhoto(video, frame, brightnessInput ? brightnessInput.value : 110);
      capturePromise = jpegPromise;
      const blob = await jpegPromise;
      if (requestId !== captureRequestId) return;
      const file = new File([blob], "single_guide_card.jpg", { type: "image/jpeg" });
      clearPreview();
      pendingCapture = file;
      previewUrl = URL.createObjectURL(blob);
      const preview = document.getElementById("single-guide-preview");
      if (!preview) throw new Error("写真プレビューを表示できませんでした。");
      preview.src = previewUrl;
      isCapturedPreview = true;
      window.__singleGuideCapturedPreview = true;
      stopSingleStream();
      setVisible(preview, true);
      setLiveView(false);
      const videoOverlay = document.getElementById("card-auto-detect-overlay");
      if (videoOverlay) {
        videoOverlay.style.setProperty("display", "none", "important");
        videoOverlay.style.setProperty("visibility", "hidden", "important");
      }
      if (video) {
        video.style.setProperty("display", "none", "important");
        video.style.setProperty("pointer-events", "none", "important");
      }
      preview.style.setProperty("display", "block", "important");
      preview.style.setProperty("visibility", "visible", "important");
      preview.style.setProperty("z-index", "20", "important");
      const snap = document.getElementById("single-guide-snap");
      if (snap) {
        snap.style.setProperty("display", "none", "important");
        snap.style.setProperty("pointer-events", "none", "important");
      }
      const actions = document.getElementById("single-guide-preview-actions");
      if (actions) {
        setPreviewActions("preview");
        actions.style.setProperty("display", "flex", "important");
        actions.style.setProperty("z-index", "50", "important");
        actions.style.setProperty("pointer-events", "auto", "important");
      }
    } catch (error) {
      if (requestId === captureRequestId) {
        console.error("ガイド枠写真の撮影に失敗しました:", error);
        showError(error.message || "写真を撮影できませんでした。もう一度お試しください。");
      }
    } finally {
      if (jpegPromise && capturePromise === jpegPromise) capturePromise = null;
      if (requestId === captureRequestId) {
        captureInProgress = false;
        if (snapButton) snapButton.disabled = false;
      }
      window.__autoCaptureFrame = null;
      window.__singleGuideAutoCapture = false;
    }
  };

  window.useSingleGuidePhoto = async function () {
    if (isSubmitting) return;
    isSubmitting = true;
    document.querySelectorAll("#single-guide-preview-actions button")
      .forEach((button) => { button.disabled = true; });
    try {
      if (!pendingCapture) throw new Error("撮影データがありません。撮り直してください。");
      await dispatchGuideShotFile(pendingCapture);
    } catch (error) {
      showDeliveryError(error.message || "撮影画像の追加に失敗しました。", error);
    } finally {
      isSubmitting = false;
      document.querySelectorAll("#single-guide-preview-actions button").forEach((button) => { button.disabled = false; });
    }
  };

  window.retakeSingleGuidePhoto = async function () {
    if (isSubmitting) return;
    if (capturePromise) await capturePromise.catch((error) => {
      console.warn("Capture cleanup before retake failed:", error?.message || error);
    });
    captureRequestId += 1;
    captureInProgress = false;
    isCapturedPreview = false;
    startCameraDebugPanel();
    window.__singleGuideCapturedPreview = false;
    document.getElementById("single-guide-modal")?.classList.remove("is-captured-preview");
    const snapButton = document.getElementById("single-guide-snap");
    if (snapButton) snapButton.disabled = false;
    clearPreview();
    hideError();
    const preview = document.getElementById("single-guide-preview");
    if (preview) {
      preview.classList.add("hidden");
      preview.style.setProperty("display", "none", "important");
      preview.style.setProperty("visibility", "hidden", "important");
    }
    setLiveView(true);
    pinFullscreenCameraLayer(true);
    await startSingleStream();
    pinFullscreenCameraLayer(true);
    scheduleFullscreenCameraLayerSync();
    /* scheduleBackSideLayoutSync disabled */
    video = getVideoElement();
    if (video?.paused) {
      try {
        await video.play();
      } catch (error) {
        console.error("ガイド枠カメラの再生を再開できませんでした:", error);
      }
    }
    window.__detectedCardNormBox = null;
    window.__detectedCardCorners = null;
    window.__autoCaptureFrame = null;
    window.__cardFrameDetector?.startLoop?.();
    scheduleFullscreenCameraLayerSync();
  };

  window.__pinSingleGuideCameraLayer = pinFullscreenCameraLayer;
  window.__scheduleSingleGuideCameraLayerSync = scheduleFullscreenCameraLayerSync;

  const modal = document.getElementById("single-guide-modal");
  if (modal && modal.dataset.singleGuideActionsBound !== "1") {
    modal.dataset.singleGuideActionsBound = "1";
    modal.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const action = target.closest("[data-single-guide-action]");
      if (!action || !modal.contains(action)) return;
      event.preventDefault();
      if (action.dataset.singleGuideAction === "use") {
        Promise.resolve(window.useSingleGuidePhoto?.()).catch((error) => {
          console.error("撮影した写真を使用できませんでした:", error);
          window.showToast?.("撮影した写真を使用できませんでした。", "error");
        });
      } else if (action.dataset.singleGuideAction === "retake") {
        Promise.resolve(window.retakeSingleGuidePhoto?.()).catch((error) => {
          console.error("カメラを再開できませんでした:", error);
          window.showToast?.("カメラを再開できませんでした。", "error");
        });
      }
    });
  }
})();

window.forceCloseSingleGuideModal = function () {
  if (typeof window.closeSingleGuideCam === "function") {
    window.closeSingleGuideCam();
    return;
  }
  const modal = document.getElementById("single-guide-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.style.setProperty("display", "none", "important");
    modal.style.setProperty("visibility", "hidden", "important");
  }
};

if (document.documentElement.dataset.singleGuideCloseBound !== "1") {
  document.documentElement.dataset.singleGuideCloseBound = "1";
  document.addEventListener("click", function (event) {
    const modal = document.getElementById("single-guide-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest("button, [role='button'], a, span");
    if (!button || !modal.contains(button)) return;
    const text = (button.textContent || "").trim();
    const onclick = (button.getAttribute("onclick") || "") + " " + (button.id || "") + " " + (button.className || "");
    if (["×", "✕", "✖", "閉じる", "戻る"].includes(text) || /close/i.test(onclick)) {
      window.closeSingleGuideCam();
    }
  }, true);
}


