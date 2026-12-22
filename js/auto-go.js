
(function() {
  const PRESET_4 = ["ウォンヒ (Wonhee)", "ミンジュ (Minju)", "モカ (Moka)", "ユナ (Yuna)"];
  const PRESET_5 = ["ウォンヒ (Wonhee)", "ミンジュ (Minju)", "モカ (Moka)", "イロハ (Iroha)", "ユナ (Yuna)"];

  const initialAutoGoParams = new URLSearchParams(location.search);
  let activePoolId = initialAutoGoParams.get("goId") || initialAutoGoParams.get("pool") || "";
  let requestedPoolId = initialAutoGoParams.get("goId") || initialAutoGoParams.get("pool") || "";
  let allPools = [];
  const POOLS_CACHE_KEY = "kpop_trade_auto_go_pools_v1";
  let poolsHaveLoaded = false;
  let poolsHaveLocalCache = false;
  let isAutoGoLoading = false;
  let autoGoLoadTimeout = null;
  let currentPoolData = null;
  let currentEntryData = null;
  let currentPrimaryEntry = null;
  let activeEntryId = "";
  let currentUserQueryEntries = [];
  let currentUserEntries = [];
  const pendingAutoGoRevealUpdates = new Map();
  let currentEntries = [];
  let userCampaignEntries = [];
  let userCampaignPools = {};
  let poolSelectionByUser = !!requestedPoolId;
  let unsubPoolsList = null;
  let unsubPool = null;
  let unsubAutoGoLotterySettings = null;
  let autoGoLotterySettings = { isActive: false, prizeTitle: "", targetMode: "all_active", poolIds: [] };
  let purchaseSubmitting = false;
  let arrivalSubmitting = false;
  let delaySubmitting = false;
  let receiptSubmitting = false;
  let shipmentSubmitting = false;
  let pendingShipmentPreview = null;
  let shippingPhotoPreviewUrl = "";

  window.__agTriggeredClosePools = window.__agTriggeredClosePools || {};
window.triggerAutoGoRecruitmentCloseIfNeeded = function(poolId, poolData) {
  if (!poolId || !poolData) return;
  if (window.__agTriggeredClosePools[poolId]) return;
  const endMs = poolData.recruitEndAt ? agTimeMs(poolData.recruitEndAt) : 0;
  const ended = !!(poolData.recruitmentClosedAt || (endMs > 0 && endMs <= Date.now()));
  if (!ended) return;
  if (!["recruiting", "activating", "active"].includes(poolData.status)) return;
  window.__agTriggeredClosePools[poolId] = true;
  try {
    if (typeof firebase !== "undefined" && firebase.functions) {
      const fn = firebase.app().functions("asia-northeast1").httpsCallable("closeAutoGoRecruitmentNow");
      fn({ poolId }).catch(() => { delete window.__agTriggeredClosePools[poolId]; });
    }
  } catch (_) {}
};

  let unsubEntry = null;
  let unsubEntries = null;
  let subscribedPoolId = "";
  let poolsListenerReady = false;
  let selectPoolSeq = 0;
  let revealSubmitting = false;

  function visiblePools(pools) {
    return pools.filter(function(pool) {
      return pool.isTest !== true || (typeof window.__isAutoGoAdmin === "function" && window.__isAutoGoAdmin() === true);
    });
  }
  function autoGoLotteryApplies(poolId, pool) {
    if (!autoGoLotterySettings.isActive || !pool || pool.isTest === true) return false;
    if (!["recruiting", "activating", "active"].includes(pool.status)) return false;
    if (autoGoLotterySettings.targetMode === "all_active") return true;
    return autoGoLotterySettings.targetMode === "specific" &&
      Array.isArray(autoGoLotterySettings.poolIds) &&
      autoGoLotterySettings.poolIds.includes(poolId);
  }
  function applyAutoGoLotterySettings(settingsSnap) {
    const settings = settingsSnap && settingsSnap.exists && settingsSnap.exists()
      ? (settingsSnap.data() || {})
      : {};
    autoGoLotterySettings = {
      isActive: settings.isActive === true,
      prizeTitle: String(settings.prizeTitle || ""),
      targetMode: settings.targetMode === "specific" ? "specific" : "all_active",
      poolIds: Array.isArray(settings.poolIds) ? settings.poolIds.filter((id) => typeof id === "string") : []
    };
    try { renderAutoGoUI(); } catch (error) { console.warn("Auto-GO lottery campaign render:", error); }
  }
  function subscribeAutoGoLotterySettings() {
    if (unsubAutoGoLotterySettings) return;
    const refs = window.__autoGoRefs;
    if (!refs || !refs.db || typeof refs.doc !== "function") return;
    // 設定マスターは getDoc 1回（ライブ購読しない）
    unsubAutoGoLotterySettings = () => {};
    if (typeof refs.getDoc !== "function") return;
    refs.getDoc(refs.doc(refs.db, "app_settings", "auto_go_lottery"))
      .then((settingsSnap) => applyAutoGoLotterySettings(settingsSnap))
      .catch((error) => {
        console.error("Auto-GO lottery settings load failed:", error);
        autoGoLotterySettings = { isActive: false, prizeTitle: "", targetMode: "all_active", poolIds: [] };
        try { renderAutoGoUI(); } catch (renderError) { console.warn("Auto-GO lottery fallback render:", renderError); }
      });
  }
  function readPoolsCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(POOLS_CACHE_KEY) || "null");
      if (!Array.isArray(cached?.pools)) return null;
      return visiblePools(cached.pools.filter(pool => pool && typeof pool.id === "string"));
    } catch (error) {
      console.warn("Could not read cached Auto-GO pools:", error);
      return null;
    }
  }
  function writePoolsCache(pools) {
    try {
      if (window.SWR && typeof window.SWR.writeAutoGo === "function") {
        const prev = window.SWR.readAutoGo() || {};
        window.SWR.writeAutoGo({
          pools: pools,
          activePoolId: activePoolId || prev.activePoolId || "",
          views: prev.views || {},
          userEntries: (Array.isArray(userCampaignEntries) && userCampaignEntries.length) ? userCampaignEntries : (prev.userEntries || [])
        });
        return;
      }
      localStorage.setItem(POOLS_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), pools: pools.slice(0, 50) }));
    } catch (error) {
      console.warn("Could not cache Auto-GO pools:", error);
    }
  }
  function persistAutoGoCache() {
    try {
      if (!window.SWR || typeof window.SWR.writeAutoGo !== "function") {
        writePoolsCache(allPools);
        return;
      }
      const prev = window.SWR.readAutoGo() || { views: {}, userEntries: [] };
      const views = Object.assign({}, prev.views || {});
      if (activePoolId && currentPoolData) {
        views[activePoolId] = {
          pool: Object.assign({ id: activePoolId }, currentPoolData),
          myEntries: Array.isArray(currentUserEntries) ? currentUserEntries.slice(0, 12) : []
        };
      }
      window.SWR.writeAutoGo({
        pools: allPools,
        activePoolId: activePoolId || prev.activePoolId || "",
        views: views,
        userEntries: (Array.isArray(userCampaignEntries) && userCampaignEntries.length) ? userCampaignEntries : (prev.userEntries || [])
      });
    } catch (error) {
      console.warn("Auto-GO cache persist:", error);
    }
  }
  window.__persistAutoGoCache = persistAutoGoCache;
  let autoGoCacheTimer = null;
  function scheduleAutoGoCache() {
    if (autoGoCacheTimer) clearTimeout(autoGoCacheTimer);
    autoGoCacheTimer = setTimeout(persistAutoGoCache, 250);
  }
  function renderHomePools() {
    renderPoolTabs();
    if (typeof window.__renderAutoGoHomeHero === "function") {
      try { window.__renderAutoGoHomeHero(allPools); } catch (heroErr) { console.warn(heroErr); }
    }
  }
  function clearAutoGoLoadTimeout() {
    if (autoGoLoadTimeout) clearTimeout(autoGoLoadTimeout);
    autoGoLoadTimeout = null;
  }

  function getActiveMembers() {
    const pool = currentPoolData || {};
    if (Array.isArray(pool.members) && pool.members.length) return pool.members;
    if (Array.isArray(pool.memberNames) && pool.memberNames.length) return pool.memberNames;
    return PRESET_4;
  }

  function escapeAutoGoHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;"
    })[char]);
  }

  const AUTO_GO_CATEGORY_LABELS = {
    album_bonus: "アルバム・封入特典枠",
    official_goods: "MD・公式グッズ",
    random_goods: "ランダムグッズ（アクスタ・缶バッジ等）",
    store_bonus: "ラキドロ・店舗特典",
    other: "その他グッズ"
  };
  const AUTO_GO_SHIPPING_LABELS = {
    included: "商品価格に含む",
    split: "参加者で均等分担",
    organizer: "主催者負担",
    each: "各自負担",
    consult: "別途相談"
  };
  function autoGoCategoryLabel(pool) {
    return AUTO_GO_CATEGORY_LABELS[pool?.productCategory] || AUTO_GO_CATEGORY_LABELS.album_bonus;
  }
  function autoGoSlotLabel(pool) {
    const category = pool?.productCategory || "album_bonus";
    if (category === "album_bonus") return "メンバー";
    if (category === "official_goods") return "グッズ種類";
    if (category === "random_goods") return "希望種類";
    if (category === "store_bonus") return "特典枠";
    return "希望枠";
  }
  function autoGoShippingLabel(pool) {
    return AUTO_GO_SHIPPING_LABELS[pool?.shippingCostRule] || "取引メッセージで相談";
  }
  function autoGoUnitPrice(pool) {
    return Number(pool?.unitPriceYen || pool?.albumPrice || pool?.purchasePrice || 0);
  }

  function getAutoGoXId(profile) {
    return String(profile?.xId || profile?.twitter || profile?.xUsername || "").trim().replace(/^@/, "");
  }

  function agTimeMs(value) {
    if (!value) return 0;
    if (typeof value === "number") return value;
    if (value instanceof Date) return value.getTime();
    if (typeof value.toMillis === "function") return value.toMillis();
    if (value.seconds) return value.seconds * 1000;
    if (typeof value === "string") {
      const parsed = Date.parse(value);
      if (!isNaN(parsed)) return parsed;
    }
    return 0;
  }
  function isAutoGoPoolAccepting(pool) {
    const endMs = agTimeMs(pool && pool.recruitEndAt);
    return !!pool &&
      ["recruiting", "activating", "active"].includes(String(pool.status || "")) &&
      pool.entryLocked !== true &&
      !pool.recruitmentClosedAt &&
      !(endMs > 0 && endMs <= Date.now());
  }
  function agMatchingDeadline(pool) {
    if (pool?.revealDeadlineTestShort === true) {
      return pool.revealDeadlineAt || pool.matchingDeadlineAt;
    }
    return pool?.matchingDeadlineAt || pool?.revealDeadlineAt;
  }
  function agDateTimeLocalValue(value) {
    const ms = typeof value === "number" ? value : agTimeMs(value);
    if (!ms) return "";
    const date = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
  }
  function agFormatTime(value) {
    const ms = agTimeMs(value);
    if (!ms) return "未登録";
    const date = new Date(ms);
    const month = String(date.getMonth() + 1);
    const day = String(date.getDate());
    const hour = String(date.getHours()).padStart(2, "0");
    const minute = String(date.getMinutes()).padStart(2, "0");
    return month + "/" + day + " " + hour + ":" + minute;
  }
  function clearPendingShipmentPreview() {
    if (pendingShipmentPreview?.objectUrl) {
      try { URL.revokeObjectURL(pendingShipmentPreview.objectUrl); } catch (e) {}
    }
    pendingShipmentPreview = null;
  }
  function updateAutoGoCountdown() {
    const countdown = document.getElementById("ag-match-countdown");
    const deadline = agTimeMs(agMatchingDeadline(currentPoolData));
    if (!countdown || !deadline) return;
    const remaining = Math.max(0, deadline - Date.now());
    const days = Math.floor(remaining / (24 * 60 * 60 * 1000));
    const hours = Math.floor((remaining % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    const minutes = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));
    const seconds = Math.floor((remaining % (60 * 1000)) / 1000);
    countdown.textContent = `残り${days}日${hours}時間${minutes}分${seconds}秒`;
  }
  setInterval(updateAutoGoCountdown, 1000);

  function renderAutoGoArrivalCountdown() {
    const arrivalCount = Math.max(0, Number(currentPoolData?.arrivalReportCount) || 0);
    const deadline = agTimeMs(agMatchingDeadline(currentPoolData));
    if (arrivalCount < 5 || !deadline || currentPoolData?.matchingClosedAt) return "";
    return `<div class="rounded-xl border border-purple-100 bg-purple-50/70 px-3 py-2 text-[11px] text-purple-900"><span class="font-bold">自動マッチング予定（</span><span id="ag-match-countdown"></span><span class="font-bold">）</span></div>`;
  }
  function agFirstChoicePercent(count, memberCount) {
    const members = Math.max(1, Number(memberCount) || 1);
    const baseline = 100 / members;
    const total = Math.max(0, Number(count) || 0);
    let probability;
    if (total <= 20) {
      probability = baseline + (82.5 - baseline) * (total / 20);
    } else if (total <= 50) {
      probability = 82.5 + (88 - 82.5) * ((total - 20) / 30);
    } else {
      probability = Math.min(99, 88 + (12 * (total - 50) / 65));
    }
    return Math.round(probability * 10) / 10;
  }
  function drawFirstChoiceChart(total, memberCount, targetCount, minThreshold) {
    const svg = document.getElementById("ag-prob-svg");
    const big = document.getElementById("ag-prob-big");
    const nowPercent = agFirstChoicePercent(total, memberCount);
    if (big) big.textContent = nowPercent.toFixed(1);
    if (!svg) return;
    const width = 340;
    const height = 196;
    const left = 38;
    const right = 14;
    const top = 28;
    const bottom = 42;
    const establishAt = Math.max(1, Number(minThreshold) || 20);
    const maxCount = Math.max(50, Number(total) || 0, Number(targetCount) || 0, establishAt);
    const yOf = (percent) => top + (1 - Math.max(0, Math.min(100, percent)) / 100) * (height - top - bottom);
    const xOf = (count) => left + (Math.max(0, Math.min(count, maxCount)) / maxCount) * (width - left - right);
    const steps = 48;
    const coords = [];
    for (let i = 0; i <= steps; i++) {
      const count = (maxCount * i) / steps;
      coords.push([xOf(count), yOf(agFirstChoicePercent(count, memberCount))]);
    }
    const line = coords.map((pt) => pt[0].toFixed(1) + "," + pt[1].toFixed(1)).join(" ");
    const baseY = (height - bottom).toFixed(1);
    const area = line + " " + xOf(maxCount).toFixed(1) + "," + baseY + " " + xOf(0).toFixed(1) + "," + baseY;
    let grid = "";
    [0, 25, 50, 75, 100].forEach((tick) => {
      const y = yOf(tick);
      grid += '<line x1="' + left + '" y1="' + y.toFixed(1) + '" x2="' + (width - right) + '" y2="' + y.toFixed(1) + '" stroke="#f3e8ff" stroke-width="1"></line>';
      grid += '<text x="' + (left - 5) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#9ca3af">' + tick + '%</text>';
    });
    const clamped = Math.max(0, Math.min(Number(total) || 0, maxCount));
    const establishX = xOf(establishAt);
    const zoneWidth = Math.max(0, xOf(maxCount) - establishX);
    let establishFill = "";
    let establishMarker = "";
    if (zoneWidth > 0.5) {
      establishFill =
        '<rect x="' + establishX.toFixed(1) + '" y="' + top + '" width="' + zoneWidth.toFixed(1) + '" height="' + (height - top - bottom).toFixed(1) + '" fill="#6ee7b7" fill-opacity="0.35"></rect>';
      establishMarker =
        '<line x1="' + establishX.toFixed(1) + '" y1="' + top + '" x2="' + establishX.toFixed(1) + '" y2="' + (height - bottom) + '" stroke="#059669" stroke-dasharray="4 3" stroke-width="1.6"></line>';
      // 成立人数が左側に寄る場合でもラベルが軸に食い込まないよう、常に帯の内側（右寄り）に置く
      const labelW = 92;
      const labelPad = 6;
      const minLabelX = left + 2;
      const maxLabelX = width - right - labelW - 2;
      let labelLeft = establishX + labelPad;
      if (labelLeft < minLabelX) labelLeft = minLabelX;
      if (labelLeft > maxLabelX) labelLeft = Math.max(minLabelX, maxLabelX);
      // 成立線が左端付近のときは帯の開始直後に固定して「場所がおかしい」見え方を防ぐ
      if (establishX - left < 28) labelLeft = Math.min(Math.max(establishX + 4, minLabelX), maxLabelX);
      const establishLabelX = labelLeft + 4;
      establishMarker +=
        '<rect x="' + labelLeft.toFixed(1) + '" y="' + (top - 2) + '" width="' + labelW + '" height="14" rx="3" fill="#059669"></rect>' +
        '<text x="' + establishLabelX.toFixed(1) + '" y="' + (top + 9) + '" text-anchor="start" font-size="9" font-weight="700" fill="#ffffff">ここから企画成立</text>';
    }
    let guides = "";
    [50].forEach((count) => {
      if (count <= 0 || count > maxCount || Math.abs(count - establishAt) < 0.5) return;
      const x = xOf(count);
      const percent = agFirstChoicePercent(count, memberCount);
      const y = yOf(percent);
      const nearNow = Math.abs(count - clamped) < 3;
      guides += '<line x1="' + x.toFixed(1) + '" y1="' + top + '" x2="' + x.toFixed(1) + '" y2="' + (height - bottom) + '" stroke="#fbcfe8" stroke-dasharray="2 3" stroke-width="1"></line>';
      if (!nearNow) {
        guides += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="2.4" fill="#f9a8d4" stroke="#ffffff" stroke-width="1"></circle>';
        let pctX = x + 10;
        let pctAnchor = "start";
        if (x > width * 0.7) { pctX = x - 10; pctAnchor = "end"; }
        guides += '<text x="' + pctX.toFixed(1) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="' + pctAnchor + '" font-size="8" font-weight="700" fill="#9d174d">' + percent.toFixed(1) + '%</text>';
      }
    });
    const establishPercent = agFirstChoicePercent(establishAt, memberCount);
    const establishY = yOf(establishPercent);
    if (Math.abs(establishAt - clamped) >= 3) {
      guides += '<circle cx="' + establishX.toFixed(1) + '" cy="' + establishY.toFixed(1) + '" r="2.8" fill="#059669" stroke="#ffffff" stroke-width="1.5"></circle>';
      // 折れ線の下側にピルを置き、線との重なりを避ける
      const pctText = establishPercent.toFixed(1) + "%";
      const pillW = 44;
      const pillH = 16;
      let pillY = establishY + 10;
      if (pillY + pillH > height - bottom - 2) pillY = establishY - 28;
      const pillX = Math.max(left + 2, Math.min(establishX - pillW / 2, width - right - pillW));
      guides += '<rect x="' + pillX.toFixed(1) + '" y="' + pillY.toFixed(1) + '" width="' + pillW + '" height="' + pillH + '" rx="8" fill="#ffffff" stroke="#059669" stroke-width="1.2"></rect>';
      guides += '<text x="' + (pillX + pillW / 2).toFixed(1) + '" y="' + (pillY + 11.5).toFixed(1) + '" text-anchor="middle" font-size="9" font-weight="800" fill="#047857">' + pctText + '</text>';
    }
    let xLabels = "";
    // 0人・成立人数・最大人数が近接すると「02人」のように潰れるため、ピクセル距離で間引き
    const xTickCandidates = [0, establishAt, Math.round(maxCount)];
    const placedTicks = [];
    const minTickGapPx = 36;
    xTickCandidates.forEach((count) => {
      if (count < 0 || count > maxCount + 0.01) return;
      const x = xOf(count);
      const isEstablish = Math.abs(count - establishAt) < 0.5;
      const conflict = placedTicks.some((tick) => Math.abs(tick.x - x) < minTickGapPx);
      if (conflict) {
        // 成立マーカーを優先。0人側と重なるときは0人ラベルを落とす
        if (isEstablish) {
          for (let i = placedTicks.length - 1; i >= 0; i--) {
            if (Math.abs(placedTicks[i].x - x) < minTickGapPx && !placedTicks[i].isEstablish) {
              placedTicks.splice(i, 1);
            }
          }
          placedTicks.push({ count, x, isEstablish: true });
        }
        return;
      }
      placedTicks.push({ count, x, isEstablish });
    });
    placedTicks.forEach((tick) => {
      let anchor = "middle";
      let labelX = tick.x;
      if (tick.count <= 0) { anchor = "start"; labelX = left; }
      else if (tick.count >= maxCount - 0.5) { anchor = "end"; labelX = width - right; }
      else if (tick.isEstablish && tick.x - left < 40) {
        // 成立人数が左端付近のとき、ラベルを右へずらして重なりを回避
        anchor = "start";
        labelX = Math.min(tick.x + 4, width - right - 8);
      }
      xLabels += '<text x="' + labelX.toFixed(1) + '" y="' + (height - 18) + '" text-anchor="' + anchor + '" font-size="9" font-weight="' + (tick.isEstablish ? "700" : "400") + '" fill="' + (tick.isEstablish ? "#047857" : "#6b7280") + '">' + tick.count + "人</text>";
      if (tick.isEstablish) {
        xLabels += '<text x="' + labelX.toFixed(1) + '" y="' + (height - 6) + '" text-anchor="' + anchor + '" font-size="8" font-weight="700" fill="#059669">企画成立〜</text>';
      }
    });
    const nowX = xOf(clamped);
    const nowY = yOf(nowPercent);
    let labelX = nowX + 8;
    let anchor = "start";
    if (nowX > width - 78) { labelX = nowX - 8; anchor = "end"; }
    let labelY = nowY - 10;
    if (labelY < top + 20) labelY = nowY + 16;
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.innerHTML = grid
      + '<line x1="' + left + '" y1="' + top + '" x2="' + left + '" y2="' + (height - bottom) + '" stroke="#e5e7eb" stroke-width="1"></line>'
      + '<line x1="' + left + '" y1="' + (height - bottom) + '" x2="' + (width - right) + '" y2="' + (height - bottom) + '" stroke="#e5e7eb" stroke-width="1"></line>'
      + '<polygon points="' + area + '" fill="#fce7f3" fill-opacity="0.75"></polygon>'
      + establishFill
      + guides
      + '<polyline fill="none" stroke="#db2777" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="' + line + '"></polyline>'
      + establishMarker
      + '<line x1="' + nowX.toFixed(1) + '" y1="' + top + '" x2="' + nowX.toFixed(1) + '" y2="' + (height - bottom) + '" stroke="#7c3aed" stroke-dasharray="3 3" stroke-width="1.4"></line>'
      + '<circle cx="' + nowX.toFixed(1) + '" cy="' + nowY.toFixed(1) + '" r="5" fill="#db2777" stroke="#ffffff" stroke-width="2"></circle>'
      + '<text x="' + labelX.toFixed(1) + '" y="' + labelY.toFixed(1) + '" text-anchor="' + anchor + '" font-size="11" font-weight="700" fill="#be185d">' + nowPercent.toFixed(1) + "%</text>"
      + xLabels;
  }
  function agPurchaseDeadline(entry) {
    return agTimeMs(entry && entry.purchaseDeadlineAt);
  }
  function agShipDeadline(entry) {
    const own = agTimeMs(entry && (entry.shipDeadlineAt || entry.shippingDeadlineAt));
    if (own) return own;
    const matched = agTimeMs(entry && entry.matchedAt);
    if (matched) return matched + 72 * 60 * 60 * 1000;
    return 0;
  }
  function agPurchaseLate(entry) {
    if (!entry || entry.status !== "confirmed") return false;
    const deadline = agPurchaseDeadline(entry);
    if (!deadline) return false;
    return Date.now() > deadline;
  }
  function agShipLate(entry) {
    if (!entry) return false;
    if (entry.status === "unshipped_penalty") return true;
    if (entry.shippedAt || entry.shippedDone) return false;
    if (entry.status !== "matched" || entry.noMatchResult || !entry.shipToAddress) return false;
    const deadline = agShipDeadline(entry);
    if (!deadline) return false;
    return Date.now() > deadline;
  }
  function agPushImage(list, value) {
    if (typeof value === "string" && (value.indexOf("data:image") === 0 || value.indexOf("https://") === 0 || value.indexOf("http://") === 0)) {
      list.push(value);
    }
  }
  function agImageList(entry) {
    const purchase = [];
    const shipping = [];
    const reveal = [];
    if (!entry) return { purchase: purchase, shipping: shipping, reveal: reveal };
    agPushImage(purchase, entry.purchaseProofUrl);
    agPushImage(purchase, entry.purchasePhoto);
    agPushImage(purchase, entry.purchaseImage);
    [
      entry.revealPhotoUrl,
      entry.cardPhotoUrl,
      entry.revealImageUrl,
      entry.openedPhotoUrl,
      entry.openedImageUrl,
      entry.revealPhoto,
      entry.cardPhoto,
      entry.openedPhoto,
      entry.revealImage,
      entry.cardImage
    ].forEach((url) => agPushImage(reveal, url));
    agPushImage(shipping, entry.shippingProofUrl);
    agPushImage(shipping, entry.shippingPhotoUrl);
    agPushImage(shipping, entry.shipmentPhotoUrl);
    agPushImage(shipping, entry.incomingShippingPhotoUrl);
    agPushImage(shipping, entry.incomingShipmentPhotoUrl);
    agPushImage(shipping, entry.shipPhoto);
    agPushImage(shipping, entry.shippingPhoto);
    return { purchase: purchase, shipping: shipping, reveal: reveal };
  }
  function agRenderImages(title, urls) {
    if (!urls || !urls.length) {
      return '<div class="rounded-xl border border-gray-200 p-2"><div class="font-bold mb-1">' + escapeAutoGoHtml(title) + '</div><p class="text-gray-500">写真はまだ登録されていません。</p></div>';
    }
    let html = '<div class="rounded-xl border border-gray-200 p-2"><div class="font-bold mb-1">' + escapeAutoGoHtml(title) + '</div><div class="grid grid-cols-2 gap-2">';
    for (let i = 0; i < urls.length; i++) {
      html += '<img src="' + urls[i] + '" alt="" class="w-full rounded-lg border border-gray-100 bg-gray-50">';
    }
    html += "</div></div>";
    return html;
  }
  function agPersonButton(poolId, entry, profile, pool) {
    const latePurchase = agPurchaseLate(entry);
    const lateShip = agShipLate(entry);
    const late = latePurchase || lateShip;
    const name = (profile && profile.nickname) || entry.userName || entry.displayName || "参加者";
    const photo = profile && profile.photo ? profile.photo : "";
    let face = '<div class="w-10 h-10 rounded-full bg-purple-100 text-purple-800 flex items-center justify-center font-black">' + escapeAutoGoHtml(String(name).slice(0, 1)) + "</div>";
    if (typeof photo === "string" && photo.indexOf("data:image") === 0) {
      face = '<img src="' + photo + '" alt="" class="w-10 h-10 rounded-full object-cover border border-white">';
    }
    let lateLabel = "";
    if (latePurchase && lateShip) lateLabel = "購入・発送期限超過";
    else if (latePurchase) lateLabel = "購入期限超過";
    else if (lateShip) lateLabel = "発送期限超過";
    const cls = late ? "ag-person-late border-2" : "bg-white border border-gray-200 text-gray-900";
    return '<button type="button" data-ag-act="person" data-pool-id="' + escapeAutoGoHtml(poolId) + '" data-uid="' + escapeAutoGoHtml(entry.uid) + '" data-entry-id="' + escapeAutoGoHtml(entry.id || entry.uid) + '" onclick="window.openAutoGoPerson(this.getAttribute(\'data-pool-id\'), this.getAttribute(\'data-uid\'), this.getAttribute(\'data-entry-id\'))" class="' + cls + ' rounded-2xl px-2 py-2 min-h-[44px] w-[108px] shrink-0 text-left" style="position:relative;z-index:6;touch-action:manipulation;">'
      + face
      + '<div class="text-[11px] font-black truncate mt-1">' + escapeAutoGoHtml(name) + "</div>"
      + '<div class="text-[9px] truncate">希望 ' + escapeAutoGoHtml(entry.wantedMember || "-") + "</div>"
      + (lateLabel ? '<div class="text-[9px] font-black leading-tight">' + lateLabel + "</div>" : '<div class="text-[9px] text-gray-500 truncate">' + escapeAutoGoHtml(entry.status || "参加中") + "</div>")
      + "</button>";
  }
  function agOrderCycle(list) {
    if (!list.length) return [];
    const byId = {};
    for (let i = 0; i < list.length; i++) byId[list[i].uid] = list[i];
    const ordered = [list[0]];
    const seen = {};
    seen[list[0].uid] = true;
    let cursor = list[0];
    for (let step = 0; step < list.length + 1; step++) {
      const nextId = cursor.sendToUid;
      if (!nextId || !byId[nextId] || seen[nextId]) break;
      ordered.push(byId[nextId]);
      seen[nextId] = true;
      cursor = byId[nextId];
    }
    for (let i = 0; i < list.length; i++) {
      if (!seen[list[i].uid]) ordered.push(list[i]);
    }
    return ordered;
  }
  function agStatusShort(entry) {
    if (!entry) return "―";
    if (entry.receivedDone) return "完";
    if (entry.shippedDone || entry.shippedAt) return "済";
    if (entry.status === "matched" && entry.shipToAddress) return "送";
    if (entry.status === "matched" && entry.noMatchResult) return "外";
    if (entry.status === "waiting_match") return "開";
    if (entry.status === "arrived") return "着";
    if (entry.status === "purchased") return "購";
    if (entry.status === "confirmed") return "確";
    if (entry.status === "reserved") return "予";
    if (entry.status === "cancelled") return "消";
    if (entry.status === "unshipped_penalty") return "罰";
    return String(entry.status || "―").slice(0, 1);
  }
  function agStatusFull(entry) {
    if (!entry) return "不明";
    if (entry.receivedDone) return "受取完了";
    if (entry.shippedDone || entry.shippedAt) return "発送済み";
    if (entry.status === "matched" && entry.noMatchResult) return "対象外";
    if (entry.status === "matched" && entry.shipToAddress) return "発送待ち";
    if (entry.status === "waiting_match") return "マッチング待ち";
    if (entry.status === "arrived") return "到着済み";
    if (entry.status === "purchased") return "購入済み";
    if (entry.status === "confirmed") return "購入待ち";
    if (entry.status === "reserved") return "仮予約";
    if (entry.status === "cancelled") return "キャンセル";
    if (entry.status === "unshipped_penalty") return "発送期限超過";
    if (entry.status === "delayed") return "遅延報告";
    if (entry.status === "self_pulled") return "自引き";
    return String(entry.status || "参加中");
  }
  function agMatchDiagram(pool) {
    const entries = (pool.entries || []).filter(function(e) { return e && e.status !== "cancelled"; });
    const users = pool.userDocs || {};
    if (!entries.length) {
      return '<div class="text-[11px] text-gray-500 bg-gray-50 rounded-xl p-3">まだ参加者はいません。</div>';
    }
    const rooms = {};
    const loose = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.matchRoomId && entry.sendToUid) {
        if (!rooms[entry.matchRoomId]) rooms[entry.matchRoomId] = [];
        rooms[entry.matchRoomId].push(entry);
      } else {
        loose.push(entry);
      }
    }
    const roomIds = Object.keys(rooms);
    function personCard(entry, showArrow) {
      const profile = (users[entry.uid] && users[entry.uid].profile) || {};
      const name = profile.nickname || entry.userName || entry.displayName || "参加者";
      const late = agPurchaseLate(entry) || agShipLate(entry);
      const status = agStatusFull(entry);
      const want = entry.wantedMember || "-";
      const pulled = entry.pulledMember || entry.openedCard || "";
      const sendTo = entry.sendToName || "";
      return (
        (showArrow ? '<div class="flex justify-center py-0.5 text-purple-600 font-black text-lg leading-none" aria-hidden="true">↓ 発送</div>' : "") +
        '<button type="button" data-ag-act="person" data-pool-id="' + escapeAutoGoHtml(pool.id) + '" data-uid="' + escapeAutoGoHtml(entry.uid) + '" data-entry-id="' + escapeAutoGoHtml(entry.id || entry.uid) + '" onclick="window.openAutoGoPerson(this.getAttribute(\'data-pool-id\'), this.getAttribute(\'data-uid\'), this.getAttribute(\'data-entry-id\'))" class="w-full text-left rounded-2xl border px-3 py-3 min-h-[64px] ' + (late ? "ag-person-late border-red-400 bg-red-50" : "border-purple-100 bg-white") + '" style="position:relative;z-index:6;touch-action:manipulation;">' +
          '<div class="flex items-center gap-3">' +
            '<div class="w-11 h-11 rounded-full ' + (late ? "bg-red-100 text-red-700" : "bg-purple-100 text-purple-800") + ' flex items-center justify-center text-sm font-black shrink-0">' + escapeAutoGoHtml(String(name).slice(0, 1)) + '</div>' +
            '<div class="min-w-0 flex-1">' +
              '<div class="flex items-center justify-between gap-2">' +
                '<span class="text-[13px] font-black text-gray-900 truncate">' + escapeAutoGoHtml(name) + '</span>' +
                '<span class="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full ' + (late ? "bg-red-600 text-white" : "bg-purple-100 text-purple-800") + '">' + escapeAutoGoHtml(status) + '</span>' +
              '</div>' +
              '<div class="mt-0.5 text-[11px] text-gray-600 truncate">希望: ' + escapeAutoGoHtml(want) + (pulled ? " · 登録内容: " + escapeAutoGoHtml(pulled) : "") + '</div>' +
              (sendTo ? '<div class="mt-0.5 text-[10px] text-purple-700 font-medium truncate">発送先 → ' + escapeAutoGoHtml(sendTo) + '</div>' : "") +
              (late ? '<div class="mt-0.5 text-[10px] font-bold text-red-700">期限超過</div>' : "") +
            '</div>' +
            '<span class="text-gray-300 text-lg shrink-0">›</span>' +
          '</div>' +
        '</button>'
      );
    }

    let html = '<div class="space-y-3 rounded-2xl border border-purple-100 bg-gradient-to-b from-purple-50/70 to-white p-3">';
    html += '<div><div class="text-[12px] font-black text-gray-900">取引一覧（タップで詳細）</div>';
    html += '<p class="text-[10px] text-gray-500 mt-0.5">矢印は発送方向です。赤い枠は購入または発送の期限超過です。</p></div>';

    if (!roomIds.length) {
      html += '<p class="text-[11px] text-gray-500 bg-white/80 rounded-xl px-3 py-2 border border-gray-100">まだ発送先が決まったサイクルはありません。</p>';
    }
    for (let r = 0; r < roomIds.length; r++) {
      const ordered = agOrderCycle(rooms[roomIds[r]]);
      html += '<div class="rounded-2xl border border-white bg-white/95 shadow-sm overflow-hidden">';
      html += '<div class="px-3 py-2 text-[11px] font-black text-purple-800 bg-purple-50 border-b border-purple-100">サイクル ' + (r + 1) + ' · ' + ordered.length + '人</div>';
      html += '<div class="p-2 space-y-0">';
      for (let i = 0; i < ordered.length; i++) {
        html += personCard(ordered[i], i > 0);
      }
      if (ordered.length > 1 && ordered[ordered.length - 1].sendToUid === ordered[0].uid) {
        html += '<div class="text-center text-[10px] font-bold text-purple-600 py-1.5">↩ 先頭へ戻る（循環）</div>';
      }
      html += '</div></div>';
    }
    if (loose.length) {
      html += '<div class="rounded-2xl border border-dashed border-gray-200 bg-white/80 p-2 space-y-2">';
      html += '<div class="text-[11px] font-black text-gray-700 px-1">未マッチング / 発送先未確定 · ' + loose.length + '人</div>';
      for (let i = 0; i < loose.length; i++) {
        html += personCard(loose[i], false);
      }
      html += '</div>';
    }
    html += '</div>';
    return html;
  }
  window.openAutoGoPerson = function(poolId, uid, entryId) {
    const modal = document.getElementById("ag-person-modal");
    const body = document.getElementById("ag-person-body");
    if (!modal || !body) return;
    const cache = window.__agAdminCache && window.__agAdminCache[poolId];
    if (!cache) {
      body.innerHTML = "<p>参加者情報を読み込めませんでした。Auto-GOパネルを開き直してください。</p>";
      modal.classList.remove("hidden");
      modal.style.display = "flex";
      return;
    }
    let entry = cache.entries.find((item) => item && entryId && String(item.id || "") === String(entryId)) || null;
    for (let i = 0; i < cache.entries.length; i++) {
      if (!entry && cache.entries[i].uid === uid) entry = cache.entries[i];
    }
    if (!entry) {
      body.innerHTML = "<p>この参加者の記録が見つかりません。</p>";
      modal.classList.remove("hidden");
      modal.style.display = "flex";
      return;
    }
    const user = cache.users[uid] || {};
    const profile = user.profile || {};
    const name = profile.nickname || entry.userName || entry.displayName || "参加者";
    const photo = profile.photo || "";
    let face = '<div class="w-14 h-14 rounded-full bg-purple-100 text-purple-800 flex items-center justify-center text-xl font-black">' + escapeAutoGoHtml(String(name).slice(0, 1)) + "</div>";
    if (typeof photo === "string" && photo.indexOf("data:image") === 0) {
      face = '<img src="' + photo + '" alt="" class="w-14 h-14 rounded-full object-cover border">';
    }
    const addressLines = [];
    if (profile.name) addressLines.push("氏名: " + profile.name);
    if (profile.zip) addressLines.push("郵便番号: 〒" + profile.zip);
    if (profile.address1) addressLines.push("住所: " + profile.address1);
    if (profile.address2) addressLines.push(profile.address2);
    if (profile.phone) addressLines.push("電話: " + profile.phone);
    const addressHtml = addressLines.length
      ? addressLines.map(function(line) { return "<div>" + escapeAutoGoHtml(line) + "</div>"; }).join("")
      : "<p class=\"text-gray-500\">住所はまだ登録されていません。</p>";
    const shipLines = [];
    if (entry.shipToName) shipLines.push("宛名: " + entry.shipToName);
    if (entry.shipToZip) shipLines.push("郵便番号: 〒" + entry.shipToZip);
    if (entry.shipToAddress) shipLines.push("住所: " + entry.shipToAddress);
    if (entry.sendToName) shipLines.push("送り先の表示名: " + entry.sendToName);
    const shipHtml = shipLines.length
      ? shipLines.map(function(line) { return "<div>" + escapeAutoGoHtml(line) + "</div>"; }).join("")
      : "<p class=\"text-gray-500\">発送先はまだ決まっていません。</p>";
    const images = agImageList(entry);
    const latePurchase = agPurchaseLate(entry);
    const lateShip = agShipLate(entry);
    let warn = "";
    if (latePurchase) warn += '<div class="rounded-xl bg-red-50 border border-red-300 text-red-700 font-bold p-2">購入登録期限を過ぎています（期限 ' + escapeAutoGoHtml(agFormatTime(agPurchaseDeadline(entry))) + "）</div>";
    if (lateShip) warn += '<div class="rounded-xl bg-red-50 border border-red-300 text-red-700 font-bold p-2">発送期限を過ぎています（期限 ' + escapeAutoGoHtml(agFormatTime(agShipDeadline(entry))) + "）</div>";
    body.innerHTML = '<div class="flex items-center gap-3">' + face + '<div><div class="text-sm font-black">' + escapeAutoGoHtml(name) + "</div><div class=\"text-[11px] text-gray-500\">" + escapeAutoGoHtml(entry.status || "") + "</div></div></div>"
      + warn
      + '<div class="rounded-xl border border-gray-200 p-2 space-y-1"><div class="font-bold">希望枠と登録内容</div><div>希望枠: ' + escapeAutoGoHtml(entry.wantedMember || "未登録") + "</div><div>登録内容: " + escapeAutoGoHtml(entry.pulledMember || entry.openedCard || "未登録") + "</div><div>発送相手: " + escapeAutoGoHtml(entry.sendToName || "未確定") + "</div><div>受取相手: " + escapeAutoGoHtml(entry.receiveFromName || "未確定") + "</div></div>"
      + '<div class="rounded-xl border border-gray-200 p-2 space-y-1"><div class="font-bold">購入登録</div><div>注文メモ: ' + escapeAutoGoHtml(entry.orderNote || "未登録") + "</div><div>購入報告: " + escapeAutoGoHtml(agFormatTime(entry.purchasedAt)) + "</div><div>購入期限: " + escapeAutoGoHtml(agFormatTime(agPurchaseDeadline(entry))) + "</div></div>"
      + agRenderImages("購入登録の写真", images.purchase)
      + agRenderImages("開封登録の写真", images.reveal)
      + '<div class="rounded-xl border border-gray-200 p-2 space-y-1"><div class="font-bold">発送登録</div><div>追跡番号: ' + escapeAutoGoHtml(entry.trackingNumber || "未登録") + "</div><div>発送報告: " + (entry.shippedDone || entry.shippedAt ? "済み " + escapeAutoGoHtml(agFormatTime(entry.shippedAt)) : "まだ") + "</div><div>発送期限: " + escapeAutoGoHtml(agFormatTime(agShipDeadline(entry))) + "</div></div>"
      + agRenderImages("発送の写真", images.shipping)
      + '<div class="rounded-xl border border-gray-200 p-2 space-y-1"><div class="font-bold">この人の住所</div>' + addressHtml + "</div>"
      + '<div class="rounded-xl border border-gray-200 p-2 space-y-1"><div class="font-bold">この人が送る宛先</div>' + shipHtml + "</div>";
    modal.classList.remove("hidden");
    modal.style.display = "flex";
  };
  window.closeAutoGoPerson = function() {
    const modal = document.getElementById("ag-person-modal");
    if (!modal) return;
    modal.classList.add("hidden");
    modal.style.display = "none";
  };

  window.toggleAutoGoAdminForm = function() {
    const form = document.getElementById("ag-admin-form");
    if (form) form.classList.toggle("hidden");
  };

  // 画像を軽量リサイズ（Base64 JPEG）してFirestoreへ直接保存できるように変換
  function compressPoolImage(file) {
    return new Promise((resolve) => {
      if (!file) { resolve(""); return; }
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const maxW = 720;
          const scale = Math.min(1, maxW / img.width);
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.78));
        };
        img.onerror = () => resolve("");
        img.src = e.target.result;
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(file);
    });
  }

  // 管理者による新規Auto-GOプール作成
  window.createNewAutoGoPool = async function() {
    const { db, auth, doc, setDoc, serverTimestamp } = window.__autoGoRefs;
    const user = auth.currentUser;
    if (!user) { alert("先にログインしてください"); return; }

    const title = document.getElementById("ag-new-title").value.trim();
    if (!title) { alert("タイトルを入力してください"); return; }

    const desc = document.getElementById("ag-new-desc").value.trim();
    const preset = document.getElementById("ag-new-preset").value;
    const purchaseUrl = document.getElementById("ag-new-url").value.trim() || "https://weverseshop.io/";
    const fileInput = document.getElementById("ag-new-photo");
    const file = fileInput && fileInput.files ? fileInput.files[0] : null;

    const btn = document.getElementById("ag-create-btn");
    btn.disabled = true;
    btn.textContent = "作成中...";

    try {
      const imageUrl = await compressPoolImage(file);
      const members = preset === "5" ? PRESET_5 : PRESET_4;
      const initialCapPerMember = members.length === 5 ? 4 : (members.length === 4 ? 5 : Math.max(1, Math.ceil(20 / members.length)));
    const minP = initialCapPerMember * members.length;
    const targetParticipants = minP;
    const memberCaps = {};
    const memberCounts = {};
    members.forEach(m => { memberCaps[m] = initialCapPerMember; memberCounts[m] = 0; });

      const newId = "pool_" + Date.now();
      await setDoc(doc(db, "auto_go_pools", newId), {
        title,
        description: desc,
        imageUrl,
        purchaseUrl,
        members,
        memberCaps,
        memberCounts,
        autoReplenish: true,
        minParticipants: minP,
        minThreshold: minP,
        targetParticipants,
        totalCount: 0,
        status: "recruiting",
        isTest: false,
        entryLocked: false,
        createdBy: user.uid,
        createdAt: serverTimestamp()
      });
      const optimisticPool = {
        id: newId, title, description: desc, purchaseUrl, members, memberCaps, memberCounts, autoReplenish: true,
        minParticipants: minP, minThreshold: minP, targetParticipants, totalCount: 0,
        status: "recruiting", isTest: false, entryLocked: false, createdBy: user.uid,
        createdAt: { seconds: Math.floor(Date.now() / 1000) }
      };
      if (typeof imageUrl === "string" && /^https?:\/\//i.test(imageUrl)) optimisticPool.imageUrl = imageUrl;
      allPools = [optimisticPool].concat(allPools.filter(function (pool) { return pool && pool.id !== newId; }));
      activePoolId = newId;
      currentPoolData = optimisticPool;
      poolsHaveLoaded = true;
      poolsHaveLocalCache = true;
      try { persistAutoGoCache(); renderHomePools(); renderAutoGoUI(); } catch (_) {}

      document.getElementById("ag-new-title").value = "";
      document.getElementById("ag-new-desc").value = "";
      if (fileInput) fileInput.value = "";
      document.getElementById("ag-admin-form").classList.add("hidden");

      await selectAutoGoPool(newId);
      const shareUrl = `${location.origin}/?pool=${newId}`;
      navigator.clipboard?.writeText(shareUrl);
      showToast("Auto-GOプールを公開しました！", "success");
    } catch (e) {
      alert("作成に失敗しました: " + (e.message || e));
    } finally {
      btn.disabled = false;
      btn.textContent = "この内容でプールを公開＆招待URL発行";
    }
  };

  
  // 運営ダッシュボード用 Auto-GO プール作成・一覧・削除パネル
      window.renderAdminAutoGoMemberCaps = function(preserve = true) {
        const container = document.getElementById("adm-ag-member-caps");
        if (!container) return;
        const previousValues = preserve
          ? new Map(Array.from(container.querySelectorAll("[data-adm-ag-member-cap]"))
            .map(input => [input.dataset.admAgMemberCap, input.value]))
          : new Map();
        const names = Array.from(new Set(
          (document.getElementById("adm-ag-members")?.value || "")
            .split(/[,、，\n\r]+/)
            .map(name => name.trim())
            .filter(Boolean)
        ));
        const defaultCap = document.getElementById("adm-ag-slot-cap")?.value || "3";
        container.innerHTML = names.map(name => {
          const safeName = escapeAutoGoHtml(name);
          const value = previousValues.get(name) ?? defaultCap;
          return `<label class="block text-[10px] font-bold text-gray-700">${safeName}
            <input type="number" min="1" max="100" value="${escapeAutoGoHtml(value)}" data-adm-ag-member-cap="${safeName}" aria-label="${safeName}の初期募集数" class="mt-1 w-full liquid-glass-input rounded-xl p-2 text-xs text-gray-900">
          </label>`;
        }).join("");
      };

      window.applyAdminAutoGoBulkCap = function() {
        const value = document.getElementById("adm-ag-slot-cap")?.value || "3";
        document.querySelectorAll("[data-adm-ag-member-cap]").forEach(input => { input.value = value; });
      };

      window.createAdminAutoGoPool = async function() {
        let btn = null;
        try {
          if (typeof window.__isAutoGoAdmin !== "function") throw new Error("管理者権限の確認を初期化できません");
          if (!window.__isAutoGoAdmin()) {
            showToast("管理者権限が必要です", "error");
            return;
          }

          const refs = window.__autoGoRefs;
          if (!refs?.db || !refs?.collection || !refs?.serverTimestamp || typeof window.addDoc !== "function") {
            throw new Error("接続の準備ができていません。しばらくしてからもう一度お試しください。");
          }
          btn = document.getElementById("adm-ag-submit-btn");
          if (btn) { btn.disabled = true; btn.textContent = "公開処理中..."; }

          const title = (document.getElementById("adm-ag-title")?.value || "").trim();
          const desc = (document.getElementById("adm-ag-desc")?.value || "").trim();
          const fileInput = document.getElementById("adm-ag-photo");
          if (!title) { showToast("タイトルを入力してください", "error"); return; }

          const minThreshold = Number(document.getElementById("adm-ag-min-threshold")?.value);
          const minCompletedTrades = Number(document.getElementById("adm-ag-min-completed-trades")?.value);
          if (!Number.isInteger(minThreshold) || minThreshold < 2 || minThreshold > 100) {
            showToast("最低成立人数は2〜100の整数で入力してください", "error");
            return;
          }
          if (!Number.isInteger(minCompletedTrades) || minCompletedTrades < 0) {
            showToast("参加に必要な完了評価数は0以上の整数で入力してください", "error");
            return;
          }

          const rawMembers = (document.getElementById("adm-ag-members")?.value || "").trim();
          const memberNames = Array.from(new Set(rawMembers.split(/[,、，\n\r]+/).map(name => name.trim()).filter(Boolean)));
          if (memberNames.length < 2) {
            showToast("希望枠は2種類以上入力してください", "error");
            return;
          }

          const recruitEndRaw = (document.getElementById("adm-ag-recruit-end")?.value || "").trim();
          const recruitEndAt = recruitEndRaw ? new Date(recruitEndRaw).getTime() : 0;
          if (!recruitEndAt || recruitEndAt <= Date.now()) {
            showToast("募集終了日時は現在より後の日時を指定してください", "error");
            return;
          }
          const productCategory = document.getElementById("adm-ag-category")?.value || "album_bonus";
          if (!Object.prototype.hasOwnProperty.call(AUTO_GO_CATEGORY_LABELS, productCategory)) {
            showToast("商品カテゴリを選択してください", "error");
            return;
          }
          const purchaseUrl = (document.getElementById("adm-ag-url")?.value || "").trim();
          if (!/^https:\/\//i.test(purchaseUrl)) {
            showToast("有効な商品購入URL（https://）を入力してください", "error");
            return;
          }
          const albumPriceRaw = document.getElementById("adm-ag-album-price")?.value;
          const albumPrice = albumPriceRaw === "" || albumPriceRaw == null ? 0 : Number(albumPriceRaw);
          if (Number.isNaN(albumPrice) || albumPrice < 0 || albumPrice > 100000) {
            showToast("商品価格は0〜100000の数字で入力してください", "error");
            return;
          }
          const slotCapValue = document.getElementById("adm-ag-slot-cap")?.value;
          const slotCap = slotCapValue === "" || slotCapValue == null ? 3 : Number(slotCapValue);
          if (!Number.isInteger(slotCap) || slotCap < 1 || slotCap > 100) {
            showToast("各枠の初期募集数は1〜100の整数で入力してください", "error");
            return;
          }
          const maxParticipants = Number(document.getElementById("adm-ag-max-participants")?.value || 0);
          if (!Number.isInteger(maxParticipants) || maxParticipants < 0 || maxParticipants > 1000) {
            showToast("全体募集数は0〜1000の整数で入力してください（0は上限なし）", "error");
            return;
          }
          if (maxParticipants > 0 && maxParticipants < minThreshold) {
            showToast("全体募集数は最低成立人数以上にしてください", "error");
            return;
          }
          const maxEntriesPerUser = Number(document.getElementById("adm-ag-max-per-user")?.value || 0);
          if (!Number.isInteger(maxEntriesPerUser) || maxEntriesPerUser < 0 || maxEntriesPerUser > 50) {
            showToast("1人あたりの上限は0〜50の整数で入力してください（0は上限なし）", "error");
            return;
          }
          const shippingCostRule = document.getElementById("adm-ag-shipping-rule")?.value || "consult";
          if (!Object.prototype.hasOwnProperty.call(AUTO_GO_SHIPPING_LABELS, shippingCostRule)) {
            showToast("送料分担ルールを選択してください", "error");
            return;
          }

          let imageUrl = "";
          if (fileInput?.files?.[0]) {
            const reader = new FileReader();
            imageUrl = await new Promise((resolve, reject) => {
              reader.onload = () => {
                const image = new Image();
                image.onload = () => {
                  const canvas = document.createElement("canvas");
                  const scale = Math.min(1, 720 / image.width);
                  canvas.width = image.width * scale;
                  canvas.height = image.height * scale;
                  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
                  resolve(canvas.toDataURL("image/jpeg", 0.8));
                };
                image.onerror = reject;
                image.src = reader.result;
              };
              reader.onerror = reject;
              reader.readAsDataURL(fileInput.files[0]);
            });
          }

          const initialCapPerMember = slotCap;
          const memberCounts = {};
          const memberCaps = {};
          const memberCapInputs = Array.from(document.querySelectorAll("[data-adm-ag-member-cap]"));
          const memberCapValues = new Map(memberCapInputs.map(input => [input.dataset.admAgMemberCap, input.value]));
          for (const member of memberNames) {
            const rawCap = memberCapValues.get(member);
            const memberCap = rawCap === "" || rawCap == null ? 3 : Number(rawCap);
            if (!Number.isInteger(memberCap) || memberCap < 1 || memberCap > 100) {
              showToast(`${member}の初期募集数は1〜100の整数で入力してください`, "error");
              return;
            }
            memberCounts[member] = 0;
            memberCaps[member] = memberCap;
          }
          const minParticipants = Object.values(memberCaps).reduce((sum, cap) => sum + cap, 0);
          const user = refs.auth?.currentUser || window.currentUser;
          if (!user?.uid) throw new Error("ログイン状態を確認できません");

          const isTestPool = !!(document.getElementById("adm-ag-is-test")?.checked);
          const finalTitle = isTestPool && !/^\[TEST\]/i.test(title) ? `[TEST] ${title}` : title;
          await window.addDoc(refs.collection(refs.db, "auto_go_pools"), {
            title: finalTitle,
            description: desc,
            productCategory,
            purchaseUrl,
            unitPriceYen: albumPrice > 0 ? albumPrice : null,
            albumPrice: albumPrice > 0 ? albumPrice : null,
            shippingCostRule,
            maxParticipants,
            maxEntriesPerUser,
            imageUrl,
            memberCountType: memberNames.length,
            memberNames,
            members: memberNames,
            memberCounts,
            memberCaps,
            autoReplenish: document.getElementById("adm-ag-auto-replenish")?.checked !== false,
            minParticipants,
            minThreshold,
            minCompletedTrades,
            targetParticipants: maxParticipants > 0 ? Math.min(minParticipants, maxParticipants) : minParticipants,
            recruitEndAt,
            slotPerMember: initialCapPerMember,
            totalCount: 0,
            status: "recruiting",
            isTest: isTestPool,
            testTag: isTestPool ? "[TEST]" : null,
            entryLocked: false,
            createdBy: user.uid,
            createdAt: refs.serverTimestamp()
          });

          showToast(isTestPool ? "テスト用 Auto-GO プールを作成しました（一般非表示）" : "Auto-GO プールを公開しました！", "success");
          await window.renderAdminAutoGoPanel();
        } catch (error) {
          console.error("createAdminAutoGoPool error:", error);
          const reason = error?.code || error?.message || String(error || "失敗しました");
          try {
            if (typeof window.showToast === "function") showToast("作成エラー: " + reason, "error");
          } catch (toastError) {
            console.error("createAdminAutoGoPool toast error:", toastError);
          }
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "＋ この内容で Auto-GO プールを公開する"; }
        }
      };

  window.saveAutoGoLotterySettings = async function() {
    const refs = window.__autoGoRefs || {};
    if (typeof refs.adminSetAutoGoLotterySettings !== "function") {
      showToast("抽選キャンペーン設定の準備中です。数秒後にもう一度お試しください", "error");
      return;
    }
    const isActive = document.getElementById("admin-ag-lottery-active")?.checked === true;
    const prizeTitle = String(document.getElementById("admin-ag-lottery-prize")?.value || "").trim();
    const targetMode = document.getElementById("admin-ag-lottery-target-mode")?.value || "all_active";
    const selectedPoolId = String(document.getElementById("admin-ag-lottery-pools")?.value || "");
    const poolIds = selectedPoolId ? [selectedPoolId] : [];
    try {
      await refs.adminSetAutoGoLotterySettings({ isActive, prizeTitle, targetMode, poolIds });
      autoGoLotterySettings = { isActive, prizeTitle, targetMode, poolIds };
      try { renderAutoGoUI(); } catch (error) { console.warn("Auto-GO campaign UI refresh:", error); }
      showToast(isActive ? "抽選キャンペーンを開催中にしました" : "抽選キャンペーンを停止しました", "success");
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error("saveAutoGoLotterySettings failed:", error);
      showToast("抽選キャンペーン設定の保存に失敗しました: " + (error.message || "エラー"), "error");
      await window.renderAdminAutoGoPanel();
    }
  };
  window.adminDrawAutoGoLottery = async function(poolId) {
    const refs = window.__autoGoRefs || {};
    if (typeof refs.adminDrawAutoGoLotteryWinner !== "function") {
      showToast("抽選機能の準備中です。数秒後にもう一度お試しください", "error");
      return;
    }
    const confirmed = typeof window.appConfirm === "function"
      ? await window.appConfirm("同意済み参加者から当選者を1名抽選し、当選を確定します。この操作は取り消せません。", "抽選を実行する", true)
      : window.confirm("同意済み参加者から当選者を1名抽選し、当選を確定します。この操作は取り消せません。");
    if (!confirmed) return;
    try {
      const result = await refs.adminDrawAutoGoLotteryWinner({ poolId });
      const winner = result.data?.winner || {};
      showToast(
        result.data?.notificationSent === false
          ? `${winner.userName || "当選者"}さんに当選確定。通知送信に失敗したため、通知設定を確認してください`
          : `${winner.userName || "参加者"}さんが当選しました`,
        result.data?.notificationSent === false ? "error" : "success"
      );
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error("adminDrawAutoGoLottery failed:", error);
      showToast("抽選に失敗しました: " + (error.message || "エラー"), "error");
    }
  };
  window.adminSetAutoGoLotteryShipment = async function(poolId, entryId, shipped) {
    const refs = window.__autoGoRefs || {};
    if (typeof refs.adminSetAutoGoLotteryShipmentStatus !== "function") {
      showToast("発送状況の更新機能が準備中です", "error");
      return;
    }
    try {
      await refs.adminSetAutoGoLotteryShipmentStatus({ poolId, entryId, shipped: shipped === true });
      showToast(shipped ? "発送済みにしました" : "未発送に戻しました", "success");
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error("adminSetAutoGoLotteryShipment failed:", error);
      showToast("発送状況の更新に失敗しました: " + (error.message || "エラー"), "error");
    }
  };

  window.renderAdminAutoGoPanel = async function(container) {
    if (!container) container = document.getElementById("admin-content");
    if (!container) return;
    const pools = [];
    let permWarn = "";
    let lotterySettings = { isActive: false, prizeTitle: "トレカ", targetMode: "all_active", poolIds: [] };
    try {
      const snap = await getDocs(collection(db, "auto_go_pools"));
      snap.forEach(d => pools.push({ id: d.id, ...d.data() }));
    } catch (err) {
      console.warn("auto_go_pools read warn:", err);
      permWarn = `<div class="bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold rounded-xl p-2.5">⚠️ 一部の情報を読み込めませんでした。時間をおいてもう一度お試しください。</div>`;
    }
    try {
      const settingsSnap = await getDoc(doc(db, "app_settings", "auto_go_lottery"));
      if (settingsSnap.exists()) {
        lotterySettings = { ...lotterySettings, ...settingsSnap.data() };
        if (!Array.isArray(lotterySettings.poolIds)) lotterySettings.poolIds = [];
      }
    } catch (error) {
      console.error("Auto-GO lottery settings read failed:", error);
      permWarn += `<div class="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-bold text-amber-800">抽選キャンペーン設定を読み込めませんでした（${escapeAutoGoHtml(error?.code || "error")}）。</div>`;
    }
    pools.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    await Promise.all(pools.map(async (pool) => {
      try {
        const entriesSnap = await getDocs(collection(db, "auto_go_pools", pool.id, "entries"));
        pool.entries = entriesSnap.docs.map(entry => ({
          ...entry.data(),
          id: entry.id,
          uid: entry.data().uid || entry.data().userId || entry.id
        }));
      } catch (error) {
        console.warn("Auto-GO participant list read warn:", pool.id, error);
        pool.entries = [];
      }
      pool.userDocs = {};
      const pending = pool.entries.slice(0, 80);
      for (let start = 0; start < pending.length; start += 10) {
        const slice = pending.slice(start, start + 10);
        await Promise.all(slice.map(async function(entry) {
          try {
            const [userSnap, shipSnap] = await Promise.all([
              getDoc(doc(db, "users", entry.uid)),
              getDoc(doc(db, "users", entry.uid, "private", "shipping"))
            ]);
            const data = userSnap.exists() ? userSnap.data() : {};
            const shipping = shipSnap.exists() ? (shipSnap.data() || {}) : {};
            // 管理画面表示用に非公開配送先を profile へ重ねる（公開ドキュメント自体は変更しない）
            const shipOverlay = {};
            ["name", "zip", "address1", "address2", "phone"].forEach((key) => {
              if (shipping[key] != null && String(shipping[key]).length) shipOverlay[key] = String(shipping[key]);
            });
            data.profile = { ...(data.profile || {}), ...shipOverlay };
            data._privateShipping = shipping;
            pool.userDocs[entry.uid] = data;
          } catch (error) {
            pool.userDocs[entry.uid] = {};
          }
        }));
      }
      if (!window.__agAdminCache) window.__agAdminCache = {};
      window.__agAdminCache[pool.id] = { entries: pool.entries, users: pool.userDocs, pool: pool };
    }));

    const selectablePools = pools.filter((pool) => pool.isTest !== true);
    const selectedLotteryPoolId = String(lotterySettings.poolIds[0] || "");
    const lotteryPoolOptions = selectablePools.map((pool) =>
      `<option value="${escapeAutoGoHtml(pool.id)}" ${pool.id === selectedLotteryPoolId ? "selected" : ""}>${escapeAutoGoHtml(pool.title || pool.id)}（${escapeAutoGoHtml(pool.id)}）</option>`
    ).join("");
    const lotterySettingsHtml = `
      <section class="space-y-3 rounded-2xl border border-pink-200 bg-gradient-to-br from-pink-50 to-white p-4 shadow-sm">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h3 class="text-sm font-black text-pink-950">🎁 Auto-GO トレカ抽選キャンペーン管理</h3>
            <p class="mt-1 text-[10px] leading-relaxed text-pink-900">開催中に対象Auto-GOの予約画面へ参加・住所公開同意を表示します。停止後も同意済み参加者の抽選は実行できます。</p>
          </div>
          <label class="flex shrink-0 items-center gap-2 rounded-full border border-pink-200 bg-white px-3 py-2 text-[11px] font-black text-pink-900">
            <input id="admin-ag-lottery-active" type="checkbox" ${lotterySettings.isActive === true ? "checked" : ""} onchange="window.saveAutoGoLotterySettings()" class="h-4 w-4 accent-pink-600">
            ${lotterySettings.isActive === true ? "開催中（ON）" : "停止中（OFF）"}
          </label>
        </div>
        <label class="block text-[11px] font-bold text-gray-700">今回のプレゼント内容
          <input id="admin-ag-lottery-prize" type="text" maxlength="120" value="${escapeAutoGoHtml(lotterySettings.prizeTitle || "")}" placeholder="例：〇〇 限定トレカ 1枚" class="mt-1 w-full rounded-xl border border-pink-200 bg-white px-3 py-2.5 text-xs text-gray-900">
        </label>
        <label class="block text-[11px] font-bold text-gray-700">対象設定
          <select id="admin-ag-lottery-target-mode" onchange="document.getElementById('admin-ag-lottery-specific-wrap').classList.toggle('hidden', this.value !== 'specific')" class="mt-1 w-full rounded-xl border border-pink-200 bg-white px-3 py-2.5 text-xs text-gray-900">
            <option value="all_active" ${lotterySettings.targetMode !== "specific" ? "selected" : ""}>開催中のすべてのAuto-GO</option>
            <option value="specific" ${lotterySettings.targetMode === "specific" ? "selected" : ""}>特定のAuto-GO</option>
          </select>
        </label>
        <label id="admin-ag-lottery-specific-wrap" class="block text-[11px] font-bold text-gray-700 ${lotterySettings.targetMode === "specific" ? "" : "hidden"}">対象Auto-GO
          <select id="admin-ag-lottery-pools" class="mt-1 w-full rounded-xl border border-pink-200 bg-white px-3 py-2.5 text-xs text-gray-900">
            <option value="">選択してください</option>
            ${lotteryPoolOptions}
          </select>
        </label>
        <button type="button" onclick="window.saveAutoGoLotterySettings()" class="w-full rounded-xl bg-pink-600 px-4 py-2.5 text-xs font-black text-white">キャンペーン内容を保存</button>
      </section>`;

    const poolRows = pools.length === 0
      ? '<p class="text-xs text-gray-400 text-center py-6 bg-white/60 rounded-2xl border border-white">登録済みのAuto-GOプールはまだありません</p>'
      : pools.map(p => {
          const members = p.memberNames || p.members || [];
          const counts = p.memberCounts || {};
          const caps = p.memberCaps || {};
          const breakdown = members.map(m => `${m}: ${counts[m] || 0}/${caps[m] || p.slotPerMember || 0}`).join(" / ");
          const unitPrice = autoGoUnitPrice(p);
          const maxParticipants = Number(p.maxParticipants) || 0;
          const participants = (p.entries || []).map(entry => {
            const xId = getAutoGoXId(entry);
            const canRemove = !["unshipped_penalty", "cancelled"].includes(entry.status);
            const late = agPurchaseLate(entry) || agShipLate(entry);
            return `<div class="flex items-center justify-between gap-2 text-[10px] border-t border-gray-100 py-1 ${late ? "ag-person-late rounded-lg px-1" : ""}">
                <button type="button" data-ag-act="person" data-pool-id="${escapeAutoGoHtml(p.id)}" data-uid="${escapeAutoGoHtml(entry.uid)}" data-entry-id="${escapeAutoGoHtml(entry.id || entry.uid)}" onclick="window.openAutoGoPerson(this.getAttribute('data-pool-id'), this.getAttribute('data-uid'), this.getAttribute('data-entry-id'))" class="min-w-0 flex-1 truncate text-left font-bold ${late ? "text-red-700" : "text-gray-800"}" style="position:relative;z-index:6;touch-action:manipulation;">${escapeAutoGoHtml(entry.userName || "参加者")} · ${escapeAutoGoHtml(entry.wantedMember || "")} · 登録内容: ${escapeAutoGoHtml(entry.pulledMember || entry.openedCard || "未登録")} · ${escapeAutoGoHtml(entry.status || "")}${late ? " · 期限超過" : ""}</button>
                ${(() => {
                  const revealPhoto = agImageList(entry).reveal[0] || "";
                  return revealPhoto
                    ? `<button type="button" onclick="window.openAutoGoImagePreview(this.dataset.image)" data-image="${escapeAutoGoHtml(revealPhoto)}" aria-label="開封写真を拡大表示" class="shrink-0 rounded-lg border border-pink-200 bg-pink-50 p-0.5"><img src="${escapeAutoGoHtml(revealPhoto)}" alt="開封登録写真" loading="lazy" decoding="async" class="h-10 w-10 rounded-md object-cover"><span class="sr-only">開封写真を拡大</span></button>`
                    : "";
                })()}
                ${xId ? `<a href="https://x.com/${encodeURIComponent(xId)}" target="_blank" rel="noopener" class="ml-1 text-blue-600 underline">@${escapeAutoGoHtml(xId)}</a>` : ""}
                ${canRemove ? `<button type="button" data-pool="${escapeAutoGoHtml(p.id)}" data-uid="${escapeAutoGoHtml(entry.uid)}" data-entry-id="${escapeAutoGoHtml(entry.id || entry.uid)}" onclick="window.adminRemoveAutoGoEntry(this.dataset.pool,this.dataset.uid,this.dataset.entryId)" class="shrink-0 text-red-600 underline">除外</button>` : ""}
            </div>`;
          }).join("");
          const lotteryEntries = (p.entries || []).filter((entry) => entry.agreedAddressDisclosure === true);
          const lotteryWinner = lotteryEntries.find((entry) => entry.lotteryWinner === true);
          const lotteryTargeted = p.isTest !== true && lotterySettings.isActive === true &&
            ["recruiting", "activating", "active"].includes(p.status) &&
            (
              lotterySettings.targetMode === "all_active" ||
              (lotterySettings.targetMode === "specific" &&
                Array.isArray(lotterySettings.poolIds) &&
                lotterySettings.poolIds.includes(p.id))
            );
          const lotteryEligible = lotteryEntries.filter((entry) =>
            !["cancelled", "canceled", "unshipped_penalty"].includes(String(entry.status || ""))
          );
          const lotteryParticipantsHtml = lotteryEntries.length
            ? lotteryEntries.map((entry) => `
              <div class="rounded-lg border border-pink-100 bg-white p-2 text-[10px]">
                <p class="font-black text-gray-900">${escapeAutoGoHtml(entry.userName || "参加者")} · UID ${escapeAutoGoHtml(entry.uid)}</p>
                <p class="mt-0.5 text-gray-600">同意日時：${escapeAutoGoHtml(agFormatTime(entry.agreedAt) || "不明")}${entry.lotteryWinner ? " · 🎉 当選" : ""}</p>
              </div>`).join("")
            : '<p class="text-[10px] text-gray-500">同意済み参加者はいません。</p>';
          const lotteryAddress = lotteryWinner && lotteryWinner.lotteryAddress || {};
          const lotteryWinnerHtml = lotteryWinner
            ? `<div class="space-y-1 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[10px] text-gray-800">
                <p class="font-black text-emerald-900">🎉 当選者：${escapeAutoGoHtml(lotteryWinner.userName || "参加者")} · UID ${escapeAutoGoHtml(lotteryWinner.uid)}</p>
                <p>同意日時：${escapeAutoGoHtml(agFormatTime(lotteryWinner.agreedAt) || "不明")}</p>
                <p>郵便番号：${escapeAutoGoHtml(lotteryAddress.zip || "未入力")}</p>
                <p>住所：${escapeAutoGoHtml([lotteryAddress.prefecture, lotteryAddress.cityAddress].filter(Boolean).join(" ") || "未入力")}</p>
                <p>宛名：${escapeAutoGoHtml(lotteryAddress.name || "未入力")} · 電話番号：${escapeAutoGoHtml(lotteryAddress.phone || "未入力")}</p>
                <p class="font-bold">発送ステータス：${lotteryWinner.lotteryShipped === true ? "発送済み" : "未発送"}</p>
                <button type="button" onclick="window.adminSetAutoGoLotteryShipment('${escapeAutoGoHtml(p.id)}','${escapeAutoGoHtml(lotteryWinner.id)}',${lotteryWinner.lotteryShipped !== true})" class="mt-1 rounded-lg bg-emerald-700 px-3 py-2 font-bold text-white">${lotteryWinner.lotteryShipped === true ? "未発送に戻す" : "発送済みにする"}</button>
              </div>`
            : "";
          const lotteryManagementHtml = lotteryTargeted || lotteryEntries.length
            ? `<section class="space-y-2 rounded-xl border border-pink-200 bg-pink-50/70 p-2.5">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-[11px] font-black text-pink-950">🎁 抽選キャンペーン参加者（同意済み ${lotteryEntries.length}人）</p>
                  <button type="button" onclick="window.adminDrawAutoGoLottery('${escapeAutoGoHtml(p.id)}')" ${!lotteryEligible.length || lotteryWinner ? "disabled" : ""} class="shrink-0 rounded-lg bg-pink-600 px-3 py-2 text-[10px] font-black text-white disabled:bg-gray-300">🎲 ランダム抽選を実行する</button>
                </div>
                ${lotteryParticipantsHtml}
                ${lotteryWinnerHtml}
              </section>`
            : "";
          const isTest = p.isTest === true;
          const locked = p.entryLocked === true;
          return `
            <div class="bg-white/85 rounded-2xl p-3.5 border ${isTest ? "border-amber-300 ring-1 ring-amber-200" : "border-white"} shadow-sm space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-2.5 min-w-0">
                  ${p.imageUrl ? `<img src="${p.imageUrl}" loading="lazy" decoding="async" class="w-12 h-12 rounded-xl object-cover shrink-0 border border-gray-100">` : '<div class="w-12 h-12 rounded-xl bg-purple-100 flex items-center justify-center text-lg shrink-0">⚡</div>'}
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      ${isTest ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 text-amber-900">[TEST]</span>' : ""}
                      ${locked ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-200 text-rose-900">ENTRY LOCK</span>' : ""}
                      <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${p.status === 'recruiting' ? 'bg-green-100 text-green-700' : 'bg-purple-100 text-purple-700'}">${p.status === 'recruiting' ? '募集中' : p.status}</span>
                      <span class="text-[11px] font-bold text-gray-500">${p.totalCount || 0} / ${maxParticipants || p.targetParticipants || 20}人 · 成立${p.minThreshold || p.minParticipants || 20}</span>
                    </div>
                    <p class="text-sm font-black text-gray-900 truncate mt-0.5">${escapeAutoGoHtml(p.title || "無題プール")}</p>
                  </div>
                </div>
                ${p.status === "active" ? `<span class="shrink-0 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-xl border border-emerald-200">✅ 成立済</span>` : `<span class="shrink-0 text-[11px] font-bold text-amber-700 bg-amber-50 px-2.5 py-1.5 rounded-xl border border-amber-200">${p.status === "cancelled" || p.recruitmentClosedAt ? "募集終了" : "自動成立待ち"}</span>`}
              </div>
              <p class="text-[10px] font-bold text-purple-700">${escapeAutoGoHtml(autoGoCategoryLabel(p))} · ${unitPrice > 0 ? `目安定価 ¥${unitPrice.toLocaleString("ja-JP")}` : "価格は商品ページ参照"} · 送料: ${escapeAutoGoHtml(autoGoShippingLabel(p))}</p>
              <div class="flex flex-wrap gap-2">
                ${(p.status === "cancelled" || p.recruitmentClosedAt) ? `<button type="button" disabled class="text-[11px] font-bold text-gray-500 bg-gray-100 px-3 py-2 rounded-xl border border-gray-200 min-h-[40px]">募集終了済み</button>` : `<button type="button" data-ag-act="close" data-pool-id="${escapeAutoGoHtml(p.id)}" onclick="window.closeAdminAutoGoRecruit(this.getAttribute('data-pool-id'))" class="text-[11px] font-bold text-amber-900 bg-amber-100 px-3 py-2 rounded-xl border border-amber-300 min-h-[40px]" style="position:relative;z-index:6;touch-action:manipulation;">募集終了</button>`}
                <button type="button" data-ag-act="delete" data-pool-id="${escapeAutoGoHtml(p.id)}" onclick="window.deleteAdminAutoGoPool(this.getAttribute('data-pool-id'))" class="text-[11px] font-bold text-white bg-red-500 px-3 py-2 rounded-xl min-h-[40px]" style="position:relative;z-index:6;touch-action:manipulation;">削除</button>
              </div>
              ${isAutoGoPoolAccepting(p) ? `<button type="button" data-pool-id="${escapeAutoGoHtml(p.id)}" onclick="window.replenishAdminAutoGoMemberCaps(this.getAttribute('data-pool-id'), this)" class="w-full text-[11px] font-bold text-white bg-indigo-600 px-3 py-2 rounded-xl min-h-[40px]" style="position:relative;z-index:6;touch-action:manipulation;">各メンバーの残り枠を3枠以上に補充</button>` : ""}
              <div class="rounded-xl border border-purple-100 bg-purple-50/60 p-2.5 space-y-1.5">
                <p class="text-[10px] font-bold text-purple-800">現在の募集終了：${escapeAutoGoHtml(agTimeMs(p.recruitEndAt) ? agFormatTime(p.recruitEndAt) : "未設定")}${p.recruitmentClosedAt ? "（受付停止中）" : ""}</p>
                <label class="block text-[10px] font-bold text-gray-700">募集期間を変更
                  <input type="datetime-local" data-ag-recruit-end="${escapeAutoGoHtml(p.id)}" value="${escapeAutoGoHtml(agDateTimeLocalValue(p.recruitEndAt))}" class="mt-1 w-full liquid-glass-input px-2 py-2 text-xs text-gray-900">
                </label>
                <button type="button" data-pool-id="${escapeAutoGoHtml(p.id)}" onclick="window.updateAdminAutoGoRecruitEnd(this.getAttribute('data-pool-id'), this.parentElement.querySelector('[data-ag-recruit-end]'))" class="w-full text-[11px] font-bold text-white bg-purple-600 px-3 py-2 rounded-xl min-h-[40px]" style="position:relative;z-index:6;touch-action:manipulation;">募集期間を保存</button>
                <p class="text-[10px] text-gray-500">未来の日時にすると募集を再開します。過去の日時にすると受付を止めて、参加者の購入登録を出せます。</p>
              </div>
              <p class="text-[11px] text-gray-600 line-clamp-2">${escapeAutoGoHtml(p.description || "")}</p>
              <div class="text-[10px] font-bold text-purple-700 bg-purple-50/80 px-2.5 py-1.5 rounded-xl">${escapeAutoGoHtml(breakdown)}</div>
              <label class="flex items-center gap-2 rounded-xl border border-purple-100 bg-purple-50/70 px-3 py-2 text-[10px] font-bold text-purple-900">
                <input type="checkbox" data-pool-id="${escapeAutoGoHtml(p.id)}" ${p.autoReplenish !== false ? "checked" : ""} onchange="window.updateAdminAutoGoAutoReplenish(this.getAttribute('data-pool-id'), this)" class="h-4 w-4 accent-purple-600">
                枠が埋まったら自動で1枠追加する
              </label>
              ${agMatchDiagram(p)}
              <div class="rounded-xl border border-gray-100 px-2.5 py-1.5">
                <p class="text-[10px] font-bold text-gray-600">参加者 ${p.entries?.length || 0}人</p>
                ${participants || '<p class="text-[10px] text-gray-400 py-1">参加者はいません</p>'}
              </div>
              ${lotteryManagementHtml}
              ${typeof window.__agAdminOpsHtml === "function" ? window.__agAdminOpsHtml(p) : ""}
            </div>
          `;
        }).join("");

    container.innerHTML = `
      <div class="space-y-4">
        ${permWarn}
        ${lotterySettingsHtml}
        <button onclick="openAgGuide()" class="w-full py-3 rounded-2xl bg-red-500 text-white font-black text-sm shadow-sm min-h-[48px]">📖 仕組み（必ずお読みください）</button>

        <div class="bg-amber-50 rounded-2xl p-4 border-2 border-dashed border-amber-300 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-sm font-black text-amber-950">🧪 テストモード（ドライラン）</h3>
            <span class="text-[10px] font-bold text-amber-800 bg-amber-200 px-2 py-0.5 rounded-full">一般非表示</span>
          </div>
          <p class="text-[11px] text-amber-900 leading-relaxed">ワンタップで [TEST] プールを作成し、ダミー投入で自動成立・割り当てを何度でも検証できます。本番データには影響しません。</p>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button type="button" onclick="window.createAdminAutoGoTestPool(5)" class="min-h-[48px] rounded-xl bg-amber-600 text-white text-[11px] font-black active:scale-[0.99]">テスト作成 5人</button>
            <button type="button" onclick="window.createAdminAutoGoTestPool(10)" class="min-h-[48px] rounded-xl bg-amber-600 text-white text-[11px] font-black">テスト作成 10人</button>
            <button type="button" onclick="window.createAdminAutoGoTestPool(15)" class="min-h-[48px] rounded-xl bg-amber-600 text-white text-[11px] font-black">テスト作成 15人</button>
            <button type="button" onclick="window.createAdminAutoGoTestPool(20)" class="min-h-[48px] rounded-xl bg-amber-700 text-white text-[11px] font-black">テスト作成 20人</button>
          </div>
        </div>

        <div class="bg-white/90 rounded-2xl p-4 border border-white shadow-sm space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-black text-gray-900">⚡ 新規 Auto-GO プール作成</h3>
            <span class="text-[10px] font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-full">管理者専用</span>
          </div>

          <label class="flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer">
            <input id="adm-ag-is-test" type="checkbox" class="rounded accent-amber-600 w-5 h-5">
            <span class="text-[12px] font-bold text-amber-950">[TEST] テスト用として作成（一般一覧・通知に出さない）</span>
          </label>

          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">商品名 / グッズ・アルバム名</label>
            <input id="adm-ag-title" type="text" placeholder="例: ILLIT 公式ペンライト / ラキドロ特典 共同購入" class="w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
          </div>

          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">募集種別</label>
            <select id="adm-ag-category" class="w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
              <option value="album_bonus">アルバム・封入特典枠</option>
              <option value="official_goods">MD・公式グッズ</option>
              <option value="random_goods">ランダムグッズ（アクスタ・缶バッジ等）</option>
              <option value="store_bonus">ラキドロ・店舗特典</option>
              <option value="other">その他グッズ</option>
            </select>
          </div>

          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">商品購入URL</label>
            <input id="adm-ag-url" type="url" required placeholder="https://..." class="w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
          </div>

          <div class="grid grid-cols-2 gap-2">
            <label class="block text-[11px] font-bold text-gray-700">1点あたりの目安定価（円）
              <input id="adm-ag-album-price" type="number" min="0" max="100000" value="" placeholder="例: 3500" class="mt-1 w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
              <span class="text-[9px] text-gray-400 font-medium">参加者が各自で購入する価格の目安</span>
            </label>
            <label class="block text-[11px] font-bold text-gray-700">最低成立人数
              <input id="adm-ag-min-threshold" type="number" min="2" max="100" value="20" class="mt-1 w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
            </label>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <label class="block text-[11px] font-bold text-gray-700">各枠の初期募集数（一括入力）
              <input id="adm-ag-slot-cap" type="number" min="1" max="100" value="3" oninput="window.applyAdminAutoGoBulkCap()" class="mt-1 w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
            </label>
            <label class="block text-[11px] font-bold text-gray-700">全体の募集上限（0=なし）
              <input id="adm-ag-max-participants" type="number" min="0" max="1000" value="0" class="mt-1 w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
            </label>
          </div>
          <label class="flex items-center gap-2 rounded-xl border border-purple-100 bg-purple-50/70 px-3 py-2 text-[11px] font-bold text-purple-900">
            <input id="adm-ag-auto-replenish" type="checkbox" checked class="h-4 w-4 accent-purple-600">
            枠が埋まったら自動で1枠追加する
          </label>
          <div class="grid grid-cols-2 gap-2">
            <label class="block text-[11px] font-bold text-gray-700">1人あたり購入上限枠数（0=なし）
              <input id="adm-ag-max-per-user" type="number" min="0" max="50" value="0" class="mt-1 w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
            </label>
            <label class="block text-[11px] font-bold text-gray-700">送料分担ルール
              <select id="adm-ag-shipping-rule" class="mt-1 w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
                <option value="included">商品価格に含む</option>
                <option value="split">参加者で均等分担</option>
                <option value="organizer">主催者負担</option>
                <option value="each">各自負担</option>
                <option value="consult" selected>別途相談</option>
              </select>
            </label>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-gray-700">参加に必要な完了評価数
              <input id="adm-ag-min-completed-trades" type="number" min="0" value="0" class="mt-1 w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900">
            </label>
          </div>

          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">特典・商品サムネイル画像</label>
            <input id="adm-ag-photo" type="file" accept="image/*" class="w-full text-xs text-gray-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-purple-50 file:text-purple-700">
          </div>

          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">募集要項・説明文</label>
            <textarea id="adm-ag-desc" rows="3" placeholder="例: 公式MD共同購入。希望グッズ枠ごとに募集し、成立後に各自で購入します。" class="w-full liquid-glass-input rounded-xl p-2.5 text-xs text-gray-900"></textarea>
          </div>

          <div>
                  <label class="block text-[11px] font-bold text-gray-700 mb-1">メンバー・グッズ種類別の枠名（カンマ・読点・改行区切り）</label>
                  <textarea id="adm-ag-members" rows="2" placeholder="例：ユナ, A Ver., B Ver., アクスタ, 缶バッジ" oninput="window.renderAdminAutoGoMemberCaps()" class="w-full liquid-glass-input px-3 py-2 text-xs">ユナ, ミンジュ, モカ, ウォンヒ, イロハ</textarea>
                  <p class="text-[10px] text-gray-400 mt-0.5">※ メンバー名のほか、〇〇Ver.・賞名・グッズ種類など自由な枠名を登録できます。枠数は一括設定後にメンバー別に調整できます。</p>
                  <div id="adm-ag-member-caps" class="mt-2 grid grid-cols-2 gap-2"></div>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-gray-700 mb-1">募集終了日時（締め切り）</label>
                  <input id="adm-ag-recruit-end" type="datetime-local" required class="w-full liquid-glass-input px-3 py-2 text-xs">
                  <p class="text-[10px] text-gray-400 mt-0.5">※ 指定日時を過ぎると自動的に新規参加の受付を終了します</p>
                </div>
                <button id="adm-ag-submit-btn" type="button" onclick="window.createAdminAutoGoPool()" class="w-full bg-gradient-to-r from-purple-600 to-pink-500 text-white font-black text-xs py-3 rounded-xl shadow-md active:scale-[0.99] transition">
            ＋ この内容で Auto-GO プールを公開する
          </button>
        </div>

        <div class="space-y-2">
          <h4 class="text-xs font-black text-gray-800 px-1">📋 公開中の Auto-GO プール一覧（${pools.length}件）</h4>
          ${poolRows}
        </div>
      </div>
    `;
    window.renderAdminAutoGoMemberCaps(false);
  };

  window.deleteAdminAutoGoPool = async function(poolId) {
    if (typeof window.__isAutoGoAdmin !== "function" || window.__isAutoGoAdmin() !== true) {
      if (typeof showToast === "function") showToast("管理者だけが削除できます", "error");
      return;
    }
    let agreed = false;
    if (typeof window.appConfirm === "function") {
      agreed = await window.appConfirm("この Auto-GO プールを削除しますか？参加データも消えます。", "削除する", true);
    } else {
      agreed = window.confirm("この Auto-GO プールを削除しますか？参加データも消えます。");
    }
    if (!agreed) return;
    const refs = window.__autoGoRefs || {};
    const deleteFn = refs.deleteDoc || window.deleteDoc;
    const docFn = refs.doc || window.doc;
    const getDocsFn = refs.getDocs || window.getDocs;
    const collectionFn = refs.collection || window.collection;
    const database = refs.db || window.db;
    if (typeof deleteFn !== "function" || typeof docFn !== "function" || typeof getDocsFn !== "function" || typeof collectionFn !== "function" || !database) {
      if (typeof showToast === "function") showToast("削除機能の準備中です。数秒後にもう一度押してください", "error");
      return;
    }
    try {
      const entrySnap = await getDocsFn(collectionFn(database, "auto_go_pools", poolId, "entries"));
      for (let i = 0; i < entrySnap.docs.length; i++) {
        await deleteFn(entrySnap.docs[i].ref);
      }
      await deleteFn(docFn(database, "auto_go_pools", poolId));
      allPools = allPools.filter(function (pool) { return pool && pool.id !== poolId; });
      if (activePoolId === poolId) {
        activePoolId = allPools[0] ? allPools[0].id : "";
        currentPoolData = allPools[0] || null;
      }
      try { persistAutoGoCache(); renderHomePools(); } catch (_) {}
      if (typeof showToast === "function") showToast("プールを削除しました", "info");
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error(error);
      const message = error && error.message ? error.message : "失敗しました";
      if (typeof showToast === "function") showToast("削除エラー: " + message, "error");
    }
  };
  window.closeAdminAutoGoRecruit = async function(poolId) {
    if (typeof window.__isAutoGoAdmin !== "function" || window.__isAutoGoAdmin() !== true) {
      if (typeof showToast === "function") showToast("管理者だけが募集を終了できます", "error");
      return;
    }
    let agreed = false;
    if (typeof window.appConfirm === "function") {
      agreed = await window.appConfirm("このプールの新規募集を終了しますか？今いる参加者の購入・発送情報は残します。", "募集を終了する", true);
    } else {
      agreed = window.confirm("このプールの新規募集を終了しますか？今いる参加者の購入・発送情報は残します。");
    }
    if (!agreed) return;
    const refs = window.__autoGoRefs || {};
    if (!refs.db || typeof refs.doc !== "function" || typeof refs.updateDoc !== "function") {
      if (typeof showToast === "function") showToast("募集終了の準備中です。数秒後にもう一度押してください", "error");
      return;
    }
    try {
      await refs.updateDoc(refs.doc(refs.db, "auto_go_pools", poolId), {
        recruitmentClosedAt: refs.serverTimestamp ? refs.serverTimestamp() : new Date()
      });
      const closedAt = Date.now();
      allPools.forEach(function (pool) { if (pool && pool.id === poolId) pool.recruitmentClosedAt = closedAt; });
      if (currentPoolData && (activePoolId === poolId || currentPoolData.id === poolId)) currentPoolData.recruitmentClosedAt = closedAt;
      try { persistAutoGoCache(); renderAutoGoUI(); renderPoolTabs(); } catch (_) {}
      if (typeof showToast === "function") showToast("新規の募集を終了しました", "success");
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error(error);
      const message = error && error.message ? error.message : "失敗しました";
      if (typeof showToast === "function") showToast("募集終了に失敗しました: " + message, "error");
    }
  };
  window.updateAdminAutoGoRecruitEnd = async function(poolId, inputEl) {
    if (typeof window.__isAutoGoAdmin !== "function" || window.__isAutoGoAdmin() !== true) {
      if (typeof showToast === "function") showToast("管理者だけが募集期間を変更できます", "error");
      return;
    }
    const input = inputEl || document.querySelector('[data-ag-recruit-end="' + poolId + '"]');
    const raw = String((input && input.value) || "").trim();
    const ms = raw ? new Date(raw).getTime() : 0;
    if (!ms || Number.isNaN(ms)) {
      if (typeof showToast === "function") showToast("募集終了日時を入力してください", "error");
      return;
    }
    const refs = window.__autoGoRefs || {};
    if (!refs.db || typeof refs.doc !== "function" || typeof refs.updateDoc !== "function") {
      if (typeof showToast === "function") showToast("更新の準備中です。数秒後にもう一度押してください", "error");
      return;
    }
    const patch = { recruitEndAt: new Date(ms) };
    if (ms <= Date.now()) {
      patch.recruitmentClosedAt = typeof refs.serverTimestamp === "function" ? refs.serverTimestamp() : new Date();
    } else {
      patch.recruitmentClosedAt = null;
      patch.entryLocked = false;
      if (typeof refs.deleteField === "function") patch.recruitmentClosedAt = refs.deleteField();
    }
    try {
      await refs.updateDoc(refs.doc(refs.db, "auto_go_pools", poolId), patch);
      allPools.forEach(function (pool) {
        if (!pool || pool.id !== poolId) return;
        pool.recruitEndAt = ms;
        if (ms <= Date.now()) pool.recruitmentClosedAt = Date.now();
        else { pool.recruitmentClosedAt = null; pool.entryLocked = false; }
      });
      if (currentPoolData && (activePoolId === poolId || currentPoolData.id === poolId)) {
        currentPoolData.recruitEndAt = ms;
        if (ms <= Date.now()) currentPoolData.recruitmentClosedAt = Date.now();
        else { currentPoolData.recruitmentClosedAt = null; currentPoolData.entryLocked = false; }
      }
      try { persistAutoGoCache(); renderAutoGoUI(); } catch (_) {}
      if (typeof showToast === "function") {
        showToast(ms <= Date.now() ? "募集を終了に更新しました。購入登録を表示できます" : "募集期間を更新しました", "success");
      }
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error(error);
      const message = error && error.message ? error.message : "失敗しました";
      if (typeof showToast === "function") showToast("募集期間の更新に失敗しました: " + message, "error");
    }
  };
  window.updateAdminAutoGoAutoReplenish = async function(poolId, checkbox) {
    const previousValue = allPools.find((pool) => pool?.id === poolId)?.autoReplenish !== false;
    if (typeof window.__isAutoGoAdmin !== "function" || window.__isAutoGoAdmin() !== true) {
      if (typeof showToast === "function") showToast("管理者だけが設定を変更できます", "error");
      if (checkbox) checkbox.checked = previousValue;
      return;
    }
    const refs = window.__autoGoRefs || {};
    if (!refs.db || typeof refs.doc !== "function" || typeof refs.updateDoc !== "function") {
      if (typeof showToast === "function") showToast("設定更新の準備中です。数秒後にもう一度お試しください", "error");
      if (checkbox) checkbox.checked = previousValue;
      return;
    }
    const enabled = checkbox.checked === true;
    checkbox.disabled = true;
    try {
      await refs.updateDoc(refs.doc(refs.db, "auto_go_pools", poolId), { autoReplenish: enabled });
      allPools.forEach((pool) => {
        if (pool?.id === poolId) pool.autoReplenish = enabled;
      });
      if (currentPoolData?.id === poolId) currentPoolData.autoReplenish = enabled;
      try { persistAutoGoCache(); renderAutoGoUI(); } catch (_) {}
      if (typeof showToast === "function") showToast(enabled ? "自動補充をONにしました" : "自動補充をOFFにしました", "success");
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error("Auto-GO auto-replenish setting update failed:", error);
      if (checkbox) checkbox.checked = previousValue;
      if (typeof showToast === "function") showToast("自動補充設定を更新できませんでした: " + (error?.message || "エラー"), "error");
    } finally {
      if (checkbox.isConnected) checkbox.disabled = false;
    }
  };
  window.replenishAdminAutoGoMemberCaps = async function(poolId, button) {
    if (typeof window.__isAutoGoAdmin !== "function" || window.__isAutoGoAdmin() !== true) {
      if (typeof showToast === "function") showToast("管理者だけが操作できます", "error");
      return;
    }
    if (typeof window.confirm === "function" &&
        !window.confirm("この募集の各メンバーについて、残り枠が3未満の場合に3枠まで補充します。すでに3枠以上あるメンバーは変更しません。実行しますか？")) {
      return;
    }
    const refs = window.__autoGoRefs || {};
    if (!refs.db || typeof refs.doc !== "function" || typeof refs.runTransaction !== "function") {
      if (typeof showToast === "function") showToast("枠の補充機能が準備中です。数秒後にもう一度お試しください", "error");
      return;
    }
    if (button) button.disabled = true;
    try {
      const poolRef = refs.doc(refs.db, "auto_go_pools", poolId);
      const result = await refs.runTransaction(refs.db, async function(transaction) {
        const poolSnap = await transaction.get(poolRef);
        if (!poolSnap.exists()) throw new Error("募集データが見つかりません");
        const pool = poolSnap.data() || {};
        if (!isAutoGoPoolAccepting(pool)) throw new Error("この募集は受付中ではありません");

        const members = (Array.isArray(pool.members) && pool.members.length
          ? pool.members
          : Array.isArray(pool.memberNames) ? pool.memberNames : [])
          .filter((member, index, list) => typeof member === "string" && member.trim() && list.indexOf(member) === index);
        if (!members.length) throw new Error("メンバー情報がありません");

        const caps = { ...(pool.memberCaps || {}) };
        const counts = pool.memberCounts || {};
        const backendDefaultCap = members.length === 5 ? 4 : members.length === 4 ? 5 : 0;
        const displayFallbackCap = Math.max(
          Number(pool.slotPerMember) || 0,
          Math.max(1, Math.ceil((Number(pool.targetParticipants) || 20) / members.length))
        );
        const fallbackCap = Math.max(backendDefaultCap, displayFallbackCap);
        let changedMembers = 0;
        members.forEach((member) => {
          const count = Math.max(0, Number(counts[member]) || 0);
          const existingCap = Number(caps[member]);
          const hasStoredCap = Number.isFinite(existingCap) && existingCap > 0;
          const effectiveCap = hasStoredCap ? existingCap : fallbackCap;
          const minimumCap = count + 3;
          const nextCap = Math.max(effectiveCap, minimumCap);
          if (!hasStoredCap || nextCap > effectiveCap) {
            caps[member] = nextCap;
            changedMembers += 1;
          }
        });
        if (!changedMembers) return { changedMembers: 0, memberCaps: caps };

        const patch = { memberCaps: caps };
        if (pool.autoReplenish !== false) {
          patch.targetParticipants = members.reduce((total, member) => total + (Number(caps[member]) || 0), 0);
        }
        transaction.update(poolRef, patch);
        return { changedMembers, memberCaps: caps, targetParticipants: patch.targetParticipants };
      });

      allPools.forEach((pool) => {
        if (pool?.id !== poolId) return;
        pool.memberCaps = result.memberCaps;
        if (result.targetParticipants != null) pool.targetParticipants = result.targetParticipants;
      });
      if (currentPoolData?.id === poolId) {
        currentPoolData.memberCaps = result.memberCaps;
        if (result.targetParticipants != null) currentPoolData.targetParticipants = result.targetParticipants;
      }
      try { persistAutoGoCache(); renderAutoGoUI(); } catch (_) {}
      if (typeof showToast === "function") {
        showToast(result.changedMembers
          ? `${result.changedMembers}人分の残り枠を3枠以上に補充しました`
          : "すべてのメンバーに3枠以上あります。枠数は変更していません",
        "success");
      }
      await window.renderAdminAutoGoPanel();
    } catch (error) {
      console.error("Auto-GO member slot replenishment failed:", error);
      if (typeof showToast === "function") {
        showToast("メンバー枠を補充できませんでした: " + (error?.message || "エラー"), "error");
      }
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  };
  window.__selectAutoGoPool = function(poolId) {
    if (typeof selectAutoGoPool === "function") {
      return selectAutoGoPool(poolId);
    }
  };
  window.__renderAutoGoCached = function() {
    if (currentPoolData) {
      try { renderAutoGoUI(); } catch (e) {}
      return true;
    }
    return false;
  };
  window.__loadAutoGoPools = initPoolsListListener;
  function hydrateAutoGoFromLocalCache() {
    let snap = null;
    try { snap = window.SWR && window.SWR.readAutoGo && window.SWR.readAutoGo(); } catch (_) {}
    if (!snap && window.__swrBootAutoGo && Array.isArray(window.__swrBootAutoGo.pools)) snap = window.__swrBootAutoGo;
    if (!snap || !Array.isArray(snap.pools) || !snap.pools.length) return false;
    allPools = snap.pools;
    poolsHaveLoaded = true;
    poolsHaveLocalCache = true;
    const viewId = snap.activePoolId && snap.views && snap.views[snap.activePoolId]
      ? snap.activePoolId
      : (allPools[0] && allPools[0].id);
    if (viewId && snap.views && snap.views[viewId] && snap.views[viewId].pool) {
      if (!requestedPoolId) activePoolId = viewId;
      currentPoolData = snap.views[viewId].pool;
      currentUserEntries = Array.isArray(snap.views[viewId].myEntries) ? snap.views[viewId].myEntries.slice() : [];
      currentPrimaryEntry = currentUserEntries[0] || null;
      currentEntryData = currentPrimaryEntry;
    } else if (!activePoolId && allPools[0]) {
      activePoolId = allPools[0].id;
      currentPoolData = allPools[0];
    }
    if (Array.isArray(snap.userEntries) && snap.userEntries.length && !userCampaignEntries.length) {
      userCampaignEntries = snap.userEntries.slice();
    }
    try { renderHomePools(); } catch (_) {}
    try { if (currentPoolData) renderAutoGoUI(); } catch (_) {}
    return true;
  }
  hydrateAutoGoFromLocalCache();
  // ホーム表示中に先読みして、開いた瞬間すぐ出るようにする
  setTimeout(function() {
    try { initPoolsListListener({ prefetch: true }); } catch (e) {}
  }, 0);

  async function initPoolsListListener(opts) {
    const options = opts || {};
    const modal = document.getElementById("autogo-modal");
    const quiet = options.prefetch === true && (!modal || modal.classList.contains("hidden"));
    if (quiet) window.__agQuietPrefetch = true;
    try {
      return await loadAutoGoPoolsInner(opts);
    } catch (error) {
      console.error("Auto-GO load error:", error);
      isAutoGoLoading = false;
      clearAutoGoLoadTimeout();
      const message = (error && error.message) ? error.message : "読み込めませんでした";
      const pendingId = activePoolId || requestedPoolId || window.__pendingAutoGoPoolId || "";
      if (pendingId && window.__autoGoRefs) {
        try { await selectAutoGoPool(pendingId); } catch (selectError) { console.warn(selectError); }
      }
      if (currentPoolData) {
        try { renderAutoGoUI(); } catch (renderError) { console.warn(renderError); }
        return;
      }
      const titleEl = document.getElementById("ag-pool-title");
      const descEl = document.getElementById("ag-pool-desc");
      if (titleEl) titleEl.textContent = "Auto-GOを開けませんでした";
      if (descEl) {
        descEl.textContent = message;
        descEl.classList.remove("hidden");
      }
      if (typeof window.__setAutoGoHomeStatus === "function") window.__setAutoGoHomeStatus("error", message);
      if (typeof showToast === "function") showToast("Auto-GOの読み込みに失敗しました: " + message, "error");
    } finally {
      if (quiet) window.__agQuietPrefetch = false;
    }
  }

  async function loadAutoGoPoolsInner(opts) {
    const options = opts || {};
    const titleEl = document.getElementById("ag-pool-title");
    const descEl = document.getElementById("ag-pool-desc");
    const gridEl = document.getElementById("ag-member-grid");
    if (window.__pendingAutoGoPoolId) {
      activePoolId = window.__pendingAutoGoPoolId;
      requestedPoolId = window.__pendingAutoGoPoolId;
      window.__pendingAutoGoPoolId = "";
    }
    if (!window.__autoGoRefs) {
      if (!options.prefetch && !poolsHaveLocalCache && !currentPoolData) {
        if (titleEl) titleEl.textContent = "Auto-GOを準備しています";
        if (descEl) descEl.textContent = "通信の準備が終わるまで自動で再試行します…";
      }
      // 準備完了まで短間隔でリトライ（ユーザーに「数秒後にもう一度」させない）
      if (!window.__agPoolsRetryTimer) {
        let tries = 0;
        window.__agPoolsRetryTimer = setInterval(function() {
          tries += 1;
          if (window.__autoGoRefs || tries > 50) {
            clearInterval(window.__agPoolsRetryTimer);
            window.__agPoolsRetryTimer = null;
            if (window.__autoGoRefs) initPoolsListListener(options);
          }
        }, 120);
      }
      return;
    }
    const refs = window.__autoGoRefs;
    if (!refs.db || typeof refs.collection !== "function" || typeof refs.query !== "function" || typeof refs.orderBy !== "function" || typeof refs.limit !== "function" || typeof refs.onSnapshot !== "function" || typeof refs.getDocs !== "function" || typeof refs.doc !== "function") {
      if (!options.prefetch && !poolsHaveLocalCache && !currentPoolData) {
        if (titleEl) titleEl.textContent = "Auto-GOを準備しています";
        if (descEl) descEl.textContent = "通信の準備が終わるまで自動で再試行します…";
      }
      if (!window.__agPoolsRetryTimer) {
        let tries = 0;
        window.__agPoolsRetryTimer = setInterval(function() {
          tries += 1;
          if (tries > 80) {
            clearInterval(window.__agPoolsRetryTimer);
            window.__agPoolsRetryTimer = null;
            if (titleEl && !currentPoolData) titleEl.textContent = "Auto-GOを開けませんでした";
            if (descEl && !currentPoolData) {
              descEl.textContent = "必要な機能が読み込まれていません。ページを再読み込みしてください。";
              descEl.classList.remove("hidden");
            }
            return;
          }
          const ready = window.__autoGoRefs;
          if (ready && ready.db && typeof ready.getDocs === "function" && typeof ready.onSnapshot === "function") {
            clearInterval(window.__agPoolsRetryTimer);
            window.__agPoolsRetryTimer = null;
            initPoolsListListener(options);
          }
        }, 150);
      }
      return;
    }
    subscribeAutoGoLotterySettings();

    // すでに購読中なら、必要なら対象プールだけ切替して終了（毎回張り直ししない）
    if (poolsListenerReady && unsubPoolsList && !options.force) {
      isAutoGoLoading = false;
      if (allPools.length && currentPoolData) {
        renderPoolTabs();
        renderAutoGoUI();
      }
      const preferredJoined = !poolSelectionByUser && !requestedPoolId
        ? getJoinedAutoGoRows()[0]?.poolId
        : "";
      const wantId = requestedPoolId || preferredJoined || activePoolId || (allPools[0] && allPools[0].id) || "";
      if (wantId && wantId !== subscribedPoolId) {
        await selectAutoGoPool(wantId);
      }
      return;
    }
    if (isAutoGoLoading && !options.force) return;

    if (!poolsHaveLoaded) {
      const cachedPools = readPoolsCache();
      if (cachedPools) {
        allPools = cachedPools;
        poolsHaveLoaded = true;
        poolsHaveLocalCache = true;
        renderHomePools();
      }
    }
    isAutoGoLoading = true;
    clearAutoGoLoadTimeout();
    autoGoLoadTimeout = setTimeout(function() {
      if (!isAutoGoLoading) return;
      isAutoGoLoading = false;
      autoGoLoadTimeout = null;
      if (typeof window.__setAutoGoHomeStatus === "function") {
        window.__setAutoGoHomeStatus("error", "通信がタイムアウトしました");
      }
    }, 20000);
    if (typeof window.__setAutoGoHomeStatus === "function") {
      window.__setAutoGoHomeStatus(poolsHaveLocalCache || currentPoolData ? "syncing" : "loading");
    }

    if (unsubPoolsList) {
      try { unsubPoolsList(); } catch (unsubError) { console.warn("Auto-GO unlist:", unsubError); }
      unsubPoolsList = null;
      poolsListenerReady = false;
    }

    // limit を多めに取り、[TEST] をクライアント除外しても本番プールが埋もれないようにする
    let poolsQuery;
    try {
      poolsQuery = refs.query(refs.collection(refs.db, "auto_go_pools"), refs.orderBy("createdAt", "desc"), refs.limit(30));
    } catch (queryError) {
      console.warn("Auto-GO ordered query:", queryError);
      poolsQuery = refs.query(refs.collection(refs.db, "auto_go_pools"), refs.limit(30));
    }

    // 先に getDocs で一発描画 → その後 onSnapshot で追従（初回待ちを短縮）
    try {
      const firstSnap = await Promise.race([
        refs.getDocs(poolsQuery),
        new Promise((_, reject) => setTimeout(() => reject(new Error("通信がタイムアウトしました")), 15000))
      ]);
      const firstPools = visiblePools(firstSnap.docs.map(function(poolDoc) {
        const row = poolDoc.data();
        row.id = poolDoc.id;
        return row;
      }));
      if (!firstSnap.metadata?.fromCache || (!poolsHaveLocalCache && firstPools.length)) {
        allPools = firstPools;
        poolsHaveLoaded = true;
        poolsHaveLocalCache = poolsHaveLocalCache || !!firstSnap.metadata?.fromCache;
        if (!firstSnap.metadata?.fromCache) writePoolsCache(allPools);
        renderHomePools();
        if (!firstSnap.metadata?.fromCache) {
          isAutoGoLoading = false;
          clearAutoGoLoadTimeout();
          if (typeof window.__setAutoGoHomeStatus === "function") window.__setAutoGoHomeStatus("ready");
        }
        const stillVisible = allPools.some(function(p) { return p.id === activePoolId; });
        if (requestedPoolId && activePoolId === requestedPoolId) {
          await selectAutoGoPool(requestedPoolId);
        } else if (!activePoolId || !stillVisible) {
          const preferredJoined = !poolSelectionByUser && !requestedPoolId
            ? getJoinedAutoGoRows()[0]?.poolId
            : "";
          if (preferredJoined || allPools.length > 0) await selectAutoGoPool(preferredJoined || allPools[0].id);
          else {
            if (titleEl) titleEl.textContent = "まだ開催中のプールがありません";
            if (descEl) descEl.textContent = "管理者が公開すると、ここに参加できます。";
            if (gridEl) gridEl.innerHTML = "";
          }
        } else {
          await selectAutoGoPool(activePoolId);
        }
      }
    } catch (bootErr) {
      console.warn("Auto-GO pools getDocs:", bootErr);
      isAutoGoLoading = false;
      clearAutoGoLoadTimeout();
      if (typeof window.__setAutoGoHomeStatus === "function") {
        window.__setAutoGoHomeStatus("error", bootErr?.message || "再読み込みしてください");
      }
      const fallbackId = activePoolId || requestedPoolId || "";
      if (fallbackId) {
        try { await selectAutoGoPool(fallbackId); } catch (selectError) { console.warn(selectError); }
      }
    }

    try {
    unsubPoolsList = refs.onSnapshot(poolsQuery, async function(snap) {
      const nextPools = visiblePools(snap.docs.map(function(poolDoc) {
        const row = poolDoc.data();
        row.id = poolDoc.id;
        return row;
      }));
      if (snap.metadata?.fromCache && (poolsHaveLocalCache || !nextPools.length)) return;
      allPools = nextPools;
      poolsHaveLoaded = true;
      if (!snap.metadata?.fromCache) {
        isAutoGoLoading = false;
        clearAutoGoLoadTimeout();
        poolsHaveLocalCache = false;
        writePoolsCache(allPools);
        if (typeof window.__setAutoGoHomeStatus === "function") window.__setAutoGoHomeStatus("ready");
      }
      poolsListenerReady = true;
      renderHomePools();
      const stillVisible = allPools.some(function(pool) { return pool.id === activePoolId; });
      if ((!activePoolId || (!stillVisible && allPools.length > 0)) &&
          !(requestedPoolId && activePoolId === requestedPoolId)) {
        const preferredJoined = !poolSelectionByUser && !requestedPoolId
          ? getJoinedAutoGoRows()[0]?.poolId
          : "";
        if (preferredJoined || allPools.length > 0) {
          // 未選択時だけ切替。毎回 select し直さない
          const nextPoolId = preferredJoined || allPools[0].id;
          if (subscribedPoolId !== nextPoolId) await selectAutoGoPool(nextPoolId);
        } else {
          if (titleEl) titleEl.textContent = "まだ開催中のプールがありません";
          if (descEl) descEl.textContent = "管理者が公開すると、ここに参加できます。";
          if (gridEl) gridEl.innerHTML = "";
        }
      } else if (activePoolId && subscribedPoolId !== activePoolId) {
        await selectAutoGoPool(activePoolId);
      } else if (activePoolId && currentPoolData) {
        // 一覧の人数表示だけ更新
        renderPoolTabs();
      }
    }, async function(error) {
      console.error(error);
      isAutoGoLoading = false;
      clearAutoGoLoadTimeout();
      const message = error && error.message ? error.message : "取得に失敗しました";
      if (typeof window.__setAutoGoHomeStatus === "function") window.__setAutoGoHomeStatus("error", message);
      if (titleEl) titleEl.textContent = "プールを読み込めませんでした";
      if (descEl) descEl.textContent = message;
      if (typeof showToast === "function") {
        showToast("Auto-GOの一覧を取得できませんでした: " + message, "error");
      }
      const fallbackId = activePoolId || requestedPoolId || "";
      if (fallbackId && !currentPoolData) {
        try { await selectAutoGoPool(fallbackId); } catch (selectError) { console.warn(selectError); }
      }
    });
    } catch (snapshotError) {
      console.error("Auto-GO snapshot setup:", snapshotError);
      const fallbackId = activePoolId || requestedPoolId || "";
      if (fallbackId) {
        try { await selectAutoGoPool(fallbackId); } catch (selectError) { console.warn(selectError); }
      } else {
        throw snapshotError;
      }
    }
  }

  function renderPoolTabs() {
    const tabsEl = document.getElementById("ag-pool-tabs");
    renderJoinedPoolSwitcher();
    if (!tabsEl) return;
    const browseToggle = document.getElementById("ag-pool-browse-toggle");
    const joinedCount = getJoinedAutoGoRows().length;
    if (browseToggle) {
      if (joinedCount > 1) {
        browseToggle.classList.remove("hidden");
        if (tabsEl.dataset.joinedSwitcher !== "1") {
          tabsEl.dataset.joinedSwitcher = "1";
          tabsEl.classList.add("hidden");
          browseToggle.setAttribute("aria-expanded", "false");
        }
      } else {
        browseToggle.classList.add("hidden");
        tabsEl.dataset.joinedSwitcher = "";
        tabsEl.classList.remove("hidden");
        browseToggle.setAttribute("aria-expanded", "false");
      }
    }
    if (!allPools.length) {
      tabsEl.innerHTML = "";
      return;
    }
    if (!tabsEl.dataset.poolClickBound) {
      tabsEl.dataset.poolClickBound = "1";
      tabsEl.addEventListener("click", (event) => {
        const button = event.target.closest("[data-ag-pool-id]");
        if (!button) return;
        poolSelectionByUser = true;
        window.selectAutoGoPool(button.dataset.agPoolId);
      });
    }
    tabsEl.innerHTML = allPools.map(p => {
      const isSelected = p.id === activePoolId;
      const testBadge = p.isTest === true ? "[TEST] " : "";
      return `<button type="button" data-ag-pool-id="${escapeAutoGoHtml(p.id)}" aria-pressed="${isSelected}" class="shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold border transition ${isSelected ? 'bg-purple-600 text-white border-purple-600 shadow-sm' : (p.isTest ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-white text-gray-700 border-gray-200 hover:bg-purple-50')}">
        ${testBadge}${escapeAutoGoHtml(p.title)} (${p.totalCount || 0}/${p.targetParticipants || 20})
      </button>`;
    }).join("");
  }

  function getJoinedAutoGoRows() {
    const uid = window.__autoGoRefs?.auth?.currentUser?.uid;
    const grouped = new Map();
    (Array.isArray(userCampaignEntries) ? userCampaignEntries : []).forEach((entry) => {
      if (!entry || !entry.poolId || entry.isDummy === true ||
          (uid && entry.uid && entry.uid !== uid)) return;
      const status = String(entry.status || "").toLowerCase();
      if (["cancelled", "canceled", "self_pulled"].includes(status) ||
          (status === "matched" && entry.receivedDone === true)) return;
      const poolId = String(entry.poolId);
      const row = grouped.get(poolId) || { poolId, entries: [] };
      if (!row.entries.some((existing) => existing.id === entry.id)) row.entries.push(entry);
      grouped.set(poolId, row);
    });

    const poolOrder = new Map(allPools.map((pool, index) => [pool.id, index]));
    return Array.from(grouped.values())
      .map((row) => {
        const pool = userCampaignPools[row.poolId] || allPools.find((item) => item.id === row.poolId) || {};
        const isAdmin = typeof window.__isAutoGoAdmin === "function" && window.__isAutoGoAdmin();
        if ((pool.isTest === true && !isAdmin) ||
            ["cancelled", "canceled"].includes(String(pool.status || "").toLowerCase())) return null;
        const actionable = row.entries.find((entry) => joinedEntryNeedsAction(entry, pool));
        const entry = actionable || row.entries[0];
        return {
          ...row,
          pool,
          entry,
          needsAction: !!actionable,
          title: String(pool.title || entry.poolTitle || "Auto-GOの企画").replace(/全体プール/g, "").trim()
        };
      })
      .filter(Boolean)
      .sort((a, b) => (poolOrder.get(a.poolId) ?? Number.MAX_SAFE_INTEGER) -
        (poolOrder.get(b.poolId) ?? Number.MAX_SAFE_INTEGER));
  }

  function joinedEntryNeedsAction(entry, pool) {
    const status = String(entry.status || "").toLowerCase();
    if (status === "unshipped_penalty" || status === "arrived") return true;
    if (status === "confirmed") {
      const endMs = agTimeMs(pool.recruitEndAt);
      return !!pool.purchaseUrl || !!pool.recruitmentClosedAt || (endMs > 0 && endMs <= Date.now());
    }
    return status === "matched" && !entry.noMatchResult && !entry.receivedDone &&
      !!(entry.shipToAddress || entry.shippedDone || entry.shippedAt);
  }

  function joinedEntryStatus(entry, pool) {
    if (entry.receivedDone) return { text: "完了", className: "is-done" };
    if (entry.status === "unshipped_penalty") return { text: "発送要確認", className: "is-alert" };
    if (entry.status === "reserved" || entry.status === "waitlist") {
      return { text: entry.status === "waitlist" ? "キャンセル待ち" : "予約中", className: "is-reserved" };
    }
    if (entry.status === "confirmed") {
      return {
        text: pool.purchaseUrl ? "購入報告待ち" : "成立・購入待ち",
        className: "is-purchase"
      };
    }
    if (entry.status === "purchased") return { text: "到着待ち", className: "is-purchase" };
    if (entry.status === "arrived") return { text: "商品内容登録待ち", className: "is-action" };
    if (entry.status === "delayed") return { text: "遅延報告中", className: "is-waiting" };
    if (entry.status === "waiting_match") return { text: "マッチング待ち", className: "is-waiting" };
    if (entry.status === "matched" && entry.noMatchResult) return { text: "対象外", className: "is-done" };
    if (entry.status === "matched" && (entry.shippedDone || entry.shippedAt)) {
      return { text: "受取確認", className: "is-action" };
    }
    if (entry.status === "matched" && entry.shipToAddress) return { text: "発送待ち", className: "is-action" };
    return { text: agStatusFull(entry), className: "is-waiting" };
  }

  function mergeCurrentUserEntries(entries) {
    if (Array.isArray(entries)) currentUserQueryEntries = entries;
    const merged = new Map();
    const resolvePendingReveal = (entry) => {
      if (!entry?.id) return entry;
      const key = `${activePoolId}:${entry.id}`;
      const pending = pendingAutoGoRevealUpdates.get(key);
      if (!pending) return entry;
      if (entry.revealedAt || entry.status !== "arrived") {
        pendingAutoGoRevealUpdates.delete(key);
        const objectUrl = window.__agRevealPhotoObjectUrls?.[key];
        if (entry.revealPhotoUrl && objectUrl) {
          try { URL.revokeObjectURL(objectUrl); } catch (error) {}
          delete window.__agRevealPhotoObjectUrls[key];
          delete window.__agRevealPhotoFiles?.[key];
        }
        return entry;
      }
      return { ...entry, ...pending };
    };
    currentUserQueryEntries.forEach((entry) => {
      const resolved = resolvePendingReveal(entry);
      if (resolved?.id) merged.set(resolved.id, resolved);
    });
    const resolvedPrimary = resolvePendingReveal(currentPrimaryEntry);
    if (resolvedPrimary?.id) merged.set(resolvedPrimary.id, resolvedPrimary);
    currentUserEntries = Array.from(merged.values());

    let selected = activeEntryId
      ? currentUserEntries.find((entry) => entry.id === activeEntryId)
      : null;
    if (!selected) {
      selected = currentUserEntries.find((entry) => entry.status === "confirmed") ||
        currentUserEntries.find((entry) => entry.id === window.__autoGoRefs?.auth?.currentUser?.uid) ||
        currentUserEntries.find((entry) => !["cancelled", "canceled"].includes(String(entry.status || "").toLowerCase())) ||
        currentUserEntries[0] || null;
    }
    activeEntryId = selected?.id || "";
    if (!(purchaseSubmitting && currentEntryData?.status === "purchased" && selected?.status === "confirmed")) {
      currentEntryData = selected;
    }
    window.__agCurrentEntryData = currentEntryData;
  }

  async function refreshAutoGoAfterEntryAction(poolId, entryId, localPatch) {
    const optimisticEntry = activePoolId === poolId
      ? {
          ...(currentUserEntries.find((entry) => entry.id === entryId) ||
            (currentEntryData?.id === entryId ? currentEntryData : {})),
          ...(localPatch || {}),
          id: entryId
        }
      : null;
    const selectedEntryId = activePoolId === poolId ? (activeEntryId || entryId) : "";
    if (optimisticEntry) {
      const hasEntry = currentUserEntries.some((entry) => entry.id === entryId);
      currentUserEntries = hasEntry
        ? currentUserEntries.map((entry) => entry.id === entryId ? optimisticEntry : entry)
        : [...currentUserEntries, optimisticEntry];
      currentUserQueryEntries = currentUserQueryEntries.some((entry) => entry.id === entryId)
        ? currentUserQueryEntries.map((entry) => entry.id === entryId ? optimisticEntry : entry)
        : [...currentUserQueryEntries, optimisticEntry];
      currentPrimaryEntry = currentPrimaryEntry?.id === entryId ? optimisticEntry : currentPrimaryEntry;
      if (activeEntryId === entryId) {
        currentEntryData = optimisticEntry;
        window.__agCurrentEntryData = currentEntryData;
      }
      renderAutoGoUI();
    }

    const refs = window.__autoGoRefs;
    const user = refs?.auth?.currentUser;
    if (!user || !refs.getDoc || !refs.getDocs || !refs.query || !refs.where ||
        !refs.collection || !refs.doc) {
      console.warn("Auto-GO refresh skipped after successful action: Firestore is unavailable");
      return;
    }
    try {
      const [poolSnap, entrySnap, primarySnap, entriesSnap] = await Promise.all([
        refs.getDoc(refs.doc(refs.db, "auto_go_pools", poolId)),
        refs.getDoc(refs.doc(refs.db, "auto_go_pools", poolId, "entries", entryId)),
        refs.getDoc(refs.doc(refs.db, "auto_go_pools", poolId, "entries", user.uid)),
        refs.getDocs(refs.query(
          refs.collection(refs.db, "auto_go_pools", poolId, "entries"),
          refs.where("uid", "==", user.uid)
        ))
      ]);
      if (activePoolId !== poolId) return;
      if (poolSnap.exists()) currentPoolData = poolSnap.data();
      const refreshedEntries = entriesSnap.docs.map((entryDoc) => ({
        id: entryDoc.id,
        ...(entryDoc.data() || {})
      }));
      const serverEntry = entrySnap.exists()
        ? { id: entrySnap.id, ...(entrySnap.data() || {}) }
        : null;
      const latestEntry = serverEntry
        ? { ...(optimisticEntry || {}), ...serverEntry, id: entryId }
        : optimisticEntry;
      if (latestEntry) {
        const index = refreshedEntries.findIndex((entry) => entry.id === entryId);
        if (index >= 0) refreshedEntries[index] = latestEntry;
        else refreshedEntries.push(latestEntry);
      }
      currentPrimaryEntry = primarySnap.exists()
        ? { id: primarySnap.id, ...(primarySnap.data() || {}) }
        : null;
      if (currentPrimaryEntry?.id === entryId && latestEntry) currentPrimaryEntry = latestEntry;
      mergeCurrentUserEntries(refreshedEntries);
      const selectedEntry = currentUserEntries.find((entry) => entry.id === selectedEntryId);
      if (selectedEntry) {
        activeEntryId = selectedEntryId;
        currentEntryData = selectedEntry;
        window.__agCurrentEntryData = currentEntryData;
      }
      renderAutoGoUI();
    } catch (error) {
      console.warn("Auto-GO refresh failed after successful action:", error?.code || error);
    }
  }

  function renderUserEntrySummary() {
    const entries = (currentUserEntries || []).filter((entry) =>
      entry && !["cancelled", "canceled"].includes(String(entry.status || "").toLowerCase()));
    if (entries.length < 2) return "";
    return `<div class="rounded-xl border border-purple-100 bg-purple-50/60 p-2.5 space-y-2">
      <p class="text-[11px] font-bold text-gray-700">申し込み済みのエントリー（全${entries.length}件）</p>
      <div class="flex gap-1.5 overflow-x-auto" role="group" aria-label="申し込みエントリーを選択">
        ${entries.map((entry, index) => {
          const member = entry.wantedMember || `エントリー ${index + 1}`;
          const status = joinedEntryStatus(entry, currentPoolData);
          const selected = entry.id === activeEntryId;
          return `<button type="button" onclick="window.selectAutoGoEntry('${escapeAutoGoHtml(entry.id)}')" aria-pressed="${selected}" class="shrink-0 rounded-lg border px-3 py-2 text-left ${selected ? "border-purple-600 bg-purple-600 text-white" : "border-purple-200 bg-white text-gray-700"}">
            <span class="block text-[11px] font-bold">枠${index + 1} · ${escapeAutoGoHtml(member)}</span>
            <span class="mt-0.5 block text-[10px] ${selected ? "text-purple-100" : "text-gray-500"}">${escapeAutoGoHtml(status.text)}</span>
          </button>`;
        }).join("")}
      </div>
    </div>`;
  }

  window.selectAutoGoEntry = function(entryId) {
    const entry = currentUserEntries.find((item) => item.id === entryId);
    if (!entry || ["cancelled", "canceled"].includes(String(entry.status || "").toLowerCase())) return;
    activeEntryId = entry.id;
    currentEntryData = entry;
    window.__agCurrentEntryData = currentEntryData;
    renderAutoGoUI();
  };

  function renderAutoGoPurchaseEntryForm(entry, index) {
    const entryId = String(entry?.id || "");
    if (!entryId || entry?.status !== "confirmed") return "";
    const recruitEndMs = agTimeMs(currentPoolData?.recruitEndAt);
    const recruitEnded = !!(currentPoolData?.recruitmentClosedAt ||
      (recruitEndMs > 0 && recruitEndMs <= Date.now()));
    if (!recruitEnded && !currentPoolData?.purchaseUrl) return "";
    const purchaseKey = `${activePoolId}:${entryId}`;
    const proofPreviewUrl = window.__agPurchaseProofObjectUrls?.[purchaseKey] || "";
    const orderNote = window.__agPurchaseOrderNotes?.[purchaseKey] || "";
    const slotLabel = autoGoSlotLabel(currentPoolData);
    return `<section data-auto-go-purchase-entry data-pool-id="${escapeAutoGoHtml(activePoolId)}" data-entry-id="${escapeAutoGoHtml(entryId)}" class="space-y-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3">
      <div>
        <p class="text-xs font-black text-gray-900">購入登録 · 枠${index + 1}</p>
        <p class="mt-0.5 text-[11px] text-gray-700">希望${escapeAutoGoHtml(slotLabel)}：${escapeAutoGoHtml(entry.wantedMember || "未設定")}</p>
      </div>
      ${currentPoolData?.purchaseUrl ? `<a href="${escapeAutoGoHtml(currentPoolData.purchaseUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white">専用購入URLを開く</a>` : ""}
      <label class="block text-xs font-bold text-gray-800">購入完了スクリーンショット（必須）</label>
      <input type="file" accept="image/*" data-purchase-proof onchange="window.previewAutoGoPurchaseProof && window.previewAutoGoPurchaseProof(this)" class="block w-full text-xs text-gray-700" />
      <input type="file" accept="image/*" capture="environment" data-purchase-proof-camera onchange="window.previewAutoGoPurchaseProof && window.previewAutoGoPurchaseProof(this)" class="hidden" />
      <div data-purchase-proof-preview-wrap class="${proofPreviewUrl ? "" : "hidden"}"><img data-purchase-proof-preview src="${escapeAutoGoHtml(proofPreviewUrl)}" alt="プレビュー" class="max-h-40 rounded-xl border border-gray-200" /></div>
      <input type="text" placeholder="注文番号（任意）" value="${escapeAutoGoHtml(orderNote)}" data-purchase-order-note oninput="window.saveAutoGoPurchaseOrderNote && window.saveAutoGoPurchaseOrderNote(this)" class="w-full rounded-xl border border-gray-300 px-3 py-2 text-xs" />
      <button type="button" onclick="window.markAutoGoPurchased && window.markAutoGoPurchased(this)" ${purchaseSubmitting ? "disabled" : ""} class="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-60">${purchaseSubmitting ? "送信中..." : "購入を報告"}</button>
    </section>`;
  }

  function renderAutoGoRevealForm(entry, index) {
    const entryId = String(entry?.id || "");
    if (!entryId || entry.status !== "arrived") return "";
    const key = `${activePoolId}:${entryId}`;
    const previewUrl = window.__agRevealPhotoObjectUrls?.[key] || "";
    const hasPhoto = !!window.__agRevealPhotoFiles?.[key] || !!entry.revealPhotoUrl;
    const slotLabel = autoGoSlotLabel(currentPoolData);
    return `<section data-auto-go-reveal-entry data-pool-id="${escapeAutoGoHtml(activePoolId)}" data-entry-id="${escapeAutoGoHtml(entryId)}" class="space-y-2.5 rounded-2xl border border-pink-100 bg-pink-50/60 p-3">
      <p class="text-[13px] font-black text-gray-900">商品内容登録 · 枠${index + 1} · 希望${escapeAutoGoHtml(slotLabel)}：${escapeAutoGoHtml(entry.wantedMember || "未設定")}</p>
      <p class="text-[11px] text-gray-600">実際に確認した枠を選び、引いたトレカの実物写真をアップロードしてください。</p>
      <select data-reveal-pulled-member class="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-bold text-gray-800">
        <option value="">確認した${escapeAutoGoHtml(slotLabel)}を選択...</option>
        ${getActiveMembers().map((member) => `<option value="${escapeAutoGoHtml(member)}" ${entry.openedCard === member ? "selected" : ""}>${escapeAutoGoHtml(member)}</option>`).join("")}
      </select>
      <label class="block text-xs font-bold text-gray-800">引いたトレカの実物写真（必須）</label>
      <input type="file" accept="image/*" data-reveal-photo onchange="window.previewAutoGoRevealPhoto && window.previewAutoGoRevealPhoto(this)" class="hidden" />
      <button type="button" onclick="window.openAutoGoRevealGuideCam && window.openAutoGoRevealGuideCam(this)" class="flex w-full min-h-[44px] items-center justify-center rounded-xl border border-pink-200 bg-white px-3 py-2 text-xs font-bold text-pink-700">📷 ガイド枠カメラで撮影・アルバムから選ぶ</button>
      <div data-reveal-photo-preview-wrap class="${previewUrl ? "" : "hidden"}"><img data-reveal-photo-preview src="${escapeAutoGoHtml(previewUrl)}" alt="トレカ写真プレビュー" class="max-h-48 rounded-xl border border-gray-200 object-contain" /></div>
      ${entry.revealPhotoUrl && !previewUrl ? `<p class="text-[10px] font-bold text-emerald-700">写真アップロード済み</p>` : ""}
      <button type="button" onclick="window.submitAutoGoReveal && window.submitAutoGoReveal(this)" ${revealSubmitting || !hasPhoto ? "disabled" : ""} class="flex w-full min-h-[48px] items-center justify-center rounded-full bg-gradient-to-r from-pink-500 to-rose-500 px-4 text-sm font-black text-white shadow-md disabled:cursor-not-allowed disabled:opacity-50">
        <span>${revealSubmitting ? "登録中..." : "商品内容を登録する"}</span>
      </button>
    </section>`;
  }

  function renderAutoGoRevealResult(entry) {
    const entryId = String(entry?.id || "");
    const photoUrl = entry?.revealPhotoUrl || entry?.cardPhotoUrl || entry?.revealImageUrl ||
      entry?.openedPhotoUrl || entry?.openedImageUrl || entry?.revealPhoto || entry?.cardPhoto ||
      entry?.openedPhoto || entry?.revealImage || entry?.cardImage ||
      window.__agRevealPhotoObjectUrls?.[`${activePoolId}:${entryId}`] || "";
    const member = entry?.pulledMember || entry?.openedCard || "";
    return `<div class="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-3 space-y-2">
      <p class="text-xs font-black text-emerald-900">商品内容登録済み</p>
      <p class="text-[11px] text-gray-700">登録したメンバー：<span class="font-bold">${escapeAutoGoHtml(member || "確認中")}</span></p>
      ${photoUrl ? `<button type="button" onclick="window.openAutoGoImagePreview(this.dataset.image)" data-image="${escapeAutoGoHtml(photoUrl)}" class="inline-flex items-center gap-2 text-left"><img src="${escapeAutoGoHtml(photoUrl)}" alt="登録したトレカ写真" loading="lazy" decoding="async" class="h-16 w-16 rounded-lg border border-emerald-200 object-cover"><span class="text-[10px] font-bold text-emerald-800">登録したトレカ写真を拡大</span></button>` : ""}
    </div>`;
  }

  function renderJoinedPoolSwitcher() {
    const switcher = document.getElementById("ag-my-pool-switcher");
    if (!switcher) return;
    const rows = getJoinedAutoGoRows();
    if (rows.length < 2) {
      switcher.classList.add("hidden");
      switcher.innerHTML = "";
      return;
    }
    switcher.classList.remove("hidden");
    switcher.innerHTML = `
      <div class="ag-my-pool-switcher__heading">
        <span>参加中の企画 <strong>${rows.length}</strong></span>
      </div>
      <div class="ag-my-pool-switcher__track" role="group" aria-label="参加中の企画を切り替え">
        ${rows.map((row, index) => {
          const selected = row.poolId === activePoolId;
          const status = joinedEntryStatus(row.entry, row.pool);
          const member = row.entry.wantedMember ? `希望：${row.entry.wantedMember}` : `${row.entries.length}枠`;
          const label = `企画 ${index + 1}/${rows.length}`;
          return `<button type="button" data-ag-joined-pool-id="${escapeAutoGoHtml(row.poolId)}" aria-pressed="${selected}" aria-label="${escapeAutoGoHtml(`${label} ${row.title}、${status.text}${row.needsAction ? "、要対応" : ""}`)}" title="${escapeAutoGoHtml(row.title)}" class="ag-joined-pool-chip${selected ? " is-selected" : ""}${row.needsAction ? " has-action" : ""}">
            <span class="ag-joined-pool-chip__top">
              <span class="ag-joined-pool-chip__number">${label}</span>
              ${row.needsAction ? '<span class="ag-joined-pool-chip__dot" aria-label="要対応"></span>' : ""}
            </span>
            <span class="ag-joined-pool-chip__title">${escapeAutoGoHtml(row.title)}</span>
            <span class="ag-joined-pool-chip__bottom">
              <span class="ag-joined-pool-chip__member">${escapeAutoGoHtml(member)}</span>
              <span class="ag-joined-pool-chip__status ${status.className}">${escapeAutoGoHtml(status.text)}</span>
            </span>
          </button>`;
        }).join("")}
      </div>
      <p class="ag-my-pool-switcher__footer">左右スワイプ／タップで切替（全${rows.length}件）</p>
    `;
    if (!switcher.dataset.clickBound) {
      switcher.dataset.clickBound = "1";
      switcher.addEventListener("click", (event) => {
        const button = event.target.closest("[data-ag-joined-pool-id]");
        if (!button) return;
        const poolId = button.dataset.agJoinedPoolId;
        if (!poolId) return;
        poolSelectionByUser = true;
        const detail = document.getElementById("ag-pool-detail-card");
        Promise.resolve(window.selectAutoGoPool(poolId)).then(() => {
          const modalBody = document.querySelector("#autogo-modal > div");
          if (modalBody && typeof modalBody.scrollTo === "function") {
            modalBody.scrollTo({ top: 0, behavior: "smooth" });
          }
          if (detail) {
            detail.classList.remove("ag-pool-switch-enter");
            void detail.offsetWidth;
            detail.classList.add("ag-pool-switch-enter");
          }
        });
      });
    }
  }

  window.__updateAutoGoSwitcherData = function(entries, pools) {
    userCampaignEntries = Array.isArray(entries) ? entries : [];
    userCampaignPools = pools && typeof pools === "object" ? pools : {};
    renderPoolTabs();
    const joined = getJoinedAutoGoRows();
    const modal = document.getElementById("autogo-modal");
    if (joined.length && modal && !modal.classList.contains("hidden") &&
        !poolSelectionByUser && !requestedPoolId && !window.__pendingAutoGoPoolId &&
        !joined.some((row) => row.poolId === activePoolId)) {
      window.selectAutoGoPool(joined[0].poolId);
    }
  };

  window.toggleAutoGoPoolBrowse = function() {
    const toggle = document.getElementById("ag-pool-browse-toggle");
    const tabs = document.getElementById("ag-pool-tabs");
    if (!toggle || !tabs) return;
    const expanded = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(expanded));
    tabs.classList.toggle("hidden", !expanded);
    const arrow = document.getElementById("ag-pool-browse-arrow");
    if (arrow) arrow.textContent = expanded ? "−" : "＋";
  };

  window.selectAutoGoPool = async function(poolId) {
    if (!poolId || !window.__autoGoRefs) return;
    try {
      await selectAutoGoPoolNow(poolId);
    } catch (error) {
      console.error("Auto-GO select:", error);
      if (currentPoolData) {
        try { renderAutoGoUI(); } catch (renderError) { console.warn(renderError); }
        return;
      }
      const titleEl = document.getElementById("ag-pool-title");
      const descEl = document.getElementById("ag-pool-desc");
      if (titleEl) titleEl.textContent = "Auto-GOを開けませんでした";
      if (descEl) {
        descEl.classList.remove("hidden");
        descEl.textContent = (error && error.message) || "企画を読み込めませんでした";
      }
    }
  };
  async function selectAutoGoPoolNow(poolId) {
    if (!poolId || !window.__autoGoRefs) return;
    if (window.__agQuietPrefetch && !requestedPoolId) return;
    if (requestedPoolId && poolId !== requestedPoolId) requestedPoolId = "";
    // 同じプールを再購読し直すと購入報告画面が一瞬消えて待ちが発生するためスキップ
    if (poolId === subscribedPoolId && currentPoolData && (unsubPool || unsubEntry)) {
      activePoolId = poolId;
      window.__agActivePoolId = poolId;
      renderPoolTabs();
      renderAutoGoUI();
      return;
    }

    const seq = ++selectPoolSeq;
    activePoolId = poolId;
    window.__agActivePoolId = poolId;
    renderPoolTabs();

    const refs = window.__autoGoRefs;
    const { db, auth, doc, getDoc, onSnapshot, collection, query, where } = refs;
    const user = auth.currentUser;

    if (unsubPool) { unsubPool(); unsubPool = null; }
    if (unsubEntry) { unsubEntry(); unsubEntry = null; }
    if (unsubEntries) { unsubEntries(); unsubEntries = null; }
    if (pendingShipmentPreview && pendingShipmentPreview.poolId !== poolId) {
      clearPendingShipmentPreview();
    }
    // キャッシュがあれば枠・人数を残したままサーバと同期する
    const cachedSnap = (window.SWR && window.SWR.readAutoGo && window.SWR.readAutoGo()) || null;
    const cachedView = cachedSnap && cachedSnap.views ? cachedSnap.views[poolId] : null;
    currentEntryData = null;
    currentPrimaryEntry = null;
    activeEntryId = "";
    currentUserQueryEntries = [];
    currentEntries = [];
    if (cachedView && cachedView.pool) {
      currentPoolData = cachedView.pool;
      currentUserEntries = Array.isArray(cachedView.myEntries) ? cachedView.myEntries.slice() : [];
      currentPrimaryEntry = currentUserEntries[0] || null;
      currentEntryData = currentPrimaryEntry;
    } else {
      const listed = allPools.find(function (pool) { return pool && pool.id === poolId; });
      currentPoolData = listed || null;
      currentUserEntries = [];
    }
    window.__agCurrentEntryData = currentEntryData;
    subscribedPoolId = poolId;
    if (currentPoolData) {
      try { renderAutoGoUI(); } catch (_) {}
    }

    // getDoc で即描画 → onSnapshot で追従
    try {
      const reads = [getDoc(doc(db, "auto_go_pools", poolId))];
      if (user) {
        reads.push(getDoc(doc(db, "auto_go_pools", poolId, "entries", user.uid)));
        reads.push(refs.getDocs(query(
          collection(db, "auto_go_pools", poolId, "entries"),
          where("uid", "==", user.uid)
        )).catch((error) => {
          console.warn("Auto-GO user entries initial load:", error?.code || error);
          return null;
        }));
      }
      const snaps = await Promise.all(reads);
      if (seq !== selectPoolSeq || activePoolId !== poolId) return;
      if (snaps[0].exists()) {
        currentPoolData = snaps[0].data();
      } else {
        const titleEl = document.getElementById("ag-pool-title");
        const descEl = document.getElementById("ag-pool-desc");
        if (titleEl) titleEl.textContent = "Auto-GOの企画が見つかりませんでした";
        if (descEl) descEl.textContent = "通知の対象となった企画は削除されたか、現在アクセスできません。";
      }
      if (user && snaps[1]) {
        currentPrimaryEntry = snaps[1].exists()
          ? { id: snaps[1].id, ...(snaps[1].data() || {}) }
          : null;
        mergeCurrentUserEntries(snaps[2]?.docs.map((entry) => ({
          id: entry.id,
          ...(entry.data() || {})
        })) || []);
      }
      if (currentPoolData) renderAutoGoUI();
    } catch (e) {
      console.warn("Auto-GO select getDoc:", e);
    }

    unsubPool = onSnapshot(doc(db, "auto_go_pools", poolId), (snap) => {
      if (activePoolId !== poolId) return;
      if (!snap.exists()) return;
      currentPoolData = snap.data();
      renderAutoGoUI();
    });

    if (user) {
      unsubEntry = onSnapshot(doc(db, "auto_go_pools", poolId, "entries", user.uid), (snap) => {
        if (activePoolId !== poolId) return;
        currentPrimaryEntry = snap.exists() ? { id: snap.id, ...(snap.data() || {}) } : null;
        mergeCurrentUserEntries();
        const nextEntry = activeEntryId === currentEntryData?.id ? currentEntryData : null;
        if (pendingShipmentPreview?.poolId === poolId &&
            pendingShipmentPreview?.entryId === activeEntryId && nextEntry?.shippedDone !== true) {
          currentEntryData = { ...(nextEntry || {}), ...pendingShipmentPreview.patch };
        } else if (pendingShipmentPreview?.poolId === poolId &&
            pendingShipmentPreview?.entryId === activeEntryId && nextEntry?.shippedDone === true) {
          clearPendingShipmentPreview();
        }
        window.__agCurrentEntryData = currentEntryData;
        renderAutoGoUI();
      });
      const userEntriesQuery = query(
        collection(db, "auto_go_pools", poolId, "entries"),
        where("uid", "==", user.uid)
      );
      unsubEntries = onSnapshot(userEntriesQuery, (snap) => {
        if (activePoolId !== poolId) return;
        mergeCurrentUserEntries(snap.docs.map((entry) => ({
          id: entry.id,
          ...(entry.data() || {})
        })));
        renderAutoGoUI();
      }, (error) => console.warn("Auto-GO user entry limit listener:", error?.code || error));
    }

    // 通常の企画画面には参加者一覧を出さない（管理者向けも管理パネルのみ）
    currentEntries = [];
  }

  function renderAutoGoParticipants() {
    // 通常企画UIからは参加者を載せない
    const list = document.getElementById("ag-participant-list");
    if (list) {
      list.innerHTML = "";
      list.classList.add("hidden");
    }
  }

  function renderAutoGoLotteryWinner(entry) {
    if (!entry || entry.lotteryWinner !== true) return "";
    const address = entry.lotteryAddress || {};
    const field = (key, label, value, options = "") => `
      <label class="block text-[10px] font-bold text-gray-700">${label}
        <input data-lottery-address-field="${key}" ${options} value="${escapeAutoGoHtml(value || "")}" class="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-900">
      </label>`;
    return `<section data-ag-lottery-address-form data-pool-id="${escapeAutoGoHtml(activePoolId)}" data-entry-id="${escapeAutoGoHtml(entry.id || activeEntryId)}" class="space-y-2 rounded-2xl border border-pink-200 bg-pink-50 p-3">
      <p class="text-sm font-black text-pink-900">🎉 トレカ抽選に当選しました！発送のため配送先住所を確認・入力してください</p>
      <p class="text-[11px] text-pink-900">景品：${escapeAutoGoHtml(entry.lotteryPrizeTitle || autoGoLotterySettings.prizeTitle || "トレカ")}</p>
      ${entry.lotteryShipped === true ? '<p class="rounded-lg bg-emerald-100 p-2 text-xs font-bold text-emerald-800">発送済みです</p>' : ""}
      <div class="grid grid-cols-2 gap-2">
        ${field("zip", "郵便番号", address.zip, 'autocomplete="postal-code" inputmode="numeric" maxlength="8" required')}
        ${field("prefecture", "都道府県", address.prefecture, 'autocomplete="address-level1" maxlength="20" required')}
        ${field("cityAddress", "市区町村以降の住所", address.cityAddress, 'autocomplete="street-address" maxlength="300" required')}
        ${field("name", "宛名", address.name, 'autocomplete="name" maxlength="100" required')}
        ${field("phone", "電話番号", address.phone, 'autocomplete="tel" inputmode="tel" maxlength="30" required')}
      </div>
      <button type="button" onclick="window.submitAutoGoLotteryAddress(this)" class="w-full rounded-xl bg-pink-600 px-4 py-2.5 text-xs font-black text-white">配送先住所を確認・保存</button>
      <p data-lottery-address-status class="text-[10px] text-gray-600">登録済みの住所がある場合は入力欄に反映されています。</p>
    </section>`;
  }

  function renderAutoGoUI() {
    try {
      renderAutoGoUIBody();
      scheduleAutoGoCache();
    } catch (error) {
      console.error("Auto-GO render:", error);
      const statusBox = document.getElementById("ag-my-status-box");
      const entry = currentEntryData;
      if (!statusBox || !entry) return;
      const status = String(entry.status || "");
      if (!["reserved", "confirmed", "purchased", "arrived"].includes(status)) return;
      statusBox.classList.remove("hidden");
      let html = "";
      try {
        if (status === "confirmed" || status === "reserved") html = renderAutoGoPurchaseEntryForm(entry, 0);
        else if (status === "arrived") html = renderAutoGoRevealForm(entry, 0);
      } catch (formError) {
        console.warn(formError);
        html = "";
      }
      if (!html && (status === "confirmed" || status === "reserved")) {
        html = `<section data-auto-go-purchase-entry data-pool-id="${escapeAutoGoHtml(activePoolId)}" data-entry-id="${escapeAutoGoHtml(entry.id)}" class="space-y-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3">
          <p class="text-xs font-black text-gray-900">購入登録</p>
          ${currentPoolData && currentPoolData.purchaseUrl ? `<a href="${escapeAutoGoHtml(currentPoolData.purchaseUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white">専用購入URLを開く</a>` : ""}
          <label class="block text-xs font-bold text-gray-800">購入完了スクリーンショット（必須）</label>
          <input type="file" accept="image/*" data-purchase-proof class="block w-full text-xs text-gray-700" />
          <input type="text" placeholder="注文番号（任意）" data-purchase-order-note class="w-full rounded-xl border border-gray-300 px-3 py-2 text-xs" />
          <button type="button" onclick="window.markAutoGoPurchased && window.markAutoGoPurchased(this)" class="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white">購入を報告</button>
        </section>`;
      }
      if (html) statusBox.innerHTML = html;
    }
  }
  function renderAutoGoUIBody() {
    if (!currentPoolData) return;
    window.__agActivePoolId = activePoolId;
    window.__agCurrentEntryData = currentEntryData;
    const total = currentPoolData.totalCount || 0;
    const minP = currentPoolData.minThreshold || currentPoolData.minParticipants || 20;
    const maxParticipants = Number(currentPoolData.maxParticipants) || 0;
    const configuredTarget = Number(currentPoolData.targetParticipants) || 20;
    const targetP = maxParticipants ? Math.min(configuredTarget, maxParticipants) : configuredTarget;
    const slotLabel = autoGoSlotLabel(currentPoolData);
    const pct = Math.min(100, Math.round((total / targetP) * 100));
    const recruitEndMs = currentPoolData.recruitEndAt?.toMillis
      ? currentPoolData.recruitEndAt.toMillis()
      : Number(currentPoolData.recruitEndAt);
    const recruitmentClosed = currentPoolData.status === "cancelled" || !!currentPoolData.recruitmentClosedAt ||
      (recruitEndMs > 0 && Date.now() >= recruitEndMs) ||
      (maxParticipants > 0 && total >= maxParticipants);
    const memberCnt = Math.max(1, getActiveMembers().length);
    const probability = agFirstChoicePercent(total, memberCnt);
    const prob = probability.toFixed(1) + "%（参考値）";

  const rawTitle = (currentPoolData.title || "Auto-GO").replace(/全体プール/g, "").trim();
  const titleNode = document.getElementById("ag-pool-title");
  const descNode = document.getElementById("ag-pool-desc");
  if (titleNode) titleNode.textContent = rawTitle || "Auto-GO";
  if (descNode) descNode.textContent = currentPoolData.description || "";
  const imgEl = document.getElementById("ag-pool-image");
  const imgWrap = document.getElementById("ag-pool-image-wrap");
  if (imgEl && currentPoolData.imageUrl) {
    imgEl.src = currentPoolData.imageUrl;
    imgEl.alt = (currentPoolData.title || "Auto-GO") + " 商品";
    if (imgWrap) imgWrap.classList.remove("hidden");
    else imgEl.classList.remove("hidden");
  } else if (imgEl) {
    imgEl.removeAttribute("src");
    if (imgWrap) imgWrap.classList.add("hidden");
    else imgEl.classList.add("hidden");
  }
  const metaEl = document.getElementById("ag-pool-meta");
  if (metaEl) {
  const unitPrice = autoGoUnitPrice(currentPoolData);
  const maxEntriesPerUser = Number(currentPoolData.maxEntriesPerUser) || 0;
  metaEl.innerHTML = `<span class="inline-flex rounded-full bg-purple-50 px-2.5 py-1 text-[10px] font-bold text-purple-800">${escapeAutoGoHtml(autoGoCategoryLabel(currentPoolData))}</span>
    <span class="text-[11px] font-bold text-gray-700">${unitPrice > 0 ? `1点あたり目安定価 ¥${unitPrice.toLocaleString("ja-JP")}` : "価格は商品ページをご確認ください"}</span>
    <span class="text-[11px] text-gray-600">送料分担：${escapeAutoGoHtml(autoGoShippingLabel(currentPoolData))}</span>
    <span class="text-[10px] text-gray-500">全体上限：${maxParticipants ? `${maxParticipants}枠` : "なし"} · 1人あたり：${maxEntriesPerUser ? `${maxEntriesPerUser}枠まで` : "上限なし"}</span>`;
  }

  const lotteryBanner = document.getElementById("ag-lottery-banner");
  const showLottery = autoGoLotteryApplies(activePoolId, currentPoolData) && !!autoGoLotterySettings.prizeTitle.trim();
  if (lotteryBanner) {
    lotteryBanner.classList.toggle("hidden", !showLottery);
    lotteryBanner.innerHTML = showLottery
      ? `<strong>🎁 トレカ抽選キャンペーン開催中</strong><br>今回のプレゼント：${escapeAutoGoHtml(autoGoLotterySettings.prizeTitle)}`
      : "";
  }

  const totalNode = document.getElementById("ag-total-count");
    const targetNode = document.getElementById("ag-target-count");
    const minNode = document.getElementById("ag-min-count");
    const barNode = document.getElementById("ag-progress-bar");
    const probNode = document.getElementById("ag-prob-text");
    if (totalNode) totalNode.textContent = total;
    if (targetNode) targetNode.textContent = targetP;
    if (minNode) minNode.textContent = minP;
    if (barNode) barNode.style.width = pct + "%";
    if (probNode) {
      probNode.textContent = prob;
      probNode.title = "20人で82.5%、50人で88%となるよう補間した参考値です。獲得を保証するものではありません。";
    }
    const agProbNote = document.querySelector("#ag-prob-svg + p");
    if (agProbNote) {
      agProbNote.innerHTML = "縦軸は確率（%）、横軸は参加人数です。緑の帯は" + minP + "人以降の<strong class=\"font-bold text-emerald-700\">ここから企画成立</strong>ゾーン。紫の点線がいまの人数。20人で82.5%、50人で88%の参考値で、獲得を保証するものではありません。";
    }
    drawFirstChoiceChart(total, memberCnt, targetP, minP);
    // 参加者一覧は通常企画画面に出さない
    renderAutoGoParticipants();

    const badge = document.getElementById("ag-status-badge");
    const isTestPool = currentPoolData.isTest === true;
    const entryLocked = currentPoolData.entryLocked === true;
    const isAdminViewer = typeof window.__isAutoGoAdmin === "function" && window.__isAutoGoAdmin() === true;
    if (badge) {
    if (currentPoolData.status === "cancelled") {
      badge.textContent = "募集終了";
      badge.className = "font-medium text-gray-700 lg-badge";
    } else if (entryLocked) {
      badge.textContent = "エントリー停止中";
      badge.className = "font-medium text-rose-700 lg-badge";
    } else if (isTestPool) {
      badge.textContent = "[TEST]";
      badge.className = "font-medium text-amber-800 lg-badge";
    } else if (total >= targetP) {
      badge.textContent = "満員";
      badge.className = "font-medium text-gray-700 lg-badge";
    } else if (total >= minP) {
      badge.textContent = "開催確定";
      badge.className = "font-medium text-gray-700 lg-badge";
    } else {
      badge.textContent = "募集中";
      badge.className = "font-medium text-gray-700 lg-badge";
    }
    }
    if (isTestPool) {
      const tEl = document.getElementById("ag-pool-title");
      if (tEl && !/^\[TEST\]/i.test(tEl.textContent || "")) {
        tEl.textContent = "[TEST] " + (tEl.textContent || "Auto-GO");
      }
    }

    const statusBox = document.getElementById("ag-my-status-box");
    const entrySec = document.getElementById("ag-entry-section");
    if (!statusBox) return;

    // テストプールは管理者以外参加不可。緊急ロック中も新規エントリー不可。
    if (!currentEntryData && ((isTestPool && !isAdminViewer) || entryLocked)) {
      if (entrySec) entrySec.classList.add("hidden");
      statusBox.classList.remove("hidden");
      statusBox.innerHTML = entryLocked
        ? `<p class="text-sm text-rose-700 font-bold">運営により新規エントリーが一時停止されています。</p>`
        : `<p class="text-sm text-amber-800 font-bold">このプールは管理者専用のテスト環境です。</p>`;
      const gridLocked = document.getElementById("ag-member-grid");
      if (gridLocked) gridLocked.innerHTML = "";
      return;
    }

    const activeUserEntries = (currentUserEntries || []).filter((e) => e &&
      !["cancelled", "canceled"].includes(String(e.status || "").toLowerCase()));
    const maxEntriesPerUser = Number(currentPoolData.maxEntriesPerUser) || 0;
    const userAtEntryLimit = maxEntriesPerUser > 0 && activeUserEntries.length >= maxEntriesPerUser;
    const hasBlockedEntry = activeUserEntries.some((e) => e.status === "unshipped_penalty");
    const canAddMoreSlots = !hasBlockedEntry && ["recruiting", "activating", "active"].includes(currentPoolData.status) && !currentPoolData.entryLocked && !currentPoolData.recruitmentClosedAt;
    if (currentEntryData) {
      if (entrySec) {
      if (canAddMoreSlots) {
        entrySec.classList.remove("hidden");
      } else {
        entrySec.classList.add("hidden");
      }
      }
      statusBox.classList.remove("hidden");
        const isActivated = currentPoolData.status === "active";
      let html = renderUserEntrySummary();
        const lotteryWinnerEntry = currentEntryData.lotteryWinner === true
          ? currentEntryData
          : (currentUserEntries || []).find((entry) => entry && entry.lotteryWinner === true);
        html += renderAutoGoLotteryWinner(lotteryWinnerEntry);
      html += `<p class="text-sm text-gray-700">希望${escapeAutoGoHtml(slotLabel)}：${escapeAutoGoHtml(currentEntryData.wantedMember)}</p>`;
        if (currentEntryData.isDelayed === true) {
          html += `<p class="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">遅延中${currentEntryData.delayReason ? `：${escapeAutoGoHtml(currentEntryData.delayReason)}` : ""}</p>`;
        }
        if (currentEntryData.revealedAt || currentEntryData.openedCard || currentEntryData.pulledMember) {
          html += renderAutoGoRevealResult(currentEntryData);
        }

      if (currentEntryData.status === "cancelled") {
        html += `<p class="text-sm text-gray-700">予約はキャンセル済み${currentEntryData.penalty ? "（ペナルティ記録済み）" : ""}</p>`;
      } else if (currentEntryData.status === "unshipped_penalty") {
        html += `<p class="text-sm text-red-700">発送期限切れによりAuto-GOへの参加が停止されています。</p>`;
      } else if (currentEntryData.status === "waitlist") {
        html += `<p class="text-sm text-gray-700">キャンセル待ち・${currentEntryData.slotOrder || "-"}番目</p>`;
      } else if (["reserved", "confirmed"].includes(currentEntryData.status)) {
        const endMsCheck = currentPoolData && currentPoolData.recruitEndAt ? agTimeMs(currentPoolData.recruitEndAt) : 0;
        const isDeadlinePassed = !!(currentPoolData && (currentPoolData.recruitmentClosedAt || (endMsCheck > 0 && endMsCheck <= Date.now())));
        if (!isDeadlinePassed && currentEntryData.status === "reserved") {
          if (!isActivated) {
            html += `<p class="text-sm text-gray-700">仮予約済み</p><button onclick="cancelAutoGoEntry('${escapeAutoGoHtml(activeEntryId)}')" class="w-full border border-gray-300 bg-white py-2 text-sm text-gray-900">仮予約をキャンセル</button>`;
          } else {
            html += `<p class="text-sm text-gray-700">開催成立待ち（締切後に専用購入URLが発行されます）</p>`;
          }
        } else {
          const endMs = currentPoolData && currentPoolData.recruitEndAt ? agTimeMs(currentPoolData.recruitEndAt) : 0;
          const recruitEnded = !!(currentPoolData && (currentPoolData.recruitmentClosedAt || (endMs > 0 && endMs <= Date.now())));
          if (recruitEnded && activePoolId) { window.triggerAutoGoRecruitmentCloseIfNeeded(activePoolId, currentPoolData); }
          if (!recruitEnded && !currentPoolData.purchaseUrl) {
            html += "<p class=\"text-sm text-amber-800 font-bold\">募集期間終了と同時に専用購入URLが発行されます</p>";
          } else {
            html += renderAutoGoPurchaseEntryForm(currentEntryData, Math.max(0,
              currentUserEntries.findIndex((entry) => entry.id === currentEntryData.id)));
          }
        }
      } else if (currentEntryData.status === "purchased") {
      html += `<div class="space-y-3">
        <div class="flex items-center justify-between px-1 text-[11px] font-bold">
          <span class="flex items-center gap-1 text-emerald-600"><span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-[10px]">✓</span>購入完了</span>
          <span class="h-[2px] flex-1 mx-2 bg-pink-200 rounded-full"></span>
          <span class="flex items-center gap-1 text-pink-600"><span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-pink-500 text-white text-[10px]">2</span>到着報告</span>
          <span class="h-[2px] flex-1 mx-2 bg-gray-200 rounded-full"></span>
          <span class="flex items-center gap-1 text-gray-400"><span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-gray-100 text-gray-500 text-[10px]">3</span>商品内容登録</span>
        </div>

        <div class="rounded-2xl border border-pink-100 bg-gradient-to-br from-pink-50/80 via-white to-rose-50/60 p-3.5 shadow-sm">
          <div class="flex items-start gap-2.5">
            <div class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-[13px] font-black text-gray-900">商品の到着を確認してください</p>
              <p class="mt-0.5 text-[11px] leading-relaxed text-gray-600">商品が届いたら到着を報告し、登録した枠の種類・内容を選択してください。</p>
            </div>
          </div>

          <button id="ag-arrival-submit" type="button" onclick="markAutoGoAlbumArrived('${escapeAutoGoHtml(activeEntryId)}')" class="mt-3 flex w-full min-h-[48px] items-center justify-center gap-2 rounded-full bg-gradient-to-r from-pink-500 to-rose-500 px-4 text-sm font-black text-white shadow-md transition active:scale-[0.99]">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
            <span>到着を報告する</span>
          </button>
        </div>

        <button id="ag-delay-submit" type="button" onclick="reportAutoGoDelay(this)" class="flex w-full items-center justify-between rounded-2xl border border-amber-200/80 bg-amber-50/60 px-3.5 py-2.5 text-left transition active:scale-[0.99]">
          <div class="flex items-center gap-2.5">
            <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </span>
            <div>
              <div class="text-xs font-bold text-amber-900">配送遅延・未着を報告</div>
              <div class="text-[10px] text-amber-700/80">発送が遅れている・まだ届かない場合はこちら</div>
            </div>
          </div>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-amber-600"><path d="m9 18 6-6-6-6"/></svg>
        </button>
      </div>`;
    } else if (currentEntryData.status === "arrived") {
      html += renderAutoGoArrivalCountdown();
      html += `<div class="space-y-3">
        <div class="flex items-center justify-between px-1 text-[11px] font-bold">
          <span class="flex items-center gap-1 text-emerald-600"><span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-[10px]">✓</span>購入完了</span>
          <span class="h-[2px] flex-1 mx-2 bg-emerald-300 rounded-full"></span>
          <span class="flex items-center gap-1 text-emerald-600"><span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-[10px]">✓</span>到着済</span>
          <span class="h-[2px] flex-1 mx-2 bg-pink-200 rounded-full"></span>
          <span class="flex items-center gap-1 text-pink-600"><span class="inline-flex h-4 w-4 items-center justify-center rounded-full bg-pink-500 text-white text-[10px]">3</span>商品内容登録</span>
        </div>

        ${renderAutoGoRevealForm(currentEntryData, Math.max(0,
          currentUserEntries.findIndex((entry) => entry.id === currentEntryData.id)))}

        <button id="ag-delay-submit" type="button" onclick="reportAutoGoDelay(this)" class="flex w-full items-center justify-between rounded-2xl border border-amber-200/80 bg-amber-50/60 px-3.5 py-2.5 text-left transition active:scale-[0.99]">
          <div class="flex items-center gap-2.5">
            <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </span>
            <div>
              <div class="text-xs font-bold text-amber-900">配送遅延・未着を報告</div>
              <div class="text-[10px] text-amber-700/80">一部の到着が遅れている場合はこちら</div>
            </div>
          </div>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-amber-600"><path d="m9 18 6-6-6-6"/></svg>
        </button>
      </div>`;
    } else if (currentEntryData.status === "delayed") {
      html += `<div class="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/80 px-3.5 py-3">
        <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        </span>
        <div>
          <p class="text-xs font-black text-amber-900">配送遅延を報告済みです</p>
          <p class="text-[11px] text-amber-700">${escapeAutoGoHtml(currentEntryData.delayReason || "運営・企画参加者に遅延報告が共有されています。")}</p>
        </div>
        <button id="ag-arrival-submit" type="button" onclick="markAutoGoAlbumArrived('${escapeAutoGoHtml(activeEntryId)}')" class="w-full min-h-[48px] rounded-full bg-gradient-to-r from-pink-500 to-rose-500 px-4 text-sm font-black text-white shadow-md">到着を報告する</button>
      </div>`;
      } else if (currentEntryData.status === "self_pulled") {
      const pulledLabel = currentEntryData.openedCard || currentEntryData.pulledMember || "";
      html += `<div class="rounded-2xl border border-pink-200 bg-gradient-to-br from-pink-50 via-rose-50/70 to-amber-50/70 p-4 shadow-sm">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-pink-500 to-rose-500 text-lg text-white shadow-sm">
            🎉
          </div>
          <div class="min-w-0 flex-1">
            <div class="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-black text-emerald-700">
              <span>✓</span>
              <span>希望枠を確認・取引完了</span>
            </div>
            <p class="mt-1.5 text-sm font-black leading-snug text-gray-900">おめでとうございます🎉　取引は完了です！！</p>
            <p class="mt-1 text-xs leading-relaxed text-gray-600">${pulledLabel ? `希望していた「${escapeAutoGoHtml(pulledLabel)}」を確認しました。` : "希望枠の商品内容を確認しました。"}追加の発送やマッチング手続きは不要です。</p>
          </div>
        </div>
      </div>`;
      } else if (currentEntryData.status === "waiting_match") {
        html += `<p class="text-sm text-gray-700">マッチング待ち</p>`;
      } else if (currentEntryData.status === "matched") {
        // 取引進捗ステップ判定（1:申込済, 2:商品内容登録済, 3:発送指令済, 4:発送/受取完了）
          const stageText = currentEntryData.receivedDone ? "取引完了"
            : (currentEntryData.shippedDone || currentEntryData.shippedAt) ? "発送済み・受取報告待ち"
            : currentEntryData.shipToAddress ? "発送してください"
            : currentEntryData.noMatchResult ? "マッチング対象外"
            : currentEntryData.openedCard ? "商品内容登録済み"
            : "商品内容を登録してください";
          html += `<p class="text-sm text-gray-700">${stageText}</p>`;
          if (currentEntryData.shippedDone || currentEntryData.shippedAt) {
            const proofUrl = currentEntryData.shippingPhotoUrl || currentEntryData.shipmentPhotoUrl || currentEntryData.shippingProofUrl || "";
            html += `<div class="rounded-2xl border border-emerald-100 bg-white p-3 shadow-sm space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-black text-gray-900">登録済みの発送情報</span>
                <span class="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">発送登録済み</span>
              </div>
              <div class="text-[11px] text-gray-700">配送方法：<span class="font-bold">${escapeAutoGoHtml(currentEntryData.shippingMethod || "追跡あり配送")}</span></div>
              <div class="flex items-center justify-between gap-2 rounded-xl bg-gray-50 px-2.5 py-2">
                <span class="min-w-0 break-all text-[11px] text-gray-800">追跡番号：<span class="font-bold">${escapeAutoGoHtml(currentEntryData.trackingNumber || "未登録")}</span></span>
                ${currentEntryData.trackingNumber ? `<button type="button" onclick="copyAutoGoTracking(this.dataset.tracking)" data-tracking="${escapeAutoGoHtml(currentEntryData.trackingNumber)}" class="shrink-0 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[10px] font-bold text-gray-700">コピー</button>` : ""}
              </div>
              ${proofUrl ? `<button type="button" onclick="openAutoGoImagePreview(this.dataset.image)" data-image="${escapeAutoGoHtml(proofUrl)}" class="block text-left"><img src="${escapeAutoGoHtml(proofUrl)}" alt="発送完了写真" loading="lazy" decoding="async" class="h-24 w-24 rounded-xl border border-gray-200 object-cover"><span class="mt-1 block text-[10px] text-gray-500">発送完了写真・タップして拡大</span></button>` : ""}
              ${currentEntryData.shippingMemo ? `<div class="text-[11px] text-gray-700">メモ：${escapeAutoGoHtml(currentEntryData.shippingMemo)}</div>` : ""}
              <div class="text-[10px] text-gray-500">登録日時：${escapeAutoGoHtml(agFormatTime(currentEntryData.shippedAt))}</div>
            </div>`;
          }
          if (!currentEntryData.noMatchResult) {
            html += currentEntryData.shippedAt
              ? `<p class="text-sm text-gray-700">受取元：${escapeAutoGoHtml(currentEntryData.receiveFromName || "参加者")} · ${escapeAutoGoHtml(currentEntryData.receivingCard || "割当商品")}</p>`
              : `<p class="text-xs text-gray-500">※あなたの発送伝票を登録すると表示されます</p>`;
          }
          const receiveTrackingNumber = String(
            currentEntryData.incomingTrackingNumber || ""
          ).replace(/\D/g, "");
          if (receiveTrackingNumber.length >= 10) {
            html += `<div class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-gray-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-gray-100">
              <div class="mb-1 font-bold">交換相手の追跡番号：${escapeAutoGoHtml(receiveTrackingNumber)}</div>
              <a href="https://trackings.post.japanpost.jp/services/srv/search/direct?reqCodeNo1=${encodeURIComponent(receiveTrackingNumber)}&locale=ja" target="_blank" rel="noopener" class="inline-block rounded-lg bg-blue-700 px-3 py-2 font-bold text-white">📦 追跡状況を確認する（日本郵便）</a>
            </div>`;
          }
          const incomingShippingPhoto = currentEntryData.incomingShippingPhotoUrl || currentEntryData.incomingShipmentPhotoUrl || "";
          if (incomingShippingPhoto) {
            html += `<div class="rounded-xl border border-blue-200 bg-blue-50/70 p-3 space-y-1">
              <p class="text-[11px] font-black text-blue-900">交換相手の発送完了写真</p>
              <button type="button" onclick="openAutoGoImagePreview(this.dataset.image)" data-image="${escapeAutoGoHtml(incomingShippingPhoto)}" class="block text-left">
                <img src="${escapeAutoGoHtml(incomingShippingPhoto)}" alt="交換相手の発送完了写真" loading="lazy" decoding="async" class="h-24 w-24 rounded-xl border border-blue-200 object-cover">
                <span class="mt-1 block text-[10px] text-blue-800">タップして拡大</span>
              </button>
            </div>`;
          }

          if (currentEntryData.shipToAddress) {
            html += `<div class="space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-sm font-medium text-gray-900">発送先</span>
              </div>
              <div class="border border-gray-200 p-2.5 text-xs text-gray-800 space-y-0.5 select-all">
                <div class="font-bold text-gray-900">${escapeAutoGoHtml(currentEntryData.shipToName || "受取人")} 様</div>
                <div class="text-[11px] text-gray-600">〒${escapeAutoGoHtml(currentEntryData.shipToZip)}</div>
                <div class="text-[11px] font-medium">${escapeAutoGoHtml(currentEntryData.shipToAddress)}</div>
              </div>
              <button type="button" onclick="copyAutoGoDestination()" class="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-bold text-gray-900">📋 宛先をコピー</button>
              <div class="grid grid-cols-2 gap-1.5 pt-1">
                ${(currentEntryData.shippedDone || currentEntryData.shippedAt)
                  ? `<div class="text-center text-[11px] text-gray-600 py-2">発送完了</div>`
                  : `<div class="col-span-2 space-y-1"><label class="block text-[10px] text-gray-700">追跡番号（必須・ハイフンなし半角数字）
                      <input id="ag-shipping-tracking" type="text" inputmode="numeric" pattern="[0-9]{10,}" minlength="10" maxlength="30" required autocomplete="off" placeholder="例: 12345678901" class="block w-full mt-1 rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-900">
                    </label>
                    <label class="block text-[10px] text-gray-700">配送方法（必須）
                      <input id="ag-shipping-method" type="text" maxlength="80" required placeholder="例：クリックポスト" class="block w-full mt-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-900">
                    </label>
                    <label class="block text-[10px] text-gray-700">発送メモ（任意）
                      <input id="ag-shipping-memo" type="text" maxlength="300" placeholder="梱包方法など" class="block w-full mt-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-900">
                    </label>
                    <div class="space-y-1">
                      <p class="text-[10px] font-bold text-gray-700">発送完了写真（必須・梱包や伝票、投函時の確認写真）</p>
                      ${(currentEntryData.shippingPhotoUrl || currentEntryData.shipmentPhotoUrl || currentEntryData.shippingProofUrl)
                        ? `<button type="button" onclick="openAutoGoImagePreview(this.dataset.image)" data-image="${escapeAutoGoHtml(currentEntryData.shippingPhotoUrl || currentEntryData.shipmentPhotoUrl || currentEntryData.shippingProofUrl)}" class="inline-flex items-center gap-2 text-left"><img src="${escapeAutoGoHtml(currentEntryData.shippingPhotoUrl || currentEntryData.shipmentPhotoUrl || currentEntryData.shippingProofUrl)}" alt="登録済み発送写真" class="h-14 w-14 rounded-lg border border-gray-200 object-cover"><span class="text-[10px] text-gray-600">登録済み画像</span></button>`
                        : ""}
                      <div id="ag-shipping-photo-preview" class="hidden"></div>
                      <div class="grid grid-cols-2 gap-1.5">
                        <label class="flex items-center justify-center min-h-[40px] rounded-lg border border-gray-300 bg-white text-[11px] font-bold text-gray-800">
                          📁 写真
                          <input id="ag-shipping-proof" type="file" accept="image/*" class="hidden" onchange="previewAutoGoShippingPhoto(this)">
                        </label>
                        <label class="flex items-center justify-center min-h-[40px] rounded-lg border border-purple-200 bg-purple-50 text-[11px] font-bold text-purple-800">
                          📷 撮影
                          <input id="ag-shipping-proof-camera" type="file" accept="image/*" capture="environment" class="hidden" onchange="previewAutoGoShippingPhoto(this)">
                        </label>
                      </div>
                    </div><button id="ag-shipping-submit" type="button" onclick="markAutoGoShipped()" class="w-full border border-gray-300 text-gray-900 text-[11px] font-medium py-2">写真を登録して発送完了</button></div>`
                }
                ${currentEntryData.receivedDone
                  ? `<div class="text-center text-[11px] text-gray-600 py-2">受取完了</div>`
                  : `<button id="ag-receipt-submit" type="button" onclick="markAutoGoReceived(this)" class="${currentEntryData.shippedDone || currentEntryData.shippedAt ? "" : "hidden"} border border-gray-300 text-gray-900 text-[11px] font-medium py-2">受取を報告</button>`
                }
              </div>
            </div>`;
          } else if (currentEntryData.noMatchResult) {
            html += `<p class="text-sm text-gray-700">割り当て対象外：${escapeAutoGoHtml(currentEntryData.openedCard || "対象商品")}</p>`;
          } else {
            const membersOpt = (typeof getActiveMembers === "function" ? getActiveMembers() : ["ミンジュ","ウォンヒ","モカ","イロハ","ユナ"])
            .map(m => `<option value="${escapeAutoGoHtml(m)}" ${currentEntryData.openedCard === m ? "selected" : ""}>${escapeAutoGoHtml(m)}</option>`).join("");
            html += `<div class="space-y-2">
              <div class="flex gap-1.5">
                <select id="ag-opened-select" class="flex-1 text-xs border border-gray-300 px-2 py-1.5 bg-white">
                <option value="">確認した${escapeAutoGoHtml(slotLabel)}を選択...</option>
                  ${membersOpt}
                </select>
                <button type="button" onclick="saveAutoGoOpenedCard()" class="border border-gray-300 text-gray-900 text-xs px-3 py-1.5 whitespace-nowrap">登録</button>
              </div>
              ${currentEntryData.openedCard ? `<div class="text-[10px] text-gray-600">登録済み：${currentEntryData.openedCard}</div>` : ""}
            </div>`;
          }
      }
      statusBox.innerHTML = html;
      updateAutoGoCountdown();
    } else {
      statusBox.classList.add("hidden");
      if (entrySec) entrySec.classList.remove("hidden");
    }

    const grid = document.getElementById("ag-member-grid");
    if (!grid) return;
    const caps = currentPoolData.memberCaps || {};
    const counts = currentPoolData.memberCounts || {};
    const autoReplenish = currentPoolData.autoReplenish !== false;
    const termsAgreed = document.getElementById("autog-terms-checkbox")?.checked === true;
    const unitPrice = autoGoUnitPrice(currentPoolData);
    const priceHint = unitPrice > 0
      ? `成立後に各自購入 · 目安 ¥${unitPrice.toLocaleString("ja-JP")}`
      : "成立後に各自でショップ購入";
    grid.innerHTML = getActiveMembers().map(m => {
      const storedCap = caps[m] ?? Math.max(1, Math.ceil((currentPoolData.targetParticipants || 20) / Math.max(1, getActiveMembers().length)));
      const cnt = counts[m] ?? 0;
      const cap = autoReplenish && storedCap > 0 && cnt >= storedCap ? cnt + 1 : storedCap;
      const rem = Math.max(0, cap - cnt);
      const isFull = rem === 0;
      const unavailable = isFull || recruitmentClosed || entryLocked || userAtEntryLimit || (isTestPool && !isAdminViewer);
      const reserveDisabled = unavailable || !termsAgreed;
      const pct = cap > 0 ? Math.min(100, Math.round((cnt / cap) * 100)) : 0;
      const safeName = escapeAutoGoHtml(JSON.stringify(String(m)));
      return `<div class="rounded-2xl border ${unavailable ? "border-gray-200 bg-gray-50" : "border-pink-100 bg-white"} p-3 shadow-sm">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[15px] font-black text-gray-900 truncate">${escapeAutoGoHtml(m)}</p>
            <p class="text-[11px] text-gray-500 mt-0.5">残り <span class="font-bold text-gray-800">${rem}</span> / ${cap} 枠 · ${escapeAutoGoHtml(priceHint)}</p>
          </div>
          <div class="flex shrink-0 flex-col items-end gap-1">
            <button type="button" onclick="reserveAutoGoMember(${safeName}, this)" data-unavailable="${unavailable}" aria-disabled="${reserveDisabled}" ${unavailable ? "disabled" : ""}
            class="min-h-[44px] px-4 py-2.5 rounded-full text-[13px] font-black transition touch-manipulation ${
              reserveDisabled
                ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                : "bg-gradient-to-r from-pink-500 to-rose-500 text-white shadow-md active:scale-[0.98]"
            }" style="position:relative;z-index:6;touch-action:manipulation;">
            ${isFull ? "満枠" : (userAtEntryLimit ? "1人あたり上限" : (recruitmentClosed ? "受付終了" : "予約"))}
            </button>
            <p class="ag-consent-warning ${!termsAgreed && !unavailable ? "" : "hidden"} text-right text-[13px] font-bold text-red-500" aria-live="polite">同意してください</p>
          </div>
        </div>
        <div class="mt-2 h-1.5 rounded-full bg-gray-100 overflow-hidden">
          <div class="h-full rounded-full ${isFull ? "bg-gray-400" : "bg-pink-400"}" style="width:${pct}%"></div>
        </div>
        ${userAtEntryLimit ? `<p class="text-[10px] text-amber-700 mt-1">1人あたりの予約上限（${maxEntriesPerUser}枠）に達しています</p>` : ""}
      </div>`;
    }).join("");
  }

  window.focusAutoGoConsent = function(message) {
    const box = document.getElementById("ag-consent-box");
    if (box) {
      box.classList.add("ring-2", "ring-rose-400", "ring-offset-2");
      box.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => box.classList.remove("ring-2", "ring-rose-400", "ring-offset-2"), 2200);
    }
    if (message) {
      if (typeof showToast === "function") showToast(message, "error");
      else alert(message);
    }
  };

  window.toggleAutoGoRulesConsent = function() {
    const termsAgreed = document.getElementById("autog-terms-checkbox")?.checked === true;
    document.querySelectorAll("#ag-member-grid button[onclick*='reserveAutoGoMember']").forEach(button => {
      const unavailable = button.dataset.unavailable === "true";
      const disabledAppearance = unavailable || !termsAgreed;
      button.disabled = unavailable;
      button.setAttribute("aria-disabled", String(disabledAppearance));
      button.classList.toggle("bg-gray-200", disabledAppearance);
      button.classList.toggle("text-gray-400", disabledAppearance);
      button.classList.toggle("cursor-not-allowed", disabledAppearance);
      button.classList.toggle("bg-gradient-to-r", !disabledAppearance);
      button.classList.toggle("from-pink-500", !disabledAppearance);
      button.classList.toggle("to-rose-500", !disabledAppearance);
      button.classList.toggle("text-white", !disabledAppearance);
      button.classList.toggle("shadow-md", !disabledAppearance);
      button.classList.toggle("active:scale-[0.98]", !disabledAppearance);
      const warning = button.parentElement?.querySelector(".ag-consent-warning");
      if (warning) warning.classList.toggle("hidden", termsAgreed || unavailable);
    });
  };

  window.openAutoGoTerms = function() {
    const modal = document.getElementById("ag-terms-modal");
    if (!modal) {
      showToast("Auto-GO利用規約を表示できませんでした", "error");
      return;
    }
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  };
  window.closeAutoGoTerms = function(agree = false) {
    const modal = document.getElementById("ag-terms-modal");
    if (agree) {
      const checkbox = document.getElementById("autog-terms-checkbox");
      if (checkbox) checkbox.checked = true;
    }
    if (modal) {
      modal.classList.add("hidden");
      modal.classList.remove("flex");
    }
    if (agree) window.toggleAutoGoRulesConsent();
  };
  const autoGoTermsButton = document.getElementById("open-autog-terms-btn");
  if (autoGoTermsButton) {
    autoGoTermsButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      window.openAutoGoTerms();
    });
  }

  window.submitAutoGoLotteryAddress = async function(button) {
    const form = button && button.closest("[data-ag-lottery-address-form]");
    if (!form) return;
    const refs = window.__autoGoRefs || {};
    if (typeof refs.submitAutoGoLotteryAddress !== "function") {
      showToast("住所登録の準備中です。数秒後にもう一度お試しください", "error");
      return;
    }
    const address = {};
    form.querySelectorAll("[data-lottery-address-field]").forEach((input) => {
      address[input.getAttribute("data-lottery-address-field")] = String(input.value || "").trim();
    });
    const status = form.querySelector("[data-lottery-address-status]");
    button.disabled = true;
    try {
      const result = await refs.submitAutoGoLotteryAddress({
        poolId: form.dataset.poolId,
        entryId: form.dataset.entryId,
        address
      });
      if (currentEntryData && currentEntryData.id === form.dataset.entryId) {
        currentEntryData.lotteryAddress = result.data.address;
      }
      currentUserEntries = (currentUserEntries || []).map((entry) =>
        entry.id === form.dataset.entryId ? { ...entry, lotteryAddress: result.data.address } : entry
      );
      if (status) status.textContent = "配送先住所を保存しました。運営は発送のためにこの住所を確認できます。";
      showToast("配送先住所を保存しました", "success");
    } catch (error) {
      console.error("submitAutoGoLotteryAddress failed:", error);
      if (status) status.textContent = "住所を保存できませんでした。入力内容を確認して再度お試しください。";
      showToast("配送先住所の保存に失敗しました: " + (error.message || "エラー"), "error");
    } finally {
      button.disabled = false;
    }
  };

  let autoGoReservationInFlight = false;
  let agSkipWebGate = false;
  const AG_WEB_GATE_KEY = "ag_web_reserve_gate";

  function isAutoGoInstalledApp() {
    try {
      return window.matchMedia("(display-mode: standalone)").matches
        || window.navigator.standalone === true;
    } catch (_) {
      return false;
    }
  }

  function isAndroidDevice() {
    return /Android/i.test(String(navigator.userAgent || ""));
  }

  function isOpenedInXWeb() {
    const ua = String(navigator.userAgent || "");
    if (/Twitter/i.test(ua) || /\bX\//i.test(ua)) return true;
    if (typeof window.isInAppBrowser === "function" && window.isInAppBrowser()) return true;
    const iosWebView = /iPhone|iPad|iPod/i.test(ua)
      && /AppleWebKit/i.test(ua)
      && !/Safari|CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    if (!iosWebView) return false;
    try {
      if (sessionStorage.getItem("illit_x_inbound") === "1") return true;
    } catch (_) {}
    return typeof window.isXInboundVisit === "function" && window.isXInboundVisit() === true;
  }

  function reservePageUrl(poolId) {
    try {
      const url = new URL(location.href);
      if (poolId) url.searchParams.set("pool", poolId);
      url.searchParams.set("from", "x");
      return url.toString();
    } catch (_) {
      return String(location.href || "");
    }
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "readonly");
      area.style.position = "fixed";
      area.style.top = "0";
      area.style.left = "0";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.focus();
      area.select();
      const copied = document.execCommand("copy");
      area.remove();
      return !!copied;
    } catch (_) {
      return false;
    }
  }

  function readAgWebGate() {
    try {
      return JSON.parse(sessionStorage.getItem(AG_WEB_GATE_KEY) || "null");
    } catch (_) {
      return null;
    }
  }

  function writeAgWebGate(gate) {
    try {
      if (!gate) sessionStorage.removeItem(AG_WEB_GATE_KEY);
      else sessionStorage.setItem(AG_WEB_GATE_KEY, JSON.stringify(gate));
    } catch (_) {}
  }

  function currentAgUser() {
    return (window.__autoGoRefs && window.__autoGoRefs.auth && window.__autoGoRefs.auth.currentUser)
      || window.currentUser
      || null;
  }

  function removeAgWebGateModal() {
    const modal = document.getElementById("ag-web-gate-modal");
    if (modal) modal.remove();
  }

  function agGateShell(title, bodyHtml, buttonsHtml) {
    removeAgWebGateModal();
    const overlay = document.createElement("div");
    overlay.id = "ag-web-gate-modal";
    overlay.className = "fixed inset-0 flex items-end sm:items-center justify-center bg-gray-900/55 p-3";
    overlay.style.zIndex = "2147483647";
    overlay.innerHTML = `<section class="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="ag-web-gate-title">
        <h3 id="ag-web-gate-title" class="text-lg font-black text-gray-900">${title}</h3>
        ${bodyHtml}
        <div class="mt-4 space-y-2">${buttonsHtml}</div>
      </section>`;
    document.body.appendChild(overlay);
  }

  function openAutoGoLeaveXGate(memberName) {
    const pool = activePoolId;
    writeAgWebGate(null);
    if (typeof window.__agRememberPoolForLogin === "function") {
      window.__agRememberPoolForLogin(pool);
    }
    const android = isAndroidDevice();
    const browserName = android ? "Google（Chrome）" : "Safari";
    const ua = String(navigator.userAgent || "");
    let insideX = /Twitter/i.test(ua) || /\bX\//i.test(ua);
    try {
      if (sessionStorage.getItem("illit_x_inbound") === "1") insideX = true;
    } catch (_) {}
    const where = insideX ? "Xの画面の中" : "アプリ内ブラウザ";
    const steps = android
      ? `<ol class="mt-1 list-decimal space-y-1 pl-4">
          <li>画面右上の「⋯」をタップ</li>
          <li>「Chromeで開く」または「ブラウザで開く」を選ぶ</li>
          <li>Google（Chrome）で開いたページから予約する</li>
        </ol>`
      : `<ol class="mt-1 list-decimal space-y-1 pl-4">
          <li>画面右下のコンパスマークをタップ</li>
          <li>コンパスが無いときは、右上の「…」から「Safariで開く」を選ぶ</li>
          <li>Safariで開いたページから予約する</li>
        </ol>`;
    agGateShell(
      android ? "Googleで開いてください" : "Safariで開いてください",
      `<p class="mt-2 text-sm leading-relaxed text-gray-700">いまは${where}で開いています。予約は${browserName}に移動してから行ってください。</p>
      <div class="mt-3 rounded-2xl bg-gray-50 p-3 text-xs leading-relaxed text-gray-800">
        <p class="font-black text-gray-900">${browserName}への移動</p>
        ${steps}
      </div>
      <p id="ag-web-gate-copy-status" class="mt-2 min-h-[1em] text-[11px] font-bold text-gray-500"></p>`,
      `<button type="button" id="ag-web-gate-copy" class="min-h-[44px] w-full rounded-full bg-gray-900 py-3 text-sm font-black text-white">URLをコピーして${browserName}で開く</button>
       <button type="button" id="ag-web-gate-later" class="min-h-[44px] w-full rounded-full border border-gray-200 py-3 text-sm font-bold text-gray-600">閉じる</button>`
    );
    document.getElementById("ag-web-gate-later").onclick = () => removeAgWebGateModal();
    document.getElementById("ag-web-gate-copy").onclick = async () => {
      const status = document.getElementById("ag-web-gate-copy-status");
      const copied = await copyTextToClipboard(reservePageUrl(pool));
      if (status) {
        status.textContent = copied
          ? `コピーしました。${browserName}のアドレスバーに貼り付けて開いてください`
          : "コピーできませんでした。アドレスバーのURLを長押ししてコピーしてください。";
      }
    };
  }

  function openAutoGoLoginGate(memberName) {
    writeAgWebGate({ poolId: activePoolId, member: memberName, phase: "login" });
    if (typeof window.__agRememberPoolForLogin === "function") {
      window.__agRememberPoolForLogin(activePoolId);
    }
    agGateShell(
      "ログインしてください",
      `<p class="mt-2 text-sm leading-relaxed text-gray-700">Auto-GOの予約にはログインが必要です。ログインしたあと、アプリの登録方法を案内します。</p>`,
      `<button type="button" id="ag-web-gate-login" class="min-h-[44px] w-full rounded-full bg-gray-900 py-3 text-sm font-black text-white">ログインする</button>
       <button type="button" id="ag-web-gate-cancel" class="min-h-[44px] w-full rounded-full border border-gray-200 py-3 text-sm font-bold text-gray-600">キャンセル</button>`
    );
    document.getElementById("ag-web-gate-cancel").onclick = () => {
      writeAgWebGate(null);
      removeAgWebGateModal();
    };
    document.getElementById("ag-web-gate-login").onclick = () => {
      const btn = document.getElementById("ag-web-gate-login");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "ログイン画面を開いています…";
      }
      writeAgWebGate({ poolId: activePoolId, member: memberName, phase: "after-login" });
      removeAgWebGateModal();
      if (typeof window.loginWithGoogle === "function") window.loginWithGoogle();
      else alert("ログインしてください");
    };
  }

  function autoGoInstallStepsHtml() {
    return `<p class="mt-2 text-sm leading-relaxed text-gray-700">通知を受け取るため、ホーム画面に追加してアプリとして使ってください。</p>
      <div class="mt-3 space-y-3 rounded-2xl bg-gray-50 p-3 text-xs leading-relaxed text-gray-800">
        <div>
          <p class="font-black text-gray-900">iPhone（Safari）のやり方</p>
          <ol class="mt-1 list-decimal space-y-1 pl-4">
            <li>画面下の共有ボタン（四角に上矢印）をタップ</li>
            <li>「ホーム画面に追加」をタップ</li>
            <li>右上の「追加」をタップ</li>
            <li>ホーム画面のアイコンから開く</li>
          </ol>
        </div>
        <div>
          <p class="font-black text-gray-900">Android（Chrome）のやり方</p>
          <ol class="mt-1 list-decimal space-y-1 pl-4">
            <li>画面右上のメニュー（⋮）をタップ</li>
            <li>「ホーム画面に追加」または「アプリをインストール」をタップ</li>
            <li>追加したアイコンから開く</li>
          </ol>
        </div>
        <p class="text-[11px] leading-relaxed text-gray-500">Xで開いているときは、iPhoneはSafari、AndroidはGoogle（Chrome）に移動してから追加してください。</p>
      </div>`;
  }

  function openAutoGoInstallGate(memberName, poolId) {
    const pool = poolId || activePoolId;
    writeAgWebGate({ poolId: pool, member: memberName, phase: "install" });
    agGateShell(
      "アプリ登録してください",
      autoGoInstallStepsHtml(),
      `<button type="button" id="ag-web-gate-continue" class="min-h-[44px] w-full rounded-full bg-gray-900 py-3 text-sm font-black text-white">確認して予約を続ける</button>
       <button type="button" id="ag-web-gate-later" class="min-h-[44px] w-full rounded-full border border-gray-200 py-3 text-sm font-bold text-gray-600">閉じる</button>`
    );
    document.getElementById("ag-web-gate-later").onclick = () => {
      writeAgWebGate(null);
      removeAgWebGateModal();
    };
    document.getElementById("ag-web-gate-continue").onclick = () => {
      writeAgWebGate(null);
      removeAgWebGateModal();
      agSkipWebGate = true;
      const resume = () => window.reserveAutoGoMember(memberName);
      if (pool && pool !== activePoolId && typeof window.selectAutoGoPool === "function") {
        Promise.resolve(window.selectAutoGoPool(pool)).finally(resume);
      } else {
        resume();
      }
    };
  }

  function maybeShowInstallAfterLogin() {
    const gate = readAgWebGate();
    if (!gate || gate.phase !== "after-login" || !gate.member) return;
    if (!currentAgUser()) return;
    const terms = document.getElementById("terms-modal");
    if (terms && !terms.classList.contains("hidden")) return;
    const help = document.getElementById("xlogin-help-modal");
    if (help && !help.classList.contains("hidden")) return;
    openAutoGoInstallGate(gate.member, gate.poolId);
  }

  setInterval(maybeShowInstallAfterLogin, 4000);

  window.reserveAutoGoMember = async function(memberName, clickedButton) {
    if (document.getElementById("autog-terms-checkbox")?.checked !== true) {
      const warning = clickedButton?.parentElement?.querySelector(".ag-consent-warning");
      if (warning) {
        warning.classList.remove("is-highlighted");
        void warning.offsetWidth;
        warning.classList.add("is-highlighted");
        window.setTimeout(() => warning.classList.remove("is-highlighted"), 700);
      }
      window.focusAutoGoConsent();
      return;
    }
    if (autoGoReservationInFlight) return;
    autoGoReservationInFlight = true;
    const buttons = Array.from(document.querySelectorAll("#ag-member-grid button[onclick*='reserveAutoGoMember']"));
    const buttonStates = buttons.map((button) => ({
      button,
      disabled: button.disabled,
      html: button.innerHTML,
      ariaBusy: button.getAttribute("aria-busy")
    }));
    buttons.forEach((button) => {
      button.disabled = true;
      if (button === clickedButton) {
        button.textContent = "予約中...";
        button.setAttribute("aria-busy", "true");
      }
    });
    try {
      await submitAutoGoMemberReservation(memberName);
    } finally {
      autoGoReservationInFlight = false;
      buttonStates.forEach(({ button, disabled, html, ariaBusy }) => {
        if (!button.isConnected) return;
        button.disabled = disabled;
        button.innerHTML = html;
        if (ariaBusy === null) button.removeAttribute("aria-busy");
        else button.setAttribute("aria-busy", ariaBusy);
      });
    }
  };

  async function submitAutoGoMemberReservation(memberName) {
    const termsAgreed = document.getElementById("autog-terms-checkbox")?.checked === true;
    const agreedAddressDisclosure = termsAgreed &&
      autoGoLotteryApplies(activePoolId, currentPoolData) &&
      !!autoGoLotterySettings.prizeTitle.trim();
    if (!termsAgreed) {
      window.focusAutoGoConsent("Auto-GO 利用規約に同意してください");
      return;
    }
    if (!activePoolId) return;
    // ウェブサイトからの予約は、未ログインならログイン案内、その後（ログイン済みならすぐ）アプリ登録のやり方を出す。
    // ホーム画面のアプリ内では案内しない。
    if (!agSkipWebGate && !isAutoGoInstalledApp()) {
      if (isOpenedInXWeb()) {
        openAutoGoLeaveXGate(memberName);
        return;
      }
      if (!currentAgUser()) {
        openAutoGoLoginGate(memberName);
        return;
      }
      openAutoGoInstallGate(memberName, activePoolId);
      return;
    }
    agSkipWebGate = false;
    // サイト利用規約の「同意して利用する」ボタン必須（その後アプリ登録案内）
    if (typeof window.requireTermsAgreement === "function" &&
        !window.requireTermsAgreement({
          resume: function() {
            agSkipWebGate = true;
            window.reserveAutoGoMember(memberName);
          }
        })) {
      return;
    }
    const refs = window.__autoGoRefs;
    const user = refs.auth.currentUser;
    if (!user) {
      // 未ログイン：参加意思を保存してログインへ。完了後に同じプール詳細へ戻す
      if (typeof window.__agRememberPoolForLogin === "function") {
        window.__agRememberPoolForLogin(activePoolId);
      }
      if (typeof showToast === "function") {
        showToast("参加にはログインが必要です。ログイン後、このプールに戻ります", "info");
      }
      if (typeof window.loginWithGoogle === "function") {
        window.loginWithGoogle();
      } else {
        alert("先にログインしてください");
      }
      return;
    }
    try {
      const userSnap = await refs.getDoc(refs.doc(refs.db, "users", user.uid));
      const userData = userSnap.exists() ? userSnap.data() : {};
      if (userData.autoGoBanned === true) {
        showToast("このアカウントはAuto-GOに参加できません", "error");
        return;
      }
      const profile = userData.profile || {};
      let shipping = {};
      try {
        const shipSnap = await refs.getDoc(refs.doc(refs.db, "users", user.uid, "private", "shipping"));
        shipping = shipSnap.exists() ? (shipSnap.data() || {}) : {};
      } catch (e) {
        console.warn("Auto-GO private shipping:", e?.code || e);
      }
      const shipName = String(shipping.name || profile.name || "").trim();
      const shipZip = String(shipping.zip || profile.zip || "").trim();
      const shipAddr = String(shipping.address1 || profile.address1 || "").trim();
      if (!shipName || !shipZip || !shipAddr || !getAutoGoXId(profile)) {
        showToast("Auto-GOへの参加には配送先住所とXアカウントの登録が必要です", "error");
        window.closeAutoGoModal?.();
        window.openProfileModal?.("address");
        return;
      }
      const minCompletedTrades = Number(currentPoolData?.minCompletedTrades) || 0;
      if (minCompletedTrades > 0) {
        const tradesSnap = await refs.getDocs(refs.query(
          refs.collection(refs.db, "trades"),
          refs.where("participants", "array-contains", user.uid)
        ));
        const completedTrades = tradesSnap.docs.filter(trade =>
          ["completed", "done"].includes(trade.data().status)
        ).length;
        if (completedTrades < minCompletedTrades) {
          showToast(`参加には完了取引が${minCompletedTrades}件以上必要です（現在${completedTrades}件）`, "error");
          return;
        }
      }
      const unitPrice = autoGoUnitPrice(currentPoolData);
      const priceLine = unitPrice > 0
        ? `1点あたり目安定価：¥${unitPrice.toLocaleString("ja-JP")}（後で自身で購入）`
        : "金額：ショップ掲載価格（後で自身で購入）";
      const poolTitle = (currentPoolData?.title || "Auto-GO").replace(/全体プール/g, "").trim() || "Auto-GO";
      const lotteryNotice = agreedAddressDisclosure
        ? `\n🎁 抽選キャンペーンに参加します（${autoGoLotterySettings.prizeTitle}）。当選時の住所公開に同意しました。`
        : "";
      const confirmMsg = `予約を確定しますか？\n\n企画：${poolTitle}\n希望${autoGoSlotLabel(currentPoolData)}：${memberName}\n${priceLine}\n送料分担：${autoGoShippingLabel(currentPoolData)}${lotteryNotice}\n\n※今はお支払いは発生しません。企画成立後に各自で商品を購入します。`;
      const agreed = typeof window.appConfirm === "function"
        ? await window.appConfirm(confirmMsg, "予約を確定する", false)
        : window.confirm(confirmMsg);
      if (!agreed) return;

      const reservationId = window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const reserveResult = await refs.reserveAutoGoEntry({
        poolId: activePoolId,
        wantedMember: memberName,
        consent: true,
        agreedAddressDisclosure,
        reservationId
      });
      const allocation = reserveResult?.data || {};
      const optimisticEntry = {
        id: reservationId, poolId: activePoolId, uid: user.uid,
        wantedMember: memberName, status: "reserved",
        ...(agreedAddressDisclosure
          ? {
              agreedAddressDisclosure: true,
              lotteryPrizeTitle: autoGoLotterySettings.prizeTitle
            }
          : {})
      };
      currentUserEntries = (currentUserEntries || []).concat([optimisticEntry]);
      currentPrimaryEntry = optimisticEntry;
      currentEntryData = optimisticEntry;
      if (currentPoolData) {
        currentPoolData.totalCount = Number(allocation.totalCount ?? ((Number(currentPoolData.totalCount) || 0) + 1));
        currentPoolData.memberCounts = allocation.memberCounts || {
          ...(currentPoolData.memberCounts || {}),
          [memberName]: (Number(currentPoolData.memberCounts?.[memberName]) || 0) + 1
        };
        if (allocation.memberCaps) currentPoolData.memberCaps = allocation.memberCaps;
        if (Number.isFinite(Number(allocation.targetParticipants))) {
          currentPoolData.targetParticipants = Number(allocation.targetParticipants);
        }
      }
      allPools.forEach(function (pool) {
        if (pool && pool.id === activePoolId && currentPoolData) {
          pool.totalCount = currentPoolData.totalCount;
          pool.memberCounts = currentPoolData.memberCounts;
          pool.memberCaps = currentPoolData.memberCaps;
          pool.targetParticipants = currentPoolData.targetParticipants;
        }
      });
      userCampaignEntries = (userCampaignEntries || []).concat([optimisticEntry]);
      try { persistAutoGoCache(); renderAutoGoUI(); renderPoolTabs(); } catch (_) {}
      showToast(
        agreedAddressDisclosure
          ? `予約と抽選参加が完了しました。希望${autoGoSlotLabel(currentPoolData)}「${memberName}」で仮予約しました`
          : `予約完了！希望${autoGoSlotLabel(currentPoolData)}「${memberName}」で仮予約しました`,
        "success"
      );
      try {
        const overlay = document.createElement("div");
        overlay.id = "ag-reserve-done-modal";
        overlay.className = "fixed inset-0 z-[12000] flex items-center justify-center bg-gray-900/50 p-4 backdrop-blur-sm";
        overlay.style.zIndex = "12000";
        overlay.innerHTML = `<section class="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-gray-100 bg-white p-5 shadow-2xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="ag-reserve-done-title">
          <header class="text-center">
            <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-2xl font-black text-emerald-600" aria-hidden="true">✓</div>
            <p class="mt-3 inline-flex rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-700">Auto-GO予約完了</p>
            <h3 id="ag-reserve-done-title" class="mt-2 text-xl font-black text-gray-900">予約が完了しました</h3>
          </header>
          <div class="grid grid-cols-2 gap-3">
            <div class="rounded-xl border border-gray-100 bg-gray-50 p-3">
              <p class="text-[10px] font-bold text-gray-500">今回の予約枠数</p>
              <p class="mt-1 text-lg font-black text-gray-900">1枠</p>
            </div>
            <div class="rounded-xl border border-pink-100 bg-pink-50/60 p-3">
              <p class="text-[10px] font-bold text-pink-700">希望${escapeAutoGoHtml(autoGoSlotLabel(currentPoolData))}</p>
              <p class="mt-1 truncate text-lg font-black text-gray-900">${escapeAutoGoHtml(memberName)}</p>
            </div>
          </div>
          <div class="rounded-xl border border-gray-100 bg-white p-3">
            <p class="mb-3 text-xs font-black text-gray-800">現在の進行ステップ</p>
            <ol class="grid grid-cols-2 gap-3 text-[10px] sm:grid-cols-4" aria-label="Auto-GOの進行状況">
              <li class="flex flex-col items-center gap-1.5 text-center text-pink-700" aria-current="step">
                <span class="flex h-8 w-8 items-center justify-center rounded-full bg-pink-500 text-xs font-black text-white shadow-sm" aria-hidden="true">✓</span>
                <span class="font-black leading-tight">① 予約完了<br><span class="text-pink-600">現在地</span></span>
              </li>
              <li class="flex flex-col items-center gap-1.5 text-center text-gray-500">
                <span class="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-xs font-black text-gray-500" aria-hidden="true">②</span>
                <span class="leading-tight">募集締切・購入</span>
              </li>
              <li class="flex flex-col items-center gap-1.5 text-center text-gray-500">
                <span class="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-xs font-black text-gray-500" aria-hidden="true">③</span>
                <span class="leading-tight">到着・商品内容登録</span>
              </li>
              <li class="flex flex-col items-center gap-1.5 text-center text-gray-500">
                <span class="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-xs font-black text-gray-500" aria-hidden="true">④</span>
                <span class="leading-tight">自動マッチング・発送</span>
              </li>
            </ol>
          </div>
          <div class="rounded-xl border border-pink-100 bg-pink-50/60 p-3 text-xs leading-relaxed text-gray-800">
            <p class="font-black text-pink-800">次にやること</p>
            <p class="mt-1">募集が締め切られるまでお待ちください。締切・購入完了時にプッシュ通知でお知らせします。</p>
            <p class="mt-1 text-[10px] text-gray-600">${escapeAutoGoHtml(priceLine)}</p>
          </div>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" class="rounded-full bg-gradient-to-r from-pink-500 to-rose-500 px-4 py-3 text-xs font-black text-white shadow-sm" onclick="document.getElementById('ag-reserve-done-modal')?.remove(); window.__selectAutoGoPool?.('${escapeAutoGoHtml(activePoolId)}')">予約状況・進行画面を見る</button>
            <button type="button" class="rounded-full border border-gray-200 bg-white px-4 py-3 text-xs font-bold text-gray-700" onclick="document.getElementById('ag-reserve-done-modal')?.remove(); window.closeAutoGoModal?.(); window.switchTab?.('home')">ホームへ戻る</button>
          </div>
        </section>`;
        overlay.onclick = (ev) => { if (ev.target === overlay) overlay.remove(); };
        document.body.appendChild(overlay);
      } catch (modalErr) {
        console.warn("reserve done modal", modalErr);
      }
    } catch (error) {
      console.error("reserveAutoGoMember error:", error);
      const code = error?.code || "";
      const msg = error?.message || String(error);
      if (/push notification|failed-precondition/i.test(code + " " + msg)) {
        window.syncAutoGoPushBanner?.();
        showToast("通知の登録が完了していません。もう一度「通知をONにする」を押してから予約してください", "error");
      } else if (/per-user entry limit/i.test(msg)) {
        showToast(`この企画の1人あたり上限（${Number(currentPoolData?.maxEntriesPerUser) || 0}枠）に達しています`, "error");
      } else if (/total participant limit/i.test(msg)) {
        showToast("この企画の全体募集上限に達しました", "error");
      } else if (/member slots are full/i.test(msg)) {
        showToast("選択した枠は満枠になりました。画面を更新してください", "error");
      } else {
        showToast("予約に失敗しました: " + msg, "error");
      }
    }
  };

  window.adminRemoveAutoGoEntry = async function(poolId, uid, entryId = uid) {
    if (!window.__isAutoGoAdmin?.()) {
      showToast("管理者権限が必要です", "error");
      return;
    }
    if (!(await appConfirm("この参加者をAuto-GOから除外しますか？", "除外する", true))) return;
    try {
      await window.__autoGoRefs.adminRemoveAutoGoEntry({ poolId, uid, entryId });
      showToast("参加者を除外しました", "success");
    } catch (error) {
      console.error("adminRemoveAutoGoEntry error:", error);
      showToast("除外に失敗しました: " + (error?.message || error), "error");
    }
  };

  window.__swrAfterAutoGoCancel = function (entryId) {
    const drop = function (entry) {
      if (!entry) return entry;
      if (!entryId || entry.id === entryId || entry.entryId === entryId) {
        return Object.assign({}, entry, { status: "cancelled" });
      }
      return entry;
    };
    currentUserEntries = (currentUserEntries || []).map(drop);
    userCampaignEntries = (userCampaignEntries || []).map(drop);
    currentEntryData = (currentUserEntries || []).find(function (entry) {
      return entry && !["cancelled", "canceled"].includes(String(entry.status || "").toLowerCase());
    }) || null;
    currentPrimaryEntry = currentEntryData;
    if (currentPoolData) currentPoolData.totalCount = Math.max(0, (Number(currentPoolData.totalCount) || 1) - 1);
    allPools.forEach(function (pool) {
      if (pool && pool.id === activePoolId && currentPoolData) pool.totalCount = currentPoolData.totalCount;
    });
    try { persistAutoGoCache(); renderAutoGoUI(); renderPoolTabs(); } catch (_) {}
  };
  window.cancelAutoGoEntry = async function() {
    if (!activePoolId || !(await appConfirm("成立前の仮予約をキャンセルしますか？"))) return;
    try {
      await window.__autoGoRefs.cancelAutoGoEntry({ poolId: activePoolId });
      window.__swrAfterAutoGoCancel();
      showToast("仮予約をキャンセルしました。別の希望枠を選べます。", "success");
    } catch (error) {
      console.error("cancelAutoGoEntry error:", error);
      showToast("キャンセルできませんでした: " + (error?.message || error), "error");
    }
  };

  function readAutoGoEvidence(file) {
    if (!file) {
      return Promise.reject(new Error("画像ファイルを選択してください"));
    }
    const type = String(file.type || "");
    if (type && !type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || "")) {
      return Promise.reject(new Error("画像ファイルを選択してください"));
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("画像を読み込めませんでした"));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error("この画像形式を開けませんでした。JPG/PNGのスクリーンショットで再試行してください"));
        image.onload = () => {
          // Callable/Storage障害時のFirestoreStoreフォールバック用に、長辺1024・概ね650KB未満へ圧縮
          let maxSide = 1024;
          let quality = 0.68;
          let dataUrl = "";
          const encode = (side, q) => {
            const scale = Math.min(1, side / Math.max(image.width, image.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            return canvas.toDataURL("image/jpeg", q);
          };
          dataUrl = encode(maxSide, quality);
          while (dataUrl.length > 900_000 && (quality > 0.42 || maxSide > 720)) {
            if (quality > 0.42) quality -= 0.08;
            else maxSide = Math.max(720, Math.round(maxSide * 0.85));
            dataUrl = encode(maxSide, quality);
          }
          if (!/^data:image\/jpeg;base64,/.test(dataUrl)) {
            reject(new Error("画像の変換に失敗しました"));
            return;
          }
          resolve(dataUrl);
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function formatAutoGoCallableError(error) {
    const code = String(error?.code || "");
    const msg = String(error?.message || error || "");
    const blob = (code + " " + msg).toLowerCase();
    if (/unauthenticated|login required/.test(blob)) return "ログインの有効期限が切れています。再ログインしてください";
    if (/deadline-exceeded|deadline has passed/.test(blob)) return "登録期限が過ぎています";
    if (/purchase evidence is not expected|failed-precondition.*purchase/.test(blob)) return "いまのステータスでは購入報告できません（専用URL発行後のみ）";
    if (/upload the purchase screenshot first/.test(blob)) return "購入証明画像のアップロードが完了していません。もう一度お試しください";
    if (/reveal photo must be uploaded first/.test(blob)) return "トレカ写真のアップロードが完了していません。写真を選び直してください";
    if (/reveal photo is not expected/.test(blob)) return "このエントリーでは現在、商品内容の写真を登録できません。画面を更新してください";
    if (/unsupported image/.test(blob)) return "対応していない画像形式です。JPG/PNGのスクリーンショットを選んでください";
    if (/resource-exhausted|too large for fallback/.test(blob)) return "画像が大きすぎて保存できません。画面の一部だけ写した小さめのスクショでもう一度お願いします";
    if (/4 mb or smaller|too large|413|payload/.test(blob)) return "画像が大きすぎます。別のスクリーンショットで再試行してください";
    if (/failed to save purchase image/.test(blob)) {
      const detail = msg.replace(/^.*failed to save purchase image[:\s]*/i, "").trim();
      return detail
        ? `画像の保存に失敗しました（${detail}）。小さめのスクショで再試行してください`
        : "画像の保存に失敗しました。小さめのスクショで再試行してください";
    }
    if (/storage|internal/.test(blob) && /image|upload|evidence|purchase/.test(blob)) {
      return "画像の保存に失敗しました。通信環境を確認し、小さめのスクショで再試行してください";
    }
    if (/not-found|entry not found/.test(blob)) return "予約データが見つかりません。画面を閉じて開き直してください";
    if (/prepar|準備中/.test(blob)) return msg;
    return msg || "不明なエラーです";
  }

  window.previewAutoGoPurchaseProof = function(input) {
    const file = input?.files?.[0] || null;
    const form = input?.closest("[data-auto-go-purchase-entry]");
    const poolId = form?.dataset.poolId || activePoolId;
    const entryId = form?.dataset.entryId || activeEntryId;
    const key = `${poolId}:${entryId}`;
    window.__agPurchaseProofFiles = window.__agPurchaseProofFiles || {};
    window.__agPurchaseProofObjectUrls = window.__agPurchaseProofObjectUrls || {};
    const wrap = form?.querySelector("[data-purchase-proof-preview-wrap]");
    const img = form?.querySelector("[data-purchase-proof-preview]");
    const previousUrl = window.__agPurchaseProofObjectUrls[key];
    if (previousUrl) {
      try { URL.revokeObjectURL(previousUrl); } catch (e) {}
      delete window.__agPurchaseProofObjectUrls[key];
    }
    if (!file) {
      delete window.__agPurchaseProofFiles[key];
      if (wrap) wrap.classList.add("hidden");
      if (img) img.removeAttribute("src");
      return;
    }
    window.__agPurchaseProofFiles[key] = file;
    const url = URL.createObjectURL(file);
    window.__agPurchaseProofObjectUrls[key] = url;
    if (img) img.src = url;
    if (wrap) wrap.classList.remove("hidden");
  };

  window.saveAutoGoPurchaseOrderNote = function(input) {
    const form = input?.closest("[data-auto-go-purchase-entry]");
    const key = `${form?.dataset.poolId || activePoolId}:${form?.dataset.entryId || activeEntryId}`;
    window.__agPurchaseOrderNotes = window.__agPurchaseOrderNotes || {};
    window.__agPurchaseOrderNotes[key] = String(input?.value || "");
  };

  window.markAutoGoPurchased = async function(button) {
    if (purchaseSubmitting) return;
    const form = button?.closest("[data-auto-go-purchase-entry]");
    if (!form) {
      showToast("購入対象のエントリーが見つかりません。画面を開き直してください", "error");
      return;
    }
    const purchasePoolId = form.dataset.poolId || "";
    const purchaseEntryId = form.dataset.entryId || "";
    const purchaseKey = `${purchasePoolId}:${purchaseEntryId}`;
    const input = form.querySelector("[data-purchase-proof]");
    const cameraInput = form.querySelector("[data-purchase-proof-camera]");
    const file = input?.files?.[0] || cameraInput?.files?.[0] ||
      window.__agPurchaseProofFiles?.[purchaseKey];
    if (!file) {
      showToast("購入日時と商品名が確認できるスクリーンショットを選択してください", "error");
      return;
    }
    purchaseSubmitting = true;
    if (button) {
      button.disabled = true;
      button.textContent = "確認中...";
    }
    const orderNote = String(
      form.querySelector("[data-purchase-order-note]")?.value ||
      window.__agPurchaseOrderNotes?.[purchaseKey] ||
      ""
    ).trim();
    const submittedEntry = currentUserEntries.find((entry) => entry.id === purchaseEntryId) ||
      (currentEntryData?.id === purchaseEntryId ? currentEntryData : null);
    const confirmMsg =
      "購入報告の確認\n\n" +
      "□ 購入日時が写真に写っていますか？\n" +
      "□ 商品名が確認できますか？\n" +
      "□ 自分の注文完了／購入履歴画面ですか？\n" +
      (orderNote ? `□ 注文番号: ${orderNote}\n` : "□ 注文番号: （未入力・任意）\n") +
      "\n内容に問題なければ「報告する」を押してください。";
    let agreed;
    try {
      agreed = typeof window.appConfirm === "function"
        ? await window.appConfirm(confirmMsg, "報告する", false)
        : window.confirm(confirmMsg);
    } catch (error) {
      purchaseSubmitting = false;
      if (button) {
        button.disabled = false;
        button.textContent = "購入を報告";
      }
      console.error("Auto-GO purchase confirmation failed:", error);
      showToast("購入報告の確認に失敗しました", "error");
      return;
    }
    if (!agreed) {
      purchaseSubmitting = false;
      if (button) {
        button.disabled = false;
        button.textContent = "購入を報告";
      }
      return;
    }
    try {
      const refs = window.__autoGoRefs;
      if (!refs?.uploadAutoGoEvidence || !refs?.registerAutoGoPurchase) {
        throw new Error("Auto-GOの準備中です。数秒後にもう一度お試しください。");
      }
      if (!purchasePoolId || !purchaseEntryId) throw new Error("購入対象のエントリーが選択されていません。画面を開き直してください。");
      if (!submittedEntry || (submittedEntry.id && submittedEntry.id !== purchaseEntryId)) {
        throw new Error("購入対象のエントリーが切り替わりました。画面を開き直してください。");
      }
      const dataUrl = await readAutoGoEvidence(file);
      const uploadResult = await refs.uploadAutoGoEvidence({
        poolId: purchasePoolId,
        entryId: purchaseEntryId,
        kind: "purchase",
        dataUrl
      });
      const uploadData = uploadResult?.data || uploadResult || {};
      const purchaseProofUrl = typeof uploadData.url === "string" && uploadData.url !== "inline"
        ? uploadData.url
        : dataUrl;
      await refs.registerAutoGoPurchase({ poolId: purchasePoolId, entryId: purchaseEntryId, orderNote });
      delete window.__agPurchaseProofFiles?.[purchaseKey];
      delete window.__agPurchaseOrderNotes?.[purchaseKey];
      const proofUrl = window.__agPurchaseProofObjectUrls?.[purchaseKey];
      if (proofUrl) {
        try { URL.revokeObjectURL(proofUrl); } catch (e) {}
        delete window.__agPurchaseProofObjectUrls[purchaseKey];
      }
      await refreshAutoGoAfterEntryAction(purchasePoolId, purchaseEntryId, {
        status: "purchased",
        orderNote,
        purchasedAt: new Date(),
        purchaseProofUrl
      });
      showToast("購入スクリーンショットを登録しました", "success");
    } catch (error) {
      console.error("markAutoGoPurchased error:", error);
      const friendly = formatAutoGoCallableError(error);
      showToast("購入報告エラー: " + friendly, "error");
      alert("購入報告エラー: " + friendly);
    } finally {
      purchaseSubmitting = false;
      if (button?.isConnected) {
        button.disabled = false;
        button.textContent = "購入を報告";
      }
      renderAutoGoUI();
    }
  };

  window.previewAutoGoRevealPhoto = function(input) {
    const form = input?.closest("[data-auto-go-reveal-entry]");
    const poolId = form?.dataset.poolId || activePoolId;
    const entryId = form?.dataset.entryId || activeEntryId;
    const key = `${poolId}:${entryId}`;
    window.__agRevealPhotoFiles = window.__agRevealPhotoFiles || {};
    window.__agRevealPhotoObjectUrls = window.__agRevealPhotoObjectUrls || {};
    const wrap = form?.querySelector("[data-reveal-photo-preview-wrap]");
    const image = form?.querySelector("[data-reveal-photo-preview]");
    const submit = form?.querySelector("button[onclick*='submitAutoGoReveal']");
    const previousUrl = window.__agRevealPhotoObjectUrls[key];
    if (previousUrl) {
      try { URL.revokeObjectURL(previousUrl); } catch (error) {}
      delete window.__agRevealPhotoObjectUrls[key];
    }
    const file = input?.files?.[0] || null;
    if (!file) {
      delete window.__agRevealPhotoFiles[key];
      if (wrap) wrap.classList.add("hidden");
      if (image) image.removeAttribute("src");
      const selectedEntry = currentUserEntries.find((entry) => entry.id === entryId) ||
        (currentEntryData?.id === entryId ? currentEntryData : null);
      if (submit) submit.disabled = !selectedEntry?.revealPhotoUrl;
      return;
    }
    window.__agRevealPhotoFiles[key] = file;
    const objectUrl = URL.createObjectURL(file);
    window.__agRevealPhotoObjectUrls[key] = objectUrl;
    if (image) image.src = objectUrl;
    if (wrap) wrap.classList.remove("hidden");
    if (submit) submit.disabled = false;
  };

  window.openAutoGoRevealGuideCam = function(button) {
    const input = button?.closest("[data-auto-go-reveal-entry]")?.querySelector("[data-reveal-photo]");
    if (!input) {
      showToast("写真の選択欄を読み込めませんでした。画面を開き直してください", "error");
      return;
    }
    if (typeof window.openSingleGuideCam !== "function") {
      showToast("ガイド枠カメラを起動できませんでした", "error");
      return;
    }
    window.openSingleGuideCam("autogo-reveal", {
      inputElement: input,
      fallbackLabel: "📁 アルバムから選ぶ"
    });
  };

  window.submitAutoGoReveal = async function(button) {
    if (revealSubmitting) return;
    const form = button?.closest("[data-auto-go-reveal-entry]");
    const poolId = form?.dataset.poolId || activePoolId;
    const entryId = form?.dataset.entryId || activeEntryId || currentEntryData?.id || "";
    const key = `${poolId}:${entryId}`;
    const pulled = form?.querySelector("[data-reveal-pulled-member]")?.value;
    const photoInput = form?.querySelector("[data-reveal-photo]");
    const file = photoInput?.files?.[0] || window.__agRevealPhotoFiles?.[key];
    if (!pulled) { alert(`確認した${autoGoSlotLabel(currentPoolData)}を選択してください`); return; }
    const selectedEntry = currentUserEntries.find((entry) => entry.id === entryId) ||
      (currentEntryData?.id === entryId ? currentEntryData : null);
    if (!file && !selectedEntry?.revealPhotoUrl) {
      showToast("トレカの実物写真を選択してください", "error");
      return;
    }
    if (!poolId || !entryId || !selectedEntry || selectedEntry.status !== "arrived") {
      showToast("商品内容を登録するエントリーを確認できません。画面を開き直してください", "error");
      return;
    }
    revealSubmitting = true;
    if (button) {
      button.disabled = true;
      button.textContent = "登録中...";
    }
    try {
      const refs = window.__autoGoRefs;
      if (!refs?.registerAutoGoReveal || !refs?.uploadAutoGoEvidence) {
        throw new Error("Auto-GOの準備中です。");
      }
      let uploadedPhotoUrl = "";
      if (file) {
        const dataUrl = await compressPoolImage(file);
        if (!dataUrl) throw new Error("写真の読み込みに失敗しました。別の画像を選択してください");
        const uploadResult = await refs.uploadAutoGoEvidence({ poolId, entryId, kind: "reveal", dataUrl });
        const uploadData = uploadResult?.data || uploadResult;
        if (typeof uploadData?.url === "string" && /^(https?:\/\/|data:image\/)/i.test(uploadData.url)) {
          uploadedPhotoUrl = uploadData.url;
        } else if (uploadData?.url === "inline") {
          uploadedPhotoUrl = dataUrl;
        }
      }
      await refs.registerAutoGoReveal({ poolId, entryId, pulledMember: pulled });
      if (photoInput) photoInput.value = "";
      delete window.__agRevealPhotoFiles?.[key];
      const objectUrl = window.__agRevealPhotoObjectUrls?.[key] || "";
      const nextStatus = pulled === selectedEntry.wantedMember ? "self_pulled" : "waiting_match";
      const patch = {
        pulledMember: pulled,
        openedCard: pulled,
        status: nextStatus,
        revealedAt: new Date()
      };
      if (uploadedPhotoUrl) patch.revealPhotoUrl = uploadedPhotoUrl;
      delete window.__agRevealPhotoFiles?.[key];
      delete window.__agRevealPhotoObjectUrls?.[key];
      pendingAutoGoRevealUpdates.delete(key);
      if (objectUrl) {
        try { URL.revokeObjectURL(objectUrl); } catch (error) {}
      }
      await refreshAutoGoAfterEntryAction(poolId, entryId, patch);
      showToast(
        "商品内容とトレカ写真を登録しました",
        "success"
      );
    } catch (error) {
      console.error("submitAutoGoReveal error:", error);
      alert("商品内容の登録に失敗しました: " + formatAutoGoCallableError(error));
    } finally {
      revealSubmitting = false;
      if (button?.isConnected) {
        button.disabled = false;
        button.textContent = "商品内容を登録する";
      }
      renderAutoGoUI();
    }
};

window.saveAutoGoOpenedCard = window.submitAutoGoReveal;

window.markAutoGoAlbumArrived = async function(entryId = activeEntryId) {
  if (arrivalSubmitting) return;
  const poolId = activePoolId;
  const button = document.getElementById("ag-arrival-submit");
  if (!poolId || !entryId) {
    showToast("到着を報告するエントリーが選択されていません", "error");
    return;
  }
  arrivalSubmitting = true;
  if (button) {
    button.disabled = true;
    button.textContent = "報告中...";
  }
  try {
    await window.__autoGoRefs.registerAutoGoArrival({ poolId, entryId });
    const now = new Date();
    await refreshAutoGoAfterEntryAction(poolId, entryId, {
      status: "arrived",
      isDelayed: false,
      albumReceivedAt: now,
      arrivedAt: now
    });
    showToast("商品到着を登録しました", "success");
  } catch (error) {
    console.error("markAutoGoAlbumArrived error:", error);
    const code = error?.code || "unknown";
    const message = error?.message || String(error);
    alert(`到着報告に失敗しました [${code}]: ${message}`);
  } finally {
    arrivalSubmitting = false;
    const currentButton = document.getElementById("ag-arrival-submit");
    if (currentButton) {
      currentButton.disabled = false;
      currentButton.textContent = "到着を報告する";
    }
  }
};

window.reportAutoGoDelay = async function(button) {
  if (delaySubmitting) return;
  const poolId = activePoolId;
  const entryId = activeEntryId;
  const reason = prompt("商品到着または内容確認が遅れている理由を入力してください:", "");
  if (reason === null) return;
  if (!reason.trim()) { alert("遅延理由を入力してください。"); return; }
  if (!poolId || !entryId) { alert("遅延を報告するエントリーが選択されていません。"); return; }
  delaySubmitting = true;
  const submitButton = button || document.getElementById("ag-delay-submit");
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "送信中...";
  }
  try {
    await window.__autoGoRefs.registerAutoGoDelay({ poolId, entryId, reason: reason.trim() });
    const now = new Date();
    await refreshAutoGoAfterEntryAction(poolId, entryId, {
      isDelayed: true,
      delayReason: reason.trim(),
      delayReportedAt: now,
      delayedAt: now
    });
    showToast("遅延理由を登録しました。運営からの案内をお待ちください。", "success");
  } catch (error) {
    console.error("reportAutoGoDelay error:", error);
    alert("遅延理由の登録に失敗しました: " + (error?.message || error));
  } finally {
    delaySubmitting = false;
    const currentButton = document.getElementById("ag-delay-submit");
    if (currentButton) {
      currentButton.disabled = false;
      currentButton.innerHTML = submitButton?.innerHTML || "配送遅延・未着を報告";
    }
  }
};

window.previewAutoGoShippingPhoto = function(input) {
  const file = input?.files?.[0];
  if (!file) return;
  const otherId = input.id === "ag-shipping-proof" ? "ag-shipping-proof-camera" : "ag-shipping-proof";
  const otherInput = document.getElementById(otherId);
  if (otherInput) otherInput.value = "";
  if (shippingPhotoPreviewUrl) {
    try { URL.revokeObjectURL(shippingPhotoPreviewUrl); } catch (error) {}
  }
  shippingPhotoPreviewUrl = URL.createObjectURL(file);
  const preview = document.getElementById("ag-shipping-photo-preview");
  if (preview) {
    preview.classList.remove("hidden");
    preview.innerHTML = `<button type="button" onclick="openAutoGoImagePreview(this.dataset.image)" data-image="${escapeAutoGoHtml(shippingPhotoPreviewUrl)}" class="inline-flex items-center gap-2 text-left"><img src="${escapeAutoGoHtml(shippingPhotoPreviewUrl)}" alt="発送完了写真プレビュー" class="h-20 w-20 rounded-lg border border-gray-200 object-cover"><span class="text-[10px] text-gray-600">選択した発送完了写真</span></button>`;
  }
};

window.markAutoGoShipped = async function(entryId = activeEntryId) {
  if (shipmentSubmitting) return;
  const trackingInput = document.getElementById("ag-shipping-tracking");
  const trackingNumber = String(trackingInput?.value || "").replace(/\D/g, "");
  if (trackingInput) trackingInput.value = trackingNumber;
  if (trackingNumber.length < 10) {
    alert("追跡番号は半角数字10桁以上で入力してください。");
    return;
  }
  const shippingMethod = String(document.getElementById("ag-shipping-method")?.value || "").trim();
  const shippingMemo = String(document.getElementById("ag-shipping-memo")?.value || "").trim();
  if (!shippingMethod || shippingMethod.length > 80 || shippingMemo.length > 300) {
    alert("配送方法を入力してください（80文字以内）。発送メモは300文字以内です。");
    return;
  }
  const file = document.getElementById("ag-shipping-proof")?.files?.[0]
    || document.getElementById("ag-shipping-proof-camera")?.files?.[0];
  const existingProofUrl = currentEntryData?.shippingPhotoUrl ||
    currentEntryData?.shipmentPhotoUrl || currentEntryData?.shippingProofUrl || "";
  if (!file && !existingProofUrl) { alert("発送完了写真を選択してください。"); return; }
  if (!activePoolId || !currentEntryData || !entryId || currentEntryData.id !== entryId) {
    alert("発送対象の予約情報が見つかりません。画面を開き直してください。");
    return;
  }
  shipmentSubmitting = true;
  const submitButton = document.getElementById("ag-shipping-submit");
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "発送報告中...";
  }
  const previousEntry = { ...currentEntryData };
  const shipmentPoolId = activePoolId;
  const existingProofHash = previousEntry.shippingProofHash || "";
  const objectUrl = file ? (shippingPhotoPreviewUrl || URL.createObjectURL(file)) : "";
  const patch = {
    shippedDone: true,
    shippedAt: new Date(),
    trackingNumber,
    shippingMethod,
    shippingMemo,
    shippingPhotoUrl: objectUrl || existingProofUrl,
    shippingProofUrl: objectUrl || existingProofUrl
  };
  const syncEntryState = (entry) => {
    if (activePoolId !== shipmentPoolId) return;
    let updated = false;
    currentUserEntries = currentUserEntries.map((current) => {
      if (current.id !== entryId) return current;
      updated = true;
      return entry;
    });
    if (!updated) currentUserEntries.push(entry);
    currentPrimaryEntry = currentPrimaryEntry?.id === entryId ? entry : currentPrimaryEntry;
    if (activeEntryId === entryId) {
      currentEntryData = entry;
      window.__agCurrentEntryData = currentEntryData;
    }
  };
  pendingShipmentPreview = { poolId: shipmentPoolId, entryId, objectUrl, patch };
  syncEntryState({ ...previousEntry, ...patch });
  renderAutoGoUI();
  let uploadedProofUrl = existingProofUrl;
  let uploadedProofHash = existingProofHash;
  try {
    const refs = window.__autoGoRefs;
    if (file) {
      const dataUrl = await readAutoGoEvidence(file);
      const uploadResult = await refs.uploadAutoGoEvidence({ poolId: shipmentPoolId, entryId, kind: "shipping", dataUrl });
      if (uploadResult?.url && uploadResult.url !== "inline") {
        uploadedProofUrl = uploadResult.url;
        uploadedProofHash = String(uploadResult.hash || "");
      }
      if (!uploadedProofUrl || uploadedProofUrl === "inline") throw new Error("発送写真を保存できませんでした。もう一度お試しください。");
      if (!/^[a-f0-9]{64}$/i.test(uploadedProofHash)) {
        throw new Error("発送写真のアップロードを確認できませんでした。もう一度お試しください。");
      }
      patch.shippingPhotoUrl = uploadedProofUrl;
      patch.shippingProofUrl = uploadedProofUrl;
      patch.shippingProofHash = uploadedProofHash;
      syncEntryState({
        ...(currentUserEntries.find((entry) => entry.id === entryId) || previousEntry),
        shippingPhotoUrl: uploadedProofUrl,
        shippingProofUrl: uploadedProofUrl,
        shippingProofHash: uploadedProofHash
      });
      renderAutoGoUI();
    }
    await refs.registerAutoGoShipment({
      poolId: shipmentPoolId,
      entryId,
      trackingNumber,
      shippingMethod,
      shippingMemo,
      shippingPhotoUrl: uploadedProofUrl,
      shippingPhotoHash: uploadedProofHash
    });
    const shipmentPatch = {
      ...patch,
      shippedDone: true,
      shippedAt: new Date(),
      shippingPhotoUrl: uploadedProofUrl,
      shippingProofUrl: uploadedProofUrl,
      shippingProofHash: uploadedProofHash
    };
    if (activePoolId === shipmentPoolId) {
      syncEntryState({
        ...(currentUserEntries.find((entry) => entry.id === entryId) || previousEntry),
        ...shipmentPatch
      });
    }
    clearPendingShipmentPreview();
    if (shippingPhotoPreviewUrl) {
      try { URL.revokeObjectURL(shippingPhotoPreviewUrl); } catch (error) {}
      shippingPhotoPreviewUrl = "";
    }
    await refreshAutoGoAfterEntryAction(shipmentPoolId, entryId, shipmentPatch);
    showToast("発送報告と写真を登録しました", "success");
  } catch (error) {
    console.error("markAutoGoShipped error:", error);
    const restoredEntry = {
      ...previousEntry,
      ...(uploadedProofUrl ? {
        shippingPhotoUrl: uploadedProofUrl,
        shippingProofUrl: uploadedProofUrl,
        shippingProofHash: uploadedProofHash
      } : {})
    };
    syncEntryState(restoredEntry);
    clearPendingShipmentPreview();
    if (shippingPhotoPreviewUrl) {
      try { URL.revokeObjectURL(shippingPhotoPreviewUrl); } catch (error) {}
      shippingPhotoPreviewUrl = "";
    }
    renderAutoGoUI();
    alert("発送報告に失敗しました: " + (error?.message || error));
  } finally {
    shipmentSubmitting = false;
    const currentButton = document.getElementById("ag-shipping-submit");
    if (currentButton) {
      currentButton.disabled = false;
      currentButton.textContent = "写真を登録して発送完了";
    }
  }
};

window.copyAutoGoTracking = async function(trackingNumber) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(String(trackingNumber || ""));
    showToast("追跡番号をコピーしました", "success");
  } catch (error) {
    console.error("copyAutoGoTracking error:", error);
    alert("追跡番号をコピーできませんでした。");
  }
};

