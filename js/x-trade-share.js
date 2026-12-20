(function() {
  let xtType = "exchange";
  let pendingXTradePayload = null;
  let createdTradeId = "";

  function encodePayload(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    bytes.forEach(b => bin += String.fromCharCode(b));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodePayload(str) {
    let b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function getCurrentUser() {
    return window.__autoGoRefs?.auth?.currentUser || window.currentUser || null;
  }

  function showMessage(message, type) {
    if (typeof window.showToast === "function") {
      window.showToast(message, type);
    } else {
      console.error(message);
    }
  }

  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        console.warn("Clipboard API failed; using selection fallback:", error);
      }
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

  window.openXTradeCreateModal = function() {
    const modal = document.getElementById("xtrade-create-modal");
    if (!modal) {
      showMessage("取引ルーム作成画面を開けませんでした", "error");
      return;
    }
    const user = getCurrentUser();
    modal.classList.remove("hidden");
    modal.style.display = "flex";
    modal.style.pointerEvents = "auto";
    modal.style.zIndex = "9999";
    const loginMessage = document.getElementById("xt-login-required");
    loginMessage?.classList.toggle("hidden", !!user);
    const resBox = document.getElementById("xt-result-box");
    if (resBox) resBox.classList.add("hidden");
    createdTradeId = "";
    if (!user) showMessage("取引ルーム作成にはログインが必要です", "error");
  };

  window.closeXTradeCreateModal = function() {
    const modal = document.getElementById("xtrade-create-modal");
    if (modal) {
      modal.classList.add("hidden");
      modal.style.display = "none";
    }
  };

  window.setXTradeType = function(type) {
    xtType = type;
    const exBtn = document.getElementById("xt-type-ex");
    const sellBtn = document.getElementById("xt-type-sell");
    const wantWrap = document.getElementById("xt-want-wrap");
    const priceWrap = document.getElementById("xt-price-wrap");
    if (type === "exchange") {
      exBtn.className = "py-2 rounded-xl text-xs font-bold border-2 border-purple-500 bg-purple-50 text-purple-700";
      sellBtn.className = "py-2 rounded-xl text-xs font-bold border border-gray-200 bg-white text-gray-600";
      wantWrap.classList.remove("hidden");
      priceWrap.classList.add("hidden");
    } else {
      sellBtn.className = "py-2 rounded-xl text-xs font-bold border-2 border-pink-500 bg-pink-50 text-pink-700";
      exBtn.className = "py-2 rounded-xl text-xs font-bold border border-gray-200 bg-white text-gray-600";
      wantWrap.classList.add("hidden");
      priceWrap.classList.remove("hidden");
    }
  };

  window.generateXTradeLink = async function() {
    const user = getCurrentUser();
    if (!user) {
      showMessage("取引ルーム作成にはログインが必要です", "error");
      return;
    }
    const rawRecipientX = (document.getElementById("xt-recipient-x")?.value || "").trim();
    const recipientX = rawRecipientX.startsWith("@") ? rawRecipientX.slice(1) : rawRecipientX;
    if (!/^[A-Za-z0-9_]{1,15}$/.test(recipientX)) {
      showMessage("相手のXユーザーIDを正しく入力してください（@を含めて15文字以内）", "error");
      document.getElementById("xt-recipient-x")?.focus();
      return;
    }
    const give = (document.getElementById("xt-give").value || "").trim();
    const want = (document.getElementById("xt-want").value || "").trim();
    const price = Number(document.getElementById("xt-price").value || 0);
    const memo = (document.getElementById("xt-memo").value || "").trim();

    if (!give) {
      showMessage("「こちらが譲るもの」を入力してください", "error");
      return;
    }
    if (xtType === "exchange" && !want) {
      showMessage("「相手から受け取るもの」を入力してください", "error");
      return;
    }
    if (xtType === "sell" && price <= 0) {
      showMessage("合意金額を入力してください", "error");
      return;
    }

    const myName = window.getMyDisplayName?.()
      || (window.currentUserProfile && (window.currentUserProfile.nickname || window.currentUserProfile.displayName))
      || "出品者";

    const refs = window.__autoGoRefs || {};
    const db = window.db || refs.db;
    const collection = window.collection || refs.collection;
    const addDoc = window.addDoc || refs.addDoc;
    const serverTimestamp = window.serverTimestamp || refs.serverTimestamp;
    const createButton = document.getElementById("xt-generate-btn");
    if (!db || typeof collection !== "function" || typeof addDoc !== "function") {
      showMessage("データベースの準備ができていません。再読み込みしてお試しください", "error");
      return;
    }

    if (createButton) {
      createButton.disabled = true;
      createButton.textContent = "取引ルームを作成中...";
    }
    try {
      const timestamp = typeof serverTimestamp === "function" ? serverTimestamp : () => new Date();
      const createdAt = Date.now();
      const placeholderId = `xinvite_${user.uid}_${createdAt}`;
      const tradeDoc = {
        kind: xtType === "sell" ? "card_sell" : "card_exchange",
        isBuy: false,
        isSell: xtType === "sell",
        isXTrade: true,
        xTradeInvitePending: true,
        xTradeCreatorId: user.uid,
        xTradeRecipient: recipientX,
        postId: `xtrade_${createdAt}`,
        postGive: give,
        postWant: xtType === "exchange" ? want : "",
        postPrice: xtType === "sell" ? price : 0,
        postMember: "X合意取引",
        postMemo: memo,
        ownerId: placeholderId,
        ownerName: `@${recipientX}`,
        applicantId: user.uid,
        applicantName: myName,
        participants: [user.uid, placeholderId],
        status: "negotiating",
        agreed: { [user.uid]: true },
        shipped: {},
        received: {},
        lastSenderId: user.uid,
        createdAt: timestamp(),
        updatedAt: timestamp(),
        lastMessageAt: timestamp()
      };
      const tradeRef = await addDoc(collection(db, "trades"), tradeDoc);
      createdTradeId = tradeRef.id;
      const payload = {
        v: 2,
        id: tradeRef.id,
        oid: user.uid,
        oname: myName,
        rx: recipientX,
        t: xtType,
        g: give,
        w: tradeDoc.postWant,
        p: tradeDoc.postPrice,
        m: memo,
        ts: createdAt
      };
      const token = encodePayload(payload);
      const inviteUrl = new URL(location.href);
      inviteUrl.search = "";
      inviteUrl.searchParams.set("xtrade", token);
      inviteUrl.hash = "";
      document.getElementById("xt-generated-url").value = inviteUrl.href;
      document.getElementById("xt-recipient-label").textContent = `招待先: @${recipientX}`;
      document.getElementById("xt-result-box").classList.remove("hidden");
      showMessage("取引ルームを作成しました。招待URLを相手に送ってください", "success");
    } catch (error) {
      console.error("X trade room creation failed:", error);
      const message = error?.code === "permission-denied"
        ? "プロフィールのX IDが招待先IDと一致しているか確認してください"
        : error?.code || error?.message || "不明なエラー";
      showMessage("取引ルームを作成できませんでした: " + message, "error");
    } finally {
      if (createButton) {
        createButton.disabled = false;
        createButton.textContent = "🔗 専用ルームを作成する";
      }
    }
  };

  window.openXTradeCreatedRoom = function() {
    if (!createdTradeId) {
      showMessage("先に招待URLを発行してください", "error");
      return;
    }
    if (typeof window.openTrade !== "function") {
      showMessage("取引ルーム画面を開けませんでした", "error");
      return;
    }
    const tradeId = createdTradeId;
    window.closeXTradeCreateModal();
    window.openTrade(tradeId);
  };

  window.copyXTradeUrlOnly = async function() {
    const url = document.getElementById("xt-generated-url")?.value || "";
    if (!url) return showMessage("先に招待URLを発行してください", "error");
    try {
      await copyText(url);
      showMessage("URLをコピーしました", "success");
    } catch (error) {
      console.error("X trade URL copy failed:", error);
      showMessage("URLをコピーできませんでした。手動で選択してコピーしてください", "error");
    }
  };

  window.copyXTradeDmText = async function() {
    const url = document.getElementById("xt-generated-url")?.value || "";
    if (!url) return showMessage("先に招待URLを発行してください", "error");
    const give = (document.getElementById("xt-give").value || "").trim();
    const want = (document.getElementById("xt-want").value || "").trim();
    const price = Number(document.getElementById("xt-price").value || 0);
    const recipientX = (document.getElementById("xt-recipient-label")?.textContent || "").replace(/^招待先:\s*@?/, "");
    const detail = xtType === "exchange"
      ? `【譲】${give}\n【求】${want}`
      : `【お譲り】${give}（${price.toLocaleString()}円）`;
    const msg = `@${recipientX} さん\nお取引ありがとうございます！\n安全に住所交換・発送連絡ができる専用取引ルームへの招待です👇\n\n${detail}\n\nこちらから入室をお願いします：\n${url}`;
    try {
      await copyText(msg);
      showMessage("DM案内文をコピーしました", "success");
    } catch (error) {
      console.error("X trade DM copy failed:", error);
      showMessage("DM案内文をコピーできませんでした", "error");
    }
  };

  window.closeXTradeJoinModal = function() {
    const modal = document.getElementById("xtrade-join-modal");
    if (modal) {
      modal.classList.add("hidden");
      modal.style.display = "none";
    }
    const u = new URL(location.href);
    u.searchParams.delete("xtrade");
    history.replaceState(null, "", u.pathname + u.search);
  };

  function checkIncomingXTrade() {
    const param = new URLSearchParams(location.search).get("xtrade");
    if (!param) return;
    try {
      const data = decodePayload(param);
      if (!data || !data.oid || !data.g) return;
      pendingXTradePayload = data;

      document.getElementById("xtj-badge").innerText = data.t === "sell" ? "💰 買取・譲渡" : "🔄 トレカ交換";
      document.getElementById("xtj-owner").innerText = data.oname || "出品者";
      document.getElementById("xtj-give").innerText = data.g;
      const recipientRow = document.getElementById("xtj-recipient-row");
      if (data.rx) {
        document.getElementById("xtj-recipient-x").innerText = `@${data.rx}`;
        recipientRow.classList.remove("hidden");
      } else {
        recipientRow.classList.add("hidden");
      }

      if (data.t === "sell") {
        document.getElementById("xtj-want-row").classList.add("hidden");
        document.getElementById("xtj-price-row").classList.remove("hidden");
        document.getElementById("xtj-price").innerText = `${Number(data.p || 0).toLocaleString()}円`;
      } else {
        document.getElementById("xtj-want-row").classList.remove("hidden");
        document.getElementById("xtj-price-row").classList.add("hidden");
        document.getElementById("xtj-want").innerText = data.w || "-";
      }

      if (data.m) {
        document.getElementById("xtj-memo-row").classList.remove("hidden");
        document.getElementById("xtj-memo").innerText = data.m;
      } else {
        document.getElementById("xtj-memo-row").classList.add("hidden");
      }

      const joinModal = document.getElementById("xtrade-join-modal");
      joinModal.classList.remove("hidden");
      joinModal.style.display = "flex";
      joinModal.style.pointerEvents = "auto";
      joinModal.style.zIndex = "9999";
    } catch (e) {
      console.error("Invalid xtrade param:", e);
    }
  }

  window.confirmJoinXTrade = async function() {
    if (!pendingXTradePayload) return;
    const user = getCurrentUser();
    if (!user) {
      showMessage("先にログインしてから入室してください", "error");
      return;
    }
    const d = pendingXTradePayload;
    if (d.oid === user.uid) {
      showMessage("これはご自身で発行した招待URLです。相手にURLを送ってください", "error");
      return;
    }

    const btn = document.getElementById("xtj-confirm-btn");
    if (!btn) {
      showMessage("入室ボタンを確認できませんでした", "error");
      return;
    }
    btn.disabled = true;
    btn.innerText = "取引ルームを作成中...";
    const refs = window.__autoGoRefs || {};
    const db = window.db || refs.db;
    const collection = window.collection || refs.collection;
    const addDoc = window.addDoc || refs.addDoc;
    const doc = window.doc || refs.doc;
    const updateDoc = window.updateDoc || refs.updateDoc;
    const serverTimestamp = window.serverTimestamp || refs.serverTimestamp;
    if (!db || typeof collection !== "function" || typeof addDoc !== "function" ||
        (d.id && (typeof doc !== "function" || typeof updateDoc !== "function"))) {
      btn.disabled = false;
      btn.innerText = "🤝 この内容で取引ルームに入る";
      showMessage("データベースの準備ができていません。再読み込みしてお試しください", "error");
      return;
    }

    try {
      const timestamp = typeof serverTimestamp === "function" ? serverTimestamp : () => new Date();
      const myName = window.getMyDisplayName?.()
        || (window.currentUserProfile && (window.currentUserProfile.nickname || window.currentUserProfile.displayName))
        || "取引相手";
      let tradeId = d.id || "";
      if (tradeId) {
        await updateDoc(doc(db, "trades", tradeId), {
          ownerId: d.oid,
          ownerName: d.oname || "出品者",
          applicantId: user.uid,
          applicantName: myName,
          participants: [d.oid, user.uid],
          status: "shipping",
          agreed: { [d.oid]: true, [user.uid]: true },
          xTradeInvitePending: false,
          lastSenderId: user.uid,
          updatedAt: timestamp(),
          lastMessageAt: timestamp()
        });
      } else {
        const legacyTrade = {
          kind: d.t === "sell" ? "card_sell" : "card_exchange",
          isBuy: false,
          isSell: d.t === "sell",
          isXTrade: true,
          postId: "xtrade_" + (d.ts || Date.now()),
          postGive: d.g,
          postWant: d.w || "",
          postPrice: Number(d.p || 0),
          postMember: "X合意取引",
          postMemo: d.m || "",
          ownerId: d.oid,
          ownerName: d.oname || "出品者",
          applicantId: user.uid,
          applicantName: myName,
          participants: [d.oid, user.uid],
          status: "shipping",
          agreed: { [d.oid]: true, [user.uid]: true },
          shipped: {},
          received: {},
          lastSenderId: user.uid,
          createdAt: timestamp(),
          updatedAt: timestamp(),
          lastMessageAt: timestamp()
        };
        const tradeRef = await addDoc(collection(db, "trades"), legacyTrade);
        tradeId = tradeRef.id;
      }
      let memoFailed = false;
      if (d.m) {
        try {
          await addDoc(collection(db, "trades", tradeId, "messages"), {
            senderId: user.uid,
            senderName: myName,
            text: `【X合意ルーム開設】\n条件メモ：${d.m}`,
            createdAt: timestamp()
          });
        } catch (error) {
          console.error("X trade memo message could not be saved:", error);
          memoFailed = true;
        }
      }

      pendingXTradePayload = null;
      window.closeXTradeJoinModal();
      let successMessage = `取引ルームに参加しました（ID: ${tradeId}）`;
      if (typeof window.openTrade === "function") {
        window.openTrade(tradeId);
        successMessage = "取引ルームを開きました";
      }
      showMessage(
        memoFailed ? "取引ルームを作成しましたが、条件メモを送信できませんでした" : successMessage,
        memoFailed ? "error" : "success"
      );
    } catch (error) {
      console.error("X trade room creation failed:", error);
      const message = error?.code === "permission-denied"
        ? "プロフィールのX IDが招待先IDと一致しているか確認してください"
        : error?.code || error?.message || "不明なエラー";
      showMessage("取引ルームを作成できませんでした: " + message, "error");
    } finally {
      btn.disabled = false;
      btn.innerText = "🤝 この内容で取引ルームに入る";
    }
  };

  const createButton = document.getElementById("open-xtrade-create-button");
  createButton?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    window.openXTradeCreateModal();
  });

  window.addEventListener("DOMContentLoaded", () => {
    setTimeout(checkIncomingXTrade, 700);
  });
})();
