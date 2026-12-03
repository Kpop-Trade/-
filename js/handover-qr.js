(function () {
  if (window.__hqFixedV5) return;
  window.__hqFixedV5 = true;
  const load = (s) => new Promise((r, j) => {
    if (document.querySelector(`script[src="${s}"]`)) return r();
    const e = document.createElement("script"); e.src = s; e.onload = r; e.onerror = j; document.head.appendChild(e);
  });
  const pinOf = (id) => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", s = String(id || "KPOP-TRADE-SECURE");
    let h1 = 2166136261, h2 = 16777619;
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619);
      h2 = Math.imul(h2 ^ (s.charCodeAt(i) + i * 17), 2246822519);
    }
    let raw = "", seed = (Math.abs(h1) ^ Math.abs(h2)) >>> 0;
    for (let i = 0; i < 12; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; raw += chars[seed % chars.length]; }
    return raw.slice(0, 4) + "-" + raw.slice(4, 8) + "-" + raw.slice(8, 12);
  };
  const ctx = () => window.__hqContext || {};
  const roomIdOf = () => ctx().tradeId || (ctx().trade && ctx().trade.id) || (document.getElementById("room-title")?.textContent || "").trim() || "KPOP";
  let stream = null, timer = null;
  function stopCam() {
    if (timer) clearInterval(timer); timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null;
    document.getElementById("hq-cam-box")?.classList.add("hidden");
  }
  function resolveIsOwner() {
    const c = ctx();
    const uid = (window.currentUser && window.currentUser.uid) || (window.firebase && window.firebase.auth && window.firebase.auth().currentUser && window.firebase.auth().currentUser.uid) || "";
    const t = c && c.trade;
    if (uid && t) {
      const sellerIds = [t.ownerId, t.sellerId, t.postOwnerId, t.authorId, t.creatorId, t.hostId, t.userId].filter(Boolean);
      if (sellerIds.includes(uid)) return true;
      if (t.buyerId && t.buyerId === uid) return false;
      if (t.applicantId && t.applicantId === uid) return false;
    }
    return Boolean(c && c.isOwner);
  }
  function applyRoleOnly() {
    document.getElementById("hq-mode-bar")?.remove();
    document.getElementById("hq-role-switch")?.remove();
    document.querySelector("#hq-body .grid.grid-cols-2")?.remove();
    const sV = document.getElementById("hq-view-s"), bV = document.getElementById("hq-view-b");
    if (!sV || !bV) return;
    if (resolveIsOwner()) {
      stopCam(); sV.classList.remove("hidden"); bV.classList.add("hidden"); void drawQR();
    } else {
      bV.classList.remove("hidden"); sV.classList.add("hidden");
    }
  }
  async function drawQR() {
    const rid = roomIdOf(), pin = pinOf(rid);
    const pinEl = document.getElementById("hq-pin"); if (pinEl) pinEl.textContent = pin;
    const data = JSON.stringify({ app: "kpop-trade", type: "handover", roomId: rid, pin });
    const w = document.getElementById("hq-qr"); if (!w) return;
    w.innerHTML = `<span class="text-xs text-slate-400">QR生成中...</span>`;
    try {
      await load("https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js");
      w.innerHTML = ""; const c = document.createElement("canvas");
      await window.QRCode.toCanvas(c, data, { width: 168, margin: 1 }); w.appendChild(c);
    } catch {
      w.innerHTML = `<img alt="QR" class="w-40 h-40" src="https://api.qrserver.com/v1/create-qr-code/?size=168x168&data=${encodeURIComponent(data)}" />`;
    }
  }
  async function finishHandover(rid) {
    stopCam();
    const c = ctx(), t = c.trade || {};
    const oId = t.ownerId || "owner", aId = t.applicantId || c.uid || "applicant";
    t.handoverCompleted = true; t.handoverMethod = "handover"; t.status = "completed";
    t.shipped = Object.assign({}, t.shipped, { [oId]: true, [aId]: true });
    t.received = Object.assign({}, t.received, { [oId]: true, [aId]: true });
    try {
      if (window.db && rid && typeof window.updateDoc === "function" && typeof window.doc === "function") {
        await window.updateDoc(window.doc(window.db, "trades", rid), {
          handoverCompleted: true, handoverMethod: "handover", status: "completed",
          shipped: t.shipped, received: t.received, completedAt: new Date().toISOString()
        });
      }
    } catch {}
    const steps = document.getElementById("room-steps");
    if (steps) steps.innerHTML = `<div class="px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-extrabold inline-block">✅ 手渡し交換完了（取引成立・評価待ち）</div>`;
    document.getElementById("room-actions")?.classList.add("hidden");
    const rev = document.getElementById("room-review-slot");
    if (rev) { rev.classList.remove("hidden"); rev.scrollIntoView({ behavior: "smooth", block: "center" }); }
    const inp = document.getElementById("room-input"), snd = document.getElementById("room-send");
    if (inp && snd) { inp.value = "🤝【手渡しQR確認完了】対面での受け渡しが成立しました！評価をお願いします。"; snd.click(); }
    if (typeof window.showToast === "function") window.showToast("手渡し交換が完了しました！相手の評価を入力してください");
  }
  document.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.closest("#hq-toggle")) {
      const b = document.getElementById("hq-body"), btn = document.getElementById("hq-toggle");
      if (!b || !btn) return;
      const open = b.classList.contains("hidden"); b.classList.toggle("hidden");
      btn.textContent = open ? "閉じる" : "開く";
      if (open) applyRoleOnly(); else stopCam();
      return;
    }
    if (t.closest("#hq-stop")) { stopCam(); return; }
    if (t.closest("#hq-ok")) {
      const rid = roomIdOf(), norm = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (norm(document.getElementById("hq-in")?.value) === norm(pinOf(rid))) await finishHandover(rid);
      else alert("セキュリティコードが一致しません。出品側の12桁を確認してください。");
      return;
    }
    if (t.closest("#hq-scan")) {
      try {
        await load("https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js");
        const v = document.getElementById("hq-vid"); if (!v) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        v.srcObject = stream; await v.play(); document.getElementById("hq-cam-box")?.classList.remove("hidden");
        const c = document.createElement("canvas"), x = c.getContext("2d");
        timer = setInterval(() => {
          if (v.readyState !== v.HAVE_ENOUGH_DATA || !x) return;
          c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0, c.width, c.height);
          const q = window.jsQR?.(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
          if (q?.data) { try { const d = JSON.parse(q.data), rid = roomIdOf(); if (d.app === "kpop-trade" && d.pin === pinOf(rid)) void finishHandover(rid); } catch {} }
        }, 280);
      } catch { alert("カメラを起動できませんでした。下の12桁コードを入力してください。"); }
    }
  });
})();


setInterval(() => { const b = document.getElementById("hq-body"); if (b && !b.classList.contains("hidden")) applyRoleOnly(); }, 700);
