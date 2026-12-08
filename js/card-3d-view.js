(function () {
  "use strict";

  const MAX_TILT = 25;
  let stage = null;
  let spinEl = null;
  let floatEl = null;
  let shadowEl = null;
  let frontEl = null;
  let raf = 0;
  let open = false;
  let dragging = false;
  let pointerId = null;
  let activeInput = "";
  let startX = 0;
  let startY = 0;
  let baseRotX = 0;
  let baseRotY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let lastPointerEventAt = -Infinity;
  let moved = 0;
  let suppressClick = false;
  let suppressClickTimer = 0;
  let rotX = 8;
  let rotY = -16;
  let velX = 0;
  let velY = 0;
  let flipAnim = null;
  let restoreFocus = null;
  let scrollLock = null;

  const BODY_LOCK_PROPERTIES = ["position", "top", "left", "right", "width", "overflow"];
  const ROOT_LOCK_PROPERTIES = ["overflow"];

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (char) => {
      if (char === "&") return "&" + "amp;";
      if (char === "<") return "&" + "lt;";
      if (char === ">") return "&" + "gt;";
      if (char === "\"") return "&" + "quot;";
      return "&" + "#39;";
    });
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function saveInlineStyles(element, properties) {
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

  function lockPageScroll() {
    if (scrollLock || !document.body) return;
    scrollLock = {
      scrollY: window.scrollY,
      body: saveInlineStyles(document.body, BODY_LOCK_PROPERTIES),
      root: saveInlineStyles(document.documentElement, ROOT_LOCK_PROPERTIES)
    };
    document.documentElement.style.setProperty("overflow", "hidden");
    document.body.style.setProperty("position", "fixed");
    document.body.style.setProperty("top", `${-scrollLock.scrollY}px`);
    document.body.style.setProperty("left", "0");
    document.body.style.setProperty("right", "0");
    document.body.style.setProperty("width", "100%");
    document.body.style.setProperty("overflow", "hidden");
  }

  function unlockPageScroll() {
    if (!scrollLock) return;
    const saved = scrollLock;
    scrollLock = null;
    restoreInlineStyles(document.body, saved.body);
    restoreInlineStyles(document.documentElement, saved.root);
    window.scrollTo(0, saved.scrollY);
  }

  function ensureStage() {
    if (stage) {
      if (stage.parentElement !== document.body) document.body.appendChild(stage);
      stage.style.setProperty("z-index", "1000080", "important");
      return stage;
    }
    stage = document.createElement("div");
    stage.id = "card-3d-stage";
    stage.className = "card-3d-stage";
    stage.setAttribute("role", "dialog");
    stage.setAttribute("aria-modal", "true");
    stage.setAttribute("aria-hidden", "true");
    stage.setAttribute("aria-label", "空中3Dトレカ");
    stage.setAttribute("data-no-page-swipe", "");
    stage.innerHTML = `
      <button type="button" class="card-3d-close" data-card3d-close aria-label="閉じる">×</button>
      <div class="card-3d-scene">
        <div class="card-3d-float">
          <div class="card-3d-shadow" aria-hidden="true"></div>
          <div class="card-3d-spin">
            <div class="card-3d-edge edge-left" aria-hidden="true"></div>
            <div class="card-3d-edge edge-right" aria-hidden="true"></div>
            <div class="card-3d-edge edge-top" aria-hidden="true"></div>
            <div class="card-3d-edge edge-bottom" aria-hidden="true"></div>
            <div class="card-3d-face card-3d-front"></div>
            <div class="card-3d-face card-3d-back"></div>
          </div>
        </div>
      </div>
      <div class="card-3d-toolbar">
        <button type="button" class="card-3d-flip" data-card3d-flip>🔄 裏返す</button>
      </div>`;
    document.body.appendChild(stage);
    stage.style.setProperty("z-index", "1000080", "important");
    floatEl = stage.querySelector(".card-3d-float");
    spinEl = stage.querySelector(".card-3d-spin");
    shadowEl = stage.querySelector(".card-3d-shadow");
    frontEl = stage.querySelector(".card-3d-front");
    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", onPointerUp);
    stage.addEventListener("pointercancel", onPointerUp);
    stage.addEventListener("touchstart", onTouchStart, { passive: false });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd, { passive: false });
    stage.addEventListener("touchcancel", onTouchEnd, { passive: false });
    stage.addEventListener("click", (event) => {
      if (suppressClick) {
        suppressClick = false;
        clearTimeout(suppressClickTimer);
        suppressClickTimer = 0;
        return;
      }
      if (!event.target.closest?.(".card-3d-spin, [data-card3d-flip]")) close();
    });
    stage.querySelector("[data-card3d-flip]").addEventListener("click", (event) => {
      event.stopPropagation();
      flip();
    });
    return stage;
  }

  function frontFaceHtml(card) {
    const src = String(card.frontImage || "").trim();
    if (!src) {
      return `<div class="card-3d-placeholder" aria-hidden="true"></div><span class="card-3d-shimmer" aria-hidden="true"></span>`;
    }
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(card.title || "トレカ")}" draggable="false" decoding="async"><span class="card-3d-shimmer" aria-hidden="true"></span>`;
  }

  function backFaceHtml(card) {
    const src = String(card.backImage || card.backImageUrl || card.backPhoto || "").trim();
    if (src) {
      return `<img src="${escapeHtml(src)}" alt="トレカ裏面" draggable="false" decoding="async">`;
    }
    const group = card.group || "MyBias";
    const member = card.member || "";
    const album = card.album || "";
    const title = card.title || "";
    const memo = card.memo || "";
    const status = card.status || "";
    const handle = card.handle || "";
    return `
      <div class="card-3d-back-art">
        <div class="card-3d-back-frame">
          <p class="card-3d-back-kicker">PHOTOCARD</p>
          <h3 class="card-3d-back-group">${escapeHtml(group)}</h3>
          ${member ? `<p class="card-3d-back-member">${escapeHtml(member)}</p>` : ""}
          ${album ? `<p class="card-3d-back-album">${escapeHtml(album)}</p>` : ""}
          ${title ? `<p class="card-3d-back-title">${escapeHtml(title)}</p>` : ""}
          ${memo ? `<p class="card-3d-back-memo">${escapeHtml(memo)}</p>` : ""}
          <div class="card-3d-back-foot">
            ${status ? `<span class="card-3d-back-status">${escapeHtml(status)}</span>` : ""}
            <span class="card-3d-back-brand">MyBias♥</span>
            ${handle ? `<span class="card-3d-back-handle">${escapeHtml(handle)}</span>` : ""}
          </div>
        </div>
      </div>`;
  }

  function paint(card) {
    const accent = card.accent || "#de587c";
    const soft = card.accentSoft || "#fcd5e2";
    stage.style.setProperty("--card3d-accent", accent);
    stage.style.setProperty("--card3d-soft", soft);
    frontEl.innerHTML = frontFaceHtml(card);
    stage.querySelector(".card-3d-back").innerHTML = backFaceHtml(card);
  }

  function applyPose(now) {
    const bob = (!dragging && !flipAnim && !prefersReducedMotion()) ? Math.sin(now / 640) * 11 : 0;
    const lean = (!dragging && !flipAnim && !prefersReducedMotion()) ? Math.sin(now / 920) * 0.85 : 0;
    floatEl.style.transform = `translateY(${(-8 - bob).toFixed(2)}px) rotateZ(${lean.toFixed(2)}deg)`;
    spinEl.style.transform = `rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg)`;
    const yaw = ((rotY % 360) + 360) % 360;
    const edge = Math.abs(Math.sin((yaw * Math.PI) / 180));
    const tilt = Math.abs(rotX) / MAX_TILT;
    const width = 70 - edge * 38;
    const opacity = 0.38 - edge * 0.2 + tilt * 0.06;
    const shift = rotX * 0.45;
    shadowEl.style.width = `${width.toFixed(1)}%`;
    shadowEl.style.opacity = String(clamp(opacity, 0.08, 0.5));
    shadowEl.style.transform = `translateX(calc(-50% + ${shift.toFixed(2)}px)) scaleX(${(1 - edge * 0.42).toFixed(3)})`;
    const shimX = Math.sin((yaw * Math.PI) / 180) * 48 + rotX * 0.15;
    const shimY = rotX * -0.9;
    frontEl.style.setProperty("--shim-x", `${shimX.toFixed(2)}%`);
    frontEl.style.setProperty("--shim-y", `${shimY.toFixed(2)}%`);
  }

  function frame(now) {
    if (!open) return;
    if (flipAnim) {
      const t = clamp((now - flipAnim.start) / flipAnim.duration, 0, 1);
      const eased = 1 - Math.exp(-7 * t) * (Math.cos(10 * t) + 0.7 * Math.sin(10 * t));
      rotY = flipAnim.fromY + (flipAnim.toY - flipAnim.fromY) * eased;
      rotX = flipAnim.fromX + (flipAnim.toX - flipAnim.fromX) * eased;
      if (t >= 1) {
        rotY = flipAnim.toY;
        rotX = flipAnim.toX;
        flipAnim = null;
      }
    } else if (!dragging) {
      rotY += velY;
      rotX = clamp(rotX + velX, -MAX_TILT, MAX_TILT);
      velY *= 0.945;
      velX *= 0.88;
      if (Math.abs(velY) < 0.02) velY = 0;
      if (Math.abs(velX) < 0.02) velX = 0;
      if (Math.abs(rotX) > MAX_TILT) velX = 0;
    }
    applyPose(now);
    raf = requestAnimationFrame(frame);
  }

  function onPointerDown(event) {
    if (activeInput === "touch") return;
    lastPointerEventAt = performance.now();
    if (!open) return;
    if (event.target.closest?.("[data-card3d-close], [data-card3d-flip]")) return;
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    beginDrag(event.clientX, event.clientY, "pointer");
    pointerId = event.pointerId;
    try { stage.setPointerCapture?.(event.pointerId); } catch (_) {}
  }

  function beginDrag(x, y, input) {
    dragging = true;
    flipAnim = null;
    activeInput = input;
    startX = x;
    startY = y;
    baseRotX = rotX;
    baseRotY = rotY;
    lastX = x;
    lastY = y;
    lastT = performance.now();
    moved = 0;
    velX = 0;
    velY = 0;
    stage.classList.add("is-held");
  }

  function updateDrag(x, y, event) {
    const now = performance.now();
    const dx = x - lastX;
    const dy = y - lastY;
    const dt = Math.max(8, now - lastT);
    moved += Math.abs(dx) + Math.abs(dy);
    const scale = prefersReducedMotion() ? 0.28 : 1;
    const totalX = x - startX;
    const totalY = y - startY;
    const dYaw = dx * 0.75 * scale;
    const dTilt = -dy * 0.35 * scale;
    rotY = baseRotY + totalX * 0.75 * scale;
    rotX = clamp(baseRotX - totalY * 0.35 * scale, -MAX_TILT, MAX_TILT);
    velY = dYaw * (16 / dt);
    velX = dTilt * (16 / dt);
    lastX = x;
    lastY = y;
    lastT = now;
    if (event?.cancelable) event.preventDefault();
  }

  function onPointerMove(event) {
    if (!dragging || activeInput !== "pointer" || event.pointerId !== pointerId) return;
    updateDrag(event.clientX, event.clientY, event);
  }

  function onPointerUp(event) {
    if (activeInput !== "pointer" || (event.pointerId != null && event.pointerId !== pointerId)) return;
    endDrag();
  }

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    pointerId = null;
    activeInput = "";
    stage.classList.remove("is-held");
    if (moved > 8) {
      suppressClick = true;
      clearTimeout(suppressClickTimer);
      suppressClickTimer = window.setTimeout(() => {
        suppressClick = false;
        suppressClickTimer = 0;
      }, 500);
    }
    if (moved < 8) {
      velX = 0;
      velY = 0;
    } else {
      velY = clamp(velY, -28, 28);
      velX = clamp(velX, -6, 6);
    }
  }

  function onTouchStart(event) {
    if (!open || activeInput === "pointer" || performance.now() - lastPointerEventAt < 100) return;
    if (event.target.closest?.("[data-card3d-close], [data-card3d-flip]")) return;
    const touch = event.changedTouches?.[0];
    if (!touch) return;
    beginDrag(touch.clientX, touch.clientY, "touch");
    if (event.cancelable) event.preventDefault();
  }

  function onTouchMove(event) {
    if (!dragging || activeInput !== "touch") return;
    const touch = event.changedTouches?.[0];
    if (!touch) return;
    updateDrag(touch.clientX, touch.clientY, event);
  }

  function onTouchEnd(event) {
    if (activeInput !== "touch") return;
    if (event.cancelable) event.preventDefault();
    endDrag();
  }

  function oppositeYaw(current) {
    const norm = ((current % 360) + 360) % 360;
    const showingBack = norm > 90 && norm < 270;
    if (showingBack) {
      const toZero = norm;
      const toFull = 360 - norm;
      return toZero <= toFull ? current - toZero : current + toFull;
    }
    return current + (180 - norm);
  }

  function flip() {
    if (!open) return;
    velX = 0;
    velY = 0;
    flipAnim = {
      start: performance.now(),
      duration: prefersReducedMotion() ? 180 : 560,
      fromY: rotY,
      toY: oppositeYaw(rotY),
      fromX: rotX,
      toX: 0
    };
  }

  function onKey(event) {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  function openView(card) {
    ensureStage();
    paint(card || {});
    rotX = prefersReducedMotion() ? 0 : 8;
    rotY = prefersReducedMotion() ? 0 : -18;
    velX = 0;
    velY = 0;
    flipAnim = null;
    dragging = false;
    open = true;
    restoreFocus = document.activeElement;
    lockPageScroll();
    stage.classList.add("is-open");
    stage.setAttribute("aria-hidden", "false");
    document.addEventListener("keydown", onKey);
    if (!raf) raf = requestAnimationFrame(frame);
    stage.querySelector("[data-card3d-close]")?.focus({ preventScroll: true });
  }

  function close() {
    if (!open && stage && !stage.classList.contains("is-open")) return;
    open = false;
    dragging = false;
    activeInput = "";
    flipAnim = null;
    velX = 0;
    velY = 0;
    if (stage) {
      stage.classList.remove("is-open", "is-held");
      stage.setAttribute("aria-hidden", "true");
    }
    document.removeEventListener("keydown", onKey);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    unlockPageScroll();
    if (restoreFocus && typeof restoreFocus.focus === "function") {
      try { restoreFocus.focus({ preventScroll: true }); } catch (_) {}
    }
    restoreFocus = null;
  }

  window.openCard3DView = openView;
  window.closeCard3DView = close;
  window.flipCard3DView = flip;
})();
