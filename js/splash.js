(function () {
  var splash = document.getElementById("app-splash-screen");
  if (!splash) return;

  var dismissed = false;
  var hapticFired = false;
  var finished = false;
  // peek (~0.5s) → enlarge (~1.0s) → open (~1.8s) → fade
  var PEEK_MS = 980;
  var FADE_MS = 2200;
  var HIDE_MS = 2700;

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

  // iOS only haptics inside a real user gesture. Keep a splash touch listener armed.
  function armGestureHaptic() {
    var onGesture = function (event) {
      splash.removeEventListener("touchstart", onGesture, true);
      splash.removeEventListener("pointerdown", onGesture, true);
      firePeekHaptic(event);
    };
    splash.addEventListener("touchstart", onGesture, { capture: true, passive: true });
    splash.addEventListener("pointerdown", onGesture, { capture: true, passive: true });
  }

  if (prefersReducedMotion()) {
    splash.classList.add("is-reduced-motion");
    armGestureHaptic();
    window.setTimeout(fadeOut, 500);
    window.setTimeout(function () {
      fadeOut();
      splash.style.display = "none";
      markSplashFinished();
    }, 900);
  } else {
    splash.classList.add("is-card-peek");
    armGestureHaptic();

    var rightCard = splash.querySelector(".app-splash-card--right");
    if (rightCard && typeof rightCard.addEventListener === "function") {
      rightCard.addEventListener("animationstart", function onPeekStart() {
        rightCard.removeEventListener("animationstart", onPeekStart);
        // Haptic when cards enlarge after the peek.
        window.setTimeout(pulseAndroidVibrate, 820);
      });
    }
    window.setTimeout(pulseAndroidVibrate, PEEK_MS);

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
