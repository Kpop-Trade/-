import { getApps, getApp, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyBB1_QTcXpF0Ap72tDaf5_CCUtNBwSlXCs",
  authDomain: "illit-7ecd4.firebaseapp.com",
  projectId: "illit-7ecd4",
  storageBucket: "illit-7ecd4.firebasestorage.app",
  messagingSenderId: "1060277997826",
  appId: "1:1060277997826:web:e47d21d9edc538bb86321b"
};
const ADMIN_UIDS = new Set(["Ay6VCS8HTgM3RqjDYZ0wKdHrSKz1", "GvVhAmT56GZjsWrl1YRaStB81im1"]);
const LEGACY_GROUPS = {
  overview: ["stats", "統計"],
  users: ["reports", "通報"],
  market: ["posts", "投稿管理"],
  operations: ["rewards", "ポイント・プレゼント企画"],
  autogo: ["autogo", "Auto-GO"],
  appearance: ["group-themes", "Myトレカ背景色"],
  events: ["seat", "公演・座席管理"]
};
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
let authorizedSession = false;
const __adminNativeLocationReplace = window.location.replace.bind(window.location);
function __adminLocationReplace(url) {
  const next = String(url || "");
  const path = next.split(/[?#]/)[0];
  const goesHome = path === "./" || path === "/" || path === "" || path.endsWith("/index.html") || path === ".";
  if (goesHome && authorizedSession) {
    console.warn("Blocked home redirect while admin console is active:", next);
    return;
  }
  return __adminNativeLocationReplace(url);
}
window.__adminLocationReplace = __adminLocationReplace;
const $ = (selector) => document.querySelector(selector);
const frame = $("#admin-frame");
const frameShell = $(".frame-shell");
const goShell = $("#go-admin-shell");
const accessState = $("#access-state");
const consoleRoot = $("#console");
let goAdminLoadPromise = null;
let navigationVersion = 0;
let accessRedirectTimer = 0;
let showingLegacy = false;
let authGateReady = false;

function setStatus(message) {
  accessState.hidden = false;
  accessState.textContent = message;
}

function clearHomeRedirect() {
  window.clearTimeout(accessRedirectTimer);
  accessRedirectTimer = 0;
}

function scheduleHomeRedirect(message) {
  setStatus(message);
  clearHomeRedirect();
  // 認証復元前の一時的な null では飛ばさない。確定後のみ。
  accessRedirectTimer = window.setTimeout(() => {
    if (authorizedSession) return;
    __adminLocationReplace("./");
  }, 1500);
}

function isolateLegacyAdmin(doc) {
  const section = doc.getElementById("admin-section");
  if (!section) throw new Error("管理画面を読み込めませんでした");
  const preservedIds = ["admin-user-detail-modal", "admin-trade-log-modal", "admin-merge-modal", "admin-dedupe-modal"];
  const preserved = preservedIds.map((id) => doc.getElementById(id)).filter(Boolean);
  const isolate = (node) => {
    if (node === section || preserved.includes(node) || node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.contains(section) || preserved.some((item) => node.contains(item))) {
      [...node.children].forEach(isolate);
      return;
    }
    node.style.setProperty("display", "none", "important");
  };
  [...doc.body.children].forEach(isolate);
  section.classList.remove("hidden");
  section.style.setProperty("display", "block", "important");
  if (section.children[0]) section.children[0].hidden = true;
  if (section.children[1]) section.children[1].hidden = true;
  if (!doc.getElementById("admin-console-theme")) {
    const style = doc.createElement("style");
    style.id = "admin-console-theme";
    style.textContent = `
      html, body { background:#f7f7fa !important; color:#18181b !important; overflow-x:hidden !important; }
      #admin-section { max-width:1100px; margin:0 auto; padding:14px 14px calc(28px + env(safe-area-inset-bottom, 0px)); background:#f7f7fa !important; }
      #admin-section .liquid-glass, #admin-section .liquid-glass-heavy { background:#fff !important; border:1px solid #ececf1 !important; box-shadow:none !important; -webkit-backdrop-filter:none !important; backdrop-filter:none !important; }
      #admin-section button, #admin-user-detail-modal button, #admin-trade-log-modal button, #admin-merge-modal button, #admin-dedupe-modal button { border:1px solid #ececf1 !important; background:#fff !important; background-image:none !important; color:#c93863 !important; box-shadow:none !important; }
      #admin-section button[aria-current="page"], #admin-section button[aria-pressed="true"] { border-color:#c93863 !important; background:#fdf2f6 !important; }
      #admin-section [class*="bg-gradient-to-"] { background:#fff !important; background-image:none !important; color:#18181b !important; border:1px solid #ececf1 !important; box-shadow:none !important; }
      #admin-section .text-white { color:#6b7280 !important; }
    `;
    doc.head.append(style);
  }
}

async function waitForLegacyApp(version, tool) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (version !== navigationVersion) return;
    try {
      const win = frame.contentWindow;
      if (typeof win?.isAdmin === "function" && win.isAdmin()
        && typeof win.openAdminModal === "function"
        && typeof win.switchAdminTab === "function") {
        win.openAdminModal();
        win.switchAdminTab(tool);
        isolateLegacyAdmin(frame.contentDocument);
        $("#frame-status").textContent = "";
        return;
      }
    } catch (error) {
      console.error("Admin console frame initialization failed", error);
    }
    await new Promise((resolve) => window.setTimeout(resolve, 200));
  }
  if (version === navigationVersion) $("#frame-status").textContent = "管理画面を初期化できませんでした。再読込してください。";
}

