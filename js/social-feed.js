import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, getFirestore, increment,
  limit, orderBy, query, serverTimestamp, startAfter, updateDoc, where
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getDownloadURL, getStorage, ref, uploadBytes } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-storage.js";

const ADMIN_UIDS = ["Ay6VCS8HTgM3RqjDYZ0wKdHrSKz1", "GvVhAmT56GZjsWrl1YRaStB81im1"];
const GROUPS = ["ALL", "ILLIT", "LE SSERAFIM", "Hearts2Hearts", "aespa", "IVE", "NewJeans"];
const MEMBERS = {
  ILLIT: ["ウォニ", "ミンジュ", "モカ", "ユンア", "イロハ"],
  "LE SSERAFIM": ["サクラ", "カズハ", "ウンチェ", "ユンジン", "チェウォン"],
  Hearts2Hearts: ["ジウ", "カルメン", "ユハ", "ステラ", "ジュウン", "エイナ", "イアン", "イェオン"],
  aespa: ["カリナ", "ジゼル", "ウィンター", "ニンニン"],
  IVE: ["ユジン", "ガウル", "レイ", "ウォニョン", "リズ", "イソ"],
  NewJeans: ["ミンジ", "ハニ", "ヘリン", "ダニエル", "ヘイン"]
};
const PRESET_KEY = "sf-author-presets-v1";
const firebaseConfig = {
  apiKey: "AIzaSyBB1_QTcXpF0Ap72tDaf5_CCUtNBwSlXCs",
  authDomain: "illit-7ecd4.firebaseapp.com",
  projectId: "illit-7ecd4",
  storageBucket: "illit-7ecd4.firebasestorage.app",
  messagingSenderId: "1060277997826",
  appId: "1:1060277997826:web:e47d21d9edc538bb86321b"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
const devQuery = new URLSearchParams(location.search).get("feed") === "dev";

const state = {
  enabled: false,
  user: null,
  group: "ALL",
  posts: [],
  cursor: null,
  loading: false,
  done: false,
  active: null,
  liked: new Set(JSON.parse(localStorage.getItem("sf-liked") || "[]")),
  saved: new Set(JSON.parse(localStorage.getItem("sf-saved") || "[]")),
  navLabels: null
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&", "<": "<", ">": ">", '"': """, "'": "&#39;"
  }[ch]));
}

function isAdminUser(user) {
  const uid = user?.uid || "";
  if (ADMIN_UIDS.includes(uid)) return true;
  try {
    if (typeof window.ADMIN_UIDS !== "undefined" && window.ADMIN_UIDS.includes(uid)) return true;
  } catch (_) {}
  return false;
}

