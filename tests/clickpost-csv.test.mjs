import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  chunkClickPostRecipients,
  clickPostCsvText,
  createWindows31JEncoder,
  normalizePostalCode,
  prepareClickPostRecipient,
  splitClickPostAddress
} from "../js/clickpost-csv.mjs";

const map = new Uint8Array(await readFile(new URL("../js/cp932-map.bin", import.meta.url)));
const encode = createWindows31JEncoder(map);

test("normalizes postal codes to seven ASCII digits", () => {
  assert.equal(normalizePostalCode("１２３-４５６７"), "1234567");
  assert.equal(normalizePostalCode("123456"), "");
});

test("splits full-width address characters into at most four 20-character rows", () => {
  const rows = splitClickPostAddress("東京都".repeat(25));
  assert.equal(rows.length, 4);
  assert.ok(rows.every((row) => [...row].length <= 20));
  assert.equal(splitClickPostAddress("都".repeat(81)), null);
});

test("rejects incomplete recipients and formats valid delivery rows", () => {
  assert.equal(prepareClickPostRecipient({ name: "山田", zip: "123", address1: "東京都" }, "トレカ").error, "郵便番号が7桁ではありません");
  assert.deepEqual(
    prepareClickPostRecipient({ name: "山田花子", zip: "123-4567", address1: "東京都千代田区", address2: "1-2-3" }, "トレカ（共同購入）").recipient,
    ["1234567", "山田花子", "様", "東京都千代田区 1-2-3", "", "", "", "トレカ（共同購入）"]
  );
});

test("quotes CSV fields and emits Windows-31J bytes without a UTF-8 BOM", () => {
  const text = clickPostCsvText([["1234567", '山田,"花子"', "様", "東京都", "", "", "", "トレカ"]]);
  const bytes = encode(text);
  assert.equal(new TextDecoder("shift_jis").decode(bytes), text);
  assert.notDeepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(text.split("\r\n")[0].split(",").length, 8);
  assert.ok(text.includes('"山田,""花子"""'));
  assert.throws(() => encode("配送先 😀"), /出力できない文字/);
});

test("splits large exports into files of at most 40 ClickPost recipients", () => {
  const chunks = chunkClickPostRecipients(Array.from({ length: 85 }, (_, index) => index));
  assert.deepEqual(chunks.map((chunk) => chunk.length), [40, 40, 5]);
});
