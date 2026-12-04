import { getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged, updateProfile } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const SKIP_KEY = "kpop_login_gate_skipped_v2";
const SIGNUP_KEY = "kpop_is_new_signup_flow";
const AUTH_SEEN_KEY = "kpop_last_auth";
const PROFILE_PHOTO = { maxSide: 300, quality: 0.72, maxChars: 90000 };
const JPEG_DATA_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

window.isNewSignupFlow = false;

let profileUid = "";
let profileBusy = false;
let chosenJpeg = null;
let checkingProfile = false;

function skipped() {
  try { return sessionStorage.getItem(SKIP_KEY) === "1"; }
  catch (e) { return false; }
}

function signupFlow() {
  if (window.isNewSignupFlow) return true;
  try {
    if (sessionStorage.getItem(SIGNUP_KEY) === "1") return true;
    const started = Number(localStorage.getItem(SIGNUP_KEY) || 0);
    if (started && Date.now() - started < 30 * 60 * 1000) return true;
  } catch (e) {}
  return false;
}

function setSignupFlow(on) {
  window.isNewSignupFlow = !!on;
  try {
    if (on) {
      sessionStorage.setItem(SIGNUP_KEY, "1");
      localStorage.setItem(SIGNUP_KEY, String(Date.now()));
    } else {
      sessionStorage.removeItem(SIGNUP_KEY);
      localStorage.removeItem(SIGNUP_KEY);
    }
  } catch (e) {}
}

function likelySignedIn() {
  try { return localStorage.getItem(AUTH_SEEN_KEY) === "1"; }
  catch (e) { return false; }
}

function rememberAuth(user) {
  try { localStorage.setItem(AUTH_SEEN_KEY, user ? "1" : "0"); }
  catch (e) {}
}

function cleanName(value) {
  return String(value || "").replace(/\u3000/g, " ").trim();
}

function isJpegData(value) {
  return typeof value === "string" && value.length < 1000000 && JPEG_DATA_RE.test(value);
}

function isProfilePhotoSource(value) {
  return typeof value === "string" && value.length < 1500000 &&
    (isJpegData(value) ||
      /^https?:\/\/\S+$/i.test(value) ||
      /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value));
}

function getFirestoreProfilePhoto(data, user) {
  const profile = data && data.profile && typeof data.profile === "object" ? data.profile : {};
  if (profile.photoUpdatedAt) {
    return isProfilePhotoSource(profile.photo) ? profile.photo : "";
  }
  const aliases = ["avatar", "avatarUrl", "avatarURL", "icon", "iconUrl", "iconURL", "image", "imageUrl", "imageURL", "profilePhoto", "profileImage", "photoUrl", "photoURL"];
  const explicitCandidates = [profile, data || {}]
    .flatMap(source => aliases.map(field => source[field]))
    .filter(isProfilePhotoSource);
  const photoCandidates = [profile.photo, data && data.photo].filter(isProfilePhotoSource);
  const authPhoto = user && user.photoURL;
  return explicitCandidates.find(photo => photo !== authPhoto) ||
    photoCandidates.find(photo => photo !== authPhoto) ||
    explicitCandidates[0] || photoCandidates[0] || null;
}

function getFirestoreProfileName(data) {
  const profile = data && data.profile && typeof data.profile === "object" ? data.profile : {};
  const fields = ["nickname", "nickName", "username", "userName", "user_name", "displayName", "display_name", "name", "fullName"];
  const candidates = [profile, data || {}]
    .flatMap(source => fields.map(field => source[field]))
    .filter(value => typeof value === "string" && value.trim())
    .map(value => value.trim());
  return candidates[0] || "";
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("image"));
      img.onload = () => resolve(img);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function compressFromImage(img, opt) {
  let maxSide = opt.maxSide;
  let quality = opt.quality;
  for (let i = 0; i < 7; i++) {
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL("image/jpeg", quality);
    if (out.length < opt.maxChars) return out;
    maxSide = Math.round(maxSide * 0.8);
    quality = Math.max(0.4, quality - 0.07);
  }
  throw new Error("画像大");
}

