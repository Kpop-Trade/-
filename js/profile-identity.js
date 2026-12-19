(function (root) {
  "use strict";

  const PLACEHOLDER_NAMES = new Set(["匿名ファン", "ゲスト", "ユーザー", "名無し", "名無しユーザー"]);
  const NICKNAME_FIELDS = ["nickname", "nickName", "username", "userName", "user_name"];
  const DISPLAY_FIELDS = ["displayName", "display_name", "fullName"];
  const PHOTO_ALIASES = ["avatar", "avatarUrl", "avatarURL", "icon", "iconUrl", "iconURL", "image", "imageUrl", "imageURL", "profilePhoto", "profileImage", "photoUrl", "photoURL"];

  function isPhotoSource(value) {
    return typeof value === "string" && value.length > 0 && value.length < 1500000 &&
      (/^https?:\/\/\S+$/i.test(value) ||
        /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value) ||
        /^data:image\/jpeg;base64,/i.test(value));
  }

  function usableName(value) {
    const name = String(value || "").trim();
    return !!name && !PLACEHOLDER_NAMES.has(name);
  }

  function profileOf(data) {
    return data?.profile && typeof data.profile === "object" ? data.profile : {};
  }

  function hasProfilePayload(data) {
    if (!data || typeof data !== "object") return false;
    const doc = data.firestoreDocument;
    if (doc && typeof doc === "object" && Object.keys(doc).length > 0) return true;
    const profile = data.profile;
    if (profile && typeof profile === "object" && Object.keys(profile).length > 0) return true;
    return usableName(data.nickname) || usableName(data.displayName) || isPhotoSource(data.photo) || isPhotoSource(data.avatarUrl);
  }

  function readCache(uid) {
    if (!uid) return null;
    try {
      const raw = root.localStorage?.getItem("illit_profile_cache_" + uid);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (!cached || typeof cached !== "object") return null;
      const profile = cached.profile && typeof cached.profile === "object" ? cached.profile : {};
      return {
        nickname: cached.nickname || profile.nickname || "",
        displayName: cached.displayName || "",
        avatarUrl: cached.avatarUrl || "",
        photo: cached.photo || "",
        photoURL: cached.photoURL || "",
        xUsername: cached.xUsername || "",
        profile,
        firestoreDocument: {
          ...cached,
          profile
        }
      };
    } catch (_) {
      return null;
    }
  }

  function identitySources(user, localData) {
    const sources = [];
    const shared = root.userData;
    if (hasProfilePayload(localData)) sources.push(localData);
    if (shared && shared !== localData && hasProfilePayload(shared)) sources.push(shared);
    const cached = readCache(user?.uid);
    if (cached && hasProfilePayload(cached)) sources.push(cached);
    return sources;
  }

  function readName(data, fields) {
    const profile = profileOf(data);
    const bag = [profile, data || {}];
    for (const field of fields) {
      for (const source of bag) {
        if (usableName(source?.[field])) return String(source[field]).trim();
      }
    }
    return "";
  }

  function authName(user) {
    const providers = Array.isArray(user?.providerData) ? user.providerData : [];
    const names = [user?.displayName, ...providers.map((provider) => provider?.displayName)];
    const found = names.find(usableName);
    return found ? String(found).trim() : "";
  }

  function authPhoto(user) {
    const providers = Array.isArray(user?.providerData) ? user.providerData : [];
    return [user?.photoURL, ...providers.map((provider) => provider?.photoURL)].find(isPhotoSource) || "";
  }

  function providerPhotoSet(user) {
    const providers = Array.isArray(user?.providerData) ? user.providerData : [];
    return new Set(
      [user?.photoURL, ...providers.map((provider) => provider?.photoURL)].filter(isPhotoSource)
    );
  }

  function firestorePhoto(data, user) {
    const profile = profileOf(data);
    if (profile.photoUpdatedAt) {
      if (isPhotoSource(profile.photo)) return profile.photo;
      if (profile.photo === "" || profile.photo == null) return "";
    }
    const canonical = [profile.photo, data?.photo].find(isPhotoSource);
    if (canonical) return canonical;
    const blocked = providerPhotoSet(user);
    const alias = [profile, data || {}]
      .flatMap((source) => PHOTO_ALIASES.map((field) => source?.[field]))
      .find((photo) => isPhotoSource(photo) && !blocked.has(photo));
    if (alias) return alias;
    // Firestore stored the provider photo itself. Treat that as unset so a newer
    // app photo in another field can still win; Auth is only the final fallback.
    return null;
  }

  function primarySource(user, localData) {
    return identitySources(user, localData)[0] || null;
  }

  function resolveDisplayName(user, localData) {
    if (!user) return "匿名ファン";
    const data = primarySource(user, localData);
    if (!data) return "";
    const nick = readName(data, NICKNAME_FIELDS) || readName(data.firestoreDocument, NICKNAME_FIELDS);
    if (nick) return nick;
    const stored = readName(data, DISPLAY_FIELDS) || readName(data.firestoreDocument, DISPLAY_FIELDS);
    if (stored) return stored;
    const named = readName(data, ["name"]) || readName(data.firestoreDocument, ["name"]);
    if (named) return named;
    return authName(user) || "匿名ファン";
  }

  function resolvePhoto(user, localData) {
    if (!user) return "";
    const data = primarySource(user, localData);
    if (!data) return "";
    const doc = data.firestoreDocument && typeof data.firestoreDocument === "object" ? data.firestoreDocument : data;
    const stored = firestorePhoto(doc, user);
    if (stored !== null) return stored;
    if (doc !== data) {
      const nested = firestorePhoto(data, user);
      if (nested !== null) return nested;
    }
    return authPhoto(user);
  }

  function publishSharedProfile(patch) {
    if (!patch || typeof patch !== "object") return;
    const target = root.userData && typeof root.userData === "object" ? root.userData : {};
    if (patch.profile && typeof patch.profile === "object") {
      target.profile = { ...(target.profile || {}), ...patch.profile };
    }
    target.firestoreDocument = {
      ...(target.firestoreDocument || {}),
      ...patch,
      profile: target.profile || patch.profile || {}
    };
    root.userData = target;
  }

  root.MyBiasProfileIdentity = {
    isPhotoSource,
    hasProfilePayload,
    readCache,
    resolveDisplayName,
    resolvePhoto,
    publishSharedProfile
  };
})(typeof window !== "undefined" ? window : globalThis);
