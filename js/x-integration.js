/**
 * X（旧Twitter）連携。UI・oEmbed・認証・バッジはここで完結する。
 * 既存画面は mount() の1呼び出しだけ。
 */
(function () {
  "use strict";

  const STATUS_HOSTS = new Set(["x.com", "www.x.com", "mobile.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com", "m.twitter.com"]);
  const CODE_RE = /^KTRADE-[A-Z0-9]{4}$/;
  const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  let mounted = false;
  let badgeSerial = 0;
  const badgeCache = new Map();
  const pendingLoads = new Map();
  const badgeLoadGeneration = new Map();
  const codeCache = new Map();
  let badgeObserver = null;
  const badgeObserverOptions = { childList: true, subtree: true };

  function withBadgeObserverPaused(update) {
    if (badgeObserver) badgeObserver.disconnect();
    try {
      update();
    } finally {
      if (badgeObserver && document.body) badgeObserver.observe(document.body, badgeObserverOptions);
    }
  }

  function refs() {
    const bag = window.__autoGoRefs;
    if (!bag || !bag.db || typeof bag.doc !== "function" || typeof bag.getDoc !== "function") return null;
    return bag;
  }

  function currentUid() {
    return window.currentUser && window.currentUser.uid ? String(window.currentUser.uid) : "";
  }

  function authenticatedUser() {
    let compatAuth = null;
    try {
      compatAuth = window.firebase && typeof window.firebase.auth === "function"
        ? window.firebase.auth()
        : null;
    } catch (error) {
      console.warn("Firebase auth state could not be read for X verification UI:", error);
    }
    const user = compatAuth ? compatAuth.currentUser : window.currentUser;
    if (!user || !user.uid || user.isAnonymous === true || user.isGuest === true || user.guest === true) return null;
    const uid = String(user.uid).trim();
    if (!uid || uid.toLowerCase() === "guest" || uid.toLowerCase() === "anonymous") return null;
    return user;
  }

  function escapeHtml(value) {
    const amp = "\u0026";
    return String(value || "")
      .replace(/&/g, amp + "amp;")
      .replace(/</g, amp + "lt;")
      .replace(/>/g, amp + "gt;")
      .replace(/"/g, amp + "quot;")
      .replace(/'/g, amp + "#39;");
  }

  function toast(message, type) {
    if (typeof window.showToast === "function") window.showToast(message, type || "info");
  }

  function tierForCount(count) {
    if (count >= 1000) return "gold";
    if (count >= 500) return "silver";
    if (count >= 200) return "blue";
    return "";
  }

  function cleanUsername(value) {
    return String(value || "").trim()
      .replace(/^@+/, "")
      .replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "")
      .split(/[/?#]/)[0]
      .replace(/^@+/, "");
  }

  function profileUrl(value) {
    const handle = cleanUsername(value);
    return HANDLE_RE.test(handle) ? "https://x.com/" + handle : "";
  }

  function hasLineLink(user) {
    if (!user) return false;
    if (user.lineLinked === true) return true;
    return !!String(user.lineUserId || user.lineId || "").trim();
  }

  function hasXLink(user) {
    if (!user) return false;
    if (user.xVerified === true) return true;
    return HANDLE_RE.test(cleanUsername(user.xUsername));
  }

  function linkTier(user) {
    if (!user || user.isOfficial === true) return "";
    const line = hasLineLink(user);
    const x = hasXLink(user);
    if (line && x) return "silver";
    if (line || x) return "blue";
    return "";
  }

  function verifiedBadgeTier(user) {
    return trustTier(user);
  }

  function sameAccount(user) {
    const uid = String((user && (user.uid || user.userId)) || "");
    const mine = currentUid();
    return !!uid && !!mine && uid === mine;
  }

  function ownAccountFields() {
    const data = window.userData || {};
    const doc = data.firestoreDocument && typeof data.firestoreDocument === "object" ? data.firestoreDocument : {};
    return { data: data, doc: doc };
  }

  function isLineLinked(user) {
    if (user && (user.lineLinked === true || String(user.lineUserId || "").trim())) return true;
    if (!sameAccount(user)) return false;
    const own = ownAccountFields();
    return own.data.lineLinked === true || !!String(own.data.lineUserId || own.doc.lineUserId || "").trim();
  }

  function linkedXHandle(user) {
    const direct = cleanUsername(user && user.xUsername);
    if (HANDLE_RE.test(direct) && (user.xLinked === true || user.xVerified === true || !sameAccount(user))) return direct;
    if (!sameAccount(user)) return HANDLE_RE.test(direct) ? direct : "";
    const own = ownAccountFields();
    return cleanUsername(own.data.xUsername || own.doc.xUsername) || (HANDLE_RE.test(direct) ? direct : "");
  }

  function linkedXId(user) {
    if (!sameAccount(user)) return String((user && user.xLinked === true && user.xId) || "").trim();
    const own = ownAccountFields();
    return String(own.data.xId || own.doc.xId || "").trim();
  }

  function isXLinked(user) {
    if (!user) return false;
    if (user.xLinked === true || user.xVerified === true) return true;
    const uid = String(user.uid || user.userId || "");
    if (uid.startsWith("x:")) return true;
    if (!sameAccount(user)) return false;
    const own = ownAccountFields();
    const id = String(own.data.xId || own.doc.xId || "").trim();
    const handle = cleanUsername(own.data.xUsername || own.doc.xUsername);
    return !!id || HANDLE_RE.test(handle);
  }

  function myPageControlSignature(user) {
    if (user && (user.isOfficial === true || isOfficialUid(String(user.uid || "")))) return "official";
    if (!user || !user.uid) return "unverified";
    const tier = trustTier(user);
    if (!tier) return "unverified";
    const handle = cleanUsername(user.xUsername) || linkedXHandle(user);
    return tier + "|" + (HANDLE_RE.test(handle) ? handle : "") + "|" + (isLineLinked(user) ? "line" : "");
  }

  function tierLabel(tier) {
    if (tier === "silver") return "銀認証（LINE・X連携）";
    if (tier === "blue") return "青認証（LINEまたはX連携）";
    if (tier === "gold") return "金認証";
    return "";
  }

  function codeStorageKey(uid) {
    return "kpop-trade-x-verify-code:" + uid;
  }

  function normalizeCode(value) {
    return String(value || "").normalize("NFKC").trim().toUpperCase();
  }

  function ensureCode(uid) {
    if (codeCache.has(uid)) return codeCache.get(uid);
    const key = codeStorageKey(uid);
    let rawSaved = "";
    let saved = "";
    try {
      rawSaved = localStorage.getItem(key) || "";
      saved = normalizeCode(rawSaved);
    }
    catch (error) { console.warn("x verify code storage could not be read:", error); }
    if (CODE_RE.test(saved)) {
      codeCache.set(uid, saved);
      if (saved !== rawSaved) {
        try { localStorage.setItem(key, saved); }
        catch (error) { console.warn("x verify code normalization could not be saved:", error); }
      }
      return saved;
    }
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    let code = "KTRADE-";
    for (let i = 0; i < bytes.length; i += 1) code += alphabet[bytes[i] % alphabet.length];
    codeCache.set(uid, code);
    try { localStorage.setItem(key, code); }
    catch (error) { console.warn("x verify code storage could not be saved:", error); }
    return code;
  }

  function scallopPath() {
    const cx = 12;
    const cy = 12;
    const bumps = 14;
    let path = "";
    for (let i = 0; i < bumps; i += 1) {
      const a0 = (Math.PI * 2 * i) / bumps - Math.PI / 2;
      const a1 = (Math.PI * 2 * (i + 1)) / bumps - Math.PI / 2;
      const am = (a0 + a1) / 2;
      const x0 = cx + Math.cos(a0) * 7.15;
      const y0 = cy + Math.sin(a0) * 7.15;
      const x1 = cx + Math.cos(a1) * 7.15;
      const y1 = cy + Math.sin(a1) * 7.15;
      const xc = cx + Math.cos(am) * 10.35;
      const yc = cy + Math.sin(am) * 10.35;
      path += (i === 0 ? "M" : "L") + x0.toFixed(2) + " " + y0.toFixed(2) + "Q" + xc.toFixed(2) + " " + yc.toFixed(2) + " " + x1.toFixed(2) + " " + y1.toFixed(2);
    }
    return path + "Z";
  }

  function badgeFill(tier, gradientId) {
    if (tier === "gold") return "url(#" + gradientId + ")";
    if (tier === "silver") return "url(#" + gradientId + ")";
    return "#1D9BF0";
  }

  function renderCheckIcon(tier, size) {
    const gradientId = "x-badge-grad-" + (badgeSerial += 1);
    const gradient = tier === "gold"
      ? `<linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E5B80B"/><stop offset="1" stop-color="#FACC15"/></linearGradient>`
      : tier === "silver"
        ? `<linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#94A3B8"/><stop offset="1" stop-color="#E2E8F0"/></linearGradient>`
        : "";
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><defs>${gradient}</defs><path fill="${badgeFill(tier, gradientId)}" d="${scallopPath()}"></path><path fill="#fff" d="M7.15 12.15l2.55 2.55 6.15-6.7 1.15 1.05-7.3 7.95-3.7-3.7z"></path></svg>`;
  }

  function isOfficialUid(uid) {
    return !!uid && typeof window.__isOfficialXBadgeUid === "function" && window.__isOfficialXBadgeUid(uid);
  }

  function officialBadgeMarkup() {
    return `<span class="x-official-badge" role="img" aria-label="OFFICIAL（運営公式）" title="OFFICIAL（運営公式）"><span>OFFICIAL</span><span class="x-official-badge-ja">運営公式</span></span>`;
  }

  function badgeSlotMarkup(uid, content) {
    return `<span class="x-badge-slot" data-x-badge-user="${escapeHtml(uid)}">${content || ""}</span>`;
  }

  function renderBadge(user, options) {
    if (!user) return "";
    const uid = String(user.uid || user.userId || "");
    const shouldLink = !options || options.link !== false;
    const isOfficial = user.isOfficial === true || isOfficialUid(uid);
    if (isOfficial) {
      const content = officialBadgeMarkup() + (shouldLink ? renderProfileXLink(user) : "");
      return shouldLink && uid ? badgeSlotMarkup(uid, content) : content;
    }
    let source = user;
    if (uid && badgeCache.has(uid)) source = Object.assign({}, user, badgeCache.get(uid) || {});
    if (uid && !badgeCache.has(uid)) loadPublicBadge(uid).then(() => paintBadges());
    const verifiedBadge = renderTrustMarks(source, { link: shouldLink });
    if (shouldLink && uid) return badgeSlotMarkup(uid, verifiedBadge);
    return verifiedBadge;
  }

  function renderCheckBadge(user) {
    return renderTrustMarks(user, { link: false });
  }

  function hasXTrust(user) {
    return isXLinked(user);
  }

  function trustTier(user) {
    const x = hasXTrust(user);
    const line = isLineLinked(user);
    if (x && line) return "silver";
    if (x || line) return "blue";
    return "";
  }

  function trustLabel(user, tier) {
    if (tier === "silver") return "XとLINEを連携済み";
    if (isLineLinked(user)) return "LINE連携済み";
    return "X連携済み";
  }

  function renderTrustMarks(user, options) {
    const tier = trustTier(user);
    if (!tier) return "";
    const shouldLink = !options || options.link !== false;
    const handle = cleanUsername(user && user.xUsername);
    const label = trustLabel(user, tier);
    const signature = tier + "|" + handle;
    const icon = renderCheckIcon(tier, 23);
    const href = shouldLink && tier !== "silver" ? profileUrl(handle) : "";
    return href
      ? `<a class="x-badge x-badge-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" data-x-badge data-x-signature="${escapeHtml(signature)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icon}<span class="x-badge-tip">${escapeHtml(label)}</span></a>`
      : `<span class="x-badge" data-x-badge data-x-signature="${escapeHtml(signature)}" tabindex="0" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icon}<span class="x-badge-tip">${escapeHtml(label)}</span></span>`;
  }

  function renderProfileXLink(user) {
    if (!user || user.xVerified !== true) return "";
    const handle = cleanUsername(user.xUsername);
    const href = profileUrl(handle);
    if (!href) return "";
    return `<a class="x-profile-x-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" aria-label="Xアカウント @${escapeHtml(handle)} を開く">@${escapeHtml(handle)} ↗</a>`;
  }

  function renderLinkedBadge(user) {
    return renderTrustMarks(user, { link: true });
  }

  function renderMyPageControl(user) {
    const activeUser = authenticatedUser();
    if (!activeUser || !user || !user.uid || String(user.uid) !== String(activeUser.uid)) return "";
    user = Object.assign({}, activeUser, user, { uid: String(activeUser.uid) });
    const uid = String(activeUser.uid);
    if (badgeCache.has(uid) && badgeCache.get(uid)) {
      user = Object.assign({}, user, badgeCache.get(uid));
    }
    const isOfficial = user.isOfficial === true || isOfficialUid(uid);
    if (isOfficial) {
      return `<button type="button" class="x-mypage-verify-trigger is-verified is-official" data-badge-rendered="1" data-badge-signature="official" aria-label="MyBias運営公式。タップしてX認証を確認" aria-controls="x-verify-page" aria-expanded="false">${officialBadgeMarkup()}</button>`;
    }
    let source = user;
    if (badgeCache.has(uid) && badgeCache.get(uid)) source = Object.assign({}, source, badgeCache.get(uid));
    if (!badgeCache.has(uid)) {
      loadPublicBadge(uid).then((verifiedUser) => {
        if (verifiedUser) refreshMyPageControl(verifiedUser);
      });
    }
    const tier = trustTier(source);
    const label = tier
      ? trustLabel(source, tier) + "。タップして連携情報を確認"
      : "認証を受ける";
    const content = tier
      ? `<span class="x-badge" role="img" aria-label="${escapeHtml(label)}">${renderCheckIcon(tier, 23)}</span>`
      : `${renderCheckIcon("blue", 23)}<span>認証を受ける</span>`;
    const signature = myPageControlSignature(user);
    return `<button type="button" class="x-mypage-verify-trigger${tier ? " is-verified" : ""}" data-badge-rendered="1" data-badge-signature="${escapeHtml(signature)}" aria-label="${escapeHtml(label)}" aria-controls="x-verify-page" aria-expanded="false">${content}</button>`;
  }

  function refreshMyPageControl(user) {
    const name = document.getElementById("mypage-name");
    if (!name) return;
    const activeUser = authenticatedUser();
    if (!activeUser) {
      withBadgeObserverPaused(() => {
        name.querySelectorAll(".x-mypage-verify-trigger, .x-profile-x-link, .x-official-badge, .official-badge").forEach((el) => el.remove());
      });
      const page = document.getElementById("x-verify-page");
      if (page && !page.hidden) setVerifyPageOpen(false);
      return;
    }
    if (user && user.uid && String(user.uid) !== String(activeUser.uid)) user = null;
    user = Object.assign({}, activeUser, user || {}, { uid: String(activeUser.uid) });
    if (user.xVerified !== true && badgeCache.has(String(activeUser.uid)) && badgeCache.get(String(activeUser.uid))) {
      user = Object.assign({}, user, badgeCache.get(String(activeUser.uid)));
    }
    const signature = myPageControlSignature(user);
    const renderKey = [
      activeUser.uid,
      signature,
      user.xVerified === true || isXLinked(user) ? "x" : "nox",
      isLineLinked(user) ? "line" : "noline",
      !!authenticatedUser()
    ].join("|");
    const current = name.querySelector(".x-mypage-verify-trigger");
    if (current?.getAttribute("data-rendered-key") === renderKey && !name.querySelector(".x-profile-x-link")) return;
    const html = renderMyPageControl(user);
    withBadgeObserverPaused(() => {
      name.querySelectorAll(".x-mypage-verify-trigger, .x-profile-x-link, .x-official-badge").forEach((el) => el.remove());
      if (html) {
        const template = document.createElement("template");
        template.innerHTML = html;
        const trigger = template.content.querySelector(".x-mypage-verify-trigger");
        trigger?.setAttribute("data-rendered-key", renderKey);
        while (template.content.firstElementChild) name.appendChild(template.content.firstElementChild);
      }
    });
  }

  function setVerifyPageOpen(open) {
    const page = document.getElementById("x-verify-page");
    if (!page) return;
    const wasOpen = !page.hidden;
    if (wasOpen === open) return;
    document.querySelectorAll("#mypage-name .x-mypage-verify-trigger").forEach((trigger) => {
      trigger.setAttribute("aria-expanded", String(open));
    });
    page.hidden = !open;
    if (open) {
      page.scrollTop = 0;
      page.dataset.previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      renderOauthVerifyStatus();
      page.querySelector("#x-verify-back")?.focus({ preventScroll: true });
    } else if (page.dataset.previousBodyOverflow !== undefined) {
      document.body.style.overflow = page.dataset.previousBodyOverflow;
      delete page.dataset.previousBodyOverflow;
    }
  }

  function injectStyle() {
    if (document.getElementById("x-integration-style")) return;
    const style = document.createElement("style");
    style.id = "x-integration-style";
    style.textContent = `
      .x-import-box{background:#f5f5f7;border-radius:14px;padding:12px;display:grid;gap:8px}
      .x-import-box label{font-size:12px;font-weight:800;color:#111}
      .x-verify-page[hidden]{display:none!important}
      .x-verify-page{position:fixed;inset:0;z-index:9990;box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain;background:#f3f4f6;padding:calc(10px + var(--app-safe-top, env(safe-area-inset-top, 0px))) 16px calc(18px + var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)));color:#111827}
      .x-verify-page-inner{width:min(100%,680px);min-height:100%;margin:0 auto;display:flex;flex-direction:column;gap:14px}
      .x-verify-page-header{position:sticky;top:0;z-index:2;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:9px 0;background:#f3f4f6}
      .x-verify-back{justify-self:start;border:1px solid #d1d5db;border-radius:999px;background:#fff;color:#111827;padding:9px 13px;font-size:13px;font-weight:800;white-space:nowrap}
      .x-verify-page-title{margin:0;font-size:17px;font-weight:900;text-align:center;white-space:nowrap}
      .x-verify-spacer{width:1px}
      .x-verify-intro,.x-verify-step,.x-verify-tier-guide{border:1px solid #e5e7eb;border-radius:16px;background:#fff;padding:16px;box-shadow:0 2px 8px rgba(15,23,42,.04)}
      .x-verify-intro{font-size:13px;line-height:1.6;color:#4b5563}
      .x-verify-step{display:grid;gap:10px}
      .x-verify-step-title{margin:0;font-size:14px;font-weight:900;color:#111827}
      .x-verify-step-copy{margin:0;font-size:13px;line-height:1.6;color:#4b5563}
      .x-verify-code-wrap{display:flex;align-items:center;justify-content:space-between;gap:8px;border:1px dashed #9ca3af;border-radius:12px;background:#f9fafb;padding:10px 12px}
      .x-verify-code{font-size:15px;line-height:1.45;color:#111;font-weight:900;letter-spacing:.04em;overflow-wrap:anywhere}
      .x-verify-post-text{border-radius:10px;background:#f3f4f6;padding:10px;font-size:12px;line-height:1.5;color:#374151;overflow-wrap:anywhere}
      .x-verify-compose{justify-self:start;color:#1d9bf0;font-size:13px;font-weight:800;text-decoration:underline}
      .x-verify-page .x-verify-box{display:grid;gap:10px}
      .x-verify-page .x-verify-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}
      .x-verify-page .x-verify-row input{min-height:42px;font-size:14px}
      .x-verify-page .x-verify-row button,.x-verify-copy{min-height:40px}
      .x-verify-tier-guide{display:grid;gap:9px}
      .x-verify-tier-guide h3{margin:0;font-size:14px;font-weight:900}
      .x-verify-tier-row{display:flex;align-items:center;gap:8px;font-size:13px;color:#374151}
      @media(max-width:420px){.x-verify-page-header{grid-template-columns:1fr auto}.x-verify-page-title{grid-column:1/-1;grid-row:1;text-align:center}.x-verify-back{grid-column:1;grid-row:2}.x-verify-spacer{display:none}.x-verify-code-wrap{align-items:flex-start;flex-direction:column}.x-verify-page .x-verify-row{grid-template-columns:1fr}}
      .x-mypage-verify-trigger{display:inline-flex;align-items:center;gap:5px;margin-left:8px;padding:5px 11px;border:1px solid #CFD9DE;border-radius:9999px;background:#fff;color:#0F1419;font-size:13px;font-weight:700;line-height:1.2;vertical-align:middle;white-space:nowrap;cursor:pointer}
      .x-mypage-verify-trigger:hover{background:#f7f9f9}
      .x-mypage-verify-trigger.is-verified{padding:0;border:0;background:transparent}
      .x-mypage-verify-trigger.is-verified:hover{background:transparent}
      .x-mypage-verify-trigger .x-badge{margin:0}
      .x-verified-label{display:inline-flex;align-items:center;padding:5px 10px;border:1px solid #CFD9DE;border-radius:9999px;background:#fff;color:#0F1419;font-size:12px;font-weight:700;line-height:1.2}
      .x-profile-x-link{display:inline-flex;align-items:center;gap:3px;color:#1D9BF0;font-size:11px;font-weight:800;text-decoration:none;white-space:nowrap}
      .x-profile-x-link:hover{text-decoration:underline}
      .x-badge-slot{display:inline-flex;align-items:center;vertical-align:middle}
      .x-badge-slot:empty{display:none}
      .x-import-row,.x-verify-row{display:flex;gap:6px}
      .x-import-row input,.x-verify-row input{flex:1;min-width:0;border:1px solid #e5e7eb;border-radius:10px;padding:8px 10px;font-size:12px;background:#fff}
      .x-import-row button,.x-verify-row button,.x-verify-actions button,.x-verify-copy{border:0;border-radius:999px;padding:8px 12px;font-size:12px;font-weight:800;background:#111;color:#fff}
      .x-import-status,.x-verify-status,.x-verify-code{font-size:11px;line-height:1.45;color:#4b5563}
      .x-verify-code{font-weight:800;color:#111;letter-spacing:.04em}
      .x-official-badge{display:inline-flex;align-items:center;gap:3px;margin-left:4px;padding:3px 7px;border-radius:999px;background:#111827;color:#facc15;font-size:9px;font-weight:900;letter-spacing:.04em;line-height:1;vertical-align:middle;white-space:nowrap}
      .x-official-badge-ja{color:#fff;font-size:8px}
      .x-badge{position:relative;display:inline-flex;align-items:center;margin-left:5px;vertical-align:middle;line-height:0}
      .x-badge-link{color:inherit;text-decoration:none}
      #public-profile-name .x-verify-slot,#public-profile-name .official-badge-slot{display:inline-flex;align-items:center}
      .x-badge-tip{display:none;position:absolute;left:50%;top:calc(100% + 6px);transform:translateX(-50%);z-index:40;white-space:nowrap;background:#111;color:#fff;font-size:11px;font-weight:700;line-height:1.3;padding:6px 8px;border-radius:8px}
      .x-badge:hover .x-badge-tip,.x-badge:focus .x-badge-tip,.x-badge:focus-within .x-badge-tip{display:block}
    `;
    document.head.appendChild(style);
  }

  async function fetchJson(url, includeDirect) {
    const targets = (includeDirect === false ? [] : [url]).concat([
      "https://corsproxy.io/?" + encodeURIComponent(url),
      "https://api.allorigins.win/raw?url=" + encodeURIComponent(url),
      "https://api.codetabs.com/v1/proxy?quest=" + encodeURIComponent(url)
    ]);
    let lastError = null;
    for (let i = 0; i < targets.length; i += 1) {
      try {
        const response = await fetch(targets[i], { method: "GET" });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const payload = await response.json();
        if (payload && typeof payload.contents === "string") {
          try { return JSON.parse(payload.contents); } catch (_) { return payload; }
        }
        return payload;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("取得に失敗しました");
  }

  function fetchJsonp(url) {
    return new Promise((resolve, reject) => {
      const callbackName = "__xOembedCallback" + Date.now().toString(36) + (++badgeSerial).toString(36);
      const script = document.createElement("script");
      let settled = false;
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        script.remove();
        try { delete window[callbackName]; } catch (_) { window[callbackName] = undefined; }
      };
      const finish = (error, payload) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(payload);
      };
      const timeoutId = window.setTimeout(() => finish(new Error("JSONP timeout")), 8000);
      window[callbackName] = (payload) => finish(null, payload);
      script.onerror = () => finish(new Error("JSONP request failed"));
      script.src = url + "&callback=" + encodeURIComponent(callbackName);
      (document.head || document.documentElement).appendChild(script);
    });
  }

  function htmlToText(html) {
    const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
    return (parsed.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  function normalizePostText(value) {
    return String(value || "")
      .normalize("NFKC")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .toUpperCase()
      .replace(/\s+/g, "");
  }

  function parseStatusUrl(raw) {
    const rawUrl = String(raw || "").normalize("NFKC").trim();
    let parsedUrl;
    try { parsedUrl = new URL(rawUrl); }
    catch (_) { return null; }
    if (!["https:", "http:"].includes(parsedUrl.protocol) || !STATUS_HOSTS.has(parsedUrl.hostname.toLowerCase())) return null;
    const path = parsedUrl.pathname.replace(/\/+$/, "");
    const named = path.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,30})$/i);
    if (named) {
      return {
        url: `https://x.com/${named[1]}/status/${named[2]}`,
        handle: named[1],
        postId: named[2]
      };
    }
    const bare = path.match(/^\/i\/web\/status\/(\d{1,30})$/i);
    if (bare) return { url: `https://x.com/i/web/status/${bare[1]}`, handle: "", postId: bare[1] };
    return null;
  }

  async function loadOEmbed(statusUrl) {
    const endpoint = "https://publish.twitter.com/oembed?omit_script=true&url=" + encodeURIComponent(statusUrl);
    let data;
    try {
      data = await fetchJsonp(endpoint);
    } catch (jsonpError) {
      try { data = await fetchJson(endpoint, false); }
      catch (fetchError) {
        console.error("X post retrieval failed:", { jsonpError, fetchError });
        const error = new Error("ポストの取得に失敗しました（非公開アカウントの可能性があります）");
        error.code = fetchError && fetchError.code ? fetchError.code : "x/post-fetch-failed";
        throw error;
      }
    }
    const text = htmlToText(data && data.html);
    const authorUrl = String((data && data.author_url) || "");
    const authorHandle = (authorUrl.match(/\/([A-Za-z0-9_]{1,15})\/?$/) || [])[1] || "";
    if (!text && !authorHandle) throw new Error("ポストの取得に失敗しました（非公開アカウントの可能性があります）");
    return {
      text: text,
      authorName: String((data && data.author_name) || ""),
      handle: authorHandle
    };
  }

  async function loadFollowers(handle) {
    const endpoint = "https://cdn.syndication.twimg.com/widgets/followbutton/info.json?screen_names=" + encodeURIComponent(handle);
    const data = await fetchJson(endpoint);
    const row = Array.isArray(data) ? data[0] : data;
    const count = Number(row && (row.followers_count != null ? row.followers_count : row.followersCount));
    if (!Number.isFinite(count) || count < 0) throw new Error("フォロワー数を取得できませんでした");
    return Math.floor(count);
  }

  function setField(id, value) {
    const el = document.getElementById(id);
    if (!el || value == null || value === "") return false;
    el.value = String(value).slice(0, el.maxLength > 0 ? el.maxLength : 1000);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function selectByLabel(select, label) {
    if (!select || !label) return false;
    const needle = String(label).toLowerCase();
    const option = Array.from(select.options || []).find((item) => {
      const value = String(item.value || "").toLowerCase();
      const text = String(item.textContent || "").toLowerCase();
      return value === needle || text === needle || text.includes(needle) || value.includes(needle);
    });
    if (!option) return false;
    select.value = option.value;
    select.classList.toggle("is-placeholder", !select.value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function extractListing(text) {
    const source = String(text || "");
    const give = (source.match(/(?:【\s*譲\s*】|譲\s*[:：]|出すもの\s*[:：])\s*([^【\n]{1,160})/) || [])[1] || "";
    const want = (source.match(/(?:【\s*求\s*】|求\s*[:：]|希望(?:するもの)?\s*[:：])\s*([^【\n]{1,100})/) || [])[1] || "";
    const groups = Array.isArray(window.KPOP_GROUPS) ? window.KPOP_GROUPS.slice() : ["ILLIT"];
    groups.sort((a, b) => b.length - a.length);
    const group = groups.find((name) => name && name !== "その他 K-POP" && source.toLowerCase().includes(String(name).toLowerCase())) || "";
    const members = (window.KPOP_GROUP_MEMBERS && window.KPOP_GROUP_MEMBERS[group]) || [];
    const member = members.find((name) => source.includes(name)) || "";
    const conditions = [];
    if (/手渡し/.test(source)) conditions.push("手渡し");
    if (/郵送|普通郵便|クリックポスト|ゆうパケット|レターパック|宅配/.test(source)) conditions.push("郵送");
    if (/同日発送/.test(source)) conditions.push("同日発送");
    return {
      give: give.trim(),
      want: want.trim(),
      group: group,
      member: member,
      handover: conditions.includes("手渡し"),
      mail: conditions.includes("郵送"),
      sameDay: conditions.includes("同日発送"),
      conditions: conditions
    };
  }

  async function applyImport(statusEl) {
    const input = document.getElementById("x-import-url");
    const parsed = parseStatusUrl(input && input.value);
    if (!parsed) {
      statusEl.textContent = "XのポストURL（https://x.com/.../status/...）を入力してください";
      return;
    }
    statusEl.textContent = "読み込み中…";
    const post = await loadOEmbed(parsed.url);
    const extracted = extractListing(post.text);
    if (extracted.give) setField("input-give", extracted.give);
    if (extracted.want) setField("input-want", extracted.want);
    if (extracted.group) {
      const groupSelect = document.getElementById("input-kpop-group");
      if (groupSelect) {
        const canonical = window.normalizeKpopGroup?.(extracted.group) || extracted.group;
        selectByLabel(groupSelect, canonical);
      }
    }
    window.setTimeout(() => {
      if (extracted.member) selectByLabel(document.getElementById("input-member"), extracted.member);
    }, 0);
    const handover = document.getElementById("post-handover-ok");
    if (handover && extracted.handover) {
      handover.checked = true;
      handover.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (extracted.mail) {
      const shipping = document.getElementById("input-shipping");
      if (shipping && !shipping.value) setField("input-shipping", "regular");
    }
    const note = [post.text, extracted.conditions.length ? "取引条件: " + extracted.conditions.join(" / ") : ""].filter(Boolean).join("\n");
    setField("input-desc", note);
    statusEl.textContent = "ポストを反映しました" + (post.authorName ? "（" + post.authorName + "）" : "");
  }

  function ensureImportBox() {
    if (document.getElementById("x-import-box")) return;
    const host = document.getElementById("x-import-host") || document.getElementById("post-modal-body");
    if (!host) return;
    const box = document.createElement("div");
    box.id = "x-import-box";
    box.className = "x-import-box";
    box.innerHTML = `
      <label for="x-import-url">XのポストURLから自動入力</label>
      <div class="x-import-row">
        <input id="x-import-url" type="url" inputmode="url" placeholder="https://x.com/.../status/..." autocomplete="off">
        <button type="button" id="x-import-btn">読み込む</button>
      </div>
      <p id="x-import-status" class="x-import-status" role="status"></p>`;
    host.appendChild(box);
    box.querySelector("#x-import-btn").addEventListener("click", async () => {
      const statusEl = document.getElementById("x-import-status");
      const button = document.getElementById("x-import-btn");
      if (button) button.disabled = true;
      try {
        await applyImport(statusEl);
      } catch (error) {
        console.warn("X post import failed:", error);
        if (statusEl) statusEl.textContent = "ポストを読み込めませんでした。URLを確認するか、時間をおいて再試行してください";
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  function ensureVerifyPage() {
    if (document.getElementById("x-verify-page")) return;
    const page = document.createElement("section");
    page.id = "x-verify-page";
    page.className = "x-verify-page";
    page.hidden = true;
    page.setAttribute("role", "dialog");
    page.setAttribute("aria-modal", "true");
    page.setAttribute("aria-labelledby", "x-verify-page-title");
    page.innerHTML = `
      <div class="x-verify-page-inner">
        <header class="x-verify-page-header">
          <button type="button" class="x-verify-back" id="x-verify-back">← マイページへ戻る</button>
          <h1 class="x-verify-page-title" id="x-verify-page-title">Xアカウント認証</h1>
          <span class="x-verify-spacer" aria-hidden="true"></span>
        </header>
        <p class="x-verify-intro">XとLINEの連携でチェックの色が決まります。片方だけなら青、両方連携していると銀です。</p>
        <section class="x-verify-step" aria-labelledby="x-verify-status-title">
          <h2 class="x-verify-step-title" id="x-verify-status-title">連携状態</h2>
          <p id="x-verify-linked-status" class="x-verify-step-copy">状態を確認しています…</p>
          <button type="button" id="x-verify-link-btn" class="x-verify-copy">Xを連携する</button>
        </section>
        <section class="x-verify-tier-guide" aria-label="認証バッジの色">
          <h3>チェックマークの色</h3>
          <div class="x-verify-tier-row">${renderCheckIcon("blue", 23)}<span>XかLINEの片方だけ：青チェック</span></div>
          <div class="x-verify-tier-row">${renderCheckIcon("silver", 23)}<span>XとLINEの両方：銀チェック</span></div>
        </section>
      </div>`;
    document.body.appendChild(page);
    page.querySelector("#x-verify-back").addEventListener("click", () => setVerifyPageOpen(false));
    page.querySelector("#x-verify-link-btn").addEventListener("click", () => { startXVerifyLink(); });
    renderOauthVerifyStatus();
  }

  function startXVerifyLink() {
    if (typeof window.startTwitterAccountLink === "function") {
      window.startTwitterAccountLink();
      return;
    }
    toast("X連携を開始できませんでした", "error");
  }

  function renderOauthVerifyStatus() {
    const status = document.getElementById("x-verify-linked-status");
    const button = document.getElementById("x-verify-link-btn");
    const user = authenticatedUser();
    if (!status || !button) return;
    if (!user) {
      status.textContent = "ログインするとX連携で認証できます。";
      button.hidden = false;
      button.textContent = "Xでログインする";
      return;
    }
    const handle = linkedXHandle(user);
    const xLinked = isXLinked(user) || isXLinked(Object.assign({ uid: String(user.uid) }, window.userData || {}));
    const lineLinked = isLineLinked(user);
    const handleText = HANDLE_RE.test(handle) ? "@" + handle : "X";
    if (xLinked && lineLinked) {
      status.textContent = handleText + " とLINEを両方連携済みです。銀のチェックが付きます。";
      button.hidden = true;
      return;
    }
    if (xLinked) {
      status.textContent = handleText + " を連携済みです。LINEも連携すると銀、今は青のチェックです。";
      button.hidden = true;
      return;
    }
    if (lineLinked) {
      status.textContent = "LINEを連携済みです。Xも連携すると銀、今は青のチェックです。";
      button.hidden = false;
      button.textContent = "Xを連携する";
      return;
    }
    status.textContent = "まだXもLINEも連携されていません。片方だけなら青、両方なら銀のチェックです。";
    button.hidden = false;
    button.textContent = "Xを連携する";
  }

  async function openMyPageXVerify() {
    const user = authenticatedUser();
    if (!user) {
      toast("ログインしてください", "info");
      if (typeof window.openAuthChoiceModal === "function") window.openAuthChoiceModal();
      return;
    }
    const xLinked = isXLinked(user) || isXLinked(Object.assign({ uid: String(user.uid) }, window.userData || {}));
    if (!xLinked && !isLineLinked(user)) {
      startXVerifyLink();
      return;
    }
    ensureVerifyPage();
    renderOauthVerifyStatus();
    setVerifyPageOpen(true);
  }

  function activeVerifyElement(page, selector) {
    if (!page) return null;
    const matches = Array.from(page.querySelectorAll(selector));
    return matches.find((element) => {
      const style = window.getComputedStyle(element);
      return !element.disabled && element.getClientRects().length > 0 && style.visibility !== "hidden" && style.display !== "none";
    }) || matches.find((element) => !element.disabled) || matches[0] || null;
  }

  function refreshVerifyCode() {
    const el = document.getElementById("x-verify-code");
    const postText = document.getElementById("x-verify-post-text");
    const composeLink = document.getElementById("x-verify-compose");
    const uid = currentUid();
    const code = uid ? ensureCode(uid) : "";
    const next = code ? "認証コード: " + code : "ログインすると認証コードを発行できます";
    if (el && el.textContent !== next) el.textContent = next;
    if (postText) postText.textContent = code ? "MyBiasのXアカウント認証用コード：" + code : "ログイン後に専用コードが表示されます。";
    if (composeLink) composeLink.href = "https://x.com/intent/post?text=" + encodeURIComponent(code ? "MyBiasのXアカウント認証用コード：" + code : "");
  }

  async function persistCode(uid, code) {
    const bag = refs();
    if (!bag || typeof bag.updateDoc !== "function") {
      throw new Error("認証コード保存エラー: Firestoreの準備ができていません");
    }
    try {
      await bag.updateDoc(bag.doc(bag.db, "users", uid), { xVerifyCode: code });
    } catch (error) {
      console.error("X verification code could not be saved:", error);
      throw new Error("認証コード保存エラー: " + (error && error.code ? error.code : "Firestoreへの保存に失敗しました"));
    }
  }

  async function verifyAccount() {
    const result = document.getElementById("x-verify-result");
    const page = document.getElementById("x-verify-page");
    const button = activeVerifyElement(page, "#x-verify-btn");
    const uid = currentUid();
    if (!uid) {
      if (result) result.textContent = "ログインしてください";
      return;
    }
    const bag = refs();
    if (!bag || typeof bag.runTransaction !== "function") {
      if (result) result.textContent = "認証の準備中です。少し待って再試行してください";
      return;
    }
    const input = activeVerifyElement(page, "#x-verify-url");
    const parsed = parseStatusUrl(input && input.value);
    if (!parsed) {
      if (result) result.textContent = "URLの形式が正しくありません。x.com/.../status/... のポストURLを入力してください";
      return;
    }
    if (button) button.disabled = true;
    if (result) result.textContent = "確認中…";
    let stage = "認証コードの保存";
    try {
      const code = ensureCode(uid);
      await persistCode(uid, code);
      stage = "ポストの取得";
      const post = await loadOEmbed(parsed.url);
      const authorHandle = String(post.handle || "").trim();
      const urlHandle = String(parsed.handle || "").trim();
      if (authorHandle && urlHandle && authorHandle.toLowerCase() !== urlHandle.toLowerCase()) {
        throw new Error("URLのユーザー名とポストの投稿者が一致しません");
      }
      const handle = authorHandle || urlHandle;
      if (!HANDLE_RE.test(handle)) throw new Error("ポストの投稿者を確認できませんでした");
      if (!normalizePostText(post.text).includes(normalizePostText(code))) {
        throw new Error("ポスト内に認証コードが見つかりません。表示中のコードを含めて投稿してください");
      }
      stage = "フォロワー数の取得";
      let followers = null;
      try {
        followers = await loadFollowers(handle);
      } catch (error) {
        console.warn("X follower count unavailable; completing identity verification without a follower badge:", error);
      }
      const tier = "blue";
      const storedFollowers = followers;
      const handleId = handle.toLowerCase();
      const handleRef = bag.doc(bag.db, "xHandles", handleId);
      const postRef = bag.doc(bag.db, "xStatusPosts", parsed.postId);
      stage = "アカウントとポストの照合";
      await bag.runTransaction(bag.db, async (tx) => {
        const handleSnap = await tx.get(handleRef);
        const postSnap = await tx.get(postRef);
        if (handleSnap.exists() && handleSnap.data().uid !== uid) {
          throw new Error("このXアカウントは別のユーザーが認証済みです");
        }
        if (postSnap.exists() && postSnap.data().uid !== uid) {
          throw new Error("このポストは別のユーザーが使用済みです");
        }
        tx.set(handleRef, { uid: uid, handle: handleId, postId: parsed.postId, updatedAt: bag.serverTimestamp() });
        tx.set(postRef, { uid: uid, handle: handleId, updatedAt: bag.serverTimestamp() });
      });
      const userPatch = {
        xVerified: true,
        xUsername: handle,
        xFollowersCount: storedFollowers,
        xBadgeTier: tier,
        xVerifiedPostId: parsed.postId,
        xVerifiedAt: bag.serverTimestamp()
      };
      stage = "usersプロフィールの保存";
      try {
        await bag.updateDoc(bag.doc(bag.db, "users", uid), userPatch);
      } catch (error) {
        console.error("X verification user profile save failed:", error);
        throw new Error("Firestore保存エラー（users）: " + (error && error.code ? error.code : "保存に失敗しました"));
      }
      const publicUser = {
        uid: uid,
        xVerified: true,
        xUsername: handle,
        xFollowersCount: storedFollowers,
        xBadgeTier: "blue",
        xVerifiedPostId: parsed.postId
      };
      try {
        const ownSnap = await bag.getDoc(bag.doc(bag.db, "users", uid));
        const own = ownSnap.exists() ? ownSnap.data() : {};
        publicUser.lineUserId = String(own.lineUserId || "");
        publicUser.lineLinked = own.lineLinked === true || !!publicUser.lineUserId;
        publicUser.xLinked = true;
      } catch (error) {
        console.warn("LINE link state could not be read for the public badge:", error);
      }
      const visibleTier = trustTier(publicUser) || "blue";
      publicUser.xBadgeTier = visibleTier;
      stage = "公開バッジの保存";
      try {
        await bag.setDoc(bag.doc(bag.db, "xPublicBadges", uid), {
          uid: uid,
          xVerified: true,
          xUsername: handle,
          xFollowersCount: storedFollowers == null ? null : storedFollowers,
          xBadgeTier: visibleTier,
          xVerifiedPostId: parsed.postId,
          updatedAt: bag.serverTimestamp()
        });
      } catch (error) {
        console.error("X verification public badge update failed:", error);
        throw new Error("Firestore保存エラー（xPublicBadges）: " + (error && error.code ? error.code : "保存に失敗しました"));
      }
      badgeCache.set(uid, publicUser);
      if (result) {
        result.textContent = visibleTier === "silver"
          ? "@" + handle + " を銀のチェックマークにしました（LINEとXの両方を連携済み）"
          : "@" + handle + " を青のチェックマークにしました（X連携済み）";
      }
      refreshMyPageControl(publicUser);
      paintBadges();
    } catch (error) {
      console.error("X verification failed during " + stage + ":", error);
      const reason = error && error.message ? error.message : "予期しないエラー";
      const code = error && error.code ? " [" + error.code + "]" : "";
      if (result) result.textContent = stage + "で失敗しました: " + reason + code;
    } finally {
      if (button) button.disabled = false;
    }
  }

  function userFromCache(uid) {
    return badgeCache.has(uid) ? badgeCache.get(uid) : undefined;
  }

  function cacheUserProfile(user, authoritative) {
    const uid = String(user && user.uid || "");
    if (!uid) return;
    badgeLoadGeneration.set(uid, (badgeLoadGeneration.get(uid) || 0) + 1);
    pendingLoads.delete(uid);
    const subject = Object.assign({ uid: uid }, user);
    const xLinked = isXLinked(subject);
    const lineLinked = isLineLinked(subject);
    const handle = linkedXHandle(subject);
    const tier = xLinked && lineLinked ? "silver" : (xLinked || lineLinked ? "blue" : "");
    if (user.isOfficial === true || isOfficialUid(uid)) {
      const official = {
        uid: uid,
        isOfficial: true,
        xLinked: xLinked,
        xVerified: user.xVerified === true,
        xUsername: handle,
        xId: linkedXId(subject),
        lineLinked: lineLinked,
        lineUserId: user.lineUserId || ""
      };
      badgeCache.set(uid, official);
      if (uid === currentUid()) publishOwnTrustBadges(official);
      return;
    }
    if (xLinked || lineLinked) {
      badgeCache.set(uid, {
        uid: uid,
        xVerified: user.xVerified === true,
        xLinked: xLinked,
        xUsername: handle,
        xId: linkedXId(subject),
        xFollowersCount: user.xFollowersCount == null ? null : user.xFollowersCount,
        xBadgeTier: tier,
        xVerifiedPostId: user.xVerifiedPostId || "",
        lineLinked: lineLinked,
        lineUserId: user.lineUserId || ""
      });
      if (uid === currentUid()) publishOwnTrustBadges(badgeCache.get(uid));
    } else if (authoritative) {
      badgeCache.set(uid, null);
      if (uid === currentUid()) publishOwnTrustBadges({ uid: uid, xLinked: false, lineLinked: false });
    }
    if (uid === currentUid()) refreshMyPageControl(user);
  }

  function publishOwnTrustBadges(user) {
    const bag = refs();
    const uid = currentUid();
    if (!bag || !uid || !user || typeof bag.setDoc !== "function") return;
    if (user.xVerified === true && HANDLE_RE.test(cleanUsername(user.xUsername)) && /^[0-9]{1,30}$/.test(String(user.xVerifiedPostId || ""))) {
      bag.setDoc(bag.doc(bag.db, "xPublicBadges", uid), {
        uid: uid,
        xVerified: true,
        xUsername: cleanUsername(user.xUsername),
        xFollowersCount: user.xFollowersCount == null ? null : user.xFollowersCount,
        xBadgeTier: (user.lineLinked === true || isLineLinked(user)) ? "silver" : "blue",
        xVerifiedPostId: String(user.xVerifiedPostId),
        updatedAt: bag.serverTimestamp()
      }).catch((error) => console.warn("blue badge publish skipped:", error && error.code ? error.code : error));
    }
    if (user.lineLinked === true || String(user.lineUserId || "").trim() || isLineLinked(user)) {
      bag.setDoc(bag.doc(bag.db, "linePublicBadges", uid), {
        uid: uid,
        lineLinked: true,
        updatedAt: bag.serverTimestamp()
      }).catch((error) => console.warn("line badge publish skipped:", error && error.code ? error.code : error));
    }
    const xLinked = user.xLinked === true || user.xVerified === true || isXLinked(Object.assign({ uid: uid }, user));
    const lineLinked = user.lineLinked === true || !!String(user.lineUserId || "").trim() || isLineLinked(Object.assign({ uid: uid }, user));
    const handle = cleanUsername(user.xUsername) || linkedXHandle(Object.assign({ uid: uid }, user));
    const linkBadge = {
      uid: uid,
      xLinked: !!xLinked,
      lineLinked: !!lineLinked,
      updatedAt: bag.serverTimestamp()
    };
    if (xLinked && HANDLE_RE.test(handle)) linkBadge.xUsername = handle;
    bag.setDoc(bag.doc(bag.db, "snsLinkBadges", uid), linkBadge)
      .catch((error) => console.warn("link badge publish skipped:", error && error.code ? error.code : error));
  }

  function loadPublicBadge(uid) {
    if (!uid) return Promise.resolve(null);
    if (badgeCache.has(uid)) return Promise.resolve(badgeCache.get(uid));
    if (pendingLoads.has(uid)) return pendingLoads.get(uid);
    const bag = refs();
    if (!bag) return Promise.resolve(null);
    const isOwnProfile = uid === currentUid();
    const collection = isOwnProfile ? "users" : "xPublicBadges";
    const generation = badgeLoadGeneration.get(uid) || 0;
    let task;
    task = Promise.all([
      bag.getDoc(bag.doc(bag.db, collection, uid)),
      bag.getDoc(bag.doc(bag.db, "linePublicBadges", uid)).catch(() => null),
      bag.getDoc(bag.doc(bag.db, "snsLinkBadges", uid)).catch(() => null)
    ]).then((snaps) => {
      const snap = snaps[0];
      const lineSnap = snaps[1];
      const linkSnap = snaps[2];
      if (generation !== (badgeLoadGeneration.get(uid) || 0)) {
        if (pendingLoads.get(uid) === task) pendingLoads.delete(uid);
        return badgeCache.get(uid) || null;
      }
      const data = snap && snap.exists && snap.exists() ? snap.data() : null;
      const linkData = linkSnap && linkSnap.exists && linkSnap.exists() ? linkSnap.data() : null;
      const lineFromBadge = !!(lineSnap && lineSnap.exists && lineSnap.exists() && lineSnap.data() && lineSnap.data().lineLinked === true);
      const record = Object.assign({ uid: uid }, data || {});
      const xVerified = !!(data && data.xVerified === true) || !!(linkData && linkData.xVerified === true);
      const xLinked = xVerified || !!(linkData && linkData.xLinked === true) || (isOwnProfile && isXLinked(record));
      const lineLinked = lineFromBadge || !!(linkData && linkData.lineLinked === true) || (isOwnProfile && isLineLinked(record));
      const cleanHandle = cleanUsername((linkData && linkData.xUsername) || (data && data.xUsername) || (isOwnProfile ? linkedXHandle(record) : ""));
      const tier = xLinked && lineLinked ? "silver" : (xLinked || lineLinked ? "blue" : "");
      const user = tier
        ? {
          uid: uid,
          xVerified: xVerified,
          xLinked: xLinked,
          xUsername: cleanHandle,
          xId: data && data.xId ? String(data.xId) : "",
          xFollowersCount: data && data.xFollowersCount == null ? null : (data ? data.xFollowersCount : null),
          xBadgeTier: tier,
          xVerifiedPostId: data && data.xVerifiedPostId ? String(data.xVerifiedPostId) : "",
          lineLinked: lineLinked,
          lineUserId: data && data.lineUserId ? String(data.lineUserId) : ""
        }
        : null;
      badgeCache.set(uid, user);
      if (pendingLoads.get(uid) === task) pendingLoads.delete(uid);
      return user;
    }).catch((error) => {
      if (pendingLoads.get(uid) === task) pendingLoads.delete(uid);
      if (generation !== (badgeLoadGeneration.get(uid) || 0)) return badgeCache.get(uid) || null;
      console.warn("x badge load failed:", error);
      return null;
    });
    pendingLoads.set(uid, task);
    return task;
  }

  function putBadge(el, user, overlay, uidOverride) {
    if (!el) return;
    const uid = String(uidOverride || (user && (user.uid || user.userId)) || "");
    const isOfficial = !!(user && user.isOfficial === true) || isOfficialUid(uid);
    if (el.id === "public-profile-x-badge" || el.id === "public-profile-official-badge") {
      const desiredId = isOfficial ? "public-profile-official-badge" : "public-profile-x-badge";
      const desiredSlot = document.getElementById(desiredId);
      if (desiredSlot && desiredSlot !== el) {
        withBadgeObserverPaused(() => {
          el.querySelectorAll(".x-badge-anchor, .x-badge, .x-profile-x-link, .x-official-badge").forEach((badge) => badge.remove());
          delete el.dataset.xBadgeRenderedKey;
        });
        el = desiredSlot;
      }
    }
    const viewed = Object.assign({}, user || {}, { uid: uid });
    const trust = isOfficial ? "" : trustTier(viewed);
    const handle = cleanUsername(viewed.xUsername) || linkedXHandle(viewed);
    const line = isLineLinked(viewed) ? "line" : "";
    const signature = isOfficial ? "official|" + line : trust;
    const renderKey = [
      uid,
      isOfficial ? "official" : "regular",
      trust || "none",
      line,
      handle,
      !!authenticatedUser()
    ].join("|");
    const anchors = Array.from(el.querySelectorAll(":scope > .x-badge-anchor, :scope > .x-badge"));
    const existingOfficial = el.querySelector(".official-badge:not(.x-official-badge)");
    const hasBadge = anchors.length > 0 || !!el.querySelector(":scope > .x-official-badge, :scope > .official-badge");
    const expectsBadge = isOfficial || !!trust;
    if (el.dataset.xBadgeRenderedKey === renderKey && (expectsBadge ? hasBadge : !hasBadge)) return;
    const html = isOfficial
      ? officialBadgeMarkup() + renderProfileXLink(user)
      : renderLinkedBadge(Object.assign({}, user || {}, { uid: uid }));
    if (isOfficial && existingOfficial) {
      withBadgeObserverPaused(() => {
        anchors.forEach((anchor) => anchor.remove());
        el.querySelectorAll(".x-official-badge").forEach((badge) => badge.remove());
        el.querySelectorAll(":scope > .x-profile-x-link").forEach((link) => link.remove());
        existingOfficial.setAttribute("data-badge-rendered", "1");
        const linkHtml = renderProfileXLink(user);
        if (linkHtml) {
          const template = document.createElement("template");
          template.innerHTML = linkHtml;
          existingOfficial.insertAdjacentElement("afterend", template.content.firstElementChild);
        }
        el.dataset.xBadgeRenderedKey = renderKey;
      });
      return;
    }
    const existing = anchors[0] || el.querySelector(":scope > .x-official-badge");
    if (!signature) {
      withBadgeObserverPaused(() => {
        anchors.forEach((anchor) => anchor.remove());
        el.querySelectorAll(":scope > .x-official-badge").forEach((badge) => badge.remove());
        el.querySelectorAll(":scope > .x-profile-x-link").forEach((link) => link.remove());
        el.dataset.xBadgeRenderedKey = renderKey;
      });
      return;
    }
    if (existing && existing.getAttribute("data-rendered-key") === renderKey) return;
    if (!html) return;
    withBadgeObserverPaused(() => {
      anchors.slice(1).forEach((anchor) => anchor.remove());
      if (isOfficial) {
        el.querySelectorAll(".x-official-badge").forEach((badge) => {
          if (badge !== existing) badge.remove();
        });
      }
      const anchor = existing || document.createElement("span");
      anchor.className = "x-badge-anchor";
      anchor.setAttribute("data-x-signature", signature);
      anchor.setAttribute("data-rendered-key", renderKey);
      anchor.setAttribute("data-badge-rendered", "1");
      anchor.innerHTML = html;
      if (overlay && !anchor.dataset.xStop) {
        anchor.dataset.xStop = "1";
        anchor.addEventListener("click", (event) => event.stopPropagation());
      }
      if (!existing) el.appendChild(anchor);
      el.dataset.xBadgeRenderedKey = renderKey;
    });
  }

  function queueBadge(el, uid, overlay) {
    if (!el || !uid) return;
    const known = userFromCache(uid);
    if (known !== undefined) {
      putBadge(el, known, overlay, uid);
      return;
    }
    const isOfficial = isOfficialUid(uid);
    if (isOfficial) putBadge(el, { uid: uid, isOfficial: true }, overlay, uid);
    loadPublicBadge(uid).then((user) => {
      if (user || isOfficial) putBadge(el, user || { uid: uid, isOfficial: true }, overlay, uid);
    });
  }

  function showGroupJoinVerificationNotice() {
    toast("共同購入の募集作成にはXアカウント認証（フォロワー200人以上）が必要です", "info");
    if (typeof window.switchTab === "function") window.switchTab("mypage");
    else document.getElementById("nav-mypage")?.click();
    window.setTimeout(() => {
      openMyPageXVerify();
    }, 120);
  }

  function detailUid() {
    const id = window._currentDetailPostId;
    const posts = window.allPosts || [];
    const post = posts.find((item) => item && item.id === id);
    return post && post.userId ? post.userId : "";
  }

  function tradeUid() {
    const trade = window.currentTrade;
    const uid = currentUid();
    if (!trade || !uid) return "";
    return uid === trade.ownerId ? trade.applicantId : trade.ownerId;
  }

  function paintBadges() {
    document.querySelectorAll(".x-badge-slot[data-x-badge-user]").forEach((slot) => {
      const uid = slot.dataset.xBadgeUser || "";
      if (!uid || !badgeCache.has(uid)) return;
      const user = badgeCache.get(uid);
      const renderKey = [
        uid,
        user ? (trustTier(user) || "none") : "none",
        user?.xVerified === true ? "verified" : "unverified",
        isLineLinked(user) ? "line" : "noline",
        cleanUsername(user?.xUsername),
        user?.isOfficial === true || isOfficialUid(uid) ? "official" : "regular"
      ].join("|");
      if (slot.dataset.xBadgeRenderedKey === renderKey) return;
      const content = !user ? "" : user.isOfficial === true || isOfficialUid(uid)
        ? officialBadgeMarkup() + renderProfileXLink(user)
        : renderLinkedBadge(user);
      slot.dataset.xBadgeRenderedKey = renderKey;
      if (slot.innerHTML !== content) slot.innerHTML = content;
    });
    queueBadge(document.getElementById("detail-user"), detailUid(), false);
    const roomName = document.querySelector("#room-counterparty .font-semibold");
    queueBadge(roomName, tradeUid(), false);
    const profileUid = window._profileTarget && window._profileTarget.id;
    const cachedProfile = profileUid ? userFromCache(profileUid) : null;
    const profileIsOfficial = isOfficialUid(profileUid) || cachedProfile?.isOfficial === true;
    const profileName = document.getElementById(profileIsOfficial ? "public-profile-official-badge" : "public-profile-x-badge")
      || document.querySelector("#user-profile-body h3");
    queueBadge(profileName, profileUid || "", false);
  }

  function isXBadgeNode(node) {
    const element = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(element && (element.id === "mypage-name" || element.matches?.(".x-verify-slot, .official-badge-slot") || element.closest(
      ".x-verify-slot, .official-badge-slot, .x-badge-slot, .x-badge-anchor, .x-badge, .x-profile-x-link, .x-official-badge, .official-badge, .x-mypage-verify-trigger, #x-verify-page, #x-import-box"
    )));
  }

  function isRelevantMutation(record) {
    if (isXBadgeNode(record.target)) return false;
    const changedNodes = Array.from(record.addedNodes).concat(Array.from(record.removedNodes));
    return changedNodes.length === 0 || changedNodes.some((node) => !isXBadgeNode(node));
  }

  function mount() {
    injectStyle();
    ensureImportBox();
    ensureVerifyPage();
    ensureMyPageVerifyPill();
    refreshVerifyCode();
    paintBadges();
    if (mounted) return;
    mounted = true;
    document.addEventListener("click", (event) => {
      const trigger = event.target && event.target.closest && event.target.closest(".x-mypage-verify-trigger");
      if (trigger) {
        event.preventDefault();
        openMyPageXVerify();
      }
      if (event.target && event.target.closest && event.target.closest(".x-badge, .x-badge-anchor")) {
        const link = event.target.closest("a[href]");
        const opener = event.target.closest("[data-open-profile]");
        if (link || !opener) event.stopPropagation();
      }
    }, true);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && document.getElementById("x-verify-page")?.hidden === false) {
        setVerifyPageOpen(false);
      }
    });
    badgeObserver = new MutationObserver((records) => {
      if (!records.some(isRelevantMutation)) return;
      window.clearTimeout(mount._timer);
      mount._timer = window.setTimeout(() => {
        ensureImportBox();
        ensureVerifyPage();
        ensureMyPageVerifyPill();
        refreshVerifyCode();
        paintBadges();
      }, 80);
    });
    badgeObserver.observe(document.body, badgeObserverOptions);
  }

  window.XIntegration = {
    mount: mount,
    renderBadge: renderBadge,
    renderMyPageControl: renderMyPageControl,
    cacheUserProfile: cacheUserProfile,
    cleanUsername: cleanUsername,
    profileUrl: profileUrl,
    updateBadge: (user) => {
      const uid = String(user && user.uid || "");
      if (!uid) return;
      cacheUserProfile(Object.assign({}, user, { uid }), true);
      if (uid === currentUid()) refreshMyPageControl(user);
      paintBadges();
    },
    authStateChanged: (user) => refreshMyPageControl(user),
    showGroupJoinVerificationNotice: showGroupJoinVerificationNotice
  };

  function ensureMyPageVerifyPill() {
    const nameEl = document.getElementById("mypage-name");
    if (!nameEl) return;
    const user = authenticatedUser();
    if (!user) {
      nameEl.querySelectorAll(".x-mypage-verify-trigger, .x-profile-x-link, .x-official-badge, .official-badge").forEach((el) => el.remove());
      const page = document.getElementById("x-verify-page");
      if (page && !page.hidden) setVerifyPageOpen(false);
      return;
    }
    nameEl.style.display = "inline-flex";
    nameEl.style.alignItems = "center";
    nameEl.style.gap = "8px";
    nameEl.style.flexWrap = "wrap";
    refreshMyPageControl(user);
  }

})();
