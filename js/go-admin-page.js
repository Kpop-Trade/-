import { getApps, getApp, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getMessaging, getToken, onMessage } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging.js";
import {
  collection, deleteField, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, startAfter, Timestamp, updateDoc, writeBatch, addDoc
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";
import { getPersistentFirestore } from "./firestore-db.js";
import { chunkClickPostRecipients, clickPostCsvText, encodeWindows31J, prepareClickPostRecipient } from "./clickpost-csv.mjs?v=20261220-go-admin";
import { decodeClickPostCsvBytes, matchClickPostTrackingRows, parseClickPostHistoryCsv, parseClickPostHistoryText } from "./clickpost-tracking.mjs?v=20261220-go-admin";
import { buildShipmentGroups, clickPostGroupContents, isShipmentExcluded, sameShipmentBuyer } from "./go-shipment-groups.mjs?v=20261221-shipment-exclusions1";
import { fromJstDateTimeLocal, goCampaignStatus, toJstDateTimeLocal } from "./go-campaign-schedule.mjs?v=20261220-campaign-management";
import { DEFAULT_GO_ROUND_BUNDLE_RULE, goRoundBundleRule } from "./go-round-bundle.mjs?v=20261223-round-bundle";
import { crossCampaignBundleLabel, ordersForCampaignView } from "./go-campaign-order-list.mjs?v=20261229-go-purchase";
import { buildCampaignPurchaseSummaries, formatPurchaseListText } from "./go-purchase-summary.mjs?v=20261229-go-purchase";
import { GO_CAMPAIGN_PHOTO_MAX, campaignPhotoEntries, campaignPhotoWrite } from "./go-campaign-photos.mjs?v=20261229-campaign-photos";

const firebaseConfig = {
  apiKey: "AIzaSyBB1_QTcXpF0Ap72tDaf5_CCUtNBwSlXCs",
  authDomain: "illit-7ecd4.firebaseapp.com",
  projectId: "illit-7ecd4",
  storageBucket: "illit-7ecd4.firebasestorage.app",
  messagingSenderId: "1060277997826",
  appId: "1:1060277997826:web:e47d21d9edc538bb86321b"
};
const ADMIN_UIDS = new Set(["Ay6VCS8HTgM3RqjDYZ0wKdHrSKz1", "GvVhAmT56GZjsWrl1YRaStB81im1"]);
const ADMIN_PUSH_VAPID_KEY = "BDDp7KKSAF7CUspZG5J6wnkIqJlwgPaabfUnjuAQd8EcIgeiVj8zzazsy_O4Ick_t8w__7NasrngncK102c7wWg";
let adminPushBound = false;
const CAMPAIGN_IMAGE_UPLOAD_WORKER = "https://mybias-upload-worker.darekatoosyaberi.workers.dev";
const CAMPAIGN_IMAGE_R2_ORIGIN = "https://pub-6612f3e521bc46d28b3418eff56b5f4c.r2.dev";
const STATUS = {
  pending: "確認待ち", awaiting_payment: "入金待ち", reported: "支払い報告済",
  confirmed: "入金済", paid: "入金済", preparing: "発送準備中",
  shipped: "発送済", cancelled: "キャンセル", expired: "期限切",
  refund_pending: "返金待ち", refunded: "返金完了"
};
function hasPendingPayPayReport(order) {
  return order?.paymentMethod === "paypay" && order.status === "awaiting_payment" && !!order.paymentReportedAt;
}
function orderStatusLabel(order) {
  return hasPendingPayPayReport(order)
    ? "支払い報告あり（入金確認待ち）"
    : STATUS[order.status] || order.status;
}
const STATUS_OPTION_GROUPS = [
  ["確認・振込", [["pending", "確認待ち"], ["reported", "支払い報告済"]]],
  ["入金・発送", [["awaiting_payment", "入金待ち"], ["confirmed", "入金済"], ["preparing", "発送準備中"], ["shipped", "発送済"]]],
  ["キャンセル・返金", [["cancelled", "キャンセル"], ["expired", "期限切"], ["refund_pending", "返金待ち"], ["refunded", "返金完了"]]]
];
const PAID = new Set(["confirmed", "paid"]);
const SHIP_READY = new Set(["confirmed", "paid", "preparing"]);
const DEFAULT_PAYMENT_SETTINGS = {
  bankTransferEnabled: true,
  bankName: "",
  bankBranch: "",
  bankAccountType: "普通",
  bankAccountNumber: "",
  bankAccountHolder: "",
  bankNote: "お振込手数料はお客様負担となります。振込人名義は注文者名と一致させてください。",
  paypayEnabled: false,
  paypayDisplayName: "",
  paypayQrUrl: "",
  paypayReceiveUrl: "",
  paypayNote: "※PayPayマネーのみ対応（マネーライト不可）。"
};
const BULK_STATUS_OPTIONS = [
  ["pending", "確認待ち"], ["awaiting_payment", "入金待ち"], ["reported", "支払い報告済"],
  ["confirmed", "入金済"], ["preparing", "発送準備中"], ["shipped", "発送済"],
  ["cancelled", "キャンセル"], ["expired", "期限切"], ["refund_pending", "返金待ち"]
];
const pageParams = new URLSearchParams(window.location.search);
const requestedTab = pageParams.get("tab");
const initialTab = {
  dashboard: ["overview", "orders"],
  orders: ["go", "orders"],
  shipping: ["go", "shipping"],
  purchase: ["go", "purchase"],
  history: ["go", "history"],
  "payment-settings": ["go", "payment-settings"]
}[requestedTab] || ["overview", "orders"];
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getPersistentFirestore(app);
const functions = getFunctions(app, "asia-northeast1");
const state = {
  orders: [], shipping: new Map(), batches: [], emailLogs: [], adminNotifications: [], campaignRecords: new Map(),
  campaignPurchases: new Map(),
  users: [], usersLoaded: false, reports: [], campaignId: "", statusFilter: "all", search: "", selectedGroups: new Set(),
  paymentSettings: { ...DEFAULT_PAYMENT_SETTINGS }, paymentSettingsLoaded: false, paymentSettingsInitializedFromLegacy: false,
  mainTab: initialTab[0], goSub: initialTab[1], shipFilter: "ready", userFilter: "all", userSearch: "",
  trackingPreview: null, exportingCsv: false, manualShipmentDraft: null, campaignImages: [], campaignImageUploading: false,
  campaignPhotoEdit: null,
  deepLinkOrderId: pageParams.get("orderId") || ""
};
if (pageParams.get("filter") === "review") state.statusFilter = "review";
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
function appRoot() {
  return document.querySelector("#go-admin-shell #app") || document.querySelector("main#app");
}
function accessStateEl() {
  return appRoot()?.querySelector("#access-state") || document.querySelector("#access-state");
}
function adminContentEl() {
  return appRoot()?.querySelector("#admin-content") || document.querySelector("#admin-content");
}
function clearAccessLoading() {
  const host = accessStateEl();
  if (host) host.hidden = true;
}
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
function isPayPayUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:"
      && (url.hostname === "paypay.ne.jp" || url.hostname.endsWith(".paypay.ne.jp"));
  } catch (_) {
    return false;
  }
}
function normalizedGoXHandle(value) {
  const handle = String(value || "").trim().replace(/^@/, "");
  return /^[A-Za-z0-9_]{1,15}$/.test(handle) ? handle : "";
}
const money = (value) => `¥${(Number(value) || 0).toLocaleString("ja-JP")}`;
const dateText = (value) => {
  const date = value?.toDate?.() || (value instanceof Date ? value : null);
  return date ? new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" }).format(date) : "—";
};
const campaigns = () => [...new Set([
  ...state.orders.map((order) => String(order.campaignId || "")),
  ...state.campaignRecords.keys()
].filter(Boolean))].sort();
const selectableCampaigns = () => campaigns().filter((campaignId) => {
  const campaign = state.campaignRecords.get(campaignId);
  return !campaign || (campaign.deleted !== true && !campaign.deletedAt);
});
const filteredOrders = () => state.orders.filter((order) =>
  !state.campaignId || order.campaignId === state.campaignId);
const allShipmentGroups = () => buildShipmentGroups(state.orders, state.shipping);
const allGroups = () => allShipmentGroups().filter((group) =>
  !state.campaignId || group.orders.some((order) => order.campaignId === state.campaignId));
const activeReports = () => state.reports.filter((report) => (report.status || "open") !== "done");
const groupReady = (group) => group.orders.every((order) => SHIP_READY.has(order.status))
  && !group.hasExistingShipment;
const groupUnshipped = (group) => group.orders.every((order) => SHIP_READY.has(order.status))
  && !group.hasTracking;
const groupShipped = (group) => group.orders.every((order) => order.status === "shipped" && order.trackingNumber);
const hasPaymentHold = (group) => group.hasUnpaid;
const MANUAL_SHIPMENT_BLOCKED_STATUSES = new Set([
  "cancelled", "expired", "refunded", "refund_pending", "shipped", "completed"
]);
const hasCreatedClickPostLabel = (order) => !!(
  order?.csvExportedAt || order?.csvExportBatchId || order?.shippingLabelCreatedAt
  || order?.shippingLabelMemo || order?.clickpostExported === true
);
const orderBlocksManualShipment = (order) => !order
  || MANUAL_SHIPMENT_BLOCKED_STATUSES.has(order.status)
  || !!order.trackingNumber
  || hasCreatedClickPostLabel(order);
const canManuallyRegroup = (group) => !!group?.orders?.length
  && group.orders.every((order) => !orderBlocksManualShipment(order));
const canSplitShipmentGroup = (group) => !!group?.orders && group.orders.length > 1
  && group.orders.every((order) => !orderBlocksManualShipment(order));

function showError(message) {
  const host = accessStateEl();
  if (!host) return;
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
  const [batchSnap, emailSnap, campaignSnap, notificationSnap, reportsSnap, paymentSettingsSnap] = await Promise.all([
    getDocs(query(collection(db, "goClickPostBatches"), orderBy("createdAt", "desc"), limit(100))),
    getDocs(query(collection(db, "goShipmentEmailLogs"), orderBy("updatedAt", "desc"), limit(100))),
    getDocs(collection(db, "goCampaigns")),
    getDocs(collection(db, "users", auth.currentUser.uid, "notifications")),
    getDocs(query(collection(db, "reports"), orderBy("createdAt", "desc"))),
    getDoc(doc(db, "settings", "payment"))
  ]);
  state.batches = batchSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
  state.emailLogs = emailSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
  state.adminNotifications = notificationSnap.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }))
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  state.reports = reportsSnap.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
  state.campaignRecords = new Map(campaignSnap.docs.map((entry) => [entry.id, entry.data()]));
  state.campaignPurchases = new Map();
  const purchaseCampaignIds = [...new Set([
    ...state.campaignRecords.keys(),
    ...state.orders.map((order) => String(order.campaignId || ""))
  ].filter(Boolean))];
  await Promise.all(purchaseCampaignIds.map(async (campaignId) => {
    const purchaseSnap = await getDoc(doc(db, "goCampaigns", campaignId, "private", "purchase"));
    if (purchaseSnap.exists()) state.campaignPurchases.set(campaignId, purchaseSnap.data());
  }));
  if (paymentSettingsSnap.exists()) {
    state.paymentSettings = { ...DEFAULT_PAYMENT_SETTINGS, ...paymentSettingsSnap.data() };
    state.paymentSettingsLoaded = true;
    state.paymentSettingsInitializedFromLegacy = false;
  } else {
    const legacyBankSnap = await getDoc(doc(db, "goCampaigns", "official", "private", "bank"));
    const legacyBank = legacyBankSnap.exists() ? legacyBankSnap.data() : {};
    state.paymentSettings = {
      ...DEFAULT_PAYMENT_SETTINGS,
      bankName: String(legacyBank.bankName || ""),
      bankBranch: String(legacyBank.branchName || ""),
      bankAccountType: ["普通", "当座"].includes(legacyBank.accountType) ? legacyBank.accountType : "普通",
      bankAccountNumber: String(legacyBank.accountNumber || ""),
      bankAccountHolder: String(legacyBank.accountHolder || "")
    };
    state.paymentSettingsLoaded = true;
    state.paymentSettingsInitializedFromLegacy = !!legacyBank.accountNumber;
  }
  const ids = selectableCampaigns();
  if (state.campaignId && !ids.includes(state.campaignId)) state.campaignId = "";
  render();
  renderNotificationBadge();
  if (state.deepLinkOrderId) {
    state.mainTab = "go";
    state.goSub = "orders";
    render();
    const target = document.getElementById(`go-order-${state.deepLinkOrderId}`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    state.deepLinkOrderId = "";
  }
}

async function loadUsers() {
  const snapshot = await getDocs(collection(db, "users"));
  state.users = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
  state.usersLoaded = true;
  if (state.mainTab === "users") renderUsers();
}

function renderNotificationBadge() {
  const unread = state.adminNotifications.filter((notification) => notification.read !== true).length;
  const badge = $("#admin-notification-count");
  if (badge) {
    badge.textContent = unread > 99 ? "99+" : String(unread);
    badge.hidden = unread === 0;
  }
}

function campaignPicker() {
  const ids = selectableCampaigns();
  return `<div class="campaign-picker" role="group" aria-label="募集切替">
    <button class="campaign-chip ${!state.campaignId ? "is-active" : ""}" type="button" data-campaign="">すべて</button>
    ${ids.map((id) => {
      const campaign = state.campaignRecords.get(id);
      const canShare = id === "official" || campaign?.type === "official";
      return `<span class="campaign-picker-item"><button class="campaign-chip ${state.campaignId === id ? "is-active" : ""}" type="button" data-campaign="${esc(id)}">
        ${campaignThumbnail(id, "campaign-chip-thumb")}
        <span>${esc(campaignTitle(id))}</span>
      </button>${canShare ? `<button class="button button-outline button-sm campaign-link-copy" type="button" data-copy-campaign-link="${esc(id)}">リンクをコピー</button>` : ""}</span>`;
    }).join("")}
  </div>`;
}

function campaignTitle(campaignId) {
  return String(state.campaignRecords.get(campaignId)?.title || campaignId || "共同購入");
}
async function copyCampaignLink(campaignId) {
  const link = `https://mybias.jp/?go=${encodeURIComponent(campaignId)}`;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(link);
    } else {
      const field = document.createElement("textarea");
      field.value = link;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      let copied;
      try {
        field.select();
        copied = document.execCommand("copy");
      } finally {
        field.remove();
      }
      if (!copied) throw new Error("コピーに失敗しました");
    }
    showToast("募集リンクをコピーしました");
  } catch (error) {
    console.error("GO campaign link copy failed", error);
    showToast("募集リンクをコピーできませんでした");
  }
}
function campaignSupportsOrderActions(campaignId) {
  const id = String(campaignId || "");
  const campaign = state.campaignRecords.get(id);
  return id === "official" || campaign?.type === "official";
}

function campaignPhotoUrl(campaignId) {
  const campaign = state.campaignRecords.get(campaignId) || {};
  const photo = String(campaign.imageUrls?.[0] || campaign.coverImageUrl || "").trim();
  return /^https:\/\//i.test(photo) ? photo : "";
}

function campaignThumbnail(campaignId, className = "campaign-thumbnail") {
  const photo = campaignPhotoUrl(campaignId);
  return photo
    ? `<img class="${className}" src="${esc(photo)}" alt="" loading="lazy">`
    : `<span class="${className} campaign-thumbnail-placeholder" aria-hidden="true">💿</span>`;
}

function campaignRecruitmentLabel(campaignId) {
  const campaign = state.campaignRecords.get(campaignId);
  if (!campaign) return "状態未設定";
  if (campaign.deleted === true || campaign.deletedAt) return "削除済み";
  if ("active" in campaign || campaign.startAt || campaign.endAt) return goCampaignStatus(campaign);
  return String(campaign.recruitmentStatus || campaign.status || "状態未設定");
}

function quickLink(label, tab, filter, campaignId = "") {
  return `<button class="quick-link" type="button" data-quick-tab="${tab}" data-quick-filter="${filter}" data-quick-campaign="${esc(campaignId)}">${label}</button>`;
}

