/**
 * 端末に残す「前回ログイン手段」と、複垢防止ガード。
 * Google / LINE / X のログイン入口から共通利用する。
 */
(function () {
  "use strict";

  const STORAGE_KEY = "mybias_last_auth_provider";
  const AUTH_ATTEMPTS_KEY = "mybias_auth_attempts";
  const AUTH_WINDOW_MS = 60 * 1000;
  const AUTH_MAX_ATTEMPTS = 3;
  const PROVIDERS = ["google", "line", "twitter"];
  const LABELS = {
    google: "Google",
    line: "LINE",
    twitter: "X"
  };
  let isAuthInProgress = false;

  function normalizeProvider(value) {
    const key = String(value || "").trim().toLowerCase();
    if (key === "x") return "twitter";
    return PROVIDERS.includes(key) ? key : "";
  }

  function getLastAuthProvider() {
    try {
      return normalizeProvider(localStorage.getItem(STORAGE_KEY));
    } catch (_) {
      return "";
    }
  }

  function setLastAuthProvider(provider) {
    const key = normalizeProvider(provider);
    if (!key) return;
    try {
      localStorage.setItem(STORAGE_KEY, key);
    } catch (_) {}
    try {
      window.refreshAuthProviderBadges?.();
    } catch (_) {}
  }

  function clearLastAuthProvider() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    try {
      window.refreshAuthProviderBadges?.();
    } catch (_) {}
  }

  function providerLabel(provider) {
    const key = normalizeProvider(provider);
    return LABELS[key] || String(provider || "");
  }

  function providerFromUser(user) {
    const ids = Array.isArray(user?.providerData)
      ? user.providerData.map((item) => String(item?.providerId || ""))
      : [];
    if (ids.includes("google.com")) return "google";
    if (ids.includes("twitter.com")) return "twitter";
    return "";
  }

  function ensureMismatchModal() {
    let modal = document.getElementById("auth-provider-mismatch-modal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "auth-provider-mismatch-modal";
    modal.className = "auth-provider-mismatch-modal hidden";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "auth-provider-mismatch-title");
    modal.innerHTML = `
      <section class="auth-provider-mismatch-sheet" onclick="event.stopPropagation()">
        <header class="auth-provider-mismatch-header">
          <h2 id="auth-provider-mismatch-title">前回と同じ方法でログイン</h2>
          <button type="button" class="auth-provider-mismatch-close" aria-label="閉じる" data-auth-mismatch-close>×</button>
        </header>
        <p id="auth-provider-mismatch-msg" class="auth-provider-mismatch-msg"></p>
        <button type="button" id="auth-provider-mismatch-same" class="auth-provider-mismatch-same"></button>
        <button type="button" id="auth-provider-mismatch-other" class="auth-provider-mismatch-other">別のアカウントで新しくログインする</button>
      </section>
    `;
    modal.addEventListener("click", (event) => {
      if (event.target === modal) window.closeAuthProviderMismatchModal?.();
    });
    modal.querySelector("[data-auth-mismatch-close]")?.addEventListener("click", () => {
      window.closeAuthProviderMismatchModal?.();
    });
    document.body.appendChild(modal);
    return modal;
  }

  function closeAuthProviderMismatchModal() {
    const modal = document.getElementById("auth-provider-mismatch-modal");
    if (!modal) return;
    modal.classList.add("hidden");
    modal.setAttribute("aria-hidden", "true");
    modal.style.pointerEvents = "";
  }

  function openAuthProviderMismatchModal(lastProvider, attemptedProvider, onContinueOther) {
    const last = normalizeProvider(lastProvider);
    const attempted = normalizeProvider(attemptedProvider);
    if (!last || !attempted || last === attempted) {
      if (typeof onContinueOther === "function") onContinueOther();
      return;
    }
    const modal = ensureMismatchModal();
    const msg = document.getElementById("auth-provider-mismatch-msg");
    const sameBtn = document.getElementById("auth-provider-mismatch-same");
    const otherBtn = document.getElementById("auth-provider-mismatch-other");
    const lastLabel = providerLabel(last);
    if (msg) {
      msg.textContent =
        `前回はこの端末で【${lastLabel}】を使ってログインしています。別アカウントの作成を防ぐため、前回と同じ方法でログインしてください。（他のSNSを紐付けたい場合は、ログイン後にマイページから連携できます）`;
    }
    if (sameBtn) {
      sameBtn.textContent = `前回と同じ【${lastLabel}】でログイン`;
      sameBtn.onclick = () => {
        closeAuthProviderMismatchModal();
        window.startAuthProviderLogin?.(last, { force: true });
      };
    }
    if (otherBtn) {
      otherBtn.onclick = async () => {
        const ok = typeof window.appConfirm === "function"
          ? await window.appConfirm(
            "この端末の「前回ログイン」記憶を消して、別のアカウントで新しくログインしますか？\n（複垢になる可能性があります）",
            "記憶を消して続行",
            true
          )
          : window.confirm("前回ログインの記憶を消して別アカウントでログインしますか？");
        if (!ok) return;
        clearLastAuthProvider();
        closeAuthProviderMismatchModal();
        if (typeof onContinueOther === "function") onContinueOther();
        else window.startAuthProviderLogin?.(attempted, { force: true });
      };
    }
    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden", "false");
    modal.style.pointerEvents = "auto";
    // guest-login-screen(1000000) / card-detail より前面
    modal.style.setProperty("z-index", "1000010", "important");
    if (modal.parentElement !== document.body) document.body.appendChild(modal);
  }

  function runGuardedAuthProviderLogin(provider, proceed, options) {
    const key = normalizeProvider(provider);
    const opts = options || {};
    if (!key || typeof proceed !== "function") return false;
    const last = getLastAuthProvider();
    if (!opts.force && last && last !== key) {
      openAuthProviderMismatchModal(last, key, () => {
        try { proceed(); } catch (error) { console.error(error); }
      });
      return false;
    }
    try {
      proceed();
    } catch (error) {
      console.error(error);
    }
    return true;
  }

  function paintLastLoginBadge(button, provider) {
    if (!button) return;
    button.classList.add("auth-provider-btn");
    button.classList.toggle("has-last-login", true);
    let badge = button.querySelector(".auth-last-login-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "auth-last-login-badge";
      badge.textContent = "前回ログイン";
      button.appendChild(badge);
    }
    badge.hidden = false;
    button.setAttribute("data-auth-provider", provider);
  }

  function clearLastLoginBadge(button) {
    if (!button) return;
    button.classList.remove("has-last-login");
    const badge = button.querySelector(".auth-last-login-badge");
    if (badge) badge.hidden = true;
  }

  function ensureHintEl(container, hintId) {
    if (!container) return null;
    let hint = document.getElementById(hintId);
    if (hint) return hint;
    hint = document.createElement("p");
    hint.id = hintId;
    hint.className = "auth-last-login-hint";
    container.appendChild(hint);
    return hint;
  }

  function refreshAuthProviderBadges() {
    const last = getLastAuthProvider();
    const pairs = [
      { provider: "google", nodes: [
        document.querySelector("#guest-login-google"),
        document.querySelector(".signup-method-google"),
        document.querySelector("#signup-method-modal .signup-method-google")
      ] },
      { provider: "line", nodes: [
        document.querySelector("#welcome-line-login-btn"),
        document.querySelector(".signup-method-line"),
        document.querySelector("#signup-method-modal .signup-method-line")
      ] },
      { provider: "twitter", nodes: [
        document.querySelector("#guest-login-twitter"),
        document.querySelector(".signup-method-twitter"),
        document.querySelector("#signup-method-modal .signup-method-twitter")
      ] }
    ];
    pairs.forEach(({ provider, nodes }) => {
      nodes.filter(Boolean).forEach((node) => {
        if (last && last === provider) paintLastLoginBadge(node, provider);
        else clearLastLoginBadge(node);
      });
    });

    const hintText = last
      ? `※前回は【${providerLabel(last)}】でログインしました`
      : "";
    const hintTargets = [
      { id: "guest-auth-last-hint", mount: document.querySelector("#guest-login-screen .gl-card") },
      { id: "signup-auth-last-hint", mount: document.querySelector("#signup-method-modal .signup-method-sheet") }
    ];
    hintTargets.forEach(({ id, mount }) => {
      if (!mount) return;
      const hint = ensureHintEl(mount, id);
      if (!hint) return;
      if (!hintText) {
        hint.hidden = true;
        hint.textContent = "";
        return;
      }
      hint.hidden = false;
      hint.textContent = hintText;
      // ボタン群の直上に置く（register/divider の後、最初の provider ボタンの前）
      const firstBtn = mount.querySelector(".gl-google, .signup-method-google, #guest-login-google, .auth-provider-btn");
      if (firstBtn && hint.nextElementSibling !== firstBtn) {
        mount.insertBefore(hint, firstBtn);
      }
    });
  }

  function readAuthAttempts() {
    try {
      const raw = JSON.parse(localStorage.getItem(AUTH_ATTEMPTS_KEY) || "[]");
      return Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isFinite(n)) : [];
    } catch (_) {
      return [];
    }
  }

  function writeAuthAttempts(list) {
    try {
      localStorage.setItem(AUTH_ATTEMPTS_KEY, JSON.stringify((list || []).slice(-12)));
    } catch (_) {}
  }

  function checkAuthRateLimit() {
    const now = Date.now();
    const recent = readAuthAttempts().filter((ts) => now - ts < AUTH_WINDOW_MS);
    if (recent.length >= AUTH_MAX_ATTEMPTS) {
      const waitSec = Math.max(1, Math.ceil((AUTH_WINDOW_MS - (now - recent[0])) / 1000));
      return { ok: false, reason: "cooldown", waitSec, recent };
    }
    return { ok: true, recent };
  }

  function authButtonSelector() {
    return [
      "#guest-login-google",
      "#guest-login-twitter",
      "#welcome-line-login-btn",
      "#guest-login-register",
      ".signup-method-google",
      ".signup-method-line",
      ".signup-method-twitter",
      "#line-account-link-btn",
      "#twitter-account-link-btn",
      "#mypage-login-btn",
      "#login-btn",
      "#line-login-btn"
    ].join(",");
  }

  function setAuthButtonsBusy(busy, label) {
    const text = label || "認証中...";
    document.querySelectorAll(authButtonSelector()).forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      if (busy) {
        if (!btn.dataset.authBusyPrepared) {
          btn.dataset.authBusyPrepared = "1";
          btn.dataset.authDisabledWas = btn.disabled ? "1" : "0";
          const labelSpan = btn.querySelector("span:not(.auth-last-login-badge):not(.account-row-side):not(.account-row-note)");
          if (labelSpan) btn.dataset.authTextBackup = labelSpan.textContent || "";
          const note = btn.querySelector(".account-row-note");
          if (note) btn.dataset.authNoteBackup = note.textContent || "";
        }
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        btn.classList.add("is-auth-busy");
        const labelSpan = btn.querySelector("span:not(.auth-last-login-badge):not(.account-row-side):not(.account-row-note)");
        if (labelSpan) labelSpan.textContent = text;
        const note = btn.querySelector(".account-row-note");
        if (note) note.textContent = text;
      } else if (btn.dataset.authBusyPrepared === "1") {
        btn.disabled = btn.dataset.authDisabledWas === "1";
        btn.removeAttribute("aria-busy");
        btn.classList.remove("is-auth-busy");
        const labelSpan = btn.querySelector("span:not(.auth-last-login-badge):not(.account-row-side):not(.account-row-note)");
        if (labelSpan && Object.prototype.hasOwnProperty.call(btn.dataset, "authTextBackup")) {
          labelSpan.textContent = btn.dataset.authTextBackup;
        }
        const note = btn.querySelector(".account-row-note");
        if (note && Object.prototype.hasOwnProperty.call(btn.dataset, "authNoteBackup")) {
          note.textContent = btn.dataset.authNoteBackup;
        }
        delete btn.dataset.authBusyPrepared;
        delete btn.dataset.authDisabledWas;
        delete btn.dataset.authTextBackup;
        delete btn.dataset.authNoteBackup;
      }
    });
  }

  function beginAuthAttempt(options) {
    const opts = options || {};
    if (isAuthInProgress) {
      if (typeof window.showToast === "function") {
        window.showToast("認証処理中です。完了までお待ちください", "info");
      }
      return { ok: false, reason: "busy" };
    }
    const limit = checkAuthRateLimit();
    if (!limit.ok) {
      if (typeof window.showToast === "function") {
        window.showToast(`アクセスが集中しています。${limit.waitSec}秒後に再度お試しください`, "error");
      }
      return limit;
    }
    if (!opts.skipRecord) {
      const now = Date.now();
      writeAuthAttempts([...(limit.recent || []), now]);
    }
    isAuthInProgress = true;
    setAuthButtonsBusy(true, opts.label || "認証中...");
    return { ok: true };
  }

  function endAuthAttempt() {
    isAuthInProgress = false;
    setAuthButtonsBusy(false);
  }

  function withAuthAttempt(run, options) {
    const gate = beginAuthAttempt(options);
    if (!gate.ok) return Promise.resolve(gate);
    const keepLockOnSuccess = !!(options && options.keepLockOnSuccess);
    return Promise.resolve()
      .then(() => run())
      .then((result) => {
        if (!keepLockOnSuccess) endAuthAttempt();
        return result;
      })
      .catch((error) => {
        endAuthAttempt();
        throw error;
      });
  }

  function startAuthProviderLogin(provider, options) {
    const key = normalizeProvider(provider);
    const runners = {
      google: () => {
        if (typeof window.__loginWithGoogleDirect === "function") window.__loginWithGoogleDirect();
        else console.error("Google authentication is unavailable");
      },
      line: () => {
        if (typeof window.__loginWithLineDirect === "function") window.__loginWithLineDirect("login");
        else console.error("LINE authentication is unavailable");
      },
      twitter: () => {
        if (typeof window.__loginWithTwitterDirect === "function") window.__loginWithTwitterDirect();
        else console.error("X authentication is unavailable");
      }
    };
    const run = runners[key];
    if (!run) return;
    runGuardedAuthProviderLogin(key, run, options);
  }

  window.MyBiasAuthProvider = {
    STORAGE_KEY,
    AUTH_ATTEMPTS_KEY,
    PROVIDERS,
    LABELS,
    normalizeProvider,
    getLastAuthProvider,
    setLastAuthProvider,
    clearLastAuthProvider,
    providerLabel,
    providerFromUser,
    runGuardedAuthProviderLogin,
    refreshAuthProviderBadges,
    openAuthProviderMismatchModal,
    closeAuthProviderMismatchModal,
    startAuthProviderLogin,
    checkAuthRateLimit,
    beginAuthAttempt,
    endAuthAttempt,
    withAuthAttempt,
    get isAuthInProgress() { return isAuthInProgress; }
  };
  window.getLastAuthProvider = getLastAuthProvider;
  window.setLastAuthProvider = setLastAuthProvider;
  window.clearLastAuthProvider = clearLastAuthProvider;
  window.refreshAuthProviderBadges = refreshAuthProviderBadges;
  window.closeAuthProviderMismatchModal = closeAuthProviderMismatchModal;
  window.startAuthProviderLogin = startAuthProviderLogin;
  window.runGuardedAuthProviderLogin = runGuardedAuthProviderLogin;
  window.beginAuthAttempt = beginAuthAttempt;
  window.endAuthAttempt = endAuthAttempt;
  window.withAuthAttempt = withAuthAttempt;
  window.checkAuthRateLimit = checkAuthRateLimit;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => refreshAuthProviderBadges(), { once: true });
  } else {
    setTimeout(() => refreshAuthProviderBadges(), 0);
  }
})();
