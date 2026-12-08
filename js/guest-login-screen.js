import { getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

const SKIP_KEY = "kpop_login_gate_skipped_v2";
const AUTH_SEEN_KEY = "kpop_last_auth";

function skipped() {
  try { return sessionStorage.getItem(SKIP_KEY) === "1"; }
  catch (e) { return false; }
}

function likelySignedIn() {
  try { return localStorage.getItem(AUTH_SEEN_KEY) === "1"; }
  catch (e) { return false; }
}

function rememberAuth(user) {
  try { localStorage.setItem(AUTH_SEEN_KEY, user ? "1" : "0"); }
  catch (e) {}
}

function ensureStyle() {
  if (document.getElementById("guest-login-screen-style")) return;
  const style = document.createElement("style");
  style.id = "guest-login-screen-style";
  style.textContent = `
    #guest-login-screen {
      position: fixed;
      inset: 0;
      z-index: 1000000 !important;
      display: flex;
      flex-direction: column;
      align-items: center;
      box-sizing: border-box;
      overflow-y: auto;
      background: #f5f5f5;
      padding: calc(36px + env(safe-area-inset-top)) 16px calc(28px + env(safe-area-inset-bottom));
      font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", Meiryo, sans-serif;
      -webkit-font-smoothing: antialiased;
      color: #222;
    }
    #guest-login-screen[hidden] { display: none !important; }
    #guest-login-screen .gl-logo {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      margin: 8px 0 28px;
      text-align: center;
    }
    #guest-login-screen .gl-language-switcher {
      display: flex;
      justify-content: flex-end;
      width: 100%;
      max-width: 400px;
      margin-bottom: 12px;
    }
    #guest-login-screen .gl-logo img {
      width: 72px;
      height: 72px;
      border-radius: 18px;
      display: block;
    }
    #guest-login-screen .gl-legal {
      display: flex;
      gap: 16px;
      margin-top: 18px;
      font-size: 12px;
      font-weight: 700;
    }
    #guest-login-screen .gl-legal button {
      border: 0;
      background: transparent;
      color: #6b7280;
      text-decoration: underline;
      font: inherit;
      padding: 0;
    }
    #guest-login-screen .gl-word {
      margin: 0;
      color: #111111;
      font-size: 32px;
      font-weight: 800;
      letter-spacing: -0.03em;
      line-height: 1.15;
    }
    #guest-login-screen .gl-card {
      width: 100%;
      max-width: 400px;
      box-sizing: border-box;
      background: #ffffff;
      border-radius: 12px;
      padding: 28px 20px 22px;
    }
    #guest-login-screen .gl-lead {
      margin: 0 0 14px;
      text-align: center;
      color: #8d8d8d;
      font-size: 13px;
      font-weight: 400;
      line-height: 1.5;
    }
    #guest-login-screen .gl-register {
      appearance: none;
      -webkit-appearance: none;
      width: 100%;
      box-sizing: border-box;
      margin: 0;
      border: 0;
      border-radius: 8px;
      background: #0099e8;
      color: #ffffff;
      font-size: 16px;
      font-weight: 700;
      line-height: 1.2;
      padding: 15px 16px;
      cursor: pointer;
    }
    #guest-login-screen .gl-register:active { filter: brightness(0.96); }
    #guest-login-screen .gl-divider {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 28px 0 18px;
      color: #222222;
      font-size: 14px;
      font-weight: 700;
      white-space: nowrap;
    }
    #guest-login-screen .gl-divider::before,
    #guest-login-screen .gl-divider::after {
      content: "";
      flex: 1 1 auto;
      height: 1px;
      background: #e3e3e3;
    }
    #guest-login-screen .gl-google {
      appearance: none;
      -webkit-appearance: none;
      position: relative;
      width: 100%;
      box-sizing: border-box;
      margin: 0;
      min-height: 48px;
      border-radius: 8px;
      border: 1px solid #ccc;
      background: #ffffff;
      color: #222222;
      font-size: 15px;
      font-weight: 500;
      line-height: 1.2;
      padding: 12px 44px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #guest-login-screen .gl-google:active { background: #fafafa; }
    #guest-login-screen .gl-google svg {
      position: absolute;
      left: 14px;
      width: 20px;
      height: 20px;
      display: block;
    }
    #guest-login-screen .gl-skip {
      appearance: none;
      -webkit-appearance: none;
      display: block;
      margin: auto auto 4px;
      padding: 18px 8px 6px;
      border: 0;
      background: transparent;
      color: #8a8a8a;
      font-size: 13px;
      font-weight: 400;
      text-decoration: underline;
      text-underline-offset: 3px;
      cursor: pointer;
    }
    body.guest-login-auth-flow #terms-modal,
    body.guest-login-auth-flow #pwa-modal,
    body.guest-login-auth-flow #xlogin-help-modal {
      z-index: 1000002 !important;
    }
    html.guest-login-open #kpop-group-onboarding {
      display: none !important;
    }
  `;
  document.body.appendChild(style);
}

const GOOGLE_ICON = `
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303C33.654 32.657 29.223 36 24 36c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/>
    <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/>
    <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/>
    <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/>
  </svg>`;

function ensureScreen() {
  ensureStyle();
  const existingScreen = document.getElementById("guest-login-screen");
  if (existingScreen) {
    ensureAuthLanguageSwitchers(existingScreen);
    return;
  }
  const root = document.createElement("div");
  root.id = "guest-login-screen";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "guest-login-title");
  root.innerHTML = `
    <div class="gl-language-switcher"><div id="guest-login-language-switcher"></div></div>
    <div class="gl-logo">
      <img src="./icon-192.png?v=3" alt="" width="72" height="72">
      <h1 id="guest-login-title" class="gl-word">MyBias</h1>
    </div>
    <div class="gl-card">
      <p class="gl-lead" data-i18n="auth.guestLead">アカウントをお持ちでない方はこちら</p>
      <button type="button" class="gl-register" id="guest-login-register" data-i18n="auth.registerMember">新規会員登録</button>
      <div class="gl-divider" data-i18n="auth.existingAccount">アカウントをお持ちの方</div>
      <button type="button" class="gl-google" id="guest-login-google">
        ${GOOGLE_ICON}
        <span data-i18n="auth.googleLogin">Googleでログイン</span>
      </button>
    </div>
    <button type="button" class="gl-skip" id="guest-login-skip" data-i18n="auth.skip">スキップして見る</button>
    <div class="gl-legal">
      <button type="button" id="guest-legal-terms" data-i18n="auth.terms">利用規約</button>
      <button type="button" id="guest-legal-privacy" data-i18n="auth.privacy">プライバシーポリシー</button>
    </div>
  `;
  document.body.appendChild(root);
  ensureAuthLanguageSwitchers(root);
  document.getElementById("guest-login-register").addEventListener("click", startRegister);
  document.getElementById("guest-login-google").addEventListener("click", startExistingLogin);
  document.getElementById("guest-login-skip").addEventListener("click", skipScreen);
  document.getElementById("guest-legal-terms").addEventListener("click", () => window.openTerms?.(true));
  document.getElementById("guest-legal-privacy").addEventListener("click", () => window.openPrivacy?.());
}

