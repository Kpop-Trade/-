import { getApps, getApp, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, startAfter, updateDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";
import { getPersistentFirestore } from "./firestore-db.js";
import { chunkClickPostRecipients, clickPostCsvText, encodeWindows31J, prepareClickPostRecipient } from "./clickpost-csv.mjs?v=20261220-go-admin";
import { decodeClickPostCsvBytes, matchClickPostTrackingRows, parseClickPostHistoryCsv, parseClickPostHistoryText } from "./clickpost-tracking.mjs?v=20261220-go-admin";
import { buildShipmentGroups, clickPostGroupContents, isShipmentExcluded } from "./go-shipment-groups.mjs?v=20261220-go-admin";

const firebaseConfig = {
  apiKey: "AIzaSyBB1_QTcXpF0Ap72tDaf5_CCUtNBwSlXCs",
  authDomain: "illit-7ecd4.firebaseapp.com",
  projectId: "illit-7ecd4",
  storageBucket: "illit-7ecd4.firebasestorage.app",
  messagingSenderId: "1060277997826",
  appId: "1:1060277997826:web:e47d21d9edc538bb86321b"
};
const ADMIN_UIDS = new Set(["Ay6VCS8HTgM3RqjDYZ0wKdHrSKz1", "GvVhAmT56GZjsWrl1YRaStB81im1"]);
const STATUS = {
  pending: "確認待ち", awaiting_payment: "入金待ち", reported: "振込報告済",
  confirmed: "入金済", paid: "入金済", preparing: "発送準備中",
  shipped: "発送済", cancelled: "キャンセル", expired: "期限切",
  refund_pending: "返金待ち", refunded: "返金完了"
};
const PAID = new Set(["confirmed", "paid"]);
const SHIP_READY = new Set(["confirmed", "paid", "preparing"]);
const pageParams = new URLSearchParams(window.location.search);
const requestedTab = pageParams.get("tab");
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getPersistentFirestore(app);
const functions = getFunctions(app, "asia-northeast1");
const state = {
  orders: [], shipping: new Map(), batches: [], emailLogs: [], adminNotifications: [], campaignRecords: new Map(),
  campaignId: "", statusFilter: "all", search: "", selectedGroups: new Set(),
  trackingPreview: null,
  activeTab: ["dashboard", "orders", "shipping", "history"].includes(requestedTab) ? requestedTab : "dashboard",
  deepLinkOrderId: pageParams.get("orderId") || ""
};
if (pageParams.get("filter") === "review") state.statusFilter = "review";
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const money = (value) => `¥${(Number(value) || 0).toLocaleString("ja-JP")}`;
const dateText = (value) => {
  const date = value?.toDate?.() || (value instanceof Date ? value : null);
  return date ? new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" }).format(date) : "—";
};
const campaigns = () => [...new Set([
  ...state.orders.map((order) => String(order.campaignId || "")),
  ...state.campaignRecords.keys()
].filter(Boolean))].sort();
const filteredOrders = () => state.orders.filter((order) =>
  !state.campaignId || order.campaignId === state.campaignId);
const allGroups = () => buildShipmentGroups(filteredOrders(), state.shipping);
const groupReady = (group) => group.orders.every((order) => SHIP_READY.has(order.status))
  && !group.hasExistingShipment;
const groupUnshipped = (group) => group.orders.every((order) => SHIP_READY.has(order.status))
  && !group.hasTracking;
const groupShipped = (group) => group.orders.every((order) => order.status === "shipped" && order.trackingNumber);
const hasPaymentHold = (group) => group.hasUnpaid

function showError(message) {
  const host = $("#access-state");
  host.hidden = false;
  host.className = "panel warning-box";
  host.textContent = message;
}

async function loadData() {
  const orderRows = [];
  let cursor = null;
  while (true) {
    const constraints = [collection(db, "goOrders"), orderBy("createdAt", "desc")];
    if (cursor) constraints.push(startAfter(cursor));
    constraints.push(limit(250));
    const snapshot = await getDocs(query(...constraints));
    orderRows.push(...snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
    if (snapshot.docs.length < 250) break;
    cursor = snapshot.docs[snapshot.docs.length - 1];
  }
  state.orders = orderRows;
  state.shipping = new Map();
  await Promise.all(state.orders.filter((order) => !isShipmentExcluded(order)).map(async (order) => {
    const shippingSnap = await getDoc(doc(db, "goOrders", order.id, "private", "shipping"));
    state.shipping.set(order.id, shippingSnap.exists() ? shippingSnap.data() : {});
  }));
  const [batchSnap, emailSnap, campaignSnap, notificationSnap] = await Promise.all([
    getDocs(query(collection(db, "goClickPostBatches"), orderBy("createdAt", "desc"), limit(100))),
    getDocs(query(collection(db, "goShipmentEmailLogs"), orderBy("updatedAt", "desc"), limit(100))),
    getDocs(collection(db, "goCampaigns")),
    getDocs(collection(db, "users", auth.currentUser.uid, "notifications"))
  ]);
  state.batches = batchSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
  state.emailLogs = emailSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
  state.adminNotifications = notificationSnap.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }))
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  state.campaignRecords = new Map(campaignSnap.docs.map((entry) => [entry.id, entry.data()]));
  const ids = campaigns();
  if (state.campaignId && !ids.includes(state.campaignId)) state.campaignId = "";
  render();
  renderNotificationBadge();
  if (state.deepLinkOrderId) {
    const target = document.getElementById(`go-order-${state.deepLinkOrderId}`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    state.deepLinkOrderId = "";
  }
}

