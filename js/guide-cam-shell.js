(function () {
  const RECENT_KEY = "mybias-recent-scans-v1";

  function readRecent() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.filter((item) => item && item.src) : [];
    } catch (_) {
      return [];
    }
  }

  function writeRecent(items) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(items.slice(0, 12))); } catch (_) {}
  }

  function renderRecent() {
    const list = document.getElementById("single-guide-recent-list");
    if (!list) return;
    const items = readRecent();
    list.innerHTML = items.length
      ? items.map((item) => `<img src="${item.src}" alt="最近のスキャン">`).join("")
      : '<p style="margin:0;color:rgba(255,255,255,.72);font-size:12px;">まだスキャンはありません</p>';
  }

  function rememberScan(dataUrl) {
    if (!dataUrl || dataUrl.indexOf("data:image/") !== 0) return;
    const items = readRecent().filter((item) => item.src !== dataUrl);
    items.unshift({ src: dataUrl, at: Date.now() });
    writeRecent(items);
    renderRecent();
  }

  function thumbnailFromPreview() {
    const preview = document.getElementById("single-guide-preview");
    if (!preview || !preview.src || preview.classList.contains("hidden")) return "";
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 110;
      canvas.height = 170;
      const context = canvas.getContext("2d");
      if (!context || !preview.naturalWidth) return "";
      context.drawImage(preview, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.72);
    } catch (_) {
      return "";
    }
  }

  function pointsLabel() {
    const quota = window.__guideCamSearchQuota;
    if (!window.currentUser) return "ログインで無料3回";
    if (quota && Number.isFinite(Number(quota.freeRemaining))) {
      const free = Math.max(0, Math.floor(Number(quota.freeRemaining)));
      return free > 0 ? "無料 残り" + free + "回" : "1回 5pt";
    }
    return "無料 残り3回";
  }

  window.consumeGuideCamSearch = async function (peek) {
    if (!window.currentUser) {
      window.showToast?.("検索するにはログインしてください", "info");
      window.openAuthChoiceModal?.();
      return false;
    }
    const call = window.rewardCalls?.consumeGuideCamSearch;
    if (typeof call !== "function") {
      window.showToast?.("検索回数を確認できませんでした", "error");
      return false;
    }
    try {
      const { data } = await call({ peek: peek === true });
      window.__guideCamSearchQuota = data || {};
      if (Number.isFinite(Number(data?.totalPoints)) && window.userData) {
        window.userData.points = Number(data.totalPoints);
        const balance = String(window.userData.points);
        const balanceEl = document.getElementById("points-balance");
        const modalBalance = document.getElementById("points-modal-balance");
        if (balanceEl) balanceEl.textContent = balance;
        if (modalBalance) modalBalance.textContent = balance;
      }
      const status = document.getElementById("single-guide-status-text");
      if (status) status.textContent = pointsLabel();
      if (peek) return data?.allowed !== false;
      if (Number(data?.charged) > 0) window.showToast?.("ガイド枠カメラ検索で5pt使いました", "info");
      return true;
    } catch (error) {
      const code = String(error?.code || error?.message || "");
      if (code.includes("failed-precondition") || code.includes("5 points")) {
        window.showToast?.("無料は1日3回までです。続けるには5pt必要です", "error");
        window.openPointsModal?.();
      } else if (code.includes("unauthenticated")) {
        window.showToast?.("検索するにはログインしてください", "info");
        window.openAuthChoiceModal?.();
      } else {
        window.showToast?.("検索回数を確認できませんでした", "error");
      }
      return false;
    }
  };

  function syncShell() {
    const status = document.getElementById("single-guide-status-text");
    if (status) status.textContent = pointsLabel();
    renderRecent();
    if (window.currentUser && typeof window.consumeGuideCamSearch === "function" && !syncShell.pending) {
      syncShell.pending = true;
      window.consumeGuideCamSearch(true).finally(() => { syncShell.pending = false; });
    }
  }

  function openHelp() {
    window.showToast?.("白い枠にフォトカードを合わせて撮影します。枠の外も薄く見えるので、机や指が写り込まない位置に合わせてください。", "info");
  }

  function openStatus() {
    if (typeof window.openPointsModal === "function" && window.currentUser) {
      window.openPointsModal();
      return;
    }
    if (typeof window.openAuthChoiceModal === "function") {
      window.openAuthChoiceModal();
      return;
    }
    window.showToast?.("ログインするとポイントと利用状況を確認できます", "info");
  }

  function openMulti() {
    window.closeSingleGuideCam?.();
    if (typeof window.switchTab === "function") window.switchTab("post");
    const box = document.getElementById("inline-guide-cam-box");
    if (box) box.style.display = "";
    const start = document.getElementById("manual-cam-start");
    if (start) start.click();
    else window.showToast?.("まとめ撮影は出品画面のガイド枠カメラから使えます", "info");
  }

  function toggleBox() {
    const frame = document.getElementById("single-guide-frame");
    if (!frame) return;
    frame.classList.toggle("is-box-mode");
    window.showToast?.(frame.classList.contains("is-box-mode") ? "ボックス表示に切り替えました" : "ガイド枠表示に戻しました", "info");
  }

  function toggleSettings() {
    const panel = document.getElementById("single-guide-bright-panel");
    if (!panel) return;
    panel.hidden = !panel.hidden;
  }

  function bindSheet() {
    const sheet = document.getElementById("single-guide-recent");
    const handle = document.getElementById("single-guide-recent-handle");
    if (!sheet || !handle || handle.dataset.bound === "1") return;
    handle.dataset.bound = "1";
    let startY = 0;
    let startOpen = false;
    handle.addEventListener("click", () => sheet.classList.toggle("is-open"));
    handle.addEventListener("pointerdown", (event) => {
      startY = event.clientY;
      startOpen = sheet.classList.contains("is-open");
      handle.setPointerCapture?.(event.pointerId);
    });
    handle.addEventListener("pointerup", (event) => {
      const dy = event.clientY - startY;
      if (Math.abs(dy) < 12) return;
      sheet.classList.toggle("is-open", dy < 0 ? true : false);
      if (startOpen && dy > 24) sheet.classList.remove("is-open");
    });
  }

  function bind() {
    document.getElementById("single-guide-help")?.addEventListener("click", openHelp);
    document.getElementById("single-guide-status")?.addEventListener("click", openStatus);
    document.getElementById("single-guide-multi")?.addEventListener("click", openMulti);
    document.getElementById("single-guide-box")?.addEventListener("click", toggleBox);
    document.getElementById("single-guide-settings")?.addEventListener("click", toggleSettings);
    bindSheet();
    syncShell();
  }

  const originalUse = window.useSingleGuidePhoto;
  window.useSingleGuidePhoto = function () {
    rememberScan(thumbnailFromPreview());
    if (typeof originalUse === "function") return originalUse.apply(this, arguments);
  };

  const originalSnap = window.snapSingleGuideCam;
  if (typeof originalSnap === "function") {
    window.snapSingleGuideCam = function () {
      const result = originalSnap.apply(this, arguments);
      const save = () => rememberScan(thumbnailFromPreview());
      if (result && typeof result.then === "function") return result.then((value) => { save(); return value; });
      save();
      return result;
    };
  }

  window.__syncGuideCamShell = syncShell;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
