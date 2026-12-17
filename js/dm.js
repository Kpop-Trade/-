import {
  collection, doc, getDocs, setDoc, runTransaction, writeBatch,
  query, where, orderBy, limit, onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

let db;
let auth;

let currentUser = null;
let unsubThreads = null;
let unsubMessages = null;
let unsubThread = null;
let activeThreadId = null;
let activePartner = null;
let searchVersion = 0;
let sending = false;

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getThreadId(uid1, uid2) {
  return [uid1, uid2].sort().join("_");
}

function reportError(message, error) {
  console.error(message, error);
  const box = document.getElementById("x-dm-error");
  if (box) box.textContent = message;
  else window.alert(message);
}

function safePhoto(value) {
  try {
    if (!value) return "";
    const url = new URL(value, location.href);
    return url.protocol === "https:" || url.origin === location.origin ? url.href : "";
  } catch {
    return "";
  }
}

function formatTime(ts) {
  if (!ts) return "";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  }
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function ensureModal() {
  if (document.getElementById("x-dm-overlay")) return;
  const el = document.createElement("div");
  el.id = "x-dm-overlay";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "ダイレクトメッセージ");
  el.style.cssText = `
    position:fixed;inset:0;z-index:100100;background:#0B0B0D;color:#fff;
    display:none;flex-direction:column;font-family:inherit;
    padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);
  `;
  el.innerHTML = `
    <div id="x-dm-header" style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid rgba(255,255,255,0.1);background:rgba(11,11,13,0.9);backdrop-filter:blur(16px);">
      <div style="display:flex;align-items:center;gap:10px;">
        <button id="x-dm-back" style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;padding:4px 8px;">←</button>
        <div id="x-dm-title" style="font-weight:700;font-size:17px;">メッセージ</div>
      </div>
      <div id="x-dm-error" role="alert" style="color:#ff9eba;padding:0 16px;"></div>
      <button id="x-dm-new-btn" style="background:#ec4899;border:none;color:#fff;border-radius:999px;padding:6px 14px;font-size:13px;font-weight:700;cursor:pointer;">＋ 新規DM</button>
    </div>

    <!-- スレッド一覧ビュー -->
    <div id="x-dm-list-view" style="flex:1;overflow-y:auto;padding:8px 0;">
      <div id="x-dm-threads" style="display:flex;flex-direction:column;"></div>
    </div>

    <!-- 新規DMユーザー検索ビュー -->
    <div id="x-dm-search-view" style="display:none;flex:1;flex-direction:column;overflow-y:auto;padding:14px 16px;">
      <input id="x-dm-user-input" type="text" placeholder="表示名の先頭で検索" maxlength="40" style="width:100%;padding:12px 14px;border-radius:12px;border:1px solid rgba(255,255,255,0.15);background:#16161A;color:#fff;font-size:15px;margin-bottom:12px;outline:none;" />
      <div id="x-dm-user-results" style="display:flex;flex-direction:column;gap:8px;"></div>
    </div>

    <!-- 1対1チャットビュー -->
    <div id="x-dm-chat-view" style="display:none;flex:1;flex-direction:column;overflow:hidden;">
      <div id="x-dm-messages" style="flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px;"></div>
      <form id="x-dm-form" style="display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid rgba(255,255,255,0.1);background:#111115;">
        <input id="x-dm-input" type="text" maxlength="2000" aria-label="メッセージ" placeholder="新しいメッセージを作成" autocomplete="off" style="flex:1;padding:11px 15px;border-radius:999px;border:1px solid rgba(255,255,255,0.16);background:#1C1C22;color:#fff;font-size:15px;outline:none;" />
        <button type="submit" style="background:#ec4899;border:none;color:#fff;border-radius:999px;padding:10px 18px;font-weight:700;font-size:14px;cursor:pointer;">送信</button>
      </form>
    </div>
  `;
  document.body.appendChild(el);

  document.getElementById("x-dm-back").onclick = () => {
    if (document.getElementById("x-dm-chat-view").style.display === "flex" ||
        document.getElementById("x-dm-search-view").style.display === "flex") {
      showListView();
    } else {
      closeDmModal();
    }
  };

  document.getElementById("x-dm-new-btn").onclick = () => showSearchView();

  let searchTimer = null;
  document.getElementById("x-dm-user-input").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => searchUsers(e.target.value.trim()), 250);
  });

  document.getElementById("x-dm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("x-dm-input");
    const text = input.value.trim();
    if (!text || !currentUser || !activePartner || sending) return;
    if (text.length > 2000) {
      reportError("メッセージは2000文字以内で入力してください。");
      return;
    }
    sending = true;
    const button = e.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await sendDirectMessage(activePartner, text);
      if (input.value.trim() === text) input.value = "";
      document.getElementById("x-dm-error").textContent = "";
    } catch (error) {
      reportError("送信できませんでした。もう一度お試しください。", error);
    } finally {
      sending = false;
      button.disabled = false;
    }
  });
}