function renderDashboard() {
  const orders = filteredOrders();
  const groups = allGroups();
  const count = (predicate) => orders.filter(predicate).length;
  const confirmation = count((order) => order.status === "reported" || order.status === "pending" || hasPendingPayPayReport(order));
  const awaiting = count((order) => order.status === "awaiting_payment" && !hasPendingPayPayReport(order));
  const ready = groups.filter(groupReady).length;
  const reportCount = activeReports().length;
  const activities = [
    ...orders.map((order) => ({
      at: order.reportedAt || order.createdAt,
      title: `${order.status === "reported" ? "振込完了報告" : hasPendingPayPayReport(order) ? "PayPay支払い報告（確認待ち）" : "共同購入の注文"}：${order.transferName || order.orderCode || order.id}`,
      detail: `${order.orderCode || order.id}・${money(order.totalAmount)}・${orderStatusLabel(order)}`,
      status: orderStatusLabel(order),
      positive: PAID.has(order.status) || order.status === "shipped"
    })),
    ...state.emailLogs.map((log) => ({
      at: log.sentAt || log.updatedAt,
      title: `発送完了メール：${log.to || "宛先不明"}`,
      detail: `${log.orderCodes?.join(", ") || log.shipmentGroupId || log.id}・${dateText(log.sentAt || log.updatedAt)}`,
      status: log.status === "sent" ? "送信済" : log.status === "failed" ? "送信失敗" : "送信中",
      positive: log.status === "sent"
    }))
  ].sort((a, b) => (b.at?.toMillis?.() || 0) - (a.at?.toMillis?.() || 0)).slice(0, 3);
  const campaignCards = campaigns().map((campaignId) => {
    const campaignOrders = state.orders.filter((order) => order.campaignId === campaignId);
    const campaignGroups = buildShipmentGroups(campaignOrders, state.shipping);
    const campaignCount = (predicate) => campaignOrders.filter(predicate).length;
    const campaignConfirmation = campaignCount((order) => order.status === "pending" || order.status === "reported" || hasPendingPayPayReport(order));
    const campaignReady = campaignGroups.filter(groupReady).length;
    const campaignHeld = campaignGroups.filter(hasPaymentHold).length;
    const campaignSales = campaignOrders.filter((order) => PAID.has(order.status) || order.status === "preparing" || order.status === "shipped")
      .reduce((sum, order) => sum + (Number(order.totalAmount) || 0), 0);
    return `<article class="card campaign-card"><div class="section-title"><h2>${esc(state.campaignRecords.get(campaignId)?.title || campaignId)}</h2><span class="badge">${campaignOrders.length}注文</span></div>
      <div class="stats">
        ${stat("総注文数", campaignOrders.length)}
        ${stat("入金待ち", campaignCount((order) => order.status === "awaiting_payment" && !hasPendingPayPayReport(order)))}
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
  $("#overview").innerHTML = `
    <div><h1>運営概要</h1><p class="subtle">共同購入とユーザー対応の状況</p></div>
    <div class="kpi-grid">
      <button class="kpi-tile" type="button" data-main-jump="go" data-go-sub="orders" data-filter="review">
        <span class="kpi-label">確認待ち</span><strong class="kpi-value accent">${confirmation}</strong>
      </button>
      <button class="kpi-tile" type="button" data-main-jump="go" data-go-sub="orders" data-filter="awaiting">
        <span class="kpi-label">入金待ち</span><strong class="kpi-value">${awaiting}</strong>
      </button>
      <button class="kpi-tile" type="button" data-main-jump="go" data-go-sub="shipping" data-ship-filter="ready">
        <span class="kpi-label">発送準備OK</span><strong class="kpi-value">${ready}</strong>
      </button>
      <button class="kpi-tile" type="button" data-open-notifications>
        <span class="kpi-label">未読通知</span><strong class="kpi-value">${state.adminNotifications.filter((item) => item.read !== true).length}</strong>
      </button>
    </div>
    <div class="section-label"><span>やること</span></div>
    <div class="list-group">
      <button class="list-row" type="button" data-main-jump="go" data-go-sub="orders" data-filter="review">
        <span class="row-main"><strong class="row-title">入金確認を行う</strong><span class="row-sub">振込報告が届いている注文</span></span><span class="pill pill-rose">${confirmation}件</span>
      </button>
      <button class="list-row" type="button" data-main-jump="go" data-go-sub="shipping" data-ship-filter="ready">
        <span class="row-main"><strong class="row-title">クリックポストCSV出力</strong><span class="row-sub">1梱包1行・Shift-JIS・40件上限</span></span><span class="pill">${ready}梱包</span>
      </button>
      <button class="list-row" type="button" data-main-jump="users" data-user-filter="reported">
        <span class="row-main"><strong class="row-title">通報の確認</strong><span class="row-sub">未対応のユーザー通報</span></span><span class="pill ${reportCount ? "pill-warning" : "pill-success"}">${reportCount}件</span>
      </button>
    </div>
    <div class="section-label"><span>最近のアクティビティ</span></div>
    <div class="list-group">${activities.map((activity) => `<div class="list-row">
      <span class="row-main"><strong class="row-title">${esc(activity.title)}</strong><span class="row-sub">${esc(activity.detail)}</span></span>
      <span class="pill ${activity.positive ? "pill-success" : "pill-rose"}">${esc(activity.status)}</span>
    </div>`).join("") || `<div class="empty">最近のアクティビティはありません。</div>`}</div>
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
  if (filter === "review") return order.status === "pending" || order.status === "reported" || hasPendingPayPayReport(order);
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

function shipmentOrderIds(group) {
  return group.orders.map((order) => order.id).sort();
}

function shipmentAddressText(orderId) {
  const address = state.shipping.get(orderId) || {};
  return [address.name || "氏名なし", address.zip ? `〒${address.zip}` : "", address.address1, address.address2]
    .filter(Boolean).join(" ");
}

function manualShipmentOrder(order) {
  return `<li><strong>${esc(order.orderCode || order.id)}</strong> ・ ${esc(campaignTitle(order.campaignId))} ・ ${esc(STATUS[order.status] || order.status)} ・ ${esc((order.items || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0))}枚</li>`;
}

function renderManualShipmentCandidates() {
  const draft = state.manualShipmentDraft;
  if (!draft || draft.mode !== "merge") return;
  const groups = allShipmentGroups();
  const base = groups.find((group) => group.id === draft.baseGroupId);
  if (!base) {
    state.manualShipmentDraft = null;
    closeSheet();
    showToast("元の梱包が見つかりません。注文一覧を更新してください");
    return;
  }
  const candidates = groups.filter((group) => group.id !== base.id && canManuallyRegroup(group))
    .map((group) => ({
      group,
      sameBuyer: sameShipmentBuyer(base.orders, group.orders, state.shipping)
    }))
    .sort((left, right) => Number(right.sameBuyer) - Number(left.sameBuyer)
      || (right.group.latestOrder.createdAt?.toMillis?.() || 0) - (left.group.latestOrder.createdAt?.toMillis?.() || 0));
  const baseOrders = base.orders.map(manualShipmentOrder).join("");
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">他の注文と同梱する</strong></div>
    <p class="sheet-copy">この梱包に追加する未発送注文を選択してください。同一購入者の候補を優先表示しています。別募集・別名義の注文も選べます。</p>
    <div class="manual-shipment-current"><strong>現在の梱包</strong><ul>${baseOrders}</ul></div>
    <div class="manual-shipment-candidates">${candidates.map(({ group, sameBuyer }) => `<label class="selection manual-shipment-candidate">
      <input type="checkbox" data-manual-shipment-candidate="${esc(group.id)}" ${draft.selectedGroupIds.includes(group.id) ? "checked" : ""}>
      <span><strong>${sameBuyer ? `<span class="pill pill-success">同一購入者</span> ` : ""}${group.orders.map((order) => esc(order.orderCode || order.id)).join("、")}</strong>
        <span class="muted">${esc([...new Set(group.orders.map((order) => campaignTitle(order.campaignId)))].join(" / "))} ・ ${group.orders.length}件 / ${group.totalQuantity}枚 ・ ${esc(shipmentAddressText(group.addressOrder.id))}</span>
        ${group.hasExistingShipment ? `<span class="muted">クリックポスト書き出し済みのため同梱できません</span>` : ""}
      </span>
    </label>`).join("") || `<div class="empty">同梱できる未発送注文はありません。</div>`}</div>
    <p class="warning-box" id="manual-shipment-error" role="alert"></p>
    <button class="button" style="width:100%;margin-top:12px" type="button" data-manual-shipment-next>注文と住所を確認する</button>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>キャンセル</button>`);
}

function renderManualShipmentConfirmation() {
  const draft = state.manualShipmentDraft;
  if (!draft) return;
  const orders = draft.orderIds.map((id) => state.orders.find((order) => order.id === id)).filter(Boolean);
  const totalQuantity = orders.reduce((sum, order) =>
    sum + (order.items || []).reduce((itemSum, item) => itemSum + (Number(item.qty) || 0), 0), 0);
  const hasExistingLabels = orders.some(hasCreatedClickPostLabel);
  const addressOrder = orders.find((order) => order.id === draft.addressOrderId) || orders[0];
  const addressOptions = orders.map((order) => `<option value="${esc(order.id)}" ${order.id === addressOrder?.id ? "selected" : ""}>${esc(order.orderCode || order.id)} ・ ${esc(shipmentAddressText(order.id))}</option>`).join("");
  const split = draft.mode === "split";
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">${split ? "同梱を解除する" : "同梱内容の確認"}</strong></div>
    <p class="sheet-copy">${split ? "各注文を別々の梱包に分けます。" : "以下の注文を同一梱包にまとめます。"}</p>
    <div class="manual-shipment-confirm">
      <strong>${orders.length}件 / 合計 ${totalQuantity}枚</strong>
      <ul>${orders.map(manualShipmentOrder).join("")}</ul>
    </div>
    ${split ? `<div class="manual-shipment-address"><strong>分割後の届け先</strong><p>各注文それぞれに登録された住所を使用します。</p></div>` :
      `<label class="manual-shipment-address"><strong>採用する届け先住所</strong>
        <select class="field" data-manual-shipment-address>${addressOptions}</select>
        <span>${esc(shipmentAddressText(addressOrder?.id || ""))}</span>
      </label>`}
    ${hasExistingLabels ? `<p class="warning-box">クリックポスト書き出し済みの注文は同梱・分割できません。</p>` : ""}
    ${split ? `<p class="warning-box">未発送かつクリックポスト未書き出しの注文だけ分割できます。</p>` : `<p class="warning-box">別募集・別名義の注文を含む場合、注文番号と届け先住所を確認してから確定してください。</p>`}
    <p class="warning-box" id="manual-shipment-error" role="alert"></p>
    ${!split ? `<button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-manual-shipment-back>注文選択に戻る</button>` : ""}
    <button class="button" style="width:100%;margin-top:8px" type="button" data-manual-shipment-save>${split ? "同梱を解除する" : "この内容で同梱する"}</button>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>キャンセル</button>`);
}

function openManualShipmentCandidates(orderId) {
  const base = allShipmentGroups().find((group) => group.orders.some((order) => order.id === orderId));
  if (!base || !canManuallyRegroup(base)) {
    showToast("未発送かつクリックポスト未書き出しの注文だけ同梱できます");
    return;
  }
  state.manualShipmentDraft = {
    mode: "merge",
    baseGroupId: base.id,
    selectedGroupIds: [],
    groupSnapshots: [],
    orderIds: [],
    addressOrderId: base.addressOrder?.id || base.latestOrder.id
  };
  renderManualShipmentCandidates();
}

function prepareManualShipmentConfirmation() {
  const draft = state.manualShipmentDraft;
  if (!draft || draft.mode !== "merge") return;
  const selectedIds = $$("#sheet-content [data-manual-shipment-candidate]:checked")
    .map((input) => input.dataset.manualShipmentCandidate);
  if (!selectedIds.length) {
    $("#manual-shipment-error").textContent = "同梱する注文を1件以上選択してください。";
    return;
  }
  const groupsById = new Map(allShipmentGroups().map((group) => [group.id, group]));
  const selectedGroups = [groupsById.get(draft.baseGroupId), ...selectedIds.map((id) => groupsById.get(id))];
  if (selectedGroups.some((group) => !group || !canManuallyRegroup(group))) {
    $("#manual-shipment-error").textContent = "注文状態が変わりました。注文選択からやり直してください。";
    return;
  }
  const orderIds = [...new Set(selectedGroups.flatMap((group) => group.orders.map((order) => order.id)))];
  if (orderIds.length > 450) {
    $("#manual-shipment-error").textContent = "一度に変更できる注文は450件までです。対象を分けてください。";
    return;
  }
  draft.selectedGroupIds = selectedIds;
  draft.groupSnapshots = selectedGroups.map((group) => ({ id: group.id, orderIds: shipmentOrderIds(group) }));
  draft.orderIds = orderIds;
  draft.addressOrderId = selectedGroups[0].addressOrder?.id || selectedGroups[0].latestOrder.id;
  renderManualShipmentConfirmation();
}

function openManualShipmentSplit(groupId) {
  const group = allShipmentGroups().find((entry) => entry.id === groupId);
  if (!canSplitShipmentGroup(group)) {
    showToast("未発送かつクリックポスト未書き出しの注文が2件以上ある梱包だけ解除できます");
    return;
  }
  const members = group.isManual
    ? state.orders.filter((order) => order.shipmentGroupManual === true && order.shipmentGroupId === group.id)
    : group.orders;
  if (members.length > 450) {
    showToast("一度に変更できる注文は450件までです");
    return;
  }
  state.manualShipmentDraft = {
    mode: "split",
    sourceGroupId: group.id,
    groupSnapshots: [{ id: group.id, orderIds: shipmentOrderIds(group) }],
    visibleOrderIds: shipmentOrderIds(group),
    orderIds: members.map((order) => order.id),
    addressOrderId: ""
  };
  renderManualShipmentConfirmation();
}

async function saveManualShipmentGrouping(button) {
  const draft = state.manualShipmentDraft;
  if (!draft || button.disabled) return;
  const label = draft.mode === "split" ? "同梱解除" : "同梱";
  button.disabled = true;
  button.textContent = "保存中…";
  try {
    await loadData();
    const groupsById = new Map(allShipmentGroups().map((group) => [group.id, group]));
    if (draft.mode === "merge") {
      const currentGroups = draft.groupSnapshots.map((snapshot) => groupsById.get(snapshot.id));
      const unchanged = currentGroups.every((group, index) => group
        && canManuallyRegroup(group)
        && JSON.stringify(shipmentOrderIds(group)) === JSON.stringify(draft.groupSnapshots[index].orderIds));
      if (!unchanged) throw new Error("注文または届け先の状態が変わりました。選択し直してください");
      const currentOrderIds = [...new Set(currentGroups.flatMap((group) => group.orders.map((order) => order.id)))];
      if (JSON.stringify(currentOrderIds.slice().sort()) !== JSON.stringify(draft.orderIds.slice().sort())
        || !draft.orderIds.includes(draft.addressOrderId)) {
        throw new Error("注文または届け先の状態が変わりました。選択し直してください");
      }
    } else {
      const group = groupsById.get(draft.sourceGroupId);
      const currentMembers = group?.isManual
        ? state.orders.filter((order) => order.shipmentGroupManual === true && order.shipmentGroupId === group.id)
        : group?.orders || [];
      const unchanged = group
        && group.orders.length >= 2
        && JSON.stringify(shipmentOrderIds(group)) === JSON.stringify(draft.visibleOrderIds)
        && JSON.stringify(currentMembers.map((order) => order.id).sort()) === JSON.stringify(draft.orderIds.slice().sort())
        && currentMembers.every((order) => !orderBlocksManualShipment(order));
      if (!unchanged) throw new Error("梱包の状態が変わりました。注文一覧を更新してください");
    }

    const batch = writeBatch(db);
    const manualShipmentDenied = new Error("未発送かつクリックポスト未書き出しの注文だけ同梱・分割できます");
    if (draft.mode === "merge") {
      const groupId = `manual-${crypto.randomUUID()}`;
      for (const orderId of draft.orderIds) {
        const order = state.orders.find((entry) => entry.id === orderId);
        if (!order || orderBlocksManualShipment(order)) throw manualShipmentDenied;
        batch.update(doc(db, "goOrders", order.id), {
          shipmentGroupId: groupId,
          shipmentGroupManual: true,
          shipmentAddressOrderId: draft.addressOrderId,
          updatedAt: serverTimestamp()
        });
      }
    } else {
      for (const orderId of draft.orderIds) {
        const order = state.orders.find((entry) => entry.id === orderId);
        if (!order || orderBlocksManualShipment(order)) throw manualShipmentDenied;
        batch.update(doc(db, "goOrders", order.id), {
          shipmentGroupId: `manual-${crypto.randomUUID()}`,
          shipmentGroupManual: true,
          shipmentAddressOrderId: order.id,
          updatedAt: serverTimestamp()
        });
      }
    }
    await batch.commit();
    state.manualShipmentDraft = null;
    closeSheet();
    await loadData();
    showToast(`${draft.mode === "split" ? "同梱を解除" : "注文を同梱"}しました`);
  } catch (error) {
    console.error(`GO manual shipment ${label} failed`, error);
    const errorEl = $("#manual-shipment-error");
    if (errorEl) errorEl.textContent = error.message || `${label}を保存できませんでした`;
    showToast(`${label}を保存できませんでした`);
    button.disabled = false;
    button.textContent = draft.mode === "split" ? "同梱を解除する" : "この内容で同梱する";
  }
}

function orderCard(order, shipmentGroup) {
  const ship = state.shipping.get(order.id) || {};
  const buyerEmail = String(order.buyerEmail || "").trim();
  const contact = String(order.contact || "").trim();
  const xHandle = normalizedGoXHandle(order.xHandle);
  const distinctContact = contact && contact.toLowerCase() !== buyerEmail.toLowerCase() ? contact : "";
  const canConfirmPayment = campaignSupportsOrderActions(order.campaignId)
    && ["pending", "reported", "awaiting_payment"].includes(order.status);
  const crossBundleLabel = state.campaignId && shipmentGroup
    ? crossCampaignBundleLabel(shipmentGroup.orders, state.campaignId, campaignTitle)
    : "";
  const bundleAddress = crossBundleLabel
    ? shipmentAddressText((shipmentGroup.addressOrder || order).id)
    : "";
  return `<article class="order-row" id="go-order-${esc(order.id)}">
    <button class="order-card-open" type="button" data-order-detail="${esc(order.id)}" aria-label="${esc(order.orderCode || order.id)} の注文詳細を開く">
      <span class="order-summary"><strong class="order-code">${esc(order.orderCode || order.id)}</strong><span class="badge">${esc(orderStatusLabel(order))}</span></span>
      <span class="item-list">${(order.items || []).map((item) => `${esc(item.memberName)} × ${esc(item.qty)}`).join("、") || "明細なし"}</span>
      ${!state.campaignId ? `<span class="order-campaign-meta">${campaignThumbnail(order.campaignId, "order-campaign-thumb")}<span>${esc(campaignTitle(order.campaignId))}</span></span>` : ""}
      ${crossBundleLabel ? `<span class="order-cross-bundle"><span class="badge warning">${esc(crossBundleLabel)}</span><span class="order-info">発送先 ${esc(bundleAddress)}</span></span>` : ""}
      <span class="order-info">${order.paymentMethod === "paypay" ? "PayPay" : "銀行振込"} / ${esc(order.transferName || "—")} / 氏名 ${esc(ship.name || "—")} / ${esc(buyerEmail || "メール未登録")}<br>${money(order.totalAmount)}${distinctContact ? ` ・ 連絡先 ${esc(distinctContact)}` : ""}</span>
      ${order.trackingNumber ? `<span class="order-info">追跡番号 ${esc(order.trackingNumber)}</span>` : ""}
    </button>
    ${canConfirmPayment || (shipmentGroup && canManuallyRegroup(shipmentGroup)) ? `<div class="order-quick-actions">
      ${canConfirmPayment ? `<button class="button button-sm" type="button" data-confirm-payment="${esc(order.id)}">入金確認</button>` : ""}
      ${shipmentGroup && canManuallyRegroup(shipmentGroup) ? `<button class="button button-outline button-sm" type="button" data-manual-shipment-start="${esc(order.id)}">他の注文と同梱</button>` : ""}
    </div>` : ""}
    ${xHandle ? `<a class="tracking order-info" href="https://x.com/${encodeURIComponent(xHandle)}" target="_blank" rel="noopener noreferrer">X：@${esc(xHandle)}</a>` : ""}
  </article>`;
}

function campaignSummaryBar() {
  if (!state.campaignId) return "";
  const campaignOrders = filteredOrders();
  const paid = campaignOrders.filter((order) => PAID.has(order.status)
    || order.status === "preparing" || order.status === "shipped").length;
  const unpaid = campaignOrders.filter((order) =>
    ["pending", "awaiting_payment", "reported"].includes(order.status)).length;
  const campaign = state.campaignRecords.get(state.campaignId);
  const hasRecord = !!campaign && campaign.deleted !== true && !campaign.deletedAt;
  return `<section class="campaign-summary-bar" aria-label="${esc(campaignTitle(state.campaignId))}の概要">
    ${campaignThumbnail(state.campaignId, "campaign-summary-thumb")}
    <div class="campaign-summary-copy">
      <strong>${esc(campaignTitle(state.campaignId))}</strong>
      <span>${esc(campaignRecruitmentLabel(state.campaignId))} ・ ${campaignOrders.length}件 / 入金済 ${paid} / 未入金 ${unpaid}</span>
    </div>
    <button class="campaign-menu-button" type="button" data-campaign-menu aria-label="募集の操作" ${hasRecord ? "" : "disabled"}>⋯</button>
  </section>`;
}

function renderOrders() {
  const search = state.search.trim().toLowerCase();
  const hasRecruitment = [...state.campaignRecords.values()].some((campaign) =>
    campaign.deleted !== true && !campaign.deletedAt);
  const reportedCount = filteredOrders().filter((order) => order.status === "reported" || hasPendingPayPayReport(order)).length;
  const excludedOrders = filteredOrders().filter(isShipmentExcluded).map((order) => ({
    id: `order-${order.id}`, orders: [order], latestOrder: order, totalAmount: Number(order.totalAmount) || 0,
    totalQuantity: (order.items || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
    items: new Map(), hasUnpaid: false, hasAddressChanges: false
  }));
  const shipmentGroupByOrderId = new Map(allShipmentGroups().flatMap((group) => group.orders.map((order) => [order.id, group])));
  const groups = [...allGroups(), ...excludedOrders]
    .map((group) => {
      const displayOrders = ordersForCampaignView(group.orders, state.campaignId);
      const displayItems = displayOrders.reduce((totals, order) => {
        for (const item of order.items || []) {
          const name = String(item.memberName || "");
          totals.set(name, (totals.get(name) || 0) + (Number(item.qty) || 0));
        }
        return totals;
      }, new Map());
      return {
        ...group,
        displayOrders,
        displayItems,
        displayAmount: displayOrders.reduce((total, order) => total + (Number(order.totalAmount) || 0), 0)
      };
    })
    .filter((group) => group.displayOrders.some((order) => statusFilter(order) && orderMatches(order, search)))
    .sort((a, b) => {
      const priority = (group) => group.displayOrders.some((order) => order.status === "reported" || hasPendingPayPayReport(order)) ? 0
        : group.displayOrders.some((order) => order.status === "pending") ? 1 : 2;
      return priority(a) - priority(b);
    });
  $("#orders").innerHTML = `
    ${campaignSummaryBar()}
    ${hasRecruitment ? "" : `<section class="empty campaign-create-empty">
      <p>募集中の企画はありません。新しい募集を作成できます。</p>
      <button class="button" type="button" data-open-recruitment-create>＋ 新規募集を作成</button>
    </section>`}
    <div class="status-filter-rail" role="group" aria-label="注文ステータス">
      ${[["all", "すべて"], ["awaiting", "入金待ち"], ["review", "確認待ち"], ["paid", "入金済"], ["shipped", "発送済"], ["closed", "キャンセル・期限切"]]
        .map(([key, label]) => `<button class="chip ${state.statusFilter === key ? "is-active" : ""}" type="button" data-status-filter="${key}">${label}${key === "review" ? ` <span class="badge" title="支払い報告済">${reportedCount}</span>` : ""}</button>`).join("")}
    </div>
    <div class="filters"><input class="field" id="order-search" placeholder="注文番号・氏名・メール・振込名義で検索" value="${esc(state.search)}"></div>
    <div class="orders-list">${groups.map((group) => `<article class="group-card">
      <div class="group-head"><strong>${group.isManual ? "手動同梱グループ" : "同梱発送グループ"}</strong><span class="badge">${group.displayOrders.length}件 ・ ${money(group.displayAmount)}</span></div>
      ${group.hasUnpaid ? `<p class="warning-box">未入金・確認中の注文を含みます。同梱発送は保留中です。</p>` : ""}
      ${group.hasAddressChanges ? `<p class="warning-box">住所変更あり。採用する届け先を確認してください。</p>` : ""}
      <p class="item-list">${[...group.displayItems].map(([name, qty]) => `${esc(name)} × ${qty}`).join("、")}</p>
      ${group.displayOrders.slice().reverse()
        .sort((a, b) => Number(b.status === "reported" || hasPendingPayPayReport(b)) - Number(a.status === "reported" || hasPendingPayPayReport(a)))
        .map((order) => orderCard(order, shipmentGroupByOrderId.get(order.id) || group)).join("")}
    </article>`).join("") || `<div class="empty">該当する注文はありません。</div>`}</div>`;
}

function shipmentCard(group, kind) {
  const last = group.latestOrder;
  const addressOrder = group.addressOrder || last;
  const address = state.shipping.get(addressOrder.id) || {};
  const ready = kind === "ready";
  const items = [...group.items].map(([name, qty]) => `${name}×${qty}`).join("、");
  const alreadyExported = group.orders.some((order) => order.csvExportedAt || order.shippingLabelCreatedAt);
  return `<article class="card">
    ${ready ? `<div class="selection"><input type="checkbox" data-shipment-select="${esc(group.id)}" ${state.selectedGroups.has(group.id) ? "checked" : ""}><label><span class="group-head"><strong>${group.isManual ? "手動同梱" : "同梱"} ${group.orders.length}件</strong><span class="badge success">発送準備OK</span></span></label></div>` :
      `<div class="group-head"><strong>${kind === "hold" ? "同梱保留" : kind === "shipped" ? "発送済・追跡番号登録済" : "CSV出力済・未発送"}</strong><span class="badge ${kind === "hold" ? "warning" : ""}">${group.orders.length}件</span></div>`}
    ${group.hasUnpaid ? `<p class="warning-box">未入金・確認中の注文を含みます。CSV出力の対象外です。</p>` : ""}
    ${group.hasAddressChanges ? `<p class="warning-box">住所変更あり。採用する届け先を確認してください。</p>` : ""}
    ${alreadyExported && !groupShipped(group) ? `<p class="warning-box">CSV出力済 ${esc(dateText(last.csvExportedAt || last.shippingLabelCreatedAt))}・未発送です。再出力前にラベル状態を確認してください。</p>` : ""}
    <p class="item-list">${esc(items)} / 合計 ${group.totalQuantity}枚 / ${money(group.totalAmount)}</p>
    <p class="order-info">${group.orders.map((order) => esc(order.orderCode || order.id)).join("、")} ・ ${esc(address.name || "氏名なし")} ・ 〒${esc(address.zip || "")}<br>${esc(address.address1 || "")} ${esc(address.address2 || "")}</p>
    ${group.orders.some((order) => order.trackingNumber) ? `<p class="order-info">追跡番号: ${[...new Set(group.orders.map((order) => order.trackingNumber).filter(Boolean))].map((number) => `<a class="tracking" href="https://trackings.post.japanpost.jp/services/srv/search/input?reqCodeNo=${encodeURIComponent(number)}" target="_blank" rel="noopener">${esc(number)}</a>`).join(" / ")}</p>` : ""}
    ${canManuallyRegroup(group) || canSplitShipmentGroup(group) ? `<div class="shipment-group-actions">
      ${canManuallyRegroup(group) ? `<button class="button button-outline button-sm" type="button" data-manual-shipment-start="${esc(group.orders[0].id)}">他の注文と同梱</button>` : ""}
      ${canSplitShipmentGroup(group) ? `<button class="button button-outline button-sm" type="button" data-manual-shipment-split="${esc(group.id)}">同梱を解除</button>` : ""}
    </div>` : ""}
    ${kind === "exported" && !group.hasUnpaid ? `<button class="button button-outline button-sm" type="button" data-reexport-group="${esc(group.id)}" ${state.exportingCsv ? "disabled" : ""}>再出力</button>` : ""}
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
  const visibleGroups = state.shipFilter === "hold" ? holds : state.shipFilter === "shipped" ? shipped : ready;
  const campaignName = state.campaignId
    ? String(state.campaignRecords.get(state.campaignId)?.title || state.campaignId)
    : "";
  const campaignExcludedCount = state.campaignId ? groups.filter((group) =>
    group.orders.some((order) => order.campaignId === state.campaignId) && !groupReady(group)).length : 0;
  $("#shipping").innerHTML = `
    <div><h1>発送・クリックポスト</h1><p class="subtle">1梱包につきCSV 1行。未入金混在のグループは出力できません。</p></div>
    <div class="chips" aria-label="発送状況">
      ${[["ready", `発送準備OK (${ready.length})`], ["hold", `同梱保留 (${holds.length})`], ["shipped", `発送済 (${shipped.length})`]]
        .map(([key, label]) => `<button class="chip ${state.shipFilter === key ? "is-active" : ""}" type="button" data-ship-filter="${key}">${label}</button>`).join("")}
    </div>
    <article class="panel">
      <div class="section-title"><h2>クリックポストCSV出力</h2><span class="badge">${selectedCount}梱包選択</span></div>
      <p class="muted">Shift-JIS形式・1ファイル最大40梱包。内容品は「トレカ 計○枚」形式で出力します。</p>
      <div class="ship-actions"><button id="export-csv" class="button button-soft" type="button" ${selectedCount && !state.exportingCsv ? "" : "disabled"}>CSV出力</button>
      <button id="open-tracking" class="button button-outline" type="button">追跡番号取込</button></div>
      ${state.campaignId ? `<div class="ship-actions"><button id="export-campaign-csv" class="button button-soft" type="button" ${ready.length && !state.exportingCsv ? "" : "disabled"}>この募集を一括CSV出力（${ready.length}梱包）</button></div>
        <p class="muted">対象外：${campaignExcludedCount}梱包（同梱保留・出力済・発送済など）</p>` : ""}
      <p id="csv-message" class="muted" role="status"></p>
    </article>
    ${shipmentSection(state.shipFilter === "ready" ? "発送準備OK" : state.shipFilter === "hold" ? "同梱保留" : "発送済", visibleGroups, state.shipFilter)}
    ${state.shipFilter === "ready" ? `<details class="section-card legacy-shipping-details">
      <summary>その他の発送状態（住所変更 ${addressChanges.length}・CSV出力済 ${exportedUnshipped.length}）</summary>
      ${shipmentSection("住所変更あり", addressChanges, "address")}
      ${shipmentSection("CSV出力済・未発送", exportedUnshipped, "exported")}
    </details>` : ""}`;
  $$("[data-shipment-select]", $("#shipping")).forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) state.selectedGroups.add(input.dataset.shipmentSelect);
      else state.selectedGroups.delete(input.dataset.shipmentSelect);
      renderShipping();
    });
  });
  $("#export-csv").addEventListener("click", openCsvSheet);
  $("#export-campaign-csv")?.addEventListener("click", (event) => {
    runClickPostExport({
      mode: "campaign",
      campaignId: state.campaignId,
      campaignName
    });
  });
  $$("[data-reexport-group]", $("#shipping")).forEach((button) => {
    button.addEventListener("click", () => {
      const group = groups.find((entry) => entry.id === button.dataset.reexportGroup);
      const campaignId = state.campaignId || group?.campaignId || "";
      if (!group || !window.confirm(`${campaignName || state.campaignRecords.get(campaignId)?.title || group.campaignId || "この募集"}の${group.orders.length}件の梱包CSVを再出力します。ラベルを二重発行しないよう、既存ラベルの状態を確認してください。`)) return;
      runClickPostExport({
        mode: "reexport",
        groupIds: [group.id],
        campaignId,
        campaignName: String(campaignName || state.campaignRecords.get(campaignId)?.title || group.campaignId || "共同購入")
      });
    });
  });
  $("#open-tracking").addEventListener("click", () => $("#tracking-dialog").showModal());
}

function shipmentSection(title, groups, kind) {
  return `<section class="section-card"><div class="section-title"><h2>${title}</h2><span class="badge">${groups.length}梱包</span></div>
    <div class="shipment-list">${groups.map((group) => shipmentCard(group, kind)).join("") || `<div class="empty">該当する梱包はありません。</div>`}</div>
  </section>`;
}

function safeCsvFilePart(value) {
  const safe = String(value || "共同購入").normalize("NFKC")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/[. ]+$/g, "");
  return Array.from(safe).slice(0, 80).join("") || "共同購入";
}

async function runClickPostExport(options) {
  if (state.exportingCsv) return;
  state.exportingCsv = true;
  renderShipping();
  try {
    await exportClickPostCsv(options);
  } finally {
    state.exportingCsv = false;
    renderShipping();
  }
}

async function exportClickPostCsv(options = {}) {
  const mode = options.mode || "selected";
  const selectedIds = new Set(options.groupIds || state.selectedGroups);
  const campaignId = options.campaignId || state.campaignId;
  const campaignName = options.campaignName || "";
  try {
    await loadData();
  } catch (error) {
    $("#csv-message").textContent = `注文状態を再確認できませんでした: ${error.message || "再読込してください"}`;
    showToast("注文状態を再確認できませんでした");
    return;
  }
  const message = $("#csv-message");
  const groups = allShipmentGroups();
  const selected = mode === "campaign"
    ? groups.filter((group) => group.orders.some((order) => order.campaignId === campaignId) && groupReady(group))
    : groups.filter((group) => selectedIds.has(group.id));
  if (!selected.length) {
    if (mode === "campaign") showToast("この募集に発送準備OKの梱包はありません");
    else showToast("CSV出力対象を確認できませんでした");
    return;
  }
  if (mode === "selected" && !selected.every(groupReady)) {
    message.textContent = "状態が変わった梱包があります。再読込してから選び直してください。";
    return;
  }
  if (mode === "reexport" && !selected.every((group) => !groupShipped(group)
    && !group.hasUnpaid && group.orders.every((order) => SHIP_READY.has(order.status)))) {
    message.textContent = "状態が変わった梱包があります。発送準備OKの状態を確認してください。";
    showToast("状態が変わったため再出力できません");
    return;
  }
  if (mode === "campaign" && !selected.every((group) => group.orders.some((order) => order.campaignId === campaignId))) {
    message.textContent = "募集の状態が変わりました。再読込してからお試しください。";
    return;
  }
  const valid = [];
  const recipients = [];
  const issues = [];
  selected.forEach((group) => {
    const address = state.shipping.get((group.addressOrder || group.latestOrder).id) || {};
    const result = prepareClickPostRecipient(address, clickPostGroupContents(group.totalQuantity, group.orders.length));
    if (result.error) issues.push(`${group.latestOrder.orderCode || group.latestOrder.id}: ${result.error}`);
    else { valid.push(group); recipients.push(result.recipient); }
  });
  const excludedCount = mode === "campaign"
    ? groups.filter((group) => group.orders.some((order) => order.campaignId === campaignId) && !groupReady(group)).length
    : 0;
  if (issues.length) {
    message.textContent = `出力対象から除外: ${issues.join(" / ")}`;
    if (!valid.length) {
      showToast(`CSVを出力できる梱包がありません（住所不備など ${issues.length}梱包）`);
      return;
    }
  }
  const button = $("#export-csv");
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
      fileName: mode === "campaign" || mode === "reexport"
        ? `${safeCsvFilePart(campaignName)}${mode === "reexport" ? "_再出力" : ""}${groupChunks.length > 1 ? `_part${index + 1}` : ""}_${date}.csv`
        : `clickpost-${date}${groupChunks.length > 1 ? `-${index + 1}` : ""}.csv`,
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
    const excludedText = [
      excludedCount ? `募集対象外 ${excludedCount}梱包` : "",
      issues.length ? `住所不備など ${issues.length}梱包` : ""
    ].filter(Boolean).join("・");
    message.textContent = `${valid.length}梱包分を出力しました。${excludedText ? ` ${excludedText}を除外しました。` : ""}`;
    await loadData();
    showToast(`${valid.length}梱包分のCSVを出力しました${excludedText ? `（${excludedText}を除外）` : ""}`);
  } catch (error) {
    console.error("GO CSV export failed", error);
    message.textContent = `CSV出力に失敗しました: ${error.message || "不明なエラー"}`;
    showToast("CSV出力に失敗しました");
  } finally {
    if (button) button.disabled = state.exportingCsv;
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
        shipping: state.shipping.get((group.addressOrder || group.latestOrder).id) || {},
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
  try {
    await loadData();
  } catch (error) {
    $("#tracking-results").insertAdjacentHTML("afterbegin", `<p class="warning-box">注文状態を再確認できませんでした: ${esc(error.message)}</p>`);
    return;
  }
  const freshCandidates = allGroups().filter(groupUnshipped)
    .map((group) => ({
      ...group.latestOrder,
      shipping: state.shipping.get((group.addressOrder || group.latestOrder).id) || {},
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
    state.shipFilter = "shipped";
    state.mainTab = "go";
    state.goSub = "shipping";
    render();
    showToast(`${refreshed.matched.length}梱包を発送済に更新しました`);
  } catch (error) {
    console.error("GO tracking import failed", error);
    $("#tracking-results").insertAdjacentHTML("afterbegin", `<p class="warning-box">保存に失敗しました: ${esc(error.message)}</p>`);
  }
}

let toastTimer = 0;
function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2400);
}

function openSheet(html) {
  $("#sheet-content").innerHTML = html;
  $("#sheet-backdrop").hidden = false;
}

function closeSheet() {
  if (state.campaignImageUploading) {
    showToast("画像のアップロード完了をお待ちください");
    return;
  }
  state.manualShipmentDraft = null;
  state.campaignPhotoEdit = null;
  clearCampaignImages();
  $("#sheet-backdrop").hidden = true;
}

function openCsvSheet() {
  const groups = allGroups();
  const ready = groups.filter(groupReady);
  const held = groups.filter((group) => hasPaymentHold(group) && !groupShipped(group));
  const selected = ready.filter((group) => state.selectedGroups.has(group.id)).length;
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">クリックポストCSV出力</strong></div>
    <div class="sheet-copy">
      <div>・出力対象：<strong>${selected}梱包</strong>（選択済み・1梱包1行）</div>
      <div>・発送準備OK：${ready.length}梱包</div>
      <div>・除外（未入金混在）：${held.length}梱包</div>
      <div>・Shift-JIS / 40件上限 / 内容品15文字以内</div>
    </div>
    <button class="button" style="width:100%;margin-top:14px" type="button" data-confirm-csv ${selected ? "" : "disabled"}>CSVをダウンロード</button>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>閉じる</button>`);
}

function openCampaignMenu() {
  const campaign = state.campaignRecords.get(state.campaignId);
  if (!state.campaignId || !campaign || campaign.deleted === true || campaign.deletedAt) return;
  const orderCount = state.orders.filter((order) => order.campaignId === state.campaignId).length;
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">${esc(campaignTitle(state.campaignId))}</strong></div>
    ${campaignSupportsOrderActions(state.campaignId) ? `<button class="campaign-action-row" type="button" data-copy-campaign-link="${esc(state.campaignId)}">募集リンクをコピー</button>` : ""}
    <button class="campaign-action-row" type="button" data-campaign-action="photos">写真を変更</button>
    <button class="campaign-action-row" type="button" data-campaign-action="schedule">募集期間設定</button>
    <button class="campaign-action-row" type="button" data-campaign-action="close">途中で締め切る</button>
    <button class="campaign-action-row" type="button" data-campaign-action="bulk-status">一括ステータス更新</button>
    <button class="campaign-action-row campaign-action-row-danger" type="button" data-campaign-action="delete">この募集を削除${orderCount ? `（注文 ${orderCount}件）` : ""}</button>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>閉じる</button>`);
}

async function closeCampaignEarly() {
  const campaignId = state.campaignId;
  const campaign = state.campaignRecords.get(campaignId);
  if (!campaignId || !campaign || campaign.deleted === true || campaign.deletedAt) return;
  if (!window.confirm(`「${campaignTitle(campaignId)}」の募集を今すぐ締め切りますか？購入者は新規申込できなくなります。`)) return;
  const endAt = Timestamp.now();
  try {
    await updateDoc(doc(db, "goCampaigns", campaignId), {
      endAt,
      updatedAt: serverTimestamp()
    });
    state.campaignRecords.set(campaignId, { ...campaign, endAt });
    closeSheet();
    render();
    showToast("募集を締め切りました");
  } catch (error) {
    console.error("GO campaign early close failed", { campaignId, error });
    showToast(`募集を締め切れませんでした: ${error.message || "不明なエラー"}`);
  }
}

async function deleteCampaignWithConfirmations() {
  const campaignId = state.campaignId;
  const campaign = state.campaignRecords.get(campaignId);
  if (!campaignId || !campaign || campaign.deleted === true || campaign.deletedAt) return;
  const title = campaignTitle(campaignId);
  const orderCount = state.orders.filter((order) => order.campaignId === campaignId).length;
  if (!window.confirm(`本当に「${title}」を削除しますか？関連する注文は ${orderCount} 件です。注文履歴は保持されます。`)) return;
  if (!window.confirm("削除すると元に戻せません。募集を論理削除し、関連する注文・発送履歴は残します。続けますか？")) return;
  if (window.prompt(`最終確認：募集名を正確に入力してください。\n${title}`) !== title) {
    showToast("入力が一致しないため、削除を中止しました");
    return;
  }
  const endAt = Timestamp.now();
  try {
    await updateDoc(doc(db, "goCampaigns", campaignId), {
      deleted: true,
      deletedAt: serverTimestamp(),
      active: false,
      endAt,
      updatedAt: serverTimestamp()
    });
    state.campaignRecords.set(campaignId, {
      ...campaign,
      deleted: true,
      deletedAt: endAt,
      active: false,
      endAt
    });
    state.campaignId = "";
    state.selectedGroups.clear();
    closeSheet();
    render();
    showToast(`募集を論理削除しました。注文履歴 ${orderCount} 件は保持されています`);
  } catch (error) {
    console.error("GO campaign logical delete failed", { campaignId, error });
    showToast(`募集を削除できませんでした: ${error.message || "不明なエラー"}`);
  }
}

function openCampaignPhotos() {
  const campaignId = state.campaignId;
  const campaign = state.campaignRecords.get(campaignId);
  if (!campaignId || !campaign || campaign.deleted === true || campaign.deletedAt) {
    showToast("募集情報を読み込めませんでした");
    return;
  }
  state.campaignPhotoEdit = {
    campaignId,
    photos: campaignPhotoEntries(campaign, campaignId),
    replaceIndex: -1
  };
  renderCampaignPhotoEditor();
}

function renderCampaignPhotoEditor() {
  const edit = state.campaignPhotoEdit;
  if (!edit) return;
  const busy = state.campaignImageUploading;
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">写真を変更</strong></div>
    <p class="sheet-copy">${esc(campaignTitle(edit.campaignId))}の写真です。募集開始後も追加・差し替え・削除できます。1枚目が一覧のメイン画像です。</p>
    <div class="campaign-image-grid" id="campaign-photo-editor-grid">${edit.photos.map((photo, index) => `<figure class="campaign-image-preview">
      <img src="${esc(photo.url)}" alt="${esc(campaignTitle(edit.campaignId))}の写真 ${index + 1}">
      ${index === 0 ? `<figcaption class="muted">メイン</figcaption>` : `<button class="button button-outline button-sm" type="button" data-campaign-photo-main="${index}" ${busy ? "disabled" : ""}>メインにする</button>`}
      <button class="button button-outline button-sm" type="button" data-campaign-photo-replace="${index}" ${busy ? "disabled" : ""}>差し替え</button>
      <button class="button button-outline button-sm" type="button" data-campaign-photo-delete="${index}" ${busy ? "disabled" : ""}>削除</button>
    </figure>`).join("") || `<p class="muted">まだ写真はありません。</p>`}</div>
    <label class="campaign-schedule-field">写真を追加（複数選択可）
      <input class="field" id="campaign-photo-add-files" type="file" accept="image/*" multiple ${busy || edit.photos.length >= GO_CAMPAIGN_PHOTO_MAX ? "disabled" : ""}>
    </label>
    <input id="campaign-photo-replace-file" type="file" accept="image/*" hidden>
    <p class="muted" id="campaign-photo-status" role="status" aria-live="polite">${busy ? "写真を保存しています…" : `最大${GO_CAMPAIGN_PHOTO_MAX}枚。選択した写真はすぐに保存されます。`}</p>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>閉じる</button>`);
}

async function persistCampaignPhotos(nextPhotos) {
  const edit = state.campaignPhotoEdit;
  if (!edit) return;
  const payload = campaignPhotoWrite(edit.campaignId, nextPhotos);
  const patch = {
    imageUrls: payload.imageUrls,
    coverImageUrl: payload.coverImageUrl,
    updatedAt: serverTimestamp(),
    imagePaths: payload.imagePaths ? payload.imagePaths : deleteField()
  };
  await updateDoc(doc(db, "goCampaigns", edit.campaignId), patch);
  const campaign = state.campaignRecords.get(edit.campaignId) || {};
  const nextCampaign = {
    ...campaign,
    imageUrls: payload.imageUrls,
    coverImageUrl: payload.coverImageUrl
  };
  if (payload.imagePaths) nextCampaign.imagePaths = payload.imagePaths;
  else delete nextCampaign.imagePaths;
  state.campaignRecords.set(edit.campaignId, nextCampaign);
  edit.photos = campaignPhotoEntries(nextCampaign, edit.campaignId);
}

async function addCampaignPhotos(files) {
  const edit = state.campaignPhotoEdit;
  if (!edit || state.campaignImageUploading) return;
  const selected = Array.from(files || []);
  if (!selected.length) return;
  const room = GO_CAMPAIGN_PHOTO_MAX - edit.photos.length;
  if (room <= 0) {
    showToast(`写真は最大${GO_CAMPAIGN_PHOTO_MAX}枚です`);
    return;
  }
  state.campaignImageUploading = true;
  renderCampaignPhotoEditor();
  const status = $("#campaign-photo-status");
  const nextPhotos = edit.photos.slice();
  const failures = [];
  try {
    for (const file of selected.slice(0, room)) {
      if (!file.type.startsWith("image/")) {
        failures.push(`${file.name}: 画像ファイルを選択してください`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        failures.push(`${file.name}: 画像は10MB以下にしてください`);
        continue;
      }
      if (status) status.textContent = `${file.name} をアップロードしています…`;
      try {
        nextPhotos.push({ url: await uploadCampaignImage(file), path: "" });
      } catch (error) {
        console.error("GO campaign photo add failed", { campaignId: edit.campaignId, fileName: file.name, error });
        failures.push(`${file.name}: ${error.message || "アップロードに失敗しました"}`);
      }
    }
    if (selected.length > room) failures.push(`写真は最大${GO_CAMPAIGN_PHOTO_MAX}枚です`);
    if (nextPhotos.length !== edit.photos.length) await persistCampaignPhotos(nextPhotos);
    showToast(failures.length ? `写真を保存しました。失敗: ${failures.join(" / ")}` : "写真を保存しました");
  } catch (error) {
    console.error("GO campaign photo save failed", { campaignId: edit.campaignId, error });
    showToast(`写真を保存できませんでした: ${error.message || "不明なエラー"}`);
  } finally {
    state.campaignImageUploading = false;
    if (state.campaignPhotoEdit) renderCampaignPhotoEditor();
    render();
  }
}

async function replaceCampaignPhoto(file) {
  const edit = state.campaignPhotoEdit;
  const index = edit?.replaceIndex ?? -1;
  if (edit) edit.replaceIndex = -1;
  if (!edit || !file || state.campaignImageUploading || index < 0 || index >= edit.photos.length) return;
  if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
    showToast("画像は10MB以下の画像ファイルを選んでください");
    return;
  }
  state.campaignImageUploading = true;
  renderCampaignPhotoEditor();
  try {
    const nextPhotos = edit.photos.slice();
    nextPhotos[index] = { url: await uploadCampaignImage(file), path: "" };
    await persistCampaignPhotos(nextPhotos);
    showToast("写真を差し替えました");
  } catch (error) {
    console.error("GO campaign photo replace failed", { campaignId: edit.campaignId, error });
    showToast(`写真を差し替えできませんでした: ${error.message || "不明なエラー"}`);
  } finally {
    state.campaignImageUploading = false;
    if (state.campaignPhotoEdit) renderCampaignPhotoEditor();
    render();
  }
}

async function deleteCampaignPhoto(index) {
  const edit = state.campaignPhotoEdit;
  if (!edit || state.campaignImageUploading || index < 0 || index >= edit.photos.length) return;
  if (!window.confirm("この写真を削除しますか？")) return;
  state.campaignImageUploading = true;
  renderCampaignPhotoEditor();
  try {
    await persistCampaignPhotos(edit.photos.filter((_, photoIndex) => photoIndex !== index));
    showToast("写真を削除しました");
  } catch (error) {
    console.error("GO campaign photo delete failed", { campaignId: edit.campaignId, error });
    showToast(`写真を削除できませんでした: ${error.message || "不明なエラー"}`);
  } finally {
    state.campaignImageUploading = false;
    if (state.campaignPhotoEdit) renderCampaignPhotoEditor();
    render();
  }
}

async function makeCampaignPhotoMain(index) {
  const edit = state.campaignPhotoEdit;
  if (!edit || state.campaignImageUploading || index <= 0 || index >= edit.photos.length) return;
  state.campaignImageUploading = true;
  renderCampaignPhotoEditor();
  try {
    const nextPhotos = edit.photos.slice();
    const [photo] = nextPhotos.splice(index, 1);
    nextPhotos.unshift(photo);
    await persistCampaignPhotos(nextPhotos);
    showToast("メイン画像を変更しました");
  } catch (error) {
    console.error("GO campaign photo main failed", { campaignId: edit.campaignId, error });
    showToast(`メイン画像を変更できませんでした: ${error.message || "不明なエラー"}`);
  } finally {
    state.campaignImageUploading = false;
    if (state.campaignPhotoEdit) renderCampaignPhotoEditor();
    render();
  }
}

function openCampaignSchedule() {
  const campaignId = state.campaignId;
  const campaign = state.campaignRecords.get(campaignId);
  if (!campaignId || !campaign) {
    showToast("募集情報を読み込めませんでした");
    return;
  }
  const bundleRule = goRoundBundleRule(campaign);
  const members = (Array.isArray(campaign.members) ? campaign.members : [])
    .map((member) => ({
      name: String(member.name || member.memberName || "").trim(),
      kind: String(member.kind || member.type || member.category || member.option || "").trim(),
      unitPrice: Math.max(0, Math.floor(Number(member.unitPrice) || 0))
    }))
    .filter((member) => member.name);
  const campaignPrice = Math.max(0, Math.floor(Number(campaign.unitPrice) || members[0]?.unitPrice || 0));
  const memberPriceRows = members.map((member, index) => {
    const label = member.kind ? `${member.name} / ${member.kind}` : member.name;
    return `<label class="campaign-schedule-field">${esc(label)}（円）<input class="field" id="campaign-member-price-${index}" type="number" min="1" step="1" value="${member.unitPrice}" data-price-base="${member.unitPrice}"></label>`;
  }).join("");
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">募集期間設定</strong></div>
    <p class="sheet-copy">${esc(campaignTitle(campaignId))}</p>
    ${campaignSupportsOrderActions(campaignId) ? `<button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-copy-campaign-link="${esc(campaignId)}">募集リンクをコピー</button>` : ""}
    <section class="campaign-bundle-settings" aria-label="商品価格">
      <h3>商品価格</h3>
      <label class="campaign-schedule-field">共通価格（円）<input class="field" id="campaign-common-price" type="number" min="1" step="1" value="${campaignPrice}"></label>
      ${memberPriceRows || '<p class="muted">メンバー商品が登録されていません。</p>'}
      <p class="muted">金額変更は新規申込とカートに反映します。すでに確定済みの注文金額は変更しません。</p>
    </section>
    <label class="campaign-schedule-field">受付開始（日本時間）<input class="field" id="campaign-start-at" type="datetime-local" value="${esc(toJstDateTimeLocal(campaign.startAt))}"></label>
    <label class="campaign-schedule-field">受付終了（日本時間）<input class="field" id="campaign-end-at" type="datetime-local" value="${esc(toJstDateTimeLocal(campaign.endAt))}"></label>
    <section class="campaign-bundle-settings" aria-label="3枠目以降の自動抱き合わせ">
      <h3>3枠目以降の自動抱き合わせ</h3>
      <label class="campaign-schedule-field"><input type="checkbox" id="campaign-round-bundle-enabled" ${bundleRule.enabled ? "checked" : ""}>自動抱き合わせを有効にする</label>
      <label class="campaign-schedule-field">対象メンバー（改行またはカンマ区切り）<textarea class="field" id="campaign-round-bundle-targets" rows="2">${esc(bundleRule.targetMembers.join("\n"))}</textarea></label>
      <label class="campaign-schedule-field">抱き合わせ先（いずれか1名以上）<textarea class="field" id="campaign-round-bundle-partners" rows="2">${esc(bundleRule.partnerMembers.join("\n"))}</textarea></label>
      <p class="muted">購入済み数が2枠以上の対象メンバーに、指定した抱き合わせ先のうち1名以上が同じ注文に必要です。抱き合わせで購入された側は在庫数から減りません。設定のない既存募集はウォンヒ・イロハ／ユナ・ミンジュが初期値になります。</p>
    </section>
    <p class="muted">未設定の項目は開始・終了の制限なしになります。募集の有効/無効設定は変更しません。</p>
    <button class="button" style="width:100%;margin-top:12px" type="button" data-save-campaign-schedule="${esc(campaignId)}">設定を保存</button>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>キャンセル</button>`);
}

async function saveCampaignSchedule(campaignId, button) {
  const startValue = $("#campaign-start-at")?.value || "";
  const endValue = $("#campaign-end-at")?.value || "";
  const startAt = fromJstDateTimeLocal(startValue);
  const endAt = fromJstDateTimeLocal(endValue);
  if ((startValue && !startAt) || (endValue && !endAt) || (startAt && endAt && startAt >= endAt)) {
    showToast("開始・終了日時を確認してください（終了は開始より後に設定してください）");
    return;
  }
  const commonPriceValue = $("#campaign-common-price")?.value ?? "";
  const commonPrice = commonPriceValue === ""
    ? null
    : Math.floor(Number(commonPriceValue));
  if (commonPrice !== null && (!Number.isFinite(commonPrice) || commonPrice < 1)) {
    showToast("商品価格は1円以上の整数で入力してください");
    return;
  }
  const campaign = state.campaignRecords.get(campaignId);
  const members = (Array.isArray(campaign?.members) ? campaign.members : [])
    .map((member) => ({
      ...member,
      name: String(member.name || member.memberName || "").trim(),
      memberName: String(member.memberName || member.name || "").trim()
    }))
    .filter((member) => member.name);
  const originalCommonPrice = Math.max(0, Math.floor(Number(campaign?.unitPrice) || 0));
  const commonPriceChanged = commonPrice !== null && commonPrice !== originalCommonPrice;
  const memberPriceUpdates = members.map((member, index) => {
    const input = $("#campaign-member-price-" + index);
    const value = input?.value ?? "";
    const originalMemberPrice = Math.max(0, Math.floor(Number(member.unitPrice) || 0));
    const memberPriceChanged = input
      ? Number(input.dataset.priceBase) !== Math.floor(Number(value))
      : false;
    const unitPrice = commonPriceChanged && !memberPriceChanged
      ? commonPrice
      : value === ""
        ? (commonPrice ?? originalMemberPrice)
        : Math.floor(Number(value));
    return { ...member, unitPrice };
  });
  if (memberPriceUpdates.some((member) => !Number.isFinite(member.unitPrice) || member.unitPrice < 1)) {
    showToast("メンバー価格は1円以上の整数で入力してください");
    return;
  }
  const splitMemberNames = (id) => [...new Set(($("#" + id)?.value || "")
    .split(/[\n,、，]/)
    .map((name) => name.trim())
    .filter(Boolean))];
  const roundBundleRule = {
    enabled: $("#campaign-round-bundle-enabled")?.checked !== false,
    targetMembers: splitMemberNames("campaign-round-bundle-targets"),
    partnerMembers: splitMemberNames("campaign-round-bundle-partners")
  };
  if (roundBundleRule.enabled
    && (!roundBundleRule.targetMembers.length || !roundBundleRule.partnerMembers.length)) {
    showToast("自動抱き合わせを有効にする場合は、対象メンバーと抱き合わせ先を入力してください");
    return;
  }
  button.disabled = true;
  try {
    const patch = {
      startAt: startAt ? Timestamp.fromDate(startAt) : null,
      endAt: endAt ? Timestamp.fromDate(endAt) : null,
      roundBundleRule,
      ...(commonPrice !== null ? { unitPrice: commonPrice } : {}),
      ...(memberPriceUpdates.length ? { members: memberPriceUpdates } : {}),
      updatedAt: serverTimestamp()
    };
    await updateDoc(doc(db, "goCampaigns", campaignId), patch);
    state.campaignRecords.set(campaignId, {
      ...state.campaignRecords.get(campaignId),
      startAt: patch.startAt,
      endAt: patch.endAt,
      roundBundleRule,
      ...(commonPrice !== null ? { unitPrice: commonPrice } : {}),
      ...(memberPriceUpdates.length ? { members: memberPriceUpdates } : {})
    });
    closeSheet();
    render();
    showToast("募集設定を保存しました");
  } catch (error) {
    console.error("GO campaign schedule update failed", { campaignId, error });
    showToast(`募集期間を保存できませんでした: ${error.message || "不明なエラー"}`);
  } finally {
    button.disabled = false;
  }
}

function clearCampaignImages() {
  state.campaignImages.forEach((image) => URL.revokeObjectURL(image.previewUrl));
  state.campaignImages = [];
  state.campaignImageUploading = false;
}

function renderCampaignImagePreviews() {
  const preview = $("#new-campaign-images-preview");
  if (!preview) return;
  preview.innerHTML = state.campaignImages.map((image, index) => `<figure class="campaign-image-preview">
    <img src="${esc(image.previewUrl)}" alt="${esc(image.fileName)}">
    <button class="button button-outline button-sm" type="button" data-remove-campaign-image="${index}" aria-label="${esc(image.fileName)}を削除" ${state.campaignImageUploading ? "disabled" : ""}>削除</button>
  </figure>`).join("");
  const picker = $("#new-campaign-image-files");
  if (picker) picker.disabled = state.campaignImageUploading;
}

async function encodeCampaignImage(source, width, height) {
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("画像を処理できませんでした。");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const toBlob = (type, quality) => new Promise((resolve, reject) => {
    try {
      canvas.toBlob(resolve, type, quality);
    } catch (error) {
      reject(error);
    }
  });
  let blob;
  try {
    blob = await toBlob("image/webp", 0.82);
  } catch {
    blob = null;
  }
  if (!blob || blob.type !== "image/webp") {
    blob = await toBlob("image/jpeg", 0.84);
    if (!blob || blob.type !== "image/jpeg") throw new Error("画像を圧縮できませんでした。");
  }
  return { blob, extension: blob.type === "image/webp" ? "webp" : "jpg" };
}

async function uploadCampaignImage(file) {
  const user = auth.currentUser;
  if (!user || !ADMIN_UIDS.has(user.uid)) throw new Error("管理者としてログインしてください。");
  const bitmap = await createImageBitmap(file);
  let encoded;
  try {
    encoded = await encodeCampaignImage(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
  const formData = new FormData();
  formData.append("file", encoded.blob, `image.${encoded.extension}`);
  formData.append("kind", "image");
  formData.append("uid", user.uid);
  const response = await fetch(CAMPAIGN_IMAGE_UPLOAD_WORKER, {
    method: "POST",
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
    body: formData
  });
  if (!response.ok) throw new Error(`画像のアップロードに失敗しました（${response.status}）。`);
  const result = await response.json();
  let url;
  try {
    url = new URL(result.url);
  } catch {
    throw new Error("アップロード先から無効なURLが返されました。");
  }
  if (url.origin !== CAMPAIGN_IMAGE_R2_ORIGIN || url.username || url.password) {
    throw new Error("アップロード先から予期しないURLが返されました。");
  }
  return url.href;
}

async function uploadCampaignImages(files) {
  if (state.campaignImageUploading) return;
  const status = $("#new-campaign-image-status");
  const selected = Array.from(files);
  if (!selected.length) return;
  state.campaignImageUploading = true;
  renderCampaignImagePreviews();
  let uploaded = 0;
  const failures = [];
  try {
    for (const file of selected) {
      if (!file.type.startsWith("image/")) {
        failures.push(`${file.name}: 画像ファイルを選択してください`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        failures.push(`${file.name}: 画像は10MB以下にしてください`);
        continue;
      }
      const image = { fileName: file.name, previewUrl: URL.createObjectURL(file), url: "" };
      state.campaignImages.push(image);
      renderCampaignImagePreviews();
      if (status) status.textContent = `${file.name} をアップロードしています…`;
      try {
        image.url = await uploadCampaignImage(file);
        uploaded += 1;
      } catch (error) {
        console.error("Official GO campaign image upload failed", { fileName: file.name, error });
        failures.push(`${file.name}: ${error.message || "アップロードに失敗しました"}`);
        state.campaignImages = state.campaignImages.filter((item) => item !== image);
        URL.revokeObjectURL(image.previewUrl);
      }
      renderCampaignImagePreviews();
    }
  } finally {
    state.campaignImageUploading = false;
    renderCampaignImagePreviews();
    const picker = $("#new-campaign-image-files");
    if (picker) picker.value = "";
  }
  if (status) {
    status.textContent = failures.length
      ? `${uploaded}枚アップロードしました。失敗: ${failures.join(" / ")}`
      : `${uploaded}枚アップロードしました。`;
  }
}

function openCreateRecruitmentSheet() {
  clearCampaignImages();
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">新規募集を作成（公式共同購入）</strong></div>
    <p class="sheet-copy">Auto-GO ではなく公式共同購入として保存されます。受付中の場合、ユーザー側の SHOP タブに表示されます。</p>
    <label class="campaign-schedule-field">タイトル<input class="field" id="new-campaign-title" type="text" placeholder="例: ILLIT トレカ共同購入" required></label>
    <label class="campaign-schedule-field">グループ名<input class="field" id="new-campaign-group" type="text" placeholder="例: ILLIT"></label>
    <label class="campaign-schedule-field">画像を選択（複数選択可）
      <input class="field" id="new-campaign-image-files" type="file" accept="image/*" multiple>
    </label>
    <p class="muted" id="new-campaign-image-status" role="status" aria-live="polite">選択した画像は自動でアップロードされます（1枚10MB以下）。</p>
    <div class="campaign-image-grid" id="new-campaign-images-preview"></div>
    <details class="campaign-image-url">
      <summary>画像URLを直接入力する（任意）</summary>
      <label class="campaign-schedule-field">画像URL（1行に1つ）<textarea class="field" id="new-campaign-images" rows="3" placeholder="https://example.com/image1.jpg"></textarea></label>
    </details>
    <label class="campaign-schedule-field">価格（税込・送料別）<input class="field" id="new-campaign-price" type="number" min="0" step="1" placeholder="3000"></label>
    <label class="campaign-schedule-field">メンバー（1行に1名）<textarea class="field" id="new-campaign-members" rows="4" placeholder="ウォニ
ミンジュ
イロハ"></textarea></label>
    <section class="campaign-bundle-settings" aria-label="3枠目以降の自動抱き合わせ">
      <h3>3枠目以降の自動抱き合わせ</h3>
      <label class="campaign-schedule-field"><input type="checkbox" id="new-campaign-round-bundle-enabled" checked>自動抱き合わせを有効にする</label>
      <label class="campaign-schedule-field">対象メンバー（改行またはカンマ区切り）<textarea class="field" id="new-campaign-round-bundle-targets" rows="2">${esc(DEFAULT_GO_ROUND_BUNDLE_RULE.targetMembers.join("\n"))}</textarea></label>
      <label class="campaign-schedule-field">抱き合わせ先（いずれか1名以上）<textarea class="field" id="new-campaign-round-bundle-partners" rows="2">${esc(DEFAULT_GO_ROUND_BUNDLE_RULE.partnerMembers.join("\n"))}</textarea></label>
      <p class="muted">購入済み数が2枠以上の対象メンバーを申し込むと、指定した抱き合わせ先のうち1名以上が同じ注文に必要です。</p>
    </section>
    <label class="campaign-schedule-field">受付開始（日本時間）<input class="field" id="new-campaign-start" type="datetime-local"></label>
    <label class="campaign-schedule-field">受付終了（日本時間）<input class="field" id="new-campaign-end" type="datetime-local"></label>
    <label class="campaign-schedule-field"><input type="checkbox" id="new-campaign-active" checked> 受付中にする</label>
    <p class="muted">各メンバーの初期在庫は3枠です。全員分が埋まると、次のラウンドとして全メンバーに1枠ずつ追加されます。</p>
    <button class="button" style="width:100%;margin-top:12px" type="button" data-save-new-recruitment>作成して保存</button>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>キャンセル</button>`);
}