function ensureStyle() {
  if (document.getElementById("guest-login-screen-style")) return;
  const style = document.createElement("style");
  style.id = "guest-login-screen-style";
  style.textContent = `
    #guest-login-screen, #signup-profile-screen {
      position: fixed;
      inset: 0;
      z-index: 1000000 !important;
      display: flex;
      flex-direction: column;
      align-items: center;
      box-sizing: border-box;
      overflow-y: auto;
      background: #f5f5f5;
      padding: calc(36px + env(safe-area-inset-top)) 16px calc(28px + env(safe-area-inset-bottom));
      font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", Meiryo, sans-serif;
      -webkit-font-smoothing: antialiased;
      color: #222;
    }
    #signup-profile-screen { z-index: 1000001 !important; }
    #guest-login-screen[hidden], #signup-profile-screen[hidden] { display: none !important; }
    #guest-login-screen .gl-logo, #signup-profile-screen .sp-logo {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      margin: 8px 0 28px;
      text-align: center;
    }
    #guest-login-screen .gl-logo img, #signup-profile-screen .sp-logo img {
      width: 72px;
      height: 72px;
      border-radius: 18px;
      display: block;
    }
    #guest-login-screen .gl-word, #signup-profile-screen .sp-word {
      margin: 0;
      color: #111111;
      font-size: 32px;
      font-weight: 800;
      letter-spacing: -0.03em;
      line-height: 1.15;
    }
    #signup-profile-screen .sp-word { font-size: 26px; }
    #guest-login-screen .gl-card, #signup-profile-screen .sp-card {
      width: 100%;
      max-width: 400px;
      box-sizing: border-box;
      background: #ffffff;
      border-radius: 12px;
      padding: 28px 20px 22px;
    }
    #guest-login-screen .gl-lead, #signup-profile-screen .sp-lead {
      margin: 0 0 14px;
      text-align: center;
      color: #8d8d8d;
      font-size: 13px;
      font-weight: 400;
      line-height: 1.5;
    }
    #signup-profile-screen .sp-lead { margin: -12px 0 18px; max-width: 400px; }
    #guest-login-screen .gl-register, #signup-profile-screen .sp-submit {
      appearance: none;
      -webkit-appearance: none;
      width: 100%;
      box-sizing: border-box;
      margin: 0;
      border: 0;
      border-radius: 8px;
      background: #0099e8;
      color: #ffffff;
      font-size: 16px;
      font-weight: 700;
      line-height: 1.2;
      padding: 15px 16px;
      cursor: pointer;
    }
    #guest-login-screen .gl-register:active, #signup-profile-screen .sp-submit:active { filter: brightness(0.96); }
    #signup-profile-screen .sp-submit:disabled { opacity: 0.65; cursor: default; }
    #guest-login-screen .gl-divider {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 28px 0 18px;
      color: #222222;
      font-size: 14px;
      font-weight: 700;
      white-space: nowrap;
    }
    #guest-login-screen .gl-divider::before,
    #guest-login-screen .gl-divider::after {
      content: "";
      flex: 1 1 auto;
      height: 1px;
      background: #e3e3e3;
    }
    #guest-login-screen .gl-google {
      appearance: none;
      -webkit-appearance: none;
      position: relative;
      width: 100%;
      box-sizing: border-box;
      margin: 0;
      min-height: 48px;
      border-radius: 8px;
      border: 1px solid #ccc;
      background: #ffffff;
      color: #222222;
      font-size: 15px;
      font-weight: 500;
      line-height: 1.2;
      padding: 12px 44px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #guest-login-screen .gl-google:active { background: #fafafa; }
    #guest-login-screen .gl-google svg {
      position: absolute;
      left: 14px;
      width: 20px;
      height: 20px;
      display: block;
    }
    #guest-login-screen .gl-skip {
      appearance: none;
      -webkit-appearance: none;
      display: block;
      margin: auto auto 4px;
      padding: 18px 8px 6px;
      border: 0;
      background: transparent;
      color: #8a8a8a;
      font-size: 13px;
      font-weight: 400;
      text-decoration: underline;
      text-underline-offset: 3px;
      cursor: pointer;
    }
    #signup-profile-screen .sp-photo {
      appearance: none;
      -webkit-appearance: none;
      width: 112px;
      height: 112px;
      margin: 0 auto 8px;
      padding: 0;
      border-radius: 50%;
      border: 1px solid #e3e3e3;
      background: #f3f3f3;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      cursor: pointer;
      position: relative;
    }
    #signup-profile-screen .sp-photo img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    #signup-profile-screen .sp-photo svg { width: 54px; height: 54px; display: block; }
    #signup-profile-screen .sp-photo-hint {
      margin: 0 0 18px;
      text-align: center;
      color: #8d8d8d;
      font-size: 12px;
    }
    #signup-profile-screen .sp-label {
      display: block;
      margin: 0 0 8px;
      font-size: 13px;
      font-weight: 700;
      color: #222;
    }
    #signup-profile-screen .sp-input {
      width: 100%;
      box-sizing: border-box;
      margin: 0 0 16px;
      border: 1px solid #ccc;
      border-radius: 8px;
      background: #fff;
      color: #222;
      font-size: 16px;
      line-height: 1.3;
      padding: 14px 12px;
      outline: none;
    }
    #signup-profile-screen .sp-input:focus { border-color: #0099e8; }
    #signup-profile-screen .sp-error {
      min-height: 1.2em;
      margin: 10px 0 0;
      text-align: center;
      color: #d93025;
      font-size: 13px;
    }
    body.guest-login-auth-flow #terms-modal,
    body.guest-login-auth-flow #pwa-modal,
    body.guest-login-auth-flow #xlogin-help-modal,
    body.guest-profile-open #terms-modal,
    body.guest-profile-open #pwa-modal,
    body.guest-profile-open #xlogin-help-modal {
      z-index: 1000002 !important;
    }
  `;
  document.body.appendChild(style);
}