function showListView() {
  if (unsubMessages) { unsubMessages(); unsubMessages = null; }
  if (unsubThread) { unsubThread(); unsubThread = null; }
  activeThreadId = null;
  activePartner = null;
  document.getElementById("x-dm-title").textContent = "メッセージ";
  document.getElementById("x-dm-new-btn").style.display = "inline-block";
  document.getElementById("x-dm-list-view").style.display = "block";
  document.getElementById("x-dm-search-view").style.display = "none";
  document.getElementById("x-dm-chat-view").style.display = "none";
  subscribeThreads();
}

function showSearchView() {
  if (unsubThreads) { unsubThreads(); unsubThreads = null; }
  searchVersion++;
  document.getElementById("x-dm-title").textContent = "新しいメッセージ";
  document.getElementById("x-dm-new-btn").style.display = "none";
  document.getElementById("x-dm-list-view").style.display = "none";
  document.getElementById("x-dm-search-view").style.display = "flex";
  document.getElementById("x-dm-chat-view").style.display = "none";
  const inp = document.getElementById("x-dm-user-input");
  inp.value = "";
  inp.focus();
  document.getElementById("x-dm-user-results").textContent = "表示名を入力してください。";
}

async function searchUsers(keyword) {
  const box = document.getElementById("x-dm-user-results");
  const version = ++searchVersion;
  if (!keyword) {
    box.textContent = "表示名を入力してください。";
    return;
  }
  box.innerHTML = `<div style="color:#888;font-size:13px;padding:12px;">検索中...</div>`;
  let snap;
  try {
    snap = await getDocs(query(collection(db, "dmDirectory"), orderBy("name"),
      where("name", ">=", keyword), where("name", "<=", keyword + "\uf8ff"), limit(30)));
  } catch (error) {
    if (version === searchVersion) reportError("ユーザーを検索できませんでした。", error);
    return;
  }
  if (version !== searchVersion) return;
  const list = [];
  snap.forEach((docSnap) => {
    if (docSnap.id === currentUser?.uid) return;
    const u = docSnap.data();
    const name = u.name || "ユーザー";
    list.push({ uid: docSnap.id, name, photoURL: safePhoto(u.photoURL) });
  });
  if (!list.length) {
    box.innerHTML = `<div style="color:#888;font-size:14px;padding:16px;text-align:center;">該当するユーザーが見つかりません</div>`;
    return;
  }
  box.innerHTML = list.map((u) => `
    <button data-uid="${esc(u.uid)}" style="display:flex;align-items:center;gap:12px;width:100%;padding:10px 12px;border-radius:12px;border:1px solid rgba(255,255,255,0.08);background:#151519;color:#fff;text-align:left;cursor:pointer;">
      <img src="${esc(u.photoURL || 'icon-96.png')}" style="width:42px;height:42px;border-radius:999px;object-fit:cover;background:#222;" />
      <div>
        <div style="font-weight:700;font-size:15px;">${esc(u.name)}</div>
      </div>
    </button>
  `).join("");
  box.querySelectorAll("button").forEach((btn, idx) => {
    btn.onclick = () => openChatWithUser(list[idx]);
  });
}

