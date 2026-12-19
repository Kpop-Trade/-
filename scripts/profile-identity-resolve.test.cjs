"use strict";

/**
 * Mirrors the app profile photo / display-name resolution used by mypage,
 * header drawer avatar, and the side drawer. Keep in sync with js/app-main.js.
 */

function isProfilePhotoSource(value) {
  return typeof value === "string" && value.length < 1500000 &&
    (/^https?:\/\/\S+$/i.test(value) ||
      /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value));
}

function getFirestoreProfilePhoto(data, currentUser) {
  const profile = data?.profile && typeof data.profile === "object" ? data.profile : {};
  if (profile.photoUpdatedAt) {
    if (isProfilePhotoSource(profile.photo)) return profile.photo;
    if (profile.photo === "" || profile.photo == null) return "";
  }
  const canonical = [profile.photo, data?.photo].find(isProfilePhotoSource);
  if (canonical) return canonical;
  const aliases = ["avatar", "avatarUrl", "avatarURL", "icon", "iconUrl", "iconURL", "image", "imageUrl", "imageURL", "profilePhoto", "profileImage", "photoUrl", "photoURL"];
  const authPhoto = currentUser?.photoURL || "";
  const providerPhotos = new Set(
    [authPhoto, ...(Array.isArray(currentUser?.providerData) ? currentUser.providerData.map((p) => p?.photoURL) : [])]
      .filter(isProfilePhotoSource)
  );
  const aliasCandidates = [profile, data || {}]
    .flatMap((source) => aliases.map((field) => source[field]))
    .filter(isProfilePhotoSource)
    .filter((photo) => !providerPhotos.has(photo));
  return aliasCandidates[0] || null;
}

function resolveMyProfilePhoto({ currentUser, profileDataUid, userData }) {
  if (!currentUser) return "";
  const hasProfileObject = !!(userData?.profile && typeof userData.profile === "object" && Object.keys(userData.profile).length);
  const hasDoc = !!(userData?.firestoreDocument && typeof userData.firestoreDocument === "object");
  const owned = (profileDataUid === currentUser.uid || hasDoc || hasProfileObject)
    ? (userData.firestoreDocument || { profile: userData.profile || {} })
    : null;
  if (owned) {
    const stored = getFirestoreProfilePhoto(owned, currentUser);
    if (stored !== null) return stored;
    return "";
  }
  return isProfilePhotoSource(currentUser.photoURL) ? currentUser.photoURL : "";
}

function resolveMyDisplayName({ currentUser, profileDataUid, userData }) {
  if (!currentUser) return "匿名ファン";
  const PLACEHOLDER = new Set(["匿名ファン", "ゲスト", "ユーザー", "名無し", "名無しユーザー"]);
  const usable = (v) => {
    const name = String(v || "").trim();
    return !!name && !PLACEHOLDER.has(name);
  };
  const read = (data, fields) => {
    const profile = data?.profile && typeof data.profile === "object" ? data.profile : {};
    for (const field of fields) {
      for (const source of [profile, data || {}]) {
        if (usable(source?.[field])) return String(source[field]).trim();
      }
    }
    return "";
  };
  const hasProfileObject = !!(userData?.profile && typeof userData.profile === "object" && Object.keys(userData.profile).length);
  const hasDoc = !!(userData?.firestoreDocument && typeof userData.firestoreDocument === "object");
  const owned = profileDataUid === currentUser.uid || hasDoc || hasProfileObject;
  if (owned) {
    const sources = [userData.firestoreDocument || {}, { profile: userData.profile || {} }, userData];
    for (const data of sources) {
      const nick = read(data, ["nickname", "nickName", "username", "userName", "user_name"]);
      if (nick) return nick;
    }
    for (const data of sources) {
      const name = read(data, ["displayName", "display_name", "fullName"]);
      if (name) return name;
    }
    return "匿名ファン";
  }
  return usable(currentUser.displayName) ? String(currentUser.displayName).trim() : "匿名ファン";
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const googlePhoto = "https://lh3.googleusercontent.com/a/google-old";
const appPhoto = "https://firebasestorage.googleapis.com/v0/b/x/o/app-new.jpg";
const staleAlias = "https://example.com/stale-avatar.jpg";
const user = { uid: "u1", photoURL: googlePhoto, displayName: "Google Name", providerData: [{ photoURL: googlePhoto, displayName: "Google Name" }] };

// App photo wins over Google Auth and stale alias
{
  const photo = resolveMyProfilePhoto({
    currentUser: user,
    profileDataUid: "u1",
    userData: {
      profile: { photo: appPhoto, avatarUrl: staleAlias, photoURL: googlePhoto, photoUpdatedAt: { seconds: 1 } },
      firestoreDocument: { profile: { photo: appPhoto, avatarUrl: staleAlias, photoURL: googlePhoto, photoUpdatedAt: { seconds: 1 } } }
    }
  });
  assert(photo === appPhoto, `expected app photo, got ${photo}`);
}

// Explicit clear → empty (initials), never Google
{
  const photo = resolveMyProfilePhoto({
    currentUser: user,
    profileDataUid: "u1",
    userData: {
      profile: { photo: "", photoUpdatedAt: { seconds: 1 } },
      firestoreDocument: { profile: { photo: "", photoUpdatedAt: { seconds: 1 } } }
    }
  });
  assert(photo === "", `expected cleared photo, got ${JSON.stringify(photo)}`);
}

// Loaded profile without photo → empty, not Google
{
  const photo = resolveMyProfilePhoto({
    currentUser: user,
    profileDataUid: "u1",
    userData: {
      profile: { nickname: "Fan" },
      firestoreDocument: { profile: { nickname: "Fan" } }
    }
  });
  assert(photo === "", `expected no auth fallback after profile load, got ${photo}`);
}

// Nickname from app beats Google displayName
{
  const name = resolveMyDisplayName({
    currentUser: user,
    profileDataUid: "u1",
    userData: {
      profile: { nickname: "マイバイアス", displayName: "Google Name" },
      firestoreDocument: { profile: { nickname: "マイバイアス", displayName: "Google Name" } }
    }
  });
  assert(name === "マイバイアス", `expected app nickname, got ${name}`);
}

// Canonical profile.photo beats stale avatarUrl even without photoUpdatedAt
{
  const photo = getFirestoreProfilePhoto({
    profile: { photo: appPhoto, avatarUrl: staleAlias, photoURL: googlePhoto }
  }, user);
  assert(photo === appPhoto, `expected canonical photo over alias, got ${photo}`);
}

console.log("profile-identity-resolve.test.cjs: ok");
