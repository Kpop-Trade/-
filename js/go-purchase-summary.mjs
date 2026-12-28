const INACTIVE_STATUSES = new Set(["cancelled", "expired", "refunded", "refund_pending"]);
const PAID_STATUSES = new Set(["confirmed", "paid", "preparing", "shipped"]);
const UNPAID_STATUSES = new Set(["pending", "awaiting_payment", "reported"]);

export function isPurchaseCountableOrder(order) {
  return !!order && !INACTIVE_STATUSES.has(order.status);
}

function itemQuantity(item) {
  return Math.max(0, Math.floor(Number(item?.qty ?? item?.quantity) || 0));
}

function memberKey(item) {
  const memberId = String(item?.memberId || "").trim();
  if (memberId) return `id:${memberId}`;
  return `name:${String(item?.memberName || item?.name || "不明").trim() || "不明"}`;
}

function memberLabel(item) {
  return String(item?.memberName || item?.name || item?.memberId || "不明").trim() || "不明";
}

function emptyMember(label) {
  return { label, paid: 0, unpaid: 0, total: 0 };
}

export function buildCampaignPurchaseSummaries(orders, campaignIds = []) {
  const byCampaign = new Map();
  const ensure = (campaignId) => {
    const id = String(campaignId || "");
    if (!id) return null;
    if (!byCampaign.has(id)) {
      byCampaign.set(id, {
        campaignId: id,
        total: 0,
        paid: 0,
        unpaid: 0,
        orderCount: 0,
        members: new Map()
      });
    }
    return byCampaign.get(id);
  };

  for (const campaignId of campaignIds) ensure(campaignId);

  for (const order of orders || []) {
    if (!isPurchaseCountableOrder(order)) continue;
    const summary = ensure(order.campaignId);
    if (!summary) continue;
    summary.orderCount += 1;
    const paidOrder = PAID_STATUSES.has(order.status);
    const unpaidOrder = UNPAID_STATUSES.has(order.status) || !paidOrder;
    for (const item of order.items || []) {
      const qty = itemQuantity(item);
      if (!qty) continue;
      const key = memberKey(item);
      const member = summary.members.get(key) || emptyMember(memberLabel(item));
      member.label = memberLabel(item) || member.label;
      member.total += qty;
      if (paidOrder) member.paid += qty;
      else if (unpaidOrder) member.unpaid += qty;
      summary.members.set(key, member);
      summary.total += qty;
      if (paidOrder) summary.paid += qty;
      else if (unpaidOrder) summary.unpaid += qty;
    }
  }

  return [...byCampaign.values()].map((summary) => ({
    ...summary,
    members: [...summary.members.values()].sort((left, right) =>
      right.total - left.total || left.label.localeCompare(right.label, "ja"))
  }));
}

export function formatPurchaseListText(summary, campaignTitle) {
  const title = String(campaignTitle || summary?.campaignId || "共同購入").trim() || "共同購入";
  const lines = [
    `【${title}】合計 ${summary?.total || 0}枚`,
    `入金済 ${summary?.paid || 0}枚 / 入金待 ${summary?.unpaid || 0}枚`
  ];
  for (const member of summary?.members || []) {
    lines.push(`${member.label}：${member.total}枚（入金済 ${member.paid}枚 / 入金待 ${member.unpaid}枚）`);
  }
  return lines.join("\n");
}
