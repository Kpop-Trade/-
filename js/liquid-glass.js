/**
 * Liquid Glass — lightweight interactions (Safari-safe)
 * - Header scroll glass
 * - Touch specular + spring press
 * - Filter / segment pill highlight capsule
 * Does not alter DOM IDs or existing click handlers.
 */
(function () {
  "use strict";

  var SPRING = "cubic-bezier(0.34, 1.56, 0.64, 1)";
  var PRESS_SEL =
    "#sell-fab, .lg-press, button.liquid-glass, button.liquid-glass-heavy, button.liquid-glass-input, #login-btn, .filter-chip, body > nav button, #detail-actions button";

  /* ---------- Header scroll ---------- */
  function initHeader() {
    var header = document.querySelector("header.liquid-glass, header.lg-header");
    if (!header) return;
    header.classList.add("lg-header");
    var ticking = false;
    function update() {
      ticking = false;
      header.classList.toggle("lg-scrolled", (window.scrollY || 0) > 6);
    }
    window.addEventListener(
      "scroll",
      function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(update);
      },
      { passive: true }
    );
    update();
  }

  /* ---------- Specular + spring press ---------- */
  function ensureWave(el) {
    if (el.querySelector(":scope > .lg-specular-wave")) return;
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    var wave = document.createElement("span");
    wave.className = "lg-specular-wave";
    wave.setAttribute("aria-hidden", "true");
    el.appendChild(wave);
  }

  function setSpecularPoint(el, clientX, clientY) {
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var x = ((clientX - r.left) / r.width) * 100;
    var y = ((clientY - r.top) / r.height) * 100;
    el.style.setProperty("--lg-x", x.toFixed(2) + "%");
    el.style.setProperty("--lg-y", y.toFixed(2) + "%");
  }

  function pressIn(el, clientX, clientY) {
    ensureWave(el);
    setSpecularPoint(el, clientX, clientY);
    el.classList.add("lg-pressing", "is-pressing");
    el.classList.remove("lg-bounce");
  }

  function pressOut(el) {
    if (!el) return;
    el.classList.remove("lg-pressing", "is-pressing");
    el.classList.remove("lg-bounce");
    void el.offsetWidth;
    el.classList.add("lg-bounce");
    window.setTimeout(function () {
      el.classList.remove("lg-bounce");
    }, 480);
  }

  function initPress() {
    var active = null;

    document.addEventListener(
      "pointerdown",
      function (e) {
        if (e.button != null && e.button !== 0) return;
        var el = e.target && e.target.closest ? e.target.closest(PRESS_SEL) : null;
        if (!el) return;
        /* skip disabled / hidden */
        if (el.disabled || el.getAttribute("aria-disabled") === "true") return;
        active = el;
        pressIn(el, e.clientX, e.clientY);
      },
      { passive: true }
    );

    function end() {
      if (!active) return;
      pressOut(active);
      active = null;
    }

    document.addEventListener("pointerup", end, { passive: true });
    document.addEventListener("pointercancel", end, { passive: true });
    document.addEventListener(
      "pointermove",
      function (e) {
        if (!active) return;
        setSpecularPoint(active, e.clientX, e.clientY);
      },
      { passive: true }
    );
  }

  /* ---------- Pill track highlight ---------- */
  function ensurePillGlass(track) {
    var g = track.querySelector(":scope > .lg-pill-glass");
    if (g) return g;
    g = document.createElement("span");
    g.className = "lg-pill-glass";
    g.setAttribute("aria-hidden", "true");
    track.insertBefore(g, track.firstChild);
    return g;
  }

  function activePill(track) {
    var buttons = track.querySelectorAll("button, .filter-chip");
    var i;
    for (i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      if (
        b.classList.contains("bg-illit-purple") ||
        b.classList.contains("bg-teal-500") ||
        b.classList.contains("bg-white") ||
        b.classList.contains("text-white") ||
        b.className.indexOf("from-illit-purple") >= 0 ||
        b.className.indexOf("bg-gradient") >= 0
      ) {
        /* prefer clearly selected chips */
        if (
          b.classList.contains("text-white") ||
          b.classList.contains("bg-illit-purple") ||
          b.classList.contains("bg-teal-500") ||
          b.className.indexOf("from-illit-purple") >= 0 ||
          (b.id && b.id.indexOf("mycards-tab") === 0 && b.classList.contains("bg-white"))
        ) {
          return b;
        }
      }
    }
    for (i = 0; i < buttons.length; i++) {
      if (buttons[i].classList.contains("bg-white") && buttons[i].classList.contains("text-gray-900")) {
        return buttons[i];
      }
    }
    return buttons[0] || null;
  }

  function setStyleIfChanged(el, prop, value) {
    if (!el || el.style[prop] === value) return false;
    el.style[prop] = value;
    return true;
  }

  function syncPill(track) {
    var btn = activePill(track);
    var glass = ensurePillGlass(track);
    if (!btn) {
      if (glass.classList.contains("is-on")) glass.classList.remove("is-on");
      return;
    }
    var tr = track.getBoundingClientRect();
    var br = btn.getBoundingClientRect();
    if (!tr.width) return;
    var left = br.left - tr.left + track.scrollLeft;
    var width = Math.max(24, br.width) + "px";
    var height = Math.max(24, br.height) + "px";
    var top = br.top - tr.top + track.scrollTop + "px";
    var transform = "translate3d(" + left + "px,0,0)";
    setStyleIfChanged(glass, "width", width);
    setStyleIfChanged(glass, "height", height);
    setStyleIfChanged(glass, "top", top);
    setStyleIfChanged(glass, "transform", transform);
    var transition =
      "transform 0.42s " + SPRING + ", width 0.42s " + SPRING + ", top 0.42s " + SPRING + ", opacity 0.2s ease";
    setStyleIfChanged(glass, "transition", transition);
    // Avoid class churn: rewriting the same token retriggers MutationObserver + Tailwind CDN.
    if (!glass.classList.contains("is-on")) glass.classList.add("is-on");
  }

  function initPillTracks() {
    var ids = ["kind-filters", "member-filters", "bundle-filters"];
    ids.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.add("lg-pill-track");
    });

    var mySeg = document.querySelector("#mycards-section .grid.grid-cols-2.gap-1");
    if (mySeg) {
      mySeg.classList.add("lg-pill-track", "lg-segment");
    }

    var syncing = false;
    var syncQueued = false;
    function syncAll() {
      if (syncing) {
        syncQueued = true;
        return;
      }
      syncing = true;
      try {
        document.querySelectorAll(".lg-pill-track").forEach(syncPill);
      } finally {
        syncing = false;
        if (syncQueued) {
          syncQueued = false;
          requestAnimationFrame(syncAll);
        }
      }
    }

    document.addEventListener(
      "click",
      function () {
        requestAnimationFrame(function () {
          requestAnimationFrame(syncAll);
        });
      },
      true
    );

    var mo = new MutationObserver(function (mutations) {
      // Ignore our own .lg-pill-glass class/style updates to break feedback loops.
      var relevant = false;
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        var target = m.target;
        if (!target || (target.classList && target.classList.contains("lg-pill-glass"))) continue;
        if (target.closest && target.closest(".lg-pill-glass")) continue;
        relevant = true;
        break;
      }
      if (!relevant) return;
      requestAnimationFrame(syncAll);
    });
    ids.forEach(function (id) {
      var el = document.getElementById(id);
      // childList only: class attribute churn on pills was looping with Tailwind CDN.
      if (el) mo.observe(el, { childList: true, subtree: true });
    });
    if (mySeg) mo.observe(mySeg, { childList: true, subtree: true });

    window.addEventListener("resize", syncAll);
    window.syncLiquidGlassPills = syncAll;
    setTimeout(syncAll, 0);
    setTimeout(syncAll, 400);
  }

  /* ---------- Bottom nav modal visibility hook ---------- */
  function enhanceNavGlass() {
    var nav = document.getElementById("kpop-bottom-nav");
    if (nav) nav.classList.add("lg-nav");
  }

  /* ---------- Mark search ---------- */
  function initSearch() {
    var main = document.getElementById("main-search-input");
    if (main) main.classList.add("lg-search");
    var fab = document.getElementById("sell-fab");
    if (fab) fab.classList.add("lg-fab", "lg-press");
    var badge = document.getElementById("ag-status-badge");
    if (badge) badge.classList.add("lg-badge");
  }

  function boot() {
    initHeader();
    initPress();
    initPillTracks();
    enhanceNavGlass();
    initSearch();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