const GOOGLE_ICON = `
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303C33.654 32.657 29.223 36 24 36c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/>
    <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/>
    <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/>
    <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/>
  </svg>`;

const PERSON_ICON = `
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="24" cy="18" r="8" fill="#bdbdbd"/>
    <path fill="#bdbdbd" d="M10 40c1.8-7.2 7.2-11 14-11s12.2 3.8 14 11"/>
  </svg>`;

function ensureScreen() {
  ensureStyle();
  if (document.getElementById("guest-login-screen")) return;
  const root = document.createElement("div");
  root.id = "guest-login-screen";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "guest-login-title");
  root.innerHTML = `
    <div class="gl-logo">
      <img src="./icon-192.png" alt="" width="72" height="72">
      <h1 id="guest-login-title" class="gl-word">K-pop Trade</h1>
    </div>
    <div class="gl-card">
      <p class="gl-lead">アカウントをお持ちでない方はこちら</p>
      <button type="button" class="gl-register" id="guest-login-register">新規会員登録</button>
      <div class="gl-divider">アカウントをお持ちの方</div>
      <button type="button" class="gl-google" id="guest-login-google">
        ${GOOGLE_ICON}
        <span>Googleでログイン</span>
      </button>
    </div>
    <button type="button" class="gl-skip" id="guest-login-skip">スキップして見る</button>
  `;
  document.body.appendChild(root);
  document.getElementById("guest-login-register").addEventListener("click", startRegister);
  document.getElementById("guest-login-google").addEventListener("click", startExistingLogin);
  document.getElementById("guest-login-skip").addEventListener("click", skipScreen);
}

function ensureProfileScreen() {
  ensureStyle();
  if (document.getElementById("signup-profile-screen")) return;
  const root = document.createElement("div");
  root.id = "signup-profile-screen";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "signup-profile-title");
  root.innerHTML = `
    <div class="sp-logo">
      <img src="./icon-192.png" alt="" width="72" height="72">
      <h1 id="signup-profile-title" class="sp-word">プロフィールを設定</h1>
    </div>
    <p class="sp-lead">はじめる前に、写真とユーザー名を登録してください</p>
    <form class="sp-card" id="signup-profile-form">
      <button type="button" class="sp-photo" id="signup-profile-photo" aria-label="プロフィール写真を変更">
        <img id="signup-profile-photo-img" alt="" hidden>
        <span id="signup-profile-photo-fallback">${PERSON_ICON}</span>
      </button>
      <p class="sp-photo-hint">タップして写真を変更</p>
      <label class="sp-label" for="signup-profile-name">ユーザー名</label>
      <input class="sp-input" id="signup-profile-name" name="nickname" type="text" maxlength="30" autocomplete="nickname" placeholder="ユーザー名を入力" required>
      <button type="submit" class="sp-submit" id="signup-profile-submit">この内容で登録してはじめる</button>
      <p class="sp-error" id="signup-profile-error" role="alert"></p>
      <input id="signup-profile-file" type="file" accept="image/*" hidden>
    </form>
  `;
  document.body.appendChild(root);
  document.getElementById("signup-profile-photo").addEventListener("click", () => {
    document.getElementById("signup-profile-file").click();
  });
  document.getElementById("signup-profile-file").addEventListener("change", onPhotoPicked);
  document.getElementById("signup-profile-form").addEventListener("submit", onProfileSubmit);
}

