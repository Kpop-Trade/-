(function () {
  if (window.__hqFixed) return;
  window.__hqFixed = true;

  const load = (s) =>
    new Promise((r, j) => {
      if (document.querySelector(`script[src="${s}"]`)) return r();
      const e = document.createElement("script");
      e.src = s;
      e.onload = r;
      e.onerror = j;
      document.head.appendChild(e);
    });

  const pinOf = (id) => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const s = String(id || "KPOP-TRADE-SECURE");
    let h1 = 2166136261, h2 = 16777619;
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619);
      h2 = Math.imul(h2 ^ (s.charCodeAt(i) + i * 17), 2246822519);
    }
    let raw = "";
    let seed = (Math.abs(h1) ^ Math.abs(h2)) >>> 0;
    for (let i = 0; i < 12; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw += chars[seed % chars.length];
    }
    return raw.slice(0, 4) + "-" + raw.slice(4, 8) + "-" + raw.slice(8, 12);
  };

  const roomIdOf = () => {
    const m = document.getElementById("room-modal");
    return (
      (window.currentTrade && window.currentTrade.id) ||
      (m && (m.dataset.roomId || m.dataset.tradeId)) ||
      window.currentRoomId ||
      window.activeTradeId ||
      (document.getElementById("room-title")?.textContent || "").trim() ||
      "KPOP"
    );
  };

  let stream = null;
  let timer = null;

  function stopCam() {
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    document.getElementById("hq-cam-box")?.classList.add("hidden");
  }

  async function drawQR() {
    const rid = roomIdOf();
    const pin = pinOf(rid);
    const pinEl = document.getElementById("hq-pin");
    if (pinEl) pinEl.textContent = pin;

    const data = JSON.stringify({ app: "kpop-trade", type: "handover", roomId: rid, pin });
    const w = document.getElementById("hq-qr");
    if (!w) return;
    w.innerHTML = `<span class="text-xs text-slate-400">QR生成中...</span>`;
    try {
      await load("https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js");
      w.innerHTML = "";
      const c = document.createElement("canvas");
      await window.QRCode.toCanvas(c, data, { width: 160, margin: 1 });
      w.appendChild(c);
    } catch {
      w.innerHTML = `<img alt="QR" class="w-40 h-40" src="https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(data)}" />`;
    }
  }

  async function finishHandover(rid) {
    stopCam();
    const m = document.getElementById("hq-msg");
    if (m) {
      m.textContent = "✅ 手渡し確認完了！取引成立です";
      m.classList.remove("hidden");
    }
    try {
      const db = window.db || (window.firebase && window.firebase.firestore && window.firebase.firestore());
      if (db && rid && typeof db.collection === "function") {
        await db.collection("trades").doc(rid).set(
          { handoverCompleted: true, handoverMethod: "handover", status: "completed", completedAt: new Date() },
          { merge: true }
        );
      }
    } catch {}
    const inp = document.getElementById("room-input");
    const snd = document.getElementById("room-send");
    if (inp && snd) {
      inp.value = "🤝【手渡しQR確認完了】対面での受け渡しが成立しました！";
      snd.click();
    }
  }

  // イベント委譲で「開く」「タブ切替」「カメラ」「成立」を確実に反応させる
  document.addEventListener("click", async (e) => {
    const t = e.target;

    if (t.closest("#hq-toggle")) {
      const b = document.getElementById("hq-body");
      const btn = document.getElementById("hq-toggle");
      if (!b || !btn) return;
      const open = b.classList.contains("hidden");
      b.classList.toggle("hidden");
      btn.textContent = open ? "閉じる" : "開く";
      if (open) void drawQR();
      else stopCam();
      return;
    }

    if (t.closest("#hq-tab-s")) {
      stopCam();
      document.getElementById("hq-view-s")?.classList.remove("hidden");
      document.getElementById("hq-view-b")?.classList.add("hidden");
      document.getElementById("hq-tab-s").className = "py-1.5 rounded-full text-xs font-extrabold bg-white shadow-sm text-slate-900";
      document.getElementById("hq-tab-b").className = "py-1.5 rounded-full text-xs font-bold text-slate-500";
      void drawQR();
      return;
    }

    if (t.closest("#hq-tab-b")) {
      document.getElementById("hq-view-b")?.classList.remove("hidden");
      document.getElementById("hq-view-s")?.classList.add("hidden");
      document.getElementById("hq-tab-b").className = "py-1.5 rounded-full text-xs font-extrabold bg-white shadow-sm text-slate-900";
      document.getElementById("hq-tab-s").className = "py-1.5 rounded-full text-xs font-bold text-slate-500";
      return;
    }

    if (t.closest("#hq-stop")) {
      stopCam();
      return;
    }

    if (t.closest("#hq-ok")) {
      const rid = roomIdOf();
      const norm = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const val = norm(document.getElementById("hq-in")?.value);
      if (val && val === norm(pinOf(rid))) {
        await finishHandover(rid);
      } else {
        alert("確認コードが一致しません。出品側画面の6桁を確認してください。");
      }
      return;
    }

    if (t.closest("#hq-scan")) {
      try {
        await load("https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js");
        const v = document.getElementById("hq-vid");
        if (!v) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        v.srcObject = stream;
        await v.play();
        document.getElementById("hq-cam-box")?.classList.remove("hidden");
        const c = document.createElement("canvas");
        const x = c.getContext("2d");
        timer = setInterval(() => {
          if (v.readyState !== v.HAVE_ENOUGH_DATA || !x) return;
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          x.drawImage(v, 0, 0, c.width, c.height);
          const q = window.jsQR?.(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
          if (q?.data) {
            try {
              const d = JSON.parse(q.data);
              const rid = roomIdOf();
              if (d.app === "kpop-trade" && d.pin === pinOf(rid)) {
                void finishHandover(rid);
              }
            } catch {}
          }
        }, 280);
      } catch {
        alert("カメラを起動できませんでした。下の6桁確認コードを入力してください。");
      }
    }
  });
})();