async function loadGoAdminEmbed() {
  if (!goAdminLoadPromise) {
    goAdminLoadPromise = (async () => {
      const response = await fetch("./go-admin.html?v=20261221-tabs1", { credentials: "same-origin" });
      if (!response.ok) throw new Error(`共同購入管理を読み込めませんでした (${response.status})`);
      const source = new DOMParser().parseFromString(await response.text(), "text/html");
      const appElement = source.querySelector("main#app");
      const dialog = source.querySelector("dialog#tracking-dialog");
      if (!appElement || !dialog) throw new Error("管理画面のコンテンツが見つかりません");
      goShell.replaceChildren(appElement, dialog);
      await import("./go-admin-page.js?v=20261223-admin-auth-timeout");
    })().catch((error) => {
      goAdminLoadPromise = null;
      throw error;
    });
  }
  await goAdminLoadPromise;
}

async function showAdminHome() {
  showingLegacy = false;
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  frameShell.hidden = true;
  // iframe を破棄して index.html のホーム前提ロジックが親へ影響しないようにする
  try { frame.removeAttribute("src"); } catch (_) {}
  goShell.hidden = false;
  $("#frame-status").textContent = "";
  $("#admin-home-btn").hidden = true;
  await loadGoAdminEmbed();
  window.setGoAdminTab?.("overview");
}

async function openLegacyRoute(group, tool) {
  if (!LEGACY_GROUPS[group]) return;
  const version = ++navigationVersion;
  showingLegacy = true;
  goShell.hidden = true;
  frameShell.hidden = false;
  $("#admin-home-btn").hidden = false;
  $("#frame-status").textContent = "管理機能を読み込んでいます…";
  history.replaceState(null, "", `#${group}`);
  if (group === "events") {
    frame.onload = () => {
      if (version === navigationVersion) $("#frame-status").textContent = "";
    };
    frame.src = "./seat.html";
    return;
  }
  frame.onload = () => { void waitForLegacyApp(version, tool); };
  // 管理コンソール埋め込み専用。トップ遷移やホーム再認証を避ける
  frame.src = "./index.html?adminConsole=embed&v=20261221-admin-auth-timeout";
}

window.addEventListener("admin-route-request", (event) => {
  const { group, tool } = event.detail || {};
  void openLegacyRoute(group, tool);
});
window.openAdminRecruitmentCreator = () => openLegacyRoute("autogo", "autogo");
window.addEventListener("hashchange", () => {
  if (showingLegacy) return;
  const group = location.hash.slice(1);
  const route = LEGACY_GROUPS[group];
  if (route) void openLegacyRoute(group, route[0]);
});

$("#admin-home-btn").addEventListener("click", () => { void showAdminHome(); });
$("#refresh").addEventListener("click", () => window.refreshGoAdmin?.());
$("#notifBtn").addEventListener("click", () => window.openGoAdminNotifications?.());

async function renderAccessFailure(message, { retry = true, login = false } = {}) {
  clearHomeRedirect();
  consoleRoot.hidden = true;
  $("#admin-home-btn").hidden = true;
  $("#notifBtn").hidden = true;
  $("#refresh").hidden = true;
  try { frame.removeAttribute("src"); } catch (_) {}
  accessState.hidden = false;
  accessState.innerHTML = "";
  const p = document.createElement("p");
  p.textContent = message;
  accessState.appendChild(p);
  if (login) {
    const link = document.createElement("a");
    link.href = "./";
    link.className = "button";
    link.textContent = "ログインする";
    link.style.marginTop = "12px";
    link.style.marginRight = "8px";
    link.style.display = "inline-block";
    accessState.appendChild(link);
  }
  if (retry) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "button button-outline";
    btn.textContent = "再試行";
    btn.style.marginTop = "12px";
    btn.addEventListener("click", () => {
      accessState.textContent = "管理者権限を確認しています…";
      void bootstrapAdminAuth();
    });
    accessState.appendChild(btn);
  }
}