window.openAutoGoImagePreview = function(imageUrl) {
  const modal = document.getElementById("ag-image-preview-modal");
  const image = document.getElementById("ag-image-preview");
  if (!modal || !image || !imageUrl) return;
  image.src = imageUrl;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
};
window.closeAutoGoImagePreview = function() {
  const modal = document.getElementById("ag-image-preview-modal");
  const image = document.getElementById("ag-image-preview");
  if (!modal || !image) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  image.removeAttribute("src");
};

window.copyAutoGoDestination = async function() {
  if (!currentEntryData?.shipToAddress) return;
  const destination = [
    `〒${currentEntryData.shipToZip || ""}`,
    currentEntryData.shipToAddress,
    currentEntryData.shipToName || ""
  ].join("\n");
  try {
    if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(destination);
    showToast("宛先をコピーしました", "success");
  } catch (error) {
    console.error("copyAutoGoDestination error:", error);
    alert("宛先をコピーできませんでした。");
  }
};

window.markAutoGoReceived = async function(button) {
  if (receiptSubmitting) return;
  const poolId = activePoolId;
  const entryId = activeEntryId;
  if (!poolId || !entryId) {
    showToast("受取を報告するエントリーが選択されていません", "error");
    return;
  }
  if (!(await appConfirm("割り当てられた商品を受け取ったことを報告しますか？"))) return;
  receiptSubmitting = true;
  const submitButton = button || document.getElementById("ag-receipt-submit");
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "報告中...";
  }
  try {
    await window.__autoGoRefs.registerAutoGoReceipt({ poolId, entryId });
    await refreshAutoGoAfterEntryAction(poolId, entryId, {
      receivedDone: true,
      receivedAt: new Date()
    });
    showToast("受取完了を登録しました", "success");
  } catch (error) {
    console.error("markAutoGoReceived error:", error);
    alert("受取報告に失敗しました: " + (error?.message || error));
  } finally {
    receiptSubmitting = false;
    const currentButton = document.getElementById("ag-receipt-submit");
    if (currentButton) {
      currentButton.disabled = false;
      currentButton.textContent = "受取を報告";
    }
  }
};

