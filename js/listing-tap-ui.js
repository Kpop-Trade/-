/**
 * 出品画面のタップ選択 UI（取引種別・グループ／メンバー・価格・状態・説明チップ、商品名自動入力）
 * 既存の AI検索・X URL・下書き・出品送信・テンプレート・バリデーションは壊さない。
 */
(function () {
  "use strict";

  const PRICE_CHIPS = [300, 400, 500, 600, 800, 1000, 1500];
  const CONDITION_CHIPS = [
    { label: "美品", value: "good" },
    { label: "初期傷あり", value: "fair" },
    { label: "未開封", value: "new" },
    { label: "未使用に近い", value: "near_new" },
    { label: "傷や汚れあり", value: "poor" }
  ];
  const DESC_CHIPS = [
    "硬質ケース＋防水で発送",
    "即購入OK",
    "まとめ買い割引あり",
    "スリーブ保管・折れなし"
  ];
  const POPULAR_GROUPS = [
    "ILLIT", "LE SSERAFIM", "aespa", "IVE", "NewJeans", "TWICE",
    "Stray Kids", "SEVENTEEN", "ENHYPEN", "BTS", "NiziU", "BABYMONSTER"
  ];

  let titleManual = false;
  let selectedMemberForTitle = "";
  let selectedAlbumName = "";
  let bound = false;

  function byId(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[ch]);
  }

  function currentMode() {
    return String(window.__listingPostMode || window.postMode || "card_sell");
  }

  function tradeKindFromMode(mode) {
    const m = String(mode || "");
    if (m === "exchange") return "exchange";
    if (m === "buy") return "want";
    return "sell";
  }

  function modeFromTradeKind(kind) {
    if (kind === "exchange") return "exchange";
    if (kind === "want") return "buy";
    const cur = currentMode();
    if (cur.endsWith("_sell")) return cur;
    return "card_sell";
  }

  function syncTradeTypeClass(kind) {
    const modal = byId("post-modal");
    if (!modal) return;
    modal.classList.toggle("is-trade-sell", kind === "sell");
    modal.classList.toggle("is-trade-exchange", kind === "exchange");
    modal.classList.toggle("is-trade-want", kind === "want");
  }

  function renderTradeType(kind) {
    const host = byId("listing-trade-type");
    if (!host) return;
    const items = [
      { id: "sell", label: "売り（譲渡）" },
      { id: "exchange", label: "交換" },
      { id: "want", label: "欲しい" }
    ];
    host.innerHTML = items.map((item) => (
      `<button type="button" class="listing-trade-btn${item.id === kind ? " is-selected" : ""}" data-trade-kind="${item.id}" aria-pressed="${item.id === kind}">${item.label}</button>`
    )).join("");
  }

  function buildAutoTitle() {
    const group = byId("input-kpop-group")?.value || "";
    const album = selectedAlbumName && selectedAlbumName !== "すべて" ? selectedAlbumName : "";
    const member = selectedMemberForTitle || "";
    const parts = [album || group, member].filter(Boolean);
    return parts.join(" / ").slice(0, 40);
  }

  function applyAutoTitle(force) {
    const give = byId("input-give");
    if (!give) return;
    if (!force && titleManual) {
      updateGivePreview();
      return;
    }
    const next = buildAutoTitle();
    if (!next) {
      updateGivePreview();
      return;
    }
    if (force || !give.value.trim() || give.dataset.autoFilled === "1") {
      give.value = next;
      give.dataset.autoFilled = "1";
      titleManual = false;
      give.dispatchEvent(new Event("input", { bubbles: true }));
    }
    updateGivePreview();
  }

  function updateGivePreview() {
    const preview = byId("listing-give-preview");
    const give = byId("input-give");
    if (!preview || !give) return;
    const text = give.value.trim();
    preview.textContent = text || "アルバム / メンバーから自動入力";
  }

  function renderGroupChips() {
    const host = byId("listing-group-chips");
    const select = byId("input-kpop-group");
    if (!host || !select) return;
    const selected = select.value || "ILLIT";
    const favorites = (typeof window.getKpopGroupChoices === "function"
      ? window.getKpopGroupChoices(selected)
      : null) || [];
    const groups = [];
    const seen = new Set();
    [...favorites, ...POPULAR_GROUPS, ...Array.from(select.options).map((o) => o.value)]
      .filter(Boolean)
      .forEach((name) => {
        if (seen.has(name) || name === "その他 K-POP") return;
        seen.add(name);
        groups.push(name);
      });
    const list = groups.slice(0, 18);
    if (!list.includes(selected) && selected) list.unshift(selected);
    host.innerHTML = list.map((name) => (
      `<button type="button" class="listing-chip${name === selected ? " is-selected" : ""}" data-group="${escapeHtml(name)}" aria-pressed="${name === selected}">${escapeHtml(name)}</button>`
    )).join("");
  }

  function renderMemberChips() {
    const host = byId("listing-member-chips");
    if (!host) return;
    const group = byId("input-kpop-group")?.value || "ILLIT";
    const members = (typeof window.getKpopGroupMembers === "function"
      ? window.getKpopGroupMembers(group)
      : (window.KPOP_GROUP_MEMBERS && window.KPOP_GROUP_MEMBERS[group]) || []) || [];
    const mode = currentMode();
    const isSell = String(mode).endsWith("_sell");
    const memberSelect = byId("input-member");
    const current = isSell
      ? selectedMemberForTitle
      : (memberSelect?.value || selectedMemberForTitle);
    const chips = members.map((name) => (
      `<button type="button" class="listing-chip${name === current ? " is-selected" : ""}" data-member="${escapeHtml(name)}" aria-pressed="${name === current}">${escapeHtml(name)}</button>`
    ));
    chips.push(
      `<button type="button" class="listing-chip${current === "指定なし" || (!current && !isSell) ? " is-selected" : ""}" data-member="指定なし" aria-pressed="${current === "指定なし"}">指定なし</button>`
    );
    host.innerHTML = chips.join("");
  }

  function renderPriceChips() {
    const host = byId("listing-price-chips");
    if (!host) return;
    const priceEl = byId("input-price");
    const current = Number(String(priceEl?.value || "").replace(/[^\d]/g, "")) || 0;
    host.innerHTML = PRICE_CHIPS.map((yen) => (
      `<button type="button" class="listing-chip${current === yen ? " is-selected" : ""}" data-price="${yen}" aria-pressed="${current === yen}">¥${yen.toLocaleString("ja-JP")}</button>`
    )).join("");
  }

  function renderConditionChips() {
    const host = byId("listing-condition-chips");
    const select = byId("input-condition");
    if (!host || !select) return;
    const current = select.value || "";
    host.innerHTML = CONDITION_CHIPS.map((item) => (
      `<button type="button" class="listing-chip${item.value === current ? " is-selected" : ""}" data-condition="${item.value}" aria-pressed="${item.value === current}">${item.label}</button>`
    )).join("");
  }

  function renderDescChips() {
    const host = byId("listing-desc-chips");
    if (!host) return;
    host.innerHTML = DESC_CHIPS.map((text) => (
      `<button type="button" class="listing-chip" data-desc-chip="${escapeHtml(text)}">${escapeHtml(text)}</button>`
    )).join("");
  }

  function shortenPaymentLabels() {
    document.querySelectorAll("#sell-payment-method-options [data-payment-method]").forEach((btn) => {
      const method = btn.dataset.paymentMethod;
      if (method === "azukari") btn.textContent = "アズカリ";
      else if (method === "payment_link") btn.textContent = "決済リンク";
      else if (method === "bank_transfer") btn.textContent = "銀行振込";
    });
  }

  function selectGroup(name) {
    const select = byId("input-kpop-group");
    if (!select || !name) return;
    if (![...select.options].some((o) => o.value === name)) {
      select.appendChild(new Option(name, name));
    }
    select.value = name;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    selectedMemberForTitle = "";
    selectedAlbumName = "";
    renderGroupChips();
    renderMemberChips();
    applyAutoTitle(false);
  }

  function selectMember(name) {
    const mode = currentMode();
    const isSell = String(mode).endsWith("_sell");
    selectedMemberForTitle = name === "指定なし" ? "" : name;
    const memberSelect = byId("input-member");
    if (memberSelect && !isSell) {
      if (name === "指定なし") {
        if (![...memberSelect.options].some((o) => o.value === "指定なし")) {
          memberSelect.appendChild(new Option("指定なし", "指定なし"));
        }
        memberSelect.value = "指定なし";
      } else if ([...memberSelect.options].some((o) => o.value === name || o.textContent.includes(name))) {
        const match = [...memberSelect.options].find((o) => o.value === name || o.textContent.includes(name));
        if (match) memberSelect.value = match.value;
      } else {
        memberSelect.appendChild(new Option(name, name));
        memberSelect.value = name;
      }
      memberSelect.classList.toggle("is-placeholder", !memberSelect.value);
      memberSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
    renderMemberChips();
    applyAutoTitle(false);
  }

  function selectPrice(yen) {
    const priceEl = byId("input-price");
    if (!priceEl) return;
    priceEl.value = String(yen);
    priceEl.dispatchEvent(new Event("input", { bubbles: true }));
    renderPriceChips();
  }

  function selectCondition(value) {
    const select = byId("input-condition");
    if (!select) return;
    select.value = value;
    select.classList.toggle("is-placeholder", !select.value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    renderConditionChips();
  }

  function insertDescChip(text) {
    const desc = byId("input-desc");
    if (!desc || !text) return;
    const next = [desc.value.trim(), text].filter(Boolean).join("\n").slice(0, 1000);
    desc.value = next;
    desc.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function switchTradeKind(kind) {
    const mode = modeFromTradeKind(kind);
    const prev = currentMode();
    if (mode === prev) {
      renderTradeType(kind);
      syncTradeTypeClass(kind);
      return;
    }
    // 入力値を保持したままモード切替
    const snapshot = {
      give: byId("input-give")?.value || "",
      want: byId("input-want")?.value || "",
      desc: byId("input-desc")?.value || "",
      price: byId("input-price")?.value || "",
      condition: byId("input-condition")?.value || "",
      member: byId("input-member")?.value || "",
      shipping: byId("input-shipping")?.value || "",
      paymentMethod: byId("sell-payment-method")?.value || "azukari",
      group: byId("input-kpop-group")?.value || "",
      titleManual,
      selectedMemberForTitle,
      selectedAlbumName
    };

    window.__listingPostMode = mode;
    try { window.postMode = mode; } catch (_) {}

    const isBuy = mode === "buy";
    const isActualSell = String(mode).endsWith("_sell");
    const isExchange = mode === "exchange";
    const isSell = isActualSell || isBuy;

    if (byId("want-container")) byId("want-container").classList.toggle("hidden", isBuy || isSell);
    if (byId("price-container")) byId("price-container").classList.toggle("hidden", !(isBuy || isSell));
    if (byId("listing-template-button")) byId("listing-template-button").classList.toggle("hidden", !isActualSell);
    if (byId("exchange-style-box")) byId("exchange-style-box").classList.toggle("hidden", !isExchange);

    const modal = byId("post-modal");
    if (modal) {
      modal.classList.add("post-modal--listing");
      modal.classList.toggle("post-modal--actual-sell", isActualSell);
    }

    const memberSelect = byId("input-member");
    const groupSelect = byId("input-kpop-group");
    if (memberSelect) {
      if (isActualSell) {
        memberSelect.replaceChildren(new Option("必須", ""), new Option("トレーディングカード", "トレーディングカード"));
        memberSelect.value = "トレーディングカード";
      } else if (groupSelect && typeof window.syncKpopMemberSelect === "function") {
        window.syncKpopMemberSelect(groupSelect, { preferFirstMember: false });
        if (snapshot.member) memberSelect.value = snapshot.member;
      }
      memberSelect.classList.toggle("is-placeholder", !memberSelect.value);
    }

    if (typeof window.applyListingLayout === "function") {
      // applyListingLayout は非公開の場合があるのでフォールバック
    }
    // placePrice / shipping / payment visibility
    const sellCard = byId("sell-price-card");
    if (sellCard) sellCard.classList.toggle("hidden", !isActualSell);
    if (byId("label-price")) byId("label-price").classList.toggle("hidden", isActualSell);
    if (byId("sell-payment-method-row")) byId("sell-payment-method-row").classList.toggle("hidden", !isActualSell);
    if (byId("shipping-row")) byId("shipping-row").classList.toggle("hidden", !isActualSell && !isExchange);
    if (byId("shipping-sell-fixed")) byId("shipping-sell-fixed").classList.toggle("hidden", !isActualSell);
    if (byId("shipping-exchange-select")) byId("shipping-exchange-select").classList.toggle("hidden", !isExchange);

    // 価格入力のホスト切替（既存ロジックに合わせる）
    const inputPrice = byId("input-price");
    const buyHost = byId("price-input-host-buy");
    const sellHost = byId("price-input-host-sell");
    if (inputPrice && buyHost && sellHost) {
      if (isActualSell) {
        sellHost.appendChild(inputPrice);
        inputPrice.className = "sell-price-input";
        inputPrice.type = "text";
        buyHost.classList.add("hidden");
      } else {
        buyHost.appendChild(inputPrice);
        inputPrice.className = "liquid-glass-input w-full rounded-xl p-2.5 text-gray-800";
        inputPrice.type = "number";
        buyHost.classList.remove("hidden");
      }
    }

    if (byId("label-give")) {
      byId("label-give").innerHTML = (isBuy ? "商品名（求）" : (isActualSell ? "商品名" : "商品名（譲）"))
        + ' <span class="text-[11px] text-gray-500 font-semibold">40字以内</span>';
    }
    if (byId("label-give-summary")) {
      byId("label-give-summary").textContent = isBuy ? "商品名（求）" : "商品名";
    }

    // restore snapshot
    if (byId("input-give")) byId("input-give").value = snapshot.give;
    if (byId("input-want")) byId("input-want").value = snapshot.want;
    if (byId("input-desc")) byId("input-desc").value = snapshot.desc;
    if (byId("input-price")) byId("input-price").value = snapshot.price;
    if (byId("input-condition") && snapshot.condition) byId("input-condition").value = snapshot.condition;
    if (byId("input-shipping") && snapshot.shipping) byId("input-shipping").value = snapshot.shipping;
    if (byId("sell-payment-method")) byId("sell-payment-method").value = snapshot.paymentMethod;
    titleManual = snapshot.titleManual;
    selectedMemberForTitle = snapshot.selectedMemberForTitle;
    selectedAlbumName = snapshot.selectedAlbumName;

    if (typeof window.syncSellPaymentFields === "function") window.syncSellPaymentFields();
    shortenPaymentLabels();
    renderTradeType(kind);
    syncTradeTypeClass(kind);
    refreshChips();
    updateGivePreview();
  }

  function refreshChips() {
    renderGroupChips();
    renderMemberChips();
    renderPriceChips();
    renderConditionChips();
    renderDescChips();
    shortenPaymentLabels();
  }

  function onModalOpen(mode) {
    titleManual = false;
    selectedMemberForTitle = "";
    selectedAlbumName = "";
    const give = byId("input-give");
    if (give) {
      // 空、またはこれから自動生成する前提なら上書き可にする
      const current = give.value.trim();
      give.dataset.autoFilled = (!current || current === buildAutoTitle()) ? "1" : "0";
      if (give.dataset.autoFilled === "0") titleManual = true;
    }
    const kind = tradeKindFromMode(mode || currentMode());
    renderTradeType(kind);
    syncTradeTypeClass(kind);
    refreshChips();
    // 初期グループ名などでプレースホルダ相当の自動タイトルを入れる
    applyAutoTitle(false);
    updateGivePreview();
    // 少し遅延してアルバム／メンバーが同期された後に再描画
    window.setTimeout(() => {
      refreshChips();
      applyAutoTitle(false);
    }, 80);
  }

  function bindOnce() {
    if (bound) return;
    bound = true;
    const body = byId("post-modal-body") || document;
    body.addEventListener("click", (event) => {
      const tradeBtn = event.target.closest("[data-trade-kind]");
      if (tradeBtn) {
        event.preventDefault();
        switchTradeKind(tradeBtn.dataset.tradeKind);
        return;
      }
      const groupBtn = event.target.closest("#listing-group-chips [data-group]");
      if (groupBtn) {
        event.preventDefault();
        selectGroup(groupBtn.dataset.group);
        return;
      }
      const memberBtn = event.target.closest("#listing-member-chips [data-member]");
      if (memberBtn) {
        event.preventDefault();
        selectMember(memberBtn.dataset.member);
        return;
      }
      const priceBtn = event.target.closest("#listing-price-chips [data-price]");
      if (priceBtn) {
        event.preventDefault();
        selectPrice(Number(priceBtn.dataset.price));
        return;
      }
      const conditionBtn = event.target.closest("#listing-condition-chips [data-condition]");
      if (conditionBtn) {
        event.preventDefault();
        selectCondition(conditionBtn.dataset.condition);
        return;
      }
      const descBtn = event.target.closest("#listing-desc-chips [data-desc-chip]");
      if (descBtn) {
        event.preventDefault();
        insertDescChip(descBtn.dataset.descChip);
      }
    });

    document.addEventListener("input", (event) => {
      if (event.target && event.target.id === "input-give") {
        const el = event.target;
        if (el.dataset.autoFilled === "1" && el.value !== buildAutoTitle()) {
          titleManual = true;
          el.dataset.autoFilled = "0";
        } else if (!el.value.trim()) {
          titleManual = false;
          el.dataset.autoFilled = "1";
        }
        updateGivePreview();
      }
      if (event.target && event.target.id === "input-price") {
        renderPriceChips();
      }
    }, true);

    document.addEventListener("change", (event) => {
      if (event.target && event.target.id === "input-kpop-group") {
        selectedMemberForTitle = "";
        selectedAlbumName = "";
        renderGroupChips();
        renderMemberChips();
        applyAutoTitle(false);
      }
      if (event.target && event.target.id === "input-member") {
        const mode = currentMode();
        if (!String(mode).endsWith("_sell")) {
          selectedMemberForTitle = event.target.value === "指定なし" ? "" : event.target.value;
          renderMemberChips();
          applyAutoTitle(false);
        }
      }
      if (event.target && event.target.id === "input-condition") {
        renderConditionChips();
      }
    }, true);

    window.addEventListener("itunes-album-select", (event) => {
      const detail = event.detail || {};
      if (detail.context && detail.context !== "post-form" && detail.context !== "post") return;
      const album = detail.album;
      const name = album
        ? String(album.collectionName || album.name || album.title || album.label || "").trim()
        : "";
      selectedAlbumName = name || (detail.key && detail.key !== "ALL" ? String(detail.key) : "");
      applyAutoTitle(false);
    });

    // mountAlbumJacketRail のチップクリックでも商品名を同期（イベント取りこぼし対策）
    const wrapRefresh = () => {
      const current = window.refreshPostFormItunesAlbums;
      if (typeof current !== "function" || current.__listingTapWrapped) return;
      window.refreshPostFormItunesAlbums = function(group, force) {
        const result = current.apply(this, arguments);
        try {
          const host = byId("post-itunes-albums");
          if (!host || host.__listingTapBound) return result;
          host.__listingTapBound = true;
          host.addEventListener("click", () => {
            window.setTimeout(() => {
              const album = window.getItunesAlbumSelection?.("post-form")?.album
                || window.getPostFormItunesAlbum?.();
              if (!album) return;
              selectedAlbumName = String(album.collectionName || album.name || album.title || album.label || "").trim();
              applyAutoTitle(false);
            }, 0);
          });
        } catch (_) {}
        return result;
      };
      window.refreshPostFormItunesAlbums.__listingTapWrapped = true;
    };
    wrapRefresh();
    window.setTimeout(wrapRefresh, 0);
    window.setTimeout(wrapRefresh, 800);
  }

  window.ListingTapUI = {
    onModalOpen,
    refresh: refreshChips,
    switchTradeKind,
    applyAutoTitle
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindOnce, { once: true });
  } else {
    bindOnce();
  }
})();
