const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const context = { window: {}, Blob, atob };
vm.runInNewContext(fs.readFileSync("js/listing-persist.js", "utf8"), context);
const listingPersist = context.window.ListingPersist;

test("back-photo Firestore records keep only one URL field", () => {
  const image = "data:image/jpeg;base64,abcdefghijklmnopqrstuvwxyz0123456789";
  const [back] = listingPersist.listingBackDocs([{ back: image }]);
  assert.equal(back.url, image);
  assert.equal(Object.hasOwn(back, "data"), false);
});

test("back photos upload to a distinct Storage path", async () => {
  let uploadedPath = "";
  const url = await listingPersist.uploadListingImage({
    storage: {},
    storageRef: (_storage, path) => path,
    uploadBytes: async (path) => { uploadedPath = path; },
    getDownloadURL: async () => "https://storage.example/back.jpg",
    uid: "user-1",
    postId: "post-1",
    index: 2,
    source: "data:image/jpeg;base64,abcdefghijklmnopqrstuvwxyz0123456789",
    kind: "back"
  });
  assert.equal(uploadedPath, "listing-photos/user-1/post-1/back_2.jpg");
  assert.equal(url, "https://storage.example/back.jpg");
});
