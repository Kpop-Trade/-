const { setGlobalOptions } = require("firebase-functions/v2");
const { onDocumentCreated, onDocumentUpdated, onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const { randomUUID, randomInt, createHash } = require("crypto");
const { buildGoShippingEmail } = require("./go-shipping-email");
const { allocateAutoGoMember } = require("./auto-go-member-allocation");
const {
  EXPIRED_ORDER_LIMIT,
  SHIPPING_PENALTY_MS,
  isExpiredPaymentDeadline,
  isPurchaseDeadlineDue,
  arrivalWindowMissing,
  paymentDeadlineMillis
} = require("./deadline-jobs");
const { goRoundBundleViolations, goRoundBundleExemptMemberIds } = require("./go-round-bundle");
const { DEFAULT_INITIAL_SLOTS_PER_MEMBER, goCurrentRound } = require("./go-round-inventory");
const {
  buildGoBundleCandidates,
  calculateBundleShippingFee,
  calculateShippingFee,
  orderQuantity
} = require("./go-bundle-shipping");
const { goOrderPaymentMethod, goRefundCompletionError } = require("./go-refund-status");
// Admin SDK の Storage は GCS 実バケット名（通常 *.appspot.com）を使う
admin.initializeApp({
  storageBucket: "illit-7ecd4.appspot.com"
});
setGlobalOptions({ region: "asia-northeast1", maxInstances: 10 });

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const STORAGE_BUCKET_CANDIDATES = [
  "illit-7ecd4.appspot.com",
  "illit-7ecd4.firebasestorage.app"
];

/** テスト用ダミー購入証明（1x1 PNG）。uploadAutoGoEvidence と同じ保存経路を通す */
const DUMMY_PURCHASE_PROOF_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

// 公開サイトURL（https・末尾 / まで）— プッシュの click_action / icon もここを参照
const SITE = "https://mybias.jp/";
const ADMIN_UIDS = ["Ay6VCS8HTgM3RqjDYZ0wKdHrSKz1", "GvVhAmT56GZjsWrl1YRaStB81im1"];
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const FROM_EMAIL = defineSecret("FROM_EMAIL");
const GO_RECEIPT_MISSING_EMAIL = "メールアドレス未登録";
const GO_RECEIPT_PAID_STATUSES = new Set(["confirmed", "paid", "preparing", "shipped"]);
const NOTIF_KEEP_MS = 30 * 86400000;
const expireAt = () => admin.firestore.Timestamp.fromMillis(Date.now() + NOTIF_KEEP_MS);

function getResendCredentials() {
  const apiKey = String(RESEND_API_KEY.value() || "").trim();
  const from = String(FROM_EMAIL.value() || "").trim();
  return apiKey && from ? { apiKey, from } : null;
}

function logResendSkipped(flow, details = {}) {
  logger.info("Resend email skipped because email configuration is missing", {
    flow,
    ...details
  });
}

function inboxCategory({ type, link, text, title }) {
  const linkType = String(link && link.k || "").toLowerCase();
  const notificationType = String(type || "").toLowerCase();
  const blob = `${title || ""} ${text || ""}`;
  if (linkType === "go" || linkType === "go_order" || linkType === "order"
    || notificationType === "go_order" || notificationType === "order"
    || /\bGO-[A-Z0-9]{4,}\b/i.test(blob)) return "notice";
  if (link && link.k === "autogo") return "autogo";
  if ((link && link.k === "trade") || type === "trade") return "trade";
  if (/Auto-GO/i.test(blob)) return "autogo";
  return "notice";
}

function notifMillis(value) {
  if (typeof value === "number") return value;
  if (value && typeof value.toMillis === "function") return value.toMillis();
  if (value && typeof value.seconds === "number") return value.seconds * 1000;
  return 0;
}

async function mirrorInbox(uid, item) {
  if (!uid || !item || isAutoGoDummyUid(uid)) return;
  const ref = db.collection("users").doc(uid);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    let list = snap.exists && Array.isArray(snap.data().notifications) ? snap.data().notifications.slice() : [];
    list = list.filter((n) => {
      const t = notifMillis(n && n.createdAt);
      return !t || now - t < NOTIF_KEEP_MS;
    });
    const row = {
      id: item.id,
      text: String(item.text || ""),
      type: item.type || "info",
      title: item.title || "",
      category: item.category,
      link: item.link || null,
      purchaseUrl: item.link && item.link.purchaseUrl ? String(item.link.purchaseUrl) : null,
      target: item.link && item.link.k === "autogo"
        ? { type: "autogo", id: String(item.link.id || "") }
        : item.link && item.link.k === "trade"
          ? { type: "trade", id: String(item.link.id || "") }
          : null,
      read: false,
      createdAt: now
    };
    const idx = row.id ? list.findIndex((n) => n && n.id === row.id) : -1;
    if (idx >= 0) list[idx] = row;
    else list.unshift(row);
    if (list.length > 300) list.length = 300;
    tx.set(ref, { notifications: list }, { merge: true });
  });
}

function addFcmToken(records, value, tokenRef, uid) {
  const token = typeof value === "string" ? value.trim() : "";
  if (!token) return;
  const record = records.get(token) || { token, refs: [], uids: [] };
  if (tokenRef && !record.refs.some((ref) => ref.path === tokenRef.path)) {
    record.refs.push(tokenRef);
  }
  if (uid && !record.uids.includes(uid)) record.uids.push(uid);
  records.set(token, record);
}

function addUserFcmTokens(records, userData, uid) {
  const data = userData || {};
  addFcmToken(records, data.fcmToken, null, uid);
  if (Array.isArray(data.fcmTokens)) {
    data.fcmTokens.forEach((value) =>
      addFcmToken(records, typeof value === "string" ? value : value && (value.token || value.fcmToken), null, uid)
    );
  }
}

function addTokenDocuments(records, tokenDocs) {
  tokenDocs.forEach((doc) => {
    const data = doc.data() || {};
    const userRef = doc.ref.parent.parent;
    const uid = userRef && userRef.id;
    addFcmToken(records, doc.id, doc.ref, uid);
    addFcmToken(records, data.token, doc.ref, uid);
    addFcmToken(records, data.fcmToken, doc.ref, uid);
    if (Array.isArray(data.fcmTokens)) {
      data.fcmTokens.forEach((value) =>
        addFcmToken(records, typeof value === "string" ? value : value && (value.token || value.fcmToken), doc.ref, uid)
      );
    }
  });
}

async function getFcmTokenRecords(uid) {
  const userRef = db.collection("users").doc(uid);
  const [userSnap, ...tokenSnaps] = await Promise.all([
    userRef.get(),
    ...["tokens", "fcmTokens"].map((collectionName) => userRef.collection(collectionName).get())
  ]);
  const records = new Map();
  if (userSnap.exists) addUserFcmTokens(records, userSnap.data(), uid);
  tokenSnaps.forEach((tokensSnap) => addTokenDocuments(records, tokensSnap.docs));
  console.log("FCM token lookup", {
    uid,
    userDocumentExists: userSnap.exists,
    rootTokenPresent: userSnap.exists && !!(userSnap.data() || {}).fcmToken,
    tokenDocumentCount: tokenSnaps.reduce((count, snap) => count + snap.size, 0),
    tokenCount: records.size
  });
  return Array.from(records.values());
}

async function getAllFcmTokenRecords(userDocs) {
  const records = new Map();
  userDocs.forEach((userDoc) => addUserFcmTokens(records, userDoc.data(), userDoc.id));
  const tokenSnapshots = await Promise.all(
    ["tokens", "fcmTokens"].map((collectionName) => db.collectionGroup(collectionName).get())
  );
  tokenSnapshots.forEach((tokensSnap) => {
    addTokenDocuments(records, tokensSnap.docs.filter((doc) =>
      doc.ref.parent.parent && doc.ref.parent.parent.parent &&
      doc.ref.parent.parent.parent.id === "users"
    ));
  });
  return Array.from(records.values());
}

async function removeInvalidFcmToken(record) {
  const deletes = record.refs.map((ref) => ref.delete().catch((error) => {
    console.warn("FCM token document cleanup failed:", error.code || error.message);
  }));
  record.uids.forEach((uid) => {
    const userRef = db.collection("users").doc(uid);
    deletes.push(db.runTransaction(async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) return;
      const user = userSnap.data() || {};
      const update = {};
      if (user.fcmToken === record.token) update.fcmToken = FV.delete();
      if (Array.isArray(user.fcmTokens)) {
        const remainingTokens = user.fcmTokens.filter((token) =>
          (typeof token === "string" ? token : token && (token.token || token.fcmToken)) !== record.token
        );
        if (remainingTokens.length !== user.fcmTokens.length) update.fcmTokens = remainingTokens;
      }
      if (Object.keys(update).length) tx.update(userRef, update);
    }));
  });
  await Promise.all(deletes);
}

async function sendPushToTokenRecords(records, title, body, link, notificationId) {
  if (!records.length) return { tokenCount: 0, successCount: 0, failureCount: 0, errors: [] };
  const url = link && link.url
    ? String(link.url)
    : link && link.k === "trade"
      ? SITE + "?trade=" + link.id
      : link && link.k === "autogo"
        ? SITE + "?tab=autogo&goId=" + encodeURIComponent(link.id)
        : SITE;
  const pushBody = link && link.purchaseUrl
    ? `購入URL: ${String(link.purchaseUrl)}（10時間以内に購入登録してください）`
    : String(body).slice(0, 200);
  const notificationTitle = String(title || "ILLIT Trade").slice(0, 100);
  const notificationBody = pushBody.slice(0, 200);
  const tag = link && link.k === "autogo"
    ? `${String(link.id || "autogo")}_${String(notificationId || randomUUID())}`
    : link && link.id ? String(link.id) : "general";
  let successCount = 0;
  let failureCount = 0;
  const errors = [];

  for (let offset = 0; offset < records.length; offset += 500) {
    const batch = records.slice(offset, offset + 500);
    const result = await admin.messaging().sendEachForMulticast({
      tokens: batch.map((record) => record.token),
      notification: { title: notificationTitle, body: notificationBody },
      data: {
        title: notificationTitle,
        body: notificationBody,
        url,
        ...(link && link.k === "autogo" && link.id
          ? { type: "auto_go", goId: String(link.id) }
          : {}),
        tag
      },
      webpush: {
        headers: { Urgency: "high", TTL: "86400" },
        notification: {
          title: notificationTitle,
          body: notificationBody,
          icon: SITE + "icon-192.png",
          badge: SITE + "icon-192.png",
          tag
        },
        fcmOptions: { link: url }
      },
      apns: {
        headers: { "apns-priority": "10", "apns-push-type": "alert" },
        payload: {
          aps: {
            alert: { title: notificationTitle, body: notificationBody },
            sound: "default"
          }
        }
      }
    });
    successCount += result.successCount;
    failureCount += result.failureCount;
    const cleanup = [];
    result.responses.forEach((response, index) => {
      if (response.success) return;
      const code = response.error && response.error.code || "unknown";
      errors.push(code);
      if (/registration-token-not-registered|invalid-registration-token/.test(code)) {
        cleanup.push(removeInvalidFcmToken(records[offset + index]));
      }
    });
    await Promise.all(cleanup);
  }

  if (failureCount) console.warn("FCM push delivery failures:", errors);
  return {
    tokenCount: records.length,
    successCount,
    failureCount,
    errors
  };
}

// Test and event notifications share token discovery and the same Web Push payload.
async function push(uid, title, body, link, notificationId) {
  if (!uid) {
    console.log("FCM notification skipped", {
      targetUid: null,
      tokenCount: 0,
      skipReason: "missing_recipient",
      title
    });
    return { tokenCount: 0, successCount: 0, failureCount: 0, errors: [] };
  }
  const records = await getFcmTokenRecords(uid);
  const skipReason = records.length ? null : "no_registered_tokens";
  console.log("FCM notification routing", {
    targetUid: uid,
    tokenCount: records.length,
    skipReason,
    title
  });
  if (!records.length) return { tokenCount: 0, successCount: 0, failureCount: 0, errors: [] };
  const result = await sendPushToTokenRecords(records, title, body, link, notificationId);
  console.log("FCM notification delivery", {
    targetUid: uid,
    tokenCount: result.tokenCount,
    successCount: result.successCount,
    failureCount: result.failureCount,
    skipReason: result.successCount ? null : "delivery_failed",
    errors: result.errors,
    title
  });
  return result;
}

exports.sendTestPush = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  assertAdmin(request);
  console.info("FCM test push started");
  const result = await push(
    request.auth.uid,
    "テスト通知",
    "FCM のテスト通知です。受信できています。",
    { url: SITE }
  );
  if (!result.successCount) {
    console.error("FCM test push failed:", {
      tokenCount: result.tokenCount,
      failureCount: result.failureCount,
      errors: result.errors
    });
    const message = result.tokenCount === 0
      ? "No FCM tokens are registered for this account"
      : "FCM could not deliver the test notification";
    throw new HttpsError("failed-precondition", message, {
      reason: result.tokenCount === 0 ? "no-tokens" : "delivery-failed",
      tokenCount: result.tokenCount,
      failureCount: result.failureCount,
      errors: result.errors
    });
  }
  console.info("FCM test push completed", {
    tokenCount: result.tokenCount,
    successCount: result.successCount,
    failureCount: result.failureCount,
    errors: result.errors
  });
  return result;
});

// アプリ内通知（サブコレクション）＋必要なら通知欄へコピー＋プッシュ
async function notify(uid, { id, text, type = "info", link = null, title = "ILLIT Trade", once = false, guardTradeId = null, sentFlag = null, push: sendPush = true }) {
  const category = inboxCategory({ type, link, text, title });
  const isAutoGo = category === "autogo";
  const createOnce = once || isAutoGo;
  if (!uid || isAutoGoDummyUid(uid)) {
    console.log("FCM notification skipped", {
      targetUid: uid || null,
      tokenCount: 0,
      skipReason: uid ? "dummy_uid" : "missing_recipient",
      title
    });
    if (isAutoGo) {
      console.info("Auto-GO notification skipped", {
        uid: uid || null,
        title,
        reason: uid ? "dummy_uid" : "missing_recipient"
      });
    }
    return;
  }
  const col = db.collection("users").doc(uid).collection("notifications");
  const ref = id ? col.doc(id) : col.doc();
  const notification = {
    text, type, title, link, category, read: false, createdAt: FV.serverTimestamp(), expireAt: expireAt()
  };
  if (createOnce) {
    const created = await db.runTransaction(async (tx) => {
      const [existing, tradeSnap] = await Promise.all([
        tx.get(ref),
        guardTradeId ? tx.get(db.collection("trades").doc(guardTradeId)) : Promise.resolve(null)
      ]);
      if (existing.exists) return false;
      if (guardTradeId) {
        if (!tradeSnap.exists || !isActiveTradeStatus(tradeSnap.data().status)) return false;
        const trade = tradeSnap.data();
        if (sentFlag && (
          trade[sentFlag] === true ||
          trade.isSell !== true ||
          trade.isBuy === true ||
          trade.ownerId !== uid ||
          !trade.applicantId ||
          trade.applicantId === uid ||
          trade.cancelRequest ||
          trade.cancelledBy ||
          trade.adminCancelled
        )) return false;
        if (sentFlag) {
          tx.update(db.collection("trades").doc(guardTradeId), {
            [sentFlag]: true,
            [`${sentFlag}At`]: FV.serverTimestamp()
          });
        }
      }
      tx.create(ref, notification);
      return true;
    });
    if (!created) {
      console.log("FCM notification skipped", {
        targetUid: uid,
        tokenCount: null,
        skipReason: "already_exists_or_guard_failed",
        title
      });
      if (isAutoGo) console.info("Auto-GO notification skipped", { uid, id: id || null, title, reason: "already_exists_or_guard_failed" });
      return;
    }
  } else {
    await ref.set(notification);
  }
  if (isAutoGo) console.info("Auto-GO notification queued", { uid, id: id || ref.id, title });
  const shouldMirror = category === "autogo" || (category === "trade" && !(link && link.k));
  if (shouldMirror) {
    await mirrorInbox(uid, { id: id || ref.id, text, type, link, title, category }).catch((e) => console.warn("inbox mirror", e));
  }
  if (sendPush === false) {
    console.log("FCM notification skipped", {
      targetUid: uid,
      tokenCount: null,
      skipReason: "push_disabled",
      title
    });
    return;
  }
  try {
    const result = await push(uid, title, text, link, id || ref.id);
    if (!result.successCount) {
      console.warn(isAutoGo ? "Auto-GO push was not delivered" : "FCM push was not delivered", {
        uid,
        title,
        reason: result.tokenCount === 0 ? "no_registered_tokens" : "delivery_failed",
        tokenCount: result.tokenCount,
        failureCount: result.failureCount,
        errors: result.errors
      });
    } else if (isAutoGo) {
      console.info("Auto-GO push delivered", {
        uid,
        title,
        tokenCount: result.tokenCount,
        successCount: result.successCount,
        failureCount: result.failureCount
      });
    }
  } catch (e) {
    console.log("FCM notification skipped", {
      targetUid: uid,
      tokenCount: null,
      skipReason: "token_lookup_or_send_error",
      error: e && (e.code || e.message) || String(e),
      title
    });
    console.warn(isAutoGo ? "Auto-GO push error" : "push error", { uid, title, error: e && (e.code || e.message) || e });
  }
}

exports.onUserNotificationsWritten = onDocumentWritten("users/{uid}", async (event) => {
  const before = event.data.before.exists ? event.data.before.data() || {} : {};
  const after = event.data.after.exists ? event.data.after.data() || {} : {};
  const existingIds = new Set(
    (Array.isArray(before.notifications) ? before.notifications : [])
      .map((item) => item && typeof item.id === "string" ? item.id : "")
      .filter(Boolean)
  );
  const added = (Array.isArray(after.notifications) ? after.notifications : [])
    .filter((item) => item && typeof item.id === "string" && item.id && !existingIds.has(item.id));

  for (const item of added) {
    const uid = event.params.uid;
    const targetType = item.target && item.target.type;
    if (targetType === "trade") {
      console.info("FCM notification skipped", {
        event: "onUserNotificationsWritten",
        targetUid: uid,
        notificationId: item.id,
        skipReason: "trade_notification_handled_by_trade_trigger"
      });
      continue;
    }

    const notificationRef = db.collection("users").doc(uid).collection("notifications").doc(item.id);
    if ((await notificationRef.get()).exists) {
      console.info("FCM notification skipped", {
        event: "onUserNotificationsWritten",
        targetUid: uid,
        notificationId: item.id,
        skipReason: "server_notification_already_handled"
      });
      continue;
    }

    if (typeof item.text !== "string" || !item.text.trim()) {
      console.warn("FCM notification skipped", {
        event: "onUserNotificationsWritten",
        targetUid: uid,
        notificationId: item.id,
        skipReason: "missing_notification_text"
      });
      continue;
    }

    const target = item.target;
    const link = item.link || (target && target.type && target.id
      ? target.type === "post"
        ? { url: SITE + "?post=" + encodeURIComponent(target.id) }
        : { k: target.type, id: target.id }
      : null);
    const result = await push(uid, item.title || "ILLIT Trade", item.text, link, item.id);
    if (!result.successCount) {
      console.warn("FCM push was not delivered", {
        event: "onUserNotificationsWritten",
        uid,
        notificationId: item.id,
        reason: result.tokenCount === 0 ? "no_registered_tokens" : "delivery_failed",
        tokenCount: result.tokenCount,
        failureCount: result.failureCount,
        errors: result.errors
      });
    }
  }
});

exports.onNotificationRequestCreated = onDocumentCreated(
  "users/{uid}/notification_requests/{requestId}",
  async (event) => {
    const requestRef = event.data.ref;
    const requestData = event.data.data() || {};
    const { uid, requestId } = event.params;
    const senderId = requestData.senderId;
    let text = "";
    let title = "ILLIT Trade";
    let type = "info";
    let link = null;
    let target = null;

    if (requestData.source === "admin") {
      if (!ADMIN_UIDS.includes(senderId) ||
          requestData.type !== "admin" ||
          typeof requestData.text !== "string" ||
          !requestData.text.trim() ||
          requestData.text.length > 300 ||
          typeof requestData.title !== "string" ||
          requestData.title.length > 100) {
        console.warn("Notification request rejected", { uid, requestId, reason: "invalid_admin_request" });
        return;
      }
      text = requestData.text.trim();
      title = requestData.title || title;
      type = "admin";
    } else if (requestData.source === "card_watch") {
      const { postId, cardId } = requestData;
      if (typeof senderId !== "string" ||
          typeof postId !== "string" ||
          typeof cardId !== "string" ||
          requestId !== `${postId}_${senderId}` ||
          uid === senderId) {
        console.warn("Notification request rejected", { uid, requestId, reason: "invalid_card_watch_request" });
        return;
      }

      const [postSnap, watcherSnap] = await Promise.all([
        db.collection("posts").doc(postId).get(),
        db.collection("cardWatchers").doc(cardId).collection("users").doc(uid).get()
      ]);
      const post = postSnap.exists ? postSnap.data() || {} : {};
      if (!postSnap.exists ||
          !watcherSnap.exists ||
          post.userId !== senderId ||
          post.catalogCardId !== cardId) {
        console.warn("Notification request rejected", { uid, requestId, reason: "card_watch_source_mismatch" });
        return;
      }

      text = `「${String(post.catalogCardName || post.give || "トレカ").slice(0, 100)}」が出品されました`;
      title = "ウォッチ中のカードが出品されました";
      type = "card_list";
      link = { url: SITE + "?post=" + encodeURIComponent(postId) };
      target = { type: "post", id: postId };
    } else {
      console.warn("Notification request rejected", { uid, requestId, reason: "unknown_source" });
      return;
    }

    const userRef = db.collection("users").doc(uid);
    const notificationRef = userRef.collection("notifications").doc(requestId);
    const requestSnap = await requestRef.get();
    if (requestSnap.exists && requestSnap.data().pushAttemptedAt) return;

    const category = inboxCategory({ type, link, text, title });
    const createdAtMs = Date.now();
    const notificationData = {
      text,
      type,
      title,
      category,
      link,
      target,
      read: false,
      createdAt: FV.serverTimestamp(),
      expireAt: expireAt()
    };
    const rootNotification = {
      id: requestId,
      text,
      type,
      title,
      category,
      link,
      target,
      read: false,
      createdAt: createdAtMs
    };

    const userExists = await db.runTransaction(async (tx) => {
      const [userSnap, notificationSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(notificationRef)
      ]);
      if (!userSnap.exists) return false;

      const userData = userSnap.data() || {};
      const now = Date.now();
      const list = (Array.isArray(userData.notifications) ? userData.notifications : [])
        .filter((item) => {
          const createdAt = notifMillis(item && item.createdAt);
          return !createdAt || now - createdAt < NOTIF_KEEP_MS;
        });
      const existingIndex = list.findIndex((item) => item && item.id === requestId);
      if (existingIndex >= 0) list[existingIndex] = rootNotification;
      else list.unshift(rootNotification);
      if (list.length > 300) list.length = 300;

      if (!notificationSnap.exists) tx.create(notificationRef, notificationData);
      tx.update(userRef, { notifications: list });
      return true;
    });

    if (!userExists) {
      console.warn("Notification request skipped", { uid, requestId, reason: "recipient_user_missing" });
      return;
    }

    const result = await push(uid, title, text, link, requestId);
    await requestRef.update({
      pushAttemptedAt: FV.serverTimestamp(),
      pushTokenCount: result.tokenCount,
      pushSuccessCount: result.successCount,
      pushFailureCount: result.failureCount
    });
    if (!result.successCount) {
      console.warn("Notification request push was not delivered", {
        uid,
        requestId,
        reason: result.tokenCount === 0 ? "no_registered_tokens" : "delivery_failed",
        tokenCount: result.tokenCount,
        failureCount: result.failureCount,
        errors: result.errors
      });
    }
  }
);

const autoGoEntryRef = (poolId, uid) =>
  db.collection("auto_go_pools").doc(poolId).collection("entries").doc(uid);

function resolveAutoGoEntryId(value, uid) {
  if (value === undefined || value === null || value === "") return uid;
  if (typeof value !== "string" || !value || value.length > 1500 || value.includes("/")) {
    throw new HttpsError("invalid-argument", "invalid entry id");
  }
  return value;
}

/** 非公開配送先（users/{uid}/private/shipping）を優先し、移行期間は公開profileもフォールバック */
async function loadUserShippingAddress(uid) {
  const [userSnap, shipSnap] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("users").doc(uid).collection("private").doc("shipping").get()
  ]);
  const user = userSnap.exists ? userSnap.data() : {};
  const profile = user.profile || {};
  const shipping = shipSnap.exists ? (shipSnap.data() || {}) : {};
  return {
    user,
    profile,
    name: String(shipping.name || profile.name || "").trim(),
    zip: String(shipping.zip || profile.zip || "").trim(),
    address1: String(shipping.address1 || profile.address1 || "").trim(),
    address2: String(shipping.address2 || profile.address2 || "").trim(),
    phone: String(shipping.phone || profile.phone || "").trim(),
    xId: String(profile.xId || profile.twitter || profile.xUsername || "").trim().replace(/^@/, "")
  };
}

async function clearTradeShippingCollection(tradeId) {
  if (!tradeId) return;
  try {
    const snap = await db.collection("trades").doc(tradeId).collection("shipping").get();
    if (snap.empty) return;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (e) {
    console.warn("clearTradeShippingCollection", tradeId, e);
  }
}

function timestampMillis(value) {
  if (value && typeof value.toMillis === "function") return value.toMillis();
  return Number(value) || 0;
}

function jstDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function jstDate(date = new Date()) {
  const parts = jstDateParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function appendPointHistory(history, points, type, description, at = Date.now()) {
  return [...(Array.isArray(history) ? history : []), { points, type, description, at }].slice(-100);
}

async function recordAutoGoPenalty(uid, poolId) {
  const userRef = db.collection("users").doc(uid);
  const penaltyId = `autogo_${poolId}`;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const user = snap.exists ? snap.data() : {};
    const now = Date.now();
    const monthAgo = now - 30 * 24 * 60 * 60 * 1000;
    const history = (Array.isArray(user.cancelHistory) ? user.cancelHistory : [])
      .filter((item) => Number(item.at) >= monthAgo);
    if (history.some((item) => item.tradeId === penaltyId)) return;
    history.push({ tradeId: penaltyId, at: now });
    tx.set(userRef, { cancelHistory: history }, { merge: true });
  });
}

function isAutoGoTestPool(pool) {
  if (!pool) return false;
  if (pool.isTest === true || pool.testTag === "[TEST]") return true;
  return /^\[TEST\]/i.test(String(pool.title || ""));
}

function isAutoGoDummyUid(uid) {
  return typeof uid === "string" && uid.startsWith("dummy_");
}

function buildAutoGoDummyAddress(seq) {
  const presets = [
    { zip: "150-0001", prefecture: "東京都", city: "渋谷区", address1: "東京都渋谷区神宮前1-19-11", address2: "パークサイド渋谷 302", name: "山田 花子", phone: "090-1111-2222" },
    { zip: "530-0001", prefecture: "大阪府", city: "大阪市北区", address1: "大阪府大阪市北区梅田3-1-3", address2: "グランフロントレジデンス 805", name: "佐藤 美咲", phone: "080-2222-3333" },
    { zip: "460-0008", prefecture: "愛知県", city: "名古屋市中区", address1: "愛知県名古屋市中区栄3-15-33", address2: "栄セントラルハイツ 401", name: "鈴木 結衣", phone: "090-3333-4444" },
    { zip: "810-0001", prefecture: "福岡県", city: "福岡市中央区", address1: "福岡県福岡市中央区天神2-11-1", address2: "天神タワーマンション 1204", name: "高橋 陽菜", phone: "080-4444-5555" },
    { zip: "220-0011", prefecture: "神奈川県", city: "横浜市西区", address1: "神奈川県横浜市西区高島2-18-1", address2: "ベイサイドコート 506", name: "伊藤 凛", phone: "090-5555-6666" },
    { zip: "060-0005", prefecture: "北海道", city: "札幌市中央区", address1: "北海道札幌市中央区北5条西2-5", address2: "ステラレジデンス 702", name: "渡辺 葵", phone: "080-6666-7777" }
  ];
  const n = Math.max(1, Number(seq) || 1);
  const p = presets[(n - 1) % presets.length];
  return {
    zip: p.zip,
    prefecture: p.prefecture,
    city: p.city,
    address1: p.address1,
    address2: p.address2,
    name: `${p.name}（ダミー#${n}）`,
    phone: p.phone,
    fullAddress: `${p.address1} ${p.address2}`
  };
}

async function writeAutoGoAuditLog(poolId, entry) {
  if (!poolId || !entry) return;
  const payload = {
    ...entry,
    poolId,
    createdAt: FV.serverTimestamp()
  };
  const poolLog = db.collection("auto_go_pools").doc(poolId).collection("auditLogs").doc();
  const globalLog = db.collection("auditLogs").doc();
  await Promise.all([
    poolLog.set(payload),
    globalLog.set(payload)
  ]);
}

function poolMemberList(pool) {
  if (Array.isArray(pool.members) && pool.members.length) return pool.members.slice();
  if (Array.isArray(pool.memberNames) && pool.memberNames.length) return pool.memberNames.slice();
  return [];
}

function shuffleArray(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

async function confirmAutoGoEntry(poolId, uid, poolData, entryRef) {
  const now = Date.now();
  const deadlineAt = admin.firestore.Timestamp.fromMillis(now + 10 * 60 * 60 * 1000);
  const confirmed = await db.runTransaction(async (tx) => {
    const [poolSnap, entrySnap] = await Promise.all([
      tx.get(db.collection("auto_go_pools").doc(poolId)),
      tx.get(entryRef)
    ]);
    if (!poolSnap.exists || !entrySnap.exists) return false;
    const pool = poolSnap.data();
    const entry = entrySnap.data();
    if (!["active", "activating"].includes(pool.status) || entry.status !== "reserved") return false;
    tx.update(entryRef, {
      status: "confirmed",
      purchaseIssuedAt: FV.serverTimestamp(),
      purchaseDeadlineAt: deadlineAt
    });
    return true;
  });
  if (!confirmed) return;
  // テストプール／ダミーUIDには本番ユーザー向けプッシュを飛ばさない（管理者監査のみ）
  if (isAutoGoDummyUid(uid)) {
    await writeAutoGoAuditLog(poolId, {
      action: "test_confirm_skipped_push",
      uid,
      title: poolData.title || "",
      actorUid: "system"
    }).catch(() => {});
    return;
  }
  await notify(uid, {
    id: `autogo_purchase_${poolId}_${entryRef.id}`,
    text: `「${poolData.title || "Auto-GO"}」が成立しました。10時間以内に対象商品を購入し、購入日時と商品名が確認できる画面を登録してください。購入URL: ${poolData.purchaseUrl || SITE}`,
    type: "success",
    link: { k: "autogo", id: poolId, purchaseUrl: poolData.purchaseUrl || SITE },
    title: "⚡ Auto-GO共同購入成立"
  });
}


function isAutoGoRecruitmentEnded(pool, nowMs = Date.now()) {
  if (!pool) return false;
  if (pool.recruitmentClosedAt) return true;
  if (pool.recruitEndAt) {
    const endMs = timestampMillis(pool.recruitEndAt);
    if (endMs > 0 && endMs <= nowMs) return true;
  }
  return false;
}

function autoGoPoolTitle(pool) {
  return String((pool && pool.title) || "Auto-GO").trim() || "Auto-GO";
}

function autoGoMinimumCount(pool) {
  return Number((pool && (pool.minThreshold || pool.minParticipants)) || 20);
}

/**
 * 募集期限までに最小催行人数未達 → 不成立キャンセル＋主催者/参加者へ通知（冪等）。
 * Cloud Functions の定期スケジュールから確実に実行し、アプリを閉じているユーザーにも届ける。
 */
async function cancelAutoGoPoolForInsufficientParticipants(poolRef, poolId, poolSnapshot, nowMs = Date.now()) {
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(poolRef);
    if (!snap.exists) return null;
    const current = snap.data() || {};
    if (current.cancelNotified === true) return null;

    const minimum = autoGoMinimumCount(current);
    const total = Number(current.totalCount || 0);
    const recruitingEnded = isAutoGoRecruitmentEnded(current, nowMs);

    if (current.status === "recruiting") {
      if (!recruitingEnded || total >= minimum) return null;
      tx.update(poolRef, {
        status: "cancelled",
        cancelledAt: FV.serverTimestamp(),
        cancellationReason: "minimum_not_reached",
        cancelNotified: true,
        cancelNotifiedAt: FV.serverTimestamp()
      });
      return current;
    }

    // 既にキャンセル済みだが通知フラグが無い場合の補修（重複は cancelNotified / notify once で防止）
    if (current.status === "cancelled" &&
        (current.cancellationReason === "minimum_not_reached" || recruitingEnded) &&
        total < minimum) {
      tx.update(poolRef, {
        cancellationReason: current.cancellationReason || "minimum_not_reached",
        cancelNotified: true,
        cancelNotifiedAt: FV.serverTimestamp()
      });
      return current;
    }

    return null;
  });

  if (!claimed) return { cancelled: false, notified: 0 };

  const poolTitle = autoGoPoolTitle(claimed);
  const entries = await poolRef.collection("entries").get();
  const writer = db.bulkWriter();
  const memberRecipients = [];
  entries.docs.forEach((entryDoc) => {
    const data = entryDoc.data() || {};
    if (data.status !== "cancelled") {
      writer.update(entryDoc.ref, {
        status: "cancelled",
        cancellationReason: "minimum_not_reached"
      });
    }
    const uid = String(data.uid || entryDoc.id || "").trim();
    if (!uid || isAutoGoDummyUid(uid) || data.isDummy === true) return;
    memberRecipients.push({ uid, entryId: entryDoc.id });
  });
  await writer.close();

  const hostUid = String(claimed.createdBy || poolSnapshot?.createdBy || "").trim();
  const jobs = [];

  if (hostUid && !isAutoGoDummyUid(hostUid)) {
    jobs.push(notify(hostUid, {
      id: `autogo_cancel_host_${poolId}`,
      title: "【Auto-GO不成立】募集期限終了のお知らせ",
      text: `「${poolTitle}」は締切までに必要人数に達しなかったため自動キャンセルとなりました。`,
      type: "info",
      link: { k: "autogo", id: poolId },
      once: true
    }));
  }

  memberRecipients.forEach(({ uid, entryId }) => {
    jobs.push(notify(uid, {
      id: `autogo_cancel_member_${poolId}_${entryId}`,
      title: "【Auto-GOキャンセル】参加中の共同購入が不成立となりました",
      text: `参加していた「${poolTitle}」は締切までに人数が満たなかったため自動キャンセルとなりました。`,
      type: "info",
      link: { k: "autogo", id: poolId },
      once: true
    }));
  });

  const results = await Promise.allSettled(jobs);
  const notified = results.filter((result) => result.status === "fulfilled").length;
  console.info("Auto-GO insufficient-participant cancel notified", {
    poolId,
    hostUid: hostUid || null,
    memberCount: memberRecipients.length,
    notified
  });
  return { cancelled: true, notified };
}

async function activateAutoGoPool(poolId) {
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const now = Date.now();
  const deadlineAt = admin.firestore.Timestamp.fromMillis(now + 10 * 60 * 60 * 1000);
  const shouldActivate = await db.runTransaction(async (tx) => {
    const snap = await tx.get(poolRef);
    if (!snap.exists) return false;
    const pool = snap.data();
    if (pool.status === "active") return false;
    if (!["recruiting", "activating"].includes(pool.status)) return false;
    const minCount = Number(pool.minThreshold || pool.minParticipants || 20);
    if (Number(pool.totalCount || 0) < minCount) return false;
    if (pool.status === "recruiting") {
      tx.update(poolRef, {
        status: "activating",
        purchaseIssuedAt: FV.serverTimestamp(),
        purchaseDeadlineAt: deadlineAt
      });
    }
    return true;
  });
  if (!shouldActivate) return;

  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) return;
  const poolData = poolSnap.data();
  const entries = await poolRef.collection("entries").where("status", "==", "reserved").get();
  await Promise.all(entries.docs.map((entry) =>
    confirmAutoGoEntry(poolId, String(entry.data().uid || entry.id), poolData, entry.ref)));
  await poolRef.update({ status: "active", activatedAt: FV.serverTimestamp() });
}

exports.closeAutoGoRecruitmentNow = onCall({ cors: true }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const poolId = String(request.data?.poolId || "").trim();
  if (!poolId) throw new HttpsError("invalid-argument", "poolId required");
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const snap = await poolRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "pool not found");
  const pool = snap.data();
  if (!isAutoGoRecruitmentEnded(pool, Date.now())) {
    return { ok: false, reason: "not_ended" };
  }
  const minimum = autoGoMinimumCount(pool);
  if (["recruiting", "activating"].includes(pool.status) && Number(pool.totalCount || 0) >= minimum) {
    await poolRef.update({ recruitmentClosedAt: pool.recruitmentClosedAt || FV.serverTimestamp() });
    await activateAutoGoPool(poolId);
  } else if (pool.status === "recruiting" && Number(pool.totalCount || 0) < minimum) {
    await cancelAutoGoPoolForInsufficientParticipants(poolRef, poolId, pool, Date.now());
  }
  const latestSnap = await poolRef.get();
  const latestPool = latestSnap.data() || pool;
  if (latestPool.status === "active") {
    if (!latestPool.recruitmentClosedAt) {
      await poolRef.update({ recruitmentClosedAt: FV.serverTimestamp() });
    }
  }
  return { ok: true };
});

exports.onAutoGoPoolUpdated = onDocumentUpdated("auto_go_pools/{poolId}", async (event) => {
  const pool = event.data.after.data();
  if (!pool) return;
  const minimum = autoGoMinimumCount(pool);
  if (Number(pool.totalCount || 0) >= minimum && ["recruiting", "activating"].includes(pool.status) && isAutoGoRecruitmentEnded(pool)) {
    await activateAutoGoPool(event.params.poolId);
  } else if (pool.status === "recruiting" && Number(pool.totalCount || 0) < minimum && isAutoGoRecruitmentEnded(pool) && pool.cancelNotified !== true) {
    await cancelAutoGoPoolForInsufficientParticipants(event.data.after.ref, event.params.poolId, pool, Date.now());
  } else if (pool.status === "active" && isAutoGoRecruitmentEnded(pool)) {
    if (!pool.recruitmentClosedAt) {
      await event.data.after.ref.update({ recruitmentClosedAt: FV.serverTimestamp() });
    }
    const reservedEntries = await event.data.after.ref.collection("entries")
      .where("status", "==", "reserved").get();
    await Promise.all(reservedEntries.docs.map((entryDoc) => {
      const entry = entryDoc.data() || {};
      return confirmAutoGoEntry(
        event.params.poolId,
        String(entry.uid || entryDoc.id),
        pool,
        entryDoc.ref
      );
    }));
  }
});

exports.onAutoGoEntryCreated = onDocumentCreated(
  "auto_go_pools/{poolId}/entries/{uid}",
  async (event) => {
    const poolRef = db.collection("auto_go_pools").doc(event.params.poolId);
    const poolSnap = await poolRef.get();
    if (!poolSnap.exists) {
      console.log("FCM notification trigger skipped", {
        event: "onAutoGoEntryCreated",
        targetUid: null,
        tokenCount: null,
        skipReason: "pool_not_found",
        poolId: event.params.poolId
      });
      return;
    }
    const pool = poolSnap.data();
    const entry = event.data.data() || {};
    const uid = String(entry.uid || event.params.uid);
    console.log("FCM notification trigger", {
      event: "onAutoGoEntryCreated",
      targetUid: uid,
      tokenCount: null,
      poolId: event.params.poolId,
      entryStatus: entry.status || null,
      poolStatus: pool.status || null
    });
    const recruitEndAt = timestampMillis(pool.recruitEndAt);
    if (pool.recruitmentClosedAt || (recruitEndAt && recruitEndAt <= Date.now())) {
      const entryRef = event.data.ref;
      const cancelled = await db.runTransaction(async (tx) => {
        const [currentPool, currentEntry] = await Promise.all([tx.get(poolRef), tx.get(entryRef)]);
        if (!currentPool.exists || !currentEntry.exists || currentEntry.data().status !== "reserved") return false;
        const data = currentPool.data();
        const member = currentEntry.data().wantedMember;
        const counts = { ...(data.memberCounts || {}) };
        counts[member] = Math.max(0, (Number(counts[member]) || 0) - 1);
        tx.update(poolRef, {
          totalCount: Math.max(0, (Number(data.totalCount) || 0) - 1),
          memberCounts: counts
        });
        tx.update(entryRef, { status: "cancelled", cancellationReason: "recruitment_closed" });
        return true;
      });
      if (cancelled) await notify(uid, {
        id: `autogo_closed_${event.params.poolId}`,
        text: `「${pool.title || "Auto-GO"}」は募集期間が終了したため、新規申し込みを受け付けていません。`,
        type: "info",
        link: { k: "autogo", id: event.params.poolId },
        title: "Auto-GO募集終了"
      });
      else console.log("FCM notification trigger skipped", {
        event: "onAutoGoEntryCreated",
        targetUid: uid,
        tokenCount: null,
        skipReason: "entry_not_reserved_or_already_changed",
        poolId: event.params.poolId
      });
      return;
    }
    if (entry.status === "reserved" && !isAutoGoDummyUid(uid)) {
      const priceYen = Number(pool.unitPriceYen || pool.albumPrice || pool.purchasePrice || 0);
      const priceText = priceYen > 0
        ? `金額の目安: ¥${priceYen.toLocaleString("ja-JP")}（後で自身で購入）`
        : "金額はショップの掲載価格です（後で自身で購入）";
      await notify(uid, {
        id: `autogo_reserved_${event.params.poolId}_${event.params.uid}`,
        text: `「${pool.title || "Auto-GO"}」に仮予約しました。希望枠: ${entry.wantedMember || "未設定"}。${priceText}。最低人数に達すると企画成立し、購入URLが届きます。`,
        type: "success",
        link: { k: "autogo", id: event.params.poolId },
        title: "✅ Auto-GO予約完了"
      });
    } else if (entry.status === "reserved" && isAutoGoDummyUid(uid)) {
      console.log("FCM notification trigger skipped", {
        event: "onAutoGoEntryCreated",
        targetUid: uid,
        tokenCount: null,
        skipReason: "dummy_uid",
        poolId: event.params.poolId
      });
    }
    if (["reserved", "waitlist"].includes(entry.status) &&
        !isAutoGoDummyUid(uid) &&
        pool.createdBy && pool.createdBy !== uid) {
      await notify(String(pool.createdBy), {
        id: `autogo_entry_${event.params.poolId}_${event.params.uid}`,
        text: `「${pool.title || "Auto-GO"}」に新しい参加申込がありました。希望枠: ${entry.wantedMember || "未設定"}。`,
        type: "info",
        link: { k: "autogo", id: event.params.poolId },
        title: "⚡ Auto-GO新規参加申込"
      });
    }
    if ((pool.status === "active" || pool.status === "activating") && isAutoGoRecruitmentEnded(pool)) {
      await confirmAutoGoEntry(event.params.poolId, uid, pool, event.data.ref);
    } else if (entry.status !== "reserved") {
      console.log("FCM notification trigger skipped", {
        event: "onAutoGoEntryCreated",
        targetUid: uid,
        tokenCount: null,
        skipReason: "entry_status_not_notifiable",
        poolId: event.params.poolId
      });
    }
  }
);

exports.onAutoGoArrivalOrRevealRegistered = onDocumentUpdated(
  "auto_go_pools/{poolId}/entries/{uid}",
  async (event) => {
    const before = event.data.before.data() || {};
    const after = event.data.after.data() || {};
    const arrivalJustReported = before.status !== "arrived" && after.status === "arrived";
    const revealJustRegistered = !before.revealedAt && !!after.revealedAt;
    const purchaseJustReported = before.status !== "purchased" && after.status === "purchased";
    const delayJustReported = !before.delayReportedAt && !!after.delayReportedAt;
    const shipmentJustRegistered = !before.shippedAt && !!after.shippedAt;
    const matchJustRegistered = before.status !== "matched" && after.status === "matched";
    const arrivalTimestampJustSet =
      (!timestampMillis(before.arrivedAt) && timestampMillis(after.arrivedAt) > 0) ||
      (!timestampMillis(before.albumReceivedAt) && timestampMillis(after.albumReceivedAt) > 0);
    if (!arrivalJustReported && !arrivalTimestampJustSet && !revealJustRegistered && !purchaseJustReported &&
        !delayJustReported && !shipmentJustRegistered && !matchJustRegistered) {
      console.log("FCM notification trigger skipped", {
        event: "onAutoGoArrivalOrRevealRegistered",
        targetUid: after.uid || event.params.uid,
        tokenCount: null,
        skipReason: "no_notifiable_status_transition",
        poolId: event.params.poolId,
        statusBefore: before.status || null,
        statusAfter: after.status || null
      });
      return;
    }

    const uid = String(after.uid || event.params.uid);
    console.log("FCM notification trigger", {
      event: "onAutoGoArrivalOrRevealRegistered",
      poolId: event.params.poolId,
      targetUid: uid,
      tokenCount: null,
      statusBefore: before.status || null,
      statusAfter: after.status || null,
      purchaseJustReported,
      delayJustReported,
      arrivalJustReported,
      revealJustRegistered,
      shipmentJustRegistered,
      matchJustRegistered
    });
    const poolRef = db.collection("auto_go_pools").doc(event.params.poolId);
    const poolSnap = await poolRef.get();
    const pool = poolSnap.exists ? poolSnap.data() : {};

    if ((purchaseJustReported || arrivalJustReported) && !isAutoGoDummyUid(uid)) {
      const eventLabel = purchaseJustReported ? "購入報告" : "到着報告";
      const ownerUid = String(pool.createdBy || "");
      const adminRecipients = Array.from(new Set([...ADMIN_UIDS, ownerUid]))
        .filter((recipientUid) => recipientUid && recipientUid !== uid);
      console.info("Auto-GO admin notification routing", {
        poolId: event.params.poolId,
        uid,
        ownerUid: ownerUid || null,
        event: eventLabel,
        recipientCount: adminRecipients.length,
        skippedSelf: ADMIN_UIDS.length + (ownerUid ? 1 : 0) - adminRecipients.length
      });
      await Promise.all(adminRecipients.map((adminUid) => notify(adminUid, {
        id: `autogo_${purchaseJustReported ? "purchase_report" : "arrival_report"}_${event.params.poolId}_${event.params.uid}`,
        text: `「${pool.title || "Auto-GO"}」で参加者が${eventLabel}を登録しました。運営画面で内容を確認してください。`,
        type: "admin",
        link: { k: "autogo", id: event.params.poolId },
        title: `Auto-GO${eventLabel}`
      })));
    }

    if (revealJustRegistered && !isAutoGoDummyUid(uid) &&
        pool.createdBy && pool.createdBy !== uid) {
      await notify(String(pool.createdBy), {
        id: `autogo_reveal_report_${event.params.poolId}_${event.params.uid}`,
        text: `「${pool.title || "Auto-GO"}」で参加者が商品内容を登録しました。`,
        type: "info",
        link: { k: "autogo", id: event.params.poolId },
        title: "⚡ Auto-GO商品内容の登録"
      });
    }

    if (arrivalJustReported || arrivalTimestampJustSet) {
      const result = await tryStartAutoGoArrivalWindow(event.params.poolId, {});
      if (!result.started) {
        console.info("Auto-GO arrival countdown status", {
          poolId: event.params.poolId,
          arrivalCount: result.arrivalCount || 0,
          needed: result.need || 0,
          deadlineAtMs: result.revealDeadlineAtMs || null
        });
      }
      if (result.started && arrivalJustReported) {
      const members = await poolRef.collection("entries").get();
      await Promise.all(members.docs
        .filter((entry) => entry.data().status !== "cancelled" &&
          !isAutoGoDummyEntry(entry.data(), entry.data().uid || entry.id))
        .map((entry) => notify(String(entry.data().uid || entry.id), {
          id: `autogo_arrival_deadline_${event.params.poolId}`,
          text: `「${pool.title || "Auto-GO"}」で5件の到着報告が完了しました。96時間後に自動マッチングします。`,
          type: "info",
          link: { k: "autogo", id: event.params.poolId },
          title: "📦 Auto-GO自動マッチング開始"
        })));
      }
    }

    if (!revealJustRegistered) return;
    const entriesSnap = await poolRef.collection("entries").get();
    if (!poolSnap.exists || poolSnap.data().matchingClosedAt) return;
    const activeEntries = entriesSnap.docs.filter((entry) =>
      ["reserved", "confirmed", "purchased", "arrived", "delayed", "waiting_match", "self_pulled", "matched"]
        .includes(entry.data().status)
    );
    if (activeEntries.length > 0 && activeEntries.every((entry) => !!entry.data().revealedAt)) {
      await closeAutoGoRevealWindow(
        event.params.poolId,
        poolRef,
        poolSnap.data(),
        { closeMatching: true }
      );
    }
  }
);

function isAutoGoDummyEntry(entry, uid) {
  if (entry && entry.isDummy === true) return true;
  return isAutoGoDummyUid(uid);
}

/**
 * マッチング用の宛先。
 * ダミーは users/{uid} を作らないので、住所が無ければテスト用の宛先を使う。
 * 実ユーザーは住所が欠けていても捏造しない。
 */
async function resolveAutoGoMatchAddress(entry) {
  const loaded = await loadUserShippingAddress(entry.id);
  if (loaded.name && loaded.zip && loaded.address1) {
    return loaded;
  }
  if (isAutoGoDummyEntry(entry, entry.id)) {
    const dummyName = entry.userName || entry.displayName || "ダミー参加者";
    return {
      user: loaded.user,
      profile: loaded.profile,
      name: dummyName,
      zip: "000-0000",
      address1: "テスト用ダミー（実発送なし）",
      address2: "",
      phone: loaded.phone || "",
      xId: loaded.xId || ""
    };
  }
  return loaded;
}

function hungarianMinCostAssign(cost) {
  const n = cost.length;
  const u = [];
  const v = [];
  const p = [];
  const way = [];
  for (let i = 0; i <= n; i += 1) {
    u.push(0);
    v.push(0);
    p.push(0);
    way.push(0);
  }
  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = [];
    const used = [];
    for (let j = 0; j <= n; j += 1) {
      minv.push(Infinity);
      used.push(false);
    }
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j += 1) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j += 1) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  const assign = [];
  for (let i = 0; i < n; i += 1) assign.push(-1);
  for (let j = 1; j <= n; j += 1) {
    if (p[j] > 0) assign[p[j] - 1] = j - 1;
  }
  return assign;
}

/**
 * 発送できる人数が最大になる循環だけを返す。
 * 短い輪を先に確定すると、表示している第1希望確率より対象外が増える。
 */
function findAutoGoCycleCover(candidates) {
  const n = candidates.length;
  if (n < 2) return [];
  const skipCost = 1;
  const impossibleCost = 1000000;
  const cost = [];
  for (let i = 0; i < n; i += 1) {
    const row = [];
    for (let j = 0; j < n; j += 1) {
      if (i === j) {
        row.push(skipCost);
      } else if (candidates[j].wantedMember === candidates[i].pulledMember) {
        row.push(0);
      } else {
        row.push(impossibleCost);
      }
    }
    cost.push(row);
  }
  const assign = hungarianMinCostAssign(cost);
  const next = [];
  for (let i = 0; i < n; i += 1) {
    const dest = assign[i];
    if (dest !== i && dest >= 0 && cost[i][dest] === 0) {
      next.push(dest);
    } else {
      next.push(-1);
    }
  }
  const state = [];
  for (let i = 0; i < n; i += 1) state.push(0);
  const cycles = [];
  for (let i = 0; i < n; i += 1) {
    if (state[i] !== 0 || next[i] < 0) continue;
    let cursor = i;
    while (cursor >= 0 && state[cursor] === 0) {
      state[cursor] = 1;
      cursor = next[cursor];
    }
    if (cursor >= 0 && state[cursor] === 1) {
      const cycle = [];
      let y = cursor;
      const guard = new Set();
      while (!guard.has(y)) {
        guard.add(y);
        cycle.push(candidates[y]);
        state[y] = 2;
        y = next[y];
        if (cycle.length > n) break;
      }
      if (cycle.length >= 2) cycles.push(cycle);
    }
    for (let k = 0; k < n; k += 1) {
      if (state[k] === 1) state[k] = 2;
    }
  }
  return cycles;
}

function autoGoNoMatchData() {
  return {
    status: "matched",
    noMatchResult: true,
    matchRoomId: FV.delete(),
    cycleSize: FV.delete(),
    sendToUid: FV.delete(),
    sendToName: FV.delete(),
    shipToName: FV.delete(),
    shipToZip: FV.delete(),
    shipToAddress: FV.delete(),
    receiveFromUid: FV.delete(),
    receiveFromName: FV.delete(),
    receivingCard: FV.delete(),
    matchedAt: FV.serverTimestamp()
  };
}

async function closeAutoGoRevealWindow(poolId, poolRef, poolData, options) {
  const opts = options || {};
  const revealDeadline = poolData.matchingDeadlineAt || poolData.revealDeadlineAt;
  const deadlinePassed = !!(revealDeadline && timestampMillis(revealDeadline) <= Date.now());
  const finalize = opts.finalize === false ? false : true;
  const reshuffleUnshipped = opts.reshuffleUnshipped === true;
  const closeMatching = opts.closeMatching === true || finalize;
  if (closeMatching && !reshuffleUnshipped) {
    const claimed = await db.runTransaction(async (tx) => {
      const current = await tx.get(poolRef);
      if (!current.exists) return false;
      const data = current.data() || {};
      if (data.matchingClosedAt) return false;
      if (data.matchingStartedAt &&
          timestampMillis(data.matchingStartedAt) > Date.now() - 10 * 60 * 1000) return false;
      tx.update(poolRef, { matchingStartedAt: FV.serverTimestamp() });
      return true;
    });
    if (!claimed) return { matched: 0, unmatched: 0, finalized: false, alreadyClosed: true, deadlinePassed };
  }
  const entriesRef = poolRef.collection("entries");
  const waitingSnap = await entriesRef.where("status", "==", "waiting_match").get();
  const matchedSnap = await entriesRef.where("status", "==", "matched").get();
  const rawCandidates = [];
  waitingSnap.docs.forEach((doc) => {
    rawCandidates.push({ id: doc.id, ...doc.data() });
  });
  matchedSnap.docs.forEach((doc) => {
    const data = doc.data() || {};
    const alreadyShipped = !!(data.shippedAt || data.shippedDone || data.receivedDone);
    if (reshuffleUnshipped) {
      if (!alreadyShipped) rawCandidates.push({ id: doc.id, ...data });
      return;
    }
    if (data.noMatchResult === true && !data.sendToUid) {
      rawCandidates.push({ id: doc.id, ...data });
    }
  });
  rawCandidates.sort((a, b) => timestampMillis(a.revealedAt) - timestampMillis(b.revealedAt));

  const addressById = new Map();
  const candidates = [];
  const blocked = [];
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const entry = rawCandidates[i];
    const address = await resolveAutoGoMatchAddress(entry);
    if (address.name && address.zip && address.address1) {
      addressById.set(entry.id, address);
      candidates.push(entry);
    } else {
      blocked.push(entry);
    }
  }

  const used = new Set();
  const updates = [];
  const cycles = findAutoGoCycleCover(candidates);

  for (let c = 0; c < cycles.length; c += 1) {
    const cycle = cycles[c];
    let cycleReady = true;
    for (let i = 0; i < cycle.length; i += 1) {
      const address = addressById.get(cycle[i].id);
      if (!address || !address.name || !address.zip || !address.address1) {
        cycleReady = false;
        break;
      }
    }
    if (!cycleReady) continue;
    cycle.forEach((entry) => used.add(entry.id));
    const cycleId = `ag_${poolId}_${cycle[0].id}`;
    cycle.forEach((sender, index) => {
      const receiver = cycle[(index + 1) % cycle.length];
      const provider = cycle[(index + cycle.length - 1) % cycle.length];
      const receiverAddress = addressById.get(receiver.id);
      const shipToAddress = [receiverAddress.address1, receiverAddress.address2].filter(Boolean).join(" ");
      updates.push({
        ref: autoGoEntryRef(poolId, sender.id),
        uid: String(sender.uid || sender.id),
        data: {
          status: "matched",
          noMatchResult: FV.delete(),
          matchRoomId: cycleId,
          cycleSize: cycle.length,
          sendToUid: receiver.id,
          sendToName: receiver.userName || receiver.displayName || "参加者",
          shipToName: receiverAddress.name,
          shipToZip: receiverAddress.zip,
          shipToAddress,
          receiveFromUid: provider.id,
          receiveFromName: provider.userName || provider.displayName || "参加者",
          receivingCard: provider.pulledMember,
          matchedAt: FV.serverTimestamp()
        }
      });
    });
  }

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (!used.has(candidate.id)) {
      updates.push({
        ref: autoGoEntryRef(poolId, candidate.id),
        uid: String(candidate.uid || candidate.id),
        data: autoGoNoMatchData()
      });
    }
  }
  for (let i = 0; i < blocked.length; i += 1) {
    const entry = blocked[i];
    updates.push({
      ref: autoGoEntryRef(poolId, entry.id),
      uid: String(entry.uid || entry.id),
      data: autoGoNoMatchData()
    });
  }

  if (finalize) {
    for (const status of ["purchased", "arrived"]) {
      const unregistered = await entriesRef.where("status", "==", status).get();
      for (const entry of unregistered.docs) {
        updates.push({
          ref: entry.ref,
          uid: String(entry.data().uid || entry.id),
          data: { status: "cancelled", penalty: true, penaltyReason: "reveal_not_registered", cancelledAt: FV.serverTimestamp() }
        });
      }
    }
  }

  if (updates.length > 0) {
    const writer = db.bulkWriter();
    updates.forEach(({ ref, data }) => writer.update(ref, data));
    await writer.close();
  }
  if (closeMatching) {
    const poolUpdate = {
      matchingClosedAt: FV.serverTimestamp(),
      matchingStartedAt: FV.delete()
    };
    if (finalize) {
      poolUpdate.revealWindowClosedAt = FV.serverTimestamp();
    }
    if (isAutoGoTestPool(poolData)) {
      poolUpdate.dummyMatchFixedAt = FV.serverTimestamp();
    }
    await poolRef.update(poolUpdate);
  }

  await Promise.all(updates
    .filter(({ data, uid }) => data.penalty && !isAutoGoDummyUid(uid))
    .map(({ uid }) => recordAutoGoPenalty(uid, poolId)));
  await Promise.all(updates.map(({ ref, uid, data }) => {
    const recipientUid = uid || ref.id;
    if (isAutoGoDummyUid(recipientUid)) {
      return Promise.resolve();
    }
    if (data.status === "matched") {
      return notify(recipientUid, {
        id: `autogo_match_${poolId}_${ref.id}`,
        text: data.noMatchResult === true
          ? `「${poolData.title || "Auto-GO"}」の自動マッチングが完了しました。今回は交換対象外となりました。`
          : `「${poolData.title || "Auto-GO"}」の発送先が決まりました。アプリで宛先をご確認ください。`,
        type: "success",
        link: { k: "autogo", id: poolId },
        title: "⚡ Auto-GO自動マッチング完了"
      });
    }
    return notify(recipientUid, {
      id: `autogo_penalty_${poolId}_${ref.id}`,
      text: `「${poolData.title || "Auto-GO"}」の商品内容が期限内に登録されなかったため、参加枠がキャンセルされました。`,
      type: "admin",
      link: { k: "autogo", id: poolId },
      title: "⚠️ Auto-GO登録期限切れ"
    });
  }));

  let matched = 0;
  let unmatched = 0;
  updates.forEach(({ data }) => {
    if (data.status === "matched" && data.sendToUid) {
      matched += 1;
    } else if (data.status === "matched" && data.noMatchResult === true) {
      unmatched += 1;
    }
  });
  return { matched, unmatched, finalized: finalize, deadlinePassed };
}

async function collectQueryDocs(queries) {
  const docs = new Map();
  for (const query of queries) {
    const snap = await query.get();
    snap.docs.forEach((doc) => docs.set(doc.ref.path, doc));
  }
  return [...docs.values()];
}

function deadlineBoundQueries(collectionRef, status, field, cutoffMs) {
  const cutoffTs = admin.firestore.Timestamp.fromMillis(cutoffMs);
  return [
    collectionRef.where("status", "==", status).where(field, "<=", cutoffTs),
    collectionRef.where("status", "==", status).where(field, "<=", cutoffMs)
  ];
}

async function loadDueAutoGoPools(now) {
  const pools = db.collection("auto_go_pools");
  const nowTs = admin.firestore.Timestamp.fromMillis(now);
  return collectQueryDocs([
    pools.where("status", "==", "activating"),
    pools.where("status", "==", "recruiting").where("recruitEndAt", "<=", nowTs),
    pools.where("status", "==", "recruiting").where("recruitEndAt", "<=", now),
    pools.where("status", "==", "recruiting").where("recruitmentClosedAt", "<=", nowTs),
    pools.where("status", "==", "active").where("recruitEndAt", "<=", nowTs),
    pools.where("status", "==", "active").where("recruitEndAt", "<=", now),
    pools.where("status", "==", "active").where("matchingDeadlineAt", "<=", nowTs),
    pools.where("status", "==", "active").where("matchingDeadlineAt", "<=", now),
    pools.where("status", "==", "active").where("revealDeadlineAt", "<=", nowTs),
    pools.where("status", "==", "active").where("revealDeadlineAt", "<=", now)
  ]);
}

async function processImmediateAutoGoPool(poolDoc, now) {
  const pool = poolDoc.data() || {};
  const poolId = poolDoc.id;
  const minimum = autoGoMinimumCount(pool);
  if (pool.status === "recruiting" && isAutoGoRecruitmentEnded(pool, now)) {
    if (Number(pool.totalCount || 0) >= minimum) {
      await poolDoc.ref.update({ recruitmentClosedAt: pool.recruitmentClosedAt || FV.serverTimestamp() });
      await activateAutoGoPool(poolId);
    } else {
      await cancelAutoGoPoolForInsufficientParticipants(poolDoc.ref, poolId, pool, now);
    }
  } else if (pool.status === "activating") {
    await activateAutoGoPool(poolId);
  }

  if (pool.status === "active") {
    if (pool.recruitEndAt && timestampMillis(pool.recruitEndAt) <= now && !pool.recruitmentClosedAt) {
      await poolDoc.ref.update({ recruitmentClosedAt: FV.serverTimestamp() });
    }
  }

  const matchingDeadlineMs = timestampMillis(pool.matchingDeadlineAt || pool.revealDeadlineAt);
  const revealDue = matchingDeadlineMs > 0 && matchingDeadlineMs <= now;
  const needsFirstMatch = revealDue && !pool.matchingClosedAt;
  const needsDummyRematch = revealDue && isAutoGoTestPool(pool) && !pool.dummyMatchFixedAt;
  if (needsFirstMatch || needsDummyRematch) {
    await closeAutoGoRevealWindow(
      poolId,
      poolDoc.ref,
      pool,
      { finalize: false, closeMatching: true }
    );
  }
}

async function applyAutoGoShippingPenalty(poolDoc, pool, entryDoc, now) {
  const poolId = poolDoc.id;
  const entry = entryDoc.data() || {};
  const uid = String(entry.uid || entryDoc.id);
  if (isAutoGoDummyUid(uid) || entry.isDummy === true) return;
  if (entry.noMatchResult || !entry.shipToAddress || entry.shippedAt ||
      !entry.matchedAt || timestampMillis(entry.matchedAt) > now - SHIPPING_PENALTY_MS) return;
  const userRef = db.collection("users").doc(uid);
  const penalized = await db.runTransaction(async (tx) => {
    const [currentEntry, userSnap] = await Promise.all([
      tx.get(entryDoc.ref),
      tx.get(userRef)
    ]);
    if (!currentEntry.exists) return false;
    const current = currentEntry.data();
    if (current.status !== "matched" || current.shippedAt || current.noMatchResult ||
        !current.shipToAddress || !current.matchedAt ||
        timestampMillis(current.matchedAt) > Date.now() - SHIPPING_PENALTY_MS) return false;
    tx.update(entryDoc.ref, {
      status: "unshipped_penalty",
      penalty: true,
      penaltyReason: "shipping_not_registered_within_72_hours",
      penalizedAt: FV.serverTimestamp()
    });
    tx.set(userRef, {
      autoGoBanned: true,
      autoGoBanReason: "unshipped_autogo_entry",
      autoGoBanAt: FV.serverTimestamp(),
      autoGoPenaltyHistory: FV.arrayUnion({
        poolId,
        reason: "shipping_not_registered_within_72_hours",
        matchedAt: current.matchedAt,
        penalizedAt: admin.firestore.Timestamp.now()
      })
    }, { merge: true });
    return true;
  });
  if (!penalized) return;
  const notice = `Auto-GO「${pool.title || poolId}」でマッチング後72時間以内に発送伝票が登録されなかった参加者（UID: ${uid}）を自動除外し、永久参加停止にしました。`;
  await Promise.all(ADMIN_UIDS.map((adminUid) => notify(adminUid, {
    id: `autogo_unshipped_${poolId}_${entryDoc.id}`,
    text: notice,
    type: "admin",
    link: { k: "autogo", id: poolId },
    title: "⚠️ Auto-GO未発送・永久参加停止"
  })));
  await notify(uid, {
    id: `autogo_unshipped_${poolId}_${entryDoc.id}`,
    text: "マッチング後72時間以内に発送伝票が登録されなかったため、Auto-GOへの参加を停止しました。",
    type: "admin",
    link: { k: "autogo", id: poolId },
    title: "⚠️ Auto-GO参加停止"
  });
}

async function expireAutoGoPurchaseEntry(poolDoc, pool, entryDoc, now) {
  const poolId = poolDoc.id;
  const entryData = entryDoc.data() || {};
  const uid = String(entryData.uid || entryDoc.id);
  if (isAutoGoDummyUid(uid) || entryData.isDummy === true) return;
  if (!isPurchaseDeadlineDue({ ...entryData, uid, status: entryData.status || "confirmed" }, now)) return;
  const expired = await db.runTransaction(async (tx) => {
    const current = await tx.get(entryDoc.ref);
    if (!current.exists || current.data().status !== "confirmed") return false;
    if (timestampMillis(current.data().purchaseDeadlineAt) > Date.now()) return false;
    tx.update(entryDoc.ref, {
      status: "cancelled",
      penalty: true,
      penaltyReason: "purchase_not_registered",
      cancelledAt: FV.serverTimestamp()
    });
    return true;
  });
  if (!expired) return;
  await recordAutoGoPenalty(uid, poolId);
  await notify(uid, {
    id: `autogo_purchase_expired_${poolId}_${entryDoc.id}`,
    text: `「${pool.title || "Auto-GO"}」の購入登録が10時間以内に完了しなかったため、参加枠がキャンセルされました。ペナルティが記録されました。`,
    type: "admin",
    link: { k: "autogo", id: poolId },
    title: "⚠️ Auto-GO購入登録期限切れ"
  });
}

async function repairCancelledAutoGoNotifications(now) {
  let cursor = null;
  for (;;) {
    let query = db.collection("auto_go_pools")
      .where("status", "==", "cancelled")
      .orderBy(admin.firestore.FieldPath.documentId())
      .limit(40);
    if (cursor) query = query.startAfter(cursor);
    const cancelledSnap = await query.get();
    if (cancelledSnap.empty) break;
    for (const cancelledDoc of cancelledSnap.docs) {
      const data = cancelledDoc.data() || {};
      if (data.cancelNotified === true) continue;
      if (data.cancellationReason && data.cancellationReason !== "minimum_not_reached") continue;
      if (Number(data.totalCount || 0) >= autoGoMinimumCount(data)) continue;
      await cancelAutoGoPoolForInsufficientParticipants(
        cancelledDoc.ref,
        cancelledDoc.id,
        data,
        now
      );
    }
    cursor = cancelledSnap.docs[cancelledSnap.docs.length - 1];
    if (cancelledSnap.size < 40) break;
  }
}

exports.processAutoGoDeadlines = onSchedule({
  schedule: "every 1 minutes",
  timeoutSeconds: 540,
  memory: "512MiB",
  maxInstances: 1
}, async () => {
  const now = Date.now();
  const poolDocs = await loadDueAutoGoPools(now);
  for (const poolDoc of poolDocs) {
    await processImmediateAutoGoPool(poolDoc, now);
  }
});

exports.processAutoGoDeferredDeadlines = onSchedule({
  schedule: "every 30 minutes",
  timeoutSeconds: 540,
  memory: "512MiB",
  maxInstances: 1
}, async () => {
  const now = Date.now();
  const livePools = await db.collection("auto_go_pools")
    .where("status", "in", ["recruiting", "activating", "active"])
    .get();
  for (const poolDoc of livePools.docs) {
    let pool = poolDoc.data() || {};
    if (arrivalWindowMissing(pool)) {
      await tryStartAutoGoArrivalWindow(poolDoc.id, {});
      const refreshedPool = await poolDoc.ref.get();
      if (!refreshedPool.exists) continue;
      pool = refreshedPool.data() || {};
    }
    if (pool.status !== "active") continue;
    const matchedEntries = await collectQueryDocs(
      deadlineBoundQueries(poolDoc.ref.collection("entries"), "matched", "matchedAt", now - SHIPPING_PENALTY_MS)
    );
    for (const entryDoc of matchedEntries) {
      await applyAutoGoShippingPenalty(poolDoc, pool, entryDoc, now);
    }
    const confirmedEntries = await collectQueryDocs(
      deadlineBoundQueries(poolDoc.ref.collection("entries"), "confirmed", "purchaseDeadlineAt", now)
    );
    for (const entryDoc of confirmedEntries) {
      await expireAutoGoPurchaseEntry(poolDoc, pool, entryDoc, now);
    }
  }

  try {
    await repairCancelledAutoGoNotifications(now);
  } catch (repairError) {
    console.warn("Auto-GO cancel notification repair failed:", repairError);
  }
});

/** Auto-GOの購入・開封・発送証拠画像を同じGCS/inline経路で保存する。 */
async function saveAutoGoPurchaseProofImage(
  poolId,
  uid,
  buffer,
  imageType,
  logLabel,
  entryId = uid,
  kind = "purchase",
  options = {}
) {
  const entryRef = autoGoEntryRef(poolId, entryId);
  const extension = imageType === "jpeg" ? "jpg" : imageType;
  const path = `auto-go/${poolId}/${entryId}/${kind}-${Date.now()}.${extension}`;
  const token = randomUUID();

  async function saveToStorageBucket(bucketName) {
    const bucket = admin.storage().bucket(bucketName);
    await bucket.file(path).save(buffer, {
      resumable: false,
      validation: false,
      metadata: {
        contentType: `image/${imageType}`,
        cacheControl: "private, max-age=0",
        metadata: { firebaseStorageDownloadTokens: token }
      }
    });
    return bucket;
  }

  let bucket = null;
  let lastStorageError = null;
  for (const bucketName of STORAGE_BUCKET_CANDIDATES) {
    try {
      bucket = await saveToStorageBucket(bucketName);
      lastStorageError = null;
      break;
    } catch (storageError) {
      lastStorageError = storageError;
      console.error(
        (logLabel || "saveAutoGoPurchaseProofImage") + " storage save failed:",
        bucketName,
        storageError && storageError.message ? storageError.message : storageError
      );
    }
  }

  let url = "";
  if (bucket) {
    url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
  } else {
    const MAX_INLINE = 700 * 1024;
    if (buffer.length > MAX_INLINE) {
      throw new HttpsError(
        "resource-exhausted",
        "failed to save image (storage unavailable, image too large for fallback). please retry with a smaller image"
      );
    }
    url = `data:image/${imageType};base64,${buffer.toString("base64")}`;
    console.warn((logLabel || "saveAutoGoPurchaseProofImage") + " falling back to Firestore inline image", {
      kind,
      bytes: buffer.length,
      storageError: lastStorageError && lastStorageError.message ? lastStorageError.message : String(lastStorageError || "")
    });
  }

  const prefix = kind === "reveal" ? "revealPhoto" :
    kind === "shipping" ? "shippingPhoto" : "purchaseProof";
  const patch = {
    [`${prefix}Url`]: url,
    [`${prefix}SavedAt`]: FV.serverTimestamp(),
    [`${prefix}Storage`]: url.startsWith("data:") ? "firestore" : "gcs"
  };
  if (kind === "shipping") patch.shippingProofUrl = url;
  if (!url.startsWith("data:")) patch[`${prefix}Path`] = path;
  if (options.persist !== false) await entryRef.update(patch);
  return {
    url: options.persist === false || !url.startsWith("data:") ? url : "inline",
    storage: url.startsWith("data:") ? "firestore" : "gcs",
    path: url.startsWith("data:") ? null : path,
    bucketName: bucket ? bucket.name : null
  };
}

/** registerAutoGoPurchase と同じ決済完了ステータス更新（任意 UID） */
async function applyAutoGoPurchaseRegistration(poolId, uid, orderNote, entryId = uid) {
  const entryRef = autoGoEntryRef(poolId, entryId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(entryRef);
    if (!snap.exists || snap.data().status !== "confirmed" || !snap.data().purchaseProofUrl) {
      throw new HttpsError("failed-precondition", "upload the purchase screenshot first");
    }
    const purchaseDeadlineMs = timestampMillis(snap.data().purchaseDeadlineAt);
    if (purchaseDeadlineMs > 0 && purchaseDeadlineMs <= Date.now()) {
      throw new HttpsError("deadline-exceeded", "purchase registration deadline has passed");
    }
    tx.update(entryRef, {
      status: "purchased",
      orderNote: String(orderNote || "").trim().slice(0, 120),
      purchasedAt: FV.serverTimestamp()
    });
  });
}

/** registerAutoGoReceipt と同じ受取完了更新（任意 UID） */
async function applyAutoGoReceiptRegistration(poolId, uid, entryId = uid) {
  const entryRef = autoGoEntryRef(poolId, entryId);
  let senderUid = "";
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(entryRef);
    if (!snap.exists || String(snap.data().uid || snap.id) !== uid ||
        snap.data().status !== "matched") {
      throw new HttpsError("failed-precondition", "entry is not matched");
    }
    const senderEntryId = String(snap.data().receiveFromUid || "");
    if (senderEntryId) {
      const senderRef = autoGoEntryRef(poolId, senderEntryId);
      const senderSnap = await tx.get(senderRef);
      senderUid = senderSnap.exists
        ? String(senderSnap.data().uid || senderSnap.id)
        : senderEntryId;
    }
    tx.update(entryRef, { receivedDone: true, receivedAt: FV.serverTimestamp() });
  });
  if (senderUid && senderUid !== uid) {
    await notify(senderUid, {
      id: `autogo_received_${poolId}_${entryId}`,
      text: `Auto-GO「${poolId}」の割当商品が相手に受け取られました。`,
      type: "success",
      link: { k: "autogo", id: poolId },
      title: "✅ Auto-GO受取完了"
    });
  }
}

/** registerAutoGoArrival と同じ到着報告（任意 UID） */
async function applyAutoGoArrivalRegistration(poolId, uid, entryId = uid) {
  const entryRef = autoGoEntryRef(poolId, entryId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(entryRef);
    if (!snap.exists) {
      throw new HttpsError("failed-precondition", "purchase must be registered before arrival");
    }
    const entry = snap.data() || {};
    if (String(entry.uid || snap.id) !== uid) {
      throw new HttpsError("permission-denied", "cannot report arrival for another user's entry");
    }
    if (entry.status === "arrived") return;
    const hasPurchaseRegistration = entry.status === "purchased" ||
      entry.status === "delayed" ||
      (entry.isDelayed === true &&
        (!!entry.purchasedAt || entry.purchaseConfirmed === true ||
          !!entry.purchaseConfirmedAt || !!entry.purchaseProofUrl ||
          !!entry.purchaseProofSavedAt));
    if (!hasPurchaseRegistration) {
      throw new HttpsError("failed-precondition", "purchase must be registered before arrival");
    }
    tx.update(entryRef, {
      status: "arrived",
      isDelayed: false,
      albumReceivedAt: FV.serverTimestamp(),
      arrivedAt: FV.serverTimestamp()
    });
  });
}

/** registerAutoGoReveal と同じ商品内容報告（任意 UID） */
async function applyAutoGoRevealRegistration(poolId, uid, pulledMember, entryId = uid) {
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const entryRef = autoGoEntryRef(poolId, entryId);
  await db.runTransaction(async (tx) => {
    const [poolSnap, entrySnap] = await Promise.all([tx.get(poolRef), tx.get(entryRef)]);
    if (!poolSnap.exists || !entrySnap.exists || entrySnap.data().status !== "arrived") {
      throw new HttpsError("failed-precondition", "entry is not ready for reveal registration");
    }
    const entry = entrySnap.data() || {};
    if (String(entry.uid || entrySnap.id) !== uid) {
      throw new HttpsError("permission-denied", "cannot register reveal for another user's entry");
    }
    if (!entry.revealPhotoUrl && !isAutoGoDummyEntry(entry, entrySnap.id)) {
      throw new HttpsError("failed-precondition", "reveal photo must be uploaded first");
    }
    const pool = poolSnap.data();
    if (!(pool.members || pool.memberNames || []).includes(pulledMember)) {
      throw new HttpsError("invalid-argument", "unknown member");
    }
    const revealDeadline = pool.matchingDeadlineAt || pool.revealDeadlineAt;
    if (revealDeadline && timestampMillis(revealDeadline) <= Date.now()) {
      throw new HttpsError("deadline-exceeded", "reveal registration period has ended");
    }
    tx.update(entryRef, {
      pulledMember,
      openedCard: pulledMember,
      status: pulledMember === entrySnap.data().wantedMember ? "self_pulled" : "waiting_match",
      revealedAt: FV.serverTimestamp()
    });
  });
}

/**
 * 5件目の到着報告時刻から96時間の自動マッチング期限を設定する。
 * shortTestMs を渡すと TEST 用の短縮締切（例: 3分）にできる。
 */
async function tryStartAutoGoArrivalWindow(poolId, opts) {
  const options = opts || {};
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) return { started: false, reason: "not_found" };
  const pool = poolSnap.data() || {};
  const wantShort = Number(options.shortTestMs) > 0 && isAutoGoTestPool(pool);
  const entries = await poolRef.collection("entries").get();
  const arrivedEntries = entries.docs.map((entry) => {
    const data = entry.data() || {};
    if (["cancelled", "unshipped_penalty", "waitlist"].includes(String(data.status || ""))) return null;
    const arrivedAt = data.arrivedAt || data.albumReceivedAt;
    const arrivedAtMs = timestampMillis(arrivedAt);
    if (!arrivedAtMs && data.status !== "arrived") return null;
    return { ref: entry.ref, data, arrivedAt, arrivedAtMs };
  }).filter(Boolean).sort((a, b) => {
    if (a.arrivedAtMs && b.arrivedAtMs) return a.arrivedAtMs - b.arrivedAtMs;
    return a.arrivedAtMs ? -1 : b.arrivedAtMs ? 1 : 0;
  });
  const arrivalCount = arrivedEntries.length;
  if (arrivalCount < 5) {
    if (Number(pool.arrivalReportCount) !== arrivalCount) {
      await poolRef.update({ arrivalReportCount: arrivalCount });
    }
    return {
      started: false,
      reason: "need_five",
      arrivalCount,
      need: 5 - arrivalCount
    };
  }
  const fifthArrival = arrivedEntries[4];
  const latestKnownArrival = arrivedEntries
    .map((entry) => entry.arrivedAtMs)
    .filter((value) => value > 0)
    .sort((a, b) => b - a)[0] || 0;
  const fifthArrivalAtMs = wantShort
    ? Date.now()
    : fifthArrival.arrivedAtMs || latestKnownArrival || Date.now();
  const durationMs = wantShort
    ? Number(options.shortTestMs)
    : 4 * 24 * 60 * 60 * 1000;
  const fifthArrivalAt = admin.firestore.Timestamp.fromMillis(fifthArrivalAtMs);
  const deadlineAt = admin.firestore.Timestamp.fromMillis(fifthArrivalAtMs + durationMs);
  const started = await db.runTransaction(async (tx) => {
    const current = await tx.get(poolRef);
    if (!current.exists) return false;
    const cur = current.data() || {};
    if (!wantShort && cur.revealDeadlineTestShort &&
        (cur.matchingDeadlineAt || cur.revealDeadlineAt)) return false;
    if (cur.fiveArrivedAt && cur.matchingDeadlineAt && cur.revealDeadlineAt && !wantShort) return false;
    tx.update(poolRef, {
      arrivalReportCount: arrivalCount,
      fiveArrivedAt: wantShort ? admin.firestore.Timestamp.now() : (cur.fiveArrivedAt || fifthArrivalAt),
      matchingDeadlineAt: deadlineAt,
      revealDeadlineAt: deadlineAt,
      recruitmentClosedAt: cur.recruitmentClosedAt || FV.serverTimestamp(),
      revealDeadlineTestShort: wantShort
    });
    return true;
  });
  const syncEntryDeadlines = async (deadline, shortTest) => {
    const entryDeadline = {
      matchingDeadlineAt: deadline,
      revealDeadlineAt: deadline,
      revealDeadlineTestShort: shortTest
    };
    const writer = db.bulkWriter();
    entries.docs.forEach((entry) => {
      const data = entry.data() || {};
      const status = String(data.status || "");
      const hasArrival = timestampMillis(data.arrivedAt || data.albumReceivedAt) > 0;
      if (!["cancelled", "unshipped_penalty", "waitlist"].includes(status) &&
          (hasArrival || ["arrived", "self_pulled", "waiting_match"].includes(status))) {
        writer.update(entry.ref, entryDeadline);
      }
    });
    await writer.close();
  };
  if (!started) {
    const again = await poolRef.get();
    const row = again.exists ? again.data() : {};
    const existingDeadline = row.revealDeadlineTestShort
      ? (row.revealDeadlineAt || row.matchingDeadlineAt)
      : (row.matchingDeadlineAt || row.revealDeadlineAt);
    if (existingDeadline) {
      const deadlineMs = timestampMillis(existingDeadline);
      const shortTest = row.revealDeadlineTestShort === true;
      const deadlineAt = admin.firestore.Timestamp.fromMillis(deadlineMs);
      const fiveArrivedAt = row.fiveArrivedAt || admin.firestore.Timestamp.fromMillis(
        deadlineMs - (shortTest ? 3 * 60 * 1000 : 4 * 24 * 60 * 60 * 1000)
      );
      if (timestampMillis(row.matchingDeadlineAt) !== deadlineMs ||
          timestampMillis(row.revealDeadlineAt) !== deadlineMs ||
          !row.fiveArrivedAt ||
          Number(row.arrivalReportCount) !== arrivalCount) {
        await poolRef.update({
          matchingDeadlineAt: deadlineAt,
          revealDeadlineAt: deadlineAt,
          fiveArrivedAt,
          arrivalReportCount: arrivalCount
        });
      }
      await syncEntryDeadlines(deadlineAt, shortTest);
    }
    return {
      started: false,
      already: !!(row.matchingDeadlineAt || row.revealDeadlineAt),
      arrivalCount: Number(row.arrivalReportCount) || arrivalCount,
      revealDeadlineAtMs: timestampMillis(existingDeadline)
    };
  }
  await syncEntryDeadlines(deadlineAt, wantShort);
  return {
    started: true,
    arrivalCount,
    revealDeadlineAtMs: deadlineAt.toMillis(),
    durationMs,
    shortTest: wantShort,
    resetShort: wantShort && !!(pool.matchingDeadlineAt || pool.revealDeadlineAt)
  };
}

exports.uploadAutoGoEvidence = onCall({
  maxInstances: 10,
  timeoutSeconds: 120,
  memory: "512MiB"
}, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const { poolId, kind, dataUrl } = request.data || {};
  if (!/^[\w-]{1,120}$/.test(String(poolId || "")) ||
      !["purchase", "shipping", "reveal"].includes(kind)) {
    throw new HttpsError("invalid-argument", "invalid pool or evidence type");
  }
  if (typeof dataUrl !== "string" || !dataUrl) throw new HttpsError("invalid-argument", "image required");
  // charset 等が付く data URL や改行混じり base64 も受け付ける
  const match = String(dataUrl).replace(/\s+/g, "").match(
    /^data:image\/(jpeg|jpg|png|webp)(?:;[^;]+)*;base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!match) throw new HttpsError("invalid-argument", "unsupported image");
  const imageType = match[1].toLowerCase() === "jpg" ? "jpeg" : match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > 4 * 1024 * 1024) {
    throw new HttpsError("invalid-argument", "image must be 4 MB or smaller");
  }
  const uid = request.auth.uid;
  const entryId = resolveAutoGoEntryId(request.data?.entryId, uid);
  const entryRef = autoGoEntryRef(poolId, entryId);
  const entrySnap = await entryRef.get();
  if (!entrySnap.exists) throw new HttpsError("not-found", "Auto-GO entry not found");
  const entry = entrySnap.data();
  if (String(entry.uid || entrySnap.id) !== uid) {
    throw new HttpsError("permission-denied", "cannot upload evidence for another user's entry");
  }
  if (kind === "purchase" && entry.status !== "confirmed") {
    throw new HttpsError("failed-precondition", "purchase evidence is not expected");
  }
  if (kind === "reveal" && entry.status !== "arrived") {
    throw new HttpsError("failed-precondition", "reveal photo is not expected");
  }
  if (kind === "shipping" && (entry.status !== "matched" || !entry.shipToAddress)) {
    throw new HttpsError("failed-precondition", "shipping evidence is not expected");
  }
  // 期限未設定のエントリは拒否しない（手動確認データ等）。期限がある場合のみチェック。
  const purchaseDeadlineMs = timestampMillis(entry.purchaseDeadlineAt);
  if (kind === "purchase" && purchaseDeadlineMs > 0 && purchaseDeadlineMs <= Date.now()) {
    throw new HttpsError("deadline-exceeded", "purchase registration deadline has passed");
  }

  if (kind === "purchase") {
    return await saveAutoGoPurchaseProofImage(poolId, uid, buffer, imageType, "uploadAutoGoEvidence", entryId);
  }
  if (kind === "reveal") {
    return await saveAutoGoPurchaseProofImage(
      poolId, uid, buffer, imageType, "uploadAutoGoEvidence", entryId, "reveal"
    );
  }

  const uploaded = await saveAutoGoPurchaseProofImage(
    poolId,
    uid,
    buffer,
    imageType,
    "uploadAutoGoEvidence",
    entryId,
    "shipping",
    { persist: false }
  );
  const hash = createHash("sha256").update(buffer).digest("hex");
  const hashRef = db.collection("auto_go_shipping_hashes").doc(hash);
  let result;
  try {
    result = await db.runTransaction(async (tx) => {
      const [hashSnap, currentEntry] = await Promise.all([
        tx.get(hashRef),
        tx.get(entryRef)
      ]);
      if (!currentEntry.exists || String(currentEntry.data().uid || currentEntry.id) !== uid ||
          currentEntry.data().status !== "matched" || !currentEntry.data().shipToAddress) {
        throw new HttpsError("failed-precondition", "shipping evidence is no longer expected");
      }
      if (hashSnap.exists) {
        const previous = hashSnap.data() || {};
        if (previous.poolId === poolId && previous.uid === uid &&
            previous.entryId === entryId && previous.kind === "shipping" && previous.url) {
          return { url: previous.url, duplicate: true };
        }
        throw new HttpsError("already-exists", "shipping image has already been used");
      }
      tx.create(hashRef, {
        poolId,
        uid,
        entryId,
        kind: "shipping",
        sha256: hash,
        url: uploaded.url,
        storagePath: uploaded.path || "inline",
        createdAt: FV.serverTimestamp()
      });
      return { url: uploaded.url, duplicate: false };
    });
  } catch (error) {
    if (uploaded.path && uploaded.bucketName) {
      await admin.storage().bucket(uploaded.bucketName).file(uploaded.path)
        .delete({ ignoreNotFound: true })
        .catch((cleanupError) => console.error("Shipping evidence cleanup failed:", cleanupError));
    }
    throw error;
  }
  if (result.duplicate && uploaded.path && uploaded.bucketName) {
    await admin.storage().bucket(uploaded.bucketName).file(uploaded.path)
      .delete({ ignoreNotFound: true })
      .catch((error) => console.warn("Duplicate shipping evidence cleanup failed:", error));
  }
  return {
    url: result.url,
    hash,
    storage: result.url.startsWith("data:") ? "firestore" : "gcs"
  };
});

exports.registerAutoGoPurchase = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const poolId = String((request.data || {}).poolId || "");
  const entryId = resolveAutoGoEntryId((request.data || {}).entryId, request.auth.uid);
  const orderNote = String((request.data || {}).orderNote || "").trim();
  if (!/^[\w-]{1,120}$/.test(poolId) || orderNote.length > 120) {
    throw new HttpsError("invalid-argument", "invalid purchase registration");
  }
  const entryRef = autoGoEntryRef(poolId, entryId);
  const entrySnap = await entryRef.get();
  if (!entrySnap.exists) throw new HttpsError("not-found", "Auto-GO entry not found");
  if (String(entrySnap.data().uid || entrySnap.id) !== request.auth.uid) {
    throw new HttpsError("permission-denied", "cannot register purchase for another user's entry");
  }
  await applyAutoGoPurchaseRegistration(poolId, request.auth.uid, orderNote, entryId);
  return { ok: true };
});

exports.reserveAutoGoEntry = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const { poolId, wantedMember, consent, agreedAddressDisclosure } = request.data || {};
  if (typeof poolId !== "string" || !/^[\w-]{1,120}$/.test(poolId) ||
      typeof wantedMember !== "string" || !wantedMember || consent !== true ||
      (agreedAddressDisclosure !== undefined && typeof agreedAddressDisclosure !== "boolean")) {
    throw new HttpsError("invalid-argument", "pool, member and consent are required");
  }
  const uid = request.auth.uid;
  const isAdminUser = ADMIN_UIDS.includes(uid);
  const initialUserSnap = await db.collection("users").doc(uid).get();
  if (initialUserSnap.exists && initialUserSnap.data().autoGoBanned === true) {
    throw new HttpsError("permission-denied", "this account is banned from Auto-GO");
  }
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const reservationId = String((request.data || {}).reservationId || "");
  if (reservationId && !/^[A-Za-z0-9_-]{16,80}$/.test(reservationId)) {
    throw new HttpsError("invalid-argument", "invalid reservation id");
  }
  const reservationRef = reservationId
    ? poolRef.collection("reservationRequests").doc(`${uid}_${reservationId}`)
    : null;
  const lotterySettingsRef = db.collection("app_settings").doc("auto_go_lottery");
  const isWonheeMember = (m) => /ウォンヒ|wonhee/i.test(String(m || ""));
  const primaryEntryRef = poolRef.collection("entries").doc(uid);
  const shippingRef = db.collection("users").doc(uid).collection("private").doc("shipping");
  let assignedMember = wantedMember;
  let assignedRank = 1;
  let duplicateRequest = false;
  let poolForResponse = {};
  let allocationForResponse = null;
  await db.runTransaction(async (tx) => {
    const [poolSnap, primaryEntrySnap, userSnap, privateShipSnap, reservationSnap, userEntriesSnap, lotterySettingsSnap] = await Promise.all([
      tx.get(poolRef),
      tx.get(primaryEntryRef),
      tx.get(db.collection("users").doc(uid)),
      tx.get(shippingRef),
      reservationRef ? tx.get(reservationRef) : Promise.resolve(null),
      tx.get(poolRef.collection("entries").where("uid", "==", uid)),
      agreedAddressDisclosure === true ? tx.get(lotterySettingsRef) : Promise.resolve(null)
    ]);
    if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
    poolForResponse = poolSnap.data();
    if (reservationSnap && reservationSnap.exists) {
      duplicateRequest = true;
      assignedMember = reservationSnap.data().wantedMember || wantedMember;
      return;
    }
    const hasPrimaryDoc = primaryEntrySnap.exists || userEntriesSnap.docs.some((entry) => entry.id === uid);
    const entryDocId = hasPrimaryDoc ? `${uid}_${reservationId || randomUUID()}` : uid;
    const entryRef = poolRef.collection("entries").doc(entryDocId);
    const user = userSnap.exists ? userSnap.data() : {};
    if (user.autoGoBanned === true) {
      throw new HttpsError("permission-denied", "this account is banned from Auto-GO");
    }
    const pool = poolSnap.data();
    const lotterySettings = lotterySettingsSnap && lotterySettingsSnap.exists ? lotterySettingsSnap.data() : {};
    const lotteryTargeted = isAutoGoLotteryTarget(lotterySettings, poolId, pool);
    if (agreedAddressDisclosure === true && !lotteryTargeted) {
      throw new HttpsError("failed-precondition", "the Auto-GO lottery campaign is not active for this pool");
    }
    if (isAutoGoTestPool(pool) && !isAdminUser) {
      throw new HttpsError("permission-denied", "test pool is admin-only");
    }
    if (pool.entryLocked === true) {
      throw new HttpsError("failed-precondition", "new entries are temporarily locked by admin");
    }
    const activeEntries = userEntriesSnap.docs
      .map((entry) => entry.data() || {})
      .filter((entry) => entry.status !== "cancelled" && entry.status !== "canceled");
    const maxEntriesPerUser = Math.max(0, Number(pool.maxEntriesPerUser) || 0);
    if (maxEntriesPerUser && activeEntries.length >= maxEntriesPerUser) {
      throw new HttpsError("resource-exhausted", "per-user entry limit reached");
    }
    if (!["recruiting", "activating", "active"].includes(pool.status) || pool.recruitmentClosedAt) {
      throw new HttpsError("failed-precondition", "recruitment is closed");
    }
    const recruitEndAt = timestampMillis(pool.recruitEndAt);
    if (recruitEndAt && recruitEndAt <= Date.now()) {
      throw new HttpsError("deadline-exceeded", "recruitment period has ended");
    }
    const profile = user.profile || {};
    const privateShip = privateShipSnap.exists ? (privateShipSnap.data() || {}) : {};
    const shipName = String(privateShip.name || profile.name || "").trim();
    const shipZip = String(privateShip.zip || profile.zip || "").trim();
    const shipAddr1 = String(privateShip.address1 || profile.address1 || "").trim();
    const xId = String(profile.xId || profile.twitter || profile.xUsername || "").trim().replace(/^@/, "");
    if (!shipName || !shipZip || !shipAddr1 || !xId) {
      throw new HttpsError("failed-precondition", "shipping address and X account are required");
    }
    const minCompletedTrades = Number(pool.minCompletedTrades) || 0;
    if (minCompletedTrades > 0) {
      const tradesSnap = await tx.get(db.collection("trades")
        .where("participants", "array-contains", uid));
      const completedTrades = tradesSnap.docs.filter((trade) =>
        ["completed", "done"].includes(trade.data().status)).length;
      if (completedTrades < minCompletedTrades) {
        throw new HttpsError("failed-precondition", "minimum completed trade count not met");
      }
    }

    const alloc = allocateAutoGoMember(pool, wantedMember, [wantedMember], poolMemberList(pool), HttpsError);
    assignedMember = alloc.assigned;
    assignedRank = alloc.assignedRank;
    allocationForResponse = {
      memberCounts: alloc.counts,
      memberCaps: alloc.caps,
      targetParticipants: alloc.targetParticipants,
      totalCount: (Number(pool.totalCount) || 0) + 1
    };
    const usesAlbumMemberSlots = !pool.productCategory || pool.productCategory === "album_bonus";
    if (usesAlbumMemberSlots && isWonheeMember(assignedMember) &&
        activeEntries.some((e) => isWonheeMember(e.wantedMember))) {
      throw new HttpsError("already-exists", "ウォンヒは1人1枠までです");
    }
    tx.update(poolRef, {
      totalCount: (Number(pool.totalCount) || 0) + 1,
      memberCounts: alloc.counts,
      memberCaps: alloc.caps,
      targetParticipants: alloc.targetParticipants
    });
    const entryData = {
      uid,
      wantedMember: assignedMember,
      preferenceOrder: [wantedMember],
      assignedRank,
      pulledMember: null,
      status: "reserved",
      consentAt: FV.serverTimestamp(),
      userName: profile.nickname || request.auth.token.name || "参加者",
      xId,
      createdAt: FV.serverTimestamp()
    };
    if (agreedAddressDisclosure === true) {
      entryData.agreedAddressDisclosure = true;
      entryData.agreedAt = FV.serverTimestamp();
      entryData.lotteryPrizeTitle = String(lotterySettings.prizeTitle || "").slice(0, 120);
    }
    tx.create(entryRef, entryData);
    if (reservationRef) {
      tx.create(reservationRef, {
        entryId: entryRef.id,
        wantedMember: assignedMember,
        createdAt: FV.serverTimestamp()
      });
    }
  });
  if (duplicateRequest) {
    return { ok: true, wantedMember: assignedMember, deduplicated: true };
  }
  const pool = poolForResponse;
  if (isAutoGoTestPool(pool)) {
    await writeAutoGoAuditLog(poolId, {
      action: "reserve_test_pool",
      uid,
      wantedMember: assignedMember,
      assignedRank,
      actorUid: uid
    }).catch(() => {});
    return { ok: true, wantedMember: assignedMember, albumPrice: null, test: true, ...(allocationForResponse || {}) };
  }
  const priceYen = Number(pool.unitPriceYen || pool.albumPrice || pool.purchasePrice || 0);
  return {
    ok: true,
    wantedMember: assignedMember,
    albumPrice: priceYen || null,
    ...(allocationForResponse || {})
  };
});

exports.cancelAutoGoEntry = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const poolId = String((request.data || {}).poolId || "");
  const requestedEntryId = String((request.data || {}).entryId || "");
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  let entryRef = requestedEntryId ? poolRef.collection("entries").doc(requestedEntryId) : autoGoEntryRef(poolId, request.auth.uid);
  if (!requestedEntryId) {
    const userEntriesSnap = await poolRef.collection("entries").where("uid", "==", request.auth.uid).get();
    const reservedDocs = userEntriesSnap.docs.filter((d) => (d.data() || {}).status === "reserved");
    if (reservedDocs.length > 0) {
      entryRef = reservedDocs[reservedDocs.length - 1].ref;
    }
  }
  await db.runTransaction(async (tx) => {
    const [poolSnap, entrySnap] = await Promise.all([tx.get(poolRef), tx.get(entryRef)]);
    if (entrySnap.exists && String((entrySnap.data() || {}).uid || "") !== request.auth.uid) {
      throw new HttpsError("permission-denied", "cannot cancel another user's entry");
    }
    if (!poolSnap.exists || !entrySnap.exists || entrySnap.data().status !== "reserved") {
      throw new HttpsError("failed-precondition", "only unconfirmed entries can be cancelled");
    }
    if (poolSnap.data().status !== "recruiting") {
      throw new HttpsError("failed-precondition", "confirmed entries cannot be cancelled");
    }
    const pool = poolSnap.data();
    const member = entrySnap.data().wantedMember;
    const counts = { ...(pool.memberCounts || {}) };
    counts[member] = Math.max(0, (Number(counts[member]) || 0) - 1);
    tx.update(poolRef, {
      totalCount: Math.max(0, (Number(pool.totalCount) || 0) - 1),
      memberCounts: counts
    });
    tx.delete(entryRef);
  });
  return { ok: true };
});

exports.registerAutoGoReveal = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const { poolId, pulledMember } = request.data || {};
  if (typeof poolId !== "string" || !/^[\w-]{1,120}$/.test(poolId) ||
      typeof pulledMember !== "string" || !pulledMember) {
    throw new HttpsError("invalid-argument", "pool and member are required");
  }
  const entryId = resolveAutoGoEntryId((request.data || {}).entryId, request.auth.uid);
  await applyAutoGoRevealRegistration(poolId, request.auth.uid, pulledMember, entryId);
  return { ok: true };
});

exports.registerAutoGoArrival = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const poolId = String((request.data || {}).poolId || "");
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  const entryId = resolveAutoGoEntryId((request.data || {}).entryId, request.auth.uid);
  await applyAutoGoArrivalRegistration(poolId, request.auth.uid, entryId);
  const arrivalWindow = await tryStartAutoGoArrivalWindow(poolId, {});
  return {
    ok: true,
    arrivalCount: arrivalWindow.arrivalCount || 0,
    matchingDeadlineAtMs: arrivalWindow.revealDeadlineAtMs || null
  };
});

exports.registerAutoGoDelay = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const entryId = resolveAutoGoEntryId(data.entryId, request.auth.uid);
  const reason = String(data.reason || "").trim();
  if (!/^[\w-]{1,120}$/.test(poolId) || !reason || reason.length > 500) {
    throw new HttpsError("invalid-argument", "a delay reason is required");
  }
  const entryRef = autoGoEntryRef(poolId, entryId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(entryRef);
    if (!snap.exists || String(snap.data().uid || snap.id) !== request.auth.uid ||
        !["purchased", "arrived", "delayed"].includes(snap.data().status)) {
      throw new HttpsError("failed-precondition", "delay cannot be reported for this entry");
    }
    tx.update(entryRef, {
      isDelayed: true,
      delayReason: reason,
      delayReportedAt: FV.serverTimestamp(),
      delayedAt: FV.serverTimestamp()
    });
  });
  const poolSnap = await db.collection("auto_go_pools").doc(poolId).get();
  const ownerUid = String((poolSnap.data() || {}).createdBy || "");
  const adminRecipients = Array.from(new Set([...ADMIN_UIDS, ownerUid]))
    .filter((recipientUid) => recipientUid && recipientUid !== request.auth.uid);
  console.info("Auto-GO delay notification routing", {
    poolId,
    reporterUid: request.auth.uid,
    ownerUid: ownerUid || null,
    recipientCount: adminRecipients.length,
    skippedSelf: ADMIN_UIDS.length + (ownerUid ? 1 : 0) - adminRecipients.length
  });
  await Promise.all(adminRecipients.map((adminUid) => notify(adminUid, {
    id: `autogo_delay_${poolId}_${entryId}`,
    text: `Auto-GO「${poolId}」で遅延理由が登録されました（参加者UID: ${request.auth.uid}）：${reason}`,
    type: "admin",
    link: { k: "autogo", id: poolId },
    title: "⚠️ Auto-GO遅延報告"
  })));
  return { ok: true };
});

exports.registerAutoGoShipment = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const entryId = resolveAutoGoEntryId(data.entryId, request.auth.uid);
  const shippingPhotoUrl = String(data.shippingPhotoUrl || "");
  const shippingPhotoHash = String(data.shippingPhotoHash || "");
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  const trackingNumber = String((request.data || {}).trackingNumber || "").replace(/\D/g, "");
  const shippingMethod = String((request.data || {}).shippingMethod || "").trim();
  const shippingMemo = String((request.data || {}).shippingMemo || "").trim();
  if (trackingNumber.length < 10) {
    throw new HttpsError("invalid-argument", "追跡番号は半角数字10桁以上で入力してください。");
  }
  if (!shippingMethod || shippingMethod.length > 80 || shippingMemo.length > 300) {
    throw new HttpsError("invalid-argument", "発送方法を入力してください（80文字以内）。メモは300文字以内です。");
  }
  if (!shippingPhotoUrl || shippingPhotoUrl.length > 2000000) {
    throw new HttpsError("invalid-argument", "発送完了写真を登録してください。");
  }
  if (!/^[a-f0-9]{64}$/i.test(shippingPhotoHash)) {
    throw new HttpsError("invalid-argument", "発送完了写真のアップロードをやり直してください。");
  }
  const entryRef = autoGoEntryRef(poolId, entryId);
  const entriesRef = entryRef.parent;
  const photoHashRef = db.collection("auto_go_shipping_hashes").doc(shippingPhotoHash);
  let notifyUid = "";
  await db.runTransaction(async (tx) => {
    const [snap, entriesSnap, photoHashSnap] = await Promise.all([
      tx.get(entryRef),
      tx.get(entriesRef),
      tx.get(photoHashRef)
    ]);
    if (!snap.exists || String(snap.data().uid || snap.id) !== request.auth.uid ||
        snap.data().status !== "matched" || !snap.data().shipToAddress) {
      throw new HttpsError("failed-precondition", "発送完了写真を先にアップロードしてください。");
    }
    const savedPhotoUrl = snap.data().shippingPhotoUrl || snap.data().shippingProofUrl;
    if (savedPhotoUrl && savedPhotoUrl !== shippingPhotoUrl) {
      throw new HttpsError("failed-precondition", "発送完了写真を先にアップロードしてください。");
    }
    if (!photoHashSnap.exists) {
      throw new HttpsError("failed-precondition", "発送写真のアップロードを確認できませんでした。");
    }
    const photoRecord = photoHashSnap.data() || {};
    if (photoRecord.poolId !== poolId || photoRecord.uid !== request.auth.uid ||
        photoRecord.kind !== "shipping" ||
        (photoRecord.entryId && photoRecord.entryId !== entryId) ||
        (photoRecord.url && photoRecord.url !== shippingPhotoUrl) ||
        (!photoRecord.url &&
          (snap.data().shippingPhotoUrl || snap.data().shippingProofUrl) !== shippingPhotoUrl)) {
      throw new HttpsError("permission-denied", "発送写真がこのエントリー用にアップロードされていません。");
    }
    const duplicate = entriesSnap.docs.some((entry) =>
      entry.id !== entryId &&
      String(entry.data().trackingNumber || "").replace(/\D/g, "") === trackingNumber
    );
    if (duplicate) {
      throw new HttpsError("already-exists", "この追跡番号は同じプール内ですでに使用されています。");
    }
    const sender = snap.data();
    const receiverRef = sender.sendToUid ? autoGoEntryRef(poolId, sender.sendToUid) : null;
    let receiver = null;
    if (receiverRef) {
      // Firestore: トランザクション内の読み取りは書き込みより前に行う
      const receiverSnap = await tx.get(receiverRef);
      receiver = receiverSnap.exists ? receiverSnap.data() : null;
    }
    tx.update(entryRef, {
      shippedDone: true,
      shippedAt: FV.serverTimestamp(),
      trackingNumber,
      shippingMethod,
      shippingMemo,
      shippingPhotoUrl,
      shippingProofUrl: shippingPhotoUrl,
      shippingProofHash: shippingPhotoHash,
      shippingProofSavedAt: FV.serverTimestamp(),
      shippingProofStorage: shippingPhotoUrl.startsWith("data:") ? "firestore" : "gcs"
    });
    tx.update(photoHashRef, { entryId, usedAt: FV.serverTimestamp() });
    // 受取側が他人のエントリーを読まなくても追跡できるようコピー
    if (receiverRef) {
      notifyUid = String(receiver?.uid || receiverRef.id);
      tx.update(receiverRef, {
        incomingTrackingNumber: trackingNumber,
        incomingShippedAt: FV.serverTimestamp(),
        incomingShipperName: sender.userName || "参加者",
        incomingShippingPhotoUrl: shippingPhotoUrl
      });
    }
  });
  if (notifyUid && notifyUid !== request.auth.uid) {
    console.info("Auto-GO shipment notification routing", {
      poolId,
      senderUid: request.auth.uid,
      recipientUid: notifyUid
    });
    await notify(notifyUid, {
      id: `autogo_incoming_${poolId}_${entryId}`,
      text: `Auto-GOの割当商品が発送されました。発送写真と追跡番号を取引画面で確認できます。`,
      type: "info",
      link: { k: "autogo", id: poolId },
      title: "📦 Auto-GO発送通知"
    }).catch((e) => console.warn("incoming ship notify", e));
  } else {
    console.info("Auto-GO shipment notification skipped", {
      poolId,
      senderUid: request.auth.uid,
      recipientUid: notifyUid || null,
      reason: notifyUid ? "self_recipient" : "no_matched_recipient"
    });
  }
  return { ok: true };
});

exports.registerAutoGoReceipt = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const poolId = String((request.data || {}).poolId || "");
  const entryId = resolveAutoGoEntryId((request.data || {}).entryId, request.auth.uid);
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  await applyAutoGoReceiptRegistration(poolId, request.auth.uid, entryId);
  return { ok: true };
});

function tradePushCopy(t) {
  const who = String(t.applicantName || "相手").slice(0, 24);
  const item = String(t.postGive || "出品").replace(/\s+/g, " ").slice(0, 60);
  const price = Number(t.postPrice || 0);
  const yen = price > 0 ? " ¥" + price.toLocaleString("ja-JP") : "";
  const slots = Array.isArray(t.bundleIndexes) && t.bundleIndexes.length
    ? " 枠" + t.bundleIndexes.map((n) => Number(n) + 1).join("・")
    : "";
  if (t.kind === "group") return { title: "共同購入の参加", text: `${who}さんが参加しました：${item}` };
  if (t.isBundle) return { title: "枠の申し込み", text: `${who}さんが申し込みました${slots}：${item}` };
  if (t.isBuy) return { title: "買取の申し込み", text: `${who}さんから買取の申し込み：${item}${yen}` };
  if (t.isSell) return { title: "購入申請", text: `${who}さんから購入申請：${item}${yen}` };
  if (t.postWant) return { title: "交換申請", text: `${who}さんから交換申請：${item} → ${String(t.postWant).slice(0, 40)}` };
  return { title: "新しい申し込み", text: `${who}さんから申し込み：${item}${yen}` };
}

function isActiveTradeStatus(status) {
  return ["pending", "requested", "negotiating", "shipping"].includes(String(status || "").toLowerCase());
}

// ===== 新しい申し込み／参加 → 出品者へ =====
exports.onTradeCreated = onDocumentCreated("trades/{tradeId}", async (event) => {
  const tradeId = event.params.tradeId;
  const t = event.data.data() || {};
  console.log("FCM notification trigger", {
    event: "onTradeCreated",
    tradeId,
    targetUid: t.ownerId || null,
    tokenCount: null,
    status: t.status || null
  });
  if (!isActiveTradeStatus(t.status)) {
    console.log("FCM notification trigger skipped", {
      event: "onTradeCreated",
      tradeId,
      targetUid: t.ownerId || null,
      tokenCount: null,
      skipReason: "inactive_trade_status",
      status: t.status || null
    });
    return;
  }
  const isPurchaseRequest = t.isSell === true && t.isBuy !== true;
  if (isPurchaseRequest && (
    !t.ownerId ||
    !t.applicantId ||
    t.ownerId === t.applicantId ||
    t.cancelRequest ||
    t.cancelledBy ||
    t.adminCancelled
  )) {
    console.log("FCM notification trigger skipped", {
      event: "onTradeCreated",
      tradeId,
      targetUid: t.ownerId || null,
      tokenCount: null,
      skipReason: "invalid_purchase_request",
      status: t.status || null
    });
    return;
  }
  if (!t.ownerId) {
    console.log("FCM notification trigger skipped", {
      event: "onTradeCreated",
      tradeId,
      targetUid: null,
      tokenCount: 0,
      skipReason: "missing_owner_id",
      status: t.status || null
    });
    return;
  }
  const copy = tradePushCopy(t);
  await notify(t.ownerId, {
    ...(isPurchaseRequest ? {
      id: `purchase_request_${tradeId}`,
      once: true,
      guardTradeId: tradeId,
      sentFlag: "purchaseNotificationSent"
    } : {}),
    text: copy.text,
    type: "success",
    link: { k: "trade", id: tradeId },
    title: copy.title
  });
});

// ===== メッセージ → 相手へ（取引ごとに1件へ集約） =====
exports.onMessageCreated = onDocumentCreated("trades/{tradeId}/messages/{msgId}", async (event) => {
  const m = event.data.data() || {}, tid = event.params.tradeId;
  const messageType = String(m.type || m.messageType || "").toLowerCase();
  const systemText = String(m.text || "").trim();
  if (m.isSystem === true ||
      m.system === true ||
      ["system", "status", "trade_offer", "status_change"].includes(messageType) ||
      /^(?:交換を申し込みました|差し出しトレカ画像|【配送先情報を共有しました】|合意が成立しました|取引が完了しました|(?:交換|取引)申請(?:が)?(?:届き|受け付け)|(?:ステータス|状態)(?:が|を).*(?:変更|更新))/.test(systemText)) {
    console.info("FCM notification skipped", {
      event: "onMessageCreated",
      tradeId: tid,
      messageId: event.params.msgId,
      targetUid: null,
      tokenCount: 0,
      skipReason: "system_message"
    });
    return;
  }
  const ts = await db.collection("trades").doc(tid).get();
  if (!ts.exists) {
    console.log("FCM notification trigger skipped", {
      event: "onMessageCreated",
      tradeId: tid,
      targetUid: null,
      tokenCount: null,
      skipReason: "trade_not_found"
    });
    return;
  }
  const trade = ts.data() || {};
  const participants = Array.isArray(trade.participants) && trade.participants.length
    ? trade.participants
    : [trade.ownerId, trade.applicantId].filter(Boolean);
  const to = participants.find((uid) => uid && uid !== m.senderId);
  console.log("FCM notification trigger", {
    event: "onMessageCreated",
    tradeId: tid,
    targetUid: to || null,
    tokenCount: null,
    senderUid: m.senderId || null
  });
  if (!to) {
    console.log("FCM notification trigger skipped", {
      event: "onMessageCreated",
      tradeId: tid,
      targetUid: null,
      tokenCount: null,
      skipReason: "recipient_not_in_trade_participants"
    });
    return;
  }
  const body = m.image && !m.text ? "📷 写真が届きました" : String(m.text || "").slice(0, 60);
  await notify(to, {
    id: "msg_" + tid,
    text: `${m.senderName}：${body}`,
    link: { k: "trade", id: tid },
    title: "新着メッセージ"
  });
});

// ===== 取引の状態変化 =====
exports.onTradeUpdated = onDocumentUpdated("trades/{tradeId}", async (event) => {
  const b = event.data.before.data(), a = event.data.after.data(), tid = event.params.tradeId;
  const link = { k: "trade", id: tid }, both = [a.ownerId, a.applicantId];
  const tradeBuyerId = a.isBuy === true ? a.ownerId : a.applicantId;
  const tradeSellerId = a.isBuy === true ? a.applicantId : a.ownerId;
  console.log("FCM notification trigger", {
    event: "onTradeUpdated",
    tradeId: tid,
    targetUid: both.filter(Boolean),
    tokenCount: null,
    statusBefore: b.status || null,
    statusAfter: a.status || null
  });
  const name = (u) => (u === a.ownerId ? a.ownerName : a.applicantName);
  const other = (u) => (u === a.ownerId ? a.applicantId : a.ownerId);
  const jobs = [];

  if (a.isSell === true && a.buyerRated === true && b.buyerRated !== true && tradeSellerId) {
    jobs.push(notify(tradeSellerId, {
      id: `buyer_rated_${tid}`,
      once: true,
      text: "購入者から受け取り評価が届きました。購入者を評価すると、お互いの評価が公開され取引完了となります。",
      type: "success",
      link,
      title: "受け取り評価が届きました"
    }));
  }

  const blindSaleCompleted = a.isSell === true && a.ratingsRevealed === true;
  const bothParticipantsReceived = a.received &&
    a.received[a.ownerId] === true && a.received[a.applicantId] === true;
  if (a.status === "completed" && b.status !== "completed" &&
      (blindSaleCompleted || bothParticipantsReceived) &&
      a.ownerId && a.applicantId && a.ownerId !== a.applicantId) {
    const userIds = [a.ownerId, a.applicantId].sort();
    const completedAt = event.data.after.updateTime?.toDate() || new Date();
    const completedDate = jstDate(completedAt);
    const month = completedDate.slice(0, 7);
    const pairId = createHash("sha256").update(userIds.join(":")).digest("hex");
    const pairRef = db.collection("tradePointPairs").doc(`${month}_${pairId}`);
    const tradeRef = db.collection("trades").doc(tid);
    const usageRefs = userIds.map((uid) => db.collection("tradePointUsage")
      .doc(`${month}_${createHash("sha256").update(uid).digest("hex")}`));
    const userRefs = userIds.map((uid) => db.collection("users").doc(uid));
    await db.runTransaction(async (tx) => {
      const [tradeSnap, pairSnap, ...rest] = await Promise.all([
        tx.get(tradeRef), tx.get(pairRef), ...usageRefs.map((ref) => tx.get(ref)),
        ...userRefs.map((ref) => tx.get(ref)), tx.get(db.collection("config").doc("pointCampaign"))
      ]);
      const usageSnaps = rest.slice(0, 2);
      const userSnaps = rest.slice(2, 4);
      const campaignSnap = rest[4];
      if (!tradeSnap.exists || tradeSnap.data().pointsAwarded !== undefined) return;
      const currentTrade = tradeSnap.data();
      const currentBuyerId = currentTrade.isBuy === true
        ? currentTrade.ownerId
        : currentTrade.applicantId;
      if (currentTrade.isSell === true && currentTrade.ratingsRevealed === true) {
        if (currentTrade.received?.[currentBuyerId] !== true) return;
      } else if (!currentTrade.received ||
          currentTrade.received[userIds[0]] !== true ||
          currentTrade.received[userIds[1]] !== true) return;
      if (pairSnap.exists || usageSnaps.some((snap) => Number(snap.data()?.count || 0) >= 5)) {
        tx.update(tradeRef, { pointsAwarded: false, pointsAwardedMonth: month });
        return;
      }
      const campaign = campaignSnap.exists ? campaignSnap.data() : {};
      const isDoubleDay = campaign.doubleActive === true ||
        (Array.isArray(campaign.doublePointDates) ? campaign.doublePointDates : []).includes(completedDate);
      const points = isDoubleDay ? 40 : 20;
      userRefs.forEach((ref, i) => {
        const user = userSnaps[i].exists ? userSnaps[i].data() : {};
        tx.set(ref, {
          points: (Number(user.points) || 0) + points,
          pointHistory: appendPointHistory(user.pointHistory, points, "trade", "取引完了ポイント")
        }, { merge: true });
        tx.set(usageRefs[i], { count: Number(usageSnaps[i].data()?.count || 0) + 1 }, { merge: true });
      });
      tx.create(pairRef, { tradeId: tid, month, userIds, createdAt: FV.serverTimestamp() });
      tx.update(tradeRef, { pointsAwarded: true, pointsAwardedMonth: month, pointsAwardedAt: FV.serverTimestamp() });
    });
  }

  if (a.cancelRequest && !b.cancelRequest) {
    jobs.push(notify(other(a.cancelRequest.by), {
      text: `${name(a.cancelRequest.by)} さんからキャンセル申請が届きました`, type: "admin", link, title: "キャンセル申請"
    }));
  }

  if (a.status !== b.status) {
    if (a.status === "shipping") {
      both.forEach((u) => jobs.push(notify(u, { text: `合意が成立しました。決済・発送へ進んでください：${a.postGive}`, type: "success", link, title: "合意が成立" })));
    } else if (a.status === "completed") {
      if (a.isSell === true && a.ratingsRevealed === true) {
        jobs.push(notify(tradeBuyerId, {
          id: `blind_rating_completed_${tid}`,
          once: true,
          text: "出品者が評価を完了し、取引が完了しました（評価が公開されました）",
          type: "success",
          link,
          title: "取引が完了しました"
        }));
        jobs.push(notify(tradeSellerId, {
          id: `blind_rating_completed_seller_${tid}`,
          once: true,
          text: `お互いの評価が公開され、取引が完了しました：${a.postGive || "取引"}`,
          type: "success",
          link,
          title: "取引が完了しました"
        }));
      } else {
        both.forEach((u) => jobs.push(notify(u, { text: `取引が完了しました。相手の評価をお願いします：${a.postGive}`, type: "success", link, title: "取引が完了" })));
      }
      jobs.push(clearTradeShippingCollection(tid));
    } else if (a.status === "cancelled") {
      if (a.adminCancelled) {
        both.forEach((u) => jobs.push(notify(u, { text: `運営により取引がキャンセルされました：${a.postGive}`, type: "admin", link, title: "運営がキャンセル" })));
      } else {
        const by = a.cancelledBy || (a.cancelRequest && a.cancelRequest.by);
        if (by) jobs.push(notify(other(by), { text: `${name(by)} さんが取引をキャンセルしました：${a.postGive}`, link, title: "取引がキャンセル" }));
      }
      jobs.push(clearTradeShippingCollection(tid));
    }
  }

  for (const u of both) {
    if (a.shipped && a.shipped[u] && !(b.shipped && b.shipped[u])) {
      jobs.push(notify(other(u), { text: `${name(u)} さんが決済／発送を完了しました：${a.postGive || "取引"}`, link, title: "発送・決済の更新" }));
    }
  }
  if (!jobs.length) {
    console.log("FCM notification trigger skipped", {
      event: "onTradeUpdated",
      tradeId: tid,
      targetUid: both.filter(Boolean),
      tokenCount: null,
      skipReason: "no_notifiable_field_transition",
      statusBefore: b.status || null,
      statusAfter: a.status || null
    });
  }
  await Promise.all(jobs);
});

// exchangeXToken lives in codebase "x" (functions-x/)
// authWithLine / linkLineAccount / exchangeLineToken live in codebase "line" (functions-line/)
// so deploy discovery does not load this large default index (fixes 10s backend-spec timeout).

const PUBLIC_PROFILE_PLACEHOLDERS = new Set(["匿名ファン", "ゲスト", "ユーザー", "名無し", "名無しユーザー"]);

function publicProfileLabel(value, max = 80) {
  if (typeof value !== "string") return "";
  const text = value.trim().slice(0, max);
  return text && !PUBLIC_PROFILE_PLACEHOLDERS.has(text) ? text : "";
}

function publicProfileDisplayName(user, profile, allowLegacyDisplayFields = false) {
  const fields = ["nickname", "nickName", "username", "userName", "user_name"];
  if (allowLegacyDisplayFields) fields.push("displayName", "display_name", "fullName");
  const sources = [profile || {}, user || {}];
  for (const field of fields) {
    for (const source of sources) {
      const label = publicProfileLabel(source[field]);
      if (label) return label;
    }
  }
  return "";
}

function storedSocialCount(user, profile, key) {
  const arrayKey = key === "followerCount" ? "followers" : "following";
  let best = 0;
  [user?.[key], profile?.[key]].forEach((value) => {
    const count = Number(value);
    if (Number.isFinite(count) && count > best) best = count;
  });
  [user?.[arrayKey], profile?.[arrayKey]].forEach((value) => {
    if (Array.isArray(value) && value.length > best) best = value.length;
  });
  return best;
}

exports.getPublicProfileStats = onCall(async (request) => {
  const uid = typeof request.data?.uid === "string" ? request.data.uid.trim() : "";
  if (!uid || uid.length > 128 || /[\/\s]/.test(uid)) {
    throw new HttpsError("invalid-argument", "ユーザーIDを確認してください");
  }
  const follows = db.collection("profile_follows");
  const viewerUid = request.auth?.uid || "";
  const followId = viewerUid
    ? createHash("sha256").update(`${viewerUid}\0${uid}`).digest("hex")
    : "";
  const [trades, reviews, followers, following, listings, userSnapshot, followSnapshot] = await Promise.all([
    db.collection("trades")
      .where("participants", "array-contains", uid)
      .select("status", "isBuy", "isSell", "isBundleRequest", "kind", "ownerId", "applicantId")
      .get(),
    db.collection("reviews")
      .where("toId", "==", uid)
      .select("tradeId")
      .get(),
    follows.where("followingUid", "==", uid).count().get(),
    follows.where("followerUid", "==", uid).count().get(),
    db.collection("posts").where("userId", "==", uid).count().get(),
    db.collection("users").doc(uid).get(),
    viewerUid ? follows.doc(followId).get() : Promise.resolve(null)
  ]);
  const reviewedTradeIds = new Set(reviews.docs.map((review) => review.data().tradeId).filter(Boolean));
  const tradeTypes = new Map();
  trades.docs.forEach((snapshot) => {
    if (reviewedTradeIds.has(snapshot.id)) tradeTypes.set(snapshot.id, publicReviewTradeType(snapshot.data(), uid));
  });
  const profile = userSnapshot.exists && userSnapshot.get("profile") && typeof userSnapshot.get("profile") === "object"
    ? userSnapshot.get("profile")
    : {};
  const user = userSnapshot.exists ? (userSnapshot.data() || {}) : {};
  let displayName = publicProfileDisplayName(user, profile, !userSnapshot.exists);
  if (!displayName && !userSnapshot.exists) {
    try {
      const authUser = await admin.auth().getUser(uid);
      displayName = publicProfileLabel(authUser.displayName);
    } catch (_) {}
  }
  const avatarUrl = profile.photoUpdatedAt && typeof profile.photo === "string" &&
    (/^https:\/\/\S+$/i.test(profile.photo) || /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(profile.photo))
    ? profile.photo
    : "";
  const sanitizeHandle = (value) => {
    if (typeof value !== "string") return "";
    return value.trim().replace(/^@+/, "").slice(0, 50);
  };
  const xId = sanitizeHandle(profile.xId || profile.twitter || profile.xUsername || "");
  const instagram = sanitizeHandle(profile.instagram || "");
  const oshiGroup = typeof profile.oshiGroup === "string" ? profile.oshiGroup.trim().slice(0, 40) : "";
  const oshiMember = typeof profile.oshiMember === "string" ? profile.oshiMember.trim().slice(0, 40) : "";
  // 未設定は公開扱い（明示的に false のときだけ非公開）
  const collectionPublic = !userSnapshot.exists
    ? true
    : userSnapshot.get("collectionPublic") !== false;
  const myCards = userSnapshot.exists && userSnapshot.get("myCards") && typeof userSnapshot.get("myCards") === "object"
    ? userSnapshot.get("myCards")
    : {};
  const ownedCardIds = [];
  if (collectionPublic || viewerUid === uid) {
    Object.keys(myCards).forEach((cardId) => {
      const status = myCards[cardId];
      const owned = (typeof status === "number" && status > 0) || status === "owned" || status === "trade";
      if (!owned) return;
      if (ownedCardIds.length >= 300) return;
      ownedCardIds.push(String(cardId).slice(0, 120));
    });
  }
  return {
    completedCount: trades.docs.reduce((count, trade) =>
      count + (["completed", "done"].includes(trade.data().status) ? 1 : 0), 0),
    tradeTypes: Object.fromEntries(tradeTypes),
    displayName,
    avatarUrl,
    bio: typeof profile.bio === "string" ? profile.bio.trim().slice(0, 500) : "",
    xId,
    instagram,
    oshiGroup,
    oshiMember,
    followerCount: Math.max(Number(followers.data().count) || 0, storedSocialCount(user, profile, "followerCount")),
    followingCount: Math.max(Number(following.data().count) || 0, storedSocialCount(user, profile, "followingCount")),
    listingCount: listings.data().count,
    isFollowing: !!followSnapshot?.exists,
    collectionPublic,
    ownedCardIds,
    dailyGachaStreak: Number(userSnapshot.get("dailyGachaStreak")) || 0,
    dailyGachaTotal: Number(userSnapshot.get("dailyGachaTotal")) || 0,
    collectorPoints: Number(userSnapshot.get("collectorPoints")) || 0,
    uploadedCardCount: Math.max(0, Math.floor(Number(userSnapshot.get("uploadedCardCount")) || 0)),
    earlyUploader: userSnapshot.get("earlyUploader") === true,
    earlyUploaderNumber: Math.max(0, Math.floor(Number(userSnapshot.get("earlyUploaderNumber")) || 0)),
    showCollectorBadge: userSnapshot.get("showCollectorBadge") !== false
  };
});

const ownedRankingResultCache = { expiresAt: 0, overall: [], byGroup: new Map(), groups: [] };

function ownedRankingGroupKey(value) {
  return String(value || "")
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("ja-JP")
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function ownedRankingCount(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["owned", "trade", "持っている", "所持", "譲"].includes(text)) return 1;
    const numeric = Number(text);
    return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
  }
  if (!value || typeof value !== "object") return 0;
  const status = String(value.status || value.value || value.state || "").trim().toLowerCase();
  if (["want", "none", "missing", "unowned", "未所持", "欲しい"].includes(status)) return 0;
  const count = [value.count, value.qty, value.quantity, value.ownedCount, value.copies, value.value]
    .map(Number)
    .find((number) => Number.isFinite(number) && number > 0);
  if (["owned", "trade", "持っている", "所持", "譲"].includes(status) || value.owned === true) {
    return Math.max(1, Math.floor(count || 1));
  }
  return count ? Math.floor(count) : 0;
}

function ownedRankingCardId(value, fallback = "") {
  if (typeof value === "string" || typeof value === "number") return String(value).trim() || fallback;
  if (!value || typeof value !== "object") return fallback;
  return String(value.id || value.cardId || value.catalogId || value.catalogCardId || value.sourceId || fallback).trim();
}

function ownedRankingGroupName(value) {
  if (typeof value === "number") return "";
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  return String(value.kpopGroup || value.group || value.groupName || value.groupId || "").trim();
}

exports.getOwnedCardRankings = onCall({
  cors: true,
  timeoutSeconds: 120,
  memory: "1GiB",
  maxInstances: 4,
  concurrency: 1
}, async (request) => {
  const requestedGroup = typeof request.data?.group === "string" ? request.data.group.trim().slice(0, 80) : "";
  const requestedGroupKey = ownedRankingGroupKey(requestedGroup);
  const now = Date.now();
  const cachedGroupAvailable = !requestedGroupKey || ownedRankingResultCache.byGroup.has(requestedGroupKey);
  if (request.data?.force !== true && cachedGroupAvailable && ownedRankingResultCache.expiresAt > now) {
    const cachedRows = requestedGroupKey
      ? ownedRankingResultCache.byGroup.get(requestedGroupKey) || []
      : ownedRankingResultCache.overall;
    return { rows: cachedRows.slice(0, 100), groups: ownedRankingResultCache.groups, cached: true };
  }

  const hints = new Map();
  const hintedGroups = new Map();
  const rawHints = Array.isArray(request.data?.catalogHints) ? request.data.catalogHints : [];
  rawHints.slice(0, 15000).forEach((hint) => {
    const id = ownedRankingCardId(hint);
    if (!id || id.includes("/") || !hint || typeof hint !== "object") return;
    const group = ownedRankingGroupName(hint);
    hints.set(id, {
      kpopGroup: group,
      imageSource: String(hint.imageSource || "").toLowerCase(),
      staticPack: hint.staticPack === true,
      admin: hint.admin === true,
      custom: hint.custom === true,
      source: String(hint.source || ""),
      ownerUid: String(hint.ownerUid || ""),
      createdBy: String(hint.createdBy || ""),
      systemSeed: hint.systemSeed === true,
      isSystemSeed: hint.isSystemSeed === true,
      virtualTemplate: hint.virtualTemplate === true,
      templateOnly: hint.templateOnly === true
    });
    if (group) hintedGroups.set(ownedRankingGroupKey(group), group);
  });

  const byUid = new Map();
  const knownGroups = new Map(hintedGroups);
  const groupAliases = new Map();
  const rememberGroup = (name) => {
    const label = String(name || "").trim();
    const key = ownedRankingGroupKey(label);
    if (!key) return;
    knownGroups.set(key, label);
    if (!groupAliases.has(key)) groupAliases.set(key, new Set());
    groupAliases.get(key).add(label);
  };
  hintedGroups.forEach((name) => rememberGroup(name));
  if (requestedGroup && requestedGroupKey) rememberGroup(requestedGroup);
  const ensureUser = (uid) => {
    const id = String(uid || "").trim();
    if (!id) return null;
    if (!byUid.has(id)) {
      byUid.set(id, {
        uid: id,
        profile: {},
        cards: new Map(),
        cachedTotal: 0,
        cachedByGroup: new Map(),
        groupEntryCounts: new Map()
      });
    }
    return byUid.get(id);
  };
  const mergeProfile = (target, raw = {}) => {
    const profile = raw.profile && typeof raw.profile === "object" ? raw.profile : {};
    target.profile = {
      displayName: target.profile.displayName || String(
        profile.nickname || profile.displayName || raw.displayName || raw.nickname || ""
      ).trim().slice(0, 80),
      photoURL: target.profile.photoURL || String(
        profile.photoURL || profile.photoUrl || profile.avatarUrl || raw.photoURL || raw.photoUrl || ""
      ).slice(0, 2000),
      public: target.profile.public !== false && raw.public !== false && raw.collectionPublic !== false
    };
  };
  const addGroupCache = (target, rawMap) => {
    if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return;
    const countsInMap = new Map();
    Object.entries(rawMap).forEach(([name, value]) => {
      const key = ownedRankingGroupKey(name);
      if (!key) return;
      const count = ownedRankingCount(value);
      if (count <= 0) return;
      const displayName = typeof value === "object" ? ownedRankingGroupName(value) || name : name;
      rememberGroup(displayName);
      countsInMap.set(key, (countsInMap.get(key) || 0) + count);
    });
    countsInMap.forEach((count, key) => {
      target.cachedByGroup.set(key, Math.max(target.cachedByGroup.get(key) || 0, count));
    });
  };
  const addCachedTotals = (target, raw = {}) => {
    ["ownedCount", "totalOwnedCount", "ownedCardsCount", "myCardsCount", "myCardCount", "photocardCount", "photocardsCount", "ownedPhotocardCount", "cardCount", "collectionCount"]
      .forEach((field) => {
        const count = ownedRankingCount(raw[field]);
        if (count > 0) target.cachedTotal = Math.max(target.cachedTotal, count);
      });
    ["ownedByGroup", "ownedCardsByGroup", "groupOwnedCounts", "collectionByGroup", "photocardCountsByGroup", "ownedCountByGroup", "ownedCardCountsByGroup", "myCardsByGroup", "groupCardCounts", "collectionCountsByGroup"]
      .forEach((field) => addGroupCache(target, raw[field]));
    if (Array.isArray(raw.rankedGroups)) {
      raw.rankedGroups.forEach((group) => {
        const name = String(group || "").trim();
        if (name) rememberGroup(name);
      });
    }
  };
  const addCard = (target, id, raw, detail = {}, custom = {}, inheritedGroup = "") => {
    const cardId = String(id || "").trim();
    const count = ownedRankingCount(raw);
    if (!cardId || !count) return;
    const previous = target.cards.get(cardId) || { count: 0, detail: {}, custom: {}, record: {}, group: "" };
    const rawObject = raw && typeof raw === "object" ? raw : {};
    const nextDetail = detail && typeof detail === "object" ? detail : {};
    const nextCustom = custom && typeof custom === "object" ? custom : {};
    const group = ownedRankingGroupName(rawObject) || ownedRankingGroupName(nextDetail)
      || ownedRankingGroupName(nextCustom) || inheritedGroup || previous.group;
    if (group) rememberGroup(group);
    target.cards.set(cardId, {
      count: Math.max(previous.count, count),
      detail: Object.keys(previous.detail).length ? previous.detail : nextDetail,
      custom: Object.keys(previous.custom).length ? previous.custom : nextCustom,
      record: Object.keys(previous.record).length ? previous.record : rawObject,
      group: previous.group || group
    });
  };
  const cardLike = (value) => value && typeof value === "object" && !Array.isArray(value)
    && ["status", "value", "state", "count", "qty", "quantity", "owned", "imageSource", "personalPhoto", "member", "kpopGroup"]
      .some((key) => Object.prototype.hasOwnProperty.call(value, key));
  const assumeOwnedLegacyEntry = (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value) || ownedRankingCount(value) > 0) return value;
    const status = String(value.status || value.value || value.state || "").trim().toLowerCase();
    if (["want", "none", "missing", "unowned", "未所持", "欲しい"].includes(status) || value.owned === false) return value;
    return { ...value, status: "owned" };
  };
  const walkLegacyCards = (target, value, sourceName, detailMap = {}, customMap = new Map(), inheritedGroup = "", depth = 0) => {
    if (depth > 5 || value == null) return;
    if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        if (typeof entry === "string" || typeof entry === "number") {
          addCard(target, String(entry), { status: "owned" }, detailMap[String(entry)], customMap.get(String(entry)), inheritedGroup);
          return;
        }
        const id = ownedRankingCardId(entry);
        if (id) {
          const ownedEntry = assumeOwnedLegacyEntry(entry);
          addCard(target, id, ownedEntry, detailMap[id] || entry.details, customMap.get(id) || entry.customCard, inheritedGroup);
        } else {
          walkLegacyCards(target, entry, `${sourceName}:${index}`, detailMap, customMap, inheritedGroup, depth + 1);
        }
      });
      return;
    }
    if (typeof value !== "object") return;
    const ownId = ownedRankingCardId(value);
    if (ownId) {
      addCard(target, ownId, value, detailMap[ownId] || value.details, customMap.get(ownId) || value.customCard, inheritedGroup);
      return;
    }
    Object.entries(value).forEach(([key, entry]) => {
      if (["updatedAt", "createdAt", "imageUrl", "photoUrl", "profile", "displayName", "photoURL"].includes(key)) return;
      const groupKey = ownedRankingGroupKey(key);
      const nextGroup = knownGroups.has(groupKey) ? knownGroups.get(groupKey) : inheritedGroup;
      if (entry == null || typeof entry !== "object" || cardLike(entry)) {
        const ownedEntry = assumeOwnedLegacyEntry(entry);
        addCard(target, key, ownedEntry, detailMap[key] || entry?.details, customMap.get(key) || entry?.customCard, nextGroup);
      } else {
        walkLegacyCards(target, entry, `${sourceName}:${key}`, detailMap, customMap, nextGroup, depth + 1);
      }
    });
  };
  const customMapFor = (customCards) => new Map(
    (Array.isArray(customCards) ? customCards : [])
      .filter((card) => card && card.id != null)
      .map((card) => [String(card.id), card])
  );

  const [usersSnapshot, cardDocsSnapshot, rankingSnapshot, publicSnapshot] = await Promise.all([
    db.collection("users").select(
      "profile", "displayName", "nickname", "photoURL", "photoUrl", "avatarUrl", "collectionPublic",
      "myCards", "myCardDetails", "customCards", "ownedCards", "photocards", "collection",
      "ownedCount", "totalOwnedCount", "ownedCardsCount", "myCardsCount", "myCardCount", "photocardCount", "photocardsCount", "ownedPhotocardCount", "cardCount", "collectionCount",
      "ownedByGroup", "ownedCardsByGroup", "groupOwnedCounts", "collectionByGroup", "photocardCountsByGroup", "ownedCountByGroup", "ownedCardCountsByGroup", "myCardsByGroup", "groupCardCounts", "collectionCountsByGroup", "rankedGroups"
    ).get(),
    db.collectionGroup("myCards").select("id", "status", "value", "count", "details", "customCard", "imageUrl", "photoUrl", "image", "backImageUrl").get(),
    db.collection("collectionRankings").select("uid", "displayName", "photoURL", "public", "ownedCount", "ownedByGroup", "rankedGroups").get(),
    db.collection("publicCollections").select("uid", "public", "ownedCount", "cards").get()
  ]);

  usersSnapshot.forEach((docSnap) => {
    const raw = docSnap.data() || {};
    const target = ensureUser(docSnap.id);
    mergeProfile(target, raw);
    addCachedTotals(target, raw);
    const details = raw.myCardDetails && typeof raw.myCardDetails === "object" ? raw.myCardDetails : {};
    const customMap = customMapFor(raw.customCards);
    ["myCards", "ownedCards", "photocards", "collection"].forEach((field) => {
      walkLegacyCards(target, raw[field], field, details, customMap);
    });
  });
  cardDocsSnapshot.forEach((docSnap) => {
    const segments = docSnap.ref.path.split("/");
    if (segments.length !== 4 || segments[0] !== "users" || segments[2] !== "myCards") return;
    const target = ensureUser(segments[1]);
    const raw = docSnap.data() || {};
    addCard(target, raw.id || docSnap.id, raw, raw.details, raw.customCard);
  });
  rankingSnapshot.forEach((docSnap) => {
    const raw = docSnap.data() || {};
    const target = ensureUser(raw.uid || docSnap.id);
    mergeProfile(target, raw);
    addCachedTotals(target, raw);
  });
  publicSnapshot.forEach((docSnap) => {
    const raw = docSnap.data() || {};
    const target = ensureUser(raw.uid || docSnap.id);
    mergeProfile(target, raw);
    addCachedTotals(target, raw);
    walkLegacyCards(target, raw.cards, `public:${docSnap.id}`);
  });

  const cardIds = new Set();
  byUid.forEach((target) => target.cards.forEach((_, id) => cardIds.add(id)));
  const catalogMeta = new Map(hints);
  const cardIdList = [...cardIds].filter((id) => !id.includes("/")).slice(0, 30000);
  for (let start = 0; start < cardIdList.length; start += 250) {
    const refs = cardIdList.slice(start, start + 250).map((id) => db.collection("cardCatalog").doc(id));
    try {
      const docs = await db.getAll(...refs);
      docs.forEach((docSnap) => {
        if (!docSnap.exists) return;
        const raw = docSnap.data() || {};
        const hinted = catalogMeta.get(docSnap.id) || {};
        catalogMeta.set(docSnap.id, {
          kpopGroup: ownedRankingGroupName(raw) || hinted.kpopGroup || "",
          imageSource: String(raw.imageSource || hinted.imageSource || "").toLowerCase(),
          staticPack: raw.staticPack === true || hinted.staticPack === true,
          admin: raw.admin === true || hinted.admin === true,
          custom: raw.custom === true || hinted.custom === true,
          source: String(raw.source || hinted.source || ""),
          ownerUid: String(raw.ownerUid || hinted.ownerUid || ""),
          createdBy: String(raw.createdBy || hinted.createdBy || ""),
          systemSeed: raw.systemSeed === true || hinted.systemSeed === true,
          isSystemSeed: raw.isSystemSeed === true || hinted.isSystemSeed === true,
          virtualTemplate: raw.virtualTemplate === true || hinted.virtualTemplate === true,
          templateOnly: raw.templateOnly === true || hinted.templateOnly === true
        });
      });
    } catch (error) {
      console.warn("ranking catalog metadata lookup skipped:", error?.code || error);
      break;
    }
  }

  catalogMeta.forEach((meta) => {
    const name = ownedRankingGroupName(meta);
    if (name) rememberGroup(name);
  });

  const groupsToRead = new Map(knownGroups);
  if (requestedGroup && requestedGroupKey) groupsToRead.set(requestedGroupKey, requestedGroup);
  const requestedGroupAliases = [...new Set([requestedGroup, ...(groupAliases.get(requestedGroupKey) || [])].filter(Boolean))];
  const groupsToFetch = requestedGroupKey
    ? [[requestedGroupKey, requestedGroupAliases]]
    : [...groupsToRead.entries()].slice(0, 100);
  await Promise.all(groupsToFetch.map(async ([groupKey, groupNames]) => {
    const names = Array.isArray(groupNames)
      ? groupNames
      : [...new Set([groupNames, ...(groupAliases.get(groupKey) || [])].filter(Boolean))];
    const docIds = [...new Set(names.flatMap((groupName) => {
      const normalized = String(groupName || "").normalize("NFKC").trim();
      const canonical = ownedRankingGroupKey(normalized);
      const legacy = normalized.replace(/[\/#?\[\]]/g, "_").slice(0, 80);
      return [normalized, normalized.toLowerCase(), canonical, legacy];
    }).concat(groupKey).map((id) => String(id || "").replace(/[\/]/g, "_").slice(0, 80)).filter(Boolean))];
    const snapshots = await Promise.all(docIds.map((id) =>
      db.collection("collectionGroupRankings").doc(id).collection("entries").get().catch(() => null)
    ));
    snapshots.filter(Boolean).forEach((snapshot) => snapshot.forEach((docSnap) => {
      const raw = docSnap.data() || {};
      const target = ensureUser(raw.uid || docSnap.id);
      mergeProfile(target, raw);
      const count = ownedRankingCount(raw.ownedCount);
      if (count > 0) target.groupEntryCounts.set(groupKey, (target.groupEntryCounts.get(groupKey) || 0) + count);
    }));
  }));

  const overall = [];
  const byGroup = new Map();
  byUid.forEach((target) => {
    let computedTotal = 0;
    let excludedTemplatesTotal = 0;
    const computedByGroup = new Map();
    const excludedTemplatesByGroup = new Map();
    target.cards.forEach((card, id) => {
      const meta = catalogMeta.get(id) || {};
      const personalPhoto = card.detail?.personalPhoto === true || card.detail?.imageSource === "user"
        || card.record?.personalPhoto === true;
      const userRecordSource = String(card.detail?.imageSource || card.custom?.imageSource || card.record?.imageSource || "").toLowerCase();
      const explicitSource = String(userRecordSource || meta.imageSource || "").toLowerCase();
      const virtualSeed = card.detail?.systemSeed === true || card.detail?.isSystemSeed === true
        || card.detail?.virtualTemplate === true || card.detail?.templateOnly === true
        || card.record?.systemSeed === true || card.record?.isSystemSeed === true
        || card.record?.virtualTemplate === true || card.record?.templateOnly === true
        || meta.systemSeed || meta.isSystemSeed || meta.virtualTemplate || meta.templateOnly;
      const isUserCard = personalPhoto || explicitSource === "user" || card.record?.custom === true
        || card.record?.source === "binder-export" || meta.custom === true
        || meta.source === "binder-export"
        || ((!meta.admin && !virtualSeed) && (!!meta.ownerUid || !!meta.createdBy));
      const hasCanonicalStaticCard = meta.staticPack === true || card.record?.staticPack === true;
      const isTemplate = !isUserCard && explicitSource !== "user" && (
        userRecordSource === "template" && !hasCanonicalStaticCard
        || virtualSeed
        || ((meta.admin || card.record?.admin === true) && !hasCanonicalStaticCard)
        || (meta.imageSource === "template" && !hasCanonicalStaticCard)
      );
      const group = card.group || ownedRankingGroupName(meta);
      const key = ownedRankingGroupKey(group);
      if (isTemplate) {
        excludedTemplatesTotal += card.count;
        if (key) excludedTemplatesByGroup.set(key, (excludedTemplatesByGroup.get(key) || 0) + card.count);
        return;
      }
      computedTotal += card.count;
      if (key) computedByGroup.set(key, (computedByGroup.get(key) || 0) + card.count);
    });
    const cachedGroupKeys = new Set([...target.cachedByGroup.keys(), ...target.groupEntryCounts.keys()]);
    const cachedGroupTotal = [...cachedGroupKeys].reduce((sum, key) => {
      const count = target.cachedByGroup.get(key) || target.groupEntryCounts.get(key) || 0;
      return sum + Math.max(0, count - (excludedTemplatesByGroup.get(key) || 0));
    }, 0);
    const cachedTotal = Math.max(0, target.cachedTotal - excludedTemplatesTotal);
    const overallCount = Math.max(computedTotal, cachedGroupTotal, cachedTotal);
    const profile = target.profile || {};
    const row = {
      uid: target.uid,
      displayName: String(profile.displayName || `ユーザー ${target.uid.slice(0, 6)}`).slice(0, 80),
      photoURL: String(profile.photoURL || ""),
      ownedCount: overallCount,
      public: profile.public !== false
    };
    if (overallCount > 0) overall.push(row);
    for (const [groupKey, groupName] of groupsToRead.entries()) {
      const count = Math.max(
        computedByGroup.get(groupKey) || 0,
        Math.max(0, (target.cachedByGroup.get(groupKey) || target.groupEntryCounts.get(groupKey) || 0)
          - (excludedTemplatesByGroup.get(groupKey) || 0))
      );
      if (count <= 0) continue;
      if (!byGroup.has(groupKey)) byGroup.set(groupKey, []);
      byGroup.get(groupKey).push({ ...row, ownedCount: count, group: groupName });
    }
  });
  const sortRows = (rows) => rows.sort((a, b) => b.ownedCount - a.ownedCount
    || String(a.displayName || "").localeCompare(String(b.displayName || ""), "ja")
    || a.uid.localeCompare(b.uid)).slice(0, 100);
  ownedRankingResultCache.overall = sortRows(overall);
  ownedRankingResultCache.byGroup = new Map([...groupsToRead.keys()].map((key) => [key, sortRows(byGroup.get(key) || [])]));
  ownedRankingResultCache.groups = [...new Set([...knownGroups.values()].filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja")).slice(0, 500);
  ownedRankingResultCache.expiresAt = Date.now() + 15000;
  const rows = requestedGroupKey
    ? ownedRankingResultCache.byGroup.get(requestedGroupKey) || []
    : ownedRankingResultCache.overall;
  return { rows: rows.slice(0, 100), groups: ownedRankingResultCache.groups, cached: false };
});

function isJpegDataUrl(value) {
  return typeof value === "string"
    && /^data:image\/(?:jpeg|jpg);base64,[A-Za-z0-9+/=\s]+$/i.test(value)
    && value.length <= 2_500_000;
}

function sanitizeBinderVector(vector) {
  if (!Array.isArray(vector) || vector.length !== 768) return null;
  const out = [];
  for (let i = 0; i < 768; i++) {
    const n = Number(vector[i]);
    if (!Number.isFinite(n)) return null;
    out.push(Math.max(-10, Math.min(10, n)));
  }
  return out;
}

function mergeMyCardStatus(keepStatus, sourceStatus) {
  const rank = (value) => {
    if (value == null) return 0;
    if (typeof value === "number" && value > 0) return 1000 + value;
    if (value === "owned") return 1001;
    if (value === "trade") return 200;
    if (value === "want") return 100;
    return 0;
  };
  const keepRank = rank(keepStatus);
  const sourceRank = rank(sourceStatus);
  if (sourceRank <= 0) return keepStatus == null ? null : keepStatus;
  if (keepRank <= 0) return sourceStatus;
  if (typeof keepStatus === "number" || keepStatus === "owned" || typeof sourceStatus === "number" || sourceStatus === "owned") {
    const keepCount = typeof keepStatus === "number" ? keepStatus : (keepStatus === "owned" ? 1 : 0);
    const sourceCount = typeof sourceStatus === "number" ? sourceStatus : (sourceStatus === "owned" ? 1 : 0);
    const total = Math.max(1, keepCount + sourceCount);
    return total === 1 ? "owned" : total;
  }
  if (keepRank >= sourceRank) return keepStatus;
  return sourceStatus;
}

exports.mergeCatalogCards = onCall({
  cors: true,
  timeoutSeconds: 540,
  memory: "1GiB"
}, async (request) => {
  const uid = request.auth?.uid;
  if (!uid || !ADMIN_UIDS.includes(uid)) {
    throw new HttpsError("permission-denied", "管理者のみ実行できます");
  }
  const keepId = typeof request.data?.keepId === "string" ? request.data.keepId.trim().slice(0, 120) : "";
  const sourceId = typeof request.data?.sourceId === "string" ? request.data.sourceId.trim().slice(0, 120) : "";
  if (!keepId || !sourceId || keepId === sourceId) {
    throw new HttpsError("invalid-argument", "統合先と統合元を正しく指定してください");
  }

  const keepRef = db.collection("cardCatalog").doc(keepId);
  const sourceRef = db.collection("cardCatalog").doc(sourceId);
  const [keepSnap, sourceSnap] = await Promise.all([keepRef.get(), sourceRef.get()]);
  // Keep may be a static pack ID (no Firestore doc). Source should usually exist in Firestore.
  if (!sourceSnap.exists && !keepSnap.exists) {
    throw new HttpsError("not-found", "統合対象のカードが見つかりません");
  }

  let usersUpdated = 0;
  let postsUpdated = 0;
  let watchersMoved = 0;
  let lastDoc = null;
  for (;;) {
    let q = db.collection("users").orderBy(admin.firestore.FieldPath.documentId()).limit(150);
    if (lastDoc) q = q.startAfter(lastDoc);
    const snap = await q.get();
    if (snap.empty) break;
    lastDoc = snap.docs[snap.docs.length - 1];
    let batch = db.batch();
    let batchOps = 0;
    for (const userDoc of snap.docs) {
      const data = userDoc.data() || {};
      const myCards = data.myCards && typeof data.myCards === "object" ? { ...data.myCards } : {};
      const myCardDetails = data.myCardDetails && typeof data.myCardDetails === "object" ? { ...data.myCardDetails } : {};
      const cardWatch = data.cardWatch && typeof data.cardWatch === "object" ? { ...data.cardWatch } : {};
      let customCards = Array.isArray(data.customCards) ? data.customCards.slice() : [];
      let changed = false;

      if (Object.prototype.hasOwnProperty.call(myCards, sourceId)) {
        myCards[keepId] = mergeMyCardStatus(myCards[keepId], myCards[sourceId]);
        delete myCards[sourceId];
        changed = true;
      }
      if (Object.prototype.hasOwnProperty.call(myCardDetails, sourceId)) {
        myCardDetails[keepId] = {
          ...(myCardDetails[keepId] || {}),
          ...(myCardDetails[sourceId] || {}),
          mergedFrom: sourceId
        };
        delete myCardDetails[sourceId];
        changed = true;
      }
      if (Object.prototype.hasOwnProperty.call(cardWatch, sourceId)) {
        cardWatch[keepId] = cardWatch[keepId] || cardWatch[sourceId];
        delete cardWatch[sourceId];
        changed = true;
      }
      const nextCustom = [];
      for (const card of customCards) {
        if (!card || String(card.id) !== sourceId) {
          nextCustom.push(card);
          continue;
        }
        // Drop custom duplicate when merging into a shared catalog id.
        changed = true;
      }
      if (changed) {
        customCards = nextCustom;
        batch.set(userDoc.ref, {
          myCards,
          myCardDetails,
          cardWatch,
          customCards,
          updatedAt: FV.serverTimestamp()
        }, { merge: true });
        batchOps += 1;
        usersUpdated += 1;
      }
      if (batchOps >= 400) {
        await batch.commit();
        batch = db.batch();
        batchOps = 0;
      }
    }
    if (batchOps > 0) await batch.commit();
    if (snap.size < 150) break;
  }

  const postsSnap = await db.collection("posts").where("catalogCardId", "==", sourceId).limit(400).get();
  if (!postsSnap.empty) {
    const batch = db.batch();
    postsSnap.docs.forEach((postDoc) => {
      batch.update(postDoc.ref, {
        catalogCardId: keepId,
        mergedFromCardId: sourceId,
        updatedAt: FV.serverTimestamp()
      });
      postsUpdated += 1;
    });
    await batch.commit();
  }

  const watcherUsers = await db.collection("cardWatchers").doc(sourceId).collection("users").get();
  if (!watcherUsers.empty) {
    const batch = db.batch();
    watcherUsers.docs.forEach((watcherDoc) => {
      const keepWatcher = db.collection("cardWatchers").doc(keepId).collection("users").doc(watcherDoc.id);
      batch.set(keepWatcher, {
        ...(watcherDoc.data() || {}),
        mergedFrom: sourceId,
        updatedAt: FV.serverTimestamp()
      }, { merge: true });
      batch.delete(watcherDoc.ref);
      watchersMoved += 1;
    });
    await batch.commit();
  }

  // Prefer keep photo; if keep has none, copy source photo docs.
  const [keepPhoto, sourcePhoto, keepClean, sourceClean, keepVector, sourceVector] = await Promise.all([
    db.collection("cardPhotos").doc(keepId).get(),
    db.collection("cardPhotos").doc(sourceId).get(),
    db.collection("cardPhotosClean").doc(keepId).get(),
    db.collection("cardPhotosClean").doc(sourceId).get(),
    db.collection("cardVectors").doc(keepId).get(),
    db.collection("cardVectors").doc(sourceId).get()
  ]);
  const copyBatch = db.batch();
  if (!keepPhoto.exists && sourcePhoto.exists) {
    copyBatch.set(db.collection("cardPhotos").doc(keepId), {
      ...(sourcePhoto.data() || {}),
      mergedFrom: sourceId,
      updatedAt: FV.serverTimestamp(),
      updatedBy: uid
    }, { merge: true });
  }
  if (!keepClean.exists && sourceClean.exists) {
    copyBatch.set(db.collection("cardPhotosClean").doc(keepId), {
      ...(sourceClean.data() || {}),
      cardId: keepId,
      mergedFrom: sourceId,
      updatedAt: FV.serverTimestamp(),
      updatedBy: uid
    }, { merge: true });
  }
  if (!keepVector.exists && sourceVector.exists) {
    copyBatch.set(db.collection("cardVectors").doc(keepId), {
      ...(sourceVector.data() || {}),
      mergedFrom: sourceId,
      updatedAt: FV.serverTimestamp()
    }, { merge: true });
  }
  if (keepSnap.exists && sourceSnap.exists) {
    copyBatch.set(keepRef, {
      mergedFromIds: FV.arrayUnion(sourceId),
      updatedAt: FV.serverTimestamp(),
      updatedBy: uid
    }, { merge: true });
  }
  await copyBatch.commit();

  const deleteBatch = db.batch();
  if (sourceSnap.exists) deleteBatch.delete(sourceRef);
  if (sourcePhoto.exists) deleteBatch.delete(sourcePhoto.ref);
  if (sourceClean.exists) deleteBatch.delete(sourceClean.ref);
  if (sourceVector.exists) deleteBatch.delete(sourceVector.ref);
  deleteBatch.set(db.collection("siteConfig").doc("cardMergeLog"), {
    lastMerge: {
      keepId,
      sourceId,
      usersUpdated,
      postsUpdated,
      watchersMoved,
      by: uid,
      at: FV.serverTimestamp()
    }
  }, { merge: true });
  await deleteBatch.commit();

  return {
    ok: true,
    keepId,
    sourceId,
    usersUpdated,
    postsUpdated,
    watchersMoved
  };
});

exports.registerBinderExportCard = onCall({
  cors: true,
  timeoutSeconds: 120,
  memory: "512MiB"
}, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ログインしてください");

  const binderId = typeof request.data?.binderId === "string" ? request.data.binderId.trim().slice(0, 80) : "";
  const binderCardId = typeof request.data?.binderCardId === "string" ? request.data.binderCardId.trim().slice(0, 80) : "";
  const title = typeof request.data?.title === "string" ? request.data.title.trim().slice(0, 70) : "";
  const member = typeof request.data?.member === "string" ? request.data.member.trim().slice(0, 40) : "";
  const kpopGroup = typeof request.data?.kpopGroup === "string" ? request.data.kpopGroup.trim().slice(0, 40) : "ILLIT";
  const albumId = typeof request.data?.albumId === "string" && request.data.albumId.trim()
    ? request.data.albumId.trim().slice(0, 40)
    : "other";
  const cleanDataUrl = request.data?.cleanDataUrl;
  const wmDataUrl = request.data?.wmDataUrl;
  const vector = sanitizeBinderVector(request.data?.vector);

  if (!binderId || !binderCardId) {
    throw new HttpsError("invalid-argument", "バインダー情報を確認してください");
  }
  if (!isJpegDataUrl(cleanDataUrl) && !isJpegDataUrl(wmDataUrl)) {
    throw new HttpsError("invalid-argument", "トレカ画像を確認してください");
  }

  const binderSourceKey = `${uid}:${binderId}:${binderCardId}`.slice(0, 200);
  const existing = await db.collection("cardCatalog")
    .where("binderSourceKey", "==", binderSourceKey)
    .limit(1)
    .get();
  if (!existing.empty) {
    const reusedId = existing.docs[0].id;
    return { id: reusedId, reused: true };
  }

  const photoData = isJpegDataUrl(wmDataUrl) ? wmDataUrl : cleanDataUrl;
  const cleanData = isJpegDataUrl(cleanDataUrl) ? cleanDataUrl : photoData;
  const cardRef = db.collection("cardCatalog").doc();
  const cardId = cardRef.id;
  const cardName = title || member || "バインダー登録カード";
  let ownerName = "";
  let ownerPhoto = "";
  try {
    const userSnap = await db.collection("users").doc(uid).get();
    const profile = (userSnap.exists ? (userSnap.data() || {}).profile : null) || {};
    ownerName = String(profile.nickname || profile.name || "").trim().slice(0, 80);
    ownerPhoto = String(profile.photoURL || profile.photoUrl || profile.avatarUrl || "").trim().slice(0, 2000);
  } catch (_) {}

  const batch = db.batch();
  batch.set(cardRef, {
    albumId,
    name: cardName,
    member: member || "",
    kpopGroup: kpopGroup || "ILLIT",
    source: "binder-export",
    binderId,
    binderCardId,
    binderSourceKey,
    createdAt: FV.serverTimestamp(),
    createdBy: uid,
    ownerUid: uid,
    ownerName,
    ownerPhoto
  });
  batch.set(db.collection("cardPhotos").doc(cardId), {
    data: photoData,
    hasCleanRef: Boolean(cleanData),
    updatedAt: FV.serverTimestamp(),
    updatedBy: uid,
    source: "binder-export"
  });
  if (cleanData) {
    batch.set(db.collection("cardPhotosClean").doc(cardId), {
      data: cleanData,
      cardId,
      albumId,
      name: cardName,
      member: member || "",
      kpopGroup: kpopGroup || "ILLIT",
      updatedAt: FV.serverTimestamp(),
      updatedBy: uid,
      source: "binder-export"
    });
  }
  if (vector) {
    batch.set(db.collection("cardVectors").doc(cardId), {
      vector,
      model: "Xenova/dinov2-base",
      dim: 768,
      source: "binder-export",
      binderId,
      createdBy: uid,
      updatedAt: FV.serverTimestamp()
    });
  }
  await batch.commit();
  return { id: cardId, reused: false, hasVector: Boolean(vector) };
});

exports.setPublicProfileFollow = onCall(async (request) => {
  const followerUid = request.auth?.uid;
  const followingUid = typeof request.data?.uid === "string" ? request.data.uid.trim() : "";
  if (!followerUid) throw new HttpsError("unauthenticated", "ログインしてください");
  if (!followingUid || followingUid.length > 128 || /[\/\s]/.test(followingUid)) {
    throw new HttpsError("invalid-argument", "ユーザーIDを確認してください");
  }
  if (followerUid === followingUid) {
    throw new HttpsError("failed-precondition", "自分自身はフォローできません");
  }
  if (typeof request.data?.following !== "boolean") {
    throw new HttpsError("invalid-argument", "フォロー状態を確認してください");
  }
  const targetUser = await db.collection("users").doc(followingUid).get();
  if (!targetUser.exists) throw new HttpsError("not-found", "プロフィールが見つかりません");

  const followId = createHash("sha256").update(`${followerUid}\0${followingUid}`).digest("hex");
  const followRef = db.collection("profile_follows").doc(followId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(followRef);
    if (request.data.following && !snapshot.exists) {
      transaction.create(followRef, {
        followerUid,
        followingUid,
        createdAt: FV.serverTimestamp()
      });
    } else if (!request.data.following && snapshot.exists) {
      transaction.delete(followRef);
    }
  });

  const [followers, following] = await Promise.all([
    db.collection("profile_follows").where("followingUid", "==", followingUid).count().get(),
    db.collection("profile_follows").where("followerUid", "==", followerUid).count().get()
  ]);
  return {
    isFollowing: request.data.following,
    followerCount: followers.data().count,
    followingCount: following.data().count
  };
});

function venueExchangeCodeFor(uid, slot) {
  const hash = createHash("sha256").update(`${uid}:${slot}`).digest("hex");
  return BigInt(`0x${hash}`).toString(36).toUpperCase().slice(0, 12);
}

function venueExchangeCodeDocumentId(uid, slot) {
  const uidHash = createHash("sha256").update(uid).digest("hex");
  return `${uidHash}_${slot % 2}`;
}

function normalizeVenueExchangeCode(value) {
  return typeof value === "string" ? value.replace(/[\s-]/g, "").toUpperCase() : "";
}

const invalidVenueExchangeCode = "コードが無効または有効期限切れ（10分経過）です。相手に最新のコードを確認してください";

exports.syncVenueExchangeCode = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "ログインが必要です");
  const uid = request.auth.uid;
  const slot = Number(request.data?.slot);
  const code = normalizeVenueExchangeCode(request.data?.code);
  const currentSlot = Math.floor(Date.now() / (10 * 60 * 1000));
  if (!Number.isSafeInteger(slot) || slot < currentSlot - 1 || slot > currentSlot ||
      !/^[A-Z0-9]{12}$/.test(code) || code !== venueExchangeCodeFor(uid, slot)) {
    throw new HttpsError("invalid-argument", "会場交換コードを同期できませんでした。QRを再描画してください");
  }
  await Promise.all([currentSlot, currentSlot - 1].map((validSlot) =>
    db.collection("venue_codes").doc(venueExchangeCodeDocumentId(uid, validSlot)).set({
      uid,
      code: venueExchangeCodeFor(uid, validSlot),
      slot: validSlot,
      updatedAt: FV.serverTimestamp()
    })
  ));
  return { synced: true };
});

exports.resolveVenueExchangeCode = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "ログインが必要です");
  const code = normalizeVenueExchangeCode(request.data?.code);
  if (!/^[A-Z0-9]{12}$/.test(code)) throw new HttpsError("not-found", invalidVenueExchangeCode);
  const currentSlot = Math.floor(Date.now() / (10 * 60 * 1000));
  const snapshot = await db.collection("venue_codes").where("code", "==", code).limit(2).get();
  const matches = snapshot.docs.filter((document) => {
    const data = document.data();
    return typeof data.uid === "string" &&
      data.uid !== request.auth.uid &&
      Number.isSafeInteger(data.slot) &&
      data.slot >= currentSlot - 1 &&
      data.slot <= currentSlot &&
      venueExchangeCodeFor(data.uid, data.slot) === code;
  });
  if (matches.length !== 1) throw new HttpsError("not-found", invalidVenueExchangeCode);
  return { uid: matches[0].data().uid };
});

function publicReviewTradeType(trade, recipientId) {
  if (trade.kind === "group" || trade.isBuy === true || trade.isSell === true || trade.isBundleRequest === true) {
    const buyerId = trade.isBuy === true ? trade.ownerId : trade.applicantId;
    const sellerId = trade.isBuy === true ? trade.applicantId : trade.ownerId;
    return recipientId === sellerId ? "出品" : recipientId === buyerId ? "購入" : "購入";
  }
  return "交換";
}

exports.finalizeBlindTradeRating = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "ログインが必要です");
  const uid = request.auth.uid;
  const tradeId = typeof request.data?.tradeId === "string" ? request.data.tradeId.trim() : "";
  const rating = Number(request.data?.rating);
  const comment = typeof request.data?.comment === "string" ? request.data.comment.trim().slice(0, 200) : "";
  const fromName = typeof request.data?.fromName === "string" ? request.data.fromName.trim().slice(0, 100) : "";
  const deviceId = typeof request.data?.deviceId === "string" ? request.data.deviceId.slice(0, 200) : "";
  if (!tradeId || tradeId.length > 200 || ![1, 5].includes(rating) || !fromName) {
    throw new HttpsError("invalid-argument", "評価内容を確認してください");
  }

  const tradeRef = db.collection("trades").doc(tradeId);
  let buyerId = "";
  await db.runTransaction(async (tx) => {
    const tradeSnap = await tx.get(tradeRef);
    if (!tradeSnap.exists) throw new HttpsError("not-found", "取引が見つかりません");
    const trade = tradeSnap.data() || {};
    buyerId = trade.isBuy === true ? trade.ownerId : trade.applicantId;
    const sellerId = trade.isBuy === true ? trade.applicantId : trade.ownerId;
    if (trade.isSell !== true || trade.status !== "shipping" || sellerId !== uid ||
        !buyerId || buyerId === uid || trade.buyerRated !== true || trade.sellerRated === true ||
        trade.ratingsRevealed === true || !trade.received?.[buyerId] || trade.paymentLinkExpired === true) {
      throw new HttpsError("failed-precondition", "購入者の受け取り評価後に、出品者のみ評価を送信できます");
    }

    const buyerRatingRef = tradeRef.collection("ratings").doc(buyerId);
    const sellerRatingRef = tradeRef.collection("ratings").doc(uid);
    const buyerReviewRef = db.collection("reviews").doc(`${tradeId}_${buyerId}`);
    const sellerReviewRef = db.collection("reviews").doc(`${tradeId}_${uid}`);
    const paymentLinkRef = tradeRef.collection("private").doc("paymentLink");
    const bankInfoRef = tradeRef.collection("private").doc("listingPaymentInfo");
    const [buyerRatingSnap, sellerRatingSnap, buyerReviewSnap, sellerReviewSnap, paymentLinkSnap, bankInfoSnap] =
      await Promise.all([
        tx.get(buyerRatingRef),
        tx.get(sellerRatingRef),
        tx.get(buyerReviewRef),
        tx.get(sellerReviewRef),
        tx.get(paymentLinkRef),
        tx.get(bankInfoRef)
      ]);
    if (!buyerRatingSnap.exists || sellerRatingSnap.exists || buyerReviewSnap.exists || sellerReviewSnap.exists) {
      throw new HttpsError("failed-precondition", "評価状態が更新されています。再読み込みしてください");
    }
    if (trade.listingPaymentInfoVersion === 3 && trade.paymentMethod === "payment_link" &&
        (!paymentLinkSnap.exists ||
          !["unlocked_after_buyer_rating", "locked_until_receipt"].includes(paymentLinkSnap.data()?.status))) {
      throw new HttpsError("failed-precondition", "購入者の受け取り評価後に決済リンクが公開されます");
    }
    const buyerRating = buyerRatingSnap.data();
    if (buyerRating.fromId !== buyerId || buyerRating.toId !== sellerId ||
        buyerRating.tradeId !== tradeId || !Number.isInteger(Number(buyerRating.rating)) ||
        ![1, 5].includes(Number(buyerRating.rating)) ||
        typeof buyerRating.comment !== "string") {
      throw new HttpsError("failed-precondition", "購入者の評価データを確認できません");
    }

    const sellerRating = {
      tradeId,
      fromId: uid,
      fromName,
      toId: buyerId,
      rating,
      comment,
      createdAt: FV.serverTimestamp(),
      deviceId
    };
    const publicBuyerRating = {
      ...buyerRating,
      ratingType: Number(buyerRating.rating) === 5 ? "good" : "bad",
      tradeType: publicReviewTradeType(trade, sellerId),
      createdAt: FV.serverTimestamp()
    };
    const publicSellerRating = {
      ...sellerRating,
      ratingType: rating === 5 ? "good" : "bad",
      tradeType: publicReviewTradeType(trade, buyerId),
      createdAt: FV.serverTimestamp()
    };
    tx.create(sellerRatingRef, sellerRating);
    tx.create(buyerReviewRef, publicBuyerRating);
    tx.create(sellerReviewRef, publicSellerRating);

    const tradeUpdate = {
      buyerRated: true,
      sellerRated: true,
      ratingsRevealed: true,
      status: "completed",
      updatedAt: FV.serverTimestamp()
    };
    if (trade.paymentFlowVersion === 1 && trade.paymentStatus === "locked_by_admin") {
      if (!paymentLinkSnap.exists || trade.paymentLinkExpired === true) {
        throw new HttpsError("failed-precondition", "決済リンクが期限切れです。購入者の再登録をお待ちください");
      }
      tradeUpdate.paymentStatus = "unlocked_completed";
      tx.update(paymentLinkRef, { status: "unlocked_completed", releasedAt: FV.serverTimestamp() });
    }
    if (trade.listingPaymentInfoVersion === 3 && trade.paymentMethod === "payment_link" &&
        paymentLinkSnap.data()?.status === "locked_until_receipt") {
      tx.update(paymentLinkRef, {
        status: "unlocked_after_buyer_rating",
        releasedAt: FV.serverTimestamp()
      });
    }
    if (trade.listingPaymentInfoVersion === 2 && trade.paymentMethod === "bank_transfer" &&
        trade.paymentInfoDisclosed === true && bankInfoSnap.exists) {
      tx.delete(bankInfoRef);
    }
    tx.update(tradeRef, tradeUpdate);
  });

  return { completed: true, ratingsRevealed: true, buyerId };
});

exports.claimDailyLoginBonus = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const uid = request.auth.uid;
  const today = jstDate();
  const userRef = db.collection("users").doc(uid);
  const campaignRef = db.collection("config").doc("pointCampaign");
  return db.runTransaction(async (tx) => {
    const [userSnap, campaignSnap] = await Promise.all([tx.get(userRef), tx.get(campaignRef)]);
    const user = userSnap.exists ? userSnap.data() : {};
    const campaign = campaignSnap.exists ? campaignSnap.data() : {};
    const doublePointDates = Array.isArray(campaign.doublePointDates)
      ? campaign.doublePointDates.filter((date) => typeof date === "string") : [];
    const isDoubleDay = campaign.doubleActive === true || doublePointDates.includes(today);
    const loginStamps = (Array.isArray(user.loginStamps) ? user.loginStamps : [])
      .filter((date) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        date >= new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86400000).toISOString().slice(0, 10));
    const totalPoints = Number(user.points) || 0;
    if (user.lastLoginBonusDate === today) {
      const currentStamps = [...new Set([...loginStamps, today])].sort();
      if (JSON.stringify(currentStamps) !== JSON.stringify(user.loginStamps || [])) {
        tx.set(userRef, { loginStamps: currentStamps }, { merge: true });
      }
      return {
        awarded: false, pointsAdded: 0, isDoubleDay, totalPoints,
        loginStamps: currentStamps, doublePointDates, doubleActive: campaign.doubleActive === true,
        lastLoginBonusDate: today
      };
    }
    const pointsAdded = isDoubleDay ? 20 : 10;
    const updatedStamps = [...new Set([...loginStamps, today])].sort();
    tx.set(userRef, {
      points: totalPoints + pointsAdded,
      lastLoginBonusDate: today,
      loginStamps: updatedStamps,
      pointHistory: appendPointHistory(user.pointHistory, pointsAdded, "login", "ログインボーナス")
    }, { merge: true });
    return {
      awarded: true, pointsAdded, isDoubleDay, totalPoints: totalPoints + pointsAdded,
      loginStamps: updatedStamps, doublePointDates, doubleActive: campaign.doubleActive === true,
      lastLoginBonusDate: today
    };
  });
});

const PHOTOCARD_UPLOAD_REWARD_PTS = 10;
const PHOTOCARD_UPLOAD_REWARD_DAILY_LIMIT = 10;
const EARLY_UPLOADER_LIMIT = 300;
const MONTHLY_ACTIVITY_DAILY_LIMIT = 15;

exports.getEarlyUploaderStatus = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const statsSnap = await db.collection("settings").doc("appStats").get();
  const count = Math.max(0, Math.floor(Number(statsSnap.get("earlyUploaderCount")) || 0));
  return {
    count: Math.min(count, EARLY_UPLOADER_LIMIT),
    limit: EARLY_UPLOADER_LIMIT,
    remaining: Math.max(0, EARLY_UPLOADER_LIMIT - count)
  };
});

exports.claimPhotocardUploadReward = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const uid = request.auth.uid;
  const cardId = typeof request.data?.cardId === "string" ? request.data.cardId.trim() : "";
  if (!cardId || cardId.length > 180 || /[\/\s]/.test(cardId)) {
    throw new HttpsError("invalid-argument", "card ID is invalid");
  }

  const userRef = db.collection("users").doc(uid);
  const cardRef = userRef.collection("myCards").doc(cardId);
  const appStatsRef = db.collection("settings").doc("appStats");
  const today = jstDate();
  const month = today.slice(0, 7);
  const monthlyUsageRef = db.collection("monthlyActivityDailyUsage").doc(`${uid}_${today}`);
  const monthlyEventRef = db.collection("monthlyActivityEvents").doc(`${uid}_photocard_${cardId}`);
  const monthlyRankRef = db.collection("monthlyRankings").doc(month).collection("users").doc(uid);

  return db.runTransaction(async (tx) => {
    const [userSnap, cardSnap] = await Promise.all([tx.get(userRef), tx.get(cardRef)]);
    if (!cardSnap.exists) throw new HttpsError("failed-precondition", "saved photocard not found");
    const card = cardSnap.data() || {};
    const custom = card.customCard && typeof card.customCard === "object" ? card.customCard : {};
    const photo = [card.imageUrl, card.photoUrl, card.image]
      .find((value) => typeof value === "string" && /^(data:image\/|https:\/\/)/i.test(value.trim()));
    if (custom.custom !== true || custom.imageSource !== "user" || custom.ownerUid !== uid || !photo) {
      throw new HttpsError("failed-precondition", "saved photocard does not contain an uploaded photo");
    }

    const photoHash = createHash("sha256").update(photo.trim()).digest("hex");
    const rewardRef = userRef.collection("photocardUploadRewards").doc(photoHash);
    const rewardSnap = await tx.get(rewardRef);
    const user = userSnap.exists ? userSnap.data() || {} : {};
    const uploadedCardCount = Math.max(0, Math.floor(Number(user.uploadedCardCount) || 0));
    const totalPoints = Math.max(0, Number(user.points) || 0);
    if (rewardSnap.exists) {
      return {
        awarded: false,
        duplicate: true,
        uploadedCardCount,
        totalPoints,
        earlyUploader: user.earlyUploader === true,
        earlyUploaderNumber: Math.max(0, Math.floor(Number(user.earlyUploaderNumber) || 0)),
        earlyUploaderRemaining: null
      };
    }

    const [monthlyUsageSnap, monthlyEventSnap, monthlyRankSnap] = await Promise.all([
      tx.get(monthlyUsageRef),
      tx.get(monthlyEventRef),
      tx.get(monthlyRankRef)
    ]);
    const dailyActivityCount = Math.max(0, Math.floor(Number(monthlyUsageSnap.get("count")) || 0));
    const countMonthlyActivity = !monthlyEventSnap.exists && dailyActivityCount < MONTHLY_ACTIVITY_DAILY_LIMIT;
    const currentMonthlyCount = Math.max(0, Math.floor(Number(monthlyRankSnap.get("monthlyActivityCount")) || 0));
    const nextMonthlyCount = countMonthlyActivity ? currentMonthlyCount + 1 : currentMonthlyCount;
    const isPublicCollection = user.collectionPublic !== false;
    const profile = user.profile && typeof user.profile === "object" ? user.profile : {};
    const displayName = String(custom.ownerName || profile.nickname || profile.name || user.name || user.displayName || `Collector ${uid.slice(0, 6)}`).slice(0, 80);
    const rawPhotoURL = String(custom.ownerPhoto || profile.photoURL || user.photoURL || "").trim();
    const photoURL = /^https:\/\//i.test(rawPhotoURL) ? rawPhotoURL.slice(0, 2048) : "";
    const alreadyEarlyUploader = user.earlyUploader === true;
    const appStatsSnap = alreadyEarlyUploader ? null : await tx.get(appStatsRef);
    const earlyUploaderCount = Math.max(0, Math.floor(Number(appStatsSnap?.get("earlyUploaderCount")) || 0));
    const grantEarlyUploader = !alreadyEarlyUploader && earlyUploaderCount < EARLY_UPLOADER_LIMIT;
    const earlyUploaderNumber = alreadyEarlyUploader
      ? Math.max(0, Math.floor(Number(user.earlyUploaderNumber) || 0))
      : grantEarlyUploader ? earlyUploaderCount + 1 : 0;
    const previousDailyCount = user.photocardUploadRewardDate === today
      ? Math.max(0, Math.floor(Number(user.photocardUploadRewardDailyCount) || 0))
      : 0;
    const awarded = previousDailyCount < PHOTOCARD_UPLOAD_REWARD_DAILY_LIMIT;
    const pointsAdded = awarded ? PHOTOCARD_UPLOAD_REWARD_PTS : 0;
    const nextPoints = totalPoints + pointsAdded;
    const nextUploadedCardCount = uploadedCardCount + 1;
    const nextDailyCount = awarded ? previousDailyCount + 1 : previousDailyCount;

    tx.set(monthlyEventRef, {
      type: "photocard",
      cardId,
      date: today,
      month,
      counted: countMonthlyActivity,
      createdAt: FV.serverTimestamp()
    });
    if (countMonthlyActivity) {
      const monthlyActivityCounts = user.monthlyActivityCounts && typeof user.monthlyActivityCounts === "object"
        ? user.monthlyActivityCounts
        : {};
      tx.set(monthlyUsageRef, { count: dailyActivityCount + 1, date: today }, { merge: true });
      tx.set(monthlyRankRef, {
        uid,
        monthlyActivityCount: nextMonthlyCount,
        public: isPublicCollection,
        displayName: isPublicCollection ? displayName : "",
        photoURL: isPublicCollection ? photoURL : "",
        updatedAt: FV.serverTimestamp()
      }, { merge: true });
      tx.set(userRef, {
        monthlyActivityCounts: {
          ...monthlyActivityCounts,
          [month]: nextMonthlyCount
        }
      }, { merge: true });
    }

    if (grantEarlyUploader) {
      tx.set(appStatsRef, { earlyUploaderCount: earlyUploaderCount + 1 }, { merge: true });
    }
    tx.set(rewardRef, {
      cardId,
      photoHash,
      date: today,
      pointsAwarded: awarded ? pointsAdded : 0,
      createdAt: FV.serverTimestamp()
    });
    tx.set(userRef, {
      points: nextPoints,
      uploadedCardCount: nextUploadedCardCount,
      photocardUploadRewardDate: today,
      photocardUploadRewardDailyCount: nextDailyCount,
      ...(grantEarlyUploader ? {
        earlyUploader: true,
        earlyUploaderNumber
      } : {}),
      ...(awarded ? {
        pointHistory: appendPointHistory(
          user.pointHistory,
          pointsAdded,
          "photocard_upload",
          "写真付きトレカ登録ボーナス"
        )
      } : {})
    }, { merge: true });

    return {
      awarded,
      dailyLimitReached: !awarded,
      monthlyActivityCounted: countMonthlyActivity,
      monthlyActivityCount: nextMonthlyCount,
      pointsAdded,
      totalPoints: nextPoints,
      uploadedCardCount: nextUploadedCardCount,
      dailyRewardCount: nextDailyCount,
      earlyUploader: alreadyEarlyUploader || grantEarlyUploader,
      earlyUploaderNumber,
      earlyUploaderRemaining: appStatsSnap
        ? Math.max(0, EARLY_UPLOADER_LIMIT - earlyUploaderCount - (grantEarlyUploader ? 1 : 0))
        : null
    };
  });
});

exports.claimDailyLottery = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const uid = request.auth.uid;
  const today = jstDate();
  const userRef = db.collection("users").doc(uid);
  const roll = randomInt(100);
  const pointsAdded = roll < 45 ? 5 : roll < 75 ? 10 : roll < 93 ? 20 : roll < 99 ? 50 : 100;

  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : {};
    const totalPoints = Number(user.points) || 0;
    if (user.lastDailyLotteryDate === today) {
      return {
        awarded: false,
        pointsAdded: 0,
        previousPointsAdded: Number(user.lastDailyLotteryPoints) || 0,
        totalPoints,
        lastDailyLotteryDate: today
      };
    }

    tx.set(userRef, {
      points: totalPoints + pointsAdded,
      lastDailyLotteryDate: today,
      lastDailyLotteryPoints: pointsAdded,
      pointHistory: appendPointHistory(user.pointHistory, pointsAdded, "daily_lottery", "毎日くじ")
    }, { merge: true });
    return {
      awarded: true,
      pointsAdded,
      totalPoints: totalPoints + pointsAdded,
      lastDailyLotteryDate: today
    };
  });
});

function sanitizeDailyGachaImageUrl(value) {
  const imageUrl = typeof value === "string" ? value.trim().slice(0, 2048) : "";
  if (!imageUrl || /[\s"'<>]/.test(imageUrl) || /^javascript:/i.test(imageUrl)) return "";
  if (/^https:\/\/[^\s"'<>]+$/i.test(imageUrl)) return imageUrl;
  // カタログ相対パス（cards_clean/...）も永続化し、再表示時の写真すり替わりを防ぐ
  let relative = imageUrl;
  if (/^(?:clean|cards|cards_clean|albums)\//i.test(relative)) relative = `./${relative}`;
  if (/^(?:\.\/|\.\.\/|\/)(?:cards_clean|clean|cards|albums)\//i.test(relative) && !relative.includes("..")) {
    return relative.replace(/(^|\/)(?:clean|cards)\//i, "$1cards_clean/");
  }
  return "";
}

function sanitizeDailyGachaCards(cards) {
  if (!Array.isArray(cards)) return [];
  return cards.slice(0, 300).flatMap((card) => {
    if (!card || typeof card !== "object") return [];
    const id = typeof card.id === "string" ? card.id.trim().slice(0, 120) : "";
    if (!id || id.includes("/")) return [];
    const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
    return [{
      id,
      name: text(card.name, 120) || "トレカ",
      member: text(card.member, 60),
      albumName: text(card.albumName, 100),
      group: text(card.group, 60),
      imageUrl: sanitizeDailyGachaImageUrl(card.imageUrl)
    }];
  });
}

const DAILY_GACHA_POINTS = { N: 10, R: 30, SR: 80, SSR: 200, UR: 500 };

function rollDailyGachaReward() {
  const roll = randomInt(100);
  let reward = roll < 45
    ? { rarity: "N", points: 10 }
    : roll < 75
      ? { rarity: "R", points: 30 }
      : roll < 93
        ? { rarity: "SR", points: 80 }
        : roll < 99
          ? { rarity: "SSR", points: 200 }
          : { rarity: "UR", points: 500 };
  let promoted = false;
  if (["N", "R"].includes(reward.rarity) && randomInt(100) === 0) {
    reward = randomInt(5) === 0
      ? { rarity: "UR", points: 500 }
      : { rarity: "SSR", points: 200 };
    promoted = true;
  }
  return { ...reward, promoted };
}

function sanitizeDailyGachaWin(entry) {
  if (!entry || typeof entry !== "object") return null;
  const id = typeof entry.id === "string" ? entry.id.trim().slice(0, 120) : "";
  const date = typeof entry.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.date) ? entry.date : "";
  if (!id || !date || id.includes("/")) return null;
  const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
  const rarity = ["N", "R", "SR", "SSR", "UR"].includes(entry.rarity) ? entry.rarity : "N";
  return {
    date,
    id,
    name: text(entry.name, 120) || "トレカ",
    member: text(entry.member, 60),
    albumName: text(entry.albumName, 100),
    group: text(entry.group, 60),
    imageUrl: sanitizeDailyGachaImageUrl(entry.imageUrl),
    rarity,
    points: Math.max(0, Math.floor(Number(entry.points) || 0))
  };
}

function dailyGachaWins(user) {
  const raw = Array.isArray(user?.dailyGachaWins) ? user.dailyGachaWins : [];
  const wins = [];
  const seen = new Set();
  raw.forEach((entry) => {
    const win = sanitizeDailyGachaWin(entry);
    if (!win) return;
    const key = `${win.date}:${win.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    wins.push(win);
  });
  return wins.slice(-180);
}

function appendDailyGachaWin(user, today, card, rarity, points) {
  const wins = dailyGachaWins(user);
  const next = sanitizeDailyGachaWin({
    ...(card && typeof card === "object" ? card : {}),
    date: today,
    rarity,
    points
  });
  if (!next) return wins;
  if (wins.some((win) => win.date === today)) return wins;
  wins.push(next);
  return wins.slice(-180);
}

function dailyGachaState(user, today) {
  const claimed = user.lastDailyGachaDate === today;
  const wins = dailyGachaWins(user);
  if (claimed && user.todayCard && typeof user.todayCard === "object") {
    const todayWin = sanitizeDailyGachaWin({
      ...user.todayCard,
      date: today,
      rarity: user.todayRarity,
      points: user.todayPoints
    });
    if (todayWin && !wins.some((win) => win.date === today)) wins.push(todayWin);
  }
  return {
    today,
    claimed,
    lastDate: typeof user.lastDailyGachaDate === "string" ? user.lastDailyGachaDate : "",
    streak: Math.max(0, Number(user.dailyGachaStreak) || 0),
    total: Math.max(0, Number(user.dailyGachaTotal) || 0),
    collectorPoints: Math.max(0, Number(user.collectorPoints) || 0),
    totalPoints: Math.max(0, Number(user.points) || 0),
    todayCard: claimed && user.todayCard && typeof user.todayCard === "object" ? user.todayCard : null,
    todayRarity: claimed && typeof user.todayRarity === "string" ? user.todayRarity : "",
    todayPoints: claimed ? Math.max(0, Number(user.todayPoints) || 0) : 0,
    todayPromoted: claimed && user.todayPromoted === true,
    wins,
    pendingRarity: !claimed && user.pendingDailyGachaDate === today
      ? String(user.pendingDailyGachaRarity || "")
      : "",
    pendingPromoted: !claimed && user.pendingDailyGachaDate === today && user.pendingDailyGachaPromoted === true
  };
}

exports.getDailyGachaState = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const today = jstDate();
  const userSnap = await db.collection("users").doc(request.auth.uid).get();
  return dailyGachaState(userSnap.exists ? userSnap.data() : {}, today);
});

exports.prepareDailyGacha = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const today = jstDate();
  const userRef = db.collection("users").doc(request.auth.uid);
  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : {};
    if (user.lastDailyGachaDate === today) return dailyGachaState(user, today);
    if (user.pendingDailyGachaDate === today &&
        ["N", "R", "SR", "SSR", "UR"].includes(user.pendingDailyGachaRarity)) {
      return {
        today,
        claimed: false,
        pendingRarity: user.pendingDailyGachaRarity,
        pendingPromoted: user.pendingDailyGachaPromoted === true
      };
    }

    const reward = rollDailyGachaReward();
    tx.set(userRef, {
      pendingDailyGachaDate: today,
      pendingDailyGachaRarity: reward.rarity,
      pendingDailyGachaPromoted: reward.promoted
    }, { merge: true });
    return {
      today,
      claimed: false,
      pendingRarity: reward.rarity,
      pendingPromoted: reward.promoted
    };
  });
});

exports.claimDailyGacha = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const uid = request.auth.uid;
  const today = jstDate();
  const cards = sanitizeDailyGachaCards(request.data?.cards);
  const selectedCardId = typeof request.data?.selectedCardId === "string"
    ? request.data.selectedCardId.trim().slice(0, 120)
    : "";
  // 開封時に確定したカードIDを優先。無ければ従来どおり候補から抽選。
  const lockedCard = selectedCardId
    ? cards.find((card) => card.id === selectedCardId)
    : null;
  const todayCard = lockedCard
    || (cards.length ? cards[randomInt(cards.length)] : null)
    || { id: `daily-gacha-${today}`, name: "MyBias DAILY PACK", member: "", albumName: "今日のカード", group: "MyBias", imageUrl: "" };
  const userRef = db.collection("users").doc(uid);

  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : {};
    if (user.lastDailyGachaDate === today) {
      const wins = appendDailyGachaWin(user, today, user.todayCard, user.todayRarity, user.todayPoints);
      if (wins.length !== dailyGachaWins(user).length) {
        tx.set(userRef, { dailyGachaWins: wins }, { merge: true });
        user = { ...user, dailyGachaWins: wins };
      }
      return {
        awarded: false,
        ...dailyGachaState(user, today),
        totalPoints: Math.max(0, Number(user.points) || 0)
      };
    }
    const preparedReward = user.pendingDailyGachaDate === today &&
      ["N", "R", "SR", "SSR", "UR"].includes(user.pendingDailyGachaRarity)
      ? {
          rarity: user.pendingDailyGachaRarity,
          points: DAILY_GACHA_POINTS[user.pendingDailyGachaRarity] || 0,
          promoted: user.pendingDailyGachaPromoted === true
        }
      : rollDailyGachaReward();
    const rarityReward = preparedReward.points > 0
      ? preparedReward
      : rollDailyGachaReward();

    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    const streak = user.lastDailyGachaDate === yesterday
      ? Math.max(0, Number(user.dailyGachaStreak) || 0) + 1
      : 1;
    const total = Math.max(0, Number(user.dailyGachaTotal) || 0) + 1;
    const collectorPoints = Math.max(0, Number(user.collectorPoints) || 0) + rarityReward.points;
    const totalPoints = Math.max(0, Number(user.points) || 0) + rarityReward.points;
    const wins = appendDailyGachaWin(user, today, todayCard, rarityReward.rarity, rarityReward.points);
    tx.set(userRef, {
      points: totalPoints,
      collectorPoints,
      dailyGachaStreak: streak,
      dailyGachaTotal: total,
      lastDailyGachaDate: today,
      todayCard,
      dailyGachaWins: wins,
      todayRarity: rarityReward.rarity,
      todayPoints: rarityReward.points,
      todayPromoted: rarityReward.promoted === true,
      pendingDailyGachaDate: admin.firestore.FieldValue.delete(),
      pendingDailyGachaRarity: admin.firestore.FieldValue.delete(),
      pendingDailyGachaPromoted: admin.firestore.FieldValue.delete(),
      pointHistory: appendPointHistory(
        user.pointHistory,
        rarityReward.points,
        "daily_gacha",
        `トレカパック開封（${rarityReward.rarity}）`
      )
    }, { merge: true });

    return {
      awarded: true,
      today,
      lastDate: today,
      streak,
      total,
      collectorPoints,
      todayCard,
      todayRarity: rarityReward.rarity,
      todayPoints: rarityReward.points,
      todayPromoted: rarityReward.promoted === true,
      wins,
      totalPoints
    };
  });
});

exports.consumeGuideCamSearch = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const peek = request.data?.peek === true;
  const uid = request.auth.uid;
  const today = jstDate();
  const userRef = db.collection("users").doc(uid);
  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : {};
    const storedPoints = Number(user.points);
    const points = Number.isSafeInteger(storedPoints) && storedPoints >= 0 ? storedPoints : 0;
    const usedToday = user.guideCamSearchDate === today
      ? Math.max(0, Math.floor(Number(user.guideCamSearchCount) || 0))
      : 0;
    const freeRemaining = Math.max(0, 3 - usedToday);
    if (peek) {
      return { freeRemaining, usedToday, charged: 0, totalPoints: points, allowed: freeRemaining > 0 || points >= 5 };
    }
    if (freeRemaining <= 0 && points < 5) {
      throw new HttpsError("failed-precondition", "5 points are required");
    }
    const charged = freeRemaining > 0 ? 0 : 5;
    const totalPoints = points - charged;
    const nextUsed = usedToday + 1;
    const patch = {
      guideCamSearchDate: today,
      guideCamSearchCount: nextUsed
    };
    if (charged) {
      patch.points = totalPoints;
      patch.pointHistory = appendPointHistory(user.pointHistory, -charged, "guide_cam_search", "ガイド枠カメラ検索");
    }
    tx.set(userRef, patch, { merge: true });
    return {
      freeRemaining: Math.max(0, 3 - nextUsed),
      usedToday: nextUsed,
      charged,
      totalPoints,
      allowed: true
    };
  });
});

exports.purchaseDigitalBinderSlot = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const userRef = db.collection("users").doc(request.auth.uid);
  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : {};
    const storedPoints = Number(user.points);
    const points = Number.isSafeInteger(storedPoints) && storedPoints >= 0 ? storedPoints : 0;
    if (points < 50) throw new HttpsError("failed-precondition", "50 points are required");
    const currentSlots = Math.max(0, Math.floor(Number(user.extraBinderSlots) || 0));
    if (currentSlots >= Number.MAX_SAFE_INTEGER) {
      throw new HttpsError("resource-exhausted", "binder slot limit reached");
    }
    const extraBinderSlots = currentSlots + 1;
    const totalPoints = points - 50;
    tx.set(userRef, {
      points: totalPoints,
      extraBinderSlots,
      pointHistory: appendPointHistory(user.pointHistory, -50, "digital_binder_slot", "デジタルバインダー枠の解放")
    }, { merge: true });
    return { totalPoints, extraBinderSlots };
  });
});

exports.claimListingCampaignBonus = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const uid = request.auth.uid;
  const postIds = [...new Set(
    Array.isArray(request.data?.postIds)
      ? request.data.postIds.filter((id) => typeof id === "string" && id.length > 0 && !id.includes("/"))
      : []
  )].slice(0, 20);
  if (postIds.length === 0) throw new HttpsError("invalid-argument", "postIds required");

  let awardedPoints = 0;
  let eligibleCount = 0;
  let limitedCount = 0;
  let totalPoints = null;
  const now = Date.now();

  for (const postId of postIds) {
    const postRef = db.collection("posts").doc(postId);
    const result = await db.runTransaction(async (tx) => {
      const postSnap = await tx.get(postRef);
      if (!postSnap.exists) throw new HttpsError("not-found", "post not found");
      const post = postSnap.data() || {};
      if (post.userId !== uid) throw new HttpsError("permission-denied", "post owner required");
      const userRef = db.collection("users").doc(uid);
      const campaignAlreadyProcessed = post.listingCampaignBonusStatus === "awarded" ||
        post.listingCampaignBonusStatus === "daily_limit";

      // i18n 誤置換で isSell→is出品 / isBuy→is購入 になった投稿も拾う
      const rawIsBuy = post.isBuy !== undefined ? post.isBuy : post["is購入"];
      const rawIsSell = post.isSell !== undefined ? post.isSell : post["is出品"];
      const isBuyPost = rawIsBuy === true;
      const sellFlag = (rawIsSell === true || rawIsSell === false) ? rawIsSell : null;
      const isEligibleType = post.status === "active" &&
        post.kind !== "group" &&
        !isBuyPost &&
        (sellFlag === true || sellFlag === false || sellFlag === null);
      const createdAtMs = timestampMillis(post.createdAt);
      const ageMs = now - createdAtMs;
      const photoCount = Number(post.photoCount) ||
        (Array.isArray(post.imageUrls) ? post.imageUrls.length : 0);
      const hasRequiredPhoto = post.kind === "serial" || photoCount > 0;
      const hasActualPhoto = photoCount > 0 && (
        [...(Array.isArray(post.imageUrls) ? post.imageUrls : []), post.thumb].some((url) => {
          if (typeof url !== "string") return false;
          const value = url.trim();
          return /^https:\/\//i.test(value) ||
            (/^data:image\/(?:jpeg|png|webp);base64,/i.test(value) && value.length > 1000);
        })
      );
      if (!isEligibleType || !createdAtMs || ageMs < -5 * 60 * 1000 ||
          ageMs > 24 * 60 * 60 * 1000 || !hasRequiredPhoto) {
        return { eligible: false };
      }

      const campaignDate = jstDate(new Date(createdAtMs));
      const usageRef = db.collection("listingCampaignDailyUsage").doc(`${uid}_${campaignDate}`);
      const month = campaignDate.slice(0, 7);
      const monthlyUsageRef = db.collection("monthlyActivityDailyUsage").doc(`${uid}_${campaignDate}`);
      const monthlyEventRef = db.collection("monthlyActivityEvents").doc(`${uid}_listing_${postId}`);
      const monthlyRankRef = db.collection("monthlyRankings").doc(month).collection("users").doc(uid);
      const countMonthlyActivity = hasActualPhoto && post.monthlyActivityCounted !== true;
      const [userSnap, usageSnap, monthlyUsageSnap, monthlyEventSnap, monthlyRankSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(usageRef),
        countMonthlyActivity ? tx.get(monthlyUsageRef) : Promise.resolve(null),
        countMonthlyActivity ? tx.get(monthlyEventRef) : Promise.resolve(null),
        countMonthlyActivity ? tx.get(monthlyRankRef) : Promise.resolve(null)
      ]);
      const user = userSnap.exists ? userSnap.data() : {};
      const usage = usageSnap.exists ? usageSnap.data() : {};
      let monthlyActivityCounted = post.monthlyActivityCounted === true;
      let nextMonthlyCount = Math.max(0, Math.floor(Number(monthlyRankSnap?.get("monthlyActivityCount")) || 0));
      const monthlyPostFields = {};
      if (countMonthlyActivity) {
        const dailyActivityCount = Math.max(0, Math.floor(Number(monthlyUsageSnap?.get("count")) || 0));
        const hasEventRecord = monthlyEventSnap?.exists === true;
        const countActivity = !hasEventRecord && dailyActivityCount < MONTHLY_ACTIVITY_DAILY_LIMIT;
        monthlyActivityCounted = true;
        monthlyPostFields.monthlyActivityCounted = true;
        if (!hasEventRecord) {
          tx.set(monthlyEventRef, {
            type: "listing",
            postId,
            date: campaignDate,
            month,
            counted: countActivity,
            createdAt: FV.serverTimestamp()
          });
        }
        if (countActivity) {
          nextMonthlyCount += 1;
          const monthlyActivityCounts = user.monthlyActivityCounts && typeof user.monthlyActivityCounts === "object"
            ? user.monthlyActivityCounts
            : {};
          const isPublicCollection = user.collectionPublic !== false;
          const profile = user.profile && typeof user.profile === "object" ? user.profile : {};
          const displayName = String(post.userName || profile.nickname || profile.name || user.name || user.displayName || `Collector ${uid.slice(0, 6)}`).slice(0, 80);
          const rawPhotoURL = String(post.userPhoto || profile.photoURL || user.photoURL || "").trim();
          const photoURL = /^https:\/\//i.test(rawPhotoURL) ? rawPhotoURL.slice(0, 2048) : "";
          tx.set(monthlyUsageRef, { count: dailyActivityCount + 1, date: campaignDate }, { merge: true });
          tx.set(monthlyRankRef, {
            uid,
            monthlyActivityCount: nextMonthlyCount,
            public: isPublicCollection,
            displayName: isPublicCollection ? displayName : "",
            photoURL: isPublicCollection ? photoURL : "",
            updatedAt: FV.serverTimestamp()
          }, { merge: true });
          tx.set(userRef, {
            monthlyActivityCounts: {
              ...monthlyActivityCounts,
              [month]: nextMonthlyCount
            }
          }, { merge: true });
        }
      }
      if (campaignAlreadyProcessed) {
        if (countMonthlyActivity) tx.update(postRef, monthlyPostFields);
        return { alreadyProcessed: true, monthlyActivityCounted };
      }
      const awardedToday = Number(usage.count) || 0;
      if (awardedToday >= 3) {
        tx.update(postRef, {
          listingCampaignBonusStatus: "daily_limit",
          listingCampaignBonusDate: campaignDate,
          listingCampaignBonusPoints: 0,
          ...monthlyPostFields
        });
        return { eligible: true, limited: true, totalPoints: Number(user.points) || 0, monthlyActivityCounted };
      }

      const points = 20;
      const updatedPoints = (Number(user.points) || 0) + points;
      tx.set(userRef, {
        points: updatedPoints,
        pointHistory: appendPointHistory(user.pointHistory, points, "listing_campaign", "出品キャンペーン（販売・交換募集）")
      }, { merge: true });
      tx.set(usageRef, { count: awardedToday + 1, date: campaignDate }, { merge: true });
      const postFix = {
        listingCampaignBonusStatus: "awarded",
        listingCampaignBonusDate: campaignDate,
        listingCampaignBonusPoints: points,
        listingCampaignBonusAt: FV.serverTimestamp(),
        ...monthlyPostFields,
        // ASCII キーへ正規化（誤置換フィールドがあっても次回判定できるようにする）
        isBuy: false,
        isSell: sellFlag === true
      };
      if (photoCount > 0 && !Number(post.photoCount)) postFix.photoCount = photoCount;
      tx.update(postRef, postFix);
      return {
        awarded: true,
        points,
        totalPoints: updatedPoints,
        remainingToday: 2 - awardedToday
      };
    });

    if (result.awarded) {
      awardedPoints += result.points;
      eligibleCount += 1;
    } else if (result.limited) {
      limitedCount += 1;
      eligibleCount += 1;
    }
    if (Number.isFinite(result.totalPoints)) totalPoints = result.totalPoints;
  }

  return { awardedPoints, eligibleCount, limitedCount, totalPoints };
});

exports.claimSeatReportBonus = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const eventId = String(request.data?.eventId || "");
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(eventId)) {
    throw new HttpsError("invalid-argument", "invalid event id");
  }
  const uid = request.auth.uid;
  const eventRef = db.collection("live_events").doc(eventId);
  const reportRef = eventRef.collection("seat_reports").doc(uid);
  const userRef = db.collection("users").doc(uid);

  return db.runTransaction(async (tx) => {
    const [eventSnap, reportSnap, userSnap] = await Promise.all([
      tx.get(eventRef), tx.get(reportRef), tx.get(userRef)
    ]);
    if (!eventSnap.exists || !reportSnap.exists) {
      throw new HttpsError("failed-precondition", "seat report required");
    }
    const user = userSnap.exists ? userSnap.data() : {};
    if (user.seatReportBonusGranted === true) {
      return { awarded: false, totalPoints: Number(user.points) || 0 };
    }
    const points = 10;
    const totalPoints = (Number(user.points) || 0) + points;
    tx.set(userRef, {
      points: totalPoints,
      seatReportBonusGranted: true,
      pointHistory: appendPointHistory(user.pointHistory, points, "seat_report", "初回座席報告ボーナス")
    }, { merge: true });
    return { awarded: true, points, totalPoints };
  });
});

async function claimRegistrationAndInviteBonus(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const uid = request.auth.uid;
  const inviteCode = String((request.data || {}).inviteCode || "").trim().toUpperCase();
  if (inviteCode && !/^[A-Z0-9]{4,20}$/.test(inviteCode)) {
    throw new HttpsError("invalid-argument", "invalid invite code");
  }
  const authUser = await admin.auth().getUser(uid);
  const createdAt = Date.parse(authUser.metadata.creationTime);
  const isNewAccount = Number.isFinite(createdAt) && createdAt <= Date.now() &&
    Date.now() - createdAt <= 30 * 86400000;
  const userRef = db.collection("users").doc(uid);
  const inviterQuery = inviteCode
    ? await db.collection("users").where("inviteCode", "==", inviteCode).limit(1).get()
    : null;
  const inviterRef = inviterQuery && !inviterQuery.empty && inviterQuery.docs[0].id !== uid
    ? inviterQuery.docs[0].ref : null;
  const inviteStatus = !inviteCode ? "" :
    inviterQuery && !inviterQuery.empty && inviterQuery.docs[0].id === uid ? "self" :
      inviterRef ? "available" : "not-found";
  const inviteId = createHash("sha256").update(uid).digest("hex").slice(0, 10).toUpperCase();

  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const inviterSnap = inviterRef ? await tx.get(inviterRef) : null;
    const user = userSnap.exists ? userSnap.data() : {};
    const inviter = inviterSnap && inviterSnap.exists ? inviterSnap.data() : null;
    let points = Number(user.points) || 0;
    let pointHistory = user.pointHistory;
    const updates = { inviteCode: user.inviteCode || inviteId };
    const registrationAwarded = isNewAccount && user.registrationBonusGranted !== true;
    if (registrationAwarded) {
      points += 100;
      updates.registrationBonusGranted = true;
      pointHistory = appendPointHistory(pointHistory, 100, "registration", "新規登録ボーナス");
    }

    let inviteAwarded = false;
    let finalInviteStatus = inviteStatus;
    if (inviteCode && user.referredBy) {
      finalInviteStatus = "already-claimed";
    } else if (inviteCode && inviter && inviter.inviteCode === inviteCode && inviterRef) {
      tx.set(inviterRef, {
        points: (Number(inviter.points) || 0) + 70,
        pointHistory: appendPointHistory(inviter.pointHistory, 70, "invite", "友だち招待ボーナス")
      }, { merge: true });
      points += 70;
      pointHistory = appendPointHistory(pointHistory, 70, "invite", "友だち招待ボーナス");
      updates.referredBy = inviterRef.id;
      inviteAwarded = true;
      finalInviteStatus = "awarded";
    }

    if (registrationAwarded || inviteAwarded) {
      updates.points = points;
      updates.pointHistory = pointHistory;
    }
    tx.set(userRef, updates, { merge: true });
    return {
      registrationAwarded,
      inviteAwarded,
      inviteStatus: finalInviteStatus,
      inviteCode: updates.inviteCode,
      referredBy: user.referredBy || (inviteAwarded ? inviterRef.id : ""),
      totalPoints: points
    };
  });
}
exports.claimRegistrationAndInviteBonus = onCall(claimRegistrationAndInviteBonus);

exports.claimProfileBonus = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const userRef = db.collection("users").doc(request.auth.uid);
  const inviteId = createHash("sha256").update(request.auth.uid).digest("hex").slice(0, 10).toUpperCase();
  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : {};
    const profile = user.profile || {};
    const isComplete = !!(String(profile.nickname || "").trim() ||
      (String(profile.name || "").trim() && String(profile.zip || "").trim() && String(profile.address1 || "").trim()));
    const updates = { inviteCode: user.inviteCode || inviteId };
    let points = Number(user.points) || 0;
    if (isComplete && !user.profileBonusGranted) {
      points += 30;
      updates.profileBonusGranted = true;
      updates.points = points;
      updates.pointHistory = appendPointHistory(user.pointHistory, 30, "profile", "プロフィール完成ボーナス");
    }
    tx.set(userRef, updates, { merge: true });
    return { profileAwarded: isComplete && !user.profileBonusGranted, totalPoints: points };
  });
});

exports.enterPresentCampaign = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "authentication required");
  const campaignId = String((request.data || {}).campaignId || "");
  const count = Number((request.data || {}).count);
  if (!/^[\w-]{1,120}$/.test(campaignId) || !Number.isSafeInteger(count) || count < 1 || count > 100) {
    throw new HttpsError("invalid-argument", "invalid campaign entry");
  }
  const uid = request.auth.uid;
  const campaignRef = db.collection("present_campaigns").doc(campaignId);
  const userRef = db.collection("users").doc(uid);
  const entryRef = campaignRef.collection("entries").doc(uid);
  const costPoints = count * 100;
  return db.runTransaction(async (tx) => {
    const [campaignSnap, userSnap, entrySnap] = await Promise.all([
      tx.get(campaignRef), tx.get(userRef), tx.get(entryRef)
    ]);
    if (!campaignSnap.exists || campaignSnap.data().status !== "active") {
      throw new HttpsError("failed-precondition", "campaign is not active");
    }
    const user = userSnap.exists ? userSnap.data() : {};
    const entry = entrySnap.exists ? entrySnap.data() : {};
    const points = Number(user.points) || 0;
    if (points < costPoints) throw new HttpsError("failed-precondition", "not enough points");
    tx.set(userRef, {
      points: points - costPoints,
      pointHistory: appendPointHistory(
        user.pointHistory,
        -costPoints,
        "present",
        campaignSnap.data().prizeType === "gift" ? "ギフトプレゼント企画応募" : "トレカプレゼント企画応募"
      )
    }, { merge: true });
    tx.set(entryRef, {
      userId: uid,
      count: (Number(entry.count) || 0) + count,
      pointsSpent: (Number(entry.pointsSpent) || 0) + costPoints,
      createdAt: entry.createdAt || FV.serverTimestamp(),
      updatedAt: FV.serverTimestamp()
    }, { merge: true });
    tx.update(campaignRef, {
      entriesCount: (Number(campaignSnap.data().entriesCount) || 0) + count,
      updatedAt: FV.serverTimestamp()
    });
    return { totalPoints: points - costPoints, count: (Number(entry.count) || 0) + count, costPoints };
  });
});

exports.setDoublePointDates = onCall(async (request) => {
  assertAdmin(request);
  const dates = (request.data || {}).doublePointDates;
  const isValidDate = (date) => {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  };
  if (!Array.isArray(dates) || dates.length > 366 || dates.some((date) => !isValidDate(date))) {
    throw new HttpsError("invalid-argument", "dates must be YYYY-MM-DD values");
  }
  const doublePointDates = [...new Set(dates)].sort();
  await db.collection("config").doc("pointCampaign").set({
    doublePointDates, updatedAt: FV.serverTimestamp(), updatedBy: request.auth.uid
  }, { merge: true });
  return { doublePointDates };
});

exports.adminToggleDoublePoint = onCall(async (request) => {
  assertAdmin(request);
  if (typeof (request.data || {}).doubleActive !== "boolean") {
    throw new HttpsError("invalid-argument", "doubleActive must be boolean");
  }
  const doubleActive = request.data.doubleActive;
  await db.collection("config").doc("pointCampaign").set({
    doubleActive, updatedAt: FV.serverTimestamp(), updatedBy: request.auth.uid
  }, { merge: true });
  return { doubleActive };
});

async function adminCreatePresentCampaign(request) {
  assertAdmin(request);
  const data = request.data || {};
  const title = String(data.title || "").trim();
  const imageUrl = String(data.imageUrl || "").trim();
  const winnerCount = Number(data.winnerCount);
  const prizeDescription = String(data.prizeDescription || "").trim();
  const prizeType = String(data.prizeType || "photocard");
  const giftCodes = Array.isArray(data.giftCodes)
    ? data.giftCodes.map((code) => String(code || "").trim())
    : [];
  if (!title || title.length > 120 || !["photocard", "gift"].includes(prizeType) ||
      (imageUrl && (!/^https:\/\//i.test(imageUrl) || imageUrl.length > 2048)) ||
      (prizeType === "photocard" && !imageUrl) ||
      !Number.isInteger(winnerCount) || winnerCount < 1 || winnerCount > 100 ||
      !prizeDescription || prizeDescription.length > 1000 ||
      (prizeType === "gift" &&
        (giftCodes.length !== winnerCount ||
          giftCodes.some((code) => !code || code.length > 500) ||
          new Set(giftCodes).size !== giftCodes.length)) ||
      (prizeType === "photocard" && giftCodes.length)) {
    throw new HttpsError("invalid-argument", "invalid campaign data");
  }
  const campaignRef = db.collection("present_campaigns").doc();
  const campaign = {
    title, imageUrl, winnerCount, prizeDescription, prizeType,
    status: "active", entriesCount: 0, createdAt: FV.serverTimestamp(), createdBy: request.auth.uid
  };
  await db.runTransaction(async (tx) => {
    tx.create(campaignRef, campaign);
    if (prizeType === "gift") {
      tx.create(campaignRef.collection("private").doc("giftCodes"), {
        codes: giftCodes,
        createdAt: FV.serverTimestamp(),
        createdBy: request.auth.uid
      });
    }
  });
  return { campaignId: campaignRef.id };
}

exports.adminCreatePresentCampaign = onCall(adminCreatePresentCampaign);

async function finishPresentCampaign(request) {
  assertAdmin(request);
  const campaignId = String((request.data || {}).campaignId || "");
  if (!/^[\w-]{1,120}$/.test(campaignId)) throw new HttpsError("invalid-argument", "invalid campaign");
  const campaignRef = db.collection("present_campaigns").doc(campaignId);
  let claimed = false;
  try {
    const initial = await db.runTransaction(async (tx) => {
      const snap = await tx.get(campaignRef);
      if (!snap.exists || snap.data().status !== "active") {
        throw new HttpsError("failed-precondition", "campaign is not active");
      }
      tx.update(campaignRef, { status: "drawing", updatedAt: FV.serverTimestamp() });
      return snap.data();
    });
    claimed = true;
    const entrySnap = await campaignRef.collection("entries").get();
    const pool = entrySnap.docs
      .map((entry) => [entry.id, Number(entry.data().count) || 0])
      .filter(([, count]) => count > 0);
    const winnerCount = Math.min(Number(initial.winnerCount) || 1, pool.length);
    const winners = [];
    while (winners.length < winnerCount && pool.length) {
      const totalTickets = pool.reduce((sum, [, count]) => sum + count, 0);
      let choice = randomInt(totalTickets);
      let index = 0;
      for (; index < pool.length - 1; index++) {
        choice -= pool[index][1];
        if (choice < 0) break;
      }
      winners.push(pool.splice(index, 1)[0][0]);
    }
    await db.runTransaction(async (tx) => {
      const current = await tx.get(campaignRef);
      const giftCodesRef = campaignRef.collection("private").doc("giftCodes");
      const giftCodesSnap = initial.prizeType === "gift" ? await tx.get(giftCodesRef) : null;
      if (!current.exists || current.data().status !== "drawing") {
        throw new HttpsError("aborted", "campaign finish was interrupted");
      }
      const giftCodes = giftCodesSnap?.exists && Array.isArray(giftCodesSnap.data().codes)
        ? giftCodesSnap.data().codes
        : [];
      if (initial.prizeType === "gift" && giftCodes.length < winners.length) {
        throw new HttpsError("failed-precondition", "gift codes are missing for one or more winners");
      }
      tx.update(campaignRef, {
        status: "completed", winnerCountDrawn: winners.length,
        endedAt: FV.serverTimestamp(), endedBy: request.auth.uid
      });
      winners.forEach((uid, index) => {
        tx.create(campaignRef.collection("winners").doc(uid), {
          userId: uid,
          prizeType: initial.prizeType || "photocard",
          selectedAt: FV.serverTimestamp()
        });
        if (initial.prizeType === "gift") {
          tx.set(db.collection("users").doc(uid).collection("private").doc(`presentReward_${campaignId}`), {
            campaignId,
            campaignTitle: initial.title || "",
            giftCode: giftCodes[index],
            awardedAt: FV.serverTimestamp()
          });
        }
      });
    });
    await Promise.all(winners.map((uid) =>
      notify(uid, {
        id: `present_winner_${campaignId}`,
        text: initial.prizeType === "gift"
          ? `${initial.title || "ギフトプレゼント企画"}に当選しました。ギフトコードはポイント画面の当選履歴から確認できます。`
          : `${initial.title || "トレカプレゼント企画"}に当選しました。ポイント画面の当選履歴から運営チャットを開いてください。`,
        type: "success",
        title: initial.prizeType === "gift" ? "🎉 ギフトプレゼント企画に当選しました" : "🎉 トレカプレゼント企画に当選しました",
        link: { url: SITE }
      }).catch((error) => console.error("Present campaign winner notification failed:", uid, error))
    ));
    return { winners };
  } catch (error) {
    if (claimed) {
      await db.runTransaction(async (tx) => {
        const current = await tx.get(campaignRef);
        if (current.exists && current.data().status === "drawing") {
          tx.update(campaignRef, { status: "active", updatedAt: FV.serverTimestamp() });
        }
      });
    }
    throw error;
  }
}
exports.finishPresentCampaign = onCall({ timeoutSeconds: 300 }, finishPresentCampaign);

exports.onPresentWinnerMessageCreated = onDocumentCreated(
  "present_campaigns/{campaignId}/winners/{uid}/messages/{messageId}",
  async (event) => {
    const message = event.data && event.data.data();
    if (!message || typeof message.senderId !== "string") return;
    const { campaignId, uid, messageId } = event.params;
    const id = `present_chat_${createHash("sha256")
      .update(`${campaignId}:${uid}:${messageId}`)
      .digest("hex")
      .slice(0, 48)}`;
    if (message.senderId === uid) {
      await Promise.all(ADMIN_UIDS.map((adminUid) => notify(adminUid, {
        id,
        text: "プレゼント企画の当選者から新しいメッセージが届きました。",
        type: "success",
        title: "プレゼント当選者チャット",
        link: { url: SITE }
      })));
      return;
    }
    if (ADMIN_UIDS.includes(message.senderId)) {
      await notify(uid, {
        id,
        text: "プレゼント企画の運営から新しいメッセージが届きました。ポイント画面の当選履歴からご確認ください。",
        type: "success",
        title: "プレゼント企画の運営から返信が届きました",
        link: { url: SITE }
      });
    }
  }
);

exports.adminUploadPresentCampaignImage = onCall({
  maxInstances: 10,
  timeoutSeconds: 120,
  memory: "512MiB"
}, async (request) => {
  assertAdmin(request);
  const dataUrl = request.data && request.data.dataUrl;
  if (typeof dataUrl !== "string" || !dataUrl) throw new HttpsError("invalid-argument", "image required");
  const match = dataUrl.replace(/\s+/g, "").match(
    /^data:image\/(jpeg|jpg|png|webp|gif|apng|avif|heic|heif);base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!match) throw new HttpsError("invalid-argument", "unsupported image");
  const imageType = match[1].toLowerCase() === "jpg" ? "jpeg" : match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > 4 * 1024 * 1024) {
    throw new HttpsError("invalid-argument", "image must be 4 MB or smaller");
  }
  const extension = imageType === "jpeg" ? "jpg" : imageType;
  const path = `present_campaigns/${randomUUID()}.${extension}`;
  const token = randomUUID();
  let lastStorageError = null;
  for (const bucketName of STORAGE_BUCKET_CANDIDATES) {
    try {
      const bucket = admin.storage().bucket(bucketName);
      await bucket.file(path).save(buffer, {
        resumable: false,
        validation: false,
        metadata: {
          contentType: `image/${imageType}`,
          cacheControl: "public, max-age=3600",
          metadata: { firebaseStorageDownloadTokens: token }
        }
      });
      return {
        imageUrl: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`
      };
    } catch (error) {
      lastStorageError = error;
      console.error("Present campaign image storage failed:", bucketName, error && error.message ? error.message : error);
    }
  }
  throw new HttpsError("unavailable", "failed to upload campaign image", {
    cause: lastStorageError && lastStorageError.message ? lastStorageError.message : String(lastStorageError || "")
  });
});

// ===== キャンセル回数の警告（クライアントが cancelHistory を更新したとき） =====
exports.onCancelPenalty = onDocumentUpdated("users/{uid}", async (event) => {
  const nb = (event.data.before.data().cancelHistory || []).length;
  const na = (event.data.after.data().cancelHistory || []).length;
  if (na <= nb) return;
  const uid = event.params.uid;
  if (na > 8) {
    await notify(uid, { text: `合意後キャンセルが1ヶ月で${na}回に達しました。一時停止の対象となり、運営に通知されました。`, type: "admin" });
  } else if (na >= 3) {
    await notify(uid, { text: `合意後キャンセルが${na}回になりました。8回を超えると一時停止されます。`, type: "admin" });
  }
});

// ===== 運営用（管理者のみ） =====
function assertAdmin(req) {
  if (!req.auth || !ADMIN_UIDS.includes(req.auth.uid)) throw new HttpsError("permission-denied", "admin only");
}

function validateAutoGoLotteryPoolId(value) {
  if (typeof value !== "string" || !/^[\w-]{1,120}$/.test(value)) {
    throw new HttpsError("invalid-argument", "valid poolId is required");
  }
  return value;
}

function isAutoGoLotteryTarget(settings, poolId, pool) {
  if (!settings || settings.isActive !== true || !pool || pool.isTest === true) return false;
  if (!["recruiting", "activating", "active"].includes(pool.status)) return false;
  if (settings.targetMode === "all_active") return true;
  return settings.targetMode === "specific" &&
    Array.isArray(settings.poolIds) &&
    settings.poolIds.includes(poolId);
}

exports.adminSetAutoGoLotterySettings = onCall(async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const isActive = data.isActive;
  const prizeTitle = typeof data.prizeTitle === "string" ? data.prizeTitle.trim() : "";
  const targetMode = data.targetMode;
  const poolIds = Array.isArray(data.poolIds)
    ? Array.from(new Set(data.poolIds.map((id) => String(id || "").trim())))
    : [];
  if (typeof isActive !== "boolean" ||
      prizeTitle.length > 120 ||
      (isActive && !prizeTitle) ||
      !["all_active", "specific"].includes(targetMode) ||
      poolIds.length > 200 ||
      poolIds.some((id) => !/^[\w-]{1,120}$/.test(id)) ||
      (isActive && targetMode === "specific" && !poolIds.length)) {
    throw new HttpsError("invalid-argument", "invalid Auto-GO lottery settings");
  }
  await db.collection("app_settings").doc("auto_go_lottery").set({
    isActive,
    prizeTitle,
    targetMode,
    poolIds: targetMode === "specific" ? poolIds : [],
    updatedAt: FV.serverTimestamp(),
    updatedBy: request.auth.uid
  }, { merge: true });
  return { ok: true };
});

exports.adminDrawAutoGoLotteryWinner = onCall(async (request) => {
  assertAdmin(request);
  const poolId = validateAutoGoLotteryPoolId((request.data || {}).poolId);
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const winnerRef = poolRef.collection("lottery").doc("current");
  let winner;
  await db.runTransaction(async (tx) => {
    const entriesQuery = poolRef.collection("entries")
      .where("agreedAddressDisclosure", "==", true);
    const [poolSnap, existingWinnerSnap, entriesSnap] = await Promise.all([
      tx.get(poolRef),
      tx.get(winnerRef),
      tx.get(entriesQuery)
    ]);
    if (!poolSnap.exists) throw new HttpsError("not-found", "Auto-GO pool not found");
    if (existingWinnerSnap.exists) {
      throw new HttpsError("failed-precondition", "a winner has already been drawn for this Auto-GO");
    }
    const eligible = entriesSnap.docs.filter((entryDoc) => {
      const entry = entryDoc.data() || {};
      const uid = String(entry.uid || entryDoc.id);
      return entry.agreedAddressDisclosure === true &&
        !["cancelled", "canceled", "unshipped_penalty"].includes(String(entry.status || "")) &&
        !isAutoGoDummyUid(uid);
    });
    if (!eligible.length) throw new HttpsError("failed-precondition", "no eligible consenting participants");
    const selected = eligible[randomInt(eligible.length)];
    const entry = selected.data() || {};
    const uid = String(entry.uid || selected.id);
    const [userSnap, shippingSnap] = await Promise.all([
      tx.get(db.collection("users").doc(uid)),
      tx.get(db.collection("users").doc(uid).collection("private").doc("shipping"))
    ]);
    const user = userSnap.exists ? userSnap.data() || {} : {};
    const profile = user.profile || {};
    const privateShipping = shippingSnap.exists ? shippingSnap.data() || {} : {};
    const address1 = String(privateShipping.address1 || profile.address1 || "").trim();
    const prefecture = String(
      privateShipping.prefecture ||
      profile.prefecture ||
      (address1.match(/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/) || [])[0] ||
      ""
    ).trim();
    const address = {
      zip: String(privateShipping.zip || profile.zip || "").trim(),
      prefecture,
      cityAddress: [
        String(privateShipping.city || profile.city || "").trim(),
        address1.replace(prefecture, "").trim(),
        String(privateShipping.address2 || profile.address2 || "").trim()
      ].filter(Boolean).join(" "),
      name: String(privateShipping.name || profile.name || "").trim(),
      phone: String(privateShipping.phone || profile.phone || "").trim()
    };
    const prizeTitle = String(entry.lotteryPrizeTitle || "").trim();
    winner = {
      entryId: selected.id,
      uid,
      userName: String(entry.userName || profile.nickname || "参加者"),
      prizeTitle,
      address
    };
    tx.create(winnerRef, {
      entryId: selected.id,
      uid,
      userName: winner.userName,
      prizeTitle,
      shipped: false,
      drawnAt: FV.serverTimestamp(),
      drawnBy: request.auth.uid
    });
    tx.update(selected.ref, {
      lotteryWinner: true,
      lotteryDrawnAt: FV.serverTimestamp(),
      lotteryShipped: false,
      lotteryPrizeTitle: prizeTitle,
      lotteryAddress: address
    });
  });
  let notificationSent = true;
  try {
    await notify(winner.uid, {
      id: `auto_go_lottery_${poolId}_${winner.entryId}`.slice(0, 120),
      text: "🎉 トレカ抽選に当選しました！発送のため配送先住所を確認・入力してください",
      title: "🎉 トレカ抽選に当選しました！",
      type: "info",
      link: { k: "autogo", id: poolId }
    });
  } catch (error) {
    notificationSent = false;
    console.error("Auto-GO lottery winner notification failed:", poolId, winner.uid, error);
  }
  return { ok: true, winner, notificationSent };
});

exports.submitAutoGoLotteryAddress = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "login required");
  const data = request.data || {};
  const poolId = validateAutoGoLotteryPoolId(data.poolId);
  const entryId = resolveAutoGoEntryId(data.entryId, request.auth.uid);
  const address = data.address || {};
  const normalized = {
    zip: String(address.zip || "").trim(),
    prefecture: String(address.prefecture || "").trim(),
    cityAddress: String(address.cityAddress || "").trim(),
    name: String(address.name || "").trim(),
    phone: String(address.phone || "").trim()
  };
  if (!/^[0-9]{3}-?[0-9]{4}$/.test(normalized.zip) ||
      !normalized.prefecture || normalized.prefecture.length > 20 ||
      !normalized.cityAddress || normalized.cityAddress.length > 300 ||
      !normalized.name || normalized.name.length > 100 ||
      !/^[0-9+() -]{8,30}$/.test(normalized.phone)) {
    throw new HttpsError("invalid-argument", "valid shipping address fields are required");
  }
  const entryRef = autoGoEntryRef(poolId, entryId);
  const entrySnap = await entryRef.get();
  if (!entrySnap.exists) throw new HttpsError("not-found", "Auto-GO entry not found");
  const entry = entrySnap.data() || {};
  if (String(entry.uid || entrySnap.id) !== request.auth.uid || entry.lotteryWinner !== true) {
    throw new HttpsError("permission-denied", "only the selected winner may submit this address");
  }
  await entryRef.update({
    lotteryAddress: normalized,
    lotteryAddressUpdatedAt: FV.serverTimestamp()
  });
  return { ok: true, address: normalized };
});

exports.adminSetAutoGoLotteryShipmentStatus = onCall(async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const poolId = validateAutoGoLotteryPoolId(data.poolId);
  const entryId = resolveAutoGoEntryId(data.entryId, "");
  if (typeof data.shipped !== "boolean") {
    throw new HttpsError("invalid-argument", "shipped status is required");
  }
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const entryRef = autoGoEntryRef(poolId, entryId);
  const winnerRef = poolRef.collection("lottery").doc("current");
  await db.runTransaction(async (tx) => {
    const [entrySnap, winnerSnap] = await Promise.all([tx.get(entryRef), tx.get(winnerRef)]);
    if (!entrySnap.exists || !winnerSnap.exists ||
        entrySnap.data().lotteryWinner !== true ||
        winnerSnap.data().entryId !== entryId) {
      throw new HttpsError("not-found", "lottery winner not found");
    }
    const status = {
      lotteryShipped: data.shipped,
      lotteryShippedAt: data.shipped ? FV.serverTimestamp() : FV.delete()
    };
    tx.update(entryRef, status);
    tx.update(winnerRef, {
      shipped: data.shipped,
      shippedAt: data.shipped ? FV.serverTimestamp() : FV.delete(),
      updatedAt: FV.serverTimestamp()
    });
  });
  return { ok: true };
});

exports.adminRemoveAutoGoEntry = onCall(async (request) => {
  assertAdmin(request);
  const { poolId, uid } = request.data || {};
  const entryId = String((request.data || {}).entryId || uid || "");
  if (typeof poolId !== "string" || !/^[\w-]{1,120}$/.test(poolId) ||
      typeof uid !== "string" || !uid || uid.length > 128 ||
      !entryId || entryId.length > 1500 || entryId.includes("/")) {
    throw new HttpsError("invalid-argument", "pool and participant are required");
  }
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const entryRef = autoGoEntryRef(poolId, entryId);
  let removedEntries = [];
  await db.runTransaction(async (tx) => {
    const [poolSnap, entrySnap] = await Promise.all([tx.get(poolRef), tx.get(entryRef)]);
    if (!poolSnap.exists || !entrySnap.exists) {
      throw new HttpsError("not-found", "Auto-GO participant not found");
    }
    const selected = entrySnap.data();
    if (["cancelled", "unshipped_penalty"].includes(selected.status)) {
      throw new HttpsError("failed-precondition", "this participant can no longer be excluded");
    }
    let entriesToRemove = [{ ref: entryRef, data: selected }];
    if (selected.status === "matched" && selected.matchRoomId) {
      const roomSnap = await tx.get(poolRef.collection("entries")
        .where("matchRoomId", "==", selected.matchRoomId));
      entriesToRemove = roomSnap.docs.map((entry) => ({ ref: entry.ref, data: entry.data() }));
    }
    if (entriesToRemove.some(({ data }) =>
      ["cancelled", "unshipped_penalty"].includes(data.status) ||
      (data.status === "matched" && (data.shippedAt || data.receivedDone)))) {
      throw new HttpsError("failed-precondition", "a matched participant has already shipped");
    }
    const pool = poolSnap.data();
    const counts = { ...(pool.memberCounts || {}) };
    for (const { data } of entriesToRemove) {
      if (data.wantedMember) {
        counts[data.wantedMember] = Math.max(0, (Number(counts[data.wantedMember]) || 0) - 1);
      }
    }
    tx.update(poolRef, {
      totalCount: Math.max(0, (Number(pool.totalCount) || 0) - entriesToRemove.length),
      memberCounts: counts
    });
    entriesToRemove.forEach(({ ref }) => tx.update(ref, {
      status: "cancelled",
      cancellationReason: "admin_removed",
      adminRemovedBy: request.auth.uid,
      adminRemovedAt: FV.serverTimestamp()
    }));
    removedEntries = entriesToRemove.map(({ ref }) => ref.id);
  });
  if (removedEntries.length) {
    await Promise.all(removedEntries.map((removedUid) => notify(removedUid, {
      id: `autogo_admin_removed_${poolId}`,
      text: "Auto-GOの参加エントリーが運営によりキャンセルされました。マッチング後の場合は同じ取引グループ全体がキャンセルされています。",
      type: "admin",
      link: { k: "autogo", id: poolId },
      title: "Auto-GO参加エントリーのキャンセル"
    })));
  }
  return { ok: true };
});

/** テスト用：ダミー参加者を1人〜N人、本番と同じ枠カウント経路で投入。本番プールでも管理者は追加できる */
exports.adminInjectAutoGoDummies = onCall({ timeoutSeconds: 120 }, async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const count = Math.min(50, Math.max(1, Number(data.count) || 1));
  const fillToMin = data.fillToMin === true;
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");

  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap0 = await poolRef.get();
  if (!poolSnap0.exists) throw new HttpsError("not-found", "pool not found");
  const pool0 = poolSnap0.data();
  // Production & [TEST] pools both allowed for admin dummy/simulation tools
  if (pool0.entryLocked === true) {
    throw new HttpsError("failed-precondition", "new entries are locked");
  }

  const results = [];
  let injected = 0;
  const maxLoops = fillToMin ? 80 : count;

  for (let i = 0; i < maxLoops; i += 1) {
    if (!fillToMin && injected >= count) break;
    const dummyUid = `dummy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const entryRef = autoGoEntryRef(poolId, dummyUid);
    let row = null;
    try {
      row = await db.runTransaction(async (tx) => {
        const poolSnap = await tx.get(poolRef);
        if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
        const pool = poolSnap.data();
        if (pool.entryLocked === true || pool.recruitmentClosedAt) {
          throw new HttpsError("failed-precondition", "recruitment locked/closed");
        }
        if (!["recruiting", "activating", "active"].includes(pool.status)) {
          throw new HttpsError("failed-precondition", "pool status does not accept entries");
        }
        if (fillToMin) {
          const minCount = Number(pool.minThreshold || pool.minParticipants || 20);
          if (Number(pool.totalCount || 0) >= minCount) return null;
        }
        const members = poolMemberList(pool);
        const preferenceOrder = shuffleArray(members);
        const alloc = allocateAutoGoMember(pool, preferenceOrder[0], preferenceOrder, members, HttpsError);
        const entrySeq = (Number(pool.totalCount) || 0) + 1;
        tx.update(poolRef, {
          totalCount: entrySeq,
          memberCounts: alloc.counts,
          memberCaps: alloc.caps,
          targetParticipants: alloc.targetParticipants
        });
        const dummyAddr = buildAutoGoDummyAddress(entrySeq);
        const dummyUserRef = db.collection("users").doc(dummyUid);
        const dummyShipRef = dummyUserRef.collection("private").doc("shipping");
        tx.set(dummyUserRef, {
          isDummy: true,
          profile: {
            nickname: `ダミー参加者#${entrySeq}`,
            xId: `dummy_${entrySeq}`,
            zip: dummyAddr.zip,
            address1: dummyAddr.address1,
            address2: dummyAddr.address2,
            name: dummyAddr.name,
            phone: dummyAddr.phone
          },
          updatedAt: FV.serverTimestamp()
        }, { merge: true });
        tx.set(dummyShipRef, {
          zip: dummyAddr.zip,
          prefecture: dummyAddr.prefecture,
          city: dummyAddr.city,
          address1: dummyAddr.address1,
          address2: dummyAddr.address2,
          name: dummyAddr.name,
          phone: dummyAddr.phone,
          updatedAt: FV.serverTimestamp()
        }, { merge: true });
        tx.create(entryRef, {
          uid: dummyUid,
          isDummy: true,
          wantedMember: alloc.assigned,
          preferenceOrder: alloc.preferenceOrder,
          assignedRank: alloc.assignedRank,
          entrySeq,
          pulledMember: null,
          status: "reserved",
          consentAt: FV.serverTimestamp(),
          userName: `ダミー参加者#${entrySeq}`,
          xId: `dummy_${entrySeq}`,
          shipToZip: dummyAddr.zip,
          shipToAddress: dummyAddr.fullAddress,
          shipToName: dummyAddr.name,
          shipToPhone: dummyAddr.phone,
          createdAt: FV.serverTimestamp(),
          injectedBy: request.auth.uid
        });
        return {
          uid: dummyUid,
          entrySeq,
          wantedMember: alloc.assigned,
          assignedRank: alloc.assignedRank,
          preferenceOrder: alloc.preferenceOrder
        };
      });
    } catch (error) {
      if (error instanceof HttpsError && error.code === "resource-exhausted") break;
      if (error instanceof HttpsError && /locked|closed|status/i.test(error.message || "")) break;
      throw error;
    }
    if (!row) break;
    injected += 1;
    results.push(row);
    await writeAutoGoAuditLog(poolId, {
      action: "dummy_inject",
      actorUid: request.auth.uid,
      ...row
    }).catch(() => {});
  }

  await writeAutoGoAuditLog(poolId, {
    action: "dummy_inject_batch",
    actorUid: request.auth.uid,
    injected,
    fillToMin,
    requested: count
  }).catch(() => {});

  return { ok: true, injected, results };
});

/** 未マッチのbotだけを新しい順に外す。マッチ済みの本番参加者は触らない */
exports.adminRemoveAutoGoDummies = onCall({ timeoutSeconds: 120 }, async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const count = Math.min(50, Math.max(1, Number(data.count) || 1));
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");

  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap0 = await poolRef.get();
  if (!poolSnap0.exists) throw new HttpsError("not-found", "pool not found");

  const entriesSnap = await poolRef.collection("entries").get();
  const removable = entriesSnap.docs
    .map((docSnap) => ({ id: docSnap.id, ...(docSnap.data() || {}) }))
    .filter((entry) => {
      const dummy = entry.isDummy === true || isAutoGoDummyUid(entry.id);
      const blocked = ["cancelled", "unshipped_penalty", "matched"].includes(entry.status)
        || entry.shippedAt || entry.receivedDone || entry.matchRoomId;
      return dummy && !blocked;
    })
    .sort((first, second) => (Number(second.entrySeq) || 0) - (Number(first.entrySeq) || 0))
    .slice(0, count);

  let removed = 0;
  for (const entry of removable) {
    const didRemove = await db.runTransaction(async (tx) => {
      const poolSnap = await tx.get(poolRef);
      const entryRef = poolRef.collection("entries").doc(entry.id);
      const entrySnap = await tx.get(entryRef);
      if (!poolSnap.exists || !entrySnap.exists) return false;
      const current = entrySnap.data() || {};
      const blocked = ["cancelled", "unshipped_penalty", "matched"].includes(current.status)
        || current.shippedAt || current.receivedDone || current.matchRoomId;
      if (blocked) return false;
      const pool = poolSnap.data() || {};
      const counts = { ...(pool.memberCounts || {}) };
      if (current.wantedMember) {
        counts[current.wantedMember] = Math.max(0, (Number(counts[current.wantedMember]) || 0) - 1);
      }
      tx.update(poolRef, {
        totalCount: Math.max(0, (Number(pool.totalCount) || 0) - 1),
        memberCounts: counts
      });
      tx.update(entryRef, {
        status: "cancelled",
        cancellationReason: "admin_removed_dummy",
        adminRemovedBy: request.auth.uid,
        adminRemovedAt: FV.serverTimestamp()
      });
      return true;
    });
    if (didRemove) removed += 1;
  }

  await writeAutoGoAuditLog(poolId, {
    action: "dummy_remove_batch",
    actorUid: request.auth.uid,
    removed,
    requested: count
  }).catch(() => {});

  return { ok: true, removed, requested: count };
});

/** テスト用プールとダミー／監査ログを完全削除 */
exports.adminResetAutoGoTestPool = onCall({ timeoutSeconds: 120 }, async (request) => {
  assertAdmin(request);
  const poolId = String((request.data || {}).poolId || "");
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
  if (!isAutoGoTestPool(poolSnap.data())) {
    throw new HttpsError("failed-precondition", "reset is allowed only on [TEST] pools");
  }

  const deleteCollection = async (colRef) => {
    const snap = await colRef.limit(400).get();
    if (snap.empty) return 0;
    const bw = db.bulkWriter();
    snap.docs.forEach((d) => bw.delete(d.ref));
    await bw.close();
    return snap.size + await deleteCollection(colRef);
  };

  const entriesDeleted = await deleteCollection(poolRef.collection("entries"));
  const auditsDeleted = await deleteCollection(poolRef.collection("auditLogs"));
  await poolRef.delete();
  // プール削除後はグローバル監査のみ（サブコレ書き込みで親ドキュメントが復活しないように）
  await db.collection("auditLogs").add({
    action: "test_pool_reset_deleted",
    poolId,
    actorUid: request.auth.uid,
    entriesDeleted,
    auditsDeleted,
    createdAt: FV.serverTimestamp()
  }).catch(() => {});
  return { ok: true, entriesDeleted, auditsDeleted };
});

/** 本番／テスト共通：新規エントリー緊急停止スイッチ */
exports.adminSetAutoGoEntryLock = onCall(async (request) => {
  assertAdmin(request);
  const poolId = String((request.data || {}).poolId || "");
  const locked = !!(request.data || {}).locked;
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const snap = await poolRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "pool not found");
  await poolRef.update({
    entryLocked: locked,
    entryLockedAt: locked ? FV.serverTimestamp() : null,
    entryLockedBy: locked ? request.auth.uid : null
  });
  await writeAutoGoAuditLog(poolId, {
    action: locked ? "entry_lock_on" : "entry_lock_off",
    actorUid: request.auth.uid
  });
  return { ok: true, locked };
});

/** 本番緊急：プール強制キャンセル（各自購入のためサイト側返金はなし） */
exports.adminForceCancelAutoGoPool = onCall({ timeoutSeconds: 120 }, async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const confirmText = String(data.confirmText || "");
  const reason = String(data.reason || "admin_force_cancel").slice(0, 200);
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  if (confirmText !== "FORCE_CANCEL") {
    throw new HttpsError("failed-precondition", "confirmText must be FORCE_CANCEL");
  }
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
  const pool = poolSnap.data();

  await poolRef.update({
    status: "cancelled",
    recruitmentClosedAt: FV.serverTimestamp(),
    entryLocked: true,
    forceCancelledAt: FV.serverTimestamp(),
    forceCancelledBy: request.auth.uid,
    forceCancelReason: reason
  });
      const _agCloseSnap1 = await poolRef.get();
      const _agClosePool1 = _agCloseSnap1.exists ? _agCloseSnap1.data() : null;
      const _agCloseMin1 = Number((_agClosePool1 && (_agClosePool1.minThreshold || _agClosePool1.minParticipants)) || 20);
      if (_agClosePool1 && Number(_agClosePool1.totalCount || 0) >= _agCloseMin1 && ["recruiting", "activating", "active"].includes(_agClosePool1.status)) {
        await activateAutoGoPool(poolId);
      }

  const entries = await poolRef.collection("entries").get();
  const bw = db.bulkWriter();
  const notifyUids = [];
  entries.docs.forEach((docSnap) => {
    const entry = docSnap.data() || {};
    if (["cancelled", "unshipped_penalty"].includes(entry.status) &&
        entry.cancellationReason === "admin_force_cancel") return;
    bw.update(docSnap.ref, {
      status: "cancelled",
      cancellationReason: "admin_force_cancel",
      // Auto-GOは各自購入のためサイト側の返金処理は発生しない
      followupStatus: "ops_closed",
      followupNote: "運営による緊急キャンセル。代金は各自購入のためサイトからの返金はありません。購入済みの場合はショップ側のキャンセル・返品をご確認ください。",
      adminForceCancelledBy: request.auth.uid,
      adminForceCancelledAt: FV.serverTimestamp()
    });
    if (!isAutoGoDummyUid(String(entry.uid || docSnap.id))) notifyUids.push(String(entry.uid || docSnap.id));
  });
  await bw.close();

  await Promise.all(notifyUids.map((uid) => notify(uid, {
    id: `autogo_force_cancel_${poolId}`,
    text: `「${pool.title || "Auto-GO"}」は運営により緊急キャンセルされました。代金は各自購入のためサイトからの返金はありません。購入済みの方はショップ側のキャンセル・返品をご確認ください。`,
    type: "admin",
    link: { k: "autogo", id: poolId },
    title: "🚨 Auto-GO緊急キャンセル"
  })));

  await writeAutoGoAuditLog(poolId, {
    action: "force_cancel_pool",
    actorUid: request.auth.uid,
    reason,
    affected: entries.size
  });
  return { ok: true, affected: entries.size };
});

/** 確定済みメンバー枠の手動再割り当て（監査ログ付き） */
exports.adminReassignAutoGoMember = onCall(async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const uid = String(data.uid || "");
  const newMember = String(data.newMember || "").trim();
  const note = String(data.note || "").slice(0, 200);
  if (!/^[\w-]{1,120}$/.test(poolId) || !uid || uid.length > 128 || !newMember) {
    throw new HttpsError("invalid-argument", "pool, uid and newMember are required");
  }
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const entryRef = autoGoEntryRef(poolId, uid);
  let beforeMember = "";
  await db.runTransaction(async (tx) => {
    const [poolSnap, entrySnap] = await Promise.all([tx.get(poolRef), tx.get(entryRef)]);
    if (!poolSnap.exists || !entrySnap.exists) throw new HttpsError("not-found", "not found");
    const pool = poolSnap.data();
    const entry = entrySnap.data();
    const members = poolMemberList(pool);
    if (!members.includes(newMember)) throw new HttpsError("invalid-argument", "unknown member");
    beforeMember = String(entry.wantedMember || "");
    if (beforeMember === newMember) return;
    if (["cancelled", "unshipped_penalty"].includes(entry.status)) {
      throw new HttpsError("failed-precondition", "cancelled entries cannot be reassigned");
    }
    const defaultCap = members.length === 5 ? 4 : members.length === 4 ? 5 : 0;
    const caps = { ...(pool.memberCaps || {}) };
    const counts = { ...(pool.memberCounts || {}) };
    members.forEach((member) => {
      caps[member] = Number(caps[member]) || defaultCap;
      counts[member] = Number(counts[member]) || 0;
    });
    if (beforeMember && counts[beforeMember] > 0) counts[beforeMember] -= 1;
    if (counts[newMember] >= caps[newMember]) {
      // 手動調整では必要に応じて枠を1つ拡張
      caps[newMember] = (Number(caps[newMember]) || 0) + 1;
    }
    counts[newMember] = (Number(counts[newMember]) || 0) + 1;
    tx.update(poolRef, { memberCounts: counts, memberCaps: caps });
    tx.update(entryRef, {
      wantedMember: newMember,
      previousWantedMember: beforeMember || null,
      reassignedBy: request.auth.uid,
      reassignedAt: FV.serverTimestamp(),
      reassignNote: note || null,
      assignedRank: 0
    });
  });
  await writeAutoGoAuditLog(poolId, {
    action: "reassign_member",
    actorUid: request.auth.uid,
    uid,
    beforeMember,
    newMember,
    note
  });
  return { ok: true, beforeMember, newMember };
});

/** 割り当て監査ログ取得 */
exports.adminGetAutoGoAuditLogs = onCall(async (request) => {
  assertAdmin(request);
  const poolId = String((request.data || {}).poolId || "");
  const limitN = Math.min(200, Math.max(1, Number((request.data || {}).limit) || 100));
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  const snap = await db.collection("auto_go_pools").doc(poolId)
    .collection("auditLogs").orderBy("createdAt", "desc").limit(limitN).get();
  const logs = snap.docs.map((d) => {
    const row = d.data() || {};
    return {
      id: d.id,
      ...row,
      createdAtMs: timestampMillis(row.createdAt)
    };
  });
  const entriesSnap = await db.collection("auto_go_pools").doc(poolId).collection("entries").get();
  const assignments = entriesSnap.docs.map((d) => {
    const e = d.data() || {};
    return {
      uid: d.id,
      userName: e.userName || "",
      entrySeq: e.entrySeq || null,
      wantedMember: e.wantedMember || "",
      assignedRank: e.assignedRank || null,
      preferenceOrder: e.preferenceOrder || [],
      status: e.status || "",
      isDummy: !!e.isDummy,
      createdAtMs: timestampMillis(e.createdAt)
    };
  }).sort((a, b) => (a.entrySeq || a.createdAtMs) - (b.entrySeq || b.createdAtMs));
  return { ok: true, logs, assignments };
});

/**
 * テスト用：枠確定後のダミー購入報告シミュレーション
 * mode=all → 未報告ダミー全員 / mode=leave_one → 1人だけ未報告を残す / mode=one → 1人分だけ報告
 * 本番と同じ saveAutoGoPurchaseProofImage → applyAutoGoPurchaseRegistration 経路
 */
exports.adminSimAutoGoDummyPurchases = onCall({
  timeoutSeconds: 300,
  memory: "512MiB"
}, async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const mode = String(data.mode || "all");
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  if (!["all", "leave_one", "one"].includes(mode)) {
    throw new HttpsError("invalid-argument", "mode must be all, leave_one, or one");
  }

  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
  if (!isAutoGoTestPool(poolSnap.data())) {
    throw new HttpsError("failed-precondition", "dummy purchase sim is allowed only on [TEST] pools");
  }

  const entriesSnap = await poolRef.collection("entries").get();
  const candidates = entriesSnap.docs
    .map((d) => ({ uid: d.id, ...(d.data() || {}) }))
    .filter((e) => {
      const dummy = e.isDummy === true || isAutoGoDummyUid(e.uid);
      return dummy && e.status === "confirmed";
    })
    .sort((a, b) => (Number(a.entrySeq) || 0) - (Number(b.entrySeq) || 0));

  let targets = candidates;
  let leftUnreported = [];
  if (mode === "one") {
    targets = candidates.slice(0, 1);
    leftUnreported = candidates.slice(1).map((e) => e.uid);
  } else if (mode === "leave_one") {
    if (candidates.length <= 1) {
      targets = [];
      leftUnreported = candidates.map((e) => e.uid);
    } else {
      leftUnreported = [candidates[candidates.length - 1].uid];
      targets = candidates.slice(0, -1);
    }
  }

  const results = [];
  for (const entry of targets) {
    const orderNote = `TEST-DUMMY-${entry.entrySeq || entry.uid.slice(-6)}`;
    let storage = entry.purchaseProofStorage || null;
    if (!entry.purchaseProofUrl) {
      const saved = await saveAutoGoPurchaseProofImage(
        poolId,
        entry.uid,
        DUMMY_PURCHASE_PROOF_PNG,
        "png",
        "adminSimAutoGoDummyPurchases"
      );
      storage = saved.storage;
    }
    await applyAutoGoPurchaseRegistration(poolId, entry.uid, orderNote);
    results.push({
      uid: entry.uid,
      orderNote,
      storage
    });
  }

  await writeAutoGoAuditLog(poolId, {
    action: "dummy_purchase_sim",
    actorUid: request.auth.uid,
    mode,
    reported: results.length,
    leftUnreported: leftUnreported.length,
    leftUnreportedUids: leftUnreported.slice(0, 40)
  }).catch(() => {});

  return {
    ok: true,
    mode,
    reported: results.length,
    leftUnreported: leftUnreported.length,
    leftUnreportedUids: leftUnreported,
    results
  };
});

function dummyShipProofUrl(uid, index) {
  const color = ((index * 47) + (String(uid).length * 13)) % 16777215;
  let hex = color.toString(16);
  while (hex.length < 6) {
    hex = "0" + hex;
  }
  const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"8\" height=\"8\"><rect width=\"8\" height=\"8\" fill=\"#" + hex + "\"/></svg><!--" + uid + "-" + index + "-->";
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

function nextDummyTrackingNumber(used, index) {
  const base = String(Date.now() % 100000000).padStart(8, "0");
  let n = 0;
  while (n < 500) {
    const tail = String((index * 17 + n) % 100).padStart(2, "0");
    const tracking = "89" + base + tail;
    if (!used.has(tracking)) {
      used.add(tracking);
      return tracking;
    }
    n += 1;
  }
  return "";
}

/**
 * テスト用：マッチ済みダミーの発送報告を一括で付ける
 * 本番と同じ項目（伝票画像・追跡番号・相手への追跡コピー）を書く
 */
exports.adminSimAutoGoDummyShipments = onCall({
  timeoutSeconds: 180
}, async (request) => {
  assertAdmin(request);
  const poolId = String((request.data || {}).poolId || "");
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");

  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
  if (!isAutoGoTestPool(poolSnap.data())) {
    throw new HttpsError("failed-precondition", "dummy shipment sim is allowed only on [TEST] pools");
  }

  const entriesSnap = await poolRef.collection("entries").get();
  const usedTracking = new Set();
  entriesSnap.docs.forEach((docSnap) => {
    const row = docSnap.data() || {};
    const own = String(row.trackingNumber || "").replace(/\D/g, "");
    const incoming = String(row.incomingTrackingNumber || "").replace(/\D/g, "");
    if (own) usedTracking.add(own);
    if (incoming) usedTracking.add(incoming);
  });

  const candidates = entriesSnap.docs
    .map((docSnap) => ({ uid: docSnap.id, ...(docSnap.data() || {}) }))
    .filter((entry) => {
      const dummy = entry.isDummy === true || isAutoGoDummyUid(entry.uid);
      const already = entry.shippedDone === true || !!entry.shippedAt;
      return dummy && entry.status === "matched" && !already;
    })
    .sort((a, b) => (Number(a.entrySeq) || 0) - (Number(b.entrySeq) || 0));

  const results = [];
  let skippedNoAddress = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    const entry = candidates[i];
    if (!entry.shipToAddress) {
      skippedNoAddress += 1;
      continue;
    }
    const trackingNumber = nextDummyTrackingNumber(usedTracking, i + 1);
    if (!trackingNumber || trackingNumber.length < 10) {
      throw new HttpsError("internal", "追跡番号を作れませんでした");
    }
    const proofUrl = entry.shippingProofUrl || dummyShipProofUrl(entry.uid, i + 1);
    const hash = createHash("sha256").update(String(proofUrl) + "|" + entry.uid).digest("hex");
    const entryRef = autoGoEntryRef(poolId, entry.uid);
    const receiverRef = entry.sendToUid ? autoGoEntryRef(poolId, entry.sendToUid) : null;
    const hashRef = db.collection("auto_go_shipping_hashes").doc(hash);
    let notifyUid = "";
    let wrote = false;
    await db.runTransaction(async (tx) => {
      const reads = [tx.get(entryRef), tx.get(hashRef)];
      if (receiverRef) reads.push(tx.get(receiverRef));
      const snaps = await Promise.all(reads);
      const current = snaps[0];
      const hashSnap = snaps[1];
      const receiverSnap = receiverRef ? snaps[2] : null;
      if (!current.exists) return;
      const data = current.data() || {};
      const already = data.shippedDone === true || !!data.shippedAt;
      if (data.status !== "matched" || already || !data.shipToAddress) return;
      if (hashSnap.exists && !data.shippingProofUrl) return;
      if (!hashSnap.exists) {
        tx.create(hashRef, {
          poolId,
          uid: entry.uid,
          kind: "shipping",
          sha256: hash,
          storagePath: "inline-dummy",
          createdAt: FV.serverTimestamp()
        });
      }
      tx.update(entryRef, {
        shippingProofUrl: data.shippingProofUrl || proofUrl,
        shippingProofHash: data.shippingProofHash || hash,
        shippingProofSavedAt: data.shippingProofSavedAt || FV.serverTimestamp(),
        shippingProofStorage: data.shippingProofStorage || "firestore",
        shippedDone: true,
        shippedAt: FV.serverTimestamp(),
        trackingNumber
      });
      if (receiverRef && receiverSnap && receiverSnap.exists) {
        notifyUid = entry.sendToUid;
        tx.update(receiverRef, {
          incomingTrackingNumber: trackingNumber,
          incomingShippedAt: FV.serverTimestamp(),
          incomingShipperName: data.userName || "ダミー参加者"
        });
      }
      wrote = true;
    });
    if (!wrote) continue;
    if (notifyUid && !isAutoGoDummyUid(notifyUid)) {
      await notify(notifyUid, {
        id: "autogo_incoming_" + poolId + "_" + entry.uid,
        text: "Auto-GOの割当商品が発送されました。追跡番号: " + trackingNumber,
        type: "info",
        link: { k: "autogo", id: poolId },
        title: "📦 Auto-GO発送通知"
      }).catch((e) => console.warn("dummy ship notify", e));
    }
    results.push({ uid: entry.uid, trackingNumber });
  }

  await writeAutoGoAuditLog(poolId, {
    action: "dummy_shipment_sim",
    actorUid: request.auth.uid,
    shipped: results.length,
    skippedNoAddress
  }).catch(() => {});

  return {
    ok: true,
    shipped: results.length,
    skippedNoAddress,
    results
  };
});

/**
 * テスト用：発送後のダミー受取完了一括シミュレーション
 * 本番と同じ applyAutoGoReceiptRegistration 経路
 */
exports.adminSimAutoGoDummyReceipts = onCall({
  timeoutSeconds: 180
}, async (request) => {
  assertAdmin(request);
  const poolId = String((request.data || {}).poolId || "");
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");

  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
  if (!isAutoGoTestPool(poolSnap.data())) {
    throw new HttpsError("failed-precondition", "dummy receipt sim is allowed only on [TEST] pools");
  }

  const entriesSnap = await poolRef.collection("entries").get();
  const candidates = entriesSnap.docs
    .map((d) => ({ uid: d.id, ...(d.data() || {}) }))
    .filter((e) => {
      const dummy = e.isDummy === true || isAutoGoDummyUid(e.uid);
      return dummy && e.status === "matched" && e.receivedDone !== true;
    })
    .sort((a, b) => (Number(a.entrySeq) || 0) - (Number(b.entrySeq) || 0));

  // 発送完了が確認できる相手を優先。誰も発送済みでない場合は matched ダミー全員を対象（テスト進行用）
  const withIncoming = candidates.filter((e) => e.incomingShippedAt || e.incomingTrackingNumber);
  const targets = withIncoming.length ? withIncoming : candidates;

  const results = [];
  for (const entry of targets) {
    await applyAutoGoReceiptRegistration(poolId, entry.uid);
    results.push({ uid: entry.uid });
  }

  await writeAutoGoAuditLog(poolId, {
    action: "dummy_receipt_sim",
    actorUid: request.auth.uid,
    received: results.length,
    preferredIncoming: withIncoming.length > 0
  }).catch(() => {});

  return {
    ok: true,
    received: results.length,
    preferredIncoming: withIncoming.length > 0,
    results
  };
});

/**
 * テスト用：ダミー到着・開封（トレカ報告）→ 5人以上で開封期間カウントダウン開始
 * mode:
 *  - arrive_all: purchased → arrived
 *  - reveal_all: arrived → 開封報告
 *  - five_plus: 購入済みダミーを到着+開封し、5人以上でカウントダウン開始（本番ロジック）
 * shortCountdown: true なら TEST 用に締切を約3分に短縮（動作確認用）
 */
exports.adminSimAutoGoDummyRevealPhase = onCall({
  timeoutSeconds: 300,
  memory: "512MiB"
}, async (request) => {
  assertAdmin(request);
  const data = request.data || {};
  const poolId = String(data.poolId || "");
  const mode = String(data.mode || "five_plus");
  const shortCountdown = data.shortCountdown === true;
  if (!/^[\w-]{1,120}$/.test(poolId)) throw new HttpsError("invalid-argument", "invalid pool");
  if (!["arrive_all", "reveal_all", "five_plus"].includes(mode)) {
    throw new HttpsError("invalid-argument", "mode must be arrive_all, reveal_all, or five_plus");
  }

  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
  const pool = poolSnap.data() || {};
  // Production & [TEST] pools both allowed for admin dummy/simulation tools
  const members = poolMemberList(pool);
  if (!members.length) throw new HttpsError("failed-precondition", "pool has no members");

  const entriesSnap = await poolRef.collection("entries").get();
  const dummies = entriesSnap.docs
    .map((d) => ({ uid: d.id, ...(d.data() || {}) }))
    .filter((e) => e.isDummy === true || isAutoGoDummyUid(e.uid))
    .sort((a, b) => (Number(a.entrySeq) || 0) - (Number(b.entrySeq) || 0));

  const pickPulled = (entry, index) => {
    const wanted = entry.wantedMember;
    const others = members.filter((m) => m !== wanted);
    if (others.length) return others[index % others.length];
    return members[index % members.length];
  };

  let arrived = 0;
  let revealed = 0;
  const results = [];

  if (mode === "arrive_all" || mode === "five_plus") {
    const targets = dummies.filter((e) => e.status === "purchased");
    for (const entry of targets) {
      await applyAutoGoArrivalRegistration(poolId, entry.uid);
      arrived += 1;
      results.push({ uid: entry.uid, step: "arrived" });
      entry.status = "arrived";
      entry.albumReceivedAt = true;
    }
  }

  if (mode === "reveal_all" || mode === "five_plus") {
    // 最新を再読込
    const fresh = await poolRef.collection("entries").get();
    const arrivedDummies = fresh.docs
      .map((d) => ({ uid: d.id, ...(d.data() || {}) }))
      .filter((e) => (e.isDummy === true || isAutoGoDummyUid(e.uid)) && e.status === "arrived")
      .sort((a, b) => (Number(a.entrySeq) || 0) - (Number(b.entrySeq) || 0));

    let revealTargets = arrivedDummies;
    if (mode === "five_plus") {
      // すでに開封済みを含めて5人以上になるよう足りない分だけ開封
      const already = fresh.docs.filter((d) => {
        const e = d.data() || {};
        return (e.isDummy === true || isAutoGoDummyUid(d.id)) && !!(e.albumReceivedAt || e.revealedAt);
      }).length;
      const need = Math.max(0, 5 - already);
      // 到着済みをできるだけ開封（最低 need 人、余裕があれば全員）
      revealTargets = arrivedDummies;
      if (need === 0 && arrivedDummies.length === 0) {
        // nothing
      }
    }

    for (let i = 0; i < revealTargets.length; i += 1) {
      const entry = revealTargets[i];
      const pulled = pickPulled(entry, i);
      await applyAutoGoRevealRegistration(poolId, entry.uid, pulled);
      revealed += 1;
      results.push({ uid: entry.uid, step: "revealed", pulledMember: pulled });
    }
  }

  let countdown = { started: false };
  if (mode === "five_plus") {
    countdown = await tryStartAutoGoArrivalWindow(poolId, {
      shortTestMs: shortCountdown ? 3 * 60 * 1000 : 0
    });
    if (!countdown.started && !countdown.already && countdown.reason === "need_five") {
      throw new HttpsError(
        "failed-precondition",
        `到着報告済みが${countdown.arrivalCount || 0}件です。あと${countdown.need || 5}件必要です（購入→到着→開封の順でダミーを進めてください）`
      );
    }
  } else {
    countdown = await tryStartAutoGoArrivalWindow(poolId, {
      shortTestMs: shortCountdown ? 3 * 60 * 1000 : 0
    });
  }

  await writeAutoGoAuditLog(poolId, {
    action: "dummy_reveal_phase_sim",
    actorUid: request.auth.uid,
    mode,
    shortCountdown,
    arrived,
    revealed,
    countdownStarted: !!countdown.started,
    countdownAlready: !!countdown.already,
    revealDeadlineAtMs: countdown.revealDeadlineAtMs || null
  }).catch(() => {});

  return {
    ok: true,
    mode,
    arrived,
    revealed,
    shortCountdown,
    countdown,
    results
  };
});

exports.adminRunAutoGoMatch = onCall({
  timeoutSeconds: 300,
  memory: "512MiB"
}, async (request) => {
  assertAdmin(request);
  const poolId = String((request.data || {}).poolId || "");
  if (!/^[\w-]{1,120}$/.test(poolId)) {
    throw new HttpsError("invalid-argument", "invalid pool");
  }
  const poolRef = db.collection("auto_go_pools").doc(poolId);
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) throw new HttpsError("not-found", "pool not found");
  const pool = poolSnap.data() || {};
  // Production & [TEST] pools both allowed for admin dummy/simulation tools
  const revealDeadline = pool.matchingDeadlineAt || pool.revealDeadlineAt;
  const deadlinePassed = !!(revealDeadline && timestampMillis(revealDeadline) <= Date.now());
  const result = await closeAutoGoRevealWindow(poolId, poolRef, pool, {
    finalize: deadlinePassed,
    reshuffleUnshipped: true
  });
  await writeAutoGoAuditLog(poolId, {
    action: "admin_run_match",
    actorUid: request.auth.uid,
    matched: result.matched,
    unmatched: result.unmatched,
    finalized: result.finalized,
    deadlinePassed
  }).catch((error) => {
    console.error("admin_run_match audit failed", error);
  });
  return {
    ok: true,
    matched: result.matched,
    unmatched: result.unmatched,
    finalized: result.finalized,
    deadlinePassed
  };
});

exports.adminSendWarning = onCall(async (req) => {
  assertAdmin(req);
  const { uid, message } = req.data || {};
  if (!uid || !message || String(message).length > 300) throw new HttpsError("invalid-argument", "bad request");
  await notify(uid, { text: "【運営より警告】" + message, type: "admin", title: "運営からの警告" });
  return { ok: true };
});

exports.adminBroadcast = onCall({ timeoutSeconds: 300, memory: "512MiB" }, async (req) => {
  assertAdmin(req);
  const message = String((req.data || {}).message || "").trim();
  if (!message || message.length > 300) throw new HttpsError("invalid-argument", "bad message");

  // アプリ内通知（全ユーザー）
  const users = await db.collection("users").select().get();
  const bw = db.bulkWriter();
  users.docs.forEach((u) =>
    bw.set(u.ref.collection("notifications").doc(), {
      text: message, type: "admin", category: "notice", title: "運営からのお知らせ", link: null, read: false, createdAt: FV.serverTimestamp(), expireAt: expireAt()
    }));
  await bw.close();

  // Root-level and subcollection tokens use the same delivery path as individual notifications.
  const tokenRecords = await getAllFcmTokenRecords(users.docs);
  const pushResult = await sendPushToTokenRecords(tokenRecords, "運営からのお知らせ", message, { url: SITE });
  console.log("adminBroadcast push result:", JSON.stringify(pushResult));
  return { count: users.size };
});

// ===== 売却取引：購入から3日未発送で催促、7日未発送で強めの最終警告 =====
exports.remindUnshippedSales = onSchedule("every 1 hours", async () => {
  const now = Date.now();
  const H72 = 72 * 3600 * 1000;
  const H168 = 168 * 3600 * 1000;

  const snap = await db.collection("trades").where("isSell", "==", true).get();
  for (const docSnap of snap.docs) {
    const t = docSnap.data() || {};
    if (t.status === "done" || t.status === "completed" || t.status === "cancelled" || t.status === "canceled") continue;
    const ownerId = t.ownerId;
    if (!ownerId) continue;
    const shipped = t.shipped || {};
    if (shipped[ownerId]) continue; // すでに発送完了済み

    const createdMs = t.createdAt && typeof t.createdAt.toMillis === "function"
      ? t.createdAt.toMillis()
      : (typeof t.createdAt === "number" ? t.createdAt : 0);
    if (!createdMs) continue;

    const elapsed = now - createdMs;
    const itemLabel = t.giveTitle || t.title || "出品トレカ";

    if (elapsed >= H168 && !t.reminded7d) {
      await notify(ownerId, {
        title: "🚨【重要・最終警告】発送期限を大幅に超過しています",
        text: `「${itemLabel}」が購入されてから7日が経過しましたが、まだ発送完了になっていません。早急にアズカリの匿名配送で発送し「発送完了」を押してください。未対応が続く場合、運営介入・アカウント利用制限の対象となります。`,
        type: "trade"
      });
      await docSnap.ref.update({ reminded7d: true, reminded3d: true, updatedAt: FV.serverTimestamp() });
    } else if (elapsed >= H72 && !t.reminded3d) {
      await notify(ownerId, {
        title: "📦【発送のお願い】購入から3日が経過しました",
        text: `「${itemLabel}」が購入されてから3日が経過しました。アズカリでの入金確認後、匿名配送にて発送し取引画面から「発送完了」を押してください。`,
        type: "trade"
      });
      await docSnap.ref.update({ reminded3d: true, updatedAt: FV.serverTimestamp() });
    }
  }
});

function goBankPayload(bank) {
  const data = bank || {};
  return {
    bankName: String(data.bankName || ""),
    branchName: String(data.branchName || ""),
    accountType: String(data.accountType || ""),
    accountNumber: String(data.accountNumber || ""),
    accountHolder: String(data.accountHolder || ""),
    bankNote: String(data.bankNote || "")
  };
}

function goPayPayPayload(payment) {
  const data = payment || {};
  return {
    paypayDisplayName: String(data.paypayDisplayName || "").trim(),
    paypayQrUrl: String(data.paypayQrUrl || "").trim(),
    paypayReceiveUrl: String(data.paypayReceiveUrl || "").trim(),
    paypayNote: String(data.paypayNote || "※PayPayマネーのみ対応（マネーライト不可）。").trim()
  };
}

function isGoPayPayUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:"
      && (url.hostname === "paypay.ne.jp" || url.hostname.endsWith(".paypay.ne.jp"));
  } catch (_) {
    return false;
  }
}

const GO_ROUND_ACTIVE_STATUSES = new Set([
  "pending", "awaiting_payment", "reported", "confirmed", "paid", "preparing", "shipped", "refund_pending"
]);

function goCampaignRecruitmentStatus(campaign, nowMillis = Date.now()) {
  if (campaign?.deleted === true || campaign?.deletedAt) return "受付終了";
  const dateMillis = (value) => {
    if (typeof value?.toMillis === "function") return value.toMillis();
    if (value instanceof Date) return value.getTime();
    return null;
  };
  const startAt = dateMillis(campaign?.startAt);
  const endAt = dateMillis(campaign?.endAt);
  if (startAt !== null && nowMillis < startAt) return "受付前";
  if (endAt !== null && nowMillis >= endAt) return "受付終了";
  return campaign?.active === true ? "受付中" : "受付終了";
}

function goMemberKey(member) {
  const id = String(member?.id || "").trim();
  if (id) return id;
  const name = String(member?.name || member?.memberName || "").trim();
  const kind = String(member?.kind || member?.type || member?.category || member?.option || "").trim();
  return name ? encodeURIComponent(kind ? `${name}/${kind}` : name) : "";
}

function goCampaignIdIsValid(campaignId) {
  return typeof campaignId === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(campaignId);
}

function goCampaignIsOfficial(campaignId, campaign) {
  return campaignId === "official" || campaign?.type === "official";
}

function goOfferedMembers(campaign) {
  const selectedMemberIds = Array.isArray(campaign?.selectedMemberIds)
    ? new Set(campaign.selectedMemberIds.map(String))
    : null;
  return (Array.isArray(campaign?.members) ? campaign.members : [])
    .filter((member) => Number(member.unitPrice) > 0 && (member.name || member.memberName))
    .map((member) => ({
      id: goMemberKey(member),
      name: String(member.name || member.memberName),
      unitPrice: Math.floor(Number(member.unitPrice) || 0),
      kind: String(member.kind || member.type || member.category || member.option || "").trim()
    }))
    .filter((member) => member.id && member.unitPrice > 0
      && (!selectedMemberIds || selectedMemberIds.has(member.id)));
}

function goInventoryRef(campaignId) {
  return db.doc(`goCampaigns/${campaignId}/rounds/current`);
}

function goOrderQuantityByMember(order) {
  const quantities = {};
  (Array.isArray(order?.items) ? order.items : []).forEach((item) => {
    if (item?.inventoryExempt === true) return;
    const memberId = String(item?.memberId || "");
    const qty = Math.max(0, Math.floor(Number(item?.qty) || 0));
    if (memberId && qty > 0) quantities[memberId] = (quantities[memberId] || 0) + qty;
  });
  return quantities;
}

function goCountsFromOrders(orderDocs, memberIds) {
  const allowed = new Set(memberIds);
  const counts = Object.fromEntries(memberIds.map((id) => [id, 0]));
  orderDocs.forEach((orderDoc) => {
    const order = orderDoc.data() || {};
    if (!GO_ROUND_ACTIVE_STATUSES.has(order.status)) return;
    Object.entries(goOrderQuantityByMember(order)).forEach(([memberId, qty]) => {
      if (allowed.has(memberId)) counts[memberId] += qty;
    });
  });
  return counts;
}

async function readGoInventory(transaction, campaignId, memberIds) {
  const ref = goInventoryRef(campaignId);
  const snap = await transaction.get(ref);
  if (snap.exists) {
    const savedCounts = snap.data()?.counts || {};
    return {
      ref,
      counts: {
        ...Object.fromEntries(Object.entries(savedCounts).map(([id, count]) => [
          id,
          Math.max(0, Math.floor(Number(count) || 0))
        ])),
        ...Object.fromEntries(memberIds.filter((id) => !(id in savedCounts)).map((id) => [id, 0]))
      },
      revision: Math.max(0, Math.floor(Number(snap.data()?.revision) || 0))
    };
  }
  const orders = await transaction.get(db.collection("goOrders").where("campaignId", "==", campaignId));
  return {
    ref,
    counts: goCountsFromOrders(orders.docs, memberIds),
    revision: 0
  };
}

function writeGoInventory(transaction, inventory, counts, campaignId) {
  const safeCounts = {};
  Object.entries(counts || {}).forEach(([id, count]) => {
    const key = String(id || "");
    if (!key) return;
    const value = Math.floor(Number(count));
    safeCounts[key] = Number.isFinite(value) ? Math.max(0, value) : 0;
  });
  transaction.set(inventory.ref, {
    campaignId,
    counts: safeCounts,
    revision: Math.max(0, Math.floor(Number(inventory.revision) || 0)) + 1,
    updatedAt: FV.serverTimestamp()
  });
}

exports.getGoRoundStatus = onCall(async (request) => {
  const campaignId = String(request.data?.campaignId || "official");
  if (!goCampaignIdIsValid(campaignId)) throw new HttpsError("invalid-argument", "募集が見つかりません");
  return db.runTransaction(async (transaction) => {
    const campaignSnap = await transaction.get(db.doc(`goCampaigns/${campaignId}`));
    if (!campaignSnap.exists || !goCampaignIsOfficial(campaignId, campaignSnap.data())) {
      throw new HttpsError("not-found", "募集が見つかりません");
    }
    const campaign = campaignSnap.data() || {};
    if (campaign.deleted === true || campaign.deletedAt) {
      throw new HttpsError("failed-precondition", "この募集は削除されました");
    }
    const members = goOfferedMembers(campaign);
    if (!members.length) return { round: 1, counts: {}, remainingMembers: 0 };
    const inventory = await readGoInventory(transaction, campaignId, members.map((member) => member.id));
    if (inventory.revision === 0) writeGoInventory(transaction, inventory, inventory.counts, campaignId);
    return goCurrentRound(
      inventory.counts,
      members,
      campaign.initialSlotsPerMember ?? DEFAULT_INITIAL_SLOTS_PER_MEMBER
    );
  });
});

exports.getGoBundleOptions = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ログインが必要です");
  const campaignId = String(request.data?.campaignId || "");
  if (!goCampaignIdIsValid(campaignId)) throw new HttpsError("invalid-argument", "募集が見つかりません");
  const campaignSnap = await db.doc(`goCampaigns/${campaignId}`).get();
  const campaign = campaignSnap.exists ? campaignSnap.data() || {} : null;
  if (!campaign || !goCampaignIsOfficial(campaignId, campaign) || campaign.deleted === true || campaign.deletedAt) {
    throw new HttpsError("not-found", "募集が見つかりません");
  }
  const ordersSnap = await db.collection("goOrders")
    .where("campaignId", "==", campaignId)
    .where("uid", "==", uid)
    .get();
  const paymentMethod = request.data?.paymentMethod == null
    ? ""
    : String(request.data.paymentMethod);
  return {
    options: buildGoBundleCandidates(ordersSnap.docs.map((snapshot) => ({
      ...snapshot.data(),
      id: snapshot.id
    })), paymentMethod)
  };
});

exports.createOfficialGoOrder = onCall(async (request) => {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "ログインが必要です");
  const campaignId = String(request.data?.campaignId || "");
  const paymentMethod = request.data?.paymentMethod == null
    ? "bank_transfer"
    : String(request.data.paymentMethod);
  if (!goCampaignIdIsValid(campaignId) || request.data?.agreed !== true) {
    throw new HttpsError("invalid-argument", "応募内容を確認してください");
  }
  if (!["bank_transfer", "paypay"].includes(paymentMethod)) {
    throw new HttpsError("invalid-argument", "支払い方法を選択してください");
  }
  const shipping = request.data?.shipping || {};
  const contact = request.data?.contact || {};
  const rawXHandle = typeof request.data?.xHandle === "string" ? request.data.xHandle.trim() : "";
  const xHandle = rawXHandle.replace(/^@/, "");
  const paypayLink = typeof request.data?.paypayLink === "string" ? request.data.paypayLink.trim() : "";
  const paypaySenderName = typeof request.data?.paypaySenderName === "string" ? request.data.paypaySenderName.trim() : "";
  const requiredShipping = ["name", "kana", "zip", "address1", "phone"];
  if (paymentMethod === "paypay" && ((request.data?.paypayLink != null && typeof request.data.paypayLink !== "string")
    || (request.data?.paypaySenderName != null && typeof request.data.paypaySenderName !== "string")
    || paypayLink.length > 1000
    || (paypayLink && !isGoPayPayUrl(paypayLink))
    || paypaySenderName.length > 80)) {
    throw new HttpsError("invalid-argument", "PayPay送金情報を確認してください");
  }
  if ((request.data?.xHandle != null && typeof request.data.xHandle !== "string")
    || (rawXHandle && !/^[A-Za-z0-9_]{1,15}$/.test(xHandle))
    || requiredShipping.some((key) => typeof shipping[key] !== "string" || !shipping[key].trim())
    || shipping.name.trim().length > 100
    || shipping.kana.trim().length > 100
    || !/^[0-9]{3}-?[0-9]{4}$/.test(shipping.zip.trim())
    || shipping.zip.trim().length > 12
    || !/^[ァ-ヶー\s　]+$/.test(shipping.kana.trim())
    || shipping.address1.trim().length > 200
    || typeof shipping.address2 !== "string"
    || shipping.address2.trim().length > 200
    || shipping.phone.trim().length > 30
    || typeof shipping.transferName !== "string"
    || (paymentMethod === "bank_transfer" && !/^[ァ-ヶー\s　]+$/.test(shipping.transferName.trim()))
    || shipping.transferName.trim().length > 40
    || typeof contact.contact !== "string"
    || !contact.contact.trim()
    || contact.contact.trim().length > 80
    || typeof contact.buyerEmail !== "string"
    || contact.buyerEmail.trim().length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.buyerEmail.trim())) {
    throw new HttpsError("invalid-argument", "入力内容を確認してください");
  }
  const campaignRef = db.doc(`goCampaigns/${campaignId}`);
  const bankRef = db.doc(`goCampaigns/${campaignId}/private/bank`);
  const paymentSettingsRef = db.doc("settings/payment");
  const orderRef = db.collection("goOrders").doc();
  const orderCode = "GO-" + Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[randomInt(32)]).join("");
  const bundleParentOrderId = request.data?.bundleParentOrderId == null
    ? ""
    : String(request.data.bundleParentOrderId);
  if (bundleParentOrderId.length > 128 || bundleParentOrderId.includes("/")) {
    throw new HttpsError("invalid-argument", "同梱先の注文を確認してください");
  }
  const result = await db.runTransaction(async (transaction) => {
    const campaignSnap = await transaction.get(campaignRef);
    if (!campaignSnap.exists) throw new HttpsError("failed-precondition", "募集内容を読み込めません");
    const campaign = campaignSnap.data() || {};
    if (!goCampaignIsOfficial(campaignId, campaign) || campaign.deleted === true || campaign.deletedAt) {
      throw new HttpsError("failed-precondition", "この募集には応募できません");
    }
    const recruitmentStatus = goCampaignRecruitmentStatus(campaign);
    if (recruitmentStatus !== "受付中") {
      throw new HttpsError(
        "failed-precondition",
        recruitmentStatus === "受付前" ? "募集開始前のため申込できません" : "現在は申込受付を終了しています"
      );
    }
    const bankSnap = await transaction.get(bankRef);
    const paymentSettingsSnap = await transaction.get(paymentSettingsRef);
    const paymentSettings = paymentSettingsSnap.exists ? paymentSettingsSnap.data() || {} : null;
    if ((paymentSettings && paymentMethod === "bank_transfer" && paymentSettings.bankTransferEnabled === false)
      || (paymentMethod === "paypay" && paymentSettings?.paypayEnabled !== true)) {
      throw new HttpsError("failed-precondition", "選択した支払い方法は現在利用できません");
    }
    const legacyBankAccount = goBankPayload(bankSnap.exists ? bankSnap.data() : null);
    const bankAccount = paymentSettings ? goBankPayload({
      bankName: paymentSettings.bankName,
      branchName: paymentSettings.bankBranch,
      accountType: paymentSettings.bankAccountType,
      accountNumber: paymentSettings.bankAccountNumber,
      accountHolder: paymentSettings.bankAccountHolder,
      bankNote: paymentSettings.bankNote
    }) : legacyBankAccount;
    const paypayInfo = goPayPayPayload(paymentSettings || (bankSnap.exists ? bankSnap.data() : null));
    if (paymentMethod === "bank_transfer" && !bankAccount.accountNumber) {
      throw new HttpsError("failed-precondition", "銀行振込の口座情報が未設定です");
    }
    if (paymentMethod === "paypay" && !paypayInfo.paypayDisplayName && !paypayInfo.paypayQrUrl && !paypayInfo.paypayReceiveUrl) {
      throw new HttpsError("failed-precondition", "PayPayの受取情報が未設定です");
    }
    const buyerOrdersQuery = db.collection("goOrders")
      .where("campaignId", "==", campaignId)
      .where("uid", "==", request.auth.uid);
    const buyerOrdersSnap = await transaction.get(buyerOrdersQuery);
    const buyerOrders = buyerOrdersSnap.docs.map((snapshot) => ({
      ...snapshot.data(),
      id: snapshot.id
    }));
    const bundleOptions = buildGoBundleCandidates(buyerOrders, paymentMethod);
    const bundleOption = bundleParentOrderId
      ? bundleOptions.find((option) => option.parentOrderId === bundleParentOrderId)
      : null;
    if (bundleParentOrderId && !bundleOption) {
      throw new HttpsError("failed-precondition", "同梱できる未発送注文が更新されました。配送方法を選び直してください。");
    }
    const members = goOfferedMembers(campaign);
    const membersById = new Map(members.map((member) => [member.id, member]));
    const requestedItems = request.data?.items;
    if (!Array.isArray(requestedItems) || !requestedItems.length || requestedItems.length > 20) {
      throw new HttpsError("invalid-argument", "カート内容を確認してください");
    }
    const memberIds = new Set();
    const items = requestedItems.map((item) => {
      const memberId = String(item?.memberId || "");
      const member = membersById.get(memberId);
      const qty = Math.floor(Number(item?.qty) || 0);
      if (!member || qty !== 1 || memberIds.has(memberId)) {
        throw new HttpsError("invalid-argument", "各メンバーは1枚ずつお申し込みください");
      }
      memberIds.add(memberId);
      return {
        memberId,
        memberName: member.kind ? `${member.name} / ${member.kind}` : member.name,
        qty: 1,
        unitPrice: member.unitPrice
      };
    });
    const inventory = await readGoInventory(transaction, campaignId, members.map((member) => member.id));
    const status = goCurrentRound(
      inventory.counts,
      members,
      campaign.initialSlotsPerMember ?? DEFAULT_INITIAL_SLOTS_PER_MEMBER
    );
    const bundleIssues = goRoundBundleViolations(campaign, members, inventory.counts, items);
    if (bundleIssues.length) {
      const issue = bundleIssues[0];
      throw new HttpsError(
        "failed-precondition",
        `${issue.targetName}は3枠目以降のため、${issue.partnerNames.join(" または ")}との同時購入が必要です。`
      );
    }
    const exemptMemberIds = goRoundBundleExemptMemberIds(campaign, members, inventory.counts, items);
    items.forEach((item) => {
      if (exemptMemberIds.has(item.memberId)) item.inventoryExempt = true;
    });
    for (const item of items) {
      if (item.inventoryExempt === true) continue;
      if (inventory.counts[item.memberId] >= status.round) {
        throw new HttpsError("failed-precondition", "このメンバーの枠は現在満員です。全メンバー分が埋まると次の枠が開放されます。");
      }
    }
    const itemCount = items.reduce((sum, item) => sum + item.qty, 0);
    const bundleTotalQuantity = bundleOption ? bundleOption.totalQuantity + itemCount : itemCount;
    const shippingFee = bundleOption
      ? calculateBundleShippingFee(bundleOption.totalQuantity, itemCount, bundleOption.shippingFeePaid)
      : calculateShippingFee(itemCount);
    const goodsTotal = items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
    if (shippingFee > 100000 || goodsTotal + shippingFee > 2000000) {
      throw new HttpsError("failed-precondition", "募集金額の上限を超えています");
    }
    const paymentHours = Math.min(168, Math.max(1, Number(campaign.paymentDeadlineHours) || 24));
    const paymentDeadline = admin.firestore.Timestamp.fromMillis(Date.now() + paymentHours * 60 * 60 * 1000);
    const now = FV.serverTimestamp();
    const order = {
      orderCode,
      uid: request.auth.uid,
      campaignId,
      productTitle: String(campaign.title || "").trim().slice(0, 300),
      productImageUrls: (Array.isArray(campaign.imageUrls) ? campaign.imageUrls : [])
        .map((url) => typeof url === "string" && /^https:\/\//i.test(url) && url.length <= 2048 ? url : "")
        .filter(Boolean)
        .slice(0, 10),
      items,
      totalQuantity: itemCount,
      totalAmount: goodsTotal + shippingFee,
      shippingFee,
      shippingFeePaid: 0,
      shippingFeeCharged: shippingFee,
      isBundled: !!bundleOption,
      bundledWithOrderId: bundleOption?.parentOrderId || null,
      bundleParentOrderId: bundleOption?.parentOrderId || null,
      bundleParentOrderCode: bundleOption?.parentOrderCode || null,
      bundleTotalQuantity,
      ...(bundleOption ? {
        bundleGroupId: bundleOption.groupId,
        shipmentGroupId: bundleOption.groupId
      } : {}),
      paymentMethod,
      transferName: shipping.transferName.trim(),
      contact: contact.contact.trim(),
      xHandle,
      buyerEmail: contact.buyerEmail.trim(),
      agreedTerms: true,
      agreedCancellationPolicy: true,
      agreedAt: now,
      status: "awaiting_payment",
      paymentDeadline,
      createdAt: now,
      updatedAt: now
    };
    order.productImageUrl = order.productImageUrls[0]
      || (typeof campaign.coverImageUrl === "string" && /^https:\/\//i.test(campaign.coverImageUrl) && campaign.coverImageUrl.length <= 2048
        ? campaign.coverImageUrl
        : "");
    if (paymentMethod === "paypay") {
      if (paypayLink) order.paypayLink = paypayLink;
      if (paypaySenderName) order.paypaySenderName = paypaySenderName;
      if (paypayLink || paypaySenderName) order.paymentReportedAt = now;
    }
    const nextCounts = { ...inventory.counts };
    items.forEach((item) => {
      if (item.inventoryExempt === true) return;
      nextCounts[item.memberId] += 1;
    });
    transaction.create(orderRef, order);
    transaction.create(orderRef.collection("private").doc("shipping"), {
      name: shipping.name.trim(),
      kana: shipping.kana.trim(),
      zip: shipping.zip.trim(),
      address1: shipping.address1.trim(),
      address2: shipping.address2.trim(),
      phone: shipping.phone.trim(),
      updatedAt: now
    });
    if (paymentMethod === "bank_transfer") {
      transaction.create(orderRef.collection("private").doc("bank"), {
        ...bankAccount,
        sourceCampaignId: campaignId,
        copiedAt: now
      });
    }
    if (paymentMethod === "paypay") {
      transaction.create(orderRef.collection("private").doc("paypay"), {
        ...paypayInfo,
        sourceCampaignId: campaignId,
        copiedAt: now
      });
    }
    if (bundleOption) {
      const parentOrder = buyerOrders.find((order) => order.id === bundleOption.parentOrderId);
      const groupOrders = buyerOrders.filter((order) => bundleOption.orderIds.includes(order.id));
      if (!parentOrder || groupOrders.length !== bundleOption.orderIds.length || groupOrders.length > 200) {
        throw new HttpsError("failed-precondition", "同梱できる注文を確認できませんでした。配送方法を選び直してください。");
      }
      const existingBundle = groupOrders.every((order) => !!order.bundleGroupId || !!order.shipmentGroupId);
      const cumulativePaid = existingBundle
        ? groupOrders.reduce((total, order) => {
          const paid = order.shippingFeePaid == null
            ? Math.max(0, Math.floor(Number(order.shippingFee) || 0))
            : Math.max(0, Math.floor(Number(order.shippingFeePaid) || 0));
          return total + paid;
        }, 0)
        : calculateShippingFee(bundleOption.totalQuantity);
      groupOrders.forEach((order) => {
        const orderRef = db.doc(`goOrders/${order.id}`);
        const isParent = order.id === bundleOption.parentOrderId;
        const shippingFeePaid = existingBundle
          ? (order.shippingFeePaid == null
            ? Math.max(0, Math.floor(Number(order.shippingFee) || 0))
            : Math.max(0, Math.floor(Number(order.shippingFeePaid) || 0)))
          : (isParent ? cumulativePaid : 0);
        transaction.update(orderRef, {
          bundleGroupId: bundleOption.groupId,
          bundleParentOrderId: bundleOption.parentOrderId,
          shipmentGroupId: bundleOption.groupId,
          isBundled: !isParent,
          bundledWithOrderId: isParent ? null : bundleOption.parentOrderId,
          totalQuantity: orderQuantity(order),
          shippingFeePaid
        });
      });
    }
    writeGoInventory(transaction, inventory, nextCounts, campaignId);
    return {
      id: orderRef.id,
      orderCode,
      deadlineAtMs: paymentDeadline.toMillis(),
      totalAmount: order.totalAmount,
      shippingFee,
      isBundled: !!bundleOption,
      bundleParentOrderId: bundleOption?.parentOrderId || null,
      bundleParentOrderCode: bundleOption?.parentOrderCode || null,
      bundleTotalQuantity,
      bankAccount: paymentMethod === "bank_transfer" ? bankAccount : null,
      paypayInfo: paymentMethod === "paypay" ? paypayInfo : null
    };
  });
  return result;
});

exports.requestOfficialGoOrderBundle = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ログインが必要です");
  const orderIds = request.data?.orderIds;
  if (!Array.isArray(orderIds) || orderIds.length < 2 || orderIds.length > 20
    || orderIds.some((id) => typeof id !== "string" || !id.trim() || id.length > 128 || id.includes("/"))
    || new Set(orderIds).size !== orderIds.length) {
    throw new HttpsError("invalid-argument", "同梱申請する注文を2～20件選択してください");
  }

  const orderRefs = orderIds.map((id) => db.doc(`goOrders/${id}`));
  const suspensionRef = db.doc(`suspensions/${uid}`);
  const bundleRequest = {
    groupKey: `req_${Date.now()}_${randomUUID()}`,
    orderIds,
    status: "pending",
    requestedAt: FV.serverTimestamp(),
    requestedBy: uid
  };
  await db.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(suspensionRef, ...orderRefs);
    if (snapshots[0].exists) {
      throw new HttpsError("permission-denied", "このアカウントでは同梱申請できません");
    }
    const orders = snapshots.slice(1);
    let itemCount = 0;
    let currentShipping = 0;
    let paymentMethod = null;
    const blockedStatuses = new Set(["cancelled", "expired", "refunded", "refund_pending", "shipped", "completed"]);
    const blockedByExport = (order) => !!(
      order.csvExportedAt || order.csvExportBatchId || order.shippingLabelCreatedAt
      || order.shippingLabelMemo || order.clickpostExported === true
    );
    for (const snapshot of orders) {
      if (!snapshot.exists || snapshot.data()?.uid !== uid) {
        throw new HttpsError("permission-denied", "選択した注文を確認できません");
      }
      const order = snapshot.data();
      const orderPaymentMethod = order.paymentMethod === "paypay" ? "paypay" : "bank_transfer";
      if (paymentMethod && paymentMethod !== orderPaymentMethod) {
        throw new HttpsError("failed-precondition", "支払い方法が異なる注文は同梱申請できません");
      }
      paymentMethod = orderPaymentMethod;
      itemCount += (Array.isArray(order.items) ? order.items : []).reduce(
        (sum, item) => sum + Math.max(0, Math.floor(Number(item?.qty ?? item?.quantity) || 0)),
        0
      );
      currentShipping += Math.max(0, Math.floor(Number(order.shippingFee) || 0));
      if (blockedStatuses.has(order.status) || order.trackingNumber || blockedByExport(order)) {
        throw new HttpsError("failed-precondition", "未発送かつクリックポスト未書き出しの注文だけ同梱申請できます");
      }
      if (["pending", "approved"].includes(order.bundleRequest?.status)) {
        throw new HttpsError("failed-precondition", "申請中または承認済みの注文が含まれています");
      }
    }
    const shippingFee = calculateShippingFee(itemCount);
    bundleRequest.itemCount = itemCount;
    bundleRequest.shippingFee = shippingFee;
    bundleRequest.previousShippingFee = currentShipping;
    bundleRequest.shippingDifference = shippingFee - currentShipping;
    orderRefs.forEach((ref) => transaction.update(ref, { bundleRequest }));
  });
  return { groupKey: bundleRequest.groupKey, orderIds };
});

exports.updateOfficialGoOrderStatus = onCall(async (request) => {
  const orderId = String(request.data?.orderId || "").trim();
  const nextStatus = String(request.data?.status || "");
  try {
    assertAdmin(request);
    const allowedStatuses = new Set([
      "pending", "awaiting_payment", "reported", "confirmed", "paid", "preparing", "shipped",
      "cancelled", "expired", "refund_pending", "refunded"
    ]);
    if (!orderId || orderId.length > 128 || orderId.includes("/") || !allowedStatuses.has(nextStatus)) {
      throw new HttpsError("invalid-argument", "注文またはステータスが不正です");
    }
    const orderRef = db.doc(`goOrders/${orderId}`);
    const refundBankRef = orderRef.collection("private").doc("refundBank");
    await db.runTransaction(async (transaction) => {
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists) throw new HttpsError("not-found", "注文が見つかりません");
      const order = orderSnap.data() || {};
      const campaignId = String(order.campaignId || "");
      if (!goCampaignIdIsValid(campaignId)) throw new HttpsError("failed-precondition", "公式共同購入の注文ではありません");
      const campaignSnap = await transaction.get(db.doc(`goCampaigns/${campaignId}`));
      if (!campaignSnap.exists || !goCampaignIsOfficial(campaignId, campaignSnap.data())) {
        throw new HttpsError("failed-precondition", "公式共同購入の注文ではありません");
      }
      const members = goOfferedMembers(campaignSnap.data());
      const inventory = await readGoInventory(transaction, campaignId, members.map((member) => member.id));
      let refundBankSnap = null;
      if (nextStatus === "refunded") refundBankSnap = await transaction.get(refundBankRef);
      if (order.status === "refunded" && nextStatus !== "refunded") {
        throw new HttpsError("failed-precondition", "返金完了後はステータスを変更できません");
      }
      if (order.status === "refund_pending" && !["refund_pending", "refunded"].includes(nextStatus)) {
        throw new HttpsError("failed-precondition", "返金待ち注文のステータスは変更できません");
      }
      if (nextStatus === "cancelled" && ["reported", "confirmed", "paid", "preparing", "shipped"].includes(order.status)) {
        throw new HttpsError("failed-precondition", "入金済み注文はキャンセルできません");
      }
      if (nextStatus === "refund_pending"
        && !["reported", "confirmed", "paid", "preparing", "shipped", "refund_pending"].includes(order.status)) {
        throw new HttpsError("failed-precondition", "返金対象の注文状態ではありません");
      }
      if (nextStatus === "refunded") {
        const refundError = goRefundCompletionError(order, refundBankSnap?.exists === true);
        if (refundError) throw new HttpsError("failed-precondition", refundError);
      }
      const oldActive = GO_ROUND_ACTIVE_STATUSES.has(order.status);
      const newActive = GO_ROUND_ACTIVE_STATUSES.has(nextStatus);
      const nextCounts = { ...inventory.counts };
      if (oldActive !== newActive) {
        Object.entries(goOrderQuantityByMember(order)).forEach(([memberId, qty]) => {
          if (!(memberId in nextCounts)) return;
          nextCounts[memberId] = Math.max(0, nextCounts[memberId] + (newActive ? qty : -qty));
        });
      }
      const patch = { status: nextStatus, updatedAt: FV.serverTimestamp() };
      if (["confirmed", "paid"].includes(nextStatus) && !["confirmed", "paid"].includes(order.status)) {
        patch.confirmedAt = FV.serverTimestamp();
      }
      if (["confirmed", "paid", "preparing"].includes(nextStatus)
        && (order.shippingFeePaid == null || Number(order.shippingFeePaid) === 0)
        && Number.isFinite(Number(order.shippingFeeCharged ?? order.shippingFee))) {
        patch.shippingFeePaid = Math.max(0, Math.floor(Number(order.shippingFeeCharged ?? order.shippingFee)));
      }
      if (nextStatus === "refund_pending") {
        const reason = String(request.data?.reason || "").trim().slice(0, 400);
        patch.refund = {
          amount: Math.floor(Number(order.totalAmount) || 0),
          ...(reason ? { reason } : {})
        };
      } else if (nextStatus === "refunded") {
        const refund = order.refund && typeof order.refund === "object" ? order.refund : {};
        const reason = String(refund.reason || "").trim().slice(0, 400);
        const isPayPay = goOrderPaymentMethod(order) === "paypay";
        patch.refund = {
          amount: Math.floor(Number(refund.amount) || Number(order.totalAmount) || 0),
          ...(reason ? { reason } : {}),
          completedAt: FV.serverTimestamp(),
          ...(!isPayPay || refundBankSnap?.exists ? { bankDeletedAt: FV.serverTimestamp() } : {})
        };
        transaction.delete(refundBankRef);
      }
      transaction.update(orderRef, patch);
      writeGoInventory(transaction, inventory, nextCounts, campaignId);
    });
    return { success: true };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logger.error("updateOfficialGoOrderStatus failed", {
      orderId,
      status: nextStatus,
      error: {
        message: error?.message || String(error),
        code: error?.code || null,
        stack: error?.stack || null
      }
    });
    throw new HttpsError("internal", "注文状態を更新できませんでした。時間をおいて再度お試しください。");
  }
});

async function loadExpiredOfficialGoOrders(now) {
  const nowMs = now.toMillis();
  const expired = [];
  const seen = new Set();
  const bounds = [now, nowMs];
  for (const bound of bounds) {
    let cursor = null;
    while (expired.length < EXPIRED_ORDER_LIMIT) {
      let query = db.collection("goOrders")
        .where("status", "==", "awaiting_payment")
        .where("paymentDeadline", "<=", bound)
        .orderBy("paymentDeadline")
        .limit(EXPIRED_ORDER_LIMIT);
      if (cursor) query = query.startAfter(cursor);
      const snap = await query.get();
      if (snap.empty) break;
      for (const orderDoc of snap.docs) {
        if (seen.has(orderDoc.id)) continue;
        seen.add(orderDoc.id);
        const order = orderDoc.data() || {};
        if (!goCampaignIdIsValid(order.campaignId)) continue;
        if (!isExpiredPaymentDeadline(order.paymentDeadline, nowMs)) continue;
        expired.push(orderDoc);
        if (expired.length >= EXPIRED_ORDER_LIMIT) break;
      }
      cursor = snap.docs[snap.docs.length - 1];
      if (snap.size < EXPIRED_ORDER_LIMIT) break;
    }
    if (expired.length >= EXPIRED_ORDER_LIMIT) break;
  }
  return expired;
}

exports.expireOfficialGoOrders = onSchedule("every 5 minutes", async () => {
  const now = admin.firestore.Timestamp.now();
  const expiredOrders = await loadExpiredOfficialGoOrders(now);
  for (const orderDoc of expiredOrders) {
    await db.runTransaction(async (transaction) => {
      const orderSnap = await transaction.get(orderDoc.ref);
      if (!orderSnap.exists) return;
      const order = orderSnap.data() || {};
      const campaignId = String(order.campaignId || "");
      const deadlineMs = paymentDeadlineMillis(order.paymentDeadline);
      if (!goCampaignIdIsValid(campaignId)
        || order.status !== "awaiting_payment"
        || !deadlineMs
        || deadlineMs > now.toMillis()) return;
      const campaignSnap = await transaction.get(db.doc(`goCampaigns/${campaignId}`));
      if (!campaignSnap.exists || !goCampaignIsOfficial(campaignId, campaignSnap.data())) return;
      const members = goOfferedMembers(campaignSnap.data());
      const inventory = await readGoInventory(transaction, campaignId, members.map((member) => member.id));
      const nextCounts = { ...inventory.counts };
      Object.entries(goOrderQuantityByMember(order)).forEach(([memberId, qty]) => {
        if (memberId in nextCounts) nextCounts[memberId] = Math.max(0, nextCounts[memberId] - qty);
      });
      transaction.update(orderDoc.ref, { status: "expired", updatedAt: FV.serverTimestamp() });
      writeGoInventory(transaction, inventory, nextCounts, campaignId);
    });
  }
});

/** 管理者専用マスタから、注文本人だけが読める private/bank へコピーする */
async function copyGoBankAccountToOrder(orderId, campaignId) {
  const id = String(orderId || "").trim();
  if (!id || id.indexOf("/") !== -1) return null;
  const campaign = String(campaignId || "official").trim() || "official";
  const bankSnap = await db.doc("goCampaigns/" + campaign + "/private/bank").get();
  const payload = goBankPayload(bankSnap.exists ? bankSnap.data() : {});
  if (!payload.accountNumber) {
    console.warn("go bank copy skipped: master account missing", { orderId: id, campaign });
    return payload;
  }
  await db.doc("goOrders/" + id + "/private/bank").set({
    ...payload,
    sourceCampaignId: campaign,
    copiedAt: FV.serverTimestamp()
  }, { merge: true });
  return payload;
}

const GO_ADMIN_NOTIFICATION_LABELS = {
  awaiting_payment: "入金待ち",
  reported: "支払い報告済",
  confirmed: "入金確認済",
  paid: "入金確認済",
  shipped: "発送済",
  cancelled: "キャンセル",
  expired: "期限切れ"
};

function goOrderItemsText(order) {
  return (Array.isArray(order.items) ? order.items : [])
    .map((item) => `${String(item.memberName || "メンバー")} × ${Math.max(0, Number(item.qty) || 0)}`)
    .join("、");
}

function goOrderUrl(orderId, filter = "") {
  const query = new URLSearchParams({ tab: "orders", orderId });
  if (filter) query.set("filter", filter);
  return `${SITE}go-admin.html?${query.toString()}`;
}

function goBuyerOrderUrl(orderId) {
  return `${SITE}?goOrder=${encodeURIComponent(orderId)}`;
}

function goNotificationEventId(prefix, event, orderId) {
  const eventKey = createHash("sha256")
    .update(`${event.id}|${orderId}`)
    .digest("hex")
    .slice(0, 40);
  return `${prefix}-${eventKey}`;
}

async function notifyGoAdmins(orderId, order, event, eventType) {
  const label = GO_ADMIN_NOTIFICATION_LABELS[order.status];
  if (!label) return;
  const [shippingSnap, userSnap, campaignSnap] = await Promise.all([
    db.doc(`goOrders/${orderId}/private/shipping`).get(),
    order.uid ? db.doc(`users/${order.uid}`).get() : Promise.resolve(null),
    order.campaignId ? db.doc(`goCampaigns/${order.campaignId}`).get() : Promise.resolve(null)
  ]);
  const shipping = shippingSnap.exists ? shippingSnap.data() || {} : {};
  const user = userSnap?.exists ? userSnap.data() || {} : {};
  const campaign = campaignSnap?.exists ? campaignSnap.data() || {} : {};
  const buyerName = String(shipping.name || user.displayName || user.profile?.displayName || user.nickname || "購入者").trim();
  const orderCode = String(order.orderCode || orderId);
  const itemText = goOrderItemsText(order) || "内容なし";
  const amount = `¥${(Number(order.totalAmount) || 0).toLocaleString("ja-JP")}`;
  const reportDate = String(order.transferDate || "未入力");
  const isPayPay = order.paymentMethod === "paypay";
  const isNewOrder = eventType === "created";
  const isReported = eventType === "reported";
  const title = isNewOrder ? "共同購入の新規応募"
    : isReported ? "共同購入の支払い報告"
      : "共同購入の更新";
  const text = isNewOrder
    ? `${campaign.title || "公式共同購入"} / ${buyerName} / ${itemText} / ${amount}`
    : isReported
      ? isPayPay
        ? `注文 ${orderCode} / PayPay表示名 ${order.paypaySenderName || "未入力"} / 取引番号 ${order.paypayTransactionId || "未入力"} / ${amount}`
        : `注文 ${orderCode} / 振込名義 ${order.transferName || "未入力"} / ${amount} / 振込日 ${reportDate}`
      : `注文 ${orderCode} が「${label}」になりました。`;
  const filter = isReported ? "review" : "";
  const notificationId = goNotificationEventId("go-admin", event, orderId);
  await Promise.all(ADMIN_UIDS.map((uid) => notify(uid, {
    id: notificationId,
    text: text.slice(0, 200),
    type: "info",
    title,
    link: { k: "admin", id: orderId, url: goOrderUrl(orderId, filter) },
    once: true
  })));
}

exports.notifyGoAdminsOnOrderCreated = onDocumentCreated("goOrders/{orderId}", async (event) => {
  const order = event.data?.data() || {};
  if (!goCampaignIdIsValid(order.campaignId) || order.status !== "awaiting_payment") return;
  await notifyGoAdmins(event.params.orderId, order, event, "created");
});

exports.notifyGoAdminsOnOrderUpdated = onDocumentUpdated("goOrders/{orderId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (!goCampaignIdIsValid(after.campaignId) || !GO_ADMIN_NOTIFICATION_LABELS[after.status]) return;
  const shippedDetailsChanged = after.status === "shipped"
    && /^\d{12}$/.test(String(after.trackingNumber || ""))
    && (before.status !== "shipped" || before.trackingNumber !== after.trackingNumber);
  const statusLabelChanged = GO_ADMIN_NOTIFICATION_LABELS[before.status] !== GO_ADMIN_NOTIFICATION_LABELS[after.status];
  if (after.status === "shipped" ? !shippedDetailsChanged : !statusLabelChanged) return;
  await notifyGoAdmins(event.params.orderId, after, event, after.status === "reported" ? "reported" : "updated");
});

exports.notifyGoBuyerOnOrderCreated = onDocumentCreated("goOrders/{orderId}", async (event) => {
  const order = event.data?.data() || {};
  if (!goCampaignIdIsValid(order.campaignId) || order.status !== "awaiting_payment" || !order.uid) return;
  const deadline = order.paymentDeadline?.toDate?.();
  const deadlineText = deadline
    ? new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }).format(deadline)
    : "注文詳細をご確認ください";
  const orderCode = String(order.orderCode || event.params.orderId);
  const bundleText = order.isBundled
    ? `同梱先 #${order.bundleParentOrderCode || order.bundleParentOrderId}・合算${Number(order.bundleTotalQuantity) || Number(order.totalQuantity) || 0}枚・差額送料 ¥${(Number(order.shippingFee) || 0).toLocaleString("ja-JP")} / `
    : "";
  const text = `注文 ${orderCode}: ${bundleText}${goOrderItemsText(order) || "購入内容"} / 合計 ¥${(Number(order.totalAmount) || 0).toLocaleString("ja-JP")} / 支払期限 ${deadlineText}`;
  await notify(order.uid, {
    id: goNotificationEventId("go-buyer-awaiting", event, event.params.orderId),
    title: "共同購入の応募を受け付けました",
    text: text.slice(0, 200),
    type: "success",
    link: { k: "go", id: event.params.orderId, url: goBuyerOrderUrl(event.params.orderId) },
    once: true,
    push: false
  });
});

exports.notifyGoBuyerOnOrderUpdated = onDocumentUpdated("goOrders/{orderId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  const orderId = event.params.orderId;
  if (!goCampaignIdIsValid(after.campaignId) || !after.uid || before.status === after.status) return;
  const orderCode = String(after.orderCode || orderId);
  const link = { k: "go", id: orderId, url: goBuyerOrderUrl(orderId) };
  if (["confirmed", "paid"].includes(after.status) && !["confirmed", "paid"].includes(before.status)) {
    await notify(after.uid, {
      id: goNotificationEventId("go-buyer-paid", event, orderId),
      title: "共同購入の入金を確認しました",
      text: `注文 ${orderCode} の入金確認が完了しました。`,
      type: "success",
      link,
      once: true
    });
    return;
  }
  if (after.status === "cancelled" || after.status === "expired") {
    const statusText = after.status === "expired" ? "支払期限切れ" : "キャンセル";
    await notify(after.uid, {
      id: goNotificationEventId(`go-buyer-${after.status}`, event, orderId),
      title: `共同購入の${statusText}のお知らせ`,
      text: `注文 ${orderCode} は${statusText}となり、募集枠を戻しました。`,
      type: "info",
      link,
      once: true
    });
  }
});

exports.notifyGoBuyerOnShipment = onDocumentUpdated("goOrders/{orderId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const order = event.data?.after?.data() || {};
  if (!goCampaignIdIsValid(order.campaignId) || !order.uid || order.status !== "shipped"
    || !/^\d{12}$/.test(String(order.trackingNumber || ""))
    || (before.status === "shipped" && before.trackingNumber === order.trackingNumber)) return;

  const ordersSnapshot = order.shipmentGroupId
    ? await db.collection("goOrders").where("shipmentGroupId", "==", order.shipmentGroupId).get()
    : await db.collection("goOrders").where("trackingNumber", "==", order.trackingNumber).get();
  const shippedOrders = ordersSnapshot.docs
    .map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }))
    .filter((candidate) => candidate.campaignId === order.campaignId
      && candidate.uid === order.uid
      && candidate.status === "shipped"
      && candidate.trackingNumber === order.trackingNumber
      && (!order.shipmentGroupId || candidate.shipmentGroupId === order.shipmentGroupId))
    .sort((a, b) => goOrderCreatedAtMillis(a) - goOrderCreatedAtMillis(b) || a.id.localeCompare(b.id));
  if (!shippedOrders.length) return;

  const orderCodes = shippedOrders.map((candidate) => candidate.orderCode || candidate.id);
  const itemTotals = new Map();
  shippedOrders.forEach((candidate) => (candidate.items || []).forEach((item) => {
    const name = String(item.memberName || "トレカ");
    itemTotals.set(name, (itemTotals.get(name) || 0) + (Number(item.qty) || 0));
  }));
  const contents = [...itemTotals].map(([name, qty]) => `${name} × ${qty}`).join("、");
  const text = `注文 ${orderCodes.join(", ")} を発送しました。${contents ? `内容: ${contents}。` : ""}追跡番号: ${order.trackingNumber}`;
  const groupKey = `${order.campaignId}|${order.uid}|${order.shipmentGroupId || order.trackingNumber}`;
  const groupHash = createHash("sha256").update(groupKey).digest("hex").slice(0, 40);
  await notify(order.uid, {
    id: `go-buyer-shipped-${groupHash}`,
    title: "共同購入の商品を発送しました",
    text: text.slice(0, 200),
    type: "success",
    link: { k: "go", id: shippedOrders[shippedOrders.length - 1].id,
      url: goBuyerOrderUrl(shippedOrders[shippedOrders.length - 1].id) },
    once: true
  });
});

// 応募作成時（初期ステータスは入金待ち）に振込先を本人専用領域へコピーする
exports.onGoOrderCreated = onDocumentCreated("goOrders/{orderId}", async (event) => {
  const snap = event.data;
  if (!snap) return;
  const order = snap.data() || {};
  if (order.status !== "awaiting_payment") return;
  if (order.paymentMethod === "paypay") return;
  try {
    await copyGoBankAccountToOrder(event.params.orderId, order.campaignId);
  } catch (error) {
    console.error("onGoOrderCreated bank copy failed", event.params.orderId, error);
  }
});

// 既存の確認待ち注文を管理者が入金待ちへ変えたときもコピーする
exports.onGoOrderUpdated = onDocumentUpdated("goOrders/{orderId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (before.status === "awaiting_payment" || after.status !== "awaiting_payment") return;
  if (after.paymentMethod === "paypay") return;
  try {
    await copyGoBankAccountToOrder(event.params.orderId, after.campaignId);
  } catch (error) {
    console.error("onGoOrderUpdated bank copy failed", event.params.orderId, error);
  }
});

// 公式共同購入の振込先。マスタは管理者のみ読める。本人は注文ごとのコピー（なければサーバーが補完）を返す。
exports.getGoBankAccount = onCall(async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "ログインが必要です");
  }
  const orderId = String((request.data && request.data.orderId) || "").trim();
  if (!orderId || orderId.length > 128 || orderId.indexOf("/") !== -1) {
    throw new HttpsError("invalid-argument", "注文が指定されていません");
  }
  const orderSnap = await db.doc("goOrders/" + orderId).get();
  if (!orderSnap.exists) {
    throw new HttpsError("not-found", "注文が見つかりません");
  }
  const order = orderSnap.data() || {};
  if (order.uid !== request.auth.uid) {
    throw new HttpsError("permission-denied", "この注文の振込先は表示できません");
  }
  if (order.status !== "awaiting_payment") {
    throw new HttpsError("failed-precondition", "入金待ちの注文だけ振込先を表示します");
  }
  if (order.paymentMethod === "paypay") {
    throw new HttpsError("failed-precondition", "PayPay注文に振込先は表示できません");
  }
  const copySnap = await db.doc("goOrders/" + orderId + "/private/bank").get();
  if (copySnap.exists && copySnap.data() && copySnap.data().accountNumber) {
    return goBankPayload(copySnap.data());
  }
  const payload = await copyGoBankAccountToOrder(orderId, order.campaignId);
  return payload || goBankPayload(null);
});

function goReceiptHtmlEscape(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

function goReceiptYen(value) {
  return "¥" + Math.max(0, Math.floor(Number(value) || 0)).toLocaleString("ja-JP");
}

function goReceiptDate(value) {
  const date = value && typeof value.toDate === "function" ? value.toDate() : value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : date.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
}

function buildGoReceiptEmail(order, recipientName, confirmedAt, orderId) {
  const orderCode = String(order.orderCode || orderId);
  const items = Array.isArray(order.items) ? order.items : [];
  const rows = items.map((item) => {
    const name = String(item.productName || item.name || item.memberName || item.memberId || "商品");
    const member = String(item.memberName || item.memberId || "—");
    const type = String(item.purchaseType || item.kind || item.type || "個別");
    const quantity = Math.max(0, Math.floor(Number(item.qty) || 0));
    const unitPrice = Math.max(0, Math.floor(Number(item.unitPrice) || 0));
    const subtotal = unitPrice * quantity;
    return {
      text: `${name} / ${member} / ${type} / ${quantity}点 / ${goReceiptYen(unitPrice)} × ${quantity} = ${goReceiptYen(subtotal)}`,
      html: `<tr><td>${goReceiptHtmlEscape(name)}</td><td>${goReceiptHtmlEscape(member)}</td><td>${goReceiptHtmlEscape(type)}</td><td>${quantity}</td><td>${goReceiptYen(unitPrice)}</td><td>${goReceiptYen(subtotal)}</td></tr>`
    };
  });
  const shippingFee = Math.max(0, Math.floor(Number(order.shippingFee) || 0));
  const totalAmount = Math.max(0, Math.floor(Number(order.totalAmount) || 0));
  const goodsAmount = Math.max(0, totalAmount - shippingFee);
  const detailUrl = `${SITE}?goOrder=${encodeURIComponent(orderId)}`;
  const subject = `【MyBias】ご入金確認・購入明細のお知らせ（注文番号: #${orderCode}）`;
  const text = [
    `${recipientName} 様`,
    "ご入金を確認しました。購入明細をお知らせします。",
    `注文番号: #${orderCode}`,
    ...(order.isBundled ? [
      `同梱先の注文番号: #${String(order.bundleParentOrderCode || order.bundleParentOrderId || "")}`,
      `合算枚数: ${Math.max(0, Math.floor(Number(order.bundleTotalQuantity) || 0))}枚`,
      `今回の差額送料: ${goReceiptYen(order.shippingFee)}`
    ] : []),
    `入金確認日時: ${goReceiptDate(confirmedAt)}`,
    "",
    "購入内容:",
    ...rows.map((row) => `・${row.text}`),
    "",
    `商品代金: ${goReceiptYen(goodsAmount)}`,
    `送料: ${goReceiptYen(shippingFee)}`,
    `合計金額: ${goReceiptYen(totalAmount)}（税込・送料込）`,
    "※日本国内のみ（海外発送は対象外です）",
    "",
    "入金後に購入者都合でキャンセルする場合は、商品代金の20%と返金時の振込手数料を差し引いて返金します。",
    `注文詳細: ${detailUrl}`,
    "MyBias"
  ].join("\n");
  const html = `<!doctype html><html lang="ja"><body style="margin:0;padding:24px;background:#f5f5f7;color:#1c1c1e;font-family:Arial,'Hiragino Kaku Gothic ProN',Meiryo,sans-serif">
    <main style="max-width:680px;margin:auto;padding:24px;background:#fff;border:1px solid #e5e7eb;border-radius:16px">
      <h1 style="font-size:20px">ご入金確認・購入明細</h1>
      <p>${goReceiptHtmlEscape(recipientName)} 様<br>ご入金を確認しました。以下の内容をご確認ください。</p>
      <p><strong>注文番号:</strong> #${goReceiptHtmlEscape(orderCode)}${order.isBundled
        ? `<br><strong>同梱先の注文番号:</strong> #${goReceiptHtmlEscape(order.bundleParentOrderCode || order.bundleParentOrderId || "")}<br><strong>合算枚数:</strong> ${Math.max(0, Math.floor(Number(order.bundleTotalQuantity) || 0))}枚<br><strong>今回の差額送料:</strong> ${goReceiptYen(order.shippingFee)}`
        : ""}<br><strong>入金確認日時:</strong> ${goReceiptHtmlEscape(goReceiptDate(confirmedAt))}</p>
      <h2 style="font-size:16px">購入内容</h2>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr><th align="left">商品名</th><th align="left">メンバー</th><th align="left">個別/セット</th><th>数量</th><th align="right">単価</th><th align="right">小計</th></tr></thead>
        <tbody>${rows.map((row) => row.html).join("")}</tbody>
      </table></div>
      <p>商品代金: <strong>${goReceiptYen(goodsAmount)}</strong><br>送料: ${goReceiptYen(shippingFee)}<br><strong>合計金額: ${goReceiptYen(totalAmount)}（税込・送料込）</strong></p>
      <p style="font-size:12px;color:#6b7280">※日本国内のみ（海外発送は対象外です）</p>
      <p style="font-size:12px;color:#4b5563">入金後に購入者都合でキャンセルする場合は、商品代金の20%と返金時の振込手数料を差し引いて返金します。</p>
      <p><a href="${goReceiptHtmlEscape(detailUrl)}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:#de587c;color:#fff;text-decoration:none;font-weight:bold">注文詳細を確認する</a></p>
      <p style="font-size:12px;color:#6b7280">MyBias</p>
    </main></body></html>`;
  return { subject, text, html };
}

function goOrderCreatedAtMillis(order) {
  const createdAt = order.createdAt;
  if (createdAt && typeof createdAt.toMillis === "function") return createdAt.toMillis();
  if (createdAt instanceof Date) return createdAt.getTime();
  return Number(createdAt?.seconds || 0) * 1000;
}

async function sendGoShippingEmailByTracking(orderId) {
  const orderRef = db.doc(`goOrders/${orderId}`);
  const initialSnap = await orderRef.get();
  if (!initialSnap.exists) return { status: "not_found" };
  const initialOrder = initialSnap.data() || {};
  const trackingNumber = String(initialOrder.trackingNumber || "");
  if (initialOrder.status !== "shipped" || !/^\d{12}$/.test(trackingNumber)) return { status: "not_shipped" };
  if (!initialOrder.uid || !initialOrder.campaignId) return { status: "missing_buyer" };
  const credentials = getResendCredentials();
  if (!credentials) {
    logResendSkipped("go-shipping-by-tracking", { orderId });
    return { status: "skipped_unconfigured" };
  }

  const matchingOrders = await db.collection("goOrders")
    .where("trackingNumber", "==", trackingNumber)
    .get();
  const orderDocs = matchingOrders.docs
    .filter((doc) => {
      const order = doc.data() || {};
      return !order.shipmentGroupId
        && order.uid === initialOrder.uid
        && order.campaignId === initialOrder.campaignId
        && order.status === "shipped";
    })
    .sort((a, b) => goOrderCreatedAtMillis(a.data()) - goOrderCreatedAtMillis(b.data())
      || a.id.localeCompare(b.id));
  if (!orderDocs.length) return { status: "not_shipped" };
  if (orderDocs.length > 450) throw new Error("同梱注文が多すぎるため発送メールをまとめられません");

  let authEmail = "";
  if (!orderDocs.some((doc) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(doc.data()?.buyerEmail || "").trim()))) {
    try {
      authEmail = String((await admin.auth().getUser(initialOrder.uid)).email || "").trim();
    } catch (error) {
      if (error.code !== "auth/user-not-found") {
        console.error("go shipping email auth lookup failed", { orderId, code: error.code || "unknown" });
        throw error;
      }
    }
  }

  const claimResult = await db.runTransaction(async (transaction) => {
    const snapshots = [];
    for (const doc of orderDocs) snapshots.push({ id: doc.id, ref: doc.ref, snap: await transaction.get(doc.ref) });
    const eligible = snapshots.filter(({ snap }) => {
      if (!snap.exists) return false;
      const order = snap.data() || {};
      return order.uid === initialOrder.uid
        && order.campaignId === initialOrder.campaignId
        && order.status === "shipped"
        && !order.shipmentGroupId
        && order.trackingNumber === trackingNumber
        && !order.shippingEmailSentAt;
    });
    if (!eligible.length) return { status: "already_sent" };
    if (eligible.length > 450) throw new Error("同梱注文が多すぎるため発送メールをまとめられません");
    const nowMillis = Date.now();
    if (eligible.some(({ snap }) => {
      const sendingAt = snap.data()?.shippingEmailSendingAt;
      return sendingAt && typeof sendingAt.toMillis === "function"
        && nowMillis - sendingAt.toMillis() < 10 * 60 * 1000;
    })) return { status: "in_progress" };

    const sortedOrders = eligible.map(({ id, snap }) => ({ id, ...snap.data() }))
      .sort((a, b) => goOrderCreatedAtMillis(a) - goOrderCreatedAtMillis(b) || a.id.localeCompare(b.id));
    const to = sortedOrders.slice().reverse()
      .map((order) => String(order.buyerEmail || "").trim())
      .find((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      || orderDocs.slice().reverse()
        .map((doc) => String(doc.data()?.buyerEmail || "").trim())
        .find((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      || authEmail;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      for (const { ref } of eligible) {
        transaction.update(ref, {
          shippingEmailError: GO_RECEIPT_MISSING_EMAIL,
          shippingEmailSendingAt: FV.delete()
        });
      }
      return { status: "missing_email" };
    }
    for (const { ref } of eligible) {
      transaction.update(ref, {
        shippingEmailSendingAt: admin.firestore.Timestamp.now(),
        shippingEmailError: FV.delete()
      });
    }
    return { status: "claimed", orders: sortedOrders, orderIds: eligible.map(({ id }) => id).sort(), to };
  });
  if (claimResult.status !== "claimed") return claimResult;

  const idempotencyKey = `go-shipped-${createHash("sha256")
    .update(`${initialOrder.campaignId}|${initialOrder.uid}|${trackingNumber}|${claimResult.orderIds.join("|")}`)
    .digest("hex")}`;
  try {
    const message = buildGoShippingEmail(claimResult.orders, trackingNumber);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey
      },
      body: JSON.stringify({ from: credentials.from, to: claimResult.to, subject: message.subject, text: message.text, html: message.html })
    });
    if (!response.ok) throw new Error(`Resend API error (${response.status})`);
    await db.runTransaction(async (transaction) => {
      const snapshots = [];
      for (const id of claimResult.orderIds) {
        const ref = db.doc(`goOrders/${id}`);
        snapshots.push({ ref, snap: await transaction.get(ref) });
      }
      for (const { ref, snap } of snapshots) {
        if (!snap.exists) continue;
        const order = snap.data() || {};
        if (order.status !== "shipped" || order.shipmentGroupId || order.trackingNumber !== trackingNumber) continue;
        transaction.update(ref, {
          shippingEmailSentAt: FV.serverTimestamp(),
          shippingEmailTo: claimResult.to,
          shippingEmailError: FV.delete(),
          shippingEmailSendingAt: FV.delete()
        });
      }
    });
    return { status: "sent", to: claimResult.to, orderIds: claimResult.orderIds };
  } catch (error) {
    const message = String(error.message || "発送メールの送信に失敗しました").slice(0, 200);
    console.error("go shipping email send failed", { orderId, code: error.code || "unknown", message });
    const batch = db.batch();
    for (const id of claimResult.orderIds) {
      batch.update(db.doc(`goOrders/${id}`), {
        shippingEmailError: message,
        shippingEmailSendingAt: FV.delete()
      });
    }
    try {
      await batch.commit();
    } catch (recordError) {
      console.error("go shipping email error record failed", { orderId, code: recordError.code || "unknown" });
    }
    return { status: "failed", error: message };
  }
}

async function sendGoReceiptEmail(orderId, forceResend = false) {
  const orderRef = db.doc(`goOrders/${orderId}`);
  const initialSnap = await orderRef.get();
  if (!initialSnap.exists) return { status: "not_found" };
  const initialOrder = initialSnap.data() || {};
  if (!GO_RECEIPT_PAID_STATUSES.has(initialOrder.status)) return { status: "not_paid" };
  if (initialOrder.receiptEmailSentAt && !forceResend) {
    return { status: "already_sent", to: initialOrder.receiptEmailTo || "" };
  }
  const credentials = getResendCredentials();
  if (!credentials) {
    logResendSkipped("go-receipt", { orderId });
    return { status: "skipped_unconfigured" };
  }

  let authEmail = "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(initialOrder.buyerEmail || "").trim()) && initialOrder.uid) {
    try {
      authEmail = String((await admin.auth().getUser(initialOrder.uid)).email || "").trim();
    } catch (error) {
      if (error.code !== "auth/user-not-found") {
        const message = String(error.message || "Firebase Authのメールアドレスを取得できませんでした").slice(0, 200);
        console.error("go receipt auth lookup failed", { orderId, code: error.code || "unknown" });
        await orderRef.update({ receiptEmailError: message });
        return { status: "failed", error: message };
      }
    }
  }

  const claimResult = await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(orderRef);
    if (!snap.exists) return { status: "not_found" };
    const order = snap.data() || {};
    if (!GO_RECEIPT_PAID_STATUSES.has(order.status)) return { status: "not_paid" };
    if (order.receiptEmailSentAt && !forceResend) return { status: "already_sent", to: order.receiptEmailTo || "" };
    const to = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(order.buyerEmail || "").trim())
      ? String(order.buyerEmail).trim()
      : authEmail;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      transaction.update(orderRef, {
        receiptEmailError: GO_RECEIPT_MISSING_EMAIL,
        receiptEmailSendingAt: FV.delete()
      });
      return { status: "missing_email" };
    }
    const sendingAt = order.receiptEmailSendingAt;
    const sendingMillis = sendingAt && typeof sendingAt.toMillis === "function" ? sendingAt.toMillis() : 0;
    if (sendingMillis && Date.now() - sendingMillis < 10 * 60 * 1000) {
      return { status: "in_progress" };
    }
    transaction.update(orderRef, {
      receiptEmailSendingAt: admin.firestore.Timestamp.now(),
      receiptEmailError: FV.delete()
    });
    return {
      status: "claimed",
      claim: { order, to, confirmedAt: order.confirmedAt || order.updatedAt }
    };
  });
  if (claimResult.status !== "claimed") return claimResult;
  const claim = claimResult.claim;

  try {
    const [userSnap, shippingSnap] = await Promise.all([
      db.collection("users").doc(String(claim.order.uid || "")).get(),
      orderRef.collection("private").doc("shipping").get()
    ]);
    const profile = userSnap.exists ? userSnap.data() || {} : {};
    const shipping = shippingSnap.exists ? shippingSnap.data() || {} : {};
    const recipientName = String(profile.displayName || profile.nickname || shipping.name || "お客様").trim();
    const message = buildGoReceiptEmail(claim.order, recipientName, claim.confirmedAt, orderId);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": forceResend ? `go-receipt-${orderId}-${randomUUID()}` : `go-receipt-${orderId}`
      },
      body: JSON.stringify({ from: credentials.from, to: claim.to, subject: message.subject, text: message.text, html: message.html })
    });
    if (!response.ok) throw new Error(`Resend API error (${response.status})`);
    await orderRef.update({
      receiptEmailSentAt: FV.serverTimestamp(),
      receiptEmailTo: claim.to,
      receiptEmailError: FV.delete(),
      receiptEmailSendingAt: FV.delete()
    });
    return { status: "sent", to: claim.to };
  } catch (error) {
    const message = String(error.message || "購入明細メールの送信に失敗しました").slice(0, 200);
    console.error("go receipt email send failed", { orderId, code: error.code || "unknown", message });
    try {
      await orderRef.update({
        receiptEmailError: message,
        receiptEmailSendingAt: FV.delete()
      });
    } catch (recordError) {
      console.error("go receipt email error record failed", { orderId, code: recordError.code || "unknown" });
    }
    return { status: "failed", error: message };
  }
}

exports.onGoReceiptPaid = onDocumentUpdated({
  document: "goOrders/{orderId}",
  secrets: [RESEND_API_KEY, FROM_EMAIL]
}, async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  const enteredPaidStatus = !GO_RECEIPT_PAID_STATUSES.has(before.status)
    && GO_RECEIPT_PAID_STATUSES.has(after.status);
  const buyerEmailSavedAfterConfirmation = before.buyerEmail !== after.buyerEmail
    && GO_RECEIPT_PAID_STATUSES.has(after.status)
    && !after.receiptEmailSentAt;
  if (!enteredPaidStatus && !buyerEmailSavedAfterConfirmation) return;
  try {
    await sendGoReceiptEmail(event.params.orderId);
  } catch (error) {
    console.error("onGoReceiptPaid failed", { orderId: event.params.orderId, code: error.code || "unknown" });
  }
});

exports.onGoShippingUpdated = onDocumentUpdated({
  document: "goOrders/{orderId}",
  secrets: [RESEND_API_KEY, FROM_EMAIL]
}, async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (after.status !== "shipped" || !/^\d{12}$/.test(String(after.trackingNumber || ""))) return;
  const shippingDetailsChanged = before.status !== after.status
    || before.trackingNumber !== after.trackingNumber;
  const buyerEmailSaved = before.buyerEmail !== after.buyerEmail && !after.shippingEmailSentAt;
  if (!shippingDetailsChanged && !buyerEmailSaved) return;
  try {
    const result = after.shipmentGroupId
      ? await sendGoShippingEmail(after.shipmentGroupId)
      : await sendGoShippingEmailByTracking(event.params.orderId);
    if (result.status === "failed") {
      logger.error("onGoShippingUpdated email failure recorded", {
        orderId: event.params.orderId,
        error: result.error || "unknown"
      });
    } else if (result.status === "in_progress") {
      logger.info("onGoShippingUpdated email already in progress", { orderId: event.params.orderId });
    }
  } catch (error) {
    logger.error("onGoShippingUpdated failed without affecting shipment status", {
      orderId: event.params.orderId,
      error: error?.message || String(error)
    });
  }
});

exports.resendGoReceiptEmail = onCall({
  secrets: [RESEND_API_KEY, FROM_EMAIL]
}, async (request) => {
  assertAdmin(request);
  const orderId = String(request.data?.orderId || "").trim();
  if (!orderId || orderId.length > 128 || orderId.includes("/")) {
    throw new HttpsError("invalid-argument", "注文が指定されていません");
  }
  const result = await sendGoReceiptEmail(orderId, request.data?.force === true);
  if (result.status === "not_found") throw new HttpsError("not-found", "注文が見つかりません");
  if (result.status === "not_paid") throw new HttpsError("failed-precondition", "入金確認済みの注文だけ送信できます");
  return result;
});

function goShippingHtmlEscape(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));
}

async function sendGoShippingEmail(shipmentGroupId, forceResend = false) {
  const groupId = String(shipmentGroupId || "").trim();
  if (!groupId || groupId.length > 500 || groupId.includes("/")) {
    throw new HttpsError("invalid-argument", "発送グループが指定されていません");
  }
  const credentials = getResendCredentials();
  if (!credentials) {
    logResendSkipped("go-shipping-group", { shipmentGroupId: groupId });
    return { status: "skipped_unconfigured" };
  }
  const logRef = db.doc(`goShipmentEmailLogs/${groupId}`);
  const claim = await db.runTransaction(async (transaction) => {
    const logSnap = await transaction.get(logRef);
    const log = logSnap.exists ? logSnap.data() || {} : {};
    if (log.status === "sent" && !forceResend) {
      return { status: "already_sent", to: log.to || "" };
    }
    const sendingMillis = log.sendingAt?.toMillis?.() || 0;
    if (sendingMillis && Date.now() - sendingMillis < 10 * 60 * 1000) {
      return { status: "in_progress", to: log.to || "" };
    }
    const attempt = Math.max(0, Number(log.attempt) || 0) + 1;
    transaction.set(logRef, {
      shipmentGroupId: groupId,
      status: "sending",
      attempt,
      sendingAt: admin.firestore.Timestamp.now(),
      updatedAt: FV.serverTimestamp(),
      error: FV.delete()
    }, { merge: true });
    return { status: "claimed", attempt };
  });
  if (claim.status !== "claimed") return claim;

  let orderQuery;
  try {
    orderQuery = await db.collection("goOrders").where("shipmentGroupId", "==", groupId).get();
  } catch (error) {
    const message = String(error.message || "発送グループを読み込めませんでした").slice(0, 200);
    await logRef.set({
      shipmentGroupId: groupId, status: "failed", error: message,
      updatedAt: FV.serverTimestamp(), sendingAt: FV.delete()
    }, { merge: true });
    throw error;
  }
  const orders = orderQuery.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
  if (!orders.length || orders.some((order) => order.status !== "shipped" || !/^\d{12}$/.test(String(order.trackingNumber || "")))) {
    const error = "発送グループの全注文に発送済み状態と追跡番号が必要です";
    await logRef.set({ status: "failed", error, updatedAt: FV.serverTimestamp(), sendingAt: FV.delete() }, { merge: true });
    return { status: "failed", error };
  }
  const trackingNumbers = new Set(orders.map((order) => String(order.trackingNumber)));
  if (trackingNumbers.size !== 1) {
    const error = "発送グループ内の追跡番号が一致しません";
    await logRef.set({ status: "failed", error, updatedAt: FV.serverTimestamp(), sendingAt: FV.delete() }, { merge: true });
    return { status: "failed", error };
  }
  orders.sort((a, b) => {
    const aMillis = a.createdAt?.toMillis?.() || 0;
    const bMillis = b.createdAt?.toMillis?.() || 0;
    return aMillis - bMillis || a.id.localeCompare(b.id);
  });
  const latest = orders[orders.length - 1];
  const addressOrder = orders.find((order) => order.id === order.shipmentAddressOrderId) || latest;
  let shippingSnap;
  try {
    shippingSnap = await db.doc(`goOrders/${addressOrder.id}/private/shipping`).get();
  } catch (error) {
    const message = String(error.message || "配送先を読み込めませんでした").slice(0, 200);
    await logRef.set({
      shipmentGroupId: groupId, status: "failed", error: message,
      updatedAt: FV.serverTimestamp(), sendingAt: FV.delete()
    }, { merge: true });
    throw error;
  }
  const shipping = shippingSnap.exists ? shippingSnap.data() || {} : {};
  const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
  const recipientOrders = new Map();
  orders.forEach((order) => {
    const key = String(order.uid || order.buyerEmail || order.id);
    if (!recipientOrders.has(key)) recipientOrders.set(key, []);
    recipientOrders.get(key).push(order);
  });
  const deliveries = new Map();
  for (const recipientGroup of recipientOrders.values()) {
    let email = recipientGroup.map((order) => String(order.buyerEmail || "").trim()).find(validEmail) || "";
    if (!validEmail(email)) {
      const uid = recipientGroup.find((order) => order.uid)?.uid;
      if (uid) {
        try { email = String((await admin.auth().getUser(uid)).email || "").trim(); }
        catch (error) {
          if (error.code !== "auth/user-not-found") {
            console.error("go shipping auth lookup failed", { shipmentGroupId: groupId, code: error.code || "unknown" });
          }
        }
      }
    }
    if (!validEmail(email)) {
      recipientGroup.forEach((order) => deliveries.set(order.id, { order, error: GO_RECEIPT_MISSING_EMAIL }));
      continue;
    }
    const normalizedEmail = email.toLowerCase();
    const bucket = deliveries.get(normalizedEmail) || { email, orders: [] };
    bucket.orders.push(...recipientGroup);
    deliveries.set(normalizedEmail, bucket);
  }

  const trackingNumber = [...trackingNumbers][0];
  const trackingUrl = `https://trackings.post.japanpost.jp/services/srv/search/input?reqCodeNo=${encodeURIComponent(trackingNumber)}`;
  const recipientName = String(shipping.name || "お客様").trim();
  const subject = "【MyBias】共同購入商品の発送が完了しました";
  const errors = [];
  const sentEmails = [];
  for (const delivery of deliveries.values()) {
    if (delivery.error) {
      errors.push(delivery.error);
      continue;
    }
    const { email, orders: deliveryOrders } = delivery;
    if (!forceResend && deliveryOrders.every((order) => order.shippingEmailSentAt)) {
      sentEmails.push(email);
      continue;
    }
    const orderCodes = deliveryOrders.map((order) => order.orderCode || order.id);
    const itemTotals = new Map();
    deliveryOrders.forEach((order) => (order.items || []).forEach((item) => {
      const name = String(item.memberName || "トレカ");
      itemTotals.set(name, (itemTotals.get(name) || 0) + (Number(item.qty) || 0));
    }));
    const contents = [...itemTotals].map(([name, qty]) => `${name} × ${qty}`).join("、");
    const text = `${recipientName} 様\n\n共同購入の商品を発送しました。\n注文番号: ${orderCodes.join(", ")}\n発送内容: ${contents || "トレカ"}\n追跡番号: ${trackingNumber}\nクリックポスト追跡: ${trackingUrl}\n\nMyBias`;
    const html = `<main style="font-family:sans-serif;line-height:1.8;color:#242126"><h1 style="font-size:20px">発送完了のお知らせ</h1><p>${goShippingHtmlEscape(recipientName)} 様<br>共同購入の商品を発送しました。</p><p><strong>注文番号:</strong> ${goShippingHtmlEscape(orderCodes.join(", "))}<br><strong>発送内容:</strong> ${goShippingHtmlEscape(contents || "トレカ")}<br><strong>追跡番号:</strong> ${goShippingHtmlEscape(trackingNumber)}</p><p><a href="${goShippingHtmlEscape(trackingUrl)}">クリックポストの追跡情報を見る</a></p><p>MyBias</p></main>`;
    try {
      const recipientHash = createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 16);
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${credentials.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `go-shipping-${groupId}-${recipientHash}-${claim.attempt}`
        },
        body: JSON.stringify({ from: credentials.from, to: email, subject, text, html })
      });
      if (!response.ok) throw new Error(`Resend API error (${response.status})`);
      const sentAt = FV.serverTimestamp();
      await Promise.all(deliveryOrders.map((order) => db.doc(`goOrders/${order.id}`).update({
        shippingEmailSentAt: sentAt,
        shippingEmailTo: email,
        shippingEmailError: FV.delete(),
        shippingEmailSendingAt: FV.delete()
      })));
      sentEmails.push(email);
    } catch (error) {
      const message = String(error.message || "発送完了メールの送信に失敗しました").slice(0, 200);
      errors.push(message);
      console.error("go shipping email send failed", { shipmentGroupId: groupId, code: error.code || "unknown" });
      await Promise.all(deliveryOrders.map((order) => db.doc(`goOrders/${order.id}`).update({
        shippingEmailError: message
      })));
    }
  }
  const orderCodes = orders.map((order) => order.orderCode || order.id);
  const log = {
    shipmentGroupId: groupId,
    status: errors.length ? "failed" : "sent",
    attempt: claim.attempt,
    to: [...new Set(sentEmails)].join(", "),
    trackingNumber,
    orderCodes,
    updatedAt: FV.serverTimestamp(),
    sendingAt: FV.delete()
  };
  if (errors.length) log.error = [...new Set(errors)].join("; ").slice(0, 500);
  else {
    log.sentAt = FV.serverTimestamp();
    log.error = FV.delete();
  }
  await logRef.set(log, { merge: true });
  if (errors.includes(GO_RECEIPT_MISSING_EMAIL)) {
    return { status: "missing_email", error: GO_RECEIPT_MISSING_EMAIL };
  }
  if (errors.length) return { status: "failed", error: log.error };
  return { status: "sent", to: log.to };
}

exports.resendGoShippingEmail = onCall({
  secrets: [RESEND_API_KEY, FROM_EMAIL]
}, async (request) => {
  assertAdmin(request);
  const groupId = String(request.data?.shipmentGroupId || "").trim();
  if (!groupId || groupId.length > 500 || groupId.includes("/")) {
    throw new HttpsError("invalid-argument", "発送グループが指定されていません");
  }
  const result = await sendGoShippingEmail(groupId, request.data?.force === true);
  if (result.status === "missing_email") throw new HttpsError("failed-precondition", GO_RECEIPT_MISSING_EMAIL);
  return result;
});
