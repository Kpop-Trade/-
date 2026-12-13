(function(){
  let explicitBusy = false;
  let pinnedTargets = new Set();
  let lastBusy = false;
  let pollTimer = 0;
  let applyRaf = 0;

  function resolveWrap(el) {
    if (!el) return null;
    if (el.classList && el.classList.contains("ai-scan-target")) return el;
    if (el.tagName === "IMG") {
      const parent = el.parentElement;
      if (parent && (parent.classList.contains("post-photo-thumb") || parent.classList.contains("ai-scan-target") || parent.id === "image-search-query-preview" || parent.id === "mycards-query-scan-wrap")) {
        return parent;
      }
      return parent || el;
    }
    return el;
  }

  function isVisiblyLargeEnough(wrap) {
    if (!(wrap instanceof Element)) return false;
    // Prefer cheap checks; fall back to rect only when needed
    const w = wrap.offsetWidth || wrap.clientWidth || 0;
    const h = wrap.offsetHeight || wrap.clientHeight || 0;
    if (w >= 40 && h >= 40) return true;
    if (wrap.classList.contains("hidden") || wrap.getAttribute("aria-hidden") === "true") return false;
    try {
      const cs = getComputedStyle(wrap);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
    } catch (_) {}
    const rect = wrap.getBoundingClientRect?.();
    return !!(rect && rect.width >= 40 && rect.height >= 40);
  }

  function collectAutoTargets() {
    const selectors = [
      "#image-search-query-preview",
      "#mycards-query-scan-wrap",
      "#post-photo-preview .post-photo-thumb",
      "#group-photo-preview .post-photo-thumb",
      "#ai-search-preview-wrap",
      "#ai-search-modal img",
      "#mycard-ai-preview",
      "#post-ai-preview",
      "#mycards-image-search-result .ai-scan-target",
      "#add-card-image-preview-wrap",
      "#similar-cards-suggest img"
    ];
    const targets = new Set();
    selectors.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        if (!(el instanceof Element)) return;
        const wrap = resolveWrap(el);
        if (wrap && isVisiblyLargeEnough(wrap)) targets.add(wrap);
      });
    });
    return targets;
  }

  function syncScanTravel(wrap) {
    if (!wrap) return;
    const h = Math.max(
      wrap.clientHeight || 0,
      wrap.offsetHeight || 0,
      Math.round(wrap.getBoundingClientRect?.().height || 0),
      48
    );
    wrap.style.setProperty("--ai-scan-travel", `${h + 8}px`);
  }

  function applyScanClass(wrap, active) {
    if (!wrap) return;
    if (active) {
      if (!wrap.classList.contains("ai-scanning-wrap")) {
        wrap.classList.add("ai-scanning-wrap");
        if (getComputedStyle(wrap).position === "static") {
          wrap.dataset.aiScanPos = "1";
          wrap.style.position = "relative";
        }
      }
      syncScanTravel(wrap);
      if (!wrap.querySelector(":scope > .ai-scan-badge")) {
        const badge = document.createElement("div");
        badge.className = "ai-scan-badge";
        badge.textContent = "✨ AI SCANNING...";
        wrap.appendChild(badge);
      }
    } else if (wrap.classList.contains("ai-scanning-wrap")) {
      wrap.classList.remove("ai-scanning-wrap");
      wrap.style.removeProperty("--ai-scan-travel");
      if (wrap.dataset.aiScanPos === "1") {
        wrap.style.position = "";
        delete wrap.dataset.aiScanPos;
      }
      wrap.querySelectorAll(":scope > .ai-scan-badge").forEach((badge) => badge.remove());
    }
  }

  function setScanEffect(active) {
    const targets = new Set();
    pinnedTargets.forEach((wrap) => {
      if (wrap && wrap.isConnected) targets.add(wrap);
    });
    if (active) {
      collectAutoTargets().forEach((wrap) => targets.add(wrap));
    }
    document.querySelectorAll(".ai-scanning-wrap").forEach((wrap) => {
      if (!active || !targets.has(wrap)) applyScanClass(wrap, false);
    });
    if (!active) {
      pinnedTargets.clear();
      return;
    }
    targets.forEach((wrap) => applyScanClass(wrap, true));
  }

  function scheduleScanEffect(active) {
    if (applyRaf) cancelAnimationFrame(applyRaf);
    applyRaf = requestAnimationFrame(() => {
      applyRaf = 0;
      setScanEffect(active);
    });
  }

  function setAiScanBusy(active, elements) {
    explicitBusy = !!active;
    pinnedTargets = new Set();
    (Array.isArray(elements) ? elements : (elements ? [elements] : [])).forEach((el) => {
      const wrap = resolveWrap(el);
      if (wrap) pinnedTargets.add(wrap);
    });
    scheduleScanEffect(explicitBusy);
  }

  function ensureListingQueryPreview(src) {
    let host = document.getElementById("image-search-query-preview");
    if (!host) {
      const badge = document.getElementById("image-search-badge");
      host = document.createElement("div");
      host.id = "image-search-query-preview";
      host.className = "image-search-query-preview ai-scan-target hidden";
      host.setAttribute("aria-hidden", "true");
      if (badge && badge.parentElement) badge.parentElement.insertBefore(host, badge);
      else document.body.appendChild(host);
    }
    let img = host.querySelector("img");
    if (!img) {
      img = document.createElement("img");
      img.alt = "検索中のトレカ写真";
      host.appendChild(img);
    }
    if (src) img.src = src;
    host.classList.remove("hidden");
    host.setAttribute("aria-hidden", "false");
    return host;
  }

  function hideListingQueryPreview() {
    const host = document.getElementById("image-search-query-preview");
    if (!host) return;
    host.classList.add("hidden");
    host.setAttribute("aria-hidden", "true");
    applyScanClass(host, false);
  }

  window.setAiScanEffect = setScanEffect;
  window.setAiScanBusy = setAiScanBusy;
  window.ensureListingQueryPreview = ensureListingQueryPreview;
  window.hideListingQueryPreview = hideListingQueryPreview;

  function isAiBusy() {
    if (explicitBusy || window.__aiScanBusy || window.imageSearchLoading) return true;
    const ids = ["similar-cards-suggest", "mycards-image-search-result", "ai-search-status", "kp-loading-status", "image-search-badge", "add-card-image-status"];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains("hidden")) continue;
      const text = el.textContent || "";
      if (/(AI検索中|AI解析中|AI認識中|画像解析中|照合中|スキャン中|検索中|Searching|Analyzing|準備中|解析中)/i.test(text)) {
        return true;
      }
    }
    return !!document.querySelector(".kp-loading-active");
  }

  function refreshBusyState() {
    const busy = isAiBusy();
    const missingWrap = busy && !document.querySelector(".ai-scanning-wrap");
    if (busy === lastBusy && !missingWrap) return;
    lastBusy = busy;
    if (!explicitBusy) scheduleScanEffect(busy);
    else scheduleScanEffect(true);
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    // Slow poll: CSS owns the smooth motion; JS only toggles state
    pollTimer = setInterval(refreshBusyState, 500);
  }
  startPolling();

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = 0;
    } else {
      refreshBusyState();
      startPolling();
    }
  });
})();
