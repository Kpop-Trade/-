(function () {
  const nav = document.getElementById("kpop-bottom-nav");
  const pill = document.getElementById("nav-active-pill");
  if (nav && pill) {
    const buttons = Array.from(nav.querySelectorAll("button"));
    function sync() {
      const btn = buttons.find(button => button.classList.contains("kpop-only-active")) || buttons[0];
      if (!btn) return;
      pill.style.width = btn.offsetWidth + "px";
      pill.style.transform = "translate3d(" + btn.offsetLeft + "px,0,0)";
    }
    window.syncNavGlass = function () { requestAnimationFrame(sync); };
    window.addEventListener("resize", window.syncNavGlass);
    sync();
  }

  const modal = document.getElementById("detail-modal");
  const sheet = modal && modal.querySelector(".detail-sheet");
  if (!modal || !sheet) return;

  const homeTargets = [
    document.getElementById("main-content"),
    document.querySelector(".kp-market-header"),
    document.getElementById("kpop-bottom-nav")
  ].filter(Boolean);
  const EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
  const ANIMATION_MS = 280;
  let tracking = false;
  let swiping = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastTime = 0;
  let deltaX = 0;
  let velocityX = 0;
  let frame = 0;
  let pendingDelta = 0;
  let animationTimer = 0;
  let originalSheetStyles = null;
  let originalHomeStyles = null;

  function rememberStyles() {
    originalSheetStyles = {
      transform: sheet.style.transform,
      transition: sheet.style.transition,
      borderRadius: sheet.style.borderRadius,
      boxShadow: sheet.style.boxShadow
    };
    originalHomeStyles = homeTargets.map(element => ({
      element,
      transform: element.style.transform,
      transition: element.style.transition
    }));
  }

  function restoreStyles() {
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    if (animationTimer) {
      clearTimeout(animationTimer);
      animationTimer = 0;
    }
    if (originalSheetStyles) {
      sheet.style.transform = originalSheetStyles.transform;
      sheet.style.transition = originalSheetStyles.transition;
      sheet.style.borderRadius = originalSheetStyles.borderRadius;
      sheet.style.boxShadow = originalSheetStyles.boxShadow;
    } else {
      sheet.style.removeProperty("transform");
      sheet.style.removeProperty("transition");
      sheet.style.removeProperty("border-radius");
      sheet.style.removeProperty("box-shadow");
    }
    if (originalHomeStyles) {
      originalHomeStyles.forEach(({ element, transform, transition }) => {
        element.style.transform = transform;
        element.style.transition = transition;
      });
    }
    modal.style.removeProperty("background-color");
    tracking = false;
    swiping = false;
    originalSheetStyles = null;
    originalHomeStyles = null;
  }

  function renderSwipeFrame() {
    frame = 0;
    if (!tracking) return;
    const width = Math.max(1, window.innerWidth);
    const dx = Math.min(width, Math.max(0, pendingDelta));
    const progress = dx / width;
    const homeOffset = -0.28 * width * (1 - progress);
    sheet.style.transform = `translate3d(${dx}px, 0, 0)`;
    homeTargets.forEach(element => {
      element.style.transform = `translate3d(${homeOffset}px, 0, 0)`;
    });
    modal.style.setProperty("background-color", `rgba(0, 0, 0, ${0.18 * (1 - progress)})`, "important");
  }

  function scheduleSwipeFrame(dx) {
    pendingDelta = dx;
    if (!frame) frame = requestAnimationFrame(renderSwipeFrame);
  }

  function finishGesture(shouldClose) {
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      renderSwipeFrame();
    }
    tracking = false;
    swiping = false;
    const width = Math.max(1, window.innerWidth);
    const targetX = shouldClose ? width : 0;
    sheet.style.transition = `transform ${ANIMATION_MS}ms ${EASING}, border-radius ${ANIMATION_MS}ms ${EASING}, box-shadow ${ANIMATION_MS}ms ${EASING}`;
    sheet.style.transform = `translate3d(${targetX}px, 0, 0)`;
    sheet.style.borderRadius = "0";
    sheet.style.boxShadow = "none";
    homeTargets.forEach((element, index) => {
      element.style.transition = `transform ${ANIMATION_MS}ms ${EASING}`;
      const originalTransform = originalHomeStyles?.[index]?.transform || "";
      element.style.transform = originalTransform || "translate3d(0, 0, 0)";
    });
    modal.style.transition = `background-color ${ANIMATION_MS}ms ${EASING}`;
    modal.style.setProperty("background-color", shouldClose ? "rgba(0, 0, 0, 0)" : "rgba(0, 0, 0, 0.18)", "important");
    animationTimer = window.setTimeout(() => {
      animationTimer = 0;
      if (shouldClose && typeof window.closeDetailModal === "function") {
        window.closeDetailModal();
      }
      modal.style.removeProperty("transition");
      restoreStyles();
    }, ANIMATION_MS + 30);
  }

  window.closeDetailModalWithTransition = function () {
    if (modal.classList.contains("hidden")) {
      if (typeof window.closeDetailModal === "function") window.closeDetailModal();
      return;
    }
    if (!originalSheetStyles) {
      rememberStyles();
    }
    finishGesture(true);
  };

  modal.addEventListener("touchstart", event => {
    if (modal.classList.contains("hidden") || !event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch.clientX > 40) return;
    if (animationTimer) restoreStyles();
    rememberStyles();
    startX = touch.clientX;
    startY = touch.clientY;
    lastX = touch.clientX;
    lastTime = performance.now();
    deltaX = 0;
    velocityX = 0;
    pendingDelta = 0;
    tracking = true;
    swiping = false;
    homeTargets.forEach(element => { element.style.transition = "none"; });
    sheet.style.transition = "none";
  }, { passive: true });

  modal.addEventListener("touchmove", event => {
    if (!tracking || !event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (!swiping) {
      if (dx <= 8) return;
      if (Math.abs(dy) > 14 && Math.abs(dy) >= dx) {
        tracking = false;
        restoreStyles();
        return;
      }
      swiping = true;
      sheet.style.borderRadius = "36px 0 0 0";
      sheet.style.boxShadow = "-8px 0 24px rgba(0, 0, 0, 0.14)";
    }
    if (dx < 0) return;
    deltaX = dx;
    const now = performance.now();
    const elapsed = Math.max(1, now - lastTime);
    velocityX = (touch.clientX - lastX) / elapsed;
    lastX = touch.clientX;
    lastTime = now;
    scheduleSwipeFrame(dx);
    if (event.cancelable) event.preventDefault();
  }, { passive: false });

  function onTouchEnd(event) {
    if (!tracking) return;
    if (event.type === "touchcancel") {
      tracking = false;
      restoreStyles();
      return;
    }
    if (!swiping) {
      tracking = false;
      restoreStyles();
      return;
    }
    const shouldClose = deltaX >= window.innerWidth * 0.35 || velocityX >= 0.65;
    finishGesture(shouldClose);
  }

  modal.addEventListener("touchend", onTouchEnd, { passive: true });
  modal.addEventListener("touchcancel", onTouchEnd, { passive: true });
  modal.addEventListener("click", event => {
    const backButton = event.target.closest("#detail-header button[aria-label='戻る']");
    if (!backButton) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.closeDetailModalWithTransition();
  }, true);

  const observer = new MutationObserver(() => {
    if (modal.classList.contains("hidden")) restoreStyles();
  });
  observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
})();