function renderNotificationBadge() {
  const unread = state.adminNotifications.filter((notification) => notification.read !== true).length;
  const badge = $("#admin-notification-count");
  if (badge) badge.textContent = unread > 99 ? "99+" : String(unread);
}

function campaignPicker() {
  const ids = campaigns();
  return `<div class="chips" aria-label="募集切替">
    <button class="chip ${!state.campaignId ? "is-active" : ""}" type="button" data-campaign="">すべて</button>
    ${ids.map((id) => `<button class="chip ${state.campaignId === id ? "is-active" : ""}" type="button" data-campaign="${esc(id)}">${esc(state.campaignRecords.get(id)?.title || id)}</button>`).join("")}
  </div>`;
}

function quickLink(label, tab, filter, campaignId = "") {
  return `<button class="quick-link" type="button" data-quick-tab="${tab}" data-quick-filter="${filter}" data-quick-campaign="${esc(campaignId)}">${label}</button>`;
}

function renderDashboard() {
  const orders = filteredOrders();
  const groups = allGroups();
  const count = (predicate) => orders.filter(predicate).length;
  const confirmation = count((order) => order.status === "reported" || order.status === "pending");
  const awaiting = count((order) => order.status === "awaiting_payment");
  const shipped = count((order) => order.status === "shipped");
  const ready = groups.filter(groupReady).length;
  const held = groups.filter(hasPaymentHold).length;
  const sales = orders.filter((order) => PAID.has(order.status) || order.status === "preparing" || order.status === "shipped")
    .reduce((sum, order) => sum + (Number(order.totalAmount) || 0), 0);
  const campaignCards = campaigns().map((campaignId) => {
    const campaignOrders = state.orders.filter((order) => order.campaignId === campaignId);
    const campaignGroups = buildShipmentGroups(campaignOrders, state.shipping);
    const campaignCount = (predicate) => campaignOrders.filter(predicate).length;
    const campaignConfirmation = campaignCount((order) => order.status === "pending" || order.status === "reported");
    const campaignReady = campaignGroups.filter(groupReady).length;
    const campaignHeld = campaignGroups.filter(hasPaymentHold).length;
    const campaignSales = campaignOrders.filter((order) => PAID.has(order.status) || order.status === "preparing" || order.status === "shipped")
      .reduce((sum, order) => sum + (Number(order.totalAmount) || 0), 0);
    return `<article class="card campaign-card"><div class="section-title"><h2>${esc(state.campaignRecords.get(campaignId)?.title || campaignId)}</h2><span class="badge">${campaignOrders.length}注文</span></div>
      <div class="stats">
        ${stat("総注文数", campaignOrders.length)}
        ${stat("入金待ち", campaignCount((order) => order.status === "awaiting_payment"))}
        ${stat("確認待ち", campaignConfirmation)}
        ${stat("発送待ち", campaignReady)}
        ${stat("発送済", campaignCount((order) => order.status === "shipped"))}
        ${stat("未入金混在・同梱保留", campaignHeld)}
        ${stat("売上合計", money(campaignSales))}
      </div>
      <div class="quick-links">
        ${quickLink(`確認待ち ${campaignConfirmation}件を見る`, "orders", "review", campaignId)}
        ${quickLink(`発送準備OK ${campaignReady}梱包を見る`, "shipping", "ready", campaignId)}
      </div>
    </article>`;
  }).join("");
  $("#dashboard").innerHTML = `
    <div><h1>共同購入の概要</h1><p class="subtle">募集ごとの注文・入金・発送状況</p></div>
    ${campaignPicker()}
    <div class="stats">
      ${stat("総注文数", orders.length)}
      ${stat("入金待ち", awaiting)}
      ${stat("確認待ち", confirmation)}
      ${stat("発送待ち", ready)}
      ${stat("発送済", shipped)}
      ${stat("未入金混在・同梱保留", held)}
      ${stat("売上合計", money(sales))}
    </div>
    <article class="card"><h2>今やるべきこと</h2><div class="quick-links">
      ${quickLink(`確認待ち ${confirmation}件を見る`, "orders", "review")}
      ${quickLink(`発送準備OK ${ready}梱包を見る`, "shipping", "ready")}
      ${quickLink(`メール履歴を見る（失敗 ${state.emailLogs.filter((log) => log.status === "failed").length}件）`, "history", "failed")}
    </div></article>
    <div class="campaign-summaries">${campaignCards || `<div class="empty">募集データはありません。</div>`}</div>`;
}

