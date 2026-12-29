import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";

const require = createRequire(import.meta.url);
const { goRefundCompletionError } = require("../functions/go-refund-status.js");

test("PayPay refunds can complete from a paid order without a bank account", () => {
  assert.equal(goRefundCompletionError({
    paymentMethod: "paypay",
    status: "confirmed",
    totalAmount: 2850
  }, false), null);
  assert.equal(goRefundCompletionError({
    paymentMethod: "paypay",
    status: "refund_pending",
    totalAmount: 2850,
    refund: { amount: 2850 }
  }, false), null);
});

test("PayPay refunds stay blocked before payment is confirmed", () => {
  assert.equal(
    goRefundCompletionError({ paymentMethod: "paypay", status: "awaiting_payment", totalAmount: 2850 }, false),
    "入金済みのPayPay注文だけ返金完了にできます"
  );
});

test("bank transfer refunds still require a registered refund account", () => {
  assert.equal(goRefundCompletionError({
    paymentMethod: "bank_transfer",
    status: "confirmed",
    totalAmount: 2850
  }, false), "返金口座が登録された返金待ち注文だけ完了できます");
  assert.equal(goRefundCompletionError({
    status: "refund_pending",
    totalAmount: 2850,
    refund: { amount: 2850 }
  }, false), "返金口座が登録された返金待ち注文だけ完了できます");
  assert.equal(goRefundCompletionError({
    paymentMethod: "bank_transfer",
    status: "refund_pending",
    totalAmount: 2850,
    refund: { amount: 2850 }
  }, true), null);
});

test("firestore rules let PayPay refunds finish without a refund bank", () => {
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, /resource\.data\.get\('paymentMethod', 'bank_transfer'\) == 'paypay'/);
  assert.match(rules, /orderDoc\(\)\.get\('paymentMethod', 'bank_transfer'\) != 'paypay'/);
  assert.match(rules, /'refund_pending', 'refunded'/);
});