function ensureAuthLanguageSwitchers(screen) {
  const ensureSwitcher = window.MyBiasI18n?.ensureSwitcher;
  if (typeof ensureSwitcher !== "function") return;
  ensureSwitcher(screen?.querySelector("#guest-login-language-switcher"), "mypage");
  ensureSwitcher(document.getElementById("xlogin-language-switcher"), "mypage");
}

function dismissSplash() {
  const splash = document.getElementById("app-splash-screen");
  if (!splash) return;
  splash.classList.add("is-hiding");
  splash.style.display = "none";
  splash.style.pointerEvents = "none";
}

function whenSplashFinished() {
  if (window.__appSplashFinished) return Promise.resolve();
  if (typeof window.__whenAppSplashFinished === "function") {
    return window.__whenAppSplashFinished();
  }
  return new Promise(function (resolve) {
    const splash = document.getElementById("app-splash-screen");
    if (!splash || splash.style.display === "none" || splash.classList.contains("is-hiding")) {
      resolve();
      return;
    }
    let done = false;
    const finish = function () {
      if (done) return;
      done = true;
      resolve();
    };
    window.addEventListener("app-splash-finished", finish, { once: true });
    window.setTimeout(finish, 3600);
  });
}

function screenEl() {
  return document.getElementById("guest-login-screen");
}

async function showScreen() {
  ensureScreen();
  // Let the launch card-peek animation + haptic finish before covering the splash.
  try {
    await whenSplashFinished();
  } catch (error) {}
  dismissSplash();
  const el = screenEl();
  if (!el) return;
  el.hidden = false;
  el.setAttribute("aria-hidden", "false");
  document.documentElement.classList.add("guest-login-open");
  document.body.style.overflow = "hidden";
}

function hideScreen() {
  const el = screenEl();
  if (el) {
    el.hidden = true;
    el.setAttribute("aria-hidden", "true");
  }
  document.documentElement.classList.remove("guest-login-open");
  document.body.classList.remove("guest-login-auth-flow");
  document.body.style.overflow = "";
}

let gateNotified = false;
function notifyGate(reason) {
  if (gateNotified) return;
  gateNotified = true;
  window.dispatchEvent(new CustomEvent("kpop-auth-gate-passed", { detail: { reason: reason } }));
}

function skipScreen() {
  try { sessionStorage.setItem(SKIP_KEY, "1"); } catch (e) {}
  hideScreen();
  notifyGate("skip");
}

function startGoogleLogin() {
  document.body.classList.add("guest-login-auth-flow");
  if (typeof window.loginWithGoogle === "function") {
    window.loginWithGoogle();
    return;
  }
  let tries = 0;
  const timer = setInterval(function () {
    tries += 1;
    if (typeof window.loginWithGoogle === "function") {
      clearInterval(timer);
      window.loginWithGoogle();
    } else if (tries > 40) {
      clearInterval(timer);
    }
  }, 150);
}

function startRegister() {
  startGoogleLogin();
}

function startExistingLogin() {
  startGoogleLogin();
}

function applyAuth(user) {
  rememberAuth(user);
  if (user) {
    hideScreen();
    notifyGate("login");
    return;
  }
  if (skipped()) {
    hideScreen();
    notifyGate("skip");
    return;
  }
  showScreen();
}

function watchAuth(attempt) {
  try {
    const auth = getAuth(getApp());
    onAuthStateChanged(auth, function (user) {
      applyAuth(user);
    });
  } catch (error) {
    if (attempt < 40) setTimeout(function () { watchAuth(attempt + 1); }, 200);
    else console.warn("guest login screen: auth not ready", error);
  }
}

ensureScreen();
if (!skipped() && !likelySignedIn()) {
  showScreen();
}
watchAuth(0);
