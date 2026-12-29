import { Timestamp, deleteField, onSnapshot, collection, doc, getDoc, getDocs, setDoc, updateDoc, query, where, orderBy, limit, serverTimestamp, writeBatch } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL, deleteObject } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-storage.js";
import { chunkClickPostRecipients, clickPostContentsWidth, clickPostCsvText, encodeWindows31J, normalizePostalCode, prepareClickPostRecipient } from "./clickpost-csv.mjs?v=20261220-shipment-groups";
import { decodeClickPostCsvBytes, matchClickPostTrackingRows, parseClickPostHistoryCsv, parseClickPostHistoryText } from "./clickpost-tracking.mjs?v=20261219-tracking-import";
import { buildShipmentGroups, clickPostGroupContents, isShipmentExcluded } from "./go-shipment-groups.mjs?v=20261220-manual-shipment-groups";
import { fromJstDateTimeLocal, goCampaignStatus, toJstDateTimeLocal } from "./go-campaign-schedule.mjs?v=20261220-campaign-members";
import { isCampaignMemberSelected } from "./go-campaign-members.mjs?v=20261220-campaign-members";
import { goRoundBundleExemptMemberIds, goRoundBundleRequirements, goRoundBundleRule } from "./go-round-bundle.mjs?v=20261229-bundle-stock";
import { calculateBundleShippingFee, calculateShippingFee } from "./go-shipping-fee.mjs?v=20261223-bundle-shipping";

const CAMPAIGN_ID = "official";
const STATUS_LABEL = {
  pending: "確認待ち",
  awaiting_payment: "入金待ち",
  reported: "支払い報告済み",
  confirmed: "入金確認済み",
  paid: "入金確認済み",
  preparing: "発送準備中",
  shipped: "発送済み",
  cancelled: "キャンセル",
  expired: "期限切れ",
  refund_pending: "返金待ち",
  refunded: "返金完了",
  completed: "完了"
};
const MEMBERS = ["ウォニ", "ミンジュ", "イロハ", "モカ", "ユナ"];
const DEFAULT_INITIAL_SLOTS_PER_MEMBER = 3;
const RECEIPT_EMAIL_MISSING = "メールアドレス未登録";
const CHECKOUT_SHIPPING_TIMEOUT_MS = 10000;
const BUNDLE_OPTIONS_TIMEOUT_MS = 8000;
const ROUND_INVENTORY_TIMEOUT_MS = 5000;
const CAMPAIGN_LOAD_TIMEOUT_MS = 5000;
const SHOP_CAMPAIGN_CACHE_KEY = "mybias_go_campaign_cache_v1";
const DEFAULT_PAYMENT_SETTINGS = {
  bankTransferEnabled: true,
  bankNote: "お振込手数料はお客様負担となります。振込人名義は注文者名と一致させてください。",
  paypayEnabled: false,
  paypayNote: "※PayPayマネーのみ対応（マネーライト不可）。"
};
const PROGRESS_STEPS = [
  ["recruiting", "募集・確認中"],
  ["collecting", "振込受付中"],
  ["ordered", "発注完了"],
  ["shipping_intl", "海外発送・輸送中"],
  ["arrived", "国内到着・検品中"],
  ["shipping_jp", "国内発送中"],
  ["completed", "完了"]
];

let campaign = null;
let activeCampaignId = CAMPAIGN_ID;
let campaignSubscription = null;
let roundSubscription = null;
let campaignSelectionRequest = 0;
let campaignSubscriptionGeneration = 0;
let submitting = false;
const CART_KEY = "mybias_go_cart_official";
const CHECKOUT_CONTACT_KEY = "mybias_go_contact_v1";
const QTY_MAX = 1;
let sheetMode = "shop";
let checkoutIds = null;
let checkoutOverride = null;
let checkoutPaymentMethod = "bank_transfer";
let bundleOptions = [];
let bundleOptionsLoading = false;
let bundleOptionsError = "";
let selectedBundleParentId = "";
let bundleOptionsRequest = 0;
let paymentSettings = { ...DEFAULT_PAYMENT_SETTINGS };
let paymentSettingsLoaded = false;
let paymentSettingsError = "";
let paymentSettingsUnsubscribe = null;
let roundInventory = null;
let roundInventoryError = "";
let roundInventoryLoading = false;
let cartMemory = null;
let cartMemoryKey = "";
let cartMemoryInvalid = false;
let cartAuthResolved = false;
let cartOwnerUid = "";
let cartAuthListenerInstalled = false;
let cartUnsubscribe = null;
let cartSyncGeneration = 0;
let cartUpdatedAt = 0;
let cartWriteQueue = Promise.resolve();
let cartMutationVersion = 0;
let cartCloudErrorShown = false;
const draftQty = {};
const GO_PHOTO_MAX = 10;
const GO_PHOTO_EDGE = 1280;
const GO_PHOTO_QUALITY = 0.82;
let adminPhotoUrls = [];
let adminPhotoPaths = [];
let pendingPhotos = [];
let photoBusy = false;
let photoReplaceIndex = -1;
let galleryState = { urls: [], index: 0 };
let buyerSelectedOrderId = "";
let buyerOrderPageToken = "";
let buyerOrderPageMode = "active";
let buyerOrderPageOrderId = "";
let buyerOrderPageActive = false;
let buyerOrderPageCloseTimer = 0;
let buyerOrderPageFrame = 0;
let buyerBundleSelectionMode = false;

