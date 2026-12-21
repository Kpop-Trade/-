const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("js/go-admin-page.js", "utf8");
const start = source.indexOf("async function encodeCampaignImage(");
const end = source.indexOf("\nasync function uploadCampaignImages(", start);
assert.notEqual(start, -1);
assert.notEqual(end, -1);
const functionsSource = source.slice(start, end);

function createImageFunctions(webpSupported) {
  const calls = [];
  let request;
  const canvas = {
    getContext: () => ({ drawImage() {} }),
    toBlob(callback, type, quality) {
      calls.push({ type, quality });
      const actualType = type === "image/webp" && !webpSupported ? "image/png" : type;
      callback(new Blob(["image"], { type: actualType }));
    }
  };
  const document = { createElement: () => canvas };
  const createImageBitmap = async () => ({ width: 1600, height: 800, close() {} });
  const fetch = async (_url, options) => {
    request = options;
    return {
      ok: true,
      json: async () => ({ url: "https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev/campaign" })
    };
  };
  const factory = new Function(
    "ADMIN_UIDS",
    "CAMPAIGN_IMAGE_UPLOAD_WORKER",
    "CAMPAIGN_IMAGE_R2_ORIGIN",
    "auth",
    "document",
    "createImageBitmap",
    "fetch",
    `${functionsSource}\nreturn { encodeCampaignImage, uploadCampaignImage };`
  );
  const imageFunctions = factory(
    new Set(["admin"]),
    "https://upload.example.test",
    "https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev",
    { currentUser: { uid: "admin", getIdToken: async () => "token" } },
    document,
    createImageBitmap,
    fetch
  );
  return { ...imageFunctions, calls, getRequest: () => request };
}

test("falls back to JPEG and uploads a .jpg file when WebP is unavailable", async () => {
  const { uploadCampaignImage, calls, getRequest } = createImageFunctions(false);
  await uploadCampaignImage({ type: "image/png" });

  assert.deepEqual(calls, [
    { type: "image/webp", quality: 0.82 },
    { type: "image/jpeg", quality: 0.84 }
  ]);
  const uploadedFile = getRequest().body.get("file");
  assert.equal(uploadedFile.name, "image.jpg");
  assert.equal(uploadedFile.type, "image/jpeg");
});

test("keeps WebP output and filename when encoding is supported", async () => {
  const { uploadCampaignImage, calls, getRequest } = createImageFunctions(true);
  await uploadCampaignImage({ type: "image/png" });

  assert.deepEqual(calls, [{ type: "image/webp", quality: 0.82 }]);
  const uploadedFile = getRequest().body.get("file");
  assert.equal(uploadedFile.name, "image.webp");
  assert.equal(uploadedFile.type, "image/webp");
});
