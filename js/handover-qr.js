(function () {
  if (window.__hqFixedV5) return;
  window.__hqFixedV5 = true;
  const scriptLoads = new Map();
  const load = (src, globalName) => {
    if (window[globalName]) return Promise.resolve();
    if (scriptLoads.has(src)) return scriptLoads.get(src);
    let pending;
    pending = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = window.setTimeout(() => {
        script.remove();
        reject(new Error("QRライブラリの読込がタイムアウトしました"));
      }, 15000);
      script.src = src;
      script.async = true;
      script.onload = () => {
        window.clearTimeout(timeout);
        if (window[globalName]) resolve();
        else reject(new Error("QRライブラリを初期化できませんでした"));
      };
      script.onerror = () => {
        window.clearTimeout(timeout);
        script.remove();
        reject(new Error("QRライブラリを読み込めませんでした"));
      };
      document.head.appendChild(script);
    }).finally(() => {
      if (scriptLoads.get(src) === pending && !window[globalName]) scriptLoads.delete(src);
    });
    scriptLoads.set(src, pending);
    return pending;
  };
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
  const roomIdOf = () => String(ctx().tradeId || ctx().trade?.id || "");
  const currentUid = () => window.currentUser?.uid || window.firebase?.auth?.()?.currentUser?.uid || "";
  let stream = null, timer = null, pendingQr = null, finishingHandover = false, appliedRole = null, appliedRoomId = "";
  function showMessage(message, isError, canRetry = false, isLoading = false) {
    const el = document.getElementById("hq-msg");
    if (el) {
      if (isLoading && typeof window.kpSetLoadingStatus === "function") {
        window.kpSetLoadingStatus(el, message, true);
      } else {
        el.replaceChildren();
        el.setAttribute("aria-busy", "false");
        if (message) el.textContent = message;
      }
      el.classList.toggle("hidden", !message);
      el.classList.toggle("bg-red-50", !!isError);
      el.classList.toggle("text-red-700", !!isError);
      el.classList.toggle("bg-emerald-50", !isError && !isLoading);
      el.classList.toggle("text-emerald-700", !isError && !isLoading);
      el.classList.toggle("bg-gray-50", isLoading);
      el.classList.toggle("text-gray-700", isLoading);
    }
    document.getElementById("hq-retry")?.classList.toggle("hidden", !canRetry);
  }
  function clearMessageSpinner() {
    const el = document.getElementById("hq-msg");
    if (!el) return;
    el.querySelector(".kp-loading-spinner")?.remove();
    el.setAttribute("aria-busy", "false");
  }
  function stopCam() {
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    const video = document.getElementById("hq-vid");
    if (video) { video.pause(); video.srcObject = null; }
    document.getElementById("hq-cam-box")?.classList.add("hidden");
  }
  function resolveIsOwner() {
    const c = ctx();
    const uid = currentUid();
    const trade = c.trade || {};
    if (!uid) return false;
    const sellerIds = [trade.ownerId, trade.sellerId, trade.postOwnerId, trade.authorId, trade.creatorId, trade.hostId, trade.userId].filter(Boolean);
    if (sellerIds.length) return sellerIds.includes(uid);
    return c.uid === uid && Boolean(c.isOwner);
  }
  function applyRoleOnly() {
    document.getElementById("hq-mode-bar")?.remove();
    document.getElementById("hq-role-switch")?.remove();
    document.querySelector("#hq-body .grid.grid-cols-2")?.remove();
    const body = document.getElementById("hq-body");
    const panel = document.getElementById("hq-panel");
    const trade = ctx().trade;
    if (trade && (trade.isBuy || trade.isSell || trade.kind === "group" || trade.isBundleRequest)) {
      stopCam();
      panel?.classList.add("hidden");
      return;
    }
    panel?.classList.remove("hidden");
    if (!body || body.classList.contains("hidden")) return;
    const sV = document.getElementById("hq-view-s"), bV = document.getElementById("hq-view-b");
    if (!sV || !bV) return;
    if (!roomIdOf() || !trade) {
      stopCam(); sV.classList.add("hidden"); bV.classList.add("hidden");
      showMessage("取引情報を確認しています。", false, false, true);
      return;
    }
    if (trade.status !== "shipping") {
      stopCam(); sV.classList.add("hidden"); bV.classList.add("hidden");
      showMessage(trade.status === "completed" ? "この取引は完了済みです。" : "取引合意後に手渡しQRを利用できます。", true);
      return;
    }
    showMessage("");
    const isOwner = resolveIsOwner(), roomId = roomIdOf();
    if (appliedRole !== null && (appliedRole !== isOwner || appliedRoomId !== roomId)) stopCam();
    appliedRole = isOwner;
    appliedRoomId = roomId;
    if (isOwner) {
      stopCam(); sV.classList.remove("hidden"); bV.classList.add("hidden"); void drawQR();
    } else {
      bV.classList.remove("hidden"); sV.classList.add("hidden");
    }
  }
  async function makeQrNode(data) {
    try {
      await load("https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js", "QRCode");
      const canvas = document.createElement("canvas");
      await window.QRCode.toCanvas(canvas, data, { width: 168, margin: 1 });
      return canvas;
    } catch (error) {
      const image = document.createElement("img");
      image.alt = "手渡し確認QRコード";
      image.className = "w-40 h-40";
      await new Promise((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          image.src = "";
          reject(new Error("QRコードの生成がタイムアウトしました"));
        }, 15000);
        image.onload = () => { window.clearTimeout(timeout); resolve(); };
        image.onerror = () => { window.clearTimeout(timeout); reject(error); };
        image.src = `https://api.qrserver.com/v1/create-qr-code/?size=168x168&data=${encodeURIComponent(data)}`;
      });
      return image;
    }
  }
  async function markSellerHandover(rid) {
    const trade = ctx().trade || {};
    const uid = currentUid();
    if (!uid || trade.id !== rid || trade.ownerId !== uid) throw new Error("出品者の取引情報を確認できません。");
    if (trade.status !== "shipping") throw new Error("取引合意後にQRを表示してください。");
    if (trade.shipped?.[uid] && trade.received?.[uid]) return;
    if (!window.db || !window.doc || !window.updateDoc) throw new Error("取引の保存機能を利用できません。");
    const update = { updatedAt: typeof window.serverTimestamp === "function" ? window.serverTimestamp() : new Date().toISOString() };
    update[`shipped.${uid}`] = true;
    update[`received.${uid}`] = true;
    await window.updateDoc(window.doc(window.db, "trades", rid), update);
    trade.shipped = { ...(trade.shipped || {}), [uid]: true };
    trade.received = { ...(trade.received || {}), [uid]: true };
  }
  function drawQR() {
    const rid = roomIdOf();
    const wrap = document.getElementById("hq-qr");
    if (!rid || !wrap) return Promise.resolve();
    if (wrap.dataset.roomId === rid && wrap.querySelector("canvas, img")) return Promise.resolve();
    if (pendingQr?.roomId === rid) return pendingQr.promise;
    wrap.removeAttribute("data-room-id");
    showMessage("");
    const loading = document.createElement("span");
    loading.className = "kp-loading-indicator text-xs text-slate-400";
    loading.setAttribute("role", "status");
    loading.setAttribute("aria-live", "polite");
    loading.setAttribute("aria-busy", "true");
    loading.innerHTML = `<span class="kp-loading-spinner" aria-hidden="true"></span><span>QR生成中...</span>`;
    wrap.replaceChildren(loading);
    const pin = pinOf(rid);
    const data = JSON.stringify({ app: "kpop-trade", type: "handover", roomId: rid, pin });
    const promise = (async () => {
      const node = await makeQrNode(data);
      if (roomIdOf() !== rid || !resolveIsOwner() || document.getElementById("hq-body")?.classList.contains("hidden")) return;
      await markSellerHandover(rid);
      if (roomIdOf() !== rid || !resolveIsOwner() || document.getElementById("hq-body")?.classList.contains("hidden")) return;
      wrap.replaceChildren(node);
      wrap.dataset.roomId = rid;
      const pinEl = document.getElementById("hq-pin");
      if (pinEl) pinEl.textContent = pin;
      showMessage("出品者側の受け渡し確認を保存しました。QRを相手に読み取ってもらってください。");
    })().catch((error) => {
      wrap.replaceChildren();
      showMessage(error.message || "QRコードを表示できませんでした。通信状態を確認してください。", true, true);
      console.error("Handover QR could not be displayed:", error);
    }).finally(() => loading.remove());
    const task = { roomId: rid, promise };
    pendingQr = task;
    return promise.finally(() => { if (pendingQr === task) pendingQr = null; });
  }
  window.applyHandoverQrRole = function () {
    const trade = ctx().trade;
    if (trade && (trade.isBuy || trade.isSell || trade.kind === "group" || trade.isBundleRequest)) {
      applyRoleOnly();
    } else if (!document.getElementById("hq-body")?.classList.contains("hidden")) {
      applyRoleOnly();
    }
  };
  window.stopHandoverCamera = stopCam;
  async function finishHandover(rid) {
    if (finishingHandover) return;
    const trade = ctx().trade || {};
    const uid = currentUid();
    if (!uid || resolveIsOwner() || rid !== roomIdOf() || ![trade.ownerId, trade.applicantId].includes(uid)) {
      showMessage("受取側の取引情報を確認できません。", true);
      return;
    }
    if (trade.status !== "shipping") {
      showMessage("この取引は手渡し確認を受け付けられる状態ではありません。", true);
      return;
    }
    if (!window.db || !window.doc || !window.updateDoc) {
      showMessage("取引の保存機能を利用できません。", true);
      return;
    }
    finishingHandover = true;
    stopCam();
    showMessage("手渡しを成立させています...", false, false, true);
    try {
      const update = { status: "completed", updatedAt: typeof window.serverTimestamp === "function" ? window.serverTimestamp() : new Date().toISOString() };
      update[`shipped.${uid}`] = true;
      update[`received.${uid}`] = true;
      await window.updateDoc(window.doc(window.db, "trades", rid), update);
      trade.shipped = { ...(trade.shipped || {}), [uid]: true };
      trade.received = { ...(trade.received || {}), [uid]: true };
      trade.status = "completed";
      showMessage("手渡し交換が完了しました。相手の評価を入力してください。");
      if (typeof window.showToast === "function") window.showToast("手渡し交換が完了しました！相手の評価を入力してください");
    } catch (error) {
      showMessage("手渡し完了を保存できませんでした。取引状態を再読み込みしてください。", true);
      if (typeof window.showToast === "function") window.showToast("手渡し完了の保存に失敗しました", "error");
      console.error("Handover completion could not be saved:", error);
    } finally {
      finishingHandover = false;
      clearMessageSpinner();
    }
  }
  document.addEventListener("click", async (e) => {
    const target = e.target;
    if (target.closest("#hq-toggle")) {
      const b = document.getElementById("hq-body"), btn = document.getElementById("hq-toggle");
      if (!b || !btn) return;
      const open = b.classList.contains("hidden"); b.classList.toggle("hidden");
      btn.textContent = open ? "閉じる" : "開く";
      if (open) applyRoleOnly(); else stopCam();
      return;
    }
    if (target.closest("#hq-stop")) { stopCam(); return; }
    if (target.closest("#hq-retry")) {
      if (resolveIsOwner()) void drawQR();
      return;
    }
    if (target.closest("#hq-ok")) {
      if (resolveIsOwner()) return;
      const rid = roomIdOf(), norm = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (norm(document.getElementById("hq-in")?.value) === norm(pinOf(rid))) await finishHandover(rid);
      else showMessage("セキュリティコードが一致しません。出品側の12桁を確認してください。", true);
      return;
    }
    if (target.closest("#hq-scan")) {
      if (resolveIsOwner() || stream) return;
      const rid = roomIdOf();
      if (!rid) { showMessage("取引情報を確認できません。", true); return; }
      showMessage("QR読み取りを準備しています...", false, false, true);
      try {
        await load("https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js", "jsQR");
        if (resolveIsOwner() || rid !== roomIdOf()) {
          showMessage("");
          return;
        }
        const v = document.getElementById("hq-vid");
        if (!v) { showMessage("QR読み取り画面を準備できませんでした。", true); return; }
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        v.srcObject = stream;
        await v.play();
        document.getElementById("hq-cam-box")?.classList.remove("hidden");
        showMessage("");
        const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
        timer = setInterval(() => {
          if (v.readyState !== v.HAVE_ENOUGH_DATA || !context || finishingHandover) return;
          canvas.width = v.videoWidth; canvas.height = v.videoHeight;
          context.drawImage(v, 0, 0, canvas.width, canvas.height);
          const result = window.jsQR?.(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
          if (!result?.data) return;
          stopCam();
          showMessage("QRコードの情報を確認しています...", false, false, true);
          try {
            const data = JSON.parse(result.data);
            if (data.app === "kpop-trade" && data.type === "handover" && data.roomId === rid && data.pin === pinOf(rid)) {
              void finishHandover(rid);
            } else {
              showMessage("この取引のQRコードではありません。", true);
            }
          } catch {
            showMessage("QRコードを読み取れませんでした。", true);
          }
        }, 280);
      } catch (error) {
        stopCam();
        showMessage("カメラを起動できませんでした。下の12桁コードを入力してください。", true);
      } finally {
        clearMessageSpinner();
      }
    }
  });
})();