async function saveNewRecruitment(button) {
  const title = ($("#new-campaign-title")?.value || "").trim();
  if (!title) {
    showToast("タイトルを入力してください");
    return;
  }
  const group = ($("#new-campaign-group")?.value || "").trim();
  if (state.campaignImageUploading) {
    showToast("画像のアップロード完了をお待ちください");
    return;
  }
  const imageLines = [
    ...state.campaignImages.map((image) => image.url).filter(Boolean),
    ...($("#new-campaign-images")?.value || "").split(/\n/).map(s => s.trim()).filter(Boolean)
  ];
  const price = Number($("#new-campaign-price")?.value) || 0;
  const memberLines = ($("#new-campaign-members")?.value || "").split(/\n/).map(s => s.trim()).filter(Boolean);
  const members = memberLines.map(name => ({ name, memberName: name, unitPrice: price, kind: "" }));
  const splitMemberNames = (id) => [...new Set(($("#" + id)?.value || "")
    .split(/[\n,、，]/)
    .map((name) => name.trim())
    .filter(Boolean))];
  const roundBundleRule = {
    enabled: $("#new-campaign-round-bundle-enabled")?.checked !== false,
    targetMembers: splitMemberNames("new-campaign-round-bundle-targets"),
    partnerMembers: splitMemberNames("new-campaign-round-bundle-partners")
  };
  if (roundBundleRule.enabled
    && (!roundBundleRule.targetMembers.length || !roundBundleRule.partnerMembers.length)) {
    showToast("自動抱き合わせを有効にする場合は、対象メンバーと抱き合わせ先を入力してください");
    return;
  }
  const startValue = $("#new-campaign-start")?.value || "";
  const endValue = $("#new-campaign-end")?.value || "";
  const startAt = fromJstDateTimeLocal(startValue);
  const endAt = fromJstDateTimeLocal(endValue);
  if ((startValue && !startAt) || (endValue && !endAt) || (startAt && endAt && startAt >= endAt)) {
    showToast("開始・終了日時を確認してください");
    return;
  }
  const active = $("#new-campaign-active")?.checked !== false;
  button.disabled = true;
  try {
    const payload = {
      title,
      group: group || "",
      imageUrls: imageLines,
      coverImageUrl: imageLines[0] || "",
      members,
      roundBundleRule,
      initialSlotsPerMember: 3,
      unitPrice: price,
      active,
      startAt: startAt ? Timestamp.fromDate(startAt) : null,
      endAt: endAt ? Timestamp.fromDate(endAt) : null,
      recruitmentStatus: active ? "受付中" : "受付終了",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      type: "official"
    };
    const ref = await addDoc(collection(db, "goCampaigns"), payload);
    state.campaignRecords.set(ref.id, { ...payload, id: ref.id });
    closeSheet();
    await loadData();
    showToast("公式共同購入の募集を作成しました");
  } catch (error) {
    console.error("Create recruitment failed", error);
    showToast(`作成に失敗しました: ${error.message || "不明なエラー"}`);
  } finally {
    button.disabled = false;
  }
}


