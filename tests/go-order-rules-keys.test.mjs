import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");

test("go order rules allow official bundle fields used by manual shipment saves", () => {
  for (const key of [
    "totalQuantity",
    "shippingFeePaid",
    "shippingFeeCharged",
    "isBundled",
    "bundledWithOrderId",
    "bundleParentOrderId",
    "bundleParentOrderCode",
    "bundleTotalQuantity",
    "bundleGroupId",
    "clickpostExported",
    "shipmentGroupId",
    "shipmentGroupManual",
    "shipmentAddressOrderId"
  ]) {
    assert.match(rules, new RegExp(`'${key}'`));
  }
  assert.match(rules, /function goOrderManualRegroup/);
  assert.match(rules, /allow update: if goOrderAdminUpdateOk\(\)/);
});