function db() { return window.db; }
function storage() { return getStorage(getApp()); }
function uid() { return window.currentUser?.uid || window.auth?.currentUser?.uid || ""; }
function isGoAdmin() { return typeof window.isAdmin === "function" && window.isAdmin(); }
function authEmail() { return String(window.auth?.currentUser?.email || window.currentUser?.email || "").trim(); }
function campaignDeleted() { return campaign?.deleted === true || !!campaign?.deletedAt; }
function campaignStatus() { return goCampaignStatus(campaign); }
function campaignAccepting() { return campaignStatus() === "受付中"; }
function orderPaymentMethod(order) { return order?.paymentMethod === "paypay" ? "paypay" : "bank_transfer"; }
function orderStatusLabel(order) {
  return orderPaymentMethod(order) === "paypay" && order.status === "awaiting_payment" && order.paymentReportedAt
    ? "支払い報告あり（入金確認待ち）"
    : STATUS_LABEL[order.status] || order.status;
}
function isPayPayUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:"
      && (url.hostname === "paypay.ne.jp" || url.hostname.endsWith(".paypay.ne.jp"));
  } catch (_) {
    return false;
  }
}
function isHttpsUrl(value) {
  try { return new URL(String(value || "")).protocol === "https:"; } catch (_) { return false; }
}
function campaignStatusNotice(status = campaignStatus()) {
  return status === "受付前"
    ? "受付開始日時まではお申し込みいただけません。"
    : status === "受付終了"
      ? "現在は受付を終了しています。"
      : "お申し込みを受け付けています。";
}
function enabledShopPaymentNames() {
  const names = [];
  if (paymentSettings.bankTransferEnabled !== false) names.push("銀行振込");
  if (paymentSettings.paypayEnabled === true) names.push("PayPay");
  return names;
}
function shopPaymentMethodLine() {
  if (!paymentSettingsLoaded) return "支払い方法：確認中";
  if (paymentSettingsError) return "支払い方法：準備中";
  const names = enabledShopPaymentNames();
  return names.length ? `支払い方法：${names.join(" / ")}` : "支払い方法：準備中";
}
function campaignPaymentCapabilityLabel() {
  if (!paymentSettingsLoaded) return "決済方法を確認中";
  if (paymentSettingsError) return "決済準備中";
  const names = enabledShopPaymentNames();
  if (!names.length) return "決済準備中";
  return names.length === 1 ? `${names[0]}対応` : `${names.join("・")}対応`;
}
function campaignBannerText() {
  const status = campaignStatus();
  const capability = campaignPaymentCapabilityLabel();
  const notice = String(campaign?.notice || `【公式】共同購入 受付中（${capability}）`)
    .replace(/（(?:銀行振込・PayPay対応|PayPay・銀行振込対応|銀行振込限定|銀行振込対応|PayPay対応|決済準備中|決済方法を確認中)）/g, `（${capability}）`);
  return /受付前|受付中|受付終了/.test(notice)
    ? notice.replace(/受付前|受付中|受付終了/g, status)
    : `${notice} / ${status}`;
}
function checkoutContactCacheKey() { return `${CHECKOUT_CONTACT_KEY}_${uid() || "guest"}`; }
function normalizeGoXHandle(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const handle = raw.replace(/^@/, "");
  return /^[A-Za-z0-9_]{1,15}$/.test(handle) ? handle : null;
}
function readCheckoutContactCache() {
  try {
    const raw = window.localStorage.getItem(checkoutContactCacheKey());
    const cached = raw ? JSON.parse(raw) : {};
    return cached && typeof cached === "object" && !Array.isArray(cached) ? cached : {};
  } catch (error) {
    console.warn("GO checkout contact cache read failed:", error?.name || error);
    return {};
  }
}
async function saveCheckoutContact(form) {
  const contact = {
    name: form.name,
    kana: form.kana,
    zip: form.zip,
    address1: form.address1,
    address2: form.address2,
    phone: form.phone,
    transferName: form.transfer,
    contact: form.contact,
    xHandle: form.xHandle,
    email: form.buyerEmail
  };
  try {
    window.localStorage.setItem(checkoutContactCacheKey(), JSON.stringify(contact));
  } catch (error) {
    console.warn("GO checkout contact cache save failed:", error?.name || error);
  }
  if (!uid()) return;
  try {
    await setDoc(doc(db(), "users", uid(), "private", "goContact"), {
      ...contact,
      updatedAt: serverTimestamp()
    }, { merge: true });
  } catch (error) {
    console.warn("GO checkout contact Firestore save failed:", error?.code || error);
  }
}
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim()); }
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&" + "amp;";
    if (ch === "<") return "&" + "lt;";
    if (ch === ">") return "&" + "gt;";
    if (ch === '"') return "&" + "quot;";
    return "&#" + "39;";
  });
}
function yen(n) { return "¥" + Number(n || 0).toLocaleString("ja-JP"); }
function shippingSeparateHtml() {
  return `<span class="go-price-meta"><em>税込・送料別（5個ごとに250円）</em><small>※日本国内のみ</small></span>`;
}
function goShippingDifferenceLabel(difference) {
  const amount = Math.abs(Math.floor(Number(difference) || 0));
  if (difference < 0) return `個別送料合計より${yen(amount)}安い見込み`;
  if (difference > 0) return `個別送料合計より${yen(amount)}高い見込み`;
  return "個別送料合計と同額";
}
function katakana(value) { return /^[ァ-ヶー\s　]+$/.test(String(value || "").trim()); }
function zipOk(value) { return /^\d{3}-?\d{4}$/.test(String(value || "").trim()); }
function when(value) {
  if (!value) return "";
  const ms = typeof value.toDate === "function" ? value.toDate().getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function setError(id, message) {
  const el = document.getElementById(id);
  if (el) el.textContent = message || "";
}
function modal(open) {
  const el = document.getElementById("go-bank-modal");
  if (!el) return false;
  const orderPage = open && el.classList.contains("is-order-page");
  el.classList.toggle("is-open", !!open);
  el.setAttribute("aria-hidden", open ? "false" : "true");
  el.setAttribute("aria-modal", orderPage ? "false" : "true");
  el.setAttribute("role", orderPage ? "region" : "dialog");
  const closeButton = document.getElementById("go-bank-close");
  if (closeButton) {
    closeButton.textContent = orderPage ? "←" : "×";
    closeButton.setAttribute("aria-label", orderPage ? "戻る" : "閉じる");
  }
  if (open) {
    el.style.setProperty("display", "flex", "important");
    el.style.setProperty("position", "fixed", "important");
    el.style.setProperty("inset", "0", "important");
    el.style.setProperty("z-index", "1000008", "important");
    el.style.setProperty("align-items", orderPage ? "stretch" : "flex-end", "important");
    el.style.setProperty("justify-content", orderPage ? "stretch" : "center", "important");
    el.style.setProperty("background", orderPage ? "#fff" : "rgba(17, 24, 39, .45)", "important");
  } else {
    ["display", "position", "inset", "z-index", "align-items", "justify-content", "background"].forEach((key) => el.style.removeProperty(key));
  }
  document.body.style.overflow = open ? "hidden" : "";
  return true;
}
function presentBuyerOrderPage(orderId, orderMode, animate = true) {
  const el = document.getElementById("go-bank-modal");
  if (!el) return false;
  window.clearTimeout(buyerOrderPageCloseTimer);
  window.cancelAnimationFrame(buyerOrderPageFrame);
  buyerOrderPageMode = orderMode;
  buyerOrderPageOrderId = orderId || "";
  buyerOrderPageActive = true;
  el.classList.add("is-order-page");
  el.classList.remove("is-order-exiting", "is-order-entering");
  if (animate) el.classList.add("is-order-entering");
  modal(true);
  if (animate) {
    buyerOrderPageFrame = window.requestAnimationFrame(() => {
      el.classList.remove("is-order-entering");
    });
  }
  renderMyOrders(orderId, orderMode).catch((error) => {
    console.warn("go order page:", error?.code || error);
    window.showToast?.("注文情報を表示できませんでした", "error");
  });
  return true;
}
function openBuyerOrderPage(orderId, orderMode) {
  const el = document.getElementById("go-bank-modal");
  if (!el) return false;
  if (el.classList.contains("is-order-page")) {
    if (orderMode !== buyerOrderPageMode) {
      const currentState = window.history.state && typeof window.history.state === "object"
        ? window.history.state
        : {};
      try {
        window.history.pushState({
          ...currentState,
          __goOrderPageToken: buyerOrderPageToken,
          __goOrderPageMode: orderMode,
          __goOrderPageOrderId: ""
        }, "", window.location.href);
      } catch (error) {
        console.warn("GO order page history:", error?.name || error);
      }
    }
    return presentBuyerOrderPage(orderId, orderMode, false);
  }
  const currentState = window.history.state && typeof window.history.state === "object"
    ? window.history.state
    : {};
  buyerOrderPageToken = `go-orders-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    window.history.pushState({
      ...currentState,
      __goOrderPageToken: buyerOrderPageToken,
      __goOrderPageMode: orderMode,
      __goOrderPageOrderId: orderId || ""
    }, "", window.location.href);
  } catch (error) {
    console.warn("GO order page history:", error?.name || error);
    buyerOrderPageToken = "";
  }
  return presentBuyerOrderPage(orderId, orderMode);
}
function leaveBuyerOrderPage() {
  const el = document.getElementById("go-bank-modal");
  if (!el || !buyerOrderPageActive) return;
  buyerOrderPageActive = false;
  buyerBundleSelectionMode = false;
  selectedBundleOrderIds.clear();
  window.clearTimeout(buyerOrderPageCloseTimer);
  el.classList.remove("is-order-entering");
  el.classList.add("is-order-exiting");
  buyerOrderPageCloseTimer = window.setTimeout(() => {
    if (buyerOrderPageActive) return;
    el.classList.remove("is-order-page", "is-order-exiting");
    modal(false);
    setSheetMode("shop");
  }, 240);
}
function body() { return document.getElementById("go-bank-body"); }
function title(text) {
  const el = document.getElementById("go-bank-title");
  if (el) el.textContent = text;
}

function productKind(member) {
  return String(member?.kind || member?.type || member?.category || member?.option || "").trim();
}
function productKey(member) {
  const id = String(member?.id || "").trim();
  if (id) return id;
  const name = String(member?.name || member?.memberName || "").trim();
  const kind = productKind(member);
  if (!name) return "";
  return encodeURIComponent(kind ? `${name}/${kind}` : name);
}
function offeredMembers() {
  return (Array.isArray(campaign?.members) ? campaign.members : [])
    .filter((m) => Number(m.unitPrice) > 0 && (m.name || m.memberName))
    .map((m) => ({ ...m, id: productKey(m), name: m.name || m.memberName }))
    .filter((m) => m.id && isCampaignMemberSelected(m.id, campaign?.selectedMemberIds));
}
function roundState() {
  const members = offeredMembers();
  const counts = hasRoundInventory() ? roundInventory.counts : {};
  const configuredInitialSlots = Number(campaign?.initialSlotsPerMember);
  const initialSlots = Number.isSafeInteger(configuredInitialSlots) && configuredInitialSlots > 0
    ? configuredInitialSlots
    : DEFAULT_INITIAL_SLOTS_PER_MEMBER;
  const fallbackRound = members.length
    ? Math.max(initialSlots, Math.min(...members.map((member) => Math.max(0, Number(counts[member.id]) || 0))) + 1)
    : 1;
  const round = Number.isSafeInteger(roundInventory?.round) && roundInventory.round > 0
    ? roundInventory.round
    : fallbackRound;
  return {
    round,
    counts,
    remaining: members.filter((member) => (Number(counts[member.id]) || 0) < round).length
  };
}
function hasRoundInventory() {
  if (!roundInventory || typeof roundInventory !== "object" || Array.isArray(roundInventory)) return false;
  const counts = roundInventory?.counts;
  return !!counts
    && typeof counts === "object"
    && !Array.isArray(counts)
    && offeredMembers().every((member) => Number.isSafeInteger(counts[member.id]) && counts[member.id] >= 0);
}
function bundleRequirements(items) {
  return goRoundBundleRequirements(campaign, offeredMembers(), roundState().counts, items);
}
function bundleRequirementForMember(member) {
  return bundleRequirements([{ memberId: String(member.id) }])[0] || null;
}
function bundleRequirementText(requirement) {
  const partners = requirement?.partnerNames || [];
  return partners.length
    ? `※3枠目以降のため、${partners.join(" または ")} の抱き合わせ（同時購入）が必要です。抱き合わせ側の在庫数は減りません`
    : "※3枠目以降のため、管理者が設定したメンバーとの抱き合わせ（同時購入）が必要です。抱き合わせ側の在庫数は減りません";
}
function bundleRequirementsHtml(requirements, missing = false) {
  if (!requirements.length) return "";
  const messages = requirements.map((requirement) =>
    `<li>${esc(requirement.targetName)}：${esc(bundleRequirementText(requirement))}</li>`).join("");
  return `<div class="go-round-bundle-notice${missing ? " is-missing" : ""}" role="${missing ? "alert" : "status"}">
    <strong>${missing ? "抱き合わせメンバーが不足しています" : "3枠目以降の自動抱き合わせ"}</strong>
    <ul>${messages}</ul>
    ${missing ? `<span>不足メンバーをカートに追加してください。</span>` : ""}
  </div>`;
}
function memberAvailable(memberId) {
  if (roundInventoryLoading) return false;
  if (!hasRoundInventory() || roundInventoryError) return campaignAccepting();
  const state = roundState();
  const id = String(memberId);
  if ((Number(state.counts[id]) || 0) < state.round) return true;
  const items = cartLines();
  const projected = items.some((line) => String(line.memberId) === id)
    ? items
    : [...items, { memberId: id }];
  return goRoundBundleExemptMemberIds(campaign, offeredMembers(), state.counts, projected).has(id);
}
function lineName(member) {
  const name = member?.name || member?.memberName || "";
  const kind = productKind(member) || String(member?.kind || "").trim();
  return kind ? `${name} / ${kind}` : name;
}
function clampQty(value) {
  return Math.max(0, Math.min(QTY_MAX, Math.floor(Number(value) || 0)));
}
function normalizeCartItems(items) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    memberId: String(item?.memberId || item?.productId || item?.id || ""),
    qty: clampQty(item?.qty ?? item?.quantity ?? item?.count)
  })).filter((item) => item.memberId && item.qty > 0);
}
function mergeCartItems(...sources) {
  const merged = new Map();
  sources.flatMap(normalizeCartItems).forEach((item) => {
    merged.set(item.memberId, clampQty((merged.get(item.memberId) || 0) + item.qty));
  });
  return Array.from(merged, ([memberId, qty]) => ({ memberId, qty })).filter((item) => item.qty > 0);
}
function cartStorageKey(ownerUid = cartAuthResolved ? cartOwnerUid : "", campaignId = activeCampaignId) {
  const key = campaignId === CAMPAIGN_ID ? CART_KEY : `${CART_KEY}:${campaignId}`;
  return ownerUid ? `${key}:user:${encodeURIComponent(ownerUid)}` : key;
}
function cartDocumentId(campaignId = activeCampaignId) {
  return campaignId === CAMPAIGN_ID ? "current" : `campaign_${campaignId}`;
}
function readCartStorage(key) {
  let serialized;
  try {
    serialized = localStorage.getItem(key);
  } catch (error) {
    console.error("GO cart storage read failed", { key, error });
    return { items: [], exists: false, invalid: true };
  }
  if (serialized == null) return { items: [], exists: false, invalid: false };
  try {
    const raw = JSON.parse(serialized);
    const items = Array.isArray(raw)
      ? raw
      : [raw?.items, raw?.cartItems, raw?.cart, raw?.lines, raw?.products].find(Array.isArray)
        || (raw?.memberId || raw?.productId || raw?.id ? [raw] : []);
    return {
      items: normalizeCartItems(items),
      updatedAt: Math.max(0, Math.floor(Number(raw?.updatedAt) || 0)),
      exists: true,
      invalid: false
    };
  } catch (error) {
    console.error("GO cart JSON parse failed", { key, error });
    return { items: [], exists: true, invalid: true };
  }
}
function loadCartForCurrentOwner() {
  const key = cartStorageKey();
  return { key, ...readCartStorage(key) };
}
function readStoredCart() {
  const key = cartStorageKey();
  if (cartMemory && cartMemoryKey === key) return cartMemory.map((item) => ({ ...item }));
  const saved = loadCartForCurrentOwner();
  cartMemory = saved.items;
  cartMemoryKey = saved.key;
  cartMemoryInvalid = saved.invalid;
  cartUpdatedAt = saved.updatedAt || 0;
  return cartMemory.map((item) => ({ ...item }));
}
function writeStoredCart(items, options = {}) {
  const campaignId = activeCampaignId;
  const key = cartStorageKey();
  const cloudCartId = cartDocumentId(campaignId);
  cartMemory = normalizeCartItems(items);
  cartMemoryKey = key;
  cartMemoryInvalid = false;
  if (options.localOnly) {
    cartUpdatedAt = Math.max(0, Math.floor(Number(options.updatedAt) || cartUpdatedAt));
  } else {
    cartMutationVersion += 1;
    cartUpdatedAt = Math.max(Date.now(), cartUpdatedAt + 1);
  }
  const localCart = JSON.stringify({
    items: cartMemory.map((item) => ({ memberId: item.memberId, qty: item.qty })),
    updatedAt: cartUpdatedAt
  });
  try {
    localStorage.setItem(key, localCart);
  } catch (error) {
    if (error?.name === "QuotaExceededError" || /quota.*exceeded/i.test(String(error?.message || ""))) {
      window.cleanupLocalStorageCaches?.("GO cart quota");
      try {
        localStorage.setItem(key, localCart);
      } catch (retryError) {
        console.warn("GO cart localStorage write failed after cache cleanup:", {
          key, errorName: retryError?.name || error?.name || "Error"
        });
      }
    } else {
      console.warn("GO cart localStorage write failed:", { key, errorName: error?.name || "Error" });
    }
  }
  try {
    paintCartBadge();
  } catch (error) {
    console.warn("GO cart badge refresh failed:", error);
  }
  if (options.localOnly || !cartOwnerUid || !cartAuthResolved) return Promise.resolve();
  const ownerUid = cartOwnerUid;
  const payload = {
    campaignId,
    items: cartMemory.map((item) => ({ memberId: item.memberId, qty: item.qty })),
    updatedAt: cartUpdatedAt
  };
  const writePromise = cartWriteQueue.catch(() => {}).then(async () => {
    if (ownerUid !== cartOwnerUid || campaignId !== activeCampaignId) return;
    await setDoc(doc(db(), "users", ownerUid, "goCart", cloudCartId), payload);
    cartCloudErrorShown = false;
    return true;
  }).catch((error) => {
    console.error("GO cart Firestore write failed", { ownerUid, error });
    if (!cartCloudErrorShown) {
      cartCloudErrorShown = true;
      window.showToast?.("カートの同期に失敗しました。端末内のデータは保持されています。", "error");
    }
    return false;
  });
  cartWriteQueue = writePromise.then(() => {});
  return writePromise;
}
function cartLines() {
  const byId = new Map(offeredMembers().map((member) => [String(member.id), member]));
  const merged = [];
  readStoredCart().forEach((row) => {
    const member = byId.get(row.memberId);
    if (!member) return;
    const existing = merged.find((line) => line.memberId === row.memberId);
    if (existing) existing.qty = clampQty(existing.qty + row.qty);
    else merged.push({
      memberId: String(member.id),
      memberName: member.name,
      kind: productKind(member),
      qty: row.qty,
      unitPrice: Number(member.unitPrice) || 0,
      available: memberAvailable(member.id)
    });
  });
  return merged.filter((line) => line.qty > 0);
}
function cartCount() {
  return cartLines().reduce((sum, line) => sum + line.qty, 0);
}
function checkoutLines() {
  if (checkoutOverride) return checkoutOverride.map((line) => ({ ...line }));
  const lines = cartLines();
  if (!checkoutIds) return lines;
  const allow = new Set(checkoutIds.map((id) => String(id)));
  return lines.filter((line) => allow.has(String(line.memberId)));
}
function cartDetail() {
  const stored = readStoredCart();
  const lines = cartLines();
  const known = new Set(lines.map((line) => String(line.memberId)));
  const missing = campaign ? stored.filter((row) => !known.has(String(row.memberId))) : [];
  const count = campaign
    ? lines.reduce((sum, line) => sum + line.qty, 0)
    : stored.reduce((sum, row) => sum + row.qty, 0);
  return {
    ready: !!campaign,
    active: campaignAccepting(),
    recruitmentStatus: campaignStatus(),
    campaignId: activeCampaignId,
    title: campaign?.title || "公式 共同購入",
    shippingFee: calculateShippingFee(count),
    photo: campaignPhotos()[0] || "",
    roundReady: hasRoundInventory() && !roundInventoryError,
    roundInventoryError: !!roundInventoryError,
    round: roundState().round,
    remainingMembers: roundState().remaining,
    lines,
    stored,
    missing,
    count
  };
}
function publishCart() {
  const detail = cartDetail();
  window.__goCartDetail = detail;
  try { window.dispatchEvent(new CustomEvent("go-cart-changed", { detail })); } catch (_) {}
}
function paintCartBadge() {
  const count = cartDetail().count;
  const navCount = document.getElementById("nav-cart-count");
  if (navCount) {
    navCount.hidden = count < 1;
    navCount.textContent = count > 99 ? "99+" : String(count);
  }
  publishCart();
}
function setSheetMode(mode, orderMode = "active", detail = false) {
  sheetMode = mode;
  const modalEl = document.getElementById("go-bank-modal");
  modalEl?.classList.toggle("is-orders", mode === "orders");
  modalEl?.classList.toggle("is-done", mode === "done");
  modalEl?.classList.toggle("is-history", mode === "orders" && orderMode === "history");
  modalEl?.classList.toggle("is-order-detail", mode === "orders" && detail);
  const back = document.getElementById("go-orders-list-back");
  if (back) {
    back.hidden = mode !== "orders";
    back.setAttribute("aria-label", detail
      ? orderMode === "history" ? "購入履歴に戻る" : "注文一覧に戻る"
      : "戻る");
  }
  const bundleModeButton = document.getElementById("go-orders-bundle-mode");
  if (bundleModeButton) bundleModeButton.hidden = true;
  const bundleBar = document.getElementById("go-order-bundle-bar");
  if (bundleBar) bundleBar.hidden = true;
  document.getElementById("toast-container")?.classList.toggle("go-toast-over-modal", mode === "done");
  paintCartBadge();
}
function setCartQty(memberId, qty) {
  const member = offeredMembers().find((item) => String(item.id) === String(memberId));
  const nextQty = clampQty(qty);
  if (!member) {
    if (nextQty > 0) return false;
    writeStoredCart(readStoredCart().filter((row) => row.memberId !== String(memberId)));
    return true;
  }
  if (nextQty > 0 && !memberAvailable(member.id)) return false;
  const lines = cartLines().filter((line) => line.memberId !== String(member.id));
  if (nextQty > 0) {
    lines.push({
      memberId: String(member.id),
      memberName: member.name,
      kind: productKind(member),
      qty: nextQty,
      unitPrice: Number(member.unitPrice) || 0
    });
  }
  writeStoredCart(lines);
  return true;
}
function goToast(message, type) {
  const container = document.getElementById("toast-container");
  if (container) container.style.zIndex = "1000010";
  window.showToast?.(message, type);
}
let cartAddedToastTimer = null;
let cartAddedToastCleanupTimer = null;
let cartAddedToastFrame = null;
function dismissCartAddedToast(toast) {
  window.clearTimeout(cartAddedToastTimer);
  window.clearTimeout(cartAddedToastCleanupTimer);
  if (cartAddedToastFrame !== null) window.cancelAnimationFrame(cartAddedToastFrame);
  cartAddedToastTimer = null;
  cartAddedToastFrame = null;
  if (!toast?.isConnected) return;
  toast.classList.remove("is-visible");
  toast.setAttribute("aria-hidden", "true");
  cartAddedToastCleanupTimer = window.setTimeout(() => {
    toast.remove();
    cartAddedToastCleanupTimer = null;
  }, 260);
}
function showCartAddedToast() {
  window.clearTimeout(cartAddedToastTimer);
  window.clearTimeout(cartAddedToastCleanupTimer);
  if (cartAddedToastFrame !== null) window.cancelAnimationFrame(cartAddedToastFrame);
  cartAddedToastTimer = null;
  cartAddedToastCleanupTimer = null;
  cartAddedToastFrame = null;

  let toast = document.getElementById("go-cart-added-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "go-cart-added-toast";
    toast.className = "go-cart-added-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    toast.setAttribute("aria-hidden", "true");

    const message = document.createElement("span");
    message.className = "go-cart-added-toast__message";
    message.textContent = "商品をカートに追加しました。";
    const action = document.createElement("button");
    action.type = "button";
    action.className = "go-cart-added-toast__action";
    action.textContent = "カートへ移動 >";
    action.addEventListener("click", () => {
      dismissCartAddedToast(toast);
      renderCart();
    });
    toast.append(message, action);
    document.body.appendChild(toast);
  }

  toast.classList.remove("is-visible");
  cartAddedToastFrame = window.requestAnimationFrame(() => {
    toast.classList.add("is-visible");
    toast.setAttribute("aria-hidden", "false");
    cartAddedToastFrame = null;
  });
  cartAddedToastTimer = window.setTimeout(() => dismissCartAddedToast(toast), 3500);
}
function flashAddButton(button, text, ok) {
  if (!button) return;
  button.textContent = text;
  button.classList.toggle("is-added", !!ok);
  button.classList.toggle("is-failed", !ok);
  const token = String(Date.now());
  button.dataset.addFlash = token;
  window.setTimeout(() => {
    if (!button.isConnected || button.dataset.addFlash !== token) return;
    button.textContent = "カートに追加";
    button.classList.remove("is-added", "is-failed");
  }, 900);
}
let cartAddLock = 0;
function addToCartFromButton(button) {
  const now = Date.now();
  if (now - cartAddLock < 800) return;
  cartAddLock = now;
  const id = String(button?.getAttribute("data-add-cart") || "");
  const member = offeredMembers().find((item) => String(item.id) === id);
  if (!member) {
    flashAddButton(button, "追加できません", false);
    goToast("この商品はカートに追加できません", "error");
    return;
  }
  if (!memberAvailable(member.id)) {
    goToast("このメンバーは次の枠待ちです", "info");
    renderShop();
    return;
  }
  const current = cartLines().find((line) => line.memberId === String(member.id))?.qty || 0;
  const add = draftOf(member.id);
  if (current >= QTY_MAX) {
    flashAddButton(button, "1枚までです", false);
    goToast("1ラウンドにつき各メンバー1枚までです", "info");
    return;
  }
  const next = Math.min(QTY_MAX, current + add);
  if (!setCartQty(member.id, next)) {
    flashAddButton(button, "追加できません", false);
    goToast("カートに追加できませんでした", "error");
    return;
  }
  showCartAddedToast();
  renderShop();
  const again = body()?.querySelector(`[data-add-cart="${CSS.escape(String(member.id))}"]`);
  flashAddButton(again, "追加しました", true);
}
async function buyNowFromButton(button) {
  const id = String(button?.getAttribute("data-buy-now") || "");
  const member = offeredMembers().find((item) => String(item.id) === id);
  if (!member) {
    goToast("この商品は購入できません", "error");
    return;
  }
  if (!memberAvailable(member.id)) {
    goToast("このメンバーは次の枠待ちです", "info");
    return;
  }
  if (bundleRequirementForMember(member)) {
    const current = cartLines().find((line) => line.memberId === String(member.id))?.qty || 0;
    if (!current && !setCartQty(member.id, 1)) {
      goToast("カートに追加できませんでした", "error");
      return;
    }
    goToast("3枠目以降のため、抱き合わせメンバーをカートに追加してください", "info");
    renderCart();
    return;
  }
  if (!uid()) {
    window.openAuthChoiceModal?.() || window.login?.();
    return;
  }
  checkoutIds = null;
  checkoutOverride = [{
    memberId: String(member.id),
    memberName: member.name,
    kind: productKind(member),
    qty: draftOf(member.id),
    unitPrice: Number(member.unitPrice) || 0
  }];
  if (!modal(true)) {
    checkoutOverride = null;
    return;
  }
  await openCheckout();
}
function draftOf(memberId) {
  const qty = clampQty(draftQty[memberId] || 1);
  return qty > 0 ? qty : 1;
}
function selectedItems() {
  return checkoutLines().map((line) => ({
    memberId: line.memberId,
    memberName: line.kind ? `${line.memberName} / ${line.kind}` : line.memberName,
    qty: line.qty,
    unitPrice: line.unitPrice
  }));
}
function selectedBundleOption() {
  return bundleOptions.find((option) => String(option.parentOrderId) === selectedBundleParentId) || null;
}
function checkoutShippingFee(itemCount = selectedItems().reduce((sum, item) => sum + item.qty, 0)) {
  const option = selectedBundleOption();
  return option
    ? calculateBundleShippingFee(option.totalQuantity, itemCount, option.shippingFeePaid)
    : calculateShippingFee(itemCount);
}
function totals() {
  const items = selectedItems();
  const goods = items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
  const itemCount = items.reduce((sum, item) => sum + Math.max(0, Math.floor(Number(item.qty) || 0)), 0);
  const bundle = selectedBundleOption();
  const shippingFee = checkoutShippingFee(itemCount);
  return {
    items,
    goods,
    itemCount,
    shippingFee,
    bundle,
    bundleTotalQuantity: bundle ? bundle.totalQuantity + itemCount : itemCount,
    total: goods + shippingFee
  };
}
function summaryHtml() {
  const t = totals();
  if (!t.items.length) return `<div id="go-total" class="go-bank-total">カートは空です</div>`;
  return `<div id="go-total" class="go-cart-summary">
    <div><span>小計</span><strong>${yen(t.goods)}</strong></div>
    <div><span>送料</span><strong>${yen(t.shippingFee)}</strong></div>
    <div class="go-cart-summary-total"><span>合計</span><strong>${yen(t.total)}</strong></div>
    <p class="go-domestic-note">送料は5個ごとに250円 · 商品価格は税込・送料別 · ※日本国内のみ</p>
  </div>`;
}
function paintTotal() {
  const box = document.getElementById("go-total");
  if (!box) return;
  const holder = document.createElement("div");
  holder.innerHTML = summaryHtml();
  box.replaceWith(holder.firstElementChild);
  const paypayTotal = document.querySelector(".go-paypay-checkout-total strong");
  if (paypayTotal) paypayTotal.textContent = yen(totals().total);
}
function bundleOptionsHtml() {
  if (bundleOptionsLoading) return `<p class="go-bundle-options-status" role="status">同梱できる未発送注文を確認しています…</p>`;
  if (bundleOptionsError) return `<p class="go-bundle-options-status" role="status">${esc(bundleOptionsError)}</p>`;
  if (!bundleOptions.length) return "";
  const t = totals();
  return `<fieldset class="go-bundle-options">
    <legend>配送方法</legend>
    ${bundleOptions.map((option) => {
      const selected = String(option.parentOrderId) === selectedBundleParentId;
      const fee = calculateBundleShippingFee(option.totalQuantity, t.itemCount, option.shippingFeePaid);
      return `<label class="go-bundle-option">
        <input type="radio" name="go-bundle-choice" value="${esc(option.parentOrderId)}" ${selected ? "checked" : ""}>
        <span><strong>過去の注文（注文番号: #${esc(option.parentOrderCode)} / 既存${esc(option.totalQuantity)}枚）と同梱する【おすすめ】</strong>
          <small>すでにご注文いただいた未発送の商品とまとめて発送します。（5枚ごとに250円）</small>
          <small>今回の差額送料: ${yen(fee)}</small>
        </span>
      </label>`;
    }).join("")}
    <label class="go-bundle-option">
      <input type="radio" name="go-bundle-choice" value="separate" ${selectedBundleParentId ? "" : "checked"}>
      <span><strong>別々に発送する（通常配送）</strong>
        <small>今回の注文のみで個別に発送します。</small>
        <small>通常送料: ${yen(calculateShippingFee(t.itemCount))}</small>
      </span>
    </label>
  </fieldset>`;
}
function paintBundleOptions() {
  const container = document.getElementById("go-bundle-options");
  if (!container) return;
  container.innerHTML = bundleOptionsHtml();
  container.querySelectorAll("[name='go-bundle-choice']").forEach((input) => {
    input.addEventListener("change", () => {
      selectedBundleParentId = input.value === "separate" ? "" : input.value;
      paintBundleOptions();
      paintTotal();
      syncGoLiquidConfirm();
    });
  });
}
async function loadGoBundleOptions() {
  const attempt = ++bundleOptionsRequest;
  let timeoutId;
  try {
    const request = httpsCallable(getFunctions(getApp(), "asia-northeast1"), "getGoBundleOptions")({
      campaignId: activeCampaignId,
      paymentMethod: checkoutPaymentMethod || "bank_transfer"
    });
    const response = await Promise.race([
      request,
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error("同梱可能な注文の確認がタイムアウトしました")),
          BUNDLE_OPTIONS_TIMEOUT_MS
        );
      })
    ]);
    if (attempt !== bundleOptionsRequest || sheetMode !== "checkout") return;
    bundleOptions = Array.isArray(response.data?.options) ? response.data.options : [];
    bundleOptionsError = "";
    selectedBundleParentId = String(bundleOptions[0]?.parentOrderId || "");
  } catch (error) {
    if (attempt !== bundleOptionsRequest || sheetMode !== "checkout") return;
    console.warn("GO bundle options:", error?.code || error);
    bundleOptions = [];
    bundleOptionsError = "同梱できる注文を確認できませんでした。今回は通常配送として計算しています。";
    selectedBundleParentId = "";
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
    if (attempt === bundleOptionsRequest && sheetMode === "checkout") {
      bundleOptionsLoading = false;
      paintBundleOptions();
      paintTotal();
      syncGoLiquidConfirm();
    }
  }
}
function reconcileCartStorage() {
  if (!campaign) return;
  readStoredCart();
  if (cartMemoryInvalid) return;
  const lines = cartLines();
  const known = new Set(lines.map((line) => String(line.memberId)));
  const missing = readStoredCart().filter((row) => !known.has(String(row.memberId)));
  writeStoredCart(lines.concat(missing));
}
function cartLinesHtml(editable) {
  const lines = editable ? cartLines() : checkoutLines();
  if (!lines.length) return `<p class="go-bank-muted">カートに商品はありません。募集画面から追加してください。</p>`;
  return lines.map((line) => `
    <article class="go-cart-line" data-cart-line="${esc(line.memberId)}">
      <div class="go-cart-line-main">
        <strong>${esc(line.memberName)}</strong>
        ${line.kind ? `<span class="go-bank-muted">${esc(line.kind)}</span>` : ""}
        <span class="go-bank-muted">${yen(line.unitPrice)} × ${esc(line.qty)}</span>
        ${shippingSeparateHtml()}
        ${roundInventory && !memberAvailable(line.memberId) ? `<span class="go-round-waiting">次の枠待ち</span>` : ""}
      </div>
      ${editable ? `<div class="go-qty-stepper" role="group" aria-label="${esc(lineName(line))}の数量">
        <button type="button" data-cart-dec="${esc(line.memberId)}" aria-label="数量を減らす" ${memberAvailable(line.memberId) ? "" : "disabled"}>−</button>
        <span>${esc(line.qty)}</span>
        <button type="button" data-cart-inc="${esc(line.memberId)}" aria-label="数量を増やす" disabled>＋</button>
      </div>` : `<span class="go-cart-qty-read">×${esc(line.qty)}</span>`}
      <div class="go-cart-line-side">
        <strong>${yen(line.unitPrice * line.qty)}</strong>
        ${editable ? `<button type="button" class="go-cart-remove" data-cart-remove="${esc(line.memberId)}">削除</button>` : ""}
      </div>
    </article>`).join("");
}

async function loadShipping() {
  if (!uid()) throw new Error("ログイン状態を確認できませんでした");
  if (typeof window.loadPrivateShipping !== "function") {
    throw new Error("配送先情報を読み込む準備ができていません");
  }
  let timeoutId;
  try {
    return await Promise.race([
      window.loadPrivateShipping(uid(), { throwOnError: true }).then((shipping) => shipping || {}),
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error("配送先情報の読み込みがタイムアウトしました")),
          CHECKOUT_SHIPPING_TIMEOUT_MS
        );
      })
    ]);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function loadCheckoutContact() {
  const snapshot = await getDoc(doc(db(), "users", uid(), "private", "goContact"));
  return snapshot.exists() ? snapshot.data() || {} : {};
}

function httpsPhotoUrl(value) {
  return typeof value === "string" && /^https:\/\//i.test(value) && value.length <= 2048 ? value : "";
}
function campaignPhotos(source) {
  const data = source || campaign || {};
  const urls = Array.isArray(data.imageUrls) ? data.imageUrls.map(httpsPhotoUrl).filter(Boolean) : [];
  if (urls.length) return urls.slice(0, GO_PHOTO_MAX);
  const cover = httpsPhotoUrl(data.coverImageUrl);
  return cover ? [cover] : [];
}
function campaignPhotoPaths(source, count) {
  const data = source || campaign || {};
  const paths = Array.isArray(data.imagePaths) ? data.imagePaths.filter((path) => typeof path === "string") : [];
  return paths.slice(0, count);
}
function photoPathOk(path) {
  return typeof path === "string" && new RegExp("^go/" + activeCampaignId + "/images/[0-9]+_[A-Za-z0-9]+\\.(jpg|jpeg|webp)$").test(path);
}
function photoFailureReason(error) {
  const code = String(error?.code || "").trim();
  if (code) return code;
  const message = String(error?.message || "").trim();
  return message ? message.slice(0, 120) : "";
}
function logPhotoFailure(label, error) {
  console.error(label, {
    code: error?.code || "",
    message: error?.message || String(error || ""),
    error
  });
}
function photoFailureMessage(base, error) {
  const reason = photoFailureReason(error);
  return reason ? `${base}（${reason}）` : base;
}
function randomPhotoId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}
function loadPhotoBitmap(file) {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("画像を開けませんでした")); };
    image.src = url;
  });
}
async function compressGoPhoto(file) {
  const type = String(file?.type || "");
  const name = String(file?.name || "");
  if (!file || (type && !type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif)$/i.test(name))) {
    throw new Error("画像ファイルを選んでください");
  }
  const source = await loadPhotoBitmap(file);
  const width = source.width || source.naturalWidth || 0;
  const height = source.height || source.naturalHeight || 0;
  if (!width || !height) throw new Error("画像サイズを取得できませんでした");
  const scale = Math.min(1, GO_PHOTO_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("画像を処理できませんでした");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (typeof source.close === "function") source.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", GO_PHOTO_QUALITY));
  if (!blob) throw new Error("画像を圧縮できませんでした");
  return blob;
}
function uploadGoPhoto(path, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(storageRef(storage(), path), blob, { contentType: "image/jpeg" });
    task.on("state_changed", (snap) => {
      if (typeof onProgress === "function" && snap.totalBytes) onProgress(snap.bytesTransferred / snap.totalBytes);
    }, reject, async () => {
      try { resolve(await getDownloadURL(task.snapshot.ref)); }
      catch (error) { reject(error); }
    });
  });
}
async function deleteGoPhotoFile(path) {
  if (!photoPathOk(path)) return;
  try { await deleteObject(storageRef(storage(), path)); }
  catch (error) {
    if (error?.code !== "storage/object-not-found") throw error;
  }
}
function pathFromDownloadUrl(url) {
  try {
    const parsed = new URL(url);
    const marker = "/o/";
    const index = parsed.pathname.indexOf(marker);
    if (index < 0) return "";
    const path = decodeURIComponent(parsed.pathname.slice(index + marker.length));
    return photoPathOk(path) ? path : "";
  } catch (_) {
    return "";
  }
}
function syncAdminPhotos(source) {
  adminPhotoUrls = campaignPhotos(source);
  const stored = campaignPhotoPaths(source, adminPhotoUrls.length);
  adminPhotoPaths = adminPhotoUrls.map((url, index) => {
    const path = stored[index] || "";
    return photoPathOk(path) ? path : pathFromDownloadUrl(url);
  });
}
async function saveCampaignPhotos(urls, paths) {
  const imageUrls = urls.slice(0, GO_PHOTO_MAX);
  const imagePaths = paths.slice(0, imageUrls.length);
  const payload = {
    imageUrls,
    coverImageUrl: imageUrls[0] || "",
    updatedAt: serverTimestamp()
  };
  payload.imagePaths = imagePaths.length === imageUrls.length && imagePaths.every(photoPathOk)
    ? imagePaths
    : deleteField();
  await setDoc(doc(db(), "goCampaigns", activeCampaignId), payload, { merge: true });
  adminPhotoUrls = imageUrls;
  adminPhotoPaths = imageUrls.map((url, index) => photoPathOk(imagePaths[index]) ? imagePaths[index] : pathFromDownloadUrl(url));
  if (campaign) {
    campaign.imageUrls = imageUrls;
    campaign.imagePaths = payload.imagePaths || adminPhotoPaths;
    campaign.coverImageUrl = imageUrls[0] || "";
  }
}
function galleryHtml(urls, orderDetail = false) {
  if (!urls.length) return "";
  return `<section class="go-photo-gallery${orderDetail ? " go-order-gallery" : ""}" data-go-gallery aria-label="共同購入の写真">
    <div class="go-photo-track">${urls.map((url, index) => `<button type="button" class="go-photo-slide" data-go-photo="${index}" aria-label="写真 ${index + 1} を拡大"><img src="${esc(url)}" alt="共同購入の写真 ${index + 1}" loading="${index ? "lazy" : "eager"}" decoding="async"></button>`).join("")}</div>
    ${orderDetail ? `<span class="go-photo-zoom-badge" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4M8.5 6v5M6 8.5h5"/></svg></span>` : urls.length > 1 ? `<p class="go-photo-hint">横にスワイプ、タップで拡大</p>` : `<p class="go-photo-hint">タップで拡大</p>`}
  </section>`;
}
function ensureLightbox() {
  let box = document.getElementById("go-photo-lightbox");
  if (box) return box;
  box = document.createElement("div");
  box.id = "go-photo-lightbox";
  box.className = "go-photo-lightbox";
  box.hidden = true;
  box.innerHTML = `<button type="button" class="go-photo-lightbox-close" aria-label="閉じる">×</button>
    <button type="button" class="go-photo-lightbox-nav is-prev" aria-label="前の写真">‹</button>
    <img alt="共同購入の写真">
    <button type="button" class="go-photo-lightbox-nav is-next" aria-label="次の写真">›</button>
    <p class="go-photo-lightbox-count"></p>`;
  document.body.appendChild(box);
  box.addEventListener("click", (event) => {
    if (event.target === box || event.target.classList.contains("go-photo-lightbox-close")) closeLightbox();
  });
  box.querySelector(".is-prev").onclick = (event) => { event.stopPropagation(); stepLightbox(-1); };
  box.querySelector(".is-next").onclick = (event) => { event.stopPropagation(); stepLightbox(1); };
  let startX = 0;
  box.addEventListener("touchstart", (event) => { startX = event.changedTouches[0]?.clientX || 0; }, { passive: true });
  box.addEventListener("touchend", (event) => {
    const dx = (event.changedTouches[0]?.clientX || 0) - startX;
    if (Math.abs(dx) > 40) stepLightbox(dx < 0 ? 1 : -1);
  }, { passive: true });
  return box;
}
function paintLightbox() {
  const box = ensureLightbox();
  const url = galleryState.urls[galleryState.index] || "";
  const image = box.querySelector("img");
  if (image) image.src = url;
  const count = box.querySelector(".go-photo-lightbox-count");
  if (count) count.textContent = galleryState.urls.length > 1 ? `${galleryState.index + 1} / ${galleryState.urls.length}` : "";
  box.querySelector(".is-prev").hidden = galleryState.urls.length < 2;
  box.querySelector(".is-next").hidden = galleryState.urls.length < 2;
}
function openLightbox(urls, index) {
  galleryState = { urls: urls.slice(), index: Math.max(0, Math.min(urls.length - 1, index || 0)) };
  const box = ensureLightbox();
  box.hidden = false;
  paintLightbox();
}
function closeLightbox() {
  const box = document.getElementById("go-photo-lightbox");
  if (box) box.hidden = true;
}
function stepLightbox(delta) {
  if (galleryState.urls.length < 2) return;
  galleryState.index = (galleryState.index + delta + galleryState.urls.length) % galleryState.urls.length;
  paintLightbox();
}
function bindGallery(root) {
  const scope = root || document;
  scope.querySelectorAll("[data-go-gallery]").forEach((gallery) => {
    const urls = Array.from(gallery.querySelectorAll("img")).map((img) => img.getAttribute("src")).filter(Boolean);
    gallery.querySelectorAll("[data-go-photo]").forEach((button) => {
      button.onclick = () => openLightbox(urls, Number(button.getAttribute("data-go-photo")) || 0);
    });
  });
}
function clearPendingPhotos() {
  pendingPhotos.forEach((item) => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); });
  pendingPhotos = [];
  photoReplaceIndex = -1;
}
function setPhotoMessage(message) {
  const el = document.getElementById("go-photo-msg");
  if (el) el.textContent = message || "";
}
function setPhotoProgress(text, ratio) {
  const box = document.getElementById("go-photo-progress");
  const label = document.getElementById("go-photo-progress-text");
  const bar = document.getElementById("go-photo-progress-bar");
  if (!box) return;
  const show = !!text;
  box.hidden = !show;
  if (label) label.textContent = text || "";
  if (bar) bar.style.width = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100))) + "%";
}
function adminPhotoSectionHtml() {
  return `<section class="go-photo-admin" id="go-photo-admin">
    <h3>写真登録</h3>
    <p class="go-bank-muted">最大${GO_PHOTO_MAX}枚。1枚目が一覧・詳細のメイン画像です。iPhone / iPad ではカメラ撮影または写真ライブラリから選べます。</p>
    <div id="go-photo-saved" class="go-photo-grid"></div>
    <div id="go-photo-pending" class="go-photo-grid"></div>
    <label class="go-photo-pick">写真を選ぶ（カメラ / ライブラリ）
      <input id="go-photo-input" type="file" accept="image/*" multiple>
    </label>
    <input id="go-photo-replace" type="file" accept="image/*" hidden>
    <div id="go-photo-progress" class="go-photo-progress" hidden>
      <p id="go-photo-progress-text" class="go-bank-muted"></p>
      <div class="go-photo-progress-track"><span id="go-photo-progress-bar"></span></div>
    </div>
    <button type="button" class="go-bank-submit" id="go-photo-upload">選んだ写真を登録</button>
    <p id="go-photo-msg" class="go-bank-error"></p>
  </section>`;
}
function paintAdminPhotos() {
  const saved = document.getElementById("go-photo-saved");
  const pending = document.getElementById("go-photo-pending");
  if (!saved || !pending) return;
  saved.innerHTML = adminPhotoUrls.length ? adminPhotoUrls.map((url, index) => `
    <figure class="go-photo-thumb">
      <img src="${esc(url)}" alt="登録済み写真 ${index + 1}">
      ${index === 0 ? `<figcaption>メイン</figcaption>` : ""}
      <div class="go-photo-thumb-actions">
        ${index === 0 ? "" : `<button type="button" data-photo-main="${index}">メインにする</button>`}
        <button type="button" data-photo-replace="${index}">差し替え</button>
        <button type="button" data-photo-delete="${index}">削除</button>
      </div>
    </figure>`).join("") : `<p class="go-bank-muted">まだ写真はありません。未登録でも募集画面は表示されます。</p>`;
  pending.innerHTML = pendingPhotos.map((item, index) => `
    <figure class="go-photo-thumb is-pending">
      <img src="${esc(item.previewUrl)}" alt="アップロード前の写真 ${index + 1}">
      <figcaption>未登録</figcaption>
      <div class="go-photo-thumb-actions">
        <button type="button" data-photo-pending-remove="${index}">外す</button>
      </div>
    </figure>`).join("");
  saved.querySelectorAll("[data-photo-main]").forEach((button) => {
    button.onclick = () => movePhotoToMain(Number(button.getAttribute("data-photo-main")));
  });
  saved.querySelectorAll("[data-photo-replace]").forEach((button) => {
    button.onclick = () => {
      photoReplaceIndex = Number(button.getAttribute("data-photo-replace"));
      document.getElementById("go-photo-replace")?.click();
    };
  });
  saved.querySelectorAll("[data-photo-delete]").forEach((button) => {
    button.onclick = () => deleteSavedPhoto(Number(button.getAttribute("data-photo-delete")));
  });
  pending.querySelectorAll("[data-photo-pending-remove]").forEach((button) => {
    button.onclick = () => {
      const index = Number(button.getAttribute("data-photo-pending-remove"));
      const [removed] = pendingPhotos.splice(index, 1);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      paintAdminPhotos();
    };
  });
  const upload = document.getElementById("go-photo-upload");
  if (upload) upload.disabled = photoBusy || !pendingPhotos.length;
}
function bindAdminPhotoControls() {
  const input = document.getElementById("go-photo-input");
  const replace = document.getElementById("go-photo-replace");
  const upload = document.getElementById("go-photo-upload");
  if (input) input.onchange = () => addPendingPhotos(input.files, input);
  if (replace) replace.onchange = () => replaceSavedPhoto(replace.files?.[0], replace);
  if (upload) upload.onclick = () => uploadPendingPhotos();
  paintAdminPhotos();
}
function addPendingPhotos(fileList, input) {
  const files = Array.from(fileList || []).filter((file) => {
    const type = String(file.type || "");
    return !type || type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || "");
  });
  const room = GO_PHOTO_MAX - adminPhotoUrls.length - pendingPhotos.length;
  if (room <= 0) {
    setPhotoMessage(`写真は最大${GO_PHOTO_MAX}枚です`);
    if (input) input.value = "";
    return;
  }
  files.slice(0, room).forEach((file) => {
    pendingPhotos.push({ file, previewUrl: URL.createObjectURL(file) });
  });
  if (files.length > room) setPhotoMessage(`写真は最大${GO_PHOTO_MAX}枚までです。超えた分は追加していません。`);
  else setPhotoMessage("");
  if (input) input.value = "";
  paintAdminPhotos();
}
async function uploadPendingPhotos() {
  if (photoBusy || !pendingPhotos.length) return;
  if (typeof window.isAdmin === "function" && !window.isAdmin()) {
    setPhotoMessage("管理者のみ写真を登録できます");
    return;
  }
  photoBusy = true;
  paintAdminPhotos();
  const uploaded = [];
  try {
    const nextUrls = adminPhotoUrls.slice();
    const nextPaths = adminPhotoPaths.slice();
    while (nextPaths.length < nextUrls.length) nextPaths.push("");
    for (let index = 0; index < pendingPhotos.length; index++) {
      const item = pendingPhotos[index];
      setPhotoProgress(`圧縮中 ${index + 1} / ${pendingPhotos.length}`, index / pendingPhotos.length);
      const blob = await compressGoPhoto(item.file);
      const path = `go/${activeCampaignId}/images/${Date.now()}_${randomPhotoId()}.jpg`;
      setPhotoProgress(`アップロード中 ${index + 1} / ${pendingPhotos.length}`, (index + 0.15) / pendingPhotos.length);
      const url = await uploadGoPhoto(path, blob, (ratio) => {
        setPhotoProgress(`アップロード中 ${index + 1} / ${pendingPhotos.length}`, (index + ratio) / pendingPhotos.length);
      });
      uploaded.push(path);
      nextUrls.push(url);
      nextPaths.push(path);
    }
    setPhotoProgress("保存中…", 1);
    await saveCampaignPhotos(nextUrls, nextPaths);
    clearPendingPhotos();
    setPhotoMessage("写真を登録しました");
    window.showToast?.("共同購入の写真を登録しました", "success");
    applyBanner();
  } catch (error) {
    logPhotoFailure("go photo upload", error);
    for (const path of uploaded) {
      try { await deleteGoPhotoFile(path); } catch (_) {}
    }
    setPhotoMessage(photoFailureMessage("写真を登録できませんでした。管理者権限と通信を確認してください。", error));
    window.showToast?.("写真を登録できませんでした", "error");
  } finally {
    photoBusy = false;
    setPhotoProgress("", 0);
    paintAdminPhotos();
  }
}
async function deleteSavedPhoto(index) {
  if (photoBusy || index < 0 || index >= adminPhotoUrls.length) return;
  if (!window.confirm("この写真を削除しますか？")) return;
  photoBusy = true;
  paintAdminPhotos();
  const path = adminPhotoPaths[index] || "";
  const nextUrls = adminPhotoUrls.filter((_, i) => i !== index);
  const nextPaths = adminPhotoPaths.filter((_, i) => i !== index);
  try {
    setPhotoProgress("削除中…", 0.4);
    await saveCampaignPhotos(nextUrls, nextPaths);
    try { await deleteGoPhotoFile(path); }
    catch (error) {
      logPhotoFailure("go photo storage delete", error);
      setPhotoMessage(photoFailureMessage("一覧からは外しましたが、保存ファイルの削除に失敗しました", error));
    }
    setPhotoMessage("写真を削除しました");
    applyBanner();
  } catch (error) {
    logPhotoFailure("go photo delete", error);
    setPhotoMessage(photoFailureMessage("写真を削除できませんでした", error));
  } finally {
    photoBusy = false;
    setPhotoProgress("", 0);
    paintAdminPhotos();
  }
}
async function replaceSavedPhoto(file, input) {
  const index = photoReplaceIndex;
  photoReplaceIndex = -1;
  if (input) input.value = "";
  if (!file || photoBusy || index < 0 || index >= adminPhotoUrls.length) return;
  photoBusy = true;
  paintAdminPhotos();
  let newPath = "";
  try {
    setPhotoProgress("差し替え中…", 0.2);
    const blob = await compressGoPhoto(file);
    newPath = `go/${activeCampaignId}/images/${Date.now()}_${randomPhotoId()}.jpg`;
    const url = await uploadGoPhoto(newPath, blob, (ratio) => setPhotoProgress("差し替え中…", 0.2 + ratio * 0.6));
    const oldPath = adminPhotoPaths[index] || "";
    const nextUrls = adminPhotoUrls.slice();
    const nextPaths = adminPhotoPaths.slice();
    while (nextPaths.length < nextUrls.length) nextPaths.push("");
    nextUrls[index] = url;
    nextPaths[index] = newPath;
    await saveCampaignPhotos(nextUrls, nextPaths);
    try { await deleteGoPhotoFile(oldPath); } catch (error) { logPhotoFailure("go photo replace delete", error); }
    setPhotoMessage("写真を差し替えました");
    applyBanner();
  } catch (error) {
    logPhotoFailure("go photo replace", error);
    if (newPath) { try { await deleteGoPhotoFile(newPath); } catch (_) {} }
    setPhotoMessage(photoFailureMessage("写真を差し替えできませんでした", error));
  } finally {
    photoBusy = false;
    setPhotoProgress("", 0);
    paintAdminPhotos();
  }
}
async function movePhotoToMain(index) {
  if (photoBusy || index <= 0 || index >= adminPhotoUrls.length) return;
  photoBusy = true;
  const nextUrls = adminPhotoUrls.slice();
  const nextPaths = adminPhotoPaths.slice();
  while (nextPaths.length < nextUrls.length) nextPaths.push("");
  const [url] = nextUrls.splice(index, 1);
  const [path] = nextPaths.splice(index, 1);
  nextUrls.unshift(url);
  nextPaths.unshift(path || "");
  try {
    await saveCampaignPhotos(nextUrls, nextPaths);
    setPhotoMessage("メイン画像を変更しました");
    applyBanner();
  } catch (error) {
    logPhotoFailure("go photo main", error);
    setPhotoMessage(photoFailureMessage("メイン画像を変更できませんでした", error));
  } finally {
    photoBusy = false;
    paintAdminPhotos();
  }
}

function renderShop() {
  checkoutIds = null;
  checkoutOverride = null;
  reconcileCartStorage();
  setSheetMode("shop");
  title("公式 共同購入");
  if (!campaign || campaignDeleted()) {
    body().innerHTML = `<p class="go-bank-status" role="status">${campaign && campaignDeleted() ? "この募集は削除されました" : "募集情報を読み込めませんでした"}。購入履歴から過去の注文を確認できます。</p>`;
    return;
  }
  const members = offeredMembers();
  const accepting = campaignAccepting();
  const scrollTop = body()?.scrollTop || 0;
  body().innerHTML = `
    ${galleryHtml(campaignPhotos())}
    <p class="go-bank-payment-method">${esc(shopPaymentMethodLine())}</p>
    <p class="go-bank-muted" style="margin-top:8px">${esc(campaign?.title || "公式共同購入")} / 支払期限 ${esc(campaign?.paymentDeadlineHours || 24)}時間</p>
    ${roundInventoryLoading
      ? `<p class="go-shop-stock-check" role="status">在庫状況を確認しています。募集内容は先にご覧いただけます。</p>`
      : roundInventoryError
        ? `<p class="go-shop-stock-error" role="status">在庫状況を確認できませんでした。<button type="button" class="go-bank-textbtn" data-go-round-retry>再試行</button></p>`
        : ""}
    <div class="go-shop-list">
      ${members.map((m) => {
        const inCart = cartLines().find((line) => line.memberId === String(m.id))?.qty || 0;
        const kind = productKind(m);
        const available = accepting && !roundInventoryLoading && memberAvailable(m.id);
        const waiting = hasRoundInventory() && !roundInventoryError && !available;
        const bundleRequirement = bundleRequirementForMember(m);
        return `<article class="go-shop-card">
          <div class="go-shop-card-main">
            <strong>${esc(m.name)}</strong>
            ${kind ? `<span class="go-bank-muted">${esc(kind)}</span>` : ""}
            <span>${yen(m.unitPrice)}</span>
            ${shippingSeparateHtml()}
            ${bundleRequirement ? `<span class="go-round-bundle-badge">抱き合わせ必須</span><p class="go-round-bundle-copy">${esc(bundleRequirementText(bundleRequirement))}</p>` : ""}
            ${inCart ? `<span class="go-bank-muted">カート内 ${esc(inCart)}</span>` : ""}
            ${waiting ? `<span class="go-round-waiting">次の枠待ち</span>` : ""}
          </div>
          <div class="go-qty-stepper" role="group" aria-label="${esc(lineName(m))}の追加数量">
            <button type="button" data-draft-dec="${esc(m.id)}" aria-label="追加数量を減らす" disabled>−</button>
            <span data-draft-qty="${esc(m.id)}">${esc(draftOf(m.id))}</span>
            <button type="button" data-draft-inc="${esc(m.id)}" aria-label="追加数量を増やす" disabled>＋</button>
          </div>
          <div class="go-shop-actions">
            <button type="button" class="go-bank-submit go-shop-buy" data-buy-now="${esc(m.id)}" ${available ? "" : "disabled"}>購入する</button>
            <button type="button" class="go-bank-submit go-shop-add" data-add-cart="${esc(m.id)}" ${available ? "" : "disabled"}>カートに追加</button>
          </div>
        </article>`;
      }).join("") || `<p class="go-bank-muted">いま申し込める商品はありません。</p>`}
    </div>
    <div class="go-cart-dock">
      ${summaryHtml()}
      <button type="button" class="go-bank-submit" id="go-open-cart">カートを見る（${esc(cartCount())}）</button>
      <button type="button" class="go-bank-textbtn go-orders-link" id="go-orders-btn">注文情報を見る</button>
    </div>
    ${policyCard()}
  `;
  body().querySelectorAll("[data-draft-dec]").forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute("data-draft-dec");
      draftQty[id] = Math.max(1, draftOf(id) - 1);
      const label = body().querySelector(`[data-draft-qty="${CSS.escape(id)}"]`);
      if (label) label.textContent = String(draftOf(id));
    };
  });
  body().querySelectorAll("[data-draft-inc]").forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute("data-draft-inc");
      draftQty[id] = Math.min(QTY_MAX, draftOf(id) + 1);
      const label = body().querySelector(`[data-draft-qty="${CSS.escape(id)}"]`);
      if (label) label.textContent = String(draftOf(id));
    };
  });
  body().querySelectorAll("[data-buy-now]").forEach((button) => {
    button.onclick = () => buyNowFromButton(button);
  });
  body().querySelector("[data-go-round-retry]")?.addEventListener("click", () => {
    loadGoRoundStatus(activeCampaignId);
  });
  document.getElementById("go-open-cart").onclick = () => renderCart();
  document.getElementById("go-orders-btn").onclick = openOrderStatus;
  bindGallery(body());
  if (body()) body().scrollTop = scrollTop;
}

function renderCart() {
  checkoutIds = null;
  checkoutOverride = null;
  reconcileCartStorage();
  setSheetMode("cart");
  title("カート");
  const lines = cartLines();
  const accepting = campaignAccepting();
  const bundleIssues = bundleRequirements(lines);
  body().innerHTML = `
    <p class="go-bank-muted">数量の変更と削除ができます。内容を確認してから購入手続きへ進みます。</p>
    <div class="go-cart-list">${cartLinesHtml(true)}</div>
    ${bundleRequirementsHtml(bundleIssues, true)}
    ${summaryHtml()}
    <button type="button" class="go-bank-submit" id="go-checkout" ${accepting && lines.length && !bundleIssues.length && lines.every((line) => memberAvailable(line.memberId)) ? "" : "disabled"}>まとめ買い内容を確認して購入へ</button>
    <button type="button" class="go-bank-submit" id="go-cart-back" style="background:#111827">商品を追加する</button>
  `;
  body().querySelectorAll("[data-cart-dec]").forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute("data-cart-dec");
      const current = cartLines().find((line) => line.memberId === String(id))?.qty || 0;
      setCartQty(id, current - 1);
      renderCart();
    };
  });
  body().querySelectorAll("[data-cart-inc]").forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute("data-cart-inc");
      const current = cartLines().find((line) => line.memberId === String(id))?.qty || 0;
      if (current >= QTY_MAX) return;
      setCartQty(id, current + 1);
      renderCart();
    };
  });
  body().querySelectorAll("[data-cart-remove]").forEach((button) => {
    button.onclick = () => {
      setCartQty(button.getAttribute("data-cart-remove"), 0);
      renderCart();
    };
  });
  document.getElementById("go-checkout").onclick = () => {
    if (!cartLines().length) return;
    const issues = bundleRequirements(cartLines());
    if (issues.length) {
      window.showToast?.("抱き合わせメンバーをカートに追加してください", "error");
      return;
    }
    openCheckout();
  };
  document.getElementById("go-cart-back").onclick = () => renderShop();
}

let checkoutLoadAttempt = 0;
function cachedCheckoutShipping() {
  const data = window.userData || {};
  const local = readCheckoutContactCache();
  const profile = data.profile || {};
  const shipping = data.shipping || {};
  const addressBook = window.getSelectedAddressShipping?.() || null;
  const addressKeys = new Set(["name", "kana", "zip", "address1", "address2", "phone"]);
  const cached = {};
  ["name", "kana", "zip", "address1", "address2", "phone", "transferName", "contact", "xHandle"].forEach((key) => {
    const fromBook = addressBook && addressKeys.has(key) && Object.prototype.hasOwnProperty.call(addressBook, key);
    const value = fromBook
      ? addressBook[key]
      : Object.prototype.hasOwnProperty.call(local, key)
        ? local[key]
        : shipping[key] || profile[key] || "";
    cached[key] = String(value ?? "");
  });
  cached.xHandle = normalizeGoXHandle(cached.xHandle) || "";
  cached.email = String(local.email || local.buyerEmail || profile.email || profile.buyerEmail || data.email || authEmail()).trim();
  return cached;
}

function refreshCheckoutShipping() {
  const attempt = ++checkoutLoadAttempt;
  const status = document.getElementById("go-shipping-status");
  if (!uid()) {
    if (status) {
      status.textContent = Object.keys(readCheckoutContactCache()).length
        ? "この端末に保存した連絡先を表示しています。"
        : "ログインするとアカウントに保存した配送先を読み込めます。";
    }
    return;
  }
  if (status) {
    status.setAttribute("role", "status");
    status.className = "go-bank-muted";
    status.textContent = "配送先情報を確認中…";
  }
  Promise.all([
    loadShipping().then((data) => ({ data })).catch((error) => ({ error })),
    loadCheckoutContact().then((data) => ({ data })).catch((error) => ({ error }))
  ]).then(([shippingResult, contactResult]) => {
    if (attempt !== checkoutLoadAttempt || sheetMode !== "checkout") return;
    const shipping = shippingResult.data || {};
    const contact = contactResult.data || {};
    const local = readCheckoutContactCache();
    if (shippingResult.error) console.warn("GO checkout shipping refresh failed", shippingResult.error?.code || shippingResult.error);
    if (contactResult.error) console.warn("GO checkout contact refresh failed", contactResult.error?.code || contactResult.error);
    const selectedAddress = window.getSelectedAddressShipping?.(shipping) || {};
    const userData = window.userData || {};
    const saved = {
      ...(userData.profile || {}),
      ...(userData.shipping || {}),
      ...shipping,
      ...contact
    };
    const fields = {
      name: "go-name",
      kana: "go-kana",
      zip: "go-zip",
      address1: "go-address1",
      address2: "go-address2",
      phone: "go-phone",
      transferName: "go-transfer",
      contact: "go-contact",
      xHandle: "go-x-handle",
      email: "go-receipt-email"
    };
    const shippingKeys = new Set(["name", "kana", "zip", "address1", "address2", "phone"]);
    Object.entries(fields).forEach(([key, id]) => {
      const input = document.getElementById(id);
      if (!input || input === document.activeElement || input.value !== input.dataset.checkoutSeed) return;
      const value = Object.prototype.hasOwnProperty.call(selectedAddress, key)
        ? selectedAddress[key]
        : shippingKeys.has(key) && Object.prototype.hasOwnProperty.call(shipping, key)
          ? shipping[key]
          : Object.prototype.hasOwnProperty.call(local, key)
            ? local[key]
            : saved[key] || (key === "email" ? local.buyerEmail || authEmail() : "");
      input.value = key === "xHandle" ? (normalizeGoXHandle(value) || "") : String(value);
      input.dataset.checkoutSeed = input.value;
    });
    if (status) {
      status.setAttribute("role", "status");
      status.className = shippingResult.error && contactResult.error ? "go-bank-error" : "go-bank-muted";
      status.textContent = shippingResult.error && contactResult.error
        ? "保存済みの連絡先を確認できませんでした。入力内容はそのまま使えます。"
        : shippingResult.error || contactResult.error
          ? "一部の保存済み連絡先を確認できませんでした。入力内容はそのまま使えます。"
          : "配送先情報を確認しました。";
    }
    syncGoLiquidConfirm();
  }).catch((error) => {
    if (attempt !== checkoutLoadAttempt || sheetMode !== "checkout") return;
    console.warn("GO checkout shipping refresh failed", {
      code: error?.code || "unknown",
      error
    });
    if (status) {
      status.setAttribute("role", "alert");
      status.className = "go-bank-error";
      const message = error?.message?.includes("タイムアウト")
        ? "配送先の確認がタイムアウトしました。入力内容はそのまま使えます。"
        : error?.code === "permission-denied"
          ? "配送先情報を読み込む権限がありません。入力内容はそのまま使えます。"
          : "配送先を最新化できませんでした。入力内容はそのまま使えます。";
      status.innerHTML = `${esc(message)} <button type="button" class="go-bank-textbtn" id="go-shipping-retry" style="width:auto;height:auto;padding:4px 10px;font-size:12px">再試行</button>`;
      document.getElementById("go-shipping-retry").onclick = refreshCheckoutShipping;
    }
  });
}

function openCheckout() {
  if (!campaignAccepting()) {
    window.showToast?.(campaignStatusNotice(), "info");
    renderCart();
    return;
  }
  if (!checkoutLines().length) {
    renderCart();
    return;
  }
  const bundleIssues = bundleRequirements(checkoutLines());
  if (bundleIssues.length) {
    window.showToast?.("抱き合わせメンバーをカートに追加してください", "error");
    renderCart();
    return;
  }
  checkoutPaymentMethod = "";
  bundleOptions = [];
  selectedBundleParentId = "";
  bundleOptionsError = "";
  bundleOptionsLoading = true;
  setSheetMode("checkout");
  title("購入内容の確認");
  renderForm(cachedCheckoutShipping());
  refreshCheckoutShipping();
  paintBundleOptions();
  loadGoBundleOptions();
}

window.addEventListener("mybias:addresses-changed", () => {
  if (submitting || sheetMode !== "checkout") return;
  if (!document.getElementById("go-bank-modal")?.classList.contains("is-open")) return;
  renderForm(cachedCheckoutShipping());
});

function renderForm(shipping) {
  setSheetMode("checkout");
  title("購入内容の確認");
  const terms = campaign?.termsNote || "アルバム・シリアルの取り扱いは募集要項に従います。転送・転売目的の応募はお断りする場合があります。";
  body().innerHTML = `
    <div class="go-bank-note">支払い方法を選択してください。注文後も「注文情報」から支払い案内を確認できます。</div>
    <p id="go-checkout-recruitment-state" class="go-bank-status" role="status">募集状態：<strong>${esc(campaignStatus())}</strong></p>
    ${policyCard()}
    <p class="go-bank-muted" style="margin-top:8px">${esc(campaign?.title || "公式共同購入")} / 支払期限 ${esc(campaign?.paymentDeadlineHours || 24)}時間</p>
    <div id="go-bundle-options">${bundleOptionsHtml()}</div>
    <section class="go-checkout-cart" aria-label="カートの内容">
      <div class="go-cart-list">${cartLinesHtml(false)}</div>
      ${bundleRequirementsHtml(bundleRequirements(checkoutLines()), true)}
      ${summaryHtml()}
      <button type="button" class="go-bank-textbtn go-orders-link" id="go-edit-cart">カートを編集する</button>
    </section>
    <label class="go-bank-label" for="go-payment-method">支払い方法</label>
    <select id="go-payment-method" class="go-bank-payment-method" disabled><option value="">決済設定を読み込んでいます…</option></select>
    <section id="go-paypay-checkout" class="go-paypay-checkout" hidden>
      <strong>PayPayでお支払い</strong>
      <div class="go-paypay-checkout-total"><span>お支払い合計</span><strong>${yen(totals().total)}</strong>
        <button type="button" class="go-bank-copy" id="go-paypay-copy-total">金額をコピー</button>
      </div>
      <div id="go-paypay-checkout-config"></div>
      <p class="go-paypay-checkout-hint">送金リンク（https://pay.paypay.ne.jp/...）の入力が必須です。PayPay表示名・取引メモは任意です。</p>
      <label class="go-bank-label" for="go-checkout-paypay-link">送金リンク（必須）</label>
      <input id="go-checkout-paypay-link" type="url" maxlength="1000" placeholder="https://pay.paypay.ne.jp/..." required>
      <p id="go-err-paypay-link" class="go-bank-error"></p>
      <label class="go-bank-label" for="go-checkout-paypay-sender">PayPay表示名 / 取引メモ（任意）</label>
      <input id="go-checkout-paypay-sender" maxlength="80" placeholder="PayPayで表示される名前など">
      <p id="go-err-paypay-sender" class="go-bank-error"></p>
    </section>
    <p id="go-payment-method-note" class="go-bank-muted"></p>
    <p id="go-shipping-status" class="go-bank-muted" role="status">配送先情報を確認中…</p>
    <p id="go-err-items" class="go-bank-error"></p>
    <label class="go-bank-label">氏名</label>
    <input id="go-name" maxlength="100" value="${esc(shipping.name || "")}" autocomplete="name">
    <p id="go-err-name" class="go-bank-error"></p>
    <label class="go-bank-label">フリガナ</label>
    <input id="go-kana" maxlength="100" value="${esc(shipping.kana || "")}" placeholder="ヤマダ ハナコ" autocomplete="off">
    <p id="go-err-kana" class="go-bank-error"></p>
    <label class="go-bank-label">郵便番号</label>
    <input id="go-zip" maxlength="8" value="${esc(shipping.zip || "")}" inputmode="numeric" placeholder="123-4567" autocomplete="postal-code">
    <p id="go-err-zip" class="go-bank-error"></p>
    <label class="go-bank-label">住所</label>
    <input id="go-address1" maxlength="200" value="${esc(shipping.address1 || "")}" autocomplete="address-line1">
    <p id="go-err-address" class="go-bank-error"></p>
    <label class="go-bank-label">建物名・部屋番号（任意）</label>
    <input id="go-address2" maxlength="200" value="${esc(shipping.address2 || "")}" autocomplete="address-line2">
    <label class="go-bank-label">電話番号</label>
    <input id="go-phone" maxlength="20" value="${esc(shipping.phone || "")}" inputmode="tel" autocomplete="tel">
    <p id="go-err-phone" class="go-bank-error"></p>
    <label class="go-bank-check"><input id="go-sync" type="checkbox" checked>アカウント設定の配送先にも保存（更新）する</label>
    <label class="go-bank-label" id="go-transfer-label" for="go-transfer"></label>
    <input id="go-transfer" maxlength="40" value="${esc(shipping.transferName || "")}" placeholder="">
    <p class="go-bank-muted" id="go-transfer-note"></p>
    <p id="go-err-transfer" class="go-bank-error"></p>
    <label class="go-bank-label">連絡先（X ID またはメール）</label>
    <input id="go-contact" maxlength="80" value="${esc(shipping.contact || "")}" placeholder="@example または mail@example.com" autocomplete="email">
    <p id="go-err-contact" class="go-bank-error"></p>
    <label class="go-bank-label" for="go-x-handle">X（旧Twitter）ID（連絡用・任意）</label>
    <input id="go-x-handle" maxlength="16" value="${esc(shipping.xHandle || "")}" placeholder="@mybias_user" autocapitalize="off" spellcheck="false" autocomplete="off">
    <p id="go-err-x-handle" class="go-bank-error"></p>
    <label class="go-bank-label">購入明細の受け取り用メールアドレス</label>
    <input id="go-receipt-email" type="email" maxlength="254" value="${esc(shipping.email || authEmail())}" placeholder="mail@example.com" autocomplete="email" required>
    <p class="go-bank-muted">入金確認後、購入明細をこのアドレスへ送信します。</p>
    <p id="go-err-receipt-email" class="go-bank-error"></p>
    <label class="go-bank-check"><input id="go-agree-payment" type="checkbox">選択した支払い方法で支払うことに同意します</label>
    <label class="go-bank-check"><input id="go-agree-cancel" type="checkbox">支払期限を過ぎると自動キャンセルになることに同意します</label>
    <label class="go-bank-check" id="go-fee-agreement"><input id="go-agree-fee" type="checkbox">振込手数料は応募者負担であることに同意します</label>
    <label class="go-bank-check"><input id="go-agree-terms" type="checkbox">${esc(terms)}</label>
    <label class="go-bank-check"><input id="go-agree-cancel-policy" type="checkbox">※お申し込み・ご入金後の購入者都合によるキャンセル・返金は不可です。商品確保ができなかった場合のみ全額返金いたします。</label>
    <p id="go-err-agree" class="go-bank-error"></p>
    <button id="go-submit" type="button" class="go-bank-submit">この内容で応募する</button>
    <div id="go-liquid-confirm" class="liquid-confirm-slot"></div>
    <button type="button" class="go-bank-textbtn go-orders-link" id="go-orders-btn">注文情報を見る</button>
  `;
  [
    ["name", "go-name"], ["kana", "go-kana"], ["zip", "go-zip"],
    ["address1", "go-address1"], ["address2", "go-address2"], ["phone", "go-phone"],
    ["transferName", "go-transfer"], ["contact", "go-contact"], ["xHandle", "go-x-handle"], ["email", "go-receipt-email"]
  ].forEach(([, id]) => {
    const input = document.getElementById(id);
    if (input) input.dataset.checkoutSeed = input.value;
  });
  const refreshConfirm = () => {
    syncGoLiquidConfirm();
  };
  body().querySelectorAll("input").forEach((input) => {
    input.addEventListener("input", refreshConfirm);
    input.addEventListener("change", refreshConfirm);
  });
  document.getElementById("go-payment-method").onchange = (event) => {
    checkoutPaymentMethod = event.target.value;
    updateCheckoutPaymentUI();
    bundleOptionsLoading = true;
    bundleOptions = [];
    bundleOptionsError = "";
    selectedBundleParentId = "";
    paintBundleOptions();
    paintTotal();
    syncGoLiquidConfirm();
    loadGoBundleOptions();
  };
  document.getElementById("go-paypay-copy-total").onclick = async () => {
    try {
      await navigator.clipboard.writeText(yen(totals().total));
      document.getElementById("go-paypay-copy-total").textContent = "コピーしました";
    } catch (_) {
      document.getElementById("go-paypay-copy-total").textContent = "コピーできませんでした";
    }
  };
  refreshCheckoutPaymentOptions();
  updateCheckoutPaymentUI();
  document.getElementById("go-submit").onclick = submitOrder;
  document.getElementById("go-edit-cart").onclick = () => renderCart();
  document.getElementById("go-orders-btn").onclick = openOrderStatus;
  mountGoLiquidConfirm();
}

function updateCheckoutPaymentUI() {
  const isPayPay = checkoutPaymentMethod === "paypay";
  const paypayCheckout = document.getElementById("go-paypay-checkout");
  const paypayConfig = document.getElementById("go-paypay-checkout-config");
  const label = document.getElementById("go-transfer-label");
  const input = document.getElementById("go-transfer");
  const note = document.getElementById("go-transfer-note");
  const transferError = document.getElementById("go-err-transfer");
  const methodNote = document.getElementById("go-payment-method-note");
  const feeAgreement = document.getElementById("go-fee-agreement");
  if (paypayCheckout) paypayCheckout.hidden = !isPayPay;
  if (paypayConfig) {
    paypayConfig.innerHTML = `
      ${paymentSettings.paypayDisplayName ? `<p>送金先表示名：<strong>${esc(paymentSettings.paypayDisplayName)}</strong></p>` : ""}
      ${isHttpsUrl(paymentSettings.paypayQrUrl) ? `<img class="go-paypay-checkout-qr" src="${esc(paymentSettings.paypayQrUrl)}" alt="PayPayマイコードQR" loading="lazy">` : ""}
      ${isPayPayUrl(paymentSettings.paypayReceiveUrl) ? `<a class="go-paypay-checkout-link" href="${esc(paymentSettings.paypayReceiveUrl)}" target="_blank" rel="noopener noreferrer">PayPayで送金する</a>` : ""}`;
  }
  if (label) label.textContent = isPayPay ? "PayPay表示名（任意）" : "振込名義（カタカナ）";
  if (input) input.placeholder = isPayPay ? "PayPayで使用する表示名" : "ヤマダハナコ";
  if (label) label.hidden = isPayPay;
  if (input) input.hidden = isPayPay;
  if (note) note.hidden = isPayPay;
  if (transferError) transferError.hidden = isPayPay;
  if (note) note.textContent = isPayPay
    ? "PayPayで送金した後、注文情報から送金内容を報告できます。"
    : "配送先の氏名と違っても大丈夫です。振込時は「注文番号＋この名義」にしてください。";
  if (methodNote) methodNote.textContent = paymentSettingsError
    ? "決済設定を取得できないため、注文を受け付けられません。再読み込みしてください。"
    : !paymentSettingsLoaded
      ? "決済設定を読み込んでいます…"
      : !availableCheckoutPaymentMethods().length
        ? "現在利用できる決済方法はありません。運営へお問い合わせください。"
        : isPayPay
          ? String(paymentSettings.paypayNote || DEFAULT_PAYMENT_SETTINGS.paypayNote)
            .replace(/送金リンクを下のフォームから報告してください/g, "")
            .replace(/下の「PayPayで支払い完了を報告する」フォームから[^。]*。?/g, "")
            .trim()
          : paymentSettings.bankNote || DEFAULT_PAYMENT_SETTINGS.bankNote;
  if (feeAgreement) feeAgreement.hidden = isPayPay;
  syncGoLiquidConfirm();
}

function availableCheckoutPaymentMethods() {
  if (!paymentSettingsLoaded || paymentSettingsError) return [];
  return [
    ...(paymentSettings.bankTransferEnabled !== false ? [["bank_transfer", "銀行振込"]] : []),
    ...(paymentSettings.paypayEnabled === true ? [["paypay", "PayPay"]] : [])
  ];
}

function refreshCheckoutPaymentOptions() {
  const select = document.getElementById("go-payment-method");
  if (!select) return;
  const methods = availableCheckoutPaymentMethods();
  if (!methods.some(([value]) => value === checkoutPaymentMethod)) {
    checkoutPaymentMethod = methods[0]?.[0] || "";
  }
  if (!paymentSettingsLoaded) {
    select.innerHTML = `<option value="">決済設定を読み込んでいます…</option>`;
    select.disabled = true;
  } else if (paymentSettingsError) {
    select.innerHTML = `<option value="">決済設定を取得できません</option>`;
    select.disabled = true;
  } else if (!methods.length) {
    select.innerHTML = `<option value="">現在利用できる決済方法はありません</option>`;
    select.disabled = true;
  } else {
    select.innerHTML = methods.map(([value, label]) =>
      `<option value="${value}" ${checkoutPaymentMethod === value ? "selected" : ""}>${label}</option>`
    ).join("");
    select.disabled = false;
  }
  const methodNote = document.getElementById("go-payment-method-note");
  if (methodNote && (!methods.length || paymentSettingsError)) {
    methodNote.textContent = paymentSettingsError
      ? "決済設定を取得できないため、注文を受け付けられません。再読み込みしてください。"
      : "現在利用できる決済方法がありません。運営へお問い合わせください。";
  }
  updateCheckoutPaymentUI();
}

function goFormReady() {
  try {
    if (!campaignAccepting()) return false;
    if (bundleOptionsLoading) return false;
    if (!availableCheckoutPaymentMethods().some(([method]) => method === checkoutPaymentMethod)) return false;
    const name = document.getElementById("go-name")?.value.trim();
    const kana = document.getElementById("go-kana")?.value.trim();
    const zip = document.getElementById("go-zip")?.value.trim();
    const address1 = document.getElementById("go-address1")?.value.trim();
    const phone = document.getElementById("go-phone")?.value.trim();
    const transfer = document.getElementById("go-transfer")?.value.trim();
    const contact = document.getElementById("go-contact")?.value.trim();
    const xHandle = normalizeGoXHandle(document.getElementById("go-x-handle")?.value);
    const receiptEmail = document.getElementById("go-receipt-email")?.value.trim();
    const items = totals().items;
    const itemsOk = items.length > 0 && items.every((item) => memberAvailable(item.memberId));
    const isPayPay = checkoutPaymentMethod === "paypay";
    const transferOk = isPayPay ? transfer.length <= 40 : katakana(transfer);
    const paypaySenderName = document.getElementById("go-checkout-paypay-sender")?.value.trim() || "";
    const paypayInfoOk = !isPayPay || paypaySenderName.length <= 80;
    const agreements = ["go-agree-payment", "go-agree-cancel", "go-agree-terms", "go-agree-cancel-policy"];
    if (!isPayPay) agreements.push("go-agree-fee");
    const agreed = agreements.every((id) => document.getElementById(id)?.checked);
    return !!(name && katakana(kana) && zipOk(zip) && address1 && phone && transferOk && paypayInfoOk && contact && xHandle !== null && validEmail(receiptEmail) && itemsOk && agreed);
  } catch (_) {
    return false;
  }
}

function syncGoLiquidConfirm() {
  const disabled = !goFormReady();
  const submit = document.getElementById("go-submit");
  if (submit && !submitting) submit.disabled = disabled;
  window.setLiquidConfirmDisabled?.(disabled);
}

function mountGoLiquidConfirm() {
  const host = document.getElementById("go-liquid-confirm");
  if (!host || typeof window.mountLiquidConfirm !== "function") return;
  window.mountLiquidConfirm(host, {
    targetButtonId: "go-submit",
    label: "スライドして応募する",
    pendingLabel: "送信中…",
    successLabel: "応募完了",
    fillClassName: "bg-[#de587c] text-white",
    disabled: !goFormReady()
  });
  syncGoLiquidConfirm();
}

function validate() {
  const name = document.getElementById("go-name").value.trim();
  const kana = document.getElementById("go-kana").value.trim();
  const zip = document.getElementById("go-zip").value.trim();
  const address1 = document.getElementById("go-address1").value.trim();
  const phone = document.getElementById("go-phone").value.trim();
  const transfer = document.getElementById("go-transfer").value.trim();
  const contact = document.getElementById("go-contact").value.trim();
  const xHandle = normalizeGoXHandle(document.getElementById("go-x-handle").value);
  const buyerEmail = document.getElementById("go-receipt-email").value.trim();
  const paypayLink = document.getElementById("go-checkout-paypay-link").value.trim();
  const paypaySenderName = document.getElementById("go-checkout-paypay-sender").value.trim();
  let ok = true;
  const fail = (id, message) => { setError(id, message); if (message) ok = false; };
  fail("go-err-name", name ? "" : "氏名を入力してください");
  fail("go-err-kana", katakana(kana) ? "" : "フリガナはカタカナで入力してください");
  fail("go-err-zip", zipOk(zip) ? "" : "郵便番号は7桁で入力してください（例: 123-4567）");
  fail("go-err-address", address1 ? "" : "住所を入力してください");
  fail("go-err-phone", phone ? "" : "電話番号を入力してください");
  const isPayPay = checkoutPaymentMethod === "paypay";
  fail("go-err-transfer", isPayPay
    ? (transfer.length <= 40 ? "" : "PayPay表示名は40文字以内で入力してください")
    : (katakana(transfer) ? "" : "振込名義はカタカナで入力してください"));
  fail("go-err-paypay-link", !isPayPay || isPayPayUrl(paypayLink)
    ? "" : "有効なPayPayの送金リンク（URL）を入力してください");
  fail("go-err-paypay-sender", !isPayPay || paypaySenderName.length <= 80
    ? "" : "PayPay表示名 / 取引メモは80文字以内で入力してください");
  fail("go-err-contact", contact ? "" : "X ID またはメールアドレスを入力してください");
  fail("go-err-x-handle", xHandle !== null ? "" : "X IDは英数字とアンダースコアで15文字以内で入力してください");
  fail("go-err-receipt-email", validEmail(buyerEmail) ? "" : "購入明細を受け取るメールアドレスを正しく入力してください");
  const selected = totals().items;
  const hasWaitingMember = selected.some((item) => !memberAvailable(item.memberId));
  fail("go-err-items", !selected.length
    ? "カートに商品を入れてください"
    : hasWaitingMember
      ? "次の枠待ちの商品が含まれています。カートから外してください"
      : "");
  const agreements = ["go-agree-payment", "go-agree-cancel", "go-agree-terms", "go-agree-cancel-policy"];
  if (!isPayPay) agreements.push("go-agree-fee");
  const agreed = agreements.every((id) => document.getElementById(id).checked);
  fail("go-err-agree", agreed ? "" : "注意事項への同意が必要です");
  return ok ? { name, kana, zip, address1, address2: document.getElementById("go-address2").value.trim(), phone, transfer, contact, xHandle, buyerEmail, paymentMethod: checkoutPaymentMethod, paypayLink, paypaySenderName, sync: document.getElementById("go-sync").checked } : null;
}

async function submitOrder() {
  if (submitting) return;
  if (!campaignAccepting()) {
    setError("go-err-items", campaignStatusNotice());
    window.resetLiquidConfirm?.();
    syncGoLiquidConfirm();
    return;
  }
  const bundleIssues = bundleRequirements(selectedItems());
  if (bundleIssues.length) {
    setError("go-err-items", bundleIssues.map((issue) => bundleRequirementText(issue)).join(" / "));
    window.resetLiquidConfirm?.();
    syncGoLiquidConfirm();
    return;
  }
  const form = validate();
  if (!form) {
    window.resetLiquidConfirm?.();
    syncGoLiquidConfirm();
    return;
  }
  await saveCheckoutContact(form);
  if (!uid()) {
    window.resetLiquidConfirm?.();
    window.openAuthChoiceModal?.() || window.login?.();
    return;
  }
  const orderOwnerUid = uid();
  const button = document.getElementById("go-submit");
  submitting = true;
  button.disabled = true;
  button.textContent = "送信中…";
  try {
    const t = totals();
    const createOrder = httpsCallable(getFunctions(getApp(), "asia-northeast1"), "createOfficialGoOrder");
    const response = await createOrder({
      campaignId: activeCampaignId,
      items: t.items,
      bundleParentOrderId: t.bundle?.parentOrderId || null,
      paymentMethod: form.paymentMethod,
      paypayLink: form.paypayLink,
      paypaySenderName: form.paypaySenderName,
      xHandle: form.xHandle,
      agreed: true,
      contact: { contact: form.contact, buyerEmail: form.buyerEmail },
      shipping: {
        name: form.name,
        kana: form.kana,
        zip: form.zip,
        address1: form.address1,
        address2: form.address2,
        phone: form.phone,
        transferName: form.transfer
      }
    });
    clearBuyerOrderCaches(orderOwnerUid);
    if (!checkoutOverride) {
      const ordered = new Set((t.items || []).map((item) => String(item.memberId)));
      writeStoredCart(readStoredCart().filter((row) => !ordered.has(String(row.memberId))));
    }
    checkoutIds = null;
    checkoutOverride = null;
    window.completeLiquidConfirm?.();
    renderSubmitted({
      id: response.data.id,
      orderCode: response.data.orderCode,
      status: "awaiting_payment",
      totalAmount: response.data.totalAmount,
      shippingFee: response.data.shippingFee,
      isBundled: !!response.data.isBundled,
      bundleParentOrderCode: response.data.bundleParentOrderCode || "",
      bundleTotalQuantity: Number(response.data.bundleTotalQuantity) || t.itemCount,
      bundledShippingDifference: Number(response.data.shippingFee) || 0,
      bankAccount: response.data.bankAccount,
      paymentMethod: form.paymentMethod,
      paypayLink: form.paypayLink,
      paypaySenderName: form.paypaySenderName,
      paymentReportedAt: !!(form.paypayLink || form.paypaySenderName),
      paypayInfo: response.data.paypayInfo,
      transferName: form.transfer,
      paymentDeadline: Timestamp.fromMillis(response.data.deadlineAtMs),
      items: t.items
    });
    if (form.sync && uid() === orderOwnerUid) {
      void (async () => {
        try {
          await setDoc(doc(db(), "users", orderOwnerUid, "private", "shipping"), {
            name: form.name, kana: form.kana, zip: form.zip, address1: form.address1, address2: form.address2, phone: form.phone,
            updatedAt: serverTimestamp()
          }, { merge: true });
          await window.syncDefaultAddressFromShipping(form);
        } catch (error) {
          console.warn("GO account shipping sync failed:", error?.code || error);
          window.showToast?.("申込は完了しましたが、アカウントの配送先を更新できませんでした", "error");
        }
      })();
    }
  } catch (error) {
    console.warn("go order:", error);
    button.disabled = false;
    button.textContent = "この内容で応募する";
    if (error?.code === "functions/failed-precondition") {
      setError("go-err-items", error.message || "販売状況が更新されました。カート内容をご確認ください。");
    } else {
      setError("go-err-agree", "送信できませんでした。ログイン状態と通信を確認してもう一度押してください。");
    }
    window.resetLiquidConfirm?.();
    syncGoLiquidConfirm();
  } finally {
    submitting = false;
  }
}

function policyCard() {
  return `<details class="go-cancel-policy"><summary>▶ キャンセル・返金規定</summary><p>お申し込み・ご入金後の購入者都合によるキャンセル・返金はできません。商品を確保できなかった場合のみ全額返金いたします。</p></details>`;
}
const PAID_STATUSES = ["reported", "confirmed", "paid", "preparing", "shipped"];
const CLICKPOST_READY_STATUSES = ["confirmed", "paid"];
const RECEIPT_EMAIL_READY_STATUSES = ["confirmed", "paid", "preparing", "shipped"];
function cancelStoredText(order) {
  return "未入金のため、キャンセル料・返金手続きはありません。";
}
function buyerReceiptEmailHtml(order) {
  const email = String(order.buyerEmail || "").trim() || "未登録";
  const confirmedHint = RECEIPT_EMAIL_READY_STATUSES.includes(order.status)
    ? "入金確認済みです。メールアドレス保存後に自動送信を試みます。届かない場合は運営へ再送をご依頼ください。"
    : "入金確認後、購入明細をこのアドレスへ送信します。";
  return `<section class="go-common-info go-receipt-common">
    <div class="go-receipt-summary"><span>購入明細の受け取り先：<strong>${esc(email)}</strong></span><button type="button" class="go-receipt-edit" data-toggle-receipt="${esc(order.id)}">変更</button></div>
    ${order.receiptEmailSentAt ? `<p class="go-receipt-email-status">購入明細を送信しました${order.receiptEmailTo ? `（${esc(order.receiptEmailTo)}）` : ""}</p>` : ""}
    <div class="go-receipt-editor" data-receipt-editor="${esc(order.id)}" hidden>
      <label class="go-bank-label" for="go-receipt-email-${esc(order.id)}">メールアドレス</label>
      <input id="go-receipt-email-${esc(order.id)}" type="email" maxlength="254" value="${esc(order.buyerEmail || authEmail())}" placeholder="mail@example.com" autocomplete="email">
      <p class="go-bank-muted">${confirmedHint}</p>
      <p class="go-bank-error" id="go-receipt-email-error-${esc(order.id)}" role="alert"></p>
      <button type="button" class="go-bank-copy" data-save-receipt-email="${esc(order.id)}" data-order-status="${esc(order.status)}">保存</button>
    </div>
  </section>`;
}
async function saveBuyerReceiptEmail(orderId, button) {
  const email = document.getElementById("go-receipt-email-" + orderId)?.value.trim() || "";
  const errorEl = document.getElementById("go-receipt-email-error-" + orderId);
  if (!validEmail(email)) {
    if (errorEl) errorEl.textContent = "メールアドレスを正しく入力してください。";
    return;
  }
  button.disabled = true;
  button.textContent = "保存中…";
  try {
    await updateDoc(doc(db(), "goOrders", orderId), { buyerEmail: email });
    const message = RECEIPT_EMAIL_READY_STATUSES.includes(button.getAttribute("data-order-status"))
      ? "メールアドレスを保存しました。確認済み注文のメールを自動送信します。届かない場合は運営へ再送をご依頼ください。"
      : "購入明細のメールアドレスを保存しました";
    window.showToast?.(message, "success");
    await renderMyOrders(buyerSelectedOrderId, buyerOrderViewMode);
  } catch (error) {
    console.warn("go receipt email save:", error?.code || error);
    if (errorEl) errorEl.textContent = "保存できませんでした。送信済みでないか注文状態をご確認ください。";
    button.disabled = false;
    button.textContent = "メールアドレスを保存";
    window.showToast?.("メールアドレスを保存できませんでした", "error");
  }
}
function renderSubmitted(order) {
  setSheetMode("done");
  title("応募完了");
  body().innerHTML = `
    ${galleryHtml(campaignPhotos())}
    <div class="go-bank-pay">
      <div style="font-size:18px;font-weight:900">注文番号 ${esc(order.orderCode)}</div>
      <p>応募を受け付けました。ステータスは入金待ちです。支払期限までに、選択した方法でお支払いください。</p>
      ${order.paymentReportedAt ? `<p>PayPay送金情報を受け付けました。運営の入金確認をお待ちください。</p>
        ${order.paypayLink ? `<p>送金リンク：${esc(order.paypayLink)}</p>` : ""}
        ${order.paypaySenderName ? `<p>PayPay表示名 / 取引メモ：${esc(order.paypaySenderName)}</p>` : ""}` : ""}
      ${order.isBundled ? `<p>同梱先の注文番号：#${esc(order.bundleParentOrderCode)}<br>合算枚数：${esc(order.bundleTotalQuantity)}枚<br>今回の差額送料：${yen(order.bundledShippingDifference)}</p>` : ""}
      ${paymentDetailsHtml(order)}
      <p class="go-bank-muted">※閉じたあとも「注文情報」から支払い案内を確認できます。</p>
    </div>
    ${policyCard()}
    <button type="button" class="go-bank-submit" id="go-orders-btn">注文情報を見る</button>
  `;
  document.getElementById("go-orders-btn").onclick = () => openOrderStatus(order.id);
  bindGallery(body());
  bindPaymentAmountCopy(order);
  if (orderPaymentMethod(order) === "paypay") revealPayPay(order, order.paypayInfo);
  else revealBank(order, order.bankAccount);
}

function paymentDetailsHtml(order) {
  const isPayPay = orderPaymentMethod(order) === "paypay";
  return `<section class="go-bank-payment-card">
    <div class="go-bank-payment-summary">
      <span>お支払い金額</span>
      <strong>${yen(order.totalAmount)}</strong>
      <button type="button" class="go-bank-copy" data-copy-payment-amount="${esc(order.id)}">金額をコピー</button>
    </div>
    <p>支払期限：${esc(when(order.paymentDeadline) || "注文情報でご確認ください")}</p>
    ${isPayPay ? `<p>${order.paymentReportedAt
      ? "送金情報を受け付けました。運営の入金確認をお待ちください。"
      : "PayPay送金後、送金リンクなどを入力して支払い完了を報告してください。"}</p>` : ""}
    <div id="go-pay-${esc(order.id)}" class="go-bank-muted" role="status" aria-live="polite">${isPayPay ? "PayPay受取情報を取得しています…" : "振込先を取得しています…"}</div>
  </section>`;
}

function bindPaymentAmountCopy(order) {
  const button = body().querySelector(`[data-copy-payment-amount="${CSS.escape(order.id)}"]`);
  if (!button) return;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(yen(order.totalAmount));
      button.textContent = "コピーしました";
    } catch (_) {
      button.textContent = "コピーできませんでした";
    }
  };
}

function bankCallable() {
  return httpsCallable(getFunctions(getApp(), "asia-northeast1"), "getGoBankAccount");
}
function bankCopyText(account) {
  return [
    `銀行名 ${account.bankName || ""}`,
    `支店 ${account.branchName || ""}`,
    `${account.accountType || ""} ${account.accountNumber || ""}`,
    `名義 ${account.accountHolder || ""}`
  ].filter(Boolean).join("\n");
}
function paintBankSlot(order, account) {
  const slot = document.getElementById("go-pay-" + order.id);
  if (!slot) return;
  if (!account || !account.accountNumber) {
    slot.classList.remove("go-bank-account");
    slot.innerHTML = `<p class="go-bank-error" role="alert">振込先の取得に失敗しました。再読み込みしてください。</p><button type="button" class="go-bank-copy" data-retry-bank>再試行</button>`;
    slot.querySelector("[data-retry-bank]").onclick = () => revealBank(order);
    return;
  }
  slot.classList.remove("go-bank-muted");
  slot.classList.add("go-bank-account");
  slot.innerHTML = `
    <strong>振込先</strong>
    ${account.bankNote || paymentSettings.bankNote ? `<p>${esc(account.bankNote || paymentSettings.bankNote)}</p>` : ""}
    <div class="go-bank-account-row"><span>銀行名</span><b>${esc(account.bankName)}</b><button type="button" class="go-bank-copy" data-bank-copy="bankName">コピー</button></div>
    <div class="go-bank-account-row"><span>支店</span><b>${esc(account.branchName)}</b><button type="button" class="go-bank-copy" data-bank-copy="branchName">コピー</button></div>
    <div class="go-bank-account-row"><span>種別／口座番号</span><b>${esc(account.accountType)}／${esc(account.accountNumber)}</b><button type="button" class="go-bank-copy" data-bank-copy="account">コピー</button></div>
    <div class="go-bank-account-row"><span>名義</span><b>${esc(account.accountHolder)}</b><button type="button" class="go-bank-copy" data-bank-copy="accountHolder">コピー</button></div>
    <button type="button" class="go-bank-copy go-bank-copy-all" data-bank-copy="all">振込先をまとめてコピー</button>
  `;
  const copyValues = {
    bankName: String(account.bankName || ""),
    branchName: String(account.branchName || ""),
    account: `${account.accountType || ""} ${account.accountNumber || ""}`.trim(),
    accountHolder: String(account.accountHolder || ""),
    all: bankCopyText(account)
  };
  slot.querySelectorAll("[data-bank-copy]").forEach((button) => {
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(copyValues[button.getAttribute("data-bank-copy")]);
        button.textContent = "コピーしました";
      } catch (_) {
        button.textContent = "コピーできませんでした";
      }
    };
  });
}
const BANK_LOOKUP_TIMEOUT_MS = 5000;
const orderBankCache = new Map();
const orderBankRequests = new Map();

function withTimeout(promise, timeoutMs) {
  let timeoutId;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error("振込先の取得がタイムアウトしました")), timeoutMs);
    })
  ]).finally(() => window.clearTimeout(timeoutId));
}

/** 注文ごとの本人専用コピーを読み、未作成なら Callable で補完する */
async function loadOrderBank(orderId) {
  try {
    const snap = await getDoc(doc(db(), "goOrders", orderId, "private", "bank"));
    if (snap.exists()) {
      const data = snap.data() || {};
      if (data.accountNumber) return data;
    }
  } catch (error) {
    console.warn("go bank copy read:", error?.code || error?.message || error);
  }
  const result = await bankCallable()({ orderId });
  return result.data || null;
}

function revealBank(order, initialAccount = null) {
  const ownerUid = uid();
  if (!ownerUid || order.status !== "awaiting_payment") return;
  const cacheKey = `${ownerUid}:${order.id}`;
  const supplied = initialAccount?.accountNumber ? initialAccount : null;
  if (supplied) orderBankCache.set(cacheKey, supplied);
  const cached = supplied || orderBankCache.get(cacheKey);
  if (cached) {
    paintBankSlot(order, cached);
    return Promise.resolve(cached);
  }
  const pending = orderBankRequests.get(cacheKey);
  if (pending) return pending;
  const slot = document.getElementById("go-pay-" + order.id);
  if (!slot) return;
  slot.classList.remove("go-bank-account");
  slot.classList.add("go-bank-muted");
  slot.textContent = "振込先を取得しています…";
  const request = withTimeout(loadOrderBank(order.id), BANK_LOOKUP_TIMEOUT_MS)
    .then((account) => {
      if (!account?.accountNumber) throw new Error("振込先情報が登録されていません");
      if (uid() !== ownerUid) return null;
      orderBankCache.set(cacheKey, account);
      paintBankSlot(order, account);
      return account;
    })
    .catch((error) => {
      console.warn("go bank account load failed:", error?.code || error?.message || error);
      if (uid() === ownerUid) paintBankSlot(order, null);
      return null;
    })
    .finally(() => orderBankRequests.delete(cacheKey));
  orderBankRequests.set(cacheKey, request);
  return request;
}

function paintPayPaySlot(order, info) {
  const slot = document.getElementById("go-pay-" + order.id);
  if (!slot) return;
  const displayName = String(info?.paypayDisplayName || "").trim();
  const receiveUrl = String(info?.paypayReceiveUrl || "").trim();
  const qrUrl = String(info?.paypayQrUrl || "").trim();
  const note = String(info?.paypayNote || paymentSettings.paypayNote || DEFAULT_PAYMENT_SETTINGS.paypayNote)
    .replace(/送金リンクを下のフォームから報告してください/g, "")
    .replace(/下の「PayPayで支払い完了を報告する」フォームから[^。]*。?/g, "")
    .trim();
  slot.classList.remove("go-bank-muted");
  slot.classList.add("go-bank-account");
  if (!displayName && !isHttpsUrl(qrUrl) && !isPayPayUrl(receiveUrl)) {
    slot.innerHTML = `<strong>PayPay受取情報</strong><p>受取用のPayPay表示名・QRコード・リンクが未設定です。お支払い前に運営へお問い合わせください。</p>${note ? `<p>${esc(note)}</p>` : ""}`;
    return;
  }
  slot.innerHTML = `<strong>PayPay受取情報</strong>
    ${displayName ? `<div class="go-bank-account-row"><span>表示名</span><b>${esc(displayName)}</b><button type="button" class="go-bank-copy" data-paypay-copy="name">コピー</button></div>` : ""}
    ${isHttpsUrl(qrUrl) ? `<img class="go-paypay-qr" src="${esc(qrUrl)}" alt="PayPay受取用QRコード" loading="lazy">` : ""}
    ${isPayPayUrl(receiveUrl) ? `<a class="go-paypay-link" href="${esc(receiveUrl)}" target="_blank" rel="noopener noreferrer">PayPayの受取リンクを開く</a><button type="button" class="go-bank-copy" data-paypay-copy="url">リンクをコピー</button>` : ""}
    ${note ? `<p class="go-paypay-note">${esc(note)}</p>` : ""}`;
  const values = { name: displayName, url: receiveUrl };
  slot.querySelectorAll("[data-paypay-copy]").forEach((button) => {
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(values[button.getAttribute("data-paypay-copy")]);
        button.textContent = "コピーしました";
      } catch (_) {
        button.textContent = "コピーできませんでした";
      }
    };
  });
}

async function loadOrderPayPay(orderId) {
  const snap = await getDoc(doc(db(), "goOrders", orderId, "private", "paypay"));
  return snap.exists() ? snap.data() : null;
}

function revealPayPay(order, initialInfo = null) {
  if (initialInfo) {
    paintPayPaySlot(order, initialInfo);
    return Promise.resolve(initialInfo);
  }
  const slot = document.getElementById("go-pay-" + order.id);
  if (!slot) return Promise.resolve(null);
  return loadOrderPayPay(order.id).then((info) => {
    paintPayPaySlot(order, info);
    return info;
  }).catch((error) => {
    console.warn("go PayPay info load failed:", error?.code || error?.message || error);
    paintPayPaySlot(order, null);
    return null;
  });
}

async function myOrders(orderId = "", ownerUid = uid()) {
  let directOrder = null;
  if (orderId && !orderId.includes("/") && !/^GO-[A-Z0-9]{4}$/.test(orderId)) {
    try {
      const targetSnap = await getDoc(doc(db(), "goOrders", orderId));
      if (targetSnap.exists() && targetSnap.data()?.uid === ownerUid) {
        directOrder = { id: targetSnap.id, ...targetSnap.data() };
      }
    } catch (error) {
      console.error("go order direct read failed", {
        orderId,
        code: error?.code || "",
        message: error?.message || "",
        error
      });
    }
  }
  let orders;
  let completeOrderList = true;
  try {
    const snap = await getDocs(query(collection(db(), "goOrders"), where("uid", "==", ownerUid)));
    orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    if (!directOrder) throw error;
    console.warn("go order list read failed; using the requested order document", {
      orderId,
      code: error?.code || "",
      message: error?.message || "",
      error
    });
    orders = [directOrder];
    completeOrderList = false;
  }
  if (directOrder && !orders.some((order) => order.id === directOrder.id)) {
    orders.push(directOrder);
    completeOrderList = false;
  }
  const sorted = orders.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  sorted.complete = completeOrderList;
  if (completeOrderList && ownerUid && ownerUid === buyerOrderCacheOwnerUid && ownerUid === uid()) {
    writeBuyerOrderCaches(ownerUid, sorted);
  }
  return sorted;
}
const ACTIVE_ORDER_STATUSES = new Set(["pending", "awaiting_payment", "reported", "confirmed", "paid", "preparing", "shipped", "refund_pending"]);
const COMPLETED_ORDER_STATUSES = new Set(["completed", "refunded"]);
const CANCELLED_ORDER_STATUSES = new Set(["expired", "cancelled"]);
const BUYER_ORDER_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
let buyerOrderViewMode = "active";
let orderHistoryFilter = "all";
let activeGoOrderCount = 0;
let goOrderCountRefreshId = 0;
let buyerOrderRenderId = 0;
let buyerOrderCacheOwnerUid = "";
function buyerOrderCacheKey(ownerUid, mode) {
  const prefix = mode === "history" ? "mybias_purchase_history_v1_" : "mybias_orders_v1_";
  return `${prefix}${ownerUid}`;
}
function clearBuyerOrderCaches(ownerUid) {
  if (!ownerUid) return;
  for (const mode of ["active", "history"]) {
    try {
      localStorage.removeItem(buyerOrderCacheKey(ownerUid, mode));
    } catch (error) {
      console.warn("GO order cache clear failed:", error?.name || error);
    }
  }
}
function serializeOrderCacheValue(value) {
  if (value && typeof value.toDate === "function") {
    return { __goOrderCacheDate: value.toDate().toISOString() };
  }
  if (value instanceof Date) return { __goOrderCacheDate: value.toISOString() };
  if (Array.isArray(value)) return value.map(serializeOrderCacheValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serializeOrderCacheValue(item)]));
  }
  return value;
}
function reviveOrderCacheValue(value) {
  if (Array.isArray(value)) return value.map(reviveOrderCacheValue);
  if (value && typeof value === "object") {
    if (typeof value.__goOrderCacheDate === "string") {
      const date = new Date(value.__goOrderCacheDate);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, reviveOrderCacheValue(item)]));
  }
  return value;
}
function readBuyerOrderCache(ownerUid, mode) {
  if (!ownerUid) return null;
  const key = buyerOrderCacheKey(ownerUid, mode);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const cached = JSON.parse(raw);
    const valid = cached && Number.isFinite(cached.savedAt) &&
      cached.savedAt <= Date.now() + 5 * 60 * 1000 &&
      Date.now() - cached.savedAt <= BUYER_ORDER_CACHE_MAX_AGE &&
      Array.isArray(cached.orders) && cached.orders.length <= 50 &&
      cached.orders.every((order) => order && typeof order.id === "string" && typeof order.status === "string");
    if (!valid) {
      localStorage.removeItem(key);
      return null;
    }
    return cached.orders.map(reviveOrderCacheValue);
  } catch (error) {
    console.warn("GO order cache read failed:", error?.name || error);
    try { localStorage.removeItem(key); } catch (removeError) {
      console.warn("GO order cache cleanup failed:", removeError?.name || removeError);
    }
    return null;
  }
}
function writeBuyerOrderCaches(ownerUid, orders) {
  if (!ownerUid) return;
  let cachedOrders;
  try {
    cachedOrders = serializeOrderCacheValue(orders.slice(0, 50));
  } catch (error) {
    console.warn("GO order cache serialization failed:", error?.name || error);
    return;
  }
  for (const mode of ["active", "history"]) {
    try {
      localStorage.setItem(buyerOrderCacheKey(ownerUid, mode), JSON.stringify({
        savedAt: Date.now(),
        orders: cachedOrders
      }));
    } catch (error) {
      console.warn("GO order cache save failed:", error?.name || error);
    }
  }
}
function publishGoOrderCount(orders) {
  activeGoOrderCount = orders.filter((order) => ACTIVE_ORDER_STATUSES.has(order.status)).length;
  const badge = document.getElementById("mypage-go-orders-badge");
  if (badge) {
    badge.hidden = activeGoOrderCount < 1;
    badge.textContent = activeGoOrderCount > 99 ? "99+" : String(activeGoOrderCount);
  }
  window.dispatchEvent(new CustomEvent("go-orders-count-changed", { detail: { count: activeGoOrderCount } }));
  return activeGoOrderCount;
}
async function refreshGoOrderStatusCount(ownerUid = uid()) {
  const refreshId = ++goOrderCountRefreshId;
  if (!ownerUid) return publishGoOrderCount([]);
  const orders = await myOrders("", ownerUid);
  if (refreshId !== goOrderCountRefreshId) return activeGoOrderCount;
  return publishGoOrderCount(orders);
}
function maskAccountNumber(value) {
  const number = String(value || "").replace(/[^0-9]/g, "");
  return number ? `****${number.slice(-3)}` : "";
}
function refundBankAccountType(value) {
  return value === "checking" ? "当座" : value === "savings" ? "貯蓄" : "普通";
}
async function loadRefundBank(orderId) {
  try {
    const snap = await getDoc(doc(db(), "goOrders", orderId, "private", "refundBank"));
    return snap.exists() ? snap.data() : null;
  } catch (_) {
    return null;
  }
}
function buyerRefundHtml(order, refundBank) {
  const isPayPay = orderPaymentMethod(order) === "paypay";
  if (order.status === "refund_pending") {
    if (isPayPay) {
      return `<aside class="go-cancel-policy"><strong>PayPayで返金手続き中です</strong><p>運営がPayPayへ返金します。口座の登録は不要です。返金が完了すると、この画面のステータスが更新されます。</p></aside>`;
    }
    if (refundBank) {
      return `<aside class="go-cancel-policy"><strong>返金口座登録済み（振込待ち）</strong><p>${esc(refundBank.bankName)} ${esc(refundBank.branchName)} / ${esc(refundBankAccountType(refundBank.accountType))} / ${esc(maskAccountNumber(refundBank.accountNumber))}</p></aside>`;
    }
    return `<aside class="go-cancel-policy"><strong>返金先口座を登録してください</strong>
      <label class="go-bank-label">銀行名</label><input id="go-refund-bank-${esc(order.id)}" maxlength="40" autocomplete="off">
      <label class="go-bank-label">支店名</label><input id="go-refund-branch-${esc(order.id)}" maxlength="40" autocomplete="off">
      <label class="go-bank-label">口座種別</label><select id="go-refund-type-${esc(order.id)}"><option value="ordinary">普通</option><option value="checking">当座</option><option value="savings">貯蓄</option></select>
      <label class="go-bank-label">口座番号</label><input id="go-refund-number-${esc(order.id)}" maxlength="20" inputmode="numeric" autocomplete="off">
      <label class="go-bank-label">名義カナ</label><input id="go-refund-holder-${esc(order.id)}" maxlength="40" autocomplete="off" placeholder="ヤマダハナコ">
      <p id="go-refund-error-${esc(order.id)}" class="go-bank-error"></p>
      <button type="button" class="go-bank-submit" data-refund-bank="${esc(order.id)}">返金口座を登録する</button>
    </aside>`;
  }
  if (order.status === "refunded") {
    return `<aside class="go-cancel-policy"><strong>全額返金完了（${yen(order.refund?.amount || order.totalAmount)}${order.refund?.completedAt ? ` / ${esc(when(order.refund.completedAt))}` : ""}）</strong><p>${isPayPay ? "PayPayへ返金済みです。" : "セキュリティのため登録された口座情報は削除されました。"}</p></aside>`;
  }
  return "";
}
function buyerClickPostTrackingHtml(order) {
  const trackingNumber = String(order.trackingNumber || "").replace(/\D/g, "");
  if (order.status !== "shipped" || !/^\d{12}$/.test(trackingNumber)) return "";
  const trackingUrl = `https://trackings.post.japanpost.jp/services/srv/search/input?requestNo1=${trackingNumber}`;
  return `<aside class="go-clickpost-tracking">
    <strong>発送済み</strong>
    <span>追跡番号：${esc(trackingNumber)}</span>
    <a href="${trackingUrl}" target="_blank" rel="noopener noreferrer">日本郵便で配送状況を確認</a>
  </aside>`;
}
function orderPhoto(order) {
  const itemPhoto = (order.items || [])
    .map((item) => httpsPhotoUrl(item.imageUrl || item.photoUrl || item.image))
    .find(Boolean);
  return itemPhoto || httpsPhotoUrl(order.productImageUrl)
    || (Array.isArray(order.productImageUrls) ? order.productImageUrls.map(httpsPhotoUrl).find(Boolean) : "")
    || "";
}
const buyerOrderCampaignCache = new Map();
async function loadBuyerOrderCampaign(order) {
  const title = String(order.productTitle || order.campaignTitle || order.productName || "").trim();
  const photos = [
    httpsPhotoUrl(order.productImageUrl),
    ...(Array.isArray(order.productImageUrls) ? order.productImageUrls.map(httpsPhotoUrl) : [])
  ].filter((url, index, list) => url && list.indexOf(url) === index);
  if (title && photos.length) return { title, imageUrls: photos };
  const campaignId = String(order.campaignId || "");
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(campaignId)) return { title, imageUrls: photos };
  let campaignPromise = buyerOrderCampaignCache.get(campaignId);
  if (!campaignPromise) {
    campaignPromise = getDoc(doc(db(), "goCampaigns", campaignId))
      .then((snapshot) => snapshot.exists() ? snapshot.data() || {} : {})
      .catch((error) => {
        buyerOrderCampaignCache.delete(campaignId);
        console.warn("GO order campaign snapshot read failed", { campaignId, code: error?.code || "", error });
        return {};
      });
    buyerOrderCampaignCache.set(campaignId, campaignPromise);
  }
  const campaignSnapshot = await campaignPromise;
  const campaignImageUrls = campaignPhotos(campaignSnapshot);
  return {
    title: title || String(campaignSnapshot.title || "").trim(),
    imageUrls: photos.length ? photos : campaignImageUrls
  };
}
function orderStatusClass(status) {
  if (CANCELLED_ORDER_STATUSES.has(status)) return "is-muted";
  if (COMPLETED_ORDER_STATUSES.has(status)) return "is-complete";
  if (status === "refund_pending") return "is-refund";
  if (status === "preparing" || status === "shipped") return "is-shipping";
  return "is-active";
}
function buyerOrderListCardHtml(order) {
  const photo = orderPhoto(order);
  const orderCode = order.orderCode || order.id;
  const items = (order.items || []).map((item) => `${esc(item.memberName || "メンバー")}×${esc(item.qty)}`).join("、");
  const canRequestBundle = buyerCanRequestBundle(order);
  const requestStatus = {
    pending: "同梱申請中",
    approved: "同梱申請承認済み",
    rejected: "前回の同梱申請は却下されました"
  }[order.bundleRequest?.status] || "";
  const bundleShippingNotice = requestStatus && Number.isFinite(Number(order.bundleRequest?.shippingFee))
    ? `<small>同梱後送料見込み：${yen(order.bundleRequest.shippingFee)}（${goShippingDifferenceLabel(order.bundleRequest.shippingDifference)}）<br>既存の請求額・入金記録は変更されません。</small>`
    : "";
  return `<article class="go-order-bundle-choice${buyerBundleSelectionMode && canRequestBundle ? " is-selecting" : ""}${selectedBundleOrderIds.has(order.id) ? " is-selected" : ""}">
    ${buyerBundleSelectionMode && canRequestBundle ? `<label class="go-order-bundle-select"><input type="checkbox" data-bundle-select="${esc(order.id)}" aria-label="同梱申請に含める" ${selectedBundleOrderIds.has(order.id) ? "checked" : ""}><span class="go-order-bundle-checkbox" aria-hidden="true"><svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="3" fill="none"><path d="m5 12 4 4L19 6"/></svg></span></label>` : ""}
    ${requestStatus ? `<p class="go-order-bundle-status" role="status">${requestStatus}${bundleShippingNotice}</p>` : ""}
    <button type="button" class="go-order-list-card${orderStatusClass(order.status) === "is-muted" ? " is-muted" : ""}" data-go-order-open="${esc(order.id)}" data-order="${esc(order.id)}">
      ${photo ? `<img class="go-order-list-thumb" src="${esc(photo)}" alt="" loading="lazy" decoding="async">` : `<span class="go-order-list-thumb is-empty" aria-hidden="true"></span>`}
      <span class="go-order-list-copy">
        <span class="go-order-list-top">
          <strong class="go-order-list-product">${esc(order.productTitle || order.productName || order.campaignTitle || "公式 共同購入")}</strong>
          <span class="go-bank-status ${orderStatusClass(order.status)}">${esc(orderStatusLabel(order))}</span>
        </span>
        <span class="go-order-code">${esc(orderCode)}</span>
        <span class="go-order-items">${items || "購入内容を確認できません"}</span>
        ${order.isBundled ? `<span class="go-bank-muted">同梱先 #${esc(order.bundleParentOrderCode || order.bundleParentOrderId || "")} · 差額送料 ${yen(order.shippingFee)}</span>` : ""}
        <span class="go-order-list-bottom"><strong>${yen(order.totalAmount)}</strong></span>
      </span>
      <span class="go-order-list-chevron" aria-hidden="true">›</span>
    </button>
  </article>`;
}
const BUNDLE_REQUEST_BLOCKED_STATUSES = new Set([
  "cancelled", "expired", "refunded", "refund_pending", "shipped", "completed"
]);
let selectedBundleOrderIds = new Set();
let bundleSelectionOwnerUid = "";
function buyerCanRequestBundle(order) {
  return !BUNDLE_REQUEST_BLOCKED_STATUSES.has(order?.status)
    && !order?.trackingNumber
    && !order?.csvExportedAt
    && !order?.csvExportBatchId
    && !order?.shippingLabelCreatedAt
    && !order?.shippingLabelMemo
    && order?.clickpostExported !== true
    && !["pending", "approved"].includes(order?.bundleRequest?.status);
}
function goOrderItemCount(order) {
  return (Array.isArray(order?.items) ? order.items : []).reduce(
    (sum, item) => sum + Math.max(0, Math.floor(Number(item?.qty ?? item?.quantity) || 0)),
    0
  );
}
async function submitBuyerBundleRequest() {
  const button = document.getElementById("go-order-bundle-bar")?.querySelector("[data-bundle-request]");
  const orderIds = [...selectedBundleOrderIds];
  if (!button || button.disabled || orderIds.length < 2) return;
  button.disabled = true;
  button.textContent = "申請中…";
  try {
    await httpsCallable(getFunctions(getApp(), "asia-northeast1"), "requestOfficialGoOrderBundle")({ orderIds });
    selectedBundleOrderIds.clear();
    buyerBundleSelectionMode = false;
    clearBuyerOrderCaches(uid());
    window.showToast?.("同梱申請を送信しました", "success");
    await renderMyOrders("", buyerOrderViewMode);
  } catch (error) {
    console.error("GO bundle request failed:", error?.code || error);
    const errorEl = body().querySelector("[data-bundle-request-error]");
    if (errorEl) errorEl.textContent = error?.message || "同梱申請を送信できませんでした。注文状態を確認して再度お試しください。";
    window.showToast?.("同梱申請を送信できませんでした", "error");
    button.disabled = false;
    button.textContent = "同梱申請する";
  }
}
function bindBundleRequestControls(orders, orderMode) {
  body().querySelectorAll("[data-bundle-select]").forEach((checkbox) => {
    checkbox.onchange = () => {
      const orderId = checkbox.getAttribute("data-bundle-select") || "";
      const selectedOrders = [...selectedBundleOrderIds].map((id) => orders.find((order) => order.id === id)).filter(Boolean);
      const selectedMethod = selectedOrders[0] ? orderPaymentMethod(selectedOrders[0]) : "";
      const candidate = orders.find((order) => order.id === orderId);
      if (checkbox.checked && candidate && selectedMethod && selectedMethod !== orderPaymentMethod(candidate)) {
        checkbox.checked = false;
        window.showToast?.("支払い方法が異なる注文は同梱申請できません", "error");
        return;
      }
      if (checkbox.checked && selectedBundleOrderIds.size >= 20) {
        checkbox.checked = false;
        window.showToast?.("同梱申請は一度に20件までです", "info");
        return;
      }
      if (checkbox.checked) selectedBundleOrderIds.add(orderId);
      else selectedBundleOrderIds.delete(orderId);
      renderBuyerOrderList(orders, orderMode);
    };
  });
  const bundleModeButton = document.getElementById("go-orders-bundle-mode");
  if (bundleModeButton) {
    bundleModeButton.textContent = buyerBundleSelectionMode ? "キャンセル" : "同梱申請";
    bundleModeButton.onclick = () => {
      buyerBundleSelectionMode = !buyerBundleSelectionMode;
      if (!buyerBundleSelectionMode) selectedBundleOrderIds.clear();
      renderBuyerOrderList(orders, orderMode);
    };
  }
  document.getElementById("go-order-bundle-bar")?.querySelector("[data-bundle-request]")?.addEventListener("click", submitBuyerBundleRequest);
}
function orderProgressIndex(status) {
  if (COMPLETED_ORDER_STATUSES.has(status)) return 3;
  if (["reported", "confirmed", "paid"].includes(status)) return 1;
  if (["preparing", "shipped", "refund_pending"].includes(status)) return 2;
  return 0;
}
function orderProgressHtml(order) {
  const labels = ["注文受付", "入金確認", "発送準備", "完了"];
  const current = orderProgressIndex(order.status);
  return `<ol class="go-order-progress" aria-label="注文の進行状況">${labels.map((label, index) =>
    `<li class="${index < current ? "is-done" : index === current ? "is-current" : ""}${order.status === "refund_pending" && index === current ? " is-refund" : ""}">
      <span class="go-order-progress-dot" aria-hidden="true">${index < current ? "✓" : ""}</span><span>${label}</span>
    </li>`).join("")}</ol>`;
}
function readOnlyOrderHistoryHtml(order) {
  if (order.status === "cancelled") {
    return `<aside class="go-order-history-note"><strong>キャンセル内訳</strong><p>${esc(cancelStoredText(order))}</p></aside>`;
  }
  if (order.status === "expired") {
    return `<aside class="go-order-history-note"><strong>期限切れ</strong><p>お支払い期限を過ぎたため、自動キャンセルになりました。</p></aside>`;
  }
  if (order.status === "refunded") {
    return `<aside class="go-order-history-note"><strong>返金完了</strong><p>${yen(order.refund?.amount || order.totalAmount)}${order.refund?.completedAt ? ` / ${esc(when(order.refund.completedAt))}` : ""}</p></aside>`;
  }
  return "";
}
function buyerPayPayReportHtml(order) {
  if (orderPaymentMethod(order) !== "paypay") return "";
  if (order.status === "reported" || order.paymentReportedAt) {
    return `<section class="go-transfer-report"><strong>PayPay支払い報告</strong>
      ${order.paypayLink ? `<p>送金リンク：${isPayPayUrl(order.paypayLink)
        ? `<a href="${esc(order.paypayLink)}" target="_blank" rel="noopener noreferrer">${esc(order.paypayLink)}</a>`
        : esc(order.paypayLink)}</p>` : ""}
      ${order.paypaySenderName ? `<p>PayPay表示名：${esc(order.paypaySenderName)}</p>` : ""}
      ${order.paypayTransactionId ? `<p>取引番号：${esc(order.paypayTransactionId)}</p>` : ""}
      <p class="go-bank-muted">報告日時：${esc(when(order.paymentReportedAt) || "—")}</p></section>`;
  }
  if (order.status !== "awaiting_payment") return "";
  return `<section class="go-transfer-report">
    <strong>PayPay支払い報告</strong>
    <label class="go-bank-label" for="go-paypay-link-${esc(order.id)}">送金リンク（必須）</label>
    <input id="go-paypay-link-${esc(order.id)}" type="url" maxlength="1000" placeholder="https://pay.paypay.ne.jp/..." required>
    <label class="go-bank-label" for="go-paypay-sender-${esc(order.id)}">PayPay表示名（任意）</label>
    <input id="go-paypay-sender-${esc(order.id)}" maxlength="80">
    <label class="go-bank-label" for="go-paypay-transaction-${esc(order.id)}">取引番号（任意）</label>
    <input id="go-paypay-transaction-${esc(order.id)}" maxlength="100">
    <p class="go-bank-muted">送金リンク（https://pay.paypay.ne.jp/...）の入力が必須です。表示名・取引番号は任意です。</p>
    <button type="button" class="go-bank-submit" data-report="${esc(order.id)}" data-payment-method="paypay">PayPayで支払い完了を報告する</button>
    <p class="go-bank-error" data-paypay-report-error role="alert"></p>
  </section>`;
}
function buyerOrderDetailHtml(order, refundBank, orderMode, trackingOrder, orderCampaign) {
  const isHistory = orderMode === "history";
  const orderCode = order.orderCode || order.id;
  const items = Array.isArray(order.items) ? order.items : [];
  const itemRows = items.map((item) => `<li><span>${esc(item.memberName || "メンバー")} × ${esc(item.qty)}</span><strong>${yen((Number(item.unitPrice) || 0) * (Number(item.qty) || 0))}</strong></li>`).join("");
  const paymentInfo = !isHistory && order.status === "awaiting_payment"
    ? paymentDetailsHtml(order)
    : "";
  const isPayPay = orderPaymentMethod(order) === "paypay";
  const transferReport = !isHistory && order.status === "awaiting_payment" && !isPayPay
    ? `<section class="go-transfer-report"><strong>振込名義</strong><div class="go-transfer-name">${esc(orderCode)} ${esc(order.transferName)}</div><button type="button" class="go-bank-copy" data-copy-transfer="${esc(order.id)}">振込名義をコピー</button><label class="go-bank-label" for="go-date-${esc(order.id)}">振込日（任意）</label><div class="go-date-field"><input id="go-date-${esc(order.id)}" type="date"></div><label class="go-bank-label" for="go-memo-${esc(order.id)}">メモ（任意）</label><input id="go-memo-${esc(order.id)}" maxlength="200"><button type="button" class="go-bank-submit" data-report="${esc(order.id)}" data-payment-method="bank_transfer">振込完了を報告する</button></section>`
    : "";
  const mutableInfo = !isHistory
    ? `${order.status === "pending" ? `<p class="go-bank-muted">確認待ちの注文です。運営が入金待ちにすると振込先が表示されます。</p>` : ""}
      ${buyerClickPostTrackingHtml(trackingOrder || order)}
      ${buyerRefundHtml(order, refundBank)}
      ${transferReport}`
    : `${buyerClickPostTrackingHtml(trackingOrder || order)}${readOnlyOrderHistoryHtml(order)}`;
  const payPayReport = !isHistory ? buyerPayPayReportHtml(order) : "";
  const orderDetails = `<details class="go-order-accordion" open>
    <summary>注文詳細・キャンセル/返金規定</summary>
    <div class="go-order-accordion-content">
      <ul class="go-order-item-lines">${itemRows || `<li>購入内容を確認できません</li>`}</ul>
      <p class="go-order-detail-meta">注文日：${esc(when(order.createdAt) || "—")}${order.paymentDeadline ? `　支払期限：${esc(when(order.paymentDeadline))}` : ""}</p>
      ${mutableInfo}
      ${payPayReport}
      <section class="go-order-policy"><strong>キャンセル・返金規定</strong><p>お申し込み・ご入金後の購入者都合によるキャンセル・返金はできません。商品を確保できなかった場合のみ全額返金いたします。</p></section>
    </div>
  </details>`;
  const primaryPhoto = orderPhoto(order) || orderCampaign?.imageUrls?.[0] || "";
  const photos = primaryPhoto
    ? [primaryPhoto, ...(orderCampaign?.imageUrls || []).filter((url) => url !== primaryPhoto)]
    : (orderCampaign?.imageUrls || []);
  return `<section id="go-order-detail" class="go-order-detail-screen" data-order="${esc(order.id)}">
    ${photos.length ? galleryHtml(photos, true) : `<div class="go-order-photo-empty" aria-label="商品画像なし">商品画像</div>`}
    <div class="go-order-detail-summary">
      <div class="go-order-detail-top"><h3>${esc(order.productTitle || order.campaignTitle || orderCampaign?.title || "公式 共同購入")}</h3><span class="go-bank-status ${orderStatusClass(order.status)}">${esc(orderStatusLabel(order))}</span></div>
      <p class="go-order-detail-code">${esc(orderCode)}</p>
      <ul class="go-order-member-lines">${items.map((item) => `<li>${esc(item.memberName || "メンバー")} × ${esc(item.qty)}</li>`).join("") || "<li>購入内容を確認できません</li>"}</ul>
      ${order.isBundled ? `<p class="go-bank-muted">同梱先：#${esc(order.bundleParentOrderCode || order.bundleParentOrderId || "")} · 合算${esc(order.bundleTotalQuantity || order.totalQuantity || 0)}枚 · 差額送料 ${yen(order.shippingFee)}</p>` : ""}
      <div class="go-order-detail-total"><span>合計（税込・送料込）</span><strong>${yen(order.totalAmount)}</strong></div>
      <p class="go-order-detail-date">注文日：${esc(when(order.createdAt) || "—")}</p>
    </div>
    ${paymentInfo}
    ${!isHistory ? orderProgressHtml(order) : ""}
    ${orderDetails}
    ${!isHistory ? buyerReceiptEmailHtml(order) : ""}
  </section>`;
}
function renderBuyerOrderList(orders, orderMode) {
  const ownerUid = uid();
  if (bundleSelectionOwnerUid !== ownerUid) {
    selectedBundleOrderIds.clear();
    bundleSelectionOwnerUid = ownerUid;
  }
  const activeOrders = orders.filter((order) => ACTIVE_ORDER_STATUSES.has(order.status));
  const emailOrder = activeOrders.find((order) => !["cancelled", "refunded"].includes(order.status));
  let visibleOrders = orderMode === "active" ? activeOrders : orders;
  if (orderMode === "history" && orderHistoryFilter === "completed") {
    visibleOrders = visibleOrders.filter((order) => COMPLETED_ORDER_STATUSES.has(order.status));
  } else if (orderMode === "history" && orderHistoryFilter === "cancelled") {
    visibleOrders = visibleOrders.filter((order) => CANCELLED_ORDER_STATUSES.has(order.status));
  }
  const eligibleOrderIds = new Set(visibleOrders.filter(buyerCanRequestBundle).map((order) => order.id));
  selectedBundleOrderIds = new Set([...selectedBundleOrderIds].filter((orderId) => eligibleOrderIds.has(orderId)));
  if (orderMode !== "active" || eligibleOrderIds.size < 2) {
    buyerBundleSelectionMode = false;
    selectedBundleOrderIds.clear();
  }
  const canSelectBundle = orderMode === "active" && eligibleOrderIds.size >= 2;
  const bundleModeButton = document.getElementById("go-orders-bundle-mode");
  if (bundleModeButton) {
    bundleModeButton.hidden = !canSelectBundle;
    bundleModeButton.textContent = buyerBundleSelectionMode ? "キャンセル" : "同梱申請";
  }
  const bundleBar = document.getElementById("go-order-bundle-bar");
  if (bundleBar) {
    const selectedCount = selectedBundleOrderIds.size;
    const selectedOrders = visibleOrders.filter((order) => selectedBundleOrderIds.has(order.id));
    const itemCount = selectedOrders.reduce((sum, order) => sum + goOrderItemCount(order), 0);
    const currentShipping = selectedOrders.reduce(
      (sum, order) => sum + Math.max(0, Math.floor(Number(order.shippingFee) || 0)),
      0
    );
    const bundleShipping = calculateShippingFee(itemCount);
    const shippingDifference = bundleShipping - currentShipping;
    bundleBar.hidden = !canSelectBundle || !buyerBundleSelectionMode || selectedCount < 1;
    bundleBar.innerHTML = `<div class="go-order-bundle-bar-row">
      <span>${selectedCount}件選択中</span>
      <button type="button" data-bundle-request ${selectedCount < 2 ? "disabled" : ""}>同梱申請する</button>
    </div>
    <p class="go-order-bundle-shipping">合計${itemCount}個・同梱後送料見込み ${yen(bundleShipping)}（${goShippingDifferenceLabel(shippingDifference)}）<br>送料は5個ごとに250円。既存の請求額・入金記録は変更されません。支払い方法の異なる注文は同梱できません。</p>
    <p class="go-bank-error" data-bundle-request-error role="alert"></p>`;
  }
  const filters = orderMode === "history" ? `<div class="go-order-history-filters" role="tablist" aria-label="購入履歴の絞り込み">
    <button type="button" role="tab" aria-selected="${orderHistoryFilter === "all"}" class="${orderHistoryFilter === "all" ? "is-active" : ""}" data-history-filter="all">すべて</button>
    <button type="button" role="tab" aria-selected="${orderHistoryFilter === "completed"}" class="${orderHistoryFilter === "completed" ? "is-active" : ""}" data-history-filter="completed">完了</button>
    <button type="button" role="tab" aria-selected="${orderHistoryFilter === "cancelled"}" class="${orderHistoryFilter === "cancelled" ? "is-active" : ""}" data-history-filter="cancelled">期限切れ・キャンセル</button>
  </div>` : "";
  const empty = orderMode === "active"
    ? `<div class="go-order-empty"><p>進行中の注文はありません。</p><button type="button" class="go-bank-submit" data-open-order-history>購入履歴を見る</button></div>`
    : `<div class="go-order-empty"><p>${orderHistoryFilter === "all" ? "購入履歴はありません。" : "該当する注文はありません。"}</p></div>`;
  body().removeAttribute("aria-busy");
  body().innerHTML = `${filters}${visibleOrders.length ? visibleOrders.map(buyerOrderListCardHtml).join("") : empty}
    ${visibleOrders.length ? `<p class="go-order-domestic-note">送料は5個ごとに250円 · ※日本国内のみ</p>` : ""}
    ${orderMode === "active" && emailOrder ? buyerReceiptEmailHtml(emailOrder) : ""}`;
  animateBuyerOrderContent();
  body().querySelectorAll("[data-go-order-open]").forEach((button) => {
    button.onclick = () => openBuyerOrderDetail(button.getAttribute("data-go-order-open"), orderMode);
  });
  body().querySelectorAll("[data-history-filter]").forEach((button) => {
    button.onclick = () => {
      orderHistoryFilter = button.getAttribute("data-history-filter") || "all";
      renderBuyerOrderList(orders, orderMode);
    };
  });
  body().querySelector("[data-open-order-history]")?.addEventListener("click", openPurchaseHistory);
  bindBundleRequestControls(orders, orderMode);
  bindReceiptEmailControls();
}
function openBuyerOrderDetail(orderId, orderMode) {
  const modalEl = document.getElementById("go-bank-modal");
  if (!modalEl?.classList.contains("is-order-page") || !orderId) {
    renderMyOrders(orderId, orderMode);
    return;
  }
  const currentState = window.history.state && typeof window.history.state === "object"
    ? window.history.state
    : {};
  try {
    window.history.pushState({
      ...currentState,
      __goOrderPageToken: buyerOrderPageToken,
      __goOrderPageMode: orderMode,
      __goOrderPageOrderId: orderId
    }, "", window.location.href);
  } catch (error) {
    console.warn("GO order detail history:", error?.name || error);
  }
  presentBuyerOrderPage(orderId, orderMode, false);
}
function buyerOrderSkeletonHtml(orderMode) {
  const filters = orderMode === "history"
    ? `<div class="go-order-skeleton-filters" aria-hidden="true"><span></span><span></span><span></span></div>`
    : "";
  const cards = Array.from({ length: 3 }, () => `<div class="go-order-list-card go-order-skeleton-card" aria-hidden="true">
    <span class="go-order-list-thumb"></span>
    <span class="go-order-list-copy">
      <span class="go-order-skeleton-line is-code"></span>
      <span class="go-order-skeleton-line is-title"></span>
      <span class="go-order-skeleton-line is-items"></span>
      <span class="go-order-list-bottom"><span class="go-order-skeleton-line is-price"></span><span class="go-order-skeleton-pill"></span></span>
    </span>
    <span class="go-order-list-chevron"></span>
  </div>`).join("");
  return `<div class="go-order-skeleton" role="status" aria-label="${orderMode === "history" ? "購入履歴" : "注文情報"}を読み込み中">${filters}${cards}</div>`;
}
function animateBuyerOrderContent() {
  const contentBody = body();
  if (!contentBody || !document.getElementById("go-bank-modal")?.classList.contains("is-order-page")) return;
  contentBody.classList.remove("is-order-content-ready");
  window.requestAnimationFrame(() => contentBody.classList.add("is-order-content-ready"));
}
function bindReceiptEmailControls() {
  body().querySelectorAll("[data-toggle-receipt]").forEach((button) => {
    button.onclick = () => {
      const editor = body().querySelector(`[data-receipt-editor="${CSS.escape(button.getAttribute("data-toggle-receipt") || "")}"]`);
      if (!editor) return;
      editor.hidden = !editor.hidden;
      if (!editor.hidden) editor.querySelector("input")?.focus();
    };
  });
  body().querySelectorAll("[data-save-receipt-email]").forEach((button) => {
    button.onclick = () => saveBuyerReceiptEmail(button.getAttribute("data-save-receipt-email"), button);
  });
}
async function paintMyOrders(orders, orderId, orderMode, renderId, loadPrivateDetails) {
  if (renderId !== buyerOrderRenderId) return;
  if (orders.complete !== false) publishGoOrderCount(orders);
  if (orderId) {
    const order = orders.find((row) => row.id === orderId || row.orderCode === orderId);
    if (order) {
      if (!ACTIVE_ORDER_STATUSES.has(order.status)) {
        orderMode = "history";
        buyerOrderViewMode = "history";
      }
      setSheetMode("orders", orderMode, true);
      title("注文情報");
      const refundBank = loadPrivateDetails && orderMode !== "history" && order.status === "refund_pending"
        && orderPaymentMethod(order) !== "paypay"
        ? await loadRefundBank(order.id)
        : null;
      if (renderId !== buyerOrderRenderId) return;
      const orderCampaign = await loadBuyerOrderCampaign(order);
      if (renderId !== buyerOrderRenderId) return;
      const shipmentGroup = buildShipmentGroups(orders).find((group) => group.orders.some((row) => row.id === order.id));
      const shippedOrder = shipmentGroup?.orders.slice().reverse().find((row) => row.status === "shipped" && row.trackingNumber);
      body().removeAttribute("aria-busy");
      body().innerHTML = buyerOrderDetailHtml(order, refundBank, orderMode, shippedOrder || order, orderCampaign);
      animateBuyerOrderContent();
      if (orderMode !== "history" && order.status === "awaiting_payment") {
        bindPaymentAmountCopy(order);
        if (orderPaymentMethod(order) === "paypay") revealPayPay(order);
        else revealBank(order);
      }
      document.getElementById("go-orders-list-back").onclick = () => {
        const modalEl = document.getElementById("go-bank-modal");
        if (modalEl?.classList.contains("is-order-page") &&
            window.history.state?.__goOrderPageToken === buyerOrderPageToken &&
            window.history.state?.__goOrderPageOrderId === order.id) {
          window.history.back();
        } else {
          renderMyOrders("", orderMode);
        }
      };
      body().querySelectorAll("[data-report]").forEach((button) => {
        button.onclick = () => reportOrder(
          button.getAttribute("data-report"),
          button,
          button.getAttribute("data-payment-method") || "bank_transfer"
        );
      });
      body().querySelectorAll("[data-copy-transfer]").forEach((button) => {
        button.onclick = async () => {
          try {
            await navigator.clipboard.writeText(`${order.orderCode} ${order.transferName}`);
            button.textContent = "コピーしました";
          } catch (_) {
            button.textContent = "コピーできませんでした";
          }
        };
      });
      body().querySelectorAll("[data-refund-bank]").forEach((button) => {
        button.onclick = () => submitRefundBank(button.getAttribute("data-refund-bank"), button);
      });
      bindReceiptEmailControls();
      bindGallery(body());
      return;
    }
  }
  buyerOrderViewMode = orderMode;
  buyerSelectedOrderId = "";
  setSheetMode("orders", orderMode, false);
  title(orderMode === "history" ? "購入履歴" : "注文情報");
  document.getElementById("go-orders-list-back").onclick = closeSheet;
  renderBuyerOrderList(orders, orderMode);
}
function showBuyerOrderLoadError(orderId, orderMode, hasCache) {
  const content = `<div class="go-order-load-error" role="alert"><span>注文情報を読み込めませんでした。</span><button type="button" class="go-bank-textbtn" data-retry-go-orders>再試行</button></div>`;
  body().removeAttribute("aria-busy");
  if (hasCache) {
    body().insertAdjacentHTML("afterbegin", content);
  } else {
    body().innerHTML = content;
  }
  animateBuyerOrderContent();
  body().querySelector("[data-retry-go-orders]")?.addEventListener("click", () => {
    renderMyOrders(orderId, orderMode, true);
  });
}
async function renderMyOrders(orderId = "", orderMode = buyerOrderViewMode, forceRefresh = false) {
  buyerOrderViewMode = orderMode;
  buyerSelectedOrderId = orderId;
  const renderId = ++buyerOrderRenderId;
  const ownerUid = uid();
  setSheetMode("orders", orderMode, !!orderId);
  title(orderId ? "" : orderMode === "history" ? "購入履歴" : "注文情報");
  const cachedOrders = forceRefresh ? null : readBuyerOrderCache(ownerUid, orderMode);
  if (cachedOrders) {
    await paintMyOrders(cachedOrders, orderId, orderMode, renderId, false);
  } else if (document.getElementById("go-bank-modal")?.classList.contains("is-order-page")) {
    body().classList.remove("is-order-content-ready");
    body().setAttribute("aria-busy", "true");
    body().innerHTML = buyerOrderSkeletonHtml(orderMode);
  } else {
    body().innerHTML = `<p class="go-bank-muted">読み込み中…</p>`;
  }
  try {
    const orders = await myOrders(orderId, ownerUid);
    if (renderId !== buyerOrderRenderId || uid() !== ownerUid) return;
    await paintMyOrders(orders, orderId, orderMode, renderId, true);
  } catch (error) {
    console.error("go order read failed", {
      orderId,
      orderMode,
      code: error?.code || "",
      message: error?.message || "",
      error
    });
    if (renderId !== buyerOrderRenderId || uid() !== ownerUid) return;
    showBuyerOrderLoadError(orderId, orderMode, !!cachedOrders);
  }
}
function openOrderStatus(orderId = "") {
  if (!uid()) {
    window.openAuthChoiceModal?.() || window.login?.();
    return;
  }
  const modalEl = document.getElementById("go-bank-modal");
  if (modalEl?.classList.contains("is-order-page")) {
    openBuyerOrderPage(orderId, "active");
    return;
  }
  if (!modalEl?.classList.contains("is-open")) {
    openBuyerOrderPage(orderId, "active");
    return;
  }
  modal(true);
  renderMyOrders(orderId, "active").catch((error) => {
    console.warn("go order status:", error?.code || error);
    window.showToast?.("注文情報を表示できませんでした", "error");
  });
}
function openPurchaseHistory() {
  if (!uid()) {
    window.openAuthChoiceModal?.() || window.login?.();
    return;
  }
  orderHistoryFilter = "all";
  const modalEl = document.getElementById("go-bank-modal");
  if (modalEl?.classList.contains("is-order-page")) {
    openBuyerOrderPage("", "history");
    return;
  }
  if (!modalEl?.classList.contains("is-open")) {
    openBuyerOrderPage("", "history");
    return;
  }
  modal(true);
  renderMyOrders("", "history").catch((error) => {
    console.warn("go order history:", error?.code || error);
    window.showToast?.("購入履歴を表示できませんでした", "error");
  });
}
async function submitRefundBank(orderId, button) {
  if (button.disabled) return;
  const bankName = document.getElementById(`go-refund-bank-${orderId}`)?.value.trim() || "";
  const branchName = document.getElementById(`go-refund-branch-${orderId}`)?.value.trim() || "";
  const accountType = document.getElementById(`go-refund-type-${orderId}`)?.value || "";
  const accountNumber = document.getElementById(`go-refund-number-${orderId}`)?.value.replace(/[^0-9]/g, "") || "";
  const accountHolderKana = document.getElementById(`go-refund-holder-${orderId}`)?.value.trim() || "";
  const error = document.getElementById(`go-refund-error-${orderId}`);
  if (bankName.length > 40 || branchName.length > 40) {
    if (error) error.textContent = "銀行名・支店名は40文字以内で入力してください";
    window.showToast?.("入力内容を確認してください", "error");
    return;
  }
  if (!bankName || !branchName) {
    if (error) error.textContent = "銀行名・支店名を入力してください";
    window.showToast?.("入力内容を確認してください", "error");
    return;
  }
  if (!["ordinary", "checking", "savings"].includes(accountType) || accountNumber.length < 4 || accountNumber.length > 20) {
    if (error) error.textContent = "口座種別と口座番号（4〜20桁）を確認してください";
    window.showToast?.("入力内容を確認してください", "error");
    return;
  }
  if (!katakana(accountHolderKana) || accountHolderKana.length > 40) {
    if (error) error.textContent = "名義カナをカタカナで入力してください";
    window.showToast?.("入力内容を確認してください", "error");
    return;
  }
  button.disabled = true;
  button.textContent = "登録中…";
  try {
    const orderRef = doc(db(), "goOrders", orderId);
    const orderSnap = await getDoc(orderRef);
    const order = orderSnap.exists() ? orderSnap.data() : null;
    if (!order || order.uid !== uid() || order.status !== "refund_pending" || orderPaymentMethod(order) === "paypay") {
      throw new Error("refund_pending only");
    }
    const bankRef = doc(db(), "goOrders", orderId, "private", "refundBank");
    const batch = writeBatch(db());
    batch.set(bankRef, {
      bankName,
      branchName,
      accountType,
      accountNumber,
      accountHolderKana,
      submittedAt: serverTimestamp()
    });
    batch.update(orderRef, {
      refund: { ...(order.refund || {}), bankSubmittedAt: serverTimestamp() },
      updatedAt: serverTimestamp()
    });
    await batch.commit();
    window.showToast?.("返金口座を登録しました", "success");
    await renderMyOrders(orderId, buyerOrderViewMode);
  } catch (error) {
    button.disabled = false;
    button.textContent = "返金口座を登録する";
    const message = document.getElementById(`go-refund-error-${orderId}`);
    if (message) message.textContent = "返金口座を登録できませんでした";
    window.showToast?.("返金口座を登録できませんでした", "error");
  }
}
async function reportOrder(id, button, paymentMethod = "bank_transfer") {
  if (button.disabled) return;
  const isPayPay = paymentMethod === "paypay";
  const paypayLink = document.getElementById("go-paypay-link-" + id)?.value.trim() || "";
  const paypaySenderName = document.getElementById("go-paypay-sender-" + id)?.value.trim() || "";
  const paypayTransactionId = document.getElementById("go-paypay-transaction-" + id)?.value.trim() || "";
  const errorEl = body().querySelector("[data-paypay-report-error]");
  if (isPayPay && !isPayPayUrl(paypayLink)) {
    if (errorEl) errorEl.textContent = "有効なPayPayの送金リンク（URL）を入力してください";
    return;
  }
  button.disabled = true;
  button.textContent = "送信中…";
  try {
    const report = isPayPay ? {
      status: "reported",
      paymentReportedAt: serverTimestamp(),
      paypayLink,
      paypaySenderName,
      paypayTransactionId,
      updatedAt: serverTimestamp()
    } : {
      status: "reported",
      transferReportedAt: serverTimestamp(),
      transferDate: document.getElementById("go-date-" + id)?.value || "",
      transferMemo: document.getElementById("go-memo-" + id)?.value.trim() || "",
      updatedAt: serverTimestamp()
    };
    await updateDoc(doc(db(), "goOrders", id), report);
    clearBuyerOrderCaches(uid());
    await renderMyOrders(id, buyerOrderViewMode);
  } catch (error) {
    button.disabled = false;
    button.textContent = isPayPay ? "PayPayで支払い完了を報告する" : "振込完了を報告する";
    if (errorEl) errorEl.textContent = "報告できませんでした。入金待ちの注文かご確認ください。";
    else button.insertAdjacentHTML("afterend", `<p class="go-bank-error">報告できませんでした。入金待ちの注文かご確認ください。</p>`);
    console.warn(error);
  }
}

function renderShopLoading(preview) {
  checkoutIds = null;
  checkoutOverride = null;
  setSheetMode("shop-loading");
  title(preview?.title || "公式 共同購入");
  const image = preview?.image
    ? `<img class="go-shop-preview-image" src="${esc(preview.image)}" alt="">`
    : "";
  const price = Number(preview?.price) > 0 ? yen(preview.price) : "価格・受付状況を確認中";
  body().innerHTML = `
    <section class="go-shop-loading" role="status" aria-live="polite">
      ${image}
      <strong>${esc(preview?.title || "公式 共同購入")}</strong>
      ${preview?.description ? `<p>${esc(preview.description)}</p>` : ""}
      <span class="go-shop-loading-price">${esc(price)}</span>
      <span class="go-shop-loading-indicator"><i></i> 最新の募集・在庫情報を確認しています</span>
      <span class="go-shop-loading-line"></span>
      <span class="go-shop-loading-line is-short"></span>
    </section>`;
}
function cachedCampaignDate(value) {
  const date = value?.toDate?.() || (value instanceof Date ? value : value ? new Date(value) : null);
  return date && Number.isFinite(date.getTime()) ? date : null;
}
function readCachedCampaign(id) {
  try {
    const cache = JSON.parse(window.sessionStorage.getItem(SHOP_CAMPAIGN_CACHE_KEY) || "null");
    const savedAt = Number(cache?.savedAt);
    if (!Number.isFinite(savedAt) || Date.now() - savedAt > 24 * 60 * 60 * 1000) return null;
    const record = cache.campaigns?.find((item) => item.id === id);
    if (!record?.data || record.data.type !== "official"
      || record.data.deleted === true || record.data.deletedAt) return null;
    return {
      ...record.data,
      startAt: cachedCampaignDate(record.data.startAt),
      endAt: cachedCampaignDate(record.data.endAt)
    };
  } catch (error) {
    console.warn("GO campaign cache could not be read:", error?.name || error);
    return null;
  }
}
function campaignPreviewData(id, preview) {
  const candidate = preview?.campaignData || readCachedCampaign(id)
    || (activeCampaignId === id ? campaign : null);
  return candidate && (id === CAMPAIGN_ID || candidate.type === "official")
    && candidate.deleted !== true && !candidate.deletedAt
    ? candidate
    : null;
}
function renderCampaignLoadFailure(campaignId, preview, error) {
  const message = error?.message?.includes("タイムアウト")
    ? "募集情報の読み込みに時間がかかっています。通信状態をご確認ください。"
    : error?.code === "permission-denied"
      ? "募集情報を読み込む権限がありません。"
      : "募集情報を取得できませんでした。通信状態をご確認ください。";
  const notice = `<section class="go-shop-load-error" role="alert">
    <p>${esc(message)}</p>
    <button type="button" class="go-bank-submit" data-go-campaign-retry>再試行</button>
  </section>`;
  if (campaign) body().insertAdjacentHTML("afterbegin", notice);
  else body().innerHTML = notice;
  body().querySelector("[data-go-campaign-retry]")?.addEventListener("click", () => {
    openSheet(campaignId, preview).catch((retryError) => {
      console.error("GO campaign retry failed", { campaignId, error: retryError });
    });
  });
}
function stopCampaignWatch() {
  campaignSubscriptionGeneration += 1;
  campaignSubscription?.();
  roundSubscription?.();
  campaignSubscription = null;
  roundSubscription = null;
}
function updateGoCampaignUrl(campaignId) {
  const url = new URL(window.location.href);
  if (campaignId) url.searchParams.set("go", campaignId);
  else url.searchParams.delete("go");
  window.history.replaceState(window.history.state, "", url);
}
window.copyGoCampaignLink = async () => {
  if (!activeCampaignId || !campaign || campaign.deleted === true || campaign.deletedAt) {
    window.showToast?.("募集リンクを取得できませんでした", "error");
    return;
  }
  const url = new URL("https://mybias.jp/");
  url.searchParams.set("go", activeCampaignId);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url.href);
    } else {
      const field = document.createElement("textarea");
      field.value = url.href;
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
    window.showToast?.("募集リンクをコピーしました", "success");
  } catch (error) {
    console.error("GO campaign link copy failed", error);
    window.showToast?.("募集リンクをコピーできませんでした", "error");
  }
};
async function openSheet(requestedCampaignId = CAMPAIGN_ID, preview = null) {
  const campaignId = String(requestedCampaignId || CAMPAIGN_ID);
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(campaignId)) {
    window.showToast?.("募集が見つかりません（終了または削除された可能性があります）", "info");
    updateGoCampaignUrl("");
    return;
  }
  updateGoCampaignUrl(campaignId);
  const shareButton = document.getElementById("go-campaign-share");
  if (shareButton) shareButton.hidden = true;
  const requestId = ++campaignSelectionRequest;
  const changedCampaign = activeCampaignId !== campaignId;
  const shouldWatchCampaign = changedCampaign || !campaignSubscription || !roundSubscription;
  const cachedCampaign = campaignPreviewData(campaignId, preview);
  activeCampaignId = campaignId;
  campaign = cachedCampaign;
  if (changedCampaign) {
    roundInventory = null;
    roundInventoryError = "";
  }
  roundInventoryLoading = !hasRoundInventory() && !roundInventoryError;
  if (shareButton && cachedCampaign) {
    shareButton.hidden = !(cachedCampaign.type === "official" || campaignId === CAMPAIGN_ID);
  }
  if (changedCampaign) syncCartForCurrentCampaign();
  if (shouldWatchCampaign && cachedCampaign) watchCampaign(campaignId);
  if (cachedCampaign) {
    applyBanner();
    renderShop();
  } else {
    renderShopLoading(preview);
  }
  modal(true);
  let campaignSnap;
  let timeoutId;
  try {
    campaignSnap = await Promise.race([
      getDoc(doc(db(), "goCampaigns", campaignId)),
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error("募集情報の読み込みがタイムアウトしました")),
          CAMPAIGN_LOAD_TIMEOUT_MS
        );
      })
    ]);
  } catch (error) {
    if (requestId !== campaignSelectionRequest) return;
    console.error("go campaign read failed", { campaignId, error });
    if (!campaign) roundInventoryLoading = false;
    renderCampaignLoadFailure(campaignId, preview, error);
    return;
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
  }
  if (requestId !== campaignSelectionRequest) return;
  if (!campaignSnap.exists()) {
    window.showToast?.("募集が見つかりません（終了または削除された可能性があります）", "info");
    updateGoCampaignUrl("");
    stopCampaignWatch();
    campaign = null;
    modal(false);
    roundInventoryLoading = false;
    return;
  }
  const selectedCampaign = campaignSnap.data() || {};
  if (campaignId !== CAMPAIGN_ID && selectedCampaign.type !== "official") {
    window.showToast?.("募集が見つかりません（終了または削除された可能性があります）", "info");
    updateGoCampaignUrl("");
    stopCampaignWatch();
    campaign = null;
    modal(false);
    roundInventoryLoading = false;
    return;
  }
  if (selectedCampaign.deleted === true || selectedCampaign.deletedAt) {
    window.showToast?.("募集が見つかりません（終了または削除された可能性があります）", "info");
    updateGoCampaignUrl("");
    stopCampaignWatch();
    campaign = null;
    modal(false);
    roundInventoryLoading = false;
    return;
  }
  campaign = selectedCampaign;
  if (shareButton) shareButton.hidden = !(selectedCampaign.type === "official" || campaignId === CAMPAIGN_ID);
  if (shouldWatchCampaign) watchCampaign(campaignId);
  applyBanner();
  renderShop();
}
function closeSheet() {
  const modalEl = document.getElementById("go-bank-modal");
  if (modalEl?.classList.contains("is-order-page") && buyerOrderPageActive) {
    if (buyerOrderPageToken && window.history.state?.__goOrderPageToken === buyerOrderPageToken) {
      window.history.back();
    } else {
      leaveBuyerOrderPage();
    }
    return;
  }
  closeLightbox();
  clearPendingPhotos();
  checkoutIds = null;
  checkoutOverride = null;
  setSheetMode("shop");
  modal(false);
  updateGoCampaignUrl("");
}
let lastOfferKey = "";
function offerKey() {
  return JSON.stringify({
    active: campaignAccepting(),
    recruitmentStatus: campaignStatus(),
    startAt: campaign?.startAt?.toMillis?.() || 0,
    endAt: campaign?.endAt?.toMillis?.() || 0,
    members: offeredMembers().map((member) => [member.id, member.name, Number(member.unitPrice) || 0, productKind(member)]),
    roundBundleRule: campaign?.roundBundleRule || null,
    roundInventory: hasRoundInventory() ? [roundInventory.revision, roundInventory.counts] : null,
    roundInventoryError,
    roundInventoryLoading
  });
}
function refreshOpenCartView() {
  const key = offerKey();
  const changed = key !== lastOfferKey;
  lastOfferKey = key;
  const modalEl = document.getElementById("go-bank-modal");
  if (!modalEl?.classList.contains("is-open")) {
    paintCartBadge();
    return;
  }
  if (!changed) {
    paintCartBadge();
    return;
  }
  if (sheetMode === "shop") renderShop();
  else if (sheetMode === "cart") renderCart();
  else if (sheetMode === "checkout") {
    const recruitmentState = body()?.querySelector("#go-checkout-recruitment-state");
    if (recruitmentState) {
      recruitmentState.innerHTML = `募集状態：<strong>${esc(campaignStatus())}</strong>`;
    }
    const summary = body()?.querySelector(".go-checkout-cart");
    if (summary) {
      summary.innerHTML = `<div class="go-cart-list">${cartLinesHtml(false)}</div>${bundleRequirementsHtml(bundleRequirements(checkoutLines()), true)}${summaryHtml()}<button type="button" class="go-bank-textbtn go-orders-link" id="go-edit-cart">カートを編集する</button>`;
      document.getElementById("go-edit-cart").onclick = () => renderCart();
    }
    syncGoLiquidConfirm();
  } else paintCartBadge();
}
window.openGoBankSheet = openSheet;
window.closeGoBankSheet = closeSheet;
window.openGoOrderStatus = openOrderStatus;
window.openGoPurchaseHistory = openPurchaseHistory;
window.getGoOrderStatusCount = () => activeGoOrderCount;
window.refreshGoOrderStatusCount = refreshGoOrderStatusCount;
window.getGoCartDetail = () => cartDetail();
window.setGoCartQty = (memberId, qty) => setCartQty(memberId, qty);
window.removeGoCartIds = (ids) => {
  const drop = new Set((ids || []).map((id) => String(id)));
  writeStoredCart(readStoredCart().filter((row) => !drop.has(String(row.memberId))));
};
window.openGoCartCheckout = async (memberIds, campaignId) => {
  if (campaignId && campaignId !== activeCampaignId) {
    await openSheet(campaignId);
    if (activeCampaignId !== campaignId || !campaign || campaignDeleted()) return false;
  }
  if (!campaignAccepting()) {
    window.showToast?.(campaignStatusNotice(), "info");
    return false;
  }
  const allow = new Set((memberIds || []).map((id) => String(id || "")).filter(Boolean));
  const lines = cartLines().filter((line) => allow.has(String(line.memberId)));
  if (!lines.length) return false;
  const bundleIssues = bundleRequirements(lines);
  if (bundleIssues.length) {
    window.showToast?.("抱き合わせメンバーをカートに追加してください", "error");
    renderCart();
    return false;
  }
  if (lines.some((line) => !memberAvailable(line.memberId))) {
    window.showToast?.("次の枠待ちの商品を外してからお申し込みください", "info");
    return false;
  }
  if (!uid()) {
    window.openAuthChoiceModal?.() || window.login?.();
    return false;
  }
  checkoutIds = lines.map((line) => String(line.memberId));
  if (!modal(true)) {
    checkoutIds = null;
    return false;
  }
  await openCheckout();
  return true;
};

function progressIndex() {
  const key = campaign?.progressStep || "recruiting";
  const index = PROGRESS_STEPS.findIndex(([id]) => id === key);
  return index < 0 ? 0 : index;
}
function progressHtml() {
  const current = progressIndex();
  const memo = String(campaign?.progressMemo || "").trim();
  const updated = when(campaign?.progressUpdatedAt);
  const descriptions = [
    "参加メンバーとお申し込み内容を確認しています。",
    "お支払いを受け付けています。",
    "参加分の注文が完了しました。",
    "商品を海外から輸送しています。",
    "国内到着後、内容を確認しています。",
    "商品をお届け先へ発送しています。",
    "お取引が完了しました。"
  ];
  const anchors = ["募集", "発送", "完了"];
  const nodePosition = current === 0 ? 0 : (current / (PROGRESS_STEPS.length - 1)) * 100;
  return `<section id="go-progress" class="go-progress" aria-label="進行状況">
    <div class="go-progress-current"><span class="go-progress-eyebrow">現在の状況</span><strong>${esc(PROGRESS_STEPS[current][1])}</strong><p>${esc(memo || descriptions[current])}</p>${updated ? `<small>更新 ${esc(updated)}</small>` : ""}</div>
    <div class="go-progress-track" role="img" aria-label="進行状況バー">
      <span class="go-progress-track-fill" style="width:${nodePosition}%"></span>
      ${PROGRESS_STEPS.map((_, index) => `<span class="go-progress-node${index < current ? " is-done" : index === current ? " is-now" : ""}" style="left:${(index / (PROGRESS_STEPS.length - 1)) * 100}%">${index < current ? "✓" : index === current ? "●" : ""}</span>`).join("")}
    </div>
    <div class="go-progress-anchors">${anchors.map((label) => `<span>${esc(label)}</span>`).join("")}</div>
    <details class="go-progress-timeline"><summary>進行状況の詳細を見る</summary><ol>${PROGRESS_STEPS.map(([, label], index) => {
    const state = index < current ? "is-done" : index === current ? "is-now" : "is-later";
    const note = index === current ? `<p>${esc(memo || descriptions[index])}${memo && updated ? ` · ${esc(updated)}` : ""}</p>` : "";
    return `<li class="${state}"><span aria-hidden="true">${index < current ? "✓" : index === current ? "●" : ""}</span><div><strong>${esc(label)}</strong>${note}</div></li>`;
  }).join("")}</ol></details></section>`;
}
function paintProgress() {
  const current = document.getElementById("go-progress");
  if (!current) return;
  const holder = document.createElement("div");
  holder.innerHTML = progressHtml();
  current.replaceWith(holder.firstElementChild);
}
function applyBanner() {
  if (activeCampaignId !== CAMPAIGN_ID) {
    if (!photoBusy && document.getElementById("go-photo-admin")) {
      syncAdminPhotos(campaign);
      paintAdminPhotos();
    }
    return;
  }
  const banner = document.getElementById("go-bank-banner");
  const text = document.getElementById("go-bank-banner-text");
  if (banner) {
    const deleted = campaignDeleted();
    const show = !deleted && !!campaign && (!!campaign.active || !!campaign.startAt || !!campaign.endAt);
    banner.dataset.deleted = String(deleted);
    banner.classList.toggle("hidden", !show);
    if (text && show) text.textContent = campaignBannerText();
  }
  paintProgress();
  const now = document.getElementById("go-progress-now");
  if (now) now.textContent = "現在：" + PROGRESS_STEPS[progressIndex()][1];
  const cover = document.getElementById("go-bank-banner-cover");
  if (cover) {
    const url = campaignPhotos()[0] || "";
    if (url) {
      cover.src = url;
      cover.alt = (campaign?.title || "公式 共同購入") + "の写真";
      cover.classList.remove("hidden");
    } else {
      cover.removeAttribute("src");
      cover.alt = "";
      cover.classList.add("hidden");
    }
  }
  if (!photoBusy && document.getElementById("go-photo-admin")) {
    syncAdminPhotos(campaign);
    paintAdminPhotos();
  }
}

async function syncCartForCurrentCampaign() {
  const generation = ++cartSyncGeneration;
  const mutationAtStart = cartMutationVersion;
  const ownerUid = cartOwnerUid;
  cartUnsubscribe?.();
  cartUnsubscribe = null;
  cartMemory = null;
  cartMemoryKey = "";
  cartMemoryInvalid = false;
  cartUpdatedAt = 0;
  if (!ownerUid) {
    readStoredCart();
    paintCartBadge();
    return;
  }

  const campaignId = activeCampaignId;
  const userKey = cartStorageKey(ownerUid, campaignId);
  const guestKey = cartStorageKey("", campaignId);
  const cloudCartId = cartDocumentId(campaignId);
  const userCache = readCartStorage(userKey);
  const guestCache = readCartStorage(guestKey);
  let remoteItems = [];
  let remoteUpdatedAt = 0;
  let remoteExists = false;
  try {
    const snap = await getDoc(doc(db(), "users", ownerUid, "goCart", cloudCartId));
    if (snap.exists()) {
      const remote = snap.data() || {};
      if (remote.campaignId === campaignId) {
        remoteItems = normalizeCartItems(remote.items);
        remoteUpdatedAt = Math.max(0, Math.floor(Number(remote.updatedAt) || 0));
        remoteExists = true;
      }
    }
  } catch (error) {
    console.error("GO cart Firestore read failed", { ownerUid, campaignId, error });
    window.showToast?.("クラウドのカートを読み込めませんでした。端末内のデータを確認しています。", "error");
  }
  if (generation !== cartSyncGeneration) return;

  let baseItems;
  if (!remoteExists) {
    baseItems = userCache.items;
  } else if (userCache.exists && userCache.updatedAt === 0) {
    baseItems = mergeCartItems(remoteItems, userCache.items);
  } else if (userCache.updatedAt > remoteUpdatedAt) {
    baseItems = userCache.items;
  } else {
    baseItems = remoteItems;
  }
  const currentItems = cartMutationVersion !== mutationAtStart && cartMemoryKey === userKey
    ? cartMemory
    : baseItems;
  cartMemory = mergeCartItems(guestCache.items, currentItems);
  cartMemoryKey = userKey;
  cartMemoryInvalid = false;
  cartUpdatedAt = Math.max(userCache.updatedAt, remoteUpdatedAt);
  const merged = cartMemory.map((item) => ({ ...item }));
  paintCartBadge();
  const savedToCloud = await writeStoredCart(merged);
  if (generation !== cartSyncGeneration) return;
  if (savedToCloud) {
    try {
      localStorage.removeItem(guestKey);
    } catch (error) {
      console.error("GO guest cart cleanup failed", error);
    }
  }

  cartUnsubscribe = onSnapshot(doc(db(), "users", ownerUid, "goCart", cloudCartId), (snap) => {
    if (generation !== cartSyncGeneration || !snap.exists()) return;
    const remote = snap.data() || {};
    if (remote.campaignId !== campaignId) return;
    const updatedAt = Math.max(0, Math.floor(Number(remote.updatedAt) || 0));
    if (updatedAt <= cartUpdatedAt) return;
    cartUpdatedAt = updatedAt;
    writeStoredCart(remote.items, { localOnly: true, updatedAt });
  }, (error) => {
    console.error("GO cart Firestore subscription failed", { ownerUid, campaignId, error });
    window.showToast?.("カートのクラウド同期が停止しました。", "error");
  });
}

function observeCartAuth() {
  if (cartAuthListenerInstalled) return;
  let auth;
  try {
    auth = getAuth(getApp());
  } catch (error) {
    console.error("GO cart auth initialization failed", error);
    setTimeout(observeCartAuth, 400);
    return;
  }
  cartAuthListenerInstalled = true;
  onAuthStateChanged(auth, (user) => {
    const nextUid = String(user?.uid || "");
    if (cartAuthResolved && nextUid === cartOwnerUid) return;
    if (cartAuthResolved && cartOwnerUid && cartOwnerUid !== nextUid) {
      clearBuyerOrderCaches(cartOwnerUid);
      buyerOrderRenderId++;
    }
    cartAuthResolved = true;
    cartOwnerUid = nextUid;
    buyerOrderCacheOwnerUid = nextUid;
    syncCartForCurrentCampaign();
    refreshGoOrderStatusCount(nextUid).catch((error) => {
      console.warn("GO order count read failed", error?.code || error);
    });
  }, (error) => {
    console.error("GO cart auth state failed", error);
  });
}

let goOrderLinkListenerInstalled = false;
let goOrderLinkOpened = false;
let goOrderLoginPrompted = false;
function openLinkedGoOrder() {
  const orderId = new URLSearchParams(window.location.search).get("goOrder");
  if (!orderId || goOrderLinkOpened || goOrderLinkListenerInstalled) return;
  if (!window.auth) {
    setTimeout(openLinkedGoOrder, 400);
    return;
  }
  goOrderLinkListenerInstalled = true;
  onAuthStateChanged(window.auth, async (user) => {
    if (!user) {
      if (!goOrderLoginPrompted) {
        goOrderLoginPrompted = true;
        window.openAuthChoiceModal?.() || window.login?.();
      }
      return;
    }
    if (goOrderLinkOpened) return;
    goOrderLinkOpened = true;
    modal(true);
    try {
      await renderMyOrders(orderId);
      const card = Array.from(body()?.querySelectorAll("[data-order]") || [])
        .find((element) => element.getAttribute("data-order") === orderId);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        card.classList.add("go-order-highlight");
      }
    } catch (error) {
      console.warn("go order deep link:", error?.code || error);
      window.showToast?.("注文詳細を表示できませんでした", "error");
    }
  }, (error) => console.warn("go order auth state:", error?.code || error));
}

function watchCampaign(id) {
  const generation = ++campaignSubscriptionGeneration;
  campaignSubscription?.();
  roundSubscription?.();
  if (!hasRoundInventory()) {
    roundInventoryLoading = true;
    roundInventoryError = "";
  }
  campaignSubscription = onSnapshot(doc(db(), "goCampaigns", id), (snap) => {
    if (generation !== campaignSubscriptionGeneration || id !== activeCampaignId) return;
    campaign = snap.exists() ? snap.data() : null;
    applyBanner();
    refreshOpenCartView();
    publishCart();
  }, (error) => {
    if (generation !== campaignSubscriptionGeneration) return;
    console.error("go campaign subscription failed", { campaignId: id, error });
  });
  roundSubscription = onSnapshot(doc(db(), "goCampaigns", id, "rounds", "current"), (snap) => {
    if (generation !== campaignSubscriptionGeneration || id !== activeCampaignId) return;
    roundInventory = snap.exists() ? snap.data() : null;
    if (roundInventory && !hasRoundInventory()) {
      roundInventory = null;
      roundInventoryError = "販売状況を取得できませんでした";
      roundInventoryLoading = false;
    } else if (roundInventory) {
      roundInventoryError = "";
      roundInventoryLoading = false;
    }
    refreshOpenCartView();
  }, (error) => {
    if (generation !== campaignSubscriptionGeneration || id !== activeCampaignId) return;
    if (!hasRoundInventory()) roundInventoryError = String(error?.message || "販売状況を取得できませんでした");
    roundInventoryLoading = false;
    console.warn("go round inventory:", error?.code || error);
    refreshOpenCartView();
  });
  loadGoRoundStatus(id);
}

function watchPaymentSettings() {
  if (paymentSettingsUnsubscribe || !db()) return;
  paymentSettingsUnsubscribe = onSnapshot(doc(db(), "settings", "payment"), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    paymentSettings = {
      ...DEFAULT_PAYMENT_SETTINGS,
      bankTransferEnabled: data.bankTransferEnabled !== false,
      bankName: String(data.bankName || ""),
      bankBranch: String(data.bankBranch || ""),
      bankAccountType: String(data.bankAccountType || "普通"),
      bankAccountNumber: String(data.bankAccountNumber || ""),
      bankAccountHolder: String(data.bankAccountHolder || ""),
      bankNote: String(data.bankNote || DEFAULT_PAYMENT_SETTINGS.bankNote),
      paypayEnabled: data.paypayEnabled === true,
      paypayDisplayName: String(data.paypayDisplayName || ""),
      paypayQrUrl: String(data.paypayQrUrl || ""),
      paypayReceiveUrl: String(data.paypayReceiveUrl || ""),
      paypayNote: String(data.paypayNote || DEFAULT_PAYMENT_SETTINGS.paypayNote)
    };
    paymentSettingsLoaded = true;
    paymentSettingsError = "";
    refreshCheckoutPaymentOptions();
    refreshOpenCartView();
    applyBanner();
  }, (error) => {
    console.error("go payment settings subscription failed", error);
    paymentSettings = { ...DEFAULT_PAYMENT_SETTINGS, bankTransferEnabled: false, paypayEnabled: false };
    paymentSettingsLoaded = true;
    paymentSettingsError = String(error?.message || "決済設定を取得できませんでした");
    refreshCheckoutPaymentOptions();
    refreshOpenCartView();
    applyBanner();
  });
}

function subscribe() {
  if (!db() || !onSnapshot) { setTimeout(subscribe, 400); return; }
  observeCartAuth();
  openLinkedGoOrder();
  watchPaymentSettings();
  const requestedCampaignId = new URLSearchParams(window.location.search).get("go")?.trim() || "";
  if (requestedCampaignId) {
    openSheet(requestedCampaignId).catch((error) => {
      console.error("GO campaign deep link failed", { campaignId: requestedCampaignId, error });
    });
  } else {
    watchCampaign(activeCampaignId);
  }
  window.setInterval(() => {
    const text = document.getElementById("go-bank-banner-text");
    if (text && campaign && activeCampaignId === CAMPAIGN_ID) text.textContent = campaignBannerText();
    updateAdminRecruitmentStatus();
    refreshOpenCartView();
    publishCart();
  }, 60 * 1000);
}
async function loadGoRoundStatus(id = activeCampaignId) {
  let timeoutId;
  if (id === activeCampaignId && !hasRoundInventory()) {
    roundInventoryLoading = true;
    roundInventoryError = "";
    refreshOpenCartView();
  }
  try {
    const request = httpsCallable(getFunctions(getApp(), "asia-northeast1"), "getGoRoundStatus")({ campaignId: id });
    const response = await Promise.race([
      request,
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => reject(new Error("販売状況の取得がタイムアウトしました")), ROUND_INVENTORY_TIMEOUT_MS);
      })
    ]);
    if (id !== activeCampaignId) return;
    roundInventory = response.data;
    roundInventoryError = hasRoundInventory() ? "" : "販売状況を取得できませんでした";
    if (roundInventoryError) {
      roundInventory = null;
      roundInventoryLoading = false;
      console.warn("go round status returned invalid inventory data", { campaignId: id });
    } else {
      roundInventoryLoading = false;
    }
  } catch (error) {
    if (id !== activeCampaignId) return;
    if (!hasRoundInventory()) roundInventoryError = String(error?.message || "販売状況を取得できませんでした");
    roundInventoryLoading = false;
    console.warn("go round status initialization:", error?.code || error);
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
  }
  refreshOpenCartView();
}

function memberId(name) { return encodeURIComponent(name); }
function adminBundleMemberNames(id) {
  return [...new Set((document.getElementById(id)?.value || "")
    .split(/[\n,、，]/)
    .map((name) => name.trim())
    .filter(Boolean))];
}
function adminFields() {
  const members = MEMBERS.map((name) => ({
    id: memberId(name),
    name,
    unitPrice: Number(document.getElementById("go-admin-price-" + memberId(name))?.value) || 0
  })).filter((m) => m.unitPrice > 0);
  const selectedMemberIds = [...document.querySelectorAll("[data-go-admin-member]")]
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => checkbox.dataset.goAdminMember);
  const startAt = fromJstDateTimeLocal(document.getElementById("go-admin-start-at")?.value);
  const endAt = fromJstDateTimeLocal(document.getElementById("go-admin-end-at")?.value);
  return {
    active: !!document.getElementById("go-admin-active")?.checked,
    title: document.getElementById("go-admin-title")?.value.trim() || "公式 共同購入",
    notice: (document.getElementById("go-admin-notice")?.value.trim() || "【公式】共同購入 受付中（銀行振込・PayPay対応）")
      .replace(/銀行振込限定/g, "銀行振込・PayPay対応"),
    startAt: startAt ? Timestamp.fromDate(startAt) : null,
    endAt: endAt ? Timestamp.fromDate(endAt) : null,
    paymentDeadlineHours: Number(document.getElementById("go-admin-hours")?.value) || 24,
    termsNote: document.getElementById("go-admin-terms")?.value.trim() || "",
    members,
    selectedMemberIds,
    roundBundleRule: {
      enabled: !!document.getElementById("go-admin-round-bundle-enabled")?.checked,
      targetMembers: adminBundleMemberNames("go-admin-round-bundle-targets"),
      partnerMembers: adminBundleMemberNames("go-admin-round-bundle-partners")
    },
    updatedAt: serverTimestamp()
  };
}
function updateAdminRecruitmentStatus() {
  const status = document.getElementById("go-admin-recruitment-state");
  if (!status) return;
  const startValue = document.getElementById("go-admin-start-at")?.value || "";
  const endValue = document.getElementById("go-admin-end-at")?.value || "";
  const startAt = fromJstDateTimeLocal(startValue);
  const endAt = fromJstDateTimeLocal(endValue);
  if ((startValue && !startAt) || (endValue && !endAt) || (startAt && endAt && startAt >= endAt)) {
    status.textContent = "募集状態：受付日時を確認してください";
    return;
  }
  status.textContent = `募集状態：${goCampaignStatus({
    active: !!document.getElementById("go-admin-active")?.checked,
    startAt,
    endAt
  })}`;
}
async function openAdmin() {
  const dashboard = document.getElementById("admin-section");
  const dashboardOpen = !!(dashboard && !dashboard.classList.contains("hidden"));
  const allowed = (typeof window.isAdmin === "function" && window.isAdmin()) || dashboardOpen;
  if (!allowed) {
    window.showToast?.("管理者のみ開けます", "error");
    return;
  }
  if (!modal(true)) {
    window.showToast?.("銀行振込GOの画面を表示できませんでした", "error");
    return;
  }
  setSheetMode("admin");
  title("共同購入の管理");
  adminOrders = [];
  adminShipping = new Map();
  clickPostSelectedOrderIds = new Set();
  clickPostVisibleOrderIds = [];
  clickPostTrackingPreview = null;
  clickPostTrackingSelectedOrderIds = new Set();
  try {
    const current = campaign || {};
    const price = Object.fromEntries((current.members || []).map((m) => [m.name, m.unitPrice]));
    const selectedMemberIds = Array.isArray(current.selectedMemberIds)
      ? new Set(current.selectedMemberIds.map(String))
      : new Set(MEMBERS.map(memberId));
    const allMembersSelected = MEMBERS.every((name) => selectedMemberIds.has(memberId(name)));
    const bundleRule = goRoundBundleRule(current);
    body().innerHTML = `
    ${current.deleted === true ? `<p class="go-bank-error" role="status">この募集は論理削除済みです。過去の注文履歴を保持するため、購入受付は再開できません。</p>` : ""}
    <label class="go-bank-check"><input id="go-admin-active" type="checkbox" ${current.active && current.deleted !== true ? "checked" : ""} ${current.deleted === true ? "disabled" : ""}>募集を有効にする（オフにすると申込不可）</label>
    <label class="go-bank-label">タイトル</label><input id="go-admin-title" maxlength="80" value="${esc(current.title || "公式 共同購入")}">
    <label class="go-bank-label">バナー文言</label><input id="go-admin-notice" maxlength="80" value="${esc(String(current.notice || "【公式】共同購入 受付中（銀行振込・PayPay対応）").replace(/銀行振込限定/g, "銀行振込・PayPay対応"))}">
    <label class="go-bank-label">受付開始日時（日本時間・未指定なら即時）</label><input id="go-admin-start-at" type="datetime-local" value="${esc(toJstDateTimeLocal(current.startAt))}">
    <label class="go-bank-label">受付終了日時（日本時間・未指定なら無期限）</label><input id="go-admin-end-at" type="datetime-local" value="${esc(toJstDateTimeLocal(current.endAt))}">
    <p id="go-admin-recruitment-state" class="go-bank-muted" role="status">募集状態：${esc(campaignStatus())}</p>
    <p class="go-bank-muted">送料：1〜5個250円、以降5個ごとに250円</p>
    <label class="go-bank-label">支払期限（時間）</label><input id="go-admin-hours" type="number" min="1" max="168" value="${esc(current.paymentDeadlineHours || 24)}">
    <label class="go-bank-label">注意事項</label><textarea id="go-admin-terms" maxlength="400" rows="3">${esc(current.termsNote || "")}</textarea>
    ${adminPhotoSectionHtml()}
    <label class="go-bank-label">募集対象メンバー</label>
    <div class="go-bank-row" style="margin-top:6px">
      <label class="go-bank-check"><input id="go-admin-members-all" type="checkbox" ${allMembersSelected ? "checked" : ""}>全選択</label>
      <button type="button" class="go-bank-copy" data-go-admin-members="none">全解除</button>
    </div>
    ${MEMBERS.map((name) => `<div class="go-bank-row" style="margin-top:6px">
      <label class="go-bank-check" style="flex:1"><input type="checkbox" data-go-admin-member="${esc(memberId(name))}" ${selectedMemberIds.has(memberId(name)) ? "checked" : ""}>${esc(name)}</label>
      <input id="go-admin-price-${esc(memberId(name))}" aria-label="${esc(name)}の単価" type="number" min="0" value="${esc(price[name] || 0)}">
    </div>`).join("")}
    <section class="go-round-bundle-settings" aria-label="3枠目以降の自動抱き合わせ">
      <h3>3枠目以降の自動抱き合わせ</h3>
      <label class="go-bank-check"><input id="go-admin-round-bundle-enabled" type="checkbox" ${bundleRule.enabled ? "checked" : ""}>自動抱き合わせを有効にする</label>
      <label class="go-bank-label" for="go-admin-round-bundle-targets">対象メンバー（改行またはカンマ区切り）</label>
      <textarea id="go-admin-round-bundle-targets" rows="2">${esc(bundleRule.targetMembers.join("\n"))}</textarea>
      <label class="go-bank-label" for="go-admin-round-bundle-partners">抱き合わせ先（いずれか1名以上）</label>
      <textarea id="go-admin-round-bundle-partners" rows="2">${esc(bundleRule.partnerMembers.join("\n"))}</textarea>
      <p class="go-bank-muted">購入済み数が2枠以上の対象メンバーを申し込むと、指定した抱き合わせ先のうち1名以上が同じ注文に必要です。抱き合わせで購入された側は在庫数から減りません。設定がない既存募集もこの初期ルールが適用されます。</p>
    </section>
    <button type="button" class="go-bank-submit" id="go-admin-save">募集を保存</button>
    <p id="go-admin-msg" class="go-bank-error"></p>
    <h3 style="margin:18px 0 6px;font-size:14px">進行状況</h3>
    <p id="go-progress-now" class="go-bank-muted">現在：${esc(PROGRESS_STEPS[progressIndex()][1])}</p>
    <label class="go-bank-label">ひとことメモ（任意）</label>
    <input id="go-progress-memo" maxlength="80" value="${esc(current.progressMemo || "")}" placeholder="例：◯日ごろ到着予定です">
    <div class="go-progress-actions">
      ${PROGRESS_STEPS.map(([id, label]) => `<button type="button" class="go-progress-btn${progressIndex() === PROGRESS_STEPS.findIndex(([key]) => key === id) ? " is-now" : ""}" data-progress="${id}">${esc(label)}</button>`).join("")}
    </div>
    <h3 style="margin:18px 0 6px;font-size:14px">旧決済設定（移行・既存注文用）</h3>
    <p class="go-bank-muted">新規注文では管理画面「共同購入 ＞ 決済設定」の全体設定が優先されます。全体設定が未作成の場合に限り、銀行振込はこの口座情報を移行用フォールバックとして使用します。PayPayは全体設定から有効化してください。</p>
    <p id="go-bank-warn" class="go-bank-error"></p>
    <input id="go-bank-name" placeholder="銀行名" style="margin-top:6px">
    <input id="go-bank-branch" placeholder="支店名" style="margin-top:6px">
    <input id="go-bank-type" placeholder="普通 / 当座" style="margin-top:6px">
    <input id="go-bank-number" placeholder="口座番号" style="margin-top:6px">
    <input id="go-bank-holder" placeholder="口座名義" style="margin-top:6px">
    <button type="button" class="go-bank-submit" id="go-bank-save" style="background:#111827">振込先を保存</button>
    <h3 style="margin:18px 0 6px;font-size:14px">PayPay受取情報</h3>
    <p class="go-bank-muted">このPayPay情報は旧設定です。新規注文の受取情報は全体設定から管理してください。</p>
    <input id="go-paypay-id" maxlength="80" placeholder="PayPay ID" style="margin-top:6px">
    <input id="go-paypay-name" maxlength="80" placeholder="受取側の表示名" style="margin-top:6px">
    <input id="go-paypay-url" type="url" maxlength="1000" placeholder="https://...paypay.ne.jp/..." style="margin-top:6px">
    <button type="button" class="go-bank-copy" id="go-paypay-save" style="margin-top:8px">PayPay受取情報を保存</button>
    <h3 style="margin:18px 0 6px;font-size:14px">応募一覧</h3>
    <p class="go-bank-muted">応募時に自動で「入金待ち」になり、購入者本人だけに振込先を表示します。既存の「確認待ち」は手動で「入金待ち」にすると振込先がコピーされます。</p>
    <input id="go-admin-q" placeholder="注文番号 / 振込名義 / 連絡先">
    <div class="go-bank-row" style="margin-top:8px">
      <select id="go-admin-status"><option value="">すべてのステータス</option>${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select>
      <button type="button" class="go-bank-copy" id="go-admin-refresh">再読込</button>
      <button type="button" class="go-bank-copy" id="go-admin-csv">CSV</button>
    </div>
    ${isGoAdmin() ? `<section class="go-clickpost-tools" aria-label="クリックポストCSV一括登録">
      <label class="go-bank-check"><input id="go-clickpost-select-all" type="checkbox">表示中の発送待ち梱包を全選択</label>
      <p class="go-bank-muted" id="go-clickpost-count">選択 0 件</p>
      <label class="go-bank-label" for="go-clickpost-content">クリックポスト内容品</label>
      <input id="go-clickpost-content" maxlength="80" value="トレカ（共同購入）">
      <label class="go-bank-check"><input id="go-clickpost-mark-created" type="checkbox" checked>CSV出力後に「ラベル作成済み」として記録</label>
      <button type="button" class="go-bank-submit" id="go-admin-clickpost">クリックポストCSV出力</button>
      <p id="go-clickpost-errors" class="go-clickpost-errors" role="status" aria-live="polite"></p>
      <div class="go-clickpost-import">
        <h4>追跡番号の自動取り込み</h4>
        <label class="go-bank-label" for="go-clickpost-history-file">クリックポストご利用履歴CSV</label>
        <input id="go-clickpost-history-file" type="file" accept=".csv,text/csv">
        <label class="go-bank-label" for="go-clickpost-history-text">または履歴画面のテキストを貼り付け</label>
        <textarea id="go-clickpost-history-text" rows="5" placeholder="氏名と12桁の追跡番号が含まれる履歴テキストを貼り付け"></textarea>
        <button type="button" class="go-bank-copy" id="go-clickpost-track-preview" style="margin-top:8px">照合プレビューを作成</button>
        <div id="go-clickpost-track-results" class="go-clickpost-preview" aria-live="polite"></div>
      </div>
    </section>` : ""}
    <div id="go-admin-list"></div>
  `;
    syncAdminPhotos(current);
    bindAdminPhotoControls();
    document.getElementById("go-admin-save").onclick = saveCampaign;
    ["go-admin-active", "go-admin-start-at", "go-admin-end-at"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", updateAdminRecruitmentStatus);
      document.getElementById(id)?.addEventListener("change", updateAdminRecruitmentStatus);
    });
    updateAdminRecruitmentStatus();
    const syncMemberSelection = () => {
      const checkboxes = [...body().querySelectorAll("[data-go-admin-member]")];
      const allToggle = document.getElementById("go-admin-members-all");
      if (allToggle) allToggle.checked = checkboxes.length > 0 && checkboxes.every((checkbox) => checkbox.checked);
    };
    body().querySelectorAll("[data-go-admin-member]").forEach((checkbox) => {
      checkbox.addEventListener("change", syncMemberSelection);
    });
    document.getElementById("go-admin-members-all").onchange = (event) => {
      body().querySelectorAll("[data-go-admin-member]").forEach((checkbox) => {
        checkbox.checked = event.target.checked;
      });
    };
    body().querySelector('[data-go-admin-members="none"]').onclick = () => {
      document.getElementById("go-admin-members-all").checked = false;
      body().querySelectorAll("[data-go-admin-member]").forEach((checkbox) => {
        checkbox.checked = false;
      });
    };
    body().querySelectorAll("[data-progress]").forEach((button) => {
      button.onclick = () => saveProgress(button.getAttribute("data-progress"), button);
    });
    document.getElementById("go-bank-save").onclick = saveBank;
    document.getElementById("go-paypay-save").onclick = savePayPayInfo;
    document.getElementById("go-admin-q").oninput = () => paintAdmin();
    document.getElementById("go-admin-status").onchange = () => paintAdmin();
    document.getElementById("go-admin-refresh").onclick = async () => {
      adminOrders = [];
      try {
        await paintAdmin();
      } catch (error) {
        console.warn("go admin refresh:", error?.code || error);
        window.showToast?.("注文一覧を再読み込みできませんでした", "error");
      }
    };
    document.getElementById("go-admin-csv").onclick = exportCsv;
    const clickPostButton = document.getElementById("go-admin-clickpost");
    if (clickPostButton) clickPostButton.onclick = exportClickPostCsv;
    const clickPostSelectAll = document.getElementById("go-clickpost-select-all");
    if (clickPostSelectAll) clickPostSelectAll.onchange = (event) => {
      clickPostVisibleOrderIds.forEach((id) => {
        if (event.target.checked) clickPostSelectedOrderIds.add(id);
        else clickPostSelectedOrderIds.delete(id);
      });
      syncClickPostSelection();
    };
    const trackingPreviewButton = document.getElementById("go-clickpost-track-preview");
    if (trackingPreviewButton) trackingPreviewButton.onclick = previewClickPostTracking;
  } catch (error) {
    console.warn(error);
    window.showToast?.("銀行振込GOを開けませんでした", "error");
    return;
  }
  try {
    const snap = await getDoc(doc(db(), "goCampaigns", activeCampaignId, "private", "bank"));
    const data = snap.exists() ? snap.data() : {};
    document.getElementById("go-bank-name").value = data.bankName || "";
    document.getElementById("go-bank-branch").value = data.branchName || "";
    document.getElementById("go-bank-type").value = data.accountType || "";
    document.getElementById("go-bank-number").value = data.accountNumber || "";
    document.getElementById("go-bank-holder").value = data.accountHolder || "";
    document.getElementById("go-paypay-id").value = data.paypayId || "";
    document.getElementById("go-paypay-name").value = data.paypayDisplayName || "";
    document.getElementById("go-paypay-url").value = data.paypayReceiveUrl || "";
    const warn = document.getElementById("go-bank-warn");
    if (warn) {
      warn.textContent = data.accountNumber
        ? ""
        : "振込先が未保存です。募集を公開する前に口座情報を保存してください。";
    }
  } catch (error) {
    console.warn(error);
    setError("go-admin-msg", "振込先を読み込めませんでした");
    window.showToast?.("振込先を読み込めませんでした", "error");
  }
  paintAdmin().catch((error) => {
    console.warn(error);
    const list = document.getElementById("go-admin-list");
    if (list) list.textContent = "応募一覧を読み込めませんでした";
    window.showToast?.("応募一覧を読み込めませんでした", "error");
  });
}
async function saveProgress(step, button) {
  const label = (PROGRESS_STEPS.find(([id]) => id === step) || [, step])[1];
  if (!window.confirm(`本当に「${label}」にしますか？`)) return;
  button.disabled = true;
  try {
    await setDoc(doc(db(), "goCampaigns", activeCampaignId), {
      progressStep: step,
      progressMemo: document.getElementById("go-progress-memo")?.value.trim().slice(0, 80) || "",
      progressUpdatedAt: serverTimestamp()
    }, { merge: true });
    window.showToast?.("進行状況を更新しました", "success");
    const now = document.getElementById("go-progress-now");
    if (now) now.textContent = "現在：" + label;
    body()?.querySelectorAll("[data-progress]").forEach((el) => {
      el.classList.toggle("is-now", el.getAttribute("data-progress") === step);
    });
  } catch (error) {
    console.warn(error);
    window.showToast?.("進行状況を更新できませんでした", "error");
  } finally { button.disabled = false; }
}
async function saveCampaign() {
  const button = document.getElementById("go-admin-save");
  button.disabled = true;
  try {
    const fields = adminFields();
    const startAtValue = document.getElementById("go-admin-start-at")?.value || "";
    const endAtValue = document.getElementById("go-admin-end-at")?.value || "";
    if ((startAtValue && !fields.startAt) || (endAtValue && !fields.endAt)
      || (fields.startAt && fields.endAt && fields.startAt.toMillis() >= fields.endAt.toMillis())) {
      setError("go-admin-msg", "受付開始・終了日時を確認してください（終了は開始より後に設定してください）");
      return;
    }
    if (fields.active && !fields.members.some((member) => fields.selectedMemberIds.includes(member.id))) {
      setError("go-admin-msg", "募集を有効にする場合は、単価を設定した募集対象メンバーを1人以上選択してください");
      window.showToast?.("募集対象メンバーを選択してください", "error");
      return;
    }
    if (fields.roundBundleRule.enabled
      && (!fields.roundBundleRule.targetMembers.length || !fields.roundBundleRule.partnerMembers.length)) {
      setError("go-admin-msg", "自動抱き合わせを有効にする場合は、対象メンバーと抱き合わせ先を入力してください");
      return;
    }
    if (fields.active) {
      const bankSnap = await getDoc(doc(db(), "goCampaigns", activeCampaignId, "private", "bank"));
      const bank = bankSnap.exists() ? (bankSnap.data() || {}) : {};
      const number = String(bank.accountNumber || document.getElementById("go-bank-number")?.value || "").trim();
      if (!number) {
        setError("go-admin-msg", "振込先を保存してから募集を公開してください");
        window.showToast?.("振込先未保存のため募集を公開できません", "error");
        return;
      }
    }
    await setDoc(doc(db(), "goCampaigns", activeCampaignId), fields, { merge: true });
    setError("go-admin-msg", "保存しました");
    campaign = { ...campaign, ...fields };
    applyBanner();
    refreshOpenCartView();
  } catch (error) {
    setError("go-admin-msg", "保存できませんでした");
    console.warn(error);
  } finally { button.disabled = false; }
}
async function saveBank() {
  const button = document.getElementById("go-bank-save");
  button.disabled = true;
  try {
    const accountNumber = document.getElementById("go-bank-number").value.trim();
    await setDoc(doc(db(), "goCampaigns", activeCampaignId, "private", "bank"), {
      bankName: document.getElementById("go-bank-name").value.trim(),
      branchName: document.getElementById("go-bank-branch").value.trim(),
      accountType: document.getElementById("go-bank-type").value.trim(),
      accountNumber,
      accountHolder: document.getElementById("go-bank-holder").value.trim(),
      updatedAt: serverTimestamp()
    }, { merge: true });
    setError("go-admin-msg", "振込先を保存しました");
    const warn = document.getElementById("go-bank-warn");
    if (warn) warn.textContent = accountNumber ? "" : "振込先が未保存です。募集を公開する前に口座情報を保存してください。";
  } catch (error) {
    setError("go-admin-msg", "振込先を保存できませんでした");
    console.warn(error);
  } finally { button.disabled = false; }
}
async function savePayPayInfo() {
  const button = document.getElementById("go-paypay-save");
  const paypayId = document.getElementById("go-paypay-id").value.trim();
  const paypayDisplayName = document.getElementById("go-paypay-name").value.trim();
  const paypayReceiveUrl = document.getElementById("go-paypay-url").value.trim();
  if (paypayReceiveUrl && !isPayPayUrl(paypayReceiveUrl)) {
    window.showToast?.("PayPayのHTTPS受取リンクを入力してください", "error");
    return;
  }
  button.disabled = true;
  try {
    await setDoc(doc(db(), "goCampaigns", activeCampaignId, "private", "bank"), {
      paypayId,
      paypayDisplayName,
      paypayReceiveUrl,
      updatedAt: serverTimestamp()
    }, { merge: true });
    window.showToast?.("PayPay受取情報を保存しました", "success");
  } catch (error) {
    console.warn("go PayPay info save failed:", error?.code || error);
    window.showToast?.("PayPay受取情報を保存できませんでした", "error");
  } finally { button.disabled = false; }
}
let adminOrders = [];
let adminShipping = new Map();
let clickPostSelectedOrderIds = new Set();
let clickPostVisibleOrderIds = [];
let clickPostTrackingPreview = null;
let clickPostTrackingSelectedOrderIds = new Set();
async function markRefundPending(orderId, button) {
  const order = adminOrders.find((row) => row.id === orderId);
  if (!order || !PAID_STATUSES.includes(order.status)) {
    window.showToast?.("入金済み注文だけ全額返金へできます", "error");
    return;
  }
  const reasonInput = window.prompt("理由メモ（任意）", "ショップ在庫切れのため");
  if (reasonInput === null) return;
  const reason = reasonInput.trim();
  if (!window.confirm(`入金額 ${yen(order.totalAmount)} を全額返金対象にしますか？`)) return;
  button.disabled = true;
  try {
    await httpsCallable(getFunctions(getApp(), "asia-northeast1"), "updateOfficialGoOrderStatus")({
      orderId,
      status: "refund_pending",
      reason
    });
    order.status = "refund_pending";
    order.refund = { amount: Math.floor(Number(order.totalAmount) || 0), ...(reason ? { reason } : {}) };
    window.showToast?.("返金待ちに変更しました", "success");
    await paintAdmin();
  } catch (_) {
    button.disabled = false;
    window.showToast?.("返金待ちへの変更に失敗しました", "error");
  }
}
async function markRefunded(orderId, button) {
  const order = adminOrders.find((row) => row.id === orderId);
  const confirmText = orderPaymentMethod(order) === "paypay"
    ? "PayPayでの返金が完了したとして、この注文を返金完了にしますか？"
    : "振込完了として返金口座を完全削除しますか？";
  if (!window.confirm(confirmText)) return;
  button.disabled = true;
  try {
    await httpsCallable(getFunctions(getApp(), "asia-northeast1"), "updateOfficialGoOrderStatus")({
      orderId,
      status: "refunded"
    });
    const row = adminOrders.find((item) => item.id === orderId);
    if (row) {
      row.status = "refunded";
      row.refund = {
        ...(row.refund || {}),
        completedAt: new Date(),
        bankDeletedAt: new Date()
      };
    }
    window.showToast?.("返金完了に更新しました", "success");
    await paintAdmin();
  } catch (_) {
    button.disabled = false;
    window.showToast?.("返金完了の更新に失敗しました", "error");
  }
}
function adminReceiptEmailHtml(order) {
  if (!["confirmed", "paid", "preparing", "shipped"].includes(order.status)) return "";
  if (order.receiptEmailSentAt) {
    return `<p class="go-receipt-email-status">入金確認メール送信済み${order.receiptEmailTo ? `：${esc(order.receiptEmailTo)}` : ""} / ${esc(when(order.receiptEmailSentAt))}</p>`;
  }
  const missing = order.receiptEmailError === RECEIPT_EMAIL_MISSING;
  const error = order.receiptEmailError && !missing;
  const statusText = missing
    ? "メアド未登録のため未送信"
    : error
      ? `送信失敗：${esc(order.receiptEmailError)}`
      : order.receiptEmailSendingAt
        ? "入金確認メール送信中"
        : "入金確認メール未送信";
  return `<div class="go-receipt-email-row"><span class="${missing ? "go-receipt-email-missing" : error ? "go-receipt-email-error" : ""}">${statusText}</span><button type="button" class="go-bank-copy" data-receipt-email="${esc(order.id)}">入金確認メールを再送</button></div>`;
}
function clickPostRecipientHtml(order, shipping, {
  selectionId = order.id,
  selectable = true,
  blockedLabel = "同梱保留"
} = {}) {
  const zip = normalizePostalCode(shipping?.zip);
  const address = [shipping?.address1, shipping?.address2].map((part) => String(part || "").trim()).filter(Boolean).join(" ");
  const labelCreated = !!order.shippingLabelCreatedAt;
  const trackingRecorded = !!order.trackingNumber;
  return `<section class="go-clickpost-recipient">
    <div class="go-clickpost-select-row">
      ${labelCreated || trackingRecorded
        ? `<span class="go-bank-status">${labelCreated ? "ラベル作成済み" : "追跡番号登録済み"}</span>`
        : selectable
          ? `<label class="go-bank-check"><input type="checkbox" data-clickpost-select="${esc(selectionId)}" ${clickPostSelectedOrderIds.has(selectionId) ? "checked" : ""}>CSV対象に選択</label>`
          : `<span class="go-bank-status">${esc(blockedLabel)}</span>`}
      <span class="go-bank-muted">${esc(shipping?.name || "氏名未登録")} / ${esc(zip || shipping?.zip || "郵便番号未登録")}</span>
    </div>
    <div class="go-clickpost-copy-row">
      <button type="button" class="go-bank-copy" data-copy-clickpost="${esc(order.id)}:zip">郵便番号をコピー</button>
      <button type="button" class="go-bank-copy" data-copy-clickpost="${esc(order.id)}:name">氏名をコピー</button>
      <button type="button" class="go-bank-copy" data-copy-clickpost="${esc(order.id)}:address">住所をコピー</button>
      <button type="button" class="go-bank-copy" data-copy-clickpost="${esc(order.id)}:contents">内容品をコピー</button>
    </div>
    <div class="go-bank-muted">${esc(address || "住所未登録")}</div>
  </section>`;
}
function syncClickPostSelection() {
  const count = document.getElementById("go-clickpost-count");
  if (count) count.textContent = `選択 ${clickPostSelectedOrderIds.size} 梱包`;
  const selectAll = document.getElementById("go-clickpost-select-all");
  if (selectAll) {
    selectAll.checked = clickPostVisibleOrderIds.length > 0
      && clickPostVisibleOrderIds.every((id) => clickPostSelectedOrderIds.has(id));
    selectAll.indeterminate = !selectAll.checked
      && clickPostVisibleOrderIds.some((id) => clickPostSelectedOrderIds.has(id));
  }
  document.querySelectorAll("[data-clickpost-select]").forEach((input) => {
    input.checked = clickPostSelectedOrderIds.has(input.getAttribute("data-clickpost-select"));
  });
}
async function copyClickPostField(orderId, field, button) {
  if (!isGoAdmin()) {
    window.showToast?.("管理者権限が必要です", "error");
    return;
  }
  const selectedGroup = buildShipmentGroups(adminOrders, adminShipping)
    .find((group) => group.orders.some((order) => order.id === orderId));
  const addressOrder = selectedGroup?.addressOrder || adminOrders.find((order) => order.id === orderId);
  const shipping = adminShipping.get(addressOrder?.id || orderId) || {};
  const content = selectedGroup?.orders.length > 1
    ? clickPostGroupContents(selectedGroup.totalQuantity, selectedGroup.orders.length)
    : document.getElementById("go-clickpost-content")?.value.trim() || "";
  if (field === "contents" && clickPostContentsWidth(content) > 30) {
    window.showToast?.("内容品は全角15文字（半角換算30文字）以内にしてください", "error");
    return;
  }
  const values = {
    zip: normalizePostalCode(shipping.zip),
    name: String(shipping.name || "").trim(),
    address: [shipping.address1, shipping.address2].map((part) => String(part || "").trim()).filter(Boolean).join(" "),
    contents: content
  };
  const value = values[field];
  if (!value) {
    window.showToast?.("コピーする配送先情報がありません", "error");
    return;
  }
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    else {
      const input = document.createElement("textarea");
      input.value = value;
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      let copied = false;
      try {
        input.select();
        copied = document.execCommand("copy");
      } finally {
        input.remove();
      }
      if (!copied) throw new Error("clipboard copy failed");
    }
    window.showToast?.("コピーしました", "success");
    button?.classList.add("is-copied");
    window.setTimeout(() => button?.classList.remove("is-copied"), 900);
  } catch (error) {
    console.warn("go clickpost copy failed:", error);
    window.showToast?.("コピーできませんでした", "error");
  }
}
function syncClickPostTrackingSelection() {
  const button = document.getElementById("go-clickpost-track-save");
  if (button) button.textContent = `選択した${clickPostTrackingSelectedOrderIds.size}梱包を一括保存・発送済みにする`;
  document.querySelectorAll("[data-clickpost-tracking-select]").forEach((input) => {
    input.checked = clickPostTrackingSelectedOrderIds.has(input.getAttribute("data-clickpost-tracking-select"));
  });
}
function renderClickPostTrackingPreview() {
  const host = document.getElementById("go-clickpost-track-results");
  if (!host) return;
  const preview = clickPostTrackingPreview;
  if (!preview) {
    host.innerHTML = "";
    return;
  }
  const matched = preview.matched.map(({ record, trackingNumber, order }) => `
    <label class="go-clickpost-preview-match">
      <input type="checkbox" data-clickpost-tracking-select="${esc(order.shipmentGroupId || order.id)}" checked>
      <span><strong>${esc((order.shipmentOrders || [order]).map((member) => member.orderCode || member.id).join("、"))}</strong> / ${esc(record.name)} / ${esc(trackingNumber)}</span>
    </label>`).join("");
  const unmatched = preview.unmatched.map(({ record, trackingNumber, reason }) => `
    <li>${esc(record.lineNumber ? `行${record.lineNumber}：` : "")}${esc(record.name || "氏名未取得")} / ${esc(trackingNumber || record.trackingNumber || "追跡番号未取得")} — ${esc(reason)}</li>`).join("");
  host.innerHTML = `
    <p class="go-bank-muted">一致 ${preview.matched.length}梱包 / 要確認 ${preview.unmatched.length}件。保存前に対象を確認してください。</p>
    <h5>一致した同梱グループ（自動セット対象）</h5>
    ${matched || `<p class="go-bank-muted">一致する注文はありません。</p>`}
    <button type="button" class="go-bank-submit" id="go-clickpost-track-save" ${preview.matched.length ? "" : "disabled"}>選択した${clickPostTrackingSelectedOrderIds.size}梱包を一括保存・発送済みにする</button>
    ${unmatched ? `<h5>未一致・要確認</h5><ul>${unmatched}</ul>` : ""}
  `;
  host.querySelectorAll("[data-clickpost-tracking-select]").forEach((input) => {
    input.checked = clickPostTrackingSelectedOrderIds.has(input.getAttribute("data-clickpost-tracking-select"));
    input.onchange = () => {
      const id = input.getAttribute("data-clickpost-tracking-select");
      if (input.checked) clickPostTrackingSelectedOrderIds.add(id);
      else clickPostTrackingSelectedOrderIds.delete(id);
      syncClickPostTrackingSelection();
    };
  });
  document.getElementById("go-clickpost-track-save").onclick = saveClickPostTracking;
  syncClickPostTrackingSelection();
}
async function previewClickPostTracking() {
  const button = document.getElementById("go-clickpost-track-preview");
  const host = document.getElementById("go-clickpost-track-results");
  if (!isGoAdmin() || !button || !host) {
    window.showToast?.("管理者権限が必要です", "error");
    return;
  }
  button.disabled = true;
  button.textContent = "照合中…";
  clickPostTrackingPreview = null;
  clickPostTrackingSelectedOrderIds = new Set();
  renderClickPostTrackingPreview();
  try {
    const file = document.getElementById("go-clickpost-history-file")?.files?.[0];
    const pastedText = document.getElementById("go-clickpost-history-text")?.value || "";
    let records;
    if (file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      records = parseClickPostHistoryCsv(decodeClickPostCsvBytes(bytes));
    } else if (pastedText.trim()) records = parseClickPostHistoryText(pastedText);
    else throw new Error("履歴CSVを選択するか、履歴テキストを貼り付けてください");
    if (!records.length) throw new Error("照合できる履歴行が見つかりませんでした");
    if (!adminOrders.length) await paintAdmin();
    await Promise.all(adminOrders.filter((order) => !isShipmentExcluded(order)).map(async (order) => {
      if (adminShipping.has(order.id)) return;
      const snapshot = await getDoc(doc(db(), "goOrders", order.id, "private", "shipping"));
      adminShipping.set(order.id, snapshot.exists() ? snapshot.data() : {});
    }));
    const candidates = buildShipmentGroups(adminOrders, adminShipping)
      .filter((group) => group.orders.every((order) => CLICKPOST_READY_STATUSES.includes(order.status))
        && !group.hasTracking)
      .map((group) => ({
        ...group.latestOrder,
        shipping: adminShipping.get((group.addressOrder || group.latestOrder).id) || {},
        shipmentGroupId: group.id,
        shipmentOrders: group.orders
      }));
    clickPostTrackingPreview = matchClickPostTrackingRows(records, candidates);
    clickPostTrackingSelectedOrderIds = new Set(clickPostTrackingPreview.matched.map(({ order }) => order.shipmentGroupId || order.id));
    renderClickPostTrackingPreview();
  } catch (error) {
    console.error("clickpost tracking preview failed:", error);
    host.innerHTML = `<p class="go-clickpost-errors" role="alert">${esc(error?.message || "追跡番号を照合できませんでした")}</p>`;
    window.showToast?.("追跡番号を照合できませんでした", "error");
  } finally {
    button.disabled = false;
    button.textContent = "照合プレビューを作成";
  }
}
async function saveClickPostTracking() {
  if (!isGoAdmin() || !clickPostTrackingPreview) {
    window.showToast?.("管理者権限が必要です", "error");
    return;
  }
  const selected = clickPostTrackingPreview.matched.filter(({ order }) =>
    clickPostTrackingSelectedOrderIds.has(order.shipmentGroupId || order.id)
  );
  if (!selected.length) {
    window.showToast?.("保存する一致注文を選択してください", "info");
    return;
  }
  const selectedOrderCount = selected.reduce((total, { order }) => total + (order.shipmentOrders || [order]).length, 0);
  if (!window.confirm(`${selected.length}梱包（${selectedOrderCount}件）に追跡番号を登録し、発送済みにします。よろしいですか？`)) return;
  const button = document.getElementById("go-clickpost-track-save");
  if (button) {
    button.disabled = true;
    button.textContent = "保存中…";
  }
  try {
    const snapshot = await getDocs(query(collection(db(), "goOrders"), orderBy("createdAt", "desc"), limit(200)));
    const freshOrders = snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
    const freshShipping = new Map();
    await Promise.all(freshOrders.filter((order) => !isShipmentExcluded(order)).map(async (order) => {
      const shippingSnapshot = await getDoc(doc(db(), "goOrders", order.id, "private", "shipping"));
      freshShipping.set(order.id, shippingSnapshot.exists() ? shippingSnapshot.data() : {});
    }));
    const candidates = buildShipmentGroups(freshOrders, freshShipping)
      .filter((group) => group.orders.every((order) => CLICKPOST_READY_STATUSES.includes(order.status))
        && !group.hasTracking)
      .map((group) => ({
        ...group.latestOrder,
        shipping: freshShipping.get((group.addressOrder || group.latestOrder).id) || {},
        shipmentGroupId: group.id,
        shipmentOrders: group.orders
      }));
    const refreshedPreview = matchClickPostTrackingRows(selected.map(({ record }) => record), candidates);
    if (refreshedPreview.unmatched.length || refreshedPreview.matched.length !== selected.length) {
      throw new Error("注文状態または配送先が照合後に変わりました。再照合してください");
    }
    const refreshedByGroup = new Map(refreshedPreview.matched.map(({ order, trackingNumber }) =>
      [`${order.shipmentGroupId || order.id}|${trackingNumber}`, order]));
    const refreshedSelected = selected.map((match) => {
      const key = `${match.order.shipmentGroupId || match.order.id}|${match.trackingNumber}`;
      const order = refreshedByGroup.get(key);
      if (!order) throw new Error("注文状態または配送先が照合後に変わりました。再照合してください");
      const previousMembers = (match.order.shipmentOrders || [match.order]).map((member) => member.id).sort().join("|");
      const currentMembers = (order.shipmentOrders || [order]).map((member) => member.id).sort().join("|");
      if (previousMembers !== currentMembers) throw new Error("同梱グループが更新されました。再照合してください");
      return { ...match, order };
    });
    const batch = writeBatch(db());
    refreshedSelected.forEach(({ order, trackingNumber }) => {
      (order.shipmentOrders || [order]).forEach((member) => {
        batch.update(doc(db(), "goOrders", member.id), {
          shipmentGroupId: order.shipmentGroupId || order.id,
          trackingNumber,
          status: "shipped",
          shippedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
    });
    await batch.commit();
    adminOrders = freshOrders;
    adminShipping = freshShipping;
    refreshedSelected.forEach(({ order, trackingNumber }) => {
      (order.shipmentOrders || [order]).forEach((member) => {
        const current = adminOrders.find((row) => row.id === member.id);
        if (!current) return;
        current.trackingNumber = trackingNumber;
        current.status = "shipped";
        current.shippedAt = new Date();
      });
    });
    clickPostTrackingPreview = null;
    clickPostTrackingSelectedOrderIds = new Set();
    await paintAdmin();
    renderClickPostTrackingPreview();
    window.showToast?.(`${selected.length}梱包（${selectedOrderCount}件）を発送済みにしました`, "success");
  } catch (error) {
    console.error("clickpost tracking save failed:", error);
    window.showToast?.(error?.message || "追跡番号の保存に失敗しました。注文状態を再読込してください", "error");
    if (button) {
      button.disabled = false;
      button.textContent = "一括保存に失敗しました。再読込して再照合してください";
    }
  }
}
function adminOrderControlsHtml(order, bank, grouped = false) {
  const statusEditable = !["refund_pending", "refunded"].includes(order.status);
  const paid = PAID_STATUSES.includes(order.status);
  const isPayPay = orderPaymentMethod(order) === "paypay";
  const paypayReportText = [
    order.paypayLink ? `送金リンク ${order.paypayLink}` : "",
    order.paypaySenderName ? `PayPay表示名 ${order.paypaySenderName}` : "",
    order.paypayTransactionId ? `取引番号 ${order.paypayTransactionId}` : ""
  ].filter(Boolean).join("\n");
  const statusOptions = Object.entries(STATUS_LABEL)
    .filter(([key]) => !["refund_pending", "refunded"].includes(key) && (!grouped || key !== "shipped"))
    .map(([key, label]) => `<option value="${key}" ${order.status === key ? "selected" : ""}>${esc(label)}</option>`)
    .join("");
  const bankCopy = bank ? [
    `注文番号 ${order.orderCode || ""}`,
    `銀行名 ${bank.bankName || ""}`,
    `支店名 ${bank.branchName || ""}`,
    `口座種別 ${refundBankAccountType(bank.accountType)}`,
    `口座番号 ${bank.accountNumber || ""}`,
    `名義カナ ${bank.accountHolderKana || ""}`
  ].join("\n") : "";
  return `<div class="go-admin-order-info">
    <div class="go-bank-muted">${isPayPay ? "支払い方法：PayPay" : "支払い方法：銀行振込"} / ${esc(order.transferName)} / ${esc(order.contact)} / ${yen(order.totalAmount)}</div>
    ${isPayPay ? `<div class="go-paypay-report">
      <strong>PayPay報告 ${order.paymentReportedAt ? `・${esc(when(order.paymentReportedAt))}` : ""}</strong>
      ${order.paypayLink ? `<div>送金リンク：${isPayPayUrl(order.paypayLink)
        ? `<a href="${esc(order.paypayLink)}" target="_blank" rel="noopener noreferrer">${esc(order.paypayLink)}</a>`
        : esc(order.paypayLink)}</div>` : ""}
      ${order.paypaySenderName ? `<div>表示名：${esc(order.paypaySenderName)}</div>` : ""}
      ${order.paypayTransactionId ? `<div>取引番号：${esc(order.paypayTransactionId)}</div>` : ""}
      ${paypayReportText ? `<button type="button" class="go-bank-copy" data-copy-paypay="${esc(order.id)}">PayPay報告をコピー</button>` : `<span class="go-bank-muted">報告情報なし</span>`}
    </div>` : ""}
    ${adminReceiptEmailHtml(order)}
    ${statusEditable ? `<div class="go-bank-row" style="margin-top:8px">
      <select data-status="${esc(order.id)}">${statusOptions}${grouped && order.status === "shipped" ? `<option value="shipped" selected disabled>${esc(STATUS_LABEL.shipped)}（追跡取込）</option>` : ""}</select>
      <button type="button" class="go-bank-copy" data-save="${esc(order.id)}">更新</button>
    </div>` : ""}
    ${paid ? `<button type="button" class="go-bank-copy" data-refund="${esc(order.id)}" style="margin-top:10px">確保不可・全額返金へ</button>` : ""}
    ${order.status === "refund_pending" ? (isPayPay
      ? `<div class="go-bank-muted" style="margin-top:10px">PayPayへ返金してください。口座登録は不要です。</div>
      <button type="button" class="go-bank-submit" data-refund-complete="${esc(order.id)}" style="margin-top:10px">返金完了にする</button>`
      : `<div class="go-bank-row" style="margin-top:10px"><span class="go-bank-status">${bank ? "入力済み" : "未入力"}</span></div>
      ${bank ? `<div class="go-cancel-policy" style="margin-top:8px"><pre id="go-refund-copy-${esc(order.id)}" style="white-space:pre-wrap;font-family:inherit;margin:0">${esc(bankCopy)}</pre><button type="button" class="go-bank-copy" data-copy-bank="${esc(order.id)}" style="margin-top:8px">返金口座をコピー</button></div>
      <button type="button" class="go-bank-submit" data-refund-complete="${esc(order.id)}" style="margin-top:10px">返金完了にする</button>` : ""}`) : ""}
    ${order.status === "refunded" ? `<div class="go-bank-muted" style="margin-top:8px">全額返金完了：${yen(order.refund?.amount || order.totalAmount)}${order.refund?.completedAt ? ` / ${esc(when(order.refund.completedAt))}` : ""}</div>` : ""}
  </div>`;
}
async function paintAdmin() {
  const list = document.getElementById("go-admin-list");
  if (!list) return;
  const canManageClickPost = isGoAdmin();
  if (!adminOrders.length) {
    const snap = await getDocs(query(collection(db(), "goOrders"), orderBy("createdAt", "desc"), limit(200)));
    adminOrders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  const activeOrders = adminOrders.filter((order) => !isShipmentExcluded(order));
  await Promise.all((canManageClickPost ? activeOrders : []).map(async (order) => {
    if (adminShipping.has(order.id)) return;
    try {
      const snap = await getDoc(doc(db(), "goOrders", order.id, "private", "shipping"));
      adminShipping.set(order.id, snap.exists() ? snap.data() : {});
    } catch (error) {
      console.warn("go clickpost shipping read failed:", order.id, error?.code || error);
      adminShipping.set(order.id, {});
    }
  }));
  const shipmentGroups = buildShipmentGroups(adminOrders, adminShipping);
  const displayedGroups = [
    ...shipmentGroups,
    ...adminOrders.filter(isShipmentExcluded).map((order) => ({
      id: `shipment-${order.id}`,
      orders: [order],
      latestOrder: order,
      items: new Map(),
      totalAmount: Number(order.totalAmount) || 0,
      totalQuantity: (order.items || []).reduce((total, item) => total + (Number(item.qty) || 0), 0),
      hasUnpaid: false,
      hasAddressChanges: false,
      hasExistingShipment: !!(order.trackingNumber || order.shippingLabelCreatedAt)
    }))
  ];
  const q = (document.getElementById("go-admin-q")?.value || "").trim().toLowerCase();
  const status = document.getElementById("go-admin-status")?.value || "";
  const matchesFilter = (order) =>
    (!status || order.status === status)
    && (!q || [order.orderCode, order.transferName, order.contact].join(" ").toLowerCase().includes(q));
  const visibleGroups = displayedGroups.filter((group) => group.orders.some(matchesFilter));
  const readyGroups = shipmentGroups.filter((group) =>
    group.orders.every((order) => CLICKPOST_READY_STATUSES.includes(order.status))
    && !group.hasExistingShipment
  );
  const readyIds = new Set(readyGroups.map((group) => group.id));
  clickPostSelectedOrderIds = new Set([...clickPostSelectedOrderIds].filter((id) => readyIds.has(id)));
  clickPostVisibleOrderIds = canManageClickPost
    ? readyGroups.filter((group) => group.orders.some(matchesFilter)).map((group) => group.id)
    : [];
  const rows = visibleGroups.flatMap((group) => group.orders);
  const refundBanks = new Map();
  await Promise.all(rows.filter((order) => order.status === "refund_pending" && orderPaymentMethod(order) !== "paypay").map(async (order) => {
    refundBanks.set(order.id, await loadRefundBank(order.id));
  }));
  list.innerHTML = visibleGroups.map((group) => {
    const latestOrder = group.latestOrder;
    const selectable = group.orders.every((order) => CLICKPOST_READY_STATUSES.includes(order.status))
      && !group.hasExistingShipment;
    const shipmentContent = canManageClickPost && group.orders.some((order) => CLICKPOST_READY_STATUSES.includes(order.status))
      ? clickPostRecipientHtml(latestOrder, adminShipping.get((group.addressOrder || latestOrder).id), {
        selectionId: group.id,
        selectable,
        blockedLabel: group.hasUnpaid
          ? "未入金あり（同梱保留）"
          : group.hasTracking
            ? "追跡番号登録済み"
            : group.hasExistingShipment
              ? "ラベル作成済み（再出力不可）"
              : "同梱保留"
      })
      : "";
    if (group.orders.length > 1) {
      const items = [...group.items].map(([name, qty]) => `${esc(name)}×${esc(qty)}`).join("、");
      return `<article class="go-bank-card go-shipment-group">
        <div class="go-shipment-group-heading">
          <strong>${group.isManual ? "手動同梱グループ" : "同梱発送グループ"}</strong>
          <span class="go-bank-status">同梱（${group.orders.length}件・合計${esc(group.totalQuantity)}枚 / ${yen(group.totalAmount)}）</span>
        </div>
        ${group.hasUnpaid ? `<p class="go-shipment-warning">未入金あり（同梱保留）</p>` : ""}
        ${group.hasAddressChanges ? `<p class="go-shipment-warning">住所変更あり。採用する届け先を確認してください。</p>` : ""}
        <p class="go-bank-muted">${items}</p>
        ${shipmentContent}
        <div class="go-shipment-orders">${group.orders.slice().reverse().map((order) => `
          <details class="go-admin-order">
            <summary><strong>${esc(order.orderCode || order.id)}</strong><span class="go-bank-status">${esc(STATUS_LABEL[order.status] || order.status)}</span></summary>
            <div class="go-admin-order-detail">
              <p class="go-bank-muted">${(order.items || []).map((item) => `${esc(item.memberName)}×${esc(item.qty)}`).join("、")} / ${yen(order.totalAmount)}</p>
              ${adminOrderControlsHtml(order, refundBanks.get(order.id), true)}
            </div>
          </details>`).join("")}</div>
      </article>`;
    }
    const order = group.orders[0];
    return `<article class="go-bank-card">
      <div style="display:flex;justify-content:space-between;gap:8px"><strong>${esc(order.orderCode)}</strong><span class="go-bank-status">${esc(STATUS_LABEL[order.status] || "")}</span></div>
      <div class="go-bank-muted">${orderPaymentMethod(order) === "paypay" ? "PayPay" : "銀行振込"} / ${esc(order.transferName)} / ${esc(order.contact)} / ${yen(order.totalAmount)}</div>
      ${shipmentContent}
      ${adminOrderControlsHtml(order, refundBanks.get(order.id))}
    </article>`;
  }).join("") || `<p class="go-bank-muted">該当する応募はありません。</p>`;
  list.querySelectorAll("[data-copy-paypay]").forEach((button) => {
    button.onclick = async () => {
      const order = adminOrders.find((row) => row.id === button.getAttribute("data-copy-paypay"));
      if (!order) return;
      const text = [
        `注文番号 ${order.orderCode || order.id}`,
        order.paypayLink ? `送金リンク ${order.paypayLink}` : "",
        order.paypaySenderName ? `PayPay表示名 ${order.paypaySenderName}` : "",
        order.paypayTransactionId ? `取引番号 ${order.paypayTransactionId}` : ""
      ].filter(Boolean).join("\n");
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = "コピーしました";
      } catch (_) {
        window.showToast?.("PayPay報告をコピーできませんでした", "error");
      }
    };
  });
  list.querySelectorAll("[data-clickpost-select]").forEach((input) => {
    input.onchange = () => {
      const id = input.getAttribute("data-clickpost-select");
      if (input.checked) clickPostSelectedOrderIds.add(id);
      else clickPostSelectedOrderIds.delete(id);
      syncClickPostSelection();
    };
  });
  list.querySelectorAll("[data-copy-clickpost]").forEach((button) => {
    button.onclick = () => {
      const [id, field] = button.getAttribute("data-copy-clickpost").split(":");
      copyClickPostField(id, field, button);
    };
  });
  syncClickPostSelection();
  list.querySelectorAll("[data-save]").forEach((button) => {
    button.onclick = async () => {
      const id = button.getAttribute("data-save");
      const next = list.querySelector(`[data-status="${id}"]`).value;
      const row = adminOrders.find((order) => order.id === id);
      if (!row) return;
      if (next === "shipped" && button.closest(".go-shipment-group")) {
        window.showToast?.("同梱注文はクリックポスト追跡番号の一括取込で発送済みにしてください", "error");
        return;
      }
      if (next === "cancelled" && PAID_STATUSES.includes(row.status)) {
        window.showToast?.("入金済み注文は購入者都合のキャンセルにはできません", "error");
        return;
      }
      if (!window.confirm(next === "cancelled" ? "未入金注文をキャンセルしますか？返金手続きはありません。" : "注文ステータスを更新しますか？")) return;
      button.disabled = true;
      try {
        await httpsCallable(getFunctions(getApp(), "asia-northeast1"), "updateOfficialGoOrderStatus")({
          orderId: id,
          status: next
        });
        row.status = next;
        button.textContent = "更新しました";
        paintAdmin().catch((error) => {
          console.warn("go admin list refresh after status update failed:", error);
          window.showToast?.("注文一覧を更新できませんでした", "error");
        });
      } catch (error) {
        button.disabled = false;
        button.textContent = "失敗";
        console.warn(error);
      }
    };
  });
  list.querySelectorAll("[data-copy-bank]").forEach((button) => {
    button.onclick = async () => {
      const id = button.getAttribute("data-copy-bank");
      const text = document.getElementById(`go-refund-copy-${id}`)?.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = "コピーしました";
      } catch (_) {
        window.showToast?.("コピーできませんでした", "error");
      }
    };
  });
  list.querySelectorAll("[data-refund]").forEach((button) => {
    button.onclick = () => markRefundPending(button.getAttribute("data-refund"), button);
  });
  list.querySelectorAll("[data-refund-complete]").forEach((button) => {
    button.onclick = () => markRefunded(button.getAttribute("data-refund-complete"), button);
  });
  list.querySelectorAll("[data-receipt-email]").forEach((button) => {
    button.onclick = () => resendGoReceiptEmail(button.getAttribute("data-receipt-email"), button);
  });
}
async function resendGoReceiptEmail(orderId, button) {
  const order = adminOrders.find((row) => row.id === orderId);
  if (!order || order.receiptEmailSentAt) return;
  button.disabled = true;
  button.textContent = "送信中…";
  try {
    const send = httpsCallable(getFunctions(getApp(), "asia-northeast1"), "resendGoReceiptEmail");
    const result = (await send({ orderId })).data || {};
    if (result.status === "sent") {
      order.receiptEmailSentAt = new Date();
      order.receiptEmailTo = result.to || "";
      delete order.receiptEmailError;
      window.triggerHaptic?.("light");
      window.showToast?.("入金確認メールを送信しました", "success");
    } else if (result.status === "missing_email") {
      order.receiptEmailError = RECEIPT_EMAIL_MISSING;
      window.showToast?.("メールアドレスが未登録です。購入者に登録を依頼してください。", "error");
    } else if (result.status === "in_progress") {
      window.showToast?.("入金確認メールを送信中です。少し待って再読み込みしてください。", "info");
    } else if (result.status === "already_sent") {
      order.receiptEmailSentAt = new Date();
      order.receiptEmailTo = result.to || order.receiptEmailTo;
      window.showToast?.("この注文のメールは送信済みです", "info");
    } else {
      order.receiptEmailError = result.error || "送信に失敗しました";
      window.showToast?.("入金確認メールを送信できませんでした", "error");
    }
    await paintAdmin();
  } catch (error) {
    console.warn("go receipt resend:", error?.code || error);
    button.disabled = false;
    button.textContent = "入金確認メールを再送";
    window.showToast?.("入金確認メールを再送できませんでした", "error");
  }
}
function clickPostErrorText(errors) {
  const listed = errors.slice(0, 12).map(({ order, reason }) => `${order.orderCode || order.id}: ${reason}`);
  if (errors.length > listed.length) listed.push(`ほか ${errors.length - listed.length} 件`);
  return listed.join("\n");
}
async function exportClickPostCsv() {
  const button = document.getElementById("go-admin-clickpost");
  const warning = document.getElementById("go-clickpost-errors");
  if (!button || !isGoAdmin()) {
    window.showToast?.("管理者権限が必要です", "error");
    return;
  }
  if (warning) warning.textContent = "";
  const selectedIds = new Set(clickPostSelectedOrderIds);
  if (!selectedIds.size) {
    window.showToast?.("発送待ち注文を選択してください", "info");
    return;
  }
  let selectedGroups;
  button.disabled = true;
  button.textContent = "注文状態を確認中…";
  try {
    const snapshot = await getDocs(query(collection(db(), "goOrders"), orderBy("createdAt", "desc"), limit(200)));
    adminOrders = snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
    adminShipping = new Map();
    await Promise.all(adminOrders.filter((order) => !isShipmentExcluded(order)).map(async (order) => {
      const shippingSnapshot = await getDoc(doc(db(), "goOrders", order.id, "private", "shipping"));
      adminShipping.set(order.id, shippingSnapshot.exists() ? shippingSnapshot.data() : {});
    }));
    selectedGroups = buildShipmentGroups(adminOrders, adminShipping)
      .filter((group) => selectedIds.has(group.id));
  } catch (error) {
    console.error("clickpost order refresh failed:", error);
    if (warning) warning.textContent = "注文・配送先を最新状態に更新できませんでした。CSVは出力していません。";
    window.showToast?.("注文状態を再確認できませんでした。再読込してください", "error");
    button.disabled = false;
    button.textContent = "クリックポストCSV出力";
    return;
  }
  button.disabled = false;
  button.textContent = "クリックポストCSV出力";
  if (!selectedGroups.length) {
    window.showToast?.("同梱グループを再読込してから選択してください", "error");
    return;
  }
  const currentGroups = selectedGroups;
  const validGroups = [];
  const recipients = [];
  const errors = [];
  for (const group of currentGroups) {
    const order = group.latestOrder;
    if (group.orders.some((member) => ["pending", "awaiting_payment", "reported"].includes(member.status))) {
      errors.push({ order, reason: "未入金あり（同梱保留）" });
      continue;
    }
    if (!group.orders.every((member) => CLICKPOST_READY_STATUSES.includes(member.status))) {
      errors.push({ order, reason: "グループ内の全注文が発送可能な入金確認済みではありません" });
      continue;
    }
    if (group.hasExistingShipment) {
      errors.push({ order, reason: "ラベル作成済みまたは追跡番号登録済みの注文が含まれています" });
      continue;
    }
    const contents = group.orders.length > 1
      ? clickPostGroupContents(group.totalQuantity, group.orders.length)
      : document.getElementById("go-clickpost-content")?.value.trim() || "";
    const result = prepareClickPostRecipient(adminShipping.get((group.addressOrder || order).id), contents);
    if (result.error) errors.push({ order, reason: result.error });
    else {
      validGroups.push(group);
      recipients.push(result.recipient);
    }
  }
  if (warning) warning.textContent = errors.length
    ? `出力対象から除外する注文:\n${clickPostErrorText(errors)}`
    : "";
  if (!validGroups.length) {
    window.showToast?.("出力できる配送先がありません。警告を確認してください", "error");
    return;
  }
  const orderCount = validGroups.reduce((total, group) => total + group.orders.length, 0);
  if (errors.length && !window.confirm(`${errors.length}梱包は未入金または住所などに不備があるため除外します。\n${clickPostErrorText(errors)}\n\n有効な${validGroups.length}梱包だけ出力しますか？`)) return;
  const fileCount = Math.ceil(validGroups.length / 40);
  if (fileCount > 1 && !window.confirm(`${validGroups.length}梱包を${fileCount}個のCSV（1ファイル最大40件）に分割してダウンロードします。続行しますか？`)) return;

  button.disabled = true;
  button.textContent = "作成中…";
  let downloadStarted = false;
  try {
    const files = [];
    const chunks = chunkClickPostRecipients(recipients);
    for (const chunk of chunks) {
      const csv = clickPostCsvText(chunk);
      files.push(await encodeWindows31J(csv));
    }
    const date = new Date().toISOString().slice(0, 10);
    files.forEach((bytes, index) => {
      const blob = new Blob([bytes], { type: "text/csv;charset=Shift_JIS" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `clickpost-${date}${fileCount > 1 ? `-${index + 1}` : ""}.csv`;
      document.body.appendChild(link);
      link.click();
      downloadStarted = true;
      window.setTimeout(() => {
        URL.revokeObjectURL(link.href);
        link.remove();
      }, 1000);
    });
    if (document.getElementById("go-clickpost-mark-created")?.checked) {
      let batch = writeBatch(db());
      let writes = 1;
      const createdAt = serverTimestamp();
      const batchId = `cp-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      batch.set(doc(db(), "goClickPostBatches", batchId), {
        batchId,
        fileName: `clickpost-${new Date().toISOString().slice(0, 10)}.csv`,
        campaignId: activeCampaignId,
        shipmentGroupIds: validGroups.map((group) => group.id),
        orderCount: validGroups.reduce((total, group) => total + group.orders.length, 0),
        packageCount: validGroups.length,
        createdAt
      });
      for (const group of validGroups) {
        for (const order of group.orders) {
          if (writes >= 450) {
            await batch.commit();
            batch = writeBatch(db());
            writes = 0;
          }
          batch.update(doc(db(), "goOrders", order.id), {
            shipmentGroupId: group.id,
            csvExportedAt: createdAt,
            csvExportBatchId: batchId,
            shippingLabelCreatedAt: createdAt,
            shippingLabelMemo: "クリックポストCSV出力",
            updatedAt: serverTimestamp()
          });
          writes += 1;
        }
      }
      await batch.commit();
      validGroups.forEach((group) => group.orders.forEach((order) => {
        order.shippingLabelCreatedAt = new Date();
        order.shippingLabelMemo = "クリックポストCSV出力";
        clickPostSelectedOrderIds.delete(group.id);
      }));
      if (warning && errors.length) warning.textContent += "\nラベル作成済みとして記録しました。";
      await paintAdmin();
    }
    window.showToast?.(`${validGroups.length}梱包（${orderCount}件）分のクリックポストCSVを作成しました`, "success");
  } catch (error) {
    console.error("clickpost CSV export failed:", error);
    const message = downloadStarted
      ? "CSVのダウンロードを開始しましたが、ラベル作成済みの記録に失敗しました。二重出力・発送を避けるため、注文一覧を再読込して状態を確認してください。"
      : error?.message || "CSVを作成できませんでした。";
    if (warning) warning.textContent = message;
    window.showToast?.(downloadStarted ? "CSV出力後のラベル記録に失敗しました" : "クリックポストCSVを作成できませんでした", "error");
  } finally {
    button.disabled = false;
    button.textContent = "クリックポストCSV出力";
  }
}
async function exportCsv() {
  const button = document.getElementById("go-admin-csv");
  button.disabled = true;
  button.textContent = "作成中…";
  try {
    if (!adminOrders.length) await paintAdmin();
    const lines = [["注文番号", "ステータス", "金額", "送料", "振込名義", "連絡先", "氏名", "フリガナ", "郵便番号", "住所", "建物", "電話", "内容"]];
    for (const order of adminOrders) {
      let ship = {};
      try {
        const snap = await getDoc(doc(db(), "goOrders", order.id, "private", "shipping"));
        ship = snap.exists() ? snap.data() : {};
      } catch (_) { ship = {}; }
      lines.push([
        order.orderCode, STATUS_LABEL[order.status] || order.status, order.totalAmount, order.shippingFee,
        order.transferName, order.contact, ship.name, ship.kana, ship.zip, ship.address1, ship.address2, ship.phone,
        (order.items || []).map((item) => `${item.memberName}x${item.qty}`).join(" ")
      ]);
    }
    const csv = lines.map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "go-orders.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  } finally {
    button.disabled = false;
    button.textContent = "CSV";
  }
}
window.openGoBankAdmin = () => {
  window.location.href = "./go-admin.html";
};

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", subscribe);
else subscribe();
document.getElementById("go-bank-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "go-bank-modal") closeSheet();
});
window.addEventListener("popstate", (event) => {
  if (buyerOrderPageToken && event.state?.__goOrderPageToken === buyerOrderPageToken) {
    presentBuyerOrderPage(
      event.state?.__goOrderPageOrderId || "",
      event.state?.__goOrderPageMode || buyerOrderPageMode,
      false
    );
  } else if (buyerOrderPageActive) {
    leaveBuyerOrderPage();
  }
});
const goBody = document.getElementById("go-bank-body");
function goAddButtonFrom(event) {
  const target = event.target;
  if (!target || typeof target.closest !== "function") return null;
  return target.closest("[data-add-cart]");
}
goBody?.addEventListener("click", (event) => {
  const button = goAddButtonFrom(event);
  if (!button) return;
  event.preventDefault();
  addToCartFromButton(button);
});
let goAddTouch = null;
goBody?.addEventListener("touchstart", (event) => {
  const button = goAddButtonFrom(event);
  const point = event.changedTouches?.[0];
  goAddTouch = button && point ? { x: point.clientX, y: point.clientY, id: button.getAttribute("data-add-cart") } : null;
}, { passive: true });
goBody?.addEventListener("touchend", (event) => {
  const button = goAddButtonFrom(event);
  const point = event.changedTouches?.[0];
  const start = goAddTouch;
  goAddTouch = null;
  if (!button || !point || !start || start.id !== button.getAttribute("data-add-cart")) return;
  if (Math.abs(point.clientX - start.x) > 12 || Math.abs(point.clientY - start.y) > 12) return;
  event.preventDefault();
  addToCartFromButton(button);
});
paintCartBadge();
