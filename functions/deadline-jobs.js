"use strict";

const SHIPPING_PENALTY_MS = 72 * 60 * 60 * 1000;
const EXPIRED_ORDER_LIMIT = 200;
const AUTO_GO_LIVE_STATUSES = ["recruiting", "activating", "active"];

function timestampMillis(value) {
  if (value && typeof value.toMillis === "function") return value.toMillis();
  if (value && typeof value.seconds === "number") {
    return value.seconds * 1000 + Math.floor((Number(value.nanoseconds) || 0) / 1e6);
  }
  if (value instanceof Date) return value.getTime();
  return Number(value) || 0;
}

function paymentDeadlineMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value.seconds === "number") {
    return value.seconds * 1000 + Math.floor((Number(value.nanoseconds) || 0) / 1e6);
  }
  return 0;
}

function isExpiredPaymentDeadline(value, nowMs) {
  const deadlineMs = paymentDeadlineMillis(value);
  return deadlineMs > 0 && deadlineMs <= nowMs;
}

function isShippingPenaltyDue(entry, nowMs) {
  const data = entry || {};
  const uid = String(data.uid || "");
  if (uid.startsWith("dummy_") || data.isDummy === true) return false;
  if (data.status && data.status !== "matched") return false;
  if (data.noMatchResult || !data.shipToAddress || data.shippedAt || !data.matchedAt) return false;
  return timestampMillis(data.matchedAt) <= nowMs - SHIPPING_PENALTY_MS;
}

function isPurchaseDeadlineDue(entry, nowMs) {
  const data = entry || {};
  const uid = String(data.uid || "");
  if (uid.startsWith("dummy_") || data.isDummy === true) return false;
  if (data.status && data.status !== "confirmed") return false;
  if (!data.purchaseDeadlineAt) return false;
  return timestampMillis(data.purchaseDeadlineAt) <= nowMs;
}

function arrivalWindowMissing(pool) {
  const data = pool || {};
  return !data.fiveArrivedAt || !(data.matchingDeadlineAt && data.revealDeadlineAt);
}

function matchingDeadlineDue(pool, nowMs) {
  const data = pool || {};
  const matchingDeadlineMs = timestampMillis(data.matchingDeadlineAt || data.revealDeadlineAt);
  return matchingDeadlineMs > 0 && matchingDeadlineMs <= nowMs;
}

function recruitmentEndDue(pool, nowMs) {
  const data = pool || {};
  if (data.recruitmentClosedAt) return true;
  if (!data.recruitEndAt) return false;
  const endMs = timestampMillis(data.recruitEndAt);
  return endMs > 0 && endMs <= nowMs;
}

function cancelRepairCandidate(pool) {
  const data = pool || {};
  if (data.status && data.status !== "cancelled") return false;
  if (data.cancelNotified === true) return false;
  if (data.cancellationReason && data.cancellationReason !== "minimum_not_reached") return false;
  const minimum = Number((data.minThreshold || data.minParticipants) || 20);
  if (Number(data.totalCount || 0) >= minimum) return false;
  return true;
}

function expiredOrderQueryPlan(nowMs) {
  return {
    collection: "goOrders",
    status: "awaiting_payment",
    deadlineField: "paymentDeadline",
    deadlineOp: "<=",
    orderBy: "paymentDeadline",
    limit: EXPIRED_ORDER_LIMIT,
    timestampDeadlineMs: nowMs,
    numericDeadlineMs: nowMs
  };
}

function dueEntryQueryPlan(kind, nowMs) {
  if (kind === "shipping") {
    return {
      collection: "entries",
      status: "matched",
      deadlineField: "matchedAt",
      deadlineOp: "<=",
      cutoffMs: nowMs - SHIPPING_PENALTY_MS
    };
  }
  if (kind === "purchase") {
    return {
      collection: "entries",
      status: "confirmed",
      deadlineField: "purchaseDeadlineAt",
      deadlineOp: "<=",
      cutoffMs: nowMs
    };
  }
  throw new Error("unknown due entry query: " + kind);
}

function takeExpiredOrderBatch(orders, nowMs, limit = EXPIRED_ORDER_LIMIT, campaignIdIsValid) {
  const valid = typeof campaignIdIsValid === "function" ? campaignIdIsValid : () => true;
  const expired = [];
  for (const order of orders || []) {
    const data = order && order.data ? order.data : order;
    if (!valid(data && data.campaignId)) continue;
    if (!isExpiredPaymentDeadline(data && data.paymentDeadline, nowMs)) continue;
    expired.push(order);
    if (expired.length >= limit) break;
  }
  return expired;
}

module.exports = {
  SHIPPING_PENALTY_MS,
  EXPIRED_ORDER_LIMIT,
  AUTO_GO_LIVE_STATUSES,
  timestampMillis,
  paymentDeadlineMillis,
  isExpiredPaymentDeadline,
  isShippingPenaltyDue,
  isPurchaseDeadlineDue,
  arrivalWindowMissing,
  matchingDeadlineDue,
  recruitmentEndDue,
  cancelRepairCandidate,
  expiredOrderQueryPlan,
  dueEntryQueryPlan,
  takeExpiredOrderBatch
};