function stat(label, value) {
  const wide = label === "売上合計" ? " stat-wide" : "";
  return `<div class="stat${wide}"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${esc(value)}</strong></div>`;
}

function orderMatches(order, search) {
  if (!search) return true;
  const ship = state.shipping.get(order.id) || {};
  return [order.orderCode, ship.name, order.buyerEmail, order.transferName, order.contact, order.id]
    .some((value) => String(value || "").toLowerCase().includes(search));
}

function statusFilter(order) {
  const filter = state.statusFilter;
  if (filter === "all") return true;
  if (filter === "awaiting") return order.status === "awaiting_payment";
  if (filter === "review") return order.status === "pending" || order.status === "reported";
  if (filter === "paid") return PAID.has(order.status) || order.status === "preparing";
  if (filter === "shipped") return order.status === "shipped";
  return order.status === "cancelled" || order.status === "expired";
}

function orderEmailHtml(order) {
  if (!SHIP_READY.has(order.status) && order.status !== "shipped") return "";
  const sent = order.receiptEmailSentAt;
  const error = order.receiptEmailError;
  return `<div class="email-state">
    <span>${sent ? `入金確認メール送信済 ${esc(dateText(sent))}` : error ? `送信失敗: ${esc(error)}` : "入金確認メール未送信"}</span>
    <button class="button button-outline" type="button" data-receipt="${esc(order.id)}">${sent ? "再送" : "送信"}</button>
  </div>`;
}

function orderCard(order) {
  const ship = state.shipping.get(order.id) || {};
  const options = Object.entries(STATUS).filter(([key]) => key !== "shipped" || order.status === "shipped").map(([key, label]) =>
    `<option value="${key}" ${order.status === key ? "selected" : ""}>${esc(label)}</option>`).join("");
  return `<div class="order-row" id="go-order-${esc(order.id)}">
    <div class="order-summary"><strong class="order-code">${esc(order.orderCode || order.id)}</strong><span class="badge">${esc(STATUS[order.status] || order.status)}</span></div>
    <p class="item-list">${(order.items || []).map((item) => `${esc(item.memberName)} × ${esc(item.qty)}`).join("、") || "明細なし"}</p>
    <p class="order-info">振込名義 ${esc(order.transferName || "—")} / 氏名 ${esc(ship.name || "—")} / ${esc(order.buyerEmail || "メール未登録")}<br>${money(order.totalAmount)} ・ ${esc(order.contact || "")}</p>
    ${order.trackingNumber ? `<p class="order-info">追跡番号 <a class="tracking" href="https://trackings.post.japanpost.jp/services/srv/search/input?reqCodeNo=${encodeURIComponent(order.trackingNumber)}" target="_blank" rel="noopener">${esc(order.trackingNumber)}</a></p>` : ""}
    ${orderEmailHtml(order)}
    ${order.campaignId === "official" ? `<div class="order-actions">
      <select class="field" aria-label="注文ステータス" data-status-select="${esc(order.id)}" ${order.status === "shipped" ? "disabled" : ""}>${options}</select>
      <button class="button" type="button" data-status-save="${esc(order.id)}">更新</button>
    </div>` : `<p class="muted">この募集のステータス更新は既存の管理機能から行ってください。</p>`}
  </div>`;
}

