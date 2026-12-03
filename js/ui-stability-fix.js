(function () {
  if (window.__uiStabilityLoaded) return;
  window.__uiStabilityLoaded = true;

  // 1. 「通信エラーが発生しました」等の同一トーストが短時間に2個出るのを完全防止
  const recentToasts = new Map();
  const origShowToast = window.showToast;
  if (typeof origShowToast === "function") {
    window.showToast = function (msg, type, ...rest) {
      const key = String(msg || "").trim();
      const now = Date.now();
      if (key && recentToasts.has(key) && now - recentToasts.get(key) < 3000) {
        return;
      }
      if (key) recentToasts.set(key, now);
      return origShowToast.call(this, msg, type, ...rest);
    };
  }

  // DOMに直接追加される重複エラートーストも監視して2個目を即非表示化
  const toastObserver = new MutationObserver((mutations) => {
    const seen = new Set();
    document.querySelectorAll('[id*="toast"], [class*="toast"]').forEach((el) => {
      const txt = (el.textContent || "").trim();
      if (!txt) return;
      if (seen.has(txt)) {
        el.remove();
      } else {
        seen.add(txt);
      }
    });
  });

  // 2. 初期読み込み時にスケルトンが表示されない／途中で消えるのを防ぐ
  function buildSkeletonHTML() {
    let cards = "";
    for (let i = 0; i < 6; i++) {
      cards += `
        <div class="kpop-init-skeleton rounded-2xl bg-white border border-slate-100 p-2 space-y-2 animate-pulse">
          <div class="w-full aspect-square rounded-xl bg-slate-200/80"></div>
          <div class="h-3 w-4/5 rounded bg-slate-200/80"></div>
          <div class="h-2.5 w-1/2 rounded bg-slate-100"></div>
        </div>
      `;
    }
    return `<div id="kpop-skeleton-grid" class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-1">${cards}</div>`;
  }

  function ensureInitialSkeleton() {
    const feed =
      document.getElementById("posts-grid") ||
      document.getElementById("feed-list") ||
      document.getElementById("posts-container") ||
      document.querySelector('[id*="post"][id*="grid"], [id*="feed"]');

    if (!feed) return;

    // 実データがすでに描画されている場合はスケルトンを削除
    const realItems = Array.from(feed.children).filter(
      (el) => el.id !== "kpop-skeleton-grid" && !el.classList.contains("kpop-init-skeleton")
    );
    if (realItems.length > 0) {
      document.getElementById("kpop-skeleton-grid")?.remove();
      return;
    }

    // まだ空ならスケルトンを即表示
    if (!document.getElementById("kpop-skeleton-grid")) {
      feed.innerHTML = buildSkeletonHTML();
    }
  }

  // スクリプト評価直後とDOMContentLoadedの両方で即座にスケルトンを差し込む
  ensureInitialSkeleton();
  window.addEventListener("DOMContentLoaded", () => {
    ensureInitialSkeleton();
    toastObserver.observe(document.body, { childList: true, subtree: true });

    const feed =
      document.getElementById("posts-grid") ||
      document.getElementById("feed-list") ||
      document.getElementById("posts-container") ||
      document.querySelector('[id*="post"][id*="grid"], [id*="feed"]');
    if (feed) {
      new MutationObserver(() => ensureInitialSkeleton()).observe(feed, { childList: true });
    }
  });
})();