function canBulkSetStatus(order, nextStatus) {
  if (!campaignSupportsOrderActions(order.campaignId) || order.status === nextStatus || order.status === "refunded") return false;
  if (order.status === "refund_pending" && nextStatus !== "refund_pending") return false;
  if (nextStatus === "cancelled" && ["reported", "confirmed", "paid", "preparing", "shipped"].includes(order.status)) {
    return false;
  }
  if (nextStatus === "refund_pending"
    && !["reported", "confirmed", "paid", "preparing", "shipped", "refund_pending"].includes(order.status)) {
    return false;
  }
  return true;
}

function bulkStatusCandidates(nextStatus) {
  return filteredOrders().filter((order) => canBulkSetStatus(order, nextStatus));
}

function updateBulkStatusCount() {
  const select = $("#bulk-status-select");
  const count = $("#bulk-status-count");
  const button = $("[data-apply-bulk-status]");
  if (!select || !count || !button) return;
  const total = bulkStatusCandidates(select.value).length;
  count.textContent = `${total}件を更新`;
  button.disabled = total === 0;
}

function openBulkStatusSheet() {
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">一括ステータス更新</strong></div>
    <p class="sheet-copy">${esc(campaignTitle(state.campaignId))}の注文が対象です。各注文をサーバー側で個別に検証して更新します。</p>
    <label class="campaign-schedule-field">変更後のステータス
      <select class="field" id="bulk-status-select">${BULK_STATUS_OPTIONS
        .map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join("")}</select>
    </label>
    <p class="muted" id="bulk-status-count" aria-live="polite"></p>
    <button class="button" style="width:100%;margin-top:12px" type="button" data-apply-bulk-status>選択したステータスに更新</button>
    <button class="button button-outline" style="width:100%;margin-top:8px" type="button" data-close-sheet>キャンセル</button>`);
  updateBulkStatusCount();
}

async function applyBulkStatus(button) {
  const nextStatus = $("#bulk-status-select")?.value;
  const candidates = bulkStatusCandidates(nextStatus);
  if (!nextStatus || !candidates.length) return;
  const label = STATUS[nextStatus] || nextStatus;
  if (!window.confirm(`${campaignTitle(state.campaignId)}の${candidates.length}件を「${label}」に更新します。続行しますか？`)) return;
  button.disabled = true;
  button.textContent = "更新中…";
  const failures = [];
  let updated = 0;
  const updateOne = httpsCallable(functions, "updateOfficialGoOrderStatus");
  for (let offset = 0; offset < candidates.length; offset += 3) {
    const results = await Promise.all(candidates.slice(offset, offset + 3).map(async (order) => {
      try {
        await updateOne({ orderId: order.id, status: nextStatus });
        return { orderId: order.id, ok: true };
      } catch (error) {
        console.error("GO bulk status update failed", { orderId: order.id, nextStatus, error });
        return { orderId: order.id, ok: false, error };
      }
    }));
    updated += results.filter((result) => result.ok).length;
    failures.push(...results.filter((result) => !result.ok));
  }
  closeSheet();
  try {
    await loadData();
  } catch (error) {
    console.error("GO bulk status refresh failed", error);
    showToast(`${updated}件を更新しましたが、一覧を再読込できませんでした`);
    return;
  }
  showToast(failures.length
    ? `${updated}件を更新、${failures.length}件は状態を確認してください`
    : `${updated}件を「${label}」に更新しました`);
}

function openOrderDetail(orderId) {
  const order = state.orders.find((entry) => entry.id === orderId);
  if (!order) return;
  const shipmentGroup = allShipmentGroups().find((group) => group.orders.some((member) => member.id === orderId));
  const shipping = state.shipping.get(order.id) || {};
  const buyerEmail = String(order.buyerEmail || "").trim();
  const contact = String(order.contact || "").trim();
  const xHandle = normalizedGoXHandle(order.xHandle);
  const distinctContact = contact && contact.toLowerCase() !== buyerEmail.toLowerCase() ? contact : "";
  const items = (order.items || []).map((item) => `${esc(item.memberName)} × ${esc(item.qty)}`).join("、") || "明細なし";
  const isPayPay = order.paymentMethod === "paypay";
  const paypayReportText = [
    `注文番号 ${order.orderCode || order.id}`,
    order.paypayLink ? `送金リンク ${order.paypayLink}` : "",
    order.paypaySenderName ? `PayPay表示名 ${order.paypaySenderName}` : "",
    order.paypayTransactionId ? `取引番号 ${order.paypayTransactionId}` : ""
  ].filter(Boolean).join("\n");
  const selectedStatus = PAID.has(order.status) ? "confirmed" : order.status;
  const statusOptions = STATUS_OPTION_GROUPS.map(([label, options]) => `<optgroup label="${esc(label)}">${options
    .map(([value, optionLabel]) => `<option value="${value}" ${selectedStatus === value ? "selected" : ""}>${esc(optionLabel)}</option>`)
    .join("")}</optgroup>`).join("");
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">${esc(order.orderCode || order.id)} の詳細</strong></div>
    <div class="detail-lines">
      <div><strong>購入者：</strong>${esc(order.transferName || shipping.name || "—")}</div>
      <div><strong>内容：</strong>${items}</div>
      <div><strong>金額：</strong>${money(order.totalAmount)}</div>
      <div><strong>支払い方法：</strong>${isPayPay ? "PayPay" : "銀行振込"}</div>
      <div><strong>ステータス：</strong>${esc(orderStatusLabel(order))}</div>
      ${isPayPay ? `<div class="detail-paypay-report">
        <strong>PayPay支払い報告 ${order.paymentReportedAt ? `・${esc(dateText(order.paymentReportedAt))}` : ""}</strong>
        ${order.paypayLink ? `<div>送金リンク：${isPayPayUrl(order.paypayLink)
          ? `<a class="tracking" href="${esc(order.paypayLink)}" target="_blank" rel="noopener noreferrer">PayPayリンクを開く</a>`
          : esc(order.paypayLink)}</div>` : ""}
        ${order.paypaySenderName ? `<div>表示名：${esc(order.paypaySenderName)}</div>` : ""}
        ${order.paypayTransactionId ? `<div>取引番号：${esc(order.paypayTransactionId)}</div>` : ""}
        ${order.paymentReportedAt ? `<div class="muted">報告日時：${esc(dateText(order.paymentReportedAt))}</div>` : ""}
        ${order.paymentReportedAt ? `<button class="button button-outline" style="margin-top:8px" type="button" data-paypay-report-copy="${esc(order.id)}">PayPay報告をコピー</button>` : ""}
      </div>` : ""}
      <div><strong>メール：</strong>${esc(buyerEmail || "未登録")}</div>
      <div><strong>X：</strong>${xHandle
        ? `<a class="tracking" href="https://x.com/${encodeURIComponent(xHandle)}" target="_blank" rel="noopener noreferrer">@${esc(xHandle)}</a> <button class="button button-outline" type="button" data-x-handle-copy="${esc(xHandle)}">コピー</button>`
        : "—"}</div>
      ${distinctContact ? `<div><strong>連絡先：</strong>${esc(distinctContact)}</div>` : ""}
      <div><strong>メモ：</strong>${esc(order.note || "—")}</div>
      ${order.trackingNumber ? `<div><strong>追跡番号：</strong><a class="tracking" href="https://trackings.post.japanpost.jp/services/srv/search/input?reqCodeNo=${encodeURIComponent(order.trackingNumber)}" target="_blank" rel="noopener">${esc(order.trackingNumber)}</a></div>` : ""}
    </div>
    ${shipmentGroup && (canManuallyRegroup(shipmentGroup) || canSplitShipmentGroup(shipmentGroup)) ? `<div class="shipment-group-actions">
      ${canManuallyRegroup(shipmentGroup) ? `<button class="button button-outline" style="flex:1" type="button" data-manual-shipment-start="${esc(order.id)}">他の注文と同梱する</button>` : ""}
      ${canSplitShipmentGroup(shipmentGroup) ? `<button class="button button-outline" style="flex:1" type="button" data-manual-shipment-split="${esc(shipmentGroup.id)}">同梱を解除</button>` : ""}
    </div>` : ""}
    ${orderEmailHtml(order)}
    ${campaignSupportsOrderActions(order.campaignId) ? `<div class="order-status-editor">
      <label class="muted" for="order-status-${esc(order.id)}">ステータスを手動変更</label>
      <select class="field" id="order-status-${esc(order.id)}" aria-label="注文ステータス" data-status-select="${esc(order.id)}" ${order.status === "shipped" ? "disabled" : ""}>${statusOptions}</select>
      ${isPayPay ? `<p class="muted" style="margin-top:8px">PayPay注文は、PayPayで返金したあと口座登録なしで「返金完了」にできます。</p>` : ""}
      <button class="button" style="width:100%;margin-top:8px" type="button" data-status-save="${esc(order.id)}" ${order.status === "shipped" ? "disabled" : ""}>ステータスを更新</button>
    </div>` : ""}
    <button class="button" style="width:100%;margin-top:14px" type="button" data-close-sheet>閉じる</button>`);
  const paypayCopyButton = $("[data-paypay-report-copy]");
  if (paypayCopyButton) {
    paypayCopyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(paypayReportText);
        paypayCopyButton.textContent = "コピーしました";
      } catch (error) {
        console.warn("PayPay report copy failed", error);
        showToast("PayPay報告をコピーできませんでした");
      }
    });
  }
  const xHandleCopyButton = $("[data-x-handle-copy]");
  if (xHandleCopyButton) {
    xHandleCopyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(`@${xHandle}`);
        xHandleCopyButton.textContent = "コピーしました";
      } catch (error) {
        console.warn("GO X handle copy failed", error);
        showToast("X IDをコピーできませんでした");
      }
    });
  }
}

