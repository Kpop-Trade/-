(function () {
  "use strict";

  const STORE_PREFIX = "kpop-trade-digital-binder-v1:";
  const INDEX_PREFIX = "kpop-trade-digital-binder-index-v1:";
  const OVERAGE_PREFIX = "kpop-trade-digital-binder-overage-v1:"; // legacy (grace prune removed)
  const PAGE_SIZE = 9;
  const BINDER_IDB_PREFIX = "digital-binder-payload-v1:";
  // Standard trading-card proportion (approx. 63×88 mm).
  const CARD_RATIO = 63 / 88;
  const ADMIN_UNLOCK_COLLECTION = "binder_admin_unlocks";
  let unlockListingsCache = null;
  let unlockListingsReady = false;
  let unlockListingsLoading = false;
  let libraryMemoryKey = "";
  let libraryRenderKey = "";
  let adminUnlockBinderIds = new Set();
  let userWideAdminUnlocked = false;
  let adminUnlocksLoadedFor = "";
  let quotaLockedIds = new Set();
  const WIZARD_STEPS = [
    {
      id: "group",
      short: "グループ",
      title: "グループを選んでください",
      hint: "このバインダーでまとめるK-POPグループを1つ選びます。あとから変更もできます。"
    },
    {
      id: "title",
      short: "タイトル",
      title: "タイトルをつけてください",
      hint: "例：ILLIT 交換リスト / 会場手渡しOK。X投稿画像にも表示されます。"
    },
    {
      id: "theme",
      short: "カラー",
      title: "テーマカラーを選んでください",
      hint: "バインダーの雰囲気に合う色を選ぶと、画面とX投稿画像の色味が揃います。"
    },
    {
      id: "mode",
      short: "譲/求",
      title: "譲るのか、求めるのかを選んでください",
      hint: "「譲」は手持ちカード、「求」は欲しいカード、「まとめ」は両方を1冊にします。"
    }
  ];
  const THEMES = {
    white: { label: "白", background: "#ffffff", accent: "#2a2430", panel: "#ffffff", coverA: "#ffffff", coverB: "#f3f4f6" },
    pink: { label: "ピンク", background: "#fff5f8", accent: "#de587c", panel: "#fffafd", coverA: "#fcd5e2", coverB: "#de587c" },
    lavender: { label: "ラベンダー", background: "#f7f5ff", accent: "#b8a8e8", panel: "#fcfbff", coverA: "#efeafc", coverB: "#b8a8e8" },
    sky: { label: "スカイ", background: "#f1f9ff", accent: "#0ea5e9", panel: "#fbfdff", coverA: "#e8f6ff", coverB: "#7dd3fc" },
    mono: { label: "モノ", background: "#f4f4f5", accent: "#52525b", panel: "#ffffff", coverA: "#f4f4f5", coverB: "#52525b" }
  };
  const BINDER_COVER_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path stroke-linejoin="round" d="M6.5 4.5h9.2A1.8 1.8 0 0 1 17.5 6.3v13.2l-3.4-1.7-3.4 1.7-3.4-1.7-3.4 1.7V6.3A1.8 1.8 0 0 1 6.5 4.5z"/><path stroke-linecap="round" d="M8.2 8.2h7.2M8.2 11.2h5.2"/></svg>`;
  const SCAN_ICON = `<svg class="card-scan-icon" viewBox="0 0 28 28" width="18" height="18" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.2 9.2V5.6A1.4 1.4 0 0 1 5.6 4.2H9.2"/><path d="M18.8 4.2H22.4A1.4 1.4 0 0 1 23.8 5.6V9.2"/><path d="M23.8 18.8V22.4A1.4 1.4 0 0 1 22.4 23.8H18.8"/><path d="M9.2 23.8H5.6A1.4 1.4 0 0 1 4.2 22.4V18.8"/></g><rect x="9.1" y="6.4" width="9.8" height="15.2" rx="1.3" stroke="currentColor" stroke-width="1.45"/><path d="M8.2 14h11.6" stroke="#EC4899" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  const LOCK_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path stroke-linecap="round" d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
  const STATUS_LABELS = {
    give: "譲",
    want: "求",
    hot: "激求",
    done: "済"
  };
  // 有効出品 N = マイページの「出品中 + 取引中 + 取引完了」合計と同一。
  // 出品中: posts.userId == uid && status === "active"（renderSellTab）
  // 取引中: trades.participants に uid かつ status negotiating|shipping（renderTradesList）
  // 完了: trades.participants に uid かつ status === "completed"（renderTradesList）
  let unlockBreakdownCache = { active: 0, trading: 0, completed: 0, total: 0 };
  let data = null;
  let storeKey = "";
  let library = [];
  let activeBinderId = "";
  let viewMode = "library";
  let editorDraft = null;
  let binderFlipTarget = null;
  let binderFlipFlipped = false;
  let suppressBinderFlipClick = false;
  let listingKind = "give";
  let listingOptions = [];
  let bulkKind = "give";
  let persistTimer = 0;
  let binderSyncUid = "";
  let binderSyncingUid = "";
  let binderSyncGeneration = 0;
  let binderSyncPromise = null;
  let binderUnsubscribe = null;
  const binderWriteQueues = new Map();
  const binderPayloadCache = new Map();
  let wizardStep = 0;
  let binderAlbumRailMountedFor = "";
  let binderWizardAlbumRailMountedFor = "";
  let unlockingBinderSlot = false;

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

  function indexKey() {
    return INDEX_PREFIX + encodeURIComponent(uid());
  }

  function binderStoreKey(binderId) {
    return STORE_PREFIX + encodeURIComponent(uid()) + ":" + encodeURIComponent(binderId);
  }

  function binderIdbKey(userId, binderId) {
    return BINDER_IDB_PREFIX + encodeURIComponent(userId) + ":" + encodeURIComponent(binderId);
  }

  function legacyStoreKey() {
    return STORE_PREFIX + encodeURIComponent(uid());
  }

  function serializeItunesAlbum(album) {
    if (!album || typeof album !== "object") return null;
    const artworkUrl = String(album.artworkUrl || "").trim();
    const collectionId = String(album.collectionId || "").trim();
    const localAlbumId = String(album.localAlbumId || "").trim();
    if (!artworkUrl && !collectionId && !localAlbumId) return null;
    return {
      collectionId,
      collectionName: String(album.collectionName || "").slice(0, 120),
      artworkUrl: artworkUrl.slice(0, 2000),
      localAlbumId: localAlbumId.slice(0, 80),
      localAlbumName: String(album.localAlbumName || "").slice(0, 120)
    };
  }

  function defaultData() {
    const now = Date.now();
    return {
      id: newId(),
      title: "",
      group: window.getInitialKpopGroup?.() || "ILLIT",
      theme: "pink",
      mode: "give",
      pages: { give: 0, want: 0 },
      pageCounts: { give: 1, want: 1 },
      lists: { give: [], want: [] },
      itunesAlbum: null,
      showAlbumJacket: true,
      setupComplete: false,
      locked: false,
      adminUnlocked: false,
      exportedAt: 0,
      createdAt: now,
      updatedAt: now
    };
  }

  function binderJacketAlbum(binderData = data) {
    const selected = binderData?.itunesAlbum && typeof binderData.itunesAlbum === "object"
      ? binderData.itunesAlbum
      : null;
    let cached = [];
    try {
      const group = window.normalizeKpopGroup?.(binderData?.group) || binderData?.group || "";
      cached = group ? window.MyBiasItunesAlbums?.peekCachedAlbums?.(group) || [] : [];
      const key = selected && window.MyBiasItunesAlbums?.albumKey?.(selected);
      const match = key && Array.isArray(cached)
        ? cached.find((album) => window.MyBiasItunesAlbums?.albumKey?.(album) === key)
        : null;
      if (match && (match.artworkUrl || match.artworkUrl100)) return match;
    } catch (_) {}
    if (selected && (selected.artworkUrl || selected.artworkUrl100)) return selected;
    return (Array.isArray(cached) ? cached : [])
      .filter((album) => album && (album.artworkUrl || album.artworkUrl100))
      .slice()
      .sort((a, b) => (Date.parse(b.releaseDate || "") || 0) - (Date.parse(a.releaseDate || "") || 0))[0] || null;
  }

  function binderJacketUrl(binderData = data) {
    const album = binderJacketAlbum(binderData);
    if (!album) return "";
    const url = String(album.artworkUrl || album.artworkUrl100 || "").trim();
    if (!url) return "";
    try {
      return window.MyBiasItunesAlbums?.toHighResArtwork?.(url) || url;
    } catch (_) {
      return url;
    }
  }

  function binderShouldShowJacket(binderData = data) {
    return binderData?.showAlbumJacket !== false && !!binderJacketUrl(binderData);
  }

  function countCards(binderData) {
    const lists = binderData?.lists || {};
    return (Array.isArray(lists.give) ? lists.give.filter(Boolean).length : 0)
      + (Array.isArray(lists.want) ? lists.want.filter(Boolean).length : 0);
  }

  function summarizeBinder(binderData) {
    return {
      id: String(binderData.id || newId()),
      title: String(binderData.title || "無題のバインダー").slice(0, 60),
      group: window.normalizeKpopGroup?.(binderData.group) || "ILLIT",
      theme: THEMES[binderData.theme] ? binderData.theme : "white",
      mode: ["give", "want", "combined"].includes(binderData.mode) ? binderData.mode : "give",
      cardCount: countCards(binderData),
      locked: Boolean(binderData.locked),
      adminUnlocked: Boolean(binderData.adminUnlocked),
      pageMax: Math.max(
        1,
        Number(binderData?.pageCounts?.give) || 1,
        Number(binderData?.pageCounts?.want) || 1
      ),
      exportedAt: Number(binderData.exportedAt) || 0,
      createdAt: Number(binderData.createdAt) || Number(binderData.updatedAt) || Date.now(),
      updatedAt: Number(binderData.updatedAt) || Date.now()
    };
  }

  function isExportLocked(binderData = data) {
    return Boolean(binderData?.locked) || Number(binderData?.exportedAt) > 0;
  }

  function isAdminUnlocked(binderOrId = data) {
    if (userWideAdminUnlocked) return true;
    const id = typeof binderOrId === "string"
      ? binderOrId
      : String(binderOrId?.id || "");
    if (binderOrId && typeof binderOrId === "object" && binderOrId.adminUnlocked === true) return true;
    if (id && adminUnlockBinderIds.has(id)) return true;
    return false;
  }

  function isQuotaLocked(binderOrId = data) {
    const id = typeof binderOrId === "string"
      ? binderOrId
      : String(binderOrId?.id || activeBinderId || "");
    if (!id) return false;
    if (isAdminUnlocked(binderOrId)) return false;
    return quotaLockedIds.has(id);
  }

  function isBinderLocked(binderData = data) {
    // 編集不可: 出力固定 or 出品減によるクォータロック
    return isExportLocked(binderData) || isQuotaLocked(binderData);
  }

  function maxBindersForListings(listings, guest = !isLoggedIn()) {
    if (guest) return 1;
    const n = Math.max(0, Number(listings) || 0);
    if (n < 6) return 2;
    if (n < 10) return 6;
    return 8 + Math.floor((n - 10) / 2);
  }

  function maxPagesForListings(listings, guest = !isLoggedIn()) {
    if (guest) return 2;
    const n = Math.max(0, Number(listings) || 0);
    if (n < 4) return 2;
    if (n < 8) return 4;
    return 5;
  }

  function requiredListingsForBinderCount(count) {
    const n = Math.max(0, Number(count) || 0);
    if (n <= 2) return 0;
    if (n <= 6) return 6;
    if (n <= 8) return 10;
    return 10 + Math.max(0, (n - 8) * 2);
  }

  function emptyUnlockBreakdown() {
    return { active: 0, trading: 0, completed: 0, total: 0 };
  }

  function breakdownFromMypageParts(listed, trading, completed) {
    const active = Math.max(0, Number(listed) || 0);
    const tradingCount = Math.max(0, Number(trading) || 0);
    const completedCount = Math.max(0, Number(completed) || 0);
    return {
      active,
      trading: tradingCount,
      completed: completedCount,
      total: active + tradingCount + completedCount
    };
  }

  function countListedActivePosts(posts, userId) {
    const seen = new Set();
    let listed = 0;
    (Array.isArray(posts) ? posts : []).forEach((post) => {
      if (!post || !post.id || String(post.userId || "") !== userId) return;
      if (String(post.status || "active").toLowerCase() !== "active") return;
      if (seen.has(post.id)) return;
      seen.add(post.id);
      listed += 1;
    });
    return listed;
  }

  function countTradeBuckets(trades) {
    let trading = 0;
    let completed = 0;
    (Array.isArray(trades) ? trades : []).forEach((trade) => {
      if (!trade) return;
      if (trade.status === "negotiating" || trade.status === "shipping") trading += 1;
      else if (trade.status === "completed") completed += 1;
    });
    return { trading, completed };
  }

  function readLiveMypageBreakdown() {
    if (typeof window.getMypageListingActivityCounts !== "function") return null;
    try {
      const live = window.getMypageListingActivityCounts();
      if (!live || live.ready !== true) return null;
      return breakdownFromMypageParts(live.listed, live.trading, live.completed);
    } catch (error) {
      return null;
    }
  }

  // 出品削除警告用: マイページ「出品中」に載る active 出品のみ N を減らす
  function postCountsTowardUnlock(post) {
    if (!post || !post.id) return false;
    const userId = String(window.currentUser?.uid || "");
    if (!userId) return false;
    if (String(post.userId || "") !== userId) return false;
    return String(post.status || "active").toLowerCase() === "active";
  }

  function countUnlockListings() {
    return countUnlockListingsBreakdown().total;
  }

  function countUnlockListingsBreakdown() {
    const live = readLiveMypageBreakdown();
    if (live) {
      unlockBreakdownCache = live;
      return live;
    }
    return unlockListingsReady ? unlockBreakdownCache : emptyUnlockBreakdown();
  }

  function isLoggedIn() {
    return Boolean(window.currentUser?.uid);
  }

  function isOwnedListingsReady() {
    if (!isLoggedIn()) return true;
    if (readLiveMypageBreakdown()) return true;
    return unlockListingsReady;
  }

  async function refreshUnlockListingsFromFirestore() {
    if (!isLoggedIn()) {
      unlockListingsCache = [];
      unlockBreakdownCache = emptyUnlockBreakdown();
      unlockListingsReady = true;
      return unlockListingsCache;
    }
    if (unlockListingsLoading) return unlockListingsCache;
    unlockListingsLoading = true;
    try {
      const userId = String(window.currentUser.uid);
      const live = readLiveMypageBreakdown();
      if (live) {
        unlockBreakdownCache = live;
        if (Array.isArray(window.myOwnedPosts)) unlockListingsCache = window.myOwnedPosts.slice();
        unlockListingsReady = true;
      }

      // マイページ購読が揃っていれば追加の getDocs はしない
      if (live && Array.isArray(window.myOwnedPosts) && window.__myOwnedPostsReady === true) {
        return unlockListingsCache || [];
      }

      if (!(window.getDocs && window.collection && window.db && window.query && window.where)) {
        if (!unlockListingsReady && Array.isArray(window.myOwnedPosts)) {
          unlockListingsCache = window.myOwnedPosts.slice();
          unlockBreakdownCache = breakdownFromMypageParts(
            countListedActivePosts(unlockListingsCache, userId),
            0,
            0
          );
          unlockListingsReady = window.__myOwnedPostsReady === true;
        }
        return unlockListingsCache || [];
      }

      // フォールバック時のみ上限付きで取得（全件スキャン禁止）
      const lim = typeof window.limit === "function" ? window.limit : null;
      const postsQ = lim
        ? window.query(window.collection(window.db, "posts"), window.where("userId", "==", userId), lim(50))
        : window.query(window.collection(window.db, "posts"), window.where("userId", "==", userId));
      const tradesQ = lim
        ? window.query(
          window.collection(window.db, "trades"),
          window.where("participants", "array-contains", userId),
          lim(50)
        )
        : window.query(
          window.collection(window.db, "trades"),
          window.where("participants", "array-contains", userId)
        );
      const [postsSnap, tradesSnap] = await Promise.all([
        window.getDocs(postsQ),
        window.getDocs(tradesQ)
      ]);
      const posts = postsSnap.docs.map((postDoc) => ({ id: postDoc.id, ...postDoc.data() }));
      const trades = tradesSnap.docs.map((tradeDoc) => ({ id: tradeDoc.id, ...tradeDoc.data() }));
      unlockListingsCache = posts;
      // マイページ購読が既に揃っている場合は UI と同じ件数を優先（ズレ防止）
      const livePreferred = readLiveMypageBreakdown();
      if (livePreferred) {
        unlockBreakdownCache = livePreferred;
      } else {
        const listed = countListedActivePosts(posts, userId);
        const tradeBuckets = countTradeBuckets(trades);
        unlockBreakdownCache = breakdownFromMypageParts(listed, tradeBuckets.trading, tradeBuckets.completed);
      }
      unlockListingsReady = true;
    } catch (error) {
      console.warn("Binder unlock listings fetch failed:", error);
      const liveFallback = readLiveMypageBreakdown();
      if (liveFallback) {
        unlockBreakdownCache = liveFallback;
        unlockListingsReady = true;
      } else if (Array.isArray(window.myOwnedPosts) && window.__myOwnedPostsReady === true) {
        unlockListingsCache = window.myOwnedPosts.slice();
        unlockBreakdownCache = breakdownFromMypageParts(
          countListedActivePosts(unlockListingsCache, String(window.currentUser.uid)),
          0,
          0
        );
        unlockListingsReady = true;
      }
    } finally {
      unlockListingsLoading = false;
    }
    return unlockListingsCache || [];
  }

  function nextUnlockBadge(n) {
    const N = Math.max(0, Number(n) || 0);
    if (N < 4) return `あと ${4 - N} 出品で「1冊あたり4ページ」に解放`;
    if (N < 6) return `あと ${6 - N} 出品で「バインダー上限 6個」に解放`;
    if (N < 8) return `あと ${8 - N} 出品で「1冊あたり5ページ」に解放`;
    if (N < 10) return `あと ${10 - N} 出品で「バインダー上限 8個」に解放`;
    const remain = 2 - ((N - 10) % 2);
    return `8個枠解放済み。あと ${remain} 出品でバインダー枠＋1個追加`;
  }

  function getUnlockState() {
    const guest = !isLoggedIn();
    const extraBinderSlots = guest
      ? 0
      : Math.max(0, Math.floor(Number(window.getDigitalBinderExtraSlots?.()) || 0));
    const listingsReady = guest || isOwnedListingsReady();
    const breakdown = guest || !listingsReady
      ? { active: 0, trading: 0, completed: 0, total: 0 }
      : countUnlockListingsBreakdown();
    const listings = breakdown.total;
    const listingMaxBinders = guest
      ? 1
      : (listingsReady ? maxBindersForListings(listings, false) : null);
    const maxBinders = listingMaxBinders == null ? null : listingMaxBinders + extraBinderSlots;
    const maxPages = guest
      ? 2
      : (listingsReady ? maxPagesForListings(listings, false) : null);

    let nextBinderTarget = null;
    let nextBinderMax = null;
    let nextPageTarget = null;
    let nextPageMax = null;
    if (guest) {
      nextBinderMax = 2;
      nextPageMax = 2;
    } else if (listingsReady) {
      if (listings < 6) {
        nextBinderTarget = 6;
        nextBinderMax = 6 + extraBinderSlots;
      } else if (listings < 10) {
        nextBinderTarget = 10;
        nextBinderMax = 8 + extraBinderSlots;
      } else {
        nextBinderTarget = listings + (2 - ((listings - 10) % 2));
        nextBinderMax = maxBinders + 1;
      }
      if (listings < 4) {
        nextPageTarget = 4;
        nextPageMax = 4;
      } else if (listings < 8) {
        nextPageTarget = 8;
        nextPageMax = 5;
      }
    }

    const resolvedMaxBinders = maxBinders == null ? 2 + extraBinderSlots : maxBinders;
    const resolvedMaxPages = maxPages == null ? 2 : maxPages;
    return {
      guest,
      listingsReady,
      listings,
      activeListings: breakdown.active,
      tradingListings: breakdown.trading,
      completedListings: breakdown.completed,
      maxBinders: resolvedMaxBinders,
      extraBinderSlots,
      maxPages: resolvedMaxPages,
      used: library.length,
      nextBinderTarget,
      nextBinderMax,
      nextPageTarget,
      nextPageMax,
      overage: null,
      overLimit: listingsReady && library.length > resolvedMaxBinders,
      nextUnlockBadge: guest || !listingsReady ? "" : nextUnlockBadge(listings),
      // Legacy aliases used by older UI helpers.
      nextTarget: nextBinderTarget,
      nextMax: nextBinderMax
    };
  }

  function clearOverageRecord() {
    try { localStorage.removeItem(OVERAGE_PREFIX + encodeURIComponent(uid())); } catch (error) {}
  }

  function isExportedBinder(itemOrId) {
    if (!itemOrId) return false;
    if (typeof itemOrId === "object") {
      return Boolean(itemOrId.locked) || Number(itemOrId.exportedAt) > 0;
    }
    const id = String(itemOrId);
    const fromIndex = library.find((item) => item.id === id);
    if (fromIndex && (Boolean(fromIndex.locked) || Number(fromIndex.exportedAt) > 0)) return true;
    try {
      const raw = JSON.parse(localStorage.getItem(binderStoreKey(id)) || "null");
      return Boolean(raw?.locked) || Number(raw?.exportedAt) > 0;
    } catch (error) {
      return Boolean(fromIndex?.locked);
    }
  }

  function readBinderRaw(binderId) {
    const key = binderIdbKey(uid(), binderId);
    if (binderPayloadCache.has(key)) return binderPayloadCache.get(key);
    try {
      const raw = JSON.parse(localStorage.getItem(binderStoreKey(binderId)) || "null");
      if (!raw || raw.payloadInIndexedDB === true) return null;
      const binder = normalizeData(raw, binderId);
      return cacheBinderLocally(binder);
    } catch (error) {
      return null;
    }
  }

  function binderPageMax(binderLike) {
    if (!binderLike) return 1;
    if (Number(binderLike.pageMax) > 0) return Number(binderLike.pageMax);
    const give = Math.max(1, Number(binderLike?.pageCounts?.give) || 1);
    const want = Math.max(1, Number(binderLike?.pageCounts?.want) || 1);
    return Math.max(give, want);
  }

  function applyAdminUnlockedFlagsToLocal() {
    loadLibrary();
    library.forEach((item) => {
      if (!item?.id) return;
      const unlocked = isAdminUnlocked(item.id) || userWideAdminUnlocked;
      if (!unlocked && !item.adminUnlocked) return;
      try {
        const raw = readBinderRaw(item.id);
        if (!raw || typeof raw !== "object") return;
        if (raw.adminUnlocked === true && item.adminUnlocked) return;
        raw.adminUnlocked = true;
        cacheBinderLocally(raw);
        item.adminUnlocked = true;
      } catch (error) {}
    });
    saveLibraryIndex();
  }

  async function refreshAdminUnlocksFromFirestore() {
    if (!isLoggedIn() || !window.getDocs || !window.collection || !window.db) return;
    const userId = String(window.currentUser.uid);
    if (adminUnlocksLoadedFor === userId && adminUnlockBinderIds.size) {
      applyAdminUnlockedFlagsToLocal();
      return;
    }
    try {
      const snap = await window.getDocs(
        window.query(
          window.collection(window.db, ADMIN_UNLOCK_COLLECTION),
          window.where("userId", "==", userId)
        )
      );
      const ids = new Set();
      let wide = false;
      snap.docs.forEach((docSnap) => {
        const row = docSnap.data() || {};
        if (row.adminUnlocked !== true && row.approved !== true) return;
        if (row.userWide === true || row.binderId === "*" || !row.binderId) wide = true;
        else ids.add(String(row.binderId));
      });
      adminUnlockBinderIds = ids;
      userWideAdminUnlocked = wide;
      adminUnlocksLoadedFor = userId;
      applyAdminUnlockedFlagsToLocal();
    } catch (error) {
      console.warn("Binder admin unlocks fetch failed:", error);
    }
  }

  function recomputeQuotaLocks(state = getUnlockState()) {
    const next = new Set();
    if (!isLoggedIn() || !state.listingsReady || state.guest) {
      quotaLockedIds = next;
      return next;
    }
    loadLibrary();
    const maxBinders = state.maxBinders;
    const maxPages = state.maxPages;

    library.forEach((item) => {
      if (!item?.id || isAdminUnlocked(item)) return;
      const raw = readBinderRaw(item.id) || item;
      if (binderPageMax(raw) > maxPages) next.add(item.id);
    });

    if (library.length > maxBinders) {
      const oldestFirst = [...library].sort((a, b) => {
        const aCreated = Number(a.createdAt) || Number(a.updatedAt) || 0;
        const bCreated = Number(b.createdAt) || Number(b.updatedAt) || 0;
        return aCreated - bCreated;
      });
      let slots = maxBinders;
      oldestFirst.forEach((item) => {
        if (!item?.id) return;
        if (isAdminUnlocked(item)) return;
        if (slots > 0) {
          slots -= 1;
          return;
        }
        next.add(item.id);
      });
    }

    const changed = next.size !== quotaLockedIds.size
      || [...next].some((id) => !quotaLockedIds.has(id));
    quotaLockedIds = next;
    return { ids: next, changed, overLimit: next.size > 0 };
  }

  let overageSyncing = false;

  function syncBinderOverageState(options = {}) {
    if (overageSyncing) return { pruned: 0, overLimit: false, busy: true };
    overageSyncing = true;
    try {
      const quiet = Boolean(options.quiet);
      if (!isLoggedIn()) {
        clearOverageRecord();
        quotaLockedIds = new Set();
        return { pruned: 0, overLimit: false };
      }
      loadLibrary();
      // 出品スナップショット未取得の間は上限超過とみなさない
      if (!isOwnedListingsReady()) {
        return { pruned: 0, overLimit: false, deferred: true, state: getUnlockState() };
      }
      clearOverageRecord();
      const state = getUnlockState();
      const result = recomputeQuotaLocks(state);
      if (result.overLimit && result.changed && !quiet) {
        notify(`有効出品数が減り上限（バインダー${state.maxBinders}冊 / ${state.maxPages}ページ）を超えたため、一部バインダーをロックしました。`, "info");
      }
      return {
        pruned: 0,
        overLimit: Boolean(result.overLimit),
        lockedIds: [...quotaLockedIds],
        state
      };
    } finally {
      overageSyncing = false;
    }
  }

  window.syncDigitalBinderOverageState = syncBinderOverageState;

  window.getDigitalBinderListingDeleteWarning = function (post) {
    if (!isLoggedIn() || !postCountsTowardUnlock(post)) return "";
    loadLibrary();
    if (!isOwnedListingsReady()) return "";
    const listingsAfter = Math.max(0, countUnlockListings() - 1);
    const maxAfter = maxBindersForListings(listingsAfter, false);
    const pagesAfter = maxPagesForListings(listingsAfter, false);
    const overBinders = library.length > maxAfter;
    const overPages = library.some((item) => {
      if (isAdminUnlocked(item)) return false;
      return binderPageMax(readBinderRaw(item.id) || item) > pagesAfter;
    });
    if (!overBinders && !overPages) return "";
    return [
      `【バインダー上限の警告】`,
      `この出品を削除／取り消すと有効出品数が減り、上限がバインダー${maxAfter}冊・${pagesAfter}ページに戻ります。`,
      overBinders ? `いま${library.length}冊あるため超過分はロック（閲覧のみ）になります。` : `ページ数が上限を超えるバインダーはロックされます。`,
      `出品を戻せば自動解除。やむを得ない場合は運営へ解除申請もできます。`
    ].join("\n");
  };

  window.onDigitalBinderListingsChanged = function () {
    const live = readLiveMypageBreakdown();
    if (live) {
      unlockBreakdownCache = live;
      unlockListingsReady = true;
      if (Array.isArray(window.myOwnedPosts)) unlockListingsCache = window.myOwnedPosts.slice();
    } else if (Array.isArray(window.myOwnedPosts) && window.__myOwnedPostsReady === true) {
      unlockListingsCache = window.myOwnedPosts.slice();
    }
    const result = syncBinderOverageState({ quiet: false });
    if (byId("digital-binder-page") && !byId("digital-binder-page").classList.contains("hidden")) {
      renderUnlockPanel();
      renderQuotaLockOverlay();
      if (viewMode === "library") renderLibrary();
      else if (viewMode === "editor" && data) render();
    }
    // マイページ未オープン時でも Firestore から同条件で再集計して即時反映
    refreshUnlockListingsFromFirestore().then(() => {
      syncBinderOverageState({ quiet: true });
      if (byId("digital-binder-page") && !byId("digital-binder-page").classList.contains("hidden")) {
        renderUnlockPanel();
        renderQuotaLockOverlay();
        if (viewMode === "library") renderLibrary();
        else if (viewMode === "editor" && data) render();
      }
    }).catch(() => {});
    return result;
  };

  function maxCardSlots() {
    return getUnlockState().maxPages * PAGE_SIZE;
  }

  function filledCardCount(kind) {
    return (data?.lists?.[kind] || []).filter(Boolean).length;
  }

  function remainingCardSlots(kind) {
    return Math.max(0, maxCardSlots() - filledCardCount(kind));
  }

  function ensurePageWithinLimit(kind, reason) {
    const state = getUnlockState();
    if (getPageCount(kind) < state.maxPages) return true;
    openLimitModal(state, reason || (state.guest ? "guest-page" : "page"));
    return false;
  }

  function ensureCardCapacity(kind, needed, reason) {
    const state = getUnlockState();
    if (remainingCardSlots(kind) >= needed) return true;
    openLimitModal(state, reason || (state.guest ? "guest-page" : "page"));
    return false;
  }

  window.getDigitalBinderUnlockState = getUnlockState;
  window.refreshDigitalBinderUnlockPanel = function () {
    if (byId("digital-binder-page") && !byId("digital-binder-page").classList.contains("hidden")) {
      renderUnlockPanel();
    }
  };

  function normalizeData(stored, preferredId) {
    const fresh = defaultData();
    if (!stored || typeof stored !== "object") {
      if (preferredId) fresh.id = preferredId;
      return fresh;
    }
    const lists = stored.lists && typeof stored.lists === "object" ? stored.lists : {};
    const pages = stored.pages && typeof stored.pages === "object" ? stored.pages : {};
    const pageCounts = stored.pageCounts && typeof stored.pageCounts === "object" ? stored.pageCounts : {};
    const normalizeList = (list) => Array.isArray(list)
      ? list.map((item) => item && typeof item === "object" ? item : null)
      : [];
    const give = normalizeList(lists.give);
    const want = normalizeList(lists.want);
    return {
      id: String(stored.id || preferredId || fresh.id),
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
      },
      itunesAlbum: serializeItunesAlbum(stored.itunesAlbum),
      showAlbumJacket: stored.showAlbumJacket !== false,
      // Existing binders are treated as already set up.
      setupComplete: stored.setupComplete !== false,
      locked: Boolean(stored.locked),
      adminUnlocked: Boolean(stored.adminUnlocked),
      exportedAt: Number(stored.exportedAt) || 0,
      createdAt: Number(stored.createdAt) || Number(stored.updatedAt) || Date.now(),
      updatedAt: Number(stored.updatedAt) || Date.now()
    };
  }

  function saveLibraryIndex() {
    try {
      localStorage.setItem(indexKey(), JSON.stringify({
        version: 1,
        binders: library.map((item) => ({
          id: item.id,
          title: item.title,
          group: item.group,
          theme: item.theme,
          mode: item.mode,
          cardCount: item.cardCount,
          locked: Boolean(item.locked),
          adminUnlocked: Boolean(item.adminUnlocked),
          pageMax: Math.max(1, Number(item.pageMax) || 1),
          exportedAt: Number(item.exportedAt) || 0,
          createdAt: Number(item.createdAt) || Number(item.updatedAt) || Date.now(),
          updatedAt: item.updatedAt
        }))
      }));
    } catch (error) {
      console.error("Digital binder index could not be saved:", error);
    }
    libraryMemoryKey = `${indexKey()}|${uid()}`;
    libraryRenderKey = "";
  }

  function upsertLibraryEntry(binderData) {
    const summary = summarizeBinder(binderData);
    const index = library.findIndex((item) => item.id === summary.id);
    if (index >= 0) library[index] = summary;
    else library.push(summary);
    library.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    saveLibraryIndex();
  }

  function removeLibraryEntry(binderId) {
    library = library.filter((item) => item.id !== binderId);
    saveLibraryIndex();
    try { localStorage.removeItem(binderStoreKey(binderId)); } catch (error) {}
    const idbKey = binderIdbKey(uid(), binderId);
    binderPayloadCache.delete(idbKey);
    window.idbDelete?.(idbKey).catch((error) => {
      console.warn("Digital binder IndexedDB cache cleanup failed:", error);
    });
  }

  function migrateLegacyBinder() {
    const legacy = localStorage.getItem(legacyStoreKey());
    if (!legacy) return false;
    try {
      const migrated = normalizeData(JSON.parse(legacy));
      cacheBinderLocally(migrated);
      library = [summarizeBinder(migrated)];
      saveLibraryIndex();
      localStorage.removeItem(legacyStoreKey());
      return true;
    } catch (error) {
      console.error("Legacy digital binder migration failed:", error);
      return false;
    }
  }

  function recoverLibraryFromStorage() {
    const userId = uid();
    if (!userId) return 0;
    const prefix = STORE_PREFIX + encodeURIComponent(userId) + ":";
    const byBinderId = new Map(library.map((item) => [item.id, item]));
    let recovered = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(prefix)) continue;
        const binderId = decodeURIComponent(key.slice(prefix.length));
        if (!binderId || byBinderId.has(binderId)) continue;
        try {
          const raw = JSON.parse(localStorage.getItem(key) || "null");
          if (!raw || raw.payloadInIndexedDB === true) continue;
          const binder = normalizeData(raw, binderId);
          binder.id = binderId;
          byBinderId.set(binderId, summarizeBinder(binder));
          recovered += 1;
        } catch (_) {}
      }
    } catch (error) {
      console.warn("Binder storage scan failed:", error);
      return 0;
    }
    if (!recovered) return 0;
    library = Array.from(byBinderId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    saveLibraryIndex();
    console.info("[digital-binder] recovered", recovered, "binder(s) into index");
    return recovered;
  }

  function librarySignature() {
    return library.map((item) => `${item.id}:${item.updatedAt || 0}:${item.cardCount || 0}:${item.locked ? 1 : 0}:${item.adminUnlocked ? 1 : 0}`).join("|");
  }

  function loadLibrary(options = {}) {
    const memoryKey = `${indexKey()}|${uid()}`;
    if (!options.force && libraryMemoryKey === memoryKey && library.length) return;
    library = [];
    try {
      const raw = JSON.parse(localStorage.getItem(indexKey()) || "null");
      if (raw && Array.isArray(raw.binders)) {
        library = raw.binders
          .filter((item) => item && item.id)
          .map((item) => ({
            id: String(item.id),
            title: String(item.title || "無題のバインダー").slice(0, 60),
            group: window.normalizeKpopGroup?.(item.group) || "ILLIT",
            theme: THEMES[item.theme] ? item.theme : "white",
            mode: ["give", "want", "combined"].includes(item.mode) ? item.mode : "give",
            cardCount: Math.max(0, Number(item.cardCount) || 0),
            locked: Boolean(item.locked),
            adminUnlocked: Boolean(item.adminUnlocked),
            pageMax: Math.max(1, Number(item.pageMax) || 1),
            exportedAt: Number(item.exportedAt) || 0,
            createdAt: Number(item.createdAt) || Number(item.updatedAt) || Date.now(),
            updatedAt: Number(item.updatedAt) || Date.now()
          }))
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      }
    } catch (error) {
      console.error("Digital binder index could not be loaded:", error);
      library = [];
    }
    if (!library.length) migrateLegacyBinder();
    recoverLibraryFromStorage();
    libraryMemoryKey = memoryKey;
  }

  async function migrateGuestBindersToUser() {
    const userId = String(window.currentUser?.uid || "");
    if (!userId || userId === "guest") return false;
    if (window.db && window.getDocs) {
      synchronizeDigitalBinders(window.currentUser);
      return false;
    }
    const guestIndex = INDEX_PREFIX + encodeURIComponent("guest");
    let guestBinders = [];
    try {
      const raw = JSON.parse(localStorage.getItem(guestIndex) || "null");
      if (raw && Array.isArray(raw.binders)) guestBinders = raw.binders.filter((item) => item && item.id);
    } catch (error) {
      return false;
    }
    if (!guestBinders.length) return false;

    loadLibrary();
    const existingIds = new Set(library.map((item) => item.id));
    let moved = 0;
    for (const summary of guestBinders) {
      const guestKey = STORE_PREFIX + encodeURIComponent("guest") + ":" + encodeURIComponent(summary.id);
      try {
        let binder = binderPayloadCache.get(binderIdbKey("guest", summary.id)) || null;
        if (!binder && typeof window.idbGet === "function") {
          binder = await window.idbGet(binderIdbKey("guest", summary.id));
        }
        if (!binder) {
          const raw = JSON.parse(localStorage.getItem(guestKey) || "null");
          if (raw?.payloadInIndexedDB !== true) binder = raw;
        }
        if (!binder) continue;
        binder = normalizeData(binder, summary.id);
        binder.id = summary.id;
        if (!existingIds.has(binder.id)) {
          cacheBinderLocally(binder, userId);
          upsertLibraryEntry(binder);
          existingIds.add(binder.id);
          moved += 1;
        }
        localStorage.removeItem(guestKey);
        await window.idbDelete?.(binderIdbKey("guest", summary.id));
      } catch (error) {
        console.error("Guest binder migration failed:", error);
      }
    }
    if (moved || guestBinders.length) {
      try { localStorage.removeItem(guestIndex); } catch (error) {}
      try { localStorage.removeItem(STORE_PREFIX + encodeURIComponent("guest")); } catch (error) {}
    }
    return moved > 0;
  }

  async function loadData(binderId) {
    const targetId = binderId || activeBinderId || library[0]?.id;
    if (!targetId) {
      data = null;
      activeBinderId = "";
      storeKey = "";
      binderAlbumRailMountedFor = "";
      binderWizardAlbumRailMountedFor = "";
      return;
    }
    const binderChanged = activeBinderId !== targetId;
    activeBinderId = targetId;
    storeKey = binderStoreKey(targetId);
    if (binderChanged) {
      binderAlbumRailMountedFor = "";
      binderWizardAlbumRailMountedFor = "";
    }
    try {
      const key = binderIdbKey(uid(), targetId);
      let raw = binderPayloadCache.get(key) || null;
      if (!raw && typeof window.idbGet === "function") {
        raw = await window.idbGet(key);
        if (raw && typeof raw === "object") binderPayloadCache.set(key, raw);
      }
      if (!raw) {
        const stored = JSON.parse(localStorage.getItem(storeKey) || "null");
        if (stored?.payloadInIndexedDB !== true) raw = stored;
      }
      if (activeBinderId !== targetId) return false;
      if (!raw) {
        data = null;
        return false;
      }
      data = normalizeData(raw, targetId);
      data.id = targetId;
      if (!binderPayloadCache.has(key)) cacheBinderLocally(data);
      return true;
    } catch (error) {
      console.error("Digital binder data could not be loaded:", error);
      data = null;
      notify("保存済みバインダーを読み込めませんでした。新しいリストを開きます。", "error");
      return false;
    }
  }

  function persist() {
    if (!data || !storeKey) return false;
    let localSaved = true;
    try {
      data.id = activeBinderId || data.id || newId();
      data.updatedAt = Math.max(Date.now(), Number(data.updatedAt) + 1 || 0);
    } catch (error) {
      console.error("Digital binder update failed:", error);
      return false;
    }
    const idbKey = binderIdbKey(uid(), data.id);
    binderPayloadCache.set(idbKey, normalizeData(data, data.id));
    if (typeof window.idbSet === "function") {
      window.idbSet(idbKey, data).then((saved) => {
        if (!saved) {
          console.warn("Digital binder IndexedDB cache could not be saved.");
          if (!isLoggedIn()) {
            setStatus("端末の保存領域を利用できません。バインダーを再読み込み前に書き出してください。");
            notify("端末の保存領域を利用できず、バインダーを保持できません。", "error");
          }
        }
      }).catch((error) => console.warn("Digital binder IndexedDB cache failed:", error));
    }
    try {
      localStorage.setItem(storeKey, JSON.stringify({
        id: data.id,
        title: data.title,
        group: data.group,
        theme: data.theme,
        mode: data.mode,
        locked: Boolean(data.locked),
        exportedAt: Number(data.exportedAt) || 0,
        updatedAt: data.updatedAt,
        payloadInIndexedDB: true
      }));
    } catch (error) {
      localSaved = false;
      console.warn("Digital binder local cache is unavailable:", error?.name || error);
    }
    upsertLibraryEntry(data);
    if (isLoggedIn() && window.db && window.doc && window.setDoc) {
      const ownerUid = String(window.currentUser.uid);
      const cloudData = JSON.parse(JSON.stringify(data));
      writeBinderFirestore(ownerUid, cloudData)
        .then((synced) => {
          if (data?.id !== synced.id || Number(data.updatedAt) !== Number(cloudData.updatedAt)) return;
          data = normalizeData(synced, synced.id);
          cacheBinderLocally(data, ownerUid);
          upsertLibraryEntry(data);
          render();
        })
        .catch((error) => {
          console.error("Digital binder Firestore write failed:", error);
          setStatus("クラウド同期に失敗しました。端末内のデータは保持されています。");
          notify("バインダーをFirestoreに同期できませんでした。", "error");
        });
    } else if (!localSaved) {
      setStatus("端末の空き容量不足で保存できませんでした。");
      notify("端末の空き容量不足でバインダーを保存できませんでした。", "error");
      return false;
    }
    setStatus(localSaved ? "自動保存しました" : "クラウドに同期しています");
    return true;
  }

  async function localBinderCopies(userIds) {
    const copies = new Map();
    const prefixes = userIds.map((userId) => STORE_PREFIX + encodeURIComponent(userId) + ":");
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        const prefix = prefixes.find((candidate) => key?.startsWith(candidate));
        if (!prefix) continue;
        try {
          const binderId = decodeURIComponent(key.slice(prefix.length));
          const stored = JSON.parse(localStorage.getItem(key) || "null");
          if (!stored || stored.payloadInIndexedDB === true ||
              stored.__localImagesOmittedFromStorage === true) continue;
          const binder = normalizeData(stored, binderId);
          binder.id = binderId;
          const userId = decodeURIComponent(prefix.slice(STORE_PREFIX.length, -1));
          const idbKey = binderIdbKey(userId, binderId);
          binderPayloadCache.set(idbKey, binder);
          if (typeof window.idbSet === "function") {
            const saved = await window.idbSet(idbKey, binder);
            if (!saved) console.warn("Legacy digital binder was not moved to IndexedDB:", binderId);
          }
          const current = copies.get(binder.id);
          if (!current || binder.updatedAt > current.updatedAt) copies.set(binder.id, binder);
          try {
            localStorage.setItem(key, JSON.stringify({
              id: binderId, title: binder.title, group: binder.group, theme: binder.theme,
              mode: binder.mode, locked: Boolean(binder.locked), exportedAt: Number(binder.exportedAt) || 0,
              updatedAt: binder.updatedAt, payloadInIndexedDB: true
            }));
          } catch (error) {
            console.warn("Digital binder local summary could not be saved:", error?.name || error);
          }
        } catch (error) {
          console.warn("Digital binder cache entry could not be read:", key, error);
        }
      }
      for (const userId of userIds) {
        const key = STORE_PREFIX + encodeURIComponent(userId);
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (parsed?.payloadInIndexedDB === true ||
              parsed?.__localImagesOmittedFromStorage === true) return;
          const binder = normalizeData(parsed);
          const current = copies.get(binder.id);
          if (!current || binder.updatedAt > current.updatedAt) copies.set(binder.id, binder);
        } catch (error) {
          console.warn("Legacy digital binder cache could not be read:", key, error);
        }
      }
      for (const userId of userIds) {
        const rawIndex = localStorage.getItem(INDEX_PREFIX + encodeURIComponent(userId));
        if (!rawIndex) continue;
        const index = JSON.parse(rawIndex);
        for (const item of Array.isArray(index?.binders) ? index.binders : []) {
          if (!item?.id) continue;
          const idbKey = binderIdbKey(userId, item.id);
          let binder = binderPayloadCache.get(idbKey) || null;
          if (!binder && typeof window.idbGet === "function") {
            binder = await window.idbGet(idbKey);
            if (binder && typeof binder === "object") binderPayloadCache.set(idbKey, binder);
          }
          if (!binder) continue;
          binder = normalizeData(binder, item.id);
          binder.id = item.id;
          const current = copies.get(binder.id);
          if (!current || binder.updatedAt > current.updatedAt) copies.set(binder.id, binder);
        }
      }
    } catch (error) {
      console.error("Digital binder cache scan failed:", error);
    }
    return copies;
  }

  function cacheBinderLocally(binder, ownerUid = uid()) {
    const normalized = normalizeData(binder, binder.id);
    normalized.id = String(binder.id);
    const idbKey = binderIdbKey(ownerUid, normalized.id);
    binderPayloadCache.set(idbKey, normalized);
    if (typeof window.idbSet === "function") {
      window.idbSet(idbKey, normalized).then((saved) => {
        if (!saved) console.warn("Digital binder IndexedDB cache could not be saved:", normalized.id);
      }).catch((error) => console.warn("Digital binder IndexedDB cache failed:", error));
    }
    try {
      const localKey = STORE_PREFIX + encodeURIComponent(ownerUid) + ":" + encodeURIComponent(normalized.id);
      localStorage.setItem(localKey, JSON.stringify({
        id: normalized.id,
        title: normalized.title,
        group: normalized.group,
        theme: normalized.theme,
        mode: normalized.mode,
        locked: Boolean(normalized.locked),
        exportedAt: Number(normalized.exportedAt) || 0,
        updatedAt: normalized.updatedAt,
        payloadInIndexedDB: true
      }));
    } catch (error) {
      console.error("Digital binder local cache write failed:", error);
    }
    return normalized;
  }

  async function storeBinderPhoto(ownerUid, binderId, kind, item, field, index) {
    const source = String(item?.[field] || "");
    if (!/^data:image\//i.test(source)) return source;
    const image = new Image();
    const loaded = new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("バインダー画像を読み込めませんでした。"));
    });
    image.src = source;
    await loaded;
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("バインダー画像を変換できませんでした。");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error("バインダー画像を変換できませんでした。");
    const storageApi = window.__listingStorage;
    if (!storageApi?.storage || !storageApi.storageRef || !storageApi.uploadBytes || !storageApi.getDownloadURL) {
      throw new Error("画像ストレージが利用できません。");
    }
    const safeId = encodeURIComponent(String(item?.id || index));
    const path = `users/${ownerUid}/binders/${binderId}/${kind}-${safeId}-${field === "image" ? "front" : "back"}.jpg`;
    const ref = storageApi.storageRef(storageApi.storage, path);
    await storageApi.uploadBytes(ref, blob, { contentType: "image/jpeg" });
    return storageApi.getDownloadURL(ref);
  }

  async function migrateBinderPhotosToStorage(ownerUid, binder) {
    for (const kind of ["give", "want"]) {
      const items = Array.isArray(binder.lists?.[kind]) ? binder.lists[kind] : [];
      await Promise.all(items.map(async (item, index) => {
        if (!item || typeof item !== "object") return;
        if (/^data:image\//i.test(String(item.image || ""))) {
          item.image = await storeBinderPhoto(ownerUid, binder.id, kind, item, "image", index);
        }
        if (/^data:image\//i.test(String(item.backImageUrl || ""))) {
          item.backImageUrl = await storeBinderPhoto(ownerUid, binder.id, kind, item, "backImageUrl", index);
        }
      }));
    }
  }

  async function writeBinderFirestoreNow(ownerUid, binder) {
    const binderRef = window.doc(window.db, "users", ownerUid, "binders", binder.id);
    const previousBinder = window.getDoc ? await window.getDoc(binderRef) : null;
    const previousChunkCount = Number(previousBinder?.data()?.payloadChunkCount) || 0;
    const remoteBinder = normalizeData(binder, binder.id);
    await migrateBinderPhotosToStorage(ownerUid, remoteBinder);
    const encoded = new TextEncoder().encode(JSON.stringify(remoteBinder));
    const chunkSize = 450000;
    const chunks = [];
    for (let offset = 0; offset < encoded.length; offset += chunkSize) {
      const slice = encoded.subarray(offset, Math.min(offset + chunkSize, encoded.length));
      let binary = "";
      for (let i = 0; i < slice.length; i++) binary += String.fromCharCode(slice[i]);
      chunks.push(btoa(binary));
    }
    const partsRef = window.collection(binderRef, "parts");
    await Promise.all(chunks.map((payload, index) => window.setDoc(
      window.doc(partsRef, String(index).padStart(4, "0")),
      { index, payload }
    )));
    await window.setDoc(binderRef, {
      id: binder.id,
      updatedAt: Number(binder.updatedAt) || Date.now(),
      payloadChunkCount: chunks.length,
      payloadVersion: 1
    });
    if (previousChunkCount > chunks.length) {
      await Promise.all(Array.from(
        { length: previousChunkCount - chunks.length },
        (_, offset) => window.deleteDoc(window.doc(
          partsRef,
          String(chunks.length + offset).padStart(4, "0")
        ))
      ));
    }
    return remoteBinder;
  }

  function writeBinderFirestore(ownerUid, binder) {
    const key = `${ownerUid}:${binder.id}`;
    const previous = binderWriteQueues.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => writeBinderFirestoreNow(ownerUid, binder));
    binderWriteQueues.set(key, next);
    next.finally(() => {
      if (binderWriteQueues.get(key) === next) binderWriteQueues.delete(key);
    }).catch(() => {});
    return next;
  }

  async function readBinderFirestore(docSnap, ownerUid) {
    const metadata = docSnap.data() || {};
    if (!Number(metadata.payloadChunkCount)) return normalizeData(metadata, docSnap.id);
    const parts = await window.getDocs(window.collection(
      window.doc(window.db, "users", ownerUid, "binders", docSnap.id),
      "parts"
    ));
    const sorted = parts.docs.slice().sort((a, b) => Number(a.data()?.index) - Number(b.data()?.index));
    if (sorted.length < Number(metadata.payloadChunkCount)) {
      throw new Error(`Digital binder payload is incomplete: ${docSnap.id}`);
    }
    const binary = sorted.slice(0, Number(metadata.payloadChunkCount))
      .map((part) => atob(String(part.data()?.payload || ""))).join("");
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return normalizeData(parsed, docSnap.id);
  }

  function hasInlineBinderPhotos(binder) {
    return ["give", "want"].some((kind) =>
      (Array.isArray(binder?.lists?.[kind]) ? binder.lists[kind] : []).some((item) =>
        /^data:image\//i.test(String(item?.image || "")) ||
        /^data:image\//i.test(String(item?.backImageUrl || ""))
      )
    );
  }

  async function deleteBinderFirestoreNow(ownerUid, binderId) {
    const binderRef = window.doc(window.db, "users", ownerUid, "binders", binderId);
    const metadata = window.getDoc ? await window.getDoc(binderRef) : null;
    const chunkCount = Number(metadata?.data()?.payloadChunkCount) || 0;
    const partsRef = window.collection(binderRef, "parts");
    const partRefs = chunkCount
      ? Array.from({ length: chunkCount }, (_, index) =>
        window.doc(partsRef, String(index).padStart(4, "0")))
      : (await window.getDocs(partsRef)).docs.map((part) => part.ref);
    await Promise.all(partRefs.map((partRef) => window.deleteDoc(partRef)));
    await window.setDoc(binderRef, {
      id: binderId,
      deleted: true,
      updatedAt: Date.now(),
      payloadChunkCount: 0,
      payloadVersion: 1
    });
  }

  function deleteBinderFirestore(ownerUid, binderId) {
    const key = `${ownerUid}:${binderId}`;
    const previous = binderWriteQueues.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => deleteBinderFirestoreNow(ownerUid, binderId));
    binderWriteQueues.set(key, next);
    next.finally(() => {
      if (binderWriteQueues.get(key) === next) binderWriteQueues.delete(key);
    }).catch(() => {});
    return next;
  }

  async function clearGuestBinderCache() {
    const prefix = STORE_PREFIX + encodeURIComponent("guest");
    const guestIndex = INDEX_PREFIX + encodeURIComponent("guest");
    try {
      const index = JSON.parse(localStorage.getItem(guestIndex) || "null");
      await Promise.all((Array.isArray(index?.binders) ? index.binders : []).map((item) =>
        window.idbDelete?.(binderIdbKey("guest", item.id))
      ));
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key === prefix || key.startsWith(prefix + ":") || key === guestIndex) {
          localStorage.removeItem(key);
        }
      }
    } catch (error) {
      console.error("Guest binder cache cleanup failed:", error);
    }
  }

  function synchronizeDigitalBinders(user) {
    const ownerUid = String(user?.uid || "");
    if (!ownerUid || !window.db || !window.doc || !window.collection || !window.getDocs) return Promise.resolve();
    if (binderSyncUid === ownerUid && binderUnsubscribe) return Promise.resolve();
    if (binderSyncingUid === ownerUid && binderSyncPromise) return binderSyncPromise;
    const promise = synchronizeDigitalBindersNow(user);
    binderSyncPromise = promise;
    promise.finally(() => {
      if (binderSyncPromise === promise) binderSyncPromise = null;
    }).catch(() => {});
    return promise;
  }

  async function synchronizeDigitalBindersNow(user) {
    const ownerUid = String(user?.uid || "");
    const generation = ++binderSyncGeneration;
    binderUnsubscribe?.();
    binderUnsubscribe = null;
    binderSyncUid = ownerUid;
    binderSyncingUid = ownerUid;
    loadLibrary({ force: true });

    try {
      const collectionRef = window.collection(window.db, "users", ownerUid, "binders");
      const snapshot = await window.getDocs(collectionRef);
      if (generation !== binderSyncGeneration) return;
      const localCopies = await localBinderCopies([ownerUid, "guest"]);
      const remote = new Map();
      const tombstones = new Map();
      const localWrites = new Map();
      await Promise.all(snapshot.docs.map(async (docSnap) => {
        const metadata = docSnap.data() || {};
        if (metadata.deleted === true) {
          tombstones.set(docSnap.id, Number(metadata.updatedAt) || 0);
          return;
        }
        const local = localCopies.get(docSnap.id);
        const remoteUpdatedAt = Number(metadata.updatedAt) || 0;
        if (local && Number(local.updatedAt) >= remoteUpdatedAt) {
          remote.set(docSnap.id, local);
          if (Number(local.updatedAt) > remoteUpdatedAt || hasInlineBinderPhotos(local)) {
            localWrites.set(local.id, local);
          }
          return;
        }
        const value = await readBinderFirestore(docSnap, ownerUid);
        value.id = docSnap.id;
        remote.set(docSnap.id, value);
        if (hasInlineBinderPhotos(value)) localWrites.set(value.id, value);
      }));
      if (generation !== binderSyncGeneration) return;
      const merged = new Map(remote);
      localCopies.forEach((local, binderId) => {
        const deletedAt = tombstones.get(binderId) || 0;
        if (deletedAt && deletedAt >= Number(local.updatedAt)) {
          removeLibraryEntry(binderId);
          return;
        }
        const cloud = remote.get(binderId);
        if (!cloud || Number(local.updatedAt) > Number(cloud.updatedAt)) {
          merged.set(binderId, local);
          localWrites.set(binderId, local);
        }
      });

      library = [];
      merged.forEach((binder) => {
        const cached = cacheBinderLocally(binder);
        library.push(summarizeBinder(cached));
      });
      library.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      saveLibraryIndex();
      if (data && activeBinderId && merged.has(activeBinderId)) {
        const latest = merged.get(activeBinderId);
        if (Number(latest.updatedAt) > Number(data.updatedAt)) data = normalizeData(latest, activeBinderId);
      }

      Promise.all([...localWrites.values()].map((binder) => {
        const latestLocal = readBinderRaw(binder.id);
        const payload = latestLocal && Number(latestLocal.updatedAt) > Number(binder.updatedAt)
          ? latestLocal
          : binder;
        return writeBinderFirestore(ownerUid, payload).then((synced) => {
          merged.set(binder.id, synced);
          const cached = cacheBinderLocally(synced, ownerUid);
          upsertLibraryEntry(cached);
          if (activeBinderId === binder.id) data = normalizeData(cached, binder.id);
        });
      })).then(() => {
        if (generation === binderSyncGeneration) clearGuestBinderCache();
      }).catch((error) => {
        console.error("Digital binder Firestore migration write failed:", error);
        notify("一部のバインダーをFirestoreに保存できませんでした。端末内のデータは保持されています。", "error");
      });

      if (window.onSnapshot) {
        binderUnsubscribe = window.onSnapshot(collectionRef, async (nextSnapshot) => {
          try {
            if (generation !== binderSyncGeneration) return;
            let changed = false;
            const changedDocs = nextSnapshot.docChanges()
              .filter((change) => change.type !== "removed")
              .map((change) => change.doc);
            await Promise.all(changedDocs.map(async (docSnap) => {
              const metadata = docSnap.data() || {};
              if (metadata.deleted === true) {
                const local = readBinderRaw(docSnap.id);
                if (!local || (Number(metadata.updatedAt) || 0) >= Number(local.updatedAt)) {
                  if (activeBinderId === docSnap.id) {
                    activeBinderId = "";
                    data = null;
                    storeKey = "";
                  }
                  removeLibraryEntry(docSnap.id);
                  changed = true;
                } else {
                  writeBinderFirestore(ownerUid, local)
                    .catch((error) => console.error("Digital binder undelete reconciliation failed:", error));
                }
                return;
              }
              const known = merged.get(docSnap.id) || readBinderRaw(docSnap.id);
              if (known && Number(known.updatedAt) >= (Number(metadata.updatedAt) || 0)) return;
              const local = readBinderRaw(docSnap.id);
              const cloudUpdatedAt = Number(metadata.updatedAt) || 0;
              if (local && Number(local.updatedAt) >= cloudUpdatedAt) {
                if (Number(local.updatedAt) > cloudUpdatedAt) {
                  const inMemory = binderPayloadCache.get(binderIdbKey(ownerUid, docSnap.id));
                  if (inMemory) {
                    writeBinderFirestore(ownerUid, inMemory)
                      .catch((error) => console.error("Digital binder Firestore reconciliation failed:", error));
                  }
                }
                return;
              }
              const cloud = await readBinderFirestore(docSnap, ownerUid);
              cloud.id = docSnap.id;
              if (!local || Number(cloud.updatedAt) > Number(local.updatedAt)) {
                const cached = cacheBinderLocally(cloud);
                upsertLibraryEntry(cached);
                if (activeBinderId === docSnap.id) data = normalizeData(cached, docSnap.id);
                changed = true;
              }
            }));
            if (changed) {
              if (byId("digital-binder-page") && !byId("digital-binder-page").classList.contains("hidden")) {
                if (viewMode === "library") renderLibrary();
                else if (data) render();
              }
            }
          } catch (error) {
            console.error("Digital binder Firestore snapshot could not be applied:", error);
            notify("バインダーのクラウドデータを読み込めませんでした。", "error");
          }
        }, (error) => {
          console.error("Digital binder Firestore subscription failed:", error);
          notify("バインダーのクラウド同期が停止しました。", "error");
        });
      }
      if (byId("digital-binder-page") && !byId("digital-binder-page").classList.contains("hidden")) {
        if (viewMode === "library") renderLibrary();
        else if (data) render();
      }
    } catch (error) {
      console.error("Digital binder Firestore sync failed:", error);
      notify("バインダーをFirestoreと同期できませんでした。端末内のデータは保持されています。", "error");
    } finally {
      if (generation === binderSyncGeneration) binderSyncingUid = "";
    }
  }
  window.syncDigitalBindersForUser = synchronizeDigitalBinders;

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

  function binderHeroGroupLabel(binderData = data) {
    const group = String(binderData?.group || "").trim();
    if (group && group !== "すべて" && group.toUpperCase() !== "ALL") return group;
    const title = String(binderData?.title || "").trim();
    if (title) return title;
    return "MY COLLECTION";
  }

  function cleanBinderDisplayTitle(title) {
    const cleaned = String(title || "").replace(/(?:\s*\/\s*)+$/, "").trim();
    return /^(?:(?:single[_ -]?)?guide[_ -]?card|default)(?:\.[a-z0-9]{2,5})?$/i.test(cleaned) ? "" : cleaned;
  }

  function binderModeBadgeLabel(binderData = data) {
    const mode = binderData?.mode;
    if (mode === "want") return "求";
    if (mode === "combined") return "まとめ";
    return "譲";
  }

  function renderOwner() {
    const owner = byId("digital-binder-owner");
    if (!owner) return;
    const lockedNote = isQuotaLocked()
      ? "出品数減少によりロック中（閲覧のみ）"
      : (isExportLocked()
        ? "出力済みのため固定されています（編集不可）"
        : "編集内容は自動で保存されます");
    const title = String(data?.title || "").trim() || "無題のバインダー";
    const modeLabel = binderModeBadgeLabel();
    const handle = `@${username()}`;
    const jacketAlbum = binderJacketAlbum();
    const jacketUrl = binderShouldShowJacket() ? binderJacketUrl() : "";
    owner.classList.toggle("has-jacket", !!jacketUrl);
    owner.innerHTML = `
      <div class="digital-binder-owner-body">
        <div class="digital-binder-owner-left">
          <p class="digital-binder-owner-brand">MyBias</p>
          <div class="digital-binder-owner-meta">
            <span class="digital-binder-owner-title">${escapeHtml(title)}</span>
            <span class="digital-binder-owner-mode">${escapeHtml(modeLabel)}</span>
          </div>
          <p class="digital-binder-owner-user">${escapeHtml(handle)}</p>
          <small class="digital-binder-owner-note">${escapeHtml(lockedNote)}</small>
        </div>
        <div class="digital-binder-owner-right ${jacketUrl ? "" : "is-empty"}" aria-hidden="${jacketUrl ? "false" : "true"}">
            ${jacketUrl ? `<img class="digital-binder-owner-jacket" id="digital-binder-owner-jacket-img" alt="${escapeHtml(jacketAlbum?.localAlbumName || jacketAlbum?.collectionName || "アルバムジャケット")}" width="112" height="112" decoding="async" referrerpolicy="no-referrer">` : ""}
        </div>
        <div class="digital-binder-owner-qr">
          <img id="digital-binder-owner-qr-img" alt="MyBias QR" width="82" height="82" decoding="async">
        </div>
      </div>
      `;
    fillOwnerQrImage();
    if (jacketUrl) fillOwnerJacketImage(jacketUrl);
  }

  function fillOwnerJacketImage(sourceUrl) {
    const img = byId("digital-binder-owner-jacket-img");
    const wrap = img?.closest(".digital-binder-owner-right") || byId("digital-binder-owner")?.querySelector(".digital-binder-owner-right");
    if (!img || !wrap) return;
    const candidates = jacketProxyCandidates(sourceUrl);
    let index = 0;
    const fail = () => {
      wrap.classList.add("is-empty");
      ownerHasJacketFallback(false);
      console.warn("Owner jacket could not be loaded:", sourceUrl);
    };
    const tryNext = () => {
      if (index >= candidates.length) {
        fail();
        return;
      }
      const next = candidates[index++];
      img.onload = () => {
        wrap.classList.remove("is-empty");
        ownerHasJacketFallback(true);
      };
      img.onerror = () => tryNext();
      img.src = next;
    };
    wrap.classList.remove("is-empty");
    ownerHasJacketFallback(true);
    tryNext();
  }

  function ownerHasJacketFallback(visible) {
    const owner = byId("digital-binder-owner");
    if (!owner) return;
    owner.classList.toggle("has-jacket", visible && binderShouldShowJacket());
  }

  function syncJacketToggleUi(prefix = "") {
    const wrap = byId(prefix ? `${prefix}-jacket-toggle-wrap` : "digital-binder-jacket-toggle-wrap");
    const input = byId(prefix ? `${prefix}-show-jacket` : "digital-binder-show-jacket");
    const hasAlbum = !!binderJacketUrl();
    if (wrap) wrap.classList.toggle("hidden", !hasAlbum);
    if (input) {
      input.checked = data?.showAlbumJacket !== false;
      input.disabled = isBinderLocked();
    }
  }

  function handleBinderAlbumSelect(sel, options = {}) {
    if (!data) return;
    if (isBinderLocked() && !options.allowLockedRestore) return;
    const nextAlbum = sel?.album ? serializeItunesAlbum(sel.album) : null;
    const prevUrl = binderJacketUrl();
    data.itunesAlbum = nextAlbum;
    if (!nextAlbum) {
      // keep showAlbumJacket preference for next selection
    } else if (data.showAlbumJacket == null) {
      data.showAlbumJacket = true;
    }
    if (!options.skipPersist && !isBinderLocked()) persist();
    syncJacketToggleUi();
    syncJacketToggleUi("digital-binder-wizard");
    if (prevUrl !== binderJacketUrl() || options.forceOwner) renderOwner();
  }

  async function mountBinderAlbumRail(hostId, context, options = {}) {
    const host = byId(hostId);
    if (!host || !data || typeof window.mountAlbumJacketRail !== "function") return;
    const group = data.group || window.getInitialKpopGroup?.() || "ILLIT";
    const mountKey = `${activeBinderId || data.id || ""}:${context}:${group}`;
    const isWizard = context === "digital-binder-wizard";
    if (!options.force && (isWizard ? binderWizardAlbumRailMountedFor : binderAlbumRailMountedFor) === mountKey) {
      syncJacketToggleUi(options.togglePrefix || "");
      return;
    }
    if (isWizard) binderWizardAlbumRailMountedFor = mountKey;
    else binderAlbumRailMountedFor = mountKey;

    let restored = false;
    const restore = async (albums) => {
      if (restored) {
        syncJacketToggleUi(options.togglePrefix || "");
        if (options.forceOwner !== false) renderOwner();
        return;
      }
      restored = true;
      if (data?.itunesAlbum) {
        const key = window.MyBiasItunesAlbums?.albumKey?.(data.itunesAlbum);
        const match = Array.isArray(albums)
          ? albums.find((album) => window.MyBiasItunesAlbums?.albumKey?.(album) === key)
          : null;
        if (key && match) {
          window.MyBiasItunesAlbums?.setSelection?.(context, key, match);
          await window.mountAlbumJacketRail?.(host, {
            context,
            group,
            includeAll: true,
            onSelect: (sel) => handleBinderAlbumSelect(sel)
          });
        } else if (key && data.itunesAlbum.artworkUrl) {
          window.MyBiasItunesAlbums?.setSelection?.(context, key, data.itunesAlbum);
        }
      } else {
        window.MyBiasItunesAlbums?.setSelection?.(context, "ALL", null);
      }
      syncJacketToggleUi(options.togglePrefix || "");
      if (options.forceOwner !== false) renderOwner();
    };
    try {
      const albums = await window.mountAlbumJacketRail(host, {
        context,
        group,
        includeAll: true,
        onSelect: (sel) => handleBinderAlbumSelect(sel),
        onLoaded: (loaded) => { restore(loaded); }
      });
      if (Array.isArray(albums)) await restore(albums);
    } catch (error) {
      console.warn("Digital binder setup albums:", error);
      syncJacketToggleUi(options.togglePrefix || "");
    }
  }

  function ensureEditable(actionLabel) {
    if (!isBinderLocked()) return true;
    notify(`このバインダーは出力済みのため固定されています。${actionLabel || "編集"}はできません。`, "info");
    return false;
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
    const isWant = kind === "want";
    const heading = isWant ? "欲しいカード" : "譲れるカード";
    const modePill = `<span class="digital-binder-mode-pill ${isWant ? "is-want" : ""}">${isWant ? "求" : "譲"}</span>`;
    const locked = isBinderLocked();
    const pockets = Array.from({ length: PAGE_SIZE }, (_, slot) => {
      const index = start + slot;
      const item = items[slot];
      if (!item) {
        if (locked) {
          return `<div class="digital-binder-pocket digital-binder-pocket-empty" aria-hidden="true"><span>空き</span></div>`;
        }
        return `<button type="button" class="digital-binder-pocket digital-binder-pocket-add" data-action="add-pocket" data-kind="${kind}" data-index="${index}" aria-label="空きポケットに追加"><span class="digital-binder-pocket-add-plus" aria-hidden="true">＋</span><span>タップして追加</span></button>`;
      }
      const status = STATUS_LABELS[item.status] || STATUS_LABELS[kind];
      const statusClass = item.status === "hot"
        ? "is-hot"
        : item.status === "done"
          ? "is-done"
          : (item.status === "want" || (isWant && item.status !== "give"))
            ? "is-want"
            : "";
      const image = item.image
        ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy" decoding="async" width="120" height="168">`
        : `<span class="digital-binder-pocket-placeholder">🃏</span>`;
      const backBadge = item.backImageUrl ? `<span class="digital-binder-back-badge" data-action="flip-pocket" data-kind="${kind}" data-id="${escapeHtml(item.id)}" role="button" tabindex="0" aria-label="裏面写真を3D表示">↻ 3D</span>` : "";
      const albumName = cleanBinderDisplayTitle(item.albumName || "");
      const cardTitle = cleanBinderDisplayTitle(item.title) || "トレカ";
      const copy = `<span class="digital-binder-pocket-copy">${albumName ? `<span class="digital-binder-pocket-album">${escapeHtml(albumName)}</span>` : ""}<span class="digital-binder-pocket-title">${escapeHtml(cardTitle)}</span></span>`;
      const badge = `<button type="button" class="digital-binder-3d-badge" data-action="view-3d" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(item.id)}" aria-label="3Dで見る">3D</button>`;
      if (locked) {
        return `<div class="digital-binder-pocket-slot"><div class="digital-binder-pocket is-locked-pocket" aria-label="${escapeHtml(cardTitle)}">
          ${image}
          ${backBadge}
          <span class="digital-binder-pocket-status ${statusClass}">${status}</span>
          <span class="digital-binder-pocket-qty">×${Math.max(1, Number(item.qty) || 1)}</span>
          ${copy}
        </div>${badge}</div>`;
      }
      return `<div class="digital-binder-pocket-slot"><button type="button" class="digital-binder-pocket" data-action="edit-pocket" data-kind="${kind}" data-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(cardTitle)}を編集">
        ${image}
        ${backBadge}
        <span class="digital-binder-pocket-status ${statusClass}">${status}</span>
        <span class="digital-binder-pocket-qty">×${Math.max(1, Number(item.qty) || 1)}</span>
        ${copy}
      </button>${badge}</div>`;
    }).join("");

    return `<section class="digital-binder-grid-section">
      <div class="digital-binder-grid-heading">
        <h2>${modePill}${heading}</h2>
        <span>${total}枚 · ${data.pages[kind] + 1}/${getPageCount(kind)}ページ</span>
      </div>
      <div class="digital-binder-group-title" aria-label="${escapeHtml(binderHeroGroupLabel())}">
        <strong>${escapeHtml(binderHeroGroupLabel())}</strong>
      </div>
      <div class="digital-binder-grid">${pockets}</div>
      ${locked ? "" : `<div class="digital-binder-grid-actions">
        <button type="button" data-action="guide-cam" data-kind="${kind}">${SCAN_ICON}<span>写真を追加</span></button>
        <button type="button" data-action="choose-listing" data-kind="${kind}">${kind === "give" ? "出品・所持から選ぶ" : "所持から選ぶ"}</button>
        <button type="button" data-action="add-page" data-kind="${kind}">＋ ページ</button>
      </div>`}
      <div class="digital-binder-pager">
        <button type="button" data-action="previous-page" data-kind="${kind}" ${data.pages[kind] === 0 ? "disabled" : ""}>‹ 前へ</button>
        <span>${data.pages[kind] + 1} / ${getPageCount(kind)}</span>
        <button type="button" data-action="next-page" data-kind="${kind}" ${data.pages[kind] >= getPageCount(kind) - 1 ? "disabled" : ""}>次へ ›</button>
      </div>
    </section>`;
  }

  function renderUnlockPanel() {
    const panel = byId("digital-binder-unlock-panel");
    if (!panel) return;
    const state = getUnlockState();
    let badge = "";
    let progressPct = 100;
    let meta = "";
    if (state.guest) {
      badge = "ゲストは1バインダー・2ページまで。続きは会員登録・ログイン後に使えます。";
      meta = "ゲスト利用中";
      progressPct = 50;
    } else if (!state.listingsReady) {
      badge = "有効出品数を確認しています…（読み込み完了まで上限判定は保留）";
      meta = "出品データ読込中";
      progressPct = 12;
    } else {
      meta = `公開中 ${state.activeListings || 0} · 取引中 ${state.tradingListings || 0} · 完了 ${state.completedListings || 0}`;
      badge = state.overLimit
        ? `上限超過のため一部バインダーがロック中です。出品を戻すか運営へ解除申請してください。`
        : (state.nextUnlockBadge || "現在の段階まで解放済みです。");
      const nextGoal = Math.min(
        state.nextBinderTarget || Number.POSITIVE_INFINITY,
        state.nextPageTarget || Number.POSITIVE_INFINITY
      );
      if (Number.isFinite(nextGoal) && nextGoal > 0) {
        progressPct = Math.max(4, Math.min(100, Math.round((state.listings / nextGoal) * 100)));
      }
    }
    const usedLabel = state.listingsReady || state.guest
      ? `${state.used} / ${state.maxBinders}個`
      : `${state.used} / —`;
    const pagesLabel = state.listingsReady || state.guest ? `${state.maxPages}ページ/冊` : "—";
    const listingsLabel = state.listingsReady || state.guest ? `${state.listings}個` : "確認中";
    panel.innerHTML = `
      <div class="digital-binder-unlock-top">
        <strong>有効出品数 ${listingsLabel}</strong>
        <span>枠 ${usedLabel}</span>
      </div>
      <p class="digital-binder-unlock-meta">${meta} · 最大${pagesLabel}</p>
      <div class="digital-binder-unlock-bar" aria-hidden="true"><span style="width:${progressPct}%"></span></div>
      <p class="digital-binder-unlock-badge">${badge}</p>`;
  }

  function renderQuotaLockOverlay() {
    const host = byId("digital-binder-quota-lock");
    if (!host) return;
    const quota = data && isQuotaLocked(data);
    host.classList.toggle("hidden", !quota);
    if (!quota) return;
    const state = getUnlockState();
    const n = state.listingsReady ? state.listings : "—";
    const formOpen = host.dataset.formOpen === "1";
    host.innerHTML = `
      <div class="digital-binder-quota-lock-card" role="alertdialog" aria-labelledby="digital-binder-quota-lock-title">
        <div class="digital-binder-quota-lock-icon" aria-hidden="true">${LOCK_ICON}</div>
        <h2 id="digital-binder-quota-lock-title">出品数が減少し上限を超えたためロックされています（現在 ${n}出品）</h2>
        <p>閲覧のみ可能です。編集・ページ追加・SNS画像出力はロック中です。運営承認済みのバインダーは対象外です。</p>
        <div class="digital-binder-quota-lock-actions">
          <button type="button" class="digital-binder-primary" data-quota-action="list-now">今すぐ出品して即座にロック解除</button>
          <button type="button" class="digital-binder-secondary" data-quota-action="toggle-request">${formOpen ? "申請フォームを閉じる" : "運営にロック解除を申請する"}</button>
        </div>
        <div class="digital-binder-quota-request ${formOpen ? "" : "hidden"}">
          <label class="digital-binder-label" for="digital-binder-quota-reason">申請理由（やむを得ない事情など）</label>
          <textarea id="digital-binder-quota-reason" class="digital-binder-text-input" rows="4" maxlength="1200" placeholder="例：誤って出品を消してしまった / 取引完了後に整理した など"></textarea>
          <button type="button" class="digital-binder-primary" data-quota-action="submit-request">申請を送信する</button>
        </div>
      </div>`;
  }

  window.goListFromBinderQuotaLock = function () {
    window.closeDigitalBinderPage?.();
    if (typeof window.openPostTypeSheet === "function") window.openPostTypeSheet();
    else if (typeof window.switchTab === "function") window.switchTab("post");
  };

  window.submitBinderUnlockRequest = async function () {
    if (!data || !isLoggedIn()) {
      notify("ログインが必要です", "error");
      return;
    }
    const reason = String(byId("digital-binder-quota-reason")?.value || "").trim();
    if (reason.length < 10) {
      notify("申請理由を10文字以上入力してください", "info");
      return;
    }
    const state = getUnlockState();
    const payload = {
      userId: window.currentUser.uid,
      userName: String(window.getMyDisplayName?.() || window.currentUser.displayName || "user").slice(0, 80),
      subject: "binder_unlock",
      type: "binder_unlock_request",
      body: reason.slice(0, 1200),
      originalQuestion: `バインダーロック解除申請 / binderId=${data.id}`,
      category: "general_inquiry",
      priority: "medium",
      status: "open",
      source: "binder_quota_lock",
      binderId: String(data.id || ""),
      binderTitle: String(data.title || "").slice(0, 80),
      listingsCount: Number(state.listings) || 0,
      maxBinders: Number(state.maxBinders) || 0,
      maxPages: Number(state.maxPages) || 0,
      lang: String(window.currentLang || document.documentElement.lang || "ja").slice(0, 8),
      createdAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
      updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
      deviceId: typeof window.getOrCreateDeviceId === "function" ? window.getOrCreateDeviceId() : ""
    };
    try {
      if (!window.addDoc || !window.collection || !window.db) throw new Error("firestore unavailable");
      await window.addDoc(window.collection(window.db, "support_tickets"), payload);
      notify("解除申請を送信しました。運営の確認後にロックが外れます。", "success");
      const host = byId("digital-binder-quota-lock");
      if (host) host.dataset.formOpen = "0";
      renderQuotaLockOverlay();
    } catch (error) {
      console.error("binder unlock request failed:", error);
      notify("申請の送信に失敗しました", "error");
    }
  };

  function coverStyle(themeKey) {
    const theme = THEMES[themeKey] || THEMES.pink;
    return `--cover-a:${theme.coverA};--cover-b:${theme.coverB}`;
  }

  function renderLibrary() {
    loadLibrary();
    renderUnlockPanel();
    const list = byId("digital-binder-library-list");
    if (!list) return;
    const nextKey = librarySignature();
    if (libraryRenderKey === nextKey && list.childElementCount) return;
    libraryRenderKey = nextKey;
    if (!library.length) {
      list.innerHTML = `
        <div class="digital-binder-library-empty">
          <span class="digital-binder-empty-mark" aria-hidden="true">${BINDER_COVER_ICON}</span>
          <strong>まだバインダーがありません</strong>
          <p>下のボタンから最初の1冊を作成して、<br>譲・求リストをかわいくまとめましょう。</p>
        </div>`;
      return;
    }
    list.innerHTML = library.map((item) => {
      const count = Number(item.cardCount) || 0;
      const quota = isQuotaLocked(item);
      const exportLocked = isExportLocked(item);
      const metaParts = [
        `${count}枚`,
        (THEMES[item.theme] || THEMES.pink).label,
        exportLocked ? "固定済み" : "",
        quota ? "上限ロック" : "",
        (item.adminUnlocked || isAdminUnlocked(item)) ? "運営解除済" : ""
      ].filter(Boolean);
      return `
      <article class="digital-binder-library-card ${exportLocked || quota ? "is-locked" : ""} ${quota ? "is-quota-locked" : ""}">
        <button type="button" class="digital-binder-library-open" data-action="open-binder" data-id="${escapeHtml(item.id)}">
          <span class="digital-binder-cover" style="${coverStyle(item.theme)}" aria-hidden="true">${quota ? LOCK_ICON : BINDER_COVER_ICON}</span>
          <span>
            <strong>${escapeHtml(item.title || "無題のバインダー")}</strong>
            <small>${escapeHtml(item.group || "ILLIT")}</small>
            <span class="digital-binder-library-meta">${escapeHtml(metaParts.join(" ・ "))}</span>
          </span>
        </button>
        ${exportLocked
          ? `<span class="digital-binder-library-locked-note" title="出力済みのバインダーは削除できません">削除不可</span>`
          : `<button type="button" class="digital-binder-library-delete" data-action="delete-binder" data-id="${escapeHtml(item.id)}" aria-label="バインダーを削除">削除</button>`}
      </article>`;
    }).join("");
  }

  function showLibraryView() {
    viewMode = "library";
    byId("digital-binder-library")?.classList.remove("hidden");
    byId("digital-binder-editor-view")?.classList.add("hidden");
    const page = byId("digital-binder-page");
    page?.classList.add("is-library-mode");
    page?.classList.remove("is-editor-mode");
    window.scrollTo(0, 0);
    const heading = byId("digital-binder-heading");
    if (heading) heading.textContent = "バインダー";
    syncBinderOverageState({ quiet: true });
    renderLibrary();
  }

  function isWizardActive() {
    return !!data && data.setupComplete === false;
  }

  function setWizardChrome(active) {
    byId("digital-binder-wizard")?.classList.toggle("hidden", !active);
    byId("digital-binder-editor-content")?.classList.toggle("hidden", active);
    byId("digital-binder-footer")?.classList.toggle("hidden", active);
    byId("digital-binder-owner")?.classList.toggle("hidden", active);
  }

  function renderWizardProgress() {
    const host = byId("digital-binder-wizard-progress");
    if (!host) return;
    host.innerHTML = WIZARD_STEPS.map((step, index) => {
      const num = index + 1;
      const state = num < wizardStep ? "is-done" : num === wizardStep ? "is-current" : "";
      return `<li class="digital-binder-wizard-step ${state}" aria-current="${num === wizardStep ? "step" : "false"}">
        <span class="digital-binder-wizard-step-dot">${num < wizardStep ? "✓" : num}</span>
        <span class="digital-binder-wizard-step-label">${escapeHtml(step.short)}</span>
      </li>`;
    }).join("");
  }

  function renderWizardBody() {
    const body = byId("digital-binder-wizard-body");
    const step = WIZARD_STEPS[wizardStep - 1];
    if (!body || !step || !data) return;
    if (step.id === "group") {
      body.innerHTML = `
        <label class="digital-binder-label" for="digital-binder-wizard-group">グループを選択してください</label>
        <select id="digital-binder-wizard-group" class="digital-binder-text-input">${window.getKpopGroupOptionsHtml?.(data.group) || '<option value="ILLIT">ILLIT</option>'}</select>
        <p class="digital-binder-helper">推しグループを選ぶと、あとからの整理がしやすくなります。</p>
        <label class="digital-binder-label" for="digital-binder-wizard-itunes-albums">アルバム（任意）</label>
        <div id="digital-binder-wizard-itunes-albums" class="itunes-album-host" aria-live="polite"></div>
        <div id="digital-binder-wizard-jacket-toggle-wrap" class="digital-binder-jacket-toggle-wrap hidden">
          <label class="digital-binder-jacket-toggle" for="digital-binder-wizard-show-jacket">
            <input type="checkbox" id="digital-binder-wizard-show-jacket" ${data.showAlbumJacket !== false ? "checked" : ""} onchange="window.updateDigitalBinderShowJacket(this.checked)">
            <span>バインダー右上にアルバムジャケットを表示</span>
          </label>
        </div>`;
      const select = byId("digital-binder-wizard-group");
      if (select) select.value = data.group;
      binderWizardAlbumRailMountedFor = "";
      mountBinderAlbumRail("digital-binder-wizard-itunes-albums", "digital-binder-wizard", {
        togglePrefix: "digital-binder-wizard",
        forceOwner: false,
        force: true
      });
      return;
    }
    if (step.id === "title") {
      body.innerHTML = `
        <label class="digital-binder-label" for="digital-binder-wizard-title-input">タイトルを入力してください</label>
        <input id="digital-binder-wizard-title-input" class="digital-binder-text-input" maxlength="60" placeholder="例：ILLIT 交換リスト / 会場手渡しOK" value="${escapeHtml(data.title || "")}">
        <p class="digital-binder-helper">わかりやすい名前にすると、あとで探しやすくなります。</p>`;
      requestAnimationFrame(() => byId("digital-binder-wizard-title-input")?.focus({ preventScroll: true }));
      return;
    }
    if (step.id === "theme") {
      body.innerHTML = `
        <p class="digital-binder-label">好きなテーマカラーを選んでください</p>
        <div class="digital-binder-theme-row" role="group" aria-label="テーマカラー">
          ${Object.keys(THEMES).map((key) => `
            <button type="button" data-theme="${key}" data-wizard-theme="${key}" class="${data.theme === key ? "is-active" : ""}">
              <span class="digital-binder-theme-swatch" aria-hidden="true"></span>${escapeHtml(THEMES[key].label)}
            </button>`).join("")}
        </div>`;
      return;
    }
    if (step.id === "mode") {
      body.innerHTML = `
        <p class="digital-binder-label">このバインダーの用途を選んでください</p>
        <div class="digital-binder-wizard-mode-grid" role="radiogroup" aria-label="譲・求">
          <button type="button" data-wizard-mode="give" class="digital-binder-wizard-mode ${data.mode === "give" ? "is-active" : ""}" aria-pressed="${data.mode === "give"}">
            <strong>譲</strong>
            <span>手持ち・交換できるカードをまとめます</span>
          </button>
          <button type="button" data-wizard-mode="want" class="digital-binder-wizard-mode ${data.mode === "want" ? "is-active" : ""}" aria-pressed="${data.mode === "want"}">
            <strong>求</strong>
            <span>欲しいカードのウィッシュリストにします</span>
          </button>
          <button type="button" data-wizard-mode="combined" class="digital-binder-wizard-mode ${data.mode === "combined" ? "is-active" : ""}" aria-pressed="${data.mode === "combined"}">
            <strong>まとめ</strong>
            <span>譲と求を1冊にまとめて管理します</span>
          </button>
        </div>`;
    }
  }

  function renderWizard() {
    if (!isWizardActive()) {
      setWizardChrome(false);
      return;
    }
    if (!wizardStep) wizardStep = 1;
    setWizardChrome(true);
    const step = WIZARD_STEPS[wizardStep - 1];
    const kicker = byId("digital-binder-wizard-kicker");
    const title = byId("digital-binder-wizard-title");
    const hint = byId("digital-binder-wizard-hint");
    const next = byId("digital-binder-wizard-next");
    const skip = byId("digital-binder-wizard-skip");
    const back = byId("digital-binder-wizard-back");
    if (kicker) kicker.textContent = `ステップ ${wizardStep} / ${WIZARD_STEPS.length}`;
    if (title) title.textContent = step.title;
    if (hint) hint.textContent = step.hint;
    if (next) next.textContent = wizardStep >= WIZARD_STEPS.length ? "作成を完了する" : "次へ";
    if (skip) skip.classList.add("hidden");
    if (back) back.disabled = wizardStep <= 1;
    renderWizardProgress();
    renderWizardBody();
  }

  function readWizardStepIntoData() {
    if (!data) return true;
    const step = WIZARD_STEPS[wizardStep - 1];
    if (!step) return true;
    if (step.id === "group") {
      const select = byId("digital-binder-wizard-group");
      const value = window.normalizeKpopGroup?.(select?.value) || data.group || "ILLIT";
      if (value !== data.group) {
        data.group = value;
        data.itunesAlbum = null;
      } else {
        data.group = value;
      }
      const jacketToggle = byId("digital-binder-wizard-show-jacket");
      if (jacketToggle) data.showAlbumJacket = !!jacketToggle.checked;
      const sel = window.getItunesAlbumSelection?.("digital-binder-wizard");
      if (sel?.album) data.itunesAlbum = serializeItunesAlbum(sel.album);
      else if (sel?.key === "ALL") data.itunesAlbum = null;
      return true;
    }
    if (step.id === "title") {
      const input = byId("digital-binder-wizard-title-input");
      const value = String(input?.value || "").trim().slice(0, 60);
      if (!value) {
        notify("タイトルを入力してください", "info");
        input?.focus();
        return false;
      }
      data.title = value;
      return true;
    }
    if (step.id === "theme") {
      if (!THEMES[data.theme]) data.theme = "pink";
      return true;
    }
    if (step.id === "mode") {
      if (!["give", "want", "combined"].includes(data.mode)) data.mode = "give";
      return true;
    }
    return true;
  }

  function finishWizard() {
    if (!data) return;
    if (!String(data.title || "").trim()) {
      data.title = `${username()} 交換リスト`;
    }
    data.setupComplete = true;
    wizardStep = 0;
    persist();
    setWizardChrome(false);
    render();
    notify("バインダーの準備ができました。写真を追加していきましょう", "success");
  }

  window.digitalBinderWizardNext = function () {
    if (!isWizardActive()) return;
    if (!readWizardStepIntoData()) return;
    persist();
    if (wizardStep >= WIZARD_STEPS.length) {
      finishWizard();
      return;
    }
    wizardStep += 1;
    renderWizard();
  };

  window.digitalBinderWizardBack = function () {
    if (!isWizardActive() || wizardStep <= 1) return;
    readWizardStepIntoData();
    persist();
    wizardStep -= 1;
    renderWizard();
  };

  window.digitalBinderWizardSkipPhotos = function () {
    if (!isWizardActive()) return;
    finishWizard();
  };

  function showEditorView() {
    viewMode = "editor";
    byId("digital-binder-library")?.classList.add("hidden");
    byId("digital-binder-editor-view")?.classList.remove("hidden");
    const pageEl = byId("digital-binder-page");
    pageEl?.classList.remove("is-library-mode");
    pageEl?.classList.add("is-editor-mode");
    window.scrollTo(0, 0);
    const heading = byId("digital-binder-heading");
    if (heading) {
      heading.textContent = data?.setupComplete === false ? "新しいバインダー" : (data?.title || "バインダー編集");
    }
    if (isWizardActive()) {
      wizardStep = Math.min(Math.max(wizardStep || 1, 1), WIZARD_STEPS.length);
      renderWizard();
      if (pageEl) {
        pageEl.style.setProperty("--digital-binder-background", THEMES[data.theme].background);
        pageEl.style.setProperty("--digital-binder-surface", THEMES[data.theme].panel);
      }
      return;
    }
    setWizardChrome(false);
    render();
  }

  function render() {
    if (!data) return;
    if (isWizardActive()) {
      renderWizard();
      return;
    }
    setWizardChrome(false);
    const exportLocked = isExportLocked();
    const quotaLocked = isQuotaLocked();
    const locked = exportLocked || quotaLocked;
    const title = byId("digital-binder-title");
    const group = byId("digital-binder-group");
    if (title && title.value !== data.title) title.value = data.title;
    if (title) title.disabled = locked;
    if (group) {
      group.innerHTML = window.getKpopGroupOptionsHtml?.(data.group) || `<option value="ILLIT">ILLIT</option>`;
      group.value = data.group;
      group.disabled = locked;
    }
    const page = byId("digital-binder-page");
    if (page) {
      page.style.setProperty("--digital-binder-background", THEMES[data.theme].background);
      page.style.setProperty("--digital-binder-surface", THEMES[data.theme].panel);
      page.classList.toggle("is-binder-locked", locked);
      page.classList.toggle("is-quota-locked", quotaLocked);
    }
    byId("digital-binder-editor-view")?.classList.toggle("is-binder-locked", locked);
    byId("digital-binder-editor-view")?.classList.toggle("is-quota-locked", quotaLocked);
    const exportBtn = byId("digital-binder-export-btn");
    if (exportBtn) {
      exportBtn.disabled = quotaLocked;
      exportBtn.textContent = quotaLocked
        ? "上限ロック中（画像出力不可）"
        : (exportLocked ? "固定済み · 画像を再出力" : "X投稿用画像を保存");
    }
    const shareBtn = byId("digital-binder-share-btn");
    if (shareBtn) shareBtn.disabled = quotaLocked || countCards(data) < 1;
    const copyBtn = byId("digital-binder-share-copy-btn");
    if (copyBtn) copyBtn.disabled = quotaLocked || countCards(data) < 1;
    const intro = document.querySelector("#digital-binder-editor-content .digital-binder-intro");
    if (intro) {
      intro.textContent = quotaLocked
        ? "出品数減少によりロックされています。閲覧のみ可能です。"
        : (exportLocked
          ? "このバインダーは出力済みのため固定されています。内容の確認と再出力のみできます。"
          : "空きポケットをタップして写真を追加。カードをタップすると編集できます。");
    }
    document.querySelectorAll(".digital-binder-theme-row button, .digital-binder-tabs button").forEach((button) => {
      button.disabled = locked;
    });
    const setupAlbumHost = byId("digital-binder-setup-itunes-albums");
    if (setupAlbumHost) setupAlbumHost.classList.toggle("is-disabled", locked);
    renderOwner();
    syncJacketToggleUi();
    mountBinderAlbumRail("digital-binder-setup-itunes-albums", "digital-binder-setup");
    renderTabs();
    const grids = byId("digital-binder-grids");
    if (!grids) return;
    grids.innerHTML = data.mode === "combined"
      ? renderGridSection("give") + renderGridSection("want")
      : renderGridSection(data.mode);
    renderQuotaLockOverlay();
  }

  function openLimitModal(state, reason) {
    const modal = byId("digital-binder-limit-modal");
    const title = byId("digital-binder-limit-title");
    const body = byId("digital-binder-limit-body");
    const cta = byId("digital-binder-limit-cta");
    if (!modal || !title || !body || !cta) return;
    const kind = reason || (state.guest ? "guest-binder" : "binder");
    let buySlotButton = byId("digital-binder-limit-buy-slot");
    let buySlotHint = byId("digital-binder-limit-buy-slot-hint");
    if (!buySlotButton) {
      buySlotButton = document.createElement("button");
      buySlotButton.id = "digital-binder-limit-buy-slot";
      buySlotButton.type = "button";
      buySlotButton.className = "hidden mt-2 w-full rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs font-bold text-amber-800 disabled:cursor-not-allowed disabled:opacity-50";
      cta.insertAdjacentElement("afterend", buySlotButton);
    }
    if (!buySlotHint) {
      buySlotHint = document.createElement("p");
      buySlotHint.id = "digital-binder-limit-buy-slot-hint";
      buySlotHint.className = "hidden mt-2 text-center text-xs text-gray-600";
      buySlotHint.setAttribute("aria-live", "polite");
      buySlotButton.insertAdjacentElement("afterend", buySlotHint);
    }
    cta.onclick = null;

    if (kind === "guest-binder" || kind === "guest-page") {
      title.textContent = "会員登録・ログインが必要です";
      body.textContent = kind === "guest-page"
        ? "ゲストは1バインダーあたり2ページまで使えます。3ページ目以降は会員登録・ログイン後に追加できます。"
        : "ゲストは1バインダーまで作成できます。2冊目以降は会員登録・ログイン後に作成できます。";
      cta.classList.remove("hidden");
      cta.textContent = "会員登録・ログインする";
      cta.onclick = () => window.goLoginFromBinderLimit();
    } else if (kind === "page") {
      title.textContent = `ページ上限です（1バインダーあたり${state.maxPages}ページ）`;
      if (state.nextPageTarget) {
        const remain = Math.max(0, state.nextPageTarget - state.listings);
        body.textContent = `あと${remain}個出品すると、1バインダーあたり「${state.nextPageMax}ページ」まで使えます。（現在 有効出品 ${state.listings}）`;
        cta.classList.remove("hidden");
        cta.textContent = "今すぐ出品して枠を解放する";
        cta.onclick = () => window.goListFromBinderLimit();
      } else {
        body.textContent = `現在の上限は1バインダーあたり${state.maxPages}ページです（有効出品8個以上で最大5ページ）。不要なカードを整理すると空きができます。`;
        cta.classList.add("hidden");
      }
    } else if (!state.nextBinderTarget || state.listings >= 10) {
      title.textContent = `バインダー作成枠の上限（${state.maxBinders}個）に達しています`;
      body.textContent = state.listings >= 10
        ? `現在の上限は${state.maxBinders}個です。さらに枠を増やすには有効出品をあと${Math.max(0, (state.nextBinderTarget || state.listings) - state.listings)}個追加するか、不要なバインダーを削除してください。`
        : `バインダー作成枠の上限（${state.maxBinders}個）に達しています。不要なバインダーを削除すると新しく作成できます。`;
      if (state.listings >= 10 && state.nextBinderTarget) {
        cta.classList.remove("hidden");
        cta.textContent = "今すぐ出品して枠を解放する";
        cta.onclick = () => window.goListFromBinderLimit();
      } else {
        cta.classList.add("hidden");
      }
    } else {
      const remain = Math.max(0, state.nextBinderTarget - state.listings);
      title.textContent = `バインダー作成枠がいっぱいです（現在 ${state.used}/${state.maxBinders}個）`;
      body.textContent = `有効出品をあと${remain}個追加すると、バインダー作成枠が「最大${state.nextBinderMax}個」に解放されます！`;
      cta.classList.remove("hidden");
      cta.textContent = "今すぐ出品して枠を解放する";
      cta.onclick = () => window.goListFromBinderLimit();
    }
    const showBuySlot = kind !== "page" && kind !== "guest-binder" && !state.guest;
    const points = Math.max(0, Number(window.getDigitalBinderPoints?.()) || 0);
    buySlotButton.classList.toggle("hidden", !showBuySlot);
    buySlotHint.classList.toggle("hidden", !showBuySlot || points >= 50);
    buySlotButton.textContent = `⭐ 50 pt を使ってバインダー上限を +1枠 解放する（現在の所持ポイント: ${points.toLocaleString("ja-JP")} pt）`;
    buySlotButton.disabled = !showBuySlot || points < 50 || typeof window.purchaseDigitalBinderSlot !== "function" || unlockingBinderSlot;
    buySlotHint.textContent = points < 50
      ? `あと ${50 - points} pt で解放できます（毎日トレカパックガチャを引いてポイントを貯めよう！）`
      : "";
    buySlotButton.onclick = async () => {
      const currentPoints = Math.max(0, Number(window.getDigitalBinderPoints?.()) || 0);
      if (currentPoints < 50) {
        buySlotHint.textContent = `あと ${50 - currentPoints} pt で解放できます（毎日トレカパックガチャを引いてポイントを貯めよう！）`;
        buySlotHint.classList.remove("hidden");
        return;
      }
      if (unlockingBinderSlot || typeof window.purchaseDigitalBinderSlot !== "function") return;
      const purchaseUid = uid();
      unlockingBinderSlot = true;
      buySlotButton.disabled = true;
      try {
        await window.purchaseDigitalBinderSlot();
        if (uid() !== purchaseUid) return;
        notify("50 pt を使ってバインダー枠を1つ解放しました", "success");
        window.closeDigitalBinderLimitModal();
        await window.createDigitalBinder();
      } catch (error) {
        console.error("Digital binder slot purchase failed:", error);
        notify(error?.message || "バインダー枠を解放できませんでした。もう一度お試しください。", "error");
      } finally {
        unlockingBinderSlot = false;
        const remainingPoints = Math.max(0, Number(window.getDigitalBinderPoints?.()) || 0);
        buySlotButton.disabled = remainingPoints < 50 || typeof window.purchaseDigitalBinderSlot !== "function";
      }
    };
    modal.classList.remove("hidden");
  }

  window.closeDigitalBinderLimitModal = function () {
    byId("digital-binder-limit-modal")?.classList.add("hidden");
  };

  window.goListFromBinderLimit = function () {
    window.closeDigitalBinderLimitModal();
    window.closeDigitalBinderPage?.();
    if (typeof window.openPostTypeSheet === "function") window.openPostTypeSheet();
    else if (typeof window.switchTab === "function") window.switchTab("post");
  };

  window.goLoginFromBinderLimit = function () {
    window.closeDigitalBinderLimitModal();
    if (typeof window.loginWithGoogle === "function") window.loginWithGoogle();
    else if (typeof window.login === "function") window.login();
  };

  window.createDigitalBinder = async function () {
    if (isLoggedIn()) await synchronizeDigitalBinders(window.currentUser);
    loadLibrary();
    await migrateGuestBindersToUser();
    loadLibrary();
    if (isLoggedIn() && !isOwnedListingsReady()) {
      notify("有効出品数を確認しています…", "info");
      await Promise.all([refreshUnlockListingsFromFirestore(), refreshAdminUnlocksFromFirestore()]);
      syncBinderOverageState({ quiet: true });
    }
    const state = getUnlockState();
    if (!state.guest && !state.listingsReady) {
      notify("出品データの読み込みが完了してから作成できます。少し待って再試行してください。", "info");
      return;
    }
    if (state.used >= state.maxBinders) {
      openLimitModal(state, state.guest ? "guest-binder" : "binder");
      return;
    }
    const binder = defaultData();
    activeBinderId = binder.id;
    storeKey = binderStoreKey(binder.id);
    data = binder;
    binderAlbumRailMountedFor = "";
    binderWizardAlbumRailMountedFor = "";
    wizardStep = 1;
    persist();
    showEditorView();
    notify("案内に沿ってバインダーを作成しましょう", "success");
  };

  window.openDigitalBinderById = async function (binderId) {
    if (!binderId) return;
    if (!await loadData(binderId)) {
      notify("バインダーを開けませんでした", "error");
      return;
    }
    showEditorView();
    // 出力済みで catalogCardId があるのに Myトレカ未反映の分を補完
    if (isBinderLocked() && typeof window.syncDigitalBinderOwnershipToMyCards === "function") {
      window.syncDigitalBinderOwnershipToMyCards(data, { quiet: true }).then((result) => {
        if (result?.changed) persist();
      }).catch((error) => {
        console.warn("binder ownership backfill skipped:", error);
      });
    }
  };

  window.deleteDigitalBinderById = async function (binderId) {
    if (!binderId) return;
    loadLibrary();
    if (isExportedBinder(binderId)) {
      notify("出力済みのバインダーは削除できません", "info");
      return;
    }
    if (!window.confirm("このバインダーを削除しますか？この操作は取り消せません。")) return;
    // 確認中に出力された場合も守る
    if (isExportedBinder(binderId)) {
      notify("出力済みのバインダーは削除できません", "info");
      return;
    }
    if (isLoggedIn() && window.deleteDoc && window.doc && window.db) {
      try {
        await deleteBinderFirestore(String(window.currentUser.uid), binderId);
      } catch (error) {
        console.error("Digital binder Firestore delete failed:", error);
        notify("バインダーをクラウドから削除できませんでした。", "error");
        return;
      }
    }
    removeLibraryEntry(binderId);
    if (activeBinderId === binderId) {
      activeBinderId = "";
      data = null;
      storeKey = "";
    }
    renderLibrary();
    notify("バインダーを削除しました", "success");
  };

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
    if (!ensureEditable("カード追加")) return;
    const state = getUnlockState();
    const limit = state.maxPages * PAGE_SIZE;
    let cursor = Math.min(data.pages[kind] * PAGE_SIZE, limit - 1);
    let added = 0;
    for (const item of items) {
      while (cursor < limit && data.lists[kind][cursor]) cursor++;
      if (cursor >= limit) break;
      while (data.lists[kind].length < cursor) data.lists[kind].push(null);
      data.lists[kind][cursor] = item;
      cursor += 1;
      added += 1;
    }
    const lastFilled = data.lists[kind].reduce((max, entry, index) => (entry ? index + 1 : max), 0);
    data.pageCounts[kind] = Math.min(
      state.maxPages,
      Math.max(Number(data.pageCounts[kind]) || 1, Math.ceil(lastFilled / PAGE_SIZE) || 1)
    );
    if (added) {
      data.pages[kind] = Math.max(0, Math.floor((cursor - 1) / PAGE_SIZE));
      persist();
      if (isWizardActive()) renderWizard();
      else render();
    }
    if (added < items.length) {
      openLimitModal(state, state.guest ? "guest-page" : "page");
      if (added) notify(`${added}枚追加しました。これ以上は上限のため追加できません。`, "info");
    }
  }

  window.digitalBinderChoosePhotos = function (kind) {
    window.digitalBinderOpenGuideCam(kind);
  };

  window.digitalBinderOpenGuideCam = function (kind) {
    if (!ensureEditable("撮影")) return;
    bulkKind = kind || (data?.mode === "want" ? "want" : "give");
    if (!ensureCardCapacity(bulkKind, 1)) return;
    if (typeof window.openSingleGuideCam !== "function") {
      notify("ガイド枠カメラを起動できませんでした", "error");
      return;
    }
    window.openSingleGuideCam("binder");
  };

  window.digitalBinderOpenGuideCamForCard = function (side) {
    if (!editorDraft) {
      notify("先にカード編集を開いてください", "info");
      return;
    }
    if (typeof window.openSingleGuideCam !== "function") {
      notify("ガイド枠カメラを起動できませんでした", "error");
      return;
    }
    const targetSide = side === "back" ? "back" : "front";
    window.openSingleGuideCam("binder-card", {
      inputId: targetSide === "back" ? "digital-binder-card-back-file" : "digital-binder-card-file",
      fallbackLabel: "アルバムから選ぶ"
    });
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
      if (isWizardActive()) renderWizard();
    } catch (error) {
      console.error("Binder photos could not be processed:", error);
      setStatus("写真を追加できませんでした。画像形式を確認してください。");
      notify("写真を追加できませんでした。別の画像をお試しください。", "error");
    }
  }

  function openEditor(kind, entryId, targetIndex) {
    if (!ensureEditable("カード編集")) return;
    const list = data.lists[kind];
    const existing = entryId ? list.find((item) => item?.id === entryId) : null;
    if (!existing) {
      const slot = Number.isInteger(targetIndex) && targetIndex >= 0 ? targetIndex : list.length;
      const state = getUnlockState();
      if (slot >= state.maxPages * PAGE_SIZE || (!list[slot] && remainingCardSlots(kind) <= 0)) {
        openLimitModal(state, state.guest ? "guest-page" : "page");
        return;
      }
    }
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
    const backFile = byId("digital-binder-card-back-file");
    if (backFile) backFile.value = "";
    renderEditorPhotoSlots();
    bindEditorPreviewLiveSync();
    renderEditorPreview();
    byId("digital-binder-editor").classList.remove("hidden");
    try {
      window.mountAlbumJacketRail?.("digital-binder-itunes-albums", {
        context: "digital-binder",
        group: data?.group || window.getInitialKpopGroup?.() || "ILLIT",
        includeAll: true,
        onSelect: (sel) => {
          if (sel && sel.album) {
            window.MyBiasItunesAlbums?.applyAlbumToForm?.(sel.album);
            if (editorDraft && editorDraft.item) {
              editorDraft.item.albumName = sel.album.collectionName || "";
              editorDraft.item.itunesCollectionId = sel.album.collectionId || "";
              editorDraft.item.itunesArtworkUrl = sel.album.artworkUrl || "";
              renderEditorPreview();
            }
          }
        }
      });
    } catch (error) {
      console.warn("Digital binder iTunes albums:", error);
    }
    requestAnimationFrame(() => byId("digital-binder-card-title")?.focus({ preventScroll: true }));
  }

  function syncEditorDraftFromForm() {
    if (!editorDraft?.item) return;
    const titleEl = byId("digital-binder-card-title");
    const qtyEl = byId("digital-binder-card-qty");
    const statusEl = byId("digital-binder-card-status");
    if (titleEl) editorDraft.item.title = String(titleEl.value || "").trim().slice(0, 70);
    if (qtyEl) editorDraft.item.qty = Math.min(99, Math.max(1, Number(qtyEl.value) || 1));
    if (statusEl && STATUS_LABELS[statusEl.value]) editorDraft.item.status = statusEl.value;
  }

  function bindEditorPreviewLiveSync() {
    if (window.__digitalBinderPreviewLiveBound) return;
    window.__digitalBinderPreviewLiveBound = true;
    ["digital-binder-card-title", "digital-binder-card-qty", "digital-binder-card-status"].forEach((id) => {
      const el = byId(id);
      if (!el) return;
      el.addEventListener("input", () => {
        syncEditorDraftFromForm();
        renderEditorPreview();
      });
      el.addEventListener("change", () => {
        syncEditorDraftFromForm();
        renderEditorPreview();
      });
    });
  }

  function renderEditorPreview() {
    const preview = byId("digital-binder-card-preview");
    if (!preview || !editorDraft) return;
    syncEditorDraftFromForm();
    const item = editorDraft.item || {};
    const statusKey = STATUS_LABELS[item.status] ? item.status : "give";
    const statusLabel = STATUS_LABELS[statusKey] || "譲";
    const qty = Math.max(1, Number(item.qty) || 1);
    const title = cleanBinderDisplayTitle(item.title) || "カード名未入力";
    const albumName = cleanBinderDisplayTitle(item.albumName || "");
    const theme = THEMES[data?.theme] || THEMES.pink;
    const statusClass = statusKey === "done" ? "is-done" : statusKey === "hot" ? "is-hot" : statusKey === "want" ? "is-want" : "is-give";
    const imageHtml = item.image
      ? `<img src="${escapeHtml(item.image)}" alt="完成プレビュー" decoding="async">`
      : `<div class="digital-binder-finished-empty"><span>${SCAN_ICON}</span><small>写真を選ぶと完成イメージが表示されます</small></div>`;
    preview.className = "digital-binder-card-preview is-finished-preview";
    preview.innerHTML = `
      <div class="digital-binder-finished-label">完成プレビュー</div>
      <div class="digital-binder-finished-card" style="--db-preview-accent:${escapeHtml(theme.accent || "#de587c")}">
        <div class="digital-binder-finished-photo">${imageHtml}</div>
        <span class="digital-binder-finished-badge ${statusClass}">${escapeHtml(statusLabel)}</span>
        <span class="digital-binder-finished-qty">×${qty}</span>
        ${albumName ? `<div class="digital-binder-finished-album">${escapeHtml(albumName)}</div>` : ""}
        <div class="digital-binder-finished-title">${escapeHtml(title)}</div>
      </div>
      <p class="digital-binder-finished-hint">バインダー出力時と同じ見た目です</p>`;
  }

  function openDigitalBinderCard3D(item) {
    if (!item) {
      notify("3D表示するカードが見つかりませんでした", "error");
      return;
    }
    if (typeof window.openCard3DView !== "function") {
      notify("3Dビューを読み込めませんでした", "error");
      return;
    }
    const theme = THEMES[data?.theme] || THEMES.pink;
    window.openCard3DView({
      frontImage: item.image || "",
      backImage: item.backImageUrl || "",
      group: data?.group || window.getInitialKpopGroup?.() || "ILLIT",
      member: item.member || "",
      album: item.albumName || "",
      title: cleanBinderDisplayTitle(item.title) || "トレカ",
      memo: item.memo || "",
      status: STATUS_LABELS[item.status] || "",
      accent: theme.accent || "#de587c",
      accentSoft: theme.coverA || theme.background || "#fcd5e2"
    });
  }

  window.previewDigitalBinderCard3D = function () {
    if (!editorDraft?.item) {
      notify("先にカード編集を開いてください", "info");
      return;
    }
    syncEditorDraftFromForm();
    openDigitalBinderCard3D(editorDraft.item);
  };

  function renderEditorPhotoSlots() {
    const item = editorDraft?.item || {};
    const front = byId("digital-binder-card-front-photo");
    const back = byId("digital-binder-card-back-photo");
    if (front) {
      front.innerHTML = item.image
        ? `<img src="${escapeHtml(item.image)}" alt="表面写真">`
        : `<span class="digital-binder-photo-empty">＋ 表面写真を追加</span>`;
    }
    if (back) {
      back.innerHTML = item.backImageUrl
        ? `<img src="${escapeHtml(item.backImageUrl)}" alt="背面写真">`
        : `<span class="digital-binder-photo-empty">＋ 背面写真を追加（任意）</span>`;
    }
    const backPick = document.querySelector(".digital-binder-back-clear")?.parentElement?.querySelector(".digital-binder-image-pick");
    if (backPick) backPick.textContent = item.backImageUrl ? "背面を差し替え" : "＋ 写真を追加";
    document.querySelector(".digital-binder-back-clear")?.classList.toggle("hidden", !item.backImageUrl);
  }

  window.digitalBinderClearCardImage = function (side) {
    if (!editorDraft?.item || side !== "back") return;
    editorDraft.item.backImageUrl = "";
    const input = byId("digital-binder-card-back-file");
    if (input) input.value = "";
    renderEditorPhotoSlots();
    renderEditorPreview();
  };

  window.closeDigitalBinderEditor = function () {
    byId("digital-binder-editor")?.classList.add("hidden");
    editorDraft = null;
  };

  window.saveDigitalBinderCard = function () {
    if (!editorDraft || !ensureEditable("カード保存")) return;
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
    const state = getUnlockState();
    const limit = state.maxPages * PAGE_SIZE;
    if (existingIndex < 0) {
      const target = editorDraft.targetIndex !== null ? editorDraft.targetIndex : list.length;
      if (target >= limit || remainingCardSlots(editorDraft.kind) <= 0) {
        openLimitModal(state, state.guest ? "guest-page" : "page");
        return;
      }
    }
    if (existingIndex >= 0) list[existingIndex] = item;
    else if (editorDraft.targetIndex !== null) {
      while (list.length < editorDraft.targetIndex) list.push(null);
      list[editorDraft.targetIndex] = item;
    } else list.push(item);
    data.pageCounts[editorDraft.kind] = Math.min(
      state.maxPages,
      Math.max(getPageCount(editorDraft.kind), Math.ceil(Math.min(list.length, limit) / PAGE_SIZE) || 1)
    );
    data.pages[editorDraft.kind] = Math.floor((existingIndex >= 0 ? existingIndex : (editorDraft.targetIndex ?? list.length - 1)) / PAGE_SIZE);
    window.closeDigitalBinderEditor();
    persist();
    render();
  };

  window.deleteDigitalBinderCard = function () {
    if (!editorDraft?.originalId || !ensureEditable("カード削除")) return;
    const kind = editorDraft.kind;
    const itemIndex = data.lists[kind].findIndex((item) => item?.id === editorDraft.originalId);
    if (itemIndex >= 0) data.lists[kind][itemIndex] = null;
    data.pages[kind] = Math.min(data.pages[kind], getPageCount(kind) - 1);
    window.closeDigitalBinderEditor();
    persist();
    render();
  };

  window.updateDigitalBinderTitle = function (value) {
    if (!data || !ensureEditable("タイトル変更")) return;
    data.title = String(value || "").slice(0, 60);
    window.clearTimeout(persistTimer);
    setStatus("変更を保存中…");
    persistTimer = window.setTimeout(persist, 250);
  };

  window.updateDigitalBinderGroup = function (value) {
    if (!data || !ensureEditable("グループ変更")) return;
    const next = window.normalizeKpopGroup?.(value) || "ILLIT";
    if (next !== data.group) {
      data.group = next;
      data.itunesAlbum = null;
      binderAlbumRailMountedFor = "";
      binderWizardAlbumRailMountedFor = "";
      window.MyBiasItunesAlbums?.setSelection?.("digital-binder-setup", "ALL", null);
      window.MyBiasItunesAlbums?.setSelection?.("digital-binder-wizard", "ALL", null);
    } else {
      data.group = next;
    }
    persist();
    render();
    if (window.getActiveKpopGroupFilter?.() !== next) window.setHomeKpopGroupFilter?.(next);
  };

  window.updateDigitalBinderShowJacket = function (enabled) {
    if (!data) return;
    if (isBinderLocked()) {
      syncJacketToggleUi();
      syncJacketToggleUi("digital-binder-wizard");
      notify("このバインダーは出力済みのため固定されています。", "info");
      return;
    }
    data.showAlbumJacket = !!enabled;
    persist();
    syncJacketToggleUi();
    syncJacketToggleUi("digital-binder-wizard");
    renderOwner();
  };

  window.setDigitalBinderTheme = function (theme) {
    if (!data || !THEMES[theme] || !ensureEditable("テーマ変更")) return;
    data.theme = theme;
    persist();
    render();
  };

  window.setDigitalBinderMode = function (mode) {
    if (!data || !["give", "want", "combined"].includes(mode) || !ensureEditable("モード変更")) return;
    data.mode = mode;
    persist();
    render();
  };

  const USER_REGISTERED_EMPTY_HINT = "まだ登録されているトレカがありません。自分のトレカ写真をアップロードして登録してください📸";
  let listingOptionsAll = [];

  function dedupeBinderListingOptions(items) {
    const byId = new Map();
    const byUrl = new Map();
    const out = [];
    (items || []).forEach((item) => {
      if (!item) return;
      const id = String(item.id || "").trim();
      const image = String(item.image || "").trim();
      if (id && byId.has(id)) return;
      if (image && byUrl.has(image)) return;
      const entry = { ...item, id: id || item.id, image };
      if (id) byId.set(id, entry);
      if (image) byUrl.set(image, entry);
      out.push(entry);
    });
    return out;
  }

  function filterBinderListingOptions(items, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return items;
    return (items || []).filter((item) => {
      const hay = [
        item.title,
        item.member,
        item.series,
        item.kpopGroup,
        item.albumName,
        item.sourceType === "my-card" ? "Myトレカ" : "出品"
      ].map((v) => String(v || "").toLowerCase()).join(" ");
      return hay.includes(q);
    });
  }

  function renderDigitalBinderListingOptions(query) {
    const container = byId("digital-binder-listings");
    if (!container) return;
    const filtered = filterBinderListingOptions(listingOptionsAll, query);
    listingOptions = filtered;
    if (!listingOptionsAll.length) {
      container.innerHTML = `<p class="digital-binder-helper">${escapeHtml(window.USER_REGISTERED_EMPTY_HINT || USER_REGISTERED_EMPTY_HINT)}</p>`;
      return;
    }
    if (!filtered.length) {
      container.innerHTML = `<p class="digital-binder-helper">${escapeHtml(window.USER_REGISTERED_EMPTY_HINT || USER_REGISTERED_EMPTY_HINT)}</p>`;
      return;
    }
    container.innerHTML = filtered.map((item, index) => {
      const image = item.image
        ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy" decoding="async" width="56" height="72">`
        : `<span class="digital-binder-listing-placeholder">🃏</span>`;
      return `<button type="button" class="digital-binder-listing-row" data-action="import-listing" data-index="${index}">
        ${image}<span><strong>${escapeHtml(cleanBinderDisplayTitle(item.title) || "トレカ")}</strong><small>${escapeHtml(item.sourceType === "my-card" ? [item.member, item.series, "Myトレカ"].filter(Boolean).join(" · ") : item.member || "出品中")}</small></span>
      </button>`;
    }).join("");
  }

  window.openDigitalBinderListingPicker = async function (kind) {
    if (!ensureEditable("カード追加")) return;
    listingKind = kind || "give";
    if (typeof window.ensureMyCardPhotosLoaded === "function") {
      try {
        await window.ensureMyCardPhotosLoaded();
      } catch (error) {
        console.error("Myトレカ画像を読み込めませんでした:", error);
        notify("Myトレカ画像を読み込めませんでした", "error");
      }
    }
    // User-registered sources only: own listings + Myトレカ (no external catalog / hardcoded URLs).
    const rawListingPosts = listingKind === "give" && typeof window.getMyListingPosts === "function"
      ? window.getMyListingPosts()
      : [];
    const listingPosts = Array.isArray(rawListingPosts)
      ? rawListingPosts.map(item => ({ ...item, sourceType: "listing" }))
      : [];
    const myCards = typeof window.getMyCardsForDigitalBinder === "function"
      ? window.getMyCardsForDigitalBinder(listingKind)
      : [];
    listingOptionsAll = dedupeBinderListingOptions([...listingPosts, ...myCards]);
    listingOptions = listingOptionsAll.slice();
    const searchInput = byId("digital-binder-listing-search");
    if (searchInput) searchInput.value = "";
    renderDigitalBinderListingOptions("");
    byId("digital-binder-listing-picker").classList.remove("hidden");
    try { searchInput?.focus?.({ preventScroll: true }); } catch (_) {}
  };

  window.filterDigitalBinderListingPicker = function (value) {
    renderDigitalBinderListingOptions(value);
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
      backImageUrl: listing.backImageUrl || "",
      albumName: listing.albumName || listing.series || "",
      title: title.slice(0, 70) || "出品中のカード",
      qty: 1,
      status: listingKind === "want" ? "want" : "give"
    }]);
    window.closeDigitalBinderListingPicker();
    notify(listing.sourceType === "my-card" ? "Myトレカから追加しました" : "出品中の商品を追加しました", "success");
  }

  function renderBinderFlipViewer() {
    if (!binderFlipTarget) return;
    const item = data?.lists?.[binderFlipTarget.kind]?.find((entry) => entry?.id === binderFlipTarget.id);
    if (!item) return window.closeDigitalBinderFlipViewer();
    const card = byId("digital-binder-flip-card");
    const title = byId("digital-binder-flip-title");
    const safeTitle = cleanBinderDisplayTitle(item.title) || "トレカ";
    if (title) title.textContent = safeTitle;
    const front = item.image
      ? `<span class="digital-binder-viewer-face digital-binder-viewer-front"><img src="${escapeHtml(item.image)}" alt="${escapeHtml(safeTitle)} 表面"><i aria-hidden="true"></i></span>`
      : `<span class="digital-binder-viewer-face digital-binder-viewer-front"><span class="digital-binder-viewer-placeholder">🃏</span></span>`;
    const back = item.backImageUrl
      ? `<span class="digital-binder-viewer-face digital-binder-viewer-back"><img src="${escapeHtml(item.backImageUrl)}" alt="${escapeHtml(safeTitle)} 裏面"><i aria-hidden="true"></i></span>`
      : `<span class="digital-binder-viewer-face digital-binder-viewer-back"><span class="digital-binder-viewer-design"><b>MYBIAS</b><strong>OFFICIAL<br>CARD</strong><small>COLLECT · CONNECT</small></span><i aria-hidden="true"></i></span>`;
    if (card) {
      card.innerHTML = `${front}${back}`;
      card.setAttribute("aria-label", binderFlipFlipped ? "カードを表に戻す" : "カードを裏返す");
    }
    byId("digital-binder-flip-scene")?.classList.toggle("is-flipped", binderFlipFlipped);
    byId("digital-binder-flip-edit")?.classList.toggle("hidden", isBinderLocked());
    const scene = byId("digital-binder-flip-scene");
    if (scene) {
      let startX = null;
      scene.onpointerdown = (event) => {
        startX = event.clientX;
        suppressBinderFlipClick = false;
      };
      scene.onpointerup = (event) => {
        if (startX == null) return;
        const deltaX = event.clientX - startX;
        startX = null;
        if (Math.abs(deltaX) < 38) return;
        binderFlipFlipped = deltaX < 0;
        suppressBinderFlipClick = true;
        renderBinderFlipViewer();
        setTimeout(() => { suppressBinderFlipClick = false; }, 350);
      };
      scene.onpointercancel = () => { startX = null; };
    }
  }

  window.openDigitalBinderFlipViewer = function(kind, id) {
    binderFlipTarget = { kind, id };
    binderFlipFlipped = false;
    renderBinderFlipViewer();
    byId("digital-binder-flip-viewer")?.classList.remove("hidden");
  };

  window.closeDigitalBinderFlipViewer = function() {
    byId("digital-binder-flip-viewer")?.classList.add("hidden");
    binderFlipTarget = null;
    binderFlipFlipped = false;
  };

  window.toggleDigitalBinderFlip = function(event) {
    if (suppressBinderFlipClick && event?.currentTarget?.closest?.("#digital-binder-flip-scene")) {
      suppressBinderFlipClick = false;
      event.preventDefault();
      return;
    }
    binderFlipFlipped = !binderFlipFlipped;
    renderBinderFlipViewer();
  };

  window.editDigitalBinderFlipCard = function() {
    if (!binderFlipTarget || isBinderLocked()) return;
    const target = binderFlipTarget;
    window.closeDigitalBinderFlipViewer();
    openEditor(target.kind, target.id);
  };

  function handleGridClick(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const { action, kind, id } = button.dataset;
    if (action === "view-3d") {
      event.preventDefault();
      event.stopPropagation();
      const item = data?.lists?.[kind]?.find((entry) => entry?.id === id);
      openDigitalBinderCard3D(item);
      return;
    }
    if (action === "flip-pocket") {
      event.preventDefault();
      event.stopPropagation();
      window.openDigitalBinderFlipViewer(kind, id);
      return;
    }
    if (["add-pocket", "edit-pocket", "choose-photos", "guide-cam", "choose-listing", "import-listing", "add-page"].includes(action)) {
      if (!ensureEditable("編集")) return;
    }
    if (action === "add-pocket") openEditor(kind, "", Number(button.dataset.index));
    if (action === "edit-pocket") openEditor(kind, id);
    if (action === "choose-photos") window.digitalBinderChoosePhotos(kind);
    if (action === "guide-cam") window.digitalBinderOpenGuideCam(kind);
    if (action === "choose-listing") window.openDigitalBinderListingPicker(kind);
    if (action === "import-listing") importListing(Number(button.dataset.index));
    if (action === "add-page") {
      const state = getUnlockState();
      if (getPageCount(kind) >= state.maxPages) {
        openLimitModal(state, state.guest ? "guest-page" : "page");
        return;
      }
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

  function placeDigitalBinderPage(page, options = {}) {
    if (!page) return null;
    const embedded = Boolean(options.embedded) || page.classList.contains("is-hub-panel")
      || (byId("binder-hub-section") && !byId("binder-hub-section").classList.contains("hidden"));
    if (embedded) {
      const panel = byId("binder-hub-binder-panel");
      if (panel && page.parentElement !== panel) panel.appendChild(page);
      page.classList.add("is-hub-panel");
      page.style.removeProperty("z-index");
      page.style.pointerEvents = "auto";
      page.style.removeProperty("display");
      page.style.removeProperty("transform");
      return page;
    }
    if (page.parentElement !== document.body) document.body.appendChild(page);
    page.classList.remove("is-hub-panel");
    page.style.zIndex = "1000020";
    page.style.pointerEvents = "auto";
    page.style.removeProperty("display");
    return page;
  }

  let lastBinderOpenAt = 0;

  async function syncBinderToActiveGroup(group) {
    const selected = window.normalizeKpopGroup?.(group) || "";
    if (!selected || selected === "すべて") return;
    if (viewMode !== "editor") return;
    if (!data && activeBinderId && !await loadData(activeBinderId)) return;
    if (!data || data.group === selected) return;
    data.group = selected;
    persist();
    const page = byId("digital-binder-page");
    if (page && !page.classList.contains("hidden")) render();
  }
  window.syncDigitalBinderGroup = syncBinderToActiveGroup;

  window.handleDigitalBinderBack = function () {
    if (viewMode === "editor") {
      if (isWizardActive() && wizardStep > 1) {
        window.digitalBinderWizardBack();
        return;
      }
      if (data) persist();
      byId("digital-binder-editor")?.classList.add("hidden");
      byId("digital-binder-listing-picker")?.classList.add("hidden");
      wizardStep = 0;
      showLibraryView();
      return;
    }
    const page = byId("digital-binder-page");
    if (page?.classList.contains("is-hub-panel")) {
      // ハブの一覧モードでは外側ナビで移動する
      return;
    }
    window.closeDigitalBinderPage();
  };

  window.openDigitalBinderPage = async function (options = {}) {
    const embedded = Boolean(options.embedded);
    const hub = byId("binder-hub-section");
    const hubVisible = !!(hub && !hub.classList.contains("hidden"));
    if (!embedded && !hubVisible && typeof window.switchTab === "function") {
      window.__binderHubPreferredTab = "binder";
      window.switchTab("binder");
      return;
    }
    if (!embedded && hubVisible && typeof window.setBinderHubTab === "function" && window.getBinderHubTab?.() !== "binder") {
      window.setBinderHubTab("binder");
      return;
    }
    let page = byId("digital-binder-page");
    if (!page) {
      console.error("[digital-binder] #digital-binder-page is not in the document");
      notify("デジタルバインダー画面が見つかりません。ページを再読み込みしてください。", "error");
      return;
    }
    const wasHidden = page.classList.contains("hidden");
    const now = Date.now();
    // 表示中の連打だけ抑止。非表示→再表示は必ず通す（ハブ内タブ切替で消えたままになるのを防ぐ）
    if (!wasHidden && now - lastBinderOpenAt < 400) {
      try {
        loadLibrary();
        if (viewMode === "library") renderLibrary();
        else if (viewMode === "editor" && data) render();
        renderUnlockPanel();
      } catch (_) {}
      return;
    }
    lastBinderOpenAt = now;
    placeDigitalBinderPage(page, { embedded: embedded || hubVisible });
    try {
      await migrateGuestBindersToUser();
      loadLibrary();
      const list = byId("digital-binder-library-list");
      const canReuseLibrary = viewMode === "library"
        && list
        && list.childElementCount
        && libraryRenderKey
        && libraryRenderKey === librarySignature();
      if (canReuseLibrary) {
        byId("digital-binder-library")?.classList.remove("hidden");
        byId("digital-binder-editor-view")?.classList.add("hidden");
        page.classList.add("is-library-mode");
        page.classList.remove("is-editor-mode");
      } else {
        showLibraryView();
      }
      Promise.all([refreshUnlockListingsFromFirestore(), refreshAdminUnlocksFromFirestore()])
        .then(() => {
          syncBinderOverageState({ quiet: true });
          if (byId("digital-binder-page")?.classList.contains("hidden")) return;
          renderUnlockPanel();
          if (viewMode === "library") renderLibrary();
          else if (viewMode === "editor" && data) render();
          else renderQuotaLockOverlay();
        })
        .catch((error) => console.warn("[digital-binder] unlock refresh failed:", error));
    } catch (error) {
      console.error("[digital-binder] render failed:", error);
      notify("バインダーの表示を準備できませんでしたが、画面を開きます。", "error");
    }
    page = byId("digital-binder-page") || page;
    placeDigitalBinderPage(page, { embedded: embedded || hubVisible });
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

  window.closeDigitalBinderPage = function (options = {}) {
    byId("digital-binder-editor")?.classList.add("hidden");
    byId("digital-binder-listing-picker")?.classList.add("hidden");
    byId("digital-binder-limit-modal")?.classList.add("hidden");
    byId("digital-binder-export-modal")?.classList.add("hidden");
    const page = byId("digital-binder-page");
    if (!page) return;
    const wasOpen = !page.classList.contains("hidden");
    page.classList.add("hidden");
    page.setAttribute("aria-hidden", "true");
    viewMode = "library";
    // フルスクリーン時のみホームへ。ハブ内はタブ切替で閉じる
    if (!options.fromTabSwitch && wasOpen && !page.classList.contains("is-hub-panel") && window.currentPageTab === "binder" && typeof window.switchTab === "function") {
      window.switchTab("home");
    }
  };

  const MYBIAS_SHARE_URL = "https://mybias.jp/";
  let qrCodeLibPromise = null;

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
    const raw = cleanBinderDisplayTitle(text);
    if (!raw || context.measureText(raw).width <= maxWidth) return raw;
    let result = raw;
    while (result.length > 1 && context.measureText(`${result}…`).width > maxWidth) result = result.slice(0, -1);
    return `${result.replace(/[\s/|·・,，、-]+$/u, "")}…`;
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

  function jacketProxyCandidates(source) {
    const src = String(source || "").trim();
    if (!src) return [];
    const list = [src];
    try {
      // Apple artwork often blocks canvas CORS; proxy keeps export drawable.
      const bare = src.replace(/^https?:\/\//i, "");
      list.push(`https://images.weserv.nl/?url=${encodeURIComponent(bare)}&w=600&h=600&fit=cover&output=jpg`);
      list.push(`https://wsrv.nl/?url=${encodeURIComponent(bare)}&w=600&h=600&fit=cover&output=jpg`);
      // smaller fallbacks if large proxy fails
      list.push(`https://images.weserv.nl/?url=${encodeURIComponent(bare)}&w=300&h=300&fit=cover&output=jpg`);
      list.push(`https://wsrv.nl/?url=${encodeURIComponent(bare)}&w=300&h=300&fit=cover&output=jpg`);
    } catch (_) {}
    return list;
  }

  function loadCanvasImageMaybeCors(source, useCors) {
    return new Promise((resolve) => {
      if (!source) return resolve(null);
      const image = new Image();
      if (useCors && /^https?:/i.test(source)) image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.referrerPolicy = "no-referrer";
      image.src = source;
    });
  }

  async function loadJacketImageForExport(source) {
    const candidates = jacketProxyCandidates(source);
    for (const candidate of candidates) {
      try {
        // Prefer blob fetch so canvas stays untainted even when CORS headers are flaky.
        const response = await fetch(candidate, {
          mode: "cors",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "force-cache"
        });
        if (response.ok) {
          const blob = await response.blob();
          const objectUrl = URL.createObjectURL(blob);
          const image = await loadCanvasImageMaybeCors(objectUrl, false);
          URL.revokeObjectURL(objectUrl);
          if (image && image.naturalWidth && image.naturalHeight) return image;
        }
      } catch (_) {}
      try {
        const image = await loadCanvasImageMaybeCors(candidate, true);
        if (image && image.naturalWidth && image.naturalHeight) return image;
      } catch (_) {}
    }
    console.warn("Export jacket skipped (all candidates failed):", source);
    return null;
  }

  function drawFramedSquareImage(context, image, x, y, size, radius) {
    context.save();
    context.shadowColor = "rgba(42, 36, 48, 0.22)";
    context.shadowBlur = 14;
    context.shadowOffsetY = 5;
    drawRoundedRect(context, x - 3, y - 3, size + 6, size + 6, radius + 2);
    context.fillStyle = "#ffffff";
    context.fill();
    context.restore();

    context.save();
    drawRoundedRect(context, x, y, size, size, radius);
    context.clip();
    context.drawImage(image, x, y, size, size);
    context.restore();

    drawRoundedRect(context, x - 3, y - 3, size + 6, size + 6, radius + 2);
    context.strokeStyle = "#ffffff";
    context.lineWidth = 2.5;
    context.stroke();
  }

  async function fillOwnerQrImage() {
    const img = byId("digital-binder-owner-qr-img");
    if (!img) return;
    try {
      const QRCode = await loadQrCodeLibrary();
      const dataUrl = await QRCode.toDataURL(MYBIAS_SHARE_URL, {
        width: 196,
        margin: 1,
        color: { dark: "#2a2430", light: "#ffffff" }
      });
      if (byId("digital-binder-owner-qr-img") === img) img.src = dataUrl;
    } catch (error) {
      try {
        const fallback = `https://api.qrserver.com/v1/create-qr-code/?size=196x196&data=${encodeURIComponent(MYBIAS_SHARE_URL)}`;
        if (byId("digital-binder-owner-qr-img") === img) img.src = fallback;
      } catch (_) {
        console.warn("Owner QR render skipped:", error);
      }
    }
  }

  async function drawExportHeaderLayout(context, width, theme) {
    const left = 44;
    const right = width - 44;
    const topPad = 28;
    let bottom = topPad;

    // Keep the enlarged brand and owner details aligned in a single left column.
    context.save();
    context.textBaseline = "top";
    context.textAlign = "left";
    context.fillStyle = "#de587c";
    context.font = "900 84px Quicksand, Outfit, \"M PLUS Rounded 1c\", sans-serif";
    context.fillText("MyBias", left, topPad);
    const brandWidth = context.measureText("MyBias").width;
    context.restore();
    drawHeart(context, left + brandWidth + 18, topPad + 20, 42, "#de587c");
    bottom = Math.max(bottom, topPad + 98 + 8);

    // Right-top album jacket
    const jacketSize = 320;
    const showJacket = binderShouldShowJacket();
    let jacketImage = null;
    if (showJacket) {
      jacketImage = await loadJacketImageForExport(binderJacketUrl());
    }
    const jacketX = jacketImage ? right - jacketSize : right;
    const leftMaxWidth = jacketImage ? Math.max(0, jacketX - left - 32) : width - left * 2;

    if (jacketImage) {
      try {
        const jacketY = topPad;
        context.save();
        context.shadowColor = "rgba(42, 36, 48, 0.24)";
        context.shadowBlur = 36;
        context.shadowOffsetY = 14;
        drawRoundedRect(context, jacketX, jacketY, jacketSize, jacketSize, 32);
        context.fillStyle = "#ffffff";
        context.fill();
        context.restore();
        context.save();
        drawRoundedRect(context, jacketX + 8, jacketY + 8, jacketSize - 16, jacketSize - 16, 24);
        context.clip();
        context.drawImage(jacketImage, jacketX + 8, jacketY + 8, jacketSize - 16, jacketSize - 16);
        context.restore();
        drawRoundedRect(context, jacketX, jacketY, jacketSize, jacketSize, 32);
        context.strokeStyle = "#ffffff";
        context.lineWidth = 7;
        context.stroke();
        bottom = Math.max(bottom, jacketY + jacketSize + 40);
      } catch (error) {
        console.warn("Export jacket draw skipped:", error);
      }
    }

    // Left stack under brand: title + mode, @user, QR
    const rowTop = topPad + 112;
    const titleText = String(data.title || "交換リスト").trim() || "交換リスト";
    const modeLabel = binderModeBadgeLabel();
    context.font = "900 25px \"Zen Maru Gothic\", sans-serif";
    const modeWidth = Math.max(52, context.measureText(modeLabel).width + 28);
    const metaGap = 10;
    context.font = "800 31px \"Zen Maru Gothic\", sans-serif";
    const titleWidth = Math.max(100, Math.min(
      leftMaxWidth - modeWidth - metaGap - 16,
      context.measureText(titleText).width + 36
    ));

    drawRoundedRect(context, left, rowTop, titleWidth, 56, 28);
    context.fillStyle = "rgba(255,255,255,0.92)";
    context.fill();
    context.fillStyle = "#2a2430";
    context.font = "800 31px \"Zen Maru Gothic\", sans-serif";
    context.textAlign = "left";
    context.textBaseline = "alphabetic";
    context.fillText(truncateCanvasText(context, titleText, titleWidth - 28), left + 14, rowTop + 39);

    drawRoundedRect(context, left + titleWidth + metaGap, rowTop, modeWidth, 56, 28);
    context.fillStyle = "rgba(252, 213, 226, 0.95)";
    context.fill();
    context.strokeStyle = "rgba(222, 88, 124, 0.28)";
    context.lineWidth = 1.5;
    context.stroke();
    context.fillStyle = theme.accent || "#de587c";
    context.font = "900 25px \"Zen Maru Gothic\", sans-serif";
    context.textAlign = "center";
    context.fillText(modeLabel, left + titleWidth + metaGap + modeWidth / 2, rowTop + 39);
    context.textAlign = "left";

    const userTop = rowTop + 86;
    context.fillStyle = "rgba(42, 36, 48, 0.58)";
    context.font = "700 26px \"Zen Maru Gothic\", sans-serif";
    context.fillText(`@${truncateCanvasText(context, username(), Math.max(180, leftMaxWidth - 20))}`, left, userTop);

    const qrSize = 84;
    const qrTop = userTop + 22;
    try {
      const qrImage = await createMyBiasQrImage(Math.round(qrSize * 2.4));
      if (qrImage) {
        drawRoundedRect(context, left, qrTop, qrSize, qrSize, 12);
        context.fillStyle = "#ffffff";
        context.fill();
        context.strokeStyle = "rgba(222, 88, 124, 0.16)";
        context.lineWidth = 1.5;
        context.stroke();
        context.drawImage(qrImage, left + 5, qrTop + 5, qrSize - 10, qrSize - 10);
      }
    } catch (error) {
      console.warn("Export QR draw skipped:", error);
    }
    bottom = Math.max(bottom, qrTop + qrSize + 8);

    return { bottom: bottom + 8 };
  }

  function drawBinderGroupTitle(context, text, centerX, top, maxWidth) {
    let fontSize = 76;
    let label = "";
    context.save();
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    do {
      context.font = `900 ${fontSize}px Quicksand, Outfit, "M PLUS Rounded 1c", sans-serif`;
      label = truncateCanvasText(context, text, maxWidth - 88);
      if (context.measureText(label).width <= maxWidth - 88 || fontSize <= 42) break;
      fontSize -= 2;
    } while (fontSize > 28);
    const baseline = top + fontSize;
    const textWidth = context.measureText(label).width;
    context.lineJoin = "round";
    context.lineWidth = 13;
    context.strokeStyle = "#ffffff";
    context.shadowColor = "rgba(222, 88, 124, .42)";
    context.shadowBlur = 16;
    context.shadowOffsetY = 5;
    context.strokeText(label, centerX, baseline);
    const gradient = context.createLinearGradient(centerX, top, centerX, baseline);
    gradient.addColorStop(0, "#6d465a");
    gradient.addColorStop(.55, "#de587c");
    gradient.addColorStop(1, "#a34a79");
    context.fillStyle = gradient;
    context.fillText(label, centerX, baseline);
    context.shadowColor = "rgba(222, 88, 124, .24)";
    context.shadowBlur = 8;
    context.shadowOffsetY = 3;
    context.restore();
  }

  function loadQrCodeLibrary() {
    if (window.QRCode) return Promise.resolve(window.QRCode);
    if (qrCodeLibPromise) return qrCodeLibPromise;
    qrCodeLibPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = window.setTimeout(() => {
        script.remove();
        reject(new Error("QR library timeout"));
      }, 12000);
      script.src = "https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js";
      script.async = true;
      script.onload = () => {
        window.clearTimeout(timeout);
        if (window.QRCode) resolve(window.QRCode);
        else reject(new Error("QR library missing"));
      };
      script.onerror = () => {
        window.clearTimeout(timeout);
        script.remove();
        reject(new Error("QR library failed"));
      };
      document.head.appendChild(script);
    }).catch((error) => {
      qrCodeLibPromise = null;
      throw error;
    });
    return qrCodeLibPromise;
  }

  async function createMyBiasQrImage(size) {
    try {
      const QRCode = await loadQrCodeLibrary();
      const dataUrl = await QRCode.toDataURL(MYBIAS_SHARE_URL, {
        width: size,
        margin: 1,
        color: { dark: "#2a2430", light: "#ffffff" }
      });
      return loadCanvasImage(dataUrl);
    } catch (error) {
      console.warn("Local QR generation failed, using fallback:", error);
      return loadCanvasImage(`https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(MYBIAS_SHARE_URL)}`);
    }
  }

  function drawSoftBlob(context, x, y, radius, color) {
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }

  function drawHeart(context, x, y, size, color) {
    context.save();
    context.translate(x, y);
    context.scale(size / 24, size / 24);
    context.beginPath();
    context.moveTo(0, 6);
    context.bezierCurveTo(0, 0, -12, 0, -12, 8);
    context.bezierCurveTo(-12, 16, 0, 22, 0, 28);
    context.bezierCurveTo(0, 22, 12, 16, 12, 8);
    context.bezierCurveTo(12, 0, 0, 0, 0, 6);
    context.closePath();
    context.fillStyle = color;
    context.fill();
    context.restore();
  }

  function drawCardImage(context, image, x, y, width, height) {
    // Full-bleed cover with slight zoom crop (matches preview pockets).
    const zoom = 1.06;
    const scale = Math.max(width / image.width, height / image.height) * zoom;
    const drawW = image.width * scale;
    const drawH = image.height * scale;
    const dx = x + (width - drawW) / 2;
    const dy = y + (height - drawH) / 2;
    context.fillStyle = "#ffffff";
    context.fillRect(x, y, width, height);
    context.drawImage(image, dx, dy, drawW, drawH);
  }

  async function drawBinderCard(context, item, x, y, width, height, theme) {
    context.save();
    context.shadowColor = "rgba(222, 88, 124, 0.14)";
    context.shadowBlur = 16;
    context.shadowOffsetY = 5;
    drawRoundedRect(context, x, y, width, height, 22);
    context.fillStyle = "#ffffff";
    context.fill();
    context.restore();

    // No inner white frame: photo fills the pocket edge-to-edge
    const photoX = x;
    const photoY = y;
    const photoW = width;
    const photoH = height;
    const image = item?.image ? await loadCanvasImage(item.image) : null;

    context.save();
    drawRoundedRect(context, photoX, photoY, photoW, photoH, 22);
    context.clip();
    if (image) {
      drawCardImage(context, image, photoX, photoY, photoW, photoH);
    } else if (!item) {
      drawRoundedRect(context, photoX + 1, photoY + 1, photoW - 2, photoH - 2, 21);
      context.fillStyle = "#ffffff";
      context.fill();
      context.strokeStyle = "#f0d7e1";
      context.lineWidth = 1.5;
      context.stroke();
    } else {
      const empty = context.createLinearGradient(photoX, photoY, photoX, photoY + photoH);
      empty.addColorStop(0, "#fff7fb");
      empty.addColorStop(1, "#f3e8ff");
      context.fillStyle = empty;
      context.fillRect(photoX, photoY, photoW, photoH);
      context.fillStyle = "#c4b5d6";
      context.textAlign = "center";
      context.font = "800 28px Quicksand, \"Zen Maru Gothic\", sans-serif";
      context.fillText(item ? "♡" : "＋", x + width / 2, photoY + photoH / 2 - 4);
      context.font = "700 13px \"Zen Maru Gothic\", sans-serif";
      context.fillText(item?.image ? "読み込み失敗" : "空きポケット", x + width / 2, photoY + photoH / 2 + 22);
      context.textAlign = "left";
    }

    context.restore();

    if (item) {
      const status = STATUS_LABELS[item.status] || "譲";
      const badgeColor = item.status === "done" ? "#ef4444" : item.status === "hot" ? "#ec4899" : theme.accent;
      context.font = "800 14px \"Zen Maru Gothic\", sans-serif";
      const badgeWidth = Math.max(46, context.measureText(status).width + 20);
      drawRoundedRect(context, photoX + 8, photoY + 8, badgeWidth, 26, 13);
      context.fillStyle = badgeColor;
      context.fill();
      context.fillStyle = "#ffffff";
      context.fillText(status, photoX + 18, photoY + 26);

      context.font = "800 13px \"Zen Maru Gothic\", sans-serif";
      const qty = `×${Math.max(1, Number(item.qty) || 1)}`;
      const qtyWidth = Math.max(34, context.measureText(qty).width + 16);
      drawRoundedRect(context, photoX + photoW - qtyWidth - 8, photoY + 8, qtyWidth, 26, 13);
      context.fillStyle = "rgba(255,255,255,0.92)";
      context.fill();
      context.fillStyle = "#2a2430";
      context.textAlign = "center";
      context.fillText(qty, photoX + photoW - qtyWidth / 2 - 8, photoY + 26);
      context.textAlign = "left";

      context.fillStyle = "#ffffff";
      context.save();
      context.shadowColor = "rgba(0, 0, 0, .8)";
      context.shadowBlur = 3;
      context.shadowOffsetY = 1;
      const albumName = cleanBinderDisplayTitle(item.albumName || "");
      if (albumName) {
        context.font = "800 11px \"Zen Maru Gothic\", sans-serif";
        context.fillText(
          truncateCanvasText(context, albumName, photoW - 20),
          photoX + 10,
          photoY + photoH - 33
        );
      }
      context.font = "800 15px \"Zen Maru Gothic\", sans-serif";
      context.fillText(
        truncateCanvasText(context, cleanBinderDisplayTitle(item.title) || "トレカ", photoW - 20),
        photoX + 10,
        photoY + photoH - 16
      );
      context.restore();
    }
    return !!(item?.image && !image);
  }

  async function drawGridSection(context, kind, startY, cellWidth, cellHeight, theme, canvasWidth) {
    const title = kind === "give" ? "譲リスト" : "求リスト";
    const entries = currentPageItems(kind);
    const left = 36;
    const gap = 14;

    const pillWidth = 320;
    const pillHeight = 52;
    const pillX = (canvasWidth - pillWidth) / 2;
    const pillGradient = context.createLinearGradient(pillX, startY, pillX + pillWidth, startY + pillHeight);
    if (kind === "give") {
      pillGradient.addColorStop(0, "#f472b6");
      pillGradient.addColorStop(1, "#de587c");
    } else {
      pillGradient.addColorStop(0, "#60a5fa");
      pillGradient.addColorStop(1, "#818cf8");
    }
    context.save();
    context.shadowColor = kind === "give" ? "rgba(222, 88, 124, 0.34)" : "rgba(99, 102, 241, 0.30)";
    context.shadowBlur = 16;
    context.shadowOffsetY = 5;
    drawRoundedRect(context, pillX, startY, pillWidth, pillHeight, pillHeight / 2);
    context.fillStyle = pillGradient;
    context.fill();
    context.shadowColor = "transparent";
    context.strokeStyle = "rgba(255,255,255,0.96)";
    context.lineWidth = 4;
    context.stroke();
    context.fillStyle = "#ffffff";
    context.font = "900 28px \"Zen Maru Gothic\", sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(title, canvasWidth / 2, startY + pillHeight / 2);
    context.restore();

    context.fillStyle = "rgba(42, 36, 48, 0.55)";
    context.font = "700 13px \"Zen Maru Gothic\", sans-serif";
    context.textAlign = "right";
    context.textBaseline = "middle";
    context.fillText(`${data.pages[kind] + 1}P / ${data.lists[kind].filter(Boolean).length}枚`, canvasWidth - left, startY + pillHeight / 2);
    context.textAlign = "left";
    context.textBaseline = "alphabetic";

    const top = startY + 66;
    const groupTitleHeight = 104;
    drawBinderGroupTitle(context, binderHeroGroupLabel(), canvasWidth / 2, top + 2, canvasWidth - 72);
    const pocketTop = top + groupTitleHeight;
    let missingImages = 0;
    for (let index = 0; index < PAGE_SIZE; index++) {
      const row = Math.floor(index / 3);
      const col = index % 3;
      const x = left + col * (cellWidth + gap);
      const y = pocketTop + row * (cellHeight + gap);
      if (await drawBinderCard(context, entries[index] || null, x, y, cellWidth, cellHeight, theme)) missingImages++;
    }
    return { bottom: pocketTop + 3 * cellHeight + 2 * gap, missingImages };
  }

  async function createExportBlob() {
    const combined = data.mode === "combined";
    const width = 1080;
    const sectionLabel = 66;
    const groupTitleHeight = 104;
    const gap = 14;
    const left = 36;
    const gridWidth = width - left * 2;
    const cellWidth = (gridWidth - gap * 2) / 3;
    // Keep trading-card proportions so photos are not square-cropped.
    const cellHeight = cellWidth / CARD_RATIO;
    const sectionHeight = sectionLabel + groupTitleHeight + 3 * cellHeight + 2 * gap;
    const bottomPadding = 24;
    let headerH = 260;
    const heightProbe = Math.ceil(headerH + (combined ? sectionHeight * 2 + 18 : sectionHeight) + bottomPadding);
    const scale = 1.5;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(heightProbe * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("画像キャンバスを作成できません");
    context.scale(scale, scale);
    const theme = THEMES[data.theme] || THEMES.white;

    const background = context.createLinearGradient(0, 0, width, heightProbe);
    background.addColorStop(0, theme.coverA || "#fff5f8");
    background.addColorStop(0.55, theme.background || "#ffffff");
    background.addColorStop(1, theme.panel || "#fffafd");
    context.fillStyle = background;
    context.fillRect(0, 0, width, heightProbe);
    drawSoftBlob(context, 120, 80, 220, "rgba(252, 213, 226, 0.55)");
    drawSoftBlob(context, width - 80, 180, 180, "rgba(184, 168, 232, 0.28)");
    drawSoftBlob(context, 180, heightProbe - 220, 200, "rgba(222, 88, 124, 0.10)");

    const header = await drawExportHeaderLayout(context, width, theme);
    headerH = Math.ceil((header?.bottom || 220) + 12);
    const height = Math.ceil(headerH + (combined ? sectionHeight * 2 + 18 : sectionHeight) + bottomPadding);
    if (height !== heightProbe) {
      // Rebuild on final canvas size so header/grid positions stay correct
      canvas.height = Math.round(height * scale);
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.scale(scale, scale);
      const bg2 = context.createLinearGradient(0, 0, width, height);
      bg2.addColorStop(0, theme.coverA || "#fff5f8");
      bg2.addColorStop(0.55, theme.background || "#ffffff");
      bg2.addColorStop(1, theme.panel || "#fffafd");
      context.fillStyle = bg2;
      context.fillRect(0, 0, width, height);
      drawSoftBlob(context, 120, 80, 220, "rgba(252, 213, 226, 0.55)");
      drawSoftBlob(context, width - 80, 180, 180, "rgba(184, 168, 232, 0.28)");
      drawSoftBlob(context, 180, height - 220, 200, "rgba(222, 88, 124, 0.10)");
      await drawExportHeaderLayout(context, width, theme);
    }

    let missingImages = 0;
    if (combined) {
      missingImages += (await drawGridSection(context, "give", headerH, cellWidth, cellHeight, theme, width)).missingImages;
      missingImages += (await drawGridSection(context, "want", headerH + sectionHeight + 18, cellWidth, cellHeight, theme, width)).missingImages;
    } else {
      missingImages += (await drawGridSection(context, data.mode, headerH, cellWidth, cellHeight, theme, width)).missingImages;
    }

    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve({ blob, missingImages }) : reject(new Error("PNG画像を書き出せませんでした")), "image/png");
    });
  }

  async function lockBinderAfterExport() {
    if (!data) return;
    const alreadyLocked = isBinderLocked();
    if (!alreadyLocked) {
      data.locked = true;
      data.exportedAt = Date.now();
      persist();
      render();
      notify("バインダーを固定しました。以降は編集できません。", "success");
    }
    if (typeof window.publishDigitalBinderCardsToCatalog === "function") {
      try {
        const result = await window.publishDigitalBinderCardsToCatalog(data, { quiet: false });
        if (result && !result.loginRequired) persist();
      } catch (error) {
        console.error("Binder cards could not be published:", error);
        notify("トレカ一覧への公開登録に失敗しました。時間をおいて再出力してください。", "error");
      }
    }
  }

  function openExportConfirmModal() {
    const modal = byId("digital-binder-export-modal");
    if (!modal) return false;
    modal.classList.remove("hidden");
    return true;
  }

  window.closeDigitalBinderExportModal = function () {
    byId("digital-binder-export-modal")?.classList.add("hidden");
  };

  window.confirmDigitalBinderExport = async function () {
    window.closeDigitalBinderExportModal();
    await performDigitalBinderExport({ lockOnSuccess: true });
  };

  async function performDigitalBinderExport({ lockOnSuccess }) {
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
      let exported = false;
      if (shareable) {
        try {
          await navigator.share({
            files: [file],
            title: "MyBias 譲・求リスト",
            text: `${data.title} #トレカ交換 #MyBias`
          });
          exported = true;
          notify("画像を共有しました", "success");
        } catch (error) {
          if (error?.name === "AbortError") return;
          console.error("Binder image share failed:", error);
        }
      }
      if (!exported) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "mybias-binder.png";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        exported = true;
        notify("PNG画像を保存しました", "success");
      }
      if (exported && lockOnSuccess) await lockBinderAfterExport();
    } catch (error) {
      console.error("Digital binder image export failed:", error);
      notify("画像を書き出せませんでした。画像を減らして再度お試しください。", "error");
    }
  }

  window.getActiveDigitalBinderForShare = function () {
    if (!data || viewMode !== "editor" || isWizardActive()) return null;
    try {
      return JSON.parse(JSON.stringify(data));
    } catch (error) {
      return null;
    }
  };

  window.getDigitalBinderShareOwnerName = function () {
    return username();
  };

  window.exportDigitalBinderImage = async function () {
    if (!data) return;
    if (isQuotaLocked()) {
      notify("出品数減少によるロック中のため画像出力できません", "info");
      renderQuotaLockOverlay();
      return;
    }
    if (isExportLocked()) {
      await performDigitalBinderExport({ lockOnSuccess: false });
      return;
    }
    if (!openExportConfirmModal()) {
      const confirmed = typeof window.appConfirm === "function"
        ? await window.appConfirm("出力するとこのバインダーは固定され、以降編集できなくなります。出力しますか？", "出力して固定する", false)
        : window.confirm("出力するとこのバインダーは固定され、以降編集できなくなります。出力しますか？");
      if (!confirmed) return;
      await performDigitalBinderExport({ lockOnSuccess: true });
    }
  };

  byId("digital-binder-quota-lock")?.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-quota-action]");
    if (!button) return;
    const action = button.getAttribute("data-quota-action");
    const host = byId("digital-binder-quota-lock");
    if (action === "list-now") {
      window.goListFromBinderQuotaLock();
      return;
    }
    if (action === "toggle-request") {
      if (host) host.dataset.formOpen = host.dataset.formOpen === "1" ? "0" : "1";
      renderQuotaLockOverlay();
      return;
    }
    if (action === "submit-request") {
      window.submitBinderUnlockRequest();
    }
  });
  byId("digital-binder-grids")?.addEventListener("click", handleGridClick);
  byId("digital-binder-grids")?.addEventListener("keydown", (event) => {
    const badge = event.target.closest?.("[data-action='flip-pocket']");
    if (!badge || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    window.openDigitalBinderFlipViewer(badge.dataset.kind, badge.dataset.id);
  });
  byId("digital-binder-library-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const binderId = button.dataset.id;
    if (button.dataset.action === "open-binder") window.openDigitalBinderById(binderId);
    if (button.dataset.action === "delete-binder") window.deleteDigitalBinderById(binderId);
  });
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
      renderEditorPhotoSlots();
      renderEditorPreview();
    } catch (error) {
      console.error("Binder card photo could not be processed:", error);
      notify("写真を読み込めませんでした", "error");
    }
  });
  byId("digital-binder-card-back-file")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file || !editorDraft) return;
    try {
      editorDraft.item.backImageUrl = await fileToDataUrl(file);
      renderEditorPhotoSlots();
      renderEditorPreview();
    } catch (error) {
      console.error("Binder card back photo could not be processed:", error);
      notify("背面写真を読み込めませんでした", "error");
    }
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest?.("[data-open-digital-binder]");
    if (!trigger) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    window.openDigitalBinderPage();
  });

  byId("digital-binder-wizard")?.addEventListener("click", (event) => {
    const themeBtn = event.target.closest?.("[data-wizard-theme]");
    if (themeBtn && data) {
      const theme = themeBtn.getAttribute("data-wizard-theme");
      if (THEMES[theme]) {
        data.theme = theme;
        persist();
        const page = byId("digital-binder-page");
        if (page) {
          page.style.setProperty("--digital-binder-background", THEMES[theme].background);
          page.style.setProperty("--digital-binder-surface", THEMES[theme].panel);
        }
        renderWizardBody();
      }
      return;
    }
    const modeBtn = event.target.closest?.("[data-wizard-mode]");
    if (modeBtn && data) {
      const mode = modeBtn.getAttribute("data-wizard-mode");
      if (["give", "want", "combined"].includes(mode)) {
        data.mode = mode;
        persist();
        renderWizardBody();
      }
    }
  });

  window.addEventListener("mybias-auth-state-changed", (event) => {
    const user = event.detail?.user || null;
    const nextUid = String(user?.uid || "");
    if (binderSyncUid !== nextUid) {
      binderSyncGeneration += 1;
      binderUnsubscribe?.();
      binderUnsubscribe = null;
      binderSyncUid = "";
      binderSyncingUid = "";
      binderSyncPromise = null;
      libraryMemoryKey = "";
      library = [];
      data = null;
      activeBinderId = "";
      storeKey = "";
      viewMode = "library";
      loadLibrary({ force: true });
      if (byId("digital-binder-page") && !byId("digital-binder-page").classList.contains("hidden")) {
        showLibraryView();
      }
    }
    if (user?.uid) {
      synchronizeDigitalBinders(user);
      return;
    }
  });
  if (window.currentUser?.uid) {
    window.setTimeout(() => synchronizeDigitalBinders(window.currentUser), 0);
  }
})();