window.copyAutoGoInviteUrl = function() {
    if (!activePoolId) return;
    const url = `${location.origin}/?pool=${activePoolId}`;
    navigator.clipboard?.writeText(url);
    const toastEl = document.getElementById("toast");
    if (toastEl) {
      toastEl.innerHTML = `招待URLをコピーしました：<a href="${url}" class="underline font-black ml-1 break-all" target="_blank" rel="noopener">${url}</a>`;
      toastEl.classList.remove("hidden", "opacity-0");
      setTimeout(() => toastEl.classList.add("hidden"), 6000);
    } else {
      showToast("招待URLをコピーしました: " + url, "success");
    }
  };

  
  window.linkifyAutoGoUrl = function(containerId, url) {
    const box = document.getElementById(containerId);
    if (!box || !url) return;
    box.innerHTML = `<a href="${url}" target="_blank" rel="noopener" class="text-purple-700 underline font-bold break-all">${url}</a>`;
  };

  window.shareAutoGoToX = function() {
    if (!activePoolId || !currentPoolData) return;
    const total = currentPoolData.totalCount || 0;
    const minP = currentPoolData.minParticipants || 20;
    const rem = Math.max(0, minP - total);
    const text = encodeURIComponent(
      `【抱き合わせゼロ・定価共同購入】
${currentPoolData.title}
現在${total}人参加（${rem > 0 ? `あと${rem}人で発動！` : "開催確定・参加者募集中！"}）
#KPOP #共同購入 #推し活
`
    );
    const url = encodeURIComponent(`${location.origin}/?pool=${activePoolId}`);
    window.open(`https://twitter.com/intent/tweet?text=${text}&url=${url}`, "_blank");
  };

  // ディープリンク（?pool= / ?tab=autogo）は auto-go-home-hero.js 側で処理
  drawFirstChoiceChart(0, 5, 20, 20);
})();


