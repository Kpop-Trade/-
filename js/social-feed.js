import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  where
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
const UPLOAD_WORKER = "https://mybias-upload-worker.darekatoosyaberi.workers.dev";
const R2_ORIGIN = "https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev";
const VIDEO_LIFETIME = 90 * 24 * 60 * 60 * 1000;
const GROUPS = ["ALL", "ILLIT", "LE SSERAFIM", "Hearts2Hearts", "NewJeans", "aespa", "IVE"];
const MEMBERS = {
  ILLIT: ["ウォニ", "ミンジュ", "モカ", "イロハ", "ユナ"],
  "LE SSERAFIM": ["サクラ", "チェウォン", "ユンジン", "カズハ", "ウンチェ"],
  Hearts2Hearts: ["ジウ", "カルメン", "ユハ", "ステラ", "ジュウン", "エイナ", "イアン", "イェオン"],
  aespa: ["カリナ", "ジゼル", "ウィンター", "ニンニン"],
  IVE: ["ユジン", "ガウル", "レイ", "ウォニョン", "リズ", "イソ"],
  NewJeans: ["ミンジ", "ハニ", "ダニエル", "ヘリン", "ヘイン"]
};
const PAGE_SIZE = 20;
const PRESET_KEY = "mybias-social-feed-presets-v1";
const PREVIEW_POSTS = [
  { id: "preview-photo", preview: true, username: "mybias_fan", displayName: "MyBias fan", text: "お気に入りのトレカと一緒にカフェへ ☕️💕\n#ILLIT #ウォニ", groupTag: "ILLIT", memberTag: "ウォニ", imageUrl: "./img/social-feed-preview.svg", likesCount: 28, commentsCount: 7, bookmarksCount: 0 },
  { id: "preview-binder", preview: true, username: "trade_fan", displayName: "Trade fan", text: "トレカ交換のお相手を探しています！バインダーをチェックしてね ✨\n#トレカ交換 #ILLIT", groupTag: "ILLIT", binderAttached: true, likesCount: 48, commentsCount: 12, bookmarksCount: 0 }
];

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);

