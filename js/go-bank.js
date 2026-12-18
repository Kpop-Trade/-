import { Timestamp, onSnapshot, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, query, where, orderBy, limit, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";

const CAMPAIGN_ID = "official";
const STATUS_LABEL = {
  pending: "確認待ち",
  awaiting_payment: "入金待ち",
  reported: "振込報告済み",
  confirmed: "入金確認済み",
  preparing: "発送準備中",
  shipped: "発送済み",
  cancelled: "キャンセル"
};
const MEMBERS = ["ウォニ", "ミンジュ", "イロハ", "モカ", "ユナ"];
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

function db() { return window.db; }
function uid() { return window.currentUser?.uid || window.auth?.currentUser?.uid || ""; }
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

function offeredMembers() {
  return (Array.isArray(campaign?.members) ? campaign.members : []).filter((m) => Number(m.unitPrice) > 0 && m.name);
}
function selectedItems() {
  return offeredMembers().map((m) => {
    const qty = Math.max(0, Math.min(20, Number(document.getElementById("go-qty-" + m.id)?.value) || 0));
    return { memberId: m.id, memberName: m.name, qty, unitPrice: Number(m.unitPrice) || 0 };
  }).filter((item) => item.qty > 0);
}
function totals() {
  const items = selectedItems();
  const goods = items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
  const shippingFee = items.length ? Number(campaign?.shippingFee) || 0 : 0;
  return { items, goods, shippingFee, total: goods + shippingFee };
}
function paintTotal() {
  const box = document.getElementById("go-total");
  if (!box) return;
  const t = totals();
  box.textContent = t.items.length
    ? `商品 ${yen(t.goods)} ＋ 送料 ${yen(t.shippingFee)} ＝ 合計 ${yen(t.total)}`
    : "数量を選ぶと合計金額が出ます";
}

async function loadShipping() {
  if (!uid() || typeof window.loadPrivateShipping !== "function") return {};
  try { return await window.loadPrivateShipping(uid()) || {}; }
  catch (_) { return {}; }
}

function renderForm(shipping) {
  title("公式 共同購入");
  const members = offeredMembers();
  const terms = campaign?.termsNote || "アルバム・シリアルの取り扱いは募集要項に従います。転送・転売目的の応募はお断りする場合があります。";
  body().innerHTML = `
    <div class="go-bank-note">支払い方法は<strong>銀行振込限定</strong>です。他の決済は使えません。応募した時点で入金待ちになり、この注文の本人だけに振込先口座を表示します。</div>
    ${policyCard()}
    <p class="go-bank-muted" style="margin-top:8px">${esc(campaign?.title || "公式共同購入")} / 支払期限 ${esc(campaign?.paymentDeadlineHours || 48)}時間</p>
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
    <label class="go-bank-label">希望メンバーと数量</label>
    ${members.map((m) => `<div class="go-bank-row" style="margin-top:8px"><span style="flex:1;font-size:13px;font-weight:700">${esc(m.name)} <span class="go-bank-muted">${yen(m.unitPrice)}</span></span><input id="go-qty-${esc(m.id)}" type="number" min="0" max="20" value="0" inputmode="numeric" aria-label="${esc(m.name)}の数量"></div>`).join("")}
    <p id="go-err-items" class="go-bank-error"></p>
    <div id="go-total" class="go-bank-total">数量を選ぶと合計金額が出ます</div>
    <label class="go-bank-check"><input id="go-agree-bank" type="checkbox">銀行振込限定であることに同意します</label>
    <label class="go-bank-check"><input id="go-agree-cancel" type="checkbox">支払期限を過ぎると自動キャンセルになることに同意します</label>
    <label class="go-bank-check"><input id="go-agree-fee" type="checkbox">振込手数料は応募者負担であることに同意します</label>
    <label class="go-bank-check"><input id="go-agree-terms" type="checkbox">${esc(terms)}</label>
    <label class="go-bank-check"><input id="go-agree-cancel-policy" type="checkbox">確定後のキャンセルは一律20%＋振込手数料がかかることに同意します</label>
    <p id="go-err-agree" class="go-bank-error"></p>
    <button id="go-submit" type="button" class="go-bank-submit">この内容で応募する</button>
    <div id="go-liquid-confirm" class="liquid-confirm-slot"></div>
    <button type="button" class="go-bank-textbtn" style="width:auto;height:auto;padding:8px 12px;margin-top:10px;font-size:12px" id="go-orders-btn">申込状況を見る</button>
  `;
  const refreshConfirm = () => {
    paintTotal();
    syncGoLiquidConfirm();
  };
  body().querySelectorAll("input").forEach((input) => {
    input.addEventListener("input", refreshConfirm);
    input.addEventListener("change", refreshConfirm);
  });
  document.getElementById("go-submit").onclick = submitOrder;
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
    const itemsOk = !!totals().items.length;
    const agreed = ["go-agree-bank", "go-agree-cancel", "go-agree-fee", "go-agree-terms", "go-agree-cancel-policy"].every((id) => document.getElementById(id)?.checked);
    return !!(name && katakana(kana) && zipOk(zip) && address1 && phone && katakana(transfer) && contact && itemsOk && agreed);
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
  let ok = true;
  const fail = (id, message) => { setError(id, message); if (message) ok = false; };
  fail("go-err-name", name ? "" : "氏名を入力してください");
  fail("go-err-kana", katakana(kana) ? "" : "フリガナはカタカナで入力してください");
  fail("go-err-zip", zipOk(zip) ? "" : "郵便番号は7桁で入力してください（例: 123-4567）");
  fail("go-err-address", address1 ? "" : "住所を入力してください");
  fail("go-err-phone", phone ? "" : "電話番号を入力してください");
  fail("go-err-transfer", katakana(transfer) ? "" : "振込名義はカタカナで入力してください");
  fail("go-err-contact", contact ? "" : "X ID またはメールアドレスを入力してください");
  fail("go-err-items", totals().items.length ? "" : "希望メンバーの数量を1つ以上入れてください");
  const agreed = ["go-agree-bank", "go-agree-cancel", "go-agree-fee", "go-agree-terms", "go-agree-cancel-policy"].every((id) => document.getElementById(id).checked);
  fail("go-err-agree", agreed ? "" : "注意事項への同意が必要です");
  return ok ? { name, kana, zip, address1, address2: document.getElementById("go-address2").value.trim(), phone, transfer, contact, sync: document.getElementById("go-sync").checked } : null;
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
const PAID_STATUSES = ["reported", "confirmed", "preparing", "shipped"];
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

function renderSubmitted(order) {
  title("応募を受け付けました");
  body().innerHTML = `
    <div class="go-bank-pay">
      <div style="font-size:18px;font-weight:900">注文番号 ${esc(order.orderCode)}</div>
      <p>応募を受け付けました。ステータスは入金待ちです。下記の振込先へ、支払期限までに銀行振込してください。</p>
      <div id="go-pay-${esc(order.id)}" class="go-bank-muted" style="margin-top:8px">振込先を確認しています…</div>
    </div>
    ${policyCard()}
    <button type="button" class="go-bank-submit" id="go-orders-btn">申込状況を見る</button>
  `;
  document.getElementById("go-orders-btn").onclick = () => renderMyOrders();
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

async function myOrders() {
  const snap = await getDocs(query(collection(db(), "goOrders"), where("uid", "==", uid()), limit(50)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
}
async function renderMyOrders() {
  title("申込状況");
  body().innerHTML = `<p class="go-bank-muted">読み込み中…</p>`;
  const orders = await myOrders();
  const back = `<button type="button" class="go-bank-submit" id="go-back" style="background:#111827">募集に戻る</button>`;
  if (!orders.length) {
    body().innerHTML = progressHtml() + `<p>まだ申込はありません。</p>` + back;
    document.getElementById("go-back").onclick = () => openSheet();
    return;
  }
  body().innerHTML = progressHtml() + orders.map((order) => `
    <article class="go-bank-card" data-order="${esc(order.id)}">
      <div style="display:flex;justify-content:space-between;gap:8px"><strong>${esc(order.orderCode)}</strong><span class="go-bank-status">${esc(STATUS_LABEL[order.status] || order.status)}</span></div>
      <div class="go-bank-muted">${yen(order.totalAmount)} / 期限 ${esc(when(order.paymentDeadline))}</div>
      <div style="margin-top:4px">${(order.items || []).map((item) => `${esc(item.memberName)}×${esc(item.qty)}`).join("、")}</div>
      ${order.status === "pending" || order.status === "awaiting_payment" ? policyCard() : ""}
      ${order.status === "pending" ? `<p class="go-bank-muted" style="margin-top:8px">確認待ちの申込です。運営が入金待ちにすると振込先が表示されます。</p>` : ""}
      ${order.status === "cancelled" ? `<aside class="go-cancel-policy"><strong>キャンセル内訳</strong><p>${esc(cancelStoredText(order))}</p></aside>` : ""}
      ${order.status === "awaiting_payment" ? `<div id="go-pay-${esc(order.id)}" class="go-bank-muted" style="margin-top:8px">振込先を確認しています…</div><label class="go-bank-label">振込日（任意）</label><input id="go-date-${esc(order.id)}" type="date"><label class="go-bank-label">メモ（任意）</label><input id="go-memo-${esc(order.id)}" maxlength="200"><button type="button" class="go-bank-submit" data-report="${esc(order.id)}">振込完了を報告する</button>` : ""}
    </article>`).join("") + back;
  body().querySelectorAll("[data-report]").forEach((button) => {
    button.onclick = () => reportOrder(button.getAttribute("data-report"), button);
  });
  document.getElementById("go-back").onclick = () => openSheet();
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
  body().innerHTML = `<p class="go-bank-muted">読み込み中…</p>`;
  const shipping = await loadShipping();
  renderForm(shipping);
}
function closeSheet() {
  modal(false);
}
window.openGoBankSheet = openSheet;
window.closeGoBankSheet = closeSheet;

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
}

function subscribe() {
  if (!db() || !onSnapshot) { setTimeout(subscribe, 400); return; }
  onSnapshot(doc(db(), "goCampaigns", CAMPAIGN_ID), (snap) => {
    campaign = snap.exists() ? snap.data() : null;
    applyBanner();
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
  title("共同購入の管理");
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
      <button type="button" class="go-bank-copy" id="go-admin-csv">CSV</button>
    </div>
    <div id="go-admin-list"></div>
  `;
    document.getElementById("go-admin-save").onclick = saveCampaign;
    body().querySelectorAll("[data-progress]").forEach((button) => {
      button.onclick = () => saveProgress(button.getAttribute("data-progress"), button);
    });
    document.getElementById("go-bank-save").onclick = saveBank;
    document.getElementById("go-admin-q").oninput = () => paintAdmin();
    document.getElementById("go-admin-status").onchange = () => paintAdmin();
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
      <div class="go-bank-row" style="margin-top:8px">
        <select data-status="${esc(order.id)}">${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${order.status === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
        <button type="button" class="go-bank-copy" data-save="${esc(order.id)}">更新</button>
      </div>
      <div class="go-cancel-box" id="go-cancel-box-${esc(order.id)}" ${order.status === "cancelled" ? "" : "hidden"}>
        <label class="go-bank-label">返金時の振込手数料（実費・円）</label>
        <input id="go-cancel-transfer-${esc(order.id)}" type="number" min="0" max="100000" value="${esc(order.cancellationTransferFee || 0)}">
        <p id="go-cancel-preview-${esc(order.id)}" class="go-bank-muted"></p>
      </div>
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
      if (next === "cancelled" && row) {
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
