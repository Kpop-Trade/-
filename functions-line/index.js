/**
 * LINE OAuth login / link — isolated codebase so deploy discovery
 * does not load the large default functions/index.js (10s timeout).
 * Top-level work is kept under ~500ms: only requires + defineSecret + onCall registration.
 */
const { setGlobalOptions } = require("firebase-functions/v2");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { createHash } = require("crypto");

setGlobalOptions({ region: "asia-northeast1", maxInstances: 10 });

const LINE_CHANNEL_ID = defineSecret("LINE_CHANNEL_ID");
const LINE_CHANNEL_SECRET = defineSecret("LINE_CHANNEL_SECRET");

/** Lazy Admin / Firestore — avoid metadata-server waits during discovery */
let adminSdk = null;
let dbRef = null;
let fieldValue = null;

function ensureAdmin() {
  if (adminSdk) return adminSdk;
  adminSdk = require("firebase-admin");
  if (!adminSdk.apps.length) {
    adminSdk.initializeApp({
      storageBucket: "illit-7ecd4.appspot.com"
    });
  }
  dbRef = adminSdk.firestore();
  fieldValue = adminSdk.firestore.FieldValue;
  return adminSdk;
}

function db() {
  ensureAdmin();
  return dbRef;
}

function FV() {
  ensureAdmin();
  return fieldValue;
}

function lineAccountKey(lineUserId) {
  return createHash("sha256").update(lineUserId).digest("hex");
}

function lineFirestorePatch(userId, displayName, pictureUrl) {
  return {
    lineUserId: userId,
    lineDisplayName: displayName || "",
    linePictureUrl: pictureUrl || "",
    updatedAt: FV().serverTimestamp()
  };
}

async function assertLineAuthRateLimit(request, action) {
  const admin = ensureAdmin();
  const uid = typeof request.auth?.uid === "string" ? request.auth.uid : "";
  const forwarded = String(request.rawRequest?.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || String(request.rawRequest?.ip || request.rawRequest?.socket?.remoteAddress || "unknown");
  const bucketKey = createHash("sha256")
    .update(uid ? `uid:${uid}` : `ip:${ip}`)
    .digest("hex")
    .slice(0, 40);
  const ref = db().collection("rateLimits").doc(`${action}_${bucketKey}`);
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxAttempts = 5;
  let blocked = false;
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? (snap.data() || {}) : {};
    const windowStart = Number(data.windowStart) || 0;
    const count = Number(data.count) || 0;
    if (now - windowStart < windowMs) {
      if (count >= maxAttempts) {
        blocked = true;
        return;
      }
      tx.set(ref, {
        windowStart,
        count: count + 1,
        keyType: uid ? "uid" : "ip",
        updatedAt: FV().serverTimestamp()
      }, { merge: true });
      return;
    }
    tx.set(ref, {
      windowStart: now,
      count: 1,
      keyType: uid ? "uid" : "ip",
      updatedAt: FV().serverTimestamp()
    }, { merge: true });
  });
  void admin;
  if (blocked) {
    throw new HttpsError("resource-exhausted", "試行が多すぎます。しばらくしてからお試しください。");
  }
}

/**
 * Exchange authorization code for LINE profile.
 * Shared by authWithLine, linkLineAccount, and exchangeLineToken.
 */