function safeUrl(value) {
  try {
    if (!value) return "";
    const url = new URL(String(value || ""), location.href);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function avatarMarkup(url, name, className = "") {
  const src = safeUrl(url);
  return src
    ? `<img class="${className}" src="${escapeHtml(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="${className} social-feed-avatar-fallback" aria-hidden="true">${escapeHtml(String(name || "♡").slice(0, 1))}</span>`;
}

function renderText(text) {
  return escapeHtml(text).replace(/(#[\p{L}\p{N}_]+|@[\p{L}\p{N}_]+)/gu, (tag) =>
    `<span class="${tag.startsWith("#") ? "social-feed-hashtag" : "social-feed-mention"}">${tag}</span>`);
}

function formatPostDate(date) {
  if (!date) return "";
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")} · ${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`;
}

function formatTime(date) {
  if (!date) return "たった今";
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes}分前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}時間前`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)}日前`;
  return date.toLocaleDateString("ja-JP", { month: "short", day: "numeric" });
}

function dateOf(value) {
  if (value?.toDate) return value.toDate();
  if (value instanceof Date) return value;
  return null;
}

function icon(name, size = 22) {
  const paths = {
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
    message: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/>',
    poll: '<path d="M4 5h10M4 10h16M4 15h7M4 20h13"/>',
    binder: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H20v16H5.5A1.5 1.5 0 0 1 4 18.5z"/><path d="M8 8h8M8 12h8"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z"/>',
    comment: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/>',
    bookmark: '<path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4z"/>',
    share: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    arrow: '<path d="m9 18 6-6-6-6"/>',
    audio: '<path d="M4 10v4M8 7v10M12 3v18M16 7v10M20 10v4"/>',
    close: '<path d="m18 6-12 12M6 6l12 12"/>'
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ""}</svg>`;
}

export function initializeSocialFeed({ db, auth, isAdmin, getPublicProfileStats }) {
  if (window.socialFeed) return window.socialFeed;

  const enabled = new URLSearchParams(location.search).get("feed") === "dev";
  const state = {
    enabled,
    db,
    auth,
    isAdmin,
    group: "ALL",
    posts: [],
    cursor: null,
    hasMore: true,
    loading: false,
    detailPost: null,
    commentsPost: null,
    previewPosts: [],
    selectedFile: null,
    binderCache: new Map(),
    reactionCache: new Map(),
    pollVotes: new Map(),
    pollRevisions: new Map(),
    voting: new Set(),
    pollTimers: new Map()
  };

  const root = document.createElement("section");
  root.id = "social-feed-root";
  root.className = "social-feed-root";
  root.hidden = true;
  root.setAttribute("aria-label", "SNS Homeフィード");
  root.innerHTML = `
    <header class="social-feed-header">
      <div class="social-feed-brand" aria-label="MyBias"><span class="social-feed-brand-mark"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 23V12a5 5 0 0 1 10 0v3h3a4 4 0 0 1 0 8H8z"/><path d="M23 7v5M20.5 9.5h5"/></svg></span><span>MyBias</span></div>
      <div class="social-feed-header-actions">
        <button type="button" data-action="notifications" aria-label="通知">${icon("bell")}</button>
        <button type="button" data-action="messages" aria-label="DM">${icon("message")}</button>
      </div>
    </header>
    <nav class="social-feed-groups" aria-label="グループ">
      ${GROUPS.map((group) => `<button type="button" data-group="${escapeHtml(group)}" aria-pressed="${group === "ALL"}">${escapeHtml(group === "NewJeans" || group === "aespa" ? group.toUpperCase() : group)}</button>`).join("")}
    </nav>
    <div class="social-feed-scroll">
      <section class="social-feed-spaces" aria-label="LIVE Space">
        <div class="social-feed-spaces-rail">
          <div class="social-feed-space"><span class="social-feed-space-icon">${icon("audio", 22)}</span><strong>LIVE Space:<br>カムバックを語ろう 🎧</strong></div>
          <div class="social-feed-space"><span class="social-feed-space-icon">${icon("audio", 22)}</span><strong>トレカ<br>開封会 🎙️</strong></div>
        </div>
      </section>
      <div class="social-feed-posts" aria-live="polite"></div>
      <div class="social-feed-pagination"><span data-role="status"></span><button type="button" data-action="more">さらに読み込む</button></div>
    </div>
    <button type="button" class="social-feed-compose-fab" data-action="compose" aria-label="新規ポストを作成">+</button>
    <div class="social-feed-modal social-feed-compose-modal" data-modal="compose" hidden></div>
    <div class="social-feed-modal social-feed-detail" data-modal="detail" hidden></div>
    <div class="social-feed-thread-backdrop" aria-hidden="true" hidden></div>
    <div class="social-feed-modal social-feed-comments" data-modal="comments" hidden></div>
    <div class="social-feed-modal social-feed-media-comments" data-modal="media-comments" hidden></div>`;
  root.insertAdjacentHTML("beforeend", '<div class="social-feed-modal social-feed-profile" data-modal="profile" hidden></div>');
  document.body.appendChild(root);
  if (enabled) {
    const labels = {
      "nav-home": "Home",
      "nav-autogo": "Search",
      "nav-post": "Collection",
      "nav-binder": "Binder",
      "nav-mypage": "My Page"
    };
    Object.entries(labels).forEach(([id, label]) => {
      const element = document.querySelector(`#${id} > span`);
      if (element) {
        element.textContent = label;
        element.removeAttribute("data-i18n");
      }
    });
  }

  const postsEl = root.querySelector(".social-feed-posts");
  const statusEl = root.querySelector('[data-role="status"]');
  const moreButton = root.querySelector('[data-action="more"]');
  const modal = (name) => root.querySelector(`[data-modal="${name}"]`);
  const currentUser = () => auth.currentUser || null;
  const currentDisplayName = (user) => {
    if (user?.uid && user.uid === currentUser()?.uid && typeof window.getMyDisplayName === "function") {
      return String(window.getMyDisplayName() || "").trim() || "ユーザー";
    }
    return user?.displayName || user?.email?.split("@")[0] || "ユーザー";
  };
  const currentAvatarUrl = (user) => {
    if (user?.uid && user.uid === currentUser()?.uid && typeof window.getMyProfilePhoto === "function") {
      return String(window.getMyProfilePhoto() || "");
    }
    return user?.photoURL || "";
  };
  const detailOverlay = modal("detail");
  let detailTouch = null;
  let detailClosing = false;
  let detailCloseTimer = null;
  let navPlaceholder = null;
  let detailMediaPosts = [];
  let activeDetailIndex = -1;
  let hiddenThumbnail = null;
  let detailScrollFrame = 0;
  let detailAnimationCleanup = null;
  let detailFromThread = false;
  let threadTouch = null;
  let threadCloseTimer = null;
  let threadCloseListener = null;
  let threadClosing = false;
  let sheetState = null;
  let composePreviewUrl = "";
  let composeCloseTimer = null;
  let composeSubmitting = false;
  let composeGroup = "ALL";
  let composeBinder = false;
  let profileState = null;
  let profileRequest = 0;
  let profileTouch = null;
  let detailFromProfile = false;
  let profileReturnHidden = false;
  const mediaTimers = new Map();

  function resetDetailMotion() {
    clearTimeout(detailCloseTimer);
    if (detailAnimationCleanup) detailAnimationCleanup();
    cancelAnimationFrame(detailScrollFrame);
    detailScrollFrame = 0;
    detailCloseTimer = null;
    detailClosing = false;
    detailTouch = null;
    detailOverlay.classList.remove("social-feed-detail-settling", "social-feed-detail-dragging");
    detailOverlay.style.removeProperty("transform");
    detailOverlay.style.removeProperty("--detail-background-opacity");
    root.classList.remove("social-feed-detail-open");
    if (hiddenThumbnail) hiddenThumbnail.classList.remove("social-feed-thumbnail-hidden");
    hiddenThumbnail = null;
    detailMediaPosts = [];
    activeDetailIndex = -1;
  }

  function moveNavBehindDetail() {
    const nav = document.getElementById("kpop-bottom-nav");
    if (!nav || navPlaceholder) return;
    navPlaceholder = document.createComment("social feed navigation");
    nav.before(navPlaceholder);
    root.appendChild(nav);
  }

  function restoreNav() {
    if (!navPlaceholder) return;
    const nav = root.querySelector("#kpop-bottom-nav");
    if (nav) navPlaceholder.replaceWith(nav);
    else navPlaceholder.remove();
    navPlaceholder = null;
  }

  function show() {
    if (!enabled || !root.hidden) return;
    root.hidden = false;
    root.setAttribute("aria-hidden", "false");
    document.body.classList.add("social-feed-active");
    loadPage(true).catch((error) => {
      console.error("Social feed load failed:", error);
      if (!state.previewPosts.length) statusEl.textContent = "フィードを読み込めませんでした。時間をおいて再度お試しください。";
    });
  }

  function hide() {
    root.hidden = true;
    root.setAttribute("aria-hidden", "true");
    document.body.classList.remove("social-feed-active");
    closeModal("compose");
    closeModal("detail");
    closeModal("comments");
    closeModal("profile");
  }

  function setGroup(group) {
    if (!GROUPS.includes(group) || state.group === group) return;
    state.group = group;
    state.posts = [];
    state.previewPosts = [];
    state.cursor = null;
    state.hasMore = true;
    root.querySelectorAll(".social-feed-groups button").forEach((button) => {
      const active = button.dataset.group === group;
      button.setAttribute("aria-pressed", String(active));
    });
    postsEl.replaceChildren();
    loadPage(true).catch((error) => {
      console.error("Social feed group load failed:", error);
      if (!state.previewPosts.length) statusEl.textContent = "投稿を読み込めませんでした。";
    });
  }

  async function loadPage(reset = false) {
    if (!enabled || state.loading) return;
    if (reset) {
      state.posts = [];
      state.previewPosts = [];
      state.cursor = null;
      state.hasMore = true;
      postsEl.replaceChildren();
    }
    if (!state.hasMore) return;
    const requestGroup = state.group;
    state.loading = true;
    moreButton.disabled = true;
    statusEl.textContent = "読み込み中...";
    try {
      const constraints = [];
      if (state.group !== "ALL") constraints.push(where("groupTag", "==", state.group));
      constraints.push(orderBy("createdAt", "desc"), limit(PAGE_SIZE));
      if (state.cursor) constraints.splice(constraints.length - 1, 0, startAfter(state.cursor));
      const snapshot = await getDocs(query(collection(db, "socialPosts"), ...constraints));
      if (requestGroup !== state.group) return;
      moreButton.textContent = "さらに読み込む";
      state.cursor = snapshot.docs[snapshot.docs.length - 1] || state.cursor;
      state.hasMore = snapshot.docs.length === PAGE_SIZE;
      const nextPosts = snapshot.docs.map((postDoc) => ({ id: postDoc.id, ...postDoc.data() }))
        .filter((post) => !state.posts.some((item) => item.id === post.id));
      state.posts.push(...nextPosts);
      if (state.previewPosts.length) {
        state.previewPosts = [];
        postsEl.replaceChildren();
      }
      renderPosts(nextPosts);
      if (!state.posts.length) showPreview("まだ投稿がありません。以下はプレビューです。");
      else statusEl.textContent = "";
      moreButton.hidden = !state.hasMore;
    } catch (error) {
      if (requestGroup === state.group && !state.posts.length) {
        showPreview("投稿を読み込めませんでした。以下はプレビューです。");
        moreButton.hidden = false;
        moreButton.textContent = "再試行";
      }
      throw error;
    } finally {
      state.loading = false;
      moreButton.disabled = false;
      if (requestGroup !== state.group && !root.hidden) {
        queueMicrotask(() => loadPage(true).catch((error) => {
          console.error("Social feed group load failed:", error);
          if (!state.previewPosts.length) statusEl.textContent = "投稿を読み込めませんでした。";
        }));
      }
    }
  }

  function showPreview(message) {
    state.previewPosts = PREVIEW_POSTS.map((post) => ({ ...post }));
    postsEl.replaceChildren();
    renderPosts(state.previewPosts);
    statusEl.textContent = message;
  }

  function pollMarkup(post) {
    if (!post.poll || !Array.isArray(post.poll.options)) return "";
    return `<div class="social-feed-poll" data-poll-id="${escapeHtml(post.id)}" aria-label="投票"></div>`;
  }

  function paintPoll(post) {
    const poll = post.poll;
    if (!poll) return;
    const end = dateOf(post.createdAt)?.getTime() + poll.durationHours * 3600000;
    if (!Number.isFinite(end)) return;
    const remaining = end - Date.now();
    if (remaining > 0 && !state.pollTimers.has(post.id)) {
      state.pollTimers.set(post.id, setTimeout(() => {
        state.pollTimers.delete(post.id);
        paintPoll(post);
        loadPoll(post);
      }, remaining));
    }
    const vote = state.pollVotes.get(`${currentUser()?.uid || ""}:${post.id}`);
    const results = remaining <= 0 || vote?.choice != null;
    const counts = poll.counts || {};
    const total = poll.options.reduce((sum, _, i) => sum + (Number(counts[i]) || 0), 0);
    const time = remaining <= 0 ? "終了" : remaining < 3600000 ? `残り${Math.ceil(remaining / 60000)}分` : remaining < 86400000 ? `残り${Math.ceil(remaining / 3600000)}時間` : `残り${Math.ceil(remaining / 86400000)}日`;
    root.querySelectorAll(`[data-poll-id="${CSS.escape(post.id)}"]`).forEach((target) => {
      if (!results && currentUser() && !vote) {
        target.innerHTML = '<p>投票を読み込み中...</p>';
        return;
      }
      if (vote?.error) {
        target.innerHTML = '<p>投票状態を読み込めませんでした。</p><button type="button" data-action="retry-poll" data-post-id="' + escapeHtml(post.id) + '">再試行</button>';
        return;
      }
      target.innerHTML = poll.options.map((option, i) => {
        const percent = total ? Math.round((Number(counts[i]) || 0) * 100 / total) : 0;
        return results
          ? `<div class="social-feed-poll-result"><span class="social-feed-poll-bar" style="width:${percent}%"></span><span>${escapeHtml(option)}${vote?.choice === i ? " ✓" : ""}</span><strong>${percent}%</strong></div>`
          : `<button type="button" data-action="vote" data-post-id="${escapeHtml(post.id)}" data-option="${i}" ${state.voting.has(post.id) ? "disabled" : ""}>${escapeHtml(option)}</button>`;
      }).join("") + `<small>${total}票 · ${time}</small>`;
    });
  }

  async function loadPoll(post) {
    if (!post.poll || post.preview) return;
    const user = currentUser();
    const key = `${user?.uid || ""}:${post.id}`;
    const revision = state.pollRevisions.get(post.id) || 0;
    try {
      const latest = await getDoc(doc(db, "socialPosts", post.id));
      if (!latest.exists() || !latest.data().poll) throw new Error("投票が見つかりません。");
      const poll = latest.data().poll;
      const snapshot = user ? await getDoc(doc(db, "socialPosts", post.id, "pollVotes", user.uid)) : null;
      if ((state.pollRevisions.get(post.id) || 0) !== revision) return;
      [post, ...state.posts, ...(profileState?.posts || [])].filter((item) => item.id === post.id).forEach((item) => { item.poll = poll; });
      state.pollVotes.set(key, { choice: snapshot?.exists() ? Number(snapshot.data().choice) : null });
    } catch (error) {
      if ((state.pollRevisions.get(post.id) || 0) !== revision) return;
      console.error("Poll state load failed:", error);
      state.pollVotes.set(key, { error: true });
    }
    paintPoll(post);
  }

  async function votePoll(post, choice) {
    const user = currentUser();
    if (!user) {
      window.openAuthChoiceModal?.();
      return;
    }
    if (state.voting.has(post.id)) return;
    state.voting.add(post.id);
    state.pollRevisions.set(post.id, (state.pollRevisions.get(post.id) || 0) + 1);
    paintPoll(post);
    const postRef = doc(db, "socialPosts", post.id);
    const voteRef = doc(db, "socialPosts", post.id, "pollVotes", user.uid);
    try {
      const updated = await runTransaction(db, async (transaction) => {
        const postSnapshot = await transaction.get(postRef);
        const voteSnapshot = await transaction.get(voteRef);
        if (!postSnapshot.exists()) throw new Error("投稿が見つかりません。");
        const data = postSnapshot.data();
        if (voteSnapshot.exists()) throw new Error("すでに投票済みです。");
        if (!data.poll || !Number.isInteger(choice) || choice < 0 || choice >= data.poll.options.length) throw new Error("選択肢が無効です。");
        const created = dateOf(data.createdAt);
        if (!created || created.getTime() + data.poll.durationHours * 3600000 <= Date.now()) throw new Error("投票は終了しました。");
        const counts = { ...data.poll.counts, [choice]: data.poll.counts[choice] + 1 };
        transaction.set(voteRef, { choice: String(choice), createdAt: serverTimestamp() });
        transaction.update(postRef, { "poll.counts": counts });
        return { ...data.poll, counts };
      });
      [post, ...state.posts, ...(profileState?.posts || [])].filter((item) => item.id === post.id).forEach((item) => { item.poll = updated; });
      state.pollVotes.set(`${user.uid}:${post.id}`, { choice });
    } finally {
      state.voting.delete(post.id);
      state.pollRevisions.set(post.id, (state.pollRevisions.get(post.id) || 0) + 1);
      paintPoll(post);
      loadPoll(post);
    }
  }

  function addPollOption(editor) {
    const options = editor.querySelector('[data-role="poll-options"]');
    if (options.children.length >= 4) return;
    const input = document.createElement("input");
    input.name = "pollOption";
    input.maxLength = 25;
    input.placeholder = `選択肢 ${options.children.length + 1}`;
    input.setAttribute("aria-label", input.placeholder);
    options.appendChild(input);
    editor.querySelector('[data-action="add-poll-option"]').hidden = options.children.length >= 4;
  }

  function mediaMarkup(post, mode) {
    const video = safeUrl(post.videoUrl);
    const expired = video && post.videoExpiresAt && Date.now() > post.videoExpiresAt;
    const image = safeUrl(video ? post.thumbnailUrl : post.imageUrl);
    if (expired) return `${image ? `<img src="${escapeHtml(image)}" alt="動画のサムネイル">` : ""}<span class="social-feed-expired-video">動画の公開期間（90日）が終了しました</span>`;
    if (video && (mode === "detail" || !image)) return `<video src="${escapeHtml(video)}" ${mode === "detail" ? "controls" : ""} preload="metadata" muted playsinline></video>${mode !== "detail" ? '<span class="social-feed-play">▶</span>' : ""}`;
    return `${image ? `<img src="${escapeHtml(image)}" alt="${video ? "動画のサムネイル" : "投稿画像"}" loading="lazy" referrerpolicy="no-referrer">` : ""}${video ? '<span class="social-feed-play">▶</span>' : ""}`;
  }

  function scheduleMediaExpiry(post) {
    if (!post.videoUrl || !Number.isFinite(post.videoExpiresAt) || mediaTimers.has(post.id)) return;
    const wait = post.videoExpiresAt - Date.now() + 1;
    if (wait <= 0) return;
    const timer = setTimeout(() => {
      mediaTimers.delete(post.id);
      if (Date.now() <= post.videoExpiresAt) {
        scheduleMediaExpiry(post);
        return;
      }
      root.querySelectorAll(`[data-media-post-id="${CSS.escape(post.id)}"]`).forEach((element) => {
        element.querySelectorAll("video").forEach((video) => video.pause());
        element.innerHTML = mediaMarkup(post, element.dataset.mediaMode);
      });
    }, Math.min(wait, 2147483647));
    mediaTimers.set(post.id, timer);
  }

  function renderPosts(posts, target = postsEl) {
    const fragment = document.createDocumentFragment();
    posts.forEach((post) => {
      const card = document.createElement("article");
      card.className = "social-feed-post";
      card.dataset.postId = post.id;
      card.tabIndex = 0;
      card.setAttribute("aria-label", "ポストと返信を表示");
      const date = dateOf(post.createdAt);
      const photo = safeUrl(post.imageUrl);
      const video = safeUrl(post.videoUrl);
      const binder = post.binderAttached ? `<button type="button" class="social-feed-binder-card" data-action="binder" data-post-id="${escapeHtml(post.id)}">
        <span class="social-feed-binder-grid" data-binder-grid="${escapeHtml(post.id)}">${post.preview ? Array(4).fill('<img src="./img/social-feed-preview.svg" alt="">').join("") : "<span>♡</span>".repeat(4)}</span>
        <span><strong>バインダーを見る</strong><small>交換リクエスト</small></span>${icon("arrow")}
      </button>` : "";
      card.innerHTML = `
        <button type="button" class="social-feed-post-avatar" data-action="profile" data-post-id="${escapeHtml(post.id)}" aria-label="プロフィールを表示">
          ${avatarMarkup(post.avatarUrl, post.displayName, "social-feed-avatar")}
        </button>
        <div class="social-feed-post-content">
          <div class="social-feed-post-heading">
            <button type="button" class="social-feed-author" data-action="profile" data-post-id="${escapeHtml(post.id)}">
              <strong>${escapeHtml(post.displayName || post.username || "ユーザー")}</strong><span>@${escapeHtml(String(post.username || "mybias").replace(/^@/, ""))}</span><time>${escapeHtml(formatTime(date))}</time>
            </button>
            ${post.preview ? '<span class="social-feed-preview-label">プレビュー</span>' : `<button type="button" class="social-feed-icon-button" data-action="post-menu" data-post-id="${escapeHtml(post.id)}" aria-label="その他">${icon("more")}</button>`}
          </div>
          ${post.text ? `<p class="social-feed-text">${renderText(post.text)}</p>` : ""}
          ${pollMarkup(post)}
          ${photo || video ? `<button type="button" class="social-feed-photo-button" data-action="detail" data-post-id="${escapeHtml(post.id)}" data-media-post-id="${escapeHtml(post.id)}" data-media-mode="preview" aria-label="投稿を全画面で表示">${mediaMarkup(post, "preview")}</button>` : ""}
          ${binder}
          <div class="social-feed-post-actions">
            <button type="button" data-action="like" data-post-id="${escapeHtml(post.id)}" aria-label="いいね"><span class="social-feed-action-icon">${icon("heart")}</span><span data-count="likes">${Number(post.likesCount) || 0}</span></button>
            <button type="button" data-action="comments" data-post-id="${escapeHtml(post.id)}" aria-label="コメント"><span class="social-feed-action-icon">${icon("comment")}</span><span data-count="comments">${Number(post.commentsCount) || 0}</span></button>
          </div>
        </div>`;
      fragment.appendChild(card);
    });
    target.appendChild(fragment);
    posts.forEach(scheduleMediaExpiry);
    posts.filter((post) => post.poll).forEach((post) => { paintPoll(post); loadPoll(post); });
    posts.filter((post) => post.binderAttached && !post.preview).forEach((post) => {
      loadBinderPreview(post).catch((error) => console.warn("Public binder preview unavailable:", error?.code || error));
    });
  }

  async function loadBinderPreview(post) {
    const targets = root.querySelectorAll(`[data-binder-grid="${CSS.escape(post.id)}"]`);
    if (!targets.length) return;
    let cached = state.binderCache.get(post.userId);
    if (!cached) {
      cached = (async () => {
        const collectionDoc = await getDoc(doc(db, "publicCollections", post.userId));
        if (!collectionDoc.exists() || collectionDoc.data()?.public !== true) return [];
        const cards = await getDocs(query(
          collection(db, "users", post.userId, "myCards"),
          where("status", "in", ["owned", "trade"]),
          limit(4)
        ));
        return cards.docs.map((cardDoc) => {
          const data = cardDoc.data() || {};
          return safeUrl(data.imageUrl || data.photoUrl || data.image || data.customCard?.imageUrl || "");
        }).filter(Boolean).slice(0, 4);
      })();
      state.binderCache.set(post.userId, cached);
    }
    const urls = await cached;
    targets.forEach((target) => {
      if (!target.isConnected) return;
      target.innerHTML = urls.map((url) => `<img src="${escapeHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join("") + "<span>♡</span>".repeat(4 - urls.length);
    });
  }

  function findPost(id) {
    return state.posts.find((post) => post.id === id) || state.previewPosts.find((post) => post.id === id) || profileState?.posts.find((post) => post.id === id) || null;
  }

  function updateCount(postId, key, delta) {
    const post = findPost(postId);
    if (!post) return;
    const property = `${key}Count`;
    post[property] = Math.max(0, (Number(post[property]) || 0) + delta);
    root.querySelectorAll(`[data-post-id="${CSS.escape(postId)}"] [data-count="${key}"]`).forEach((el) => {
      el.textContent = String(post[property]);
    });
  }

  async function toggleReaction(postId, kind) {
    const user = currentUser();
    if (!user) {
      window.openAuthChoiceModal?.();
      return;
    }
    const post = findPost(postId);
    if (!post) return;
    const collectionName = kind === "like" ? "likes" : "bookmarks";
    const countField = kind === "like" ? "likesCount" : "bookmarksCount";
    const reactionRef = doc(db, "socialPosts", postId, collectionName, user.uid);
    const postRef = doc(db, "socialPosts", postId);
    const delta = await runTransaction(db, async (transaction) => {
      const reaction = await transaction.get(reactionRef);
      const postSnapshot = await transaction.get(postRef);
      if (!postSnapshot.exists()) throw new Error("投稿が見つかりません。");
      const delta = reaction.exists() ? -1 : 1;
      if (reaction.exists()) transaction.delete(reactionRef);
      else transaction.set(reactionRef, { uid: user.uid, createdAt: serverTimestamp() });
      transaction.update(postRef, { [countField]: Math.max(0, (Number(postSnapshot.data()[countField]) || 0) + delta) });
      return delta;
    });
    updateCount(postId, kind === "like" ? "likes" : "bookmarks", delta);
    root.querySelectorAll(`[data-post-id="${CSS.escape(postId)}"][data-action="${kind}"]`).forEach((button) => {
      button.classList.toggle("is-active", delta === 1);
    });
  }

  function detailSlideMarkup(post) {
    const date = dateOf(post.createdAt);
    return `<section class="social-feed-detail-slide" data-slide-post-id="${escapeHtml(post.id)}">
      <div class="social-feed-detail-top"><button type="button" data-action="close-detail" aria-label="戻る">${icon("back", 26)}</button><button type="button" data-action="post-menu" data-post-id="${escapeHtml(post.id)}" aria-label="その他">${icon("more", 26)}</button></div>
      <div class="social-feed-detail-image" data-media-post-id="${escapeHtml(post.id)}" data-media-mode="detail">${mediaMarkup(post, "detail")}</div>
      <div class="social-feed-detail-rail">
        <button type="button" data-action="like" data-post-id="${escapeHtml(post.id)}" aria-label="いいね">${icon("heart", 28)}<span data-count="likes">${Number(post.likesCount) || 0}</span></button>
        <button type="button" data-action="comments" data-post-id="${escapeHtml(post.id)}" aria-label="コメント">${icon("comment", 28)}<span data-count="comments">${Number(post.commentsCount) || 0}</span></button>
        <button type="button" data-action="bookmark" data-post-id="${escapeHtml(post.id)}" aria-label="ブックマーク">${icon("bookmark", 28)}<span data-count="bookmarks">${Number(post.bookmarksCount) || 0}</span></button>
        <button type="button" data-action="share" data-post-id="${escapeHtml(post.id)}" aria-label="シェア">${icon("share", 28)}</button>
      </div>
      <footer class="social-feed-detail-caption">
        <div class="social-feed-detail-author"><button type="button" class="social-feed-profile-author" data-action="profile" data-post-id="${escapeHtml(post.id)}">${avatarMarkup(post.avatarUrl, post.displayName, "social-feed-avatar")}<strong>@${escapeHtml(String(post.username || "mybias").replace(/^@/, ""))}</strong></button><time>${escapeHtml(formatTime(date))}</time></div>
        <p>${renderText(post.text || "")}</p>
        <div class="social-feed-detail-tags">${post.groupTag ? `<span class="social-feed-group-badge">${escapeHtml(post.groupTag)}</span>` : ""}${post.memberTag ? `<span class="social-feed-member-badge">${escapeHtml(post.memberTag)}</span>` : ""}</div>
      </footer>
    </section>`;
  }

  function setActiveDetail(index) {
    const post = detailMediaPosts[index];
    if (!post) return;
    if (index !== activeDetailIndex) {
      if (hiddenThumbnail) hiddenThumbnail.classList.remove("social-feed-thumbnail-hidden");
      hiddenThumbnail = detailFromThread
        ? modal("comments").querySelector(`.social-feed-photo-button[data-post-id="${CSS.escape(post.id)}"]`)
        : detailFromProfile
          ? Array.from(modal("profile").querySelectorAll(`.social-feed-photo-button[data-post-id="${CSS.escape(post.id)}"], [data-role="profile-media"] [data-post-id="${CSS.escape(post.id)}"]`)).find((element) => element.getClientRects().length)
        : postsEl.querySelector(`.social-feed-photo-button[data-post-id="${CSS.escape(post.id)}"]`);
      hiddenThumbnail?.classList.add("social-feed-thumbnail-hidden");
      activeDetailIndex = index;
      state.detailPost = post;
      if (!post.preview) {
        syncReactionButton(post.id, "likes", "like");
        syncReactionButton(post.id, "bookmarks", "bookmark");
      }
    }
  }

  function syncDetailScroll() {
    detailScrollFrame = 0;
    if (detailOverlay.hidden || detailClosing || sheetState || !detailMediaPosts.length) return;
    const scroller = detailOverlay.querySelector(".social-feed-detail-scroller");
    const height = scroller.clientHeight;
    if (!height) return;
    const index = Math.max(0, Math.min(detailMediaPosts.length - 1, Math.round(scroller.scrollTop / height)));
    setActiveDetail(index);
    const centered = Math.abs(scroller.scrollTop - index * height) < 2;
    scroller.querySelectorAll(".social-feed-detail-slide video").forEach((video) => {
      const active = centered && video.closest(".social-feed-detail-slide").dataset.slidePostId === detailMediaPosts[index].id;
      if (!active && !video.paused) video.pause();
      if (active && video.paused) video.play().catch((error) => console.warn("Media playback could not start:", error));
    });
  }

  function animateDetailClose() {
    if (detailOverlay.hidden || detailClosing) return;
    detailClosing = true;
    detailTouch = null;
    const media = detailOverlay.querySelectorAll(".social-feed-detail-slide")[activeDetailIndex]?.querySelector(".social-feed-detail-image img, .social-feed-detail-image video");
    detailOverlay.querySelectorAll("video").forEach((video) => video.pause());
    detailOverlay.classList.remove("social-feed-detail-dragging");
    detailOverlay.classList.add("social-feed-detail-dismiss");
    const fadeOut = () => {
      detailOverlay.style.setProperty("--detail-background-opacity", "0");
      if (media) {
        media.style.transition = "opacity .28s ease";
        media.style.opacity = "0";
      }
      detailCloseTimer = setTimeout(() => closeModal("detail"), 280);
    };
    const target = hiddenThumbnail?.getBoundingClientRect();
    const scrollContainer = detailFromThread ? modal("comments").querySelector(".social-feed-thread-scroll") : detailFromProfile ? modal("profile").querySelector(".social-feed-profile-scroll") : root.querySelector(".social-feed-scroll");
    const scrollerRect = scrollContainer.getBoundingClientRect();
    const targetVisible = target && target.width && target.height
      && target.top >= scrollerRect.top && target.bottom <= scrollerRect.bottom
      && target.left >= 0 && target.right <= window.innerWidth;
    if (!media || !targetVisible) {
      fadeOut();
      return;
    }
    const previousTransform = media.style.transform;
    media.style.transition = "none";
    media.style.transform = "none";
    const source = media.getBoundingClientRect();
    media.style.transform = previousTransform;
    if (!source.width || !source.height) {
      fadeOut();
      return;
    }
    void media.offsetWidth;
    const dx = target.left + target.width / 2 - source.left - source.width / 2;
    const dy = target.top + target.height / 2 - source.top - source.height / 2;
    const scaleX = target.width / source.width;
    const scaleY = target.height / source.height;
    const radius = parseFloat(getComputedStyle(hiddenThumbnail).borderTopLeftRadius) || 0;
    media.style.transition = "transform .28s cubic-bezier(.2, .9, .3, 1), border-radius .28s ease";
    media.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`;
    media.style.borderRadius = `${radius / scaleX}px / ${radius / scaleY}px`;
    detailOverlay.style.setProperty("--detail-background-opacity", "0");
    const finish = (event) => {
      if (event && (event.target !== media || event.propertyName !== "transform")) return;
      closeModal("detail");
    };
    media.addEventListener("transitionend", finish);
    detailAnimationCleanup = () => {
      media.removeEventListener("transitionend", finish);
      detailAnimationCleanup = null;
    };
    detailCloseTimer = setTimeout(finish, 400);
  }

  async function openDetail(post, fromThread = false) {
    if (detailClosing) return;
    const overlay = modal("detail");
    const mediaPosts = (profileState && !modal("profile").hidden ? profileState.posts : state.previewPosts.length ? state.previewPosts : state.posts)
      .filter((item) => safeUrl(item.imageUrl) || safeUrl(item.videoUrl));
    const index = mediaPosts.findIndex((item) => item.id === post.id);
    if (index < 0) return;
    if (!overlay.hidden) closeModal("detail");
    resetDetailMotion();
    detailFromThread = fromThread;
    detailFromProfile = !fromThread && Boolean(profileState && !modal("profile").hidden);
    modal("comments").classList.toggle("social-feed-thread-behind-media", fromThread);
    detailMediaPosts = mediaPosts;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "投稿詳細");
    overlay.innerHTML = `<div class="social-feed-detail-scroller">${mediaPosts.map(detailSlideMarkup).join("")}</div>`;
    mediaPosts.forEach(scheduleMediaExpiry);
    overlay.classList.remove("social-feed-detail-ui-hidden", "social-feed-detail-dismiss");
    moveNavBehindDetail();
    root.classList.add("social-feed-detail-open");
    openModal("detail");
    const scroller = overlay.querySelector(".social-feed-detail-scroller");
    scroller.scrollTop = index * scroller.clientHeight;
    setActiveDetail(index);
    syncDetailScroll();
    scroller.addEventListener("scroll", () => {
      if (!detailScrollFrame) detailScrollFrame = requestAnimationFrame(syncDetailScroll);
    }, { passive: true });
  }

  async function syncReactionButton(postId, collectionName, action) {
    const user = currentUser();
    if (!user) return;
    try {
      const snapshot = await getDoc(doc(db, "socialPosts", postId, collectionName, user.uid));
      const buttons = root.querySelectorAll(`[data-post-id="${CSS.escape(postId)}"][data-action="${action}"]`);
      buttons.forEach((button) => button.classList.toggle("is-active", snapshot.exists()));
    } catch (error) {
      console.warn("Social feed reaction state unavailable:", error?.code || error);
    }
  }

  function openModal(name) {
    const element = modal(name);
    element.hidden = false;
    element.setAttribute("aria-hidden", "false");
    document.body.classList.add("social-feed-modal-open");
  }

  function closeModal(name) {
    const element = modal(name);
    if (!element || element.hidden) return;
    if (name === "detail" && sheetState) cleanupMediaComments();
    element.hidden = true;
    element.setAttribute("aria-hidden", "true");
    if (Array.from(root.querySelectorAll(".social-feed-modal")).every((item) => item.hidden)) {
      document.body.classList.remove("social-feed-modal-open");
    }
    if (name === "compose") {
      clearTimeout(composeCloseTimer);
      composeCloseTimer = null;
      if (composePreviewUrl) URL.revokeObjectURL(composePreviewUrl);
      composePreviewUrl = "";
      state.selectedFile = null;
      element.classList.remove("is-open", "keyboard-open");
      element.style.removeProperty("top");
      element.style.removeProperty("bottom");
      element.style.removeProperty("height");
      element.style.removeProperty("--compose-viewport-top");
      element.style.removeProperty("--compose-viewport-height");
      root.classList.remove("social-feed-compose-open");
    }
    if (name === "detail") {
      element.querySelectorAll("video").forEach((video) => video.pause());
      state.detailPost = null;
      resetDetailMotion();
      detailFromThread = false;
      detailFromProfile = false;
      modal("comments").classList.remove("social-feed-thread-behind-media");
      restoreNav();
      element.replaceChildren();
    }
    if (name === "comments") {
      clearTimeout(threadCloseTimer);
      if (threadCloseListener) element.removeEventListener("transitionend", threadCloseListener);
      threadCloseTimer = null;
      threadCloseListener = null;
      threadClosing = false;
      state.commentsPost = null;
      threadTouch = null;
      element.style.removeProperty("transform");
      element.classList.remove("social-feed-thread-dragging", "social-feed-thread-settling");
      root.classList.remove("social-feed-thread-open");
      const backdrop = root.querySelector(".social-feed-thread-backdrop");
      backdrop.hidden = true;
      backdrop.style.removeProperty("opacity");
      backdrop.classList.remove("social-feed-thread-settling");
    }
    if (name === "profile") {
      profileRequest++;
      profileState = null;
      profileTouch = null;
      root.classList.remove("social-feed-profile-open");
      element.replaceChildren();
      if (profileReturnHidden) {
        root.hidden = true;
        root.setAttribute("aria-hidden", "true");
        profileReturnHidden = false;
      }
    }
  }

  function renderCompose() {
    if (composeSubmitting) return;
    const user = currentUser();
    const admin = Boolean(isAdmin?.());
    const postModal = modal("compose");
    const userName = currentDisplayName(user) || "MyBiasユーザー";
    const avatar = currentAvatarUrl(user);
    state.selectedFile = null;
    composeGroup = state.group;
    composeBinder = false;
    postModal.innerHTML = `
      <form id="social-feed-compose-form" role="dialog" aria-modal="true" aria-label="新しい投稿">
        <header class="social-feed-compose-header"><button type="button" data-action="close-compose">キャンセル</button><button type="submit" class="social-feed-publish" disabled><span class="social-feed-spinner" aria-hidden="true"></span><span>ポストする</span></button></header>
        <div class="social-feed-compose-groups" role="group" aria-label="投稿先グループ">${GROUPS.map((group) => `<button type="button" data-compose-group="${escapeHtml(group)}" aria-pressed="${group === state.group}">${escapeHtml(group === "NewJeans" || group === "aespa" ? group.toUpperCase() : group)}</button>`).join("")}</div>
        <input type="file" name="image" accept="image/*,video/mp4,video/webm,video/quicktime" hidden>
        <input type="file" name="camera" accept="image/*" capture="environment" hidden>
        <div class="social-feed-compose-body">
          <div class="social-feed-compose-entry">${avatarMarkup(avatar, userName, "social-feed-avatar")}<div class="social-feed-compose-content">
            <textarea name="text" maxlength="280" placeholder="いまどうしてる？" aria-label="投稿内容"></textarea>
            <div class="social-feed-poll-editor" data-role="poll-editor" hidden></div>
            <div class="social-feed-compose-preview" data-role="media-preview" hidden></div>
            <div class="social-feed-compose-attachment" data-role="binder-preview" hidden><span>${icon("binder")} バインダー / 取引リクエスト</span><button type="button" data-action="remove-binder" aria-label="バインダー添付を削除">${icon("close")}</button></div>
            ${admin && enabled ? renderSeedPanel(userName, avatar) : ""}
            <p class="social-feed-form-error" data-role="form-error" role="alert"></p>
          </div></div>
        </div>
        <footer class="social-feed-compose-toolbar"><div class="social-feed-reply-status">🌐 全員が返信できます</div><div class="social-feed-compose-tools">
          <div><button type="button" data-action="choose-media" aria-label="写真・動画を選択">${icon("image")}</button><button type="button" data-action="choose-camera" aria-label="カメラを起動">${icon("camera")}</button><button type="button" data-action="add-poll" aria-label="投票を追加">${icon("poll")}</button><button type="button" data-action="attach-binder" aria-label="バインダーを添付">${icon("binder")}</button><button type="button" data-action="insert-hashtag" aria-label="ハッシュタグを挿入">#</button></div>
          <span class="social-feed-character-count" aria-label="残り280文字"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"></circle><circle data-role="progress" cx="18" cy="18" r="15"></circle></svg><span data-role="remaining">280</span></span>
        </div></footer>
      </form>`;
    openModal("compose");
    root.classList.add("social-feed-compose-open");
    resizeComposeViewport();
    void postModal.offsetWidth;
    postModal.classList.add("is-open");
    postModal.querySelector("textarea").focus({ preventScroll: true });
  }

  function resizeComposeViewport() {
    const viewport = window.visualViewport;
    const element = modal("compose");
    if (!viewport || element.hidden) return;
    element.style.setProperty("--compose-viewport-top", `${viewport.offsetTop}px`);
    element.style.setProperty("--compose-viewport-height", `${viewport.height}px`);
    element.classList.toggle("keyboard-open", viewport.height < window.innerHeight - 100);
  }
  window.visualViewport?.addEventListener("resize", resizeComposeViewport);
  window.visualViewport?.addEventListener("scroll", resizeComposeViewport);
  onAuthStateChanged(auth, () => {
    root.querySelectorAll("[data-poll-id]").forEach((element) => {
      const post = findPost(element.dataset.pollId);
      if (post) { paintPoll(post); loadPoll(post); }
    });
  });
  setInterval(() => {
    if (root.hidden) return;
    const ids = new Set(Array.from(root.querySelectorAll("[data-poll-id]"), (element) => element.dataset.pollId));
    ids.forEach((id) => {
      const post = findPost(id);
      if (post) { paintPoll(post); loadPoll(post); }
    });
  }, 60000);

  function closeCompose() {
    if (composeSubmitting || modal("compose").hidden || composeCloseTimer) return;
    modal("compose").classList.remove("is-open");
    composeCloseTimer = setTimeout(() => closeModal("compose"), 260);
  }

  function updateCompose(form) {
    const remaining = 280 - form.elements.text.value.length;
    form.querySelector('[data-role="remaining"]').textContent = String(remaining);
    form.querySelector(".social-feed-character-count").setAttribute("aria-label", `残り${remaining}文字`);
    form.querySelector('[data-role="progress"]').style.strokeDashoffset = String(94.25 * remaining / 280);
    const poll = form.querySelector('[data-role="poll-editor"]');
    form.querySelector(".social-feed-publish").disabled = composeSubmitting || (!form.elements.text.value.trim() && !state.selectedFile && poll.hidden);
    form.querySelector('[data-role="binder-preview"]').hidden = !composeBinder;
  }

  function setComposeFile(form, file) {
    if (file && !file.type.startsWith("image/") && !["video/mp4", "video/webm", "video/quicktime"].includes(file.type)) {
      setComposeFile(form, null);
      form.querySelector('[data-role="form-error"]').textContent = "対応していないファイル形式です。";
      return;
    }
    if (file && file.type.startsWith("video/") && file.size > 10 * 1024 * 1024) {
      setComposeFile(form, null);
      form.querySelector('[data-role="form-error"]').textContent = "動画は10MB以下を選択してください。";
      return;
    }
    if (composePreviewUrl) URL.revokeObjectURL(composePreviewUrl);
    composePreviewUrl = file ? URL.createObjectURL(file) : "";
    state.selectedFile = file;
    const preview = form.querySelector('[data-role="media-preview"]');
    preview.hidden = !file;
    preview.innerHTML = file ? `${file.type.startsWith("video/") ? `<video src="${escapeHtml(composePreviewUrl)}" controls playsinline></video>` : `<img src="${escapeHtml(composePreviewUrl)}" alt="添付画像のプレビュー">`}<button type="button" data-action="remove-media" aria-label="添付を削除">${icon("close")}</button>` : "";
    form.querySelector('[data-role="form-error"]').textContent = "";
    updateCompose(form);
  }

  function loadPresets() {
    try {
      const value = JSON.parse(localStorage.getItem(PRESET_KEY) || "[]");
      return Array.isArray(value) ? value.filter((item) => item && typeof item === "object").slice(0, 20) : [];
    } catch {
      return [];
    }
  }

  function renderSeedPanel(defaultName, defaultAvatar) {
    const presets = loadPresets();
    const options = presets.map((preset, index) => `<option value="${index}">${escapeHtml(preset.displayName || preset.username || `プリセット ${index + 1}`)}</option>`).join("");
    const members = MEMBERS[state.group] || [];
    return `<section class="social-feed-seed-panel">
      <h3>開発者用シード投稿パネル</h3><p>日時・投稿者を指定したシード投稿は管理者アカウントのみ作成できます。</p>
      <label class="social-feed-check"><input type="checkbox" name="seedMode"><span>開発者用の投稿者・日時を指定する</span></label>
      <div class="social-feed-seed-fields" hidden>
        <label>保存済みプリセット<select name="preset"><option value="">選択...</option>${options}</select></label>
        <label>@ID<input name="seedUsername" maxlength="50" value="mybias_user"></label>
        <label>表示名<input name="seedDisplayName" maxlength="60" value="${escapeHtml(defaultName)}"></label>
        <label>アイコンURL<input name="seedAvatar" type="url" maxlength="2048" placeholder="https://..." value="${escapeHtml(defaultAvatar)}"></label>
        <button type="button" data-action="save-preset" class="social-feed-secondary-button">この投稿者を保存</button>
        <div class="social-feed-seed-time"><label>何日前<input name="daysAgo" type="number" min="0" max="3650" value="0"></label><label>時刻<input name="postTime" type="time" value="12:00"></label></div>
        <label>メンバータグ<select name="seedMember"><option value="">なし</option>${members.map((member) => `<option value="${escapeHtml(member)}">${escapeHtml(member)}</option>`).join("")}</select></label>
      </div>
    </section>`;
  }

  function updateSeedMembers(form) {
    const select = form.elements.seedMember;
    if (!select) return;
    const previous = select.value;
    select.innerHTML = `<option value="">なし</option>${(MEMBERS[composeGroup] || []).map((member) => `<option value="${escapeHtml(member)}">${escapeHtml(member)}</option>`).join("")}`;
    if ((MEMBERS[composeGroup] || []).includes(previous)) select.value = previous;
  }

  async function encodeWebp(source, width, height, maxDimension, quality) {
    const scale = Math.min(1, maxDimension / width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("画像を処理できませんでした。");
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", quality));
    if (!blob || blob.type !== "image/webp") throw new Error("この端末ではWebP画像を作成できません。");
    return blob;
  }

  async function compressImage(file) {
    const bitmap = await createImageBitmap(file);
    try {
      return await encodeWebp(bitmap, bitmap.width, bitmap.height, bitmap.width * 1280 / Math.max(bitmap.width, bitmap.height), 0.82);
    } finally {
      bitmap.close();
    }
  }

  async function makeVideoThumbnail(file) {
    if (file.size > 10 * 1024 * 1024) throw new Error("動画は10MB以下を選択してください。");
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error("動画の読み込みがタイムアウトしました。")), 15000);
        function finish(error) {
          clearTimeout(timer);
          video.removeEventListener("loadeddata", loaded);
          video.removeEventListener("error", failed);
          if (error) reject(error); else resolve();
        }
        function loaded() { finish(); }
        function failed() { finish(new Error("動画を読み込めませんでした。")); }
        video.addEventListener("loadeddata", loaded);
        video.addEventListener("error", failed);
        video.src = url;
        video.load();
      });
      if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration > 15) throw new Error("動画は15秒以下を選択してください。");
      if (!video.videoWidth || !video.videoHeight) throw new Error("動画のサイズを読み取れませんでした。");
      return await encodeWebp(video, video.videoWidth, video.videoHeight, 720, 0.8);
    } finally {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  }

  async function uploadMedia(user, blob, kind) {
    const formData = new FormData();
    formData.append("file", blob, kind === "video" ? (blob.name || "video") : `${kind}.webp`);
    formData.append("kind", kind);
    formData.append("uid", user.uid);
    const response = await fetch(UPLOAD_WORKER, {
      method: "POST",
      headers: { Authorization: `Bearer ${await user.getIdToken()}` },
      body: formData
    });
    if (!response.ok) throw new Error(`メディアのアップロードに失敗しました（${response.status}）。`);
    const result = await response.json();
    let url;
    try {
      url = new URL(result.url);
    } catch {
      throw new Error("アップロード先から無効なURLが返されました。");
    }
    if (url.origin !== R2_ORIGIN || url.username || url.password) throw new Error("アップロード先から予期しないURLが返されました。");
    return url.href;
  }

  async function submitPost(form) {
    const user = currentUser();
    if (!user) {
      closeModal("compose");
      window.openAuthChoiceModal?.();
      return;
    }
    const admin = Boolean(isAdmin?.());
    const seedMode = form.elements.seedMode?.checked === true;
    if (seedMode && (!enabled || !admin)) throw new Error("シード投稿を作成できるのは開発者モードの管理者のみです。");
    const text = form.elements.text.value.trim();
    const imageFile = state.selectedFile;
    const editor = form.querySelector('[data-role="poll-editor"]');
    const options = editor.hidden ? null : Array.from(editor.querySelectorAll('input[name="pollOption"]'), (input) => input.value.trim());
    if (!text && !imageFile && !options) throw new Error("本文か写真・動画を入力してください。");
    if (options && (options.some((option) => !option || option.length > 25) || new Set(options).size !== options.length)) throw new Error("投票の選択肢を重複なく25文字以内ですべて入力してください。");
    if (options && seedMode) throw new Error("シード投稿には投票を追加できません。");
    if (form.elements.text.value.length > 280) throw new Error("本文は280文字以内で入力してください。");

    const postRef = doc(collection(db, "socialPosts"));
    let uploadedCount = 0;
    try {
      let imageUrl = "";
      let videoUrl = "";
      let thumbnailUrl = "";
      let videoExpiresAt = null;
      if (imageFile) {
        const isVideo = imageFile.type.startsWith("video/");
        if (isVideo) {
          const thumbnail = await makeVideoThumbnail(imageFile);
          thumbnailUrl = await uploadMedia(user, thumbnail, "thumb");
          uploadedCount++;
          videoUrl = await uploadMedia(user, imageFile, "video");
          uploadedCount++;
          videoExpiresAt = Date.now() + VIDEO_LIFETIME;
        } else {
          imageUrl = await uploadMedia(user, await compressImage(imageFile), "image");
          uploadedCount++;
        }
      }

      const selectedGroup = composeGroup;
      const seedUsername = seedMode ? form.elements.seedUsername.value.trim().replace(/^@/, "") : "";
      const seedName = seedMode ? form.elements.seedDisplayName.value.trim() : "";
      const seedAvatar = seedMode ? safeUrl(form.elements.seedAvatar.value) : "";
      let createdAt = serverTimestamp();
      let localDate = new Date();
      if (seedMode) {
        const days = Math.min(3650, Math.max(0, Number(form.elements.daysAgo.value) || 0));
        const [hours, minutes] = String(form.elements.postTime.value || "12:00").split(":").map(Number);
        const backdate = new Date();
        backdate.setDate(backdate.getDate() - days);
        backdate.setHours(hours || 0, minutes || 0, 0, 0);
        createdAt = Timestamp.fromDate(backdate);
        localDate = backdate;
      }
      const username = seedMode ? (seedUsername || "mybias_user") : (user.email?.split("@")[0] || user.uid.slice(0, 12));
      const displayName = seedMode ? (seedName || username) : (currentDisplayName(user) || username);
      const avatarUrl = seedMode ? seedAvatar : safeUrl(currentAvatarUrl(user));
      const post = {
        userId: user.uid,
        username: username.slice(0, 50),
        displayName: displayName.slice(0, 60),
        avatarUrl: avatarUrl.slice(0, 2048),
        text,
        groupTag: selectedGroup,
        memberTag: (seedMode ? form.elements.seedMember.value : "").slice(0, 60),
        imageUrl: imageUrl.slice(0, 2048),
        videoUrl: videoUrl.slice(0, 2048),
        binderAttached: composeBinder,
        createdAt,
        likesCount: 0,
        commentsCount: 0,
        bookmarksCount: 0,
        lastCommentId: ""
      };
      if (videoUrl) {
        post.thumbnailUrl = thumbnailUrl;
        post.videoExpiresAt = videoExpiresAt;
      }
      if (options) post.poll = { options, durationHours: Number(editor.querySelector('[name="pollDuration"]').value), counts: { "0": 0, "1": 0, "2": 0, "3": 0 } };
      await setDoc(postRef, post);
      uploadedCount = 0;
      closeModal("compose");
      if (state.group === "ALL" || state.group === selectedGroup) {
        if (state.previewPosts.length) {
          state.previewPosts = [];
          postsEl.replaceChildren();
        }
        const localPost = { ...post, id: postRef.id, createdAt: localDate };
        state.posts.unshift(localPost);
        renderPosts([localPost]);
        postsEl.prepend(postsEl.lastElementChild);
        root.querySelector(".social-feed-scroll").scrollTop = 0;
        statusEl.textContent = "";
      }
      window.showToast?.("投稿しました", "success");
    } catch (error) {
      if (uploadedCount) console.error("R2 upload succeeded but posting failed; uploaded objects require cleanup.", { count: uploadedCount });
      throw error;
    }
  }

  function commentMarkup(comment) {
    const name = comment.displayName || "ユーザー";
    const handle = String(comment.username || comment.userId || "user").replace(/^@/, "");
    return `<article class="social-feed-comment">
      <button type="button" class="social-feed-comment-profile" data-action="comment-profile" data-user-id="${escapeHtml(comment.userId || "")}" data-name="${escapeHtml(name)}" data-handle="${escapeHtml(handle)}" data-avatar="${escapeHtml(safeUrl(comment.avatarUrl))}" aria-label="プロフィールを表示">${avatarMarkup(comment.avatarUrl, name, "social-feed-avatar social-feed-comment-avatar")}</button>
      <div class="social-feed-comment-body">
        <div class="social-feed-comment-heading"><button type="button" class="social-feed-comment-profile" data-action="comment-profile" data-user-id="${escapeHtml(comment.userId || "")}" data-name="${escapeHtml(name)}" data-handle="${escapeHtml(handle)}" data-avatar="${escapeHtml(safeUrl(comment.avatarUrl))}"><strong>${escapeHtml(name)}</strong> <span>@${escapeHtml(handle)} · ${escapeHtml(formatTime(dateOf(comment.createdAt)))}</span></button><button type="button" data-action="comment-menu" aria-label="返信のその他の操作">${icon("more", 20)}</button></div>
        <p>${renderText(comment.text || "")}</p>
        <button type="button" data-action="comment-like" class="social-feed-comment-like" aria-label="返信にいいね">${icon("heart", 18)}</button>
      </div>
    </article>`;
  }

  async function loadComments(post, overlay) {
    const list = overlay.querySelector('[data-role="comment-list"]');
    if (post.preview) {
      list.innerHTML = [
        { displayName: "MyBias fan", username: "mybias_fan", text: "素敵な投稿ですね！💕" },
        { displayName: "トレカ友だち", username: "card_friend", text: "私も大好きです！ #推し活" }
      ].map(commentMarkup).join("");
      return;
    }
    const submit = overlay.querySelector('.social-feed-comment-form button[type="submit"]');
    submit.disabled = true;
    try {
      const snapshot = await getDocs(query(collection(db, "socialPosts", post.id, "comments"), orderBy("createdAt", "asc"), limit(30)));
      if (!list.isConnected) return;
      list.innerHTML = snapshot.empty ? '<p class="social-feed-empty-comments">最初のコメントを投稿しましょう。</p>' : snapshot.docs.map((commentDoc) => commentMarkup(commentDoc.data())).join("");
    } catch (error) {
      console.error("Social feed comments load failed:", error);
      if (list.isConnected) list.textContent = "コメントを読み込めませんでした。";
    } finally {
      if (submit.isConnected) submit.disabled = false;
    }
  }

  function replyForm(user) {
    return `<form class="social-feed-comment-form">${avatarMarkup(currentAvatarUrl(user), currentDisplayName(user) || "♡", "social-feed-avatar social-feed-comment-avatar")}<input name="comment" maxlength="500" placeholder="返信をポスト" aria-label="返信をポスト"><button type="submit" aria-label="送信">送信</button></form>`;
  }

  function mediaSheetGeometry() {
    if (!sheetState) return;
    const { media, sheet } = sheetState;
    const width = media.offsetWidth;
    const height = media.offsetHeight;
    if (!width || !height) return;
    const viewportHeight = window.innerHeight;
    const availableHeight = viewportHeight * .36;
    const scale = Math.min(1, Math.max(1, window.innerWidth - 32) / width, Math.max(1, availableHeight - 32) / height);
    sheetState.scale = scale;
    sheetState.y = availableHeight / 2 - (media.offsetTop + height / 2);
    sheetState.height = sheet.offsetHeight;
  }

  function applyMediaSheetProgress(progress, duration) {
    if (!sheetState) return;
    const { media, sheet, scale, y, height } = sheetState;
    const transition = duration ? `${duration}s cubic-bezier(0.22, 1, 0.36, 1)` : "0s";
    media.style.transition = `transform ${transition}, border-radius ${transition}`;
    sheet.style.transition = `transform ${transition}`;
    detailOverlay.style.setProperty("--sheet-duration", transition);
    detailOverlay.style.setProperty("--sheet-ui-opacity", String(progress));
    const currentScale = scale + (1 - scale) * progress;
    media.style.transform = `translate3d(0, ${y * (1 - progress)}px, 0) scale(${currentScale})`;
    media.style.borderRadius = `${16 * (1 - progress) / currentScale}px`;
    sheet.style.transform = `translate3d(0, ${height * progress}px, 0)`;
  }

  function cleanupMediaComments() {
    if (!sheetState) return;
    const { media, overlay, scroller } = sheetState;
    clearTimeout(sheetState.timer);
    media.style.removeProperty("transition");
    media.style.removeProperty("transform");
    media.style.removeProperty("border-radius");
    media.style.removeProperty("will-change");
    scroller.style.removeProperty("overflow-y");
    detailOverlay.classList.remove("social-feed-sheet-active");
    detailOverlay.style.removeProperty("--sheet-ui-opacity");
    detailOverlay.style.removeProperty("--sheet-duration");
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
    overlay.replaceChildren();
    sheetState = null;
  }

  function animateMediaSheet(close, duration = .34) {
    if (!sheetState) return;
    clearTimeout(sheetState.timer);
    sheetState.animating = true;
    sheetState.drag = null;
    applyMediaSheetProgress(close ? 1 : 0, duration);
    sheetState.timer = setTimeout(() => {
      if (!sheetState) return;
      if (close) cleanupMediaComments();
      else sheetState.animating = false;
    }, duration * 1000 + 30);
  }

  function openMediaComments(post) {
    if (sheetState || detailClosing) return;
    const slide = detailOverlay.querySelectorAll(".social-feed-detail-slide")[activeDetailIndex];
    const media = slide?.querySelector(".social-feed-detail-image img, .social-feed-detail-image video");
    if (!media || !media.offsetWidth || !media.offsetHeight) {
      window.showToast?.("メディアの読み込みをお待ちください", "info");
      return;
    }
    const overlay = modal("media-comments");
    overlay.innerHTML = `<section class="social-feed-media-sheet" role="dialog" aria-modal="true" aria-label="コメント">
      <div class="social-feed-sheet-handle" aria-label="下にスワイプして閉じる"><span></span></div>
      <header><strong>コメント</strong><button type="button" data-action="close-media-comments" aria-label="閉じる">${icon("close")}</button></header>
      <div class="social-feed-comment-list" data-role="comment-list"><p>読み込み中...</p></div>
      ${replyForm(currentUser())}
    </section>`;
    const sheet = overlay.querySelector(".social-feed-media-sheet");
    const scroller = detailOverlay.querySelector(".social-feed-detail-scroller");
    sheetState = { overlay, sheet, media, scroller, post, scale: 1, y: 0, height: 0, drag: null, timer: null, animating: false };
    openModal("media-comments");
    mediaSheetGeometry();
    media.style.willChange = "transform, border-radius";
    scroller.style.overflowY = "hidden";
    detailOverlay.classList.add("social-feed-sheet-active");
    applyMediaSheetProgress(1, 0);
    void sheet.offsetWidth;
    animateMediaSheet(false);
    loadComments(post, overlay);
  }

  async function openComments(post) {
    if (threadClosing) return;
    state.commentsPost = post;
    const overlay = modal("comments");
    const user = currentUser();
    const photo = safeUrl(post.imageUrl);
    const video = safeUrl(post.videoUrl);
    const id = escapeHtml(post.id);
    overlay.innerHTML = `<div class="social-feed-dialog social-feed-comments-dialog" role="dialog" aria-modal="true" aria-labelledby="social-feed-comments-title">
      <header><button type="button" data-action="close-comments" aria-label="戻る">${icon("back")}</button><h2 id="social-feed-comments-title">ポスト</h2><button type="button" data-action="post-menu" data-post-id="${id}" aria-label="その他">${icon("more")}</button></header>
      <div class="social-feed-thread-scroll">
        <article class="social-feed-thread-post" data-post-id="${id}">
          <button type="button" class="social-feed-thread-author" data-action="profile" data-post-id="${id}">
            ${avatarMarkup(post.avatarUrl, post.displayName, "social-feed-avatar")}
            <span><strong>${escapeHtml(post.displayName || post.username || "ユーザー")}</strong><small>@${escapeHtml(String(post.username || "mybias").replace(/^@/, ""))}</small></span>
          </button>
          ${post.text ? `<p class="social-feed-thread-text">${renderText(post.text)}</p>` : ""}
          ${pollMarkup(post)}
          ${photo || video ? `<button type="button" class="social-feed-photo-button" data-action="detail" data-post-id="${id}" data-media-post-id="${id}" data-media-mode="preview" aria-label="投稿を全画面で表示">${mediaMarkup(post, "preview")}</button>` : ""}
          <time class="social-feed-thread-date">${escapeHtml(formatPostDate(dateOf(post.createdAt)))}</time>
          <div class="social-feed-thread-actions">
            <button type="button" data-action="focus-reply" aria-label="返信">${icon("comment")}<span data-count="comments">${Number(post.commentsCount) || 0}</span></button>
            <button type="button" data-action="like" data-post-id="${id}" aria-label="いいね">${icon("heart")}<span data-count="likes">${Number(post.likesCount) || 0}</span></button>
            <button type="button" data-action="bookmark" data-post-id="${id}" aria-label="ブックマーク">${icon("bookmark")}</button>
            <button type="button" data-action="share" data-post-id="${id}" aria-label="シェア">${icon("share")}</button>
          </div>
        </article>
        <div class="social-feed-comment-list" data-role="comment-list"><p>読み込み中...</p></div>
      </div>
      ${replyForm(user)}
    </div>`;
    root.classList.add("social-feed-thread-open");
    root.querySelector(".social-feed-thread-backdrop").hidden = false;
    openModal("comments");
    scheduleMediaExpiry(post);
    if (post.poll) { paintPoll(post); loadPoll(post); }
    if (!post.preview) {
      syncReactionButton(post.id, "likes", "like");
      syncReactionButton(post.id, "bookmarks", "bookmark");
    }
    await loadComments(post, overlay);
  }

  async function submitComment(form, post) {
    if (!post) return;
    const user = currentUser();
    if (!user) {
      window.openAuthChoiceModal?.();
      return;
    }
    if (post.preview) {
      window.showToast?.("プレビューのため、この操作は利用できません", "info");
      return;
    }
    const text = form.elements.comment.value.trim();
    if (!text) return;
    const commentRef = doc(collection(db, "socialPosts", post.id, "comments"));
    const postRef = doc(db, "socialPosts", post.id);
    await runTransaction(db, async (transaction) => {
      const postSnapshot = await transaction.get(postRef);
      if (!postSnapshot.exists()) throw new Error("投稿が見つかりません。");
      transaction.set(commentRef, {
        userId: user.uid,
        displayName: currentDisplayName(user),
        avatarUrl: safeUrl(currentAvatarUrl(user)),
        text: text.slice(0, 500),
        createdAt: serverTimestamp()
      });
      transaction.update(postRef, {
        commentsCount: Number(postSnapshot.data().commentsCount || 0) + 1,
        lastCommentId: commentRef.id
      });
    });
    updateCount(post.id, "comments", 1);
    if (!form.isConnected) return;
    form.elements.comment.value = "";
    const list = form.closest(".social-feed-modal").querySelector('[data-role="comment-list"]');
    list.querySelector(".social-feed-empty-comments")?.remove();
    list.insertAdjacentHTML("beforeend", commentMarkup({
      userId: user.uid,
      displayName: currentDisplayName(user),
      avatarUrl: currentAvatarUrl(user),
      text,
      createdAt: new Date()
    }));
    if (form.closest('[data-modal="media-comments"]') && state.commentsPost?.id === post.id && !modal("comments").hidden) {
      const threadList = modal("comments").querySelector('[data-role="comment-list"]');
      threadList.querySelector(".social-feed-empty-comments")?.remove();
      threadList.insertAdjacentHTML("beforeend", commentMarkup({
        userId: user.uid,
        displayName: currentDisplayName(user),
        avatarUrl: currentAvatarUrl(user),
        text,
        createdAt: new Date()
      }));
    }
  }

  async function sharePost(post) {
    const url = new URL(location.href);
    url.searchParams.set("feed", "dev");
    url.hash = `social-post-${post.id}`;
    try {
      if (navigator.share) await navigator.share({ title: "MyBias", text: post.text || "MyBiasの投稿", url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        window.showToast?.("投稿リンクをコピーしました", "success");
      }
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.error("Social feed share failed:", error);
        window.showToast?.("シェアできませんでした", "error");
      }
    }
  }

  function navigateProfile(post) {
    if (!post.userId) {
      window.showToast?.("プロフィールを表示できません", "info");
      return;
    }
    if (!detailOverlay.hidden) closeModal("detail");
    if (!modal("comments").hidden) closeModal("comments");
    openSocialProfile(post);
  }

  async function loadProfilePosts() {
    const profile = profileState;
    if (!profile || profile.loading || !profile.hasMore) return;
    const request = profileRequest;
    profile.loading = true;
    const status = modal("profile").querySelector('[data-role="profile-status"]');
    status.textContent = "読み込み中...";
    try {
      let docs;
      try {
        const constraints = [where("userId", "==", profile.uid), orderBy("createdAt", "desc")];
        if (profile.cursor) constraints.push(startAfter(profile.cursor));
        constraints.push(limit(PAGE_SIZE));
        docs = (await getDocs(query(collection(db, "socialPosts"), ...constraints))).docs;
        profile.cursor = docs[docs.length - 1] || null;
        profile.hasMore = docs.length === PAGE_SIZE;
      } catch (error) {
        if (error?.code !== "failed-precondition") throw error;
        console.warn("Profile index unavailable; sorting posts locally:", error);
        docs = (await getDocs(query(
          collection(db, "socialPosts"),
          where("userId", "==", profile.uid),
          limit(PAGE_SIZE)
        ))).docs;
        profile.hasMore = false;
      }
      if (request !== profileRequest) return;
      const next = docs.map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => !profile.posts.some((post) => post.id === item.id));
      profile.posts.push(...next);
      profile.posts.sort((a, b) => (dateOf(b.createdAt)?.getTime() || 0) - (dateOf(a.createdAt)?.getTime() || 0));
      renderProfilePosts();
    } catch (error) {
      console.error("Profile posts load failed:", error);
      if (request === profileRequest) status.textContent = "投稿を読み込めませんでした。もう一度お試しください。";
    } finally {
      profile.loading = false;
    }
  }

  function renderProfilePosts() {
    const profile = profileState;
    if (!profile) return;
    const overlay = modal("profile");
    const list = overlay.querySelector('[data-role="profile-posts"]');
    const grid = overlay.querySelector('[data-role="profile-media"]');
    list.replaceChildren();
    renderPosts(profile.posts, list);
    grid.innerHTML = profile.posts.filter((post) => safeUrl(post.imageUrl) || safeUrl(post.videoUrl)).map((post) =>
      `<button type="button" data-action="detail" data-post-id="${escapeHtml(post.id)}" data-media-post-id="${escapeHtml(post.id)}" data-media-mode="preview" aria-label="メディアを表示">${mediaMarkup(post, "preview")}</button>`).join("");
    overlay.querySelector('[data-role="profile-count"]').textContent = profile.total == null ? `${profile.posts.length}${profile.hasMore ? "件以上" : "件"}のポスト` : `${profile.total}件のポスト`;
    overlay.querySelector('[data-role="profile-status"]').textContent = profile.posts.length ? "" : "まだ投稿がありません。";
    overlay.querySelector('[data-action="profile-more"]').hidden = !profile.hasMore || overlay.querySelector('[data-tab="binder"]').getAttribute("aria-pressed") === "true";
  }

  function openSocialProfile(post) {
    const uid = post.userId;
    if (root.hidden) {
      profileReturnHidden = true;
      root.hidden = false;
      root.setAttribute("aria-hidden", "false");
    }
    profileRequest++;
    profileState = { uid, name: post.displayName, username: post.username, avatarUrl: post.avatarUrl, posts: [], cursor: null, hasMore: true, loading: false };
    const overlay = modal("profile");
    const name = post.displayName || post.username || "ユーザー";
    overlay.innerHTML = `<div class="social-feed-profile-dialog" role="dialog" aria-modal="true" aria-label="プロフィール">
      <header><button type="button" data-action="close-profile" aria-label="戻る">${icon("back")}</button><div><strong>${escapeHtml(name)}</strong><small data-role="profile-count">読み込み中...</small></div></header>
      <div class="social-feed-profile-scroll">
        <div class="social-feed-profile-info">${avatarMarkup(post.avatarUrl, name, "social-feed-avatar")}<strong>${escapeHtml(name)}</strong><span>@${escapeHtml(String(post.username || uid).replace(/^@/, ""))}</span><p data-role="profile-bio"></p><span data-role="profile-providers"></span></div>
        <nav class="social-feed-profile-tabs" aria-label="プロフィール"><button type="button" data-action="profile-tab" data-tab="posts" aria-pressed="true">ポスト</button><button type="button" data-action="profile-tab" data-tab="media" aria-pressed="false">メディア</button><button type="button" data-action="profile-tab" data-tab="binder" aria-pressed="false">バインダー</button></nav>
        <div data-role="profile-posts" class="social-feed-posts"></div><div data-role="profile-media" class="social-feed-profile-grid" hidden></div>
        <div data-role="profile-binder" class="social-feed-profile-binder" hidden><p data-role="binder-status">読み込み中...</p><div class="social-feed-profile-grid" data-role="binder-cards"></div><button type="button" data-action="profile-binder">公開バインダーを見る</button></div>
        <p data-role="profile-status"></p><button type="button" data-action="profile-more" hidden>さらに読み込む</button>
      </div></div>`;
    root.classList.add("social-feed-profile-open");
    openModal("profile");
    loadProfilePosts();
    loadProfileBinder(uid, profileRequest);
    loadProfileMetadata(uid, profileRequest);
  }

  async function loadProfileMetadata(uid, request) {
    const overlay = modal("profile");
    if (uid === currentUser()?.uid) {
      const providers = (currentUser().providerData || []).map((provider) => ({ "google.com": "Google", "twitter.com": "X" })[provider.providerId]).filter(Boolean);
      overlay.querySelector('[data-role="profile-providers"]').textContent = providers.length ? `${providers.join(" / ")} 連携済み` : "";
    }
    if (getPublicProfileStats) {
      try {
        const result = await getPublicProfileStats({ uid });
        if (request === profileRequest) overlay.querySelector('[data-role="profile-bio"]').textContent = result.data?.bio || "";
      } catch (error) {
        console.warn("Public profile information unavailable:", error);
        if (request === profileRequest) overlay.querySelector('[data-role="profile-bio"]').textContent = "自己紹介を取得できませんでした。";
      }
    }
    try {
      const count = await getCountFromServer(query(collection(db, "socialPosts"), where("userId", "==", uid)));
      if (request !== profileRequest) return;
      profileState.total = count.data().count;
      overlay.querySelector('[data-role="profile-count"]').textContent = `${profileState.total}件のポスト`;
    } catch (error) {
      console.warn("Profile post count unavailable:", error);
    }
  }

  async function loadProfileBinder(uid, request) {
    const overlay = modal("profile");
    const status = overlay.querySelector('[data-role="binder-status"]');
    try {
      const publicDoc = await getDoc(doc(db, "publicCollections", uid));
      if (request !== profileRequest) return;
      if (!publicDoc.exists() || publicDoc.data()?.public !== true) {
        status.textContent = "バインダーは非公開です。";
        overlay.querySelector('[data-action="profile-binder"]').hidden = true;
        return;
      }
      const cards = await getDocs(query(collection(db, "users", uid, "myCards"), where("status", "in", ["owned", "trade"]), limit(20)));
      if (request !== profileRequest) return;
      const entries = cards.docs.map((item) => item.data());
      overlay.querySelector('[data-role="binder-cards"]').innerHTML = entries.map((card) => {
        const raw = card.imageUrl || card.photoUrl || card.image || card.customCard?.imageUrl || "";
        const image = window.coercePhotocardUrl?.(raw) || raw;
        const url = /^data:image\/(?:jpeg|png|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(image) ? image : safeUrl(image);
        return url ? `<img src="${escapeHtml(url)}" alt="トレカ" loading="lazy">` : '<span>トレカ</span>';
      }).join("");
      status.textContent = entries.length ? "" : "公開カードはありません。";
    } catch (error) {
      console.error("Public binder load failed:", error);
      if (request === profileRequest) status.textContent = "バインダーを読み込めませんでした。";
    }
  }

  if (enabled) {
    const myPage = document.getElementById("mypage-section");
    if (myPage) {
      let openedForVisit = false;
      function updateMyPageProfile() {
        if (myPage.classList.contains("hidden")) {
          openedForVisit = false;
          if (profileReturnHidden && !modal("profile").hidden) closeModal("profile");
          return;
        }
        const user = currentUser();
        if (!user || openedForVisit) return;
        openedForVisit = true;
        openSocialProfile({
          userId: user.uid,
          displayName: currentDisplayName(user),
          username: user.email?.split("@")[0] || user.uid.slice(0, 12),
          avatarUrl: currentAvatarUrl(user)
        });
      }
      new MutationObserver(updateMyPageProfile).observe(myPage, { attributes: true, attributeFilter: ["class"] });
      onAuthStateChanged(auth, updateMyPageProfile);
    }
  }

  async function navigateBinder(post) {
    try {
      const publicCollection = await getDoc(doc(db, "publicCollections", post.userId));
      if (!publicCollection.exists() || publicCollection.data()?.public !== true) {
        window.showToast?.("このユーザーのバインダーは非公開です", "info");
        return;
      }
      if (typeof window.openUserProfile === "function") window.openUserProfile(post.userId, post.displayName || post.username || "ユーザー", post.avatarUrl || "");
      else window.showToast?.("バインダーを開けませんでした", "error");
    } catch (error) {
      console.error("Public binder check failed:", error);
      window.showToast?.("バインダーを開けませんでした", "error");
    }
  }

  function onClick(event) {
    if (sheetState && detailOverlay.contains(event.target) && event.target.closest(".social-feed-detail-image")) {
      event.stopPropagation();
      animateMediaSheet(true);
      return;
    }
    const groupChoice = event.target.closest("[data-compose-group]");
    if (groupChoice) {
      const form = groupChoice.closest("form");
      composeGroup = groupChoice.dataset.composeGroup;
      form.querySelectorAll("[data-compose-group]").forEach((item) => item.setAttribute("aria-pressed", String(item === groupChoice)));
      updateSeedMembers(form);
      return;
    }
    const groupButton = event.target.closest("[data-group]");
    if (groupButton && root.contains(groupButton)) {
      setGroup(groupButton.dataset.group);
      return;
    }
    const button = event.target.closest("[data-action]");
    if (!button || !root.contains(button)) {
      if (!detailOverlay.hidden && detailOverlay.contains(event.target) && !event.target.closest("button, a, input, video")) {
        detailOverlay.classList.toggle("social-feed-detail-ui-hidden");
      } else {
        const card = event.target.closest(".social-feed-post");
        const post = card && (postsEl.contains(card) || modal("profile").contains(card)) ? findPost(card.dataset.postId) : null;
        if (post) openComments(post);
      }
      return;
    }
    event.stopPropagation();
    const action = button.dataset.action;
    const post = button.dataset.postId ? findPost(button.dataset.postId) : null;
    if (post?.preview && action !== "detail" && action !== "comments") {
      window.showToast?.("プレビューのため、この操作は利用できません", "info");
      return;
    }
    if (action === "compose") renderCompose();
    else if (action === "choose-media" || action === "choose-camera") {
      const input = button.closest("form").elements[action === "choose-media" ? "image" : "camera"];
      input.value = "";
      input.click();
    }
    else if (action === "remove-media") setComposeFile(button.closest("form"), null);
    else if (action === "attach-binder" || action === "remove-binder") {
      const form = button.closest("form");
      composeBinder = action === "attach-binder";
      updateCompose(form);
    }
    else if (action === "add-poll") {
      const form = button.closest("form");
      const editor = form.querySelector('[data-role="poll-editor"]');
      if (editor.hidden) {
        editor.hidden = false;
        editor.innerHTML = `<div data-role="poll-options"></div><button type="button" data-action="add-poll-option">＋ 選択肢を追加</button>
          <label>投票期間<select name="pollDuration"><option value="24">1日</option><option value="12">12時間</option><option value="72">3日</option><option value="168">7日</option></select></label>
          <button type="button" data-action="remove-poll">投票を削除</button>`;
        addPollOption(editor);
        addPollOption(editor);
      }
      updateCompose(form);
    }
    else if (action === "add-poll-option") addPollOption(button.closest('[data-role="poll-editor"]'));
    else if (action === "remove-poll") {
      const form = button.closest("form");
      const editor = button.closest('[data-role="poll-editor"]');
      editor.hidden = true;
      editor.replaceChildren();
      updateCompose(form);
    }
    else if (action === "vote" && post) {
      votePoll(post, Number(button.dataset.option)).catch((error) => {
        console.error("Poll vote failed:", error);
        window.showToast?.(error.message || "投票できませんでした", "error");
      });
    }
    else if (action === "retry-poll" && post) {
      state.pollVotes.delete(`${currentUser()?.uid || ""}:${post.id}`);
      paintPoll(post);
      loadPoll(post);
    }
    else if (action === "insert-hashtag") {
      const form = button.closest("form");
      const field = form.elements.text;
      const start = field.selectionStart;
      const end = field.selectionEnd;
      if (field.value.length - (end - start) < 280) field.setRangeText("#", start, end, "end");
      field.focus();
      updateCompose(form);
    }
    else if (action === "start-space") window.showToast?.("LIVE Spaceはまだ利用できません", "info");
    else if (action === "close-compose") closeCompose();
    else if (action === "close-detail") animateDetailClose();
    else if (action === "close-comments") closeModal("comments");
    else if (action === "close-media-comments") animateMediaSheet(true);
    else if (action === "close-profile") closeModal("profile");
    else if (action === "profile-more") loadProfilePosts();
    else if (action === "profile-tab") {
      const overlay = modal("profile");
      overlay.querySelectorAll('[data-action="profile-tab"]').forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      ["posts", "media", "binder"].forEach((tab) => { overlay.querySelector(`[data-role="profile-${tab}"]`).hidden = tab !== button.dataset.tab; });
      overlay.querySelector('[data-action="profile-more"]').hidden = button.dataset.tab === "binder" || !profileState?.hasMore;
      overlay.querySelector('[data-role="profile-status"]').hidden = button.dataset.tab === "binder";
    }
    else if (action === "profile-binder" && profileState) {
      navigateBinder({ userId: profileState.uid, displayName: profileState.name, username: profileState.username, avatarUrl: profileState.avatarUrl });
    }
    else if (action === "comment-profile") navigateProfile({ userId: button.dataset.userId, displayName: button.dataset.name, username: button.dataset.handle, avatarUrl: button.dataset.avatar });
    else if (action === "focus-reply") modal("comments").querySelector('input[name="comment"]')?.focus();
    else if (action === "comment-menu" || action === "comment-like") window.showToast?.("この操作はまだ利用できません", "info");
    else if (action === "more") loadPage().catch((error) => {
      console.error("Social feed pagination failed:", error);
      if (!state.previewPosts.length) statusEl.textContent = "追加の投稿を読み込めませんでした。";
    });
    else if (action === "notifications") window.openNotificationsModal?.();
    else if (action === "messages") window.openTradesModal?.("active");
    else if (action === "detail" && post) openDetail(post, Boolean(button.closest(".social-feed-comments"))).catch((error) => console.error("Post detail open failed:", error));
    else if (action === "like" && post) toggleReaction(post.id, "like").catch((error) => {
      console.error("Social feed like failed:", error);
      window.showToast?.("いいねを更新できませんでした", "error");
    });
    else if (action === "bookmark" && post) toggleReaction(post.id, "bookmark").catch((error) => {
      console.error("Social feed bookmark failed:", error);
      window.showToast?.("保存状態を更新できませんでした", "error");
    });
    else if (action === "comments" && post) {
      if (button.closest(".social-feed-detail")) openMediaComments(post);
      else openComments(post);
    }
    else if (action === "share" && post) sharePost(post);
    else if (action === "profile" && post) navigateProfile(post);
    else if (action === "binder" && post) navigateBinder(post);
    else if (action === "post-menu" && post) {
      if (isAdmin?.() || post.userId === currentUser()?.uid) {
        if (window.confirm("この投稿を削除しますか？")) {
          deleteDoc(doc(db, "socialPosts", post.id)).then(() => {
            state.posts = state.posts.filter((item) => item.id !== post.id);
            root.querySelectorAll(`.social-feed-post[data-post-id="${CSS.escape(post.id)}"]`).forEach((item) => item.remove());
            if (profileState) {
              profileState.posts = profileState.posts.filter((item) => item.id !== post.id);
              if (post.userId === profileState.uid && profileState.total != null) profileState.total = Math.max(0, profileState.total - 1);
              renderProfilePosts();
            }
            if (state.detailPost?.id === post.id) closeModal("detail");
            if (state.commentsPost?.id === post.id) closeModal("comments");
            root.dispatchEvent(new Event("social-feed-post-deleted"));
          }).catch((error) => {
            console.error("Social feed post delete failed:", error);
            window.showToast?.("投稿を削除できませんでした", "error");
          });
        }
      } else {
        window.showToast?.("この投稿を報告する場合は My Page からお問い合わせください", "info");
      }
    }     else if (action === "save-preset") {
      const form = button.closest("form");
      const preset = {
        username: form.elements.seedUsername.value.trim().replace(/^@/, "").slice(0, 50),
        displayName: form.elements.seedDisplayName.value.trim().slice(0, 60),
        avatarUrl: safeUrl(form.elements.seedAvatar.value)
      };
      if (!preset.username || !preset.displayName) {
        window.showToast?.("@ID と表示名を入力してください", "error");
        return;
      }
      const presets = loadPresets().filter((item) => item.username !== preset.username);
      presets.unshift(preset);
      localStorage.setItem(PRESET_KEY, JSON.stringify(presets.slice(0, 20)));
      const presetSelect = form.elements.preset;
      presetSelect.innerHTML = `<option value="">選択...</option>${presets.slice(0, 20).map((item, index) => `<option value="${index}">${escapeHtml(item.displayName || item.username)}</option>`).join("")}`;
      presetSelect.value = "0";
      window.showToast?.("投稿者を保存しました", "success");
    }
  }

  root.addEventListener("click", onClick);
  const mediaComments = modal("media-comments");
  mediaComments.addEventListener("touchstart", (event) => {
    if (!sheetState || sheetState.animating || event.touches.length !== 1 || !event.target.closest(".social-feed-sheet-handle")) return;
    const touch = event.touches[0];
    sheetState.drag = { id: touch.identifier, startY: touch.clientY, lastY: touch.clientY, lastTime: event.timeStamp, velocity: 0, progress: 0 };
  }, { passive: true });
  mediaComments.addEventListener("touchmove", (event) => {
    const drag = sheetState?.drag;
    if (!drag || event.touches.length !== 1) return;
    const touch = Array.from(event.touches).find((item) => item.identifier === drag.id);
    if (!touch) return;
    if (event.cancelable) event.preventDefault();
    const elapsed = event.timeStamp - drag.lastTime;
    if (elapsed > 0) drag.velocity = (touch.clientY - drag.lastY) / elapsed;
    drag.lastY = touch.clientY;
    drag.lastTime = event.timeStamp;
    drag.progress = Math.max(0, Math.min(1, (touch.clientY - drag.startY) / sheetState.height));
    applyMediaSheetProgress(drag.progress, 0);
  }, { passive: false });
  mediaComments.addEventListener("touchend", (event) => {
    const drag = sheetState?.drag;
    if (!drag || !Array.from(event.changedTouches).some((touch) => touch.identifier === drag.id)) return;
    const flick = event.timeStamp - drag.lastTime < 100 && drag.velocity > .5 && drag.progress > 0;
    animateMediaSheet(drag.progress > .25 || flick, .28);
  });
  mediaComments.addEventListener("touchcancel", () => {
    if (sheetState?.drag) animateMediaSheet(false, .28);
  });
  window.addEventListener("resize", () => {
    if (!sheetState) return;
    mediaSheetGeometry();
    applyMediaSheetProgress(sheetState.drag?.progress || 0, 0);
  });
  root.addEventListener("keydown", (event) => {
    if ((event.key !== "Enter" && event.key !== " ") || !event.target.matches(".social-feed-post")) return;
    const post = findPost(event.target.dataset.postId);
    if (!post) return;
    event.preventDefault();
    openComments(post);
  });
  const threadOverlay = modal("comments");
  const profileOverlay = modal("profile");
  profileOverlay.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || !detailOverlay.hidden || !modal("comments").hidden) return;
    const touch = event.touches[0];
    if (touch.clientX > window.innerWidth * .35) return;
    profileTouch = { id: touch.identifier, x: touch.clientX, y: touch.clientY, dx: 0, direction: null };
  }, { passive: true });
  profileOverlay.addEventListener("touchmove", (event) => {
    if (!profileTouch || event.touches.length !== 1) return;
    const touch = Array.from(event.touches).find((item) => item.identifier === profileTouch.id);
    if (!touch) return;
    const dx = touch.clientX - profileTouch.x;
    const dy = touch.clientY - profileTouch.y;
    if (!profileTouch.direction && Math.hypot(dx, dy) >= 10) profileTouch.direction = dx > 0 && Math.abs(dx) > Math.abs(dy) ? "back" : "scroll";
    if (profileTouch.direction !== "back") return;
    if (event.cancelable) event.preventDefault();
    profileTouch.dx = Math.max(0, dx);
    profileOverlay.style.transition = "none";
    profileOverlay.style.transform = `translate3d(${profileTouch.dx}px, 0, 0)`;
  }, { passive: false });
  profileOverlay.addEventListener("touchend", () => {
    if (!profileTouch) return;
    const shouldClose = profileTouch.direction === "back" && profileTouch.dx >= window.innerWidth * .28;
    profileOverlay.style.transition = "transform .28s cubic-bezier(0.32, 0.72, 0, 1)";
    if (shouldClose) {
      profileOverlay.style.transform = "translate3d(100%, 0, 0)";
      window.setTimeout(() => {
        closeModal("profile");
        profileOverlay.style.removeProperty("transform");
        profileOverlay.style.removeProperty("transition");
      }, 280);
    } else {
      profileOverlay.style.transform = "translate3d(0, 0, 0)";
      window.setTimeout(() => {
        profileOverlay.style.removeProperty("transform");
        profileOverlay.style.removeProperty("transition");
      }, 300);
    }
    profileTouch = null;
  });
  profileOverlay.addEventListener("touchcancel", () => { profileTouch = null; profileOverlay.style.removeProperty("transform"); });
  threadOverlay.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || threadClosing || !detailOverlay.hidden) return;
    const touch = event.touches[0];
    if (touch.clientX > window.innerWidth * .35) return;
    threadTouch = { id: touch.identifier, x: touch.clientX, y: touch.clientY, direction: null, dx: 0, lastX: touch.clientX, lastTime: event.timeStamp, velocity: 0 };
    if (touch.clientX < 35 && !event.target.closest("button, a, input, textarea, select, video") && event.cancelable) event.preventDefault();
  }, { passive: false });
  threadOverlay.addEventListener("touchmove", (event) => {
    if (!threadTouch || threadClosing || event.touches.length !== 1) return;
    const touch = Array.from(event.touches).find((item) => item.identifier === threadTouch.id);
    if (!touch) return;
    const dx = touch.clientX - threadTouch.x;
    const dy = touch.clientY - threadTouch.y;
    if (!threadTouch.direction && Math.hypot(dx, dy) >= 10) {
      threadTouch.direction = dx > 0 && Math.abs(dx) > Math.abs(dy) ? "back" : "scroll";
      if (threadTouch.direction === "back") {
        threadOverlay.classList.remove("social-feed-thread-settling");
        threadOverlay.classList.add("social-feed-thread-dragging");
        root.querySelector(".social-feed-thread-backdrop").classList.remove("social-feed-thread-settling");
      }
    }
    if (threadTouch.direction !== "back") return;
    if (event.cancelable) event.preventDefault();
    const elapsed = event.timeStamp - threadTouch.lastTime;
    if (elapsed > 0) threadTouch.velocity = (touch.clientX - threadTouch.lastX) / elapsed;
    threadTouch.lastX = touch.clientX;
    threadTouch.lastTime = event.timeStamp;
    threadTouch.dx = Math.max(0, dx);
    threadOverlay.style.transition = "none";
    threadOverlay.style.transform = `translate3d(${threadTouch.dx}px, 0, 0)`;
    root.querySelector(".social-feed-thread-backdrop").style.opacity = String(Math.max(0, 1 - threadTouch.dx / window.innerWidth));
  }, { passive: false });
  function finishThreadSwipe(event, cancelled = false) {
    if (!threadTouch) return;
    if (!cancelled && !Array.from(event.changedTouches).some((touch) => touch.identifier === threadTouch.id)) return;
    const gesture = threadTouch;
    threadTouch = null;
    if (gesture.direction !== "back") return;
    threadOverlay.classList.remove("social-feed-thread-dragging");
    threadOverlay.classList.add("social-feed-thread-settling");
    const backdrop = root.querySelector(".social-feed-thread-backdrop");
    backdrop.classList.add("social-feed-thread-settling");
    const flick = event.timeStamp - gesture.lastTime < 100 && gesture.dx >= 20 && gesture.velocity > .5;
    if (!cancelled && (gesture.dx >= window.innerWidth * .3 || flick)) {
      threadClosing = true;
      threadCloseListener = (transition) => {
        if (transition.target === threadOverlay && transition.propertyName === "transform") closeModal("comments");
      };
      threadOverlay.addEventListener("transitionend", threadCloseListener);
      threadOverlay.style.transform = "translate3d(100%, 0, 0)";
      backdrop.style.opacity = "0";
      threadCloseTimer = setTimeout(() => closeModal("comments"), 350);
    } else {
      threadOverlay.style.transform = "translate3d(0, 0, 0)";
      backdrop.style.opacity = "1";
    }
  }
  threadOverlay.addEventListener("touchend", (event) => finishThreadSwipe(event));
  threadOverlay.addEventListener("touchcancel", (event) => finishThreadSwipe(event, true));
  detailOverlay.addEventListener("touchstart", (event) => {
    if (sheetState) {
      if (event.touches.length === 1 && event.target.closest(".social-feed-detail-image")) {
        sheetState.mediaTap = { id: event.touches[0].identifier, x: event.touches[0].clientX, y: event.touches[0].clientY };
      }
      return;
    }
    if (event.touches.length !== 1 || detailClosing || (!modal("comments").hidden && !detailFromThread)) return;
    const image = event.target.closest(".social-feed-detail-image");
    if (!image) return;
    const media = image.querySelector("img, video");
    if (!media) return;
    const touch = event.touches[0];
    if (media.tagName === "VIDEO") {
      const bounds = media.getBoundingClientRect();
      if (touch.clientY >= bounds.bottom - 60 && touch.clientY <= bounds.bottom) return;
    }
    const scroller = detailOverlay.querySelector(".social-feed-detail-scroller");
    detailTouch = {
      id: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      startedAt: event.timeStamp,
      direction: null,
      distance: 0,
      media,
      scroller,
      scrollTop: scroller.scrollTop
    };
  }, { passive: false });
  detailOverlay.addEventListener("touchmove", (event) => {
    if (!detailTouch || event.touches.length !== 1 || detailClosing) return;
    const touch = Array.from(event.touches).find((item) => item.identifier === detailTouch.id);
    if (!touch) return;
    const dx = touch.clientX - detailTouch.x;
    const dy = touch.clientY - detailTouch.y;
    const distance = Math.hypot(dx, dy);
    if (!detailTouch.direction && distance >= 10) {
      const verticalFlick = Math.abs(dy) > Math.abs(dx) * 2.5
        && event.timeStamp - detailTouch.startedAt < 180;
      detailTouch.direction = verticalFlick ? "scroll" : "drag";
      if (detailTouch.direction === "drag") {
        detailTouch.media.style.transition = "none";
        detailOverlay.classList.add("social-feed-detail-dragging");
      } else {
        detailTouch.scroller.classList.add("social-feed-detail-scrolling");
      }
    }
    if (!detailTouch.direction) return;
    if (event.cancelable) event.preventDefault();
    detailTouch.distance = distance;
    if (detailTouch.direction === "scroll") {
      detailTouch.scroller.scrollTop = detailTouch.scrollTop - dy;
      return;
    }
    const scale = Math.max(0.45, 1 - distance / 500);
    detailTouch.media.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
    detailOverlay.style.setProperty("--detail-background-opacity", String(Math.max(0, 1 - distance / 300)));
  }, { passive: false });
  detailOverlay.addEventListener("touchend", (event) => {
    if (sheetState?.mediaTap) {
      const tap = sheetState.mediaTap;
      sheetState.mediaTap = null;
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === tap.id);
      if (touch && Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) < 10) {
        if (event.cancelable) event.preventDefault();
        animateMediaSheet(true);
      }
      return;
    }
    if (!detailTouch || !state.detailPost || (!modal("comments").hidden && !detailFromThread)) return;
    const touch = Array.from(event.changedTouches).find((item) => item.identifier === detailTouch.id);
    if (!touch) return;
    const gesture = detailTouch;
    detailTouch = null;
    const dy = touch.clientY - gesture.y;
    if (gesture.direction === "drag") {
      if (event.cancelable) event.preventDefault();
      if (gesture.distance > 80) {
        animateDetailClose();
      } else {
        detailOverlay.classList.remove("social-feed-detail-dragging");
        detailOverlay.classList.add("social-feed-detail-settling");
        gesture.media.style.transition = "transform .25s cubic-bezier(.2, .9, .3, 1)";
        gesture.media.style.transform = "translate3d(0, 0, 0) scale(1)";
        detailOverlay.style.setProperty("--detail-background-opacity", "1");
      }
      return;
    }
    if (gesture.direction === "scroll") {
      if (event.cancelable) event.preventDefault();
      gesture.scroller.classList.remove("social-feed-detail-scrolling");
      const height = gesture.scroller.clientHeight;
      const start = Math.round(gesture.scrollTop / height);
      const next = Math.abs(dy) >= 40 ? start + (dy < 0 ? 1 : -1) : start;
      gesture.scroller.scrollTo({ top: Math.max(0, Math.min(detailMediaPosts.length - 1, next)) * height, behavior: "smooth" });
      return;
    }
    if (event.cancelable) event.preventDefault();
    detailOverlay.classList.toggle("social-feed-detail-ui-hidden");
  }, { passive: false });
  detailOverlay.addEventListener("touchcancel", () => {
    if (detailTouch?.direction === "drag") {
      detailOverlay.classList.remove("social-feed-detail-dragging");
      detailOverlay.classList.add("social-feed-detail-settling");
      detailTouch.media.style.transition = "transform .25s cubic-bezier(.2, .9, .3, 1)";
      detailTouch.media.style.transform = "translate3d(0, 0, 0) scale(1)";
      detailOverlay.style.setProperty("--detail-background-opacity", "1");
    }
    detailTouch?.scroller.classList.remove("social-feed-detail-scrolling");
    detailTouch = null;
  });
  root.addEventListener("change", (event) => {
    const form = event.target.closest("#social-feed-compose-form");
    if (!form) return;
    if (event.target.name === "image" || event.target.name === "camera") {
      if (event.target.files?.[0]) setComposeFile(form, event.target.files[0]);
    } else if (event.target.name === "seedMode") {
      form.querySelector(".social-feed-seed-fields").hidden = !event.target.checked;
    } else if (event.target.name === "preset") {
      const preset = event.target.value === "" ? null : loadPresets()[Number(event.target.value)];
      if (preset) {
        form.elements.seedUsername.value = preset.username || "";
        form.elements.seedDisplayName.value = preset.displayName || "";
        form.elements.seedAvatar.value = preset.avatarUrl || "";
      }
    }
  });
  root.addEventListener("input", (event) => {
    const form = event.target.closest("#social-feed-compose-form");
    if (form && event.target.name === "text") updateCompose(form);
  });
  root.addEventListener("submit", (event) => {
    if (event.target.id === "social-feed-compose-form") {
      event.preventDefault();
      const form = event.target;
      const publish = root.querySelector(".social-feed-publish");
      const error = form.querySelector('[data-role="form-error"]');
      if (composeSubmitting || publish.disabled) return;
      composeSubmitting = true;
      form.classList.add("is-submitting");
      form.setAttribute("aria-busy", "true");
      form.elements.text.readOnly = true;
      updateCompose(form);
      error.textContent = "";
      submitPost(form).catch((reason) => {
        console.error("Social feed post failed:", reason);
        error.textContent = reason?.message || "投稿に失敗しました。もう一度お試しください。";
      }).finally(() => {
        composeSubmitting = false;
        form.classList.remove("is-submitting");
        form.removeAttribute("aria-busy");
        form.elements.text.readOnly = false;
        if (form.isConnected && !modal("compose").hidden) updateCompose(form);
      });
    } else if (event.target.matches(".social-feed-comment-form")) {
      event.preventDefault();
      const form = event.target;
      const submit = form.querySelector('button[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      const post = form.closest('[data-modal="media-comments"]') ? sheetState?.post : state.commentsPost;
      submitComment(form, post).catch((error) => {
        console.error("Social feed comment failed:", error);
        window.showToast?.("コメントを送信できませんでした", "error");
      }).finally(() => { submit.disabled = false; });
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || root.hidden) return;
    if (sheetState) {
      animateMediaSheet(true);
      return;
    }
    if (!modal("compose").hidden) { closeCompose(); return; }
    if (!detailOverlay.hidden) { closeModal("detail"); return; }
    if (!modal("comments").hidden) { closeModal("comments"); return; }
    closeModal("profile");
  });

  if (enabled && window.currentPageTab === "home") show();
  const publicApi = { enabled, show, hide };
  window.socialFeed = publicApi;
  return publicApi;
}
