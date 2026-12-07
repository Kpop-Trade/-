(function () {
  var splash = document.getElementById("app-splash-screen");
  if (!splash) return;

  var dismissed = false;
  var hapticFired = false;
  var finished = false;
  // Phase1 cards (~0.75s) → Phase2 hero exit (~0.70s) ≈ 1.45s total
  var TRADE_MS = 750;
  var HAPTIC_MS = 260;
  var EXIT_MS = 700;
  var FADE_MS = TRADE_MS + EXIT_MS; // ~1450
  var HIDE_MS = FADE_MS + 80;

  function prefersReducedMotion() {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (error) {
      return false;
    }
  }

  function setSplashPlaying(on) {
    try {
      document.documentElement.classList.toggle("app-splash-playing", !!on);
      document.body && document.body.classList.toggle("app-splash-playing", !!on);
    } catch (error) {}
  }

  function markSplashFinished() {
    if (finished) return;
    finished = true;
    setSplashPlaying(false);
    window.__appSplashFinished = true;
    try {
      window.dispatchEvent(new CustomEvent("app-splash-finished"));
    } catch (error) {}
  }

  function firePeekHaptic(event) {
    if (hapticFired) return;
    hapticFired = true;
    var point = undefined;
    if (event) {
      try {
        var touch = event.touches && event.touches[0] || event.changedTouches && event.changedTouches[0] || event;
        if (touch && typeof touch.clientX === "number") {
          point = { x: touch.clientX, y: touch.clientY };
        }
      } catch (error) {}
    }
    try {
      if (typeof window.kpFireHaptic === "function") {
        window.kpFireHaptic("strong", point);
        return;
      }
    } catch (error) {}
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([18, 36, 22]);
      }
    } catch (error) {}
    try {
      document.getElementById("ptr-haptic-trigger")?.click();
      document.getElementById("ptr-haptic-label")?.click();
    } catch (error) {}
  }

  function pulseAndroidVibrate() {
    if (hapticFired) return;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([18, 36, 22]);
      }
    } catch (error) {}
  }

  function startExit() {
    if (dismissed) return;
    splash.classList.add("is-sucking");
    splash.style.pointerEvents = "none";
  }

  function fadeOut() {
    if (dismissed) return;
    dismissed = true;
    splash.classList.add("is-hiding");
    splash.style.pointerEvents = "none";
    markSplashFinished();
    window.setTimeout(function () {
      splash.style.display = "none";
      splash.setAttribute("aria-hidden", "true");
      splash.style.willChange = "auto";
      var hero = document.getElementById("app-splash-content");
      if (hero) hero.style.willChange = "auto";
    }, 60);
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
      window.setTimeout(finish, HIDE_MS + 400);
    });
  };

  function armGestureHaptic() {
    var onGesture = function (event) {
      splash.removeEventListener("touchstart", onGesture, true);
      splash.removeEventListener("pointerdown", onGesture, true);
      firePeekHaptic(event);
    };
    splash.addEventListener("touchstart", onGesture, { capture: true, passive: true });
    splash.addEventListener("pointerdown", onGesture, { capture: true, passive: true });
  }

  setSplashPlaying(true);

  if (prefersReducedMotion()) {
    splash.classList.add("is-reduced-motion");
    armGestureHaptic();
    window.setTimeout(fadeOut, 420);
    window.setTimeout(function () {
      fadeOut();
      splash.style.display = "none";
      markSplashFinished();
    }, 760);
  } else {
    splash.classList.add("is-card-peek");
    armGestureHaptic();
    window.setTimeout(pulseAndroidVibrate, HAPTIC_MS);
    window.setTimeout(startExit, TRADE_MS);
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
