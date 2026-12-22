(function () {
  const CART_KEY = "mybias_go_cart_official";
  const CART_VIEW_CACHE_KEY = "mybias_go_cart_view_v1";
  const GO_SHIPPING_RATE = 250;
  const GO_SHIPPING_ITEM_UNIT = 5;
  const selected = new Set();
  let addressHtml = "";
  let addressLoadedFor = "";
  let activeGoOrderCount = Number(window.getGoOrderStatusCount?.()) || 0;
  let paintGeneration = 0;

  function goShippingFeeForItemCount(itemCount) {
    const quantity = Math.max(0, Math.floor(Number(itemCount) || 0));
    return quantity > 0 ? Math.ceil(quantity / GO_SHIPPING_ITEM_UNIT) * GO_SHIPPING_RATE : 0;
  }

  function cartViewCacheKey(campaignId = "official") {
    const uid = window.__readFirebaseUser?.()?.uid || window.currentUser?.uid || window.auth?.currentUser?.uid || "";
    return `${CART_VIEW_CACHE_KEY}:${campaignId}:${uid ? `user:${encodeURIComponent(uid)}` : "guest"}`;
  }
  function cartStorageKey(campaignId = "official") {
    const uid = window.__readFirebaseUser?.()?.uid || window.currentUser?.uid || "";
    const key = campaignId === "official" ? CART_KEY : `${CART_KEY}:${campaignId}`;
    return uid ? `${key}:user:${encodeURIComponent(uid)}` : key;
  }
  function readCartViewCache(campaignId) {
    try {
      const raw = JSON.parse(localStorage.getItem(cartViewCacheKey(campaignId)) || "null");
      return raw?.version === 1
        && String(raw.detail?.campaignId || "official") === campaignId
        && Array.isArray(raw.detail?.lines)
        && Array.isArray(raw.detail?.stored)
        ? { ...raw.detail, campaignId }
        : null;
    } catch (error) {
      console.warn("GO cart view cache read failed:", error?.name || error);
      return null;
    }
  }
  function writeCartViewCache(data) {
    const detail = {
      ready: true,
      campaignId: String(data.campaignId || "official"),
      active: !!data.active,
      recruitmentStatus: String(data.recruitmentStatus || "受付終了"),
      title: String(data.title || "公式 共同購入"),
      shippingFee: goShippingFeeForItemCount((data.lines || []).reduce((sum, line) => sum + line.qty, 0)),
      photo: String(data.photo || ""),
      roundReady: !!data.roundReady,
      roundInventoryError: !!data.roundInventoryError,
      round: Number(data.round) || 0,
      remainingMembers: Number(data.remainingMembers) || 0,
      lines: (data.lines || []).map((line) => ({
        memberId: String(line.memberId || ""),
        memberName: String(line.memberName || ""),
        kind: String(line.kind || ""),
        qty: Math.max(0, Math.floor(Number(line.qty) || 0)),
        unitPrice: Number(line.unitPrice) || 0,
        available: !!line.available,
        pending: !!line.pending
      })).filter((line) => line.memberId && line.qty > 0),
      stored: (data.stored || []).map((row) => ({
        memberId: String(row.memberId || ""),
        qty: Math.max(0, Math.floor(Number(row.qty) || 0))
      })).filter((row) => row.memberId && row.qty > 0),
      missing: (data.missing || []).map((row) => ({
        memberId: String(row.memberId || ""),
        qty: Math.max(0, Math.floor(Number(row.qty) || 0))
      })).filter((row) => row.memberId && row.qty > 0),
      count: Math.max(0, Math.floor(Number(data.count) || 0))
    };
    try {
      localStorage.setItem(cartViewCacheKey(detail.campaignId), JSON.stringify({ version: 1, detail }));
    } catch (error) {
      console.warn("GO cart view cache save failed:", error?.name || error);
    }
    return detail;
  }
  function displayDetail(data = detail()) {
    if (data.ready) return writeCartViewCache(data);
    const cached = readCartViewCache(String(data.campaignId || "official"));
    if (!cached) return data;
    const stored = Array.isArray(data.stored) && (data.stored.length || !cached.stored.length)
      ? data.stored
      : cached.stored;
    const cachedLines = new Map(cached.lines.map((line) => [String(line.memberId), line]));
    const lines = stored.map((row) => {
      const oldLine = cachedLines.get(String(row.memberId));
      return oldLine
        ? { ...oldLine, qty: row.qty }
        : {
          memberId: String(row.memberId),
          memberName: decodeId(row.memberId),
          kind: "",
          qty: row.qty,
          unitPrice: 0,
          available: false,
          pending: true
        };
    }).filter((line) => line.memberId && line.qty > 0);
    const updated = {
      ...cached,
      lines,
      stored,
      missing: [],
      count: stored.reduce((sum, row) => sum + row.qty, 0)
    };
    writeCartViewCache(updated);
    return { ...updated, cached: true };
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => {
      if (ch === "&") return "&" + "amp;";
      if (ch === "<") return "&" + "lt;";
      if (ch === ">") return "&" + "gt;";
      if (ch === '"') return "&" + "quot;";
      return "&" + "#39;";
    });
  }
  function yen(n) {
    return "¥" + Number(n || 0).toLocaleString("ja-JP");
  }
  function decodeId(id) {
    try { return decodeURIComponent(String(id || "")); } catch (_) { return String(id || ""); }
  }
  function readFallback(campaignId = "official") {
    try {
      const raw = JSON.parse(localStorage.getItem(cartStorageKey(campaignId)) || "null");
      const items = Array.isArray(raw)
        ? raw
        : [raw?.items, raw?.cartItems, raw?.cart, raw?.lines, raw?.products].find(Array.isArray)
          || (raw?.memberId || raw?.productId || raw?.id ? [raw] : []);
      return items.map((item) => ({
        memberId: String(item?.memberId || item?.productId || item?.id || ""),
        qty: Math.max(0, Math.min(20, Math.floor(Number(item?.qty ?? item?.quantity ?? item?.count) || 0)))
      })).filter((item) => item.memberId && item.qty > 0);
    } catch (_) {
      return [];
    }
  }
  function detail() {
    if (typeof window.getGoCartDetail === "function") return window.getGoCartDetail();
    const stored = readFallback();
    return {
      ready: false,
      campaignId: "official",
      active: false,
      recruitmentStatus: "受付終了",
      title: "公式 共同購入",
      shippingFee: 0,
      photo: "",
      lines: [],
      stored,
      missing: [],
      count: stored.reduce((sum, row) => sum + row.qty, 0)
    };
  }
  function orderableLines(data) {
    if (data.ready) return data.lines || [];
    return (data.stored || []).map((row) => ({
      memberId: row.memberId,
      memberName: decodeId(row.memberId),
      kind: "",
      qty: row.qty,
      unitPrice: 0,
      pending: true
    }));
  }
  const seen = new Set();
  function syncSelection(lines) {
    const ids = new Set(lines.map((line) => String(line.memberId)));
    Array.from(selected).forEach((id) => { if (!ids.has(id)) selected.delete(id); });
    Array.from(seen).forEach((id) => { if (!ids.has(id)) seen.delete(id); });
    lines.forEach((line) => {
      const id = String(line.memberId);
      if (seen.has(id)) return;
      seen.add(id);
      selected.add(id);
    });
  }
  function lineName(line) {
    const name = line.memberName || decodeId(line.memberId);
    return line.kind ? `${name} / ${line.kind}` : name;
  }

  async function loadAddress() {
    const uid = window.currentUser?.uid || window.auth?.currentUser?.uid || "";
    if (!uid || typeof window.loadPrivateShipping !== "function") {
      addressHtml = `<button type="button" class="cart-address" data-cart-address><span>配送先</span><strong>ログインすると住所を表示できます</strong></button>`;
      addressLoadedFor = "";
      return;
    }
    if (addressLoadedFor === uid && addressHtml) return;
    let ship = {};
    try { ship = await window.loadPrivateShipping(uid) || {}; } catch (_) { ship = {}; }
    if (uid !== (window.currentUser?.uid || window.auth?.currentUser?.uid || "")) return;
    const place = [ship.name, ship.zip, ship.address1, ship.address2].filter(Boolean).join(" ");
    addressHtml = place
      ? `<button type="button" class="cart-address" data-cart-address><span>配送先</span><strong>${esc(place)}</strong></button>`
      : `<button type="button" class="cart-address" data-cart-address><span>配送先</span><strong>未登録です。住所を設定</strong></button>`;
    addressLoadedFor = uid;
  }

  function render(data) {
    const root = document.getElementById("cart-page-body");
    if (!root || document.getElementById("cart-page")?.classList.contains("hidden")) return;
    const cached = !!data.cached;
    const lines = orderableLines(data);
    const missing = data.ready ? (data.missing || []) : [];
    if (!lines.length && !missing.length) {
      selected.clear();
      seen.clear();
    } else syncSelection(lines);
    const checked = lines.filter((line) => selected.has(String(line.memberId)) && line.available);
    const goods = checked.reduce((sum, line) => sum + (Number(line.unitPrice) || 0) * line.qty, 0);
    const itemCount = checked.reduce((sum, line) => sum + Math.max(0, Math.floor(Number(line.qty) || 0)), 0);
    const shipping = goShippingFeeForItemCount(itemCount);
    const total = goods + shipping;
    const ordersLink = activeGoOrderCount > 0
      ? `<button type="button" class="cart-go-orders-link" data-cart-orders>共同購入の注文情報を見る（${esc(activeGoOrderCount)}件）</button>`
      : "";
    const availableLines = lines.filter((line) => line.available);
    const allOn = availableLines.length > 0 && checked.length === availableLines.length;
    const thumb = data.photo
      ? `<img class="cart-thumb" src="${esc(data.photo)}" alt="">`
      : `<span class="cart-thumb is-empty" aria-hidden="true"></span>`;
    const rows = lines.map((line) => {
      const id = String(line.memberId);
      const on = selected.has(id) && line.available;
      return `<article class="cart-line">
        <input type="checkbox" data-cart-check="${esc(id)}" ${on ? "checked" : ""} ${line.available && !cached ? "" : "disabled"} aria-label="${esc(lineName(line))}を選択">
        ${thumb}
        <div class="cart-line-copy">
          <strong>${esc(data.title || "公式 共同購入")}</strong>
          <span>${esc(line.memberName || decodeId(id))}</span>
          ${line.kind ? `<span>${esc(line.kind)}</span>` : ""}
          <em class="cart-tag">共同購入</em>
          ${line.available ? "" : `<em class="cart-tag is-waiting">${data.roundReady ? "次の枠待ち" : data.roundInventoryError ? "販売状況を取得できません" : "販売状況を確認中"}</em>`}
        </div>
      </article>
      <div class="cart-edit${on ? "" : " is-off"}">
        <div class="cart-edit-name">${esc(lineName(line))}</div>
        <button type="button" class="cart-edit-remove" data-cart-remove="${esc(id)}" aria-label="削除" ${cached ? "disabled" : ""}>×</button>
        <div class="cart-stepper">
          <button type="button" data-cart-dec="${esc(id)}" aria-label="数量を減らす" ${!cached && data.ready && line.available ? "" : "disabled"}>−</button>
          <span>${esc(line.qty)}</span>
          <button type="button" data-cart-inc="${esc(id)}" aria-label="数量を増やす" disabled>＋</button>
        </div>
        <div class="cart-price">${line.pending ? "確認中" : yen((Number(line.unitPrice) || 0) * line.qty)}<small>税込・送料込<br>※日本国内のみ</small></div>
      </div>`;
    }).join("");
    const missingHtml = missing.length ? `<section class="cart-group"><h2>現在申し込めない商品</h2><p class="cart-group-note">募集から外れたため、削除できます。</p>${missing.map((row) => `<div class="cart-line"><span></span><span class="cart-thumb is-empty"></span><div class="cart-line-copy"><strong>${esc(decodeId(row.memberId))}</strong><span>${esc(row.qty)}点</span></div></div>`).join("")}</section>` : "";
    root.innerHTML = `
      ${addressHtml}
      ${ordersLink}
      ${lines.length || missing.length ? `<div class="cart-bulk">
        <label><input type="checkbox" data-cart-all ${allOn ? "checked" : ""} ${availableLines.length && !cached ? "" : "disabled"}>全て</label>
        <div class="cart-bulk-actions">
          ${missing.length ? `<button type="button" class="cart-text-btn" data-cart-drop-missing ${cached ? "disabled" : ""}>品切れ商品を削除</button>` : ""}
          <button type="button" class="cart-text-btn" data-cart-delete ${cached ? "disabled" : ""}>削除</button>
        </div>
      </div>
      <section class="cart-group">
        <h2>${esc(data.title || "公式 共同購入")}</h2>
        <p class="cart-group-note">募集状態：${esc(data.recruitmentStatus || "受付終了")}</p>
        <p class="cart-group-note">同時発送される商品をまとめました。入金確認後にまとめて発送します。</p>
        ${rows || `<p class="cart-group-note">申し込める商品はありません。</p>`}
        <button type="button" class="cart-outline" data-cart-checkout ${!cached && checked.length && data.ready && data.active && checked.every((line) => line.available) ? "" : "disabled"}>今すぐ申し込む</button>
      </section>
      ${missingHtml}
      <section class="cart-summary" aria-label="ご注文金額">
        <h2 style="margin:0 0 8px;font-size:15px">ご注文金額</h2>
        <div><span>商品合計</span><strong>${yen(goods)}</strong></div>
        <div><span>想定送料（${itemCount}個）</span><strong>${yen(shipping)}</strong></div>
        <hr>
        <p class="is-total"><span>合計想定金額</span><strong>${yen(total)}</strong></p>
        <p class="cart-ship-footnote"><span>5個ごとに250円 · 税込・送料込 · ※日本国内のみ</span></p>
      </section>
      <button type="button" class="cart-pay" data-cart-checkout ${!cached && checked.length && data.ready && data.active && checked.every((line) => line.available) ? "" : "disabled"}>選択した商品を申し込む</button>`
      : `<div class="cart-empty">
          <div class="cart-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path stroke-linecap="round" stroke-linejoin="round" d="M3 4h2.2l1.2 11.2a1.6 1.6 0 001.6 1.4H17a1.6 1.6 0 001.56-1.25L20.2 8H6.2"/><circle cx="9" cy="20" r="1.2" fill="currentColor" stroke="none"/><circle cx="17" cy="20" r="1.2" fill="currentColor" stroke="none"/></svg></div>
          <p>カートに商品が入っていません（公式・共同購入の商品がここに入ります）</p>
          <button type="button" class="cart-outline" data-cart-shop>お買い物はこちら</button>
        </div>`}
    `;
  }

  async function paint() {
    if (window.currentPageTab !== "cart") return;
    const generation = ++paintGeneration;
    activeGoOrderCount = Number(window.getGoOrderStatusCount?.()) || activeGoOrderCount;
    const uid = window.currentUser?.uid || window.auth?.currentUser?.uid || "";
    if (addressLoadedFor !== uid) addressHtml = "";
    const cached = readCartViewCache();
    const current = detail();
    if (cached) render({ ...cached, cached: true });
    else if (current.ready) render(displayDetail(current));
    else renderLoading();
    window.refreshGoOrderStatusCount?.().catch((error) => {
      console.warn("GO order count refresh failed", error?.code || error);
    });
    await loadAddress();
    if (generation === paintGeneration && window.currentPageTab === "cart") {
      const latest = detail();
      const latestCache = readCartViewCache();
      if (latest.ready || latestCache) render(displayDetail(latest));
      else renderLoading();
    }
  }
  function renderLoading() {
    const root = document.getElementById("cart-page-body");
    if (!root || document.getElementById("cart-page")?.classList.contains("hidden")) return;
    root.innerHTML = `${addressHtml || `<div class="cart-address cart-address-loading"><span>配送先</span><strong>読み込み中…</strong></div>`}
      <div class="cart-loading" role="status" aria-label="カートを読み込み中">
        <span class="cart-loading-line is-wide"></span>
        <span class="cart-loading-line"></span>
        <span class="cart-loading-line is-short"></span>
      </div>`;
  }
  function updateCartView(data) {
    if (data?.ready) return displayDetail(data);
    const cached = displayDetail(data || detail());
    return cached.cached ? cached : null;
  }

  function shop() {
    const data = detail();
    if (data.ready && typeof window.openGoBankSheet === "function") {
      window.openGoBankSheet(data.campaignId);
      return;
    }
    if (typeof window.openSearchPage === "function") window.openSearchPage();
    else window.switchTab?.("home");
  }
  async function checkout() {
    const data = detail();
    const ids = orderableLines(data).filter((line) => selected.has(String(line.memberId)) && !line.pending && line.available).map((line) => line.memberId);
    if (!ids.length) {
      window.showToast?.("申し込む商品を選択してください", "info");
      return;
    }
    if (typeof window.openGoCartCheckout === "function") await window.openGoCartCheckout(ids, data.campaignId);
    else window.openGoBankSheet?.(data.campaignId);
  }

  document.getElementById("cart-page")?.addEventListener("click", (event) => {
    const target = event.target.closest("[data-cart-shop],[data-cart-orders],[data-cart-checkout],[data-cart-address],[data-cart-all],[data-cart-check],[data-cart-remove],[data-cart-dec],[data-cart-inc],[data-cart-delete],[data-cart-drop-missing]");
    if (!target) return;
    if (target.hasAttribute("data-cart-shop")) { shop(); return; }
    if (target.hasAttribute("data-cart-orders")) { window.openGoOrderStatus?.(); return; }
    if (target.hasAttribute("data-cart-address")) {
      if (typeof window.openAddressBook === "function") window.openAddressBook();
      else window.showToast?.("住所設定を開けませんでした", "error");
      addressLoadedFor = "";
      return;
    }
    if (target.hasAttribute("data-cart-checkout")) { checkout(); return; }
    const data = detail();
    const lines = orderableLines(data);
    if (target.hasAttribute("data-cart-all")) {
      if (target.checked) lines.filter((line) => line.available).forEach((line) => selected.add(String(line.memberId)));
      else selected.clear();
      render(data);
      return;
    }
    const id = target.getAttribute("data-cart-check") || target.getAttribute("data-cart-remove") || target.getAttribute("data-cart-dec") || target.getAttribute("data-cart-inc");
    if (target.hasAttribute("data-cart-check") && id) {
      if (target.checked) selected.add(id);
      else selected.delete(id);
      render(data);
      return;
    }
    if (target.hasAttribute("data-cart-delete")) {
      const ids = lines.filter((line) => selected.has(String(line.memberId))).map((line) => line.memberId);
      if (!ids.length) { window.showToast?.("削除する商品を選択してください", "info"); return; }
      window.removeGoCartIds?.(ids);
      ids.forEach((item) => selected.delete(String(item)));
      return;
    }
    if (target.hasAttribute("data-cart-drop-missing")) {
      window.removeGoCartIds?.((data.missing || []).map((row) => row.memberId));
      return;
    }
    const current = lines.find((line) => String(line.memberId) === String(id));
    if (!current || !id) return;
    if (target.hasAttribute("data-cart-remove")) {
      window.setGoCartQty?.(id, 0);
      selected.delete(String(id));
      return;
    }
    if (target.hasAttribute("data-cart-dec")) window.setGoCartQty?.(id, current.qty - 1);
    if (target.hasAttribute("data-cart-inc")) window.setGoCartQty?.(id, current.qty + 1);
  });

  window.renderCartPage = paint;
  window.addEventListener("go-cart-changed", (event) => {
    const current = updateCartView(event.detail || detail());
    if (window.currentPageTab === "cart") {
      if (current) render(current);
      else renderLoading();
    }
  });
  window.addEventListener("go-orders-count-changed", (event) => {
    activeGoOrderCount = Number(event.detail?.count) || 0;
    if (window.currentPageTab === "cart") {
      const current = updateCartView(detail());
      if (current) render(current);
      else renderLoading();
    }
  });
  window.addEventListener("focus", () => {
    if (window.currentPageTab !== "cart") return;
    addressLoadedFor = "";
    paint();
  });
  document.getElementById("cart-page-back")?.addEventListener("click", () => {
    const back = window.__cartReturnTab && window.__cartReturnTab !== "cart" ? window.__cartReturnTab : "home";
    window.switchTab?.(back);
  });
})();
