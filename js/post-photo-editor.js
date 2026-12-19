(function(){
  if(window.__photoEditorLoaded) return;
  window.__photoEditorLoaded = true;

  let targetInput = null;
  let baseImg = null;
  let rot = 0, zoom = 1, offX = 0, offY = 0, bright = 100;
  let strokes = [];
  let texts = [];
  let activeTextIdx = -1;
  let penMode = false, penColor = "#111111";
  let pointerPositions = new Map();
  let gestureMode = "";
  let gestureStart = null;
  let drawingPointerId = null;
  let lastTextTap = null;
  let tapCandidate = null;
  let renderFrame = 0;

  function ensureModal(){
    if(document.getElementById("pe-modal")) return;
    const m = document.createElement("div");
    m.id = "pe-modal";
    m.className = "hidden fixed inset-0 z-[10000] box-border overflow-hidden bg-black/85 backdrop-blur-sm flex flex-col text-white";
    m.style.cssText = "position:fixed;inset:0;z-index:10000;height:100vh;height:100dvh;display:none;flex-direction:column;overflow:hidden;box-sizing:border-box;padding:0";
    m.innerHTML = `
      <div id="pe-header" style="flex:0 0 auto;padding-top:calc(12px + var(--app-safe-top, env(safe-area-inset-top, 0px)));padding-bottom:12px;padding-left:16px;padding-right:16px;display:flex;justify-content:space-between;align-items:center;">
        <div class="flex w-16 justify-start">
          <button type="button" id="pe-cancel" aria-label="編集をキャンセル" class="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-2xl font-bold leading-none">×</button>
        </div>
        <div class="flex-1 text-center text-sm font-extrabold">写真を編集</div>
        <div class="flex w-16 justify-end">
          <button type="button" id="pe-save" class="h-9 w-16 rounded-full bg-[#FF3B30] text-sm font-extrabold text-white shadow-lg active:scale-95">完了</button>
        </div>
      </div>

      <div id="pe-preview-area" class="flex w-full flex-1 min-h-0 flex-col items-center justify-center gap-2 overflow-hidden px-3 py-2" style="flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;overflow:hidden;padding:8px 12px;box-sizing:border-box;">
        <canvas id="pe-canvas" width="720" height="720" class="block w-full max-w-[340px] rounded-2xl border border-white/20 bg-neutral-900 shadow-2xl touch-none" style="height:auto;max-height:100%;aspect-ratio:1 / 1;flex:0 1 auto;"></canvas>
        <div class="shrink-0 text-center text-[11px] text-white/70">文字はタップで選択・再タップで編集／ドラッグ・2本指で移動、拡大、回転</div>
      </div>

      <div id="pe-tools" class="w-full max-w-md box-border self-center space-y-2.5 overflow-x-hidden overflow-y-auto rounded-3xl border border-white/10 bg-neutral-900/95 p-3" style="flex:0 1 auto;min-height:0;max-height:48vh;max-height:48dvh;padding-bottom:calc(12px + var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)));box-sizing:border-box;overscroll-behavior:contain;">
        <!-- テキスト入力バー -->
        <div class="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-1.5">
          <input id="pe-text-in" type="text" placeholder="文字を入力（例：@ID / 譲 / 求 / 12.03）" class="min-w-0 w-full box-border px-3 py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs text-white placeholder-white/50 font-bold" />
          <select id="pe-text-color" aria-label="文字色" class="w-[5.5rem] min-w-0 box-border px-1.5 py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white">
            <option value="#ffffff" class="text-black">白文字</option>
            <option value="#111111" class="text-black">黒文字</option>
            <option value="#ff2d55" class="text-black">ピンク</option>
            <option value="#ffcc00" class="text-black">イエロー</option>
          </select>
        </div>
        <div class="grid grid-cols-3 gap-1.5">
          <select id="pe-text-font" aria-label="フォント" class="min-w-0 box-border px-2 py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white">
            <option value="sans-serif" class="text-black">ゴシック</option>
            <option value="serif" class="text-black">明朝</option>
            <option value="monospace" class="text-black">等幅</option>
            <option value="cursive" class="text-black">手書き風</option>
          </select>
          <select id="pe-text-background" aria-label="文字背景色" class="min-w-0 box-border px-2 py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white">
            <option value="transparent" class="text-black">背景なし</option>
            <option value="#ffffff" class="text-black">白背景</option>
            <option value="#111111" class="text-black">黒背景</option>
            <option value="#0f52ba" class="text-black">青背景</option>
          </select>
          <select id="pe-text-align" aria-label="文字揃え" class="min-w-0 box-border px-2 py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white">
            <option value="center" class="text-black">中央揃え</option>
            <option value="left" class="text-black">左揃え</option>
            <option value="right" class="text-black">右揃え</option>
          </select>
        </div>
        <div class="flex items-center gap-2 text-[11px]">
          <span class="text-white/70 shrink-0">文字サイズ</span>
          <input id="pe-text-size" type="range" min="12" max="160" step="1" value="42" class="flex-1 accent-white" />
          <span id="pe-text-size-value" class="w-8 text-right text-white/70">42</span>
          <button type="button" id="pe-delete-text" aria-label="選択中の文字を削除" class="rounded-lg bg-rose-600/80 px-2.5 py-2 font-bold disabled:opacity-40">🗑</button>
        </div>

        <!-- ツールボタン群 -->
        <div class="grid grid-cols-5 gap-1.5 text-[11px] font-bold">
          <button type="button" id="pe-rot" class="py-2 rounded-xl bg-white/10 active:bg-white/25">🔄 回転</button>
          <button type="button" id="pe-pen" class="py-2 rounded-xl bg-white/10 active:bg-white/25">🖊️ 隠しペン</button>
          <button type="button" id="pe-bright" class="py-2 rounded-xl bg-white/10 active:bg-white/25">☀️ 明るく</button>
          <button type="button" id="pe-undo" class="py-2 rounded-xl bg-white/10 active:bg-white/25">↩️ 戻す</button>
          <button type="button" id="pe-reset" class="py-2 rounded-xl bg-white/10 active:bg-white/25">リセット</button>
        </div>

        <!-- 拡大スライダー -->
        <div class="flex items-center gap-2 text-[11px]">
          <span class="text-white/70 shrink-0">拡大</span>
          <input id="pe-zoom" type="range" min="1" max="4" step="0.05" value="1" class="flex-1 accent-white" />
        </div>
      </div>
    `;
    document.body.appendChild(m);

    const canvas = document.getElementById("pe-canvas");
    const ctx = canvas.getContext("2d");
    m.style.overscrollBehavior = "contain";

    function render(showSelection = true){
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#111111";
      ctx.fillRect(0, 0, W, H);

      if(baseImg){
        ctx.save();
        ctx.filter = `brightness(${bright}%)`;
        ctx.translate(W/2 + offX, H/2 + offY);
        ctx.rotate((rot * Math.PI) / 180);
        const scale = Math.min(W / baseImg.width, H / baseImg.height) * zoom;
        const dw = baseImg.width * scale, dh = baseImg.height * scale;
        ctx.drawImage(baseImg, -dw/2, -dh/2, dw, dh);
        ctx.restore();
      }

      // 隠しペン描画
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      strokes.forEach(s => {
        if(s.pts.length < 2) return;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 26;
        ctx.beginPath();
        ctx.moveTo(s.pts[0].x, s.pts[0].y);
        for(let i=1;i<s.pts.length;i++) ctx.lineTo(s.pts[i].x, s.pts[i].y);
        ctx.stroke();
      });
      ctx.restore();

      // テキスト描画（縁取り付きで見やすく）
      texts.forEach((t, i) => {
        drawText(t, showSelection && i === activeTextIdx);
      });
    }

    function scheduleRender(){
      if(renderFrame) return;
      renderFrame = requestAnimationFrame(() => {
        renderFrame = 0;
        render();
      });
    }

    function getTextBounds(t){
      const size = Math.max(12, Number(t.size) || 42);
      ctx.save();
      ctx.font = `900 ${size}px ${t.fontFamily || "sans-serif"}`;
      const width = Math.min(ctx.measureText(t.text).width, canvas.width - 24);
      ctx.restore();
      const align = t.align || "center";
      const left = align === "left" ? 0 : align === "right" ? -width : -width / 2;
      return { width, height: size * 1.35, padding: 14, size, left };
    }

    function drawText(t, selected = false){
      const bounds = getTextBounds(t);
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.rotate(Number(t.rotation) || 0);
      ctx.font = `900 ${bounds.size}px ${t.fontFamily || "sans-serif"}`;
      ctx.textAlign = t.align || "center";
      ctx.textBaseline = "middle";
      const frameLeft = bounds.left - bounds.padding;
      const frameTop = -bounds.height / 2 - bounds.padding;
      const frameWidth = bounds.width + bounds.padding * 2;
      const frameHeight = bounds.height + bounds.padding * 2;
      if(t.backgroundColor && t.backgroundColor !== "transparent"){
        ctx.fillStyle = t.backgroundColor;
        ctx.fillRect(frameLeft, frameTop, frameWidth, frameHeight);
      }
      ctx.lineWidth = Math.max(3, bounds.size * 0.16);
      ctx.strokeStyle = t.color === "#111111" ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.75)";
      ctx.fillStyle = t.color;
      ctx.strokeText(t.text, 0, 0, canvas.width - 24);
      ctx.fillText(t.text, 0, 0, canvas.width - 24);
      if(selected){
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
        ctx.strokeRect(frameLeft, frameTop, frameWidth, frameHeight);
        const right = frameLeft + frameWidth, bottom = frameTop + frameHeight;
        const corner = Math.min(14, frameWidth / 3, frameHeight / 3);
        ctx.lineWidth = 4;
        ctx.lineCap = "square";
        ctx.beginPath();
        ctx.moveTo(frameLeft, frameTop + corner); ctx.lineTo(frameLeft, frameTop); ctx.lineTo(frameLeft + corner, frameTop);
        ctx.moveTo(right - corner, frameTop); ctx.lineTo(right, frameTop); ctx.lineTo(right, frameTop + corner);
        ctx.moveTo(frameLeft, bottom - corner); ctx.lineTo(frameLeft, bottom); ctx.lineTo(frameLeft + corner, bottom);
        ctx.moveTo(right - corner, bottom); ctx.lineTo(right, bottom); ctx.lineTo(right, bottom - corner);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    function getPos(e){
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * canvas.width,
        y: ((e.clientY - rect.top) / rect.height) * canvas.height
      };
    }

    function hitTestText(p, t){
      const dx = p.x - t.x, dy = p.y - t.y;
      const angle = Number(t.rotation) || 0;
      const localX = dx * Math.cos(angle) + dy * Math.sin(angle);
      const localY = -dx * Math.sin(angle) + dy * Math.cos(angle);
      const bounds = getTextBounds(t);
      return localX >= bounds.left - bounds.padding &&
        localX <= bounds.left + bounds.width + bounds.padding &&
        Math.abs(localY) <= bounds.height / 2 + bounds.padding;
    }

    function midpoint(a, b){
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }

    function pointerPair(){
      return Array.from(pointerPositions.values()).slice(0, 2);
    }

    function pointerDistance(a, b){
      return Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    }

    function normalizeAngle(angle){
      while(angle > Math.PI) angle -= Math.PI * 2;
      while(angle < -Math.PI) angle += Math.PI * 2;
      return angle;
    }

    function imagePointAt(p){
      const dx = p.x - (canvas.width / 2 + offX);
      const dy = p.y - (canvas.height / 2 + offY);
      const angle = (rot * Math.PI) / 180;
      return {
        x: (dx * Math.cos(angle) + dy * Math.sin(angle)) / zoom,
        y: (-dx * Math.sin(angle) + dy * Math.cos(angle)) / zoom
      };
    }

    function setImageZoomAt(nextZoom, p, imagePoint = imagePointAt(p)){
      zoom = Math.max(1, Math.min(4, nextZoom));
      const angle = (rot * Math.PI) / 180;
      const scaledX = imagePoint.x * zoom;
      const scaledY = imagePoint.y * zoom;
      offX = p.x - canvas.width / 2 - (scaledX * Math.cos(angle) - scaledY * Math.sin(angle));
      offY = p.y - canvas.height / 2 - (scaledX * Math.sin(angle) + scaledY * Math.cos(angle));
    }

    function beginPinch(){
      const [a, b] = pointerPair();
      if(!a || !b) return;
      const center = midpoint(a, b);
      const activeText = texts[activeTextIdx];
      gestureMode = "pinch";
      gestureStart = {
        distance: pointerDistance(a, b),
        angle: Math.atan2(b.y - a.y, b.x - a.x),
        center,
        zoom,
        imagePoint: imagePointAt(center),
        textX: activeText ? activeText.x : 0,
        textY: activeText ? activeText.y : 0,
        textSize: activeText ? (Number(activeText.size) || 42) : 0,
        textRotation: activeText ? (Number(activeText.rotation) || 0) : 0
      };
    }

    function resetGestureForPointers(){
      if(pointerPositions.size === 0){
        gestureMode = "";
        gestureStart = null;
        drawingPointerId = null;
        return;
      }
      if(pointerPositions.size >= 2 && !penMode){
        beginPinch();
        return;
      }
      const [pointerId, p] = pointerPositions.entries().next().value;
      gestureStart = { pointerId, x: p.x, y: p.y };
      if(penMode){
        gestureMode = "draw";
        drawingPointerId = pointerId;
      } else {
        gestureMode = activeTextIdx >= 0 ? "text" : "image";
        drawingPointerId = null;
      }
    }

    function onPointerDown(e){
      if(e.cancelable) e.preventDefault();
      if(penMode && pointerPositions.size > 0) return;
      canvas.setPointerCapture(e.pointerId);
      const p = getPos(e);
      pointerPositions.set(e.pointerId, p);
      if(pointerPositions.size === 1){
        if(penMode){
          activeTextIdx = -1;
          tapCandidate = null;
          lastTextTap = null;
          gestureMode = "draw";
          drawingPointerId = e.pointerId;
          strokes.push({ color: penColor, pts: [p] });
          syncTextControls();
        } else {
          const previousActiveTextIdx = activeTextIdx;
          activeTextIdx = -1;
          for(let i = texts.length - 1; i >= 0; i--){
            if(hitTestText(p, texts[i])){
              activeTextIdx = i;
              break;
            }
          }
          gestureMode = activeTextIdx >= 0 ? "text" : "image";
          drawingPointerId = null;
          if(activeTextIdx >= 0){
            const now = performance.now();
            const previousTap = lastTextTap;
            const doubleTap = previousTap && previousTap.index === activeTextIdx &&
              now - previousTap.at <= 450 &&
              Math.hypot(e.clientX - previousTap.x, e.clientY - previousTap.y) <= 24;
            tapCandidate = {
              pointerId: e.pointerId,
              index: activeTextIdx,
              x: e.clientX,
              y: e.clientY,
              shouldFocus: previousActiveTextIdx === activeTextIdx || doubleTap,
              moved: false
            };
            syncTextControls();
          } else {
            tapCandidate = null;
            lastTextTap = null;
            syncTextControls();
          }
        }
        gestureStart = { pointerId: e.pointerId, x: p.x, y: p.y };
      } else if(!penMode){
        tapCandidate = null;
        beginPinch();
      }
      render();
    }

    function onPointerMove(e){
      if(!pointerPositions.has(e.pointerId)) return;
      if(e.cancelable) e.preventDefault();
      if(tapCandidate && tapCandidate.pointerId === e.pointerId &&
        Math.hypot(e.clientX - tapCandidate.x, e.clientY - tapCandidate.y) > 10){
        tapCandidate.moved = true;
      }
      const p = getPos(e);
      pointerPositions.set(e.pointerId, p);
      if(gestureMode === "pinch" && gestureStart){
        const [a, b] = pointerPair();
        if(!a || !b) return;
        const center = midpoint(a, b);
        const ratio = pointerDistance(a, b) / gestureStart.distance;
        if(activeTextIdx >= 0 && texts[activeTextIdx]){
          const text = texts[activeTextIdx];
          text.x = gestureStart.textX + center.x - gestureStart.center.x;
          text.y = gestureStart.textY + center.y - gestureStart.center.y;
          text.size = Math.max(12, Math.min(160, gestureStart.textSize * ratio));
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          const nextRotation = gestureStart.textRotation + normalizeAngle(angle - gestureStart.angle);
          text.rotation = Math.abs(normalizeAngle(nextRotation)) < Math.PI / 60 ? 0 : nextRotation;
          syncTextControls();
        } else {
          setImageZoomAt(gestureStart.zoom * ratio, center, gestureStart.imagePoint);
          document.getElementById("pe-zoom").value = String(zoom);
        }
      } else if(gestureStart && gestureStart.pointerId === e.pointerId){
        const dx = p.x - gestureStart.x, dy = p.y - gestureStart.y;
        if(gestureMode === "text" && activeTextIdx >= 0 && texts[activeTextIdx]){
          texts[activeTextIdx].x += dx;
          texts[activeTextIdx].y += dy;
        } else if(gestureMode === "draw" && drawingPointerId === e.pointerId){
          strokes[strokes.length - 1].pts.push(p);
        } else if(gestureMode === "image"){
          offX += dx;
          offY += dy;
        }
        gestureStart.x = p.x;
        gestureStart.y = p.y;
      }
      scheduleRender();
    }

    function onPointerUp(e){
      if(!pointerPositions.has(e.pointerId)) return;
      let focusTextInput = false;
      if(tapCandidate && tapCandidate.pointerId === e.pointerId){
        const moved = tapCandidate.moved ||
          Math.hypot(e.clientX - tapCandidate.x, e.clientY - tapCandidate.y) > 10;
        if(!moved && e.type === "pointerup"){
          if(tapCandidate.shouldFocus){
            focusTextInput = true;
            lastTextTap = null;
          } else {
            lastTextTap = {
              index: tapCandidate.index,
              at: performance.now(),
              x: e.clientX,
              y: e.clientY
            };
          }
        } else {
          lastTextTap = null;
        }
        tapCandidate = null;
      }
      pointerPositions.delete(e.pointerId);
      resetGestureForPointers();
      render();
      if(focusTextInput) focusSelectedTextInput();
    }

    canvas.style.touchAction = "none";
    canvas.style.userSelect = "none";
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("lostpointercapture", onPointerUp);
    document.getElementById("pe-preview-area").addEventListener("pointerdown", e => {
      if(e.target === canvas || canvas.contains(e.target) || activeTextIdx < 0) return;
      activeTextIdx = -1;
      tapCandidate = null;
      lastTextTap = null;
      syncTextControls();
      render();
    });
    canvas.addEventListener("wheel", e => {
      if(activeTextIdx >= 0 || !baseImg) return;
      if(e.cancelable) e.preventDefault();
      const p = getPos(e);
      const imagePoint = imagePointAt(p);
      setImageZoomAt(zoom * Math.exp(-e.deltaY * 0.0015), p, imagePoint);
      document.getElementById("pe-zoom").value = String(zoom);
      render();
    }, { passive: false });

    function syncTextControls(){
      const text = texts[activeTextIdx];
      const textInput = document.getElementById("pe-text-in");
      const colorControl = document.getElementById("pe-text-color");
      const fontControl = document.getElementById("pe-text-font");
      const backgroundControl = document.getElementById("pe-text-background");
      const alignControl = document.getElementById("pe-text-align");
      const sizeControl = document.getElementById("pe-text-size");
      const sizeValue = document.getElementById("pe-text-size-value");
      const deleteButton = document.getElementById("pe-delete-text");
      if(text){
        if(textInput.value !== text.text) textInput.value = text.text;
        colorControl.value = text.color;
        fontControl.value = text.fontFamily || "sans-serif";
        backgroundControl.value = text.backgroundColor || "transparent";
        alignControl.value = text.align || "center";
        sizeControl.value = String(Math.round(Number(text.size) || 42));
      } else {
        textInput.value = "";
      }
      sizeValue.textContent = sizeControl.value;
      deleteButton.disabled = !text;
    }

    function focusSelectedTextInput(){
      const text = texts[activeTextIdx];
      if(!text) return;
      const textInput = document.getElementById("pe-text-in");
      textInput.focus({ preventScroll: true });
      textInput.select();
    }

    document.getElementById("pe-text-in").addEventListener("input", e => {
      const value = e.target.value;
      let text = texts[activeTextIdx];
      if(!value.trim()){
        if(text){
          texts.splice(activeTextIdx, 1);
          activeTextIdx = -1;
        }
      } else if(text){
        text.text = value;
      } else {
        texts.push({
          text: value,
          x: canvas.width / 2,
          y: canvas.height / 2,
          color: document.getElementById("pe-text-color").value,
          size: Number(document.getElementById("pe-text-size").value) || 42,
          fontFamily: document.getElementById("pe-text-font").value,
          backgroundColor: document.getElementById("pe-text-background").value,
          align: document.getElementById("pe-text-align").value,
          rotation: 0
        });
        activeTextIdx = texts.length - 1;
        penMode = false;
        document.getElementById("pe-pen").classList.remove("bg-pink-600");
      }
      syncTextControls();
      render();
    });
    document.getElementById("pe-text-color").addEventListener("change", e => {
      if(activeTextIdx >= 0 && texts[activeTextIdx]) texts[activeTextIdx].color = e.target.value;
      render();
    });
    document.getElementById("pe-text-font").addEventListener("change", e => {
      if(activeTextIdx >= 0 && texts[activeTextIdx]) texts[activeTextIdx].fontFamily = e.target.value;
      render();
    });
    document.getElementById("pe-text-background").addEventListener("change", e => {
      if(activeTextIdx >= 0 && texts[activeTextIdx]) texts[activeTextIdx].backgroundColor = e.target.value;
      render();
    });
    document.getElementById("pe-text-align").addEventListener("change", e => {
      if(activeTextIdx >= 0 && texts[activeTextIdx]) texts[activeTextIdx].align = e.target.value;
      render();
    });
    document.getElementById("pe-text-size").addEventListener("input", e => {
      document.getElementById("pe-text-size-value").textContent = e.target.value;
      if(activeTextIdx >= 0 && texts[activeTextIdx]) texts[activeTextIdx].size = Number(e.target.value);
      render();
    });
    document.getElementById("pe-delete-text").onclick = () => {
      if(activeTextIdx < 0 || !texts[activeTextIdx]) return;
      texts.splice(activeTextIdx, 1);
      activeTextIdx = -1;
      lastTextTap = null;
      syncTextControls();
      render();
    };

    document.getElementById("pe-rot").onclick = () => { rot = (rot + 90) % 360; render(); };
    document.getElementById("pe-bright").onclick = () => { bright = bright >= 130 ? 100 : bright + 15; render(); };
    document.getElementById("pe-pen").onclick = function(){
      penMode = !penMode;
      this.classList.toggle("bg-pink-600", penMode);
    };
    document.getElementById("pe-zoom").oninput = function(){
      zoom = Math.max(1, Math.min(4, parseFloat(this.value) || 1));
      this.value = String(zoom);
      render();
    };
    document.getElementById("pe-undo").onclick = () => {
      if(texts.length) texts.pop();
      else if(strokes.length) strokes.pop();
      if(activeTextIdx >= texts.length) activeTextIdx = texts.length - 1;
      syncTextControls();
      render();
    };
    document.getElementById("pe-reset").onclick = () => {
      rot = 0; zoom = 1; offX = 0; offY = 0; bright = 100; strokes = []; texts = []; activeTextIdx = -1;
      pointerPositions.clear();
      gestureMode = "";
      gestureStart = null;
      drawingPointerId = null;
      lastTextTap = null;
      tapCandidate = null;
      document.getElementById("pe-text-in").value = "";
      document.getElementById("pe-zoom").value = "1";
      document.getElementById("pe-text-color").value = "#ffffff";
      document.getElementById("pe-text-font").value = "sans-serif";
      document.getElementById("pe-text-background").value = "transparent";
      document.getElementById("pe-text-align").value = "center";
      document.getElementById("pe-text-size").value = "42";
      syncTextControls();
      render();
    };
    function closeEditor(){
      m.classList.add("hidden");
      m.style.display = "none";
      if(renderFrame){
        cancelAnimationFrame(renderFrame);
        renderFrame = 0;
      }
      targetInput = null;
      baseImg = null;
      window.__photoEditorSourceFile = null;
      pointerPositions.clear();
      gestureMode = "";
      gestureStart = null;
      drawingPointerId = null;
      lastTextTap = null;
      tapCandidate = null;
    }

    document.getElementById("pe-cancel").onclick = closeEditor;

    document.getElementById("pe-save").onclick = () => {
      if(!targetInput || !baseImg) {
        window.showToast?.("写真を編集できません。画像を選び直してください。", "error");
        return;
      }
      const input = targetInput;
      const saveButton = document.getElementById("pe-save");
      saveButton.disabled = true;
      render(false);
      try {
        canvas.toBlob(blob => {
          saveButton.disabled = false;
          if(!blob) {
            window.showToast?.("編集した写真を書き出せませんでした。もう一度お試しください。", "error");
            render();
            return;
          }
          try {
            const file = new File([blob], "edited_card.jpg", { type: "image/jpeg" });
            const dt = new DataTransfer();
            dt.items.add(file);
            input.files = dt.files;
            input.dispatchEvent(new Event("change", { bubbles: true }));
            closeEditor();
          } catch(error) {
            console.error("Edited photo could not be applied:", error);
            window.showToast?.("編集した写真を反映できませんでした。もう一度お試しください。", "error");
            render();
          }
        }, "image/jpeg", 0.92);
      } catch(error) {
        saveButton.disabled = false;
        console.error("Edited photo could not be exported:", error);
        window.showToast?.("編集した写真を書き出せませんでした。もう一度お試しください。", "error");
        render();
      }
    };

    window.__openPhotoEditor = (file, inputEl) => {
      targetInput = inputEl;
      window.__photoEditorSourceFile = file;
      rot = 0; zoom = 1; offX = 0; offY = 0; bright = 100; strokes = []; texts = []; activeTextIdx = -1;
      pointerPositions.clear();
      gestureMode = "";
      gestureStart = null;
      drawingPointerId = null;
      lastTextTap = null;
      tapCandidate = null;
      document.getElementById("pe-text-in").value = "";
      document.getElementById("pe-text-color").value = "#ffffff";
      document.getElementById("pe-text-font").value = "sans-serif";
      document.getElementById("pe-text-background").value = "transparent";
      document.getElementById("pe-text-align").value = "center";
      document.getElementById("pe-text-size").value = "42";
      syncTextControls();
      document.getElementById("pe-zoom").value = "1";
      const reader = new FileReader();
      reader.onload = ev => {
        const img = new Image();
        img.onload = () => {
          baseImg = img;
          m.classList.remove("hidden");
          m.style.display = "flex";
          render();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    };
  }

  window.addEventListener("DOMContentLoaded", ensureModal);
})();
