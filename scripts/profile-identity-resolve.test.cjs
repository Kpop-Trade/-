"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "profile-identity.js"), "utf8");
const store = new Map();
const sandbox = {
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value))
  },
  userData: null
};
sandbox.globalThis = sandbox;
vm.runInNewContext(source, sandbox);
const identity = sandbox.MyBiasProfileIdentity;

const googlePhoto = "https://lh3.googleusercontent.com/a/google-old";
const appPhoto = "https://firebasestorage.googleapis.com/v0/b/x/o/app-new.jpg";
const user = {
  uid: "u1",
  photoURL: googlePhoto,
  displayName: "Google Name",
  providerData: [{ photoURL: googlePhoto, displayName: "Google Name" }]
};

// Before Firestore/cache is ready, do not flash Google photo or the previous Auth name.
sandbox.userData = { profile: {} };
assert.strictEqual(identity.resolvePhoto(user, { profile: {} }), "");
assert.strictEqual(identity.resolveDisplayName(user, { profile: {} }), "");

// Shared Firestore profile wins even when the caller still has an empty local copy.
sandbox.userData = {
  profile: { nickname: "マイバイアス", photo: appPhoto },
  firestoreDocument: { profile: { nickname: "マイバイアス", photo: appPhoto } }
};
assert.strictEqual(identity.resolvePhoto(user, { profile: {} }), appPhoto);
assert.strictEqual(identity.resolveDisplayName(user, { profile: {} }), "マイバイアス");

// App nickname beats a stale Firestore displayName copied from Google.
sandbox.userData = {
  profile: { nickname: "マイバイアス", displayName: "Google Name" },
  firestoreDocument: { profile: { nickname: "マイバイアス", displayName: "Google Name" } }
};
assert.strictEqual(identity.resolveDisplayName(user, sandbox.userData), "マイバイアス");

// Canonical app photo beats a stale Google alias.
sandbox.userData = {
  profile: { photo: appPhoto, avatarUrl: googlePhoto, photoURL: googlePhoto, photoUpdatedAt: { seconds: 1 } },
  firestoreDocument: { profile: { photo: appPhoto, avatarUrl: googlePhoto, photoURL: googlePhoto, photoUpdatedAt: { seconds: 1 } } }
};
assert.strictEqual(identity.resolvePhoto(user, sandbox.userData), appPhoto);

// Explicit clear stays empty and does not restore the Google photo.
sandbox.userData = {
  profile: { photo: "", photoUpdatedAt: { seconds: 1 } },
  firestoreDocument: { profile: { photo: "", photoUpdatedAt: { seconds: 1 } } }
};
assert.strictEqual(identity.resolvePhoto(user, sandbox.userData), "");

// Loaded profile with no photo may fall back to Auth.
sandbox.userData = {
  profile: { nickname: "Fan" },
  firestoreDocument: { profile: { nickname: "Fan" } }
};
assert.strictEqual(identity.resolvePhoto(user, sandbox.userData), googlePhoto);

// Cache fills the gap before Firestore arrives, without using Auth.
sandbox.userData = { profile: {} };
store.set("illit_profile_cache_u1", JSON.stringify({
  profile: { nickname: "キャッシュ名", photo: appPhoto }
}));
assert.strictEqual(identity.resolveDisplayName(user, { profile: {} }), "キャッシュ名");
assert.strictEqual(identity.resolvePhoto(user, { profile: {} }), appPhoto);

// Saving publishes onto the shared window.userData object the drawer reads.
sandbox.userData = { profile: { nickname: "旧名" }, firestoreDocument: { profile: { nickname: "旧名" } } };
identity.publishSharedProfile({ profile: { nickname: "新名", photo: appPhoto } });
assert.strictEqual(sandbox.userData.profile.nickname, "新名");
assert.strictEqual(identity.resolveDisplayName(user, sandbox.userData), "新名");
assert.strictEqual(identity.resolvePhoto(user, sandbox.userData), appPhoto);

console.log("profile-identity-resolve.test.cjs: ok");
