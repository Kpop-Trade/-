/**
 * MyBias 期間限定グッズ代行仲介サービス — 設定読み取り
 * Firestore: config/proxyService
 */
(function () {
  "use strict";

  const CONFIG_PATH = ["config", "proxyService"];
  const DEFAULTS = {
    enabled: false,
    startAt: null,
    endAt: null,
    defaultVenueName: "",
    venueLat: null,
    venueLng: null,
    radiusMeters: 2000
  };

  let cached = null;
  let cacheAt = 0;
  const CACHE_MS = 30_000;

  function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === "function") return value.toDate();
    if (value instanceof Date) return value;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function normalize(raw) {
    const data = raw && typeof raw === "object" ? raw : {};
    return {
      enabled: data.enabled === true,
      startAt: toDate(data.startAt),
      endAt: toDate(data.endAt),
      defaultVenueName: String(data.defaultVenueName || ""),
      venueLat: typeof data.venueLat === "number" ? data.venueLat : null,
      venueLng: typeof data.venueLng === "number" ? data.venueLng : null,
      radiusMeters: typeof data.radiusMeters === "number" && data.radiusMeters > 0
        ? data.radiusMeters
        : 2000
    };
  }

  function isActiveNow(cfg) {
    if (!cfg || !cfg.enabled) return false;
    const now = Date.now();
    if (cfg.startAt && now < cfg.startAt.getTime()) return false;
    if (cfg.endAt && now > cfg.endAt.getTime()) return false;
    return true;
  }

  async function fetchConfig(force = false) {
    if (!force && cached && Date.now() - cacheAt < CACHE_MS) return cached;
    const db = window.db;
    const docFn = window.doc;
    const getDoc = window.getDoc;
    if (!db || !docFn || !getDoc) {
      cached = { ...DEFAULTS };
      cacheAt = Date.now();
      return cached;
    }
    try {
      const ref = docFn(db, ...CONFIG_PATH);
      const snap = await getDoc(ref);
      cached = snap.exists() ? normalize(snap.data()) : { ...DEFAULTS };
      cacheAt = Date.now();
      return cached;
    } catch (err) {
      console.warn("[proxyService] config fetch failed", err);
      if (cached) return cached;
      cached = { ...DEFAULTS };
      cacheAt = Date.now();
      return cached;
    }
  }

  function invalidateCache() {
    cached = null;
    cacheAt = 0;
  }

  async function isProxyServiceVisible() {
    const cfg = await fetchConfig();
    return isActiveNow(cfg);
  }

  window.ProxyServiceConfig = {
    CONFIG_PATH,
    DEFAULTS,
    fetchConfig,
    invalidateCache,
    isActiveNow,
    isProxyServiceVisible,
    normalize
  };
})();
