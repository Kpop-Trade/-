(function () {
  // Overlay listing modals (post/serial/group) stay out of this list on purpose:
  // liquid-glass forces transform:none on .modal-backdrop, so the slide close
  // path only re-shows an empty shell over the sell tab instead of animating.
  const PAGE_IDS = [
    "detail-modal",
    "user-profile-modal",
    "trades-modal",
    "room-modal",
    "digital-binder-page",
    "mycards-section",
    "notifications-modal",
    "todo-modal",
    "search-page",
    "account-settings-page",
    "address-book-page",
    "address-editor-page"
  ];
  const DURATION_MS = 280;
  const REDUCED_MS = 1;
  const EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
  const reduceMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const durationMs = () => (reduceMotion() ? REDUCED_MS : DURATION_MS);
  const states = new Map();
  const stack = [];

  if (window.KPPageTransitions) return;

  const style = document.createElement("style");
  style.id = "kp-ios-page-transition-style";
  style.textContent = `
    .kp-ios-transition-layer {
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
    }
    .kp-ios-transition-layer.is-dragging,
    .kp-ios-transition-layer.is-sliding {
      will-change: transform;
    }
    .kp-ios-transition-layer.is-dragging {
      transition: none !important;
    }
  `;
  document.head.appendChild(style);

  function isVisible(el) {
    return !!el &&
      !el.classList.contains("hidden") &&
      el.style.display !== "none";
  }

  function stateFor(el) {
    let state = states.get(el.id);
    if (!state) {
      state = {
        el,
        visible: isVisible(el),
        closing: false,
        opening: false,
        hideWithDisplay: false,
        displayBeforeClose: "",
        closeTimer: 0,
        profileVisible: el.classList.contains("profile-visible"),
        underlay: null
      };
      states.set(el.id, state);
    }
    return state;
  }

  function getPage(id) {
    return document.getElementById(id);
  }

  function getParentPage(excludingId) {
    for (let i = stack.length - 1; i >= 0; i--) {
      const id = stack[i];
      if (id === excludingId) continue;
      const page = getPage(id);
      const state = page && stateFor(page);
      if (page && state && state.visible && !state.closing && isVisible(page)) {
        return page;
      }
    }
    return null;
  }

  function setTransition(el, enabled) {
    if (!el) return;
    el.classList.add("kp-ios-transition-layer");
    el.classList.toggle("is-sliding", !!enabled);
    if (!enabled) el.classList.add("is-dragging");
    else el.classList.remove("is-dragging");
    el.style.setProperty(
      "transition",
      enabled ? `transform ${durationMs() / 1000}s ${EASING}` : "none",
      "important"
    );
  }

  function clearMotionHints(el) {
    if (!el) return;
    el.classList.remove("is-dragging", "is-sliding");
    el.style.removeProperty("transition");
  }

  function setPagePosition(el, x, transition) {
    setTransition(el, transition);
    const value = /px|%$/.test(String(x)) ? x : `${x}px`;
    el.style.setProperty("transform", `translate3d(${value}, 0, 0)`, "important");
  }

  function baseLayers() {
    return [
      document.getElementById("main-content"),
      document.getElementById("home-present-banner"),
      document.querySelector("header.kp-market-header"),
      document.getElementById("kpop-bottom-nav")
    ].filter(Boolean);
  }

  function setUnderlayPosition(state, position, transition) {
    const underlay = state.underlay;
    if (!underlay) return;
    if (underlay.type === "page") {
      setPagePosition(underlay.el, position, transition);
      return;
    }
    underlay.elements.forEach((entry) => {
      setTransition(entry.el, transition);
      entry.el.style.transform = position === "0%"
        ? (entry.transform || "translate3d(0, 0, 0)")
        : "translate3d(-18%, 0, 0)";
      if (position === "0%") {
        window.setTimeout(() => {
          if (entry.el.style.transform === entry.transform) {
            clearMotionHints(entry.el);
            entry.el.style.transition = entry.transition;
          }
        }, durationMs() + 20);
      }
    });
  }

  function prepareUnderlay(state) {
    const parentPage = getParentPage(state.el.id);
    if (parentPage) {
      state.underlay = { type: "page", el: parentPage };
      setPagePosition(parentPage, "-18%", true);
      return;
    }
    state.underlay = null;
  }

  function restoreUnderlay(state, transition) {
    setUnderlayPosition(state, "0%", transition);
  }

  function openPage(el) {
    const state = stateFor(el);
    clearTimeout(state.closeTimer);
    state.closing = false;
    state.opening = true;
    state.visible = true;
    state.hideWithDisplay = false;
    state.displayBeforeClose = el.style.display === "none" ? "" : el.style.display;
    el.classList.add("kp-ios-transition-layer");
    if (el.id === "todo-modal" && el.style.display === "none") {
      el.style.display = "flex";
    }
    state.underlay = null;
    prepareUnderlay(state);
    const existingIndex = stack.indexOf(el.id);
    if (existingIndex !== -1) stack.splice(existingIndex, 1);
    stack.push(el.id);
    setPagePosition(el, "100%", false);
    void el.offsetWidth;
    requestAnimationFrame(() => {
      if (state.closing || !isVisible(el)) return;
      setPagePosition(el, "0%", true);
      window.setTimeout(() => {
        state.opening = false;
        if (!state.closing) clearMotionHints(el);
      }, durationMs() + 40);
    });
  }

  function finishClose(el, state) {
    state.visible = false;
    state.closing = false;
    state.opening = false;
    if (state.hideWithDisplay) el.style.display = "none";
    el.classList.add("hidden");
    el.style.setProperty("transform", "translate3d(100%, 0, 0)", "important");
    clearMotionHints(el);
    const index = stack.lastIndexOf(el.id);
    if (index !== -1) stack.splice(index, 1);
    state.underlay = null;
  }

  function closePage(el, hideWithDisplay) {
    const state = stateFor(el);
    if (state.closing || !state.visible) return;
    state.closing = true;
    state.opening = false;
    state.hideWithDisplay = !!hideWithDisplay;
    if (el.id === "todo-modal" && el.style.display !== "none") {
      state.hideWithDisplay = true;
      state.displayBeforeClose = el.style.display;
    }
    if (el.classList.contains("hidden")) el.classList.remove("hidden");
    if (state.hideWithDisplay && el.style.display === "none") {
      el.style.display = state.displayBeforeClose || "flex";
    }
    restoreUnderlay(state, true);
    setPagePosition(el, "100%", true);
    clearTimeout(state.closeTimer);
    state.closeTimer = window.setTimeout(() => finishClose(el, state), durationMs() + 20);
  }

  function markVisibleWithoutSlide(el) {
    const state = stateFor(el);
    clearTimeout(state.closeTimer);
    state.closing = false;
    state.opening = false;
    state.visible = true;
    state.hideWithDisplay = false;
    el.classList.add("kp-ios-transition-layer");
    const existingIndex = stack.indexOf(el.id);
    if (existingIndex !== -1) stack.splice(existingIndex, 1);
    stack.push(el.id);
    // Keep the page where the app left it. Re-sliding from 100% after a
    // custom open/close animation (detail swipe) causes a one-frame flash.
    setPagePosition(el, "0%", false);
    state.underlay = null;
    // Detail uses its own hero/swipe animation. Do not shift the parent
    // page (e.g. search) by -18% — that left the search UI stuck sideways
    // under a lower z-index detail sheet.
    const parentPage = getParentPage(el.id);
    if (parentPage) {
      state.underlay = { type: "page", el: parentPage };
      setPagePosition(parentPage, "0%", false);
    }
  }

  function finalizeHiddenPage(el) {
    const state = stateFor(el);
    clearTimeout(state.closeTimer);
    restoreUnderlay(state, false);
    finishClose(el, state);
  }

  function syncPage(el) {
    if (!el || !PAGE_IDS.includes(el.id)) return;
    const state = stateFor(el);
    const visible = isVisible(el);
    const profileVisible = el.classList.contains("profile-visible");

    if (window.__kpGestureActive) return;
    if (state.closing) {
      if (visible && profileVisible && el.id === "user-profile-modal") {
        clearTimeout(state.closeTimer);
        state.closing = false;
        state.opening = false;
        state.visible = true;
        const existingIndex = stack.indexOf(el.id);
        if (existingIndex !== -1) stack.splice(existingIndex, 1);
        stack.push(el.id);
        setPagePosition(el, "0%", false);
      }
      state.profileVisible = profileVisible;
      return;
    }
    if (visible && !state.visible) {
      // detail-modal has its own hero/swipe animation in nav-glass.js.
      if (el.id === "detail-modal") markVisibleWithoutSlide(el);
      else openPage(el);
    } else if (!visible && state.visible) {
      // detail-modal already ran its own swipe/close animation in nav-glass.js.
      // Un-hiding it here to re-animate causes a one-frame flash of the post.
      if (el.id === "detail-modal") {
        finalizeHiddenPage(el);
      } else {
        closePage(el, el.style.display === "none");
      }
    } else if (
      visible &&
      el.id === "user-profile-modal" &&
      state.profileVisible &&
      !profileVisible
    ) {
      closePage(el, false);
    }
    state.profileVisible = profileVisible;
  }

  function closeAction(el) {
    const actionNames = {
      "detail-modal": "closeDetailModal",
      "user-profile-modal": "closeUserProfileModal",
      "trades-modal": "closeTradesModal",
      "room-modal": "closeRoom",
      "profile-modal": "closeProfileModal",
      "digital-binder-page": "closeDigitalBinderPage",
      "mycards-section": "closeMyCardsModal",
      "venue-exchange-modal": "closeVenueExchange",
      "notifications-modal": "closeNotificationsModal",
      "todo-modal": "closeTodoModal",
      "search-page": "closeSearchPage",
      "account-settings-page": "closeAccountSettings",
      "address-book-page": "closeAddressBook",
      "address-editor-page": "closeAddressEditor"
    };
    const action = window[actionNames[el.id]];
    if (typeof action === "function") action();
    else el.classList.add("hidden");
  }

  function activeTopPage() {
    for (let i = stack.length - 1; i >= 0; i--) {
      const el = getPage(stack[i]);
      const state = el && stateFor(el);
      if (el && state && state.visible && !state.closing && isVisible(el)) return el;
    }
    return null;
  }

  let gesture = null;
  let gestureFrame = 0;
  const EDGE_START_PX = 28;
  document.addEventListener("touchstart", (event) => {
    if (!event.touches || event.touches.length !== 1) return;
    const page = activeTopPage();
    if (!page || page.id === "detail-modal") return;
    const target = event.target;
    if (target.closest?.("input, textarea, select, [data-carousel], [data-no-page-swipe]")) return;
    const touch = event.touches[0];
    if (touch.clientX > EDGE_START_PX) return;
    gesture = {
      page,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastAt: performance.now(),
      velocity: 0,
      width: Math.max(1, window.innerWidth),
      dx: 0,
      isSwiping: false
    };
  }, { passive: true });

  document.addEventListener("touchmove", (event) => {
    if (!gesture || !event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - gesture.startX;
    const dy = touch.clientY - gesture.startY;
    if (dx <= 0) return;
    if (!gesture.isSwiping) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > dx) {
        gesture = null;
        return;
      }
      if (dx < 10 || dx <= Math.abs(dy) * 1.35) return;
      gesture.isSwiping = true;
      window.__kpGestureActive = true;
      gesture.page.classList.add("is-dragging");
      setTransition(gesture.page, false);
      const state = stateFor(gesture.page);
      if (!state.underlay) prepareUnderlay(state);
      if (state.underlay?.type === "page") setTransition(state.underlay.el, false);
    }
    const now = performance.now();
    const elapsed = Math.max(1, now - gesture.lastAt);
    gesture.velocity = (touch.clientX - gesture.lastX) / elapsed;
    gesture.lastX = touch.clientX;
    gesture.lastAt = now;
    gesture.dx = dx;
    if (event.cancelable) event.preventDefault();
    if (gestureFrame) return;
    gestureFrame = requestAnimationFrame(() => {
      gestureFrame = 0;
      if (!gesture || !gesture.isSwiping) return;
      const state = stateFor(gesture.page);
      setPagePosition(gesture.page, `${gesture.dx}px`, false);
      if (state.underlay?.type === "page") {
        const progress = Math.min(gesture.dx / gesture.width, 1);
        setPagePosition(state.underlay.el, `${-18 + progress * 18}%`, false);
      }
    });
  }, { passive: false });

  function finishGesture(event) {
    if (gestureFrame) {
      cancelAnimationFrame(gestureFrame);
      gestureFrame = 0;
    }
    if (!gesture) return;
    const current = gesture;
    gesture = null;
    window.__kpGestureActive = false;
    const { page, dx, isSwiping, velocity, width } = current;
    page.classList.remove("is-dragging");
    if (!isSwiping) return;
    if (event && event.type === "touchcancel") {
      const state = stateFor(page);
      setPagePosition(page, "0%", true);
      if (state.underlay) setUnderlayPosition(state, state.underlay.type === "page" ? "-18%" : "0%", true);
      window.setTimeout(() => clearMotionHints(page), durationMs() + 30);
      return;
    }
    const flicked = dx >= 36 && velocity > 0.45;
    if (dx >= width * 0.28 || flicked) {
      closeAction(page);
      return;
    }
    const state = stateFor(page);
    setPagePosition(page, "0%", true);
    setUnderlayPosition(state, "-18%", true);
    window.setTimeout(() => {
      clearMotionHints(page);
      if (state.underlay?.type === "page") clearMotionHints(state.underlay.el);
    }, durationMs() + 30);
  }
  document.addEventListener("touchend", finishGesture, { passive: true });
  document.addEventListener("touchcancel", finishGesture, { passive: true });

  const observer = new MutationObserver((mutations) => {
    if (window.__kpGestureActive) return;
    const changed = new Set();
    mutations.forEach((mutation) => {
      if (mutation.type === "attributes") {
        if (!PAGE_IDS.includes(mutation.target.id)) return;
        const el = mutation.target;
        const sig = el.className + "|" + (el.style.display || "");
        if (el.__kpPageSig === sig) return;
        el.__kpPageSig = sig;
        changed.add(el);
      } else {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          if (PAGE_IDS.includes(node.id)) changed.add(node);
          node.querySelectorAll?.(PAGE_IDS.map((id) => `#${id}`).join(",")).forEach((el) => changed.add(el));
        });
      }
    });
    changed.forEach(syncPage);
  });
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["class", "style"],
    childList: true,
    subtree: true
  });

  PAGE_IDS.forEach((id) => {
    const el = getPage(id);
    if (el) stateFor(el);
  });

  window.KPPageTransitions = {
    handles: (elementOrId) => {
      const id = typeof elementOrId === "string" ? elementOrId : elementOrId?.id;
      return PAGE_IDS.includes(id);
    },
    close: (id) => {
      const el = getPage(id);
      if (el) closeAction(el);
    }
  };

  // Prefer nav-glass.js animated closer when it already registered one.
  if (typeof window.closeDetailModalWithTransition !== "function") {
    window.closeDetailModalWithTransition = function () {
      window.closeDetailModal?.();
    };
  }
})();