function timeLabel(ms) {
  const diff = Date.now() - Number(ms || Date.now());
  const min = Math.max(0, Math.round(diff / 60000));
  if (min < 1) return "たった今";
  if (min < 60) return `${min}分前`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}時間前`;
  const day = Math.round(hr / 24);
  return `${day}日前`;
}

function richText(text) {
  return esc(text).replace(/(#[^\s#]+)/g, '<span class="sf-tag">$1</span>');
}

function initial(name) {
  const raw = String(name || "?").replace(/^@/, "");
  return esc(raw.slice(0, 1).toUpperCase());
}

function avatarHtml(photo, name, large) {
  const cls = large ? "sf-avatar-lg" : "sf-avatar";
  if (photo) return `<span class="${cls}"><img src="${esc(photo)}" alt=""></span>`;
  return `<span class="${cls}">${initial(name)}</span>`;
}

function persistSets() {
  localStorage.setItem("sf-liked", JSON.stringify([...state.liked]));
  localStorage.setItem("sf-saved", JSON.stringify([...state.saved]));
}

function ensureDom() {
  if (document.getElementById("sf-root")) return;
  const root = document.createElement("div");
  root.id = "sf-root";
  root.innerHTML = `
    <header class="sf-header">
      <div class="sf-brand"><span class="sf-logo">♡</span> MyBias</div>
      <div>
        <button type="button" class="sf-icon-btn" id="sf-bell" aria-label="通知">🔔</button>
        <button type="button" class="sf-icon-btn" id="sf-dm" aria-label="DM">💬</button>
      </div>
    </header>
    <div class="sf-tabs-wrap">
      <div class="sf-tabs sf-glass" id="sf-tabs"></div>
    </div>
    <div class="sf-scroll" id="sf-scroll">
      <button type="button" class="sf-compose sf-glass liquid-glass lg-press" id="sf-open-compose">
        <span class="sf-avatar" id="sf-me">私</span>
        <span class="sf-compose-placeholder">いま何してる？ / トレカ・現場レポを投稿...</span>
        <span class="sf-compose-tools"><span aria-hidden="true">🖼</span><span aria-hidden="true">▦</span></span>
      </button>
      <div id="sf-list"></div>
      <button type="button" class="sf-more" id="sf-more" hidden>さらに読み込む</button>
    </div>
    <div class="sf-modal" id="sf-compose-modal">
      <form class="sf-sheet sf-glass" id="sf-form">
        <h3>投稿を作成</h3>
        <label>本文
          <textarea id="sf-text" maxlength="2000" rows="4" placeholder="ハッシュタグも使えます"></textarea>
        </label>
        <label>写真
          <input id="sf-image" type="file" accept="image/*">
        </label>
        <label class="sf-check"><input id="sf-binder" type="checkbox"> バインダー/取引リクエストを添付</label>
        <div id="sf-seed"></div>
        <button class="sf-primary lg-press" type="submit">投稿する</button>
        <button class="sf-ghost" type="button" id="sf-cancel">閉じる</button>
      </form>
    </div>
    <div class="sf-viewer" id="sf-viewer">
      <div class="sf-viewer-top">
        <button type="button" id="sf-back" aria-label="戻る">←</button>
        <button type="button" id="sf-more-menu" aria-label="メニュー">⋯</button>
      </div>
      <div class="sf-menu sf-glass" id="sf-menu"></div>
      <div class="sf-viewer-photo"><img id="sf-viewer-img" alt=""></div>
      <div class="sf-rail" id="sf-rail"></div>
      <div class="sf-viewer-meta" id="sf-viewer-meta"></div>
    </div>`;
  document.body.appendChild(root);
  root.querySelector("#sf-tabs").innerHTML = GROUPS.map((group) =>
    `<button type="button" class="sf-tab${group === "ALL" ? " is-on" : ""}" data-group="${esc(group)}">${esc(group)}</button>`
  ).join("");
  root.querySelector("#sf-bell").onclick = () => window.openNotificationsModal?.("all");
  root.querySelector("#sf-dm").onclick = () => window.switchTab?.("mypage");
  root.querySelector("#sf-open-compose").onclick = openComposer;
  root.querySelector("#sf-cancel").onclick = closeComposer;
  root.querySelector("#sf-form").onsubmit = submitPost;
  root.querySelector("#sf-more").onclick = () => loadPage(false);
  root.querySelector("#sf-back").onclick = closeViewer;
  root.querySelector("#sf-more-menu").onclick = () => root.querySelector("#sf-menu").classList.toggle("is-open");
  root.querySelector("#sf-tabs").onclick = (event) => {
    const button = event.target.closest("[data-group]");
    if (!button) return;
    state.group = button.dataset.group;
    root.querySelectorAll(".sf-tab").forEach((tab) => tab.classList.toggle("is-on", tab === button));
    loadPage(true);
  };
  root.querySelector("#sf-list").onclick = onListClick;
  root.querySelector("#sf-scroll").addEventListener("scroll", () => {
    const el = root.querySelector("#sf-scroll");
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 240) loadPage(false);
  });
}

function renderSeedPanel() {
  const host = document.getElementById("sf-seed");
  if (!host) return;
  if (!devQuery) {
    host.innerHTML = "";
    return;
  }
  const presets = loadPresets();
  const options = presets.map((item, index) => `<option value="${index}">${esc(item.handle)} / ${esc(item.name)}</option>`).join("");
  host.innerHTML = `<div class="sf-seed">
    <strong>開発者用シード投稿パネル</strong>
    <label>投稿者プリセット
      <select id="sf-preset"><option value="">自分のアカウント</option>${options}</select>
    </label>
    <div class="sf-row">
      <label>@ID<input id="sf-handle" maxlength="32" placeholder="wonhee_mori"></label>
      <label>表示名<input id="sf-name" maxlength="40" placeholder="ウォニ好き"></label>
    </div>
    <label>アイコン画像<input id="sf-icon" type="file" accept="image/*"></label>
    <button class="sf-ghost" type="button" id="sf-save-preset">この投稿者を保存</button>
    <div class="sf-row">
      <label>グループ
        <select id="sf-group">${GROUPS.filter((g) => g !== "ALL").map((g) => `<option>${esc(g)}</option>`).join("")}</select>
      </label>
      <label>メンバー
        <select id="sf-member"></select>
      </label>
    </div>
    <div class="sf-row">
      <label>何日前<input id="sf-days" type="number" min="0" max="3650" value="0"></label>
      <label>時刻<input id="sf-clock" type="time" value="12:00"></label>
    </div>
  </div>`;
  const group = host.querySelector("#sf-group");
  const member = host.querySelector("#sf-member");
  const fillMembers = () => {
    member.innerHTML = (MEMBERS[group.value] || []).map((name) => `<option>${esc(name)}</option>`).join("");
  };
  fillMembers();
  group.onchange = fillMembers;
  host.querySelector("#sf-preset").onchange = (event) => {
    const preset = presets[Number(event.target.value)];
    if (!preset) return;
    host.querySelector("#sf-handle").value = preset.handle;
    host.querySelector("#sf-name").value = preset.name;
    if (GROUPS.includes(preset.group)) group.value = preset.group;
    fillMembers();
    if ([...member.options].some((opt) => opt.value === preset.member)) member.value = preset.member;
  };
  host.querySelector("#sf-save-preset").onclick = () => {
    const handle = host.querySelector("#sf-handle").value.trim().replace(/^@/, "");
    const name = host.querySelector("#sf-name").value.trim();
    if (!handle || !name) return;
    const next = loadPresets().filter((item) => item.handle !== handle);
    next.unshift({ handle, name, group: group.value, member: member.value });
    localStorage.setItem(PRESET_KEY, JSON.stringify(next.slice(0, 20)));
    renderSeedPanel();
  };
}

function loadPresets() {
  try { return JSON.parse(localStorage.getItem(PRESET_KEY) || "[]"); }
  catch (_) { return []; }
}

function cardHtml(post) {
  const photo = post.imageUrl
    ? `<button type="button" class="sf-photo-btn" data-action="open" data-id="${esc(post.id)}"><img class="sf-photo" src="${esc(post.imageUrl)}" alt=""></button>`
    : "";
  const binder = post.binderAttached ? `<button type="button" class="sf-binder sf-glass lg-press" data-action="binder" data-uid="${esc(post.binderUserId || post.authorUid)}">
      <span class="sf-grid">${(post.binderThumbs || []).slice(0, 4).map((url) => url
        ? `<img src="${esc(url)}" alt="">`
        : "<span></span>").join("") || "<span></span><span></span><span></span><span></span>"}</span>
      <span><b>バインダーを見る / 取引リクエスト</b><small>タップでこのユーザーの画面へ</small></span>
      <span>›</span>
    </button>` : "";
  return `<article class="sf-card sf-glass" data-id="${esc(post.id)}">
    <div class="sf-card-head">
      ${avatarHtml(post.authorPhoto, post.authorHandle)}
      <span class="sf-userline"><b class="sf-handle">@${esc(post.authorHandle || "user")}</b><span class="sf-time">${esc(timeLabel(post.createdAtMs))}</span></span>
    </div>
    <div class="sf-text">${richText(post.text || "")}</div>
    ${photo}
    ${binder}
    <div class="sf-actions">
      <button type="button" data-action="like" data-id="${esc(post.id)}" class="${state.liked.has(post.id) ? "is-on" : ""}">♡ ${Number(post.likeCount) || 0}</button>
      <button type="button" data-action="comment" data-id="${esc(post.id)}">💬 ${Number(post.commentCount) || 0}</button>
      <button type="button" data-action="save" data-id="${esc(post.id)}" class="${state.saved.has(post.id) ? "is-on" : ""}">🔖 ${Number(post.bookmarkCount) || 0}</button>
    </div>
  </article>`;
}

function renderList() {
  const list = document.getElementById("sf-list");
  const more = document.getElementById("sf-more");
  if (!list) return;
  list.innerHTML = state.posts.length
    ? state.posts.map(cardHtml).join("")
    : `<p class="sf-empty sf-glass">${state.loading ? "読み込み中..." : "まだ投稿がありません"}</p>`;
  if (more) {
    more.hidden = state.done || !state.posts.length;
    more.classList.add("sf-glass", "lg-press");
  }
}

async function loadPage(reset) {
  if (state.loading || (!reset && state.done)) return;
  state.loading = true;
  if (reset) {
    state.posts = [];
    state.cursor = null;
    state.done = false;
    renderList();
  }
  try {
    const base = [collection(db, "socialPosts"), orderBy("createdAtMs", "desc"), limit(20)];
    const parts = state.group === "ALL"
      ? base
      : [collection(db, "socialPosts"), where("group", "==", state.group), orderBy("createdAtMs", "desc"), limit(20)];
    if (state.cursor) parts.push(startAfter(state.cursor));
    const snap = await getDocs(query(...parts));
    const rows = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
    state.posts.push(...rows);
    state.cursor = snap.docs.at(-1) || state.cursor;
    state.done = snap.size < 20;
  } catch (error) {
    console.error("social feed load failed", error);
    state.done = true;
  } finally {
    state.loading = false;
    renderList();
  }
}

function requireUser() {
  if (state.user) return true;
  window.openAuthChoiceModal?.();
  return false;
}

async function compressImage(file, maxSide) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  if (!blob) throw new Error("image compression failed");
  return blob;
}

async function uploadImage(file, folder) {
  const blob = await compressImage(file, folder === "avatar" ? 256 : 1000);
  const path = `social-feed/${state.user.uid}/${folder}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const stored = ref(storage, path);
  await uploadBytes(stored, blob, { contentType: "image/jpeg" });
  return getDownloadURL(stored);
}

