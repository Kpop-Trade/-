(function () {
  if (window.__hqFixedV2) return;
  window.__hqFixedV2 = true;

  const load = (s) =>
    new Promise((r, j) => {
      if (document.querySelector(`script[src="${s}"]`)) return r();
      const e = document.createElement("script");
      e.src = s;
      e.onload = r;
      e.onerror = j;
      document.head.appendChild(e);
    });

  const pinOf = (id) => {
    let h = 0;
    const s = String(id || "KPOP");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 900000;
    return String(100000 + Math.abs(h));
  };

  const getTrade = () => window.currentTrade || window.activeTrade || {};
  const getUid = () => (window.currentUser && window.currentUser.uid) || "";

  const roomIdOf = () => {
    const t = getTrade();
    const m = document.getElementById("room-modal");
    return (
      t.id ||
      t.tradeId ||
      (m && (m.dataset.roomId || m.dataset.tradeId)) ||
      window.currentRoomId ||
      window.activeTradeId ||
      (document.getElementById("room-title")?.textContent || "").trim() ||
      "KPOP"
    );
  };

  let stream = null;
  let timer = null;

  function stopCam() {
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    document.getElementById("hq-cam-box")?.classList.add("hidden");
  }

  // ログインユーザーが「出品側(owner)」か「受取側(applicant)」かを自動判定して表示を切り替え
  function syncRoleView() {
    const t = getTrade();
    const uid = getUid();
    const tabRow = document.querySelector("#hq-body .grid.grid-cols-2");
    if (tabRow) tabRow.classList.add("hidden"); // 不要な手動切り替えタブを非表示

    const isOwner = uid && t.ownerId ? uid === t.ownerId : false;
    const isApplicant = uid && t.applicantId ? uid === t.applicantId : false;

    const sellerView = document.getElementById("hq-view-s");
    const buyerView = document.getElementById("hq-view-b");
    if (!sellerView || !buyerView) return;

    if (isOwner && !isApplicant) {
      sellerView.classList.remove("hidden");
      buyerView.classList.add("hidden");
      void drawQR();
    } else {
      buyerView.classList.remove("hidden");
      sellerView.classList.add("hidden");
    }
  }

  async function drawQR() {
    const rid = roomIdOf();
    const pin = pinOf(rid);
    const pinEl = document.getElementById("hq-pin");
    if (pinEl) pinEl.textContent = pin;

    const data = JSON.stringify({ app: "kpop-trade", type: "handover", roomId: rid, pin });
    const w = document.getElementById("hq-qr");
    if (!w) return;
    w.innerHTML = `<span class="text-xs text-slate-400">QR生成中...</span>`;
    try {
      await load("https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js");
      w.innerHTML = "";
      const c = document.createElement("canvas");
      await window.QRCode.toCanvas(c, data, { width: 168, margin: 1 });
      w.appendChild(c);
    } catch {
      w.innerHTML = `<img alt="QR" class="w-40 h-40" src="https://api.qrserver.com/v1/create-qr-code/?size=168x168&data=${encodeURIComponent(data)}" />`;
    }
  }

  // アプリ本来の取引完了ステータスへ正式に遷移させ、評価画面（room-review-slot）を表示
  async function finishHandover(rid) {
    stopCam();
    const t = getTrade();
    const ownerId = t.ownerId || getUid() || "owner";
    const applicantId = t.applicantId || getUid() || "applicant";

    // メモリ上の currentTrade を即座に完了状態へ更新
    t.handoverCompleted = true;
    t.handoverMethod = "handover";
    t.status = "completed";
    t.shipped = Object.assign({}, t.shipped, { [ownerId]: true, [applicantId]: true });
    t.received = Object.assign({}, t.received, { [ownerId]: true, [applicantId]: true });

    // Firestoreへ保存（Modular SDK / Compat SDK 両対応）
    try {
      if (window.db && rid) {
        const payload = {
          handoverCompleted: true,
          handoverMethod: "handover",
          status: "completed",
          shipped: t.shipped,
          received: t.received,
          completedAt: new Date().toISOString()
        };
        if (typeof window.updateDoc === "function" && typeof window.doc === "function") {
          await window.updateDoc(window.doc(window.db, "trades", rid), payload);
        } else if (typeof window.db.collection === "function") {
          await window.db.collection("trades").doc(rid).set(payload, { merge: true });
        }
      }
    } catch (e) {
      console.warn("Handover Firestore sync:", e);
    }

    // 取引ルーム全体のUI（上部ステータス・アクションボタン・評価欄）を正式な完了状態へ再描画
    if (typeof window.renderRoom === "function") window.renderRoom(t);
    else if (typeof window.updateRoomUI === "function") window.updateRoomUI(t);
    else if (typeof window.openTradeRoom === "function" && rid) window.openTradeRoom(rid);

    // 上部ステータス表示と赤い「発送した」ボタンを即座に完了表示へ切り替え
    const steps = document.getElementById("room-steps");
    if (steps) {
      steps.innerHTML = `
        <div class="px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-extrabold inline-block">
          ✅ 手渡し交換完了（取引成立・評価待ち）
        </div>
      `;
    }
    const actions = document.getElementById("room-actions");
    if (actions) actions.classList.add("hidden");

    const reviewSlot = document.getElementById("room-review-slot");
    if (reviewSlot) {
      reviewSlot.classList.remove("hidden");
      reviewSlot.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    // チャットへ自動完了通知を送信
    const inp = document.getElementById("room-input");
    const snd = document.getElementById("room-send");
    if (inp && snd) {
      inp.value = "🤝【手渡しQR確認完了】対面での受け渡しが成立しました！評価をお願いします。";
      snd.click();
    }

    if (typeof window.showToast === "function") {
      window.showToast("手渡し交換が完了しました！相手の評価を入力してください");
    }
  }

  document.addEventListener("click", async (e) => {
    const t = e.target;

    if (t.closest("#hq-toggle")) {
      const b = document.getElementById("hq-body");
      const btn = document.getElementById("hq-toggle");
      if (!b || !btn) return;
      const open = b.classList.contains("hidden");
      b.classList.toggle("hidden");
      btn.textContent = open ? "閉じる" : "開く";
      if (open) syncRoleView();
      else stopCam();
      return;
    }

    if (t.closest("#hq-stop")) {
      stopCam();
      return;
    }

    if (t.closest("#hq-ok")) {
      const rid = roomIdOf();
      const val = (document.getElementById("hq-in")?.value || "").trim();
      if (val === pinOf(rid)) {
        await finishHandover(rid);
      } else {
        alert("確認コードが一致しません。出品側の画面に表示されている6桁を確認してください。");
      }
      return;
    }

    if (t.closest("#hq-scan")) {
      try {
        await load("https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js");
        const v = document.getElementById("hq-vid");
        if (!v) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        v.srcObject = stream;
        await v.play();
        document.getElementById("hq-cam-box")?.classList.remove("hidden");
        const c = document.createElement("canvas");
        const x = c.getContext("2d");
        timer = setInterval(() => {
          if (v.readyState !== v.HAVE_ENOUGH_DATA || !x) return;
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          x.drawImage(v, 0, 0, c.width, c.height);
          const q = window.jsQR?.(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
          if (q?.data) {
            try {
              const d = JSON.parse(q.data);
              const rid = roomIdOf();
              if (d.app === "kpop-trade" && d.pin === pinOf(rid)) {
                void finishHandover(rid);
              }
            } catch {}
          }
        }, 280);
      } catch {
        alert("カメラを起動できませんでした。下の6桁確認コードを入力してください。");
      }
    }
  });
})();
