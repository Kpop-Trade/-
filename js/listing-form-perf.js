/**
 * 出品フォームの描画/通信負荷を抑える共通ヘルパー。
 * UI見た目は変えず、入力中の全画面再計算・巨大Base64プレビュー・閉じた後の常駐を防ぐ。
 */
(function () {
  "use strict";

  const previewUrls = new Set();
  let bodyStash = null;
  let lastPostItunesGroup = "";

  function isListingModalOpen() {
    const pm = document.getElementById("post-modal");
    return !!(pm && !pm.classList.contains("hidden") && pm.style.display !== "none");
  }

  function revokeUrl(url) {
    const value = String(url || "");
    if (!value.startsWith("blob:")) return;
    try { URL.revokeObjectURL(value); } catch (_) {}
    previewUrls.delete(value);
  }

  function revokeListingPhoto(photo) {
    if (!photo || typeof photo !== "object") return;
    revokeUrl(photo.previewUrl);
    if (photo.thumb && photo.thumb !== photo.full && photo.thumb !== photo.thumbData) {
      revokeUrl(photo.thumb);
    }
  }

  function revokeListingPhotos(photos) {
    (Array.isArray(photos) ? photos : []).forEach(revokeListingPhoto);
  }

  function createPreviewObjectUrl(fileOrBlob) {
    if (!fileOrBlob) return "";
    try {
      const url = URL.createObjectURL(fileOrBlob);
      previewUrls.add(url);
      return url;
    } catch (_) {
      return "";
    }
  }

  function dataUrlToBlob(dataUrl) {
    try {
      const parts = String(dataUrl || "").split(",");
      if (parts.length < 2) return null;
      const mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
      const bin = atob(parts[1]);
      const len = bin.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    } catch (_) {
      return null;
    }
  }

  /** 圧縮済み dataURL から軽量プレビュー用 ObjectURL を1回だけ作る */
  function previewUrlFromDataUrl(dataUrl) {
    const blob = dataUrlToBlob(dataUrl);
    return blob ? createPreviewObjectUrl(blob) : "";
  }

  function displayPhotoSrc(photo) {
    if (!photo) return "";
    return photo.previewUrl || photo.thumb || photo.full || "";
  }

  function draftSafeThumb(photo) {
    if (!photo) return "";
    if (photo.thumbData) return String(photo.thumbData);
    const thumb = String(photo.thumb || "");
    if (thumb.startsWith("blob:")) return String(photo.full || "");
    return thumb || String(photo.full || "");
  }

  function clearHeavyListingDom() {
    const itunes = document.getElementById("post-itunes-albums");
    if (itunes) itunes.innerHTML = "";
    const preview = document.getElementById("post-photo-preview");
    if (preview) preview.innerHTML = "";
    const groupPreview = document.getElementById("group-photo-preview");
    if (groupPreview) groupPreview.innerHTML = "";
    const suggest = document.getElementById("similar-cards-suggest");
    if (suggest) {
      suggest.classList.add("hidden");
      suggest.innerHTML = "";
    }
    const cropHost = document.getElementById("bundle-crop-host");
    if (cropHost) cropHost.innerHTML = "";
    const cropPreview = document.getElementById("bundle-crop-preview");
    if (cropPreview) cropPreview.innerHTML = "";
    const detect = document.getElementById("bundle-detect");
    if (detect) detect.textContent = "";
  }

  /** 二重モジュールの postPhotos 参照を切らないよう、配列は差し替えず中身だけ空にする */
  function clearSharedListingPhotos() {
    const photos = Array.isArray(window.__listingPostPhotos) ? window.__listingPostPhotos : [];
    revokeListingPhotos(photos);
    photos.length = 0;
    window.__listingPostPhotos = photos;
  }

  function stashBodyFromDom() {
    const body = document.getElementById("post-modal-body");
    if (body && body.parentElement) {
      bodyStash = body;
      return body;
    }
    return null;
  }

  /** モーダル閉鎖時: フォーム本体を外して裏側の常駐コストを切る（React の unmount 相当） */
  function unmountListingForm() {
    previewUrls.forEach((url) => {
      try { URL.revokeObjectURL(url); } catch (_) {}
    });
    previewUrls.clear();
    clearSharedListingPhotos();
    window._pendingRecogImage = null;
    window._sellAiCandidates = [];
    lastPostItunesGroup = "";
    clearHeavyListingDom();

    const body = stashBodyFromDom() || bodyStash;
    if (body && body.parentElement) {
      bodyStash = body;
      body.remove();
    }
  }

  /** モーダル開放時: 外していたフォームを戻す */
  function remountListingForm() {
    const existing = document.getElementById("post-modal-body");
    if (existing && existing.isConnected) {
      bodyStash = existing;
      return existing;
    }
    const body = bodyStash;
    if (!body) return null;
    const sheet = document.getElementById("post-modal-sheet");
    if (!sheet) return null;
    const actions = document.getElementById("post-modal-actions");
    if (actions && actions.parentElement === sheet) sheet.insertBefore(body, actions);
    else {
      const header = document.getElementById("post-modal-header");
      if (header && header.parentElement === sheet && header.nextSibling) {
        sheet.insertBefore(body, header.nextSibling);
      } else {
        sheet.appendChild(body);
      }
    }
    bodyStash = body;
    return body;
  }

  function ensureListingFormMounted() {
    const body = remountListingForm();
    return !!(body && body.isConnected && document.getElementById("input-give"));
  }

  function shouldRefreshPostItunes(group) {
    const g = String(group || "").trim();
    if (!g || g === "すべて") return false;
    if (g === lastPostItunesGroup) return false;
    lastPostItunesGroup = g;
    return true;
  }

  function resetPostItunesGroupCache() {
    lastPostItunesGroup = "";
  }

  function installFeedGates() {
    if (typeof window.renderPosts === "function" && !window.renderPosts.__listingPerfGated) {
      const orig = window.renderPosts;
      window.renderPosts = function gatedRenderPosts() {
        // 出品フォーム入力中にタイムライン全再描画しない
        if (isListingModalOpen()) return;
        return orig.apply(this, arguments);
      };
      window.renderPosts.__listingPerfGated = true;
    }
    if (typeof window.renderActivePostViews === "function" && !window.renderActivePostViews.__listingPerfGated) {
      const orig = window.renderActivePostViews;
      window.renderActivePostViews = function gatedActiveViews(force) {
        if (!force && isListingModalOpen()) return;
        return orig.apply(this, arguments);
      };
      window.renderActivePostViews.__listingPerfGated = true;
    }
    if (typeof window.renderHomeFeed === "function" && !window.renderHomeFeed.__listingPerfGated) {
      const orig = window.renderHomeFeed;
      window.renderHomeFeed = function gatedHomeFeed() {
        if (isListingModalOpen()) return;
        return orig.apply(this, arguments);
      };
      window.renderHomeFeed.__listingPerfGated = true;
    }
  }

  function wrapOpenClose() {
    if (typeof window.openPostModal === "function" && !window.openPostModal.__listingPerfWrapped) {
      const origOpen = window.openPostModal;
      window.openPostModal = async function wrappedOpenPostModal() {
        // 下書き再開・再オープン前に必ずフォーム本体を戻す
        ensureListingFormMounted();
        resetPostItunesGroupCache();
        const result = await origOpen.apply(this, arguments);
        installFeedGates();
        return result;
      };
      window.openPostModal.__listingPerfWrapped = true;
    }
    if (typeof window.closePostModal === "function" && !window.closePostModal.__listingPerfWrapped) {
      const origClose = window.closePostModal;
      window.closePostModal = function wrappedClosePostModal() {
        // 先に閉じ処理（要素参照・crop 復帰）を終え、その後で unmount する
        const result = origClose.apply(this, arguments);
        try { unmountListingForm(); } catch (error) { console.warn("listing unmount:", error); }
        return result;
      };
      window.closePostModal.__listingPerfWrapped = true;
    }
    if (typeof window.submitPost === "function" && !window.submitPost.__listingPerfWrapped) {
      const origSubmit = window.submitPost;
      window.submitPost = async function wrappedSubmitPost() {
        // 出品直前にフォーム本体を戻し、入力欄参照切れを防ぐ
        ensureListingFormMounted();
        return origSubmit.apply(this, arguments);
      };
      window.submitPost.__listingPerfWrapped = true;
    }
    if (typeof window.refreshPostFormItunesAlbums === "function" && !window.refreshPostFormItunesAlbums.__listingPerfWrapped) {
      const orig = window.refreshPostFormItunesAlbums;
      window.refreshPostFormItunesAlbums = function wrappedRefreshPostItunes(group) {
        // フォーム本体が外れているときだけスキップ（open 中の change は許可）
        if (!document.getElementById("post-modal-body")) return;
        return orig.apply(this, arguments);
      };
      window.refreshPostFormItunesAlbums.__listingPerfWrapped = true;
    }
  }

  function boot() {
    remountListingForm();
    wrapOpenClose();
    installFeedGates();
    // 二重モジュールの後勝ち定義にも追従
    setTimeout(() => {
      wrapOpenClose();
      installFeedGates();
    }, 0);
    setTimeout(() => {
      wrapOpenClose();
      installFeedGates();
    }, 1200);
  }

  window.ListingFormPerf = {
    isListingModalOpen,
    remountListingForm,
    unmountListingForm,
    ensureListingFormMounted,
    createPreviewObjectUrl,
    previewUrlFromDataUrl,
    displayPhotoSrc,
    draftSafeThumb,
    revokeListingPhoto,
    revokeListingPhotos,
    shouldRefreshPostItunes,
    resetPostItunesGroupCache,
    clearHeavyListingDom,
    installFeedGates
  };
  window.isListingModalOpen = isListingModalOpen;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