function adminPushStatusText() {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return "このブラウザはプッシュ通知に対応していません。";
  if (Notification.permission === "granted") return "この端末の注文プッシュ通知はオンです。";
  if (Notification.permission === "denied") return "通知権限が拒否されています。端末の設定で許可してください。";
  return "注文が入ったとき、管理者だけにプッシュ通知を送ります。";
}

async function saveAdminPushToken() {
  const user = auth.currentUser;
  if (!user || !ADMIN_UIDS.has(user.uid)) throw new Error("管理者としてログインしてください。");
  const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", { scope: "/", updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), {
    serviceWorkerRegistration: registration,
    vapidKey: ADMIN_PUSH_VAPID_KEY
  });
  if (!token) throw new Error("通知トークンの取得に失敗しました。");
  await setDoc(doc(db, "users", user.uid, "tokens", token), {
    token,
    ua: navigator.userAgent.slice(0, 120),
    updatedAt: serverTimestamp()
  });
  await setDoc(doc(db, "users", user.uid), {
    fcmToken: token,
    fcmTokenUpdatedAt: serverTimestamp()
  }, { merge: true });
  if (!adminPushBound) {
    onMessage(getMessaging(app), (payload) => {
      const notice = payload.notification || payload.data || {};
      showToast([notice.title, notice.body].filter(Boolean).join(" "));
    });
    adminPushBound = true;
  }
}

