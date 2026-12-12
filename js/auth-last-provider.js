/**
 * 端末に残す「前回ログイン手段」と、複垢防止ガード。
 * Google / LINE / X のログイン入口から共通利用する。
 */
(function () {
  "use strict";

  const STORAGE_KEY = "mybias_last_auth_provider";
  const PROVIDERS = ["google", "line", "twitter"];
  const LABELS = {
    google: "Google",
    line: "LINE",
    twitter: "X"
  };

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
    const uid = String(user?.uid || "");
    if (uid.startsWith("line:")) return "line";
    if (uid.startsWith("x:")) return "twitter";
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
            "この端末には以前ログインしたアカウントの履歴があります。別のアカウントでログインを続けますか？（複数アカウントの作成は規約で禁止されています）",
            "別アカウントで続行",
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
    startAuthProviderLogin
  };
  window.getLastAuthProvider = getLastAuthProvider;
  window.setLastAuthProvider = setLastAuthProvider;
  window.clearLastAuthProvider = clearLastAuthProvider;
  window.refreshAuthProviderBadges = refreshAuthProviderBadges;
  window.closeAuthProviderMismatchModal = closeAuthProviderMismatchModal;
  window.startAuthProviderLogin = startAuthProviderLogin;
  window.runGuardedAuthProviderLogin = runGuardedAuthProviderLogin;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => refreshAuthProviderBadges(), { once: true });
  } else {
    setTimeout(() => refreshAuthProviderBadges(), 0);
  }
})();
