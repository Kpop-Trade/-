(function () {
  "use strict";

  const EDGE_PX = 28;
  const OPEN_RATIO = 0.81;
  const OPEN_MS = 340;
  const CLOSE_MS = 240;
  const REDUCED_MS = 120;
  const EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
  const LOCK_PX = 8;

  const SHIFT_SELECTORS = [
    "#kp-screen-card",
    "#pwa-status-bar-bg",
    "header.kp-market-header",
    "#main-content",
    "body > footer",
    "#kpop-bottom-nav",
    ".liquid-nav-shell",
    "#sell-fab",
    "#market-drafts-fab"
  ];

  const OVERLAY_SELECTOR = [
    "#search-page:not(.hidden)",
    "#detail-modal:not(.hidden)",
    "#trades-modal:not(.hidden)",
    "#notifications-modal:not(.hidden)",
    "#todo-modal:not(.hidden)",
    "#account-settings-page:not(.hidden)",
    "#address-book-page:not(.hidden)",
    "#user-profile-modal.profile-visible",
    "#listing-drafts-panel:not(.hidden)",
    "#post-type-sheet:not(.hidden)",
    "#autogo-modal:not(.hidden)",
    "#faq-modal:not(.hidden)",
    "#app-splash-screen:not(.hidden)",
    "#guest-login-screen:not(.hidden)",
    "#kpop-group-onboarding:not(.hidden)",
    "#profile-onboarding:not(.hidden)"
  ].join(",");

  let progress = 0;
  let open = false;
  let dragging = false;
  let animating = false;
  let gesture = null;
  let scrollY = 0;
  let settleTimer = 0;
  let settleToken = 0;
  let dragFrame = 0;
  let pendingProgress = 0;
  let shiftCache = null;
  let lastX = 0;
  let lastAt = 0;
  let velocity = 0;
  let settleTarget = null;
  let onSettleEnd = null;
  let closing = false;
  let pendingAfterClose = null;
  let afterCloseTimer = 0;

  const reduceMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function openWidth() {
    return Math.round(window.innerWidth * OPEN_RATIO);
  }

  function drawerEl() {
    return document.getElementById("kp-side-drawer");
  }

  function homeReady() {
    return document.body.classList.contains("home-tab") &&
      !document.documentElement.classList.contains("app-splash-playing");
  }

  function isShown(el) {
    if (!el || el.classList.contains("hidden") || el.hidden) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  }

  function overlayOpen() {
    try {
      return OVERLAY_SELECTOR.split(",").some((selector) => isShown(document.querySelector(selector)));
    } catch (_) {
      return false;
    }
  }

  function shiftNodes() {
    const nodes = [];
    SHIFT_SELECTORS.forEach((selector) => {
      document.querySelectorAll(selector).forEach((node) => {
        if (!nodes.includes(node)) nodes.push(node);
      });
    });
    return nodes;
  }

  function ensureDom() {
    if (!document.getElementById("kp-screen-card")) {
      const card = document.createElement("div");
      card.id = "kp-screen-card";
      card.setAttribute("aria-hidden", "true");
      document.body.appendChild(card);
    }
    if (!document.getElementById("kp-side-drawer")) {
      document.body.appendChild(buildDrawer());
    }
    if (!document.getElementById("kp-drawer-shield")) {
      const shield = document.createElement("div");
      shield.id = "kp-drawer-shield";
      shield.setAttribute("aria-hidden", "true");
      document.body.appendChild(shield);
    }
  }

  function icon(path) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  }

  function buildDrawer() {
    const drawer = document.createElement("aside");
    drawer.id = "kp-side-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", "メニュー");
    drawer.innerHTML = `
      <div class="kp-drawer-head">
        <button type="button" class="kp-drawer-identity" data-drawer-action="profile" aria-label="プロフィール">
          <div class="kp-drawer-photo" id="kp-drawer-photo"><span id="kp-drawer-photo-fallback">ゲ</span></div>
          <div class="kp-drawer-name-row">
            <p class="kp-drawer-name" id="kp-drawer-name">ゲスト</p>
            <span class="kp-drawer-badge" id="kp-drawer-badge" hidden></span>
          </div>
          <p class="kp-drawer-handle" id="kp-drawer-handle"></p>
          <p class="kp-drawer-stats" id="kp-drawer-stats" hidden></p>
        </button>
        <div class="kp-drawer-subactions">
          <div class="kp-drawer-lang" id="kp-drawer-lang" role="group" aria-label="言語"></div>
        </div>
      </div>
      <nav class="kp-drawer-nav" aria-label="サイドメニュー">

        <button type="button" class="kp-drawer-item" data-drawer-action="profile">${icon('<circle cx="12" cy="8" r="3.25"/><path d="M5.2 19.1c.7-3.1 3.3-4.9 6.8-4.9s6.1 1.8 6.8 4.9"/>')}<span>プロフィール</span></button>
        <button type="button" class="kp-drawer-item" data-drawer-action="go">${icon('<circle cx="9" cy="8.1" r="2.55"/><path d="M4.1 18.4c.55-2.45 2.45-3.85 4.9-3.85s4.35 1.4 4.9 3.85"/><circle cx="16.35" cy="8.7" r="2.15"/><path d="M15.15 14.7c1.85.28 3.35 1.45 3.95 3.45"/>')}<span>共同購入（GO）</span></button>
        <button type="button" class="kp-drawer-item" data-drawer-action="drafts">${icon('<path d="M7.1 3.8h6.9L17.9 8v12.2H7.1z"/><path d="M14 3.8V8h3.9"/><path d="M9.5 12.1h5.1M9.5 15.5h3.6"/>')}<span>下書き</span></button>
        <div class="kp-drawer-admin" id="kp-drawer-admin" hidden>
          <button type="button" class="kp-drawer-item" data-drawer-action="go-admin">${icon('<path d="M10.2 7.2H19M10.2 12H19M10.2 16.8H19"/><path d="M5.1 7.2 6.3 8.4 8.3 6.2"/><path d="M5.1 12 6.3 13.2 8.3 11"/><path d="M5.1 16.8 6.3 18 8.3 15.8"/>')}<span>共同購入の管理</span></button>
          <button type="button" class="kp-drawer-item" data-drawer-action="admin">${icon('<path d="M12 3.3 5 6.4v5.05c0 4.35 2.95 7.7 7 8.95 4.05-1.25 7-4.6 7-8.95V6.4L12 3.3z"/><path d="M8.85 12.05 11 14.2l4.25-4.35"/>')}<span>管理画面</span></button>
        </div>
        <hr class="kp-drawer-rule">
        <button type="button" class="kp-drawer-item" data-drawer-action="settings">${icon('<circle cx="12" cy="12" r="3.05"/><path d="M19.2 12.95v-1.9l-1.85-.38a5.9 5.9 0 0 0-.52-1.26l1.08-1.52-1.34-1.34-1.52 1.08a5.9 5.9 0 0 0-1.26-.52L13.4 4.8h-1.9l-.38 1.85a5.9 5.9 0 0 0-1.26.52L8.34 6.09 7 7.43l1.08 1.52a5.9 5.9 0 0 0-.52 1.26L5.7 10.6v1.9l1.86.38c.12.45.3.87.52 1.26L7 15.66 8.34 17l1.52-1.08c.4.23.82.4 1.26.52l.38 1.86h1.9l.38-1.86c.44-.12.86-.29 1.26-.52L16.56 17l1.34-1.34-1.08-1.52c.22-.39.4-.81.52-1.26l1.86-.38z"/>')}<span>設定・プライバシー</span></button>
        <button type="button" class="kp-drawer-item" data-drawer-action="help">${icon('<circle cx="12" cy="12" r="8.15"/><path d="M9.55 9.45a2.45 2.45 0 1 1 3.5 2.22c-.72.4-1.2.92-1.2 1.78"/><path d="M12 16.55h.01"/>')}<span>利用規約・ヘルプセンター</span></button>

      </nav>
    `;
    drawer.tabIndex = -1;
    drawer.addEventListener("click", onDrawerClick);
    return drawer;
  }

  function currentUser() {
    return window.currentUser || null;
  }

  function displayName() {
    const user = currentUser();
    if (!user) return "ゲスト";
    // Shared Firestore/cache profile first. Do not read Auth displayName or stale mypage text.
    if (window.MyBiasProfileIdentity?.resolveDisplayName) {
      const resolved = String(window.MyBiasProfileIdentity.resolveDisplayName(user, window.userData) || "").trim();
      if (resolved) return resolved;
      return "ログイン済み";
    }
    if (typeof window.getMyDisplayName === "function") {
      const name = String(window.getMyDisplayName() || "").trim();
      if (name && name !== "匿名ファン") return name;
    }
    return "ログイン済み";
  }

  function profilePhoto() {
    const user = currentUser();
    if (!user) return "";
    if (window.MyBiasProfileIdentity?.resolvePhoto) {
      return String(window.MyBiasProfileIdentity.resolvePhoto(user, window.userData) || "").trim();
    }
    if (typeof window.getMyProfilePhoto === "function") {
      return String(window.getMyProfilePhoto() || "").trim();
    }
    if (typeof window.getAppProfilePhoto === "function") {
      return String(window.getAppProfilePhoto() || "").trim();
    }
    return "";
  }

  function cleanHandle(raw) {
    if (window.XIntegration && typeof window.XIntegration.cleanUsername === "function") {
      return String(window.XIntegration.cleanUsername(raw) || "").trim();
    }
    return String(raw || "").trim()
      .replace(/^@+/, "")
      .replace(/^https?:\/\/(www\.)?(?:mobile\.)?(x|twitter)\.com\//i, "")
      .split(/[/?#\s]/)[0]
      .replace(/^@+/, "");
  }

  function handleText() {
    const data = window.userData || {};
    const profile = data.profile || {};
    const raw = data.xUsername || profile.xUsername || profile.xId || profile.twitter || data.xId || "";
    const handle = cleanHandle(raw);
    return handle ? "@" + handle : "";
  }

  function xLinked() {
    const data = window.userData || {};
    const user = Object.assign({}, data, currentUser() || {}, data.profile || {});
    if (window.XIntegration && typeof window.XIntegration.renderBadge === "function") {
      const html = window.XIntegration.renderBadge(user, { link: false });
      return html || "";
    }
    return "";
  }

  function initialOf(name) {
    const chars = Array.from(String(name || "ゲ").trim());
    return chars[0] || "ゲ";
  }

  function paintAvatar(img, fallback, photo, name) {
    if (!img || !fallback) return;
    if (photo) {
      img.src = photo;
      img.classList.remove("hidden");
      img.hidden = false;
      fallback.classList.add("hidden");
    } else {
      img.classList.add("hidden");
      img.removeAttribute("src");
      fallback.classList.remove("hidden");
      fallback.textContent = initialOf(name);
    }
  }

  function translateLabel(text) {
    const lang = typeof window.getAppLanguage === "function" ? window.getAppLanguage() : "ja";
    const local = {
      "フォロー中": { ja: "フォロー中", en: "Following", ko: "팔로잉" },
      "フォロワー": { ja: "フォロワー", en: "Followers", ko: "팔로워" }
    };
    if (local[text] && local[text][lang]) return local[text][lang];
    if (typeof window.tr === "function") return window.tr(text);
    return text;
  }

  function readCount(value) {
    const count = Number(value);
    return Number.isFinite(count) && count >= 0 ? count : null;
  }

  function socialCount(key) {
    const data = window.userData && typeof window.userData === "object" ? window.userData : {};
    const profile = data.profile && typeof data.profile === "object" ? data.profile : {};
    const docData = data.firestoreDocument && typeof data.firestoreDocument === "object" ? data.firestoreDocument : {};
    const arrayKey = key === "followerCount" ? "followers" : "following";
    let best = null;
    [data[key], docData[key], profile[key]].forEach((value) => {
      const count = readCount(value);
      if (count != null && (best == null || count > best)) best = count;
    });
    [data[arrayKey], docData[arrayKey], profile[arrayKey]].forEach((value) => {
      if (!Array.isArray(value)) return;
      if (best == null || value.length > best) best = value.length;
    });
    if (key === "followingCount") {
      try {
        const raw = localStorage.getItem("kpop_trade_followed_sellers");
        if (raw != null) {
          const cached = JSON.parse(raw || "[]");
          if (Array.isArray(cached)) {
            const local = cached.filter((id) => id && id !== currentUser()?.uid).length;
            if (best == null || local > best) best = local;
          }
        }
      } catch (_) {}
    }
    return best;
  }

  function formatCount(count) {
    const lang = typeof window.getAppLanguage === "function" ? window.getAppLanguage() : "ja";
    const locale = lang === "en" ? "en-US" : lang === "ko" ? "ko-KR" : "ja-JP";
    return Number(count).toLocaleString(locale);
  }

  function renderSocialStats() {
    const host = document.getElementById("kp-drawer-stats");
    if (!host) return;
    if (!currentUser()) {
      host.hidden = true;
      host.innerHTML = "";
      return;
    }
    const following = socialCount("followingCount");
    const followers = socialCount("followerCount");
    if (following == null && followers == null) {
      host.hidden = true;
      host.innerHTML = "";
      return;
    }
    const parts = [];
    if (following != null) {
      parts.push(`<span><strong>${formatCount(following)}</strong> ${translateLabel("フォロー中")}</span>`);
    }
    if (followers != null) {
      parts.push(`<span><strong>${formatCount(followers)}</strong> ${translateLabel("フォロワー")}</span>`);
    }
    host.innerHTML = parts.join("");
    host.hidden = parts.length === 0;
  }

  function refreshIdentity() {
    ensureDom();
    const name = displayName();
    const photo = profilePhoto();
    paintAvatar(
      document.getElementById("header-drawer-avatar"),
      document.getElementById("header-drawer-avatar-fallback"),
      photo,
      name
    );
    const photoHost = document.getElementById("kp-drawer-photo");
    if (photoHost) {
      photoHost.innerHTML = photo
        ? `<img src="${photo.replace(/"/g, "")}" alt="">`
        : `<span>${initialOf(name)}</span>`;
    }
    const nameEl = document.getElementById("kp-drawer-name");
    if (nameEl) nameEl.textContent = name;
    const handleEl = document.getElementById("kp-drawer-handle");
    if (handleEl) {
      const handle = handleText();
      handleEl.textContent = handle;
      handleEl.hidden = !handle;
    }
    paintStats();
    const badge = document.getElementById("kp-drawer-badge");
    if (badge) {
      const linked = !!(window.userData && (window.userData.xLinked || window.userData.xVerified || window.userData.xUsername || window.userData.profile?.xUsername));
      const markup = linked ? xLinked() : "";
      badge.innerHTML = markup;
      badge.hidden = !markup;
    }
    const admin = document.getElementById("kp-drawer-admin");
    if (admin) admin.hidden = !(typeof window.isAdmin === "function" && window.isAdmin());
    renderLang();
  }

  function appLang() {
    return typeof window.getAppLanguage === "function" ? window.getAppLanguage() : "ja";
  }

  function storedSocialCount(key) {
    const data = window.userData || {};
    const profile = data.profile && typeof data.profile === "object" ? data.profile : {};
    const doc = data.firestoreDocument && typeof data.firestoreDocument === "object" ? data.firestoreDocument : {};
    const arrayKey = key === "followerCount" ? "followers" : "following";
    let best = null;
    [data[key], profile[key], doc[key]].forEach((value) => {
      const count = Number(value);
      if (Number.isFinite(count) && count >= 0) best = Math.max(best == null ? 0 : best, Math.floor(count));
    });
    [data[arrayKey], profile[arrayKey], doc[arrayKey]].forEach((value) => {
      if (Array.isArray(value)) best = Math.max(best == null ? 0 : best, value.length);
    });
    return best;
  }

  function formatCount(value) {
    const lang = appLang();
    const locale = lang === "ko" ? "ko-KR" : lang === "en" ? "en-US" : "ja-JP";
    return Number(value || 0).toLocaleString(locale);
  }

  function paintStats() {
    const statsEl = document.getElementById("kp-drawer-stats");
    if (!statsEl) return;
    if (!currentUser()) {
      statsEl.hidden = true;
      statsEl.textContent = "";
      return;
    }
    const following = storedSocialCount("followingCount");
    const followers = storedSocialCount("followerCount");
    if (following == null && followers == null) {
      statsEl.hidden = true;
      statsEl.textContent = "";
      return;
    }
    const lang = appLang();
    const followingLabel = lang === "en" ? "Following" : lang === "ko" ? "팔로잉" : "フォロー中";
    const followersLabel = lang === "en" ? "Followers" : lang === "ko" ? "팔로워" : "フォロワー";
    statsEl.innerHTML = `<strong>${formatCount(following || 0)}</strong> ${followingLabel}<span class="kp-drawer-stats-gap"></span><strong>${formatCount(followers || 0)}</strong> ${followersLabel}`;
    statsEl.hidden = false;
  }

  function renderLang() {
    const host = document.getElementById("kp-drawer-lang");
    if (!host) return;
    const current = appLang();
    const labels = { ja: "JP", en: "EN", ko: "KR" };
    host.innerHTML = ["ja", "en", "ko"].map((lang) =>
      `<button type="button" data-drawer-lang="${lang}" class="${lang === current ? "is-active" : ""}" aria-pressed="${lang === current}">${labels[lang]}</button>`
    ).join("");
  }

  function liveShiftNodes() {
    if (!shiftCache) shiftCache = shiftNodes();
    return shiftCache;
  }

  function motionMs(toOpen) {
    if (reduceMotion()) return REDUCED_MS;
    const opening = toOpen == null ? open : toOpen;
    return opening ? OPEN_MS : CLOSE_MS;
  }

  function motionTransition(animate, toOpen) {
    if (!animate) return "none";
    const duration = motionMs(toOpen);
    return `transform ${duration}ms ${EASING}, opacity ${duration}ms ${EASING}, border-radius ${duration}ms ${EASING}, box-shadow ${duration}ms ${EASING}`;
  }

  function drawerWidth() {
    const drawer = drawerEl();
    const width = drawer ? drawer.getBoundingClientRect().width : 0;
    return width > 0 ? width : Math.min(Math.round(window.innerWidth * 0.82), 360);
  }

  function currentTranslateX(node) {
    const value = window.getComputedStyle(node).transform;
    if (!value || value === "none") return 0;
    if (value.startsWith("matrix3d(")) {
      const parts = value.slice(9, -1).split(",");
      return Number(parts[12]) || 0;
    }
    if (value.startsWith("matrix(")) {
      const parts = value.slice(7, -1).split(",");
      return Number(parts[4]) || 0;
    }
    return 0;
  }

  function cardClipPath(node, radius) {
    if (!node || radius <= 0) return "";
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return "";
    const shift = currentTranslateX(node);
    const left = rect.left - shift;
    const top = rect.top;
    const right = left + rect.width;
    const bottom = top + rect.height;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const insetTop = Math.max(0, -top);
    const insetRight = Math.max(0, right - vw);
    const insetBottom = Math.max(0, bottom - vh);
    const insetLeft = Math.max(0, -left);
    const tl = left <= 1 && top <= 1 ? radius : 0;
    const tr = right >= vw - 1 && top <= 1 ? radius : 0;
    const br = right >= vw - 1 && bottom >= vh - 1 ? radius : 0;
    const bl = left <= 1 && bottom >= vh - 1 ? radius : 0;
    if (!insetTop && !insetRight && !insetBottom && !insetLeft && !tl && !tr && !br && !bl) return "";
    return `inset(${insetTop}px ${insetRight}px ${insetBottom}px ${insetLeft}px round ${tl}px ${tr}px ${br}px ${bl}px)`;
  }

  function applyCardClip(radius) {
    liveShiftNodes().forEach((node) => {
      if (!node || node.id === "kp-screen-card") return;
      const clip = cardClipPath(node, radius);
      if (clip) node.style.clipPath = clip;
      else node.style.removeProperty("clip-path");
    });
  }

  function clearCardClip() {
    shiftNodes().forEach((node) => {
      node.style.removeProperty("clip-path");
    });
  }

  function syncHeaderAvatar(nextProgress, transition) {
    const btn = document.getElementById("header-drawer-avatar-btn");
    if (!btn) return;
    btn.style.transition = transition === "none" ? "none" : `opacity ${motionMs()}ms ${EASING}`;
    btn.style.opacity = String(Math.max(0, 1 - nextProgress));
    btn.style.pointerEvents = nextProgress > 0.001 ? "none" : "";
    btn.setAttribute("aria-expanded", nextProgress > 0.5 ? "true" : "false");
  }

  function clearHeaderAvatar() {
    const btn = document.getElementById("header-drawer-avatar-btn");
    if (!btn) return;
    btn.style.removeProperty("transition");
    btn.style.removeProperty("opacity");
    btn.style.removeProperty("pointer-events");
    btn.setAttribute("aria-expanded", "false");
  }

  function cancelDragFrame() {
    if (!dragFrame) return;
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }

  function clearSettleWatch() {
    window.clearTimeout(settleTimer);
    settleTimer = 0;
    if (settleTarget && onSettleEnd) {
      settleTarget.removeEventListener("transitionend", onSettleEnd);
    }
    settleTarget = null;
    onSettleEnd = null;
  }

  function applyMotion(node, transition, transform, opacity, important) {
    if (!node) return;
    if (important) {
      node.style.setProperty("transition", transition, "important");
      node.style.setProperty("transform", transform, "important");
      if (opacity != null) node.style.setProperty("opacity", String(opacity), "important");
      return;
    }
    node.style.transition = transition;
    node.style.transform = transform;
    if (opacity != null) node.style.opacity = String(opacity);
  }

  function setProgress(next, animate, toOpen) {
    progress = Math.max(0, Math.min(1, next));
    const x = progress * openWidth();
    const drawerX = (progress - 1) * drawerWidth();
    const live = progress > 0.001 || open || dragging || animating;
    const radiusProgress = !live ? 0 : (dragging ? progress : 1);
    const radius = Math.round(28 * radiusProgress * 10) / 10;
    const transition = motionTransition(animate, toOpen);
    const fade = progress;

    // Keep the drawer painted while it slides shut. Pointer events are gated
    // separately so a closing menu cannot block the home screen.
    document.body.classList.toggle("kp-drawer-live", progress > 0.001 || open || dragging || animating);
    if (animate || radius !== Number.parseFloat(document.body.style.getPropertyValue("--kp-drawer-radius") || "0")) {
      document.body.style.setProperty("--kp-drawer-radius", radius + "px");
    }

    liveShiftNodes().forEach((node) => {
      const opacity = node.id === "kp-screen-card" ? fade : null;
      applyMotion(node, transition, `translate3d(${x}px, 0, 0)`, opacity, true);
    });
    applyCardClip(radius);

    applyMotion(
      drawerEl(),
      transition,
      `translate3d(${drawerX}px, 0, 0)`,
      progress > 0.001 || open || dragging || animating ? 1 : 0,
      false
    );

    const shield = document.getElementById("kp-drawer-shield");
    applyMotion(shield, transition, `translate3d(${x}px, 0, 0)`, fade, false);
    if (shield) {
      shield.style.borderRadius = radius + "px";
      shield.style.transition = animate
        ? `${transition}, border-radius ${motionMs(toOpen)}ms ${EASING}`
        : "none";
    }

    const btn = document.getElementById("header-drawer-avatar-btn");
    if (btn) {
      btn.setAttribute("aria-expanded", progress > 0.5 ? "true" : "false");
      btn.style.transition = animate ? `opacity ${motionMs(toOpen)}ms ${EASING}` : "none";
      btn.style.opacity = String(1 - progress);
      btn.style.pointerEvents = progress > 0.02 ? "none" : "";
    }
    syncDrawerHapticOverlay();
  }

  function scheduleProgress(next) {
    pendingProgress = next;
    if (dragFrame) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      if (!dragging) return;
      setProgress(pendingProgress, false);
    });
  }

  function flushMotion() {
    // Force layout so the closed transform, opacity, and will-change are committed
    // before the open/close tween starts. offsetWidth alone can miss a skipped frame on iOS.
    [
      drawerEl(),
      document.getElementById("kp-drawer-shield"),
      document.getElementById("kp-screen-card"),
      document.getElementById("main-content")
    ].forEach((node) => {
      if (node) void node.getBoundingClientRect();
    });
  }

  function armSettleWatch(token, duration) {
    const target = drawerEl() || document.getElementById("main-content");
    onSettleEnd = (event) => {
      if (event.target !== target) return;
      if (event.propertyName && event.propertyName !== "transform") return;
      finishSettle(token);
    };
    settleTarget = target;
    if (target) target.addEventListener("transitionend", onSettleEnd);
    // Keep a small pad so a missed transitionend still finishes after the tween,
    // without stripping the close transform while the drawer is still sliding.
    settleTimer = window.setTimeout(() => finishSettle(token), duration + 40);
  }

  function beginSettleTween(token, toOpen, duration) {
    if (token !== settleToken) return;
    flushMotion();
    setProgress(toOpen ? 1 : 0, true, toOpen);
    armSettleWatch(token, duration);
  }

  function lockScroll(lock) {
    const locked = document.body.dataset.drawerScrollLocked === "1";
    if (lock) {
      if (locked) return;
      scrollY = window.scrollY || window.pageYOffset || 0;
      document.body.dataset.drawerScrollLocked = "1";
      document.body.style.top = `-${scrollY}px`;
      document.body.style.position = "fixed";
      document.body.style.width = "100%";
    } else if (locked) {
      delete document.body.dataset.drawerScrollLocked;
      document.body.style.position = "";
      document.body.style.top = "";
      document.body.style.width = "";
      window.scrollTo(0, scrollY);
    }
  }

  function finishSettle(token) {
    if (token !== settleToken) return;
    settleToken += 1;
    clearSettleWatch();
    animating = false;
    closing = false;
    document.body.classList.remove("kp-drawer-animating");
    document.body.classList.remove("kp-drawer-closing");
    if (!open) {
      document.body.classList.remove("kp-drawer-live");
      shiftNodes().forEach((node) => {
        node.style.removeProperty("transform");
        node.style.removeProperty("transition");
        node.style.removeProperty("opacity");
        node.style.removeProperty("will-change");
        node.style.removeProperty("clip-path");
      });
      clearCardClip();
      clearHeaderAvatar();
      shiftCache = null;
      const shield = document.getElementById("kp-drawer-shield");
      if (shield) {
        shield.style.transition = "";
        shield.style.transform = "";
        shield.style.opacity = "";
        shield.style.willChange = "";
        shield.style.borderRadius = "";
      }
      const avatarBtn = document.getElementById("header-drawer-avatar-btn");
      if (avatarBtn) {
        avatarBtn.style.transition = "";
        avatarBtn.style.opacity = "";
        avatarBtn.style.pointerEvents = "";
      }
      const drawer = drawerEl();
      if (drawer) {
        drawer.style.transition = "";
        drawer.style.transform = "";
        drawer.style.opacity = "";
        drawer.style.willChange = "";
      }
      lockScroll(false);
      flushAfterClose();
    }
    const drawer = drawerEl();
    if (drawer) drawer.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function settle(toOpen) {
    cancelDragFrame();
    dragging = false;
    open = toOpen;
    closing = !toOpen;
    document.body.classList.toggle("kp-drawer-open", open);
    document.body.classList.remove("kp-drawer-dragging");
    document.body.classList.toggle("kp-drawer-closing", !open);
    document.body.classList.add("kp-drawer-animating");
    const duration = motionMs(toOpen);
    const token = ++settleToken;
    const fromRest = toOpen && progress <= 0.001;
    clearSettleWatch();
    // Drop any leftover drag transform/transition before the close or open tween.
    animating = true;
    setProgress(progress, false, toOpen);
    flushMotion();
    if (fromRest && !reduceMotion()) {
      // Paint the hidden start state for one frame, then start the slide.
      // Starting in the same turn as visibility/will-change made iOS skip the tween.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => beginSettleTween(token, toOpen, duration));
      });
    } else {
      beginSettleTween(token, toOpen, duration);
    }

    if (open) {
      pendingAfterClose = null;
      window.clearTimeout(afterCloseTimer);
      afterCloseTimer = 0;
      lockScroll(true);
      refreshIdentity();
      drawerEl()?.focus?.({ preventScroll: true });
    }
  }

  function flushAfterClose() {
    window.clearTimeout(afterCloseTimer);
    afterCloseTimer = 0;
    const next = pendingAfterClose;
    pendingAfterClose = null;
    if (typeof next === "function") next();
  }

  function openDrawer() {
    if (!homeReady() || overlayOpen()) return;
    ensureDom();
    refreshIdentity();
    if (!document.body.classList.contains("kp-drawer-open")) lockScroll(true);
    settle(true);
  }

  function closeDrawer(afterClose) {
    if (typeof afterClose === "function") pendingAfterClose = afterClose;
    if (closing && !dragging) return;
    if (!open && progress <= 0 && !animating && !dragging) {
      flushAfterClose();
      return;
    }
    settle(false);
  }

  function openOwnProfile() {
    // Drawer profile is an overlay on the current screen, not the mypage tab.
    // Keep _profileTabMode off so ← / swipe returns to the screen underneath.
    window._profileTabMode = false;
    window._profileViewingOtherFromTab = false;
    if (typeof window.openMyCollectorProfile === "function") {
      window.openMyCollectorProfile();
      return;
    }
    const user = currentUser();
    if (user?.uid && typeof window.openUserProfile === "function") {
      const name = (typeof window.getMyDisplayName === "function" && window.getMyDisplayName()) || displayName();
      const photo = (typeof window.getAppProfilePhoto === "function" && window.getAppProfilePhoto()) || profilePhoto() || "";
      window.openUserProfile(user.uid, name, photo);
    }
  }

  function runProfileAction() {
    let opened = false;
    const openProfile = () => {
      if (opened) return;
      opened = true;
      openOwnProfile();
    };
    closeDrawer(openProfile);
    // If the close tween misses transitionend, still open after the drawer is gone.
    afterCloseTimer = window.setTimeout(openProfile, motionMs(false) + 120);
  }

  function runAction(action) {
    if (action === "profile") {
      runProfileAction();
      return;
    }
    closeDrawer();
    const delay = reduceMotion() ? REDUCED_MS : Math.min(CLOSE_MS, 180);
    window.setTimeout(() => {
      if (action === "go") window.openAutoGoModal?.();
      else if (action === "drafts") window.openListingDraftsPanel?.();
      else if (action === "go-admin") window.location.href = "./go-admin.html";
      else if (action === "admin") window.openAdminModal?.();
      else if (action === "settings") {
        if (!currentUser()) window.login?.();
        else window.openAccountSettings?.();
      } else if (action === "help") {
        if (typeof window.openFaq === "function") window.openFaq();
        else location.href = "/terms";
      }
    }, delay);
  }

  function isDrawerControl(target) {
    return !!(target && target.closest && target.closest(
      "#kp-side-drawer [data-drawer-action], #kp-side-drawer [data-drawer-lang]"
    ));
  }

  function onDrawerClick(event) {
    event.stopPropagation();
    const langBtn = event.target.closest("[data-drawer-lang]");
    if (langBtn) {
      event.preventDefault();
      window.setAppLanguage?.(langBtn.getAttribute("data-drawer-lang"));
      renderLang();
      return;
    }
    const item = event.target.closest("[data-drawer-action]");
    if (!item) return;
    event.preventDefault();
    runAction(item.getAttribute("data-drawer-action"));
  }

  function isNavTarget(target) {
    return !!(target && target.closest && target.closest("#kpop-bottom-nav, #liquid-nav-root, .liquid-nav-shell, .liquid-nav-tabs"));
  }

  function inHorizontalScroller(target) {
    let node = target instanceof Element ? target : null;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      const ox = style.overflowX;
      if ((ox === "auto" || ox === "scroll") && node.scrollWidth > node.clientWidth + 4) return true;
      node = node.parentElement;
    }
    return false;
  }

  function pointOf(event) {
    if (event.touches && event.touches[0]) return event.touches[0];
    if (event.changedTouches && event.changedTouches[0]) return event.changedTouches[0];
    return event;
  }

  function onPointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!homeReady()) return;
    const point = pointOf(event);
    const target = event.target;
    if (isNavTarget(target)) return;

    if (open || progress > 0.02) {
      // Let menu / language buttons receive a normal click; do not start a
      // "tap-to-close" gesture that would call closeDrawer() on pointerup and
      // strip pointer-events before click fires.
      if (isDrawerControl(target)) {
        gesture = null;
        return;
      }
      lastX = point.clientX;
      lastAt = performance.now();
      velocity = 0;
      gesture = {
        mode: "close",
        startX: point.clientX,
        startY: point.clientY,
        startProgress: progress,
        locked: false,
        fromDrawer: !!(target && target.closest && target.closest("#kp-side-drawer")),
        pointerId: event.pointerId
      };
      return;
    }

    if (overlayOpen()) return;
    if (point.clientX > EDGE_PX) return;
    if (target.closest && target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (inHorizontalScroller(target)) return;
    lastX = point.clientX;
    lastAt = performance.now();
    velocity = 0;
    gesture = {
      mode: "open",
      startX: point.clientX,
      startY: point.clientY,
      startProgress: 0,
      locked: false,
      pointerId: event.pointerId
    };
  }

  function onPointerMove(event) {
    if (!gesture) return;
    if (gesture.pointerId != null && event.pointerId != null && event.pointerId !== gesture.pointerId) return;
    const point = pointOf(event);
    const dx = point.clientX - gesture.startX;
    const dy = point.clientY - gesture.startY;

    if (!gesture.locked) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > LOCK_PX) {
        gesture = null;
        return;
      }
      if (Math.abs(dx) < LOCK_PX) return;
      if (Math.abs(dx) <= Math.abs(dy) * 1.15) return;
      if (gesture.mode === "open" && dx <= 0) {
        gesture = null;
        return;
      }
      if (gesture.mode === "close" && dx >= 0) return;
      if (gesture.mode === "close" && gesture.fromDrawer && Math.abs(dy) >= Math.abs(dx)) {
        gesture = null;
        return;
      }
      gesture.locked = true;
      dragging = true;
      shiftCache = shiftNodes();
      document.body.classList.add("kp-drawer-dragging");
      if (!document.body.classList.contains("kp-drawer-open") && gesture.mode === "open") lockScroll(true);
    }

    const now = performance.now();
    velocity = (point.clientX - lastX) / Math.max(1, now - lastAt);
    lastX = point.clientX;
    lastAt = now;
    if (event.cancelable) event.preventDefault();
    const width = Math.max(1, openWidth());
    if (gesture.mode === "open") scheduleProgress(dx / width);
    else scheduleProgress(gesture.startProgress + dx / width);
  }

  function onPointerUp(event) {
    if (!gesture) return;
    if (gesture.pointerId != null && event.pointerId != null && event.pointerId !== gesture.pointerId) return;
    const point = pointOf(event);
    const dx = point.clientX - gesture.startX;
    const wasLocked = gesture.locked;
    const mode = gesture.mode;
    const tapTarget = event.target;
    gesture = null;
    if (!wasLocked) {
      // Backdrop / empty-area tap closes. Interactive controls are handled by click.
      if (mode === "close" && Math.abs(dx) < 8 && !isDrawerControl(tapTarget)) closeDrawer();
      return;
    }
    if (dragFrame) {
      cancelDragFrame();
      setProgress(pendingProgress, false);
    }
    const flicked = mode === "open" ? velocity > 0.45 && dx > 24 : velocity < -0.45 && dx < -24;
    const shouldOpen = mode === "open"
      ? flicked || progress >= 0.35 || dx > 56
      : !flicked && progress >= 0.65 && dx > -56;
    settle(shouldOpen);
  }

  function fireDrawerOpenHaptic(event) {
    // iOS Safari only plays checkbox-switch haptics inside a user-gesture turn.
    // Call this synchronously from click/pointerdown — never from setTimeout/await.
    try {
      if (typeof window.kpRememberHapticPoint === "function" && event) {
        window.kpRememberHapticPoint(event);
      }
      if (typeof window.kpFireHaptic === "function") {
        const point = event && typeof event.clientX === "number"
          ? { x: event.clientX, y: event.clientY, silentAudio: true, source: "drawer" }
          : { silentAudio: true, source: "drawer" };
        window.kpFireHaptic("light", point);
        return;
      }
    } catch (_) {}
    try { navigator.vibrate?.(10); } catch (_) {}
  }

  function syncDrawerHapticOverlay() {
    const btn = document.getElementById("header-drawer-avatar-btn");
    if (!btn) return;
    if (typeof window.kpAttachLikeHaptic === "function") {
      try { window.kpAttachLikeHaptic(btn); } catch (_) {}
    }
    const overlay = btn.querySelector(":scope > input.haptic-switch-overlay");
    if (!overlay) return;
    // Native switch haptics fire on the tap itself. Keep the overlay active only
    // while a tap would open the drawer, so closing stays silent.
    const allowOpenHaptic = !open && homeReady() && !overlayOpen();
    overlay.disabled = !allowOpenHaptic;
    overlay.style.pointerEvents = allowOpenHaptic ? "auto" : "none";
    overlay.setAttribute("aria-hidden", "true");
  }

  function bindAvatar() {
    const btn = document.getElementById("header-drawer-avatar-btn");
    if (!btn) return;
    syncDrawerHapticOverlay();
    if (btn.dataset.drawerBound) return;
    btn.dataset.drawerBound = "1";
    btn.addEventListener("click", (event) => {
      if (!open && homeReady() && !overlayOpen()) fireDrawerOpenHaptic(event);
      event.preventDefault();
      if (open) closeDrawer();
      else openDrawer();
    });
  }

  function onKey(event) {
    if (event.key === "Escape" && (open || progress > 0)) {
      event.preventDefault();
      closeDrawer();
    }
  }

  function boot() {
    ensureDom();
    bindAvatar();
    refreshIdentity();
    drawerEl()?.setAttribute("aria-hidden", "true");

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, { passive: false, capture: true });
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerUp, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("i18n-changed", refreshIdentity);
    window.addEventListener("mybias-profile-updated", refreshIdentity);
    window.addEventListener("resize", () => {
      shiftCache = null;
      if (progress > 0) setProgress(progress, false);
    });

    const observer = new MutationObserver(() => {
      if (!document.body.classList.contains("home-tab") && (open || progress > 0)) closeDrawer();
      bindAvatar();
      syncDrawerHapticOverlay();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    OVERLAY_SELECTOR.split(",").forEach((selector) => {
      const node = document.querySelector(selector.replace(":not(.hidden)", "").replace(".profile-visible", ""));
      if (node) observer.observe(node, { attributes: true, attributeFilter: ["class", "hidden", "aria-hidden"] });
    });
    window.addEventListener("app-splash-finished", syncDrawerHapticOverlay);

    // Keep header/drawer in sync with mypage when profile helpers become available.
    window.setInterval(() => {
      if (document.hidden) return;
      refreshIdentity();
      syncDrawerHapticOverlay();
    }, 2500);
  }

  window.MyBiasSideDrawer = {
    open: openDrawer,
    close: closeDrawer,
    refreshIdentity: refreshIdentity
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
