/**
 * X OAuth 2.0 token exchange — isolated codebase so deploy discovery
 * does not load the large default functions/index.js (10s timeout).
 * Top-level work is kept under ~1s: only requires + defineSecret + onRequest registration.
 */
const { setGlobalOptions } = require("firebase-functions/v2");
const { onRequest } = require("firebase-functions/v2/https");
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

async function assertExchangeXTokenRateLimit(req, uid) {
  const admin = ensureAdmin();
  const forwarded = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || String(req.ip || req.socket?.remoteAddress || "unknown");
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
        const error = new Error("試行が多すぎます。しばらくしてからお試しください。");
        error.status = 429;
        error.code = "resource-exhausted";
        throw error;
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

function fail(status, code, message, detail) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.detail = detail || null;
  return error;
}

function readJsonBody(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string" && req.body.trim()) {
    try { return JSON.parse(req.body); } catch (_) { return {}; }
  }
  return {};
}

async function exchangeXAuthorizationCode(code, codeVerifier, redirectUri) {
  const clientSecret = String(X_CLIENT_SECRET.value() || "").trim();
  const form = {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
    client_id: X_OAUTH_CLIENT_ID
  };
  async function requestToken(confidential) {
    const headers = { "Content-Type": "application/x-www-form-urlencoded" };
    if (confidential) {
      headers.Authorization = `Basic ${Buffer.from(`${X_OAUTH_CLIENT_ID}:${clientSecret}`).toString("base64")}`;
    }
    const response = await fetch("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers,
      body: new URLSearchParams(form)
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  }
  let exchanged = await requestToken(false);
  const clientRejected = !exchanged.ok
    && ["invalid_client", "unauthorized_client"].includes(String(exchanged.data?.error || ""));
  if (clientRejected && clientSecret) exchanged = await requestToken(true);
  if (!exchanged.ok || typeof exchanged.data?.access_token !== "string") {
    console.error("X token exchange rejected:", exchanged.status, exchanged.data);
    throw fail(
      401,
      String(exchanged.data?.error || "x-token-exchange-failed"),
      `Xトークン交換に失敗しました（${exchanged.status} ${exchanged.data?.error || "unknown"}）`,
      exchanged.data
    );
  }
  return exchanged.data;
}

// login: 未認証 HTTP で customToken を発行。Callable の 401 を避ける。
// link: body.idToken を検証してから X を連携する。
exports.exchangeXToken = onRequest({
  region: "asia-northeast1",
  cors: true,
  // クライアントは App Check を初期化していない。login は未認証で customToken を返す。
  enforceAppCheck: false,
  invoker: "public",
  secrets: [X_CLIENT_SECRET]
}, async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "POST のみ受け付けます。", code: "method-not-allowed" });
    return;
  }

  try {
    const admin = ensureAdmin();
    const body = readJsonBody(req);
    const mode = body.mode === "link" ? "link" : "login";
    const code = typeof body.code === "string" ? body.code.trim() : "";
    const codeVerifier = typeof body.codeVerifier === "string" ? body.codeVerifier.trim() : "";
    const redirectUri = typeof body.redirectUri === "string" && body.redirectUri.trim()
      ? body.redirectUri.trim()
      : X_OAUTH_REDIRECT_URI;
    if (!code || code.length > 4096 || !codeVerifier || codeVerifier.length > 256) {
      throw fail(400, "invalid-argument", "X認証情報を確認してください。");
    }
    if (redirectUri !== X_OAUTH_REDIRECT_URI) {
      throw fail(400, "redirect-uri-mismatch", "redirectUri が登録済みの Callback URL と一致しません。", {
        expected: X_OAUTH_REDIRECT_URI,
        received: redirectUri
      });
    }

    let linkUid = "";
    if (mode === "link") {
      const idToken = typeof body.idToken === "string" ? body.idToken.trim() : "";
      if (!idToken) throw fail(401, "missing-id-token", "X連携にはログインが必要です。");
      try {
        const decoded = await admin.auth().verifyIdToken(idToken);
        linkUid = decoded.uid;
      } catch (error) {
        console.error("X link idToken rejected:", error?.code || error);
        throw fail(401, error?.code || "invalid-id-token", "ログイン状態を確認できませんでした。", {
          message: error?.message || String(error)
        });
      }
    }

    await assertExchangeXTokenRateLimit(req, linkUid);
    const tokenData = await exchangeXAuthorizationCode(code, codeVerifier, redirectUri);

    let xUserRaw;
    let meData = {};
    try {
      const meResponse = await fetch(
        "https://api.x.com/2/users/me?user.fields=profile_image_url,username,name,public_metrics",
        { headers: { Authorization: `Bearer ${tokenData.access_token}` } }
      );
      meData = await meResponse.json().catch(() => ({}));
      xUserRaw = meData?.data;
      if (!meResponse.ok || typeof xUserRaw?.id !== "string" || !xUserRaw.id.trim()) {
        console.error("X users/me rejected:", meResponse.status, meData);
        throw fail(401, "x-profile-failed", `Xプロフィールを取得できませんでした（${meResponse.status}）`, meData);
      }
    } catch (error) {
      if (error?.code) throw error;
      console.error("X profile request failed:", error?.message || error);
      throw fail(401, "x-profile-failed", "Xプロフィールを取得できませんでした。", { message: error?.message || String(error) });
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
    throw fail(401, "x-user-missing", "Xユーザーを確認できませんでした。");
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
    try {
      const userRef = db().collection("users").doc(linkUid);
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
      res.status(200).json({ success: true, xUser });
      return;
    } catch (error) {
      if (error?.code && error?.status) throw error;
      console.error("X account link failed:", error?.code || error);
      throw fail(500, error?.code || "link-failed", "X連携を完了できませんでした。", { message: error?.message || String(error) });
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
    res.status(200).json({ customToken, xUser });
  } catch (error) {
    if (error?.code && error?.status) throw error;
    console.error("X Firebase custom token creation failed:", error?.code || error);
    throw fail(500, error?.code || "custom-token-failed", "Xログインを完了できませんでした。", { message: error?.message || String(error) });
  }
  } catch (error) {
    const status = Number(error?.status) || 500;
    const code = String(error?.code || "internal");
    const message = String(error?.message || "Xログインを完了できませんでした。");
    console.error("exchangeXToken failed:", status, code, message, error?.detail || "");
    if (!res.headersSent) {
      res.status(status).json({
        error: message,
        code,
        detail: error?.detail || null
      });
    }
  }
});
