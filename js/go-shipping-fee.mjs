export function calculateShippingFee(totalQuantity) {
  const quantity = Math.max(0, Math.floor(Number(totalQuantity) || 0));
  return quantity === 0 ? 0 : Math.ceil(quantity / 5) * 250;
}

export function calculateBundleShippingFee(existingQuantity, newQuantity, shippingFeePaid) {
  const totalQuantity = Math.max(0, Math.floor(Number(existingQuantity) || 0))
    + Math.max(0, Math.floor(Number(newQuantity) || 0));
  const paid = Math.max(0, Math.floor(Number(shippingFeePaid) || 0));
  return Math.max(0, calculateShippingFee(totalQuantity) - paid);
}