function renderOrders() {
  const search = state.search.trim().toLowerCase();
  const excludedOrders = filteredOrders().filter(isShipmentExcluded).map((order) => ({
    id: `order-${order.id}`, orders: [order], latestOrder: order, totalAmount: Number(order.totalAmount) || 0,
    totalQuantity: (order.items || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
    items: new Map(), hasUnpaid: false, hasAddressChanges: false
  }));
  const groups = [...allGroups(), ...excludedOrders]
    .filter((group) => group.orders.some((order) => statusFilter(order) && orderMatches(order, search)));
  $("#orders").innerHTML = `
    <div><h1>注文・入金</h1><p class="subtle">同一募集・同一購入者の注文を同梱発送グループごとに表示します。</p></div>
    ${campaignPicker()}
    <div class="chips" aria-label="注文ステータス">
      ${[["all", "すべて"], ["awaiting", "入金待ち"], ["review", "確認待ち"], ["paid", "入金済"], ["shipped", "発送済"], ["closed", "キャンセル・期限切"]]
        .map(([key, label]) => `<button class="chip ${state.statusFilter === key ? "is-active" : ""}" type="button" data-status-filter="${key}">${label}</button>`).join("")}
    </div>
    <div class="filters"><input class="field" id="order-search" placeholder="注文番号・氏名・メール・振込名義で検索" value="${esc(state.search)}"></div>
    <div class="orders-list">${groups.map((group) => `<article class="group-card">
      <div class="group-head"><strong>同梱発送グループ</strong><span class="badge">${group.orders.length}件 ・ ${money(group.totalAmount)}</span></div>
      ${group.hasUnpaid ? `<p class="warning-box">未入金・確認中の注文を含みます。同梱発送は保留中です。</p>` : ""}
      ${group.hasAddressChanges ? `<p class="warning-box">住所変更あり。最新注文の配送先を採用します。</p>` : ""}
      <p class="item-list">${[...group.items].map(([name, qty]) => `${esc(name)} × ${qty}`).join("、")}</p>
      ${group.orders.slice().reverse().map(orderCard).join("")}
    </article>`).join("") || `<div class="empty">該当する注文はありません。</div>`}</div>`;
}

function shipmentCard(group, kind) {
  const last = group.latestOrder;
  const address = state.shipping.get(last.id) || {};
  const ready = kind === "ready";
  const items = [...group.items].map(([name, qty]) => `${name}×${qty}`).join("、");
  const alreadyExported = group.orders.some((order) => order.csvExportedAt || order.shippingLabelCreatedAt);
  return `<article class="card">
    ${ready ? `<div class="selection"><input type="checkbox" data-shipment-select="${esc(group.id)}" ${state.selectedGroups.has(group.id) ? "checked" : ""}><label><span class="group-head"><strong>同梱 ${group.orders.length}件</strong><span class="badge success">発送準備OK</span></span></label></div>` :
      `<div class="group-head"><strong>${kind === "hold" ? "同梱保留" : kind === "shipped" ? "発送済・追跡番号登録済" : "CSV出力済・未発送"}</strong><span class="badge ${kind === "hold" ? "warning" : ""}">${group.orders.length}件</span></div>`}
    ${group.hasUnpaid ? `<p class="warning-box">未入金・確認中の注文を含みます。CSV出力の対象外です。</p>` : ""}
    ${group.hasAddressChanges ? `<p class="warning-box">住所変更あり。最新の配送先を使用します。</p>` : ""}
    ${alreadyExported && !groupShipped(group) ? `<p class="warning-box">CSV出力済 ${esc(dateText(last.csvExportedAt || last.shippingLabelCreatedAt))}・未発送です。再出力前にラベル状態を確認してください。</p>` : ""}
    <p class="item-list">${esc(items)} / 合計 ${group.totalQuantity}枚 / ${money(group.totalAmount)}</p>
    <p class="order-info">${esc(last.orderCode || last.id)} ・ ${esc(address.name || "氏名なし")} ・ 〒${esc(address.zip || "")}<br>${esc(address.address1 || "")} ${esc(address.address2 || "")}</p>
    ${group.orders.some((order) => order.trackingNumber) ? `<p class="order-info">追跡番号: ${[...new Set(group.orders.map((order) => order.trackingNumber).filter(Boolean))].map((number) => `<a class="tracking" href="https://trackings.post.japanpost.jp/services/srv/search/input?reqCodeNo=${encodeURIComponent(number)}" target="_blank" rel="noopener">${esc(number)}</a>`).join(" / ")}</p>` : ""}
  </article>`;
}

function renderShipping() {
  const groups = allGroups();
  const ready = groups.filter(groupReady);
  const holds = groups.filter((group) => hasPaymentHold(group) && !groupShipped(group));
  const addressChanges = groups.filter((group) => group.hasAddressChanges);
  const shipped = groups.filter(groupShipped);
  const exportedUnshipped = groups.filter((group) => !groupShipped(group)
    && group.orders.some((order) => (order.csvExportedAt || order.shippingLabelCreatedAt))
    && !ready.includes(group));
  const readyIds = new Set(ready.map((group) => group.id));
  state.selectedGroups = new Set([...state.selectedGroups].filter((id) => readyIds.has(id)));
  const selectedCount = ready.filter((group) => state.selectedGroups.has(group.id)).length;
  $("#shipping").innerHTML = `
    <div><h1>発送・クリックポスト</h1><p class="subtle">1梱包につきCSV 1行。未入金混在のグループは出力できません。</p></div>
    ${campaignPicker()}
    <article class="panel">
      <div class="section-title"><h2>クリックポストCSV出力</h2><span class="badge">${selectedCount}梱包選択</span></div>
      <p class="muted">Shift-JIS形式・1ファイル最大40梱包。内容品は「トレカ 計○枚」形式で出力します。</p>
      <div class="actions"><button id="export-csv" class="button" type="button" ${selectedCount ? "" : "disabled"}>選択した梱包をCSV出力</button>
      <button id="open-tracking" class="button button-outline" type="button">ご利用履歴から追跡番号を取り込む</button></div>
      <p id="csv-message" class="muted" role="status"></p>
    </article>
    ${shipmentSection("発送準備OK", ready, "ready")}
    ${shipmentSection("同梱保留", holds, "hold")}
    ${shipmentSection("住所変更あり", addressChanges, "address")}
    ${shipmentSection("CSV出力済・未発送", exportedUnshipped, "exported")}
    ${shipmentSection("発送済・追跡番号登録済", shipped, "shipped")}`;
  $$("[data-shipment-select]", $("#shipping")).forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) state.selectedGroups.add(input.dataset.shipmentSelect);
      else state.selectedGroups.delete(input.dataset.shipmentSelect);
      renderShipping();
    });
  });
  $("#export-csv").addEventListener("click", exportClickPostCsv);
  $("#open-tracking").addEventListener("click", () => $("#tracking-dialog").showModal());
}

