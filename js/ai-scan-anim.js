(function(){
  function setScanEffect(active) {
    // AI検索モーダル・プレビュー・myトレカ検索内の画像コンテナを対象にする
    const selectors = [
      "#ai-search-preview-wrap",
      "#ai-search-modal img",
      "#mycard-ai-preview",
      "#post-ai-preview",
      "#similar-cards-suggest",
      "#mycards-image-search-result",
      "[id*=\"ai-search\"] img",
      "[id*=\"search-preview\"]"
    ];
    const targets = new Set();
    selectors.forEach(sel => {
      document.querySelectorAll(sel).forEach(el => {
        if (!el.offsetParent) return;
        const wrap = el.tagName === "IMG" ? el.parentElement : el;
        if (wrap && wrap.offsetWidth >= 60 && wrap.offsetHeight >= 60) {
          targets.add(wrap);
        }
      });
    });

    targets.forEach(wrap => {
      if (active) {
        wrap.classList.add("ai-scanning-wrap");
        if (!wrap.querySelector(".ai-scan-badge")) {
          const b = document.createElement("div");
          b.className = "ai-scan-badge";
          b.textContent = "✨ AI SCANNING...";
          wrap.appendChild(b);
        }
      } else {
        wrap.classList.remove("ai-scanning-wrap");
        const b = wrap.querySelector(".ai-scan-badge");
        if (b) b.remove();
      }
    });
  }

  window.setAiScanEffect = setScanEffect;

  function isAiBusy() {
    // body.innerText 全走査はメインスレッドを塞ぐので、ステータス表示要素だけ見る
    const ids = ["similar-cards-suggest", "mycards-image-search-result", "ai-search-status", "kp-loading-status"];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains("hidden")) continue;
      const text = el.textContent || "";
      if (/(AI検索中|AI解析中|AI認識中|画像解析中|照合中|スキャン中|Searching|Analyzing|準備中|解析中)/i.test(text)) {
        return true;
      }
    }
    return !!document.querySelector(".kp-loading-active, .ai-scanning-wrap");
  }

  let lastBusy = false;
  setInterval(() => {
    const busy = isAiBusy();
    if (busy === lastBusy) return;
    lastBusy = busy;
    setScanEffect(busy);
  }, 800);
})();