function subscribeThreads() {
  if (!currentUser) return;
  if (unsubThreads) unsubThreads();
  const q = query(
    collection(db, "dmThreads"),
    where("participants", "array-contains", currentUser.uid)
  );
  unsubThreads = onSnapshot(q, (snap) => {
    const box = document.getElementById("x-dm-threads");
    if (!box) return;
    if (snap.empty) {
      box.innerHTML = `
        <div style="padding:48px 24px;text-align:center;color:#999;">
          <div style="font-size:18px;font-weight:700;color:#fff;margin-bottom:8px;">受信トレイへようこそ</div>
          <div style="font-size:13px;line-height:1.6;margin-bottom:18px;">他のユーザーと1対1のダイレクトメッセージでやり取りできます。</div>
          <button id="x-dm-empty-cta" style="background:#ec4899;color:#fff;border:none;border-radius:999px;padding:10px 20px;font-weight:700;cursor:pointer;">メッセージを書く</button>
        </div>`;
      const cta = document.getElementById("x-dm-empty-cta");
      if (cta) cta.onclick = () => showSearchView();
      return;
    }
    box.innerHTML = "";
    const threads = snap.docs.slice().sort((a, b) => (b.data().updatedAt?.toMillis() || 0) - (a.data().updatedAt?.toMillis() || 0));
    threads.forEach((docSnap) => {
      const data = docSnap.data();
      const partnerUid = (data.participants || []).find((id) => id !== currentUser.uid) || "";
      const meta = (data.userMeta && data.userMeta[partnerUid]) || {};
      const name = meta.name || "ユーザー";
      const photo = safePhoto(meta.photoURL) || "icon-96.png";
      const unread = data.unreadBy === currentUser.uid;
      const row = document.createElement("button");
      row.type = "button";
      row.style.cssText = "display:flex;align-items:center;gap:12px;padding:13px 16px;border-bottom:1px solid rgba(255,255,255,0.06);cursor:pointer;";
      row.innerHTML = `
        <img src="${esc(photo)}" style="width:46px;height:46px;border-radius:999px;object-fit:cover;background:#222;flex-shrink:0;" />
        <div style="flex:1;min-width:0;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
            <span style="font-weight:700;font-size:15px;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(name)}</span>
            <span style="font-size:12px;color:#888;flex-shrink:0;">${esc(formatTime(data.updatedAt))}</span>
          </div>
          <div style="font-size:13px;color:${unread ? "#fff" : "#888"};font-weight:${unread ? "700" : "400"};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            ${esc(data.lastMessage || "")}
          </div>
        </div>
        ${unread ? '<span style="width:9px;height:9px;border-radius:999px;background:#ec4899;flex-shrink:0;"></span>' : ""}
      `;
      row.onclick = () => openChatWithUser({ uid: partnerUid, name, photoURL: photo });
      box.appendChild(row);
    });
  }, (err) => {
    reportError("受信トレイを読み込めませんでした。", err);
  });
}

async function openChatWithUser(partner) {
  if (!currentUser || currentUser.isAnonymous) {
    window.openAuthChoiceModal?.();
    if (!window.openAuthChoiceModal) alert("DMを利用するにはログインしてください");
    return;
  }
  const uid = partner?.uid || partner?.userId || partner?.id;
  if (typeof uid !== "string" || !uid || uid.includes("/") || uid === currentUser.uid) {
    reportError("有効な相手ユーザーを指定してください。");
    return;
  }
  partner = { uid, name: String(partner.name || partner.displayName || "ユーザー").slice(0, 40), photoURL: safePhoto(partner.photoURL || partner.avatarUrl) };
  ensureModal();
  if (unsubThreads) { unsubThreads(); unsubThreads = null; }
  document.getElementById("x-dm-overlay").style.display = "flex";
  window.dispatchEvent(new Event("dm-visibility-change"));
  activePartner = partner;
  activeThreadId = getThreadId(currentUser.uid, partner.uid);

  document.getElementById("x-dm-title").textContent = partner.name || "チャット";
  document.getElementById("x-dm-new-btn").style.display = "none";
  document.getElementById("x-dm-list-view").style.display = "none";
  document.getElementById("x-dm-search-view").style.display = "none";
  document.getElementById("x-dm-chat-view").style.display = "flex";

  if (unsubMessages) unsubMessages();
  if (unsubThread) unsubThread();
  unsubMessages = null;
  const msgBox = document.getElementById("x-dm-messages");
  msgBox.innerHTML = "";

  const threadRef = doc(db, "dmThreads", activeThreadId);
  const q = query(
    collection(db, "dmThreads", activeThreadId, "messages"),
    orderBy("createdAt", "desc"),
    limit(50)
  );
  const subscribeMessages = () => { unsubMessages = onSnapshot(q, (snap) => {
    msgBox.innerHTML = "";
    snap.docs.slice().reverse().forEach((mDoc) => {
      const m = mDoc.data();
      const mine = m.senderId === currentUser.uid;
      const wrap = document.createElement("div");
      wrap.style.cssText = `display:flex;flex-direction:column;align-items:${mine ? "flex-end" : "flex-start"};`;
      wrap.innerHTML = `
        <div style="max-width:78%;padding:10px 14px;border-radius:18px;font-size:14px;line-height:1.45;word-break:break-word;
          ${mine
            ? "background:linear-gradient(135deg,#ec4899,#db2777);color:#fff;border-bottom-right-radius:4px;"
            : "background:rgba(255,255,255,0.1);color:#fff;border:1px solid rgba(255,255,255,0.08);border-bottom-left-radius:4px;"}">
          ${esc(m.text)}
        </div>
        <span style="font-size:10px;color:#777;margin-top:3px;padding:0 4px;">${esc(formatTime(m.createdAt))}</span>
      `;
      msgBox.appendChild(wrap);
    });
    msgBox.scrollTop = msgBox.scrollHeight;
  }, (error) => reportError("メッセージを読み込めませんでした。", error)); };
  const threadId = activeThreadId;
  const uidAtOpen = currentUser.uid;
  unsubThread = onSnapshot(threadRef, (snapshot) => {
    if (!snapshot.exists() || snapshot.metadata.hasPendingWrites || activeThreadId !== threadId) return;
    if (!unsubMessages) subscribeMessages();
    if (snapshot.data().unreadBy === uidAtOpen) {
      runTransaction(db, async (transaction) => {
        const latest = await transaction.get(threadRef);
        if (latest.exists() && latest.data().unreadBy === uidAtOpen) transaction.update(threadRef, { unreadBy: "" });
      }).catch((error) => reportError("既読状態を更新できませんでした。", error));
    }
  }, (error) => reportError("会話を読み込めませんでした。", error));
}

