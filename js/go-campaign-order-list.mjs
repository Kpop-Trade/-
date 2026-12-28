export function ordersForCampaignView(orders, campaignId) {
  const id = String(campaignId || "");
  if (!id) return [...(orders || [])];
  return (orders || []).filter((order) => String(order.campaignId || "") === id);
}

export function crossCampaignIds(orders, campaignId) {
  const id = String(campaignId || "");
  if (!id) return [];
  return [...new Set((orders || [])
    .map((order) => String(order.campaignId || ""))
    .filter((orderCampaignId) => orderCampaignId && orderCampaignId !== id))];
}

export function crossCampaignBundleLabel(orders, campaignId, titleFor = (id) => id) {
  const others = crossCampaignIds(orders, campaignId);
  if (!others.length) return "";
  const names = others.map((id) => String(titleFor(id) || id).trim() || id);
  return `他募集（${names.join("、")}）と同梱中`;
}
