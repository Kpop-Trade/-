(function () {
  const nav = document.getElementById("kpop-bottom-nav");
  const pill = document.getElementById("nav-active-pill");
  if (nav && pill) {
    const buttons = Array.from(nav.querySelectorAll("button"));
    function sync() {
      const btn = buttons.find(button => button.classList.contains("kpop-only-active")) || buttons[0];
      if (!btn) return;
      const extra = 16;
      let width = btn.offsetWidth + extra;
      let left = btn.offsetLeft + btn.offsetWidth / 2 - width / 2;
      const minLeft = 0;
      const maxRight = nav.clientWidth;
      if (width > maxRight - minLeft) {
        width = Math.max(0, maxRight - minLeft);
        left = minLeft;
      } else {
        if (left < minLeft) left = minLeft;
        if (left + width > maxRight) left = maxRight - width;
      }
      pill.style.width = width + "px";
      pill.style.transform = "translate3d(" + left + "px,0,0)";
    }
    window.syncNavGlass = function () { requestAnimationFrame(sync); };
    window.addEventListener("resize", window.syncNavGlass);
    sync();
  }

  const modal = document.getElementById("detail-modal");
  const sheet = modal && modal.querySelector(".detail-sheet");
  if (!modal || !sheet) return;

  let tappedImage = null;
  let pressedImage = null;
  document.addEventListener("pointerdown", event => {
    tappedImage = null;
    pressedImage = null;
    if (!(event.target instanceof Element)) return;
    const card = event.target.closest("[onclick*='openDetailModal'], [data-post-card-id], [data-search-post-id], .post-card, .kpop-card");
    if (!card) return;
    const control = event.target.closest("button, input, a");
    if (control && control !== card && !control.matches("[onclick*='openDetailModal']")) return;
    const image = card.querySelector("img.home-post-thumb, img.kpop-feed-image, img");
    if (!image || !image.complete || !image.naturalWidth || !image.currentSrc && !image.src) return;
    const rect = image.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const imageStyle = getComputedStyle(image);
    tappedImage = {
      src: image.currentSrc || image.src,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      radius: imageStyle.borderRadius || "12px",
      time: performance.now()
    };
    pressedImage = image;
  }, true);
  document.addEventListener("pointerup", () => {
    if (!pressedImage?.isConnected) return;
    const rect = pressedImage.getBoundingClientRect();
    if (rect.width >= 20 && rect.height >= 20) {
      tappedImage = {
        src: pressedImage.currentSrc || pressedImage.src,
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        radius: getComputedStyle(pressedImage).borderRadius || "12px",
        time: performance.now()
      };
    }
    pressedImage = null;
  }, true);
  document.addEventListener("pointercancel", () => {
    pressedImage = null;
    tappedImage = null;
  }, true);

  function preserveInlineStyles(element, properties) {
    return properties.reduce((saved, property) => {
      saved[property] = {
        value: element.style.getPropertyValue(property),
        priority: element.style.getPropertyPriority(property)
      };
      return saved;
    }, {});
  }

  function restoreInlineStyles(element, saved) {
    Object.entries(saved).forEach(([property, declaration]) => {
      if (declaration.value) {
        element.style.setProperty(property, declaration.value, declaration.priority);
      } else {
        element.style.removeProperty(property);
      }
    });
  }

  function animateDetailHero(snapshot, originalModalOpacity) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const targetFrame = modal.querySelector("#detail-photos .detail-film .shot:first-child");
      const detailImage = targetFrame?.querySelector("img");
      const targetRect = targetFrame?.getBoundingClientRect();
      if (!detailImage || !targetRect || targetRect.width < 40 || targetRect.height < 40) {
        restoreInlineStyles(modal, originalModalOpacity);
        return;
      }

      const photoWrap = document.getElementById("detail-photo-wrap");
      const info = photoWrap?.nextElementSibling;
      const fadeTargets = [document.getElementById("detail-header"), info].filter(Boolean);
      const photoWrapStyles = preserveInlineStyles(photoWrap, ["opacity", "transition"]);
      const fadeStyles = fadeTargets.map(element => ({
        element,
        styles: preserveInlineStyles(element, ["opacity", "transition"])
      }));
      const clone = document.createElement("div");
      const cloneImage = document.createElement("img");
      let finished = false;
      let fallbackTimer = 0;

      photoWrap.style.setProperty("opacity", "0", "important");
      fadeTargets.forEach(element => {
        element.style.setProperty("transition", "none", "important");
        element.style.setProperty("opacity", "0", "important");
      });

      clone.className = "hero-photo-clone";
      cloneImage.alt = "";
      cloneImage.src = snapshot.src;
      cloneImage.draggable = false;
      cloneImage.style.cssText = "display:block;width:100%;height:100%;object-fit:cover;";
      clone.appendChild(cloneImage);
      clone.style.cssText = [
        "position:fixed",
        "z-index:9999",
        "pointer-events:none",
        "margin:0",
        "left:" + snapshot.rect.left + "px",
        "top:" + snapshot.rect.top + "px",
        "width:" + snapshot.rect.width + "px",
        "height:" + snapshot.rect.height + "px",
        "overflow:hidden",
        "border-radius:" + snapshot.radius,
        "will-change:left,top,width,height,border-radius",
        "transition:left 0.36s cubic-bezier(0.22, 1, 0.36, 1), top 0.36s cubic-bezier(0.22, 1, 0.36, 1), width 0.36s cubic-bezier(0.22, 1, 0.36, 1), height 0.36s cubic-bezier(0.22, 1, 0.36, 1), border-radius 0.36s cubic-bezier(0.22, 1, 0.36, 1)"
      ].join(";");
      document.body.appendChild(clone);
      restoreInlineStyles(modal, originalModalOpacity);

      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(fallbackTimer);
        const finalImage = modal.querySelector("#detail-photos .detail-film .shot:first-child img");
        if (finalImage) finalImage.style.setProperty("object-fit", "cover", "important");
        restoreInlineStyles(photoWrap, photoWrapStyles);
        clone.remove();
        fadeStyles.forEach(({ element, styles }) => restoreInlineStyles(element, styles));
      };
      clone.addEventListener("transitionend", event => {
        if (event.target === clone && ["left", "top", "width", "height", "border-radius"].includes(event.propertyName)) finish();
      });
      cloneImage.addEventListener("error", finish, { once: true });
      fallbackTimer = window.setTimeout(finish, 480);
      requestAnimationFrame(() => {
        if (finished) return;
        const destRect = targetFrame.getBoundingClientRect();
        if (destRect.width < 40 || destRect.height < 40) {
          finish();
          return;
        }
        clone.style.left = destRect.left + "px";
        clone.style.top = destRect.top + "px";
        clone.style.width = destRect.width + "px";
        clone.style.height = destRect.height + "px";
        clone.style.borderRadius = getComputedStyle(targetFrame).borderRadius || "12px";
        fadeTargets.forEach(element => {
          element.style.setProperty("transition", "opacity 0.36s cubic-bezier(0.22, 1, 0.36, 1)", "important");
          element.style.setProperty("opacity", "1", "important");
        });
      });
    }));
  }

  function patchDetailOpen() {
    if (typeof window.openDetailModal !== "function" || window.openDetailModal._heroFlipPatched) return;
    const originalOpen = window.openDetailModal;
    const wrappedOpen = function (...args) {
      const snapshot = tappedImage && performance.now() - tappedImage.time < 1200 ? tappedImage : null;
      tappedImage = null;
      const originalModalOpacity = preserveInlineStyles(modal, ["opacity"]);
      if (snapshot) modal.style.setProperty("opacity", "0", "important");
      const result = originalOpen.apply(this, args);
      if (snapshot) animateDetailHero(snapshot, originalModalOpacity);
      return result;
    };
    wrappedOpen._heroFlipPatched = true;
    window.openDetailModal = wrappedOpen;
  }

  patchDetailOpen();
  window.addEventListener("DOMContentLoaded", patchDetailOpen, { once: true });
  window.setTimeout(patchDetailOpen, 500);

  const homeTargets = [
    document.getElementById("main-content"),
    document.querySelector(".kp-market-header")
  ].filter(Boolean);
  const RELEASE_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
  const CANCEL_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
  const reduceMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let tracking = false;
  let swiping = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastTime = 0;
  let deltaX = 0;
  let velocityX = 0;
  let cachedWidth = 1;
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
    modal.style.removeProperty("--detail-swipe-dim");
    sheet.classList.remove("is-dragging", "is-sliding");
    tracking = false;
    swiping = false;
    originalSheetStyles = null;
    originalHomeStyles = null;
  }

  function renderSwipeFrame() {
    frame = 0;
    if (!tracking) return;
    const dx = Math.min(cachedWidth, Math.max(0, pendingDelta));
    const progress = dx / cachedWidth;
    sheet.style.setProperty("transform", `translate3d(${dx}px, 0, 0)`, "important");
    modal.style.setProperty("--detail-swipe-dim", String(0.28 * (1 - progress)));
  }

  function scheduleSwipeFrame(dx) {
    pendingDelta = dx;
    if (!frame) frame = requestAnimationFrame(renderSwipeFrame);
  }

  function finishGesture(shouldClose, velocity = 0) {
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      renderSwipeFrame();
    }
    tracking = false;
    swiping = false;
    const speed = Math.max(0, velocity);
    const animationMs = reduceMotion()
      ? 1
      : shouldClose
        ? Math.round(320 - Math.min(1, speed / 0.8) * 100)
        : 280;
    const easing = shouldClose ? RELEASE_EASING : CANCEL_EASING;
    const targetX = shouldClose ? cachedWidth : 0;
    const finalRadius = originalSheetStyles?.borderRadius || "0px";
    sheet.classList.remove("is-dragging");
    sheet.classList.add("is-sliding");
    sheet.style.setProperty("transition", `transform ${animationMs}ms ${easing}`, "important");
    sheet.style.setProperty("transform", `translate3d(${targetX}px, 0, 0)`, "important");
    sheet.style.borderRadius = shouldClose ? "0px" : finalRadius;
    sheet.style.boxShadow = "none";
    modal.style.transition = `opacity ${animationMs}ms ease`;
    modal.style.setProperty("--detail-swipe-dim", shouldClose ? "0" : "0.18");
    animationTimer = window.setTimeout(() => {
      animationTimer = 0;
      modal.style.removeProperty("transition");
      if (shouldClose && typeof window.closeDetailModal === "function") {
        // Keep the sheet off-screen while hiding. Restoring transform to 0
        // before/while another transition layer reacts causes a one-frame flash.
        sheet.style.setProperty("transition", "none", "important");
        sheet.style.setProperty("transform", `translate3d(${cachedWidth}px, 0, 0)`, "important");
        sheet.classList.remove("is-sliding");
        window.closeDetailModal();
        modal.style.removeProperty("--detail-swipe-dim");
        modal.style.removeProperty("transition");
        originalSheetStyles = null;
        originalHomeStyles = null;
        tracking = false;
        swiping = false;
        return;
      }
      restoreStyles();
    }, animationMs + 30);
  }

  window.closeDetailModalWithTransition = function () {
    if (modal.classList.contains("hidden")) {
      if (typeof window.closeDetailModal === "function") window.closeDetailModal();
      return;
    }
    if (!originalSheetStyles) {
      cachedWidth = Math.max(1, window.innerWidth);
      rememberStyles();
    }
    finishGesture(true);
  };

  modal.addEventListener("touchstart", event => {
    if (modal.classList.contains("hidden") || !event.touches || event.touches.length !== 1) return;
    if (event.target instanceof Element && event.target.closest("#detail-photo-wrap, #detail-photos, [data-carousel]")) return;
    const touch = event.touches[0];
    if (touch.clientX > 36) return;
    if (animationTimer) restoreStyles();
    rememberStyles();
    cachedWidth = Math.max(1, window.innerWidth);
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
    sheet.style.setProperty("transition", "none", "important");
    sheet.classList.add("is-sliding");
  }, { passive: true });

  modal.addEventListener("touchmove", event => {
    if (!tracking || !event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (!swiping) {
      if (dx <= 0) {
        if (Math.abs(dy) > 14 || dx < -8) {
          tracking = false;
          restoreStyles();
        }
        return;
      }
      if (Math.abs(dx) <= Math.abs(dy) * 1.1) {
        if (Math.abs(dy) > 14) {
          tracking = false;
          restoreStyles();
        }
        return;
      }
      if (dx <= 2) return;
      swiping = true;
      sheet.classList.add("is-dragging");
      sheet.style.borderRadius = "36px 0 0 0";
    }
    if (dx < 0) {
      tracking = false;
      restoreStyles();
      return;
    }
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
    const endTouch = event.changedTouches?.[0];
    if (endTouch) {
      const endTime = performance.now();
      const finalDelta = endTouch.clientX - lastX;
      if (Math.abs(finalDelta) > 0.5) {
        const elapsed = Math.max(1, endTime - lastTime);
        velocityX = finalDelta / elapsed;
      }
      deltaX = endTouch.clientX - startX;
    }
    const shouldClose = deltaX > cachedWidth * 0.28 || (deltaX > 36 && velocityX > 0.45);
    finishGesture(shouldClose, velocityX);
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
    if (modal.classList.contains("hidden")) {
      // Do not snap the sheet back to x=0 while hidden; wait until reopen.
      if (animationTimer) {
        clearTimeout(animationTimer);
        animationTimer = 0;
      }
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      tracking = false;
      swiping = false;
      modal.style.removeProperty("--detail-swipe-dim");
      modal.style.removeProperty("background-color");
      modal.style.removeProperty("transition");
      sheet.classList.remove("is-dragging", "is-sliding");
      if (originalHomeStyles) {
        originalHomeStyles.forEach(({ element, transform, transition }) => {
          element.style.transform = transform;
          element.style.transition = transition;
        });
      }
      originalHomeStyles = null;
      originalSheetStyles = null;
      return;
    }
    // Reopened: clear any off-screen leftover from the previous swipe-close.
    sheet.classList.remove("is-dragging", "is-sliding");
    sheet.style.removeProperty("transform");
    sheet.style.removeProperty("transition");
    sheet.style.removeProperty("border-radius");
    sheet.style.removeProperty("box-shadow");
    modal.style.removeProperty("transform");
  });
  observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
})();
