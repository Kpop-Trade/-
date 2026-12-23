const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildGoBundleCandidates,
  calculateBundleShippingFee,
  calculateShippingFee
} = require("../functions/go-bundle-shipping");

test("calculates five-card shipping tiers and bundle differences", () => {
  assert.equal(calculateShippingFee(0), 0);
  assert.equal(calculateShippingFee(5), 250);
  assert.equal(calculateShippingFee(6), 500);
  assert.equal(calculateBundleShippingFee(3, 2, 250), 0);
  assert.equal(calculateBundleShippingFee(3, 3, 250), 250);
});

test("offers only paid, unshipped, non-manual order groups", () => {
  const candidates = buildGoBundleCandidates([
    { id: "paid-a", orderCode: "GO-AAAA", uid: "u1", campaignId: "official", status: "confirmed", shippingFee: 250, items: [{ qty: 3 }] },
    { id: "paid-b", uid: "u1", campaignId: "official", status: "paid", shippingFee: 250, items: [{ qty: 2 }] },
    { id: "unpaid", uid: "u1", campaignId: "official", status: "awaiting_payment", shippingFee: 250, items: [{ qty: 1 }] },
    { id: "shipped", uid: "u1", campaignId: "official", status: "shipped", items: [{ qty: 1 }] },
    { id: "manual", uid: "u1", campaignId: "official", status: "confirmed", shipmentGroupManual: true, items: [{ qty: 1 }] },
    { id: "requested", uid: "u1", campaignId: "official", status: "confirmed", bundleRequest: { status: "pending" }, items: [{ qty: 1 }] }
  ]);
  assert.equal(candidates.length, 0);
});

test("aggregates compatible orders and their already-paid shipping", () => {
  const [candidate] = buildGoBundleCandidates([
    { id: "older", orderCode: "GO-1111", status: "confirmed", shippingFee: 250, items: [{ qty: 3 }] },
    { id: "newer", status: "paid", shippingFeePaid: 250, items: [{ qty: 2 }] },
    { id: "cancelled", status: "cancelled", items: [{ qty: 4 }] }
  ]);
  assert.equal(candidate.parentOrderId, "older");
  assert.equal(candidate.parentOrderCode, "GO-1111");
  assert.equal(candidate.totalQuantity, 5);
  assert.equal(candidate.shippingFeePaid, 250);
});

test("uses the cumulative tier fee for separate existing orders", () => {
  const [candidate] = buildGoBundleCandidates([
    { id: "one", status: "confirmed", shippingFee: 250, isBundled: false, items: [{ qty: 3 }] },
    { id: "two", status: "confirmed", shippingFee: 250, isBundled: false, items: [{ qty: 2 }] }
  ]);
  assert.equal(candidate.totalQuantity, 5);
  assert.equal(candidate.shippingFeePaid, 250);
});

test("sums paid differences across an existing bundle group", () => {
  const [candidate] = buildGoBundleCandidates([
    { id: "one", status: "confirmed", bundleGroupId: "bundle-a", shippingFeePaid: 250, isBundled: false, items: [{ qty: 3 }] },
    { id: "two", status: "confirmed", bundleGroupId: "bundle-a", shippingFeePaid: 250, isBundled: true, items: [{ qty: 3 }] }
  ]);
  assert.equal(candidate.totalQuantity, 6);
  assert.equal(candidate.shippingFeePaid, 500);
});

test("blocks a shipment group after shipping export or an existing tracking label", () => {
  const candidates = buildGoBundleCandidates([
    { id: "parent", shipmentGroupId: "group-a", status: "confirmed", items: [{ qty: 3 }] },
    { id: "child", shipmentGroupId: "group-a", status: "confirmed", trackingNumber: "123456789012", items: [{ qty: 2 }] }
  ]);
  assert.equal(candidates.length, 0);
});

test("does not offer a bundle to a different payment method", () => {
  const candidates = buildGoBundleCandidates([
    { id: "paid-bank", status: "confirmed", paymentMethod: "bank_transfer", shippingFee: 250, items: [{ qty: 3 }] }
  ], "paypay");
  assert.equal(candidates.length, 0);
});
