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
  function fireNativeHaptic(strength, opts) {
    var strong = strength === "strong" || strength === true;
    opts = opts || {};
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
  window.triggerHeavyHaptic = function () { fireNativeHaptic("strong"); };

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
})();
