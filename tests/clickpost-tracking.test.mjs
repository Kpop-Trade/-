import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createWindows31JEncoder } from "../js/clickpost-csv.mjs";
import {
  decodeClickPostCsvBytes,
  matchClickPostTrackingRows,
  normalizeClickPostName,
  parseClickPostHistoryCsv,
  parseClickPostHistoryText
} from "../js/clickpost-tracking.mjs";

const map = new Uint8Array(await readFile(new URL("../js/cp932-map.bin", import.meta.url)));
const encodeWindows31J = createWindows31JEncoder(map);

test("decodes UTF-8 BOM and Windows-31J history files", () => {
  const utf8 = new TextEncoder().encode("\uFEFF氏名,追跡番号");
  assert.equal(decodeClickPostCsvBytes(utf8), "氏名,追跡番号");
  assert.equal(decodeClickPostCsvBytes(encodeWindows31J("氏名,追跡番号")), "氏名,追跡番号");
  assert.equal(decodeClickPostCsvBytes(new TextEncoder().encode("氏名,山田花子")), "氏名,山田花子");
  assert.equal(decodeClickPostCsvBytes(new Uint8Array([0x82, 0xa0])), "あ");
});

test("parses ClickPost CSV destination headers and quoted fields", () => {
  const csv = [
    "お届け先氏名,お届け先郵便番号,お届け先住所1行目,お届け先住所2行目,追跡番号",
    '"山田 花子 様",１２３－４５６７,東京都千代田区,1-2-3,123456789012'
  ].join("\r\n");
  assert.deepEqual(parseClickPostHistoryCsv(csv), [{
    lineNumber: 2,
    source: "csv",
    name: "山田 花子 様",
    zip: "１２３－４５６７",
    address: "東京都千代田区 1-2-3",
    trackingNumber: "123456789012"
  }]);
});

test("extracts recipient names and tracking numbers from pasted history text", () => {
  const rows = parseClickPostHistoryText("お届け先氏名：山田 花子 様\n郵便番号：123-4567\n追跡番号：123456789012");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "山田 花子 様");
  assert.equal(rows[0].trackingNumber, "123456789012");
  assert.equal(normalizeClickPostName("ﾔﾏﾀﾞ　ﾊﾅｺ 様"), "ヤマダハナコ");
});

test("matches by normalized name and address, but flags address and duplicate-name ambiguity", () => {
  const orders = [
    { id: "one", status: "confirmed", shipping: { name: "山田花子", zip: "123-4567", address1: "東京都千代田区", address2: "1-2-3" } },
    { id: "two", status: "paid", shipping: { name: "山田 花子 様", zip: "123-4567", address1: "東京都千代田区", address2: "9-9-9" } }
  ];
  const rows = [
    { source: "csv", name: "山田 花子 様", zip: "１２３－４５６７", address: "東京都千代田区 1-2-3", trackingNumber: "123456789012" },
    { source: "csv", name: "山田花子", zip: "1234567", address: "東京都千代田区 3-3-3", trackingNumber: "223456789012" },
    { source: "text", name: "山田 花子 様", trackingNumber: "323456789012" }
  ];
  const result = matchClickPostTrackingRows(rows, orders);
  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].order.id, "one");
  assert.match(result.unmatched[0].reason, /住所が一致しません/);
  assert.match(result.unmatched[1].reason, /複数/);
});

test("keeps all orders attached to a shipment-group tracking match", () => {
  const shipmentOrders = [{ id: "one" }, { id: "two" }];
  const result = matchClickPostTrackingRows(
    [{ source: "csv", name: "山田花子", zip: "1234567", address: "東京都千代田区 1-2-3", trackingNumber: "123456789012" }],
    [{
      id: "two",
      shipmentGroupId: "shipment-one-two",
      shipmentOrders,
      shipping: { name: "山田花子", zip: "1234567", address1: "東京都千代田区", address2: "1-2-3" }
    }]
  );
  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].order.shipmentGroupId, "shipment-one-two");
  assert.deepEqual(result.matched[0].order.shipmentOrders, shipmentOrders);
});
