import { Timestamp, onSnapshot, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, runTransaction, deleteField, query, where, orderBy, limit, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL, deleteObject } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-storage.js";

const CAMPAIGN_ID = "official";
const STATUS_LABEL = {
  pending: "確認待ち",
  awaiting_payment: "入金待ち",
  reported: "振込報告済み",
  confirmed: "入金確認済み",
  paid: "入金確認済み",
  preparing: "発送準備中",
  shipped: "発送済み",
  cancelled: "キャンセル",
  refund_pending: "返金待ち",
  refunded: "返金完了"
};
const MEMBERS = ["ウォニ", "ミンジュ", "イロハ", "モカ", "ユナ"];
const REFUND_TRANSFER_FEE = 220;
const RECEIPT_EMAIL_MISSING = "メールアドレス未登録";
const CHECKOUT_SHIPPING_TIMEOUT_MS = 15000;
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
let submitting = false;
const CART_KEY = "mybias_go_cart_official";
const QTY_MAX = 20;
let sheetMode = "shop";
let checkoutIds = null;
let cartMemory = null;
let cartMemoryKey = "";
let cartMemoryInvalid = false;
let cartAuthResolved = false;
let cartOwnerUid = "";
let cartAuthListenerInstalled = false;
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

function db() { return window.db; }
function storage() { return getStorage(getApp()); }
function uid() { return window.currentUser?.uid || window.auth?.currentUser?.uid || ""; }
function authEmail() { return String(window.auth?.currentUser?.email || window.currentUser?.email || "").trim(); }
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
function katakana(value) { return /^[ァ-ヶー\s　]+$/.test(String(value || "").trim()); }
function zipOk(value) { return /^\d{3}-?\d{4}$/.test(String(value || "").trim()); }
function code() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return "GO-" + Array.from(bytes, (n) => alphabet[n % alphabet.length]).join("");
}
function deadlineDate(hours) {
  const h = Math.min(168, Math.max(1, Number(hours) || 48));
  return new Date(Date.now() + h * 60 * 60 * 1000);
}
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
  el.classList.toggle("is-open", !!open);
  el.setAttribute("aria-hidden", open ? "false" : "true");
  if (open) {
    el.style.setProperty("display", "flex", "important");
    el.style.setProperty("position", "fixed", "important");
    el.style.setProperty("inset", "0", "important");
    el.style.setProperty("z-index", "1000008", "important");
    el.style.setProperty("align-items", "flex-end", "important");
    el.style.setProperty("justify-content", "center", "important");
    el.style.setProperty("background", "rgba(17, 24, 39, .45)", "important");
  } else {
    ["display", "position", "inset", "z-index", "align-items", "justify-content", "background"].forEach((key) => el.style.removeProperty(key));
  }
  document.body.style.overflow = open ? "hidden" : "";
  return true;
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
    .filter((m) => m.id);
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
function cartStorageKey(ownerUid = cartAuthResolved ? cartOwnerUid : "") {
  return ownerUid ? `${CART_KEY}:user:${encodeURIComponent(ownerUid)}` : CART_KEY;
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
    return { items: normalizeCartItems(items), exists: true, invalid: false };
  } catch (error) {
    console.error("GO cart JSON parse failed", { key, error });
    return { items: [], exists: true, invalid: true };
  }
}
function loadCartForCurrentOwner() {
  const key = cartStorageKey();
  const saved = readCartStorage(key);
  if (saved.exists || saved.invalid || key === CART_KEY) return { key, ...saved };

  const legacy = readCartStorage(CART_KEY);
  if (!legacy.exists || legacy.invalid) return { key, ...legacy };
  try {
    localStorage.setItem(key, JSON.stringify({
      campaignId: CAMPAIGN_ID,
      items: legacy.items
    }));
    localStorage.removeItem(CART_KEY);
  } catch (error) {
    console.error("GO cart migration failed", { key, error });
  }
  return { key, ...legacy };
}
function readStoredCart() {
  const key = cartStorageKey();
  if (cartMemory && cartMemoryKey === key) return cartMemory.map((item) => ({ ...item }));
  const saved = loadCartForCurrentOwner();
  cartMemory = saved.items;
  cartMemoryKey = saved.key;
  cartMemoryInvalid = saved.invalid;
  return cartMemory.map((item) => ({ ...item }));
}
function writeStoredCart(items) {
  const key = cartStorageKey();
  cartMemory = normalizeCartItems(items);
  cartMemoryKey = key;
  cartMemoryInvalid = false;
  try {
    localStorage.setItem(key, JSON.stringify({
      campaignId: CAMPAIGN_ID,
      items: cartMemory.map((item) => ({ memberId: item.memberId, qty: item.qty }))
    }));
  } catch (error) {
    console.error("GO cart storage write failed", { key, error });
  }
  paintCartBadge();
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
      unitPrice: Number(member.unitPrice) || 0
    });
  });
  return merged.filter((line) => line.qty > 0);
}
function cartCount() {
  return cartLines().reduce((sum, line) => sum + line.qty, 0);
}
function checkoutLines() {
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
    active: !!campaign?.active,
    campaignId: CAMPAIGN_ID,
    title: campaign?.title || "公式 共同購入",
    shippingFee: Number(campaign?.shippingFee) || 0,
    photo: campaignPhotos()[0] || "",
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
  const badge = document.getElementById("go-bank-cart-count");
  const btn = document.getElementById("go-bank-cart-btn");
  if (badge) badge.textContent = String(count);
  const navCount = document.getElementById("nav-cart-count");
  if (navCount) {
    navCount.hidden = count < 1;
    navCount.textContent = count > 99 ? "99+" : String(count);
  }
  if (btn) {
    btn.hidden = sheetMode === "admin" || sheetMode === "done";
    btn.setAttribute("aria-label", count ? `カート ${count}点` : "カート");
  }
  publishCart();
}
function setSheetMode(mode) {
  sheetMode = mode;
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
function flashAddButton(button, text, ok) {
  if (!button) return;
  button.textContent = text;
  button.classList.toggle("is-added", !!ok);
  button.classList.toggle("is-failed", !ok);
  const token = String(Date.now());
  button.dataset.addFlash = token;
  window.setTimeout(() => {
    if (!button.isConnected || button.dataset.addFlash !== token) return;
    button.textContent = "カートに入れる";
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
  const current = cartLines().find((line) => line.memberId === String(member.id))?.qty || 0;
  const add = draftOf(member.id);
  if (current >= QTY_MAX) {
    flashAddButton(button, "最大20点です", false);
    goToast("この商品はカートに最大20点までです", "info");
    return;
  }
  const next = Math.min(QTY_MAX, current + add);
  if (!setCartQty(member.id, next)) {
    flashAddButton(button, "追加できません", false);
    goToast("カートに追加できませんでした", "error");
    return;
  }
  goToast(current + add > QTY_MAX ? "カートに追加しました（最大20点）" : "カートに追加しました", "success");
  renderShop();
  const again = body()?.querySelector(`[data-add-cart="${CSS.escape(String(member.id))}"]`);
  flashAddButton(again, "追加しました", true);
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
function totals() {
  const items = selectedItems();
  const goods = items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
  const shippingFee = items.length ? Number(campaign?.shippingFee) || 0 : 0;
  return { items, goods, shippingFee, total: goods + shippingFee };
}
function summaryHtml() {
  const t = totals();
  if (!t.items.length) return `<div id="go-total" class="go-bank-total">カートは空です</div>`;
  return `<div id="go-total" class="go-cart-summary">
    <div><span>小計</span><strong>${yen(t.goods)}</strong></div>
    <div><span>送料</span><strong>${yen(t.shippingFee)}</strong></div>
    <div class="go-cart-summary-total"><span>合計</span><strong>${yen(t.total)}</strong></div>
  </div>`;
}
function paintTotal() {
  const box = document.getElementById("go-total");
  if (!box) return;
  const holder = document.createElement("div");
  holder.innerHTML = summaryHtml();
  box.replaceWith(holder.firstElementChild);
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
      </div>
      ${editable ? `<div class="go-qty-stepper" role="group" aria-label="${esc(lineName(line))}の数量">
        <button type="button" data-cart-dec="${esc(line.memberId)}" aria-label="数量を減らす">−</button>
        <span>${esc(line.qty)}</span>
        <button type="button" data-cart-inc="${esc(line.memberId)}" aria-label="数量を増やす">＋</button>
      </div>` : `<span class="go-cart-qty-read">×${esc(line.qty)}</span>`}
      <div class="go-cart-line-side">
        <strong>${yen(line.unitPrice * line.qty)}</strong>
        ${editable ? `<button type="button" class="go-cart-remove" data-cart-remove="${esc(line.memberId)}">削除</button>` : ""}
      </div>
    </article>`).join("");
}

async function loadShipping() {
  if (!uid() || typeof window.loadPrivateShipping !== "function") return {};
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
  return typeof path === "string" && new RegExp("^go/" + CAMPAIGN_ID + "/images/[0-9]+_[A-Za-z0-9]+\\.(jpg|jpeg|webp)$").test(path);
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
  if (imagePaths.length === imageUrls.length && imagePaths.every(photoPathOk)) payload.imagePaths = imagePaths;
  await setDoc(doc(db(), "goCampaigns", CAMPAIGN_ID), payload, { merge: true });
  adminPhotoUrls = imageUrls;
  adminPhotoPaths = imageUrls.map((url, index) => photoPathOk(imagePaths[index]) ? imagePaths[index] : pathFromDownloadUrl(url));
  if (campaign) {
    campaign.imageUrls = imageUrls;
    campaign.imagePaths = payload.imagePaths || adminPhotoPaths;
    campaign.coverImageUrl = imageUrls[0] || "";
  }
}
function galleryHtml(urls) {
  if (!urls.length) return "";
  return `<section class="go-photo-gallery" data-go-gallery aria-label="共同購入の写真">
    <div class="go-photo-track">${urls.map((url, index) => `<button type="button" class="go-photo-slide" data-go-photo="${index}" aria-label="写真 ${index + 1} を拡大"><img src="${esc(url)}" alt="共同購入の写真 ${index + 1}" loading="${index ? "lazy" : "eager"}" decoding="async"></button>`).join("")}</div>
    ${urls.length > 1 ? `<p class="go-photo-hint">横にスワイプ、タップで拡大</p>` : `<p class="go-photo-hint">タップで拡大</p>`}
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
      const path = `go/${CAMPAIGN_ID}/images/${Date.now()}_${randomPhotoId()}.jpg`;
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
    newPath = `go/${CAMPAIGN_ID}/images/${Date.now()}_${randomPhotoId()}.jpg`;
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
  reconcileCartStorage();
  setSheetMode("shop");
  title("公式 共同購入");
  const members = offeredMembers();
  const scrollTop = body()?.scrollTop || 0;
  body().innerHTML = `
    ${galleryHtml(campaignPhotos())}
    <div class="go-bank-note">支払い方法は<strong>銀行振込限定</strong>です。他の決済は使えません。商品をカートに入れてから、内容を確認して申し込みます。</div>
    ${policyCard()}
    <p class="go-bank-muted" style="margin-top:8px">${esc(campaign?.title || "公式共同購入")} / 支払期限 ${esc(campaign?.paymentDeadlineHours || 48)}時間</p>
    <div class="go-shop-list">
      ${members.map((m) => {
        const inCart = cartLines().find((line) => line.memberId === String(m.id))?.qty || 0;
        const kind = productKind(m);
        return `<article class="go-shop-card">
          <div class="go-shop-card-main">
            <strong>${esc(m.name)}</strong>
            ${kind ? `<span class="go-bank-muted">${esc(kind)}</span>` : ""}
            <span>${yen(m.unitPrice)}</span>
            ${inCart ? `<span class="go-bank-muted">カート内 ${esc(inCart)}</span>` : ""}
          </div>
          <div class="go-qty-stepper" role="group" aria-label="${esc(lineName(m))}の追加数量">
            <button type="button" data-draft-dec="${esc(m.id)}" aria-label="追加数量を減らす">−</button>
            <span data-draft-qty="${esc(m.id)}">${esc(draftOf(m.id))}</span>
            <button type="button" data-draft-inc="${esc(m.id)}" aria-label="追加数量を増やす">＋</button>
          </div>
          <button type="button" class="go-bank-submit go-shop-add" data-add-cart="${esc(m.id)}">カートに入れる</button>
        </article>`;
      }).join("") || `<p class="go-bank-muted">いま申し込める商品はありません。</p>`}
    </div>
    <div class="go-cart-dock">
      ${summaryHtml()}
      <button type="button" class="go-bank-submit" id="go-open-cart">カートを見る（${esc(cartCount())}）</button>
      <button type="button" class="go-bank-textbtn go-orders-link" id="go-orders-btn">申込状況を見る</button>
    </div>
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
  document.getElementById("go-open-cart").onclick = () => renderCart();
  document.getElementById("go-orders-btn").onclick = () => renderMyOrders().catch((e) => alert(e.message || "読み込めませんでした"));
  bindGallery(body());
  if (body()) body().scrollTop = scrollTop;
}

function renderCart() {
  checkoutIds = null;
  reconcileCartStorage();
  setSheetMode("cart");
  title("カート");
  const lines = cartLines();
  body().innerHTML = `
    <p class="go-bank-muted">数量の変更と削除ができます。内容を確認してから購入手続きへ進みます。</p>
    <div class="go-cart-list">${cartLinesHtml(true)}</div>
    ${summaryHtml()}
    <button type="button" class="go-bank-submit" id="go-checkout" ${lines.length ? "" : "disabled"}>まとめ買い内容を確認して購入へ</button>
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
    openCheckout();
  };
  document.getElementById("go-cart-back").onclick = () => renderShop();
}

let checkoutLoadAttempt = 0;
async function openCheckout() {
  const attempt = ++checkoutLoadAttempt;
  if (!cartLines().length) {
    renderCart();
    return;
  }
  setSheetMode("checkout");
  title("購入内容の確認");
  body().innerHTML = `<p class="go-bank-muted">読み込み中…</p>`;
  try {
    const shipping = await loadShipping();
    if (attempt !== checkoutLoadAttempt || sheetMode !== "checkout") return;
    renderForm(shipping);
  } catch (error) {
    if (attempt !== checkoutLoadAttempt || sheetMode !== "checkout") return;
    console.error("GO checkout preload/render failed", {
      code: error?.code || "unknown",
      error
    });
    const message = error?.code === "permission-denied"
      ? "配送先情報の読み込みが許可されませんでした。ログイン状態を確認して再試行してください。"
      : "購入内容を読み込めませんでした。通信を確認して再試行してください。";
    body().innerHTML = `
      <div role="alert">
        <p class="go-bank-error">${esc(message)}</p>
        ${error?.code ? `<p class="go-bank-muted">エラーコード: ${esc(error.code)}</p>` : ""}
        <div class="go-bank-row">
          <button type="button" class="go-bank-submit" id="go-checkout-retry">再試行</button>
          <button type="button" class="go-bank-submit" id="go-checkout-close" style="background:#111827">閉じる</button>
        </div>
      </div>
    `;
    document.getElementById("go-checkout-retry").onclick = () => openCheckout();
    document.getElementById("go-checkout-close").onclick = () => closeSheet();
  }
}

function renderForm(shipping) {
  setSheetMode("checkout");
  title("購入内容の確認");
  const terms = campaign?.termsNote || "アルバム・シリアルの取り扱いは募集要項に従います。転送・転売目的の応募はお断りする場合があります。";
  body().innerHTML = `
    <div class="go-bank-note">支払い方法は<strong>銀行振込限定</strong>です。他の決済は使えません。応募した時点で入金待ちになり、この注文の本人だけに振込先口座を表示します。</div>
    ${policyCard()}
    <p class="go-bank-muted" style="margin-top:8px">${esc(campaign?.title || "公式共同購入")} / 支払期限 ${esc(campaign?.paymentDeadlineHours || 48)}時間</p>
    <section class="go-checkout-cart" aria-label="カートの内容">
      <div class="go-cart-list">${cartLinesHtml(false)}</div>
      ${summaryHtml()}
      <button type="button" class="go-bank-textbtn go-orders-link" id="go-edit-cart">カートを編集する</button>
    </section>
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
    <label class="go-bank-label">振込名義（カタカナ）</label>
    <input id="go-transfer" maxlength="40" placeholder="ヤマダハナコ">
    <p class="go-bank-muted">配送先の氏名と違っても大丈夫です。振込時は「注文番号＋この名義」にしてください。</p>
    <p id="go-err-transfer" class="go-bank-error"></p>
    <label class="go-bank-label">連絡先（X ID またはメール）</label>
    <input id="go-contact" maxlength="80" placeholder="@example または mail@example.com" autocomplete="email">
    <p id="go-err-contact" class="go-bank-error"></p>
    <label class="go-bank-label">購入明細の受け取り用メールアドレス</label>
    <input id="go-receipt-email" type="email" maxlength="254" value="${esc(authEmail())}" placeholder="mail@example.com" autocomplete="email" required>
    <p class="go-bank-muted">入金確認後、購入明細をこのアドレスへ送信します。</p>
    <p id="go-err-receipt-email" class="go-bank-error"></p>
    <label class="go-bank-check"><input id="go-agree-bank" type="checkbox">銀行振込限定であることに同意します</label>
    <label class="go-bank-check"><input id="go-agree-cancel" type="checkbox">支払期限を過ぎると自動キャンセルになることに同意します</label>
    <label class="go-bank-check"><input id="go-agree-fee" type="checkbox">振込手数料は応募者負担であることに同意します</label>
    <label class="go-bank-check"><input id="go-agree-terms" type="checkbox">${esc(terms)}</label>
    <label class="go-bank-check"><input id="go-agree-cancel-policy" type="checkbox">確定後のキャンセルは一律20%＋振込手数料がかかることに同意します</label>
    <p id="go-err-agree" class="go-bank-error"></p>
    <button id="go-submit" type="button" class="go-bank-submit">この内容で応募する</button>
    <div id="go-liquid-confirm" class="liquid-confirm-slot"></div>
    <button type="button" class="go-bank-textbtn go-orders-link" id="go-orders-btn">申込状況を見る</button>
  `;
  const refreshConfirm = () => {
    syncGoLiquidConfirm();
  };
  body().querySelectorAll("input").forEach((input) => {
    input.addEventListener("input", refreshConfirm);
    input.addEventListener("change", refreshConfirm);
  });
  document.getElementById("go-submit").onclick = submitOrder;
  document.getElementById("go-edit-cart").onclick = () => renderCart();
  document.getElementById("go-orders-btn").onclick = () => renderMyOrders().catch((e) => alert(e.message || "読み込めませんでした"));
  mountGoLiquidConfirm();
}

function goFormReady() {
  try {
    const name = document.getElementById("go-name")?.value.trim();
    const kana = document.getElementById("go-kana")?.value.trim();
    const zip = document.getElementById("go-zip")?.value.trim();
    const address1 = document.getElementById("go-address1")?.value.trim();
    const phone = document.getElementById("go-phone")?.value.trim();
    const transfer = document.getElementById("go-transfer")?.value.trim();
    const contact = document.getElementById("go-contact")?.value.trim();
    const receiptEmail = document.getElementById("go-receipt-email")?.value.trim();
    const itemsOk = !!totals().items.length;
    const agreed = ["go-agree-bank", "go-agree-cancel", "go-agree-fee", "go-agree-terms", "go-agree-cancel-policy"].every((id) => document.getElementById(id)?.checked);
    return !!(name && katakana(kana) && zipOk(zip) && address1 && phone && katakana(transfer) && contact && validEmail(receiptEmail) && itemsOk && agreed);
  } catch (_) {
    return false;
  }
}

function syncGoLiquidConfirm() {
  window.setLiquidConfirmDisabled?.(!goFormReady());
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
  const buyerEmail = document.getElementById("go-receipt-email").value.trim();
  let ok = true;
  const fail = (id, message) => { setError(id, message); if (message) ok = false; };
  fail("go-err-name", name ? "" : "氏名を入力してください");
  fail("go-err-kana", katakana(kana) ? "" : "フリガナはカタカナで入力してください");
  fail("go-err-zip", zipOk(zip) ? "" : "郵便番号は7桁で入力してください（例: 123-4567）");
  fail("go-err-address", address1 ? "" : "住所を入力してください");
  fail("go-err-phone", phone ? "" : "電話番号を入力してください");
  fail("go-err-transfer", katakana(transfer) ? "" : "振込名義はカタカナで入力してください");
  fail("go-err-contact", contact ? "" : "X ID またはメールアドレスを入力してください");
  fail("go-err-receipt-email", validEmail(buyerEmail) ? "" : "購入明細を受け取るメールアドレスを正しく入力してください");
  fail("go-err-items", totals().items.length ? "" : "カートに商品を入れてください");
  const agreed = ["go-agree-bank", "go-agree-cancel", "go-agree-fee", "go-agree-terms", "go-agree-cancel-policy"].every((id) => document.getElementById(id).checked);
  fail("go-err-agree", agreed ? "" : "注意事項への同意が必要です");
  return ok ? { name, kana, zip, address1, address2: document.getElementById("go-address2").value.trim(), phone, transfer, contact, buyerEmail, sync: document.getElementById("go-sync").checked } : null;
}

async function submitOrder() {
  if (submitting) return;
  const form = validate();
  if (!form) {
    window.resetLiquidConfirm?.();
    syncGoLiquidConfirm();
    return;
  }
  if (!uid()) {
    window.resetLiquidConfirm?.();
    window.openAuthChoiceModal?.() || window.login?.();
    return;
  }
  const button = document.getElementById("go-submit");
  submitting = true;
  button.disabled = true;
  button.textContent = "送信中…";
  try {
    const t = totals();
    const orderCode = code();
    const paymentDeadline = Timestamp.fromDate(deadlineDate(campaign?.paymentDeadlineHours));
    const ref = await addDoc(collection(db(), "goOrders"), {
      orderCode,
      uid: uid(),
      campaignId: CAMPAIGN_ID,
      items: t.items,
      totalAmount: t.total,
      shippingFee: t.shippingFee,
      transferName: form.transfer,
      contact: form.contact,
      buyerEmail: form.buyerEmail,
      agreedTerms: true,
      agreedCancellationPolicy: true,
      agreedAt: serverTimestamp(),
      status: "awaiting_payment",
      paymentDeadline,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(db(), "goOrders", ref.id, "private", "shipping"), {
      name: form.name,
      kana: form.kana,
      zip: form.zip,
      address1: form.address1,
      address2: form.address2,
      phone: form.phone,
      updatedAt: serverTimestamp()
    });
    if (form.sync) {
      await setDoc(doc(db(), "users", uid(), "private", "shipping"), {
        name: form.name, kana: form.kana, zip: form.zip, address1: form.address1, address2: form.address2, phone: form.phone,
        updatedAt: serverTimestamp()
      }, { merge: true });
    }
    const ordered = new Set((t.items || []).map((item) => String(item.memberId)));
    writeStoredCart(readStoredCart().filter((row) => !ordered.has(String(row.memberId))));
    checkoutIds = null;
    window.completeLiquidConfirm?.();
    renderSubmitted({
      id: ref.id,
      orderCode,
      status: "awaiting_payment",
      totalAmount: t.total,
      shippingFee: t.shippingFee,
      transferName: form.transfer,
      paymentDeadline,
      items: t.items
    });
  } catch (error) {
    console.warn("go order:", error);
    button.disabled = false;
    button.textContent = "この内容で応募する";
    setError("go-err-agree", "送信できませんでした。ログイン状態と通信を確認してもう一度押してください。");
    window.resetLiquidConfirm?.();
    syncGoLiquidConfirm();
  } finally {
    submitting = false;
  }
}

function policyCard() {
  return `<aside class="go-cancel-policy"><strong>確定後のキャンセル規定</strong><p>確定（入金待ち）後のキャンセルは、キャンセル料として商品代金の一律20%（端数切り捨て）と、返金時の振込手数料（実費）がかかります。</p><p>入金前でも、確定後のキャンセルはキャンセル料（商品代金の20%）のお支払いが必要です。お支払いがない場合は、今後の利用制限の対象になります。</p></aside>`;
}
const PAID_STATUSES = ["reported", "confirmed", "paid", "preparing", "shipped"];
function goodsOf(order) {
  return Math.max(0, Math.floor(Number(order.totalAmount || 0) - Number(order.shippingFee || 0)));
}
function cancelBasis(order) {
  if (order.status === "cancelled" && order.cancellationBasis) return order.cancellationBasis;
  if (order.status === "pending") return "before_confirm";
  if (PAID_STATUSES.includes(order.status)) return "paid";
  return "unpaid";
}
function cancelQuote(order, transferFee) {
  const goods = goodsOf(order);
  const basis = cancelBasis(order);
  const transfer = Math.max(0, Math.min(100000, Math.floor(Number(transferFee) || 0)));
  const fee = basis === "before_confirm" ? 0 : Math.floor(goods * 0.2);
  if (basis === "paid") {
    const raw = Math.floor(Number(order.totalAmount || 0)) - fee - transfer;
    return { basis, goods, fee, transfer, refund: Math.max(0, raw), charge: raw < 0 ? -raw : 0 };
  }
  return { basis, goods, fee, transfer, refund: 0, charge: fee + transfer };
}
function cancelPreviewText(quote) {
  if (quote.basis === "before_confirm") return "確定前のためキャンセル料はありません。";
  if (quote.basis === "paid") {
    const refund = `返金額 ${yen(quote.refund)}（キャンセル料 ${yen(quote.fee)} ・ 振込手数料 ${yen(quote.transfer)}）`;
    return quote.charge ? `${refund} / 不足分の請求 ${yen(quote.charge)}` : refund;
  }
  return `請求するキャンセル料 ${yen(quote.charge)}（商品代金の20% ${yen(quote.fee)} ＋ 振込手数料 ${yen(quote.transfer)}）`;
}
function cancelStoredText(order) {
  if (order.cancellationFee == null && order.refundAmount == null && order.cancellationCharge == null) return "キャンセル済みです。";
  return cancelPreviewText({
    basis: order.cancellationBasis || "unpaid",
    fee: Number(order.cancellationFee) || 0,
    transfer: Number(order.cancellationTransferFee) || 0,
    refund: Number(order.refundAmount) || 0,
    charge: Number(order.cancellationCharge) || 0
  });
}
function refundQuote(order, reason) {
  const paidAmount = Math.max(0, Math.floor(Number(order.totalAmount) || 0));
  const cancellationFee = reason === "buyer" ? Math.floor(goodsOf(order) * 0.2) : 0;
  const transferFee = reason === "buyer" ? REFUND_TRANSFER_FEE : 0;
  return {
    reason,
    paidAmount,
    cancellationFee,
    transferFee,
    refundAmount: Math.max(0, paidAmount - cancellationFee - transferFee)
  };
}
function refundBreakdownHtml(refund) {
  return `<aside class="go-refund-panel"><strong>返金内訳</strong>
    <div><span>入金額</span><b>${yen(refund.paidAmount)}</b></div>
    <div><span>キャンセル料</span><b>−${yen(refund.cancellationFee)}</b></div>
    <div><span>振込手数料</span><b>−${yen(refund.transferFee)}</b></div>
    <div class="go-refund-total"><span>最終返金額</span><b>${yen(refund.refundAmount)}</b></div>
  </aside>`;
}
function buyerReceiptEmailHtml(order) {
  if (order.receiptEmailSentAt) {
    return `<p class="go-receipt-email-status">購入明細を送信しました${order.receiptEmailTo ? `（${esc(order.receiptEmailTo)}）` : ""}</p>`;
  }
  if (["cancelled", "refunded"].includes(order.status)) return "";
  return `<div class="go-refund-account"><strong>購入明細の受け取り先</strong>
    <label class="go-bank-label" for="go-receipt-email-${esc(order.id)}">メールアドレス</label>
    <input id="go-receipt-email-${esc(order.id)}" type="email" maxlength="254" value="${esc(order.buyerEmail || authEmail())}" placeholder="mail@example.com" autocomplete="email">
    <p class="go-bank-error" id="go-receipt-email-error-${esc(order.id)}" role="alert"></p>
    <button type="button" class="go-bank-copy" data-save-receipt-email="${esc(order.id)}">メールアドレスを保存</button>
  </div>`;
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
    window.showToast?.("購入明細のメールアドレスを保存しました", "success");
    await renderMyOrders();
  } catch (error) {
    console.warn("go receipt email save:", error?.code || error);
    if (errorEl) errorEl.textContent = "保存できませんでした。送信済みでないか注文状態をご確認ください。";
    button.disabled = false;
    button.textContent = "メールアドレスを保存";
    window.showToast?.("メールアドレスを保存できませんでした", "error");
  }
}
function buyerRefundHtml(order) {
  const refund = order.refund;
  if (order.status === "refund_pending" && refund?.refundAmount > 0) {
    const account = refund.bankAccount;
    const accountHtml = account
      ? `<div class="go-refund-account"><strong>登録済み（振込待ち）</strong><p>${esc(account.bankName)} ${esc(account.branchName)} / ${esc(account.accountType === "ordinary" ? "普通" : account.accountType === "checking" ? "当座" : "貯蓄")} / ****${esc(String(account.accountNumber || "").slice(-3))}<br>${esc(account.accountHolderKana)}</p></div>`
      : `<div class="go-refund-account"><strong>返金先口座を登録</strong>
          <label class="go-bank-label" for="go-refund-bank-${esc(order.id)}">銀行名</label><input id="go-refund-bank-${esc(order.id)}" maxlength="60" autocomplete="off">
          <label class="go-bank-label" for="go-refund-branch-${esc(order.id)}">支店名</label><input id="go-refund-branch-${esc(order.id)}" maxlength="60" autocomplete="off">
          <label class="go-bank-label" for="go-refund-type-${esc(order.id)}">口座種別</label><select id="go-refund-type-${esc(order.id)}"><option value="ordinary">普通</option><option value="checking">当座</option><option value="savings">貯蓄</option></select>
          <label class="go-bank-label" for="go-refund-number-${esc(order.id)}">口座番号</label><input id="go-refund-number-${esc(order.id)}" inputmode="numeric" maxlength="8" autocomplete="off">
          <label class="go-bank-label" for="go-refund-holder-${esc(order.id)}">名義カナ</label><input id="go-refund-holder-${esc(order.id)}" maxlength="80" autocomplete="off" placeholder="例：ヤマダ ハナコ">
          <p class="go-bank-error" id="go-refund-error-${esc(order.id)}" role="alert"></p>
          <button type="button" class="go-bank-submit" data-refund-account="${esc(order.id)}">口座情報を登録する</button>
        </div>`;
    return refundBreakdownHtml(refund) + accountHtml;
  }
  if (order.status === "refunded") {
    return `<div class="go-refund-account"><strong>返金完了（${yen(refund?.refundAmount)} / ${esc(when(refund?.completedAt) || "完了日時未取得")}）</strong><p>セキュリティのため登録された口座情報は削除されました。</p>${refund?.completedNote ? `<p>${esc(refund.completedNote)}</p>` : ""}</div>`;
  }
  if (order.status === "cancelled" && refund && Number(refund.refundAmount) === 0) {
    return refundBreakdownHtml(refund) + `<p class="go-refund-account"><strong>返金なし（キャンセル完了）</strong></p>`;
  }
  return "";
}
async function submitRefundAccount(orderId, button) {
  const errorEl = document.getElementById("go-refund-error-" + orderId);
  const bankName = document.getElementById("go-refund-bank-" + orderId)?.value.trim() || "";
  const branchName = document.getElementById("go-refund-branch-" + orderId)?.value.trim() || "";
  const accountType = document.getElementById("go-refund-type-" + orderId)?.value || "";
  const accountNumber = document.getElementById("go-refund-number-" + orderId)?.value.trim() || "";
  const accountHolderKana = document.getElementById("go-refund-holder-" + orderId)?.value.trim() || "";
  const error = !bankName || !branchName
    ? "銀行名と支店名を入力してください。"
    : !["ordinary", "checking", "savings"].includes(accountType)
      ? "口座種別を選択してください。"
      : !/^\d{4,8}$/.test(accountNumber)
        ? "口座番号は4〜8桁の数字で入力してください。"
        : !katakana(accountHolderKana)
          ? "名義カナは全角カタカナで入力してください。"
          : "";
  if (error) {
    if (errorEl) errorEl.textContent = error;
    return;
  }
  button.disabled = true;
  button.textContent = "登録中…";
  try {
    await updateDoc(doc(db(), "goOrders", orderId), {
      "refund.bankAccount": {
        bankName,
        branchName,
        accountType,
        accountNumber,
        accountHolderKana,
        submittedAt: serverTimestamp()
      }
    });
    window.triggerHaptic?.("light");
    window.showToast?.("返金先口座を登録しました", "success");
    await renderMyOrders();
  } catch (error) {
    console.warn("go refund account:", error?.code || error);
    if (errorEl) errorEl.textContent = "口座を登録できませんでした。注文状態を確認して、もう一度お試しください。";
    button.disabled = false;
    button.textContent = "口座情報を登録する";
    window.showToast?.("返金先口座を登録できませんでした", "error");
  }
}

function renderSubmitted(order) {
  setSheetMode("done");
  title("応募を受け付けました");
  body().innerHTML = `
    ${galleryHtml(campaignPhotos())}
    <div class="go-bank-pay">
      <div style="font-size:18px;font-weight:900">注文番号 ${esc(order.orderCode)}</div>
      <p>応募を受け付けました。ステータスは入金待ちです。下記の振込先へ、支払期限までに銀行振込してください。</p>
      <div id="go-pay-${esc(order.id)}" class="go-bank-muted" style="margin-top:8px">振込先を確認しています…</div>
    </div>
    ${policyCard()}
    <button type="button" class="go-bank-submit" id="go-orders-btn">申込状況を見る</button>
  `;
  document.getElementById("go-orders-btn").onclick = () => renderMyOrders();
  bindGallery(body());
  revealBank(order);
}

function bankCallable() {
  return httpsCallable(getFunctions(getApp(), "asia-northeast1"), "getGoBankAccount");
}
function bankCopyText(order, account) {
  return [
    `注文番号 ${order.orderCode || ""}`,
    `金額 ${yen(order.totalAmount)}`,
    `振込名義 ${order.orderCode || ""} ${order.transferName || ""}`,
    account.bankName, account.branchName, account.accountType, account.accountNumber, account.accountHolder
  ].filter(Boolean).join("\n");
}
function paintBankSlot(order, account) {
  const slot = document.getElementById("go-pay-" + order.id);
  if (!slot) return;
  if (!account || !account.accountNumber) {
    slot.innerHTML = `<p class="go-bank-error">振込先を取得できませんでした。時間をおいて開き直してください。</p>`;
    return;
  }
  const copyText = bankCopyText(order, account);
  slot.innerHTML = `
    <div style="font-weight:800;margin:8px 0 6px">振込先</div>
    <div>${esc(account.bankName)} ${esc(account.branchName)}</div>
    <div>${esc(account.accountType)} ${esc(account.accountNumber)}</div>
    <div>${esc(account.accountHolder)}</div>
    <div class="go-bank-muted" style="margin-top:6px">振込金額 ${yen(order.totalAmount)} / 期限 ${esc(when(order.paymentDeadline))}</div>
    <div class="go-bank-muted">振込名義は「${esc(order.orderCode)} ${esc(order.transferName)}」にしてください</div>
    <button type="button" class="go-bank-copy" id="go-copy-${esc(order.id)}">振込先をコピー</button>
  `;
  const button = document.getElementById("go-copy-" + order.id);
  if (button) button.onclick = async () => {
    try { await navigator.clipboard.writeText(copyText); button.textContent = "コピーしました"; }
    catch (_) { button.textContent = "コピーできませんでした"; }
  };
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
/** 注文ごとの本人専用コピーを読む。未作成なら短いリトライ後に Callable で補完する */
async function loadOrderBank(orderId) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const snap = await getDoc(doc(db(), "goOrders", orderId, "private", "bank"));
      if (snap.exists()) {
        const data = snap.data() || {};
        if (data.accountNumber) return data;
      }
    } catch (error) {
      console.warn("go bank copy read:", error?.code || error?.message || error);
      break;
    }
    await sleep(350 * (attempt + 1));
  }
  try {
    const result = await bankCallable()({ orderId });
    return result.data || null;
  } catch (error) {
    console.warn("go bank callable:", error?.code || error?.message || error);
    return null;
  }
}
async function revealBank(order) {
  if (!uid() || order.status !== "awaiting_payment") return;
  const account = await loadOrderBank(order.id);
  paintBankSlot(order, account);
}

async function myOrders(orderId = "") {
  const snap = await getDocs(query(collection(db(), "goOrders"), where("uid", "==", uid()), limit(50)));
  const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (orderId && !orderId.includes("/") && !orders.some((order) => order.id === orderId)) {
    const targetSnap = await getDoc(doc(db(), "goOrders", orderId));
    if (targetSnap.exists() && targetSnap.data()?.uid === uid()) {
      orders.push({ id: targetSnap.id, ...targetSnap.data() });
    }
  }
  return orders.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
}
async function renderMyOrders(orderId = "") {
  setSheetMode("orders");
  title("申込状況");
  body().innerHTML = `<p class="go-bank-muted">読み込み中…</p>`;
  const orders = await myOrders(orderId);
  const back = `<button type="button" class="go-bank-submit" id="go-back" style="background:#111827">募集に戻る</button>`;
  if (!orders.length) {
    body().innerHTML = galleryHtml(campaignPhotos()) + progressHtml() + `<p>まだ申込はありません。</p>` + back;
    document.getElementById("go-back").onclick = () => renderShop();
    bindGallery(body());
    return;
  }
  body().innerHTML = galleryHtml(campaignPhotos()) + progressHtml() + orders.map((order) => `
    <article class="go-bank-card" data-order="${esc(order.id)}">
      <div style="display:flex;justify-content:space-between;gap:8px"><strong>${esc(order.orderCode)}</strong><span class="go-bank-status">${esc(STATUS_LABEL[order.status] || order.status)}</span></div>
      <div class="go-bank-muted">${yen(order.totalAmount)} / 期限 ${esc(when(order.paymentDeadline))}</div>
      <div style="margin-top:4px">${(order.items || []).map((item) => `${esc(item.memberName)}×${esc(item.qty)}`).join("、")}</div>
      ${order.status === "pending" || order.status === "awaiting_payment" ? policyCard() : ""}
      ${order.status === "pending" ? `<p class="go-bank-muted" style="margin-top:8px">確認待ちの申込です。運営が入金待ちにすると振込先が表示されます。</p>` : ""}
      ${order.status === "cancelled" ? `<aside class="go-cancel-policy"><strong>キャンセル内訳</strong><p>${esc(cancelStoredText(order))}</p></aside>` : ""}
      ${buyerReceiptEmailHtml(order)}
      ${buyerRefundHtml(order)}
      ${order.status === "awaiting_payment" ? `<div id="go-pay-${esc(order.id)}" class="go-bank-muted" style="margin-top:8px">振込先を確認しています…</div><label class="go-bank-label">振込日（任意）</label><input id="go-date-${esc(order.id)}" type="date"><label class="go-bank-label">メモ（任意）</label><input id="go-memo-${esc(order.id)}" maxlength="200"><button type="button" class="go-bank-submit" data-report="${esc(order.id)}">振込完了を報告する</button>` : ""}
    </article>`).join("") + back;
  body().querySelectorAll("[data-report]").forEach((button) => {
    button.onclick = () => reportOrder(button.getAttribute("data-report"), button);
  });
  body().querySelectorAll("[data-refund-account]").forEach((button) => {
    button.onclick = () => submitRefundAccount(button.getAttribute("data-refund-account"), button);
  });
  body().querySelectorAll("[data-save-receipt-email]").forEach((button) => {
    button.onclick = () => saveBuyerReceiptEmail(button.getAttribute("data-save-receipt-email"), button);
  });
  document.getElementById("go-back").onclick = () => renderShop();
  bindGallery(body());
  orders.filter((order) => order.status === "awaiting_payment").forEach((order) => { revealBank(order); });
}
async function reportOrder(id, button) {
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = "送信中…";
  try {
    await updateDoc(doc(db(), "goOrders", id), {
      status: "reported",
      transferReportedAt: serverTimestamp(),
      transferDate: document.getElementById("go-date-" + id)?.value || "",
      transferMemo: document.getElementById("go-memo-" + id)?.value.trim() || "",
      updatedAt: serverTimestamp()
    });
    await renderMyOrders();
  } catch (error) {
    button.disabled = false;
    button.textContent = "振込完了を報告する";
    button.insertAdjacentHTML("afterend", `<p class="go-bank-error">報告できませんでした。入金待ちの申込だけ報告できます。</p>`);
    console.warn(error);
  }
}

async function openSheet() {
  if (!campaign?.active) return;
  if (!uid()) { window.openAuthChoiceModal?.() || window.login?.(); return; }
  modal(true);
  renderShop();
}
function closeSheet() {
  closeLightbox();
  clearPendingPhotos();
  checkoutIds = null;
  setSheetMode("shop");
  modal(false);
}
let lastOfferKey = "";
function offerKey() {
  return JSON.stringify({
    active: !!campaign?.active,
    shippingFee: Number(campaign?.shippingFee) || 0,
    members: offeredMembers().map((member) => [member.id, member.name, Number(member.unitPrice) || 0, productKind(member)])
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
    const summary = body()?.querySelector(".go-checkout-cart");
    if (summary) {
      summary.innerHTML = `<div class="go-cart-list">${cartLinesHtml(false)}</div>${summaryHtml()}<button type="button" class="go-bank-textbtn go-orders-link" id="go-edit-cart">カートを編集する</button>`;
      document.getElementById("go-edit-cart").onclick = () => renderCart();
    }
    syncGoLiquidConfirm();
  } else paintCartBadge();
}
window.openGoBankSheet = openSheet;
window.closeGoBankSheet = closeSheet;
window.getGoCartDetail = () => cartDetail();
window.setGoCartQty = (memberId, qty) => setCartQty(memberId, qty);
window.removeGoCartIds = (ids) => {
  const drop = new Set((ids || []).map((id) => String(id)));
  writeStoredCart(readStoredCart().filter((row) => !drop.has(String(row.memberId))));
};
window.openGoCartCheckout = async (memberIds) => {
  const allow = new Set((memberIds || []).map((id) => String(id || "")).filter(Boolean));
  const lines = cartLines().filter((line) => allow.has(String(line.memberId)));
  if (!lines.length) return false;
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
  return `<section id="go-progress" class="go-progress" aria-label="進行状況"><p class="go-progress-title">進行状況</p><ol>${PROGRESS_STEPS.map(([, label], index) => {
    const state = index < current ? "is-done" : index === current ? "is-now" : "is-later";
    const note = index === current && (memo || updated) ? `<p>${esc(memo)}${memo && updated ? " · " : ""}${esc(updated)}</p>` : "";
    return `<li class="${state}"><span>${index < current ? "✓" : index + 1}</span><div><strong>${esc(label)}</strong>${note}</div></li>`;
  }).join("")}</ol></section>`;
}
function paintProgress() {
  const current = document.getElementById("go-progress");
  if (!current) return;
  const holder = document.createElement("div");
  holder.innerHTML = progressHtml();
  current.replaceWith(holder.firstElementChild);
}
function applyBanner() {
  const banner = document.getElementById("go-bank-banner");
  const text = document.getElementById("go-bank-banner-text");
  if (banner) {
    const show = !!(campaign && campaign.active);
    banner.classList.toggle("hidden", !show);
    if (text && show) text.textContent = campaign.notice || "【公式】共同購入 受付中（銀行振込限定）";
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
    cartAuthResolved = true;
    cartOwnerUid = nextUid;
    cartMemory = null;
    cartMemoryKey = "";
    cartMemoryInvalid = false;
    readStoredCart();
    paintCartBadge();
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

function subscribe() {
  if (!db() || !onSnapshot) { setTimeout(subscribe, 400); return; }
  observeCartAuth();
  openLinkedGoOrder();
  onSnapshot(doc(db(), "goCampaigns", CAMPAIGN_ID), (snap) => {
    campaign = snap.exists() ? snap.data() : null;
    applyBanner();
    refreshOpenCartView();
  }, (error) => console.warn("go campaign:", error?.code || error));
}

function memberId(name) { return encodeURIComponent(name); }
function adminFields() {
  const members = MEMBERS.map((name) => ({
    id: memberId(name),
    name,
    unitPrice: Number(document.getElementById("go-admin-price-" + memberId(name))?.value) || 0
  })).filter((m) => m.unitPrice > 0);
  return {
    active: !!document.getElementById("go-admin-active")?.checked,
    title: document.getElementById("go-admin-title")?.value.trim() || "公式 共同購入",
    notice: document.getElementById("go-admin-notice")?.value.trim() || "【公式】共同購入 受付中（銀行振込限定）",
    shippingFee: Number(document.getElementById("go-admin-ship")?.value) || 0,
    paymentDeadlineHours: Number(document.getElementById("go-admin-hours")?.value) || 48,
    termsNote: document.getElementById("go-admin-terms")?.value.trim() || "",
    members,
    updatedAt: serverTimestamp()
  };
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
  try {
    const current = campaign || {};
    const price = Object.fromEntries((current.members || []).map((m) => [m.name, m.unitPrice]));
    body().innerHTML = `
    <label class="go-bank-check"><input id="go-admin-active" type="checkbox" ${current.active ? "checked" : ""}>募集を公開する（オフまたは終了でバナー非表示）</label>
    <label class="go-bank-label">タイトル</label><input id="go-admin-title" maxlength="80" value="${esc(current.title || "公式 共同購入")}">
    <label class="go-bank-label">バナー文言</label><input id="go-admin-notice" maxlength="80" value="${esc(current.notice || "【公式】共同購入 受付中（銀行振込限定）")}">
    <label class="go-bank-label">送料（円）</label><input id="go-admin-ship" type="number" min="0" value="${esc(current.shippingFee ?? 0)}">
    <label class="go-bank-label">支払期限（時間）</label><input id="go-admin-hours" type="number" min="1" max="168" value="${esc(current.paymentDeadlineHours || 48)}">
    <label class="go-bank-label">注意事項</label><textarea id="go-admin-terms" maxlength="400" rows="3">${esc(current.termsNote || "")}</textarea>
    ${adminPhotoSectionHtml()}
    <label class="go-bank-label">メンバー単価（0は募集しない）</label>
    ${MEMBERS.map((name) => `<div class="go-bank-row" style="margin-top:6px"><span style="flex:1;font-size:13px">${esc(name)}</span><input id="go-admin-price-${esc(memberId(name))}" type="number" min="0" value="${esc(price[name] || 0)}"></div>`).join("")}
    <button type="button" class="go-bank-submit" id="go-admin-save">募集を保存</button>
    <p id="go-admin-msg" class="go-bank-error"></p>
    <h3 style="margin:18px 0 6px;font-size:14px">進行状況</h3>
    <p id="go-progress-now" class="go-bank-muted">現在：${esc(PROGRESS_STEPS[progressIndex()][1])}</p>
    <label class="go-bank-label">ひとことメモ（任意）</label>
    <input id="go-progress-memo" maxlength="80" value="${esc(current.progressMemo || "")}" placeholder="例：◯日ごろ到着予定です">
    <div class="go-progress-actions">
      ${PROGRESS_STEPS.map(([id, label]) => `<button type="button" class="go-progress-btn${progressIndex() === PROGRESS_STEPS.findIndex(([key]) => key === id) ? " is-now" : ""}" data-progress="${id}">${esc(label)}</button>`).join("")}
    </div>
    <h3 style="margin:18px 0 6px;font-size:14px">振込先（管理者だけが読めます）</h3>
    <p class="go-bank-muted">募集公開前に必ず保存してください。応募時に各注文の本人専用領域へコピーされます。</p>
    <p id="go-bank-warn" class="go-bank-error"></p>
    <input id="go-bank-name" placeholder="銀行名" style="margin-top:6px">
    <input id="go-bank-branch" placeholder="支店名" style="margin-top:6px">
    <input id="go-bank-type" placeholder="普通 / 当座" style="margin-top:6px">
    <input id="go-bank-number" placeholder="口座番号" style="margin-top:6px">
    <input id="go-bank-holder" placeholder="口座名義" style="margin-top:6px">
    <button type="button" class="go-bank-submit" id="go-bank-save" style="background:#111827">振込先を保存</button>
    <h3 style="margin:18px 0 6px;font-size:14px">応募一覧</h3>
    <p class="go-bank-muted">応募時に自動で「入金待ち」になり、購入者本人だけに振込先を表示します。既存の「確認待ち」は手動で「入金待ち」にすると振込先がコピーされます。</p>
    <input id="go-admin-q" placeholder="注文番号 / 振込名義 / 連絡先">
    <div class="go-bank-row" style="margin-top:8px">
      <select id="go-admin-status"><option value="">すべてのステータス</option>${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select>
      <button type="button" class="go-bank-copy" id="go-admin-refresh">再読込</button>
      <button type="button" class="go-bank-copy" id="go-admin-csv">CSV</button>
    </div>
    <div id="go-admin-list"></div>
  `;
    syncAdminPhotos(current);
    bindAdminPhotoControls();
    document.getElementById("go-admin-save").onclick = saveCampaign;
    body().querySelectorAll("[data-progress]").forEach((button) => {
      button.onclick = () => saveProgress(button.getAttribute("data-progress"), button);
    });
    document.getElementById("go-bank-save").onclick = saveBank;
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
  } catch (error) {
    console.warn(error);
    window.showToast?.("銀行振込GOを開けませんでした", "error");
    return;
  }
  try {
    const snap = await getDoc(doc(db(), "goCampaigns", CAMPAIGN_ID, "private", "bank"));
    const data = snap.exists() ? snap.data() : {};
    document.getElementById("go-bank-name").value = data.bankName || "";
    document.getElementById("go-bank-branch").value = data.branchName || "";
    document.getElementById("go-bank-type").value = data.accountType || "";
    document.getElementById("go-bank-number").value = data.accountNumber || "";
    document.getElementById("go-bank-holder").value = data.accountHolder || "";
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
    await setDoc(doc(db(), "goCampaigns", CAMPAIGN_ID), {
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
    if (fields.active) {
      const bankSnap = await getDoc(doc(db(), "goCampaigns", CAMPAIGN_ID, "private", "bank"));
      const bank = bankSnap.exists() ? (bankSnap.data() || {}) : {};
      const number = String(bank.accountNumber || document.getElementById("go-bank-number")?.value || "").trim();
      if (!number) {
        setError("go-admin-msg", "振込先を保存してから募集を公開してください");
        window.showToast?.("振込先未保存のため募集を公開できません", "error");
        return;
      }
    }
    await setDoc(doc(db(), "goCampaigns", CAMPAIGN_ID), fields, { merge: true });
    setError("go-admin-msg", "保存しました");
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
    await setDoc(doc(db(), "goCampaigns", CAMPAIGN_ID, "private", "bank"), {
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
let adminOrders = [];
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
async function paintAdmin() {
  const list = document.getElementById("go-admin-list");
  if (!list) return;
  if (!adminOrders.length) {
    const snap = await getDocs(query(collection(db(), "goOrders"), orderBy("createdAt", "desc"), limit(200)));
    adminOrders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  const q = (document.getElementById("go-admin-q")?.value || "").trim().toLowerCase();
  const status = document.getElementById("go-admin-status")?.value || "";
  const rows = adminOrders.filter((order) => {
    if (status && order.status !== status) return false;
    if (!q) return true;
    return [order.orderCode, order.transferName, order.contact].join(" ").toLowerCase().includes(q);
  });
  list.innerHTML = rows.map((order) => `
    <article class="go-bank-card">
      <div style="display:flex;justify-content:space-between;gap:8px"><strong>${esc(order.orderCode)}</strong><span class="go-bank-status">${esc(STATUS_LABEL[order.status] || "")}</span></div>
      <div class="go-bank-muted">${esc(order.transferName)} / ${esc(order.contact)} / ${yen(order.totalAmount)}</div>
      ${adminReceiptEmailHtml(order)}
      ${order.status === "refund_pending" ? `${refundBreakdownHtml(order.refund)}<p class="go-refund-badge">${order.refund?.bankAccount ? "口座入力済み" : "口座未入力"}</p>${order.refund?.bankAccount ? `<div class="go-refund-account"><strong>返金先口座</strong><p>${esc(order.refund.bankAccount.bankName)} ${esc(order.refund.bankAccount.branchName)}<br>${esc(order.refund.bankAccount.accountType === "ordinary" ? "普通" : order.refund.bankAccount.accountType === "checking" ? "当座" : "貯蓄")} ${esc(order.refund.bankAccount.accountNumber)}<br>${esc(order.refund.bankAccount.accountHolderKana)}</p><button type="button" class="go-bank-copy" data-copy-refund="${esc(order.id)}">振込先をコピー</button></div><button type="button" class="go-bank-submit" data-refund-complete="${esc(order.id)}">返金完了にする</button>` : ""}` : ""}
      ${order.status === "refunded" ? `<div class="go-refund-account">返金完了 ${yen(order.refund?.refundAmount)} / ${esc(when(order.refund?.completedAt))}</div>` : ""}
      <div class="go-bank-row" style="margin-top:8px">
        ${["refund_pending", "refunded"].includes(order.status) ? `<span class="go-bank-status">${esc(STATUS_LABEL[order.status])}</span>` : `<select data-status="${esc(order.id)}">${Object.entries(STATUS_LABEL).filter(([k]) => !["refund_pending", "refunded"].includes(k) && (k !== "cancelled" || !PAID_STATUSES.includes(order.status))).map(([k, v]) => `<option value="${k}" ${order.status === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>`}
        ${["refund_pending", "refunded"].includes(order.status) ? "" : `<button type="button" class="go-bank-copy" data-save="${esc(order.id)}">更新</button>`}
      </div>
      <div class="go-cancel-box" id="go-cancel-box-${esc(order.id)}" ${order.status === "cancelled" ? "" : "hidden"}>
        <label class="go-bank-label">返金時の振込手数料（実費・円）</label>
        <input id="go-cancel-transfer-${esc(order.id)}" type="number" min="0" max="100000" value="${esc(order.cancellationTransferFee || 0)}">
        <p id="go-cancel-preview-${esc(order.id)}" class="go-bank-muted"></p>
      </div>
      ${PAID_STATUSES.includes(order.status) ? `<button type="button" class="go-bank-submit" data-refund-start="${esc(order.id)}">キャンセル・返金へ</button><div class="go-refund-modal" data-refund-modal="${esc(order.id)}" hidden role="dialog" aria-modal="true" aria-label="キャンセル・返金の確認"><div class="go-refund-dialog"><strong>キャンセル・返金</strong><label class="go-bank-label" for="go-refund-reason-${esc(order.id)}">キャンセル理由</label><select data-refund-reason="${esc(order.id)}" id="go-refund-reason-${esc(order.id)}"><option value="buyer">購入者都合（20%＋振込手数料控除）</option><option value="organizer">主催者都合（全額返金）</option></select><div data-refund-preview="${esc(order.id)}"></div><p class="go-bank-muted">確定すると注文は返金待ち（返金額0円の場合はキャンセル完了）になります。</p><div class="go-bank-row"><button type="button" class="go-bank-copy" data-refund-close="${esc(order.id)}">戻る</button><button type="button" class="go-bank-submit" data-refund-confirm="${esc(order.id)}">キャンセル・返金を確定</button></div></div></div>` : ""}
    </article>`).join("") || `<p class="go-bank-muted">該当する応募はありません。</p>`;
  const paintCancel = (id) => {
    const order = adminOrders.find((row) => row.id === id);
    const box = document.getElementById("go-cancel-box-" + id);
    const preview = document.getElementById("go-cancel-preview-" + id);
    const selected = list.querySelector(`[data-status="${id}"]`)?.value;
    if (!order || !box || !preview) return;
    const show = selected === "cancelled";
    box.hidden = !show;
    if (!show) return;
    const fee = document.getElementById("go-cancel-transfer-" + id)?.value || 0;
    preview.textContent = cancelPreviewText(cancelQuote(order, fee));
  };
  list.querySelectorAll("[data-status]").forEach((select) => {
    const id = select.getAttribute("data-status");
    select.onchange = () => paintCancel(id);
    const input = document.getElementById("go-cancel-transfer-" + id);
    if (input) input.oninput = () => paintCancel(id);
    paintCancel(id);
  });
  list.querySelectorAll("[data-save]").forEach((button) => {
    button.onclick = async () => {
      const id = button.getAttribute("data-save");
      const next = list.querySelector(`[data-status="${id}"]`).value;
      const row = adminOrders.find((order) => order.id === id);
      const patch = { status: next, updatedAt: serverTimestamp() };
      if (["confirmed", "paid"].includes(next) && !["confirmed", "paid"].includes(row?.status)) patch.confirmedAt = serverTimestamp();
      if (next === "cancelled" && row) {
        if (PAID_STATUSES.includes(row.status)) {
          window.showToast?.("入金済み注文は「キャンセル・返金へ」から処理してください", "error");
          return;
        }
        const quote = cancelQuote(row, document.getElementById("go-cancel-transfer-" + id)?.value || 0);
        if (!window.confirm(cancelPreviewText(quote) + "\nこの内容でキャンセルにしますか？")) return;
        patch.cancellationBasis = quote.basis;
        patch.cancellationFee = quote.fee;
        patch.cancellationTransferFee = quote.transfer;
        patch.refundAmount = quote.refund;
        patch.cancellationCharge = quote.charge;
      }
      button.disabled = true;
      try {
        await updateDoc(doc(db(), "goOrders", id), patch);
        if (row) Object.assign(row, { ...patch, updatedAt: row.updatedAt });
        button.textContent = "更新しました";
      } catch (error) {
        button.disabled = false;
        button.textContent = "失敗";
        console.warn(error);
      }
    };
  });
  list.querySelectorAll("[data-refund-start]").forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute("data-refund-start");
      const modal = list.querySelector(`[data-refund-modal="${id}"]`);
      if (modal) modal.hidden = false;
      paintRefundPreview(id);
      window.triggerHaptic?.("light");
    };
  });
  list.querySelectorAll("[data-refund-close]").forEach((button) => {
    button.onclick = () => {
      const modal = list.querySelector(`[data-refund-modal="${button.getAttribute("data-refund-close")}"]`);
      if (modal) modal.hidden = true;
    };
  });
  list.querySelectorAll("[data-refund-reason]").forEach((select) => {
    select.onchange = () => paintRefundPreview(select.getAttribute("data-refund-reason"));
  });
  list.querySelectorAll("[data-refund-confirm]").forEach((button) => {
    button.onclick = () => startRefund(button.getAttribute("data-refund-confirm"), button);
  });
  list.querySelectorAll("[data-refund-complete]").forEach((button) => {
    button.onclick = () => completeRefund(button.getAttribute("data-refund-complete"), button);
  });
  list.querySelectorAll("[data-copy-refund]").forEach((button) => {
    button.onclick = async () => {
      const order = adminOrders.find((row) => row.id === button.getAttribute("data-copy-refund"));
      const account = order?.refund?.bankAccount;
      if (!account) return;
      const text = [
        `注文番号 ${order.orderCode || ""}`,
        `振込金額 ${yen(order.refund?.refundAmount)}`,
        account.bankName,
        account.branchName,
        account.accountType === "ordinary" ? "普通" : account.accountType === "checking" ? "当座" : "貯蓄",
        account.accountNumber,
        account.accountHolderKana
      ].join("\n");
      try {
        await navigator.clipboard.writeText(text);
        window.showToast?.("返金先をコピーしました", "success");
      } catch (error) {
        console.warn("go refund account copy:", error?.name || error);
        window.showToast?.("返金先をコピーできませんでした", "error");
      }
    };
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
function paintRefundPreview(orderId) {
  const order = adminOrders.find((row) => row.id === orderId);
  const preview = document.querySelector(`[data-refund-preview="${orderId}"]`);
  const reason = document.querySelector(`[data-refund-reason="${orderId}"]`)?.value || "buyer";
  if (!order || !preview) return;
  const quote = refundQuote(order, reason);
  preview.innerHTML = `${refundBreakdownHtml(quote)}${quote.refundAmount === 0 ? `<p class="go-refund-account"><strong>返金なし（キャンセル完了）</strong></p>` : ""}`;
}
async function startRefund(orderId, button) {
  const row = adminOrders.find((order) => order.id === orderId);
  const reason = document.querySelector(`[data-refund-reason="${orderId}"]`)?.value;
  if (!row || !["buyer", "organizer"].includes(reason)) return;
  const quote = refundQuote(row, reason);
  if (!window.confirm(`${refundBreakdownHtml(quote).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()}\n\nこの内容でキャンセル・返金を確定しますか？`)) return;
  button.disabled = true;
  button.textContent = "処理中…";
  try {
    const result = await runTransaction(db(), async (transaction) => {
      const orderRef = doc(db(), "goOrders", orderId);
      const snap = await transaction.get(orderRef);
      if (!snap.exists() || !PAID_STATUSES.includes(snap.data().status)) {
        throw new Error("注文が入金済み状態ではありません");
      }
      const currentQuote = refundQuote(snap.data(), reason);
      if (currentQuote.paidAmount !== quote.paidAmount
        || currentQuote.cancellationFee !== quote.cancellationFee
        || currentQuote.transferFee !== quote.transferFee
        || currentQuote.refundAmount !== quote.refundAmount) {
        throw new Error("注文金額が変更されました");
      }
      const nextStatus = currentQuote.refundAmount > 0 ? "refund_pending" : "cancelled";
      transaction.update(orderRef, {
        status: nextStatus,
        refund: currentQuote,
        updatedAt: serverTimestamp()
      });
      return { ...currentQuote, status: nextStatus };
    });
    const { status, ...refund } = result;
    Object.assign(row, { status, refund });
    window.triggerHaptic?.("light");
    window.showToast?.(result.refundAmount > 0 ? "返金待ちにしました" : "返金なしでキャンセルを完了しました", "success");
    await paintAdmin();
  } catch (error) {
    console.warn("go refund start:", error?.code || error);
    button.disabled = false;
    button.textContent = "キャンセル・返金へ";
    window.showToast?.("キャンセル・返金を確定できませんでした。注文状態を再読み込みしてください。", "error");
  }
}
async function completeRefund(orderId, button) {
  const order = adminOrders.find((row) => row.id === orderId);
  if (!order || order.status !== "refund_pending" || !order.refund?.bankAccount) return;
  if (!window.confirm(`注文 ${order.orderCode} の返金を完了にしますか？\n完了と同時に返金先口座情報を削除します。`)) return;
  button.disabled = true;
  button.textContent = "処理中…";
  try {
    await updateDoc(doc(db(), "goOrders", orderId), {
      status: "refunded",
      "refund.bankAccount": deleteField(),
      "refund.bankAccountDeletedAt": serverTimestamp(),
      "refund.completedAt": serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    order.status = "refunded";
    order.refund = { ...order.refund, bankAccount: undefined };
    window.triggerHaptic?.("light");
    window.showToast?.("返金完了にしました。口座情報は削除されました。", "success");
    await paintAdmin();
  } catch (error) {
    console.warn("go refund complete:", error?.code || error);
    button.disabled = false;
    button.textContent = "返金完了にする";
    window.showToast?.("返金を完了にできませんでした。口座情報は保持されています。", "error");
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
window.openGoBankAdmin = openAdmin;

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", subscribe);
else subscribe();
document.getElementById("go-bank-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "go-bank-modal") closeSheet();
});
document.getElementById("go-bank-cart-btn")?.addEventListener("click", () => {
  if (!campaign?.active || sheetMode === "admin") return;
  if (!uid()) { window.openAuthChoiceModal?.() || window.login?.(); return; }
  if (!document.getElementById("go-bank-modal")?.classList.contains("is-open")) modal(true);
  renderCart();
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
