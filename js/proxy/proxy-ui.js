/**
 * Proxy service UI: visibility, list/create form, deal detail,
 * arrival check, QR handover bridge, payment lock, location share, meetingPin.
 */
(function () {
  "use strict";

  let locationStop = null;
  let dealUnsub = null;
  let locUnsub = null;
  let leafletMap = null;
  let leafletMarkers = {};
  let meetingPinMarker = null;
  let pinMode = false;

  const STATUS_LABEL = {
    open: "募集中",
    matched: "マッチ済み",
    arrived_venue: "会場到着",
    handed_over: "受渡完了",
    completed: "完了",
    cancelled: "キャンセル"
  };

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }
  function escapeAttr(s) {
    return escapeHtml(s).replace(/`/g, "&#96;");
  }
  function googleMapsUrl(lat, lng) {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(lat + "," + lng);
  }

  async function applyVisibility() {
    const visible = await window.ProxyServiceConfig.isProxyServiceVisible();
    document
      .querySelectorAll("[data-proxy-service-entry], .proxy-service-entry, .proxy-service-tab")
      .forEach((node) => {
        if (visible) {
          node.removeAttribute("hidden");
          node.classList.add("is-visible");
        } else {
          node.setAttribute("hidden", "");
          node.classList.remove("is-visible");
        }
      });
    document.querySelectorAll(".proxy-service-banner").forEach((node) => {
      node.classList.toggle("is-visible", visible);
    });
    return visible;
  }

  function paymentBlockHtml(deal) {
    const unlocked = window.ProxyDeals.isPaymentUnlocked(deal);
    if (!unlocked) {
      const tip =
        deal.paymentTiming === "prepay"
          ? "代行者が会場に到着すると送金リンクが解除されます。"
          : "QRで受渡確認が完了すると送金リンクが解除されます。";
      return (
        '<div class="proxy-payment-lock">🔒 送金リンクは条件達成までロックされています<br><small>' +
        tip +
        "</small><br><small>プラットフォーム自体は現金を預かりません</small></div>"
      );
    }
    const link = deal.paymentLink
      ? '<a href="' +
        escapeAttr(deal.paymentLink) +
        '" target="_blank" rel="noopener">' +
        escapeHtml(deal.paymentLink) +
        "</a>"
      : "（リンク未設定）";
    return '<div class="proxy-payment-lock is-unlocked">🔓 送金リンクが利用可能です<br>' + link + "</div>";
  }

  function ensureLeaflet(cb) {
    if (window.L) {
      cb();
      return;
    }
    if (!document.getElementById("leaflet-css")) {
      const link = document.createElement("link");
      link.id = "leaflet-css";
      link.rel = "stylesheet";
      link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(link);
    }
    const script = document.createElement("script");
    script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    script.onload = function () {
      cb();
    };
    document.head.appendChild(script);
  }

  function renderMap(container, deal, shared) {
    if (!container || !window.L || deal.venueLat == null) return;
    if (!leafletMap) {
      leafletMap = window.L.map(container).setView([deal.venueLat, deal.venueLng], 14);
      window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap"
      }).addTo(leafletMap);
      window.L.circle([deal.venueLat, deal.venueLng], {
        radius: deal.radiusMeters || 2000,
        color: "#c93863",
        fillOpacity: 0.08
      }).addTo(leafletMap);
      window.L.marker([deal.venueLat, deal.venueLng]).addTo(leafletMap).bindPopup("会場");
      leafletMap.on("click", async function (e) {
        if (!pinMode) return;
        const memoInput = document.querySelector(".proxy-pin-memo");
        const memo = memoInput ? memoInput.value : "";
        try {
          await window.ProxyDeals.setMeetingPin(deal.id, e.latlng.lat, e.latlng.lng, memo);
          pinMode = false;
          const btn = document.querySelector(".proxy-btn-pin");
          if (btn) btn.textContent = "待ち合わせピンを置く";
        } catch (err) {
          alert(err.message || err);
        }
      });
    }

    Object.keys(leafletMarkers).forEach(function (uid) {
      if (!shared || !shared[uid] || typeof shared[uid] !== "object" || !("lat" in shared[uid])) {
        leafletMap.removeLayer(leafletMarkers[uid]);
        delete leafletMarkers[uid];
      }
    });
    if (shared) {
      Object.keys(shared).forEach(function (uid) {
        const pos = shared[uid];
        if (!pos || typeof pos.lat !== "number") return;
        if (leafletMarkers[uid]) {
          leafletMarkers[uid].setLatLng([pos.lat, pos.lng]);
        } else {
          leafletMarkers[uid] = window.L.marker([pos.lat, pos.lng])
            .addTo(leafletMap)
            .bindPopup(uid === window.ProxyDeals.currentUid() ? "自分" : "相手");
        }
      });
    }

    const pin = shared && shared.meetingPin;
    if (pin && typeof pin.lat === "number") {
      const popup =
        "待ち合わせ" +
        (pin.memo ? ": " + pin.memo : "") +
        '<br><a href="' +
        googleMapsUrl(pin.lat, pin.lng) +
        '" target="_blank" rel="noopener">Googleマップで開く</a>';
      if (meetingPinMarker) {
        meetingPinMarker.setLatLng([pin.lat, pin.lng]);
        meetingPinMarker.setPopupContent(popup);
      } else {
        meetingPinMarker = window.L.marker([pin.lat, pin.lng], { title: "待ち合わせ" })
          .addTo(leafletMap)
          .bindPopup(popup);
      }
    } else if (meetingPinMarker) {
      leafletMap.removeLayer(meetingPinMarker);
      meetingPinMarker = null;
    }
  }

  function stopLocationShare() {
    if (locationStop) {
      locationStop();
      locationStop = null;
    }
  }

  function startLocationShareIfBoth(deal) {
    stopLocationShare();
    const consent = deal.locationConsent || {};
    const terminal = ["handed_over", "completed", "cancelled"].indexOf(deal.status) >= 0;
    if (terminal || !(consent.proxy && consent.buyer)) {
      window.ProxyDeals.clearSharedLocation(deal.id).catch(function () {});
      return;
    }
    locationStop = window.ProxyGeo.watchPositionThrottled(
      function (pos) {
        window.ProxyDeals.writeSharedLocation(
          deal.id,
          pos.coords.latitude,
          pos.coords.longitude
        ).catch(function (e) {
          console.warn(e);
        });
      },
      {
        intervalMs: 12000,
        onError: function (e) {
          console.warn("[proxy] geolocation", e);
        }
      }
    );
  }

  function mountCreateForm(root) {
    if (!root) return;
    root.innerHTML =
      '<div class="proxy-deal-card">' +
      "<h3>代行の募集 / 依頼</h3>" +
      '<p class="proxy-notice">送金リンクは条件達成時に自動解除されます（プラットフォーム自体は現金を預かりません）</p>' +
      '<label>役割<br><select id="proxy-role"><option value="proxy">代行者として募集</option><option value="buyer">依頼者として依頼</option></select></label><br><br>' +
      '<label>イベント名<br><input id="proxy-event" type="text" maxlength="120" style="width:100%;padding:8px;border:1px solid #e4e4e7;border-radius:8px"></label><br><br>' +
      '<label>内容<br><textarea id="proxy-summary" maxlength="500" rows="3" style="width:100%;padding:8px;border:1px solid #e4e4e7;border-radius:8px"></textarea></label><br><br>' +
      '<label>決済タイミング<br><select id="proxy-timing"><option value="prepay">先払い（会場到着で送金解除）</option><option value="after_handover">受け取り後（QR確認で送金解除）</option></select></label><br><br>' +
      '<label>送金リンク（任意）<br><input id="proxy-paylink" type="url" maxlength="2048" style="width:100%;padding:8px;border:1px solid #e4e4e7;border-radius:8px"></label><br><br>' +
      '<label>価格<br><input id="proxy-price" type="number" min="0" style="width:100%;padding:8px;border:1px solid #e4e4e7;border-radius:8px"></label><br><br>' +
      '<button type="button" id="proxy-create-btn" style="padding:10px 14px;border:0;border-radius:10px;background:#c93863;color:#fff;font-weight:600">作成する</button>' +
      '<p id="proxy-create-msg" style="font-size:12px;color:#71717a;margin-top:8px"></p>' +
      "</div>";

    root.querySelector("#proxy-create-btn").addEventListener("click", async function () {
      const msg = root.querySelector("#proxy-create-msg");
      msg.textContent = "作成中…";
      try {
        const id = await window.ProxyDeals.createOpenDeal({
          role: root.querySelector("#proxy-role").value,
          eventName: root.querySelector("#proxy-event").value,
          itemSummary: root.querySelector("#proxy-summary").value,
          paymentTiming: root.querySelector("#proxy-timing").value,
          paymentLink: root.querySelector("#proxy-paylink").value,
          price: Number(root.querySelector("#proxy-price").value) || 0
        });
        msg.textContent = "作成しました: " + id;
        window.ProxyUI.mountDealDetail(root, id);
      } catch (err) {
        msg.textContent = err.message || String(err);
      }
    });
  }

  function mountDealDetail(root, dealId) {
    if (!root || !dealId) return;
    if (dealUnsub) dealUnsub();
    if (locUnsub) locUnsub();
    leafletMap = null;
    leafletMarkers = {};
    meetingPinMarker = null;
    pinMode = false;
    root.innerHTML = '<div class="proxy-deal-card"><p>読み込み中…</p></div>';

    dealUnsub = window.ProxyDeals.subscribeDeal(dealId, function (deal) {
      if (!deal) {
        root.innerHTML = '<div class="proxy-deal-card">取引が見つかりません</div>';
        return;
      }
      const uid = window.ProxyDeals.currentUid();
      const isProxy = uid === deal.proxyUid;
      const isBuyer = uid === deal.buyerUid;
      const canArrive = isProxy && (deal.status === "matched" || deal.status === "open");
      const canHandover =
        (isProxy || isBuyer) &&
        (deal.status === "matched" || deal.status === "arrived_venue");
      const bothConsent = deal.locationConsent && deal.locationConsent.proxy && deal.locationConsent.buyer;
      const terminal =
        deal.status === "handed_over" || deal.status === "completed" || deal.status === "cancelled";
      const consentChecked = isProxy
        ? deal.locationConsent && deal.locationConsent.proxy
        : deal.locationConsent && deal.locationConsent.buyer;

      let pinHtml = "";
      if (bothConsent && !terminal) {
        pinHtml =
          '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0">' +
          '<input type="text" class="proxy-pin-memo" maxlength="40" placeholder="ピンのメモ（最大40文字）" style="flex:1;min-width:140px;padding:8px;border:1px solid #e4e4e7;border-radius:8px;font-size:13px">' +
          '<button type="button" class="proxy-btn-pin" style="padding:8px 12px;border-radius:8px;border:1px solid #ececf1;background:#fff;color:#c93863;font-weight:600">待ち合わせピンを置く</button>' +
          '<button type="button" class="proxy-btn-clear-pin" style="padding:8px 12px;border-radius:8px;border:1px solid #ececf1;background:#fff;color:#71717a">ピン削除</button>' +
          "</div>" +
          '<p class="proxy-pin-link" style="font-size:12px;margin:4px 0"></p>';
      }

      root.innerHTML =
        '<div class="proxy-deal-card" data-deal-id="' +
        escapeAttr(deal.id) +
        '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
        "<strong>" +
        escapeHtml(deal.eventName || "代行取引") +
        "</strong>" +
        '<span class="proxy-deal-status" data-status="' +
        escapeAttr(deal.status) +
        '">' +
        (STATUS_LABEL[deal.status] || deal.status) +
        "</span></div>" +
        '<p style="margin:8px 0;font-size:13px;color:#52525b">' +
        escapeHtml(deal.itemSummary || "") +
        "</p>" +
        '<p style="font-size:13px">会場: ' +
        escapeHtml(deal.venueName || "") +
        "（半径 " +
        (deal.radiusMeters || 2000) +
        "m）</p>" +
        '<p style="font-size:13px">決済: ' +
        (deal.paymentTiming === "after_handover" ? "受け取り後" : "先払い（会場到着で解除）") +
        "</p>" +
        '<div class="proxy-notice">送金リンクは条件達成時に自動解除されます（プラットフォーム自体は現金を預かりません）</div>' +
        paymentBlockHtml(deal) +
        '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">' +
        (canArrive
          ? '<button type="button" class="proxy-btn-arrive" style="padding:10px 14px;border-radius:10px;border:0;background:#c93863;color:#fff;font-weight:600">会場到着をチェック</button>'
          : "") +
        (canHandover
          ? '<button type="button" class="proxy-btn-handover" style="padding:10px 14px;border-radius:10px;border:1px solid #ececf1;background:#fff;color:#c93863;font-weight:600">QRで受渡確認</button>'
          : "") +
        "</div>" +
        '<p class="proxy-arrive-msg" style="font-size:12px;margin-top:8px;color:#71717a"></p>' +
        '<div class="proxy-loc-toggle"><span>位置情報を共有する</span>' +
        '<input type="checkbox" class="proxy-loc-consent"' +
        (consentChecked ? " checked" : "") +
        "></div>" +
        pinHtml +
        '<div class="proxy-loc-map" id="proxy-loc-map-' +
        escapeAttr(deal.id) +
        '"></div>' +
        '<p class="proxy-loc-meta"></p>' +
        '<p class="proxy-ios-hint">iOS Safari ではこの画面を開いている間のみ位置が更新されます。</p>' +
        "</div>";

      const msg = root.querySelector(".proxy-arrive-msg");
      const arriveBtn = root.querySelector(".proxy-btn-arrive");
      if (arriveBtn) {
        arriveBtn.addEventListener("click", async function () {
          if (msg) msg.textContent = "位置情報を取得中…";
          try {
            const r = await window.ProxyDeals.markArrivedVenue(deal.id);
            if (msg) msg.textContent = "到着を確認しました（距離 約" + r.distanceM + "m）";
          } catch (err) {
            if (msg) msg.textContent = err.message || String(err);
          }
        });
      }

      const handoverBtn = root.querySelector(".proxy-btn-handover");
      if (handoverBtn) {
        handoverBtn.addEventListener("click", function () {
          if (typeof window.openHandoverQr === "function") {
            window.openHandoverQr({ tradeId: deal.id, type: "proxyDeal" });
          } else if (window.__hqContext !== undefined) {
            window.__hqContext = { tradeId: deal.id, trade: deal, type: "proxyDeal" };
            const panel = document.getElementById("hq-panel");
            if (panel) panel.classList.remove("hidden");
          } else if (confirm("相手のQR確認が完了したとして受渡完了にしますか？")) {
            window.ProxyDeals.markHandedOver(deal.id).catch(function (e) {
              alert(e.message);
            });
          }
        });
      }

      const consentEl = root.querySelector(".proxy-loc-consent");
      if (consentEl) {
        consentEl.addEventListener("change", async function (e) {
          const role = isProxy ? "proxy" : "buyer";
          try {
            await window.ProxyDeals.setLocationConsent(deal.id, role, e.target.checked);
          } catch (err) {
            alert(err.message || err);
            e.target.checked = !e.target.checked;
          }
        });
      }

      const pinBtn = root.querySelector(".proxy-btn-pin");
      if (pinBtn) {
        pinBtn.addEventListener("click", function () {
          pinMode = !pinMode;
          pinBtn.textContent = pinMode ? "マップをタップして配置…" : "待ち合わせピンを置く";
        });
      }

      const clearPinBtn = root.querySelector(".proxy-btn-clear-pin");
      if (clearPinBtn) {
        clearPinBtn.addEventListener("click", async function () {
          try {
            await window.ProxyDeals.clearMeetingPin(deal.id);
          } catch (err) {
            alert(err.message || err);
          }
        });
      }

      startLocationShareIfBoth(deal);
      const mapEl = root.querySelector(".proxy-loc-map");
      ensureLeaflet(function () {
        if (mapEl && deal.venueLat != null) renderMap(mapEl, deal, null);
      });
    });

    locUnsub = window.ProxyDeals.subscribeSharedLocation(dealId, function (shared) {
      const mapEl = root.querySelector(".proxy-loc-map");
      const meta = root.querySelector(".proxy-loc-meta");
      const pinLink = root.querySelector(".proxy-pin-link");
      if (!mapEl) return;
      ensureLeaflet(function () {
        window.ProxyDeals.getDeal(dealId).then(function (deal) {
          if (deal) renderMap(mapEl, deal, shared);
        });
      });
      if (meta) {
        if (!shared) {
          meta.textContent = "位置共有データなし（双方の同意が必要）";
        } else {
          let count = 0;
          Object.keys(shared).forEach(function (k) {
            const v = shared[k];
            if (
              k !== "dealId" &&
              k !== "updatedAt" &&
              k !== "meetingPin" &&
              v &&
              typeof v === "object" &&
              "lat" in v
            ) {
              count += 1;
            }
          });
          meta.textContent = count
            ? "共有中: " + count + " 人"
            : "位置共有データなし（双方の同意が必要）";
        }
      }
      if (pinLink) {
        if (shared && shared.meetingPin && typeof shared.meetingPin.lat === "number") {
          const p = shared.meetingPin;
          pinLink.innerHTML =
            "ピン: " +
            escapeHtml(p.memo || "（メモなし）") +
            ' — <a href="' +
            escapeAttr(googleMapsUrl(p.lat, p.lng)) +
            '" target="_blank" rel="noopener">Googleマップで開く</a>';
        } else {
          pinLink.textContent = "";
        }
      }
    });
  }

  function injectStylesheetOnce() {
    if (document.getElementById("proxy-service-css")) return;
    const link = document.createElement("link");
    link.id = "proxy-service-css";
    link.rel = "stylesheet";
    link.href = "./css/proxy-service.css?v=20261221-proxy1";
    document.head.appendChild(link);
  }

  async function init() {
    injectStylesheetOnce();
    await applyVisibility();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.ProxyUI = {
    applyVisibility: applyVisibility,
    mountDealDetail: mountDealDetail,
    mountCreateForm: mountCreateForm,
    init: init,
    STATUS_LABEL: STATUS_LABEL
  };
})();