function shipmentSection(title, groups, kind) {
  return `<section class="section-card"><div class="section-title"><h2>${title}</h2><span class="badge">${groups.length}梱包</span></div>
    <div class="shipment-list">${groups.map((group) => shipmentCard(group, kind)).join("") || `<div class="empty">該当する梱包はありません。</div>`}</div>
  </section>`;
}

async function exportClickPostCsv() {
  const selectedIds = new Set(state.selectedGroups);
  try {
    await loadData();
  } catch (error) {
    $("#csv-message").textContent = `注文状態を再確認できませんでした: ${error.message || "再読込してください"}`;
    return;
  }
  const message = $("#csv-message");
  const selected = allGroups().filter((group) => selectedIds.has(group.id));
  if (!selected.length) return;
  if (!selected.every(groupReady)) {
    message.textContent = "状態が変わった梱包があります。再読込してから選び直してください。";
    return;
  }
  const valid = [];
  const recipients = [];
  const issues = [];
  selected.forEach((group) => {
    const address = state.shipping.get(group.latestOrder.id) || {};
    const result = prepareClickPostRecipient(address, clickPostGroupContents(group.totalQuantity, group.orders.length));
    if (result.error) issues.push(`${group.latestOrder.orderCode || group.latestOrder.id}: ${result.error}`);
    else { valid.push(group); recipients.push(result.recipient); }
  });
  if (issues.length) {
    message.textContent = `出力対象から除外: ${issues.join(" / ")}`;
    if (!valid.length) return;
  }
  const button = $("#export-csv");
  button.disabled = true;
  message.textContent = "CSVを作成しています…";
  try {
    const chunks = chunkClickPostRecipients(recipients);
    const files = [];
    for (const chunk of chunks) files.push(await encodeWindows31J(clickPostCsvText(chunk)));
    const date = new Date().toISOString().slice(0, 10);
    const groupChunks = [];
    for (let index = 0; index < valid.length; index += 40) groupChunks.push(valid.slice(index, index + 40));
    const labels = groupChunks.map((chunk, index) => ({
      batchId: `cp-${Date.now()}-${index + 1}-${crypto.randomUUID().slice(0, 8)}`,
      fileName: `clickpost-${date}${groupChunks.length > 1 ? `-${index + 1}` : ""}.csv`,
      groups: chunk
    }));
    for (const item of labels) {
      let batch = writeBatch(db);
      let writes = 1;
      const orderCount = item.groups.reduce((sum, group) => sum + group.orders.length, 0);
      batch.set(doc(db, "goClickPostBatches", item.batchId), {
        batchId: item.batchId,
        fileName: item.fileName,
        campaignId: state.campaignId || "all",
        shipmentGroupIds: item.groups.map((group) => group.id),
        orderCount,
        packageCount: item.groups.length,
        createdAt: serverTimestamp()
      });
      for (const group of item.groups) {
        for (const order of group.orders) {
          if (writes >= 450) {
            await batch.commit();
            batch = writeBatch(db);
            writes = 0;
          }
          batch.update(doc(db, "goOrders", order.id), {
            shipmentGroupId: group.id,
            csvExportedAt: serverTimestamp(),
            csvExportBatchId: item.batchId,
            shippingLabelCreatedAt: serverTimestamp(),
            shippingLabelMemo: "クリックポストCSV出力",
            updatedAt: serverTimestamp()
          });
          writes += 1;
        }
      }
      await batch.commit();
    }
    files.forEach((bytes, index) => {
      const blob = new Blob([bytes], { type: "text/csv;charset=Shift_JIS" });
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(blob);
      anchor.download = labels[index].fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    });
    state.selectedGroups.clear();
    message.textContent = `${valid.length}梱包分を出力しました。${issues.length ? ` 除外: ${issues.join(" / ")}` : ""}`;
    await loadData();
  } catch (error) {
    console.error("GO CSV export failed", error);
    message.textContent = `CSV出力に失敗しました: ${error.message || "不明なエラー"}`;
  } finally {
    button.disabled = false;
  }
}

