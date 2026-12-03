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
  let drawing = false, draggingText = false, draggingImg = false;
  let lastX = 0, lastY = 0;

  function ensureModal(){
    if(document.getElementById("pe-modal")) return;
    const m = document.createElement("div");
    m.id = "pe-modal";
    m.className = "hidden fixed inset-0 z-[9999] bg-black/85 backdrop-blur-sm flex flex-col justify-between p-4 text-white";
    m.innerHTML = `
      <div class="flex items-center justify-between">
        <button type="button" id="pe-cancel" class="px-3 py-1.5 rounded-full bg-white/15 text-xs font-bold">キャンセル</button>
        <div class="text-xs font-extrabold">✏️ 出品写真の編集</div>
        <button type="button" id="pe-save" class="px-4 py-1.5 rounded-full bg-white text-black text-xs font-extrabold">完了</button>
      </div>

      <div class="my-auto flex flex-col items-center">
        <canvas id="pe-canvas" width="720" height="720" class="w-full max-w-[340px] aspect-square rounded-2xl bg-neutral-900 border border-white/20 touch-none shadow-2xl"></canvas>
        <div class="mt-2 text-[11px] text-white/70">指でドラッグして位置調整 / テキスト移動</div>
      </div>

      <div class="space-y-2.5 bg-neutral-900/95 p-3.5 rounded-3xl border border-white/10">
        <!-- テキスト入力バー -->
        <div class="flex gap-1.5">
          <input id="pe-text-in" type="text" placeholder="文字を入力（例：@ID / 譲 / 求 / 12.03）" class="flex-1 px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-xs text-white placeholder-white/50 font-bold" />
          <select id="pe-text-color" class="px-2 py-2 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white">
            <option value="#ffffff" class="text-black">白文字</option>
            <option value="#111111" class="text-black">黒文字</option>
            <option value="#ff2d55" class="text-black">ピンク</option>
            <option value="#ffcc00" class="text-black">イエロー</option>
          </select>
          <button type="button" id="pe-add-text" class="px-3 py-2 rounded-xl bg-white text-black text-xs font-extrabold shrink-0">＋文字</button>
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
          <input id="pe-zoom" type="range" min="0.8" max="2.5" step="0.05" value="1" class="flex-1 accent-white" />
        </div>
      </div>
    `;
    document.body.appendChild(m);

    const canvas = document.getElementById("pe-canvas");
    const ctx = canvas.getContext("2d");

    function render(){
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
      texts.forEach(t => {
        ctx.save();
        ctx.font = "900 42px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 7;
        ctx.strokeStyle = t.color === "#111111" ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.75)";
        ctx.strokeText(t.text, t.x, t.y);
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, t.x, t.y);
        ctx.restore();
      });
    }

    function getPos(e){
      const rect = canvas.getBoundingClientRect();
      const touch = e.touches ? e.touches[0] : e;
      return {
        x: ((touch.clientX - rect.left) / rect.width) * canvas.width,
        y: ((touch.clientY - rect.top) / rect.height) * canvas.height
      };
    }

    canvas.addEventListener("pointerdown", e => {
      const p = getPos(e);
      lastX = p.x; lastY = p.y;
      // テキストの上をタップしたか判定
      activeTextIdx = -1;
      for(let i = texts.length - 1; i >= 0; i--){
        if(Math.abs(p.x - texts[i].x) < 150 && Math.abs(p.y - texts[i].y) < 45){
          activeTextIdx = i;
          draggingText = true;
          return;
        }
      }
      if(penMode){
        drawing = true;
        strokes.push({ color: penColor, pts: [p] });
      } else {
        draggingImg = true;
      }
    });

    canvas.addEventListener("pointermove", e => {
      if(!drawing && !draggingText && !draggingImg) return;
      const p = getPos(e);
      if(draggingText && activeTextIdx >= 0){
        texts[activeTextIdx].x += (p.x - lastX);
        texts[activeTextIdx].y += (p.y - lastY);
      } else if(drawing){
        strokes[strokes.length - 1].pts.push(p);
      } else if(draggingImg){
        offX += (p.x - lastX);
        offY += (p.y - lastY);
      }
      lastX = p.x; lastY = p.y;
      render();
    });

    window.addEventListener("pointerup", () => { drawing = false; draggingText = false; draggingImg = false; });

    document.getElementById("pe-add-text").onclick = () => {
      const inp = document.getElementById("pe-text-in");
      const val = (inp.value || "").trim();
      if(!val) return;
      const color = document.getElementById("pe-text-color").value;
      texts.push({ text: val, x: 360, y: 360 + (texts.length * 48) % 200, color });
      inp.value = "";
      penMode = false;
      document.getElementById("pe-pen").classList.remove("bg-pink-600");
      render();
    };

    document.getElementById("pe-rot").onclick = () => { rot = (rot + 90) % 360; render(); };
    document.getElementById("pe-bright").onclick = () => { bright = bright >= 130 ? 100 : bright + 15; render(); };
    document.getElementById("pe-pen").onclick = function(){
      penMode = !penMode;
      this.classList.toggle("bg-pink-600", penMode);
    };
    document.getElementById("pe-zoom").oninput = function(){ zoom = parseFloat(this.value); render(); };
    document.getElementById("pe-undo").onclick = () => {
      if(texts.length) texts.pop();
      else if(strokes.length) strokes.pop();
      render();
    };
    document.getElementById("pe-reset").onclick = () => {
      rot = 0; zoom = 1; offX = 0; offY = 0; bright = 100; strokes = []; texts = [];
      document.getElementById("pe-zoom").value = "1";
      render();
    };
    document.getElementById("pe-cancel").onclick = () => m.classList.add("hidden");

    document.getElementById("pe-save").onclick = () => {
      canvas.toBlob(blob => {
        if(blob && targetInput){
          const file = new File([blob], "edited_card.jpg", { type: "image/jpeg" });
          const dt = new DataTransfer();
          dt.items.add(file);
          targetInput.files = dt.files;
          targetInput.dispatchEvent(new Event("change", { bubbles: true }));
        }
        m.classList.add("hidden");
      }, "image/jpeg", 0.92);
    };

    window.__openPhotoEditor = (file, inputEl) => {
      targetInput = inputEl;
      rot = 0; zoom = 1; offX = 0; offY = 0; bright = 100; strokes = []; texts = [];
      document.getElementById("pe-zoom").value = "1";
      const reader = new FileReader();
      reader.onload = ev => {
        const img = new Image();
        img.onload = () => {
          baseImg = img;
          m.classList.remove("hidden");
          render();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    };
  }

  // 出品モーダル内のファイル選択時に「✏️ 写真を編集する（文字入れ・回転・隠しペン）」ボタンを表示
  document.addEventListener("change", e => {
    const inp = e.target;
    if(!inp || inp.type !== "file" || !inp.files || !inp.files[0]) return;
    if(!inp.closest("#post-modal, #post-modal-sheet, #post-modal-body")) return;
    ensureModal();

    let btn = document.getElementById("open-photo-editor-btn");
    if(!btn){
      btn = document.createElement("button");
      btn.type = "button";
      btn.id = "open-photo-editor-btn";
      btn.className = "w-full py-2.5 px-4 my-2 rounded-2xl bg-neutral-900 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition";
      btn.innerHTML = "<span>✏️ 写真を編集する（テキスト入力・回転・隠しペン）</span>";
      inp.parentElement?.appendChild(btn);
    }
    const currentFile = inp.files[0];
    btn.onclick = () => window.__openPhotoEditor(currentFile, inp);
  }, true);

  window.addEventListener("DOMContentLoaded", ensureModal);
})();
