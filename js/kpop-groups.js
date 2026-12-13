(function () {
  "use strict";

  const GROUP_CATEGORIES = [
    {
      label: "ガールズ",
      groups: [
        "ILLIT", "LE SSERAFIM", "aespa", "IVE", "NewJeans", "TWICE",
        "BLACKPINK", "BABYMONSTER", "NMIXX", "ITZY", "Kep1er", "ME:I",
        "IS:SUE", "NiziU", "Hearts2Hearts"
      ]
    },
    {
      label: "ボーイズ",
      groups: [
        "Stray Kids", "SEVENTEEN", "TXT", "ENHYPEN", "BTS", "NCT",
        "RIIZE", "BOYNEXTDOOR", "ZEROBASEONE", "TWS", "&TEAM", "TREASURE",
        "ATEEZ", "THE BOYZ"
      ]
    },
    { label: "その他", groups: ["その他 K-POP"] }
  ];
  const ALL_GROUPS = GROUP_CATEGORIES.flatMap((category) => category.groups);
  const KNOWN_GROUPS = new Set(ALL_GROUPS);
  const FAVORITES_KEY = "kpop-trade-favorite-groups-v1";
  const FAVORITES_UPDATED_KEY = "kpop-trade-favorite-groups-updated-at-v1";
  const ONBOARDING_DONE_KEY = "kpop-trade-group-onboarding-done-v1";
  const FILTER_KEY = "kpop-trade-active-group-filter-v1";
  const CATALOG_GROUP_KEY = "kpop-trade-last-catalog-group-v1";
  const GROUP_MEMBERS = {
    ILLIT: ["ユナ", "ミンジュ", "モカ", "ウォンヒ", "イロハ"],
    Hearts2Hearts: ["ジウ", "カルメン", "ユハ", "ステラ", "ジュウン", "エイナ", "イアン", "イェオン"],
    "LE SSERAFIM": ["サクラ", "チェウォン", "ユンジン", "カズハ", "ウンチェ"],
    aespa: ["カリナ", "ジゼル", "ウィンター", "ニンニン"],
    IVE: ["ユジン", "ガウル", "レイ", "ウォニョン", "リズ", "イソ"],
    NewJeans: ["ミンジ", "ハニ", "ダニエル", "ヘリン", "ヘイン"],
    TWICE: ["ナヨン", "ジョンヨン", "モモ", "サナ", "ジヒョ", "ミナ", "ダヒョン", "チェヨン", "ツウィ"],
    "Stray Kids": ["バンチャン", "リノ", "チャンビン", "ヒョンジン", "ハン", "フィリックス", "スンミン", "アイエン"],
    SEVENTEEN: ["エスクプス", "ジョンハン", "ジョシュア", "ジュン", "ホシ", "ウォヌ", "ウジ", "ディエイト", "ミンギュ", "ドギョム", "スングァン", "バーノン", "ディノ"],
    TXT: ["スビン", "ヨンジュン", "ボムギュ", "テヒョン", "ヒュニンカイ"],
    ENHYPEN: ["ジョンウォン", "ヒスン", "ジェイ", "ジェイク", "ソンフン", "ソヌ", "ニキ"],
    BTS: ["RM", "JIN", "SUGA", "J-HOPE", "JIMIN", "V", "JUNG KOOK"],
    NCT: ["ジャニー", "テヨン", "ユウタ", "クン", "ドヨン", "テン", "ジェヒョン", "ウィンウィン", "ジョンウ", "マーク", "シャオジュン", "ヘンドリー", "ロンジュン", "ジェノ", "ヘチャン", "ジェミン", "ヤンヤン", "チェンル", "チソン", "シオン", "リク", "ユウシ", "ジェヒ", "リョウ", "サクヤ"],
    RIIZE: ["ショウタロウ", "ウンソク", "ソンチャン", "ウォンビン", "ソヒ", "アントン"],
    BOYNEXTDOOR: ["ソンホ", "リウ", "ジェヒョン", "テサン", "イハン", "ウンハク"],
    ZEROBASEONE: ["ハンビン", "ジウン", "ジャンハオ", "マシュー", "テレ", "リッキー", "ギュビン", "ゴヌク", "ユジン"],
    TWS: ["シニュ", "ドフン", "ヨンジェ", "ハンジン", "ジフン", "ギョンミン"],
    "&TEAM": ["EJ", "FUMA", "K", "NICHOLAS", "YUMA", "JO", "HARUA", "TAKI", "MAKI"],
    TREASURE: ["ヒョンソク", "ジフン", "ヨシ", "ジュンギュ", "ジェヒョク", "アサヒ", "ドヨン", "ハルト", "ジョンウ", "ジョンファン"],
    ATEEZ: ["ホンジュン", "ソンファ", "ユンホ", "ヨサン", "サン", "ミンギ", "ウヨン", "ジョンホ"],
    "THE BOYZ": ["サンヨン", "ジェイコブ", "ヨンフン", "ヒョンジェ", "ジュヨン", "ケビン", "ニュー", "キュー", "ソヌ", "エリック"],
    BLACKPINK: ["ジス", "ジェニー", "ロゼ", "リサ"],
    BABYMONSTER: ["ルカ", "ファリタ", "アサ", "アヒョン", "ラミ", "ロラ", "チキータ"],
    NMIXX: ["リリー", "ヘウォン", "ソリュン", "ベイ", "ジウ", "ギュジン"],
    ITZY: ["イェジ", "リア", "リュジン", "チェリョン", "ユナ"],
    Kep1er: ["ユジン", "シャオティン", "チェヒョン", "ダヨン", "ヒカル", "ヒュニンバヒエ", "ヨンウン"],
    "ME:I": ["MOMONA", "RAN", "COCORO", "MIU", "清水恵子", "山本すず", "佐々木心菜", "村上璃杏", "AYANE", "石井蘭", "海老原鼓"],
    "IS:SUE": ["NANO", "RINO", "YUUKI", "RIN"],
    NiziU: ["MAKO", "RIO", "MAYA", "RIKU", "AYAKA", "MAYUKA", "RIMA", "MIIHI", "NINA"]
  };
  const MEMBER_ALIASES = {
    ILLIT: { "ウォニ": "ウォンヒ", Wonhee: "ウォンヒ" }
  };
  let draftFavorites = [];
  let isFirstVisit = false;
  let lastAddedFavorite = "";
  let returnHomeAfterSave = false;
  const MAX_FAVORITES = 1;

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function canonicalGroup(value) {
    const group = String(value || "").trim();
    if (!group || group === "指定なし" || group === "すべて") return "";
    const aliased = group === "その他" ? "その他 K-POP" : group;
    return ALL_GROUPS.find((item) => item.toLowerCase() === aliased.toLowerCase()) || aliased;
  }

  function normalizeGroup(value) {
    return canonicalGroup(value) || "ILLIT";
  }

  function groupsEqual(left, right) {
    const a = String(left || "").trim() === "すべて" ? "すべて" : (canonicalGroup(left) || "ILLIT");
    const b = String(right || "").trim() === "すべて" ? "すべて" : (canonicalGroup(right) || "ILLIT");
    return a.toLowerCase() === b.toLowerCase();
  }

  function postGroup(post) {
    const explicit = canonicalGroup(post?.kpopGroup);
    if (explicit) return explicit;
    const favorites = getFavorites();
    for (const value of [post?.group, post?.groupId, post?.groupName, post?.kpop_group]) {
      const canonical = canonicalGroup(value);
      if (canonical && (KNOWN_GROUPS.has(canonical) || favorites.includes(canonical))) return canonical;
    }
    return "ILLIT";
  }

  function postMatchesGroup(post, selected) {
    if (!selected || selected === "すべて") return true;
    return groupsEqual(postGroup(post), selected);
  }

  function rememberCatalogGroup(group) {
    const selected = canonicalGroup(group);
    if (!selected) return;
    try { localStorage.setItem(CATALOG_GROUP_KEY, selected); } catch (error) {}
  }

  function getCatalogGroup() {
    const active = getActiveFilter();
    if (active && active !== "すべて") return normalizeGroup(active);
    try {
      const saved = localStorage.getItem(CATALOG_GROUP_KEY);
      if (saved) return normalizeGroup(saved);
    } catch (error) {}
    return getInitialGroup();
  }

  function normalizeMember(group, value) {
    const member = String(value || "").trim();
    return MEMBER_ALIASES[normalizeGroup(group)]?.[member] || member;
  }

  // バインダー／メンバー選択に出してはいけない「グループショット・カテゴリ名・全員」系
  function isNonPersonMemberName(value) {
    const raw = String(value || "").normalize("NFKC").trim();
    if (!raw) return true;
    const head = raw.split(/[ (（]/)[0].trim();
    const compact = head.toLocaleLowerCase().replace(/[\s_\-・･./]/g, "");
    if (!compact) return true;
    if (/^ot\d+$/i.test(compact)) return true; // OT5 / OT4 など
    if (compact.startsWith("トレーディング") || compact.startsWith("trading")) return true;
    const blocked = new Set([
      "ot5",
      "all",
      "全員",
      "グループ",
      "group",
      "groups",
      "指定なし",
      "トレーディングカード",
      "tradingcard",
      "登録カード",
      "未分類",
      "その他",
      "その他仮",
      "その他特典"
    ]);
    return blocked.has(compact) || blocked.has(head.toLocaleLowerCase());
  }

  function validGroup(value) {
    const group = String(value || "").trim();
    return group && group !== "すべて" && group.length <= 40;
  }

  function getFavorites() {
    try {
      const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "null");
      if (!Array.isArray(saved)) return [];
      return [...new Set(saved.map((group) => String(group || "").trim()).filter(validGroup))].slice(0, MAX_FAVORITES);
    } catch (error) {
      console.error("Favorite K-pop groups could not be loaded:", error);
      return [];
    }
  }

  function getChoices(extraGroup) {
    const favorites = getFavorites();
    const extra = String(extraGroup || "").trim();
    return [...new Set([...favorites.filter((group) => !KNOWN_GROUPS.has(group)), ...ALL_GROUPS, ...(extra && !KNOWN_GROUPS.has(extra) ? [extra] : [])])];
  }

  function getInitialGroup() {
    return getFavorites()[0] || "ILLIT";
  }

  function getActiveFilter() {
    try {
      const saved = String(localStorage.getItem(FILTER_KEY) || "");
      if (saved === "すべて" || getChoices().includes(saved)) return saved;
    } catch (error) {
      console.error("Active group filter could not be loaded:", error);
    }
    return getFavorites()[0] || "すべて";
  }

  function chooseActiveFavorite(favorites) {
    if (favorites.length === 1) return favorites[0];
    if (lastAddedFavorite && (favorites.includes(lastAddedFavorite) || KNOWN_GROUPS.has(lastAddedFavorite))) return lastAddedFavorite;
    try {
      const saved = String(localStorage.getItem(FILTER_KEY) || "");
      if (saved === "すべて") return "すべて";
      const normalized = saved ? normalizeGroup(saved) : "";
      if (normalized && (favorites.includes(normalized) || KNOWN_GROUPS.has(normalized) || getChoices(normalized).includes(normalized))) return normalized;
    } catch (error) {}
    return favorites[0] || "すべて";
  }

  function setActiveFilter(group) {
    const selected = group === "すべて" ? "すべて" : normalizeGroup(group);
    if (selected !== "すべて" && !getChoices(selected).includes(selected)) return;
    if (window.__kpopFilterApplied === selected && getActiveFilter() === selected) {
      renderHomeTabs();
      return;
    }
    try {
      localStorage.setItem(FILTER_KEY, selected);
      if (selected !== "すべて") rememberCatalogGroup(selected);
    } catch (error) {
      console.error("Active group filter could not be saved:", error);
      window.showToast?.("グループ絞り込みを保存できませんでした", "error");
      return;
    }
    window.__kpopFilterApplied = selected;
    renderHomeTabs();
    if (selected !== "すべて") syncGroupSelects(selected, true);
    window.dispatchEvent(new CustomEvent("kpop-group-filter-change", { detail: { group: selected } }));
  }

  function renderHomeTabs() {
    renderMyPageFavorites();
    const host = document.getElementById("kpop-group-filter-tabs");
    if (!host) return;
    const favorites = getFavorites();
    const order = [...favorites, "すべて", ...ALL_GROUPS.filter((group) => !favorites.includes(group))];
    const active = getActiveFilter();
    host.innerHTML = [...new Set(order)].map((group) =>
      `<button type="button" class="kpop-group-chip${group === active ? " is-active" : ""}" data-kpop-group-filter="${escapeHtml(group)}" aria-pressed="${group === active}" onclick="window.setHomeKpopGroupFilter && window.setHomeKpopGroupFilter(this.getAttribute('data-kpop-group-filter'))">${escapeHtml(group)}</button>`
    ).join("");
  }

  function renderPreferenceGroups() {
    const host = document.getElementById("kpop-group-preference-list");
    if (!host) return;
    host.innerHTML = GROUP_CATEGORIES.map((category) => `
      <section class="kpop-group-category">
        <h3>${escapeHtml(category.label)}</h3>
        <div class="kpop-group-options">
          ${category.groups.map((group) => {
            const selected = draftFavorites.includes(group);
            return `<button type="button" class="kpop-group-option${selected ? " is-selected" : ""}" data-kpop-pref-group="${escapeHtml(group)}" aria-pressed="${selected}">${escapeHtml(group)}</button>`;
          }).join("")}
        </div>
      </section>
    `).join("") + draftFavorites.filter((group) => !KNOWN_GROUPS.has(group)).map((group) =>
      `<button type="button" class="kpop-group-option is-selected" data-kpop-pref-group="${escapeHtml(group)}" aria-pressed="true">${escapeHtml(group)} ×</button>`
    ).join("");
  }

  function renderGroupOptions(selectedGroup) {
    const selected = normalizeGroup(selectedGroup);
    const groups = getChoices(selected);
    return groups.map((group) =>
      `<option value="${escapeHtml(group)}"${group === selected ? " selected" : ""}>${escapeHtml(group)}</option>`
    ).join("");
  }

  function syncGroupSelects(preferredGroup, forcePreferred) {
    const preferred = normalizeGroup(preferredGroup || getInitialGroup());
    document.querySelectorAll("[data-kpop-group-select]").forEach((select) => {
      const current = select.value;
      const selected = !forcePreferred && getChoices().includes(current) ? current : preferred;
      select.innerHTML = renderGroupOptions(selected);
      if (!forcePreferred && getChoices().includes(current)) select.value = current;
      else select.value = preferred;
      syncMemberSelect(select);
    });
  }

  function formatListingMember(baseName, englishName) {
    const base = String(baseName || "").trim();
    const english = String(englishName || "").trim();
    if (/[（(].*[）)]\s*$/.test(base)) return base;
    return english ? `${base} (${english})` : base;
  }

  const ILLIT_LISTING_MEMBERS = [
    ["ウォニ", "Wonhee"],
    ["ミンジュ", "Minju"],
    ["イロハ", "Iroha"],
    ["モカ", "Moka"],
    ["ユナ", "Yuna"]
  ].map(([base, english]) => formatListingMember(base, english));

  function memberHead(value) {
    return String(value || "").split(/[ (（]/)[0].trim();
  }

  function sameMember(group, left, right) {
    const a = String(left || "").trim();
    const b = String(right || "").trim();
    if (!a || !b) return false;
    if (a === b) return true;
    const ah = memberHead(a);
    const bh = memberHead(b);
    if (ah && ah === bh) return true;
    const na = normalizeMember(group, ah);
    const nb = normalizeMember(group, bh);
    return !!(na && nb && na === nb);
  }

  function listingMembersForGroup(group) {
    if (group === "ILLIT") return ILLIT_LISTING_MEMBERS.slice();
    return (window.getKpopGroupMembers?.(group) || GROUP_MEMBERS[group] || []).slice();
  }

  function isActualSellListing() {
    const modal = document.getElementById("post-modal");
    return !!(modal && modal.classList.contains("post-modal--actual-sell"));
  }

  function syncMemberSelect(groupSelect, options) {
    const targetId = groupSelect && groupSelect.dataset && groupSelect.dataset.kpopMemberTarget;
    const memberSelect = targetId && document.getElementById(targetId);
    if (!memberSelect) return;
    // 売却フォームの「トレーディングカード」は、グループ変更では上書きしない。
    // 出品画面を開くときは preferFirstMember で明示的に組み直す。
    if (memberSelect.id === "input-member" && isActualSellListing() && !(options && options.preferFirstMember)) return;
    const group = normalizeGroup(groupSelect.value);
    const members = listingMembersForGroup(group);
    const preferFirst = !!(options && options.preferFirstMember);
    const previous = preferFirst ? "" : String(memberSelect.value || "");
    memberSelect.replaceChildren();
    if (memberSelect.id === "input-member") memberSelect.add(new Option("必須", ""));
    members.forEach((member) => memberSelect.add(new Option(member, member)));
    memberSelect.add(new Option("指定なし", "指定なし"));
    let next = "";
    if (previous && [...memberSelect.options].some((option) => option.value === previous)) {
      next = previous;
    } else if (previous) {
      const hit = [...memberSelect.options].find((option) => sameMember(group, option.value, previous));
      if (hit) next = hit.value;
    }
    if (!next) {
      next = preferFirst ? (members[0] || "指定なし") : "指定なし";
    }
    memberSelect.value = next;
    memberSelect.classList.toggle("is-placeholder", !memberSelect.value);
  }

  function openPreferences(initial) {
    const modal = document.getElementById("kpop-group-onboarding");
    if (!modal) return;
    const manual = initial !== true;
    isFirstVisit = !manual && !onboardingCompleted();
    const accountPage = document.getElementById("account-settings-page");
    const accountOpen = Boolean(
      accountPage &&
      !accountPage.classList.contains("hidden") &&
      accountPage.getAttribute("aria-hidden") !== "true" &&
      accountPage.style.display !== "none"
    );
    returnHomeAfterSave = Boolean(manual && accountOpen);
    draftFavorites = isFirstVisit ? [] : getFavorites().slice(0, MAX_FAVORITES);
    lastAddedFavorite = "";
    const title = document.getElementById("kpop-group-onboarding-title");
    const saveBtn = document.getElementById("kpop-group-save");
    const skipBtn = document.getElementById("kpop-group-save-skip");
    if (title) title.textContent = "グループを選択";
    if (saveBtn) saveBtn.textContent = isFirstVisit ? "はじめる" : "保存する";
    if (skipBtn) skipBtn.hidden = !isFirstVisit;
    renderPreferenceGroups();
    if (modal.parentElement !== document.body) document.body.appendChild(modal);
    modal.style.setProperty("position", "fixed", "important");
    modal.style.setProperty("inset", "0", "important");
    modal.style.setProperty("z-index", "2147483647", "important");
    modal.hidden = false;
    modal.classList.remove("hidden");
    modal.style.setProperty("display", "flex", "important");
    document.body.classList.add("kpop-group-preferences-open");
  }

  function hidePreferences() {
    const modal = document.getElementById("kpop-group-onboarding");
    modal?.classList.add("hidden");
    modal?.style.removeProperty("display");
    document.body.classList.remove("kpop-group-preferences-open");
  }

  function closePreferences() {
    if (isFirstVisit) return;
    returnHomeAfterSave = false;
    hidePreferences();
  }

  function refreshGroupViews(active, favorites) {
    window.__kpopFilterApplied = active;
    renderHomeTabs();
    syncGroupSelects(active === "すべて" ? (favorites[0] || "ILLIT") : active, active !== "すべて");
    window.dispatchEvent(new CustomEvent("kpop-groups-updated", { detail: { favorites } }));
    window.dispatchEvent(new CustomEvent("kpop-group-filter-change", { detail: { group: active } }));
    try { window.applyKpopGroupSelection?.(active); } catch (error) {}
    try {
      if (typeof window.loadPosts === "function") window.loadPosts(true);
      else if (typeof window.renderPosts === "function") window.renderPosts();
    } catch (error) {}
  }

  function savePreferences(skipSelection) {
    if (skipSelection) draftFavorites = [];
    const favorites = [...new Set(draftFavorites.filter(validGroup))].slice(0, MAX_FAVORITES);
    const active = chooseActiveFavorite(favorites);
    const savedAt = Date.now();
    const goHome = returnHomeAfterSave;
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
      localStorage.setItem(FAVORITES_UPDATED_KEY, String(savedAt));
      localStorage.setItem(ONBOARDING_DONE_KEY, "1");
      localStorage.setItem(FILTER_KEY, active);
      if (active !== "すべて") rememberCatalogGroup(active);
    } catch (error) {
      console.error("Favorite K-pop groups could not be saved:", error);
      window.showToast?.("推しグループを保存できませんでした。ブラウザの保存設定をご確認ください。", "error");
      return;
    }
    isFirstVisit = false;
    lastAddedFavorite = "";
    returnHomeAfterSave = false;
    hidePreferences();
    syncFavoritesToAccount(favorites, savedAt);
    if (goHome) {
      try { window.closeAccountSettings?.(); } catch (error) {}
      try { window.switchTab?.("home"); } catch (error) {}
      window.setTimeout(() => refreshGroupViews(active, favorites), 0);
    } else {
      refreshGroupViews(active, favorites);
    }
  }

  window.KPOP_GROUP_CATEGORIES = GROUP_CATEGORIES;
  window.KPOP_GROUPS = ALL_GROUPS;
  window.KPOP_GROUP_MEMBERS = GROUP_MEMBERS;
  window.getFavoriteKpopGroups = getFavorites;
  window.getKpopGroupChoices = getChoices;
  window.getKpopGroupOptionsHtml = renderGroupOptions;
  window.getInitialKpopGroup = getInitialGroup;
  window.getActiveKpopGroupFilter = getActiveFilter;
  window.normalizeKpopGroup = normalizeGroup;
  window.normalizeKpopMember = normalizeMember;
  window.getKpopPostGroup = postGroup;
  window.postMatchesKpopGroup = postMatchesGroup;
  window.kpopGroupsEqual = groupsEqual;
  window.getKpopCatalogGroup = getCatalogGroup;
  window.isNonPersonKpopMember = isNonPersonMemberName;
  window.getKpopGroupMembers = (group) => {
    const normalizedGroup = normalizeGroup(group);
    // ILLIT は正規5人のみ（カタログ OT5 / 出品の「トレーディングカード」を名簿に混ぜない）
    if (normalizedGroup === "ILLIT") {
      return [...(GROUP_MEMBERS.ILLIT || [])];
    }
    const members = [...(GROUP_MEMBERS[normalizedGroup] || [])]
      .filter((member) => !isNonPersonMemberName(member));
    const seen = new Set(members.map((member) => String(member).trim().toLocaleLowerCase()).filter(Boolean));
    const addMember = (rawMember) => {
      const name = normalizeMember(normalizedGroup, String(rawMember || "").replace(/\s*[（(].*$/, "").trim());
      const key = String(name || "").trim().toLocaleLowerCase();
      if (!key || seen.has(key) || isNonPersonMemberName(name)) return;
      seen.add(key);
      members.push(name);
    };
    const matchesGroup = (entry) => {
      const candidate = entry?.kpopGroup || entry?.groupId || entry?.group || entry?.groupName || entry?.kpop_group;
      return candidate && normalizeGroup(candidate).toLocaleLowerCase() === normalizedGroup.toLocaleLowerCase();
    };
    const sources = [
      window.allPosts,
      window.__sharedAllPosts,
      window.getCachedCatalogMemberCards?.(normalizedGroup)
    ];
    sources.forEach((source) => {
      if (!Array.isArray(source)) return;
      source.forEach((entry) => {
        if (matchesGroup(entry)) addMember(entry.member);
      });
    });
    return members;
  };
  window.syncKpopMemberSelect = syncMemberSelect;
  window.setHomeKpopGroupFilter = setActiveFilter;
  window.openKpopGroupPreferences = () => openPreferences(false);
  window.closeKpopGroupPreferences = closePreferences;
  window.saveKpopGroupPreferences = savePreferences;
  window.toggleKpopGroupPreference = function (group) {
    const selected = normalizeGroup(group);
    if (draftFavorites.includes(selected)) {
      draftFavorites = [];
      lastAddedFavorite = "";
    } else {
      draftFavorites = [selected];
      lastAddedFavorite = selected;
    }
    renderPreferenceGroups();
  };
  window.toggleKpopGroupFavorite = function (group) {
    const selected = canonicalGroup(group);
    if (!validGroup(selected)) return getFavorites();
    const wasFavorite = getFavorites().includes(selected);
    const favorites = wasFavorite ? [] : [selected];
    const savedAt = Date.now();
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
      localStorage.setItem(FAVORITES_UPDATED_KEY, String(savedAt));
      localStorage.setItem(ONBOARDING_DONE_KEY, "1");
    } catch (error) {
      console.error("Favorite K-pop group could not be saved:", error);
      window.showToast?.("お気に入りグループを保存できませんでした。", "error");
      return getFavorites();
    }
    draftFavorites = favorites.slice();
    lastAddedFavorite = wasFavorite ? "" : selected;
    isFirstVisit = false;
    renderHomeTabs();
    window.dispatchEvent(new CustomEvent("kpop-groups-updated", { detail: { favorites } }));
    syncFavoritesToAccount(favorites, savedAt);
    return favorites;
  };
  window.addKpopCustomGroupPreference = function () {
    const input = document.getElementById("kpop-custom-group-input");
    const group = String(input?.value || "").trim().slice(0, 40);
    if (!group) return;
    draftFavorites = [group];
    lastAddedFavorite = normalizeGroup(group);
    if (input) input.value = "";
    renderPreferenceGroups();
  };

  function bindEvents() {
    document.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-kpop-group-filter]") : null;
      if (!button) return;
      setActiveFilter(button.getAttribute("data-kpop-group-filter") || "");
    }, true);
    document.getElementById("kpop-group-preference-list")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-kpop-pref-group]");
      if (button) window.toggleKpopGroupPreference(button.dataset.kpopPrefGroup);
    });
    document.getElementById("kpop-custom-group-add")?.addEventListener("click", window.addKpopCustomGroupPreference);
    document.querySelectorAll("[data-kpop-group-select]").forEach((select) => {
      select.addEventListener("change", () => syncMemberSelect(select));
    });
    document.getElementById("kpop-custom-group-input")?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        window.addKpopCustomGroupPreference();
      }
    });
    document.getElementById("kpop-group-onboarding")?.addEventListener("click", (event) => {
      if (event.target.id === "kpop-group-onboarding" && !isFirstVisit) closePreferences();
    });
    renderHomeTabs();
    const bootGroup = getActiveFilter();
    syncGroupSelects(bootGroup === "すべて" ? getCatalogGroup() : bootGroup, bootGroup !== "すべて");
    window.addEventListener("kpop-groups-updated", () => syncGroupSelects());
    window.addEventListener("kpop-auth-gate-passed", () => {
      gatePassed = true;
      enqueueReconcile(true);
    });
    watchAccountSync();
    window.setTimeout(() => {
      if (gatePassed) return;
      const gate = document.getElementById("guest-login-screen");
      if (gate && !gate.hidden) return;
      gatePassed = true;
      enqueueReconcile(true);
    }, 8000);
  }

  function hasSavedChoice() {
    try { return localStorage.getItem(FAVORITES_KEY) !== null; }
    catch (error) { return false; }
  }

  function onboardingCompleted() {
    try {
      if (localStorage.getItem(ONBOARDING_DONE_KEY) === "1") return true;
      if (localStorage.getItem(FAVORITES_KEY) !== null) {
        localStorage.setItem(ONBOARDING_DONE_KEY, "1");
        return true;
      }
    } catch (error) {}
    return false;
  }

  function renderMyPageFavorites() {
    const label = document.getElementById("mypage-favorite-groups-label");
    if (!label) return;
    const favorites = getFavorites();
    if (!onboardingCompleted()) {
      label.textContent = "タップして選択";
      return;
    }
    label.textContent = favorites.length ? favorites.join("、") : "未選択";
  }

  function localUpdatedAt() {
    try {
      const value = Number(localStorage.getItem(FAVORITES_UPDATED_KEY) || 0);
      return Number.isFinite(value) ? value : 0;
    } catch (error) {
      return 0;
    }
  }

  function sanitizeFavorites(list) {
    if (!Array.isArray(list)) return [];
    return [...new Set(list.map((group) => String(group || "").trim()).filter(validGroup))].slice(0, MAX_FAVORITES);
  }

  function applySavedFavorites(favorites, savedAt) {
    const active = chooseActiveFavorite(favorites);
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
    localStorage.setItem(FAVORITES_UPDATED_KEY, String(savedAt || Date.now()));
    localStorage.setItem(ONBOARDING_DONE_KEY, "1");
    localStorage.setItem(FILTER_KEY, active);
    if (active !== "すべて") rememberCatalogGroup(active);
    window.__kpopFilterApplied = active;
    renderHomeTabs();
    syncGroupSelects(active === "すべて" ? (favorites[0] || "ILLIT") : active, active !== "すべて");
    window.dispatchEvent(new CustomEvent("kpop-groups-updated", { detail: { favorites } }));
    window.dispatchEvent(new CustomEvent("kpop-group-filter-change", { detail: { group: active } }));
  }

  function dismissAutoOnboardingIfSaved() {
    if (!onboardingCompleted() || !isFirstVisit) return;
    isFirstVisit = false;
    hidePreferences();
  }

  function maybeShowOnboarding() {
    if (!gatePassed || onboardingCompleted()) {
      dismissAutoOnboardingIfSaved();
      return;
    }
    const gate = document.getElementById("guest-login-screen");
    if (gate && !gate.hidden) return;
    if (document.documentElement.classList.contains("guest-login-open")) return;
    const modal = document.getElementById("kpop-group-onboarding");
    if (modal && !modal.classList.contains("hidden")) return;
    openPreferences(true);
  }

  async function firebaseRefs() {
    const appMod = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js");
    const authMod = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js");
    const fsMod = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js");
    const apps = appMod.getApps();
    if (!apps.length) return null;
    const app = apps[0];
    return {
      auth: authMod.getAuth(app),
      db: (window.db) || fsMod.getFirestore(app),
      doc: fsMod.doc,
      getDoc: fsMod.getDoc,
      setDoc: fsMod.setDoc,
      serverTimestamp: fsMod.serverTimestamp,
      onAuthStateChanged: authMod.onAuthStateChanged
    };
  }

  async function waitForFirebase(maxTries) {
    for (let attempt = 0; attempt < maxTries; attempt += 1) {
      try {
        const refs = await firebaseRefs();
        if (refs) return refs;
      } catch (error) {}
      await new Promise((resolve) => window.setTimeout(resolve, 200));
    }
    return null;
  }

  function currentAuthUser(refs) {
    if (refs.auth.currentUser) return Promise.resolve(refs.auth.currentUser);
    return new Promise((resolve) => {
      let settled = false;
      const unsub = refs.onAuthStateChanged(refs.auth, (user) => {
        if (settled) return;
        settled = true;
        unsub();
        resolve(user || null);
      });
      window.setTimeout(() => {
        if (settled) return;
        settled = true;
        try { unsub(); } catch (error) {}
        resolve(refs.auth.currentUser || null);
      }, 4000);
    });
  }

  async function readAccountFavorites(refs, user) {
    // subscribeUserData 済みのメモリ／キャッシュがあれば追加 getDoc を避ける
    try {
      const live = window.userData || null;
      const liveDoc = live && live.firestoreDocument && typeof live.firestoreDocument === "object"
        ? live.firestoreDocument
        : live;
      if (liveDoc && Object.prototype.hasOwnProperty.call(liveDoc, "favoriteGroups")
          && Array.isArray(liveDoc.favoriteGroups)
          && window.currentUser?.uid === user.uid) {
        const timestamp = liveDoc.favoriteGroupsUpdatedAt;
        const remoteTs = timestamp && typeof timestamp.toMillis === "function"
          ? timestamp.toMillis()
          : (typeof timestamp === "number" ? timestamp : 0);
        return { favorites: sanitizeFavorites(liveDoc.favoriteGroups), updatedAt: remoteTs };
      }
    } catch (_) {}
    const snap = await refs.getDoc(refs.doc(refs.db, "users", user.uid));
    if (!snap.exists()) return null;
    const data = snap.data() || {};
    if (!Object.prototype.hasOwnProperty.call(data, "favoriteGroups") || !Array.isArray(data.favoriteGroups)) return null;
    const timestamp = data.favoriteGroupsUpdatedAt;
    const remoteTs = timestamp && typeof timestamp.toMillis === "function"
      ? timestamp.toMillis()
      : (typeof timestamp === "number" ? timestamp : 0);
    return { favorites: sanitizeFavorites(data.favoriteGroups), updatedAt: remoteTs };
  }

  async function writeAccountFavorites(refs, user, favorites) {
    await refs.setDoc(refs.doc(refs.db, "users", user.uid), {
      favoriteGroups: favorites,
      favoriteGroupsUpdatedAt: refs.serverTimestamp()
    }, { merge: true });
  }

  async function syncFavoritesToAccount(favorites) {
    try {
      const refs = await waitForFirebase(20);
      if (!refs) return;
      const user = refs.auth.currentUser;
      if (!user) return;
      await writeAccountFavorites(refs, user, favorites);
    } catch (error) {
      console.error("Favorite K-pop groups could not be synced to the account:", error);
    }
  }

  async function reconcileWithAccount() {
    const refs = await waitForFirebase(30);
    if (!refs) return;
    const user = await currentAuthUser(refs);
    if (!user) return;
    const remote = await readAccountFavorites(refs, user);
    const localExists = hasSavedChoice();
    const localTs = localUpdatedAt();
    if (!localExists && remote) {
      applySavedFavorites(remote.favorites, remote.updatedAt || Date.now());
      return;
    }
    if (localExists && !remote) {
      await writeAccountFavorites(refs, user, getFavorites());
      if (!localTs) localStorage.setItem(FAVORITES_UPDATED_KEY, String(Date.now()));
      return;
    }
    if (localExists && remote) {
      if (localTs > remote.updatedAt) {
        await writeAccountFavorites(refs, user, getFavorites());
        return;
      }
      if (remote.updatedAt > localTs) {
        applySavedFavorites(remote.favorites, remote.updatedAt);
        return;
      }
      await writeAccountFavorites(refs, user, getFavorites());
    }
  }

  let gatePassed = false;
  let reconcileQueue = Promise.resolve();
  let accountWatchStarted = false;

  function enqueueReconcile(showIfNeeded) {
    reconcileQueue = reconcileQueue
      .then(() => reconcileWithAccount())
      .catch((error) => {
        console.error("Favorite K-pop groups could not be reconciled:", error);
      })
      .then(() => {
        if (showIfNeeded) maybeShowOnboarding();
        else dismissAutoOnboardingIfSaved();
      });
  }

  function watchAccountSync() {
    if (accountWatchStarted) return;
    accountWatchStarted = true;
    waitForFirebase(40).then((refs) => {
      if (!refs) return;
      refs.onAuthStateChanged(refs.auth, (user) => {
        if (!gatePassed) return;
        enqueueReconcile(Boolean(user) && !onboardingCompleted());
      });
    }).catch((error) => {
      console.error("Favorite K-pop group account sync could not start:", error);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindEvents, { once: true });
  } else {
    bindEvents();
  }
})();
