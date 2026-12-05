(function () {
  "use strict";

  const STORE_PREFIX = "kpop-trade-digital-binder-v1:";
  const PAGE_SIZE = 9;
  const THEMES = {
    white: { label: "白", background: "#ffffff", accent: "#111827", panel: "#ffffff" },
    pink: { label: "ピンク", background: "#fff5f8", accent: "#be185d", panel: "#fffafd" },
    lavender: { label: "ラベンダー", background: "#f7f5ff", accent: "#6d5bd0", panel: "#fcfbff" },
    sky: { label: "スカイ", background: "#f1f9ff", accent: "#0369a1", panel: "#fbfdff" },
    mono: { label: "モノトーン", background: "#f4f4f5", accent: "#18181b", panel: "#ffffff" }
  };
  const STATUS_LABELS = {
    give: "譲",
    want: "求",
    hot: "激求",
    done: "済"
  };
  let data = null;
  let storeKey = "";
  let editorDraft = null;
  let listingKind = "give";
  let listingOptions = [];
  let bulkKind = "give";
  let persistTimer = 0;

  const byId = (id) => document.getElementById(id);

  function notify(message, type) {
    if (typeof window.showToast === "function") window.showToast(message, type || "info");
    else console.info(message);
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function username() {
    const user = window.currentUser;
    const pageName = byId("mypage-name")?.textContent?.trim();
    if (pageName && pageName !== "ゲスト") return pageName;
    return String(user?.displayName || "K-POP Fan");
  }

  function uid() {
    return String(window.currentUser?.uid || "guest");
  }

  function defaultData() {
    return {
      title: `${username()} 交換リスト / 会場手渡し・郵送`,
      group: window.getInitialKpopGroup?.() || "ILLIT",
      theme: "white",
      mode: "give",
      pages: { give: 0, want: 0 },
      pageCounts: { give: 1, want: 1 },
      lists: { give: [], want: [] }
    };
  }

  function normalizeData(stored) {
    const fresh = defaultData();
    if (!stored || typeof stored !== "object") return fresh;
    const lists = stored.lists && typeof stored.lists === "object" ? stored.lists : {};
    const pages = stored.pages && typeof stored.pages === "object" ? stored.pages : {};
    const pageCounts = stored.pageCounts && typeof stored.pageCounts === "object" ? stored.pageCounts : {};
    const normalizeList = (list) => Array.isArray(list)
      ? list.map((item) => item && typeof item === "object" ? item : null)
      : [];
    const give = normalizeList(lists.give);
    const want = normalizeList(lists.want);
    return {
      title: typeof stored.title === "string" ? stored.title.slice(0, 60) : fresh.title,
      group: window.normalizeKpopGroup?.(stored.group) || fresh.group,
      theme: THEMES[stored.theme] ? stored.theme : "white",
      mode: ["give", "want", "combined"].includes(stored.mode) ? stored.mode : "give",
      pages: {
        give: Math.max(0, Number(pages.give) || 0),
        want: Math.max(0, Number(pages.want) || 0)
      },
      pageCounts: {
        give: Math.max(1, Number(pageCounts.give) || Math.ceil(give.length / PAGE_SIZE) || 1),
        want: Math.max(1, Number(pageCounts.want) || Math.ceil(want.length / PAGE_SIZE) || 1)
      },
      lists: {
        give,
        want
      }
    };
  }

  function loadData() {
    storeKey = STORE_PREFIX + encodeURIComponent(uid());
    try {
      data = normalizeData(JSON.parse(localStorage.getItem(storeKey) || "null"));
    } catch (error) {
      console.error("Digital binder data could not be loaded:", error);
      data = defaultData();
      notify("保存済みバインダーを読み込めませんでした。新しいリストを開きます。", "error");
    }
  }

  function persist() {
    if (!data || !storeKey) return false;
    try {
      localStorage.setItem(storeKey, JSON.stringify(data));
      setStatus("自動保存しました");
      return true;
    } catch (error) {
      console.error("Digital binder data could not be saved:", error);
      setStatus("保存できませんでした。画像を減らすか、写真を小さくして再度お試しください。");
      notify("バインダーを保存できませんでした。端末の空き容量をご確認ください。", "error");
      return false;
    }
  }

  function setStatus(message) {
    const element = byId("digital-binder-status");
    if (element) element.textContent = message || "";
  }

  function newId() {
    return window.crypto?.randomUUID
      ? window.crypto.randomUUID()
      : `binder-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function getPageCount(kind) {
    return Math.max(1, Number(data.pageCounts[kind]) || 1, Math.ceil(data.lists[kind].length / PAGE_SIZE));
  }

  function currentPageItems(kind) {
    const pageCount = getPageCount(kind);
    data.pages[kind] = Math.min(data.pages[kind], pageCount - 1);
    const start = data.pages[kind] * PAGE_SIZE;
    return data.lists[kind].slice(start, start + PAGE_SIZE);
  }

  function renderOwner() {
    const owner = byId("digital-binder-owner");
    if (!owner) return;
    const avatar = typeof window.getAppProfilePhoto === "function" ? window.getAppProfilePhoto() : "";
    const icon = avatar
      ? `<img src="${escapeHtml(avatar)}" alt="">`
      : `<span class="digital-binder-owner-placeholder" aria-hidden="true">👤</span>`;
    owner.innerHTML = `${icon}<span><strong>${escapeHtml(username())}</strong><small>この端末に自動保存</small></span>`;
  }

  function renderTabs() {
    document.querySelectorAll(".digital-binder-tabs [data-mode]").forEach((button) => {
      const active = button.dataset.mode === data.mode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".digital-binder-theme-row [data-theme]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.theme === data.theme);
    });
  }

  function renderGridSection(kind) {
    const items = currentPageItems(kind);
    const start = data.pages[kind] * PAGE_SIZE;
    const total = data.lists[kind].filter(Boolean).length;
    const heading = kind === "give" ? "譲（手持ち・交換可）" : "求（ウィッシュリスト）";
    const pockets = Array.from({ length: PAGE_SIZE }, (_, slot) => {
      const index = start + slot;
      const item = items[slot];
      if (!item) {
        return `<button type="button" class="digital-binder-pocket digital-binder-pocket-add" data-action="add-pocket" data-kind="${kind}" data-index="${index}" aria-label="空きポケットに追加">＋ 追加</button>`;
      }
      const status = STATUS_LABELS[item.status] || STATUS_LABELS[kind];
      const stamp = item.status === "done" ? `<span class="digital-binder-done-stamp">済</span>` : "";
      const image = item.image
        ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy" decoding="async">`
        : `<span class="digital-binder-pocket-placeholder">🃏</span>`;
      return `<button type="button" class="digital-binder-pocket" data-action="edit-pocket" data-kind="${kind}" data-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.title || "カード")}を編集">
        ${image}
        <span class="digital-binder-pocket-status ${item.status === "hot" ? "is-hot" : ""} ${item.status === "done" ? "is-done" : ""}">${status}</span>
        <span class="digital-binder-pocket-qty">×${Math.max(1, Number(item.qty) || 1)}</span>
        ${stamp}
        <span class="digital-binder-pocket-copy"><span class="digital-binder-pocket-title">${escapeHtml(item.title || "トレカ")}</span></span>
      </button>`;
    }).join("");

    return `<section class="digital-binder-grid-section">
      <div class="digital-binder-grid-heading">
        <h2>${heading}</h2>
        <span>${total}枚・${data.pages[kind] + 1}/${getPageCount(kind)}ページ</span>
      </div>
      <div class="digital-binder-grid">${pockets}</div>
      <div class="digital-binder-grid-actions">
        <button type="button" data-action="choose-photos" data-kind="${kind}">＋ 写真から追加</button>
        <button type="button" data-action="choose-listing" data-kind="${kind}">${kind === "give" ? "出品中・Myトレカから引用" : "Myトレカから引用"}</button>
        <button type="button" data-action="add-page" data-kind="${kind}">ページを追加</button>
      </div>
      <div class="digital-binder-pager">
        <button type="button" data-action="previous-page" data-kind="${kind}" ${data.pages[kind] === 0 ? "disabled" : ""}>‹ 前へ</button>
        <span>${data.pages[kind] + 1} / ${getPageCount(kind)}</span>
        <button type="button" data-action="next-page" data-kind="${kind}" ${data.pages[kind] >= getPageCount(kind) - 1 ? "disabled" : ""}>次へ ›</button>
      </div>
    </section>`;
  }

  function render() {
    if (!data) return;
    const title = byId("digital-binder-title");
    const group = byId("digital-binder-group");
    if (title && title.value !== data.title) title.value = data.title;
    if (group) {
      group.innerHTML = window.getKpopGroupOptionsHtml?.(data.group) || `<option value="ILLIT">ILLIT</option>`;
      group.value = data.group;
    }
    const page = byId("digital-binder-page");
    if (page) {
      page.style.setProperty("--digital-binder-background", THEMES[data.theme].background);
      page.style.setProperty("--digital-binder-surface", THEMES[data.theme].panel);
    }
    renderOwner();
    renderTabs();
    const grids = byId("digital-binder-grids");
    if (!grids) return;
    grids.innerHTML = data.mode === "combined"
      ? renderGridSection("give") + renderGridSection("want")
      : renderGridSection(data.mode);
  }

  function activeKinds() {
    if (data.mode === "combined") return ["give", "want"];
    return [data.mode];
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const draw = (source, width, height, release) => {
        try {
          const maxSide = 900;
          const ratio = Math.min(1, maxSide / Math.max(width, height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width * ratio));
          canvas.height = Math.max(1, Math.round(height * ratio));
          const context = canvas.getContext("2d");
          if (!context) throw new Error("画像キャンバスを作成できません");
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(source, 0, 0, canvas.width, canvas.height);
          const result = canvas.toDataURL("image/jpeg", 0.84);
          release?.();
          resolve(result);
        } catch (error) {
          release?.();
          reject(error);
        }
      };

      if (typeof createImageBitmap === "function") {
        createImageBitmap(file).then((bitmap) => {
          draw(bitmap, bitmap.width, bitmap.height, () => bitmap.close?.());
        }).catch(() => readWithImageElement());
        return;
      }
      readWithImageElement();

      function readWithImageElement() {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("写真を読み込めませんでした"));
        reader.onload = () => {
          const image = new Image();
          image.onerror = () => reject(new Error("写真を開けませんでした"));
          image.onload = () => draw(image, image.naturalWidth, image.naturalHeight);
          image.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
      }
    });
  }

  function addItems(kind, items) {
    let cursor = data.pages[kind] * PAGE_SIZE;
    for (const item of items) {
      while (data.lists[kind][cursor]) cursor++;
      while (data.lists[kind].length < cursor) data.lists[kind].push(null);
      data.lists[kind][cursor] = item;
      cursor++;
    }
    data.pageCounts[kind] = Math.max(getPageCount(kind), Math.ceil(data.lists[kind].length / PAGE_SIZE));
    data.pages[kind] = Math.max(0, Math.floor((cursor - 1) / PAGE_SIZE));
    persist();
    render();
  }

  window.digitalBinderChoosePhotos = function (kind) {
    bulkKind = kind || (data.mode === "want" ? "want" : "give");
    const input = byId("digital-binder-files");
    if (!input) return;
    input.value = "";
    input.click();
  };

  async function handleBulkFiles(files) {
    if (!files.length) return;
    setStatus("写真を準備しています…");
    try {
      const items = await Promise.all(files.map(async (file) => ({
        id: newId(),
        image: await fileToDataUrl(file),
        title: String(file.name || "トレカ").replace(/\.[^.]+$/, "").slice(0, 70),
        qty: 1,
        status: bulkKind === "want" ? "want" : "give"
      })));
      addItems(bulkKind, items);
      setStatus(`${items.length}枚を追加しました`);
    } catch (error) {
      console.error("Binder photos could not be processed:", error);
      setStatus("写真を追加できませんでした。画像形式を確認してください。");
      notify("写真を追加できませんでした。別の画像をお試しください。", "error");
    }
  }

  function openEditor(kind, entryId, targetIndex) {
    const list = data.lists[kind];
    const existing = entryId ? list.find((item) => item?.id === entryId) : null;
    editorDraft = {
      kind,
      originalId: existing?.id || "",
      targetIndex: Number.isInteger(targetIndex) && targetIndex >= 0 ? targetIndex : null,
      item: existing
        ? { ...existing }
        : { id: newId(), image: "", title: "", qty: 1, status: kind === "want" ? "want" : "give" }
    };
    byId("digital-binder-editor-title").textContent = existing ? "カードを編集" : "カードを追加";
    byId("digital-binder-card-title").value = editorDraft.item.title || "";
    byId("digital-binder-card-qty").value = String(Math.max(1, Number(editorDraft.item.qty) || 1));
    byId("digital-binder-card-status").value = STATUS_LABELS[editorDraft.item.status] ? editorDraft.item.status : (kind === "want" ? "want" : "give");
    byId("digital-binder-card-delete").classList.toggle("hidden", !existing);
    const file = byId("digital-binder-card-file");
    if (file) file.value = "";
    renderEditorPreview();
    byId("digital-binder-editor").classList.remove("hidden");
    requestAnimationFrame(() => byId("digital-binder-card-title")?.focus({ preventScroll: true }));
  }

  function renderEditorPreview() {
    const preview = byId("digital-binder-card-preview");
    if (!preview || !editorDraft) return;
    preview.innerHTML = editorDraft.item.image
      ? `<img src="${escapeHtml(editorDraft.item.image)}" alt="選択中のカード画像">`
      : "カード画像は任意です";
  }

  window.closeDigitalBinderEditor = function () {
    byId("digital-binder-editor")?.classList.add("hidden");
    editorDraft = null;
  };

  window.saveDigitalBinderCard = function () {
    if (!editorDraft) return;
    const item = editorDraft.item;
    item.title = byId("digital-binder-card-title").value.trim().slice(0, 70);
    item.qty = Math.min(99, Math.max(1, Number(byId("digital-binder-card-qty").value) || 1));
    item.status = byId("digital-binder-card-status").value;
    if (!item.title && !item.image) {
      notify("カード名か写真を追加してください", "info");
      return;
    }
    const list = data.lists[editorDraft.kind];
    const existingIndex = list.findIndex((entry) => entry?.id === editorDraft.originalId);
    if (existingIndex >= 0) list[existingIndex] = item;
    else if (editorDraft.targetIndex !== null) {
      while (list.length < editorDraft.targetIndex) list.push(null);
      list[editorDraft.targetIndex] = item;
    } else list.push(item);
    data.pageCounts[editorDraft.kind] = Math.max(getPageCount(editorDraft.kind), Math.ceil(list.length / PAGE_SIZE));
    data.pages[editorDraft.kind] = Math.floor((existingIndex >= 0 ? existingIndex : (editorDraft.targetIndex ?? list.length - 1)) / PAGE_SIZE);
    window.closeDigitalBinderEditor();
    persist();
    render();
  };

  window.deleteDigitalBinderCard = function () {
    if (!editorDraft?.originalId) return;
    const kind = editorDraft.kind;
    const itemIndex = data.lists[kind].findIndex((item) => item?.id === editorDraft.originalId);
    if (itemIndex >= 0) data.lists[kind][itemIndex] = null;
    data.pages[kind] = Math.min(data.pages[kind], getPageCount(kind) - 1);
    window.closeDigitalBinderEditor();
    persist();
    render();
  };

  window.updateDigitalBinderTitle = function (value) {
    if (!data) return;
    data.title = String(value || "").slice(0, 60);
    window.clearTimeout(persistTimer);
    setStatus("変更を保存中…");
    persistTimer = window.setTimeout(persist, 250);
  };

  window.updateDigitalBinderGroup = function (value) {
    if (!data) return;
    const next = window.normalizeKpopGroup?.(value) || "ILLIT";
    data.group = next;
    persist();
    render();
    if (window.getActiveKpopGroupFilter?.() !== next) window.setHomeKpopGroupFilter?.(next);
  };

  window.setDigitalBinderTheme = function (theme) {
    if (!data || !THEMES[theme]) return;
    data.theme = theme;
    persist();
    render();
  };

  window.setDigitalBinderMode = function (mode) {
    if (!data || !["give", "want", "combined"].includes(mode)) return;
    data.mode = mode;
    persist();
    render();
  };

  window.openDigitalBinderListingPicker = async function (kind) {
    listingKind = kind || "give";
    if (typeof window.ensureMyCardPhotosLoaded === "function") {
      try {
        await window.ensureMyCardPhotosLoaded();
      } catch (error) {
        console.error("Myトレカ画像を読み込めませんでした:", error);
        notify("Myトレカ画像を読み込めませんでした", "error");
      }
    }
    const rawListingPosts = listingKind === "give" && typeof window.getMyListingPosts === "function"
      ? window.getMyListingPosts()
      : [];
    const listingPosts = Array.isArray(rawListingPosts)
      ? rawListingPosts.map(item => ({ ...item, sourceType: "listing" }))
      : [];
    const myCards = typeof window.getMyCardsForDigitalBinder === "function"
      ? window.getMyCardsForDigitalBinder(listingKind)
      : [];
    listingOptions = [...listingPosts, ...myCards];
    const container = byId("digital-binder-listings");
    if (!listingOptions.length) {
      container.innerHTML = `<p class="digital-binder-helper">${listingKind === "want" ? "求に登録したMyトレカがありません。Myトレカから追加するか、写真を選択してください。" : "出品中の商品や譲に登録したMyトレカがありません。写真から追加してください。"}</p>`;
    } else {
      container.innerHTML = listingOptions.map((item, index) => {
        const image = item.image
          ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy">`
          : `<span class="digital-binder-listing-placeholder">🃏</span>`;
        return `<button type="button" class="digital-binder-listing-row" data-action="import-listing" data-index="${index}">
          ${image}<span><strong>${escapeHtml(item.title || "トレカ")}</strong><small>${escapeHtml(item.sourceType === "my-card" ? [item.member, item.series, "Myトレカ"].filter(Boolean).join(" · ") : item.member || "出品中")}</small></span>
        </button>`;
      }).join("");
    }
    byId("digital-binder-listing-picker").classList.remove("hidden");
  };

  window.closeDigitalBinderListingPicker = function () {
    byId("digital-binder-listing-picker")?.classList.add("hidden");
  };

  function importListing(index) {
    const listing = listingOptions[index];
    if (!listing) return;
    const title = [listing.member, listing.series, listing.title].filter(Boolean).join(" / ");
    addItems(listingKind, [{
      id: newId(),
      sourceId: listing.id,
      image: listing.image || "",
      title: title.slice(0, 70) || "出品中のカード",
      qty: 1,
      status: listingKind === "want" ? "want" : "give"
    }]);
    window.closeDigitalBinderListingPicker();
    notify(listing.sourceType === "my-card" ? "Myトレカから追加しました" : "出品中の商品を追加しました", "success");
  }

  function handleGridClick(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const { action, kind, id } = button.dataset;
    if (action === "add-pocket") openEditor(kind, "", Number(button.dataset.index));
    if (action === "edit-pocket") openEditor(kind, id);
    if (action === "choose-photos") window.digitalBinderChoosePhotos(kind);
    if (action === "choose-listing") window.openDigitalBinderListingPicker(kind);
    if (action === "import-listing") importListing(Number(button.dataset.index));
    if (action === "add-page") {
      data.pageCounts[kind] = getPageCount(kind) + 1;
      data.pages[kind] = data.pageCounts[kind] - 1;
      persist();
      render();
    }
    if (action === "previous-page") {
      data.pages[kind] = Math.max(0, data.pages[kind] - 1);
      render();
    }
    if (action === "next-page") {
      data.pages[kind] = Math.min(getPageCount(kind) - 1, data.pages[kind] + 1);
      render();
    }
  }

  function placeDigitalBinderPage(page) {
    if (!page) return null;
    if (page.parentElement !== document.body) document.body.appendChild(page);
    page.style.zIndex = "1000020";
    page.style.pointerEvents = "auto";
    page.style.removeProperty("display");
    return page;
  }

  let lastBinderOpenAt = 0;

  function syncBinderToActiveGroup(group) {
    const selected = window.normalizeKpopGroup?.(group) || "";
    if (!selected || selected === "すべて") return;
    if (!data) loadData();
    if (!data || data.group === selected) return;
    data.group = selected;
    persist();
    const page = byId("digital-binder-page");
    if (page && !page.classList.contains("hidden")) render();
  }
  window.syncDigitalBinderGroup = syncBinderToActiveGroup;

  window.openDigitalBinderPage = function () {
    const now = Date.now();
    if (now - lastBinderOpenAt < 500) return;
    lastBinderOpenAt = now;
    console.log("[digital-binder] open requested");
    let page = byId("digital-binder-page");
    if (!page) {
      console.error("[digital-binder] #digital-binder-page is not in the document");
      notify("デジタルバインダー画面が見つかりません。ページを再読み込みしてください。", "error");
      return;
    }
    placeDigitalBinderPage(page);
    try {
      loadData();
      const active = window.getKpopCatalogGroup?.() || window.getActiveKpopGroupFilter?.();
      if (active && active !== "すべて") syncBinderToActiveGroup(active);
      render();
    } catch (error) {
      console.error("[digital-binder] render failed:", error);
      notify("バインダーの表示を準備できませんでしたが、画面を開きます。", "error");
    }
    page = byId("digital-binder-page") || page;
    placeDigitalBinderPage(page);
    page.classList.remove("hidden");
    page.setAttribute("aria-hidden", "false");
    window.setTimeout(() => {
      if (!page.isConnected || page.classList.contains("hidden")) return;
      if ((page.style.transform || "").includes("100%")) {
        page.style.transition = "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)";
        page.style.transform = "translate3d(0, 0, 0)";
      }
    }, 360);
  };

  window.closeDigitalBinderPage = function () {
    byId("digital-binder-editor")?.classList.add("hidden");
    byId("digital-binder-listing-picker")?.classList.add("hidden");
    const page = byId("digital-binder-page");
    if (!page) return;
    page.classList.add("hidden");
    page.setAttribute("aria-hidden", "true");
  };

  function drawRoundedRect(context, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.lineTo(x + width - r, y);
    context.quadraticCurveTo(x + width, y, x + width, y + r);
    context.lineTo(x + width, y + height - r);
    context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    context.lineTo(x + r, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - r);
    context.lineTo(x, y + r);
    context.quadraticCurveTo(x, y, x + r, y);
    context.closePath();
  }

  function truncateCanvasText(context, text, maxWidth) {
    let result = String(text || "");
    while (result && context.measureText(result).width > maxWidth) result = result.slice(0, -1);
    return result === text ? result : result.slice(0, -1) + "…";
  }

  function loadCanvasImage(source) {
    return new Promise((resolve) => {
      if (!source) return resolve(null);
      const image = new Image();
      if (/^https?:/i.test(source)) image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = source;
    });
  }

  async function drawBinderCard(context, item, x, y, width, height, theme) {
    drawRoundedRect(context, x, y, width, height, 14);
    context.fillStyle = "#ffffff";
    context.fill();
    context.strokeStyle = "rgba(17, 24, 39, .12)";
    context.lineWidth = 1;
    context.stroke();
    const photoX = x + 10;
    const photoY = y + 10;
    const photoW = width - 20;
    const photoH = height - 90;
    const image = item?.image ? await loadCanvasImage(item.image) : null;
    if (image) {
      context.save();
      drawRoundedRect(context, photoX, photoY, photoW, photoH, 10);
      context.clip();
      const scale = Math.max(photoW / image.width, photoH / image.height);
      const sourceW = photoW / scale;
      const sourceH = photoH / scale;
      context.drawImage(
        image,
        (image.width - sourceW) / 2,
        (image.height - sourceH) / 2,
        sourceW,
        sourceH,
        photoX,
        photoY,
        photoW,
        photoH
      );
      context.restore();
    } else {
      context.fillStyle = "#f3f4f6";
      drawRoundedRect(context, photoX, photoY, photoW, photoH, 10);
      context.fill();
      context.fillStyle = "#9ca3af";
      context.textAlign = "center";
      context.font = "700 20px sans-serif";
      context.fillText(item ? "🃏" : "＋", x + width / 2, photoY + photoH / 2);
      if (item?.image) context.fillText("写真を読み込めません", x + width / 2, photoY + photoH / 2 + 30);
      context.textAlign = "left";
    }

    if (item) {
      const status = STATUS_LABELS[item.status] || "譲";
      context.font = "800 16px sans-serif";
      const badgeWidth = Math.max(54, context.measureText(status).width + 22);
      drawRoundedRect(context, x + 14, y + 16, badgeWidth, 30, 15);
      context.fillStyle = item.status === "done" ? "#dc2626" : item.status === "hot" ? "#db2777" : theme.accent;
      context.fill();
      context.fillStyle = "#ffffff";
      context.fillText(status, x + 25, y + 37);
      context.textAlign = "right";
      context.font = "800 14px sans-serif";
      context.fillStyle = "#111827";
      context.fillText(`×${Math.max(1, Number(item.qty) || 1)}`, x + width - 12, y + height - 12);
      context.textAlign = "left";
      context.font = "700 17px sans-serif";
      context.fillStyle = "#111827";
      context.fillText(truncateCanvasText(context, item.title || "トレカ", width - 28), x + 12, y + height - 45);
      if (item.status === "done") {
        context.save();
        context.translate(x + width / 2, y + height / 2);
        context.rotate(-0.2);
        drawRoundedRect(context, -42, -20, 84, 40, 6);
        context.fillStyle = "rgba(255,255,255,.82)";
        context.fill();
        context.strokeStyle = "#dc2626";
        context.lineWidth = 3;
        context.stroke();
        context.fillStyle = "#dc2626";
        context.font = "900 24px sans-serif";
        context.textAlign = "center";
        context.fillText("済", 0, 9);
        context.restore();
        context.textAlign = "left";
      }
    } else {
      context.fillStyle = "#6b7280";
      context.font = "600 14px sans-serif";
      context.textAlign = "center";
      context.fillText("＋ 追加", x + width / 2, y + height - 18);
      context.textAlign = "left";
    }
    return !!(item?.image && !image);
  }

  async function drawGridSection(context, kind, startY, cellHeight, theme) {
    const title = kind === "give" ? "譲（手持ち・交換可）" : "求（ウィッシュリスト）";
    const entries = currentPageItems(kind);
    context.fillStyle = theme.accent;
    context.font = "900 26px sans-serif";
    context.fillText(title, 48, startY + 25);
    context.fillStyle = "#6b7280";
    context.font = "600 15px sans-serif";
    context.textAlign = "right";
    context.fillText(`${data.pages[kind] + 1}ページ / ${data.lists[kind].filter(Boolean).length}枚`, 1032, startY + 24);
    context.textAlign = "left";
    const left = 44;
    const gap = 16;
    const width = (992 - gap * 2) / 3;
    const top = startY + 42;
    let missingImages = 0;
    for (let index = 0; index < PAGE_SIZE; index++) {
      const row = Math.floor(index / 3);
      const col = index % 3;
      const x = left + col * (width + gap);
      const y = top + row * (cellHeight + gap);
      if (await drawBinderCard(context, entries[index] || null, x, y, width, cellHeight, theme)) missingImages++;
    }
    return { bottom: top + 3 * cellHeight + 2 * gap, missingImages };
  }

  async function createExportBlob() {
    const combined = data.mode === "combined";
    const width = 1080;
    const height = combined ? 2280 : 1460;
    const scale = 1.5;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("画像キャンバスを作成できません");
    context.scale(scale, scale);
    const theme = THEMES[data.theme] || THEMES.white;
    context.fillStyle = theme.background;
    context.fillRect(0, 0, width, height);
    context.fillStyle = theme.accent;
    context.font = "900 34px sans-serif";
    context.fillText("MyBias", 48, 56);
    context.fillStyle = "#6b7280";
    context.font = "600 18px sans-serif";
    context.fillText(username(), 50, 90);
    context.fillStyle = "#111827";
    context.font = "900 30px sans-serif";
    context.fillText(truncateCanvasText(context, data.title, 980), 48, 142);
    context.fillStyle = "#6b7280";
    context.font = "600 15px sans-serif";
    context.fillText(`${data.group || "ILLIT"}  ·  K-POP COLLECTION`, 50, 172);

    let missingImages = 0;
    if (combined) {
      missingImages += (await drawGridSection(context, "give", 198, 270, theme)).missingImages;
      missingImages += (await drawGridSection(context, "want", 1110, 270, theme)).missingImages;
    } else {
      missingImages += (await drawGridSection(context, data.mode, 205, 340, theme)).missingImages;
    }

    context.textAlign = "right";
    context.fillStyle = "rgba(17, 24, 39, .68)";
    context.font = "700 14px sans-serif";
    context.fillText(`Created with MyBias  ·  ID: ${uid().slice(0, 18)}`, width - 48, height - 24);
    context.textAlign = "left";
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve({ blob, missingImages }) : reject(new Error("PNG画像を書き出せませんでした")), "image/png");
    });
  }

  window.exportDigitalBinderImage = async function () {
    if (!data || !persist()) return;
    try {
      const { blob, missingImages } = await createExportBlob();
      if (missingImages) notify(`${missingImages}枚の画像を読み込めず、一部は文字表示で出力します`, "info");
      const file = typeof File === "function" ? new File([blob], "mybias-binder.png", { type: "image/png" }) : null;
      let shareable = false;
      if (file && navigator.share && typeof navigator.canShare === "function") {
        try {
          shareable = navigator.canShare({ files: [file] });
        } catch (error) {
          console.warn("File sharing is not available:", error);
        }
      }
      if (shareable) {
        try {
          await navigator.share({
            files: [file],
            title: "MyBias 譲・求リスト",
            text: `${data.title} #トレカ交換 #MyBias`
          });
          notify("画像を共有しました", "success");
          return;
        } catch (error) {
          if (error?.name === "AbortError") return;
          console.error("Binder image share failed:", error);
        }
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "mybias-binder.png";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      notify("PNG画像を保存しました", "success");
    } catch (error) {
      console.error("Digital binder image export failed:", error);
      notify("画像を書き出せませんでした。画像を減らして再度お試しください。", "error");
    }
  };

  byId("digital-binder-grids")?.addEventListener("click", handleGridClick);
  byId("digital-binder-listings")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action='import-listing']");
    if (button) importListing(Number(button.dataset.index));
  });
  byId("digital-binder-files")?.addEventListener("change", (event) => {
    handleBulkFiles(Array.from(event.target.files || []));
  });
  byId("digital-binder-card-file")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file || !editorDraft) return;
    try {
      editorDraft.item.image = await fileToDataUrl(file);
      renderEditorPreview();
    } catch (error) {
      console.error("Binder card photo could not be processed:", error);
      notify("写真を読み込めませんでした", "error");
    }
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest?.("[data-open-digital-binder]");
    if (!trigger) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    window.openDigitalBinderPage();
  });
})();