function waitForAdminUser(timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let unsubscribe = () => {};
    const finish = (action, value) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try { unsubscribe(); } catch (_) {}
      action(value);
    };
    const timer = window.setTimeout(() => {
      finish(reject, new Error("認証状態の取得がタイムアウトしました"));
    }, timeoutMs);
    try {
      unsubscribe = onAuthStateChanged(auth, (user) => {
        if (user) finish(resolve, user);
      }, (error) => finish(reject, error instanceof Error ? error : new Error(String(error || "認証状態を取得できませんでした"))));
    } catch (error) {
      finish(reject, error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const ready = typeof auth.authStateReady === "function" ? auth.authStateReady() : Promise.resolve();
    ready.then(() => finish(resolve, auth.currentUser || null)).catch((error) => {
      finish(reject, error instanceof Error ? error : new Error(String(error || "認証状態を取得できませんでした")));
    });
  });
}

async function bootstrapAdminAuth() {
  setStatus("管理者権限を確認しています…");
  let settled = false;
  let timeoutId = 0;
  const fail = (message, options) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timeoutId);
    authorizedSession = false;
    consoleRoot.hidden = true;
    renderAccessFailure(message, options);
  };
  timeoutId = window.setTimeout(() => {
    fail("管理者権限の確認がタイムアウトしました（10秒）。ネットワークまたはFirebaseの状態を確認してください。", { retry: true });
  }, 10000);

  try {
    // 永続化の完了を待ってから購読すると、IndexedDB が止まったとき onAuthStateChanged 自体が登録されない。
    setPersistence(auth, browserLocalPersistence).catch((error) => {
      console.warn("Admin auth persistence setup failed", error);
    });
    const user = await waitForAdminUser(10000);
    if (settled) return;
    authGateReady = true;
    window.clearTimeout(timeoutId);
    if (!user) {
      console.warn("Admin console access denied: signed out");
      fail("未ログインです。管理者としてログインしてから再度アクセスしてください。", { retry: true, login: true });
      return;
    }
    if (!ADMIN_UIDS.has(user.uid)) {
      console.warn("Admin console access denied");
      fail("管理者専用ページです。このアカウントには管理者権限がありません。", { retry: false });
      const home = document.createElement("a");
      home.href = "./";
      home.className = "button";
      home.textContent = "トップへ戻る";
      home.style.marginTop = "8px";
      home.style.display = "inline-block";
      accessState.appendChild(home);
      return;
    }
    authorizedSession = true;
    settled = true;
    clearHomeRedirect();
    consoleRoot.hidden = false;
    $("#notifBtn").hidden = false;
    $("#refresh").hidden = false;
    frameShell.hidden = true;
    goShell.hidden = false;
    accessState.hidden = true;
    let embedTimer = 0;
    try {
      await Promise.race([
        loadGoAdminEmbed(),
        new Promise((_, reject) => {
          embedTimer = window.setTimeout(() => reject(new Error("管理画面の読み込みがタイムアウトしました")), 10000);
        })
      ]);
    } catch (error) {
      console.error("Admin console initialization failed", error);
      const inner = goShell.querySelector("#access-state");
      if (inner) inner.hidden = true;
      accessState.hidden = false;
      settled = false;
      renderAccessFailure("管理者権限の確認に失敗しました: " + (error?.message || String(error)), { retry: true });
      settled = true;
    } finally {
      window.clearTimeout(embedTimer);
    }
  } catch (error) {
    console.error("Admin auth bootstrap failed", error);
    const detail = error?.message || String(error);
    const timedOut = /タイムアウト/.test(detail);
    fail(timedOut
      ? "管理者権限の確認がタイムアウトしました（10秒）。ネットワークまたはFirebaseの状態を確認してください。"
      : "管理者権限の確認に失敗しました: " + detail, { retry: true });
  }
}

window.__adminModuleReady = true;
window.clearTimeout(window.__adminAuthWatchdog);
try {
  void bootstrapAdminAuth();
} catch (error) {
  console.error("Admin auth bootstrap failed", error);
  renderAccessFailure("管理者権限の確認に失敗しました: " + (error?.message || String(error)));
}