async function fetchLineProfile(request) {
  const code = typeof request.data?.code === "string" ? request.data.code.trim() : "";
  const redirectUri = typeof request.data?.redirectUri === "string" ? request.data.redirectUri.trim() : "";
  const originHeader = String(request.rawRequest?.headers?.origin || "").trim();
  const refererHeader = String(request.rawRequest?.headers?.referer || "").trim();
  let requestOriginHeader = originHeader;
  if (!requestOriginHeader && refererHeader) {
    try { requestOriginHeader = new URL(refererHeader).origin; } catch (_) { requestOriginHeader = ""; }
  }
  if (!code || code.length > 4096 || !redirectUri || redirectUri.length > 2048 || !requestOriginHeader) {
    throw new HttpsError("invalid-argument", "LINEログイン情報を確認してください。");
  }

  let redirect;
  let requestOrigin;
  try {
    redirect = new URL(redirectUri);
    requestOrigin = new URL(requestOriginHeader);
  } catch (_) {
    throw new HttpsError("invalid-argument", "リダイレクトURLを確認してください。");
  }
  const productionOrigins = new Set([
    "https://mybias.jp",
    "https://www.mybias.jp",
    "https://illit-7ecd4.web.app",
    "https://illit-7ecd4.firebaseapp.com"
  ]);
  const localHttp = redirect.protocol === "http:" && ["localhost", "127.0.0.1"].includes(redirect.hostname);
  const canonicalProductionRedirect = redirect.href === "https://mybias.jp/" && productionOrigins.has(requestOrigin.origin);
  if ((!localHttp && redirect.protocol !== "https:")
    || (!canonicalProductionRedirect && redirect.origin !== requestOrigin.origin)
    || redirect.pathname !== "/"
    || redirect.search
    || redirect.hash) {
    throw new HttpsError("invalid-argument", "リダイレクトURLが一致しません。");
  }

  let channelId = "";
  let channelSecret = "";
  try {
    channelId = LINE_CHANNEL_ID.value();
    channelSecret = LINE_CHANNEL_SECRET.value();
  } catch (error) {
    console.error("LINE secrets unavailable:", error?.message || error);
    throw new HttpsError("failed-precondition", "LINEログインを利用できません。");
  }
  if (!channelId || !channelSecret) {
    console.error("LINE authentication secrets are not configured.");
    throw new HttpsError("failed-precondition", "LINEログインを利用できません。");
  }

  let tokenData;
  try {
    const tokenResponse = await fetch("https://api.line.me/oauth2/v2.1/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: channelId,
        client_secret: channelSecret
      })
    });
    tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || typeof tokenData?.access_token !== "string") {
      console.warn("LINE token exchange was rejected:", tokenResponse.status, tokenData?.error || "unknown");
      throw new Error("token exchange failed");
    }
  } catch (error) {
    console.warn("LINE token exchange failed:", error?.message || error);
    throw new HttpsError("unauthenticated", "LINE認証を完了できませんでした。もう一度お試しください。");
  }

  let lineProfile;
  try {
    const profileResponse = await fetch("https://api.line.me/v2/profile", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    lineProfile = await profileResponse.json();
    if (!profileResponse.ok
      || typeof lineProfile?.userId !== "string"
      || !lineProfile.userId.trim()
      || lineProfile.userId.length > 120
      || /[\/\s]/.test(lineProfile.userId)) {
      console.warn("LINE profile request was rejected:", profileResponse.status);
      throw new Error("profile request failed");
    }
  } catch (error) {
    console.warn("LINE profile request failed:", error?.message || error);
    throw new HttpsError("unauthenticated", "LINEプロフィールを取得できませんでした。");
  }

  return {
    userId: lineProfile.userId.trim(),
    displayName: String(lineProfile.displayName || "").trim().slice(0, 80),
    pictureUrl: /^https:\/\//i.test(String(lineProfile.pictureUrl || ""))
      ? String(lineProfile.pictureUrl).slice(0, 2000)
      : ""
  };
}