async function binderThumbs() {
  try {
    const snap = await getDoc(doc(db, "users", state.user.uid));
    const details = snap.data()?.myCardDetails || {};
    const urls = [];
    Object.values(details).forEach((card) => {
      const url = card?.imageUrl || card?.frontImageUrl || card?.photo || "";
      if (url && urls.length < 4) urls.push(String(url).slice(0, 2000));
    });
    if (urls.length) return urls;
  } catch (_) {}
  return ["", "", "", ""];
}

function scheduledTime() {
  if (!devQuery) return new Date();
  const days = Math.max(0, Number(document.getElementById("sf-days")?.value || 0));
  const clock = document.getElementById("sf-clock")?.value || "12:00";
  const [hour, minute] = clock.split(":").map((part) => Number(part) || 0);
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hour, minute, 0, 0);
  return date;
}

async function submitPost(event) {
  event.preventDefault();
  if (!requireUser()) return;
  const button = event.target.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const text = document.getElementById("sf-text").value.trim();
    const imageFile = document.getElementById("sf-image").files[0];
    const binderAttached = document.getElementById("sf-binder").checked;
    if (!text && !imageFile) return;
    const when = scheduledTime();
    const handleInput = document.getElementById("sf-handle")?.value.trim().replace(/^@/, "");
    const nameInput = document.getElementById("sf-name")?.value.trim();
    const iconFile = document.getElementById("sf-icon")?.files?.[0];
    let authorPhoto = state.user.photoURL || "";
    if (iconFile) authorPhoto = await uploadImage(iconFile, "avatar");
    const imageUrl = imageFile ? await uploadImage(imageFile, "post") : "";
    await addDoc(collection(db, "socialPosts"), {
      authorUid: state.user.uid,
      authorHandle: (handleInput || state.user.displayName || "user").slice(0, 32),
      authorName: (nameInput || state.user.displayName || "").slice(0, 40),
      authorPhoto: String(authorPhoto || "").slice(0, 2000),
      text: text.slice(0, 2000),
      group: devQuery ? (document.getElementById("sf-group")?.value || "") : (state.group === "ALL" ? "" : state.group),
      member: devQuery ? (document.getElementById("sf-member")?.value || "") : "",
      imageUrl,
      binderAttached,
      binderThumbs: binderAttached ? await binderThumbs() : [],
      binderUserId: state.user.uid,
      likeCount: 0,
      commentCount: 0,
      bookmarkCount: 0,
      createdAt: serverTimestamp(),
      createdAtMs: when.getTime()
    });
    closeComposer();
    await loadPage(true);
  } catch (error) {
    console.error(error);
    alert("投稿できませんでした。ログイン状態と通信を確認してください。");
  } finally {
    button.disabled = false;
  }
}

