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

  /**
   * モーダル閉鎖時: 重いプレビューだけ捨てる。
   * #post-modal-body 自体は外さない（外すと閉じアニメ再表示と競合し、
   * タイトル＋ボタンだけの空シェルが出品タブの上に残って投稿不能になる）。
   */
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
    stashBodyFromDom();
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

  function clearListingValidationErrors() {
    document.querySelectorAll("#post-modal .listing-field-error").forEach((el) => {
      el.classList.remove("listing-field-error");
      el.removeAttribute("aria-invalid");
    });
    document.querySelectorAll("#post-modal .listing-field-error-msg").forEach((el) => el.remove());
    const banner = document.getElementById("listing-required-banner");
    const list = document.getElementById("listing-required-list");
    if (banner) banner.hidden = true;
    if (list) list.innerHTML = "";
  }

  function markListingFieldError(target, message) {
    if (!target) return null;
    const el = typeof target === "string" ? document.getElementById(target) : target;
    if (!el) return null;
    el.classList.add("listing-field-error");
    el.setAttribute("aria-invalid", "true");
    const host = el.closest("#post-photo-section, #sell-price-card, #condition-container, #shipping-exchange-select, #member-field-wrap, #give-field-wrap, #want-container, #price-container, #desc-field-wrap, #post-itunes-albums-wrap, #kpop-group-field-wrap") || el.parentElement || el;
    if (host && host !== el) host.classList.add("listing-field-error");
    if (message) {
      const anchor = host || el;
      let tip = anchor.querySelector(":scope > .listing-field-error-msg");
      if (!tip) {
        tip = document.createElement("div");
        tip.className = "listing-field-error-msg";
        anchor.appendChild(tip);
      }
      tip.textContent = message;
    }
    return el;
  }

  /**
   * @param {Array<{target?: string|Element, label: string, message?: string}>} issues
   * @returns {boolean} true if issues were shown
   */
  function reportListingRequiredErrors(issues) {
    clearListingValidationErrors();
    const list = Array.isArray(issues) ? issues.filter((item) => item && item.label) : [];
    if (!list.length) return false;

    const banner = document.getElementById("listing-required-banner");
    const listEl = document.getElementById("listing-required-list");
    if (listEl) {
      listEl.replaceChildren();
      list.forEach((item) => {
        const li = document.createElement("li");
        li.textContent = String(item.label);
        listEl.appendChild(li);
      });
    }
    if (banner) banner.hidden = false;

    let firstEl = null;
    list.forEach((item) => {
      const marked = markListingFieldError(item.target, item.message || item.label);
      if (!firstEl && marked) firstEl = marked;
    });

    const toastMsg = list.length === 1
      ? `必須：${list[0].label}`
      : `必須項目が ${list.length} 件未入力です（${list.map((item) => item.label).join("、")}）`;
    if (typeof window.showToast === "function") window.showToast(toastMsg, "error");

    try {
      if (firstEl && typeof firstEl.scrollIntoView === "function") {
        firstEl.scrollIntoView({ behavior: "smooth", block: "center" });
      } else if (banner && typeof banner.scrollIntoView === "function") {
        banner.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      if (firstEl && typeof firstEl.focus === "function") {
        setTimeout(() => {
          try { firstEl.focus({ preventScroll: true }); } catch (_) {
            try { firstEl.focus(); } catch (__) {}
          }
        }, 180);
      }
    } catch (_) {}
    return true;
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
        clearListingValidationErrors();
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
      window.refreshPostFormItunesAlbums = function wrappedRefreshPostItunes(group, force) {
        // フォーム本体が外れているときだけスキップ（open 中の change は許可）
        if (!document.getElementById("post-modal-body")) return;
        const g = String(group || document.getElementById("input-kpop-group")?.value || "").trim();
        // グループ未変化 + 非 force → iTunes 取得・整形・DOM 再生成を完全停止
        if (!force && g && !shouldRefreshPostItunes(g)) return;
        if (force && g) lastPostItunesGroup = g;
        return orig.apply(this, arguments);
      };
      window.refreshPostFormItunesAlbums.__listingPerfWrapped = true;
    }
  }

  function clearErrorOnEdit(event) {
    const target = event && event.target;
    if (!target || !target.closest) return;
    const modal = document.getElementById("post-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    // エラー表示がない通常入力では DOM 走査ゼロ（入力ラグの主因を遮断）
    if (!modal.querySelector(".listing-field-error, .listing-field-error-msg, #listing-required-banner:not([hidden])")) {
      return;
    }
    const field = target.closest("input, select, textarea, #post-photo-section, #sell-price-card, #condition-container, #shipping-exchange-select, #member-field-wrap, #post-itunes-albums-wrap, #post-itunes-albums, .itunes-album-card");
    if (!field) return;
    if (field.classList.contains("listing-field-error")) {
      field.classList.remove("listing-field-error");
      field.removeAttribute("aria-invalid");
    }
    const host = field.closest("#post-photo-section, #sell-price-card, #condition-container, #shipping-exchange-select, #member-field-wrap, #give-field-wrap, #want-container, #price-container, #post-itunes-albums-wrap, #kpop-group-field-wrap");
    if (host && host.classList.contains("listing-field-error")) {
      host.classList.remove("listing-field-error");
      const tip = host.querySelector(":scope > .listing-field-error-msg");
      if (tip) tip.remove();
    }
    const tipNear = field.parentElement && field.parentElement.querySelector(":scope > .listing-field-error-msg");
    if (tipNear) tipNear.remove();
    if (!modal.querySelector(".listing-field-error")) {
      const banner = document.getElementById("listing-required-banner");
      const list = document.getElementById("listing-required-list");
      if (banner) banner.hidden = true;
      if (list && list.childNodes.length) list.innerHTML = "";
    }
  }

  function installValidationClearOnEdit() {
    const modal = document.getElementById("post-modal");
    if (!modal || modal.__listingValidationBound) return;
    modal.addEventListener("input", clearErrorOnEdit, true);
    modal.addEventListener("change", clearErrorOnEdit, true);
    modal.__listingValidationBound = true;
  }

  /**
   * タイトル・説明・価格の入力はネイティブ value 更新のみに閉じ、
   * アルバム／グループ DOM を入力中に再計算・再描画させない。
   */
  function installListingInputIsolation() {
    const modal = document.getElementById("post-modal");
    if (!modal || modal.__listingInputIsolated) return;
    const TEXT_IDS = { "input-give": 1, "input-desc": 1, "input-price": 1, "input-want": 1, "input-condition": 1 };
    ["post-itunes-albums-wrap", "kpop-group-field-wrap", "post-itunes-albums"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.contain = "layout style";
      el.setAttribute("data-listing-stable", "1");
    });
    modal.addEventListener("input", (event) => {
      const target = event && event.target;
      if (!target || !TEXT_IDS[target.id]) return;
      // テキスト入力中は iTunes 再取得トークンを現在グループに固定（誤発火でも no-op）
      const group = document.getElementById("input-kpop-group")?.value || "";
      if (group) lastPostItunesGroup = String(group).trim();
    }, true);
    modal.__listingInputIsolated = true;
  }

  function boot() {
    remountListingForm();
    wrapOpenClose();
    installFeedGates();
    installValidationClearOnEdit();
    installListingInputIsolation();
    // 二重モジュールの後勝ち定義にも追従
    setTimeout(() => {
      wrapOpenClose();
      installFeedGates();
      installValidationClearOnEdit();
      installListingInputIsolation();
    }, 0);
    setTimeout(() => {
      wrapOpenClose();
      installFeedGates();
      installValidationClearOnEdit();
      installListingInputIsolation();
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
    clearListingValidationErrors,
    markListingFieldError,
    reportListingRequiredErrors,
    installFeedGates
  };
  window.clearListingValidationErrors = clearListingValidationErrors;
  window.reportListingRequiredErrors = reportListingRequiredErrors;
  window.isListingModalOpen = isListingModalOpen;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
