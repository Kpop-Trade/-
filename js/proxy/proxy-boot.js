/**
 * Proxy service bootstrap — loads modules from same origin
 */
(function () {
  "use strict";
  var v = "20261221-proxy1";
  function load(src) {
    return new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = src;
      el.onload = resolve;
      el.onerror = reject;
      document.head.appendChild(el);
    });
  }
  function css(href) {
    if (document.getElementById("proxy-service-css")) return;
    var l = document.createElement("link");
    l.id = "proxy-service-css";
    l.rel = "stylesheet";
    l.href = href;
    document.head.appendChild(l);
  }
  css("./css/proxy-service.css?v=" + v);
  var chain = Promise.resolve();
  ["proxy-service-config.js", "proxy-geo.js", "proxy-deals.js", "proxy-ui.js"].forEach(function (f) {
    chain = chain.then(function () { return load("./js/proxy/" + f + "?v=" + v); });
  });
  chain.catch(function (e) { console.warn("[proxy] load failed", e); });
})();
