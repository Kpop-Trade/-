const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");

const source = fs.readFileSync("js/social-feed.js", "utf8")
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*"https:[^"]+";/g, "")
  .replace("export function initializeSocialFeed", "function initializeSocialFeed");
let browser;
after(async () => { if (browser) await browser.close(); });

async function fixture() {
  browser ||= await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  });
  const page = await browser.newPage();
  await page.route("https://social-feed.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: '<section id="mypage-section" class="hidden"></section>' }));
  await page.goto("https://social-feed.test/?feed=dev");
  await page.evaluate((code) => {
    const now = Date.now();
    const common = {
      userId: "owner", username: "owner", displayName: "Owner", groupTag: "ALL",
      memberTag: "", imageUrl: "", binderAttached: false, likesCount: 0,
      commentsCount: 0, bookmarksCount: 0
    };
    const records = [
      { ...common, id: "old", text: "old", createdAt: new Date(now - 10000),
        videoUrl: "https://example.test/video", thumbnailUrl: "https://example.test/thumb",
        videoExpiresAt: now + 800 },
      { ...common, id: "new", text: "new", createdAt: new Date(now) }
    ];
    const uploads = [];
    window.fixture = { records, uploads, saved: null, queries: [] };
    window.fetch = async (url, options) => {
      const body = options.body;
      uploads.push({ url, kind: body.get("kind"), uid: body.get("uid"),
        file: body.get("file"), authorization: options.headers.Authorization });
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { ok: true, json: async () => ({ url: `https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev/${body.get("kind")}` }) };
    };
    const noop = () => {};
    const collection = (_db, ...path) => ({ path: path.join("/") });
    const where = (...args) => ({ type: "where", args });
    const orderBy = (...args) => ({ type: "order", args });
    const query = (ref, ...filters) => ({ ...ref, filters });
    const getDocs = async (q) => {
      window.fixture.queries.push(q);
      if (q.filters?.some((filter) => filter?.type === "where")
          && q.filters?.some((filter) => filter?.type === "order")) {
        throw Object.assign(new Error("index unavailable"), { code: "failed-precondition" });
      }
      return { docs: q.path === "socialPosts" ? records.map((post) => ({ id: post.id, data: () => post })) : [] };
    };
    const auth = { currentUser: { uid: "owner", displayName: "Owner", getIdToken: async () => "mock-token" } };
    const names = ["Timestamp", "collection", "deleteDoc", "doc", "getCountFromServer", "getDoc",
      "getDocs", "limit", "orderBy", "query", "runTransaction", "serverTimestamp", "setDoc",
      "startAfter", "where", "onAuthStateChanged"];
    const values = [{}, collection, noop, () => ({ id: "created" }),
      async () => ({ data: () => ({ count: records.length }) }),
      async () => ({ exists: () => false }), getDocs, noop, orderBy, query, noop, () => new Date(),
      async (_ref, post) => { window.fixture.saved = post; }, noop, where, (_auth, callback) => callback()];
    const initialize = Function(...names, `${code}\nreturn initializeSocialFeed;`)(...values);
    initialize({ db: {}, auth, isAdmin: () => false }).show();
  }, source);
  await page.waitForSelector(".social-feed-post");
  return page;
}

test("header routes DM and My Page to their existing entry points", async () => {
  const page = await fixture();
  try {
    await page.evaluate(() => {
      window.fixture.dmCalls = 0;
      window.fixture.myPageCalls = 0;
      window.openDmModal = () => window.fixture.dmCalls++;
      const button = document.createElement("button");
      button.id = "nav-mypage";
      button.addEventListener("click", () => window.fixture.myPageCalls++);
      document.body.appendChild(button);
    });
    await page.click('[data-action="messages"]');
    await page.click('[data-action="mypage"]');
    assert.deepEqual(await page.evaluate(() => [window.fixture.dmCalls, window.fixture.myPageCalls]), [1, 1]);
  } finally { await page.close(); }
});

test("compresses and uploads images through the worker", async () => {
  const page = await fixture();
  try {
    await page.click('[data-action="compose"]');
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1600;
      canvas.height = 800;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      const files = new DataTransfer();
      files.items.add(new File([blob], "photo.png", { type: "image/png" }));
      const input = document.querySelector('input[name="image"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      document.querySelector("#social-feed-compose-form").requestSubmit();
    });
    await page.waitForFunction(() => window.fixture.saved);
    const result = await page.evaluate(async () => {
      const upload = window.fixture.uploads[0];
      const bitmap = await createImageBitmap(upload.file);
      return {
        kind: upload.kind, uid: upload.uid, authorization: upload.authorization,
        type: upload.file.type, width: bitmap.width, height: bitmap.height,
        imageUrl: window.fixture.saved.imageUrl
      };
    });
    assert.deepEqual(result, {
      kind: "image", uid: "owner", authorization: "Bearer mock-token",
      type: "image/webp", width: 1280, height: 640,
      imageUrl: "https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev/image"
    });
  } finally { await page.close(); }
});

test("expires videos without loading them and sorts profile fallback", async () => {
  const page = await fixture();
  try {
    await page.waitForSelector('[data-media-post-id="old"] .social-feed-expired-video');
    assert.equal(await page.locator('[data-media-post-id="old"] video').count(), 0);
    await page.locator('[data-action="profile"][data-post-id="old"]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-role="profile-posts"] .social-feed-text').length === 2);
    assert.deepEqual(await page.locator('[data-role="profile-posts"] .social-feed-text').allTextContents(), ["new", "old"]);
    assert.equal(await page.locator('[data-role="profile-media"] video').count(), 0);
    assert.equal(await page.evaluate(() => window.fixture.queries.some((q) =>
      q.filters?.some((filter) => filter?.type === "where")
      && !q.filters?.some((filter) => filter?.type === "order"))), true);
  } finally { await page.close(); }
});

test("uploads video thumbnail and video, and blocks duplicate submission", async () => {
  const page = await fixture();
  try {
    await page.click('[data-action="compose"]');
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 540;
      const stream = canvas.captureStream(10);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      const chunks = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.start();
      canvas.getContext("2d").fillRect(0, 0, canvas.width, canvas.height);
      await new Promise((resolve) => setTimeout(resolve, 400));
      await new Promise((resolve) => { recorder.onstop = resolve; recorder.stop(); });
      stream.getTracks().forEach((track) => track.stop());
      const files = new DataTransfer();
      files.items.add(new File(chunks, "video.webm", { type: "video/webm" }));
      const input = document.querySelector('input[name="image"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const form = document.querySelector("#social-feed-compose-form");
      form.requestSubmit();
      form.requestSubmit();
    });
    await page.waitForFunction(() => window.fixture.saved);
    const result = await page.evaluate(async () => {
      const { uploads, saved } = window.fixture;
      const bitmap = await createImageBitmap(uploads[0].file);
      return {
        kinds: uploads.map((item) => item.kind), width: bitmap.width, height: bitmap.height,
        type: uploads[0].file.type, videoUrl: saved.videoUrl, thumbnailUrl: saved.thumbnailUrl,
        remaining: saved.videoExpiresAt - Date.now()
      };
    });
    assert.deepEqual(result.kinds, ["thumb", "video"]);
    assert.deepEqual([result.width, result.height, result.type], [720, 405, "image/webp"]);
    assert.equal(result.videoUrl, "https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev/video");
    assert.equal(result.thumbnailUrl, "https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev/thumb");
    assert.ok(result.remaining > 90 * 86400000 - 10000 && result.remaining <= 90 * 86400000);
  } finally { await page.close(); }
});