async function loginWithLineProfile(request, profile) {
  const admin = ensureAdmin();
  const { userId, displayName, pictureUrl } = profile;
  const candidateUid = `line:${userId}`;
  let candidateAuthExists = false;
  try {
    await admin.auth().getUser(candidateUid);
    candidateAuthExists = true;
  } catch (error) {
    if (error?.code !== "auth/user-not-found") throw error;
  }

  const lineRef = db().collection("lineAccounts").doc(lineAccountKey(userId));
  const lineUsersQuery = db().collection("users").where("lineUserId", "==", userId).limit(2);
  const candidateUserRef = db().collection("users").doc(candidateUid);

  const resolution = await db().runTransaction(async (transaction) => {
    const [lineSnapshot, lineUsersSnapshot, candidateUserSnapshot] = await Promise.all([
      transaction.get(lineRef),
      transaction.get(lineUsersQuery),
      transaction.get(candidateUserRef)
    ]);
    const matchedUids = [...new Set(lineUsersSnapshot.docs.map((snapshot) => snapshot.id))];
    const mappedUid = lineSnapshot.exists ? String(lineSnapshot.data()?.uid || "") : "";
    if (matchedUids.length > 1 || (mappedUid && matchedUids.some((uid) => uid !== mappedUid))) {
      throw new HttpsError("failed-precondition", "LINE連携情報に不整合があります。サポートにお問い合わせください。");
    }

    const uid = mappedUid || matchedUids[0] || candidateUid;
    const userRef = uid === candidateUid ? candidateUserRef : db().collection("users").doc(uid);
    const userSnapshot = uid === candidateUid
      ? candidateUserSnapshot
      : await transaction.get(userRef);
    const storedLineUserId = String(userSnapshot.data()?.lineUserId || "");
    if (storedLineUserId && storedLineUserId !== userId) {
      throw new HttpsError("failed-precondition", "このLINEアカウントは既に使用されています");
    }

    void candidateAuthExists;
    const userPatch = lineFirestorePatch(userId, displayName, pictureUrl);
    if (!userSnapshot.exists) {
      const deviceId = typeof request.data?.deviceId === "string" ? request.data.deviceId.trim() : "";
      if (deviceId && deviceId.length >= 8 && deviceId.length <= 200 && /^[A-Za-z0-9_-]+$/.test(deviceId)) {
        userPatch.deviceId = deviceId;
      }
      userPatch.profile = {
        nickname: displayName || "LINEユーザー",
        ...(pictureUrl ? {
          photoURL: pictureUrl,
          photo: pictureUrl,
          photoUpdatedAt: FV().serverTimestamp()
        } : {})
      };
    } else {
      const currentProfile = userSnapshot.data()?.profile && typeof userSnapshot.data().profile === "object"
        ? userSnapshot.data().profile
        : {};
      const profilePatch = { ...currentProfile };
      if (!String(profilePatch.nickname || profilePatch.displayName || "").trim() && displayName) {
        profilePatch.nickname = displayName;
      }
      if (!String(profilePatch.photoURL || profilePatch.photoUrl || profilePatch.avatarUrl || "").trim() && pictureUrl) {
        profilePatch.photoURL = pictureUrl;
        profilePatch.photo = pictureUrl;
        profilePatch.photoUpdatedAt = FV().serverTimestamp();
      }
      if (Object.keys(profilePatch).length) userPatch.profile = profilePatch;
    }
    transaction.set(userRef, userPatch, { merge: true });
    transaction.set(lineRef, { uid, updatedAt: FV().serverTimestamp() }, { merge: true });
    return { uid };
  });

  try {
    let firebaseUser;
    try {
      firebaseUser = await admin.auth().getUser(resolution.uid);
    } catch (error) {
      if (error?.code !== "auth/user-not-found" || resolution.uid !== candidateUid) throw error;
      try {
        firebaseUser = await admin.auth().createUser({
          uid: resolution.uid,
          ...(displayName ? { displayName } : {}),
          ...(pictureUrl ? { photoURL: pictureUrl } : {})
        });
      } catch (createError) {
        if (createError?.code !== "auth/uid-already-exists") throw createError;
        firebaseUser = await admin.auth().getUser(resolution.uid);
      }
    }
    const authUpdates = {};
    if (displayName && !firebaseUser.displayName) authUpdates.displayName = displayName;
    if (pictureUrl && !firebaseUser.photoURL) authUpdates.photoURL = pictureUrl;
    if (Object.keys(authUpdates).length) await admin.auth().updateUser(resolution.uid, authUpdates);
    const customToken = await admin.auth().createCustomToken(resolution.uid);
    return {
      customToken,
      userId,
      displayName,
      pictureUrl,
      uid: resolution.uid,
      lineUserId: userId,
      lineDisplayName: displayName,
      linePictureUrl: pictureUrl
    };
  } catch (error) {
    console.error("LINE Firebase custom token creation failed:", error?.code || error);
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", "LINEログインを完了できませんでした。");
  }
}