async function makeTrackingPreview() {
  const file = $("#history-file").files?.[0];
  const pasted = $("#history-text").value;
  const host = $("#tracking-results");
  const save = $("#tracking-save");
  state.trackingPreview = null;
  save.disabled = true;
  try {
    const rows = file
      ? parseClickPostHistoryCsv(decodeClickPostCsvBytes(new Uint8Array(await file.arrayBuffer())))
      : parseClickPostHistoryText(pasted);
    const candidates = allGroups().filter(groupUnshipped)
      .map((group) => ({
        ...group.latestOrder,
        shipping: state.shipping.get(group.latestOrder.id) || {},
        shipmentGroupId: group.id,
        shipmentOrders: group.orders
      }));
    const result = matchClickPostTrackingRows(rows, candidates);
    state.trackingPreview = result;
    host.innerHTML = `<p>${result.matched.length}件一致 / ${result.unmatched.length}件未一致</p>
      ${result.matched.map(({ record, trackingNumber, order }, index) => `<label class="selection">
        <input type="checkbox" data-track-match="${index}" checked>
        <span>${esc(record.name)} / ${esc(order.orderCode || order.id)} / ${esc(trackingNumber)}</span>
      </label>`).join("")}
      ${result.unmatched.map(({ record, reason }) => `<p class="warning-box">${esc(record.name || "氏名不明")} ${esc(record.trackingNumber)}: ${esc(reason)}</p>`).join("")}`;
    save.disabled = result.matched.length === 0;
  } catch (error) {
    host.innerHTML = `<p class="warning-box">${esc(error.message || "履歴を解析できませんでした")}</p>`;
  }
}

