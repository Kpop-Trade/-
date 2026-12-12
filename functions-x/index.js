/**
 * X OAuth 2.0 token exchange — isolated codebase so deploy discovery
 * does not load the large default functions/index.js (10s timeout).
 * Top-level work is kept under ~1s: only requires + defineSecret + onCall registration.
 */
const { setGlobalOptions } = require("firebase-functions/v2");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { createHash } = require("crypto");

setGlobalOptions({ region: "asia-northeast1", maxInstances: 10 });

const X_CLIENT_SECRET = defineSecret("X_CLIENT_SECRET");
const X_OAUTH_CLIENT_ID = "Q0VFSWtMa2ZBazNTMUpnYnNXR2Y6MTpjaQ";
const X_OAUTH_REDIRECT_URI = "https://mybias.jp/x-callback.html";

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

function normalizeFollowersCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

async function assertExchangeXTokenRateLimit(request) {
  const admin = ensureAdmin();
  const uid = typeof request.auth?.uid === "string" ? request.auth.uid : "";
  const forwarded = String(request.rawRequest?.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || String(request.rawRequest?.ip || request.rawRequest?.socket?.remoteAddress || "unknown");
  const bucketKey = createHash("sha256")
    .update(uid ? `uid:${uid}` : `ip:${ip}`)
    .digest("hex")
    .slice(0, 40);
  const ref = db().collection("rateLimits").doc(`exchangeXToken_${bucketKey}`);
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxAttempts = 5;
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? (snap.data() || {}) : {};
    const windowStart = Number(data.windowStart) || 0;
    const count = Number(data.count) || 0;
    if (now - windowStart < windowMs) {
      if (count >= maxAttempts) {
        throw new HttpsError("resource-exhausted", "試行が多すぎます。しばらくしてからお試しください。");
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
}

// login: 未認証で customToken を発行（クライアントは無効 ID トークンを付けないこと）
// link: ログイン済みユーザーの有効 ID トークン必須
exports.exchangeXToken = onCall({
  region: "asia-northeast1",
  cors: true,
  invoker: "public",
  // 未ログインの X ログインを 401 で止めない。App Check はクライアント未初期化。
  enforceAppCheck: false,
  secrets: [X_CLIENT_SECRET]
}, async (request) => {
  const admin = ensureAdmin();
  await assertExchangeXTokenRateLimit(request);

  const mode = request.data?.mode === "link" ? "link" : "login";
  const code = typeof request.data?.code === "string" ? request.data.code.trim() : "";
  const codeVerifier = typeof request.data?.codeVerifier === "string" ? request.data.codeVerifier.trim() : "";
  if (!code || code.length > 4096 || !codeVerifier || codeVerifier.length > 256) {
    throw new HttpsError("invalid-argument", "X認証情報を確認してください。");
  }
  // login は request.auth なしで続行。link のみ認証必須。
  // （不正トークンは Functions プロトコル層で弾かれるため、クライアント側で除去する）
  if (mode === "link" && !request.auth?.uid) {
    throw new HttpsError("unauthenticated", "X連携にはログインが必要です。");
  }
  if (mode === "login" && request.auth?.uid) {
    // 付いていても害はないが、ログインフローは customToken サインイン前提
    console.info("exchangeXToken login called with existing auth uid:", request.auth.uid);
  }

  const clientSecret = String(X_CLIENT_SECRET.value() || "").trim();
  const tokenBody = {
    grant_type: "authorization_code",
    code,
    redirect_uri: X_OAUTH_REDIRECT_URI,
    code_verifier: codeVerifier,
    client_id: X_OAUTH_CLIENT_ID
  };

  async function requestXToken(useConfidentialClient) {
    const headers = { "Content-Type": "application/x-www-form-urlencoded" };
    if (useConfidentialClient) {
      headers.Authorization = `Basic ${Buffer.from(`${X_OAUTH_CLIENT_ID}:${clientSecret}`).toString("base64")}`;
    }
    const tokenResponse = await fetch("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers,
      body: new URLSearchParams(tokenBody)
    });
    const data = await tokenResponse.json().catch(() => ({}));
    return { ok: tokenResponse.ok, status: tokenResponse.status, data };
  }

  let tokenData;
  try {
    // Public client は client_id を body に入れ、secret は送らない。
    // Confidential client だけ Basic 認証。先に public で試し、invalid_client のときだけ confidential に切り替える。
    let exchanged = await requestXToken(false);
    const clientRejected = !exchanged.ok && ["invalid_client", "unauthorized_client"].includes(String(exchanged.data?.error || ""));
    if (clientRejected && clientSecret) {
      exchanged = await requestXToken(true);
    }
    tokenData = exchanged.data;
    if (!exchanged.ok || typeof tokenData?.access_token !== "string") {
      console.warn("X token exchange rejected:", exchanged.status, tokenData?.error || "unknown");
      throw new Error("token exchange failed");
    }
  } catch (error) {
    console.warn("X token exchange failed:", error?.message || error);
    throw new HttpsError("unauthenticated", "X認証を完了できませんでした。もう一度お試しください。");
  }

  let xUserRaw;
  try {
    const meResponse = await fetch(
      "https://api.x.com/2/users/me?user.fields=profile_image_url,username,name,public_metrics",
      { headers: { Authorization: `Bearer ${tokenData.access_token}` } }
    );
    const meData = await meResponse.json().catch(() => ({}));
    xUserRaw = meData?.data;
    if (!meResponse.ok || typeof xUserRaw?.id !== "string" || !xUserRaw.id.trim()) {
      console.warn("X users/me rejected:", meResponse.status, meData?.detail || meData?.title || "unknown");
      throw new Error("profile request failed");
    }
  } catch (error) {
    console.warn("X profile request failed:", error?.message || error);
    throw new HttpsError("unauthenticated", "Xプロフィールを取得できませんでした。");
  }

  const followersCount = normalizeFollowersCount(xUserRaw.public_metrics?.followers_count ?? 0);
  const xUser = {
    id: String(xUserRaw.id).trim(),
    username: String(xUserRaw.username || "").trim().replace(/^@+/, "").slice(0, 80),
    name: String(xUserRaw.name || "").trim().slice(0, 80),
    profile_image_url: /^https:\/\//i.test(String(xUserRaw.profile_image_url || ""))
      ? String(xUserRaw.profile_image_url).slice(0, 2000)
      : "",
    followersCount
  };
  if (!xUser.id) {
    throw new HttpsError("unauthenticated", "Xユーザーを確認できませんでした。");
  }

  const xProfilePatch = {
    xId: xUser.id,
    xUsername: xUser.username,
    xName: xUser.name,
    xAvatar: xUser.profile_image_url,
    xFollowersCount: followersCount,
    twitter: xUser.username || xUser.id
  };
  const xTopLevelPatch = {
    xId: xUser.id,
    xUsername: xUser.username,
    xName: xUser.name,
    xAvatar: xUser.profile_image_url,
    xFollowersCount: followersCount
  };

  if (mode === "link") {
    const uid = request.auth.uid;
    try {
      const userRef = db().collection("users").doc(uid);
      await db().runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        const data = snap.exists ? (snap.data() || {}) : {};
        const currentProfile = data.profile && typeof data.profile === "object" ? data.profile : {};
        tx.set(userRef, {
          ...xTopLevelPatch,
          profile: {
            ...currentProfile,
            ...xProfilePatch
          },
          updatedAt: FV().serverTimestamp()
        }, { merge: true });
      });
      return { success: true, xUser };
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      console.error("X account link failed:", error?.code || error);
      throw new HttpsError("internal", "X連携を完了できませんでした。");
    }
  }

  const uid = `x:${xUser.id}`;
  try {
    let firebaseUser;
    try {
      firebaseUser = await admin.auth().getUser(uid);
    } catch (error) {
      if (error?.code !== "auth/user-not-found") throw error;
      firebaseUser = await admin.auth().createUser({
        uid,
        ...(xUser.name ? { displayName: xUser.name } : {}),
        ...(xUser.profile_image_url ? { photoURL: xUser.profile_image_url } : {})
      });
    }
    const authUpdates = {};
    if (xUser.name && !firebaseUser.displayName) authUpdates.displayName = xUser.name;
    if (xUser.profile_image_url && !firebaseUser.photoURL) authUpdates.photoURL = xUser.profile_image_url;
    if (Object.keys(authUpdates).length) await admin.auth().updateUser(uid, authUpdates);

    const userRef = db().collection("users").doc(uid);
    const snap = await userRef.get();
    const currentProfile = snap.exists && snap.data()?.profile && typeof snap.data().profile === "object"
      ? snap.data().profile
      : {};
    await userRef.set({
      ...xTopLevelPatch,
      profile: {
        ...currentProfile,
        ...xProfilePatch,
        ...(xUser.name && !String(currentProfile.nickname || currentProfile.displayName || "").trim()
          ? { nickname: xUser.name }
          : {}),
        ...(xUser.profile_image_url && !String(currentProfile.photoURL || currentProfile.photoUrl || "").trim()
          ? { photoURL: xUser.profile_image_url, photo: xUser.profile_image_url }
          : {})
      },
      updatedAt: FV().serverTimestamp()
    }, { merge: true });

    const customToken = await admin.auth().createCustomToken(uid);
    return { customToken, xUser };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("X Firebase custom token creation failed:", error?.code || error);
    throw new HttpsError("internal", "Xログインを完了できませんでした。");
  }
});
