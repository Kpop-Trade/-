function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

function buildGoShippingEmail(orders, trackingNumber) {
  const memberTotals = new Map();
  for (const order of orders) {
    for (const item of Array.isArray(order.items) ? order.items : []) {
      const member = String(item.memberName || item.memberId || "商品");
      const quantity = Math.max(0, Math.floor(Number(item.qty) || 0));
      memberTotals.set(member, (memberTotals.get(member) || 0) + quantity);
    }
  }
  const orderCodes = orders.map((order) => String(order.orderCode || order.id));
  const trackingUrl = `https://trackings.post.japanpost.jp/services/srv/search/input?requestNo1=${trackingNumber}`;
  const orderRows = orders.map((order) => `<li>#${escapeHtml(order.orderCode || order.id)}</li>`).join("");
  const memberRows = Array.from(memberTotals.entries()).map(([member, quantity]) =>
    `<li>${escapeHtml(member)} × ${quantity}</li>`).join("");
  const subject = `【MyBias】発送完了・追跡番号のお知らせ（${orderCodes.length}件同梱）`;
  const text = [
    "ご注文商品を発送しました。",
    `注文番号: ${orderCodes.map((code) => `#${code}`).join("、")}`,
    "発送内容:",
    ...Array.from(memberTotals.entries()).map(([member, quantity]) => `・${member} × ${quantity}`),
    `追跡番号: ${trackingNumber}`,
    `追跡ページ: ${trackingUrl}`,
    "MyBias"
  ].join("\n");
  const html = `<!doctype html><html lang="ja"><body style="margin:0;padding:24px;background:#f5f5f7;color:#1c1c1e;font-family:Arial,'Hiragino Kaku Gothic ProN',Meiryo,sans-serif">
    <main style="max-width:680px;margin:auto;padding:24px;background:#fff;border:1px solid #e5e7eb;border-radius:16px">
      <h1 style="font-size:20px">発送完了のお知らせ</h1>
      <p>ご注文商品を発送しました。</p>
      <h2 style="font-size:16px">注文番号</h2><ul>${orderRows}</ul>
      <h2 style="font-size:16px">発送内容</h2><ul>${memberRows}</ul>
      <p><strong>追跡番号:</strong> ${escapeHtml(trackingNumber)}</p>
      <p><a href="${trackingUrl}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:#de587c;color:#fff;text-decoration:none;font-weight:bold">クリックポストの追跡情報を確認する</a></p>
      <p style="font-size:12px;color:#6b7280">MyBias</p>
    </main></body></html>`;
  return { subject, text, html };
}

module.exports = { buildGoShippingEmail };
