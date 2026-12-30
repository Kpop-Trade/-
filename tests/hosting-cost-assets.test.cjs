const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");

test("live card vector fetches no longer bypass the HTTP cache", () => {
  const aiSearch = fs.readFileSync(path.join(root, "ai-search.js"), "utf8");
  const appMain = fs.readFileSync(path.join(root, "js/app-main.js"), "utf8");
  assert.match(aiSearch, /card_vectors\.json\?v=[A-Za-z0-9]+/);
  assert.doesNotMatch(aiSearch, /card_vectors\.json\?v=[^"]+", \{ cache: "no-store" \}/);
  assert.match(appMain, /card_vectors\.json\?v=[A-Za-z0-9]+/);
  assert.doesNotMatch(appMain, /fetch\("\.\/card_vectors\.json\?v=[^"]+", \{ cache: "no-store" \}\)/);
});

test("hosting keeps cards_clean public and ignores unused copies", () => {
  const firebase = JSON.parse(fs.readFileSync(path.join(root, "firebase.json"), "utf8"));
  const ignore = firebase.hosting.ignore;
  assert.equal(ignore.includes("cards_clean"), false);
  assert.equal(ignore.includes("cards_clean/**"), false);
  for (const file of [
    "illit-cards-pack-mwipbipq.zip",
    "catalog.json.before_redo",
    "index_latest.html",
    "index.html.bak_latest",
    "index_backup.html"
  ]) {
    assert.equal(ignore.includes(file), true, file);
  }
  const vectorHeader = firebase.hosting.headers.find((entry) => entry.source === "/card_vectors.json");
  assert.equal(vectorHeader.headers[0].value, "public,max-age=31536000,immutable");
});

test("deadline queries have composite indexes and existing indexes remain", () => {
  const indexes = JSON.parse(fs.readFileSync(path.join(root, "firestore.indexes.json"), "utf8")).indexes;
  const keys = indexes.map((index) => index.collectionGroup + ":" + index.fields.map((field) => field.fieldPath).join(","));
  assert.equal(keys.includes("socialPosts:userId,createdAt"), true);
  assert.equal(keys.includes("goOrders:campaignId,uid"), true);
  assert.equal(keys.includes("goOrders:status,paymentDeadline"), true);
  assert.equal(keys.includes("entries:status,matchedAt"), true);
  assert.equal(keys.includes("entries:status,purchaseDeadlineAt"), true);
  assert.equal(keys.includes("auto_go_pools:status,recruitEndAt"), true);
});
