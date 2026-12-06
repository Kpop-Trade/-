(function () {
  let hubTab = "cards";
  let mounted = false;

  function byId(id) {
    return document.getElementById(id);
  }

  function readPreferredTab() {
    if (window.__binderHubPreferredTab === "cards" || window.__binderHubPreferredTab === "binder") {
      const tab = window.__binderHubPreferredTab;
      window.__binderHubPreferredTab = null;
      return tab;
    }
    try {
      const saved = localStorage.getItem("mybias_binder_hub_tab");
      if (saved === "cards" || saved === "binder") return saved;
    } catch (_) {}
    return "cards";
  }

  function persistTab(tab) {
    try { localStorage.setItem("mybias_binder_hub_tab", tab); } catch (_) {}
  }

  function mountPanels() {
    const cardsPanel = byId("binder-hub-cards-panel");
    const binderPanel = byId("binder-hub-binder-panel");
    const mycards = byId("mycards-section");
    const binder = byId("digital-binder-page");
    if (cardsPanel && mycards && mycards.parentElement !== cardsPanel) {
      cardsPanel.appendChild(mycards);
    }
    if (mycards) mycards.classList.add("is-hub-panel");
    if (binderPanel && binder && binder.parentElement !== binderPanel) {
      binderPanel.appendChild(binder);
    }
    if (binder) binder.classList.add("is-hub-panel");
    mounted = true;
  }

  function setTabButtons(tab) {
    const cardsBtn = byId("binder-hub-tab-cards");
    const binderBtn = byId("binder-hub-tab-binder");
    if (cardsBtn) {
      const on = tab === "cards";
      cardsBtn.setAttribute("aria-selected", on ? "true" : "false");
      cardsBtn.classList.toggle("is-active", on);
    }
    if (binderBtn) {
      const on = tab === "binder";
      binderBtn.setAttribute("aria-selected", on ? "true" : "false");
      binderBtn.classList.toggle("is-active", on);
    }
  }

  function showGuestCardsPrompt(show) {
    let el = byId("binder-hub-cards-guest");
    if (!show) {
      if (el) el.classList.add("hidden");
      return;
    }
    if (!el) {
      const panel = byId("binder-hub-cards-panel");
      if (!panel) return;
      el = document.createElement("div");
      el.id = "binder-hub-cards-guest";
      el.className = "binder-hub-guest";
      el.innerHTML = `
        <strong>ログインするとトレカ一覧を使えます</strong>
        <p>所持管理・画像検索・共有はこのページの「トレカ一覧」から開けます。</p>
        <button type="button" onclick="login()">ログイン</button>`;
      panel.appendChild(el);
    }
    el.classList.remove("hidden");
  }

  function activateCardsPanel() {
    const cardsPanel = byId("binder-hub-cards-panel");
    const binderPanel = byId("binder-hub-binder-panel");
    const mycards = byId("mycards-section");
    const binder = byId("digital-binder-page");
    if (cardsPanel) cardsPanel.classList.remove("hidden");
    if (binderPanel) binderPanel.classList.add("hidden");
    if (binder) {
      binder.classList.add("hidden");
      binder.setAttribute("aria-hidden", "true");
    }
    const loggedIn = Boolean(window.currentUser);
    showGuestCardsPrompt(!loggedIn);
    if (!mycards) return;
    if (!loggedIn) {
      mycards.classList.add("hidden");
      mycards.setAttribute("aria-hidden", "true");
      return;
    }
    mycards.classList.remove("hidden");
    mycards.setAttribute("aria-hidden", "false");
    const heading = byId("mycards-heading");
    if (heading) heading.textContent = "トレカ一覧";
    if (typeof window.openMyCardsPage === "function") {
      try { window.openMyCardsPage(); } catch (error) { console.warn("Myトレカ表示に失敗:", error); }
    } else if (typeof window.refreshMyCardsView === "function") {
      window.refreshMyCardsView();
    }
  }

  function activateBinderPanel() {
    const cardsPanel = byId("binder-hub-cards-panel");
    const binderPanel = byId("binder-hub-binder-panel");
    const mycards = byId("mycards-section");
    const binder = byId("digital-binder-page");
    if (cardsPanel) cardsPanel.classList.add("hidden");
    if (binderPanel) binderPanel.classList.remove("hidden");
    showGuestCardsPrompt(false);
    if (mycards) {
      mycards.classList.add("hidden");
      mycards.setAttribute("aria-hidden", "true");
    }
    // タブに戻ったときは必ず再表示（debounceやhidden残りで消えたように見えるのを防ぐ）
    if (binder) {
      if (binderPanel && binder.parentElement !== binderPanel) binderPanel.appendChild(binder);
      binder.classList.add("is-hub-panel");
      binder.classList.remove("hidden");
      binder.setAttribute("aria-hidden", "false");
    }
    if (typeof window.openDigitalBinderPage === "function") {
      window.openDigitalBinderPage({ embedded: true });
    }
  }

  window.setBinderHubTab = function (tab) {
    hubTab = tab === "binder" ? "binder" : "cards";
    mountPanels();
    setTabButtons(hubTab);
    persistTab(hubTab);
    if (hubTab === "binder") activateBinderPanel();
    else activateCardsPanel();
    if (typeof window.updateTopStatusBarColor === "function") window.updateTopStatusBarColor();
  };

  window.openBinderHub = function (preferredTab) {
    const hub = byId("binder-hub-section");
    if (!hub) return;
    hub.classList.remove("hidden");
    mountPanels();
    const tab = preferredTab || readPreferredTab();
    window.setBinderHubTab(tab);
  };

  window.closeBinderHubContent = function () {
    const mycards = byId("mycards-section");
    if (mycards) {
      mycards.classList.add("hidden");
      mycards.setAttribute("aria-hidden", "true");
    }
    showGuestCardsPrompt(false);
    if (typeof window.closeDigitalBinderPage === "function") {
      window.closeDigitalBinderPage({ fromTabSwitch: true });
    }
  };

  window.getBinderHubTab = function () { return hubTab; };
})();
