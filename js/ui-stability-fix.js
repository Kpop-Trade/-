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
  // ※ #toast-container 自体は id に "toast" を含むため、コンテナを対象にすると子と同文扱いで即削除される
  const toastObserver = new MutationObserver(() => {
    const seen = new Set();
    document.querySelectorAll("#toast-container > *").forEach((el) => {
      const txt = (el.textContent || "").trim();
      if (!txt) return;
      if (seen.has(txt)) el.remove();
      else seen.add(txt);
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

// 3. 取引ルーム「取引情報」の画像補完＆タップで元投稿詳細モーダルを開く修正
(function () {
  function getPostImage(post) {
    if (!post) return "";
    if (Array.isArray(post.images) && post.images[0]) return post.images[0];
    if (Array.isArray(post.imageUrls) && post.imageUrls[0]) return post.imageUrls[0];
    return post.imageUrl || post.image || post.photoUrl || post.thumbnail || "";
  }

  function findPostByTrade(t) {
    if (!t) return null;
    const all = [].concat(window.allPosts || [], window.posts || [], window.cachedPosts || []);
    if (t.postId) {
      const hit = all.find((p) => p && (p.id === t.postId || p.postId === t.postId));
      if (hit) return hit;
    }
    const title = (t.postTitle || t.title || t.giveItem || "").trim();
    if (title) {
      return all.find((p) => p && (p.title === title || p.giveItem === title)) || null;
    }
    return null;
  }

  async function enhanceRoomTradeInfo() {
    const infoBox = document.getElementById("room-info");
    if (!infoBox) return;
    const t = window.currentTrade || window.activeTrade || {};
    let post = findPostByTrade(t);
    let imgUrl = t.postImage || t.imageUrl || t.image || getPostImage(post);

    // キャッシュに無い場合はFirestoreのpostsコレクションから1回だけ取得
    if (!imgUrl && t.postId && !infoBox.dataset.fetchedPost) {
      infoBox.dataset.fetchedPost = "1";
      try {
        const db = window.db || (window.firebase && window.firebase.firestore && window.firebase.firestore());
        if (db && typeof db.collection === "function") {
          const snap = await db.collection("posts").doc(t.postId).get();
          if (snap.exists) {
            post = { id: snap.id, ...snap.data() };
            imgUrl = getPostImage(post);
          }
        }
      } catch {}
    }

    // 📦 絵文字アイコンを実際の投稿写真サムネイルに差し替え
    if (imgUrl) {
      const nodes = infoBox.querySelectorAll("div, span");
      for (const el of nodes) {
        if (el.children.length === 0 && el.textContent.trim() === "📦") {
          el.innerHTML = `<img src="${imgUrl}" alt="" class="w-11 h-11 rounded-xl object-cover border border-black/10" />`;
          break;
        }
      }
    }

    // 「>」付きの取引情報カードをタップしたら元の投稿詳細モーダルを最前面で開く
    const clickableRow =
      infoBox.querySelector("[onclick], a, button") ||
      Array.from(infoBox.querySelectorAll("div")).find((d) => d.textContent.includes(">") && d.clientHeight > 36 && d.clientHeight < 120);

    if (clickableRow && !clickableRow.dataset.detailBound) {
      clickableRow.dataset.detailBound = "1";
      clickableRow.style.cursor = "pointer";
      clickableRow.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pid = t.postId || (post && post.id);
        if (!pid) {
          if (typeof window.showToast === "function") window.showToast("元の投稿データが見つかりません", "error");
          return;
        }
        if (typeof window.openDetailModal === "function") window.openDetailModal(pid);
        else if (typeof window.openPostDetail === "function") window.openPostDetail(pid);
        else if (typeof window.showPostDetail === "function") window.showPostDetail(pid);

        // room-modal より確実に手前に表示
        setTimeout(() => {
          const detail =
            document.getElementById("detail-modal") ||
            document.getElementById("post-detail-modal") ||
            document.querySelector('[id*="detail"][class*="fixed"]');
          if (detail) {
            detail.classList.remove("hidden");
            detail.style.zIndex = "10010";
          }
        }, 40);
      }, true);
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    const infoBox = document.getElementById("room-info");
    if (infoBox) {
      new MutationObserver(() => void enhanceRoomTradeInfo()).observe(infoBox, { childList: true, subtree: true });
    }
  });
})();