function dismissSplash() {
  const splash = document.getElementById("app-splash-screen");
  if (!splash) return;
  splash.classList.add("is-hiding");
  splash.style.display = "none";
  splash.style.pointerEvents = "none";
}

function screenEl() {
  return document.getElementById("guest-login-screen");
}

function profileEl() {
  return document.getElementById("signup-profile-screen");
}

function showScreen() {
  ensureScreen();
  dismissSplash();
  const el = screenEl();
  el.hidden = false;
  el.setAttribute("aria-hidden", "false");
  document.documentElement.classList.add("guest-login-open");
  document.body.style.overflow = "hidden";
}

function hideScreen() {
  const el = screenEl();
  if (el) {
    el.hidden = true;
    el.setAttribute("aria-hidden", "true");
  }
  document.documentElement.classList.remove("guest-login-open");
  if (!profileEl() || profileEl().hidden) {
    document.body.classList.remove("guest-login-auth-flow");
    document.body.style.overflow = "";
  }
}

function showProfile() {
  ensureProfileScreen();
  dismissSplash();
  const el = profileEl();
  el.hidden = false;
  el.setAttribute("aria-hidden", "false");
  document.body.classList.add("guest-profile-open");
  document.body.style.overflow = "hidden";
}

function hideProfile() {
  const el = profileEl();
  if (el) {
    el.hidden = true;
    el.setAttribute("aria-hidden", "true");
  }
  document.body.classList.remove("guest-profile-open");
  if (!screenEl() || screenEl().hidden) document.body.style.overflow = "";
  profileUid = "";
}

function skipScreen() {
  try { sessionStorage.setItem(SKIP_KEY, "1"); } catch (e) {}
  setSignupFlow(false);
  hideScreen();
}

function startGoogleLogin() {
  document.body.classList.add("guest-login-auth-flow");
  if (typeof window.loginWithGoogle === "function") {
    window.loginWithGoogle();
    return;
  }
  let tries = 0;
  const timer = setInterval(function () {
    tries += 1;
    if (typeof window.loginWithGoogle === "function") {
      clearInterval(timer);
      window.loginWithGoogle();
    } else if (tries > 40) {
      clearInterval(timer);
    }
  }, 150);
}

function startRegister() {
  setSignupFlow(true);
  startGoogleLogin();
}

function startExistingLogin() {
  setSignupFlow(false);
  startGoogleLogin();
}

function setPhotoPreview(url) {
  const img = document.getElementById("signup-profile-photo-img");
  const fallback = document.getElementById("signup-profile-photo-fallback");
  if (!img || !fallback) return;
  if (!url) {
    img.hidden = true;
    img.removeAttribute("src");
    fallback.hidden = false;
    return;
  }
  img.onload = () => {
    img.hidden = false;
    fallback.hidden = true;
  };
  img.onerror = () => {
    img.hidden = true;
    fallback.hidden = false;
  };
  img.src = url;
}

function setProfileError(message) {
  const el = document.getElementById("signup-profile-error");
  if (el) el.textContent = message || "";
}

function openProfile(user, profile, userData = {}) {
  if (profileUid === user.uid && profileEl() && !profileEl().hidden) return;
  ensureProfileScreen();
  profileUid = user.uid;
  profileBusy = false;
  chosenJpeg = null;
  const existingName = getFirestoreProfileName(userData) ||
    cleanName(profile && profile.nickname);
  const preset = existingName || cleanName(user.displayName);
  const input = document.getElementById("signup-profile-name");
  input.value = preset;
  const submit = document.getElementById("signup-profile-submit");
  submit.disabled = false;
  submit.textContent = "この内容で登録してはじめる";
  setProfileError("");
  const existingPhoto = getFirestoreProfilePhoto(userData, user);
  const photoWasCleared = !!(profile && profile.photoUpdatedAt && !existingPhoto);
  setPhotoPreview(photoWasCleared ? "" : (existingPhoto || user.photoURL || ""));
  showProfile();
  hideScreen();
}

