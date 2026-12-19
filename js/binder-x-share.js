(function () {
  "use strict";

  const STORAGE_KEY = "mybias_share_binder";
  const SOURCE = "x_share_binder";
  const PAGE_SIZE = 9;
  const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

  let activeShare = null;
  let selectedCardId = "";
  let opening = false;
  let creating = false;
  let bootStarted = false;
  let sheetDismissed = false;

  function notify(message, type) {
    if (typeof window.showToast === "function") window.showToast(message, type || "info");
    else console.info(message);
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function validId(id) {
    return ID_RE.test(String(id || ""));
  }

  const LOCAL_KEY = STORAGE_KEY + "_local";
  const LOCAL_TTL_MS = 2 * 60 * 60 * 1000;

  function readStoredId() {
    try {
      const sessionId = sessionStorage.getItem(STORAGE_KEY) || "";
      if (validId(sessionId)) return sessionId;
    } catch (_) {}
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null");
      if (raw && validId(raw.id) && Date.now() - Number(raw.at || 0) < LOCAL_TTL_MS) return raw.id;
    } catch (_) {}
    return "";
  }

  function rememberId(id) {
    if (!validId(id)) return;
    try { sessionStorage.setItem(STORAGE_KEY, id); } catch (_) {}
    try { localStorage.setItem(STORAGE_KEY, id); } catch (_) {}
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify({ id, at: Date.now() })); } catch (_) {}
  }

  function clearStoredId() {
    try { sessionStorage.removeItem(STORAGE_KEY); } catch (_) {}
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
    try { localStorage.removeItem(LOCAL_KEY); } catch (_) {}
  }

  function readIncomingId() {
    try {
      const fromUrl = new URLSearchParams(location.search).get("shareBinder") || "";
      if (validId(fromUrl)) {
        rememberId(fromUrl);
        return fromUrl;
      }
    } catch (_) {}
    return readStoredId();
  }

  window.hasPendingSharedBinder = function () {
    return Boolean(readIncomingId());
  };

  window.resumeSharedBinderFlow = function () {
    opening = false;
    return openIncomingShare();
  };

  function shareOrigin() {
    const host = String(location.hostname || "");
    if (host === "localhost" || host === "127.0.0.1") return location.origin;
    return "https://mybias.jp";
  }

  function shareUrl(binderId) {
    return shareOrigin() + "/?shareBinder=" + encodeURIComponent(binderId);
  }

  function modeLabel(mode) {
    if (mode === "want") return "求";
    if (mode === "combined") return "譲・求";
    return "譲";
  }

  function currentUser() {
    return window.currentUser || window.__autoGoRefs?.auth?.currentUser || null;
  }

  function displayName() {
    try {
      const named = window.getMyDisplayName?.();
      if (named) return String(named).slice(0, 40);
    } catch (_) {}
    return String(currentUser()?.displayName || "ユーザー").slice(0, 40);
  }

  function isInApp() {
    if (typeof window.isInAppBrowser === "function") return window.isInAppBrowser();
    const ua = String(navigator.userAgent || "");
    return /Twitter|TwitterAndroid|\bX\/|Line\//i.test(ua);
  }

  async function waitFor(check, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (check()) return true;
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return check();
  }

  async function waitForDb() {
    return waitFor(() => window.db && window.doc && window.getDoc && window.setDoc && window.collection && window.addDoc && window.getDocs && window.query && window.where, 20000);
  }

  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl || "").split(",");
    if (parts.length < 2) return null;
    const mime = (parts[0].match(/data:([^;]+)/) || [])[1] || "image/jpeg";
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  function compressDataUrl(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const maxSide = 720;
        const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round((image.naturalWidth || 1) * ratio));
        canvas.height = Math.max(1, Math.round((image.naturalHeight || 1) * ratio));
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("画像を準備できませんでした"));
          return;
        }
        context.fillStyle = "#111114";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("画像を圧縮できませんでした"));
        }, "image/jpeg", 0.78);
      };
      image.onerror = () => reject(new Error("画像を読み込めませんでした"));
      image.src = dataUrl;
    });
  }

  async function uploadShareImage(uid, binderId, cardId, side, source) {
    const value = String(source || "").trim();
    if (!value) return "";
    if (/^https:\/\//i.test(value) && value.length <= 2000) return value;
    if (!value.startsWith("data:image/")) return "";
    const storageApi = window.__listingStorage;
    if (!storageApi?.storage || !storageApi.storageRef || !storageApi.uploadBytes || !storageApi.getDownloadURL) {
      throw new Error("画像の保存先を準備できませんでした");
    }
    const blob = await compressDataUrl(value).catch(() => dataUrlToBlob(value));
    if (!blob) throw new Error("画像を保存できませんでした");
    const safeCard = String(cardId || "card").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60) || "card";
    const path = `shared-binders/${uid}/${binderId}/${safeCard}-${side}.jpg`;
    const ref = storageApi.storageRef(storageApi.storage, path);
    await storageApi.uploadBytes(ref, blob, { contentType: "image/jpeg" });
    return storageApi.getDownloadURL(ref);
  }

  function collectCards(binder) {
    const cards = [];
    ["give", "want"].forEach((kind) => {
      const list = Array.isArray(binder?.lists?.[kind]) ? binder.lists[kind] : [];
      list.forEach((item, index) => {
        if (!item) return;
        cards.push({
          id: String(item.id || `${kind}-${index}`).slice(0, 80),
          kind,
          title: String(item.title || "トレカ").slice(0, 70),
          qty: Math.min(99, Math.max(1, Math.floor(Number(item.qty) || 1))),
          status: ["give", "want", "hot", "done"].includes(item.status) ? item.status : kind,
          pocket: index + 1,
          page: Math.floor(index / PAGE_SIZE) + 1,
          image: item.image || "",
          backImage: item.backImageUrl || ""
        });
      });
    });
    return cards.slice(0, 90);
  }

  async function publishActiveBinder() {
    const user = currentUser();
    if (!user?.uid) {
      window.openAuthChoiceModal?.("共有するにはログインしてください");
      throw new Error("login-required");
    }
    const binder = window.getActiveDigitalBinderForShare?.();
    if (!binder?.id || !validId(binder.id)) {
      notify("共有するバインダーを開けませんでした", "error");
      throw new Error("binder-missing");
    }
    const cards = collectCards(binder);
    if (!cards.length) {
      notify("共有するトレカがありません", "info");
      throw new Error("no-cards");
    }
    if (!(await waitForDb())) {
      notify("通信の準備ができていません。再読み込みしてください", "error");
      throw new Error("db-unavailable");
    }
    notify("共有用リストを準備しています…", "info");
    const published = [];
    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      const imageUrl = await uploadShareImage(user.uid, binder.id, card.id, "front", card.image);
      const backImageUrl = card.backImage
        ? await uploadShareImage(user.uid, binder.id, card.id, "back", card.backImage)
        : "";
      published.push({
        id: card.id,
        kind: card.kind,
        title: card.title,
        qty: card.qty,
        status: card.status,
        pocket: card.pocket,
        page: card.page,
        imageUrl: String(imageUrl || "").slice(0, 2000),
        backImageUrl: String(backImageUrl || "").slice(0, 2000)
      });
    }
    const ownerName = String(window.getDigitalBinderShareOwnerName?.() || displayName() || "出品者").slice(0, 40) || "出品者";
    const ref = window.doc(window.db, "sharedBinders", binder.id);
    let createdAt = window.serverTimestamp ? window.serverTimestamp() : new Date();
    try {
      const existing = await window.getDoc(ref);
      if (existing.exists() && existing.data()?.createdAt) createdAt = existing.data().createdAt;
      if (existing.exists() && existing.data()?.ownerUid && existing.data().ownerUid !== user.uid) {
        throw new Error("このバインダーは共有できません");
      }
    } catch (error) {
      if (error?.message === "このバインダーは共有できません") throw error;
    }
    await window.setDoc(ref, {
      binderId: binder.id,
      ownerUid: user.uid,
      ownerName,
      title: String(binder.title || "譲・求リスト").slice(0, 60),
      group: String(binder.group || "ILLIT").slice(0, 40),
      mode: ["give", "want", "combined"].includes(binder.mode) ? binder.mode : "give",
      theme: String(binder.theme || "pink").slice(0, 20),
      shared: true,
      cards: published,
      createdAt,
      updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date()
    });
    return { binder, url: shareUrl(binder.id) };
  }

  function tweetText(binder, url) {
    const group = String(binder.group || "").trim();
    const title = String(binder.title || "譲・求リスト").trim();
    return `${group} ${modeLabel(binder.mode)} ${title}\n${url}`.trim();
  }

  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (_) {}
    }
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand("copy");
    field.remove();
    if (!copied) throw new Error("コピーに失敗しました");
  }

  window.shareDigitalBinderToX = async function () {
    try {
      const published = await publishActiveBinder();
      const text = tweetText(published.binder, published.url);
      const intent = "https://twitter.com/intent/tweet?text=" + encodeURIComponent(text);
      window.open(intent, "_blank", "noopener");
      notify("共有URLを付けてXの投稿画面を開きました", "success");
    } catch (error) {
      if (error?.message === "login-required" || error?.message === "no-cards" || error?.message === "binder-missing" || error?.message === "db-unavailable") return;
      console.error("Binder X share failed:", error);
      notify(error?.code === "permission-denied" ? "共有の保存が許可されていません" : "共有の準備に失敗しました", "error");
    }
  };

  window.copyDigitalBinderShareUrl = async function () {
    try {
      const published = await publishActiveBinder();
      await copyText(published.url);
      notify("共有リンクをコピーしました", "success");
    } catch (error) {
      if (error?.message === "login-required" || error?.message === "no-cards" || error?.message === "binder-missing" || error?.message === "db-unavailable") return;
      console.error("Binder share copy failed:", error);
      notify("共有リンクをコピーできませんでした", "error");
    }
  };

  function sheetEl() {
    let sheet = document.getElementById("binder-x-share-sheet");
    if (sheet) return sheet;
    sheet = document.createElement("div");
    sheet.id = "binder-x-share-sheet";
    sheet.hidden = true;
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "binder-x-share-title");
    document.body.appendChild(sheet);
    sheet.addEventListener("click", (event) => {
      if (event.target === sheet) closeSheet(false);
    });
    return sheet;
  }

  function closeSheet(clearPending) {
    const sheet = document.getElementById("binder-x-share-sheet");
    if (sheet) sheet.hidden = true;
    selectedCardId = "";
    if (!clearPending) sheetDismissed = true;
    if (clearPending) {
      activeShare = null;
      clearStoredId();
      try {
        const url = new URL(location.href);
        if (url.searchParams.has("shareBinder")) {
          url.searchParams.delete("shareBinder");
          history.replaceState(history.state, "", url.pathname + url.search + url.hash);
        }
      } catch (_) {}
    }
  }

  function renderSheet() {
    const sheet = sheetEl();
    const share = activeShare;
    if (!share) return;
    const user = currentUser();
    const mine = Boolean(user?.uid && user.uid === share.ownerUid);
    const loggedIn = Boolean(user?.uid);
    const cards = Array.isArray(share.cards) ? share.cards : [];
    const title = mine ? "あなたのリストです（共有プレビュー）" : (loggedIn ? "どれと交換しますか？" : "共有された譲・求リスト");
    const inAppNote = !loggedIn && isInApp()
      ? `<p class="binder-x-share-note">Xアプリ内で開いています。ログインがうまくいかない場合は、右上のメニューからSafariで開いてください。</p>`
      : "";
    const cardsHtml = cards.map((card) => {
      const selected = card.id === selectedCardId ? " is-selected" : "";
      const image = card.imageUrl
        ? `<img src="${escapeHtml(card.imageUrl)}" alt="">`
        : `<div class="binder-x-share-ph">写真なし</div>`;
      const label = `${card.kind === "want" ? "求" : "譲"} ${card.title || "トレカ"}`;
      const disabled = mine || !loggedIn ? "disabled" : "";
      return `<button type="button" class="binder-x-share-card${selected}" data-card-id="${escapeHtml(card.id)}" ${disabled}>${image}<span>${escapeHtml(label)}</span></button>`;
    }).join("");

    let actions = "";
    if (!loggedIn) {
      actions = `<button type="button" class="binder-x-share-primary" data-share-action="login">ログインして交換する</button>`;
    } else if (mine) {
      actions = `<button type="button" class="binder-x-share-secondary" data-share-action="close">閉じる</button>`;
    } else {
      actions = `<button type="button" class="binder-x-share-primary" data-share-action="confirm" ${selectedCardId ? "" : "disabled"}>このトレカで取引ルームを作る</button>`;
    }

    sheet.innerHTML = `
      <section class="binder-x-share-panel">
        <div class="binder-x-share-head">
          <div>
            <p class="binder-x-share-kicker">${escapeHtml(share.group || "")} · ${escapeHtml(modeLabel(share.mode))}</p>
            <h2 id="binder-x-share-title">${escapeHtml(title)}</h2>
          </div>
          <button type="button" class="binder-x-share-close" data-share-action="close" aria-label="閉じる">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        <p class="binder-x-share-meta">${escapeHtml(share.ownerName || "出品者")} · ${escapeHtml(share.title || "譲・求リスト")}</p>
        ${inAppNote}
        ${mine ? `<p class="binder-x-share-note">自分のリストからは取引ルームを作れません。相手にこのURLを送ってください。</p>` : ""}
        <div class="binder-x-share-grid">${cardsHtml || `<p class="binder-x-share-note">表示できるトレカがありません</p>`}</div>
        <div class="binder-x-share-actions">${actions}</div>
      </section>`;
    sheet.hidden = false;

    sheet.querySelectorAll("[data-card-id]").forEach((button) => {
      button.addEventListener("click", () => {
        if (mine || !loggedIn) return;
        selectedCardId = button.getAttribute("data-card-id") || "";
        renderSheet();
      });
    });
    sheet.querySelectorAll("[data-share-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const action = button.getAttribute("data-share-action");
        if (action === "close") closeSheet(false);
        if (action === "login") {
          rememberId(share.binderId);
          sheetDismissed = false;
          const sheetNode = document.getElementById("binder-x-share-sheet");
          if (sheetNode) sheetNode.hidden = true;
          window.openAuthChoiceModal?.("ログインすると、選んだトレカで取引ルームを開けます");
        }
        if (action === "confirm") void confirmSelectedCard();
      });
    });
  }

  async function findExistingTrade(ownerUid, applicantUid, binderId, cardId) {
    const snap = await window.getDocs(window.query(
      window.collection(window.db, "trades"),
      window.where("participants", "array-contains", applicantUid)
    ));
    let found = "";
    snap.forEach((docSnap) => {
      if (found) return;
      const trade = docSnap.data() || {};
      const status = String(trade.status || "");
      if (status !== "negotiating" && status !== "shipping") return;
      if (trade.source !== SOURCE) return;
      if (String(trade.binderId || "") !== binderId) return;
      if (String(trade.binderCardId || "") !== cardId) return;
      const participants = Array.isArray(trade.participants) ? trade.participants : [];
      if (participants.includes(ownerUid) && participants.includes(applicantUid)) found = docSnap.id;
    });
    return found;
  }

  async function confirmSelectedCard() {
    if (creating) return;
    const user = currentUser();
    const share = activeShare;
    const card = (share?.cards || []).find((item) => item.id === selectedCardId);
    if (!user?.uid || !share || !card) return;
    if (user.uid === share.ownerUid) {
      notify("自分のリストでは取引ルームを作れません", "info");
      return;
    }
    if (card.status === "done") {
      notify("このトレカは取引済みです", "info");
      return;
    }
    creating = true;
    const confirmBtn = document.querySelector("#binder-x-share-sheet [data-share-action='confirm']");
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "取引ルームを準備しています…";
    }
    try {
      if (!(await waitForDb())) throw new Error("db-unavailable");
      const existingId = await findExistingTrade(share.ownerUid, user.uid, share.binderId, card.id);
      if (existingId) {
        closeSheet(true);
        window.openTrade?.(existingId);
        notify("進行中の取引ルームを開きました", "success");
        return;
      }
      const timestamp = window.serverTimestamp ? window.serverTimestamp : () => new Date();
      const giveText = card.kind === "want" ? "" : `${card.title}（${share.group}）`;
      const wantText = card.kind === "want" ? `${card.title}（${share.group}）` : "";
      const tradeRef = await window.addDoc(window.collection(window.db, "trades"), {
        kind: "card_exchange",
        isBuy: false,
        isSell: false,
        isXTrade: true,
        source: SOURCE,
        binderId: share.binderId,
        binderCardId: card.id,
        selectedCard: {
          id: card.id,
          title: card.title,
          kind: card.kind,
          imageUrl: card.imageUrl || "",
          pocket: card.pocket || 0,
          page: card.page || 0,
          qty: card.qty || 1
        },
        postId: `xshare_${share.binderId}_${card.id}`.slice(0, 120),
        postGive: giveText || card.title,
        postWant: wantText,
        postPrice: 0,
        postMember: "X共有バインダー",
        postMemo: `${share.title || "譲・求リスト"} / ${card.page || 1}ページ ${card.pocket || 1}ポケット`,
        ownerId: share.ownerUid,
        ownerName: share.ownerName || "出品者",
        applicantId: user.uid,
        applicantName: displayName(),
        participants: [share.ownerUid, user.uid],
        status: "negotiating",
        agreed: {},
        shipped: {},
        received: {},
        lastSenderId: user.uid,
        createdAt: timestamp(),
        updatedAt: timestamp(),
        lastMessageAt: timestamp()
      });
      try {
        await window.addDoc(window.collection(window.db, "trades", tradeRef.id, "messages"), {
          senderId: user.uid,
          senderName: displayName(),
          text: `【X共有バインダー】${card.kind === "want" ? "求" : "譲"}「${card.title}」で取引を希望します。`,
          createdAt: timestamp()
        });
      } catch (error) {
        console.error("Shared binder trade message failed:", error);
      }
      closeSheet(true);
      if (typeof window.openTrade === "function") window.openTrade(tradeRef.id);
      notify("取引ルームを開きました", "success");
    } catch (error) {
      console.error("Shared binder trade failed:", error);
      notify(error?.code === "permission-denied" ? "取引ルームを作成できませんでした" : "取引ルームを作成できませんでした", "error");
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = "このトレカで取引ルームを作る";
      }
    } finally {
      creating = false;
    }
  }

  async function loadSharedBinder(binderId) {
    if (!(await waitForDb())) throw new Error("db-unavailable");
    const snap = await Promise.race([
      window.getDoc(window.doc(window.db, "sharedBinders", binderId)),
      new Promise((_, reject) => setTimeout(() => reject(new Error("shared-binder-timeout")), 12000))
    ]);
    if (!snap.exists() || snap.data()?.shared !== true) return null;
    const data = snap.data() || {};
    return {
      binderId,
      ownerUid: String(data.ownerUid || ""),
      ownerName: String(data.ownerName || "出品者"),
      title: String(data.title || "譲・求リスト"),
      group: String(data.group || ""),
      mode: String(data.mode || "give"),
      cards: Array.isArray(data.cards) ? data.cards : []
    };
  }

  async function openIncomingShare() {
    const binderId = readIncomingId();
    if (!binderId) return;
    if (opening) return;
    opening = true;
    try {
      rememberId(binderId);
      const share = await loadSharedBinder(binderId);
      if (!share) {
        notify("共有されたリストを開けませんでした", "error");
        return;
      }
      activeShare = share;
      selectedCardId = "";
      sheetDismissed = false;
      renderSheet();
    } catch (error) {
      console.error("Shared binder open failed:", error);
      notify("共有リストの読み込みに失敗しました", "error");
    } finally {
      opening = false;
    }
  }

  function watchAuthForShare() {
    let lastUid = currentUser()?.uid || "";
    const tick = () => {
      const uid = currentUser()?.uid || "";
      const loginModal = document.getElementById("signup-method-modal");
      const loginOpen = Boolean(loginModal && !loginModal.classList.contains("hidden"));
      if (!uid && activeShare && !sheetDismissed && !loginOpen) {
        const sheet = document.getElementById("binder-x-share-sheet");
        if (sheet?.hidden) renderSheet();
      }
      if (uid === lastUid) return;
      lastUid = uid;
      if (readIncomingId() && activeShare) renderSheet();
      else if (uid && readIncomingId()) void openIncomingShare();
    };
    setInterval(tick, 600);
    window.addEventListener("kpop-auth-gate-passed", () => {
      if (readIncomingId()) void openIncomingShare();
    });
  }

  async function bootIncomingShare() {
    if (bootStarted) return;
    bootStarted = true;
    const binderId = readIncomingId();
    if (!binderId) return;
    rememberId(binderId);
    await waitFor(() => window.__authStateResolved === true || Boolean(currentUser()), 8000);
    await openIncomingShare();
  }

  readIncomingId();
  watchAuthForShare();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { setTimeout(bootIncomingShare, 400); });
  } else {
    setTimeout(bootIncomingShare, 400);
  }
})();
