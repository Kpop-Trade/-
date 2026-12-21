(function () {
  const root = document.getElementById("owned-binder-v2");
  if (!root) return;

  const STRIP_COUNT = 10;
  const STORAGE_COVER_KEY = "mybias_owned_binder_cover_v2";
  const STORAGE_SOUND_KEY = "mybias_owned_binder_sound_v2";
  const HINT_TEXT = "ゆっくりスワイプするとPPリフィルがしおれてたわみます";

  const pagesArea = document.getElementById("binder-v2-pages-area");
  const baseSheetLayer = document.getElementById("binder-v2-base-sheet");
  const underCurlShadow = document.getElementById("binder-v2-under-shadow");
  const curlOverlay = document.getElementById("binder-v2-curl-overlay");
  const pageIndicator = document.getElementById("binder-v2-page-indicator");
  const pageDots = document.getElementById("binder-v2-page-dots");
  const prevBtn = document.getElementById("binder-v2-prev");
  const nextBtn = document.getElementById("binder-v2-next");
  const stageWrap = document.getElementById("binder-v2-stage-wrap");
  const hint = document.getElementById("binder-v2-hint");
  const backdrop = document.getElementById("binder-v2-inspect-backdrop");
  const flyingWrap = document.getElementById("binder-v2-flying-wrap");
  const flyingInner = document.getElementById("binder-v2-flying-inner");
  const flyFront = document.getElementById("binder-v2-fly-front");
  const flyBack = document.getElementById("binder-v2-fly-back");
  const flyHolo = document.getElementById("binder-v2-fly-holo");
  const inspectPanel = document.getElementById("binder-v2-inspect-panel");
  const flipCardBtn = document.getElementById("binder-v2-flip-button");
  const closeInspectBtn = document.getElementById("binder-v2-close-inspect");
  const soundToggle = document.getElementById("binder-v2-sound-toggle");
  const soundIcon = document.getElementById("binder-v2-sound-icon");
  const metaName = document.getElementById("binder-v2-meta-name");
  const metaSub = document.getElementById("binder-v2-meta-sub");
  const metaTag = document.getElementById("binder-v2-meta-tag");

  let PAGES = [[null, null, null, null]];
  let currentPage = 0;
  let totalPages = 1;
  let stripNodes = [];
  let stripSheens = [];
  let isAnimatingFlip = false;
  let rafId = null;
  let isDragging = false;
  let dragMoved = false;
  let startX = 0;
  let startTime = 0;
  let dragDir = 0;
  let dragProgress = 0;
  let dragTurningPage = 0;
  let inspectOpen = false;
  let currentCardEl = null;
  let isFlipped = false;
  let loadSequence = 0;

  let soundEnabled = true;
  let audioCtx = null;

  function readStoredValue(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      console.warn("バインダー設定を読み込めません:", error);
      return null;
    }
  }

  function storeValue(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      console.warn("バインダー設定を保存できません:", error);
    }
  }

  function getAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }

  function playNoiseBurst(duration, freqStart, freqEnd, gainPeak) {
    if (!soundEnabled) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(freqStart, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(freqEnd, ctx.currentTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(gainPeak, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start();
  }

  const sfx = {
    flip: () => playNoiseBurst(0.24, 900, 2100, 0.075),
    settle: () => playNoiseBurst(0.09, 1400, 620, 0.032),
    slideOut: () => playNoiseBurst(0.18, 1600, 3200, 0.065),
    slideIn: () => playNoiseBurst(0.16, 2600, 1100, 0.055),
    click: () => playNoiseBurst(0.06, 2200, 900, 0.04)
  };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function buildCardFrontHTML(card) {
    const name = card.name || card.title || "トレカ";
    const image = card.image
      ? `<img class="card-photo" src="${escapeHtml(card.image)}" alt="${escapeHtml(name)}">`
      : "";
    return `
      ${image}
      <div class="card-placeholder"${image ? " hidden" : ""}>画像なし</div>
      <span class="card-tag">${escapeHtml(card.tag || "所持")}</span>
      <div class="card-copy">
        <strong>${escapeHtml(name)}</strong>
        <span>${escapeHtml(card.series || "")}</span>
      </div>
      <div class="card-foil"></div>`;
  }

  function bindImageFallback(container) {
    const image = container.querySelector("img.card-photo");
    if (!image) return;
    image.addEventListener("error", () => {
      image.remove();
      const placeholder = container.querySelector(".card-placeholder");
      if (placeholder) placeholder.hidden = false;
    }, { once: true });
  }

  function createCardElement(card, interactive) {
    const cardEl = document.createElement("div");
    cardEl.className = "card";
    cardEl.innerHTML = buildCardFrontHTML(card);
    if (card.tilt) cardEl.style.transform = `rotate(${card.tilt}deg)`;
    bindImageFallback(cardEl);
    if (interactive) {
      cardEl.addEventListener("click", (event) => {
        event.stopPropagation();
        if (dragMoved) return;
        openCardInspect(card, cardEl);
      });
    }
    return cardEl;
  }

  function createSheetElement(pageIndex, interactive) {
    const sheet = document.createElement("div");
    sheet.className = "pp-sheet";

    const holesCol = document.createElement("div");
    holesCol.className = "holes-col";
    holesCol.setAttribute("aria-hidden", "true");
    for (let clusterIndex = 0; clusterIndex < 2; clusterIndex++) {
      const cluster = document.createElement("div");
      cluster.className = "hole-cluster";
      for (let holeIndex = 0; holeIndex < 3; holeIndex++) {
        const hole = document.createElement("span");
        hole.className = "punch-hole";
        cluster.appendChild(hole);
      }
      holesCol.appendChild(cluster);
    }
    sheet.appendChild(holesCol);

    const cards = PAGES[pageIndex] || [];
    for (let i = 0; i < 4; i++) {
      const pocket = document.createElement("div");
      const card = cards[i] || null;
      pocket.className = `pocket${card ? "" : " empty"}`;
      if (card) {
        pocket.appendChild(createCardElement(card, interactive));
      } else {
        const emptyLabel = document.createElement("span");
        emptyLabel.className = "empty-label";
        emptyLabel.textContent = "空きポケット";
        pocket.appendChild(emptyLabel);
      }
      const lip = document.createElement("div");
      lip.className = "pocket-lip";
      const gloss = document.createElement("div");
      gloss.className = "pocket-gloss";
      pocket.append(lip, gloss);
      sheet.appendChild(pocket);
    }
    return sheet;
  }

  function buildCardBackHTML(card) {
    if (card.backImageUrl) {
      return `<img class="card-photo" src="${escapeHtml(card.backImageUrl)}" alt="${escapeHtml(card.name || "トレカ")}の裏面"><div class="card-placeholder" hidden>裏面画像なし</div>`;
    }
    return `
      <div class="fly-back-title">${escapeHtml(card.name || card.title || "トレカ")}</div>
      <div class="fly-back-meta">${escapeHtml(card.series || "シリーズ未登録")}<br>${escapeHtml(card.tag || "所持")}</div>
      <div class="fly-back-meta">MYBIAS<br>PHOTOCARD COLLECTION</div>`;
  }

  function buildCurlMesh(pageIndex) {
    curlOverlay.innerHTML = "";
    stripNodes = [];
    stripSheens = [];

    const sheetW = pagesArea.offsetWidth || 320;
    const stripW = sheetW / STRIP_COUNT;
    let parent = curlOverlay;

    for (let i = 0; i < STRIP_COUNT; i++) {
      const strip = document.createElement("div");
      strip.className = `curl-strip ${i > 0 ? "child" : ""}`;
      strip.style.width = `${stripW + 0.6}px`;

      const clip = document.createElement("div");
      clip.className = "strip-clip";

      const content = document.createElement("div");
      content.className = "strip-content";
      content.style.left = `${-i * stripW}px`;
      content.style.width = `${sheetW}px`;
      content.appendChild(createSheetElement(pageIndex, false));

      const sheen = document.createElement("div");
      sheen.className = "strip-sheen";

      const back = document.createElement("div");
      back.className = "strip-back";

      clip.appendChild(content);
      clip.appendChild(sheen);
      strip.appendChild(clip);
      strip.appendChild(back);
      parent.appendChild(strip);

      stripNodes.push(strip);
      stripSheens.push(sheen);
      parent = strip;
    }
  }

  function applySoftCurl(progress, wobble = 0) {
    const arch = Math.sin(Math.max(0, Math.min(1, progress)) * Math.PI);
    const baseAngle = -progress * 176;

    stripNodes.forEach((strip, i) => {
      const t = i / (STRIP_COUNT - 1);
      let rotY = 0;
      let droopSkew = 0;
      let droopY = 0;

      if (i === 0) {
        rotY = baseAngle * 0.92;
      } else {
        const flexCurve = Math.sin(t * Math.PI * 0.95) * arch * 12.5;
        const elasticWave = Math.sin(t * Math.PI * 2.2) * wobble * 7.5;
        rotY = -flexCurve * 0.85 - (progress * 1.1) + elasticWave;
        droopSkew = arch * (1.2 + t * 2.4) * (progress < 0.55 ? 1 : -0.65) + wobble * 1.1;
        droopY = arch * t * 1.45;
      }

      strip.style.transform = `translateY(${droopY.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) skewY(${droopSkew.toFixed(2)}deg)`;

      const sheenPeak = Math.max(0, 1 - Math.abs(t - (1 - progress * 0.85)) * 2.4);
      const sheenAlpha = arch * sheenPeak * 0.55;
      stripSheens[i].style.opacity = sheenAlpha.toFixed(3);
      stripSheens[i].style.background = `linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,${(0.75 * sheenPeak).toFixed(2)}) 50%, rgba(0,0,0,${(0.14 * arch).toFixed(2)}) 100%)`;
    });

    underCurlShadow.style.opacity = (arch * 0.85).toFixed(3);
  }

  function renderBasePage(pageIndex) {
    baseSheetLayer.innerHTML = "";
    baseSheetLayer.appendChild(createSheetElement(pageIndex, true));
  }

  function updateIndicators() {
    pageIndicator.textContent = `${currentPage + 1} / ${totalPages} ページ`;
    prevBtn.disabled = currentPage === 0;
    nextBtn.disabled = currentPage >= totalPages - 1;
    pageDots.innerHTML = "";
    for (let i = 0; i < totalPages; i++) {
      const dot = document.createElement("span");
      dot.className = `page-dot ${i === currentPage ? "active" : ""}`;
      pageDots.appendChild(dot);
    }
  }

  function animateFlip(turningPage, targetPage, fromProgress, toProgress, duration = 420) {
    if (isAnimatingFlip) return;
    isAnimatingFlip = true;
    if (rafId) cancelAnimationFrame(rafId);

    renderBasePage(targetPage);
    buildCurlMesh(turningPage);
    curlOverlay.classList.add("active");
    sfx.flip();

    const start = performance.now();
    function frame(now) {
      const elapsed = now - start;
      const p = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = fromProgress + (toProgress - fromProgress) * eased;
      applySoftCurl(cur, 0);

      if (p < 1) {
        rafId = requestAnimationFrame(frame);
      } else {
        currentPage = targetPage;
        renderBasePage(currentPage);
        updateIndicators();
        sfx.settle();

        const wobbleStart = performance.now();
        const wobbleDur = 280;
        function wobbleFrame(wNow) {
          const wp = Math.min(1, (wNow - wobbleStart) / wobbleDur);
          const damp = Math.exp(-wp * 5.2) * Math.sin(wp * Math.PI * 3.5);
          applySoftCurl(toProgress, damp);
          if (wp < 1) {
            rafId = requestAnimationFrame(wobbleFrame);
          } else {
            curlOverlay.classList.remove("active");
            underCurlShadow.style.opacity = "0";
            isAnimatingFlip = false;
          }
        }
        rafId = requestAnimationFrame(wobbleFrame);
      }
    }
    rafId = requestAnimationFrame(frame);
  }

  prevBtn.addEventListener("click", () => {
    if (currentPage > 0 && !isAnimatingFlip) {
      animateFlip(currentPage - 1, currentPage - 1, 1, 0, 440);
    }
  });
  nextBtn.addEventListener("click", () => {
    if (currentPage < totalPages - 1 && !isAnimatingFlip) {
      animateFlip(currentPage, currentPage + 1, 0, 1, 440);
    }
  });

  stageWrap.addEventListener("pointerdown", (event) => {
    if (inspectOpen || isAnimatingFlip) return;
    if (event.target.closest(".nav-arrow")) return;
    isDragging = true;
    dragMoved = false;
    startX = event.clientX;
    startTime = performance.now();
    dragDir = 0;
    dragProgress = 0;
  });

  stageWrap.addEventListener("pointermove", (event) => {
    if (!isDragging || isAnimatingFlip) return;
    const dx = event.clientX - startX;
    if (!dragMoved && Math.abs(dx) > 8) {
      dragMoved = true;
      if (dx < 0 && currentPage < totalPages - 1) {
        dragDir = 1;
        dragTurningPage = currentPage;
        renderBasePage(currentPage + 1);
        buildCurlMesh(dragTurningPage);
        curlOverlay.classList.add("active");
      } else if (dx > 0 && currentPage > 0) {
        dragDir = -1;
        dragTurningPage = currentPage - 1;
        renderBasePage(currentPage);
        buildCurlMesh(dragTurningPage);
        curlOverlay.classList.add("active");
      } else {
        dragDir = 0;
      }
    }
    if (!dragMoved || dragDir === 0) return;

    const width = pagesArea.offsetWidth || 320;
    if (dragDir === 1) {
      dragProgress = Math.min(1, Math.max(0, -dx / width));
    } else {
      dragProgress = Math.min(1, Math.max(0, 1 - dx / width));
    }
    applySoftCurl(dragProgress, 0);
  });

  function finishDrag(event) {
    if (!isDragging) return;
    isDragging = false;
    if (!dragMoved || dragDir === 0) {
      setTimeout(() => { dragMoved = false; }, 0);
      return;
    }

    const dx = event.clientX - startX;
    const elapsed = Math.max(16, performance.now() - startTime);
    const velocity = Math.abs(dx) / elapsed;

    if (dragDir === 1) {
      if (dragProgress > 0.25 || velocity > 0.42) {
        animateFlip(dragTurningPage, currentPage + 1, dragProgress, 1, 320);
      } else {
        animateFlip(dragTurningPage, currentPage, dragProgress, 0, 260);
      }
    } else if (dragDir === -1) {
      if (dragProgress < 0.75 || velocity > 0.42) {
        animateFlip(dragTurningPage, currentPage - 1, dragProgress, 0, 320);
      } else {
        animateFlip(dragTurningPage, currentPage, dragProgress, 1, 260);
      }
    }
    setTimeout(() => { dragMoved = false; }, 20);
  }

  window.addEventListener("pointerup", finishDrag);
  window.addEventListener("pointercancel", finishDrag);

  function openCardInspect(card, cardEl) {
    if (inspectOpen) return;
    inspectOpen = true;
    isFlipped = false;
    currentCardEl = cardEl;
    const rect = cardEl.getBoundingClientRect();

    metaName.textContent = card.name || card.title || "トレカ";
    metaSub.textContent = card.series || "シリーズ未登録";
    metaTag.textContent = card.tag || "所持";
    flipCardBtn.textContent = "裏面を見る";

    flyFront.innerHTML = buildCardFrontHTML(card);
    bindImageFallback(flyFront);
    flyBack.innerHTML = buildCardBackHTML(card);
    bindImageFallback(flyBack);
    flyingInner.classList.remove("flipped");
    flyingInner.style.transform = "";

    flyingWrap.style.display = "block";
    flyingWrap.classList.remove("interactive");
    flyingWrap.style.transition = "none";
    flyingWrap.style.left = `${rect.left}px`;
    flyingWrap.style.top = `${rect.top}px`;
    flyingWrap.style.width = `${rect.width}px`;
    flyingWrap.style.height = `${rect.height}px`;

    cardEl.classList.add("extracted");
    sfx.slideOut();

    requestAnimationFrame(() => {
      flyingWrap.style.transition = "top 0.22s cubic-bezier(0.22, 1, 0.36, 1)";
      flyingWrap.style.top = `${rect.top - Math.min(72, rect.height * 0.55)}px`;

      setTimeout(() => {
        backdrop.classList.add("open");
        const targetW = Math.min(window.innerWidth * 0.72, 276);
        const targetH = targetW * (85 / 55);
        flyingWrap.style.transition = "all 0.36s cubic-bezier(0.16, 1, 0.3, 1)";
        flyingWrap.style.left = `${(window.innerWidth - targetW) / 2}px`;
        flyingWrap.style.top = `${Math.max(40, (window.innerHeight - targetH) / 2 - 38)}px`;
        flyingWrap.style.width = `${targetW}px`;
        flyingWrap.style.height = `${targetH}px`;

        setTimeout(() => {
          flyingWrap.classList.add("interactive");
          inspectPanel.classList.add("open");
        }, 260);
      }, 160);
    });
  }

  function closeCardInspect() {
    if (!inspectOpen || !currentCardEl) return;
    flyingWrap.classList.remove("interactive");
    inspectPanel.classList.remove("open");
    backdrop.classList.remove("open");
    flyHolo.style.opacity = "0";
    flyingInner.classList.remove("flipped");
    flyingInner.style.transform = "";

    const rect = currentCardEl.getBoundingClientRect();
    sfx.slideIn();

    flyingWrap.style.transition = "all 0.32s cubic-bezier(0.22, 1, 0.36, 1)";
    flyingWrap.style.left = `${rect.left}px`;
    flyingWrap.style.top = `${rect.top - Math.min(64, rect.height * 0.48)}px`;
    flyingWrap.style.width = `${rect.width}px`;
    flyingWrap.style.height = `${rect.height}px`;

    setTimeout(() => {
      flyingWrap.style.transition = "top 0.2s cubic-bezier(0.32, 0, 0.67, 0)";
      flyingWrap.style.top = `${rect.top}px`;
      setTimeout(() => {
        currentCardEl.classList.remove("extracted");
        flyingWrap.style.display = "none";
        currentCardEl = null;
        inspectOpen = false;
      }, 200);
    }, 280);
  }

  backdrop.addEventListener("click", closeCardInspect);
  closeInspectBtn.addEventListener("click", closeCardInspect);
  flipCardBtn.addEventListener("click", () => {
    isFlipped = !isFlipped;
    sfx.click();
    flyingInner.style.transform = "";
    flyingInner.classList.toggle("flipped", isFlipped);
    flipCardBtn.textContent = isFlipped ? "表面を見る" : "裏面を見る";
  });

  flyingWrap.addEventListener("pointermove", (event) => {
    if (!flyingWrap.classList.contains("interactive")) return;
    const rect = flyingWrap.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    flyingInner.style.transition = "transform 0.08s ease-out";
    flyingInner.style.transform = `rotateX(${(0.5 - py) * 20}deg) rotateY(${(px - 0.5) * 26 + (isFlipped ? 180 : 0)}deg)`;
    flyHolo.style.opacity = "0.55";
    flyHolo.style.backgroundPosition = `${px * 100}% ${py * 100}%`;
  });

  flyingWrap.addEventListener("pointerleave", () => {
    if (!flyingWrap.classList.contains("interactive")) return;
    flyingInner.style.transition = "transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)";
    flyingInner.style.transform = isFlipped ? "rotateY(180deg)" : "";
    flyHolo.style.opacity = "0";
  });

  const coverButtons = Array.from(root.querySelectorAll(".cover-dot"));
  const validCovers = new Set(["clear", "pink", "ivory", "lavender"]);
  const storedCover = readStoredValue(STORAGE_COVER_KEY);
  const initialCover = validCovers.has(storedCover) ? storedCover : "pink";
  root.dataset.cover = initialCover;
  coverButtons.forEach((dot) => {
    dot.classList.toggle("active", dot.dataset.color === initialCover);
    dot.addEventListener("click", () => {
      const color = dot.dataset.color;
      if (!validCovers.has(color)) return;
      sfx.click();
      coverButtons.forEach((button) => button.classList.remove("active"));
      dot.classList.add("active");
      root.dataset.cover = color;
      storeValue(STORAGE_COVER_KEY, color);
    });
  });

  const storedSound = readStoredValue(STORAGE_SOUND_KEY);
  soundEnabled = storedSound === null ? true : storedSound === "true";
  soundToggle.classList.toggle("off", !soundEnabled);
  soundToggle.setAttribute("aria-pressed", String(soundEnabled));
  soundIcon.textContent = soundEnabled ? "♪" : "×";
  soundToggle.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    soundToggle.classList.toggle("off", !soundEnabled);
    soundToggle.setAttribute("aria-pressed", String(soundEnabled));
    soundIcon.textContent = soundEnabled ? "♪" : "×";
    storeValue(STORAGE_SOUND_KEY, String(soundEnabled));
    if (soundEnabled) sfx.click();
  });

  function setOwnedCards(items) {
    const cards = (Array.isArray(items) ? items : []).map((item, index) => {
      const tags = Array.isArray(item.tags) ? item.tags.join("・") : item.tags;
      const name = item.member || item.title || "トレカ";
      return {
        id: String(item.id || index),
        name,
        title: item.title || name,
        member: item.member || "",
        series: item.series || item.albumName || "",
        albumName: item.albumName || "",
        kpopGroup: item.kpopGroup || "",
        tag: String(item.tag || tags || item.albumName || item.kpopGroup || "所持"),
        image: String(item.image || ""),
        backImageUrl: String(item.backImageUrl || ""),
        tilt: [-0.3, 0.25, -0.2, 0.3][index % 4]
      };
    });

    PAGES = [];
    for (let i = 0; i < cards.length; i += 4) {
      const page = cards.slice(i, i + 4);
      while (page.length < 4) page.push(null);
      PAGES.push(page);
    }
    if (PAGES.length === 0) PAGES = [[null, null, null, null]];
    totalPages = PAGES.length;
    currentPage = Math.min(currentPage, totalPages - 1);
    renderBasePage(currentPage);
    updateIndicators();
    return cards.length;
  }

  window.openOwnedBinderV2 = async function () {
    if (inspectOpen) {
      if (currentCardEl) currentCardEl.classList.remove("extracted");
      inspectOpen = false;
      currentCardEl = null;
      isFlipped = false;
      backdrop.classList.remove("open");
      inspectPanel.classList.remove("open");
      flyingWrap.classList.remove("interactive");
      flyingWrap.style.display = "none";
      flyingInner.classList.remove("flipped");
      flyingInner.style.transform = "";
      flyHolo.style.opacity = "0";
    }
    const sequence = ++loadSequence;
    hint.textContent = "所持トレカを読み込んでいます…";
    try {
      if (typeof window.ensureMyCardPhotosLoaded === "function") {
        await window.ensureMyCardPhotosLoaded();
      }
      if (typeof window.getMyCardsForDigitalBinder !== "function") {
        throw new Error("所持トレカの読み込み機能が利用できません。");
      }
      const cards = window.getMyCardsForDigitalBinder("give");
      if (!Array.isArray(cards)) {
        throw new Error("所持トレカデータの形式が正しくありません。");
      }
      if (sequence !== loadSequence) return;
      currentPage = 0;
      const count = setOwnedCards(cards);
      hint.textContent = count ? HINT_TEXT : "所持トレカがありません";
    } catch (error) {
      if (sequence !== loadSequence) return;
      console.error("所持トレカバインダーを読み込めません:", error);
      hint.textContent = "所持トレカを読み込めませんでした";
      setOwnedCards([]);
    }
  };

  renderBasePage(currentPage);
  updateIndicators();
})();
