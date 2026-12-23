const EXCLUDED_STATUSES = new Set(["cancelled", "completed", "expired", "refund_pending", "refunded"]);
const PAID_UNSHIPPED_STATUSES = new Set(["confirmed", "paid", "preparing"]);

function calculateShippingFee(totalQuantity) {
  const quantity = Math.max(0, Math.floor(Number(totalQuantity) || 0));
  return quantity === 0 ? 0 : Math.ceil(quantity / 5) * 250;
}

function orderQuantity(order) {
  return (Array.isArray(order?.items) ? order.items : []).reduce((total, item) =>
    total + Math.max(0, Math.floor(Number(item?.qty) || 0)), 0);
}

function normalizedPaymentMethod(order) {
  return order?.paymentMethod === "paypay" ? "paypay" : "bank_transfer";
}

function paidShipping(order) {
  if (order?.isBundled === true && Number(order.shippingFeePaid) >= 0) {
    return Math.max(0, Math.floor(Number(order.shippingFeePaid) || 0));
  }
  if (order.shippingFeePaid == null) {
    return Math.max(0, Math.floor(Number(order.shippingFee) || 0));
  }

  const paid = Math.max(0, Math.floor(Number(order.shippingFeePaid) || 0));
  if (paid > 0 || order.isBundled === true) return paid;
  return Math.max(0, Math.floor(Number(order.shippingFee) || 0));
}

function groupKey(order) {
  if (order.bundleGroupId) return `bundle:${order.bundleGroupId}`;
  if (order.shipmentGroupId) return `shipment:${order.shipmentGroupId}`;
  if (order.status === "shipped" || order.trackingNumber || order.csvExportedAt || order.csvExportBatchId
    || order.shippingLabelCreatedAt || order.shippingLabelMemo || order.clickpostExported === true) {
    return `locked:${order.id}`;
  }
  return "unassigned";
}

function canBundleOrder(order) {
  return PAID_UNSHIPPED_STATUSES.has(order.status)
    && order.shipmentGroupManual !== true
    && !["pending", "approved"].includes(order.bundleRequest?.status)
    && !order.trackingNumber
    && !order.csvExportedAt
    && !order.csvExportBatchId
    && !order.shippingLabelCreatedAt
    && !order.shippingLabelMemo
    && order.clickpostExported !== true;
}

function buildGoBundleCandidates(orders, paymentMethod = "") {
  const groups = new Map();
  for (const order of orders) {
    if (EXCLUDED_STATUSES.has(order.status)) continue;
    const key = groupKey(order);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(order);
  }

  return Array.from(groups.values()).flatMap((ordersInGroup) => {
    if (!ordersInGroup.length || ordersInGroup.length > 200 || ordersInGroup.some((order) => !canBundleOrder(order))) return [];
    const desiredPaymentMethod = paymentMethod === "paypay" ? "paypay" : "bank_transfer";
    if (paymentMethod && ordersInGroup.some((order) => normalizedPaymentMethod(order) !== desiredPaymentMethod)) return [];
    const quantity = ordersInGroup.reduce((total, order) => total + orderQuantity(order), 0);
    if (!quantity) return [];
    const parent = ordersInGroup.find((order) => order.id === order.bundleParentOrderId)
      || ordersInGroup.find((order) => order.isBundled !== true)
      || ordersInGroup[0];
    const grouped = ordersInGroup.every((order) => !!order.bundleGroupId || !!order.shipmentGroupId);
    const shippingFeePaid = grouped
      ? ordersInGroup.reduce((total, order) => total + paidShipping(order), 0)
      : calculateShippingFee(quantity);
    const groupId = String(parent.bundleGroupId || parent.shipmentGroupId || `go-bundle-${parent.id}`);
    return [{
      groupId,
      parentOrderId: parent.id,
      parentOrderCode: String(parent.orderCode || parent.id),
      totalQuantity: quantity,
      shippingFeePaid,
      orderIds: ordersInGroup.map((order) => order.id)
    }];
  });
}

function calculateBundleShippingFee(existingQuantity, newQuantity, shippingFeePaid) {
  const quantity = Math.max(0, Math.floor(Number(existingQuantity) || 0))
    + Math.max(0, Math.floor(Number(newQuantity) || 0));
  return Math.max(0, calculateShippingFee(quantity) - Math.max(0, Math.floor(Number(shippingFeePaid) || 0)));
}

module.exports = {
  buildGoBundleCandidates,
  calculateBundleShippingFee,
  calculateShippingFee,
  orderQuantity
};
