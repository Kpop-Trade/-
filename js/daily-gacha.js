(function () {
  "use strict";

  const STORAGE_PREFIX = "mybias-daily-gacha-v1:";
  const FORTUNES = [
    "今日は推しとの縁が深まりそう。小さな幸運も見逃さないで！",
    "推し運上昇中！気になるカードや投稿をチェックしてみて。",
    "好きな気持ちがパワーになる日。素敵な出会いがありますように。",
    "今日は直感が冴える日。ピンときたカードを大切に！"
  ];
  let uid = "";
  let api = null;
  let state = null;
  let cache = null;
  let requestId = 0;
  let opening = false;
  let pointerStartX = null;

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function readCache(userId) {
    try {
      const value = JSON.parse(localStorage.getItem(STORAGE_PREFIX + userId) || "null");
      return value && typeof value === "object" ? value : {};
    } catch (error) {
      console.warn("Daily gacha local cache could not be read:", error);
      return {};
    }
  }

  function writeCache() {
    if (!uid || !state) return;
    cache = {
      today: state.today,
      streak: state.streak,
      total: state.total,
      collectorPoints: state.collectorPoints,
      todayCard: state.todayCard,
      todayRarity: state.todayRarity,
      todayPoints: state.todayPoints,
      claimed: state.claimed,
      dismissedDate: cache?.dismissedDate || ""
    };
    try {
      localStorage.setItem(STORAGE_PREFIX + uid, JSON.stringify(cache));
    } catch (error) {
      console.warn("Daily gacha local cache could not be saved:", error);
    }
  }

  function normalizeState(value) {
    const data = value && typeof value === "object" ? value : {};
    const today = /^\d{4}-\d{2}-\d{2}$/.test(data.today || "") ? data.today : "";
    return {
      today,
      claimed: data.claimed === true || (!!today && data.lastDate === today),
      streak: Math.max(0, Number(data.streak) || 0),
      total: Math.max(0, Number(data.total) || 0),
      collectorPoints: Math.max(0, Number(data.collectorPoints) || 0),
      todayCard: data.todayCard && typeof data.todayCard === "object" ? data.todayCard : null,
      todayRarity: String(data.todayRarity || ""),
      todayPoints: Math.max(0, Number(data.todayPoints) || 0)
    };
  }

  function badgeMarkup() {
    if (!uid || !state) return "";
    const streak = state.streak;
    const icon = streak >= 7 ? "💎" : "🔥";
    const streakLabel = streak > 0 ? `${icon} ${streak}日連続` : "🌱 チェックイン";
    return `<span class="dg-badge dg-streak">${streakLabel}</span><span class="dg-badge dg-points">⭐ ${state.collectorPoints.toLocaleString("ja-JP")} pt</span>`;
  }

  function ensureUi() {
    if (!document.body) return;
    if (!document.getElementById("daily-gacha-style")) {
      const style = document.createElement("style");
      style.id = "daily-gacha-style";
      style.textContent = `
        .dg-badge{display:inline-flex;align-items:center;white-space:nowrap;border:1px solid rgba(255,255,255,.75);border-radius:999px;padding:3px 8px;background:rgba(255,255,255,.78);font-size:10px;font-weight:800;color:#5d456c;box-shadow:0 2px 8px #70518514}
        .dg-streak{color:#a34862}.dg-points{color:#8b6a12}
        .dg-pill{position:fixed;z-index:10030;left:50%;bottom:max(18px,env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;align-items:center;gap:6px;max-width:calc(100vw - 24px);padding:5px;border:1px solid #ffffffb8;border-radius:999px;background:linear-gradient(110deg,#fff8fd,#f4fbff 52%,#fff7e6);box-shadow:0 12px 35px #49315135}
        .dg-pill[hidden],.dg-modal[hidden]{display:none}
        .dg-pill-open{border:0;border-radius:999px;background:transparent;padding:10px 14px;color:#604263;font-size:12px;font-weight:800;white-space:nowrap}
        .dg-pill-close{width:32px;height:32px;border:0;border-radius:50%;background:#ffffffa8;color:#705f75;font-size:18px}
        .dg-modal{position:fixed;inset:0;z-index:10050;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(23,14,31,.72);backdrop-filter:blur(8px);opacity:0;transition:opacity .2s}
        .dg-modal.dg-visible{opacity:1}
        .dg-dialog{position:relative;width:min(100%,390px);max-height:min(90dvh,760px);overflow:auto;border:1px solid #ffffff9c;border-radius:28px;background:linear-gradient(145deg,#fffafd,#f4f4ff 58%,#fff9f4);padding:20px;box-shadow:0 24px 80px #09020d66;color:#36243f}
        .dg-close{position:absolute;right:12px;top:12px;z-index:5;width:34px;height:34px;border:1px solid #fff;border-radius:50%;background:#ffffffc9;font-size:20px;color:#654e6d}
        .dg-title{margin:0 36px 2px 0;font-size:18px;font-weight:900;letter-spacing:.02em}
        .dg-subtitle{margin:0 0 16px;color:#786783;font-size:11px}
        .dg-pack-stage{position:relative;display:grid;place-items:center;min-height:290px;perspective:900px;overflow:hidden;border-radius:22px;background:radial-gradient(ellipse at 50% 80%,#ffcbe7 0,transparent 58%),linear-gradient(145deg,#f9f8ff,#fdf5fa 52%,#fff8e9)}
        .dg-pack{position:relative;width:194px;height:252px;border:2px solid #fff;border-radius:15px;background:linear-gradient(135deg,#d9dce8,#fdf4fa 28%,#f3bfd8 49%,#faf8ff 68%,#bbc1d3);box-shadow:0 14px 30px #6b426c38,inset 0 0 20px #ffffffb5;overflow:hidden;transform:rotate(-2deg)}
        .dg-pack:before{content:"";position:absolute;inset:-40% -70%;background:linear-gradient(110deg,transparent 35%,#ffffffa8 47%,#fff3 53%,transparent 62%);animation:dg-shine 3.2s linear infinite}
        .dg-pack-top{position:absolute;inset:0 0 auto;height:48px;border-bottom:1px dashed #fff;background:linear-gradient(110deg,#b7b9c9,#ffcee7,#fff 52%,#c2bed1);transition:transform .65s cubic-bezier(.2,.8,.2,1),opacity .5s}
        .dg-pack-logo{position:absolute;left:0;right:0;top:68px;text-align:center;font-size:17px;font-weight:1000;letter-spacing:.06em;color:#694860;text-shadow:0 1px #fff}
        .dg-pack-copy{position:absolute;left:0;right:0;top:98px;text-align:center;color:#8e728b;font-size:9px;font-weight:800;letter-spacing:.22em}
        .dg-pack-mark{position:absolute;left:50%;top:128px;width:66px;height:66px;display:grid;place-items:center;transform:translateX(-50%);border:1px solid #fff;border-radius:50%;background:linear-gradient(145deg,#fff8,#e8d2eb);box-shadow:0 0 22px #fff;font-size:30px}
        .dg-pack-bottom{position:absolute;left:0;right:0;bottom:15px;text-align:center;color:#876d83;font-size:8px;letter-spacing:.12em}
        .dg-tear{position:absolute;left:50%;top:11px;z-index:2;transform:translateX(-50%);width:100%;padding:0 5px;text-align:center}
        .dg-tear button{border:1px dashed #a16d91;border-radius:999px;background:#ffffffd9;padding:8px 10px;color:#694860;font-size:10px;font-weight:900;touch-action:pan-y}
        .dg-pack.dg-tearing .dg-pack-top{transform:translate(78px,-50px) rotate(24deg);opacity:0}
        .dg-pack.dg-tearing{animation:dg-pack-shake .35s ease-in-out 2}
        .dg-error{min-height:1.2em;margin-top:8px;color:#be3156;font-size:11px;font-weight:700;text-align:center}
        .dg-flash{position:absolute;inset:0;z-index:3;pointer-events:none;opacity:0;background:radial-gradient(circle,#fff 0,transparent 65%)}
        .dg-flash.dg-fire{animation:dg-flash .75s ease-out}
        .dg-flash.dg-ur{background:conic-gradient(from 0deg,#ff4565,#ffdf5b,#7affd3,#55aaff,#d45dff,#ff4565);mix-blend-mode:screen;animation:dg-ur-flash .9s ease-out,dg-rainbow .9s ease-out}
        .dg-result-scene{position:relative;display:grid;place-items:center;min-height:340px;perspective:1100px;overflow:hidden;border-radius:22px;background:radial-gradient(ellipse at 50% 82%,#ffdfef 0,transparent 58%),linear-gradient(145deg,#fbf8ff,#fff)}
        .dg-card{position:relative;width:205px;height:286px;padding:7px;border-radius:17px;background:linear-gradient(145deg,#fff,#b8beca 35%,#fff 52%,#d1c8d7);box-shadow:0 16px 38px #42224e38;transform:translateY(25px) rotateY(180deg);opacity:0;animation:dg-card-reveal .9s cubic-bezier(.2,.8,.2,1) forwards}
        .dg-card[data-rarity="R"]{background:linear-gradient(135deg,#a8efff,#38a8d5,#eaffff,#5eb8e6)}
        .dg-card[data-rarity="SR"]{background:linear-gradient(135deg,#9d57d2,#ffd4bd,#e8a4c4,#8656c8)}
        .dg-card[data-rarity="SSR"]{background:linear-gradient(120deg,#ff3e80,#ffc846,#42e8d2,#748bff,#db54f5,#ff3e80);background-size:250% 250%;animation:dg-card-reveal .9s cubic-bezier(.2,.8,.2,1) forwards,dg-rainbow 4s linear infinite}
        .dg-card[data-rarity="UR"]{background:linear-gradient(130deg,#ffef9f,#fff,#ff7de1,#77ffec,#b384ff,#fff0a8);background-size:250% 250%;animation:dg-card-reveal .9s cubic-bezier(.2,.8,.2,1) forwards,dg-rainbow 2.5s linear infinite;box-shadow:0 0 28px #ffe46d,0 0 70px #df81ff8c}
        .dg-card-face{position:relative;display:flex;height:100%;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;border:1px solid #ffffffc7;border-radius:12px;background:linear-gradient(145deg,#ffffffed,#f8eaffd9 55%,#fff3e5e8);text-align:center}
        .dg-card-face:after{content:"";position:absolute;inset:-60% -80%;background:linear-gradient(110deg,transparent 40%,#fff9 49%,transparent 59%);transform:translateX(-50%);animation:dg-shine 2.8s linear infinite}
        .dg-rarity{position:absolute;left:10px;top:10px;z-index:1;border:1px solid #fff;border-radius:999px;background:#ffffffdc;padding:4px 9px;color:#563456;font-size:12px;font-weight:1000;letter-spacing:.12em}
        .dg-card-image{width:100%;height:100%;position:absolute;inset:0;object-fit:cover}
        .dg-card-image-backdrop{position:absolute;inset:0;background:radial-gradient(circle at 50% 40%,#fff 0,#e6d9f5 40%,#eac4d8 100%)}
        .dg-card-copy{position:relative;z-index:1;margin-top:auto;width:100%;padding:70px 10px 16px;background:linear-gradient(transparent,#ffffffec 36%);color:#4d3656}
        .dg-card-name{font-size:15px;font-weight:1000;line-height:1.25}
        .dg-card-meta{margin-top:5px;font-size:10px;font-weight:700;color:#826b88}
        .dg-result-points{margin:13px 0 5px;text-align:center;font-size:15px;font-weight:900;color:#6b426e}
        .dg-result-total{text-align:center;font-size:11px;font-weight:800;color:#87728b}
        .dg-fortune{margin:10px 0 0;text-align:center;font-size:12px;line-height:1.55;color:#715d77}
        .dg-want{width:100%;margin-top:13px;border:0;border-radius:999px;background:linear-gradient(100deg,#e85a95,#b868dc);padding:12px 14px;color:#fff;font-size:12px;font-weight:900;box-shadow:0 7px 18px #bf5b9838}
        .dg-confetti{position:absolute;inset:0;z-index:4;overflow:hidden;pointer-events:none}
        .dg-confetti i{position:absolute;top:-12px;width:8px;height:13px;border-radius:2px;background:hsl(var(--hue),90%,60%);animation:dg-confetti-fall 1.8s ease-in forwards}
        @keyframes dg-shine{to{transform:translateX(70%)}}
        @keyframes dg-pack-shake{25%{transform:rotate(-5deg) translateX(-4px)}75%{transform:rotate(4deg) translateX(4px)}}
        @keyframes dg-card-reveal{to{transform:translateY(0) rotateY(0);opacity:1}}
        @keyframes dg-flash{0%{opacity:0}18%{opacity:.95}100%{opacity:0}}
        @keyframes dg-ur-flash{0%{opacity:0}15%{opacity:.9}100%{opacity:0}}
        @keyframes dg-rainbow{0%{background-position:0 50%;filter:hue-rotate(0)}100%{background-position:100% 50%;filter:hue-rotate(360deg)}}
        @keyframes dg-confetti-fall{to{transform:translateY(390px) rotate(680deg);opacity:0}}
        @media(prefers-reduced-motion:reduce){.dg-pack:before,.dg-card-face:after{animation:none}.dg-card,.dg-pack.dg-tearing,.dg-flash,.dg-confetti i{animation-duration:.01ms!important}}
      `;
      document.head.appendChild(style);
    }

    let pill = document.getElementById("daily-gacha-pill");
    if (!pill) {
      pill = document.createElement("div");
      pill.id = "daily-gacha-pill";
      pill.className = "dg-pill";
      pill.hidden = true;
      pill.innerHTML = `<button type="button" class="dg-pill-open" data-dg-open>✨ 本日の無料トレカパックが届きました！（1日1回チェックイン）</button><button type="button" class="dg-pill-close" data-dg-dismiss aria-label="今日は閉じる">×</button>`;
      document.body.appendChild(pill);
      pill.addEventListener("click", (event) => {
        const action = event.target.closest("[data-dg-dismiss]");
        if (action) {
          event.stopPropagation();
          dismissOffer();
        } else if (event.target.closest("[data-dg-open]")) {
          open();
        }
      });
    }

    let modal = document.getElementById("daily-gacha-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "daily-gacha-modal";
      modal.className = "dg-modal";
      modal.hidden = true;
      modal.setAttribute("aria-hidden", "true");
      modal.innerHTML = `<section class="dg-dialog" role="dialog" aria-modal="true" aria-labelledby="dg-title"><button type="button" class="dg-close" data-dg-action="close" aria-label="閉じる">×</button><div data-dg-content></div></section>`;
      document.body.appendChild(modal);
      modal.addEventListener("click", (event) => {
        const button = event.target.closest("[data-dg-action]");
        if (button) {
          const action = button.dataset.dgAction;
          if (action === "close") close();
          else if (action === "reveal") revealPack();
          else if (action === "want") addToWant(button);
          return;
        }
        if (event.target === modal) close();
      });
      modal.addEventListener("pointerdown", (event) => {
        if (event.target.closest(".dg-tear")) pointerStartX = event.clientX;
      });
      modal.addEventListener("pointerup", (event) => {
        if (pointerStartX == null) return;
        const distance = Math.abs(event.clientX - pointerStartX);
        pointerStartX = null;
        if (distance >= 35 && event.target.closest(".dg-tear")) revealPack();
      });
    }
  }

  function currentDate() {
    return state?.today || new Date().toLocaleDateString("sv-SE");
  }

  function renderOffer() {
    const pill = document.getElementById("daily-gacha-pill");
    if (!pill) return;
    const show = !!uid && !!state && !state.claimed && cache?.dismissedDate !== currentDate();
    pill.hidden = !show;
  }

  function renderBadges() {
    const markup = badgeMarkup();
    ["daily-gacha-header-badges", "daily-gacha-mypage-badges"].forEach((id) => {
      const host = document.getElementById(id);
      if (!host) return;
      host.innerHTML = markup;
      host.classList.toggle("hidden", !markup);
    });
  }

  function setState(value) {
    state = normalizeState(value);
    writeCache();
    renderBadges();
    renderOffer();
    const modal = document.getElementById("daily-gacha-modal");
    if (modal && !modal.hidden) renderModal();
  }

  async function loadState(token) {
    if (!api || !uid) return;
    const activeToken = token == null ? requestId : token;
    const data = await api.getState();
    if (activeToken !== requestId || !uid) return;
    setState(data);
  }

  function renderModal(errorText = "") {
    const modal = document.getElementById("daily-gacha-modal");
    const content = modal?.querySelector("[data-dg-content]");
    if (!content) return;
    content.innerHTML = `<h2 class="dg-title" id="dg-title">✨ MyBias DAILY PACK</h2><p class="dg-subtitle">1日1回のコレクターズチェックイン</p>${state?.claimed ? renderResult() : renderPack()}<div class="dg-error" role="status">${escapeHtml(errorText)}</div>`;
  }

  function renderPack() {
    return `<div class="dg-pack-stage"><div class="dg-pack"><div class="dg-pack-top"></div><div class="dg-pack-logo">MyBias</div><div class="dg-pack-copy">DAILY PACK</div><div class="dg-pack-mark">✨</div><div class="dg-pack-bottom">COLLECTOR'S CHECK-IN</div></div><div class="dg-tear"><button type="button" data-dg-action="reveal">✂️ 横にスワイプ、またはタップして開封！</button></div><div class="dg-flash"></div></div>`;
  }

  function renderConfetti() {
    return `<div class="dg-confetti" aria-hidden="true">${Array.from({ length: 34 }, (_, index) =>
      `<i style="left:${Math.round(Math.random() * 100)}%;--hue:${Math.round(Math.random() * 360)};animation-delay:${(Math.random() * 0.6).toFixed(2)}s"></i>`
    ).join("")}</div>`;
  }

  function renderResult() {
    const card = state.todayCard || {};
    const rarity = ["N", "R", "SR", "SSR", "UR"].includes(state.todayRarity) ? state.todayRarity : "N";
    const imageUrl = /^https:\/\/[^\s"'<>]+$/i.test(String(card.imageUrl || "")) ? card.imageUrl : "";
    const cardName = String(card.name || "本日のコレクションカード");
    const meta = [card.group, card.albumName, card.member].filter(Boolean).join(" ・ ");
    const canWant = !!card.id && !String(card.id).startsWith("daily-gacha-")
      && typeof api?.isCardUnowned === "function" && api.isCardUnowned(String(card.id));
    const effects = rarity === "UR"
      ? `<div class="dg-flash dg-ur"></div>${renderConfetti()}`
      : ["SSR", "SR"].includes(rarity) ? `<div class="dg-flash dg-fire"></div>` : "";
    return `<div class="dg-result-scene" data-rarity="${rarity}"><article class="dg-card" data-rarity="${rarity}"><div class="dg-card-face">${imageUrl ? `<img class="dg-card-image" src="${escapeHtml(imageUrl)}" alt="" loading="lazy">` : `<div class="dg-card-image-backdrop"></div>`}<span class="dg-rarity">${rarity}</span><div class="dg-card-copy"><div class="dg-card-name">${escapeHtml(cardName)}</div>${meta ? `<div class="dg-card-meta">${escapeHtml(meta)}</div>` : ""}</div></div></article>${effects}</div><div class="dg-result-points">🎉 +${state.todayPoints.toLocaleString("ja-JP")} pt 獲得！</div><div class="dg-result-total">累計: ${state.collectorPoints.toLocaleString("ja-JP")} pt</div><p class="dg-fortune">🔮 ${FORTUNES[Math.floor(Math.random() * FORTUNES.length)]}</p>${canWant ? `<button type="button" class="dg-want" data-dg-action="want" data-card-id="${escapeHtml(card.id)}">＋ 欲しい（求）リストに追加する</button>` : ""}<button type="button" class="dg-want" data-dg-action="close">閉じる</button>`;
  }

  function open() {
    ensureUi();
    const modal = document.getElementById("daily-gacha-modal");
    if (!uid || !modal) return;
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => modal.classList.add("dg-visible"));
    renderModal();
    if (!state && api) {
      const token = requestId;
      loadState(token).catch((error) => {
        if (token !== requestId) return;
        console.error("Daily gacha state could not be loaded:", error);
        renderModal("本日の状態を読み込めませんでした。時間をおいてもう一度お試しください。");
      });
    }
  }

  function close() {
    const modal = document.getElementById("daily-gacha-modal");
    if (modal) {
      modal.classList.remove("dg-visible");
      modal.hidden = true;
      modal.setAttribute("aria-hidden", "true");
    }
    dismissOffer();
  }

  function dismissOffer() {
    if (!uid) return;
    cache = { ...(cache || {}), dismissedDate: currentDate() };
    writeCache();
    renderOffer();
  }

  async function revealPack() {
    if (!uid || !api || opening || state?.claimed) return;
    const claimUid = uid;
    const token = ++requestId;
    opening = true;
    const pack = document.querySelector("#daily-gacha-modal .dg-pack");
    const trigger = document.querySelector("#daily-gacha-modal [data-dg-action='reveal']");
    if (pack) pack.classList.add("dg-tearing");
    if (trigger) trigger.disabled = true;
    try {
      const cards = typeof api.getCards === "function" ? await api.getCards() : [];
      const result = await api.claim(Array.isArray(cards) ? cards : []);
      await new Promise((resolve) => setTimeout(resolve, 650));
      if (claimUid !== uid || token !== requestId) return;
      setState({ ...result, claimed: true });
    } catch (error) {
      if (claimUid !== uid || token !== requestId) return;
      console.error("Daily gacha claim failed:", error);
      if (pack) pack.classList.remove("dg-tearing");
      if (trigger) trigger.disabled = false;
      renderModal("開封できませんでした。通信状態をご確認のうえ、もう一度お試しください。");
    } finally {
      if (token === requestId) opening = false;
    }
  }

  async function addToWant(button) {
    const cardId = String(button.dataset.cardId || "");
    if (!cardId || !api || typeof api.addToWant !== "function") return;
    button.disabled = true;
    try {
      await api.addToWant(cardId);
      button.textContent = "✓ 欲しいリストに追加しました";
      button.removeAttribute("data-dg-action");
    } catch (error) {
      console.error("Daily gacha card could not be added to want list:", error);
      const errorHost = document.querySelector("#daily-gacha-modal .dg-error");
      if (errorHost) errorHost.textContent = "欲しいリストへの追加に失敗しました。もう一度お試しください。";
      button.disabled = false;
    }
  }

  function setUser(user, userApi) {
    ensureUi();
    requestId += 1;
    const nextUid = user && typeof user.uid === "string" ? user.uid : "";
    if (!nextUid) {
      uid = "";
      api = null;
      state = null;
      cache = null;
      opening = false;
      renderBadges();
      renderOffer();
      const modal = document.getElementById("daily-gacha-modal");
      if (modal) modal.hidden = true;
      return;
    }
    if (uid === nextUid && api) return;
    opening = false;
    pointerStartX = null;
    uid = nextUid;
    api = userApi;
    cache = readCache(uid);
    state = cache.today === new Date().toLocaleDateString("sv-SE") ? normalizeState(cache) : null;
    renderBadges();
    renderOffer();
    const token = requestId;
    loadState(token).catch((error) => {
      if (token !== requestId || uid !== nextUid) return;
      console.error("Daily gacha state could not be loaded:", error);
      const host = document.getElementById("daily-gacha-mypage-badges");
      if (host) {
        host.innerHTML = `<span class="dg-badge">報酬情報を読み込めません</span>`;
        host.classList.remove("hidden");
      }
    });
  }

  document.addEventListener("DOMContentLoaded", ensureUi, { once: true });
  ensureUi();
  window.DailyGacha = { setUser, open };
})();
