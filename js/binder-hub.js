(function () {
  let hubTab = "cards";
  let mounted = false;

  function byId(id) {
    return document.getElementById(id);
  }

  function readPreferredTab() {
    const allowed = ["cards", "binder", "collection", "owned"];
    if (allowed.includes(window.__binderHubPreferredTab)) {
      const tab = window.__binderHubPreferredTab;
      window.__binderHubPreferredTab = null;
      return tab;
    }
    try {
      const saved = localStorage.getItem("mybias_binder_hub_tab");
      if (allowed.includes(saved)) return saved;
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
    ["cards", "binder", "collection", "owned"].forEach((key) => {
      const button = byId("binder-hub-tab-" + key);
      if (!button) return;
      const on = tab === key;
      button.setAttribute("aria-selected", on ? "true" : "false");
      button.classList.toggle("is-active", on);
    });
  }

  function showGuestCardsPrompt(show) {
    // ゲストでもグループ→アルバム→メンバー導線は開く（詳細のみモザイク）。旧プロンプトは出さない。
    const el = byId("binder-hub-cards-guest");
    if (el) el.classList.add("hidden");
    void show;
  }

  function hideCollection() {
    const panel = byId("binder-hub-collection-panel");
    const collections = byId("collections-section");
    if (panel) panel.classList.add("hidden");
    if (collections) collections.classList.add("hidden");
  }

  function activateCardsPanel() {
    const cardsPanel = byId("binder-hub-cards-panel");
    const binderPanel = byId("binder-hub-binder-panel");
    const ownedPanel = byId("binder-hub-owned-panel");
    const mycards = byId("mycards-section");
    const binder = byId("digital-binder-page");
    hideCollection();
    if (cardsPanel) cardsPanel.classList.remove("hidden");
    if (binderPanel) binderPanel.classList.add("hidden");
    if (ownedPanel) ownedPanel.classList.add("hidden");
    if (binder) {
      binder.classList.add("hidden");
      binder.setAttribute("aria-hidden", "true");
    }
    showGuestCardsPrompt(false);
    if (!mycards) return;
    mycards.classList.remove("hidden");
    mycards.setAttribute("aria-hidden", "false");
    const heading = byId("mycards-heading");
    if (heading) heading.textContent = "トレカ一覧";
    if (typeof window.openMyCardsPage === "function") {
      try { window.openMyCardsPage(); } catch (error) { console.warn("Myトレカ表示に失敗:", error); }
    } else if (typeof window.refreshMyCardsView === "function") {
      window.refreshMyCardsView();
    }
    if (typeof window.syncMyCardsGuestLoginGate === "function") {
      try { window.syncMyCardsGuestLoginGate(); } catch (_) {}
    }
  }

  function activateBinderPanel() {
    const cardsPanel = byId("binder-hub-cards-panel");
    const binderPanel = byId("binder-hub-binder-panel");
    const ownedPanel = byId("binder-hub-owned-panel");
    const mycards = byId("mycards-section");
    const binder = byId("digital-binder-page");
    hideCollection();
    if (cardsPanel) cardsPanel.classList.add("hidden");
    if (binderPanel) binderPanel.classList.remove("hidden");
    if (ownedPanel) ownedPanel.classList.add("hidden");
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

  function activateCollectionPanel() {
    const cardsPanel = byId("binder-hub-cards-panel");
    const binderPanel = byId("binder-hub-binder-panel");
    const collectionPanel = byId("binder-hub-collection-panel");
    const ownedPanel = byId("binder-hub-owned-panel");
    const mycards = byId("mycards-section");
    const binder = byId("digital-binder-page");
    const collections = byId("collections-section");
    if (cardsPanel) cardsPanel.classList.add("hidden");
    if (binderPanel) binderPanel.classList.add("hidden");
    if (ownedPanel) ownedPanel.classList.add("hidden");
    if (collectionPanel) collectionPanel.classList.remove("hidden");
    if (mycards) {
      mycards.classList.add("hidden");
      mycards.setAttribute("aria-hidden", "true");
    }
    if (binder) {
      binder.classList.add("hidden");
      binder.setAttribute("aria-hidden", "true");
    }
    showGuestCardsPrompt(false);
    if (collections && collectionPanel && collections.parentElement !== collectionPanel) {
      collectionPanel.appendChild(collections);
    }
    if (collections) {
      collections.classList.add("is-hub-embedded");
      collections.classList.remove("hidden");
    }
    if (typeof window.renderCollectionsPage === "function") {
      try { window.renderCollectionsPage(); } catch (error) { console.warn("コレクション表示に失敗:", error); }
    }
  }

  function activateOwnedPanel() {
    const cardsPanel = byId("binder-hub-cards-panel");
    const binderPanel = byId("binder-hub-binder-panel");
    const collectionPanel = byId("binder-hub-collection-panel");
    const ownedPanel = byId("binder-hub-owned-panel");
    const mycards = byId("mycards-section");
    const binder = byId("digital-binder-page");
    const collections = byId("collections-section");
    hideCollection();
    if (cardsPanel) cardsPanel.classList.add("hidden");
    if (binderPanel) binderPanel.classList.add("hidden");
    if (collectionPanel) collectionPanel.classList.add("hidden");
    if (ownedPanel) ownedPanel.classList.remove("hidden");
    if (mycards) {
      mycards.classList.add("hidden");
      mycards.setAttribute("aria-hidden", "true");
    }
    if (binder) {
      binder.classList.add("hidden");
      binder.setAttribute("aria-hidden", "true");
    }
    if (collections) collections.classList.add("hidden");
    showGuestCardsPrompt(false);
    if (typeof window.openOwnedBinderV2 === "function") {
      window.openOwnedBinderV2();
    }
  }

  window.setBinderHubTab = function (tab) {
    hubTab = ["binder", "collection", "owned"].includes(tab) ? tab : "cards";
    mountPanels();
    setTabButtons(hubTab);
    persistTab(hubTab);
    if (hubTab === "binder") activateBinderPanel();
    else if (hubTab === "collection") activateCollectionPanel();
    else if (hubTab === "owned") activateOwnedPanel();
    else activateCardsPanel();
    const binderTab = hubTab === "binder" || hubTab === "owned";
    document.documentElement.classList.toggle("binder-hub-binder-tab", binderTab);
    document.body.classList.toggle("binder-hub-binder-tab", binderTab);
    if (binderTab) {
      window.scrollTo(0, 0);
      document.body.scrollTop = 0;
      document.documentElement.scrollTop = 0;
      const main = document.getElementById("main-content");
      if (main) main.scrollTop = 0;
    }
    if (typeof window.updateTopStatusBarColor === "function") window.updateTopStatusBarColor();
    const glassRoot = byId("binder-hub-glass-root");
    if (glassRoot) {
      glassRoot.querySelectorAll("[data-glass-host]").forEach((host) => {
        host.dispatchEvent(new Event("glass-measure"));
      });
    }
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
    const ownedPanel = byId("binder-hub-owned-panel");
    if (mycards) {
      mycards.classList.add("hidden");
      mycards.setAttribute("aria-hidden", "true");
    }
    if (ownedPanel) ownedPanel.classList.add("hidden");
    hideCollection();
    showGuestCardsPrompt(false);
    if (typeof window.closeDigitalBinderPage === "function") {
      window.closeDigitalBinderPage({ fromTabSwitch: true });
    }
  };

  window.getBinderHubTab = function () { return hubTab; };

  function resetBinderTabScroll() {
    if (!document.body.classList.contains("binder-hub-binder-tab")) return;
    if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
    if (document.body.scrollTop) document.body.scrollTop = 0;
    if (document.documentElement.scrollTop) document.documentElement.scrollTop = 0;
    const main = document.getElementById("main-content");
    if (main && main.scrollTop) main.scrollTop = 0;
  }

  document.addEventListener("scroll", resetBinderTabScroll, { passive: true, capture: true });

  window.openBinderScanSheet = function () {
    if (document.querySelector("#binder-hub-glass-root [data-glass-host]")) return;
    const existing = byId("binder-scan-sheet-fallback");
    if (existing) {
      existing.hidden = false;
      return;
    }
    const sheet = document.createElement("div");
    sheet.id = "binder-scan-sheet-fallback";
    sheet.className = "binder-scan-sheet";
    sheet.innerHTML = `
      <button type="button" class="binder-scan-sheet-backdrop" aria-label="閉じる"></button>
      <div class="binder-scan-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="binder-scan-sheet-fallback-title">
        <div class="binder-scan-sheet-grabber" aria-hidden="true"></div>
        <h2 id="binder-scan-sheet-fallback-title">トレカをスキャン</h2>
        <button type="button" class="binder-scan-sheet-row" data-scan-action="guide">
          <span class="binder-scan-sheet-icon is-scan">
            <svg class="card-scan-icon" viewBox="0 0 28 28" width="28" height="28" fill="none" aria-hidden="true"><g class="card-scan-brackets" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.2 9.2V5.6A1.4 1.4 0 0 1 5.6 4.2H9.2"/><path d="M18.8 4.2H22.4A1.4 1.4 0 0 1 23.8 5.6V9.2"/><path d="M23.8 18.8V22.4A1.4 1.4 0 0 1 22.4 23.8H18.8"/><path d="M9.2 23.8H5.6A1.4 1.4 0 0 1 4.2 22.4V18.8"/></g><rect x="9.1" y="6.4" width="9.8" height="15.2" rx="1.3" stroke="currentColor" stroke-width="1.45"/><g class="card-scan-line"><path d="M8.2 14h11.6" stroke="#EC4899" stroke-width="1.5" stroke-linecap="round"/></g></svg>
          </span>
          <span>ガイド枠で撮影</span>
        </button>
        <button type="button" class="binder-scan-sheet-row" data-scan-action="album">
          <span class="binder-scan-sheet-icon">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path stroke-linecap="round" stroke-linejoin="round" d="m7.5 15 3.1-3.4 2.4 2.5 2.2-2.6 3.3 3.5"/><circle cx="9" cy="9.2" r="1.15" fill="currentColor" stroke="none"/></svg>
          </span>
          <span>アルバムから選ぶ</span>
        </button>
      </div>`;
    const close = () => { sheet.hidden = true; };
    sheet.querySelector(".binder-scan-sheet-backdrop")?.addEventListener("click", close);
    sheet.querySelector("[data-scan-action='guide']")?.addEventListener("click", () => {
      close();
      window.setBinderHubTab?.("cards");
      window.setTimeout(() => window.openSingleGuideCam?.("mycards"), 40);
    });
    sheet.querySelector("[data-scan-action='album']")?.addEventListener("click", () => {
      close();
      window.setBinderHubTab?.("cards");
      window.setTimeout(() => byId("mycards-image-search-input")?.click(), 40);
    });
    document.body.appendChild(sheet);
  };
})();
