(function () {
  var splash = document.getElementById("app-splash-screen");
  if (!splash) return;

  var dismissed = false;
  var hapticFired = false;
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

  function firePeekHaptic() {
    if (hapticFired) return;
    hapticFired = true;
    try {
      if (typeof window.triggerHaptic === "function") {
        window.triggerHaptic("light");
      }
    } catch (error) {}
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(18);
      }
    } catch (error) {}
    [
      "ptr-haptic-label",
      "haptic-label",
      "ios-haptic-label",
      "nativeHapticLabel"
    ].forEach(function (id) {
      try {
        document.getElementById(id)?.click();
      } catch (error) {}
    });
  }

  function fadeOut() {
    if (dismissed) return;
    dismissed = true;
    splash.classList.add("is-hiding");
    window.setTimeout(function () {
      splash.style.display = "none";
    }, 420);
  }

  if (prefersReducedMotion()) {
    splash.classList.add("is-reduced-motion");
    window.setTimeout(fadeOut, 500);
    window.setTimeout(function () {
      fadeOut();
      splash.style.display = "none";
    }, 900);
  } else {
    splash.classList.add("is-card-peek");
    window.setTimeout(firePeekHaptic, PEEK_MS);
    window.setTimeout(fadeOut, FADE_MS);
    window.setTimeout(function () {
      fadeOut();
      splash.style.display = "none";
    }, HIDE_MS);
  }

  if (!document.querySelector("script[src*='guest-login-screen.js']")) {
    var gate = document.createElement("script");
    gate.type = "module";
    gate.src = "./js/guest-login-screen.js?v=20261204-front";
    document.head.appendChild(gate);
  }
})();