async function onPhotoPicked(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = "";
  if (!file || !file.type || file.type.indexOf("image/") !== 0) return;
  try {
    const img = await loadImageFromFile(file);
    const data = compressFromImage(img, PROFILE_PHOTO);
    if (!isJpegData(data)) throw new Error("format");
    chosenJpeg = data;
    setPhotoPreview(data);
    setProfileError("");
  } catch (error) {
    setProfileError("写真を処理できませんでした。別の画像を選んでください。");
  }
}

async function onProfileSubmit(event) {
  event.preventDefault();
  if (profileBusy) return;
  const auth = getAuth(getApp());
  const user = auth.currentUser;
  if (!user) {
    hideProfile();
    showScreen();
    return;
  }
  const nickname = cleanName(document.getElementById("signup-profile-name").value);
  if (!nickname) {
    setProfileError("ユーザー名を入力してください。");
    document.getElementById("signup-profile-name").focus();
    return;
  }
  profileBusy = true;
  const submit = document.getElementById("signup-profile-submit");
  submit.disabled = true;
  submit.textContent = "保存しています…";
  setProfileError("");
  try {
    const db = getFirestore(getApp());
    const ref = doc(db, "users", user.uid);
    const fresh = await getDoc(ref);
    const previousData = fresh.exists() ? fresh.data() : {};
    const prev = previousData.profile && typeof previousData.profile === "object"
      ? previousData.profile
      : {};
    const next = Object.assign({}, prev, { nickname });
    if (isJpegData(chosenJpeg)) {
      next.photo = chosenJpeg;
      next.photoUpdatedAt = serverTimestamp();
    }
    await setDoc(ref, { profile: next, updatedAt: serverTimestamp() }, { merge: true });
    try {
      await updateProfile(user, { displayName: nickname });
    } catch (error) {
      console.warn("updateProfile failed", error);
    }
    window.refreshCurrentProfileUI?.({ ...previousData, profile: next });
    const nameEl = document.getElementById("user-name");
    if (nameEl) nameEl.textContent = nickname;
    setSignupFlow(false);
    hideProfile();
  } catch (error) {
    console.warn("signup profile save failed", error);
    setProfileError("保存できませんでした。通信状況を確認してもう一度お試しください。");
    submit.disabled = false;
    submit.textContent = "この内容で登録してはじめる";
  } finally {
    profileBusy = false;
  }
}

async function maybeShowProfile(user) {
  if (checkingProfile && profileUid === user.uid && profileEl() && !profileEl().hidden) return;
  const signup = signupFlow();
  checkingProfile = true;
  let snap = null;
  let readOk = true;
  try {
    snap = await getDoc(doc(getFirestore(getApp()), "users", user.uid));
  } catch (error) {
    readOk = false;
    console.warn("profile gate read failed", error);
  } finally {
    checkingProfile = false;
  }
  if (!getAuth(getApp()).currentUser || getAuth(getApp()).currentUser.uid !== user.uid) return;
  if (!readOk && !signup) {
    setSignupFlow(false);
    hideProfile();
    return;
  }
  const userData = snap && snap.exists() ? snap.data() : {};
  const profile = userData.profile && typeof userData.profile === "object" ? userData.profile : {};
  const unset = !snap || !snap.exists() || !getFirestoreProfileName(userData);
  if (signup || unset) openProfile(user, profile, userData);
  else {
    setSignupFlow(false);
    hideProfile();
  }
}

function applyAuth(user) {
  rememberAuth(user);
  if (user) {
    hideScreen();
    maybeShowProfile(user);
    return;
  }
  hideProfile();
  if (skipped()) {
    hideScreen();
    return;
  }
  showScreen();
}

function watchAuth(attempt) {
  try {
    const auth = getAuth(getApp());
    onAuthStateChanged(auth, function (user) {
      applyAuth(user);
    });
  } catch (error) {
    if (attempt < 40) setTimeout(function () { watchAuth(attempt + 1); }, 200);
    else console.warn("guest login screen: auth not ready", error);
  }
}

ensureScreen();
ensureProfileScreen();
if (!skipped() && !likelySignedIn()) showScreen();
watchAuth(0);
