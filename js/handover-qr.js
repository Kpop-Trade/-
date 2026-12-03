(function () {
  if (window.__hqFixedV4) return;
  window.__hqFixedV4 = true;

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

  const getTrade = () => window.currentTrade || window.activeTrade || {};
  const getUid = () =>
    (window.currentUser && (window.currentUser.uid || window.currentUser.id)) ||
    (window.auth && window.auth.currentUser && window.auth.currentUser.uid) ||
    localStorage.getItem("uid") ||
    "";

  const roomIdOf = () => {
    const t = getTrade();
    const m = document.getElementById("room-modal");
    return (
      t.id ||
      t.tradeId ||
      (m && (m.dataset.roomId || m.dataset.tradeId)) ||
      window.currentRoomId ||
      window.activeTradeId ||
      (document.getElementById("room-title")?.textContent || "").trim() ||
      "KPOP"
    );
  };

  let stream = null;
  let timer = null;
  let selectedMode = null; // "seller" (QR表示) | "buyer" (カメラ読取)

  function stopCam() {
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    document.getElementById("hq-cam-box")?.classList.add("hidden");
  }

  function detectInitialRole() {
    const t = getTrade();
    const uid = String(getUid() || "").trim();
    const owner = String(t.ownerId || t.sellerId || t.creatorId || t.userId || "").trim();
    const applicant = String(t.applicantId || t.buyerId || "").trim();
    if (uid && owner) return uid === owner ? "seller" : "buyer";
    if (uid && applicant) return uid === applicant ? "buyer" : "seller";
    // フォールバック：画面内のテキストから「出品者」判定
    const infoTxt = document.getElementById("room-info")?.textContent || "";
    if (infoTxt.includes("あなたの出品")) return "seller";
    return "seller"; // デフォルトはまずQR表示側を見せる
  }

  function renderMode(mode) {
    selectedMode = mode;
    const sellerView = document.getElementById("hq-view-s");
    const buyerView = document.getElementById("hq-view-b");
    if (!sellerView || !buyerView) return;

    // わかりやすい切り替えバーを必ず上部に用意
    const body = document.getElementById("hq-body");
    if (body && !document.getElementById("hq-mode-bar")) {
      const bar = document.createElement("div");
      bar.id = "hq-mode-bar";
      bar.className = "grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 mb-3";
      bar.innerHTML = `
        <button type="button" id="hq-btn-seller" class="py-2 rounded-lg text-xs font-extrabold transition">📱 QRコードを見せる</button>
        <button type="button" id="hq-btn-buyer" class="py-2 rounded-lg text-xs font-extrabold transition">📷 QRを読み取る</button>
      `;
      body.insertBefore(bar, body.firstChild);
    }

    const btnS = document.getElementById("hq-btn-seller");
    const btnB = document.getElementById("hq-btn-buyer");

    if (mode === "seller") {
      stopCam();
      sellerView.classList.remove("hidden");
      buyerView.classList.add("hidden");
      if (btnS) btnS.className = "py-2 rounded-lg text-xs font-extrabold bg-white text-slate-900 shadow-sm";
      if (btnB) btnB.className = "py-2 rounded-lg text-xs font-bold text-slate-500";
      void drawQR();
    } else {
      buyerView.classList.remove("hidden");
      sellerView.classList.add("hidden");
      if (btnB) btnB.className = "py-2 rounded-lg text-xs font-extrabold bg-white text-slate-900 shadow-sm";
      if (btnS) btnS.className = "py-2 rounded-lg text-xs font-bold text-slate-500";
    }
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
      await window.QRCode.toCanvas(c, data, { width: 168, margin: 1 });
      w.appendChild(c);
    } catch {
      w.innerHTML = `<img alt="QR" class="w-40 h-40" src="https://api.qrserver.com/v1/create-qr-code/?size=168x168&data=${encodeURIComponent(data)}" />`;
    }
  }

  async function finishHandover(rid) {
    stopCam();
    const t = getTrade();
    const ownerId = t.ownerId || t.sellerId || getUid() || "owner";
    const applicantId = t.applicantId || t.buyerId || getUid() || "applicant";

    t.handoverCompleted = true;
    t.handoverMethod = "handover";
    t.status = "completed";
    t.shipped = Object.assign({}, t.shipped, { [ownerId]: true, [applicantId]: true });
    t.received = Object.assign({}, t.received, { [ownerId]: true, [applicantId]: true });

    try {
      if (window.db && rid) {
        const payload = {
          handoverCompleted: true,
          handoverMethod: "handover",
          status: "completed",
          shipped: t.shipped,
          received: t.received,
          completedAt: new Date().toISOString()
        };
        if (typeof window.updateDoc === "function" && typeof window.doc === "function") {
          await window.updateDoc(window.doc(window.db, "trades", rid), payload);
        } else if (typeof window.db.collection === "function") {
          await window.db.collection("trades").doc(rid).set(payload, { merge: true });
        }
      }
    } catch (e) {
      console.warn("Handover Firestore sync:", e);
    }

    if (typeof window.renderRoom === "function") window.renderRoom(t);
    else if (typeof window.updateRoomUI === "function") window.updateRoomUI(t);
    else if (typeof window.openTradeRoom === "function" && rid) window.openTradeRoom(rid);

    const steps = document.getElementById("room-steps");
    if (steps) {
      steps.innerHTML = `
        <div class="px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-extrabold inline-block">
          ✅ 手渡し交換完了（取引成立・評価待ち）
        </div>
      `;
    }
    const actions = document.getElementById("room-actions");
    if (actions) actions.classList.add("hidden");

    const reviewSlot = document.getElementById("room-review-slot");
    if (reviewSlot) {
      reviewSlot.classList.remove("hidden");
      reviewSlot.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    const inp = document.getElementById("room-input");
    const snd = document.getElementById("room-send");
    if (inp && snd) {
      inp.value = "🤝【手渡しQR確認完了】対面での受け渡しが成立しました！評価をお願いします。";
      snd.click();
    }

    if (typeof window.showToast === "function") {
      window.showToast("手渡し交換が完了しました！相手の評価を入力してください");
    }
  }

  document.addEventListener("click", async (e) => {
    const t = e.target;

    if (t.closest("#hq-toggle")) {
      const b = document.getElementById("hq-body");
      const btn = document.getElementById("hq-toggle");
      if (!b || !btn) return;
      const open = b.classList.contains("hidden");
      b.classList.toggle("hidden");
      btn.textContent = open ? "閉じる" : "開く";
      if (open) {
        renderMode(detectInitialRole());
      } else {
        stopCam();
      }
      return;
    }

    if (t.closest("#hq-btn-seller")) {
      renderMode("seller");
      return;
    }

    if (t.closest("#hq-btn-buyer")) {
      renderMode("buyer");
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
        alert("セキュリティコードが一致しません。相手の画面に表示されている12桁を確認してください。");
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
        alert("カメラを起動できませんでした。下の12桁セキュリティコードを入力してください。");
      }
    }
  });
})();