async function enableAdminOrderPush() {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    showToast("このブラウザはプッシュ通知に対応していません");
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    showToast("通知権限が許可されませんでした");
    return;
  }
  try {
    await saveAdminPushToken();
    showToast("注文のプッシュ通知をオンにしました");
    if (state.adminNotifications) openNotifications();
  } catch (error) {
    console.error("Admin order push setup failed", error);
    showToast(`通知をオンにできませんでした: ${error.message || "不明なエラー"}`);
  }
}

async function syncAdminOrderPush() {
  if (!auth.currentUser || !ADMIN_UIDS.has(auth.currentUser.uid)) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    await saveAdminPushToken();
  } catch (error) {
    console.warn("Admin order push token refresh failed", error);
  }
}

function openNotifications() {
  const unread = state.adminNotifications.filter((item) => item.read !== true).length;
  const rows = state.adminNotifications.map((notification) => `<div class="order-item-line">
    <div style="min-width:0;flex:1">
      <strong>${esc(notification.title || "共同購入の通知")}</strong>
      <div class="muted">${esc(notification.text || "")} ・ ${esc(dateText(notification.createdAt))}</div>
      ${notification.link?.url ? `<a class="tracking" href="${esc(notification.link.url)}">注文を開く</a>` : ""}
    </div>
    ${notification.read !== true ? `<span class="pill pill-rose">未読</span>` : ""}
  </div>`).join("");
  openSheet(`<div class="sheet-heading"><strong id="sheet-title">管理者通知</strong>
    <button class="button button-outline button-sm" type="button" data-mark-all-read ${unread ? "" : "disabled"}>すべて既読</button></div>
    <p class="muted" id="admin-push-status">${esc(adminPushStatusText())}</p>
    <button class="button button-outline" style="width:100%;margin:8px 0 12px" type="button" data-enable-admin-push>この端末で注文通知をオンにする</button>
    ${rows || `<div class="empty">通知はありません。</div>`}
    <button class="button" style="width:100%;margin-top:14px" type="button" data-close-sheet>閉じる</button>`);
}

