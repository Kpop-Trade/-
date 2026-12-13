  // エラーを赤い文字で画面に大きく表示する
  window.onerror = function(message, source, lineno, colno, error) {
    const errorDiv = document.createElement('div');
    if (!location.search.includes("debug=1")) return;
      errorDiv.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      background: #ff0000;
      color: white;
      padding: 16px;
      font-size: 15px;
      font-weight: bold;
      z-index: 999999;
      white-space: pre-wrap;
      font-family: monospace;
      line-height: 1.4;
    `;
    errorDiv.innerText = `【エラー発生】\n${message}\n\nファイル: ${source}\n行: ${lineno}  列: ${colno}`;
    document.body.prepend(errorDiv);
    return false;
  };

  window.addEventListener('unhandledrejection', function(event) {
    const errorDiv = document.createElement('div');
    if (!location.search.includes("debug=1")) return;
      errorDiv.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      background: #cc0000;
      color: white;
      padding: 16px;
      font-size: 15px;
      font-weight: bold;
      z-index: 999999;
      white-space: pre-wrap;
      font-family: monospace;
    `;
    errorDiv.innerText = `【Promiseエラー】\n${event.reason}`;
    document.body.prepend(errorDiv);
  });

  window.openAutoGoModal = function(poolId) {
    var page = document.getElementById("autogo-modal");
    if (!page) {
      if (typeof showToast === "function") {
        showToast("Auto-GOの画面が見つかりませんでした", "error");
      }
      return;
    }
    var termsConsent = document.getElementById("autog-terms-checkbox");
    if (termsConsent) termsConsent.checked = false;
    window.toggleAutoGoRulesConsent?.();
    var content = document.getElementById("main-content");
    if (content && page.parentElement !== content) {
      content.appendChild(page);
    }
    if (typeof window.switchTab === "function") window.switchTab("autogo");
    else page.classList.remove("hidden");
    if (poolId) window.__pendingAutoGoPoolId = poolId;

    // キャッシュ済みなら即描画（待ち時間を短縮）
    if (typeof window.__renderAutoGoCached === "function") {
      try { window.__renderAutoGoCached(); } catch (e) {}
    } else {
      var title = document.getElementById("ag-pool-title");
      var desc = document.getElementById("ag-pool-desc");
      if (title && (!title.textContent || title.textContent === "Auto-GO")) {
        title.textContent = "読み込み中...";
      }
      if (desc) desc.textContent = "プール情報を取得しています";
    }

    var attempts = 0;
    var loadPools = function() {
      attempts += 1;
      if (typeof window.__loadAutoGoPools === "function") {
        var run = function(left) {
          Promise.resolve(window.__loadAutoGoPools({ force: false })).then(function() {
            if (typeof window.__renderAutoGoCached === "function") {
              try { window.__renderAutoGoCached(); } catch (e) {}
            }
          }).catch(function(error) {
            if (left > 0) {
              setTimeout(function() { run(left - 1); }, 500);
              return;
            }
            var restored = false;
            if (typeof window.__renderAutoGoCached === "function") {
              try { restored = window.__renderAutoGoCached() === true; } catch (e) {}
            }
            if (restored || window.__agCurrentEntryData) {
              if (typeof showToast === "function") {
                showToast("一部の情報を再取得できませんでした。参加中の画面はそのまま使えます", "error");
              }
              return;
            }
            var message = error && error.message ? error.message : "読み込めませんでした";
            var titleEl = document.getElementById("ag-pool-title");
            var descEl = document.getElementById("ag-pool-desc");
            if (titleEl) titleEl.textContent = "Auto-GOを開けませんでした";
            if (descEl) {
              descEl.textContent = message;
              descEl.classList.remove("hidden");
            }
            if (typeof showToast === "function") {
              showToast("Auto-GOの読み込みに失敗しました: " + message, "error");
            }
          });
        };
        run(2);
        return;
      }
      if (attempts < 40) {
        setTimeout(loadPools, 100);
      } else if (typeof showToast === "function") {
        showToast("Auto-GOの準備に時間がかかっています。再読み込みしてください", "error");
      }
    };
    loadPools();
  };
  window.closeAutoGoModal = function() {
    var page = document.getElementById("autogo-modal");
    if (!page) return;
    try {
      sessionStorage.removeItem("ag_pending_pool_after_login");
      sessionStorage.removeItem("ag_pending_tab_autogo");
      sessionStorage.removeItem("ag_return_after_login");
    } catch (error) {}
    window.__agActivePoolId = "";
    if (typeof window.switchTab === "function") window.switchTab("home");
    else page.classList.add("hidden");
  };
  // ホームヒーローの CTA は auto-go-home-hero.js がプール単位でバインドする
