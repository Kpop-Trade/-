/* X iOS in-app browser layout helpers. Detection itself runs inline before paint. */
(function () {
  "use strict";

  var root = document.documentElement;
  if (root.getAttribute("data-in-app-browser") !== "x") return;

  var HINT_KEY = "mybias_x_safari_hint_dismissed";
  var authKnown = false;
  var signedIn = false;

  function syncViewport() {
    var vv = window.visualViewport;
    var height = vv && vv.height ? vv.height : window.innerHeight;
    var gap = 0;
    if (vv) {
      gap = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    }
    root.style.setProperty("--app-vvh", Math.round(height) + "px");
    root.style.setProperty("--x-vv-bottom-gap", gap + "px");
  }

  function hintDismissed() {
    try { return sessionStorage.getItem(HINT_KEY) === "1"; } catch (e) { return false; }
  }

  function copy() {
    if (window.MyBiasI18n && typeof window.MyBiasI18n.t === "function") {
      return window.MyBiasI18n.t("auth.xSafariHint");
    }
    return "Safariで開くとログインが維持されます";
  }

  function closeLabel() {
    if (window.MyBiasI18n && typeof window.MyBiasI18n.t === "function") {
      return window.MyBiasI18n.t("common.close");
    }
    return "閉じる";
  }

  function ensureHint() {
    var bar = document.getElementById("x-safari-hint");
    if (bar) return bar;
    bar = document.createElement("div");
    bar.id = "x-safari-hint";
    bar.hidden = true;
    bar.setAttribute("role", "status");
    bar.innerHTML = '<p></p><button type="button" aria-label=""></button>';
    bar.querySelector("button").textContent = "×";
    bar.querySelector("button").addEventListener("click", function () {
      try { sessionStorage.setItem(HINT_KEY, "1"); } catch (e) {}
      renderHint();
    });
    document.body.appendChild(bar);
    return bar;
  }

  function renderHint() {
    var splash = document.documentElement.classList.contains("app-splash-playing")
      || document.body.classList.contains("app-splash-playing");
    var show = authKnown && !signedIn && !window.currentUser && !hintDismissed() && !splash;
    var bar = ensureHint();
    bar.querySelector("p").textContent = copy();
    bar.querySelector("button").setAttribute("aria-label", closeLabel());
    bar.hidden = !show;
    root.classList.toggle("x-safari-hint-open", show);
  }

  function markAuth(user) {
    authKnown = true;
    signedIn = !!user;
    renderHint();
  }

  syncViewport();
  window.addEventListener("resize", syncViewport);
  window.addEventListener("orientationchange", syncViewport);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewport);
    window.visualViewport.addEventListener("scroll", syncViewport);
  }

  window.addEventListener("kpop-auth-gate-passed", function (event) {
    var reason = event && event.detail ? event.detail.reason : "";
    markAuth(reason === "login" || !!window.currentUser);
  });
  window.addEventListener("app-splash-finished", renderHint);
  window.addEventListener("i18n-changed", renderHint);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderHint);
  } else {
    renderHint();
  }

  var tries = 0;
  var timer = setInterval(function () {
    tries += 1;
    if (window.currentUser) {
      markAuth(window.currentUser);
      clearInterval(timer);
      return;
    }
    if (tries > 50) {
      clearInterval(timer);
      if (!authKnown) markAuth(window.currentUser || null);
    }
  }, 200);
})();
