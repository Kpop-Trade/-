import { getApps, getApp, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyBB1_QTcXpF0Ap72tDaf5_CCUtNBwSlXCs",
  authDomain: "illit-7ecd4.firebaseapp.com",
  projectId: "illit-7ecd4",
  storageBucket: "illit-7ecd4.firebasestorage.app",
  messagingSenderId: "1060277997826",
  appId: "1:1060277997826:web:e47d21d9edc538bb86321b"
};
const ADMIN_UIDS = new Set(["Ay6VCS8HTgM3RqjDYZ0wKdHrSKz1", "GvVhAmT56GZjsWrl1YRaStB81im1"]);
const SECTIONS = {
  overview: {
    title: "運営概要",
    description: "利用状況と主要な運営機能への入口です。",
    tools: [["stats", "統計"]]
  },
  go: {
    title: "共同購入（GO）",
    description: "募集ごとの注文、入金、発送、クリックポスト、メール履歴を管理します。",
    tools: [["go-dashboard", "概要"], ["go-orders", "注文・入金"], ["go-shipping", "発送・クリックポスト"], ["go-history", "履歴・メールログ"]]
  },
  users: {
    title: "ユーザー・通報",
    description: "通報・問い合わせ対応、ユーザー管理、X認証・バッジを管理します。",
    tools: [["reports", "通報"], ["inquiries", "問合せ"], ["support", "AIサポート"], ["users", "ユーザー"], ["x-verification", "X認証・バッジ"]]
  },
  market: {
    title: "投稿・取引",
    description: "出品、取引、いいね検証、トレカ・アルバム写真を管理します。",
    tools: [["posts", "投稿管理"], ["trades", "取引監視"], ["likes", "いいね検証"], ["cards", "トレカ・アルバム写真"]]
  },
  operations: {
    title: "企画・運営",
    description: "Auto-GO、通知、操作ログ、ポイント、プレゼント企画を管理します。",
    tools: [["autogo", "Auto-GO"], ["broadcast", "お知らせ・一斉通知"], ["logs", "操作ログ"], ["rewards", "ポイント・プレゼント"]]
  },
  appearance: {
    title: "表示設定",
    description: "グループ・メンバー写真や Myトレカの表示設定を管理します。",
    tools: [["group-themes", "Myトレカ背景色"], ["group-covers", "グループ表紙"], ["member-photos", "メンバー写真"]]
  },
  events: {
    title: "公演・座席管理",
    description: "公演、座席マップ、会場プリセットを管理します。",
    tools: [["seat", "公演・座席管理"]]
  }
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const frame = $("#admin-frame");
const frameShell = $(".frame-shell");
const goShell = $("#go-admin-shell");
const accessState = $("#access-state");
const consoleRoot = $("#console");
let activeGroup = "overview";
let activeTool = "stats";
let frameMode = "";
let goAdminLoadPromise = null;
let navigationVersion = 0;
let accessRedirectTimer = 0;

function setStatus(message) {
  accessState.hidden = false;
  accessState.textContent = message;
}

function renderTools() {
  const nav = $("#admin-tools");
  nav.innerHTML = "";
  const tools = SECTIONS[activeGroup].tools;
  nav.hidden = tools.length < 2;
  tools.forEach(([key, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.dataset.tool = key;
    button.setAttribute("aria-current", key === activeTool ? "page" : "false");
    nav.append(button);
  });
}

function setPageHeading() {
  $("#page-title").textContent = SECTIONS[activeGroup].title;
  $("#page-description").textContent = SECTIONS[activeGroup].description;
  $$("#admin-sections [data-group]").forEach((button) => {
    button.setAttribute("aria-current", button.dataset.group === activeGroup ? "page" : "false");
  });
  renderTools();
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
      html, body { background:#fff !important; color:#242126 !important; }
      #admin-section { max-width:1100px; margin:0 auto; padding:14px 14px calc(28px + env(safe-area-inset-bottom, 0px)); background:#fff !important; }
      #admin-section .liquid-glass, #admin-section .liquid-glass-heavy { background:#fff !important; border:1px solid #e7e2e4 !important; box-shadow:none !important; -webkit-backdrop-filter:none !important; backdrop-filter:none !important; }
      #admin-section button, #admin-user-detail-modal button, #admin-trade-log-modal button, #admin-merge-modal button, #admin-dedupe-modal button { border:1px solid #e7e2e4 !important; background:#fff !important; background-image:none !important; color:#c93863 !important; box-shadow:none !important; }
      #admin-section button[aria-current="page"], #admin-section button[aria-pressed="true"] { border-color:#c93863 !important; background:#fff5f7 !important; }
      #admin-section [class*="bg-gradient-to-"] { background:#fff !important; background-image:none !important; color:#242126 !important; border:1px solid #e7e2e4 !important; box-shadow:none !important; }
      #admin-section .text-white { color:#514a50 !important; }
    `;
    doc.head.append(style);
  }
}

async function waitForLegacyApp(version) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (version !== navigationVersion) return;
    try {
      const win = frame.contentWindow;
      if (typeof win?.isAdmin === "function" && win.isAdmin()
        && typeof win.openAdminModal === "function"
        && typeof win.switchAdminTab === "function") {
        win.openAdminModal();
        win.switchAdminTab(activeTool);
        isolateLegacyAdmin(frame.contentDocument);
        $("#frame-status").textContent = "";
        return;
      }
    } catch (error) {
      console.error("Admin console frame initialization failed", error);
    }
    await new Promise((resolve) => window.setTimeout(resolve, 200));
  }
  if (version === navigationVersion) {
    $("#frame-status").textContent = "管理画面を初期化できませんでした。再読込してください。";
  }
}

function navigateToGroup() {
  setPageHeading();
  const version = ++navigationVersion;
  const isGo = activeGroup === "go";
  goShell.hidden = !isGo;
  frameShell.hidden = isGo;
  $("#refresh").hidden = !isGo;
  $(".notification-badge").hidden = !isGo;
  $("#frame-status").textContent = "";
  if (activeGroup === "events") {
    $("#frame-status").textContent = "公演・座席管理を読み込んでいます…";
    frameMode = "events";
    frame.onload = () => {
      if (version === navigationVersion) $("#frame-status").textContent = "";
    };
    frame.src = "./seat.html";
    return;
  }
  if (activeGroup === "go") {
    $("#frame-status").textContent = "共同購入管理を読み込んでいます…";
    frameMode = "go";
    void loadGoAdminEmbed().then(() => {
      if (version !== navigationVersion) return;
      $("#frame-status").textContent = "";
      selectGoTool();
    }).catch((error) => {
      console.error("GO admin embed initialization failed", error);
      if (version === navigationVersion) {
        $("#frame-status").textContent = error.message || "共同購入管理を読み込めませんでした。";
      }
    });
    return;
  }
  if (frameMode === "legacy") {
    const win = frame.contentWindow;
    if (typeof win?.switchAdminTab === "function") {
      win.switchAdminTab(activeTool);
      $("#frame-status").textContent = "";
      return;
    }
  }
  $("#frame-status").textContent = "管理機能を読み込んでいます…";
  frameMode = "legacy";
  frame.onload = () => { void waitForLegacyApp(version); };
  frame.src = "./index.html?adminConsole=embed";
}

function selectGoTool() {
  if (activeGroup !== "go") return;
  const goTab = {
    "go-dashboard": "dashboard",
    "go-orders": "orders",
    "go-shipping": "shipping",
    "go-history": "history"
  }[activeTool];
  if (!goTab) return;
  window.setGoAdminTab?.(goTab);
}

async function loadGoAdminEmbed() {
  if (!goAdminLoadPromise) {
    goAdminLoadPromise = (async () => {
      const response = await fetch("./go-admin.html", { credentials: "same-origin" });
      if (!response.ok) throw new Error(`共同購入管理を読み込めませんでした (${response.status})`);
      const source = new DOMParser().parseFromString(await response.text(), "text/html");
      const app = source.querySelector("main#app");
      const dialog = source.querySelector("dialog#tracking-dialog");
      if (!app || !dialog) throw new Error("共同購入管理のコンテンツが見つかりません");
      goShell.replaceChildren(app, dialog);
      await import("./go-admin-page.js?v=20261220-go-admin-embed");
    })().catch((error) => {
      goAdminLoadPromise = null;
      throw error;
    });
  }
  await goAdminLoadPromise;
}

function selectTool(tool) {
  activeTool = tool;
  renderTools();
  if (activeGroup === "go") {
    selectGoTool();
    return;
  }
  const win = frame.contentWindow;
  if (frameMode === "legacy" && typeof win?.switchAdminTab === "function") {
    win.switchAdminTab(activeTool);
    $("#frame-status").textContent = "";
  }
}

window.addEventListener("go-admin-tab-change", (event) => {
  if (activeGroup !== "go") return;
  const toolByTab = {
    dashboard: "go-dashboard",
    orders: "go-orders",
    shipping: "go-shipping",
    history: "go-history"
  };
  const tool = toolByTab[event.detail?.tab];
  if (tool && activeTool !== tool) {
    activeTool = tool;
    renderTools();
  }
});

$("#admin-sections").addEventListener("click", (event) => {
  const button = event.target.closest("[data-group]");
  if (!button || !SECTIONS[button.dataset.group]) return;
  activeGroup = button.dataset.group;
  activeTool = SECTIONS[activeGroup].tools[0][0];
  history.replaceState(null, "", `#${activeGroup}`);
  navigateToGroup();
});
$("#admin-tools").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tool]");
  if (button) selectTool(button.dataset.tool);
});
window.addEventListener("hashchange", () => {
  const group = location.hash.slice(1);
  if (!SECTIONS[group] || group === activeGroup) return;
  activeGroup = group;
  activeTool = SECTIONS[group].tools[0][0];
  navigateToGroup();
});

onAuthStateChanged(auth, (user) => {
  if (!user || !ADMIN_UIDS.has(user.uid)) {
    console.warn("Admin console access denied");
    consoleRoot.hidden = true;
    $("#admin-sections").hidden = true;
    $("#admin-tools").hidden = true;
    $("#admin-account").hidden = true;
    frame.removeAttribute("src");
    setStatus(user ? "管理者専用ページです。トップへ戻ります。" : "管理者認証が必要です。トップへ戻ります。");
    window.clearTimeout(accessRedirectTimer);
    accessRedirectTimer = window.setTimeout(() => { window.location.replace("./"); }, 1200);
    return;
  }
  window.clearTimeout(accessRedirectTimer);
  accessState.hidden = true;
  consoleRoot.hidden = false;
  $("#admin-sections").hidden = false;
  $("#admin-account").hidden = false;
  $("#admin-account").textContent = user.displayName || user.email || "管理者";
  const group = location.hash.slice(1);
  activeGroup = SECTIONS[group] ? group : "overview";
  activeTool = SECTIONS[activeGroup].tools[0][0];
  navigateToGroup();
});
