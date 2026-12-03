(function () {
  if (window.__handoverQrLoaded) return;
  window.__handoverQrLoaded = true;

  // QR生成＆スキャナライブラリを必要な時だけ軽量ロード
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function makePinCode(roomId) {
    let hash = 0;
    const str = String(roomId || "KPOP");
    for (let i = 0; i < str.length; i++) {
      hash = (hash * 31 + str.charCodeAt(i)) % 900000;
    }
    return String(100000 + Math.abs(hash));
  }

  function getActiveRoomId() {
    const modal = document.getElementById("room-modal");
    if (!modal) return "";
    return (
      modal.dataset.roomId ||
      modal.dataset.tradeId ||
      window.currentRoomId ||
      window.activeTradeId ||
      (document.getElementById("room-title")?.textContent || "").trim()
    );
  }

  function injectHandoverUI() {
    // 1. 出品・申し込みフォームに「🤝 手渡し可能」オプションを自然に追加
    const submitBtn = document.querySelector("#post-submit, #create-post-btn, button[onclick*='submitPost']");
    if (submitBtn && !document.getElementById("handover-option-box")) {
      const box = document.createElement("label");
      box.id = "handover-option-box";
      box.className = "flex items-center gap-2.5 px-3.5 py-2.5 my-2 rounded-2xl bg-slate-50 border border-slate-200/80 cursor-pointer text-xs font-bold text-slate-800";
      box.innerHTML = `
        <input type="checkbox" id="post-handover-ok" class="w-4 h-4 accent-black rounded" />
        <span>🤝 手渡し交換も対応可能（会場・対面QR成立）</span>
      `;
      submitBtn.parentElement?.insertBefore(box, submitBtn);
    }

    // 2. 取引ルーム（room-modal）内に手渡しQRパネルを注入
    const roomContent = document.getElementById("room-content") || document.getElementById("room-modal");
    const targetAnchor =
      document.getElementById("room-actions") ||
      document.getElementById("room-address-box") ||
      document.getElementById("room-task-banner");

    if (!roomContent || !targetAnchor || document.getElementById("handover-qr-panel")) return;

    const panel = document.createElement("div");
    panel.id = "handover-qr-panel";
    panel.className = "my-2.5 p-3.5 rounded-2xl bg-white/95 border border-black/10 shadow-sm";
    panel.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-base">🤝</span>
          <div>
            <div class="text-xs font-extrabold text-slate-900">手渡し交換（QRコード成立）</div>
            <div class="text-[11px] text-slate-500">対面時に出品側のQRを読み取って完了</div>
          </div>
        </div>
        <button type="button" id="toggle-handover-btn" class="px-3 py-1.5 rounded-full bg-[#111111] text-white text-[11px] font-bold active:scale-95 transition">
          開く
        </button>
      </div>

      <div id="handover-qr-body" class="hidden mt-3 pt-3 border-t border-slate-100">
        <div class="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-slate-100 mb-3">
          <button type="button" id="hq-role-seller" class="py-1.5 rounded-full text-xs font-extrabold bg-white text-slate-900 shadow-sm">
            出品側（QR発行）
          </button>
          <button type="button" id="hq-role-buyer" class="py-1.5 rounded-full text-xs font-bold text-slate-500">
            受取側（QR読取）
          </button>
        </div>

        <!-- 出品側ビュー：QRコード生成 -->
        <div id="hq-seller-view" class="text-center">
          <div id="hq-qr-canvas-wrap" class="mx-auto w-[184px] h-[184px] rounded-2xl bg-white border border-slate-200 flex items-center justify-center p-2 shadow-inner">
            <span class="text-xs text-slate-400">QR生成中...</span>
          </div>
          <div class="mt-2 text-[11px] text-slate-500">読み取れない場合の確認コード</div>
          <div id="hq-pin-display" class="text-lg font-black tracking-[0.2em] text-slate-900">------</div>
        </div>

        <!-- 購入（受取）側ビュー：カメラスキャン＆6桁コード -->
        <div id="hq-buyer-view" class="hidden">
          <button type="button" id="hq-start-scan-btn" class="w-full py-2.5 rounded-xl bg-[#111111] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-95 transition">
            <span>📷 カメラでQRコードを読み取る</span>
          </button>
          <div id="hq-scanner-wrap" class="hidden mt-2.5 relative rounded-2xl overflow-hidden bg-black aspect-square max-h-[240px] mx-auto">
            <video id="hq-video" playsinline muted class="w-full h-full object-cover"></video>
            <div class="absolute inset-6 border-2 border-white/80 rounded-2xl pointer-events-none"></div>
            <button type="button" id="hq-stop-scan-btn" class="absolute bottom-2 right-2 px-3 py-1 rounded-full bg-black/70 text-white text-[11px] font-bold">
              閉じる
            </button>
          </div>
          <div class="mt-3 flex gap-1.5">
            <input type="text" id="hq-pin-input" inputmode="numeric" maxlength="6" placeholder="6桁コード入力でも成立" class="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
            <button type="button" id="hq-pin-verify-btn" class="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">
              成立
            </button>
          </div>
        </div>

        <div id="hq-status-msg" class="hidden mt-2.5 p-2.5 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-extrabold text-center"></div>
      </div>
    `;

    targetAnchor.parentElement?.insertBefore(panel, targetAnchor);

    const body = document.getElementById("handover-qr-body");
    const toggleBtn = document.getElementById("toggle-handover-btn");
    const sellerTab = document.getElementById("hq-role-seller");
    const buyerTab = document.getElementById("hq-role-buyer");
    const sellerView = document.getElementById("hq-seller-view");
    const buyerView = document.getElementById("hq-buyer-view");
    let scanStream = null;
    let scanTimer = null;

    function stopCamera() {
      if (scanTimer) clearInterval(scanTimer);
      scanTimer = null;
      if (scanStream) {
        scanStream.getTracks().forEach((t) => t.stop());
        scanStream = null;
      }
      document.getElementById("hq-scanner-wrap")?.classList.add("hidden");
    }

    async function renderSellerQR() {
      const roomId = getActiveRoomId();
      const pin = makePinCode(roomId);
      const pinEl = document.getElementById("hq-pin-display");
      if (pinEl) pinEl.textContent = pin;

      const payload = JSON.stringify({ app: "kpop-trade", type: "handover", roomId, pin });
      const wrap = document.getElementById("hq-qr-canvas-wrap");
      if (!wrap) return;

      try {
        await loadScript("https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js");
        wrap.innerHTML = "";
        const canvas = document.createElement("canvas");
        await window.QRCode.toCanvas(canvas, payload, { width: 168, margin: 1 });
        wrap.appendChild(canvas);
      } catch {
        wrap.innerHTML = `<img alt="QR" class="w-40 h-40" src="https://api.qrserver.com/v1/create-qr-code/?size=168x168&data=${encodeURIComponent(payload)}" />`;
      }
    }

    async function completeHandoverTrade(verifiedRoomId) {
      stopCamera();
      const statusEl = document.getElementById("hq-status-msg");
      if (statusEl) {
        statusEl.textContent = "✅ 手渡し確認が完了しました！取引成立です";
        statusEl.classList.remove("hidden");
      }

      // Firestoreの取引ドキュメントがあれば完了ステータスへ更新
      try {
        const db = window.db || (window.firebase && window.firebase.firestore && window.firebase.firestore());
        if (db && verifiedRoomId) {
          if (typeof db.collection === "function") {
            await db.collection("trades").doc(verifiedRoomId).set(
              { handoverCompleted: true, handoverMethod: "handover", status: "completed", completedAt: new Date() },
              { merge: true }
            );
          }
        }
      } catch (e) {
        console.warn("Firestore handover sync skipped:", e);
      }

      // チャット入力欄があれば自動完了メッセージを送信
      const chatInput = document.getElementById("room-input");
      const sendBtn = document.getElementById("room-send");
      if (chatInput && sendBtn) {
        chatInput.value = "🤝【手渡しQR確認完了】対面での受け渡しが成立しました！";
        sendBtn.click();
      }
    }

    toggleBtn?.addEventListener("click", () => {
      const opening = body?.classList.contains("hidden");
      body?.classList.toggle("hidden");
      if (toggleBtn) toggleBtn.textContent = opening ? "閉じる" : "開く";
      if (opening) void renderSellerQR();
      else stopCamera();
    });

    sellerTab?.addEventListener("click", () => {
      stopCamera();
      sellerTab.className = "py-1.5 rounded-full text-xs font-extrabold bg-white text-slate-900 shadow-sm";
      buyerTab.className = "py-1.5 rounded-full text-xs font-bold text-slate-500";
      sellerView?.classList.remove("hidden");
      buyerView?.classList.add("hidden");
      void renderSellerQR();
    });

    buyerTab

cat << 'EOF' > js/handover-qr.js
(function(){
  if(window.__hqLoaded)return; window.__hqLoaded=true;
  const load=s=>new Promise((r,j)=>{if(document.querySelector(`script[src="${s}"]`))return r();const e=document.createElement("script");e.src=s;e.onload=r;e.onerror=j;document.head.appendChild(e);});
  const pinOf=id=>{let h=0,s=String(id||"KPOP");for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))%900000;return String(100000+Math.abs(h));};
  const roomIdOf=()=>{const m=document.getElementById("room-modal");return m?(m.dataset.roomId||m.dataset.tradeId||window.currentRoomId||window.activeTradeId||(document.getElementById("room-title")?.textContent||"").trim()):"";};

  function inject(){
    const sub=document.querySelector("#post-submit,#create-post-btn,button[onclick*='submitPost']");
    if(sub&&!document.getElementById("handover-opt")){
      const l=document.createElement("label");l.id="handover-opt";
      l.className="flex items-center gap-2 px-3 py-2 my-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold cursor-pointer";
      l.innerHTML=`<input type="checkbox" id="post-handover-ok" class="w-4 h-4 accent-black"/><span>🤝 手渡し交換も対応可（QRコード成立）</span>`;
      sub.parentElement?.insertBefore(l,sub);
    }
    const anchor=document.getElementById("room-actions")||document.getElementById("room-address-box")||document.getElementById("room-task-banner");
    if(!anchor||document.getElementById("hq-panel"))return;

    const p=document.createElement("div");p.id="hq-panel";
    p.className="my-2.5 p-3.5 rounded-2xl bg-white border border-black/10 shadow-sm";
    p.innerHTML=`
      <div class="flex items-center justify-between gap-2">
        <div class="text-xs font-extrabold text-slate-900">🤝 手渡し交換（QRコード成立）</div>
        <button type="button" id="hq-toggle" class="px-3 py-1 rounded-full bg-black text-white text-[11px] font-bold">開く</button>
      </div>
      <div id="hq-body" class="hidden mt-3 pt-3 border-t border-slate-100">
        <div class="grid grid-cols-2 gap-1 p-1 rounded-full bg-slate-100 mb-3">
          <button type="button" id="hq-tab-s" class="py-1.5 rounded-full text-xs font-extrabold bg-white shadow-sm">出品側（QR発行）</button>
          <button type="button" id="hq-tab-b" class="py-1.5 rounded-full text-xs font-bold text-slate-500">受取側（QR読取）</button>
        </div>
        <div id="hq-view-s" class="text-center">
          <div id="hq-qr" class="mx-auto w-[176px] h-[176px] rounded-2xl bg-white border border-slate-200 flex items-center justify-center p-2"></div>
          <div class="mt-2 text-[11px] text-slate-500">6桁確認コード</div>
          <div id="hq-pin" class="text-lg font-black tracking-[0.2em]">------</div>
        </div>
        <div id="hq-view-b" class="hidden">
          <button type="button" id="hq-scan" class="w-full py-2.5 rounded-xl bg-black text-white text-xs font-extrabold">📷 カメラでQR読み取り</button>
          <div id="hq-cam-box" class="hidden mt-2 relative rounded-2xl overflow-hidden bg-black aspect-square max-h-[220px] mx-auto">
            <video id="hq-vid" playsinline muted class="w-full h-full object-cover"></video>
            <button type="button" id="hq-stop" class="absolute bottom-2 right-2 px-3 py-1 rounded-full bg-black/70 text-white text-[11px]">閉じる</button>
          </div>
          <div class="mt-2.5 flex gap-1.5">
            <input id="hq-in" inputmode="numeric" maxlength="6" placeholder="6桁コード入力" class="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold"/>
            <button type="button" id="hq-ok" class="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">成立</button>
          </div>
        </div>
        <div id="hq-msg" class="hidden mt-2 p-2 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-extrabold text-center"></div>
      </div>`;
    anchor.parentElement?.insertBefore(p,anchor);

    let stream=null,timer=null;
    const stop=()=>{if(timer)clearInterval(timer);timer=null;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;document.getElementById("hq-cam-box")?.classList.add("hidden");};
    const drawQR=async()=>{
      const rid=roomIdOf(),pin=pinOf(rid);
      document.getElementById("hq-pin").textContent=pin;
      const data=JSON.stringify({app:"kpop-trade",type:"handover",roomId:rid,pin});
      const w=document.getElementById("hq-qr");
      try{await load("https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js");w.innerHTML="";const c=document.createElement("canvas");await window.QRCode.toCanvas(c,data,{width:160,margin:1});w.appendChild(c);}
      catch{w.innerHTML=`<img class="w-40 h-40" src="https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(data)}"/>`;}
    };
    const finish=async(rid)=>{
      stop();
      const m=document.getElementById("hq-msg");if(m){m.textContent="✅ 手渡し確認完了！取引成立です";m.classList.remove("hidden");}
      try{const db=window.db||(window.firebase&&window.firebase.firestore());if(db&&rid&&db.collection)await db.collection("trades").doc(rid).set({handoverCompleted:true,handoverMethod:"handover",status:"completed",completedAt:new Date()},{merge:true});}catch{}
      const inp=document.getElementById("room-input"),snd=document.getElementById("room-send");
      if(inp&&snd){inp.value="🤝【手渡しQR確認完了】対面での受け渡しが成立しました！";snd.click();}
    };

    document.getElementById("hq-toggle")?.addEventListener("click",()=>{const b=document.getElementById("hq-body"),open=b.classList.contains("hidden");b.classList.toggle("hidden");document.getElementById("hq-toggle").textContent=open?"閉じる":"開く";if(open)drawQR();else stop();});
    document.getElementById("hq-tab-s")?.addEventListener("click",()=>{stop();document.getElementById("hq-view-s").classList.remove("hidden");document.getElementById("hq-view-b").classList.add("hidden");drawQR();});
    document.getElementById("hq-tab-b")?.addEventListener("click",()=>{document.getElementById("hq-view-b").classList.remove("hidden");document.getElementById("hq-view-s").classList.add("hidden");});
    document.getElementById("hq-stop")?.addEventListener("click",stop);
    document.getElementById("hq-ok")?.addEventListener("click",()=>{const rid=roomIdOf();if((document.getElementById("hq-in").value||"").trim()===pinOf(rid))finish(rid);else alert("確認コードが一致しません");});
    document.getElementById("hq-scan")?.addEventListener("click",async()=>{
      try{
        await load("https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js");
        const v=document.getElementById("hq-vid");
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}});
        v.srcObject=stream;await v.play();document.getElementById("hq-cam-box").classList.remove("hidden");
        const c=document.createElement("canvas"),x=c.getContext("2d");
        timer=setInterval(()=>{if(v.readyState!==v.HAVE_ENOUGH_DATA)return;c.width=v.videoWidth;c.height=v.videoHeight;x.drawImage(v,0,0,c.width,c.height);const q=window.jsQR?.(x.getImageData(0,0,c.width,c.height).data,c.width,c.height);if(q?.data){try{const d=JSON.parse(q.data),rid=roomIdOf();if(d.app==="kpop-trade"&&d.pin===pinOf(rid))finish(rid);}catch{}}},280);
      }catch{alert("カメラ起動不可。6桁コードを入力してください");}
    });
  }
  window.addEventListener("DOMContentLoaded",()=>{inject();new MutationObserver(inject).observe(document.body,{childList:true,subtree:true});});
})();