function openComposer() {
  if (!requireUser()) return;
  renderSeedPanel();
  document.getElementById("sf-compose-modal").classList.add("is-open");
}

function closeComposer() {
  document.getElementById("sf-compose-modal")?.classList.remove("is-open");
  document.getElementById("sf-form")?.reset();
}

function findPost(id) {
  return state.posts.find((post) => post.id === id);
}

async function bump(post, field, set, key) {
  if (!requireUser()) return;
  const on = set.has(post.id);
  const delta = on ? -1 : 1;
  set[on ? "delete" : "add"](post.id);
  post[field] = Math.max(0, Number(post[field] || 0) + delta);
  persistSets();
  renderList();
  if (state.active?.id === post.id) renderViewer();
  try {
    await updateDoc(doc(db, "socialPosts", post.id), { [field]: increment(delta) });
  } catch (error) {
    console.error(error);
  }
  localStorage.setItem(key, JSON.stringify([...set]));
}

async function addComment(post) {
  if (!requireUser()) return;
  const text = prompt("コメント");
  if (!text) return;
  await addDoc(collection(db, "socialPosts", post.id, "comments"), {
    uid: state.user.uid,
    handle: state.user.displayName || "user",
    text: text.slice(0, 500),
    createdAt: serverTimestamp()
  });
  post.commentCount = Number(post.commentCount || 0) + 1;
  await updateDoc(doc(db, "socialPosts", post.id), { commentCount: increment(1) });
  renderList();
  if (state.active?.id === post.id) renderViewer();
}

function onListClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const post = findPost(button.dataset.id || button.closest("[data-id]")?.dataset.id);
  if (button.dataset.action === "binder") {
    openBinder(button.dataset.uid);
    return;
  }
  if (!post) return;
  if (button.dataset.action === "open") openViewer(post);
  if (button.dataset.action === "like") bump(post, "likeCount", state.liked, "sf-liked");
  if (button.dataset.action === "save") bump(post, "bookmarkCount", state.saved, "sf-saved");
  if (button.dataset.action === "comment") addComment(post);
}

function openBinder(uid) {
  document.body.classList.remove("sf-home");
  if (uid && typeof window.openUserProfile === "function") window.openUserProfile(uid, "ユーザー", "");
  else window.switchTab?.("binder");
}

function renderViewer() {
  const post = state.active;
  if (!post) return;
  document.getElementById("sf-viewer-img").src = post.imageUrl || "";
  document.getElementById("sf-rail").innerHTML = `
    <button type="button" id="sf-like">${state.liked.has(post.id) ? "♥" : "♡"}<small>${Number(post.likeCount) || 0}</small></button>
    <button type="button" id="sf-comment">💬<small>${Number(post.commentCount) || 0}</small></button>
    <button type="button" id="sf-save">${state.saved.has(post.id) ? "🔖" : "🏷️"}<small>${Number(post.bookmarkCount) || 0}</small></button>
    <button type="button" id="sf-share">➤<small></small></button>`;
  document.getElementById("sf-viewer-meta").innerHTML = `
    <div class="sf-viewer-user">${avatarHtml(post.authorPhoto, post.authorHandle, true)}
      <strong>${esc(post.authorName || post.authorHandle || "user")}</strong>
      <span>${esc(timeLabel(post.createdAtMs))}</span></div>
    <div class="sf-text">${richText(post.text || "")}</div>
    <div class="sf-badges">
      ${post.group ? `<span class="sf-pill group">${esc(post.group)}</span>` : ""}
      ${post.member ? `<span class="sf-pill member">${esc(post.member)}</span>` : ""}
    </div>`;
  document.getElementById("sf-like").onclick = () => bump(post, "likeCount", state.liked, "sf-liked");
  document.getElementById("sf-comment").onclick = () => addComment(post);
  document.getElementById("sf-save").onclick = () => bump(post, "bookmarkCount", state.saved, "sf-saved");
  document.getElementById("sf-share").onclick = async () => {
    const url = `${location.origin}${location.pathname}?feed=dev&post=${post.id}`;
    if (navigator.share) navigator.share({ title: "MyBias", text: post.text || "", url }).catch(() => {});
    else navigator.clipboard?.writeText(url);
  };
  const menu = document.getElementById("sf-menu");
  const mine = state.user && (state.user.uid === post.authorUid || isAdminUser(state.user));
  menu.innerHTML = `${mine ? '<button type="button" id="sf-delete">削除</button>' : ""}<button type="button" id="sf-close-menu">閉じる</button>`;
  menu.querySelector("#sf-close-menu").onclick = () => menu.classList.remove("is-open");
  menu.querySelector("#sf-delete")?.addEventListener("click", async () => {
    await deleteDoc(doc(db, "socialPosts", post.id));
    state.posts = state.posts.filter((item) => item.id !== post.id);
    closeViewer();
    renderList();
  });
}

