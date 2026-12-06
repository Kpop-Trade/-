(function () {
  var splash = document.getElementById("app-splash-screen");
  if (!splash) return;

  var dismissed = false;
  var hapticFired = false;
  var finished = false;
  var PEEK_MS = 640;
  var FADE_MS = 1400;
  var HIDE_MS = 1900;

  function prefersReducedMotion() {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (error) {
      return false;
    }
  }

  function markSplashFinished() {
    if (finished) return;
    finished = true;
    window.__appSplashFinished = true;
    try {
      window.dispatchEvent(new CustomEvent("app-splash-finished"));
    } catch (error) {}
  }

  function ensureSplashHapticTargets() {
    var host = document.getElementById("splash-haptic-host");
    if (host) return host;
    host = document.createElement("div");
    host.id = "splash-haptic-host";
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;overflow:hidden;pointer-events:none;z-index:0";
    for (var i = 0; i < 3; i++) {
      var input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.id = "splash-haptic-" + i;
      input.tabIndex = -1;
      var label = document.createElement("label");
      label.htmlFor = "splash-haptic-" + i;
      label.id = "splash-haptic-label-" + i;
      host.appendChild(input);
      host.appendChild(label);
    }
    (document.body || document.documentElement).appendChild(host);
    return host;
  }

  function clickHapticLabel(id) {
    try {
      var el = document.getElementById(id);
      if (el) el.click();
    } catch (error) {}
  }

  function firePeekHaptic() {
    if (hapticFired) return;
    hapticFired = true;
    ensureSplashHapticTargets();

    // Prefer a stronger pulse than "light" so iOS switch haptics / Android vibrate are noticeable.
    try {
      if (typeof window.triggerStrongHeartHaptic === "function") {
        window.triggerStrongHeartHaptic();
      } else if (typeof window.triggerHaptic === "function") {
        window.triggerHaptic([18, 32, 24]);
      }
    } catch (error) {}

    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([18, 36, 22]);
      }
    } catch (error) {}

    // Independent checkbox switches (iOS haptic) — staggered so each toggle registers.
    for (var i = 0; i < 3; i++) {
      (function (index) {
        window.setTimeout(function () {
          clickHapticLabel("splash-haptic-label-" + index);
        }, index * 45);
      })(i);
    }

    [
      "ptr-haptic-label",
      "haptic-label",
      "ios-haptic-label",
      "nativeHapticLabel"
    ].forEach(function (id, index) {
      window.setTimeout(function () {
        clickHapticLabel(id);
      }, 20 + index * 35);
    });
  }

  function fadeOut() {
    if (dismissed) return;
    dismissed = true;
    splash.classList.add("is-hiding");
    markSplashFinished();
    window.setTimeout(function () {
      splash.style.display = "none";
    }, 420);
  }

  window.__appSplashFinished = false;
  window.__whenAppSplashFinished = function () {
    if (window.__appSplashFinished) return Promise.resolve();
    return new Promise(function (resolve) {
      var done = false;
      function finish() {
        if (done) return;
        done = true;
        resolve();
      }
      window.addEventListener("app-splash-finished", finish, { once: true });
      window.setTimeout(finish, HIDE_MS + 500);
    });
  };

  if (prefersReducedMotion()) {
    splash.classList.add("is-reduced-motion");
    window.setTimeout(fadeOut, 500);
    window.setTimeout(function () {
      fadeOut();
      splash.style.display = "none";
      markSplashFinished();
    }, 900);
  } else {
    ensureSplashHapticTargets();
    splash.classList.add("is-card-peek");

    var rightCard = splash.querySelector(".app-splash-card--right");
    if (rightCard && typeof rightCard.addEventListener === "function") {
      rightCard.addEventListener("animationstart", function onPeekStart() {
        rightCard.removeEventListener("animationstart", onPeekStart);
        // Peak of peek keyframe (~62% of 0.78s) after animation actually starts.
        window.setTimeout(firePeekHaptic, 480);
      });
    }
    // Fallback if animationstart is skipped/unavailable.
    window.setTimeout(firePeekHaptic, PEEK_MS);

    window.setTimeout(fadeOut, FADE_MS);
    window.setTimeout(function () {
      fadeOut();
      splash.style.display = "none";
      markSplashFinished();
    }, HIDE_MS);
  }

  if (!document.querySelector("script[src*='guest-login-screen.js']")) {
    var gate = document.createElement("script");
    gate.type = "module";
    gate.src = "./js/guest-login-screen.js?v=20261204-front";
    document.head.appendChild(gate);
  }
})();