async function sendDirectMessage(partner, text) {
  const threadId = getThreadId(currentUser.uid, partner.uid);
  const threadRef = doc(db, "dmThreads", threadId);
  const myProfile = {
    name: String(currentUser.displayName || "ユーザー").slice(0, 40),
    photoURL: safePhoto(currentUser.photoURL).slice(0, 2000)
  };
  const batch = writeBatch(db);
  batch.set(threadRef, {
    participants: [currentUser.uid, partner.uid].sort(),
    lastMessage: text,
    updatedAt: serverTimestamp(),
    unreadBy: partner.uid,
    userMeta: {
      [currentUser.uid]: myProfile,
      [partner.uid]: { name: partner.name || "ユーザー", photoURL: partner.photoURL || "icon-96.png" }
    }
  }, { merge: true });

  batch.set(doc(collection(threadRef, "messages")), {
    senderId: currentUser.uid,
    text,
    createdAt: serverTimestamp()
  });
  await batch.commit();
}

function openDmModal(targetUser = null) {
  if (!currentUser || currentUser.isAnonymous) {
    window.openAuthChoiceModal?.();
    if (!window.openAuthChoiceModal) alert("DMを利用するにはログインしてください");
    return;
  }
  ensureModal();
  document.getElementById("x-dm-overlay").style.display = "flex";
  window.dispatchEvent(new Event("dm-visibility-change"));
  if (targetUser && targetUser.uid) {
    openChatWithUser(targetUser);
  } else {
    showListView();
  }
}

function closeDmModal() {
  const el = document.getElementById("x-dm-overlay");
  if (el) el.style.display = "none";
  if (unsubThreads) { unsubThreads(); unsubThreads = null; }
  if (unsubMessages) { unsubMessages(); unsubMessages = null; }
  if (unsubThread) { unsubThread(); unsubThread = null; }
  activeThreadId = null;
  activePartner = null;
  searchVersion++;
  window.dispatchEvent(new Event("dm-visibility-change"));
}

// ヘッダーにマイページ導線ボタンを追加（ボトムナビ右端をDMにした代替）
export function initializeDm(firestore, firebaseAuth) {
  db = firestore;
  auth = firebaseAuth;
  window.openDmModal = openDmModal;
  window.openChatWithUser = openChatWithUser;
  onAuthStateChanged(auth, (user) => {
    closeDmModal();
    currentUser = user;
    if (!user || user.isAnonymous) return;
    setDoc(doc(db, "dmDirectory", user.uid), {
      name: (user.displayName || "ユーザー").slice(0, 40),
      photoURL: safePhoto(user.photoURL).slice(0, 2000),
      updatedAt: serverTimestamp()
    }).catch((error) => console.error("DMディレクトリの更新に失敗しました。", error));
  });
}
