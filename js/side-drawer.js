(function () {
  "use strict";

  const EDGE_PX = 28;
  const OPEN_RATIO = 0.81;
  const DURATION_MS = 240;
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
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  }

  function buildDrawer() {
    const drawer = document.createElement("aside");
    drawer.id = "kp-side-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", "メニュー");
    drawer.innerHTML = `
      <div class="kp-drawer-head">
        <div class="kp-drawer-identity">
          <div class="kp-drawer-photo" id="kp-drawer-photo"><span id="kp-drawer-photo-fallback">ゲ</span></div>
          <div class="kp-drawer-name-row">
            <p class="kp-drawer-name" id="kp-drawer-name">ゲスト</p>
            <span class="kp-drawer-badge" id="kp-drawer-badge" hidden></span>
          </div>
          <p class="kp-drawer-handle" id="kp-drawer-handle"></p>
          <p class="kp-drawer-stats" id="kp-drawer-stats" hidden></p>
        </div>
        <div class="kp-drawer-subactions">
          <div class="kp-drawer-lang" id="kp-drawer-lang" role="group" aria-label="言語"></div>
        </div>
      </div>
      <nav class="kp-drawer-nav" aria-label="サイドメニュー">
        <button type="button" class="kp-drawer-item" data-drawer-action="profile">${icon('<circle cx="12" cy="8" r="3.2"/><path d="M5.5 19.2a6.5 6.5 0 0 1 13 0"/>')}<span>プロフィール</span></button>
        <button type="button" class="kp-drawer-item" data-drawer-action="go">${icon('<circle cx="9.2" cy="8.2" r="2.7"/><path d="M4.4 18.6a4.8 4.8 0 0 1 9.6 0"/><circle cx="16.4" cy="9" r="2.2"/><path d="M15.2 18.6a4.1 4.1 0 0 1 4.6-3.5"/>')}<span>共同購入（GO）</span></button>
        <button type="button" class="kp-drawer-item" data-drawer-action="drafts">${icon('<path d="M7 4.5h7l3 3V19.5H7z"/><path d="M14 4.5v3h3"/><path d="M9.5 12h5M9.5 15.5h3.5"/>')}<span>下書き</span></button>
        <div class="kp-drawer-admin" id="kp-drawer-admin" hidden>
          <button type="button" class="kp-drawer-item" data-drawer-action="go-admin">${icon('<path d="M10 7h9.5M10 12h9.5M10 17h6.5"/><path d="m3.8 7.1 1.5 1.5 2.6-2.8"/><path d="m3.8 12.1 1.5 1.5 2.6-2.8"/><path d="m3.8 17.1 1.5 1.5 2.6-2.8"/>')}<span>共同購入の管理</span></button>
          <button type="button" class="kp-drawer-item" data-drawer-action="admin">${icon('<path d="M12 3 4.5 6.5v5.2c0 4.6 3.2 8.1 7.5 9.3 4.3-1.2 7.5-4.7 7.5-9.3V6.5L12 3z"/><path d="m9 12.1 2.1 2.1 4.2-4.3"/>')}<span>管理画面</span></button>
        </div>
        <hr class="kp-drawer-rule">
        <button type="button" class="kp-drawer-item" data-drawer-action="settings">${icon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>')}<span>設定・プライバシー</span></button>
        <button type="button" class="kp-drawer-item" data-drawer-action="help">${icon('<circle cx="12" cy="12" r="8.2"/><path d="M9.6 9.5a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1.2.9-1.2 1.8"/><path d="M12 16.6h.01"/>')}<span>利用規約・ヘルプセンター</span></button>
      </nav>
    `;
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
    renderSocialStats();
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

  function renderLang() {
    const host = document.getElementById("kp-drawer-lang");
    if (!host) return;
    const current = typeof window.getAppLanguage === "function" ? window.getAppLanguage() : "ja";
    const labels = { ja: "JP", en: "EN", ko: "KR" };
    host.innerHTML = ["ja", "en", "ko"].map((lang) =>
      `<button type="button" data-drawer-lang="${lang}" class="${lang === current ? "is-active" : ""}" aria-pressed="${lang === current}">${labels[lang]}</button>`
    ).join("");
  }

  function liveShiftNodes() {
    if (!shiftCache) shiftCache = shiftNodes();
    return shiftCache;
  }

  function motionMs() {
    return reduceMotion() ? REDUCED_MS : DURATION_MS;
  }

  function motionTransition(animate) {
    if (!animate) return "none";
    const duration = motionMs();
    return `transform ${duration}ms ${EASING}, opacity ${duration}ms ${EASING}`;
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

  function setProgress(next, animate) {
    progress = Math.max(0, Math.min(1, next));
    const x = progress * openWidth();
    const drawerX = (progress - 1) * drawerWidth();
    const radius = progress > 0.02 ? 28 : 0;
    const transition = motionTransition(animate);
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
    syncHeaderAvatar(progress, transition);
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
    const drawer = drawerEl();
    if (drawer) void drawer.offsetWidth;
    const main = document.getElementById("main-content");
    if (main) void main.offsetWidth;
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
      }
      const drawer = drawerEl();
      if (drawer) {
        drawer.style.transition = "";
        drawer.style.transform = "";
        drawer.style.opacity = "";
        drawer.style.willChange = "";
      }
      lockScroll(false);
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
    const duration = motionMs();
    const token = ++settleToken;
    clearSettleWatch();
    // Drop any leftover drag transform/transition before the close or open tween.
    animating = true;
    setProgress(progress, false);
    flushMotion();
    setProgress(open ? 1 : 0, true);

    const target = drawerEl() || document.getElementById("main-content");
    onSettleEnd = (event) => {
      if (event.target !== target) return;
      if (event.propertyName && event.propertyName !== "transform") return;
      finishSettle(token);
    };
    settleTarget = target;
    if (target) target.addEventListener("transitionend", onSettleEnd);
    settleTimer = window.setTimeout(() => finishSettle(token), duration);

    if (open) {
      lockScroll(true);
      refreshIdentity();
      drawerEl()?.querySelector(".kp-drawer-item")?.focus?.({ preventScroll: true });
    }
  }

  function openDrawer() {
    if (!homeReady() || overlayOpen()) return;
    ensureDom();
    refreshIdentity();
    if (!document.body.classList.contains("kp-drawer-open")) lockScroll(true);
    settle(true);
  }

  function closeDrawer() {
    if (closing && !dragging) return;
    if (!open && progress <= 0 && !animating && !dragging) return;
    settle(false);
  }

  function runAction(action) {
    closeDrawer();
    const delay = reduceMotion() ? REDUCED_MS : Math.min(DURATION_MS, 180);
    window.setTimeout(() => {
      if (action === "profile") window.switchTab?.("mypage");
      else if (action === "go") window.openAutoGoModal?.();
      else if (action === "drafts") window.openListingDraftsPanel?.();
      else if (action === "go-admin") window.openGoBankAdmin?.();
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
          ? { x: event.clientX, y: event.clientY, silentAudio: true }
          : { silentAudio: true };
        window.kpFireHaptic("light", point);
        return;
      }
    } catch (_) {}
    try {
      if (typeof window.triggerHaptic === "function") {
        window.triggerHaptic("light");
        return;
      }
    } catch (_) {}
    try { navigator.vibrate?.(10); } catch (_) {}
  }

  function bindAvatar() {
    const btn = document.getElementById("header-drawer-avatar-btn");
    if (!btn || btn.dataset.drawerBound) return;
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
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });

    // Keep header/drawer in sync with mypage when profile helpers become available.
    window.setInterval(() => {
      if (document.hidden) return;
      refreshIdentity();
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
