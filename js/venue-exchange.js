(function () {
  "use strict";

  const SLOT_MS = 10 * 60 * 1000;
  const STORAGE_KEY = "kp_venue_exchange_checks_v1";
  const publicPhotoCache = new Map();
  const state = {
    uid: "",
    partnerUid: "",
    promises: [],
    partnerPromises: [],
    listLoaded: false,
    timer: null,
    stream: null,
    scanFrame: 0,
    scanBusy: false,
    detector: null,
    lastSlot: null,
    renderingSlot: null,
    promiseLoadToken: 0,
    backupCode: ""
  };

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  })[char]);
  const currentUser = () => window.currentUser || null;
  const currentSlot = () => Math.floor(Date.now() / SLOT_MS);
  const dbApi = () => ({
    db: window.db,
    collection: window.collection,
    doc: window.doc,
    getDocs: window.getDocs,
    getDoc: window.getDoc,
    query: window.query,
    where: window.where,
    limit: window.limit,
    updateDoc: window.updateDoc,
    serverTimestamp: window.serverTimestamp,
    syncVenueExchangeCode: window.__autoGoRefs?.syncVenueExchangeCode,
    resolveVenueExchangeCode: window.__autoGoRefs?.resolveVenueExchangeCode
  });

  function showMessage(message, isError = false) {
    const element = document.getElementById("venue-scan-message");
    if (!element) return;
    element.textContent = message;
    element.classList.toggle("hidden", !message);
    element.classList.toggle("bg-amber-50", !isError);
    element.classList.toggle("text-amber-800", !isError);
    element.classList.toggle("bg-red-50", isError);
    element.classList.toggle("text-red-700", isError);
  }

  function setQrStatus(message) {
    const status = document.getElementById("venue-qr-status");
    const canvas = document.getElementById("venue-my-qr");
    if (status) {
      status.textContent = message;
      status.classList.toggle("hidden", !message);
    }
    if (canvas) canvas.classList.toggle("hidden", !!message);
  }

  async function venueCodeFor(uid, slot) {
    if (!window.crypto?.subtle) throw new Error("この端末ではバックアップコードを生成できません。");
    const bytes = new TextEncoder().encode(`${uid}:${slot}`);
    const digest = new Uint8Array(await window.crypto.subtle.digest("SHA-256", bytes));
    const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return BigInt(`0x${hex}`).toString(36).toUpperCase().slice(0, 12);
  }

  function formatVenueCode(code) {
    return code.match(/.{4}/g)?.join("-") || code;
  }

  async function renderBackupCode(user, slot) {
    const codeElement = document.getElementById("venue-backup-code");
    const status = document.getElementById("venue-code-status");
    state.backupCode = "";
    if (codeElement) codeElement.textContent = "同期中…";
    try {
      const code = await venueCodeFor(user.uid, slot);
      if (currentUser()?.uid !== user.uid || currentSlot() !== slot) return "";
      if (status) status.textContent = "コードを同期しています…";
      const { syncVenueExchangeCode } = dbApi();
      if (typeof syncVenueExchangeCode !== "function") throw new Error("コード同期機能を読み込めませんでした。");
      await syncVenueExchangeCode({ code, slot });
      if (currentUser()?.uid === user.uid && currentSlot() === slot) {
        state.backupCode = code;
        if (codeElement) codeElement.textContent = formatVenueCode(code);
        if (status) status.textContent = "コピーして相手に共有できます";
      }
      return code;
    } catch (error) {
      state.backupCode = "";
      if (codeElement) codeElement.textContent = "----";
      if (status && currentUser()?.uid === user.uid && currentSlot() === slot) {
        status.textContent = "コードを同期できません。通信状態をご確認のうえ、QRを再描画してください。";
      }
      console.error("Venue backup code could not be generated or synced:", error);
      return "";
    }
  }

  function updateMyProfile() {
    const user = currentUser();
    const uid = user?.uid || "";
    if (state.uid && state.uid !== uid) {
      state.promises = [];
      state.partnerPromises = [];
      state.listLoaded = false;
      state.partnerUid = "";
    }
    const name = window.getMyDisplayName?.() ||
      document.getElementById("mypage-name")?.textContent?.trim() ||
      user?.email || "ユーザー";
    const avatar = document.getElementById("venue-my-avatar");
    const fallback = document.getElementById("venue-my-avatar-fallback");
    const image = typeof window.getAppProfilePhoto === "function"
      ? window.getAppProfilePhoto()
      : "";
    const nameEl = document.getElementById("venue-my-name");
    if (nameEl) nameEl.textContent = name;
    if (avatar && image && image !== location.href) {
      avatar.src = image;
      avatar.classList.remove("hidden");
      fallback?.classList.add("hidden");
    } else {
      avatar?.classList.add("hidden");
      fallback?.classList.remove("hidden");
    }
    state.uid = uid;
  }

  function loadScript(sources, globalName) {
    if (window[globalName]) return Promise.resolve();
    const candidates = Array.isArray(sources) ? sources : [sources];
    return candidates.reduce((attempt, source) => attempt.catch(() =>
      new Promise((resolve, reject) => {
        const script = document.createElement("script");
        const timeout = window.setTimeout(() => {
          script.remove();
          reject(new Error("外部スクリプトを読み込めませんでした"));
        }, 8000);
        script.src = source;
        script.async = true;
        script.onload = () => {
          window.clearTimeout(timeout);
          if (window[globalName]) resolve();
          else {
            script.remove();
            reject(new Error("外部スクリプトを初期化できませんでした"));
          }
        };
        script.onerror = () => {
          window.clearTimeout(timeout);
          script.remove();
          reject(new Error("外部スクリプトを読み込めませんでした"));
        };
        document.head.appendChild(script);
      })
    ), Promise.reject(new Error("QR読み取りライブラリを読み込めませんでした。コードを手動入力してください。")));
  }

  function qrGeneratorPolynomial(degree) {
    const exp = new Uint8Array(512);
    const log = new Uint8Array(256);
    let value = 1;
    for (let i = 0; i < 255; i++) {
      exp[i] = value;
      log[value] = i;
      value <<= 1;
      if (value & 0x100) value ^= 0x11d;
    }
    for (let i = 255; i < exp.length; i++) exp[i] = exp[i - 255];
    const multiply = (a, b) => (!a || !b ? 0 : exp[log[a] + log[b]]);
    let polynomial = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(polynomial.length + 1).fill(0);
      polynomial.forEach((coefficient, index) => {
        next[index] ^= coefficient;
        next[index + 1] ^= multiply(coefficient, exp[i]);
      });
      polynomial = next;
    }
    return { polynomial, multiply };
  }

  function qrV5LCodewords(payload) {
    const bytes = Array.from(new TextEncoder().encode(payload));
    if (bytes.length > 106) throw new Error("交換QRデータが長すぎます。");
    const bits = [];
    const appendBits = (value, length) => {
      for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    appendBits(0b0100, 4);
    appendBits(bytes.length, 8);
    bytes.forEach((byte) => appendBits(byte, 8));
    const capacity = 108 * 8;
    for (let i = 0; i < Math.min(4, capacity - bits.length); i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
    }
    for (let pad = 0xec; data.length < 108; pad ^= 0xec ^ 0x11) data.push(pad);

    const { polynomial, multiply } = qrGeneratorPolynomial(26);
    const remainder = new Array(26).fill(0);
    data.forEach((byte) => {
      const factor = byte ^ remainder.shift();
      remainder.push(0);
      for (let i = 0; i < remainder.length; i++) remainder[i] ^= multiply(polynomial[i + 1], factor);
    });
    return data.concat(remainder);
  }

  function makeVenueQrMatrix(payload) {
    const size = 37;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
    const setFunction = (x, y, dark) => {
      if (x >= 0 && y >= 0 && x < size && y < size) {
        modules[y][x] = dark;
        reserved[y][x] = true;
      }
    };
    const drawFinder = (centerX, centerY) => {
      for (let dy = -1; dy <= 7; dy++) {
        for (let dx = -1; dx <= 7; dx++) {
          const x = centerX + dx;
          const y = centerY + dy;
          const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
          const dark = inside &&
            (dx === 0 || dx === 6 || dy === 0 || dy === 6 ||
             (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
          setFunction(x, y, dark);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(size - 7, 0);
    drawFinder(0, size - 7);
    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) setFunction(i, 6, i % 2 === 0);
      if (!reserved[i][6]) setFunction(6, i, i % 2 === 0);
    }
    for (const centerY of [6, 30]) {
      for (const centerX of [6, 30]) {
        if (reserved[centerY][centerX]) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            setFunction(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }
    const formatData = 0b01000;
    let formatRemainder = formatData << 10;
    for (let bit = 14; bit >= 10; bit--) {
      if ((formatRemainder >>> bit) & 1) formatRemainder ^= 0x537 << (bit - 10);
    }
    const format = ((formatData << 10) | formatRemainder) ^ 0x5412;
    const writeFormat = (value) => {
      const formatBit = (index) => ((value >>> index) & 1) !== 0;
      for (let i = 0; i <= 5; i++) setFunction(8, i, formatBit(i));
      setFunction(8, 7, formatBit(6));
      setFunction(8, 8, formatBit(7));
      setFunction(7, 8, formatBit(8));
      for (let i = 9; i < 15; i++) setFunction(14 - i, 8, formatBit(i));
      for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, formatBit(i));
      for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, formatBit(i));
    };
    writeFormat(0);
    setFunction(8, size - 8, true);

    const codewords = qrV5LCodewords(payload);
    const dataBits = codewords.flatMap((byte) =>
      Array.from({ length: 8 }, (_, index) => (byte >>> (7 - index)) & 1)
    );
    let bitIndex = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let offset = 0; offset < size; offset++) {
        const y = upward ? size - 1 - offset : offset;
        for (let side = 0; side < 2; side++) {
          const x = right - side;
          if (reserved[y][x]) continue;
          const bit = bitIndex < dataBits.length ? dataBits[bitIndex++] : 0;
          modules[y][x] = Boolean(bit ^ ((x + y) % 2 === 0 ? 1 : 0));
        }
      }
      upward = !upward;
    }

    writeFormat(format);
    return modules;
  }

  function drawVenueQr(canvas, payload) {
    const modules = makeVenueQrMatrix(payload);
    canvas.width = 280;
    canvas.height = 280;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("QRコードを描画できませんでした。");
    const size = modules.length;
    const quietZone = 4;
    const total = size + quietZone * 2;
    const unit = canvas.width / total;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111827";
    context.imageSmoothingEnabled = false;
    modules.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) context.fillRect((x + quietZone) * unit, (y + quietZone) * unit, unit + 0.2, unit + 0.2);
    }));
  }

  async function renderQr(force = false) {
    const user = currentUser();
    const canvas = document.getElementById("venue-my-qr");
    if (!user || !canvas) return;
    const slot = currentSlot();
    if (!force && state.lastSlot === slot && canvas.dataset.slot === String(slot)) return;
    if (state.renderingSlot === slot) return;
    state.renderingSlot = slot;
    state.lastSlot = slot;
    setQrStatus("QRコードを準備しています…");
    try {
      void renderBackupCode(user, slot);
      const modal = document.getElementById("venue-exchange-modal");
      if (currentUser()?.uid === user.uid && currentSlot() === slot &&
          modal && !modal.classList.contains("hidden")) {
        const payload = `KTV1|${user.uid}|${slot}`;
        drawVenueQr(canvas, payload);
        canvas.dataset.slot = String(slot);
        state.lastSlot = slot;
        setQrStatus("");
      }
    } catch (error) {
      setQrStatus(error?.message || "QRコードを描画できませんでした。");
      console.error("Venue exchange QR rendering failed:", error);
    } finally {
      if (state.renderingSlot === slot) state.renderingSlot = null;
    }
  }

  function updateCountdown() {
    const remaining = SLOT_MS - (Date.now() % SLOT_MS);
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    const countdown = document.getElementById("venue-qr-countdown");
    if (countdown) countdown.textContent = `有効期限：残り ${minutes}分${String(seconds).padStart(2, "0")}秒（10分ごとに自動更新）`;
    if (currentSlot() !== state.lastSlot) void renderQr(true);
  }

  function getChecks() {
    try {
      const checks = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return checks && typeof checks === "object" ? checks : {};
    } catch (error) {
      console.error("Venue checklist could not be read:", error);
      return {};
    }
  }

  function isExchangePromise(trade, uid) {
    if (!trade || !uid || trade.isSell === true || trade.isBuy === true || trade.isBundle === true ||
        trade.isBundleRequest === true || trade.kind === "group") return false;
    if (trade.status !== "shipping") return false;
    const participants = Array.isArray(trade.participants) ? trade.participants : [trade.ownerId, trade.applicantId];
    return participants.includes(uid) &&
      [trade.ownerId, trade.applicantId].includes(uid) &&
      [trade.ownerId, trade.applicantId].some((id) => id && id !== uid);
  }

  function safeImage(value) {
    const image = String(value || "");
    if (/^https:\/\/[^ ]+$/i.test(image) || /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(image)) return image;
    return "";
  }

  function photoFromPost(post) {
    return safeImage(post?.thumb || post?.photos?.[0]?.thumb || post?.photos?.[0]?.full || "");
  }

  function photoFromOffer(message) {
    return safeImage(message?.image || message?.photo || message?.data || "");
  }

  function dateLabel(value) {
    const date = value?.toDate ? value.toDate()
      : Number.isFinite(value?.seconds) ? new Date(value.seconds * 1000)
        : value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
  }

  async function enrichPromise(trade, uid) {
    const { db, doc, getDoc, collection, getDocs, query, where, limit } = dbApi();
    let post = {};
    let offerMessage = {};
    let applicantPhoto = safeImage(trade.applicantPhoto || trade.applicantAvatar || "");
    const reads = [];
    if (trade.postId && getDoc && doc && db) {
      reads.push(getDoc(doc(db, "posts", trade.postId)).then((snapshot) => {
        if (snapshot.exists()) post = snapshot.data();
      }));
      reads.push(getDocs(query(
        collection(db, "trades", trade.id, "messages"),
        where("systemType", "==", "exchange_offer"),
        limit(1)
      )).then((snapshot) => {
        offerMessage = snapshot.docs[0]?.data() || {};
      }));
    }
    if (trade.ownerId === uid && trade.applicantId && !applicantPhoto && db && collection && getDocs && query && where && limit) {
      if (!publicPhotoCache.has(trade.applicantId)) {
        publicPhotoCache.set(trade.applicantId, getDocs(query(
          collection(db, "posts"),
          where("userId", "==", trade.applicantId),
          limit(1)
        )).then((snapshot) => safeImage(snapshot.docs[0]?.data()?.userPhoto || ""))
          .catch((error) => {
            console.warn("Exchange partner avatar could not be loaded:", error?.code || error);
            return "";
          }));
      }
      reads.push(publicPhotoCache.get(trade.applicantId).then((photo) => { applicantPhoto = photo; }));
    }
    const settled = await Promise.allSettled(reads);
    settled.forEach((result) => {
      if (result.status === "rejected") console.warn("Venue exchange details could not be loaded:", result.reason?.code || result.reason);
    });
    const isOwner = trade.ownerId === uid;
    const ownerPhoto = photoFromPost(post) || safeImage(trade.ownerPhoto || trade.ownerAvatar || "");
    const offerPhoto = photoFromOffer(offerMessage) || safeImage(trade.applicantPhoto || trade.applicantAvatar || "");
    const giveName = isOwner
      ? trade.postGive || post.give || "交換するトレカ"
      : trade.exchangeOfferName || trade.postWant || post.want || "差し出しトレカ";
    const receiveName = isOwner
      ? trade.postWant || post.want || "希望トレカ"
      : trade.postGive || post.give || "受け取るトレカ";
    const giveMember = isOwner ? (trade.postMember || post.member) : (trade.exchangeOfferMember || "");
    const receiveMember = isOwner ? "" : (trade.postMember || post.member);
    const memo = String(trade.exchangeMemo || trade.memo || trade.note || post.exchangeMemo || "").replace(/\s+/g, " ").trim();
    const partnerUid = isOwner ? trade.applicantId : trade.ownerId;
    const partnerName = isOwner ? (trade.applicantName || "交換相手") : (trade.ownerName || post.userName || "交換相手");
    const partnerPhoto = isOwner
      ? applicantPhoto
      : ownerPhoto;
    return {
      ...trade,
      partnerUid,
      partnerName,
      partnerPhoto,
      isOwner,
      cardCount: Math.max(1, Array.isArray(trade.bundleIndexes) ? trade.bundleIndexes.length : Number(trade.bundleTotal) || 1),
      giveName: [giveName, giveMember].filter(Boolean).join(" · "),
      receiveName: [receiveName, receiveMember].filter(Boolean).join(" · "),
      givePhoto: isOwner ? ownerPhoto : offerPhoto,
      receivePhoto: isOwner ? offerPhoto : ownerPhoto,
      memo,
      meetingDate: dateLabel(trade.createdAt)
    };
  }

  async function fetchPromises() {
    const user = currentUser();
    const { db, collection, getDocs, query, where } = dbApi();
    if (!user || !db || !collection || !getDocs || !query || !where) throw new Error("交換予定を読み込めません。再読み込みしてください。");
    const snapshot = await getDocs(query(
      collection(db, "trades"),
      where("participants", "array-contains", user.uid)
    ));
    const trades = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((trade) => isExchangePromise(trade, user.uid));
    return Promise.all(trades.map((trade) => enrichPromise(trade, user.uid)));
  }

  function avatarMarkup(src, name, size = "h-11 w-11") {
    const image = safeImage(src);
    return image
      ? `<img src="${escapeHtml(image)}" alt="" class="${size} shrink-0 rounded-full object-cover">`
      : `<span class="${size} shrink-0 flex items-center justify-center rounded-full bg-gray-100 text-lg font-black text-gray-600">${escapeHtml((name || "交").slice(0, 1))}</span>`;
  }

  function itemMarkup(label, name, image, compact = false) {
    const size = compact ? "h-12 w-12" : "h-16 w-16";
    return `<div class="flex min-w-0 items-center gap-3">
      ${safeImage(image) ? `<img src="${escapeHtml(image)}" alt="" class="${size} shrink-0 rounded-xl bg-gray-100 object-cover">` : `<span class="${size} shrink-0 flex items-center justify-center rounded-xl bg-gray-100 text-2xl">🃏</span>`}
      <div class="min-w-0"><p class="${compact ? "text-[10px]" : "text-[11px]"} font-bold text-gray-500">${label}</p><p class="${compact ? "text-xs" : "text-sm"} mt-0.5 break-words font-bold text-gray-900">${escapeHtml(name)}</p></div>
    </div>`;
  }

  function renderPromiseCard(trade, checklist = false) {
    const checks = getChecks();
    const checkKey = `${state.uid}:${trade.id}`;
    const checked = checks[checkKey] === true;
    const partner = `<button type="button" class="flex min-w-0 items-center gap-2 text-left" onclick="window.openVenueTrade('${escapeHtml(trade.id)}')">
      ${avatarMarkup(trade.partnerPhoto, trade.partnerName, "h-10 w-10")}
      <span class="min-w-0 truncate text-sm font-bold text-gray-900">${escapeHtml(trade.partnerName)}</span>
      <span class="shrink-0 text-xs text-gray-600">チャット ›</span>
    </button>`;
    const action = checklist
      ? `<button type="button" onclick="window.toggleVenueChecklist('${escapeHtml(trade.id)}')" aria-pressed="${checked}" class="w-full rounded-xl ${checked ? "bg-emerald-600 text-white" : "bg-gray-100 text-gray-800"} py-3 text-sm font-black">${checked ? "✓ 持った！" : "○ 持った！"}</button>`
      : `<button type="button" data-venue-complete="${escapeHtml(trade.id)}" onclick="window.completeVenueExchange('${escapeHtml(trade.id)}')" class="w-full rounded-xl bg-gray-900 py-3 text-sm font-black text-white active:scale-[0.99]">受け渡し完了（交換完了にする）</button>`;
    return `<article class="space-y-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm ${checked && checklist ? "border-emerald-300 bg-emerald-50/40" : ""}">
      <div class="flex items-center justify-between gap-2">${partner}${trade.meetingDate ? `<span class="shrink-0 text-[10px] text-gray-500">${escapeHtml(trade.meetingDate)}</span>` : ""}</div>
      ${itemMarkup(checklist ? "会場に持っていくトレカ（あなたが渡すもの）" : "あなたが渡すトレカ", trade.giveName, trade.givePhoto)}
      ${itemMarkup(checklist ? "相手からもらうトレカ" : "相手からもらうトレカ", trade.receiveName, trade.receivePhoto, true)}
      ${trade.memo ? `<p class="truncate rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">メモ：${escapeHtml(trade.memo)}</p>` : ""}
      ${action}
    </article>`;
  }

  function updateTabCount() {
    const button = document.getElementById("venue-tab-list");
    if (button) button.textContent = `交換約束リスト（${state.promises.length}件）`;
  }

  function renderChecklist() {
    const list = document.getElementById("venue-promises-list");
    const summary = document.getElementById("venue-list-summary");
    if (summary) {
      const people = new Set(state.promises.map((trade) => trade.partnerUid)).size;
      const cardCount = state.promises.reduce((total, trade) => total + trade.cardCount, 0);
      summary.textContent = `会場に持っていくトレカ：合計 ${cardCount}枚（${people}人と約束中）`;
    }
    if (!list) return;
    list.innerHTML = state.promises.length
      ? state.promises.map((trade) => renderPromiseCard(trade, true)).join("")
      : `<p class="rounded-2xl bg-gray-50 px-4 py-8 text-center text-sm font-bold text-gray-600">約束済みの交換予定はありません</p>`;
  }

  function renderPartnerPromises() {
    const list = document.getElementById("venue-partner-promises");
    if (!list) return;
    if (!state.partnerUid) {
      list.innerHTML = "";
      return;
    }
    const matches = state.partnerPromises;
    const partnerCard = `<div class="rounded-2xl border border-pink-100 bg-pink-50/70 p-4">
      <p class="text-sm font-black text-gray-900">相手のプロフィールを確認できます</p>
      <p class="mt-1 text-xs font-semibold text-gray-600">QR読み取り後、プロフィール画面を開いています。閉じるとここに戻ります。</p>
      <button type="button" onclick="window.openUserProfile && window.openUserProfile('${escapeHtml(state.partnerUid)}', 'ユーザー', '')" class="mt-3 w-full rounded-xl bg-gray-900 py-3 text-sm font-bold text-white">プロフィールを開く</button>
    </div>`;
    const body = matches.length
      ? matches.map((trade) => renderPromiseCard(trade, false)).join("")
      : `<p class="rounded-2xl bg-gray-50 px-4 py-6 text-center text-sm font-bold leading-relaxed text-gray-600">このユーザーとの約束済みの交換予定は見つかりませんでした</p>`;
    list.innerHTML = partnerCard + body;
  }

  async function loadPromises(partnerUid = "") {
    const requestToken = ++state.promiseLoadToken;
    const list = partnerUid
      ? document.getElementById("venue-partner-promises")
      : document.getElementById("venue-promises-list");
    if (list) list.innerHTML = `<p class="py-6 text-center text-sm text-gray-500">交換予定を読み込んでいます…</p>`;
    try {
      const promises = await fetchPromises();
      if (requestToken !== state.promiseLoadToken) return;
      state.promises = promises;
      state.listLoaded = true;
      updateTabCount();
      renderChecklist();
      state.partnerPromises = partnerUid
        ? state.promises.filter((trade) => trade.partnerUid === partnerUid)
        : [];
      if (partnerUid) {
        renderPartnerPromises();
      } else {
        state.partnerPromises = state.partnerUid
          ? state.promises.filter((trade) => trade.partnerUid === state.partnerUid)
          : [];
        renderPartnerPromises();
      }
      showMessage("");
    } catch (error) {
      if (requestToken !== state.promiseLoadToken) return;
      console.error("Venue exchange promises could not be loaded:", error);
      if (list) list.innerHTML = `<p class="rounded-xl bg-red-50 p-4 text-center text-sm font-bold text-red-700">${escapeHtml(error?.message || "交換予定を読み込めませんでした。")}</p>`;
    }
  }

  window.openVenueExchange = function () {
    const user = currentUser();
    if (!user?.uid) {
      window.showToast?.("会場交換を使うにはログインしてください", "info");
      if (typeof window.login === "function") window.login();
      return;
    }
    updateMyProfile();
    window.stopVenueQrScanner();
    state.promises = [];
    state.partnerPromises = [];
    state.partnerUid = "";
    state.listLoaded = false;
    updateTabCount();
    showMessage("");
    const partnerList = document.getElementById("venue-partner-promises");
    if (partnerList) partnerList.innerHTML = "";
    const modal = document.getElementById("venue-exchange-modal");
    if (!modal) return;
    document.body.appendChild(modal);
    modal.style.setProperty("position", "fixed", "important");
    modal.style.setProperty("inset", "0", "important");
    modal.style.setProperty("z-index", "100120", "important");
    modal.classList.remove("hidden");
    state.lastSlot = null;
    void renderQr(true);
    updateCountdown();
    if (state.timer) clearInterval(state.timer);
    state.timer = window.setInterval(updateCountdown, 1000);
    window.setVenueExchangeTab("qr");
  };

  window.closeVenueExchange = function () {
    document.getElementById("venue-exchange-modal")?.classList.add("hidden");
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    window.stopVenueQrScanner();
  };

  window.setVenueExchangeTab = function (tab) {
    const isList = tab === "list";
    document.getElementById("venue-tab-qr")?.classList.toggle("bg-gray-900", !isList);
    document.getElementById("venue-tab-qr")?.classList.toggle("text-white", !isList);
    document.getElementById("venue-tab-qr")?.classList.toggle("bg-gray-100", isList);
    document.getElementById("venue-tab-qr")?.classList.toggle("text-gray-700", isList);
    document.getElementById("venue-tab-list")?.classList.toggle("bg-gray-900", isList);
    document.getElementById("venue-tab-list")?.classList.toggle("text-white", isList);
    document.getElementById("venue-tab-list")?.classList.toggle("bg-gray-100", !isList);
    document.getElementById("venue-tab-list")?.classList.toggle("text-gray-700", !isList);
    document.getElementById("venue-qr-panel")?.classList.toggle("hidden", isList);
    document.getElementById("venue-list-panel")?.classList.toggle("hidden", !isList);
    if (isList && !state.listLoaded) void loadPromises();
    if (isList) window.stopVenueQrScanner();
  };

  window.refreshVenueQr = function () {
    state.lastSlot = null;
    void renderQr(true);
  };

  window.refreshVenuePromises = function () {
    state.listLoaded = false;
    void loadPromises();
  };

  window.toggleVenueChecklist = function (tradeId) {
    const checks = getChecks();
    const key = `${state.uid}:${tradeId}`;
    if (checks[key]) delete checks[key];
    else checks[key] = true;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(checks));
    } catch (error) {
      console.error("Venue checklist could not be saved:", error);
      window.showToast?.("持ち物チェックを保存できませんでした", "error");
      return;
    }
    renderChecklist();
  };

  window.openVenueTrade = function (tradeId) {
    window.closeVenueExchange();
    if (typeof window.openTrade === "function") window.openTrade(tradeId);
  };

  window.completeVenueExchange = async function (tradeId) {
    const user = currentUser();
    const { db, doc, updateDoc, serverTimestamp } = dbApi();
    const trade = state.partnerPromises.find((item) => item.id === tradeId && item.partnerUid === state.partnerUid);
    if (!user?.uid || !trade || ![trade.ownerId, trade.applicantId].includes(user.uid) ||
        !db || !doc || !updateDoc || !serverTimestamp) {
      window.showToast?.("交換予定を確認できません。QRを読み取り直してください。", "error");
      return;
    }
    const button = Array.from(document.querySelectorAll("[data-venue-complete]"))
      .find((element) => element.dataset.venueComplete === tradeId);
    if (button) {
      button.disabled = true;
      button.textContent = "完了を保存しています…";
    }
    try {
      await updateDoc(doc(db, "trades", tradeId), {
        status: "completed",
        [`received.${user.uid}`]: true,
        venueExchangeCompletedBy: user.uid,
        venueExchangeCompletedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      state.promises = state.promises.filter((item) => item.id !== tradeId);
      state.partnerPromises = state.partnerPromises.filter((item) => item.id !== tradeId);
      updateTabCount();
      renderChecklist();
      renderPartnerPromises();
      window.closeVenueExchange();
      window.showToast?.("交換完了！取引画面で評価をお願いします", "success");
      if (typeof window.openTrade === "function") {
        window.openTrade(tradeId);
        window.setTimeout(() => {
          document.getElementById("room-review-slot")?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 500);
      }
    } catch (error) {
      console.error("Venue exchange completion failed:", error);
      window.showToast?.("交換完了を保存できませんでした。通信状態をご確認ください。", "error");
      if (button) {
        button.disabled = false;
        button.textContent = "受け渡し完了（交換完了にする）";
      }
    }
  };

  function parseVenueQr(raw) {
    try {
      let data;
      if (raw.startsWith("KTV1|")) {
        const [, uid, rawSlot] = raw.split("|");
        data = { app: "kpop-trade", type: "venue-exchange", uid, slot: Number(rawSlot) };
      } else {
        data = JSON.parse(raw);
      }
      if (data?.app !== "kpop-trade" || data?.type !== "venue-exchange" ||
          typeof data.uid !== "string" || !data.uid || !Number.isSafeInteger(data.slot)) {
        return { error: "会場交換用ではないQRコードです。" };
      }
      const slot = currentSlot();
      if (data.slot < slot - 1) {
        return { error: "⚠️ このQRコードは有効期限切れ（10分経過）です。相手に最新のQRを表示してもらってください" };
      }
      if (data.slot > slot || data.uid === currentUser()?.uid) {
        return { error: "このQRコードは読み取れません。相手の最新のQRを確認してください。" };
      }
      return { uid: data.uid };
    } catch {
      return { error: "QRコードを読み取れませんでした。もう一度お試しください。" };
    }
  }

  function handleScannedQr(raw) {
    const result = parseVenueQr(raw);
    window.stopVenueQrScanner();
    if (result.error) {
      showMessage(result.error, true);
      return;
    }
    showPartnerPromises(result.uid);
  }

  function showPartnerPromises(uid) {
    if (!uid || uid === currentUser()?.uid) {
      showMessage("このコードは読み取れません。相手の最新のQRまたはコードを確認してください。", true);
      return;
    }
    state.partnerUid = uid;
    state.promises = [];
    state.partnerPromises = [];
    showMessage("相手のプロフィールを開きました。交換予定も下で確認できます。");
    if (typeof window.openUserProfile === "function") {
      try {
        window.openUserProfile(uid, "ユーザー", "");
      } catch (error) {
        console.error("Partner profile could not be opened from venue QR:", error);
      }
    }
    void loadPromises(uid);
  }

  const INVALID_BACKUP_CODE_MESSAGE = "⚠️ コードが無効または有効期限切れ（10分経過）です。相手に最新のコードを確認してください";

  window.copyVenueBackupCode = async function () {
    if (!state.backupCode) {
      window.showToast?.("バックアップコードを準備できていません", "error");
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error("クリップボードを利用できません。");
      await navigator.clipboard.writeText(formatVenueCode(state.backupCode));
      const status = document.getElementById("venue-code-status");
      if (status) status.textContent = "コピーしました";
      window.showToast?.("コピーしました", "success");
    } catch (error) {
      console.error("Venue backup code could not be copied:", error);
      window.showToast?.("コードをコピーできませんでした", "error");
    }
  };

  window.submitVenueBackupCode = async function () {
    const input = document.getElementById("venue-backup-code-input");
    const button = document.getElementById("venue-backup-code-submit");
    const code = String(input?.value || "").replace(/[\s-]/g, "").toUpperCase();
    if (!/^[A-Z0-9]{12}$/.test(code)) {
      showMessage(INVALID_BACKUP_CODE_MESSAGE, true);
      input?.focus();
      return;
    }
    if (button) {
      button.disabled = true;
      button.textContent = "確認中…";
    }
    showMessage("コードを確認しています…");
    try {
      const { resolveVenueExchangeCode } = dbApi();
      if (typeof resolveVenueExchangeCode !== "function") throw new Error("コード確認機能を読み込めませんでした。");
      const result = await resolveVenueExchangeCode({ code });
      const uid = result?.data?.uid;
      if (typeof uid !== "string" || !uid || uid === currentUser()?.uid) {
        showMessage(INVALID_BACKUP_CODE_MESSAGE, true);
      } else {
        window.stopVenueQrScanner();
        showPartnerPromises(uid);
      }
    } catch (error) {
      if (error?.code === "functions/not-found" || error?.code === "functions/invalid-argument") {
        showMessage(INVALID_BACKUP_CODE_MESSAGE, true);
      } else {
        console.error("Venue backup code lookup failed:", error);
        showMessage(error?.message || "コードを確認できませんでした。通信状態をご確認ください。", true);
      }
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "確認する";
      }
    }
  };

  window.focusVenueBackupCodeInput = function () {
    window.stopVenueQrScanner();
    const input = document.getElementById("venue-backup-code-input");
    input?.scrollIntoView({ behavior: "smooth", block: "center" });
    input?.focus({ preventScroll: true });
  };

  async function scanFrame() {
    if (!state.stream) return;
    const video = document.getElementById("venue-camera-video");
    if (!video || video.readyState < video.HAVE_ENOUGH_DATA || state.scanBusy) {
      state.scanFrame = requestAnimationFrame(scanFrame);
      return;
    }
    state.scanBusy = true;
    try {
      let raw = "";
      if (state.detector) {
        const codes = await state.detector.detect(video);
        raw = codes?.[0]?.rawValue || "";
      } else if (window.jsQR) {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        raw = window.jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data || "";
      }
      if (raw) {
        handleScannedQr(raw);
        return;
      }
    } catch (error) {
      console.warn("Venue QR scan frame failed:", error);
    } finally {
      state.scanBusy = false;
    }
    state.scanFrame = requestAnimationFrame(scanFrame);
  }

  window.startVenueQrScanner = async function () {
    if (!window.isSecureContext) {
      showMessage("カメラの許可が必要です。HTTPS接続で開き直すか、下の12桁コードを手動入力してください。", true);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showMessage("カメラの許可が必要です。このブラウザはカメラに対応していないため、下の12桁コードを入力してください。", true);
      return;
    }
    window.stopVenueQrScanner();
    showMessage("カメラを起動しています…");
    try {
      if ("BarcodeDetector" in window && typeof window.BarcodeDetector.getSupportedFormats === "function") {
        try {
          const supported = await window.BarcodeDetector.getSupportedFormats();
          if (supported.includes("qr_code")) state.detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        } catch {
          state.detector = null;
        }
      }
      state.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      const video = document.getElementById("venue-camera-video");
      if (!video) throw new Error("カメラ画面を準備できませんでした。");
      video.srcObject = state.stream;
      await video.play();
      document.getElementById("venue-camera-box")?.classList.remove("hidden");
      document.getElementById("venue-scan-start")?.classList.add("hidden");
      if (!state.detector) {
        showMessage("QR読み取り機能を準備しています…");
        await loadScript([
          "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js",
          "https://unpkg.com/jsqr@1.4.0/dist/jsQR.js",
          "https://cdnjs.cloudflare.com/ajax/libs/jsQR/1.4.0/jsQR.min.js"
        ], "jsQR");
      }
      showMessage("QRコードを枠内に合わせてください");
      state.scanFrame = requestAnimationFrame(scanFrame);
    } catch (error) {
      window.stopVenueQrScanner();
      const message = error?.name === "NotAllowedError" || error?.name === "SecurityError"
        ? "カメラの許可が必要です。ブラウザのサイト設定でカメラを許可してください。12桁コードも利用できます。"
        : error?.name === "NotFoundError"
          ? "カメラが見つかりません。12桁コードを手動入力してください。"
          : error?.message || "カメラを起動できませんでした。カメラの許可を確認するか、12桁コードを入力してください。";
      showMessage(message, true);
      console.error("Venue QR camera could not start:", error);
    }
  };

  window.stopVenueQrScanner = function () {
    if (state.scanFrame) cancelAnimationFrame(state.scanFrame);
    state.scanFrame = 0;
    state.scanBusy = false;
    if (state.stream) state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
    const video = document.getElementById("venue-camera-video");
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    document.getElementById("venue-camera-box")?.classList.add("hidden");
    document.getElementById("venue-scan-start")?.classList.remove("hidden");
  };
})();