function openViewer(post) {
  state.active = post;
  document.getElementById("sf-viewer").classList.add("is-open");
  renderViewer();
}

function closeViewer() {
  state.active = null;
  document.getElementById("sf-viewer")?.classList.remove("is-open");
  document.getElementById("sf-menu")?.classList.remove("is-open");
}

function applyNavLabels() {
  const labels = {
    "nav-home": "Home",
    "nav-autogo": "Search",
    "nav-post": "Collection",
    "nav-binder": "Binder",
    "nav-mypage": "My Page"
  };
  if (!state.navLabels) state.navLabels = {};
  Object.entries(labels).forEach(([id, label]) => {
    const span = document.querySelector(`#${id} span`);
    if (!span) return;
    if (state.navLabels[id] == null) state.navLabels[id] = span.textContent;
    span.textContent = label;
  });
}

function restoreNavLabels() {
  if (!state.navLabels) return;
  Object.entries(state.navLabels).forEach(([id, label]) => {
    const span = document.querySelector(`#${id} span`);
    if (span) span.textContent = label;
  });
}

function sync(tab) {
  if (!state.enabled) return;
  const home = !tab || tab === "home";
  document.body.classList.toggle("sf-home", home);
  if (home && !state.posts.length) loadPage(true);
}

function enable() {
  if (state.enabled) return;
  state.enabled = true;
  ensureDom();
  document.body.classList.add("sf-mode");
  applyNavLabels();
  refreshMe();
  sync(window.currentPageTab || "home");
  hookSwitchTab();
}

function disable() {
  if (!state.enabled || devQuery) return;
  state.enabled = false;
  document.body.classList.remove("sf-mode", "sf-home");
  restoreNavLabels();
}

function hookSwitchTab() {
  if (typeof window.switchTab !== "function" || window.switchTab.__sfWrapped) return;
  const original = window.switchTab;
  const wrapped = function socialFeedSwitchTab(tab) {
    const result = original.apply(this, arguments);
    if (state.enabled) sync(tab);
    return result;
  };
  wrapped.__sfWrapped = true;
  window.switchTab = wrapped;
}

function refreshMe() {
  const me = document.getElementById("sf-me");
  if (!me || !state.user) return;
  me.innerHTML = state.user.photoURL
    ? `<img src="${esc(state.user.photoURL)}" alt="">`
    : initial(state.user.displayName || "私");
}

window.SocialFeed = {
  isEnabled: () => state.enabled,
  sync
};

onAuthStateChanged(auth, (user) => {
  state.user = user;
  refreshMe();
  if (devQuery || isAdminUser(user)) enable();
  else disable();
});

if (devQuery) enable();
const hookTimer = setInterval(() => {
  hookSwitchTab();
  if (window.switchTab?.__sfWrapped) clearInterval(hookTimer);
}, 300);
setTimeout(() => clearInterval(hookTimer), 20000);