/* === Broadcast URL to All Participants on Recruitment End === */
(function() {
  async function broadcastUrlToPoolParticipants(poolId, poolData) {
    if (!poolId) return;
    const refs = window.__autoGoRefs || {};
    const db = refs.db || window.db;
    if (!db) return;

    const targetUrl = String(
      (poolData && (poolData.purchaseUrl || poolData.inviteUrl || poolData.url)) || ""
    ).trim();
    const poolTitle = String((poolData && (poolData.title || poolData.name)) || "Auto-GO").trim();

    try {
      // Avoid duplicate broadcast if already marked sent
      if (poolData && (poolData.urlBroadcastSent === true || poolData.urlBroadcastSentAt)) {
        return;
      }

      const updateDocFn = refs.updateDoc || window.updateDoc;
      const setDocFn = refs.setDoc || window.setDoc;
      const docFn = refs.doc || window.doc;
      const collectionFn = refs.collection || window.collection;
      const getDocsFn = refs.getDocs || window.getDocs;
      const queryFn = refs.query || window.query;
      const whereFn = refs.where || window.where;
      const addDocFn = refs.addDoc || window.addDoc;
      const ts = refs.serverTimestamp ? refs.serverTimestamp() : new Date();

      if (!docFn || !collectionFn || !getDocsFn) return;

      // Query entries belonging to this pool
      let snap = null;
      const entriesCol = collectionFn(db, "autoGoEntries");
      if (queryFn && whereFn) {
        try {
          snap = await getDocsFn(queryFn(entriesCol, whereFn("poolId", "==", poolId)));
        } catch (_) {}
      }
      if (!snap) {
        try {
          snap = await getDocsFn(entriesCol);
        } catch (_) {}
      }

      const recipientIds = new Set();
      if (snap && snap.docs) {
        for (const d of snap.docs) {
          const data = d.data() || {};
          if (data.poolId !== poolId) continue;
          const uid = data.userId || data.uid || data.ownerId;
          if (uid) recipientIds.add(String(uid));

          const entryPatch = {
            broadcastUrl: targetUrl,
            urlDeliveredAt: ts,
            urlBroadcastStatus: "sent"
          };
          if (updateDocFn) {
            await updateDocFn(d.ref, entryPatch).catch(() => {});
          } else if (setDocFn) {
            await setDocFn(d.ref, entryPatch, { merge: true }).catch(() => {});
          }
        }
      }

      // Send in-app notification records to every participant if notifications collection is available
      if (targetUrl && addDocFn && recipientIds.size > 0) {
        const notifCol = collectionFn(db, "notifications");
        for (const uid of recipientIds) {
          await addDocFn(notifCol, {
            toUserId: uid,
            userId: uid,
            type: "auto_go_url_broadcast",
            title: "【募集終了】" + poolTitle + " のURLが届きました",
            message: "募集期間が終了しました。URL: " + targetUrl,
            url: targetUrl,
            poolId: poolId,
            read: false,
            createdAt: ts
          }).catch(() => {});
        }
      }

      // Mark pool as broadcast-sent so URL is only pushed once at end moment
      const poolRef = docFn(db, "autoGoPools", poolId);
      const poolPatch = {
        urlBroadcastSent: true,
        urlBroadcastSentAt: ts,
        broadcastUrl: targetUrl,
        broadcastRecipientCount: recipientIds.size
      };
      if (updateDocFn) {
        await updateDocFn(poolRef, poolPatch).catch(() => {});
      } else if (setDocFn) {
        await setDocFn(poolRef, poolPatch, { merge: true }).catch(() => {});
      }

      if (typeof window.showToast === "function") {
        window.showToast(
          recipientIds.size > 0
            ? "募集終了と同時に " + recipientIds.size + " 名へURLを一斉送信しました"
            : "募集を終了しました（送信対象参加者: 0名）",
          "info"
        );
      }
    } catch (err) {
      console.warn("URL broadcast on recruitment end error:", err);
    }
  }

  function checkExpiredPoolsForBroadcast() {
    const pools = Array.isArray(window.__autoGoPoolsCache) ? window.__autoGoPoolsCache : [];
    const now = Date.now();
    pools.forEach((p) => {
      if (!p || !p.id) return;
      if (p.urlBroadcastSent || p.urlBroadcastSentAt) return;
      const rawEnd = p.recruitmentEndAt || p.endAt || p.deadline || p.closesAt;
      if (!rawEnd) return;
      const endMs = typeof rawEnd.toMillis === "function"
        ? rawEnd.toMillis()
        : (rawEnd instanceof Date ? rawEnd.getTime() : new Date(rawEnd).getTime());
      if (endMs && now >= endMs) {
        broadcastUrlToPoolParticipants(p.id, p);
      }
    });
  }

  if (typeof window.closeAdminAutoGoRecruit === "function" && !window.closeAdminAutoGoRecruit.__urlBroadcastPatched) {
    const origCloseRecruit = window.closeAdminAutoGoRecruit;
    const wrappedCloseRecruit = async function(poolId) {
      const res = await origCloseRecruit.apply(this, arguments);
      const pools = Array.isArray(window.__autoGoPoolsCache) ? window.__autoGoPoolsCache : [];
      const poolData = pools.find((x) => x && x.id === poolId) || { id: poolId };
      await broadcastUrlToPoolParticipants(poolId, poolData);
      return res;
    };
    wrappedCloseRecruit.__urlBroadcastPatched = true;
    window.closeAdminAutoGoRecruit = wrappedCloseRecruit;
  }

  setInterval(checkExpiredPoolsForBroadcast, 10000);
})();


