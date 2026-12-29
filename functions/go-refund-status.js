const GO_PAYPAY_REFUNDABLE_STATUSES = new Set([
  "reported", "confirmed", "paid", "preparing", "shipped", "refund_pending"
]);

function goOrderPaymentMethod(order) {
  return order?.paymentMethod === "paypay" ? "paypay" : "bank_transfer";
}

function goRefundCompletionError(order, refundBankExists) {
  if (goOrderPaymentMethod(order) === "paypay") {
    if (!GO_PAYPAY_REFUNDABLE_STATUSES.has(order?.status)) {
      return "入金済みのPayPay注文だけ返金完了にできます";
    }
    return null;
  }
  if (order?.status !== "refund_pending" || !refundBankExists
    || Number(order?.refund?.amount) !== Number(order?.totalAmount)) {
    return "返金口座が登録された返金待ち注文だけ完了できます";
  }
  return null;
}

module.exports = {
  GO_PAYPAY_REFUNDABLE_STATUSES,
  goOrderPaymentMethod,
  goRefundCompletionError
};
