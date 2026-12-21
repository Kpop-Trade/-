(function(){
  var parts = 5;
  var i = 0, acc = "";
  function next() {
    if (i >= parts) {
      var bin = atob(acc);
      var bytes = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
      var code = new TextDecoder().decode(bytes);
      (0, eval)(code);
      return;
    }
    fetch("./js/proxy/proxy-ui.b64." + i + "?v=20261221-proxy1").then(function(r){return r.text()}).then(function(t){ acc += t; i++; next(); });
  }
  next();
})();
