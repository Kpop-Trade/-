(function () {
  // iOS Safari only fires checkbox-switch haptics while still inside a user-gesture
  // turn. Never defer .click() with setTimeout from touch/pointer handlers.
  var lastX = 24;
  var lastY = 80;
  var audioCtx = null;

  function rememberPoint(event) {
    try {
      var touch = event && (event.touches && event.touches[0] || event.changedTouches && event.changedTouches[0] || event);
      if (touch && typeof touch.clientX === "number") {
        lastX = touch.clientX;
        lastY = touch.clientY;
      }
    } catch (error) {}
  }

  function resumeAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(function () {});
    } catch (error) {}
  }

  function playTick(strong) {
    try {
      resumeAudio();
      if (!audioCtx) return;
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      var start = audioCtx.currentTime;
      osc.type = "triangle";
      osc.frequency.setValueAtTime(strong ? 180 : 240, start);
      osc.frequency.exponentialRampToValueAtTime(60, start + (strong ? 0.03 : 0.018));
      gain.gain.setValueAtTime(strong ? 0.03 : 0.018, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + (strong ? 0.03 : 0.018));
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + (strong ? 0.032 : 0.02));
    } catch (error) {}
  }

  function toggleSwitchInput(input) {
    if (!input) return;
    try {
      // Force a checked-state change, then click — more reliable on iOS than label.click alone.
      input.checked = !input.checked;
      input.click();
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } catch (error) {
      try { input.click(); } catch (error2) {}
    }
  }

  function ensurePool() {
    var pool = document.getElementById("kp-haptic-pool");
    if (pool) return pool;
    pool = document.createElement("div");
    pool.id = "kp-haptic-pool";
    pool.setAttribute("aria-hidden", "true");
    // Keep inside the viewport with tiny opacity — off-screen nodes often skip haptics on iOS.
    pool.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.02;overflow:visible;pointer-events:none;z-index:2147483646";
    for (var i = 0; i < 4; i++) {
      var input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.id = "kp-haptic-input-" + i;
      input.tabIndex = -1;
      input.style.cssText = "position:fixed;width:44px;height:44px;margin:0;opacity:0.02;pointer-events:none;";
      pool.appendChild(input);
    }
    (document.body || document.documentElement).appendChild(pool);
    return pool;
  }

  function placePoolAt(x, y) {
    var pool = ensurePool();
    var inputs = pool.querySelectorAll("input");
    for (var i = 0; i < inputs.length; i++) {
      var input = inputs[i];
      input.style.left = Math.max(0, (x || lastX) - 22 + i * 2) + "px";
      input.style.top = Math.max(0, (y || lastY) - 22) + "px";
    }
    return inputs;
  }

  function fireEphemeralSwitch(x, y) {
    try {
      var input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.tabIndex = -1;
      input.style.cssText = "position:fixed;left:" + Math.max(0, (x || lastX) - 22) + "px;top:" +
        Math.max(0, (y || lastY) - 22) + "px;width:44px;height:44px;margin:0;opacity:0.02;pointer-events:none;z-index:2147483647";
      document.body.appendChild(input);
      toggleSwitchInput(input);
      input.remove();
    } catch (error) {}
  }

  function clickExistingHosts() {
    [
      "ptr-haptic-trigger",
      "haptic-switch",
      "ptr-haptic-label",
      "haptic-label",
      "ios-haptic-label",
      "nativeHapticLabel"
    ].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (el.tagName === "INPUT") toggleSwitchInput(el);
      else {
        try { el.click(); } catch (error) {}
      }
    });
  }

  /**
   * @param {"light"|"strong"} [strength]
   * @param {{x?:number,y?:number,silentAudio?:boolean}} [opts]
   */
  function hapticSourceAllowed(opts) {
    var source = opts && opts.source;
    return source === "like" || source === "drawer" || source === "ptr";
  }

  function fireNativeHaptic(strength, opts) {
    opts = opts || {};
    // Fail closed: only the explicit whitelist may play a haptic.
    if (!hapticSourceAllowed(opts)) return;
    var strong = strength === "strong" || strength === true;
    var x = typeof opts.x === "number" ? opts.x : lastX;
    var y = typeof opts.y === "number" ? opts.y : lastY;

    try {
      if (navigator.vibrate) {
        navigator.vibrate(strong ? [22, 30, 28] : 14);
      }
    } catch (error) {}

    var inputs = placePoolAt(x, y);
    var taps = strong ? Math.min(inputs.length, 3) : 1;
    for (var i = 0; i < taps; i++) {
      toggleSwitchInput(inputs[i]);
    }
    // Extra one-shot under the finger — helps when pooled nodes were created earlier.
    fireEphemeralSwitch(x, y);
    if (strong) fireEphemeralSwitch(x + 8, y + 4);
    clickExistingHosts();

    if (!opts.silentAudio) playTick(strong);
  }

  window.kpRememberHapticPoint = rememberPoint;
  window.kpFireHaptic = fireNativeHaptic;
  window.triggerHeavyHaptic = function () { fireNativeHaptic("strong", { source: "ptr" }); };

  // Same control as the like button: iOS Taptic only fires when the tap target
  // itself is <input type="checkbox" switch>. Programmatic clicks after the
  // gesture are ignored, so only whitelist hosts get that overlay.
  var LIKE_HAPTIC_HOST = [
    "#detail-like-btn",
    ".market-post-save",
    "[data-search-like-id]",
    "button[aria-label='いいね']",
    "button[aria-label='いいねを解除']",
    "button[aria-label*='いいね']",
    "button[data-action='like']",
    "button[data-action='comment-like']"
  ].join(", ");
  var replayingHostClick = false;

  function hostAlreadyHasLikeSwitch(host) {
    if (!host || !host.querySelector) return false;
    if (host.matches && host.matches("input[switch], input.haptic-switch-overlay")) return true;
    return !!host.querySelector(":scope > input.haptic-switch-overlay, :scope > input[switch]");
  }

  function shouldSkipLikeHapticHost(host) {
    if (!host || host.nodeType !== 1) return true;
    if (host.closest && host.closest("#kp-haptic-pool, #strong-haptic-pool, #kp-haptic-input-0")) return true;
    if (host.id === "ptr-catcher-input" || host.id === "ptr-haptic-trigger" || host.id === "haptic-switch") return true;
    if (host.disabled) return false;
    return false;
  }

  function ensureHostPosition(host) {
    try {
      var position = window.getComputedStyle(host).position;
      if (!position || position === "static") host.style.position = "relative";
    } catch (error) {}
  }

  function replayHostActivation(host) {
    if (!host || replayingHostClick) return;
    replayingHostClick = true;
    try {
      if (typeof host.click === "function") host.click();
    } catch (error) {
    } finally {
      replayingHostClick = false;
    }
  }

  function attachLikeHapticOverlay(host) {
    if (shouldSkipLikeHapticHost(host) || hostAlreadyHasLikeSwitch(host)) return;
    if (host.querySelector && host.querySelector("input, textarea, select, button, a[href]")) {
      // Nested controls keep their own taps; don't cover them with one overlay.
      if (!host.matches || !host.matches(".market-post-save")) return;
    }
    ensureHostPosition(host);
    var input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.className = "haptic-switch-overlay";
    input.tabIndex = -1;
    input.setAttribute("aria-hidden", "true");
    input.addEventListener("click", function (event) {
      event.stopPropagation();
    });
    input.addEventListener("change", function (event) {
      event.stopPropagation();
      replayHostActivation(host);
    });
    host.appendChild(input);
  }

  function scanLikeHapticHosts(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var hosts = [];
    try {
      if (scope.matches && scope.matches(LIKE_HAPTIC_HOST)) hosts.push(scope);
      scope.querySelectorAll(LIKE_HAPTIC_HOST).forEach(function (host) { hosts.push(host); });
    } catch (error) {}
    for (var i = 0; i < hosts.length; i++) attachLikeHapticOverlay(hosts[i]);
  }

  window.kpAttachLikeHaptic = attachLikeHapticOverlay;
  window.kpScanLikeHaptics = scanLikeHapticHosts;

  function bootLikeHaptics() {
    scanLikeHapticHosts(document);
    if (!window.MutationObserver || !document.documentElement) return;
    var scanQueued = false;
    function queueFullScan() {
      if (scanQueued) return;
      scanQueued = true;
      setTimeout(function () {
        scanQueued = false;
        scanLikeHapticHosts(document);
      }, 0);
    }
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var record = records[i];
        if (record.type === "childList" && record.addedNodes.length) {
          queueFullScan();
          break;
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  // Warm gesture state early so later PTR / splash can reuse AudioContext.
  document.addEventListener("touchstart", function (event) {
    rememberPoint(event);
    resumeAudio();
    ensurePool();
  }, { passive: true, capture: true });
  document.addEventListener("pointerdown", function (event) {
    rememberPoint(event);
    resumeAudio();
  }, { passive: true, capture: true });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootLikeHaptics, { once: true });
  } else {
    bootLikeHaptics();
  }
})();