function renderHistory() {
  const notifications = state.adminNotifications;
  const unreadCount = notifications.filter((notification) => notification.read !== true).length;
  const notificationRows = notifications.map((notification) => `<div class="log-row">
    <div class="log-main"><strong>${esc(notification.title || "共同購入の通知")}</strong>
      <div class="muted">${esc(notification.text || "")} ・ ${esc(dateText(notification.createdAt))}</div>
      ${notification.link?.url ? `<a class="tracking" href="${esc(notification.link.url)}">注文を開く</a>` : ""}</div>
    ${notification.read !== true ? `<button class="button button-outline button-sm" type="button" data-notification-read="${esc(notification.id)}">既読にする</button>` : `<span class="badge success">既読</span>`}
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
  $("#history").innerHTML = `<div><h1>履歴</h1><p class="subtle">CSV出力履歴・メール送信ログ・管理者通知</p></div>
    <section class="section-card"><div class="section-title"><h2>管理者向け通知（未読 ${unreadCount}件）</h2>
      <button class="button button-outline button-sm" type="button" data-mark-all-read ${unreadCount ? "" : "disabled"}>すべて既読</button></div>
      <div class="log-list">${notificationRows || `<div class="empty">通知はありません。</div>`}</div></section>
    <section class="section-card"><h2>クリックポストCSVバッチ</h2><div class="log-list">${batches || `<div class="empty">出力履歴はありません。</div>`}</div></section>
    <section class="section-card"><h2>発送完了メール（shipping）</h2><div class="log-list">${emails || `<div class="empty">発送メールの記録はありません。</div>`}</div></section>
    <section class="section-card"><h2>入金確認メール（receipt）</h2><div class="log-list">${receiptRows || `<div class="empty">入金確認メールの記録はありません。</div>`}</div></section>`;
}

function renderPaymentSettings() {
  const settings = state.paymentSettings;
  $("#payment-settings").innerHTML = `<div><h1>決済設定</h1><p class="subtle">共同購入で利用する支払い方法と案内情報を設定します。</p></div>
    ${state.paymentSettingsInitializedFromLegacy ? `<p class="warning-box">現在の銀行口座情報を旧設定から読み込みました。保存すると全募集に適用されます。</p>` : ""}
    <form class="payment-settings-form" id="payment-settings-form">
      <section class="section-card">
        <div class="section-title"><h2>銀行振込</h2><label class="payment-toggle"><input id="payment-bank-enabled" type="checkbox" ${settings.bankTransferEnabled ? "checked" : ""}><span>有効</span></label></div>
        <label class="payment-field">銀行名<input class="field" id="payment-bank-name" maxlength="80" value="${esc(settings.bankName)}"></label>
        <label class="payment-field">支店名・支店コード<input class="field" id="payment-bank-branch" maxlength="80" value="${esc(settings.bankBranch)}"></label>
        <label class="payment-field">口座種別<select class="field" id="payment-bank-account-type">
          <option value="普通" ${settings.bankAccountType === "普通" ? "selected" : ""}>普通</option>
          <option value="当座" ${settings.bankAccountType === "当座" ? "selected" : ""}>当座</option>
        </select></label>
        <label class="payment-field">口座番号<input class="field" id="payment-bank-account-number" inputmode="numeric" maxlength="40" value="${esc(settings.bankAccountNumber)}"></label>
        <label class="payment-field">口座名義・カナ<input class="field" id="payment-bank-account-holder" maxlength="100" value="${esc(settings.bankAccountHolder)}"></label>
        <label class="payment-field">振込時の案内文<textarea class="field" id="payment-bank-note" maxlength="500" rows="3">${esc(settings.bankNote)}</textarea></label>
      </section>
      <section class="section-card">
        <div class="section-title"><h2>PayPay</h2><label class="payment-toggle"><input id="payment-paypay-enabled" type="checkbox" ${settings.paypayEnabled ? "checked" : ""}><span>有効</span></label></div>
        <label class="payment-field">相手に表示されるニックネーム<input class="field" id="payment-paypay-name" maxlength="100" value="${esc(settings.paypayDisplayName)}"></label>
        <label class="payment-field">マイコードQR画像URL<input class="field" id="payment-paypay-qr" type="url" maxlength="2048" placeholder="https://..." value="${esc(settings.paypayQrUrl)}"></label>
        <label class="payment-field">PayPay受取リンク（任意）<input class="field" id="payment-paypay-link" type="url" maxlength="2048" placeholder="https://pay.paypay.ne.jp/..." value="${esc(settings.paypayReceiveUrl)}"></label>
        <label class="payment-field">案内文<textarea class="field" id="payment-paypay-note" maxlength="500" rows="3">${esc(settings.paypayNote)}</textarea></label>
        <p class="muted">本名が含まれるPayPay IDは入力・公開せず、表示名とQRコードを使用してください。</p>
      </section>
      <button class="button" type="submit" id="save-payment-settings">決済設定を保存</button>
    </form>`;
  $("#payment-settings-form").addEventListener("submit", savePaymentSettings);
}

async function savePaymentSettings(event) {
  event.preventDefault();
  const button = $("#save-payment-settings");
  const settings = {
    bankTransferEnabled: $("#payment-bank-enabled").checked,
    bankName: $("#payment-bank-name").value.trim(),
    bankBranch: $("#payment-bank-branch").value.trim(),
    bankAccountType: $("#payment-bank-account-type").value,
    bankAccountNumber: $("#payment-bank-account-number").value.trim(),
    bankAccountHolder: $("#payment-bank-account-holder").value.trim(),
    bankNote: $("#payment-bank-note").value.trim(),
    paypayEnabled: $("#payment-paypay-enabled").checked,
    paypayDisplayName: $("#payment-paypay-name").value.trim(),
    paypayQrUrl: $("#payment-paypay-qr").value.trim(),
    paypayReceiveUrl: $("#payment-paypay-link").value.trim(),
    paypayNote: $("#payment-paypay-note").value.trim()
  };
  const isHttpsUrl = (value) => {
    if (!value) return true;
    try { return new URL(value).protocol === "https:"; } catch (_) { return false; }
  };
  if (!["普通", "当座"].includes(settings.bankAccountType)
    || !isHttpsUrl(settings.paypayQrUrl)
    || (settings.paypayReceiveUrl && !isPayPayUrl(settings.paypayReceiveUrl))
    || (settings.paypayEnabled && !settings.paypayDisplayName && !settings.paypayQrUrl && !settings.paypayReceiveUrl)
    || (settings.bankTransferEnabled && !settings.bankAccountNumber)) {
    showToast("有効にする決済方法の受取情報とURLを確認してください");
    return;
  }
  button.disabled = true;
  try {
    await setDoc(doc(db, "settings", "payment"), { ...settings, updatedAt: serverTimestamp() });
    state.paymentSettings = settings;
    state.paymentSettingsInitializedFromLegacy = false;
    showToast("決済設定を保存しました");
  } catch (error) {
    console.error("Payment settings save failed", error);
    showToast(`決済設定を保存できませんでした: ${error.message || "不明なエラー"}`);
  } finally {
    button.disabled = false;
  }
}

function renderUsers() {
  const q = state.userSearch.trim().toLowerCase();
  const reportsByUser = new Map();
  activeReports().forEach((report) => {
    const userId = report.targetUid || report.postUserId || "";
    if (!userId) return;
    if (!reportsByUser.has(userId)) reportsByUser.set(userId, []);
    reportsByUser.get(userId).push(report);
  });
  const reportedIds = new Set(reportsByUser.keys());
  const filtered = state.users.filter((user) => {
    if (state.userFilter === "reported" && !reportedIds.has(user.id)) return false;
    const name = user.displayName || user.nickname || user.nickName || user.name || user.handle || "";
    return !q || `${name} ${user.username || ""} ${user.id}`.toLowerCase().includes(q);
  });
  const userRows = filtered.map((user) => {
    const name = user.displayName || user.nickname || user.nickName || user.name || user.handle || "ユーザー";
    const reports = reportsByUser.get(user.id) || [];
    const dealCount = Number(user.tradeCount ?? user.completedTrades);
    return `<article class="card">
      <div class="user-summary"><div class="row-main"><strong class="row-title">${esc(name)}</strong><span class="row-sub">${esc(user.username ? `@${user.username}` : user.id)}${Number.isFinite(dealCount) ? `・取引 ${dealCount}件` : ""}</span></div>
        <span class="pill ${reports.length ? "pill-warning" : "pill-success"}">${reports.length ? "通報あり" : "通常"}</span></div>
      ${reports.length ? `<p class="row-sub">${reports.length}件の未対応通報があります</p><button class="button button-soft button-sm" type="button" data-resolve-user="${esc(user.id)}">対応済にする</button>` : ""}
    </article>`;
  }).join("");
  const reportRows = activeReports().map((report) => {
    const targetUid = report.targetUid || report.postUserId || "";
    return `<div class="log-row"><div class="log-main"><strong>${esc(report.reporterName || "通報者")} → ${esc(targetUid || "対象ユーザー未特定")}</strong>
      <div class="muted">${esc(report.reason || "理由なし")} ・ ${esc(dateText(report.createdAt))}</div>
      ${report.detail ? `<div class="muted">${esc(report.detail)}</div>` : ""}</div>
      <button class="button button-soft button-sm" type="button" data-resolve-report="${esc(report.id)}">対応済</button></div>`;
  }).join("");
  $("#users").innerHTML = `<div><h1>ユーザー</h1><p class="subtle">ユーザー検索と未対応通報</p></div>
    <div class="filters"><input class="field" id="user-search" type="search" placeholder="ユーザー名・IDで検索" value="${esc(state.userSearch)}"></div>
    <div class="chips">
      <button class="chip ${state.userFilter === "all" ? "is-active" : ""}" type="button" data-user-filter="all">すべて</button>
      <button class="chip ${state.userFilter === "reported" ? "is-active" : ""}" type="button" data-user-filter="reported">通報あり (${reportedIds.size})</button>
    </div>
    <div class="user-list">${userRows || `<div class="empty">該当するユーザーはいません。</div>`}</div>
    <section class="section-card"><div class="section-title"><h2>未対応通報</h2><span class="badge warning">${activeReports().length}件</span></div>
      <div class="log-list">${reportRows || `<div class="empty">未対応の通報はありません。</div>`}</div></section>`;
}

function renderOther() {
  const items = [
    ["operations", "rewards", "プレゼント企画管理", "開催中の企画・抽選・当選連絡"],
    ["operations", "broadcast", "お知らせ配信", "アプリ全体・特定ユーザーへの通知"],
    ["users", "x-verification", "バッジ付与", "認証・イベント参加バッジの管理"],
    ["users", "users", "ユーザー管理", "プロフィール・アカウント管理"],
    ["users", "reports", "通報管理（返信・投稿対応）", "通報への返信・投稿削除など既存の対応"],
    ["operations", "autogo", "共同購入の新規募集", "メンバー枠・締切・ラウンド設定"],
    ["users", "inquiries", "問合せ対応", "ユーザーからの問い合わせ"],
    ["users", "support", "AIサポート", "サポートチケットの管理"],
    ["market", "posts", "投稿管理", "出品投稿の確認・管理"],
    ["market", "trades", "取引監視", "取引状態の確認・介入"],
    ["market", "likes", "いいね検証", "不正な反応の確認"],
    ["market", "cards", "トレカ・アルバム写真", "カード情報・写真の管理"],
    ["operations", "logs", "操作ログ", "運営操作の履歴"],
    ["appearance", "group-themes", "Myトレカ背景色", "グループごとの表示設定"],
    ["appearance", "group-covers", "グループ表紙", "グループカバー画像の管理"],
    ["appearance", "member-photos", "メンバー写真", "メンバー写真の管理"],
    ["events", "seat", "公演・座席管理", "公演、座席マップ、会場プリセット"],
    ["overview", "stats", "運営統計", "アプリ全体の利用状況"]
  ];
  $("#other").innerHTML = `<div><h1>企画・他</h1><p class="subtle">既存の運営メニューへ移動します</p></div>
    <div class="list-group">${items.map(([group, tool, title, sub]) => `<button class="list-row" type="button" data-admin-route="${group}" data-admin-tool="${tool}">
      <span class="row-main"><strong class="row-title">${title}</strong><span class="row-sub">${sub}</span></span><span class="list-chevron">›</span>
    </button>`).join("")}</div>`;
}

function purchaseSummaries() {
  const campaignIds = selectableCampaigns();
  return buildCampaignPurchaseSummaries(state.orders, campaignIds)
    .filter((summary) => summary.total > 0 || state.campaignPurchases.get(summary.campaignId)?.ordered === true)
    .sort((left, right) => {
      const leftOrdered = state.campaignPurchases.get(left.campaignId)?.ordered === true ? 1 : 0;
      const rightOrdered = state.campaignPurchases.get(right.campaignId)?.ordered === true ? 1 : 0;
      return leftOrdered - rightOrdered || campaignTitle(left.campaignId).localeCompare(campaignTitle(right.campaignId), "ja");
    });
}

function renderPurchase() {
  const host = $("#purchase");
  if (!host) return;
  const summaries = purchaseSummaries();
  host.innerHTML = `
    <div><h1>購入・発注集計</h1><p class="subtle">キャンセル・期限切・返金の注文を除き、企画ごとにショップへ買う枚数を集計します。</p></div>
    <div class="purchase-list">${summaries.map((summary) => {
      const ordered = state.campaignPurchases.get(summary.campaignId)?.ordered === true;
      return `<article class="card purchase-card ${ordered ? "is-ordered" : ""}">
        <div class="section-title">
          <h2>${esc(campaignTitle(summary.campaignId))}</h2>
          <span class="badge ${ordered ? "success" : "warning"}">${ordered ? "発注済み" : "未発注"}</span>
        </div>
        <p class="purchase-total"><span>合計</span><strong>${summary.total}枚</strong></p>
        <p class="muted">入金済 ${summary.paid}枚 / 入金待 ${summary.unpaid}枚 ・ 有効注文 ${summary.orderCount}件</p>
        <ul class="purchase-members">${summary.members.map((member) => `<li>
          <strong>${esc(member.label)}</strong>
          <span>${member.total}枚</span>
          <small>入金済 ${member.paid}枚 / 入金待 ${member.unpaid}枚</small>
        </li>`).join("") || `<li class="muted">購入対象の明細はありません。</li>`}</ul>
        <div class="purchase-actions">
          <button class="button ${ordered ? "button-outline" : ""}" type="button" data-purchase-toggle="${esc(summary.campaignId)}">${ordered ? "未発注に戻す" : "買い付け・発注済みにする"}</button>
          <button class="button button-outline" type="button" data-purchase-copy="${esc(summary.campaignId)}">リストをコピー</button>
        </div>
      </article>`;
    }).join("") || `<div class="empty">発注対象の注文はありません。</div>`}</div>`;
}

async function toggleCampaignPurchase(campaignId, button) {
  if (!campaignId || button?.disabled) return;
  const nextOrdered = state.campaignPurchases.get(campaignId)?.ordered !== true;
  if (button) button.disabled = true;
  try {
    await setDoc(doc(db, "goCampaigns", campaignId, "private", "purchase"), {
      ordered: nextOrdered,
      orderedAt: nextOrdered ? serverTimestamp() : null,
      updatedAt: serverTimestamp()
    }, { merge: true });
    state.campaignPurchases.set(campaignId, {
      ...(state.campaignPurchases.get(campaignId) || {}),
      ordered: nextOrdered
    });
    renderPurchase();
    showToast(nextOrdered ? "発注済みにしました" : "未発注に戻しました");
  } catch (error) {
    console.error("GO purchase status update failed", { campaignId, error });
    showToast(`発注状態を保存できませんでした: ${error.message || "不明なエラー"}`);
    if (button) button.disabled = false;
  }
}

async function copyCampaignPurchaseList(campaignId) {
  const summary = purchaseSummaries().find((entry) => entry.campaignId === campaignId)
    || buildCampaignPurchaseSummaries(state.orders, [campaignId])[0];
  if (!summary) {
    showToast("コピーできる発注リストがありません");
    return;
  }
  try {
    await navigator.clipboard.writeText(formatPurchaseListText(summary, campaignTitle(campaignId)));
    showToast("発注リストをコピーしました");
  } catch (error) {
    console.error("GO purchase list copy failed", error);
    showToast("発注リストをコピーできませんでした");
  }
}

function render() {
  clearAccessLoading();
  const content = adminContentEl();
  if (content) content.hidden = false;
  $$(".tab-pane").forEach((pane) => { pane.hidden = pane.id !== state.mainTab; });
  $$(".nav-item").forEach((button) => button.classList.toggle("is-active", button.dataset.mainTab === state.mainTab));
  $$(".go-sub-pane").forEach((pane) => { pane.hidden = pane.id !== state.goSub; });
  $$(".seg-btn").forEach((button) => button.classList.toggle("is-active", button.dataset.goSub === state.goSub));
  const campaignFilter = $(".campaign-filter");
  if (campaignFilter) campaignFilter.innerHTML = campaignPicker();
  renderDashboard();
  renderOrders();
  renderShipping();
  renderPurchase();
  renderHistory();
  renderPaymentSettings();
  renderUsers();
  renderOther();
  renderNotificationBadge();
  window.dispatchEvent(new CustomEvent("go-admin-tab-change", { detail: { tab: state.mainTab === "go" ? state.goSub : state.mainTab } }));
}

function setMainTab(tab) {
  if (!["overview", "go", "users", "other"].includes(tab)) return;
  if (state.mainTab !== tab) $(".main-scroll").scrollTop = 0;
  state.mainTab = tab;
  render();
  if (tab === "users" && !state.usersLoaded) {
    $(".user-list").innerHTML = `<div class="empty">ユーザーを読み込んでいます…</div>`;
    loadUsers().catch((error) => {
      console.error("GO admin user load failed", error);
      $(".user-list").innerHTML = `<div class="warning-box">ユーザーを読み込めませんでした: ${esc(error.message || "不明なエラー")}</div>`;
    });
  }
}

function setGoSub(tab) {
  if (!["orders", "shipping", "purchase", "history", "payment-settings"].includes(tab)) return;
  if (state.goSub !== tab) $(".main-scroll").scrollTop = 0;
  state.goSub = tab;
  render();
}

window.setGoAdminTab = (tab) => {
  const mapping = {
    dashboard: ["overview", "orders"], overview: ["overview", "orders"], orders: ["go", "orders"],
    shipping: ["go", "shipping"], history: ["go", "history"], "payment-settings": ["go", "payment-settings"]
  };
  const next = mapping[tab];
  if (!next) return;
  state.mainTab = next[0];
  state.goSub = next[1];
  render();
};

async function updateOrderStatus(orderId, status, button) {
  const select = $(`[data-status-select="${CSS.escape(orderId)}"]`);
  const nextStatus = status || select?.value;
  if (!nextStatus || (!status && !select) || !button) return;
  button.disabled = true;
  try {
    await httpsCallable(functions, "updateOfficialGoOrderStatus")({ orderId, status: nextStatus });
    await loadData();
    closeSheet();
    showToast(`${orderId} の注文状態を更新しました`);
  } catch (error) {
    console.error("GO order status update failed", error);
    const code = String(error.code || "").replace(/^functions\//, "");
    const messages = {
      unauthenticated: "ログイン状態を確認してください",
      "permission-denied": "管理者権限がありません",
      "invalid-argument": "注文またはステータスが不正です",
      "not-found": "注文が見つかりません",
      "failed-precondition": error.message || "現在の注文状態では更新できません",
      internal: error.message && error.message !== "internal"
        ? error.message
        : "サーバーでエラーが発生しました。時間をおいて再度お試しください",
      unavailable: "サーバーに接続できません。時間をおいて再度お試しください"
    };
    showToast(`注文状態を更新できませんでした: ${messages[code] || error.message || "不明なエラー"}`);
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
    showToast(`メールを送信できませんでした: ${error.message || "不明なエラー"}`);
    if (button) { button.disabled = false; button.textContent = "再送"; }
  }
}

async function markNotificationRead(notificationId) {
  try {
    await updateDoc(doc(db, "users", auth.currentUser.uid, "notifications", notificationId), { read: true });
    const notification = state.adminNotifications.find((item) => item.id === notificationId);
    if (notification) notification.read = true;
    render();
  } catch (error) {
    console.error("GO admin notification update failed", error);
    showToast(`通知を既読にできませんでした: ${error.message || "不明なエラー"}`);
  }
}

async function markAllNotificationsRead() {
  const unread = state.adminNotifications.filter((item) => item.read !== true);
  if (!unread.length) return;
  try {
    for (let offset = 0; offset < unread.length; offset += 450) {
      const batch = writeBatch(db);
      unread.slice(offset, offset + 450).forEach((item) => {
        batch.update(doc(db, "users", auth.currentUser.uid, "notifications", item.id), { read: true });
      });
      await batch.commit();
    }
    unread.forEach((item) => { item.read = true; });
    closeSheet();
    render();
    showToast("通知をすべて既読にしました");
  } catch (error) {
    console.error("GO admin mark all notifications read failed", error);
    showToast(`通知を既読にできませんでした: ${error.message || "不明なエラー"}`);
  }
}

async function resolveReports(reportIds) {
  const remaining = reportIds.map((id) => state.reports.find((report) => report.id === id)).filter(Boolean);
  if (!remaining.length) return;
  try {
    for (let offset = 0; offset < remaining.length; offset += 450) {
      const batch = writeBatch(db);
      remaining.slice(offset, offset + 450).forEach((report) => {
        batch.update(doc(db, "reports", report.id), { status: "done", doneAt: serverTimestamp() });
      });
      await batch.commit();
    }
    await loadData();
    showToast("通報を対応済みにしました");
  } catch (error) {
    console.error("GO admin report resolution failed", error);
    showToast(`通報を更新できませんでした: ${error.message || "不明なエラー"}`);
  }
}

window.openGoAdminNotifications = openNotifications;
window.reloadGoAdminData = () => Promise.all([loadData(), state.usersLoaded ? loadUsers() : Promise.resolve()])
  .then(() => showToast("最新の状態に更新しました"))
  .catch((error) => {
    console.error("GO admin refresh failed", error);
    showError(`再読込に失敗しました: ${error.message || "不明なエラー"}`);
    showToast("データを更新できませんでした");
  });
window.refreshGoAdmin = async () => {
  const button = $("#refresh");
  const icon = $("#refresh-icon");
  button.disabled = true;
  icon?.classList.add("spin");
  try {
    await window.reloadGoAdminData();
  } finally {
    icon?.classList.remove("spin");
    button.disabled = false;
  }
};

document.addEventListener("click", (event) => {
  const copyCampaign = event.target.closest("[data-copy-campaign-link]");
  if (copyCampaign) {
    event.preventDefault();
    event.stopPropagation();
    copyCampaignLink(copyCampaign.dataset.copyCampaignLink);
    return;
  }
  const createRecruitment = event.target.closest("[data-open-recruitment-create]");
  if (createRecruitment) {
    openCreateRecruitmentSheet();
    return;
  }
  const campaignPhotoMain = event.target.closest("[data-campaign-photo-main]");
  if (campaignPhotoMain) { makeCampaignPhotoMain(Number(campaignPhotoMain.dataset.campaignPhotoMain)); return; }
  const campaignPhotoReplace = event.target.closest("[data-campaign-photo-replace]");
  if (campaignPhotoReplace && state.campaignPhotoEdit && !state.campaignImageUploading) {
    state.campaignPhotoEdit.replaceIndex = Number(campaignPhotoReplace.dataset.campaignPhotoReplace);
    $("#campaign-photo-replace-file")?.click();
    return;
  }
  const campaignPhotoDelete = event.target.closest("[data-campaign-photo-delete]");
  if (campaignPhotoDelete) { deleteCampaignPhoto(Number(campaignPhotoDelete.dataset.campaignPhotoDelete)); return; }
  const removeCampaignImage = event.target.closest("[data-remove-campaign-image]");
  if (removeCampaignImage && !state.campaignImageUploading) {
    const index = Number(removeCampaignImage.dataset.removeCampaignImage);
    const [image] = state.campaignImages.splice(index, 1);
    if (image) URL.revokeObjectURL(image.previewUrl);
    renderCampaignImagePreviews();
    return;
  }
  const mainTab = event.target.closest("[data-main-tab]");
  if (mainTab) { setMainTab(mainTab.dataset.mainTab); return; }
  const goSub = event.target.closest("[data-go-sub]");
  if (goSub) { setGoSub(goSub.dataset.goSub); return; }
  const jump = event.target.closest("[data-main-jump]");
  if (jump) {
    if (jump.dataset.filter) state.statusFilter = jump.dataset.filter;
    if (jump.dataset.shipFilter) state.shipFilter = jump.dataset.shipFilter;
    if (jump.dataset.userFilter) state.userFilter = jump.dataset.userFilter;
    if (jump.dataset.goSub) state.goSub = jump.dataset.goSub;
    setMainTab(jump.dataset.mainJump);
    return;
  }
  if (event.target.closest("[data-open-notifications]")) { openNotifications(); return; }
  if (event.target.closest("[data-enable-admin-push]")) { enableAdminOrderPush(); return; }
  if (event.target.closest("[data-mark-all-read]")) { markAllNotificationsRead(); return; }
  const manualShipmentStart = event.target.closest("[data-manual-shipment-start]");
  if (manualShipmentStart) { openManualShipmentCandidates(manualShipmentStart.dataset.manualShipmentStart); return; }
  const manualShipmentSplit = event.target.closest("[data-manual-shipment-split]");
  if (manualShipmentSplit) { openManualShipmentSplit(manualShipmentSplit.dataset.manualShipmentSplit); return; }
  if (event.target.closest("[data-manual-shipment-next]")) { prepareManualShipmentConfirmation(); return; }
  if (event.target.closest("[data-manual-shipment-back]")) { renderManualShipmentCandidates(); return; }
  const manualShipmentSave = event.target.closest("[data-manual-shipment-save]");
  if (manualShipmentSave) { saveManualShipmentGrouping(manualShipmentSave); return; }
  if (event.target.closest("[data-close-sheet]")) { closeSheet(); return; }
  if (event.target.closest("[data-confirm-csv]")) { closeSheet(); runClickPostExport({ mode: "selected" }); return; }
  if (event.target.id === "sheet-backdrop") { closeSheet(); return; }
  if (event.target.closest("[data-campaign-menu]")) { openCampaignMenu(); return; }
  const campaignAction = event.target.closest("[data-campaign-action]");
  if (campaignAction) {
    if (campaignAction.dataset.campaignAction === "photos") openCampaignPhotos();
    else if (campaignAction.dataset.campaignAction === "schedule") openCampaignSchedule();
    else if (campaignAction.dataset.campaignAction === "close") closeCampaignEarly();
    else if (campaignAction.dataset.campaignAction === "bulk-status") openBulkStatusSheet();
    else if (campaignAction.dataset.campaignAction === "delete") deleteCampaignWithConfirmations();
    return;
  }
  const saveSchedule = event.target.closest("[data-save-campaign-schedule]");
  if (saveSchedule) {
    saveCampaignSchedule(saveSchedule.dataset.saveCampaignSchedule, saveSchedule);
    return;
  }
  const saveNew = event.target.closest("[data-save-new-recruitment]");
  if (saveNew) {
    saveNewRecruitment(saveNew);
    return;
  }
  const applyBulk = event.target.closest("[data-apply-bulk-status]");
  if (applyBulk) {
    applyBulkStatus(applyBulk);
    return;
  }
  const adminRoute = event.target.closest("[data-admin-route]");
  if (adminRoute) {
    window.dispatchEvent(new CustomEvent("admin-route-request", {
      detail: { group: adminRoute.dataset.adminRoute, tool: adminRoute.dataset.adminTool }
    }));
    return;
  }
  const campaign = event.target.closest("[data-campaign]");
  if (campaign) {
    state.campaignId = campaign.dataset.campaign;
    state.selectedGroups.clear();
    render();
    return;
  }
  const filter = event.target.closest("[data-status-filter]");
  if (filter) { state.statusFilter = filter.dataset.statusFilter; renderOrders(); return; }
  const shipFilter = event.target.closest("[data-ship-filter]");
  if (shipFilter) { state.shipFilter = shipFilter.dataset.shipFilter; renderShipping(); return; }
  const userFilter = event.target.closest("[data-user-filter]");
  if (userFilter) { state.userFilter = userFilter.dataset.userFilter; renderUsers(); return; }
  const quick = event.target.closest("[data-quick-tab]");
  if (quick) {
    if (quick.dataset.quickCampaign) state.campaignId = quick.dataset.quickCampaign;
    state.mainTab = "go";
    state.goSub = quick.dataset.quickTab === "shipping" ? "shipping" : "orders";
    if (quick.dataset.quickFilter === "review") state.statusFilter = "review";
    if (quick.dataset.quickFilter === "ready") state.goSub = "shipping";
    render();
    return;
  }
  const detail = event.target.closest("[data-order-detail]");
  if (detail) { openOrderDetail(detail.dataset.orderDetail); return; }
  const resolveUser = event.target.closest("[data-resolve-user]");
  if (resolveUser) {
    const userId = resolveUser.dataset.resolveUser;
    resolveReports(activeReports().filter((report) => (report.targetUid || report.postUserId) === userId).map((report) => report.id));
    return;
  }
  const resolveReport = event.target.closest("[data-resolve-report]");
  if (resolveReport) { resolveReports([resolveReport.dataset.resolveReport]); return; }
  const statusSave = event.target.closest("[data-status-save]");
  if (statusSave) { updateOrderStatus(statusSave.dataset.statusSave, "", statusSave); return; }
  const paymentConfirm = event.target.closest("[data-confirm-payment]");
  if (paymentConfirm) { updateOrderStatus(paymentConfirm.dataset.confirmPayment, "confirmed", paymentConfirm); return; }
  const receipt = event.target.closest("[data-receipt]");
  if (receipt) { sendEmail("receipt", receipt.dataset.receipt); return; }
  const purchaseToggle = event.target.closest("[data-purchase-toggle]");
  if (purchaseToggle) { toggleCampaignPurchase(purchaseToggle.dataset.purchaseToggle, purchaseToggle); return; }
  const purchaseCopy = event.target.closest("[data-purchase-copy]");
  if (purchaseCopy) { copyCampaignPurchaseList(purchaseCopy.dataset.purchaseCopy); return; }
  const shipping = event.target.closest("[data-shipping-email]");
  if (shipping) sendEmail("shipping", shipping.dataset.shippingEmail);
  const notification = event.target.closest("[data-notification-read]");
  if (notification) markNotificationRead(notification.dataset.notificationRead);
});
document.addEventListener("change", (event) => {
  if (event.target.id === "campaign-photo-add-files") {
    addCampaignPhotos(event.target.files).catch((error) => {
      console.error("GO campaign photo selection failed", error);
      showToast(`写真を保存できませんでした: ${error.message || "不明なエラー"}`);
    });
    return;
  }
  if (event.target.id === "campaign-photo-replace-file") {
    replaceCampaignPhoto(event.target.files?.[0]).catch((error) => {
      console.error("GO campaign photo replace selection failed", error);
      showToast(`写真を差し替えできませんでした: ${error.message || "不明なエラー"}`);
    });
    return;
  }
  if (event.target.id === "new-campaign-image-files") {
    uploadCampaignImages(event.target.files).catch((error) => {
      console.error("Official GO campaign image selection failed", error);
      const status = $("#new-campaign-image-status");
      if (status) status.textContent = `画像を処理できませんでした: ${error.message || "不明なエラー"}`;
    });
    return;
  }
  if (event.target.matches("[data-manual-shipment-address]") && state.manualShipmentDraft) {
    state.manualShipmentDraft.addressOrderId = event.target.value;
    renderManualShipmentConfirmation();
  }
});
document.addEventListener("input", (event) => {
  if (event.target.id === "order-search") {
    state.search = event.target.value;
    renderOrders();
    const input = $("#order-search");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  if (event.target.id === "bulk-status-select") updateBulkStatusCount();
  if (event.target.id === "user-search") {
    state.userSearch = event.target.value;
    renderUsers();
    const input = $("#user-search");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
});
if (!$("#admin-frame")) {
  $("#refresh").addEventListener("click", () => window.refreshGoAdmin());
  $("#notifBtn").addEventListener("click", openNotifications);
}
$("#tracking-preview").addEventListener("click", makeTrackingPreview);
$("#tracking-save").addEventListener("click", saveTrackingMatches);

onAuthStateChanged(auth, async (user) => {
  let authorized = false;
  try {
    if (!user || !ADMIN_UIDS.has(user.uid)) {
      const app = appRoot() || document.querySelector("#app");
      if (app) {
        app.innerHTML = `<section class="panel">${user ? "管理者専用ページです。トップへ戻ります。" : "管理者認証が必要です。トップへ戻ります。"}</section>`;
      }
      window.setTimeout(() => { (window.__adminLocationReplace || window.location.replace.bind(window.location))("./"); }, 900);
      return;
    }
    authorized = true;
    const content = adminContentEl();
    if (content) content.hidden = false;
    const orders = appRoot()?.querySelector("#orders") || document.querySelector("#orders");
    if (orders) orders.innerHTML = `<div class="empty">注文情報を読み込んでいます…</div>`;
    render();
    await loadData();
    syncAdminOrderPush();
  } catch (error) {
    console.error("GO admin initial load failed", error);
    showError(`管理情報を読み込めませんでした: ${error.message || "権限を確認してください"}`);
    authorized = false;
  } finally {
    if (authorized) clearAccessLoading();
  }
});