/* === Congratulatory Toast on Self-Pull Complete === */
(function() {
  if (typeof window.submitAutoGoReveal === "function" && !window.submitAutoGoReveal.__selfPullCongratsPatched) {
    const origReveal = window.submitAutoGoReveal;
    const wrappedReveal = async function() {
      const res = await origReveal.apply(this, arguments);
      setTimeout(() => {
        const text = document.body ? document.body.innerText : "";
        if (text.includes("おめでとうございます🎉　取引は完了です！！") && typeof window.showToast === "function") {
          window.showToast("おめでとうございます🎉　取引は完了です！！", "success");
        }
      }, 250);
      return res;
    };
    wrappedReveal.__selfPullCongratsPatched = true;
    window.submitAutoGoReveal = wrappedReveal;
  }
})();



/* === Admin Auto-GO Participant Detail Modal === */
(function() {
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtDate(val) {
    if (!val) return "";
    try {
      let d = null;
      if (typeof val.toDate === "function") d = val.toDate();
      else if (typeof val.seconds === "number") d = new Date(val.seconds * 1000);
      else if (val instanceof Date) d = val;
      else if (typeof val === "number" || typeof val === "string") d = new Date(val);
      if (!d || isNaN(d.getTime())) return String(val);
      return d.toLocaleString("ja-JP", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit"
      });
    } catch (_) {
      return String(val);
    }
  }

  function isImageLike(v) {
    if (typeof v !== "string") return false;
    const s = v.trim();
    if (!s) return false;
    if (s.startsWith("data:image/")) return true;
    if (/^https?:\/\//i.test(s) && (/\.(png|jpe?g|gif|webp|heic|avif)(\?|$)/i.test(s) || s.includes("firebasestorage") || s.includes("cloudinary") || s.includes("imgur") || s.includes("googleusercontent"))) {
      return true;
    }
    return false;
  }

  function getRevealPhotoUrl(entry) {
    if (!entry || typeof entry !== "object") return "";
    const candidates = [
      entry.revealPhotoUrl,
      entry.cardPhotoUrl,
      entry.revealImageUrl,
      entry.openedPhotoUrl,
      entry.openedImageUrl,
      entry.revealPhoto,
      entry.cardPhoto,
      entry.openedPhoto,
      entry.revealImage,
      entry.cardImage
    ];
    return candidates.find((url) => isImageLike(url)) || "";
  }

  function collectAllPhotos(entry, userObj, profile) {
    const found = [];
    const seen = new Set();
    function add(label, url) {
      if (!url || typeof url !== "string") return;
      const clean = url.trim();
      if (!clean || seen.has(clean)) return;
      if (!clean.startsWith("data:image/") && !/^https?:\/\//i.test(clean)) return;
      seen.add(clean);
      found.push({ label, url: clean });
    }

    add("開封登録写真", getRevealPhotoUrl(entry));

    // 既存ヘルパー経由の画像
    if (typeof agImageList === "function") {
      try {
        const listObj = agImageList(entry);
        if (listObj && Array.isArray(listObj.purchase)) {
          listObj.purchase.forEach((u, i) => add("購入証跡 #" + (i + 1), u));
        }
        if (listObj && Array.isArray(listObj.shipping)) {
          listObj.shipping.forEach((u, i) => add("発送・梱包 #" + (i + 1), u));
        }
        if (listObj && Array.isArray(listObj.reveal)) {
          listObj.reveal.forEach((u, i) => add("開封登録写真 #" + (i + 1), u));
        }
      } catch (_) {}
    }

    // プロフィール・ユーザー画像
    [
      ["プロフィール画像", profile.avatarUrl],
      ["プロフィール画像", profile.photoURL],
      ["プロフィール画像", profile.iconUrl],
      ["プロフィール画像", userObj.photoURL],
      ["プロフィール画像", userObj.avatarUrl],
      ["身分証・確認画像", profile.idImageUrl],
      ["身分証・確認画像", userObj.idImageUrl]
    ].forEach(([label, u]) => add(label, u));

    // entry / userObj / profile 内の全プロパティを走査して画像URL / base64 を漏らさず回収
    const labelMap = {
      purchaseProofUrl: "購入証跡",
      purchasePhoto: "購入写真",
      purchaseImage: "購入画像",
      purchaseImages: "購入画像",
      revealPhotoUrl: "商品内容確認写真",
      cardPhotoUrl: "商品内容確認写真",
      revealImageUrl: "商品内容確認写真",
      openedPhotoUrl: "商品内容確認写真",
      openedImageUrl: "商品内容確認画像",
      revealPhoto: "商品内容確認写真",
      revealImage: "商品内容確認画像",
      openedPhoto: "商品内容確認写真",
      openedImage: "商品内容確認画像",
      cardPhoto: "商品写真",
      cardImage: "商品画像",
      packingPhoto: "梱包写真",
      packingImage: "梱包画像",
      shippingProofUrl: "発送証跡",
      shippingPhotoUrl: "発送完了写真",
      shipmentPhotoUrl: "発送完了写真",
      incomingShippingPhotoUrl: "交換相手の発送完了写真",
      incomingShipmentPhotoUrl: "交換相手の発送完了写真",
      shippingPhoto: "発送写真",
      shippingImage: "発送画像",
      receiptPhoto: "レシート・控え写真",
      receiptImage: "レシート・控え画像",
      photoUrl: "登録写真",
      imageUrl: "登録画像",
      photos: "登録写真",
      images: "登録画像"
    };

    function scanObj(obj, prefix) {
      if (!obj || typeof obj !== "object") return;
      Object.keys(obj).forEach((k) => {
        const v = obj[k];
        const baseLabel = labelMap[k] || (prefix ? prefix + "." + k : k);
        if (typeof v === "string" && isImageLike(v)) {
          add(baseLabel, v);
        } else if (Array.isArray(v)) {
          v.forEach((item, idx) => {
            if (typeof item === "string" && isImageLike(item)) {
              add(baseLabel + " #" + (idx + 1), item);
            } else if (item && typeof item === "object") {
              scanObj(item, baseLabel + "[" + idx + "]");
            }
          });
        }
      });
    }

    scanObj(entry, "");
    scanObj(profile, "profile");
    scanObj(userObj, "user");
    return found;
  }

  function closePersonModal() {
    const el = document.getElementById("ag-admin-person-modal");
    if (el) el.remove();
  }

  window.closeAutoGoPersonModal = closePersonModal;

  window.openAutoGoPerson = function(poolId, uid, entryId) {
    closePersonModal();

    const cacheMap = window.__agAdminCache || {};
    const bundle = cacheMap[poolId] || {};
    const entries = Array.isArray(bundle.entries) ? bundle.entries : [];
    const users = bundle.users || {};
    const pool = bundle.pool || {};

    const entry = entries.find((e) => e && entryId && String(e.id || "") === String(entryId)) ||
      entries.find((e) => e && String(e.uid || e.userId || "") === String(uid || "")) || {};
    const userObj = users[uid] || {};
    const profile = userObj.profile || {};
    const shipping = userObj._privateShipping || profile.shipping || {};

    const name = profile.nickname || entry.username || entry.displayName || uid || "参加者";
    const xId = String(profile.xId || profile.twitter || entry.xId || "").replace(/^@+/, "");
    const statusText = typeof agStatusFull === "function"
      ? agStatusFull(entry)
      : (entry.status || "未登録");

    const allPhotos = collectAllPhotos(entry, userObj, profile);
    const avatar = profile.avatarUrl || profile.photoURL || userObj.photoURL || "";

    const addrParts = [
      shipping.zip ? "〒" + shipping.zip : "",
      shipping.address1 || "",
      shipping.address2 || "",
      shipping.name ? "宛名: " + shipping.name : "",
      shipping.phone ? "TEL: " + shipping.phone : ""
    ].filter(Boolean);
    const dummyFallbackAddr = String(uid || "").startsWith("dummy_")
      ? "〒150-0001 / 東京都渋谷区神宮前1-19-11 パークサイド渋谷 302 / 宛名: ダミー受取人 / TEL: 090-1111-2222"
      : "";
    const addrText = addrParts.length
      ? addrParts.join(" / ")
      : (entry.shipToAddress ? `${entry.shipToZip ? "〒" + entry.shipToZip + " / " : ""}${entry.shipToAddress}${entry.shipToName ? " / 宛名: " + entry.shipToName : ""}` : (dummyFallbackAddr || "未登録"));

    const rows = [
      ["進行ステータス", statusText],
      ["内部statusコード", entry.status || "-"],
      ["希望枠", entry.wantedMember || entry.targetMember || "-"],
      ["登録内容 / 確認結果", entry.pulledMember || entry.openedCard || "-"],
      ["マッチ状態", entry.noMatchResult ? "マッチング対象外" : (entry.matchedWithName || entry.matchedUid || "-")],
      ["送付先 / 相手", entry.sendToName || entry.sendToUid || "-"],
      ["受取元 / 相手", entry.receiveFromName || entry.receiveFromUid || "-"],
      ["購入確認", entry.purchaseConfirmed || entry.purchasedAt ? "確認済み" : "未確認"],
      ["追跡番号", entry.trackingNumber || "-"],
      ["配送方法", entry.shippingMethod || "-"],
      ["参加口数 / 数量", entry.quantity || entry.count || 1],
      ["ポイント / 決済", entry.paidPoints != null ? entry.paidPoints + " pt" : (entry.paymentMethod || "-")],
      ["エントリー日時", fmtDate(entry.createdAt || entry.joinedAt) || "-"],
      ["購入期限 / 完了", fmtDate(entry.purchaseDeadlineAt || entry.purchasedAt) || "-"],
      ["商品内容登録日時", fmtDate(entry.revealedAt || entry.openedAt) || "-"],
      ["マッチング日時", fmtDate(entry.matchedAt) || "-"],
      ["発送期限 / 完了", fmtDate(entry.shippedAt || entry.shipDeadlineAt) || "-"],
      ["受取完了日時", fmtDate(entry.receivedAt) || "-"],
      ["遅延報告", entry.delayReason || (entry.status === "delayed" ? "遅延報告あり" : "-")],
      ["備考・メモ", entry.note || entry.memo || entry.comment || profile.bio || "-"]
    ];

    // 未表示の追加フィールドも全抽出
    const shownKeys = new Set([
      "uid", "userId", "poolId", "username", "displayName", "status", "wantedMember", "targetMember",
      "pulledMember", "openedCard", "noMatchResult", "matchedWithName", "matchedUid",
      "sendToName", "sendToUid", "receiveFromName", "receiveFromUid", "purchaseConfirmed",
      "purchasedAt", "trackingNumber", "shippingMethod", "quantity", "count", "paidPoints",
      "paymentMethod", "createdAt", "joinedAt", "purchaseDeadlineAt", "revealedAt", "openedAt",
      "matchedAt", "shippedAt", "shipDeadlineAt", "receivedAt", "delayReason", "note", "memo",
      "comment", "shipToAddress", "xId"
    ]);
    const extraEntries = Object.keys(entry)
      .filter((k) => !shownKeys.has(k) && !isImageLike(entry[k]) && !Array.isArray(entry[k]))
      .map((k) => {
        const v = entry[k];
        if (v == null || v === "") return null;
        if (typeof v === "object") {
          const ts = fmtDate(v);
          return [k, ts && ts !== "[object Object]" ? ts : JSON.stringify(v)];
        }
        return [k, String(v)];
      })
      .filter(Boolean);

    const modal = document.createElement("div");
    modal.id = "ag-admin-person-modal";
    modal.className = "fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/60 p-2.5 backdrop-blur-[2px]";
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closePersonModal();
    });

    modal.innerHTML = `
      <div class="w-full max-w-lg rounded-3xl bg-white p-4 shadow-2xl border border-purple-100 max-h-[90vh] overflow-y-auto space-y-3.5">
        <div class="flex items-start justify-between gap-2.5 border-b border-gray-100 pb-3">
          <div class="flex items-center gap-2.5 min-w-0">
            ${avatar
              ? `<img src="${esc(avatar)}" alt="アイコン" class="h-12 w-12 rounded-2xl object-cover border border-purple-100 shrink-0">`
              : `<div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-purple-100 text-base font-black text-purple-800">${esc(String(name).slice(0, 1))}</div>`}
            <div class="min-w-0">
              <div class="text-[10px] font-bold text-purple-600 truncate">${esc(pool.title || "Auto-GO プール")}</div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-base font-black text-gray-900 truncate">${esc(name)}</h3>
                ${xId ? `<a href="https://x.com/${encodeURIComponent(xId)}" target="_blank" rel="noopener" class="text-[11px] font-bold text-blue-600 underline">@${esc(xId)}</a>` : ""}
              </div>
              <div class="text-[10px] text-gray-400 break-all">UID: ${esc(uid || "-")}</div>
              ${userObj.email ? `<div class="text-[10px] text-gray-500 break-all">Email: ${esc(userObj.email)}</div>` : ""}
            </div>
          </div>
          <button type="button" onclick="window.closeAutoGoPersonModal()" class="shrink-0 rounded-full bg-gray-100 px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-200">
            閉じる
          </button>
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-xs font-black text-gray-800">📸 登録写真・証跡画像（${allPhotos.length}枚）</span>
            <span class="text-[10px] text-gray-400">タップで拡大表示</span>
          </div>
          ${allPhotos.length ? `
            <div class="grid grid-cols-2 gap-2.5">
              ${allPhotos.map((p) => `
                <button type="button" onclick="window.openAutoGoImagePreview(this.dataset.image)" data-image="${esc(p.url)}" class="group block w-full overflow-hidden rounded-2xl border border-purple-100 bg-gray-50 text-left shadow-xs">
                  <img src="${esc(p.url)}" alt="${esc(p.label)}" loading="lazy" decoding="async" class="h-32 w-full object-cover transition group-hover:scale-[1.02]">
                  <div class="px-2 py-1 text-[10px] font-bold text-gray-700 truncate bg-white border-t border-gray-100">${esc(p.label)}</div>
                </button>
              `).join("")}
            </div>
          ` : `
            <div class="rounded-2xl border border-dashed border-gray-200 bg-gray-50/70 p-3 text-center text-[11px] text-gray-400">
              登録されている画像はありません
            </div>
          `}
        </div>

        <div class="rounded-2xl border border-amber-200/70 bg-amber-50/60 p-3 text-xs space-y-1">
          <div class="text-[11px] font-black text-amber-900">📦 配送先・個人情報</div>
          <div class="text-gray-800 break-words leading-relaxed font-medium">${esc(addrText)}</div>
          ${shipping.prefecture || shipping.city ? `<div class="text-[10px] text-gray-500">都道府県/市区町村: ${esc((shipping.prefecture || "") + " " + (shipping.city || ""))}</div>` : ""}
        </div>

        <div class="rounded-2xl bg-purple-50/60 border border-purple-100 p-3 space-y-1.5 text-xs">
          <div class="text-[11px] font-black text-purple-950 mb-1">📋 取引・ステータス詳細</div>
          ${rows.map(([k, v]) => `
            <div class="flex justify-between gap-3 border-b border-purple-100/60 pb-1 last:border-b-0 last:pb-0">
              <span class="text-gray-500 font-bold shrink-0">${esc(k)}</span>
              <span class="font-bold text-gray-900 text-right break-all">${esc(v)}</span>
            </div>
          `).join("")}
        </div>

        ${extraEntries.length ? `
          <div class="rounded-2xl bg-gray-50 border border-gray-200/80 p-3 space-y-1 text-[11px]">
            <div class="font-black text-gray-700 mb-1">🔍 その他の全データ項目</div>
            ${extraEntries.map(([k, v]) => `
              <div class="flex justify-between gap-2 border-b border-gray-100 pb-1 last:border-b-0">
                <span class="text-gray-500 font-mono shrink-0">${esc(k)}</span>
                <span class="text-gray-800 font-medium text-right break-all">${esc(v)}</span>
              </div>
            `).join("")}
          </div>
        ` : ""}

        ${typeof window.adminRemoveAutoGoEntry === "function" ? `
          <div class="pt-1 border-t border-gray-100 flex justify-end">
            <button type="button" onclick="window.closeAutoGoPersonModal(); window.adminRemoveAutoGoEntry('${esc(poolId)}', '${esc(uid)}', '${esc(entry.id || uid)}');" class="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-100">
              この参加者をプールから除外
            </button>
          </div>
        ` : ""}
      </div>
    `;

    document.body.appendChild(modal);
  };
})();


/* === Multi-Slot Rule (Wonhee 1-slot max, others unlimited) === */
(function() {
  function isWonhee(name) {
    return /ウォンヒ|wonhee/i.test(String(name || ""));
  }
  const origCancel = window.cancelAutoGoEntry;
  window.cancelAutoGoEntry = async function(entryId) {
    if (!entryId) {
      if (typeof origCancel === "function") return origCancel();
      return;
    }
    if (!activePoolId || !(await appConfirm("この枠の仮予約をキャンセルしますか？"))) return;
    try {
      await window.__autoGoRefs.cancelAutoGoEntry({ poolId: activePoolId, entryId });
      if (typeof window.__swrAfterAutoGoCancel === "function") window.__swrAfterAutoGoCancel(entryId);
      showToast("予約枠をキャンセルしました。", "success");
    } catch (error) {
      console.error("cancelAutoGoEntry error:", error);
      showToast("キャンセルに失敗しました: " + (error?.message || error), "error");
    }
  };

  setInterval(() => {
    const page = document.getElementById("auto-go-page") || document.getElementById("autogo-page") || document.querySelector("[data-page='autogo']");
    if (page && page.classList.contains("hidden")) return;
    const entrySec = document.getElementById("ag-entry-section") || document.querySelector("[data-ag-entry-section]");
    if (entrySec && entrySec.classList.contains("hidden") && !document.getElementById("ag-member-select")) return;
    const selectEl = document.getElementById("ag-member-select") || document.querySelector("select[id*='member']");
    const activeMine = (typeof currentUserEntries !== "undefined" ? currentUserEntries : []).filter((e) => e && e.status !== "cancelled");
    const hasWonhee = activeMine.some((e) => isWonhee(e.wantedMember));

    if (selectEl) {
      Array.from(selectEl.options || []).forEach((opt) => {
        if (isWonhee(opt.value) || isWonhee(opt.textContent)) {
          if (hasWonhee) {
            opt.disabled = true;
            if (!opt.textContent.includes("1人1枠まで")) {
              opt.textContent = opt.value + "（1人1枠まで・予約済）";
            }
          } else {
            opt.disabled = false;
            opt.textContent = opt.value + "（1人1枠まで）";
          }
        } else if (opt.value) {
          const cnt = activeMine.filter((e) => e.wantedMember === opt.value).length;
          const base = opt.value;
          opt.textContent = cnt > 0 ? `${base}（現在${cnt}枠予約中・複数枠OK）` : `${base}（複数枠OK）`;
        }
      });
      if (hasWonhee && isWonhee(selectEl.value)) {
        const nextOpt = Array.from(selectEl.options).find((o) => o.value && !o.disabled);
        if (nextOpt) selectEl.value = nextOpt.value;
      }
    }

    const statusBox = document.getElementById("ag-my-status-box");
    if (statusBox) {
      let badgeList = document.getElementById("ag-multi-slot-summary");
      if (!activeMine.length) {
        badgeList?.remove();
      } else if (!badgeList) {
        badgeList = document.createElement("div");
        badgeList.id = "ag-multi-slot-summary";
        badgeList.className = "mb-2.5 rounded-2xl border border-purple-200 bg-purple-50/80 p-2.5 space-y-1.5";
        statusBox.prepend(badgeList);
      }
      if (!activeMine.length) return;
      const poolRecruiting = typeof currentPoolData !== "undefined" && currentPoolData && currentPoolData.status === "recruiting";
      badgeList.innerHTML = `
        <div class="flex items-center justify-between text-[11px] font-black text-purple-950">
          <span>🎟 あなたの確保枠（合計 ${activeMine.length} 枠）</span>
          <span class="text-[10px] font-bold text-purple-700">※ウォンヒ1枠まで / 他は複数枠OK</span>
        </div>
        <div class="space-y-1">
          ${activeMine.map((slot, idx) => `
            <div class="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 text-xs border border-purple-100">
              <span class="font-bold text-gray-800 truncate">#${idx + 1} ${slot.wantedMember || "-"}（${slot.status === "reserved" ? "仮予約" : slot.status}）</span>
              ${poolRecruiting && slot.status === "reserved" ? `
                <button type="button" onclick="cancelAutoGoEntry('${slot.id}')" class="shrink-0 rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-600">
                  この枠を取消
                </button>
              ` : ""}
            </div>
          `).join("")}
        </div>
      `;
    }
  }, 2000);
})();


window.__agAdminOpsHtml = function(p) {
  if (!p || !p.id) return "";
  const pid = escapeAutoGoHtml(p.id);
  const entries = Array.isArray(p.entries) ? p.entries : [];
  const dummyCount = entries.filter((e) => String(e && (e.uid || e.id) || "").startsWith("dummy_")).length;
  const isTest = /^\[TEST\]/i.test(String(p.title || "")) || p.isTest === true;
  return `
    <div class="mt-2 rounded-xl border ${isTest ? "border-amber-300 bg-amber-50/70" : "border-indigo-200 bg-indigo-50/60"} p-2.5 space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[10px] font-black ${isTest ? "text-amber-900" : "text-indigo-900"}">
          🧪 ダミー操作（${isTest ? "テストプール" : "本番プール"} / ダミー ${dummyCount}件）
        </span>
        <span class="text-[9px] font-bold text-gray-500">管理者専用</span>
      </div>
      <div class="grid grid-cols-3 gap-1.5">
        <button type="button" onclick="window.runAdminAutoGoDummyInject('${pid}', 1, false)"
          class="min-h-[36px] rounded-lg bg-indigo-600 text-white text-[10px] font-black px-2 active:scale-[0.98]">
          +1人 ダミー
        </button>
        <button type="button" onclick="window.runAdminAutoGoDummyInject('${pid}', 5, false)"
          class="min-h-[36px] rounded-lg bg-indigo-600 text-white text-[10px] font-black px-2 active:scale-[0.98]">
          +5人 ダミー
        </button>
        <button type="button" onclick="window.runAdminAutoGoDummyInject('${pid}', 1, true)"
          class="min-h-[36px] rounded-lg bg-purple-600 text-white text-[10px] font-black px-2 active:scale-[0.98]">
          成立まで補充
        </button>
      </div>
      <div class="grid grid-cols-3 gap-1.5">
        <button type="button" onclick="window.runAdminAutoGoSimReceipt('${pid}')"
          class="min-h-[34px] rounded-lg bg-white border border-indigo-200 text-indigo-800 text-[10px] font-bold px-2 active:scale-[0.98]">
          ダミー購入完了
        </button>
        <button type="button" onclick="window.runAdminAutoGoSimReveal('${pid}')"
          class="min-h-[34px] rounded-lg bg-white border border-indigo-200 text-indigo-800 text-[10px] font-bold px-2 active:scale-[0.98]">
          ダミー到着・内容登録
        </button>
        <button type="button" onclick="window.runAdminAutoGoForceClose('${pid}')"
          class="min-h-[34px] rounded-lg bg-emerald-600 text-white text-[10px] font-black px-2 active:scale-[0.98]">
          強制成立実行
        </button>
      </div>
      ${dummyCount > 0 ? `
        <button type="button" onclick="window.runAdminAutoGoPurgeDummies('${pid}')"
          class="w-full min-h-[32px] rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold px-2 active:scale-[0.98]">
          🧹 このプールのダミー（${dummyCount}件）だけ削除
        </button>
      ` : ""}
    </div>
  `;
};

window.runAdminAutoGoDummyInject = async function(poolId, count, fillToMin) {
  try {
    if (!refs.functions || typeof refs.httpsCallable !== "function") {
      throw new Error("処理の準備ができていません。しばらくしてからもう一度お試しください。");
    }
    if (typeof showToast === "function") showToast("ダミー参加者を投入中...", "info");
    const fn = refs.httpsCallable(refs.functions, "adminInjectAutoGoDummies");
    const res = await fn({ poolId, count: Number(count || 1), fillToMin: !!fillToMin });
    const data = (res && res.data) || {};
    if (typeof showToast === "function") {
      showToast(`ダミー ${data.injected ?? count}人 を投入しました（現在 ${data.totalCount ?? "-"}人）`, "success");
    }
    if (typeof window.renderAdminAutoGoPanel === "function") await window.renderAdminAutoGoPanel();
  } catch (err) {
    console.error(err);
    if (typeof showToast === "function") showToast("ダミー投入エラー: " + (err?.message || "失敗しました"), "error");
  }
};

window.runAdminAutoGoSimReceipt = async function(poolId) {
  try {
    const fn = refs.httpsCallable(refs.functions, "adminSimulateAutoGoReceipt");
    await fn({ poolId, mode: "all" });
    if (typeof showToast === "function") showToast("ダミーの購入完了を反映しました", "success");
    if (typeof window.renderAdminAutoGoPanel === "function") await window.renderAdminAutoGoPanel();
  } catch (err) {
    console.error(err);
    if (typeof showToast === "function") showToast("購入シミュエラー: " + (err?.message || "失敗しました"), "error");
  }
};

window.runAdminAutoGoSimReveal = async function(poolId) {
  try {
    const fn = refs.httpsCallable(refs.functions, "adminSimulateAutoGoReveal");
    await fn({ poolId, mode: "five_plus", arrived: true, revealed: true, shortCountdown: true });
    if (typeof showToast === "function") showToast("ダミーの商品到着・内容登録を反映しました", "success");
    if (typeof window.renderAdminAutoGoPanel === "function") await window.renderAdminAutoGoPanel();
  } catch (err) {
    console.error(err);
    if (typeof showToast === "function") showToast("商品内容登録シミュレーションエラー: " + (err?.message || "失敗しました"), "error");
  }
};

window.runAdminAutoGoForceClose = async function(poolId) {
  try {
    const fn = refs.httpsCallable(refs.functions, "adminForceCloseAutoGoReveal");
    await fn({ poolId });
    if (typeof showToast === "function") showToast("強制成立・自動割り当てを実行しました！", "success");
    if (typeof window.renderAdminAutoGoPanel === "function") await window.renderAdminAutoGoPanel();
  } catch (err) {
    console.error(err);
    if (typeof showToast === "function") showToast("強制成立エラー: " + (err?.message || "失敗しました"), "error");
  }
};

window.runAdminAutoGoPurgeDummies = async function(poolId) {
  try {
    if (typeof showToast === "function") showToast("ダミー参加者のみ削除中...", "info");
    const snap = await refs.getDocs(refs.collection(refs.db, "auto_go_pools", poolId, "entries"));
    const dummyDocs = snap.docs.filter((d) => String(d.id || "").startsWith("dummy_"));
    if (!dummyDocs.length) {
      if (typeof showToast === "function") showToast("削除対象のダミーがありません", "info");
      return;
    }
    const rmFn = refs.httpsCallable(refs.functions, "adminRemoveAutoGoEntry");
    for (const d of dummyDocs) {
      await rmFn({ poolId, uid: d.id });
    }
    if (typeof showToast === "function") showToast(`ダミー ${dummyDocs.length}件 を削除しました`, "success");
    if (typeof window.renderAdminAutoGoPanel === "function") await window.renderAdminAutoGoPanel();
  } catch (err) {
    console.error(err);
    if (typeof showToast === "function") showToast("ダミー削除エラー: " + (err?.message || "失敗しました"), "error");
  }
};


/* === Separate Recruitment vs Reserved Views & Transition After Booking === */
(function() {
  window.__agViewMode = window.__agViewMode || "recruit"; // "recruit" | "reserved"

  window.switchAutoGoView = function(mode, withSlide = true) {
    window.__agViewMode = mode === "reserved" ? "reserved" : "recruit";
    const entrySec = document.getElementById("ag-entry-section");
    const statusBox = document.getElementById("ag-my-status-box");
    const tabRecruit = document.getElementById("ag-subtab-recruit");
    const tabReserved = document.getElementById("ag-subtab-reserved");

    if (tabRecruit && tabReserved) {
      if (window.__agViewMode === "reserved") {
        tabReserved.className = "flex-1 py-2 rounded-full text-xs font-black bg-gray-900 text-white shadow-sm transition";
        tabRecruit.className = "flex-1 py-2 rounded-full text-xs font-bold text-gray-600 hover:text-gray-900 transition";
      } else {
        tabRecruit.className = "flex-1 py-2 rounded-full text-xs font-black bg-gray-900 text-white shadow-sm transition";
        tabReserved.className = "flex-1 py-2 rounded-full text-xs font-bold text-gray-600 hover:text-gray-900 transition";
      }
    }

    if (window.__agViewMode === "reserved") {
      if (entrySec) entrySec.classList.add("hidden");
      if (statusBox) {
        statusBox.classList.remove("hidden");
        if (withSlide) {
          statusBox.style.transition = "none";
          statusBox.style.transform = "translate3d(28px, 0, 0)";
          statusBox.style.opacity = "0";
          void statusBox.offsetWidth;
          requestAnimationFrame(() => {
            statusBox.style.transition = "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.25s ease";
            statusBox.style.transform = "translate3d(0, 0, 0)";
            statusBox.style.opacity = "1";
          });
        }
      }
    } else {
      if (statusBox) statusBox.classList.add("hidden");
      if (entrySec) {
        entrySec.classList.remove("hidden");
        if (withSlide) {
          entrySec.style.transition = "none";
          entrySec.style.transform = "translate3d(-28px, 0, 0)";
          entrySec.style.opacity = "0";
          void entrySec.offsetWidth;
          requestAnimationFrame(() => {
            entrySec.style.transition = "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.25s ease";
            entrySec.style.transform = "translate3d(0, 0, 0)";
            entrySec.style.opacity = "1";
          });
        }
      }
    }
  };

  function ensureAutoGoSubTabs() {
    const entrySec = document.getElementById("ag-entry-section");
    const statusBox = document.getElementById("ag-my-status-box");
    if (!entrySec || !statusBox) return;
    const parent = entrySec.parentElement;
    if (!parent) return;

    const hasReservation = statusBox.innerHTML.trim().length > 0 && !statusBox.innerHTML.includes("新規エントリーが一時停止") && !statusBox.innerHTML.includes("テスト環境です");
    let switcher = document.getElementById("ag-view-switcher");

    if (hasReservation) {
      if (!switcher) {
        switcher = document.createElement("div");
        switcher.id = "ag-view-switcher";
        switcher.className = "flex items-center gap-1.5 p-1 rounded-full bg-gray-100 border border-gray-200 mb-3";
        switcher.innerHTML = `
          <button type="button" id="ag-subtab-recruit" onclick="window.switchAutoGoView('recruit', true)" class="flex-1 py-2 rounded-full text-xs font-bold text-gray-600 transition">募集・エントリー</button>
          <button type="button" id="ag-subtab-reserved" onclick="window.switchAutoGoView('reserved', true)" class="flex-1 py-2 rounded-full text-xs font-black bg-gray-900 text-white shadow-sm transition">予約済み・進行状況</button>
        `;
        parent.insertBefore(switcher, statusBox.compareDocumentPosition(entrySec) & Node.DOCUMENT_POSITION_FOLLOWING ? statusBox : entrySec);
      }
      switcher.classList.remove("hidden");
      window.switchAutoGoView(window.__agViewMode, false);
    } else {
      if (switcher) switcher.classList.add("hidden");
      window.__agViewMode = "recruit";
      entrySec.classList.remove("hidden");
      statusBox.classList.add("hidden");
    }
  }

  // 予約完了モーダルが出た瞬間、自動で「予約済み・進行状況」画面へ遷移
  const bodyObserver = new MutationObserver(() => {
    const doneModal = document.getElementById("ag-reserve-done-modal");
    if (doneModal && !doneModal.__transitionHandled) {
      doneModal.__transitionHandled = true;
      window.__agViewMode = "reserved";
      ensureAutoGoSubTabs();
      window.switchAutoGoView("reserved", true);
      const container = document.getElementById("auto-go-modal") || document.scrollingElement;
      if (container && container.scrollTo) container.scrollTo({ top: 0, behavior: "smooth" });
    }
    ensureAutoGoSubTabs();
  });

  if (document.body) {
    bodyObserver.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      bodyObserver.observe(document.body, { childList: true, subtree: true });
    });
  }
  setInterval(() => {
    const page = document.getElementById("auto-go-page") || document.getElementById("autogo-page") || document.querySelector("[data-page='autogo']");
    if (page && page.classList.contains("hidden")) return;
    ensureAutoGoSubTabs();
  }, 2500);
})();
