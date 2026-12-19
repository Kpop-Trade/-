(function () {
  var splash = document.getElementById("app-splash-screen");
  if (!splash) return;

  var dismissed = false;
  var finished = false;
  // Total splash ≤ 500ms: brief settle → ease-out fade/scale exit
  var SHOW_MS = 180;
  var EXIT_START_MS = 200;
  var EXIT_MS = 280;
  var HIDE_MS = 500; // EXIT_START_MS + EXIT_MS + safety buffer → cap at 0.5s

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

  function startExit() {
    if (dismissed) return;
    splash.classList.add("is-exiting");
    splash.style.pointerEvents = "none";
  }

  function hideSplash() {
    if (dismissed) return;
    dismissed = true;
    splash.classList.add("is-hiding");
    splash.style.pointerEvents = "none";
    markSplashFinished();
    // Keep splash painted until exit animation has finished; then remove from layout.
    splash.style.display = "none";
    splash.setAttribute("aria-hidden", "true");
    splash.style.willChange = "auto";
    var hero = document.getElementById("app-splash-content");
    if (hero) hero.style.willChange = "auto";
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
      window.setTimeout(finish, HIDE_MS + 200);
    });
  };

  setSplashPlaying(true);

  if (prefersReducedMotion()) {
    splash.classList.add("is-reduced-motion");
    window.setTimeout(hideSplash, 400);
    window.setTimeout(hideSplash, 500);
  } else {
    splash.classList.add("is-ready");
    window.setTimeout(startExit, EXIT_START_MS);
    window.setTimeout(hideSplash, HIDE_MS);
  }

  if (!document.querySelector("script[src*='guest-login-screen.js']")) {
    var gate = document.createElement("script");
    gate.type = "module";
    gate.src = "./js/guest-login-screen.js?v=20261204-front";
    document.head.appendChild(gate);
  }
})();
