(function () {
  const PREFECTURES = ["北海道","青森県","岩手県","宮城県","秋田県","山形県","福島県","茨城県","栃木県","群馬県","埼玉県","千葉県","東京都","神奈川県","新潟県","富山県","石川県","福井県","山梨県","長野県","岐阜県","静岡県","愛知県","三重県","滋賀県","京都府","大阪府","兵庫県","奈良県","和歌山県","鳥取県","島根県","岡山県","広島県","山口県","徳島県","香川県","愛媛県","高知県","福岡県","佐賀県","長崎県","熊本県","大分県","宮崎県","鹿児島県","沖縄県"];
  const ADDRESS_CACHE_PREFIX = "mybias_addresses_v1_";
  const ADDRESS_CACHE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
  let addresses = [];
  let defaultId = "";
  let editingId = "";
  let editMode = false;
  let addressLoadGeneration = 0;
  let observedAddressUid = "";
  let addressChangesPending = false;
  let addressMemoryReady = false;

  function uid() {
    return window.currentUser && window.currentUser.uid;
  }

  function addressCacheKey(userId) {
    return `${ADDRESS_CACHE_PREFIX}${userId}`;
  }

  function clearAddressCache(userId) {
    if (!userId) return;
    try {
      window.localStorage.removeItem(addressCacheKey(userId));
    } catch (error) {
      console.warn("Address cache clear failed:", error?.name || error);
    }
  }

  function readAddressCache(userId) {
    try {
      const raw = window.localStorage.getItem(addressCacheKey(userId));
      if (!raw) return null;
      const cached = JSON.parse(raw);
      const valid = cached && Number.isFinite(cached.savedAt) &&
        cached.savedAt <= Date.now() + 5 * 60 * 1000 &&
        Date.now() - cached.savedAt <= ADDRESS_CACHE_MAX_AGE &&
        Array.isArray(cached.addresses) && cached.addresses.length <= 50 &&
        cached.addresses.every((item) => item && typeof item.id === "string" && item.id);
      if (!valid) {
        clearAddressCache(userId);
        return null;
      }
      const storedAddresses = cached.addresses.map(normalize);
      const selectedId = storedAddresses.some((item) => item.id === cached.defaultAddressId)
        ? cached.defaultAddressId
        : storedAddresses[0]?.id || "";
      return { addresses: storedAddresses, defaultId: selectedId };
    } catch (error) {
      console.warn("Address cache read failed:", error?.name || error);
      clearAddressCache(userId);
      return null;
    }
  }

  function writeAddressCache(userId = uid()) {
    if (!userId) return;
    try {
      window.localStorage.setItem(addressCacheKey(userId), JSON.stringify({
        savedAt: Date.now(),
        addresses,
        defaultAddressId: defaultId
      }));
    } catch (error) {
      console.warn("Address cache save failed:", error?.name || error);
    }
  }

  function requireUser() {
    if (uid()) return true;
    window.showToast?.("ログインしてください", "info");
    if (typeof window.login === "function") window.login();
    return false;
  }

  function show(id) {
    document.getElementById(id)?.classList.remove("hidden");
  }

  function hide(id) {
    document.getElementById(id)?.classList.add("hidden");
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "\u0026amp;")
      .replace(/</g, "\u0026lt;")
      .replace(/>/g, "\u0026gt;")
      .replace(/"/g, "\u0026quot;")
      .replace(/'/g, "\u0026#39;");
  }

  async function firestore() {
    const fs = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js");
    if (!window.db) throw new Error("database is not ready");
    return { fs, db: window.db };
  }

  function shippingRef(fs, userId) {
    return fs.doc(window.db, "users", userId, "private", "shipping");
  }

  function splitName(name) {
    const parts = String(name || "").trim().split(/[\s　]+/);
    return { lastName: parts[0] || "", firstName: parts.slice(1).join(" ") };
  }

  function splitAddress(address1) {
    const text = String(address1 || "");
    const prefecture = PREFECTURES.find((item) => text.startsWith(item)) || "";
    return { prefecture, city: prefecture ? text.slice(prefecture.length) : text };
  }

  function normalize(item) {
    return {
      id: item.id || `addr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      lastName: String(item.lastName || "").trim(),
      firstName: String(item.firstName || "").trim(),
      lastKana: String(item.lastKana || "").trim(),
      firstKana: String(item.firstKana || "").trim(),
      zip: String(item.zip || "").replace(/[^\d]/g, "").slice(0, 7),
      prefecture: String(item.prefecture || "").trim(),
      city: String(item.city || "").trim(),
      building: String(item.building || "").trim(),
      phone: String(item.phone || "").trim()
    };
  }

  function addressShipping(item) {
    if (!item) return null;
    return {
      name: `${item.lastName} ${item.firstName}`.trim(),
      kana: `${item.lastKana} ${item.firstKana}`.trim(),
      zip: item.zip,
      address1: `${item.prefecture}${item.city}`.trim(),
      address2: item.building,
      phone: item.phone
    };
  }

  function notifyAddressesChanged() {
    addressMemoryReady = true;
    try {
      window.dispatchEvent(new CustomEvent("mybias:addresses-changed", {
        detail: { defaultId, count: addresses.length }
      }));
    } catch (error) {
      console.warn("Address change event failed:", error?.name || error);
    }
  }

  function selectedAddressShipping(source) {
    if (addressMemoryReady || addressChangesPending || addresses.length) {
      const selected = addresses.find((item) => item.id === defaultId) || addresses[0];
      return addressShipping(selected);
    }
    const sourceAddresses = Array.isArray(source?.addresses) ? source.addresses.map(normalize) : [];
    if (sourceAddresses.length) {
      const selected = sourceAddresses.find((item) => item.id === source.defaultAddressId) || sourceAddresses[0];
      return addressShipping(selected);
    }
    const cached = readAddressCache(uid());
    const selected = cached?.addresses?.find((item) => item.id === cached.defaultId) || cached?.addresses?.[0];
    return addressShipping(selected);
  }

  function fromLegacyShipping(data) {
    if (!data || !data.name || !data.zip || !data.address1) return null;
    const name = splitName(data.name);
    const address = splitAddress(data.address1);
    return normalize({
      id: "legacy",
      ...name,
      zip: data.zip,
      ...address,
      building: data.address2 || "",
      phone: data.phone || ""
    });
  }

  async function loadAddresses(userId, generation) {
    if (!userId) return;
    const { fs } = await firestore();
    const snap = await fs.getDoc(shippingRef(fs, userId));
    if (generation !== addressLoadGeneration || uid() !== userId) return false;
    const data = snap.exists() ? snap.data() : {};
    const stored = Array.isArray(data.addresses) ? data.addresses.map(normalize) : [];
    if (stored.length) {
      addresses = stored;
      defaultId = stored.some((item) => item.id === data.defaultAddressId) ? data.defaultAddressId : stored[0].id;
      addressChangesPending = false;
      addressMemoryReady = true;
      writeAddressCache(userId);
      return true;
    }
    const legacy = fromLegacyShipping(data.name ? data : (window.getMyShipping?.() || {}));
    addresses = legacy ? [legacy] : [];
    defaultId = legacy ? legacy.id : "";
    addressChangesPending = false;
    addressMemoryReady = true;
    writeAddressCache(userId);
    return true;
  }

  async function persist() {
    const userId = uid();
    if (!userId) return;
    const selected = addresses.find((item) => item.id === defaultId) || addresses[0] || null;
    if (selected) defaultId = selected.id;
    const shipping = selected ? {
      name: `${selected.lastName} ${selected.firstName}`.trim(),
      zip: selected.zip,
      address1: `${selected.prefecture}${selected.city}`.trim(),
      address2: selected.building,
      phone: selected.phone
    } : { name: "", zip: "", address1: "", address2: "", phone: "" };
    const { fs } = await firestore();
    await fs.setDoc(shippingRef(fs, userId), {
      addresses,
      defaultAddressId: defaultId || "",
      updatedAt: fs.serverTimestamp()
    }, { merge: true });
    if (typeof window.savePrivateShipping === "function") {
      await window.savePrivateShipping(shipping);
    }
    addressChangesPending = false;
    writeAddressCache(userId);
  }

  window.getSelectedAddressShipping = selectedAddressShipping;
  window.syncDefaultAddressFromShipping = async function (shipping) {
    const userId = uid();
    if (!userId) return;
    const { fs } = await firestore();
    const ref = shippingRef(fs, userId);
    const snapshot = await fs.getDoc(ref);
    const data = snapshot.exists() ? snapshot.data() || {} : {};
    const stored = Array.isArray(data.addresses) ? data.addresses.map(normalize) : [];
    if (!stored.length) return;
    const selected = stored.find((item) => item.id === data.defaultAddressId) || stored[0];
    const names = splitName(shipping.name);
    const kana = splitName(shipping.kana);
    const address = splitAddress(shipping.address1);
    const updated = normalize({
      ...selected,
      ...names,
      lastKana: kana.lastName,
      firstKana: kana.firstName,
      zip: shipping.zip,
      ...address,
      building: shipping.address2,
      phone: shipping.phone
    });
    const nextAddresses = stored.map((item) => item.id === selected.id ? updated : item);
    const nextDefaultId = selected.id;
    await fs.setDoc(ref, {
      addresses: nextAddresses,
      defaultAddressId: nextDefaultId,
      updatedAt: fs.serverTimestamp()
    }, { merge: true });
    addresses = nextAddresses;
    defaultId = nextDefaultId;
    addressChangesPending = false;
    addressMemoryReady = true;
    writeAddressCache(userId);
    renderAddresses();
    notifyAddressesChanged();
  };

  function renderAddresses() {
    const list = document.getElementById("address-book-list");
    const editButton = document.getElementById("address-book-edit-btn");
    const status = document.getElementById("address-book-status");
    if (status) status.hidden = true;
    if (editButton) editButton.textContent = editMode ? "完了" : "編集";
    if (!list) return;
    if (!addresses.length) {
      list.innerHTML = '<p class="account-hint">登録済みの住所はありません。</p>';
      return;
    }
    list.innerHTML = addresses.map((item) => {
      const zip = item.zip.length === 7 ? `〒${item.zip.slice(0, 3)}-${item.zip.slice(3)}` : "";
      const lines = [zip, `${item.prefecture}${item.city}`, item.building].filter(Boolean).join("<br>");
      const controls = editMode
        ? `<div class="address-item-actions"><button type="button" data-address-edit="${escapeHtml(item.id)}">変更</button><button type="button" class="danger" data-address-delete="${escapeHtml(item.id)}">削除</button></div>`
        : `<input type="radio" name="default-address" value="${escapeHtml(item.id)}" ${item.id === defaultId ? "checked" : ""} aria-label="この住所をデフォルトにする">`;
      const row = editMode ? "div" : "label";
      return `<${row} class="address-item">${controls}<span class="address-item-main"><strong>${escapeHtml(item.lastName)} ${escapeHtml(item.firstName)}</strong><p>${lines}</p></span></${row}>`;
    }).join("");
  }

  function showAddressLoadError(message = "住所を読み込めませんでした。", hasCache = false) {
    const status = document.getElementById("address-book-status");
    const list = document.getElementById("address-book-list");
    if (status && hasCache) {
      status.innerHTML = `${escapeHtml(message)} <button type="button" data-address-retry>再試行</button>`;
      status.hidden = false;
    } else if (list) {
      list.innerHTML = `<p class="account-hint">${escapeHtml(message)} <button type="button" data-address-retry>再試行</button></p>`;
    }
  }

  function fillPrefectures() {
    const select = document.getElementById("addr-prefecture");
    if (!select || select.dataset.ready === "1") return;
    select.innerHTML = '<option value="">選択してください</option>' +
      PREFECTURES.map((name) => `<option value="${name}">${name}</option>`).join("");
    select.dataset.ready = "1";
  }

  function readEditor() {
    return normalize({
      id: editingId,
      lastName: document.getElementById("addr-last-name")?.value,
      firstName: document.getElementById("addr-first-name")?.value,
      lastKana: document.getElementById("addr-last-kana")?.value,
      firstKana: document.getElementById("addr-first-kana")?.value,
      zip: document.getElementById("addr-zip")?.value,
      prefecture: document.getElementById("addr-prefecture")?.value,
      city: document.getElementById("addr-city")?.value,
      building: document.getElementById("addr-building")?.value,
      phone: document.getElementById("addr-phone")?.value
    });
  }

  function writeEditor(item) {
    const value = item || {};
    document.getElementById("addr-last-name").value = value.lastName || "";
    document.getElementById("addr-first-name").value = value.firstName || "";
    document.getElementById("addr-last-kana").value = value.lastKana || "";
    document.getElementById("addr-first-kana").value = value.firstKana || "";
    document.getElementById("addr-zip").value = value.zip || "";
    document.getElementById("addr-prefecture").value = value.prefecture || "";
    document.getElementById("addr-city").value = value.city || "";
    document.getElementById("addr-building").value = value.building || "";
    document.getElementById("addr-phone").value = value.phone || "";
  }

  window.openAccountSettings = function () {
    if (!requireUser()) return;
    show("account-settings-page");
    window.refreshLineLinkStatus?.();
    window.refreshTwitterLinkStatus?.();
  };
  window.refreshLineLinkStatus = async function () {
    const status = document.getElementById("line-account-link-status");
    const button = document.getElementById("line-account-link-btn");
    const userId = uid();
    if (!status || !button || !userId) return;
    status.textContent = "状態を確認中...";
    button.disabled = true;
    try {
      const { fs } = await firestore();
      const snapshot = await fs.getDoc(fs.doc(window.db, "users", userId));
      const linked = Boolean(snapshot.exists() && snapshot.data()?.lineUserId);
      status.textContent = linked ? "連携済み" : "未連携";
      button.disabled = linked;
    } catch (error) {
      console.error("LINE連携状態を読み込めませんでした:", error);
      status.textContent = "確認できません";
      button.disabled = false;
    }
  };
  window.refreshTwitterLinkStatus = async function () {
    const status = document.getElementById("twitter-account-link-status");
    const button = document.getElementById("twitter-account-link-btn");
    const userId = uid();
    if (!status || !button || !userId) return;
    status.textContent = "状態を確認中...";
    button.disabled = true;
    try {
      const { fs } = await firestore();
      const snapshot = await fs.getDoc(fs.doc(window.db, "users", userId));
      const data = snapshot.exists() ? (snapshot.data() || {}) : {};
      const profile = data.profile && typeof data.profile === "object" ? data.profile : {};
      const username = String(
        profile.xUsername || data.xUsername || profile.twitter || ""
      ).trim().replace(/^@+/, "");
      const xId = String(profile.xId || data.xId || "").trim();
      const linked = Boolean(username || xId || String(userId).startsWith("x:"));
      status.textContent = linked
        ? (username ? `@${username}` : "連携済み")
        : "未連携";
      button.disabled = linked;
    } catch (error) {
      console.error("X連携状態を読み込めませんでした:", error);
      status.textContent = "確認できません";
      button.disabled = false;
    }
  };
  window.closeAccountSettings = function () {
    hide("address-editor-page");
    hide("address-book-page");
    hide("account-settings-page");
  };

  window.openAddressBook = async function () {
    if (!requireUser()) return;
    const userId = uid();
    const generation = ++addressLoadGeneration;
    show("address-book-page");
    const list = document.getElementById("address-book-list");
    const status = document.getElementById("address-book-status");
    if (status) {
      status.hidden = true;
      status.textContent = "";
    }
    const cached = readAddressCache(userId);
    if (cached) {
      addresses = cached.addresses;
      defaultId = cached.defaultId;
      addressMemoryReady = true;
      renderAddresses();
    } else if (list) {
      list.innerHTML = '<p class="account-hint">読み込み中...</p>';
    }
    try {
      const loaded = await loadAddresses(userId, generation);
      if (!loaded) return;
      if (generation !== addressLoadGeneration || uid() !== userId) return;
      renderAddresses();
      if (status) status.hidden = true;
    } catch (error) {
      console.error(error);
      if (generation !== addressLoadGeneration || uid() !== userId) return;
      showAddressLoadError("住所を読み込めませんでした。", !!cached);
      window.showToast?.("住所を読み込めませんでした", "error");
    }
  };
  window.closeAddressBook = function () {
    editMode = false;
    hide("address-editor-page");
    hide("address-book-page");
  };

  window.toggleAddressBookEdit = function () {
    editMode = !editMode;
    renderAddresses();
  };

  window.openAddressEditor = function (id) {
    if (!requireUser()) return;
    fillPrefectures();
    editingId = id || "";
    const title = document.getElementById("address-editor-title");
    if (title) title.textContent = id ? "住所を編集" : "新しい住所を登録";
    writeEditor(addresses.find((item) => item.id === id) || {});
    show("address-editor-page");
  };
  window.closeAddressEditor = function () {
    hide("address-editor-page");
  };

  window.lookupAddressZip = async function () {
    const digits = String(document.getElementById("addr-zip")?.value || "").replace(/[^\d]/g, "");
    if (digits.length !== 7) {
      window.showToast?.("郵便番号は7桁で入力してください", "error");
      return;
    }
    try {
      const response = await fetch(`https://zipcloud.ibsnet.co.jp/api/search?zipcode=${digits}`);
      const data = await response.json();
      const result = data.results && data.results[0];
      if (!result) {
        window.showToast?.("住所が見つかりませんでした", "error");
        return;
      }
      document.getElementById("addr-prefecture").value = result.address1 || "";
      const city = document.getElementById("addr-city");
      if (city && !city.value.trim()) city.value = `${result.address2 || ""}${result.address3 || ""}`;
    } catch (error) {
      console.error(error);
      window.showToast?.("住所検索に失敗しました", "error");
    }
  };

  window.saveAddressEditor = async function () {
    const item = readEditor();
    if (!item.lastName || !item.firstName || !item.lastKana || !item.firstKana || item.zip.length !== 7 || !item.prefecture || !item.city) {
      window.showToast?.("氏名・フリガナ・郵便番号・都道府県・市区町村番地を入力してください", "error");
      return;
    }
    if (editingId) {
      addresses = addresses.map((current) => current.id === editingId ? item : current);
    } else {
      addresses = [...addresses, item];
      if (!defaultId) defaultId = item.id;
    }
    addressChangesPending = true;
    addressMemoryReady = true;
    writeAddressCache();
    notifyAddressesChanged();
    try {
      await persist();
      window.closeAddressEditor();
      editMode = false;
      renderAddresses();
      window.showToast?.("住所を保存しました", "success");
    } catch (error) {
      console.error(error);
      window.showToast?.("住所を保存できませんでした", "error");
    }
  };

  document.addEventListener("change", async (event) => {
    const selected = event.target?.value;
    if (event.target?.name !== "default-address" || !selected) return;
    defaultId = selected;
    addressChangesPending = true;
    addressMemoryReady = true;
    writeAddressCache();
    notifyAddressesChanged();
    try {
      await persist();
      renderAddresses();
      window.showToast?.("発送時の住所を変更しました", "success");
    } catch (error) {
      console.error(error);
      window.showToast?.("住所を変更できませんでした", "error");
    }
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-open-group-preferences]");
    if (!button) return;
    event.preventDefault();
    window.openKpopGroupPreferences?.();
  });

  document.addEventListener("click", async (event) => {
    const edit = event.target.closest?.("[data-address-edit]");
    const remove = event.target.closest?.("[data-address-delete]");
    if (edit) {
      window.openAddressEditor(edit.getAttribute("data-address-edit"));
      return;
    }
    if (!remove) return;
    const id = remove.getAttribute("data-address-delete");
    if (!window.confirm("この住所を削除しますか？")) return;
    addresses = addresses.filter((item) => item.id !== id);
    if (defaultId === id) defaultId = addresses[0]?.id || "";
    addressChangesPending = true;
    addressMemoryReady = true;
    writeAddressCache();
    notifyAddressesChanged();
    try {
      await persist();
      renderAddresses();
    } catch (error) {
      console.error(error);
      window.showToast?.("住所を削除できませんでした", "error");
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-address-retry]")) return;
    window.openAddressBook();
  });

  async function observeAddressAuth() {
    try {
      const { onAuthStateChanged } = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js");
      const auth = window.auth;
      if (!auth) {
        window.setTimeout(observeAddressAuth, 400);
        return;
      }
      observedAddressUid = auth.currentUser?.uid || "";
      onAuthStateChanged(auth, (user) => {
        const nextUid = String(user?.uid || "");
        if (observedAddressUid && observedAddressUid !== nextUid) {
          clearAddressCache(observedAddressUid);
          addresses = [];
          defaultId = "";
          addressChangesPending = false;
          addressMemoryReady = false;
          addressLoadGeneration++;
          hide("address-book-page");
          hide("address-editor-page");
        }
        observedAddressUid = nextUid;
      }, (error) => console.error("Address auth state failed:", error));
    } catch (error) {
      console.error("Address auth listener initialization failed:", error);
    }
  }

  observeAddressAuth();
})();

/* proxy service bootstrap (period-limited goods proxy) */
(function loadProxyService() {
  if (window.__proxyBootRequested) return;
  window.__proxyBootRequested = true;
  var s = document.createElement("script");
  s.src = "./js/proxy/proxy-boot.js?v=20261221-proxy1";
  s.async = true;
  document.head.appendChild(s);
})();
