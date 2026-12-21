/**
 * proxyDeals CRUD + location share + meetingPin
 * paymentLink is masked client-side until unlocked.
 */
(function () {
  "use strict";

  const COLLECTION = "proxyDeals";
  const LOCATIONS = "proxyLocations";

  function dbApi() {
    return {
      db: window.db,
      collection: window.collection,
      doc: window.doc,
      getDoc: window.getDoc,
      setDoc: window.setDoc,
      updateDoc: window.updateDoc,
      addDoc: window.addDoc,
      deleteDoc: window.deleteDoc,
      deleteField: window.deleteField,
      serverTimestamp: window.serverTimestamp,
      onSnapshot: window.onSnapshot
    };
  }

  function currentUid() {
    return (
      window.currentUser?.uid ||
      window.firebase?.auth?.()?.currentUser?.uid ||
      ""
    );
  }

  function isPaymentUnlocked(deal) {
    if (!deal) return false;
    if (deal.paymentUnlocked === true) return true;
    if (deal.paymentTiming === "prepay" && deal.status === "arrived_venue") return true;
    if (
      deal.paymentTiming === "after_handover" &&
      (deal.status === "handed_over" || deal.status === "completed")
    ) {
      return true;
    }
    return false;
  }

  function sanitizeDealForClient(deal) {
    if (!deal) return null;
    const copy = { ...deal };
    if (!isPaymentUnlocked(deal)) {
      copy.paymentLink = null;
      copy._paymentLinkLocked = true;
    }
    return copy;
  }

  async function createOpenDeal(payload) {
    const api = dbApi();
    const uid = currentUid();
    if (!uid) throw new Error("ログインが必要です");
    const cfg = await window.ProxyServiceConfig.fetchConfig();
    const data = {
      eventName: String(payload.eventName || "").slice(0, 120),
      venueName: String(payload.venueName || cfg.defaultVenueName || "").slice(0, 120),
      venueLat: typeof payload.venueLat === "number" ? payload.venueLat : cfg.venueLat,
      venueLng: typeof payload.venueLng === "number" ? payload.venueLng : cfg.venueLng,
      radiusMeters:
        typeof payload.radiusMeters === "number"
          ? payload.radiusMeters
          : cfg.radiusMeters || 2000,
      paymentTiming:
        payload.paymentTiming === "after_handover" ? "after_handover" : "prepay",
      paymentLink: String(payload.paymentLink || "").slice(0, 2048),
      paymentUnlocked: false,
      status: "open",
      proxyUid: payload.role === "proxy" ? uid : null,
      buyerUid: payload.role === "buyer" ? uid : null,
      itemSummary: String(payload.itemSummary || "").slice(0, 500),
      price: Number(payload.price) || 0,
      fee: Number(payload.fee) || 0,
      expiresAt: payload.expiresAt || null,
      locationConsent: { proxy: false, buyer: false },
      createdAt: api.serverTimestamp(),
      updatedAt: api.serverTimestamp(),
      createdBy: uid
    };
    if (data.venueLat == null || data.venueLng == null) {
      throw new Error("会場の座標を設定してください");
    }
    const ref = await api.addDoc(api.collection(api.db, COLLECTION), data);
    return ref.id;
  }

  async function getDeal(dealId) {
    const api = dbApi();
    const snap = await api.getDoc(api.doc(api.db, COLLECTION, dealId));
    if (!snap.exists()) return null;
    return sanitizeDealForClient({ id: snap.id, ...snap.data() });
  }

  async function updateDeal(dealId, patch) {
    const api = dbApi();
    await api.updateDoc(api.doc(api.db, COLLECTION, dealId), {
      ...patch,
      updatedAt: api.serverTimestamp()
    });
  }

  async function markArrivedVenue(dealId) {
    const api = dbApi();
    const snap = await api.getDoc(api.doc(api.db, COLLECTION, dealId));
    if (!snap.exists()) throw new Error("取引が見つかりません");
    const deal = { id: snap.id, ...snap.data() };
    const uid = currentUid();
    if (deal.proxyUid !== uid) throw new Error("代行者のみ実行できます");
    if (deal.status !== "matched" && deal.status !== "open") {
      throw new Error("このステータスでは到着チェックできません");
    }
    if (deal.venueLat == null || deal.venueLng == null) {
      throw new Error("会場座標が未設定です");
    }
    const result = await window.ProxyGeo.checkArrivedAtVenue(
      deal.venueLat,
      deal.venueLng,
      deal.radiusMeters || 2000
    );
    if (!result.ok) {
      const err = new Error(
        `会場から約${result.distanceM}m離れています（許容 ${(deal.radiusMeters || 2000)}m）`
      );
      err.distanceM = result.distanceM;
      throw err;
    }
    const patch = {
      status: "arrived_venue",
      arrivedAt: api.serverTimestamp(),
      arrivedDistanceM: result.distanceM
    };
    if (deal.paymentTiming === "prepay") {
      patch.paymentUnlocked = true;
      patch.paymentUnlockedAt = api.serverTimestamp();
      patch.paymentUnlockedBy = "arrived_venue";
    }
    await updateDeal(dealId, patch);
    return { distanceM: result.distanceM };
  }

  async function markHandedOver(dealId) {
    const api = dbApi();
    const snap = await api.getDoc(api.doc(api.db, COLLECTION, dealId));
    if (!snap.exists()) throw new Error("取引が見つかりません");
    const deal = { id: snap.id, ...snap.data() };
    const uid = currentUid();
    if (uid !== deal.proxyUid && uid !== deal.buyerUid) {
      throw new Error("当事者のみ実行できます");
    }
    const patch = {
      status: "handed_over",
      handedOverAt: api.serverTimestamp(),
      handedOverBy: uid
    };
    if (deal.paymentTiming === "after_handover") {
      patch.paymentUnlocked = true;
      patch.paymentUnlockedAt = api.serverTimestamp();
      patch.paymentUnlockedBy = "handed_over";
    }
    await updateDeal(dealId, patch);
    await clearSharedLocation(dealId);
  }

  async function markCompleted(dealId) {
    await updateDeal(dealId, {
      status: "completed",
      completedAt: window.serverTimestamp?.() || new Date()
    });
    await clearSharedLocation(dealId);
  }

  async function setLocationConsent(dealId, role, value) {
    const field = role === "proxy" ? "locationConsent.proxy" : "locationConsent.buyer";
    await updateDeal(dealId, { [field]: !!value });
    if (!value) await clearSharedLocation(dealId);
  }

  async function writeSharedLocation(dealId, lat, lng) {
    const api = dbApi();
    const uid = currentUid();
    if (!uid) return;
    await api.setDoc(
      api.doc(api.db, LOCATIONS, dealId),
      {
        [uid]: { lat, lng, updatedAt: api.serverTimestamp() },
        dealId,
        updatedAt: api.serverTimestamp()
      },
      { merge: true }
    );
  }

  async function setMeetingPin(dealId, lat, lng, memo) {
    const api = dbApi();
    const uid = currentUid();
    if (!uid) throw new Error("ログインが必要です");
    const dealSnap = await api.getDoc(api.doc(api.db, COLLECTION, dealId));
    if (!dealSnap.exists()) throw new Error("取引が見つかりません");
    const deal = dealSnap.data();
    const consent = deal.locationConsent || {};
    if (!(consent.proxy && consent.buyer)) {
      throw new Error("位置情報の共有に双方が同意しているときのみピンを置けます");
    }
    if (["handed_over", "completed", "cancelled"].includes(deal.status)) {
      throw new Error("取引終了後はピンを設定できません");
    }
    await api.setDoc(
      api.doc(api.db, LOCATIONS, dealId),
      {
        dealId,
        meetingPin: {
          lat,
          lng,
          memo: String(memo || "").slice(0, 40),
          setBy: uid,
          updatedAt: api.serverTimestamp()
        },
        updatedAt: api.serverTimestamp()
      },
      { merge: true }
    );
  }

  async function clearMeetingPin(dealId) {
    const api = dbApi();
    if (api.deleteField) {
      await api.setDoc(
        api.doc(api.db, LOCATIONS, dealId),
        { meetingPin: api.deleteField(), updatedAt: api.serverTimestamp() },
        { merge: true }
      );
      return;
    }
    const snap = await api.getDoc(api.doc(api.db, LOCATIONS, dealId));
    if (!snap.exists()) return;
    const data = { ...snap.data() };
    delete data.meetingPin;
    data.updatedAt = api.serverTimestamp();
    await api.setDoc(api.doc(api.db, LOCATIONS, dealId), data);
  }

  async function clearSharedLocation(dealId) {
    const api = dbApi();
    try {
      await api.deleteDoc(api.doc(api.db, LOCATIONS, dealId));
    } catch (_) {}
  }

  function subscribeDeal(dealId, callback) {
    const api = dbApi();
    return api.onSnapshot(api.doc(api.db, COLLECTION, dealId), (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      callback(sanitizeDealForClient({ id: snap.id, ...snap.data() }));
    });
  }

  function subscribeSharedLocation(dealId, callback) {
    const api = dbApi();
    return api.onSnapshot(api.doc(api.db, LOCATIONS, dealId), (snap) => {
      callback(snap.exists() ? snap.data() : null);
    });
  }

  window.ProxyDeals = {
    COLLECTION,
    LOCATIONS,
    createOpenDeal,
    getDeal,
    updateDeal,
    markArrivedVenue,
    markHandedOver,
    markCompleted,
    setLocationConsent,
    writeSharedLocation,
    setMeetingPin,
    clearMeetingPin,
    clearSharedLocation,
    subscribeDeal,
    subscribeSharedLocation,
    isPaymentUnlocked,
    sanitizeDealForClient,
    currentUid
  };
})();