async function saveTrackingMatches() {
  const preview = state.trackingPreview;
  if (!preview) return;
  const chosen = $$("[data-track-match]:checked").map((input) => preview.matched[Number(input.dataset.trackMatch)]);
  if (!chosen.length) return;
  if (!window.confirm(`${chosen.length}梱包の全注文に追跡番号を登録して発送済みにしますか？`)) return;
  try {
    await loadData();
  } catch (error) {
    $("#tracking-results").insertAdjacentHTML("afterbegin", `<p class="warning-box">注文状態を再確認できませんでした: ${esc(error.message)}</p>`);
    return;
  }
  const freshCandidates = allGroups().filter(groupUnshipped)
    .map((group) => ({
      ...group.latestOrder,
      shipping: state.shipping.get(group.latestOrder.id) || {},
      shipmentGroupId: group.id,
      shipmentOrders: group.orders
    }));
  const refreshed = matchClickPostTrackingRows(chosen.map((match) => match.record), freshCandidates);
  if (refreshed.unmatched.length || refreshed.matched.length !== chosen.length) {
    $("#tracking-results").insertAdjacentHTML("afterbegin", `<p class="warning-box">注文状態または配送先が照合後に変わりました。再照合してください。</p>`);
    return;
  }
  const membersByTracking = new Map(refreshed.matched.map(({ order, trackingNumber }) =>
    [`${order.shipmentGroupId}|${trackingNumber}`, (order.shipmentOrders || [order]).map((member) => member.id).sort().join("|")]));
  for (const match of chosen) {
    const key = `${match.order.shipmentGroupId}|${match.trackingNumber}`;
    if (membersByTracking.get(key) !== (match.order.shipmentOrders || [match.order]).map((member) => member.id).sort().join("|")) {
      $("#tracking-results").insertAdjacentHTML("afterbegin", `<p class="warning-box">同梱グループが更新されました。再照合してください。</p>`);
      return;
    }
  }
  const batches = [];
  let batch = writeBatch(db);
  let writes = 0;
  for (const match of refreshed.matched) {
    const order = match.order;
    for (const member of order.shipmentOrders || [order]) {
      if (writes >= 450) { batches.push(batch); batch = writeBatch(db); writes = 0; }
      batch.update(doc(db, "goOrders", member.id), {
        shipmentGroupId: order.shipmentGroupId || order.id,
        trackingNumber: match.trackingNumber,
        status: "shipped",
        shippedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      writes += 1;
    }
  }
  if (writes) batches.push(batch);
  try {
    for (const next of batches) await next.commit();
    $("#tracking-dialog").close();
    await loadData();
  } catch (error) {
    console.error("GO tracking import failed", error);
    $("#tracking-results").insertAdjacentHTML("afterbegin", `<p class="warning-box">保存に失敗しました: ${esc(error.message)}</p>`);
  }
}

function renderHistory() {
  const unreadNotifications = state.adminNotifications.filter((notification) => notification.read !== true);
  const notificationRows = unreadNotifications.map((notification) => `<div class="log-row">
    <div class="log-main"><strong>${esc(notification.title || "共同購入の通知")}</strong>
      <div class="muted">${esc(notification.text || "")} ・ ${esc(dateText(notification.createdAt))}</div>
      ${notification.link?.url ? `<a class="tracking" href="${esc(notification.link.url)}">注文を開く</a>` : ""}</div>
    <button class="button button-outline" type="button" data-notification-read="${esc(notification.id)}">既読にする</button>
  </div>`).join("");
  const batches = state.batches.map((batch) => `<div class="log-row"><div class="log-main"><strong>${esc(batch.fileName || batch.id)}</strong>
    <div class="muted">${esc(dateText(batch.createdAt))} ・ ${Number(batch.packageCount) || 0}梱包 / ${Number(batch.orderCount) || 0}注文</div></div>
    <span class="badge">${esc(batch.batchId || batch.id)}</span></div>`).join("");
  const emails = state.emailLogs.map((log) => `<div class="log-row"><div class="log-main"><strong>発送完了メール ${esc(log.status === "sent" ? "送信済" : log.status === "failed" ? "送信失敗" : "送信中")}</strong>
    <div class="muted">${esc(log.to || "宛先なし")} ・ ${esc(dateText(log.sentAt || log.updatedAt))}<br>${esc(log.orderCodes?.join(", ") || log.shipmentGroupId || log.id)} ・ 追跡 ${esc(log.trackingNumber || "—")}${log.error ? `<br>エラー: ${esc(log.error)}` : ""}</div></div>
    <button class="button button-outline" type="button" data-shipping-email="${esc(log.shipmentGroupId || log.id)}">再送</button></div>`).join("");
  const receiptRows = filteredOrders().filter((order) =>
    order.receiptEmailSentAt || order.receiptEmailError || PAID.has(order.status) || order.status === "preparing" || order.status === "shipped")
    .map((order) => `<div class="log-row"><div class="log-main"><strong>入金確認 receipt ・ ${esc(order.orderCode || order.id)}</strong>
      <div class="muted">${esc(order.buyerEmail || order.receiptEmailTo || "宛先未登録")} ・ ${esc(order.receiptEmailSentAt ? dateText(order.receiptEmailSentAt) : order.receiptEmailError || "未送信")}</div></div>
      <button class="button button-outline" type="button" data-receipt="${esc(order.id)}">再送</button></div>`).join("");
  $("#history").innerHTML = `<div><h1>履歴・メールログ</h1><p class="subtle">管理者向け通知、CSV出力バッチと入金確認・発送完了メールの送信結果</p></div>
    ${campaignPicker()}
    <section class="section-card"><div class="section-title"><h2>管理者向け通知（未読 ${unreadNotifications.length}件）</h2></div>
      <div class="log-list">${notificationRows || `<div class="empty">未読通知はありません。</div>`}</div></section>
    <section class="section-card"><h2>クリックポストCSVバッチ</h2><div class="log-list">${batches || `<div class="empty">出力履歴はありません。</div>`}</div></section>
    <section class="section-card"><h2>発送完了メール（shipping）</h2><div class="log-list">${emails || `<div class="empty">発送メールの記録はありません。</div>`}</div></section>
    <section class="section-card"><h2>入金確認メール（receipt）</h2><div class="log-list">${receiptRows || `<div class="empty">入金確認メールの記録はありません。</div>`}</div></section>`;
}

function render() {
  $("#access-state").hidden = true;
  $("#dashboard").hidden = state.activeTab !== "dashboard";
  $("#orders").hidden = state.activeTab !== "orders";
  $("#shipping").hidden = state.activeTab !== "shipping";
  $("#history").hidden = state.activeTab !== "history";
  $$(".tab").forEach((button) => button.classList.toggle("is-active", button.dataset.tab === state.activeTab));
  window.dispatchEvent(new CustomEvent("go-admin-tab-change", { detail: { tab: state.activeTab } }));
  renderDashboard();
  renderOrders();
  renderShipping();
  renderHistory();
}

window.setGoAdminTab = (tab) => {
  if (!["dashboard", "orders", "shipping", "history"].includes(tab)) return;
  state.activeTab = tab;
  render();
};

async function updateOrderStatus(orderId) {
  const select = $(`[data-status-select="${CSS.escape(orderId)}"]`);
  const button = $(`[data-status-save="${CSS.escape(orderId)}"]`);
  button.disabled = true;
  try {
    await httpsCallable(functions, "updateOfficialGoOrderStatus")({ orderId, status: select.value });
    await loadData();
  } catch (error) {
    console.error("GO order status update failed", error);
    window.alert(`注文状態を更新できませんでした: ${error.message || "権限または注文状態を確認してください"}`);
  } finally {
    button.disabled = false;
  }
}

async function sendEmail(type, id) {
  const button = $(`[data-${type === "receipt" ? "receipt" : "shipping-email"}="${CSS.escape(id)}"]`);
  if (button) { button.disabled = true; button.textContent = "送信中…"; }
  try {
    const callable = type === "receipt" ? "resendGoReceiptEmail" : "resendGoShippingEmail";
    const payload = type === "receipt" ? { orderId: id, force: true } : { shipmentGroupId: id, force: true };
    const result = (await httpsCallable(functions, callable)(payload)).data;
    if (result?.status === "missing_email") throw new Error("メールアドレスが登録されていません");
    await loadData();
  } catch (error) {
    console.error("GO email resend failed", error);
    window.alert(`メールを送信できませんでした: ${error.message || "不明なエラー"}`);
    if (button) { button.disabled = false; button.textContent = "再送"; }
  }
}

async function markNotificationRead(notificationId) {
  try {
    await updateDoc(doc(db, "users", auth.currentUser.uid, "notifications", notificationId), { read: true });
    const notification = state.adminNotifications.find((item) => item.id === notificationId);
    if (notification) notification.read = true;
    renderHistory();
    renderNotificationBadge();
  } catch (error) {
    console.error("GO admin notification update failed", error);
    window.alert(`通知を既読にできませんでした: ${error.message || "不明なエラー"}`);
  }
}

document.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-tab]");
  if (tab) { state.activeTab = tab.dataset.tab; render(); return; }
  const campaign = event.target.closest("[data-campaign]");
  if (campaign) { state.campaignId = campaign.dataset.campaign; state.selectedGroups.clear(); render(); return; }
  const filter = event.target.closest("[data-status-filter]");
  if (filter) { state.statusFilter = filter.dataset.statusFilter; renderOrders(); return; }
  const quick = event.target.closest("[data-quick-tab]");
  if (quick) {
    if (quick.dataset.quickCampaign) state.campaignId = quick.dataset.quickCampaign;
    state.activeTab = quick.dataset.quickTab;
    if (quick.dataset.quickFilter === "review") state.statusFilter = "review";
    if (quick.dataset.quickFilter === "ready") state.activeTab = "shipping";
    render();
    return;
  }
  const statusSave = event.target.closest("[data-status-save]");
  if (statusSave) { updateOrderStatus(statusSave.dataset.statusSave); return; }
  const receipt = event.target.closest("[data-receipt]");
  if (receipt) { sendEmail("receipt", receipt.dataset.receipt); return; }
  const shipping = event.target.closest("[data-shipping-email]");
  if (shipping) sendEmail("shipping", shipping.dataset.shippingEmail);
  const notification = event.target.closest("[data-notification-read]");
  if (notification) markNotificationRead(notification.dataset.notificationRead);
});
document.addEventListener("input", (event) => {
  if (event.target.id === "order-search") {
    state.search = event.target.value;
    renderOrders();
    const input = $("#order-search");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
});
$("#refresh").addEventListener("click", () => loadData().catch((error) => showError(`再読込に失敗しました: ${error.message}`)));
$("#tracking-preview").addEventListener("click", makeTrackingPreview);
$("#tracking-save").addEventListener("click", saveTrackingMatches);

onAuthStateChanged(auth, async (user) => {
  if (!user || !ADMIN_UIDS.has(user.uid)) {
    $("#app").innerHTML = `<section class="panel">${user ? "管理者専用ページです。トップへ戻ります。" : "管理者認証が必要です。トップへ戻ります。"}</section>`;
    window.setTimeout(() => { window.location.replace("./"); }, 900);
    return;
  }
  try {
    await loadData();
  } catch (error) {
    console.error("GO admin initial load failed", error);
    showError(`管理情報を読み込めませんでした: ${error.message || "権限を確認してください"}`);
  }
});
