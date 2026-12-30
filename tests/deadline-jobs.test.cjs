const assert = require("node:assert/strict");
const test = require("node:test");
const {
  EXPIRED_ORDER_LIMIT,
  SHIPPING_PENALTY_MS,
  isExpiredPaymentDeadline,
  isShippingPenaltyDue,
  isPurchaseDeadlineDue,
  arrivalWindowMissing,
  matchingDeadlineDue,
  cancelRepairCandidate,
  expiredOrderQueryPlan,
  dueEntryQueryPlan,
  takeExpiredOrderBatch,
  paymentDeadlineMillis
} = require("../functions/deadline-jobs");

const timestamp = (ms) => ({ toMillis: () => ms });

test("payment deadlines expire from Timestamp values used by order creation", () => {
  const now = 1_700_000_000_000;
  assert.equal(isExpiredPaymentDeadline(timestamp(now), now), true);
  assert.equal(isExpiredPaymentDeadline(timestamp(now + 1), now), false);
  assert.equal(paymentDeadlineMillis(timestamp(now - 5)), now - 5);
});

test("numeric and seconds payment deadlines are still recognized", () => {
  const now = 1_700_000_000_000;
  assert.equal(isExpiredPaymentDeadline(now - 1, now), true);
  assert.equal(isExpiredPaymentDeadline({ seconds: Math.floor((now - 1000) / 1000), nanoseconds: 0 }, now), true);
  assert.equal(isExpiredPaymentDeadline(null, now), false);
});

test("expired order query asks only for awaiting payment deadlines and caps at 200", () => {
  const plan = expiredOrderQueryPlan(1234);
  assert.equal(plan.collection, "goOrders");
  assert.equal(plan.status, "awaiting_payment");
  assert.equal(plan.deadlineField, "paymentDeadline");
  assert.equal(plan.deadlineOp, "<=");
  assert.equal(plan.limit, 200);
  assert.equal(EXPIRED_ORDER_LIMIT, 200);
});

test("orders beyond the batch limit stay eligible for the next run", () => {
  const now = 1000;
  const orders = Array.from({ length: 250 }, (_, index) => ({
    id: String(index),
    campaignId: "official",
    paymentDeadline: timestamp(now - 1)
  }));
  const first = takeExpiredOrderBatch(orders, now, 200, (campaignId) => campaignId === "official");
  assert.equal(first.length, 200);
  const remaining = orders.filter((order) => !first.includes(order));
  const second = takeExpiredOrderBatch(remaining, now, 200, (campaignId) => campaignId === "official");
  assert.equal(second.length, 50);
});

test("future awaiting-payment orders are not selected for expiry", () => {
  const now = 5000;
  const selected = takeExpiredOrderBatch([
    { campaignId: "official", paymentDeadline: timestamp(now + 10) },
    { campaignId: "official", paymentDeadline: timestamp(now - 10) },
    { campaignId: "bad id", paymentDeadline: timestamp(now - 10) }
  ], now, 200, (campaignId) => /^[A-Za-z0-9_-]+$/.test(campaignId));
  assert.equal(selected.length, 1);
});

test("shipping penalty query uses the 72 hour cutoff", () => {
  const now = SHIPPING_PENALTY_MS + 50;
  const plan = dueEntryQueryPlan("shipping", now);
  assert.equal(plan.status, "matched");
  assert.equal(plan.deadlineField, "matchedAt");
  assert.equal(plan.cutoffMs, 50);
  assert.equal(isShippingPenaltyDue({
    status: "matched",
    uid: "user1",
    shipToAddress: "tokyo",
    matchedAt: timestamp(50)
  }, now), true);
  assert.equal(isShippingPenaltyDue({
    status: "matched",
    uid: "user1",
    shipToAddress: "tokyo",
    matchedAt: timestamp(51)
  }, now), false);
  assert.equal(isShippingPenaltyDue({
    status: "matched",
    uid: "dummy_1",
    shipToAddress: "tokyo",
    matchedAt: timestamp(1)
  }, now), false);
});

test("purchase deadline query selects only confirmed entries whose deadline has passed", () => {
  const now = 9000;
  const plan = dueEntryQueryPlan("purchase", now);
  assert.equal(plan.status, "confirmed");
  assert.equal(plan.deadlineField, "purchaseDeadlineAt");
  assert.equal(plan.cutoffMs, now);
  assert.equal(isPurchaseDeadlineDue({
    status: "confirmed",
    uid: "user1",
    purchaseDeadlineAt: timestamp(now)
  }, now), true);
  assert.equal(isPurchaseDeadlineDue({
    status: "confirmed",
    uid: "user1",
    purchaseDeadlineAt: timestamp(now + 1)
  }, now), false);
});

test("arrival window catch-up still notices pools missing the matching deadline", () => {
  assert.equal(arrivalWindowMissing({}), true);
  assert.equal(arrivalWindowMissing({
    fiveArrivedAt: timestamp(1),
    matchingDeadlineAt: timestamp(2),
    revealDeadlineAt: timestamp(2)
  }), false);
  assert.equal(matchingDeadlineDue({ matchingDeadlineAt: timestamp(10) }, 10), true);
  assert.equal(matchingDeadlineDue({ revealDeadlineAt: timestamp(11) }, 10), false);
});

test("cancel notification repair keeps the same candidate rules", () => {
  assert.equal(cancelRepairCandidate({
    status: "cancelled",
    totalCount: 3,
    minParticipants: 20
  }), true);
  assert.equal(cancelRepairCandidate({
    status: "cancelled",
    cancelNotified: true,
    totalCount: 3
  }), false);
  assert.equal(cancelRepairCandidate({
    status: "cancelled",
    cancellationReason: "admin",
    totalCount: 3
  }), false);
});
