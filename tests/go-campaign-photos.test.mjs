import assert from "node:assert/strict";
import test from "node:test";
import {
  campaignPhotoEntries,
  campaignPhotoWrite
} from "../js/go-campaign-photos.mjs";

test("existing campaign photos stay editable and drop unmatched storage paths", () => {
  const entries = campaignPhotoEntries({
    imageUrls: ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"],
    imagePaths: ["go/spring/images/1_abcd.jpg"],
    coverImageUrl: "https://cdn.example/a.jpg"
  }, "spring");
  assert.deepEqual(entries, [
    { url: "https://cdn.example/a.jpg", path: "go/spring/images/1_abcd.jpg" },
    { url: "https://cdn.example/b.jpg", path: "" }
  ]);

  const written = campaignPhotoWrite("spring", [
    { url: "https://cdn.example/b.jpg", path: "" },
    { url: "https://cdn.example/new.jpg", path: "" }
  ]);
  assert.deepEqual(written, {
    imageUrls: ["https://cdn.example/b.jpg", "https://cdn.example/new.jpg"],
    coverImageUrl: "https://cdn.example/b.jpg",
    imagePaths: null
  });
});

test("storage-backed photos keep matching paths after a reorder", () => {
  const written = campaignPhotoWrite("spring", [
    { url: "https://cdn.example/b.jpg", path: "go/spring/images/2_efgh.webp" },
    { url: "https://cdn.example/a.jpg", path: "go/spring/images/1_abcd.jpg" }
  ]);
  assert.deepEqual(written.imagePaths, [
    "go/spring/images/2_efgh.webp",
    "go/spring/images/1_abcd.jpg"
  ]);
  assert.equal(written.coverImageUrl, "https://cdn.example/b.jpg");
});
