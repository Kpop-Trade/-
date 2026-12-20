(function () {
  "use strict";

  const STORAGE_PREFIX = "mybias-daily-gacha-v1:";
  const FORTUNES = [
    "今日は推しとの縁が深まりそう。小さな幸運も見逃さないで！",
    "推し運上昇中！気になるカードや投稿をチェックしてみて。",
    "好きな気持ちがパワーになる日。素敵な出会いがありますように。",
    "今日は直感が冴える日。ピンときたカードを大切に！"
  ];
  const GACHA_FX_CONFIG = Object.freeze({
    swipeThreshold: 0.78,
    resistanceRarities: ["SR", "SSR", "UR"],
    promotionChance: 0.35,
    minimumSwipe: 8,
    timing: {
      N: 520, R: 700, SR: 1150, SSR: 1450, UR: 1800,
      cutIn: 880, tear: 550, resistance: 620, float: 3200, heartbeat: 750, holo: 2500, replay: 720
    },
    palette: {
      N: { accent: "#f4fbff", glow: "rgba(255,255,255,.55)", strength: 0.3 },
      R: { accent: "#4bc8f3", glow: "rgba(95,222,255,.68)", strength: 0.48 },
      SR: { accent: "#cb73ff", glow: "rgba(237,111,255,.78)", strength: 0.66 },
      SSR: { accent: "#ffd05a", glow: "rgba(255,185,43,.9)", strength: 0.82 },
      UR: { accent: "#f581ff", glow: "rgba(255,255,255,.98)", strength: 1 }
    },
    particles: { max: 180, dragCount: 3, burstCount: 54, gravity: 0.035 },
    audio: { tearBaseHz: 120, tearHzPerSpeed: 2.2, heartbeatHz: 48 },
    vibration: { teaser: [45, 25, 65, 35, 90], resistance: [32, 24, 42], SR: [55, 35, 85], SSR: [80, 35, 120, 35, 170], UR: [110, 40, 170, 45, 240] }
  });
  let uid = "";
  let api = null;
  let state = null;
  let cache = null;
  let wins = [];
  let collectionOpen = false;
  let collectionDealPending = false;
  let requestId = 0;
  let opening = false;
  let pointerStartX = null;
  let tearProgress = 0;
  let hasResisted = false;
  let resistanceCooling = false;
  let tearCompleting = false;
  let resistanceTimer = 0;
  let tearOpenTimer = 0;
  let previewRarity = "";
  let previewPromoted = false;
  let fxCanvas = null;
  let fxContext = null;
  let fxFrame = 0;
  let fxParticles = [];
  let tearLine = null;
  let audioContext = null;
  let audioMuted = false;
  let lastTearSoundAt = 0;
  let fxListenersBound = false;
  let threeModulePromise = null;
  let threePack = null;
  let threePackCanvas = null;
  let threePackFrame = 0;
  let threePackLastFrameAt = 0;
  let lastScissorStep = 0;
  const THREE_CDN_URL = "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js";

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

  const WINS_PREFIX = "mybias-daily-gacha-wins-v1:";

  function sanitizeWin(entry) {
    if (!entry || typeof entry !== "object") return null;
    const id = String(entry.id || "").trim().slice(0, 120);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(entry.date || "") ? entry.date : "";
    if (!id || !date) return null;
    return {
      date,
      id,
      name: String(entry.name || "トレカ").slice(0, 120),
      member: String(entry.member || "").slice(0, 60),
      albumName: String(entry.albumName || "").slice(0, 100),
      group: String(entry.group || "").slice(0, 60),
      imageUrl: safeImageUrl(entry.imageUrl) || "",
      rarity: ["N", "R", "SR", "SSR", "UR"].includes(entry.rarity) ? entry.rarity : "N",
      points: Math.max(0, Math.floor(Number(entry.points) || 0))
    };
  }

  function mergeWins(...lists) {
    const byKey = new Map();
    lists.flat().forEach((entry) => {
      const win = sanitizeWin(entry);
      if (!win) return;
      const key = `${win.date}:${win.id}`;
      const prev = byKey.get(key);
      byKey.set(key, {
        ...(prev || {}),
        ...win,
        imageUrl: win.imageUrl || prev?.imageUrl || ""
      });
    });
    return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).slice(-180);
  }

  function readWins(userId) {
    try {
      const value = JSON.parse(localStorage.getItem(WINS_PREFIX + userId) || "[]");
      return Array.isArray(value) ? mergeWins(value) : [];
    } catch (_) {
      return [];
    }
  }

  function writeWins() {
    if (!uid) return;
    try {
      localStorage.setItem(WINS_PREFIX + uid, JSON.stringify(wins));
    } catch (error) {
      console.warn("Daily gacha win list could not be saved:", error);
    }
  }

  function rememberWin(card, rarity, points, date) {
    const win = sanitizeWin({
      ...(card && typeof card === "object" ? card : {}),
      date: date || currentDate(),
      rarity,
      points,
      imageUrl: resolveCardImageById(card) || card?.imageUrl || ""
    });
    if (!win) return;
    wins = mergeWins(wins, [win]);
    writeWins();
  }

  function collectionWins() {
    const list = mergeWins(wins);
    if (state?.claimed && state.todayCard) {
      return mergeWins(list, [{
        ...state.todayCard,
        date: state.today || currentDate(),
        rarity: state.todayRarity,
        points: state.todayPoints,
        imageUrl: resolveCardImageById(state.todayCard) || state.todayCard.imageUrl || ""
      }]);
    }
    return list;
  }

  function writeCache() {
    if (!uid || !state) return;
    cache = {
      today: state.today,
      streak: state.streak,
      total: state.total,
      collectorPoints: state.collectorPoints,
      totalPoints: state.totalPoints,
      lastDate: state.lastDate,
      todayCard: state.todayCard,
      todayRarity: state.todayRarity,
      todayPoints: state.todayPoints,
      todayPromoted: state.todayPromoted,
      pendingRarity: state.pendingRarity,
      pendingPromoted: state.pendingPromoted,
      cardFallbackImageUrl: state.cardFallbackImageUrl,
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
    const claimed = data.claimed === true || (!!today && data.lastDate === today);
    return {
      today,
      claimed,
      lastDate: typeof data.lastDate === "string" ? data.lastDate : (claimed ? today : ""),
      streak: Math.max(0, Number(data.streak) || 0),
      total: Math.max(0, Number(data.total) || 0),
      collectorPoints: Math.max(0, Number(data.collectorPoints) || 0),
      totalPoints: Math.max(0, Number(data.totalPoints) || 0),
      todayCard: data.todayCard && typeof data.todayCard === "object" ? data.todayCard : null,
      todayRarity: String(data.todayRarity || ""),
      todayPoints: Math.max(0, Number(data.todayPoints) || 0),
      todayPromoted: data.todayPromoted === true,
      pendingRarity: ["N", "R", "SR", "SSR", "UR"].includes(data.pendingRarity) ? data.pendingRarity : "",
      pendingPromoted: data.pendingPromoted === true,
      cardFallbackImageUrl: safeImageUrl(data.cardFallbackImageUrl)
    };
  }

  function badgeMarkup() {
    if (!uid || !state) return "";
    const streak = state.streak;
    const icon = streak >= 7 ? "💎" : "🔥";
    const streakLabel = streak > 0 ? `${icon} ${streak}日連続` : "🌱 チェックイン";
    return `<span class="dg-badge dg-streak">${streakLabel}</span>`;
  }

  function ensureUi() {
    if (!document.body) return;
    if (!document.getElementById("daily-gacha-style")) {
      const style = document.createElement("style");
      style.id = "daily-gacha-style";
      style.textContent = `
        .dg-badge{display:inline-flex;align-items:center;white-space:nowrap;border:1px solid rgba(255,255,255,.75);border-radius:999px;padding:3px 8px;background:rgba(255,255,255,.78);font-size:10px;font-weight:800;color:#5d456c;box-shadow:0 2px 8px #70518514}
        .dg-streak{color:#a34862}.dg-points{color:#8b6a12}
        .dg-pill{position:fixed;z-index:10030;left:50%;bottom:max(18px,var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)));transform:translateX(-50%);display:flex;align-items:center;gap:6px;max-width:calc(100vw - 24px);padding:5px;border:1px solid #ffffffb8;border-radius:999px;background:linear-gradient(110deg,#fff8fd,#f4fbff 52%,#fff7e6);box-shadow:0 12px 35px #49315135}
        .dg-pill[hidden],.dg-modal[hidden]{display:none}
        .dg-pill-open{border:0;border-radius:999px;background:transparent;padding:10px 14px;color:#604263;font-size:12px;font-weight:800;white-space:nowrap}
        .dg-pill-close{width:32px;height:32px;border:0;border-radius:50%;background:#ffffffa8;color:#705f75;font-size:18px}
        .dg-modal{position:fixed;inset:0;z-index:99999;width:100vw;height:100dvh;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:18px;background:rgba(23,14,31,.72);backdrop-filter:blur(8px);opacity:0;transition:opacity .2s}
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
        .dg-collection-open{width:100%;margin-top:10px;border:1px solid #ead7c4;border-radius:999px;background:#fff8f1;padding:11px 14px;color:#6b4632;font-size:12px;font-weight:900}
        .dg-table{position:relative;min-height:340px;overflow:visible;border-radius:18px;padding:28px 14px 18px;background:radial-gradient(ellipse at 28% 18%,#f6e2c6 0,transparent 42%),linear-gradient(165deg,#c98452,#8a5534 58%,#6a3f28);box-shadow:inset 0 0 0 7px #5a341f,inset 0 0 36px #3a1d1088}
        .dg-table-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 8px;align-items:start}
        .dg-table-card{position:relative;opacity:0;transform:translate(-34px,-52px) rotate(-16deg) scale(.82);filter:drop-shadow(0 8px 8px #2a140c66)}
        .dg-table-card.dg-table-card-land{animation:dg-table-drop .46s cubic-bezier(.18,.8,.22,1) forwards;animation-delay:var(--dg-drop-delay,0ms)}
        .dg-table-photo{position:relative;width:100%;aspect-ratio:63/88}
        .dg-table-photo img,.dg-table-fallback{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;border-radius:8px;border:2px solid #fffdf8;background:#efe4d8}
        .dg-table-rarity{position:absolute;left:5px;top:5px;border-radius:999px;background:#ffffffea;padding:2px 6px;color:#5b3a4e;font-size:9px;font-weight:900}
        .dg-table-name{margin-top:4px;color:#fffaf4;font-size:9px;font-weight:800;line-height:1.25;text-shadow:0 1px 2px #2a140c}
        .dg-table-empty{margin:48px 8px;color:#fff8ef;font-size:12px;font-weight:800;text-align:center}
        @keyframes dg-table-drop{70%{opacity:1;transform:translate(var(--dg-jitter-x,0px),5px) rotate(calc(var(--dg-tilt,0deg) + 3deg)) scale(1.04)}100%{opacity:1;transform:translate(var(--dg-jitter-x,0px),var(--dg-jitter-y,0px)) rotate(var(--dg-tilt,0deg)) scale(1)}}
        @media (prefers-reduced-motion:reduce){.dg-table-card{opacity:1;transform:none}.dg-table-card.dg-table-card-land{animation:none}}
        .dg-confetti{position:absolute;inset:0;z-index:4;overflow:hidden;pointer-events:none}
        .dg-confetti i{position:absolute;top:-12px;width:8px;height:13px;border-radius:2px;background:hsl(var(--hue),90%,60%);animation:dg-confetti-fall 1.8s ease-in forwards}
        .dg-confetti-gold i{background:hsl(var(--hue),98%,60%);box-shadow:0 0 8px #fff3a8}
        .dg-confetti-sky i{background:hsl(var(--hue),95%,68%);box-shadow:0 0 7px #baf5ff}
        .dg-confetti-white i{background:#fff;box-shadow:0 0 10px #fff}
        @keyframes dg-shine{to{transform:translateX(70%)}}
        @keyframes dg-pack-shake{25%{transform:rotate(-5deg) translateX(-4px)}75%{transform:rotate(4deg) translateX(4px)}}
        @keyframes dg-card-reveal{to{transform:translateY(0) rotateY(0);opacity:1}}
        @keyframes dg-flash{0%{opacity:0}18%{opacity:.95}100%{opacity:0}}
        @keyframes dg-ur-flash{0%{opacity:0}15%{opacity:.9}100%{opacity:0}}
        @keyframes dg-rainbow{0%{background-position:0 50%;filter:hue-rotate(0)}100%{background-position:100% 50%;filter:hue-rotate(360deg)}}
        @keyframes dg-confetti-fall{to{transform:translateY(390px) rotate(680deg);opacity:0}}
        .dg-pack[data-tease="SR"] .dg-pack-top{box-shadow:0 0 28px 8px #c875ff;filter:brightness(1.35)}
        .dg-pack[data-tease="SSR"] .dg-pack-top{box-shadow:0 0 32px 10px #ffd45a;filter:brightness(1.55)}
        .dg-pack[data-tease="UR"] .dg-pack-top{box-shadow:0 0 38px 12px #fff,0 0 70px 20px #ec54ff;filter:brightness(1.8)}
        .dg-pack-stage.dg-tease-SR .dg-tear button{border-color:#d6a0ff;box-shadow:0 0 17px #b85bff;color:#7137a5}
        .dg-pack-stage.dg-tease-SSR .dg-tear button{border-color:#ffe183;box-shadow:0 0 22px #ffc52e;color:#936318}
        .dg-pack-stage.dg-tease-UR .dg-tear button{border-color:#fff;box-shadow:0 0 24px #fff,0 0 46px #d84cff;color:#6b3289}
        .dg-pack.dg-promotion-tease:after{content:"";position:absolute;inset:-60%;background:conic-gradient(transparent,#ff65d4,#ffdf71,#66f6ff,#9a71ff,transparent);opacity:.7;animation:dg-ray-spin .8s linear infinite}
        .dg-pack[data-tease="UR"]{animation:dg-ur-shake .12s linear infinite}
        .dg-pack[data-tease="SSR"]{animation:dg-gold-shake .2s ease-in-out infinite}
        .dg-pack-stage.dg-reveal-n{animation:dg-white-pop .6s ease-out}
        .dg-pack-stage.dg-reveal-n:before{content:"";position:absolute;inset:0;z-index:2;pointer-events:none;background:radial-gradient(circle at 30% 25%,#fff 0 2px,transparent 4px),radial-gradient(circle at 70% 40%,#fff 0 2px,transparent 4px),radial-gradient(circle at 42% 72%,#fff 0 2px,transparent 4px);animation:dg-stars .6s ease-out}
        .dg-pack-stage.dg-reveal-r:before{content:"";position:absolute;inset:-30%;z-index:2;pointer-events:none;background:radial-gradient(circle at 25% 35%,#dffcff 0 2px,transparent 5px),radial-gradient(circle at 70% 68%,#9eeaff 0 2px,transparent 5px),repeating-linear-gradient(90deg,transparent 0 9%,#8ceaff88 10%,transparent 12% 20%);animation:dg-beams .9s ease-out}
        .dg-pack-stage.dg-reveal-sr{animation:dg-stage-dim .3s ease-out}
        .dg-pack-stage.dg-reveal-sr:after,.dg-pack-stage.dg-reveal-ssr:after,.dg-pack-stage.dg-reveal-ur:after{content:"";position:absolute;inset:12%;border:5px solid #ed89ff;border-radius:50%;box-shadow:0 0 25px #ff8be9,0 0 75px #9b64ff;animation:dg-shockwave 1.1s ease-out forwards;pointer-events:none}
        .dg-pack-stage.dg-reveal-ssr:after{border-color:#ffe28a;box-shadow:0 0 30px #ffc93f,0 0 90px #ff8a28}
        .dg-pack-stage.dg-reveal-ur:after{border-color:#fff;box-shadow:0 0 30px #fff,0 0 100px #d45dff,0 0 140px #62efff}
        .dg-pack-stage.dg-reveal-n,.dg-pack-stage.dg-reveal-r,.dg-pack-stage.dg-reveal-sr,.dg-pack-stage.dg-reveal-ssr,.dg-pack-stage.dg-reveal-ur{animation-duration:var(--dg-reveal-duration,.9s)}
        .dg-pack-stage.dg-reveal-ssr,.dg-pack-stage.dg-reveal-ur{animation:dg-stage-flash var(--dg-reveal-duration,.9s) ease-out}
        .dg-modal.dg-screen-shake{animation:dg-screen-shake .42s ease-in-out}
        .dg-cutscene{position:fixed;inset:0;z-index:30;display:grid;place-items:center;overflow:hidden;pointer-events:none;animation:dg-cutin .72s cubic-bezier(.15,.8,.2,1) both;background:radial-gradient(circle,#fff 0,transparent 62%);text-align:center}
        .dg-cutscene:before{content:"";position:absolute;inset:-55%;background:repeating-conic-gradient(from 0deg,transparent 0 8deg,#ffffff55 9deg 10deg,transparent 11deg 18deg);animation:dg-ray-spin 1.8s linear infinite}
        .dg-cutscene-label{position:relative;z-index:1;padding:12px 20px;border:2px solid #fff;border-radius:18px;background:#1f1437d9;color:#fff;font-size:clamp(25px,8vw,42px);font-weight:1000;letter-spacing:.04em;text-shadow:0 0 20px #fff;box-shadow:0 0 40px #fff}
        .dg-cutscene-SSR{background:radial-gradient(circle,#fff9d6 0,#eaa333d9 35%,#21130ceF 100%)}
        .dg-cutscene-SSR:before{background:repeating-conic-gradient(from 0deg,transparent 0 4deg,#fff1adbb 5deg 6deg,transparent 7deg 12deg)}
        .dg-cutscene-SSR .dg-cutscene-label{color:#fff3b0;text-shadow:0 0 18px #ffb52e,0 0 40px #ffe98b}
        .dg-cutscene-UR{background:radial-gradient(ellipse at 50% 45%,#4a1c76e8,#081229f5 65%),linear-gradient(120deg,#ff42a1aa,#ffdb4aaa,#58ffeaaa,#6383ffbb,#d755ffaa)}
        .dg-cutscene-UR:before{background:repeating-conic-gradient(from 0deg,transparent 0 5deg,#fff8 6deg 7deg,transparent 8deg 12deg)}
        .dg-cutscene-UR:after{content:"";position:absolute;inset:-20%;background:linear-gradient(115deg,transparent 15%,#ff49bf55 30%,#ffe25b55 42%,#52fff355 55%,#6e75ff66 70%,transparent 85%);filter:blur(30px);animation:dg-rainbow 1.2s ease-in-out infinite alternate}
        .dg-cutscene-promoted .dg-cutscene-label{border-color:#fff2a1;color:#fff59a}
        .dg-result-stars{position:absolute;inset:0;z-index:4;pointer-events:none;background-image:radial-gradient(circle,#fff 0 1px,transparent 2px),radial-gradient(circle,#fff4a8 0 1px,transparent 2px),radial-gradient(circle,#9ffcff 0 1px,transparent 2px);background-size:35px 41px,51px 55px,67px 59px;animation:dg-stars 1.5s linear infinite}
        .dg-shockwaves{position:absolute;inset:0;z-index:2;pointer-events:none}
        .dg-shockwaves:before,.dg-shockwaves:after{content:"";position:absolute;left:50%;top:48%;width:40px;height:40px;border:3px solid #fff;border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 0 22px #ffb5ea;animation:dg-shockwave 1.2s ease-out infinite}
        .dg-shockwaves:after{animation-delay:.45s;border-color:#d8b7ff}
        .dg-special-banner{position:relative;z-index:5;margin:8px auto 0;width:max-content;max-width:100%;border:1px solid #ffe79a;border-radius:999px;background:linear-gradient(100deg,#6e3c18,#d39a24,#fff2ac,#b87919);padding:8px 18px;color:#fff;font-size:16px;font-weight:1000;text-shadow:0 1px 5px #683d16;box-shadow:0 0 24px #ffc849}
        .dg-special-banner.dg-ur-banner{background:linear-gradient(100deg,#ec319c,#ffdb55,#44e2e8,#7e61ff,#e942b4);background-size:220% 100%;animation:dg-rainbow 1.8s linear infinite}
        @keyframes dg-ur-shake{25%{transform:translate(2px,-2px) rotate(-2deg)}75%{transform:translate(-2px,2px) rotate(2deg)}}
        @keyframes dg-gold-shake{25%{transform:translate(1px,-1px) rotate(-1deg)}75%{transform:translate(-1px,1px) rotate(1deg)}}
        @keyframes dg-white-pop{0%{filter:brightness(1)}15%{filter:brightness(3)}100%{filter:brightness(1)}}
        @keyframes dg-beams{0%{opacity:0;transform:scaleY(.2)}25%{opacity:1}100%{opacity:0;transform:scaleY(1.3)}}
        @keyframes dg-stage-dim{0%{filter:brightness(1)}45%{filter:brightness(.08)}100%{filter:brightness(1)}}
        @keyframes dg-stage-flash{0%{filter:brightness(1)}20%{filter:brightness(3)}100%{filter:brightness(1)}}
        @keyframes dg-shockwave{to{transform:scale(9);opacity:0}}
        @keyframes dg-screen-shake{20%{transform:translate(4px,-3px)}40%{transform:translate(-4px,3px)}60%{transform:translate(3px,2px)}80%{transform:translate(-2px,-2px)}}
        @keyframes dg-cutin{0%{opacity:0;transform:scale(1.35)}15%{opacity:1;transform:scale(1)}75%{opacity:1}100%{opacity:0;transform:scale(.96)}}
        .dg-pack{touch-action:none;transform-style:preserve-3d}
        .dg-pack.dg-webgl-ready{border-color:transparent!important;background:transparent!important;box-shadow:none!important;overflow:visible}
        .dg-pack.dg-webgl-ready:before,.dg-pack.dg-webgl-ready:after{display:none}
        .dg-pack-webgl{position:absolute;inset:0;z-index:1;width:100%;height:100%;pointer-events:none}
        .dg-pack-art{position:absolute;inset:0;z-index:0}
        .dg-pack.dg-webgl-ready .dg-pack-art{visibility:hidden}
        .dg-tear-track{z-index:8;touch-action:none}
        .dg-tear-strip:after{content:"✂";position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:20px;line-height:1;color:#3c3442;text-shadow:0 1px 2px #fff}
        .dg-opening-card{position:absolute;left:50%;top:48%;z-index:4;width:min(45vw,176px);aspect-ratio:63/88;overflow:hidden;border:5px solid #fff;border-radius:12px;background:linear-gradient(145deg,#fff,#e4d7ec);box-shadow:0 0 30px var(--dg-glow),0 12px 30px #0008;opacity:0;transform:translate(-50%,105%) rotateY(180deg) scale(.8);backface-visibility:hidden;pointer-events:none}
        .dg-opening-card.dg-card-lift{animation:dg-opening-card-lift 1.05s cubic-bezier(.16,.76,.22,1) forwards}
        .dg-opening-card img{display:block;width:100%;height:100%;object-fit:cover}
        .dg-opening-card:after{content:"";position:absolute;inset:0;background:linear-gradient(145deg,#ffffff88,transparent 42%);pointer-events:none}
        @keyframes dg-opening-card-lift{0%{opacity:0;transform:translate(-50%,110%) rotateY(180deg) scale(.78)}38%{opacity:1;transform:translate(-50%,-58%) rotateY(90deg) scale(1.04)}70%{opacity:1;transform:translate(-50%,-53%) rotateY(-12deg) scale(1)}100%{opacity:1;transform:translate(-50%,-50%) rotateY(0) scale(1)}}
        @media(prefers-reduced-motion:reduce){.dg-opening-card.dg-card-lift{animation-duration:.01ms!important}}
        @keyframes dg-ray-spin{to{transform:rotate(360deg)}}
        @keyframes dg-stars{to{background-position:0 100px,0 -100px,0 120px}}
        @media(prefers-reduced-motion:reduce){.dg-pack:before,.dg-card-face:after{animation:none}.dg-card,.dg-pack.dg-tearing,.dg-flash,.dg-confetti i,.dg-cutscene,.dg-pack[data-tease="UR"]{animation-duration:.01ms!important}}
        .dg-pack-stage{min-height:420px;isolation:isolate;background:radial-gradient(ellipse at 50% 78%,#c47cae55,transparent 58%),linear-gradient(145deg,#191526,#39314c 55%,#191526)}
        .dg-pack-stage.dg-opening{overflow:visible;z-index:6}
        .dg-dialog{z-index:2}
        .dg-fx-canvas{position:absolute;inset:0;z-index:5;width:100%;height:100%;pointer-events:none}
        .dg-pack{width:min(72vw,258px);height:340px;border:1px solid #fff9;border-radius:12px;background:linear-gradient(115deg,#858896 0%,#f7f5f2 8%,#9ea2ad 15%,#fefaff 28%,#858894 37%,#f2dce9 50%,#888b99 65%,#f7f5f3 76%,#737683 89%,#e6e7eb 100%);box-shadow:0 24px 55px #080611a8,inset 0 0 28px #ffffffbb;transform:rotate(-1.5deg);animation:dg-float var(--dg-float-duration,3.2s) ease-in-out infinite;--pointer-x:50%;--pointer-y:45%;--tear-progress:0}
        .dg-pack:before{inset:-1px;background:radial-gradient(circle at var(--pointer-x) var(--pointer-y),#fffde0 0,transparent 20%),repeating-linear-gradient(168deg,transparent 0 17px,#ffffff40 18px,#5f627233 20px,transparent 23px),linear-gradient(110deg,transparent 20%,#fff9 32%,transparent 39%,#fff4 62%,transparent 69%);mix-blend-mode:screen;opacity:.72;animation:dg-foil 4.5s ease-in-out infinite}
        .dg-pack:after{content:"";position:absolute;inset:0;pointer-events:none;border-radius:inherit;background:linear-gradient(90deg,#18172225,transparent 17% 83%,#18172238),repeating-linear-gradient(5deg,transparent 0 31px,#fff2 32px,transparent 34px)}
        .dg-pack-top,.dg-pack-bottom-seal{position:absolute;left:0;right:0;z-index:3;height:52px;background:linear-gradient(100deg,#707482,#f9f8f6 18%,#9b9eaa 34%,#fff 52%,#868995 68%,#f4f3f4 84%,#777a87);filter:drop-shadow(0 3px 4px #17131b88);clip-path:polygon(0 0,100% 0,100% 72%,96% 100%,92% 72%,88% 100%,84% 72%,80% 100%,76% 72%,72% 100%,68% 72%,64% 100%,60% 72%,56% 100%,52% 72%,48% 100%,44% 72%,40% 100%,36% 72%,32% 100%,28% 72%,24% 100%,20% 72%,16% 100%,12% 72%,8% 100%,4% 72%,0 100%);transition:transform var(--dg-tear-duration,.65s) cubic-bezier(.15,.7,.2,1),opacity var(--dg-tear-duration,.5s)}
        .dg-pack-top{top:0;height:68px;transform-origin:5% 0}
        .dg-pack-bottom-seal{bottom:0;height:26px;opacity:.88;transform:rotate(180deg)}
        .dg-pack-logo{top:105px;color:#4f4558;text-shadow:0 1px 3px #fff,0 0 15px #fff;font-size:21px}
        .dg-pack-copy{top:137px;color:#62586b;text-shadow:0 1px 3px #fff}
        .dg-pack-mark{top:171px;background:radial-gradient(circle,#fff,#e7bedc 70%,#aaa8c4);box-shadow:0 0 30px #fff9}
        .dg-pack-bottom{bottom:40px;color:#514b5c;text-shadow:0 1px 3px #fff}
        .dg-tear-track{position:absolute;left:5%;top:14px;z-index:6;width:90%;height:38px;touch-action:none;user-select:none;border:0;border-radius:999px;background:transparent;overflow:visible;cursor:grab}
        .dg-tear-track:before{content:"";position:absolute;left:0;top:50%;height:2px;width:100%;transform:translateY(-50%);background:repeating-linear-gradient(90deg,#fff 0 5px,transparent 5px 9px);opacity:.92}
        .dg-tear-strip{position:absolute;left:0;top:50%;width:36px;height:36px;transform:translate(-50%,-50%);border:1px solid #fff;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#b8b8c5 45%,#6b6877);box-shadow:0 0 18px #fff;transition:left .08s linear;pointer-events:none}
        .dg-pack-tear-flap{position:absolute;left:0;top:0;width:0;height:100%;opacity:.94;background:linear-gradient(110deg,#fff,#a8aab4 24%,#fff 48%,#777b89 68%,#f7f5f2);clip-path:polygon(0 0,100% 0,100% 72%,96% 100%,92% 72%,88% 100%,84% 72%,80% 100%,76% 72%,72% 100%,68% 72%,64% 100%,60% 72%,56% 100%,52% 72%,48% 100%,44% 72%,40% 100%,36% 72%,32% 100%,28% 72%,24% 100%,20% 72%,16% 100%,12% 72%,8% 100%,4% 72%,0 100%);transform-origin:right center;transition:width .06s linear,transform .06s linear}
        .dg-tear-controls{position:absolute;left:10px;right:10px;bottom:8px;z-index:8;display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap}
        .dg-tear-controls .dg-tear-label{width:100%;margin:0;text-align:center}
        .dg-tear-controls button{border:1px solid #ffffff85;border-radius:999px;background:#231d30d9;padding:7px 10px;color:#fff;font-size:10px;font-weight:900;touch-action:manipulation}
        .dg-tear-label{display:block;color:#fff;text-shadow:0 1px 5px #150f24;font-size:10px;font-weight:900;margin-top:8px}
        .dg-pack.dg-pressed{transform:rotate(-1.5deg) scale(.975);filter:brightness(.92)}
        .dg-pack.dg-tearing .dg-pack-top{transform:translate3d(110vw,-150px,80px) rotate(190deg);opacity:0}
        .dg-pack.dg-tearing{animation:dg-pack-rip var(--dg-tear-duration,.55s) cubic-bezier(.15,.7,.2,1) both}
        .dg-pack.dg-resisting{animation:dg-resist .65s ease-in-out}
        .dg-pack-stage.dg-reveal-ssr,.dg-pack-stage.dg-reveal-ur{--dg-accent:#ffe17a}
        .dg-pack-stage.dg-reveal-ur{background:radial-gradient(circle at 50% 45%,#4a1c76,#10101e 68%,#07070d)}
        .dg-pack-stage.dg-tease-SR,.dg-pack-stage.dg-tease-SSR,.dg-pack-stage.dg-tease-UR{--dg-glow:var(--dg-accent)}
        .dg-pack-stage.dg-reveal-sr:after,.dg-pack-stage.dg-reveal-ssr:after,.dg-pack-stage.dg-reveal-ur:after{opacity:var(--dg-fx-strength,.8)}
        .dg-result-scene{min-height:360px;background:radial-gradient(ellipse at 50% 82%,var(--dg-glow,rgba(255,255,255,.45)),transparent 62%),linear-gradient(145deg,#151322,#30273d 55%,#14121e);--pointer-x:50%;--pointer-y:45%}
        .dg-card{width:min(62vw,232px);height:310px;padding:8px;background:linear-gradient(135deg,#fff,#858998 20%,#fff 38%,var(--dg-accent,#fff) 56%,#858998 75%,#fff);box-shadow:0 20px 55px #0009,0 0 26px var(--dg-glow,#fff8);transform:translateY(45px) rotateY(180deg) scale(.86);transform-style:preserve-3d}
        .dg-card-face{background:linear-gradient(145deg,#ffffffed,#fbf8ffd9 55%,#fff3e5e8);transform-style:preserve-3d}
        .dg-card-face:after{inset:-70%;background:linear-gradient(110deg,transparent 39%,#fff 47%,#fff2 51%,transparent 60%);opacity:.6;transform:translate3d(calc(var(--pointer-x,50%) - 50%),calc(var(--pointer-y,45%) - 50%),0) rotate(-12deg);mix-blend-mode:screen}
        .dg-card[data-rarity="SSR"],.dg-card[data-rarity="UR"]{box-shadow:0 0 35px var(--dg-glow),0 0 72px #c759ff80}
        .dg-card:not([data-rarity="SSR"]):not([data-rarity="UR"]){animation-duration:var(--dg-card-duration,.9s)}
        .dg-card[data-rarity="SSR"]{animation-duration:var(--dg-card-duration,.9s),var(--dg-holo-duration,4s)}
        .dg-card[data-rarity="UR"]{animation:dg-ultra-card var(--dg-card-duration,.95s) cubic-bezier(.12,.78,.2,1) both,dg-rainbow var(--dg-holo-duration,2.5s) linear infinite}
        .dg-result-points{color:#fff;font-size:17px;text-shadow:0 0 15px var(--dg-accent)}
        .dg-result-total,.dg-fortune{color:#e7dff0}
        .dg-special-banner{animation:dg-banner-in .65s cubic-bezier(.15,.8,.2,1) both}
        .dg-sound-toggle,.dg-replay{position:relative;z-index:8;width:100%;margin-top:10px;border:1px solid #ffffff73;border-radius:999px;background:#ffffff16;padding:10px 12px;color:#fff;font-size:11px;font-weight:800}
        .dg-replay{background:linear-gradient(100deg,#9b5bcc,#e75b9c);border:0}
        .dg-result-total+.dg-local-only-note{margin:4px 0;color:#d9cbe1;font-size:10px;text-align:center}
        .dg-replay-pack{position:absolute;left:50%;top:50%;z-index:6;width:100px;height:138px;border:1px solid #fff;border-radius:9px;background:linear-gradient(115deg,#858896,#f7f5f2 22%,#9ea2ad 40%,#fff 58%,#8d909d);box-shadow:0 14px 32px #0009;display:grid;place-items:center;color:#463b4d;font-size:12px;font-weight:1000;transform:translate(-50%,140%) rotate(-12deg);animation:dg-pack-in var(--dg-replay-duration,720ms) cubic-bezier(.12,.78,.2,1) both}
        .dg-replay-pack:before{content:"";position:absolute;inset:0 0 auto;height:22%;border-bottom:2px dashed #fff;background:linear-gradient(100deg,#707482,#fff 35%,#9b9eaa 62%,#fff);clip-path:polygon(0 0,100% 0,100% 75%,90% 100%,80% 75%,70% 100%,60% 75%,50% 100%,40% 75%,30% 100%,20% 75%,10% 100%,0 75%)}
        .dg-modal.dg-suspense .dg-dialog{animation:dg-heartbeat var(--dg-heartbeat-duration,.75s) ease-in-out 2}
        .dg-modal.dg-suspense:before{content:"";position:absolute;inset:0;background:#05040bcc;pointer-events:none;animation:dg-dim .7s ease-out both}
        .dg-cutscene{background:radial-gradient(circle,var(--dg-accent,#fff) 0,transparent 72%);animation-duration:var(--dg-cutin-duration,.72s)}
        .dg-cutscene-UR{background:radial-gradient(ellipse at 50% 45%,#4a1c76ed,#081229f5 65%),linear-gradient(120deg,#ff42a1aa,#ffdb4aaa,#58ffeaaa,#6383ffbb,#d755ffaa)}
        .dg-cutscene-SSR{background:radial-gradient(circle,#fff9d6 0,#eaa333d9 35%,#21130cef 100%)}
        @keyframes dg-float{0%,100%{translate:0 0}50%{translate:0 -8px}}
        @keyframes dg-foil{0%,100%{background-position:0 0,0 0,0 0}50%{background-position:0 0,18px -8px,55px 0}}
        @keyframes dg-pack-rip{to{transform:rotate(2deg) scale(.98)}}
        @keyframes dg-resist{25%{transform:translateX(-7px) rotate(-4deg)}70%{transform:translateX(5px) rotate(3deg)}}
        @keyframes dg-card-flight{40%{transform:translateY(-42px) rotateY(540deg) scale(1.05)}100%{transform:translateY(0) rotateY(720deg) scale(1)}}
        @keyframes dg-pack-in{0%{opacity:0;transform:translate(-50%,140%) rotate(-12deg) scale(.65)}45%{opacity:1;transform:translate(-50%,-60%) rotate(5deg) scale(1.08)}75%{opacity:1;transform:translate(-50%,-50%) rotate(-2deg) scale(1)}100%{opacity:0;transform:translate(-50%,-60%) rotateY(180deg) scale(.88)}}
        @keyframes dg-ultra-card{from{transform:translateY(50px) rotateY(540deg) scale(.78);opacity:0}to{transform:translateY(0) rotateY(900deg) scale(1);opacity:1}}
        @keyframes dg-banner-in{from{opacity:0;transform:translateY(15px) scale(.8)}to{opacity:1;transform:translateY(0) scale(1)}}
        @keyframes dg-heartbeat{20%{transform:scale(1.015)}40%{transform:scale(.99)}60%{transform:scale(1.025)}}
        @keyframes dg-dim{to{opacity:.82}}
        @media(prefers-reduced-motion:reduce){.dg-pack,.dg-pack:before,.dg-card,.dg-card-face:after,.dg-confetti i,.dg-cutscene,.dg-replay-pack,.dg-modal.dg-suspense:before{animation-duration:.01ms!important;transition-duration:.01ms!important}.dg-modal.dg-screen-shake,.dg-modal.dg-suspense{animation:none!important}}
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
      
    if (!document.getElementById("daily-gacha-fallback-style")) {
      const st = document.createElement("style");
      st.id = "daily-gacha-fallback-style";
      st.textContent = `
        #daily-gacha-modal { position: fixed; inset: 0; z-index: 99999; width: 100vw; height: 100dvh; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 16px; background: rgba(15, 23, 42, 0.72); backdrop-filter: blur(8px); }
        #daily-gacha-modal[hidden] { display: none !important; }
        #daily-gacha-modal .dg-dialog { position: relative; width: 100%; max-width: 390px; min-height: 440px; max-height: 90vh; overflow-y: auto; background: linear-gradient(160deg, #1e1b4b 0%, #311042 50%, #0f172a 100%); color: #fff; border-radius: 24px; padding: 24px 20px; box-shadow: 0 24px 60px rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.2); text-align: center; }
        #daily-gacha-modal .dg-close { position: absolute; top: 12px; right: 12px; width: 34px; height: 34px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.25); background: rgba(255,255,255,0.12); color: #fff; font-size: 18px; cursor: pointer; z-index: 10; }
        #daily-gacha-modal .dg-title { font-size: 18px; font-weight: 800; margin: 4px 0; }
        #daily-gacha-modal .dg-subtitle { font-size: 12px; color: #cbd5e1; margin-bottom: 14px; }
        #daily-gacha-modal .dg-pack { position: relative; width: 230px; min-height: 310px; margin: 0 auto 14px; border-radius: 18px; background: linear-gradient(135deg, #6366f1, #ec4899, #f59e0b); padding: 18px 14px; box-shadow: 0 16px 36px rgba(236,72,153,0.4); display: flex; flex-direction: column; justify-content: space-between; align-items: center; }
        #daily-gacha-modal .dg-tear { width: 100%; margin: 10px 0; }
        #daily-gacha-modal .dg-tear-track { position: relative; height: 38px; touch-action: none; user-select: none; -webkit-user-select: none; border-radius: 999px; background: rgba(0,0,0,0.45); border: 1px dashed rgba(255,255,255,0.6); display: flex; align-items: center; justify-content: center; overflow: hidden; cursor: grab; }
        #daily-gacha-modal .dg-tear-strip { position: absolute; left: 0; top: 0; bottom: 0; width: 0%; background: linear-gradient(90deg, #38bdf8, #f472b6); opacity: 0.7; }
        #daily-gacha-modal .dg-tear-label { position: relative; z-index: 2; font-size: 11px; font-weight: 700; color: #fff; }
        #daily-gacha-modal button[data-dg-action="reveal"], #daily-gacha-modal .dg-want, #daily-gacha-modal .dg-replay, #daily-gacha-modal .dg-sound-toggle { margin: 6px 4px; padding: 10px 16px; border-radius: 999px; border: none; font-weight: 700; font-size: 13px; cursor: pointer; background: #fff; color: #0f172a; }
        #daily-gacha-modal .dg-card-image, #daily-gacha-modal img { max-width: 180px; max-height: 240px; border-radius: 12px; margin: 8px auto; display: block; object-fit: cover; }
      `;
      document.head.appendChild(st);
    }

    document.body.appendChild(modal);
      modal.addEventListener("click", (event) => {
        const button = event.target.closest("[data-dg-action]");
        if (button) {
          const action = button.dataset.dgAction;
          if (action === "close") close();
          else if (action === "reveal") completeTear(true);
          else if (action === "want") addToWant(button);
          else if (action === "mute") toggleMute(button);
          else if (action === "replay") replayResultFx();
          else if (action === "collection") openCollection();
          else if (action === "collection-back") closeCollection();
          return;
        }
        if (event.target === modal) close();
      });
      modal.addEventListener("pointerdown", (event) => {
        const track = event.target.closest("[data-dg-tear-track]");
        if (track) {
          event.preventDefault();
          if (opening || state?.claimed || tearCompleting || resistanceCooling) return;
          const pack = modal.querySelector(".dg-pack");
          pointerStartX = {
            mode: "tear",
            x: event.clientX,
            lastX: event.clientX,
            lastTime: performance.now(),
            startProgress: tearProgress,
            track,
            pointerId: event.pointerId
          };
          track.setPointerCapture?.(event.pointerId);
          pack?.classList.add("dg-pressed");
          applyRarityTeaser(previewRarity);
          playTearSound(0);
        } else {
          const pack = event.target.closest(".dg-pack");
          if (!pack || opening || state?.claimed) return;
          event.preventDefault();
          pointerStartX = {
            mode: "rotate",
            x: event.clientX,
            y: event.clientY,
            lastX: event.clientX,
            lastY: event.clientY,
            lastTime: performance.now(),
            pointerId: event.pointerId
          };
          pack.setPointerCapture?.(event.pointerId);
          pack.classList.add("dg-pressed");
        }
      });
      modal.addEventListener("pointermove", (event) => {
        if (pointerStartX?.mode === "tear") {
          moveTearGesture(event);
        } else if (pointerStartX?.mode === "rotate") {
          movePackGesture(event);
        }
        else updatePointerHighlight(event);
      });
      modal.addEventListener("pointerup", (event) => {
        if (pointerStartX == null) return;
        if (pointerStartX.pointerId !== event.pointerId) return;
        const reachedEnd = pointerStartX.mode === "tear" && tearProgress >= GACHA_FX_CONFIG.swipeThreshold;
        pointerStartX = null;
        modal.querySelector(".dg-pack")?.classList.remove("dg-pressed");
        if (reachedEnd) {
          tearProgress = 1;
          syncTearProgress();
          completeTear(false);
        }
      });
      modal.addEventListener("pointercancel", (event) => {
        if (pointerStartX == null || pointerStartX.pointerId !== event.pointerId) return;
        const reachedEnd = pointerStartX.mode === "tear" && tearProgress >= GACHA_FX_CONFIG.swipeThreshold;
        pointerStartX = null;
        modal.querySelector(".dg-pack")?.classList.remove("dg-pressed");
        if (reachedEnd) {
          tearProgress = 1;
          syncTearProgress();
          completeTear(false);
        }
      });
    }
    if (modal.parentElement !== document.body) document.body.appendChild(modal);
    if (!fxListenersBound) {
      window.addEventListener("resize", () => {
        prepareFxCanvas();
        resizeThreePack();
      }, { passive: true });
      window.addEventListener("deviceorientation", updateDeviceOrientation, { passive: true });
      fxListenersBound = true;
    }
  }

  function currentDate() {
    return new Date().toLocaleDateString("sv-SE");
  }

  function renderOffer() {
    const pill = document.getElementById("daily-gacha-pill");
    if (!pill) return;
    const show = !!uid && !!state && !state.claimed && cache?.dismissedDate !== currentDate();
    pill.hidden = !show;
  }

  function renderBadges() {
    const markup = badgeMarkup();
    ["daily-gacha-mypage-badges"].forEach((id) => {
      const host = document.getElementById(id);
      if (!host) return;
      host.innerHTML = markup;
      host.classList.toggle("hidden", !markup);
    });
  }

  function setState(value) {
    const data = value && typeof value === "object" ? value : {};
    const claimed = data.claimed === true || (!!data.today && data.lastDate === data.today);
    state = normalizeState({
      ...data,
      claimed,
      todayCard: data.todayCard || data.card,
      todayRarity: data.todayRarity || data.pendingRarity || data.rarity,
      todayPoints: data.todayPoints ?? data.points,
      todayPromoted: data.todayPromoted === true || data.pendingPromoted === true
    });
    if (state.claimed) {
      tearProgress = 0;
      lastScissorStep = 0;
      hasResisted = false;
      resistanceCooling = false;
      tearCompleting = false;
      clearTimeout(resistanceTimer);
      clearTimeout(tearOpenTimer);
      cancelAnimationFrame(threePackFrame);
      threePackFrame = 0;
      resistanceTimer = 0;
      tearOpenTimer = 0;
      tearLine = null;
    }
    resetThreePack();
    previewRarity = state.claimed ? "" : state.pendingRarity;
    previewPromoted = state.claimed ? false : state.pendingPromoted;
    writeCache();
    renderBadges();
    renderOffer();
    const modal = document.getElementById("daily-gacha-modal");
    if (modal && !modal.hidden) renderModal();

  }

  function pickClientDailyReward(cards) {
    const table = [
      { rarity: "N", points: 10, weight: 52, promotedFrom: null },
      { rarity: "R", points: 30, weight: 28, promotedFrom: null },
      { rarity: "SR", points: 80, weight: 13, promotedFrom: "R" },
      { rarity: "SSR", points: 200, weight: 5.5, promotedFrom: "SR" },
      { rarity: "UR", points: 500, weight: 1.5, promotedFrom: "SSR" }
    ];
    const total = table.reduce((a, b) => a + b.weight, 0);
    let r = Math.random() * total;
    let picked = table[0];
    for (const row of table) {
      if (r < row.weight) { picked = row; break; }
      r -= row.weight;
    }
    const pool = Array.isArray(cards)
      ? cards.map((card) => ({ ...card, imageUrl: cardImageUrl(card) })).filter((card) => card.imageUrl)
      : [];
    const card = pool.length ? pool[Math.floor(Math.random() * pool.length)] : {
      id: "daily-" + currentDate(),
      name: "限定コレクターズトレカ",
      member: "SPECIAL",
      albumName: "MYBIAS DAILY PACK",
      group: "MYBIAS",
      imageUrl: ""
    };
    const promoted = picked.promotedFrom && Math.random() < GACHA_FX_CONFIG.promotionChance;
    return {
      today: currentDate(),
      claimed: false,
      rarity: picked.rarity,
      points: picked.points,
      pendingRarity: picked.rarity,
      pendingPromoted: promoted,
      initialRarity: promoted ? picked.promotedFrom : picked.rarity,
      card
    };
  }

  async function getCardCandidates() {
    if (typeof window.loadStaticCardPack === "function") {
      try { await window.loadStaticCardPack(); } catch (error) { console.warn("Daily gacha catalog could not be loaded:", error); }
    }
    if (!api || typeof api.getCards !== "function") return [];
    const cards = await api.getCards();
    return Array.isArray(cards)
      ? cards.map((card) => ({ ...card, imageUrl: cardImageUrl(card) })).filter((card) => card.imageUrl)
      : [];
  }

  function cardImageUrl(card) {
    const fields = ["cleanPhoto", "clean", "photoUrl", "imageUrl", "image", "photo", "img", "full", "src", "url", "thumbnailUrl", "thumb"];
    for (const field of fields) {
      const value = card?.[field];
      const candidates = typeof value === "string"
        ? [value]
        : value && typeof value === "object"
          ? [value.url, value.src, value.full, value.data, value.photoUrl, value.imageUrl]
          : [];
      const imageUrl = candidates.map(safeImageUrl).find(Boolean);
      if (imageUrl) return imageUrl;
    }
    const id = String(card?.id || "").trim();
    if (id && typeof window.getCardPhoto === "function") {
      const cached = safeImageUrl(window.getCardPhoto(id));
      if (cached) return cached;
    }
    return fallbackPhotoForCard(card);
  }

  function fallbackPhotoForCard(card) {
    const id = String(card?.id || "").trim();
    if (!id || id.includes("..") || id.includes("/") || id.includes("\\") || /^daily-/i.test(id)) return "";
    return safeImageUrl(`./cards_clean/${id}.jpg`) || safeImageUrl(`./clean/${id}.jpg`);
  }

  function sameIdImageCandidates(card, cards) {
    const id = String(card?.id || "").trim();
    const match = id
      ? (Array.isArray(cards) ? cards.find((candidate) => String(candidate?.id || "") === id) : null)
      : null;
    return [
      cardImageUrl(card),
      cardImageUrl(match),
      fallbackPhotoForCard(card),
      fallbackPhotoForCard(match),
      id ? safeImageUrl(`./cards_clean/${id}.jpg`) : "",
      id ? safeImageUrl(`./clean/${id}.jpg`) : ""
    ].map(safeImageUrl).filter(Boolean);
  }

  function resolveCardImageById(card, cards) {
    return sameIdImageCandidates(card, cards)[0] || "";
  }

  function enrichPersistedCard(card, cards) {
    if (!card || typeof card !== "object") return null;
    const id = String(card.id || "").trim();
    const match = id
      ? (Array.isArray(cards) ? cards.find((candidate) => String(candidate?.id || "") === id) : null)
      : null;
    return {
      id,
      name: String(card.name || match?.name || "トレカ").slice(0, 120),
      member: String(card.member || match?.member || "").slice(0, 60),
      albumName: String(card.albumName || match?.albumName || "").slice(0, 100),
      group: String(card.group || match?.group || "").slice(0, 60),
      imageUrl: resolveCardImageById({ ...match, ...card, id }, cards)
    };
  }

  function mergeTodayCard(cachedCard, serverCard) {
    const server = serverCard && typeof serverCard === "object" ? serverCard : null;
    const cached = cachedCard && typeof cachedCard === "object" ? cachedCard : null;
    if (!server && !cached) return null;
    const serverId = String(server?.id || "").trim();
    const cachedId = String(cached?.id || "").trim();
    // サーバーが確定したカードIDを優先。同一IDならローカルで解決済みの画像URLを残す。
    if (serverId) {
      const sameId = !cachedId || cachedId === serverId;
      const imageUrl = safeImageUrl(server?.imageUrl)
        || (sameId ? safeImageUrl(cached?.imageUrl) : "")
        || "";
      return {
        id: serverId,
        name: String(server.name || (sameId ? cached?.name : "") || "トレカ").slice(0, 120),
        member: String(server.member || (sameId ? cached?.member : "") || "").slice(0, 60),
        albumName: String(server.albumName || (sameId ? cached?.albumName : "") || "").slice(0, 100),
        group: String(server.group || (sameId ? cached?.group : "") || "").slice(0, 60),
        imageUrl
      };
    }
    return {
      id: cachedId,
      name: String(cached?.name || "トレカ").slice(0, 120),
      member: String(cached?.member || "").slice(0, 60),
      albumName: String(cached?.albumName || "").slice(0, 100),
      group: String(cached?.group || "").slice(0, 60),
      imageUrl: safeImageUrl(cached?.imageUrl) || ""
    };
  }

  function makeClientClaimResult(base) {
    const today = currentDate();
    const previous = normalizeState(state || cache || {});
    const rarity = ["N", "R", "SR", "SSR", "UR"].includes(base?.rarity)
      ? base.rarity
      : ["N", "R", "SR", "SSR", "UR"].includes(base?.pendingRarity)
        ? base.pendingRarity
        : "N";
    const points = Math.max(0, Number(base?.points) || ({ N: 10, R: 30, SR: 80, SSR: 200, UR: 500 }[rarity]));
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    return {
      ...base,
      today,
      lastDate: today,
      claimed: true,
      streak: previous.lastDate === yesterday ? previous.streak + 1 : 1,
      total: previous.total + 1,
      collectorPoints: previous.collectorPoints + points,
      totalPoints: previous.totalPoints + points,
      todayCard: base?.card || base?.todayCard || null,
      todayRarity: rarity,
      todayPoints: points,
      todayPromoted: base?.pendingPromoted === true || base?.todayPromoted === true
    };
  }

  function paintPointsBalance(points) {
    const text = String(Math.max(0, Number(points) || 0));
    const hosts = new Set([
      window.userData,
      window.currentUserData
    ].filter((value) => value && typeof value === "object"));
    hosts.forEach((host) => {
      host.points = Number(text);
      if (host.firestoreDocument && typeof host.firestoreDocument === "object") {
        host.firestoreDocument.points = Number(text);
      }
    });
    document.querySelectorAll("#points-balance, #points-modal-balance, [data-points-balance]").forEach((element) => {
      element.textContent = text;
    });
    return Number(text);
  }

  async function commitClientDailyPoints(options = {}) {
    let claimData = options.claimData && typeof options.claimData === "object" ? options.claimData : null;
    if (!uid) throw new Error("ポイントの保存にはログインが必要です。");
    if (!claimData && options.cards && api && typeof api.claim === "function") {
      claimData = await api.claim(options.cards, options.selectedCardId || "");
    }
    if (!claimData || typeof claimData !== "object") {
      throw new Error("抽選結果をサーバーから確認できませんでした。ポイントは変更していません。");
    }
    let persisted = Number(claimData.totalPoints);
    if (!Number.isFinite(persisted) && typeof api?.getState === "function") {
      const refreshed = await api.getState();
      persisted = Number(refreshed?.totalPoints);
      if (Number.isFinite(persisted)) claimData = { ...claimData, ...refreshed, totalPoints: persisted };
    }
    if (!Number.isFinite(persisted)) {
      throw new Error("抽選は処理されましたが、保有ポイントを確認できませんでした。再読み込みしてご確認ください。");
    }
    const nextPoints = paintPointsBalance(persisted);
    if (state) {
      state.totalPoints = nextPoints;
      writeCache();
    }
    return { points: nextPoints, claimData };
  }

  async function loadState(token) {
    if (!uid || token !== requestId) return;
    const today = currentDate();
    let cached = readCache(uid);
    let serverState = null;
    if (typeof api?.getState === "function") {
      try {
        serverState = await api.getState();
        if (token !== requestId) return;
      } catch (error) {
        console.error("Daily gacha state refresh failed; using cached state:", error);
      }
    }

    const serverClaimed = serverState?.claimed === true && serverState?.today === today;
    const cacheClaimed = cached?.claimed === true && cached?.today === today;
    if (serverClaimed || cacheClaimed) {
      const cards = await getCardCandidates().catch((error) => {
        console.warn("Daily gacha catalog could not be loaded for restore:", error);
        return [];
      });
      if (token !== requestId) return;
      const mergedCard = enrichPersistedCard(
        mergeTodayCard(cached?.todayCard, serverState?.todayCard),
        cards
      );
      wins = mergeWins(readWins(uid), serverState?.wins || [], cached?.wins || []);
      if (mergedCard) rememberWin(mergedCard, serverState?.todayRarity || cached?.todayRarity, serverState?.todayPoints ?? cached?.todayPoints, today);
      writeWins();
      const claimedState = normalizeState({
        ...(cached || {}),
        ...(serverState || {}),
        today,
        claimed: true,
        lastDate: today,
        todayCard: mergedCard,
        todayRarity: serverState?.todayRarity || cached?.todayRarity || "",
        todayPoints: Math.max(0, Number(serverState?.todayPoints ?? cached?.todayPoints) || 0),
        todayPromoted: serverState?.todayPromoted === true || cached?.todayPromoted === true,
        cardFallbackImageUrl: resolveCardImageById(mergedCard, cards),
        dismissedDate: cached?.dismissedDate || ""
      });
      setState(claimedState);
      return;
    }

    const cards = await getCardCandidates();
    if (token !== requestId) return;
    wins = mergeWins(readWins(uid), serverState?.wins || []);
    writeWins();
    if (serverState && typeof serverState === "object") {
      cached = {
        ...(cached || {}),
        streak: Number(serverState.streak) || Number(cached?.streak) || 0,
        total: Number(serverState.total) || Number(cached?.total) || 0,
        collectorPoints: Number(serverState.collectorPoints) || Number(cached?.collectorPoints) || 0,
        totalPoints: Number(serverState.totalPoints) || Number(cached?.totalPoints) || 0,
        lastDate: serverState.lastDate || cached?.lastDate || "",
        pendingRarity: serverState.pendingRarity || cached?.pendingRarity || "",
        pendingPromoted: serverState.pendingPromoted === true || cached?.pendingPromoted === true
      };
    }
    const cachedRarity = cached?.pendingRarity || cached?.todayRarity || cached?.rarity;
    // 未開封の同日キャッシュがあれば再抽選せず復元。カードは ID で画像を解決する。
    const prepared = cached && cached.today === today && !cached.claimed && cachedRarity
      ? {
          ...cached,
          rarity: cachedRarity,
          points: Number(cached.todayPoints) || cached.points,
          card: enrichPersistedCard(cached.todayCard || cached.card, cards) || cached.todayCard || cached.card
        }
      : pickClientDailyReward(cards);
    setState({
      ...prepared,
      streak: Number(cached?.streak) || 0,
      total: Number(cached?.total) || 0,
      collectorPoints: Number(cached?.collectorPoints) || 0,
      totalPoints: Number(cached?.totalPoints) || 0,
      lastDate: cached?.lastDate || ""
    });
  }

  function renderEmergencyModalContent(content, errorText) {
    if (state?.claimed) {
      const card = state.todayCard || {};
      const rarity = ["N", "R", "SR", "SSR", "UR"].includes(state.todayRarity) ? state.todayRarity : "N";
      const imageUrl = resolveCardImageById(card) || safeImageUrl(state.cardFallbackImageUrl);
      content.innerHTML = `<h2 class="dg-title" id="dg-title">✨ MyBias DAILY PACK</h2><p class="dg-subtitle">本日の結果</p><div class="dg-result-scene"><article class="dg-card" data-rarity="${rarity}" style="opacity:1;transform:none;animation:none"><div class="dg-card-face">${imageUrl ? `<img class="dg-card-image" src="${escapeHtml(imageUrl)}" alt="" decoding="async">` : '<div class="dg-card-image-backdrop"></div>'}<span class="dg-rarity">${rarity}</span><div class="dg-card-copy"><div class="dg-card-name">${escapeHtml(card.name || "本日のコレクションカード")}</div><div class="dg-card-meta">${escapeHtml([card.group, card.albumName, card.member].filter(Boolean).join(" ・ "))}</div></div></div></article></div><div class="dg-result-points">🎉 +${Math.max(0, Number(state.todayPoints) || 0).toLocaleString("ja-JP")} pt 獲得！</div><p class="dg-error" role="status">${escapeHtml(errorText || "演出を簡略表示しています。獲得結果は保存されています。")}</p><button type="button" class="dg-want" data-dg-action="close">閉じる</button>`;
      return;
    }
    content.innerHTML = `<h2 class="dg-title" id="dg-title">✨ MyBias DAILY PACK</h2><p class="dg-subtitle">1日1回のコレクターズチェックイン</p><div class="dg-pack-stage"><div class="dg-pack">${packVisualMarkup()}<div class="dg-tear-track" data-dg-tear-track role="slider" tabindex="0" aria-label="パック上部を左から右へハサミで切って開封" aria-valuemin="0" aria-valuemax="100"><span class="dg-tear-strip"></span></div></div><div class="dg-tear-controls"><span class="dg-tear-label" data-dg-tear-label>← 上部を左から右へチョキチョキ →</span><button type="button" data-dg-action="reveal">タップで開封</button><button type="button" class="dg-sound-toggle" data-dg-action="mute" aria-pressed="${audioMuted}">${audioMuted ? "🔇 効果音 OFF" : "🔊 効果音 ON"}</button></div></div><div class="dg-error" role="status">${escapeHtml(errorText || "表示を復旧しました。開封できます。")}</div>`;
  }

  function renderModal(errorText = "") {
    const modal = document.getElementById("daily-gacha-modal");
    if (!modal) return;
    let content = modal.querySelector("[data-dg-content]");
    if (!content) {
      let dialog = modal.querySelector(".dg-dialog");
      if (!dialog) {
        dialog = document.createElement("section");
        dialog.className = "dg-dialog";
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute("aria-labelledby", "dg-title");
        modal.replaceChildren(dialog);
      }
      if (!dialog.querySelector("[data-dg-action='close']")) {
        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.className = "dg-close";
        closeButton.dataset.dgAction = "close";
        closeButton.setAttribute("aria-label", "閉じる");
        closeButton.textContent = "×";
        dialog.appendChild(closeButton);
      }
      content = document.createElement("div");
      content.dataset.dgContent = "";
      dialog.appendChild(content);
    }
    try {
      content.innerHTML = collectionOpen
        ? renderCollection()
        : `<h2 class="dg-title" id="dg-title">✨ MyBias DAILY PACK</h2><p class="dg-subtitle">1日1回のコレクターズチェックイン</p>${state?.claimed ? renderResult() : renderPack()}<button type="button" class="dg-collection-open" data-dg-action="collection">当たったトレカ一覧</button><div class="dg-error" role="status">${escapeHtml(errorText)}</div>`;
      if (collectionOpen && collectionDealPending) {
        collectionDealPending = false;
        playTableDrop();
      }
      const cardImage = content.querySelector(".dg-card-image");
      cardImage?.addEventListener("error", async () => {
        const attempted = new Set(JSON.parse(cardImage.dataset.attemptedImageUrls || "[]"));
        attempted.add(safeImageUrl(cardImage.currentSrc || cardImage.src));
        cardImage.dataset.attemptedImageUrls = JSON.stringify(Array.from(attempted));
        let candidates = [];
        try {
          candidates = await getCardCandidates();
        } catch (error) {
          console.warn("Daily gacha image fallback could not be loaded:", error);
        }
        const card = state?.todayCard || {};
        // 別カードの画像には絶対にフォールバックしない（同一カードIDの候補のみ）
        const fallbackUrl = [
          ...sameIdImageCandidates(card, candidates),
          safeImageUrl(state?.cardFallbackImageUrl)
        ].find((url) => url && !attempted.has(url));
        if (fallbackUrl) {
          cardImage.src = fallbackUrl;
          if (state?.todayCard && String(state.todayCard.id || "") === String(card.id || "")) {
            state.todayCard = { ...state.todayCard, imageUrl: fallbackUrl };
            state.cardFallbackImageUrl = fallbackUrl;
            writeCache();
          }
          return;
        }
        const backdrop = document.createElement("div");
        backdrop.className = "dg-card-image-backdrop";
        cardImage.replaceWith(backdrop);
      });
    } catch (error) {
      console.error("Daily gacha modal content could not render:", error);
      try {
        renderEmergencyModalContent(content, errorText || "表示を復旧しました。");
      } catch (recoveryError) {
        console.error("Daily gacha modal fallback could not render:", recoveryError);
        content.textContent = errorText || "パック表示を復旧できませんでした。閉じてもう一度お試しください。";
      }
    }
    try {
      requestAnimationFrame(() => {
        try {
          prepareFxCanvas();
          syncTearProgress();
          prepareThreePack().catch((error) => console.warn("Daily gacha 3D pack could not start:", error));
        } catch (error) {
          console.warn("Daily gacha visual effects are unavailable:", error);
        }
      });
    } catch (error) {
      console.warn("Daily gacha visual effects could not start:", error);
    }
  }

  function openCollection() {
    collectionOpen = true;
    collectionDealPending = true;
    renderModal();
  }

  function closeCollection() {
    collectionOpen = false;
    collectionDealPending = false;
    renderModal();
  }

  function playTableDrop() {
    const cards = Array.from(document.querySelectorAll("#daily-gacha-modal .dg-table-card"));
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    cards.forEach((card, index) => {
      const tilt = ((index * 17) % 11) - 5;
      const jitterX = ((index * 7) % 7) - 3;
      const jitterY = ((index * 5) % 5) - 2;
      card.style.setProperty("--dg-tilt", `${tilt}deg`);
      card.style.setProperty("--dg-jitter-x", `${jitterX}px`);
      card.style.setProperty("--dg-jitter-y", `${jitterY}px`);
      card.style.setProperty("--dg-drop-delay", reduce ? "0ms" : `${index * 110}ms`);
      card.classList.remove("dg-table-card-land");
      void card.offsetWidth;
      card.classList.add("dg-table-card-land");
    });
  }

  function renderCollection() {
    const list = collectionWins();
    const cards = list.map((win) => {
      const imageUrl = resolveCardImageById(win) || safeImageUrl(win.imageUrl) || "";
      const photo = `<div class="dg-table-photo"><div class="dg-table-fallback"></div>${imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="" decoding="async" onerror="this.remove()">` : ""}</div>`;
      return `<article class="dg-table-card" data-rarity="${escapeHtml(win.rarity)}">${photo}<span class="dg-table-rarity">${escapeHtml(win.rarity)}</span><div class="dg-table-name">${escapeHtml(win.name)}</div></article>`;
    }).join("");
    return `<h2 class="dg-title" id="dg-title">当たったトレカ</h2><p class="dg-subtitle">${list.length ? `${list.length}枚` : "まだパックから出たカードはありません"}</p><div class="dg-table" aria-label="当たったトレカの一覧">${list.length ? `<div class="dg-table-grid">${cards}</div>` : `<p class="dg-table-empty">パックを開封すると、ここに1枚ずつ並びます。</p>`}</div><button type="button" class="dg-collection-open" data-dg-action="collection-back">パックに戻る</button>`;
  }

  function packVisualMarkup() {
    return `<canvas class="dg-pack-webgl" aria-hidden="true"></canvas><div class="dg-pack-art"><div class="dg-pack-top"><span class="dg-pack-tear-flap"></span></div><div class="dg-pack-logo">MyBias</div><div class="dg-pack-copy">DAILY PACK</div><div class="dg-pack-mark">✦</div><div class="dg-pack-bottom">COLLECTOR'S CHECK-IN</div><div class="dg-pack-bottom-seal"></div></div>`;
  }

  function renderPack() {
    const rarity = previewRarity || state?.pendingRarity || "N";
    const palette = GACHA_FX_CONFIG.palette[rarity] || GACHA_FX_CONFIG.palette.N;
    return `<div class="dg-pack-stage" data-rarity="${rarity}" style="--dg-accent:${palette.accent};--dg-glow:${palette.glow};--dg-fx-strength:${palette.strength};--dg-reveal-duration:${GACHA_FX_CONFIG.timing[rarity]}ms;--dg-tear-duration:${GACHA_FX_CONFIG.timing.tear}ms;--dg-float-duration:${GACHA_FX_CONFIG.timing.float}ms;--dg-cutin-duration:${GACHA_FX_CONFIG.timing.cutIn}ms;--dg-heartbeat-duration:${GACHA_FX_CONFIG.timing.heartbeat}ms;--dg-card-duration:${GACHA_FX_CONFIG.timing[rarity]}ms;--dg-holo-duration:${GACHA_FX_CONFIG.timing.holo}ms;--dg-replay-duration:${GACHA_FX_CONFIG.timing.replay}ms"><canvas class="dg-fx-canvas" aria-hidden="true"></canvas><div class="dg-pack">${packVisualMarkup()}<div class="dg-tear-track" data-dg-tear-track role="slider" tabindex="0" aria-label="パック上部を左から右へハサミで切って開封" aria-valuemin="0" aria-valuemax="100"><span class="dg-tear-strip"></span></div></div><div class="dg-tear-controls"><span class="dg-tear-label" data-dg-tear-label>← 上部を左から右へチョキチョキ →</span><button type="button" data-dg-action="reveal">タップで開封</button><button type="button" class="dg-sound-toggle" data-dg-action="mute" aria-pressed="${audioMuted}">${audioMuted ? "🔇 効果音 OFF" : "🔊 効果音 ON"}</button></div></div>`;
  }

  function safeImageUrl(value) {
    const text = String(value || "").trim();
    if (!text || /[\s"'<>]/.test(text) || /^javascript:/i.test(text)) return "";
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);/i.test(text)) return text.slice(0, 2048);
    if (/^https?:\/\//i.test(text)) return text.slice(0, 2048);
    let url = text;
    if (typeof window.normalizeCardPhotoSrc === "function") {
      const normalized = String(window.normalizeCardPhotoSrc(url) || "").trim();
      if (normalized && !/[\s"'<>]/.test(normalized)) url = normalized;
    }
    if (/^(?:clean|cards|cards_clean|albums)\//i.test(url)) url = `./${url}`;
    if (/^(?:\.\/|\.\.\/|\/)/.test(url) && !url.includes("..")) return url.slice(0, 2048);
    return "";
  }

  function findFallbackImage(card, cards) {
    // 互換API: 同一カードIDの画像のみ返す（別カードへのすり替わり防止）
    return resolveCardImageById(card, cards);
  }

  function syncTearProgress() {
    const track = document.querySelector("#daily-gacha-modal [data-dg-tear-track]");
    const strip = track?.querySelector(".dg-tear-strip");
    const pack = document.querySelector("#daily-gacha-modal .dg-pack");
    if (!track || !strip) return;
    strip.style.left = `${tearProgress * track.clientWidth}px`;
    track.setAttribute("aria-valuenow", String(Math.round(tearProgress * 100)));
    pack?.style.setProperty("--tear-progress", String(tearProgress));
    const flap = pack?.querySelector(".dg-pack-tear-flap");
    if (flap && !pack.classList.contains("dg-tearing")) {
      flap.style.width = `${tearProgress * 100}%`;
      flap.style.transform = `translate3d(0,${tearProgress * -12}px,0) rotate(${tearProgress * 5}deg)`;
    }
  }

  function packBulge(x, y) {
    const smooth = (edge0, edge1, value) => {
      const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
      return t * t * (3 - 2 * t);
    };
    const xRound = 1 - smooth(0.52, 1, Math.abs(x) / 1.1);
    const yRound = smooth(-1.78, -1.32, y) * (1 - smooth(1.32, 1.78, y));
    return 0.15 * xRound * yRound;
  }

  function createPackTexture(THREE, reverse = false) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 768;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("DAILY PACK texture canvas is unavailable.");
    const foil = context.createLinearGradient(0, 0, 512, 768);
    ["#737786", "#f7f5f2", "#989ba8", "#fffaff", "#858795", "#f2dce9", "#777a89", "#f7f5f3", "#e7e8ee"]
      .forEach((color, index, colors) => foil.addColorStop(index / (colors.length - 1), color));
    context.fillStyle = foil;
    context.fillRect(0, 0, 512, 768);
    context.save();
    context.globalAlpha = 0.22;
    for (let x = -768; x < 1024; x += 38) {
      context.fillStyle = x % 76 ? "#fff" : "#4f5362";
      context.fillRect(x, 0, 15, 768);
    }
    context.restore();
    const header = context.createLinearGradient(0, 0, 0, 112);
    header.addColorStop(0, "#777a88");
    header.addColorStop(0.45, "#fff");
    header.addColorStop(1, "#9295a2");
    context.fillStyle = header;
    context.fillRect(0, 0, 512, 106);
    context.fillStyle = "rgba(255,255,255,.92)";
    context.fillRect(0, 106, 512, 3);
    context.fillStyle = "#55495e";
    context.textAlign = "center";
    context.shadowColor = "#fff";
    context.shadowBlur = 18;
    context.font = "900 48px system-ui, sans-serif";
    context.fillText(reverse ? "MYBIAS" : "MyBias", 256, 258);
    context.shadowBlur = 0;
    context.fillStyle = "#5c5268";
    context.font = "800 21px system-ui, sans-serif";
    context.fillText(reverse ? "COLLECTOR'S CHECK-IN" : "DAILY PACK", 256, 302);
    context.beginPath();
    context.arc(256, 398, 50, 0, Math.PI * 2);
    context.fillStyle = "rgba(255,255,255,.55)";
    context.fill();
    context.strokeStyle = "rgba(255,255,255,.95)";
    context.lineWidth = 3;
    context.stroke();
    context.fillStyle = "#fff";
    context.font = "900 54px system-ui, sans-serif";
    context.fillText("✦", 256, 418);
    context.fillStyle = "#f8f6f7";
    context.fillRect(0, 716, 512, 52);
    context.strokeStyle = "rgba(255,255,255,.95)";
    context.lineWidth = 3;
    context.setLineDash([12, 9]);
    context.beginPath();
    context.moveTo(0, 714);
    context.lineTo(512, 714);
    context.stroke();
    context.setLineDash([]);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
  }

  function createPackPatch(THREE, texture, side, topPatch) {
    const widthSegments = 48;
    const heightSegments = 64;
    const geometry = new THREE.PlaneGeometry(2.2, 3.9, widthSegments, heightSegments);
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i += 1) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const sealed = Math.abs(y) > 1.69;
      positions.setZ(i, side * (sealed ? 0.01 : 0.01 + packBulge(x, y)));
      if (topPatch) positions.setY(i, y - 1.5234375);
    }
    positions.needsUpdate = true;
    geometry.computeVertexNormals();
    const sourceIndices = geometry.index.array;
    const indices = [];
    for (let row = 0; row < heightSegments; row += 1) {
      for (let column = 0; column < widthSegments; column += 1) {
        const start = (row * widthSegments + column) * 6;
        const isUpper = row < 7;
        if (isUpper !== topPatch) continue;
        for (let offset = 0; offset < 6; offset += 1) indices.push(sourceIndices[start + offset]);
      }
    }
    if (side < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
      }
    }
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    if (topPatch) {
      const uv = geometry.attributes.uv;
      for (let i = 0; i < uv.count; i += 1) {
        uv.setY(i, Math.max(0, Math.min(1, (positions.getY(i) + 1.5234375 + 1.95) / 3.9)));
      }
      uv.needsUpdate = true;
    }
    const material = new THREE.MeshPhysicalMaterial({
      map: texture,
      color: 0xffffff,
      metalness: 0.18,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
      side: THREE.FrontSide,
      transparent: false,
      depthWrite: true
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    if (topPatch) mesh.position.y = 1.5234375;
    return mesh;
  }

  async function prepareThreePack() {
    const canvas = document.querySelector("#daily-gacha-modal .dg-pack-webgl");
    const pack = canvas?.closest(".dg-pack");
    if (!canvas || !pack) {
      if (!canvas && threePack) {
        cancelAnimationFrame(threePackFrame);
        threePackFrame = 0;
        threePack.renderer.dispose();
        threePack = null;
        threePackCanvas = null;
      }
      return;
    }
    if (threePackCanvas !== canvas) {
      if (threePack?.renderer) threePack.renderer.dispose();
      threePack = null;
      threePackCanvas = canvas;
    }
    if (!threePack) {
      if (!threeModulePromise) {
        threeModulePromise = import(THREE_CDN_URL).catch((error) => {
          console.warn("Daily gacha Three.js could not load; using the static pack:", error);
          return null;
        });
      }
      const THREE = await threeModulePromise;
      if (!THREE || !canvas.isConnected) return;
      try {
        const renderer = new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
          preserveDrawingBuffer: false
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30);
        camera.position.set(0, 0, 7.3);
        const root = new THREE.Group();
        scene.add(root);
        scene.add(new THREE.HemisphereLight(0xfff5ff, 0x33263f, 2.2));
        scene.add(new THREE.AmbientLight(0xffffff, 0.55));
        const keyLight = new THREE.DirectionalLight(0xffffff, 3.4);
        keyLight.position.set(-3.5, 5, 6);
        scene.add(keyLight);
        const rimLight = new THREE.DirectionalLight(0xdca8ff, 3.1);
        rimLight.position.set(3.5, 1.5, -4);
        scene.add(rimLight);
        const frontTexture = createPackTexture(THREE);
        const backTexture = createPackTexture(THREE, true);
        const fragment = new THREE.Group();
        fragment.position.y = 1.5234375;
        root.add(createPackPatch(THREE, frontTexture, 1, false));
        root.add(createPackPatch(THREE, backTexture, -1, false));
        fragment.add(createPackPatch(THREE, frontTexture, 1, true));
        fragment.add(createPackPatch(THREE, backTexture, -1, true));
        root.add(fragment);
        threePack = {
          THREE, renderer, scene, camera, root, fragment,
          targetX: 0, targetY: 0, velocityX: 0, velocityY: 0,
          fragmentDropping: false, fragmentStart: 0, initialFragmentY: 1.5234375
        };
        pack.classList.add("dg-webgl-ready");
        if (pack.classList.contains("dg-tearing")) startThreePackTear();
        canvas.addEventListener("webglcontextlost", (event) => {
          event.preventDefault();
          pack.classList.remove("dg-webgl-ready");
          console.warn("Daily gacha WebGL context was lost; using the static pack.");
        }, { once: true });
      } catch (error) {
        console.warn("Daily gacha WebGL is unavailable; using the static pack:", error);
        pack.classList.remove("dg-webgl-ready");
        return;
      }
    }
    resizeThreePack();
    if (!threePackFrame && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      threePackLastFrameAt = performance.now();
      threePackFrame = requestAnimationFrame(renderThreePackFrame);
    } else if (threePack && !threePackFrame) {
      threePack.renderer.render(threePack.scene, threePack.camera);
    }
  }

  function resizeThreePack() {
    if (!threePack || !threePackCanvas?.isConnected) return;
    const rect = threePackCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    threePack.renderer.setSize(rect.width, rect.height, false);
    threePack.camera.aspect = rect.width / rect.height;
    threePack.camera.position.z = Math.max(6.7, 7.3 * threePack.camera.aspect / 0.76);
    threePack.camera.updateProjectionMatrix();
  }

  function renderThreePackFrame(now) {
    threePackFrame = 0;
    if (!threePack || !threePackCanvas?.isConnected || document.getElementById("daily-gacha-modal")?.hidden) return;
    const delta = Math.min(0.04, Math.max(0, (now - threePackLastFrameAt) / 1000));
    threePackLastFrameAt = now;
    threePack.velocityX *= 0.91;
    threePack.velocityY *= 0.91;
    threePack.targetX += threePack.velocityX * delta;
    threePack.targetY += threePack.velocityY * delta;
    threePack.targetX = Math.max(-0.65, Math.min(0.65, threePack.targetX));
    threePack.targetY = Math.max(-0.75, Math.min(0.75, threePack.targetY));
    threePack.root.rotation.x += (threePack.targetX - threePack.root.rotation.x) * 0.12;
    threePack.root.rotation.y += (threePack.targetY - threePack.root.rotation.y) * 0.12;
    if (threePack.fragmentDropping) {
      const elapsed = Math.min(1.2, (now - threePack.fragmentStart) / 1000);
      threePack.fragment.position.y = threePack.initialFragmentY - 5.2 * elapsed * elapsed;
      threePack.fragment.rotation.z = -0.5 * elapsed;
      threePack.fragment.rotation.x = 0.35 * elapsed;
    }
    threePack.renderer.render(threePack.scene, threePack.camera);
    threePackFrame = requestAnimationFrame(renderThreePackFrame);
  }

  function returnPackToFront() {
    if (!threePack) return;
    threePack.targetX = 0;
    threePack.targetY = 0;
    threePack.velocityX = 0;
    threePack.velocityY = 0;
  }

  function resetThreePack() {
    if (!threePack) return;
    threePack.fragmentDropping = false;
    threePack.fragment.position.set(0, 1.5234375, 0);
    threePack.fragment.rotation.set(0, 0, 0);
    threePack.root.rotation.set(0, 0, 0);
    threePack.targetX = 0;
    threePack.targetY = 0;
    threePack.velocityX = 0;
    threePack.velocityY = 0;
    if (!threePackFrame && threePackCanvas?.isConnected) {
      threePack.renderer.render(threePack.scene, threePack.camera);
    }
  }

  function startThreePackTear() {
    if (!threePack) return;
    threePack.fragmentDropping = true;
    threePack.fragmentStart = performance.now();
    threePack.initialFragmentY = 1.5234375;
    if (!threePackFrame && threePackCanvas?.isConnected) {
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
        threePack.fragment.position.y = 1.15;
      }
      threePack.renderer.render(threePack.scene, threePack.camera);
    }
  }

  function prepareFxCanvas() {
    const canvas = document.querySelector("#daily-gacha-modal .dg-fx-canvas");
    if (!canvas) {
      fxCanvas = null;
      fxContext = null;
      return;
    }
    if (canvas !== fxCanvas) {
      fxCanvas = canvas;
      fxContext = canvas.getContext("2d");
    }
    if (!fxContext) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round((rect.width || window.innerWidth) * dpr));
    const height = Math.max(1, Math.round((rect.height || window.innerHeight) * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    fxContext.setTransform(dpr, 0, 0, dpr, 0, 0);
    requestFxFrame();
  }

  function requestFxFrame() {
    if (!fxFrame) fxFrame = requestAnimationFrame(drawFxFrame);
  }

  function drawFxFrame() {
    fxFrame = 0;
    if (!fxCanvas || !fxContext) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = fxCanvas.width / dpr;
    const height = fxCanvas.height / dpr;
    fxContext.clearRect(0, 0, width, height);
    if (tearLine) {
      const { x, y, progress, color } = tearLine;
      const endX = Math.max(x, Math.min(width, x + progress));
      fxContext.beginPath();
      fxContext.moveTo(x, y);
      for (let pointX = x + 7, index = 0; pointX < endX; pointX += 7, index += 1) {
        fxContext.lineTo(pointX, y + (index % 2 ? 3 : -3));
      }
      fxContext.lineTo(endX, y);
      fxContext.strokeStyle = color;
      fxContext.lineWidth = 2;
      fxContext.shadowColor = color;
      fxContext.shadowBlur = 10;
      fxContext.stroke();
      fxContext.shadowBlur = 0;
    }
    fxParticles = fxParticles.filter((particle) => particle.life > 0);
    for (const particle of fxParticles) {
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vy += GACHA_FX_CONFIG.particles.gravity;
      particle.rotation += particle.spin;
      particle.life -= 1;
      fxContext.save();
      fxContext.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      fxContext.translate(particle.x, particle.y);
      fxContext.rotate(particle.rotation);
      fxContext.fillStyle = particle.color;
      fxContext.shadowColor = particle.color;
      fxContext.shadowBlur = particle.glow;
      fxContext.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size * 1.6);
      fxContext.restore();
    }
    if (fxParticles.length) requestFxFrame();
  }

  function emitParticles(x, y, count, colors, intensity = 1) {
    if (!fxCanvas || !fxContext) return;
    prepareFxCanvas();
    const rect = fxCanvas.getBoundingClientRect();
    for (let index = 0; index < count; index += 1) {
      if (fxParticles.length >= GACHA_FX_CONFIG.particles.max) fxParticles.shift();
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.8 + Math.random() * 2.8) * intensity;
      const life = 24 + Math.round(Math.random() * 34);
      fxParticles.push({
        x: x ?? rect.width / 2,
        y: y ?? rect.height / 2,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - intensity,
        life,
        maxLife: life,
        size: 2 + Math.random() * 4 * intensity,
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.2,
        color: colors[Math.floor(Math.random() * colors.length)],
        glow: 3 + intensity * 8
      });
    }
    requestFxFrame();
  }

  function emitResultBurst(rarity) {
    prepareFxCanvas();
    if (!fxCanvas) return;
    const rect = fxCanvas.getBoundingClientRect();
    const palette = GACHA_FX_CONFIG.palette[rarity] || GACHA_FX_CONFIG.palette.N;
    const colors = rarity === "UR"
      ? ["#ff5db4", "#ffe46a", "#75f5e8", "#8d7aff", "#ffffff"]
      : rarity === "SSR"
        ? ["#ffcc42", "#fff4b1", "#ffffff", "#ff8c35"]
        : [palette.accent, "#ffffff", "#f7d8ff"];
    const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const count = rarity === "UR" ? GACHA_FX_CONFIG.particles.max
      : rarity === "SSR" ? Math.round(GACHA_FX_CONFIG.particles.max * 0.78)
        : rarity === "SR" ? Math.round(GACHA_FX_CONFIG.particles.max * 0.5)
          : rarity === "R" ? GACHA_FX_CONFIG.particles.burstCount
            : Math.round(GACHA_FX_CONFIG.particles.burstCount * 0.45);
    emitParticles(rect.width / 2, rect.height * 0.42, reducedMotion ? Math.min(18, count) : count,
      colors, reducedMotion ? 0.2 : palette.strength + 0.3);
  }

  function updatePointerHighlight(event) {
    const target = event.target.closest(".dg-pack, [data-dg-holo]");
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    target.style.setProperty("--pointer-x", `${Math.max(0, Math.min(100, (event.clientX - rect.left) / rect.width * 100))}%`);
    target.style.setProperty("--pointer-y", `${Math.max(0, Math.min(100, (event.clientY - rect.top) / rect.height * 100))}%`);
  }

  function updateDeviceOrientation(event) {
    if (!Number.isFinite(event.gamma) || !Number.isFinite(event.beta)) return;
    const pointerX = `${Math.max(0, Math.min(100, 50 + event.gamma * 1.15))}%`;
    const pointerY = `${Math.max(0, Math.min(100, 48 + event.beta * 0.6))}%`;
    document.querySelectorAll("#daily-gacha-modal .dg-pack, #daily-gacha-modal [data-dg-holo]").forEach((target) => {
      target.style.setProperty("--pointer-x", pointerX);
      target.style.setProperty("--pointer-y", pointerY);
    });
  }

  function moveTearGesture(event) {
    if (!pointerStartX || pointerStartX.mode !== "tear" || pointerStartX.pointerId !== event.pointerId) return;
    updatePointerHighlight(event);
    const gesture = pointerStartX;
    const rect = gesture.track.getBoundingClientRect();
    if (!rect.width) return;
    const delta = event.clientX - gesture.x;
    tearProgress = Math.max(0, Math.min(1, gesture.startProgress + delta / rect.width));
    syncTearProgress();
    returnPackToFront();
    const now = performance.now();
    const speed = Math.abs(event.clientX - gesture.lastX) / Math.max(1, now - gesture.lastTime);
    gesture.lastX = event.clientX;
    gesture.lastTime = now;
    playTearSound(speed);
    const snipStep = Math.floor(tearProgress / 0.12);
    if (snipStep > lastScissorStep) {
      lastScissorStep = snipStep;
      playScissorSnip(snipStep);
    }
    const canvasRect = fxCanvas?.getBoundingClientRect();
    if (canvasRect) {
      tearLine = {
        x: rect.left - canvasRect.left,
        y: rect.top + rect.height / 2 - canvasRect.top,
        progress: tearProgress * rect.width,
        color: (GACHA_FX_CONFIG.palette[previewRarity] || GACHA_FX_CONFIG.palette.N).accent
      };
      const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      emitParticles(event.clientX - canvasRect.left, event.clientY - canvasRect.top,
        reducedMotion ? 1 : Math.min(8, GACHA_FX_CONFIG.particles.dragCount + Math.round(speed * 24)),
        ["#ffffff", "#d9dce6", "#a9afbd"], reducedMotion ? 0.25 : 0.8 + speed);
    }
    if (Math.abs(delta) >= GACHA_FX_CONFIG.minimumSwipe) applyRarityTeaser(previewRarity, false);
  }

  function movePackGesture(event) {
    const gesture = pointerStartX;
    if (!gesture || gesture.mode !== "rotate" || gesture.pointerId !== event.pointerId || !threePack) return;
    updatePointerHighlight(event);
    const now = performance.now();
    const deltaX = event.clientX - gesture.lastX;
    const deltaY = event.clientY - gesture.lastY;
    const elapsed = Math.max(1, now - gesture.lastTime);
    threePack.targetY += deltaX * 0.009;
    threePack.targetX += deltaY * 0.009;
    threePack.velocityY = deltaX / elapsed * 0.18;
    threePack.velocityX = deltaY / elapsed * 0.18;
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    gesture.lastTime = now;
  }

  function toggleMute(button) {
    audioMuted = !audioMuted;
    document.querySelectorAll("#daily-gacha-modal [data-dg-action='mute']").forEach((control) => {
      control.textContent = audioMuted ? "🔇 効果音 OFF" : "🔊 効果音 ON";
      control.setAttribute("aria-pressed", String(audioMuted));
    });
    if (audioMuted && audioContext?.state === "running") {
      audioContext.suspend().catch((error) => console.warn("Daily gacha audio could not mute:", error));
    }
    if (button) button.blur();
  }

  function getAudioContext() {
    if (audioMuted) return null;
    const AudioContextType = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextType) return null;
    try {
      if (!audioContext) audioContext = new AudioContextType();
      if (audioContext.state === "suspended") {
        audioContext.resume().catch((error) => console.warn("Daily gacha audio could not resume:", error));
      }
    } catch (error) {
      console.warn("Daily gacha audio is unavailable:", error);
      return null;
    }
    return audioContext;
  }

  function playTone(frequency, duration = 0.18, waveform = "sine", volume = 0.035, delay = 0) {
    const context = getAudioContext();
    if (!context) return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + delay;
      oscillator.type = waveform;
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
    } catch (error) {
      console.warn("Daily gacha tone could not be played:", error);
    }
  }

  function playTearSound(speed) {
    const now = performance.now();
    if (now - lastTearSoundAt < 32 || audioMuted) return;
    lastTearSoundAt = now;
    const frequency = GACHA_FX_CONFIG.audio.tearBaseHz + Math.min(220, speed * GACHA_FX_CONFIG.audio.tearHzPerSpeed);
    playTone(frequency, 0.09, "sawtooth", Math.min(0.055, 0.015 + speed * 0.035));
  }

  function playScissorSnip(step) {
    if (audioMuted) return;
    const base = step % 2 ? 760 : 620;
    playTone(base, 0.055, "triangle", 0.045);
    playTone(base * 0.72, 0.04, "square", 0.018, 0.035);
  }

  function playHeartbeat() {
    const frequency = GACHA_FX_CONFIG.audio.heartbeatHz;
    playTone(frequency, 0.18, "sine", 0.06);
    playTone(frequency * 0.94, 0.2, "sine", 0.052, 0.28);
  }

  function playFanfare() {
    [523, 659, 784, 1047].forEach((frequency, index) => playTone(frequency, 0.34, "triangle", 0.06, index * 0.13));
  }

  function completeTear(fromTap) {
    if (opening || state?.claimed) return;
    if (fromTap) {
      clearTimeout(resistanceTimer);
      clearTimeout(tearOpenTimer);
      resistanceTimer = 0;
      tearOpenTimer = 0;
      resistanceCooling = false;
      tearCompleting = false;
      pointerStartX = null;
    } else if (tearCompleting || resistanceCooling) {
      return;
    }
    if (fromTap) playTearSound(0.8);
    lastScissorStep = 0;
    const rarity = previewRarity || state?.pendingRarity || "N";
    if (!fromTap && GACHA_FX_CONFIG.resistanceRarities.includes(rarity)
      && !hasResisted) {
      hasResisted = true;
      resistanceCooling = true;
      tearCompleting = true;
      const pack = document.querySelector("#daily-gacha-modal .dg-pack");
      const label = document.querySelector("#daily-gacha-modal [data-dg-tear-label]");
      pack?.classList.add("dg-resisting");
      if (label) label.textContent = "✨ 抵抗している…もう一度なぞって！";
      playHeartbeat();
      resistanceTimer = window.setTimeout(() => {
        resistanceTimer = 0;
        pack?.classList.remove("dg-resisting", "dg-pressed");
        tearProgress = 0;
        lastScissorStep = 0;
        tearLine = null;
        resistanceCooling = false;
        tearCompleting = false;
        syncTearProgress();
        if (label) label.textContent = "← もう一度、左から右へなぞって開封 →";
        if (fxCanvas) requestFxFrame();
      }, GACHA_FX_CONFIG.timing.resistance);
      return;
    }
    const pack = document.querySelector("#daily-gacha-modal .dg-pack");
    if (fromTap) {
      tearProgress = 1;
      syncTearProgress();
    }
    pack?.querySelector(".dg-pack-top")?.style.removeProperty("transform");
    pack?.classList.add("dg-tearing");
    pack?.closest(".dg-pack-stage")?.classList.add("dg-opening");
    returnPackToFront();
    startThreePackTear();
    tearCompleting = true;
    const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reducedMotion && !fromTap) {
      tearOpenTimer = window.setTimeout(() => {
        tearOpenTimer = 0;
        tearCompleting = false;
        revealPack();
      }, GACHA_FX_CONFIG.timing.tear);
    } else {
      tearCompleting = false;
      revealPack();
    }
  }

  function replayResultFx() {
    const scene = document.querySelector("#daily-gacha-modal .dg-result-scene");
    const card = scene?.querySelector(".dg-card");
    if (!scene || !card || !state?.claimed) return;
    const replayButton = document.querySelector("#daily-gacha-modal [data-dg-action='replay']");
    if (replayButton?.disabled) return;
    if (replayButton) replayButton.disabled = true;
    scene.querySelector(".dg-replay-pack")?.remove();
    const pack = document.createElement("div");
    pack.className = "dg-replay-pack";
    pack.setAttribute("aria-hidden", "true");
    pack.textContent = "MyBias";
    scene.appendChild(pack);
    playTone(440, 0.12, "triangle", 0.03);
    const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(() => {
      if (!scene.isConnected) return;
      pack.remove();
      card.style.animation = "none";
      void card.offsetWidth;
      card.style.animation = "";
      emitResultBurst(state?.todayRarity || "N");
      if (replayButton) replayButton.disabled = false;
    }, reducedMotion ? 120 : GACHA_FX_CONFIG.timing.replay);
  }

  function applyRarityTeaser(rarity, vibrate = true) {
    if (!["SR", "SSR", "UR"].includes(rarity)) return;
    const pack = document.querySelector("#daily-gacha-modal .dg-pack");
    if (pack) {
      pack.dataset.tease = rarity;
      const stage = pack.closest(".dg-pack-stage");
      ["SR", "SSR", "UR"].forEach((tier) => stage?.classList.remove(`dg-tease-${tier}`));
      stage?.classList.add(`dg-tease-${rarity}`);
      if (previewPromoted) pack.classList.add("dg-promotion-tease");
    }
    if (vibrate && rarity === "UR") triggerVibration(GACHA_FX_CONFIG.vibration.teaser);
  }

  function triggerVibration() {
    // Haptics are limited to drawer open, like, and pull-to-refresh.
  }

  async function playRevealSequence(result) {
    const rarity = ["N", "R", "SR", "SSR", "UR"].includes(result?.todayRarity) ? result.todayRarity : "N";
    const modal = document.getElementById("daily-gacha-modal");
    const stage = modal?.querySelector(".dg-pack-stage");
    if (!modal || modal.hidden || !stage) return;
    const palette = GACHA_FX_CONFIG.palette[rarity] || GACHA_FX_CONFIG.palette.N;
    const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stage.style.setProperty("--dg-accent", palette.accent);
    stage.style.setProperty("--dg-glow", palette.glow);
    modal.style.setProperty("--dg-heartbeat-duration", `${GACHA_FX_CONFIG.timing.heartbeat}ms`);
    stage.classList.add(`dg-reveal-${rarity.toLowerCase()}`);
    if (["SSR", "UR"].includes(rarity)) {
      modal.classList.add("dg-suspense");
      if (!reducedMotion) modal.classList.add("dg-screen-shake");
      playHeartbeat();
    }
    const vibration = GACHA_FX_CONFIG.vibration[rarity];
    if (vibration) triggerVibration(vibration);
    playTone(rarity === "UR" ? 880 : rarity === "SSR" ? 740 : rarity === "SR" ? 590 : rarity === "R" ? 500 : 420,
      0.3, rarity === "N" ? "sine" : "triangle", 0.045);

    if (["SSR", "UR"].includes(rarity) || result.todayPromoted) {
      const cutscene = document.createElement("div");
      cutscene.className = `dg-cutscene dg-cutscene-${rarity}${result.todayPromoted ? " dg-cutscene-promoted" : ""}`;
      cutscene.style.setProperty("--dg-accent", palette.accent);
      cutscene.style.setProperty("--dg-cutin-duration", `${GACHA_FX_CONFIG.timing.cutIn}ms`);
      const label = result.todayPromoted
        ? `🌈 昇格！！<br>${rarity === "UR" ? "👑 ULTRA RARE 👑" : "✨ SSR 確定 ✨"}`
        : rarity === "UR" ? "👑 ULTRA RARE 👑" : "✨ SSR 確定 ✨";
      cutscene.innerHTML = `<span class="dg-cutscene-label">${label}</span>`;
      modal.appendChild(cutscene);
      await new Promise((resolve) => setTimeout(resolve, reducedMotion ? 120 : GACHA_FX_CONFIG.timing.cutIn + (rarity === "UR" ? 360 : 0)));
      cutscene.remove();
    }
    if (rarity === "UR") playFanfare();
    const openingCard = document.createElement("div");
    openingCard.className = "dg-opening-card";
    openingCard.setAttribute("aria-hidden", "true");
    const cardImage = resolveCardImageById(result.todayCard) || safeImageUrl(result.cardFallbackImageUrl);
    if (cardImage) openingCard.innerHTML = `<img src="${escapeHtml(cardImage)}" alt="" decoding="async">`;
    else openingCard.textContent = "✦";
    stage.appendChild(openingCard);
    requestAnimationFrame(() => {
      if (!openingCard.isConnected) return;
      openingCard.classList.add("dg-card-lift");
      emitResultBurst(rarity);
    });
    const duration = reducedMotion ? 120 : GACHA_FX_CONFIG.timing[rarity];
    await new Promise((resolve) => setTimeout(resolve, Math.max(duration, reducedMotion ? 120 : 1050)));
    openingCard.remove();
    modal.classList.remove("dg-screen-shake", "dg-suspense");
  }

  function renderResult() {
    const card = state.todayCard || {};
    const rarity = ["N", "R", "SR", "SSR", "UR"].includes(state.todayRarity) ? state.todayRarity : "N";
    const palette = GACHA_FX_CONFIG.palette[rarity] || GACHA_FX_CONFIG.palette.N;
    const imageUrl = resolveCardImageById(card)
      || safeImageUrl(state.cardFallbackImageUrl)
      || fallbackPhotoForCard(card);
    const cardName = String(card.name || "本日のコレクションカード");
    const meta = [card.group, card.albumName, card.member].filter(Boolean).join(" ・ ");
    const canWant = !!card.id && !String(card.id).startsWith("daily-gacha-")
      && typeof api?.isCardUnowned === "function" && api.isCardUnowned(String(card.id));
    const banner = state.todayPromoted
      ? `<div class="dg-special-banner${rarity === "UR" ? " dg-ur-banner" : ""}">🌈 レアリティ昇格！</div>`
      : rarity === "SSR"
        ? '<div class="dg-special-banner">🎉 神引き！！</div>'
        : rarity === "UR"
          ? '<div class="dg-special-banner dg-ur-banner">👑 ULTRA RARE 👑</div>'
          : "";
    try {
      requestAnimationFrame(() => {
        try {
          prepareFxCanvas();
          emitResultBurst(rarity);
        } catch (error) {
          console.warn("Daily gacha result effects are unavailable:", error);
        }
      });
    } catch (error) {
      console.warn("Daily gacha result effects could not start:", error);
    }
    const photo = imageUrl
      ? `<img class="dg-card-image" src="${escapeHtml(imageUrl)}" alt="" decoding="async">`
      : `<div class="dg-card-image-backdrop"></div>`;
    return `<div class="dg-result-scene" data-rarity="${rarity}" style="--dg-accent:${palette.accent};--dg-glow:${palette.glow};--dg-fx-strength:${palette.strength};--dg-reveal-duration:${GACHA_FX_CONFIG.timing[rarity]}ms;--dg-tear-duration:${GACHA_FX_CONFIG.timing.tear}ms;--dg-float-duration:${GACHA_FX_CONFIG.timing.float}ms;--dg-cutin-duration:${GACHA_FX_CONFIG.timing.cutIn}ms;--dg-heartbeat-duration:${GACHA_FX_CONFIG.timing.heartbeat}ms;--dg-card-duration:${GACHA_FX_CONFIG.timing[rarity]}ms;--dg-holo-duration:${GACHA_FX_CONFIG.timing.holo}ms"><canvas class="dg-fx-canvas" aria-hidden="true"></canvas><article class="dg-card" data-rarity="${rarity}" data-dg-holo><div class="dg-card-face">${photo}<span class="dg-rarity">${rarity}</span><div class="dg-card-copy"><div class="dg-card-name">${escapeHtml(cardName)}</div>${meta ? `<div class="dg-card-meta">${escapeHtml(meta)}</div>` : ""}</div></div></article></div>${banner}<div class="dg-result-points">🎉 +${state.todayPoints.toLocaleString("ja-JP")} pt 獲得！</div><p class="dg-fortune">🔮 ${FORTUNES[Math.floor(Math.random() * FORTUNES.length)]}</p><button type="button" class="dg-replay" data-dg-action="replay">✨ もう一回演出を見る</button><button type="button" class="dg-sound-toggle" data-dg-action="mute" aria-pressed="${audioMuted}">${audioMuted ? "🔇 効果音 OFF" : "🔊 効果音 ON"}</button>${canWant ? `<button type="button" class="dg-want" data-dg-action="want" data-card-id="${escapeHtml(card.id)}">＋ 欲しい（求）リストに追加する</button>` : ""}<button type="button" class="dg-want" data-dg-action="close">閉じる</button>`;
  }

  function open() {
    ensureUi();
    const modal = document.getElementById("daily-gacha-modal");
    if (!modal) return;
    document.body.appendChild(modal);
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    [
      ["position", "fixed"],
      ["inset", "0"],
      ["width", "100vw"],
      ["height", "100dvh"],
      ["z-index", "2147483000"],
      ["display", "flex"],
      ["opacity", "1"],
      ["visibility", "visible"],
      ["pointer-events", "auto"],
      ["align-items", "center"],
      ["justify-content", "center"],
      ["overflow", "hidden"],
      ["box-sizing", "border-box"]
    ].forEach(([property, value]) => modal.style.setProperty(property, value, "important"));
    modal.style.removeProperty("transform");
    if (!uid) { uid = window.firebase?.auth?.().currentUser?.uid || "guest-preview"; }
    if (uid) wins = mergeWins(wins, readWins(uid));
    modal.classList.remove("dg-visible", "dg-suspense", "dg-screen-shake");
    const dialog = modal.querySelector(".dg-dialog");
    if (dialog) {
      dialog.hidden = false;
      dialog.style.setProperty("display", "block", "important");
      dialog.style.setProperty("visibility", "visible", "important");
      dialog.style.removeProperty("opacity");
    }
    if (!opening && !state?.claimed) {
      clearTimeout(resistanceTimer);
      clearTimeout(tearOpenTimer);
      resistanceTimer = 0;
      tearOpenTimer = 0;
      pointerStartX = null;
      tearProgress = 0;
      lastScissorStep = 0;
      hasResisted = false;
      resistanceCooling = false;
      tearCompleting = false;
      tearLine = null;
    }
    resetThreePack();
    if (!state) {
      try {
        state = typeof buildLocalPreviewDraw === "function" ? buildLocalPreviewDraw([]) : null;
      } catch (error) {
        console.warn("Daily gacha preview could not be prepared:", error);
      }
      if (!state) {
        state = normalizeState({
          today: currentDate(),
          claimed: false,
          pendingRarity: "SR",
          todayPoints: 80,
          todayCard: { id: "preview-1", name: "限定トレカ", group: "MYBIAS", imageUrl: "" }
        });
      }
    }
    renderModal();
    modal.classList.add("dg-visible");
    if (api) {
      const token = requestId;
      loadState(token).catch((error) => {
        if (token !== requestId) return;
        console.error("Daily gacha state could not be loaded:", error);
        renderModal("本日の状態を読み込めませんでした。時間をおいてもう一度お試しください。");
      });
    }
  }

  function close() {
    collectionOpen = false;
    collectionDealPending = false;
    const modal = document.getElementById("daily-gacha-modal");
    if (modal) {
      modal.classList.remove("dg-visible", "dg-suspense", "dg-screen-shake");
      modal.querySelectorAll(".dg-cutscene").forEach((cutscene) => cutscene.remove());
      modal.style.removeProperty("opacity");
      modal.style.removeProperty("transform");
      modal.style.setProperty("display", "none", "important");
      modal.style.setProperty("opacity", "0", "important");
      modal.style.setProperty("visibility", "hidden", "important");
      modal.style.setProperty("pointer-events", "none", "important");
      const dialog = modal.querySelector(".dg-dialog");
      dialog?.style.removeProperty("display");
      dialog?.style.removeProperty("visibility");
      dialog?.style.removeProperty("opacity");
      modal.hidden = true;
      modal.setAttribute("aria-hidden", "true");
    }
    clearTimeout(resistanceTimer);
    clearTimeout(tearOpenTimer);
    cancelAnimationFrame(threePackFrame);
    threePackFrame = 0;
    resistanceTimer = 0;
    tearOpenTimer = 0;
    resistanceCooling = false;
    tearCompleting = false;
    pointerStartX = null;
    if (!opening) {
      tearProgress = 0;
      hasResisted = false;
      tearLine = null;
    }
    modal?.querySelector(".dg-pack")?.classList.remove("dg-pressed");
    dismissOffer();
  }

  function dismissOffer() {
    if (!uid) return;
    cache = { ...(cache || {}), dismissedDate: currentDate() };
    writeCache();
    renderOffer();
  }

  async function revealPack() {
    if (opening || !uid || (state && state.claimed)) return;
    opening = true;
    const claimUid = uid;
    const token = requestId;
    const pack = document.querySelector("#daily-gacha-modal .dg-pack");
    const trigger = document.querySelector("#daily-gacha-modal [data-dg-action='reveal']");
    let pointsCommitted = false;
    if (trigger) trigger.disabled = true;
    if (pack) pack.classList.add("dg-tearing");
    try {
      const cards = await getCardCandidates();
      // すでにサーバーへ保存済みなら再抽選せず復元のみ（重複ポイント付与を避ける）
      if (typeof api?.getState === "function") {
        try {
          const existing = await api.getState();
          if (existing?.claimed === true && existing?.today === currentDate()) {
            const restoredCard = enrichPersistedCard(
              mergeTodayCard(state?.todayCard || readCache(uid)?.todayCard, existing.todayCard),
              cards
            );
            const restored = normalizeState({
              ...existing,
              claimed: true,
              todayCard: restoredCard,
              cardFallbackImageUrl: resolveCardImageById(restoredCard, cards)
            });
            previewRarity = restored.todayRarity;
            previewPromoted = restored.todayPromoted;
            if (claimUid !== uid || token !== requestId) return;
            wins = mergeWins(wins, existing.wins || []);
            rememberWin(restoredCard, restored.todayRarity, restored.todayPoints, restored.today);
            setState(restored);
            return;
          }
        } catch (error) {
          console.warn("Daily gacha claimed-state check skipped:", error);
        }
      }
      const base = state && !state.claimed && state.pendingRarity
        ? {
            ...state,
            rarity: state.pendingRarity,
            points: state.todayPoints,
            card: enrichPersistedCard(state.todayCard, cards) || state.todayCard
          }
        : pickClientDailyReward(cards);
      if (!base.card?.imageUrl && base.card) {
        base.card = enrichPersistedCard(base.card, cards) || base.card;
      }
      const lockedCardId = String(base?.card?.id || base?.todayCard?.id || "").trim();
      const result = makeClientClaimResult(base);
      if (!api || typeof api.claim !== "function") throw new Error("Daily gacha claim API is unavailable.");
      const committed = await commitClientDailyPoints({ cards, selectedCardId: lockedCardId });
      const claimData = committed.claimData;
      if (!claimData || typeof claimData !== "object") throw new Error("Daily gacha claim returned no result.");
      pointsCommitted = true;
      Object.assign(result, claimData);
      result.claimed = true;
      result.today = result.today || currentDate();
      result.todayRarity = result.todayRarity || result.rarity || base.rarity || "N";
      result.todayPoints = Math.max(0, Number(result.todayPoints ?? result.points ?? base.points) || 0);
      result.totalPoints = committed.points;
      // サーバー確定カードを正とし、画像はカードIDで解決（配列インデックスに依存しない）
      const selectedCard = mergeTodayCard(base?.card || base?.todayCard, result.todayCard || result.card)
        || result.todayCard || result.card || base?.card || base?.todayCard || {};
      const persistedCard = enrichPersistedCard(selectedCard, cards) || {
        ...selectedCard,
        imageUrl: resolveCardImageById(selectedCard, cards)
      };
      result.todayCard = persistedCard;
      result.cardFallbackImageUrl = resolveCardImageById(persistedCard, cards);
      wins = mergeWins(wins, claimData.wins || []);
      rememberWin(persistedCard, result.todayRarity, result.todayPoints, result.today);
      previewRarity = result.todayRarity;
      previewPromoted = result.todayPromoted;
      applyRarityTeaser(previewRarity, false);
      if (claimUid !== uid || token !== requestId) return;
      try {
        await playRevealSequence(result);
      } catch (error) {
        console.warn("Daily gacha reveal animation is unavailable:", error);
        document.getElementById("daily-gacha-modal")?.classList.remove("dg-screen-shake", "dg-suspense");
      }
      if (claimUid !== uid || token !== requestId) return;
      tearProgress = 0;
      tearLine = null;
      hasResisted = false;
      tearCompleting = false;
      setState(result);
    } catch (error) {
      if (claimUid !== uid || token !== requestId) return;
      console.error("Daily gacha claim failed:", error);
      if (pack) pack.classList.remove("dg-tearing");
      resetThreePack();
      if (trigger) trigger.disabled = false;
      tearCompleting = false;
      renderModal(pointsCommitted
        ? "保有ポイントは反映済みです。開封演出を再表示するには、画面を開き直してください。"
        : (error?.message || "開封・ポイント保存に失敗しました。時間をおいてもう一度お試しください。"));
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
      wins = [];
      collectionOpen = false;
      collectionDealPending = false;
      opening = false;
      pointerStartX = null;
      tearProgress = 0;
      hasResisted = false;
      resistanceCooling = false;
      tearCompleting = false;
      clearTimeout(resistanceTimer);
      clearTimeout(tearOpenTimer);
      resistanceTimer = 0;
      tearOpenTimer = 0;
      tearLine = null;
      previewRarity = "";
      previewPromoted = false;
      renderBadges();
      renderOffer();
      const modal = document.getElementById("daily-gacha-modal");
      if (modal) modal.hidden = true;
      return;
    }
    if (uid === nextUid && api) {
      api = { ...api, ...(userApi || {}) };
      if (!state?.claimed && !previewRarity && typeof api.prepare === "function") {
        const token = ++requestId;
        loadState(token).catch((error) => console.error("Daily gacha preview could not be prepared:", error));
      }
      return;
    }
    opening = false;
    pointerStartX = null;
    tearProgress = 0;
    hasResisted = false;
    resistanceCooling = false;
    tearCompleting = false;
    clearTimeout(resistanceTimer);
    clearTimeout(tearOpenTimer);
    resistanceTimer = 0;
    tearOpenTimer = 0;
    tearLine = null;
    uid = nextUid;
    api = userApi;
    cache = readCache(uid);
    wins = readWins(uid);
    collectionOpen = false;
    collectionDealPending = false;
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