async function linkWithLineProfile(request, profile) {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "ログインしてください。");
  ensureAdmin();
  const { userId, displayName, pictureUrl } = profile;
  const uid = request.auth.uid;
  const userRef = db().collection("users").doc(uid);
  const lineRef = db().collection("lineAccounts").doc(lineAccountKey(userId));
  const lineBadgeRef = db().collection("linePublicBadges").doc(uid);
  const lineUsersQuery = db().collection("users").where("lineUserId", "==", userId).limit(2);
  let failure = null;

  try {
    await db().runTransaction(async (transaction) => {
      const [userSnapshot, lineSnapshot, lineUsersSnapshot] = await Promise.all([
        transaction.get(userRef),
        transaction.get(lineRef),
        transaction.get(lineUsersQuery)
      ]);
      const mappedUid = lineSnapshot.exists ? String(lineSnapshot.data()?.uid || "") : "";
      const matchedUids = [...new Set(lineUsersSnapshot.docs.map((snapshot) => snapshot.id))];
      if ((mappedUid && mappedUid !== uid) || matchedUids.some((matchedUid) => matchedUid !== uid)) {
        failure = { code: "already-exists", message: "このLINEアカウントは既に使用されています" };
        return;
      }
      if (matchedUids.length > 1) {
        failure = { code: "failed-precondition", message: "LINE連携情報に不整合があります。サポートにお問い合わせください。" };
        return;
      }
      const currentLineUserId = String(userSnapshot.data()?.lineUserId || "");
      if (currentLineUserId && currentLineUserId !== userId) {
        failure = { code: "failed-precondition", message: "このアカウントには別のLINEアカウントが既に連携されています。" };
        return;
      }
      const patch = lineFirestorePatch(userId, displayName, pictureUrl);
      if (!userSnapshot.exists) {
        patch.profile = {
          nickname: displayName || "LINEユーザー",
          ...(pictureUrl ? {
            photoURL: pictureUrl,
            photo: pictureUrl,
            photoUpdatedAt: FV().serverTimestamp()
          } : {})
        };
      }
      transaction.set(userRef, patch, { merge: true });
      transaction.set(lineRef, { uid, updatedAt: FV().serverTimestamp() }, { merge: true });
      transaction.set(lineBadgeRef, {
        uid,
        lineLinked: true,
        updatedAt: FV().serverTimestamp()
      }, { merge: true });
    });
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("linkWithLineProfile transaction failed:", error?.stack || error);
    const detail = String(error?.message || "unknown").replace(/\s+/g, " ").slice(0, 140);
    throw new HttpsError("internal", `連携処理に失敗しました: ${detail}`);
  }
  if (failure) throw new HttpsError(failure.code, failure.message);
  return {
    uid,
    lineUserId: userId,
    lineDisplayName: displayName,
    linePictureUrl: pictureUrl
  };
}

const lineCallOptions = {
  region: "asia-northeast1",
  cors: true,
  secrets: [LINE_CHANNEL_ID, LINE_CHANNEL_SECRET]
};

function rethrowLineCallError(error, label) {
  if (error instanceof HttpsError) throw error;
  console.error(`${label} failed:`, error?.stack || error);
  const detail = String(error?.message || "unknown").replace(/\s+/g, " ").slice(0, 160);
  throw new HttpsError("internal", detail);
}

exports.authWithLine = onCall(lineCallOptions, async (request) => {
  try {
    await assertLineAuthRateLimit(request, "authWithLine");
    const profile = await fetchLineProfile(request);
    return await loginWithLineProfile(request, profile);
  } catch (error) {
    rethrowLineCallError(error, "authWithLine");
  }
});

exports.linkLineAccount = onCall(lineCallOptions, async (request) => {
  try {
    await assertLineAuthRateLimit(request, "linkLineAccount");
    const profile = await fetchLineProfile(request);
    return await linkWithLineProfile(request, profile);
  } catch (error) {
    rethrowLineCallError(error, "linkLineAccount");
  }
});

/**
 * Unified entry (same shape as exchangeXToken): mode "login" | "link".
 * Frontend currently calls authWithLine / linkLineAccount; this stays available too.
 */
exports.exchangeLineToken = onCall(lineCallOptions, async (request) => {
  await assertLineAuthRateLimit(request, "exchangeLineToken");
  const mode = request.data?.mode === "link" ? "link" : "login";
  const profile = await fetchLineProfile(request);
  if (mode === "link") return linkWithLineProfile(request, profile);
  return loginWithLineProfile(request, profile);
});
