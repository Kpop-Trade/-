/**
 * Haversine 距離計算 & Geolocation 到着判定
 */
(function () {
  "use strict";

  const EARTH_RADIUS_M = 6371000;

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function haversineMeters(lat1, lng1, lat2, lng2) {
    const φ1 = toRad(lat1);
    const φ2 = toRad(lat2);
    const Δφ = toRad(lat2 - lat1);
    const Δλ = toRad(lng2 - lng1);
    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return EARTH_RADIUS_M * c;
  }

  function getCurrentPosition(options = {}) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("この端末では位置情報が利用できません"));
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
        ...options
      });
    });
  }

  async function checkArrivedAtVenue(venueLat, venueLng, radiusMeters = 2000) {
    const pos = await getCurrentPosition();
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const distanceM = haversineMeters(lat, lng, venueLat, venueLng);
    return {
      ok: distanceM <= radiusMeters,
      distanceM: Math.round(distanceM),
      lat,
      lng,
      accuracy: pos.coords.accuracy
    };
  }

  function watchPositionThrottled(onUpdate, opts = {}) {
    const intervalMs = opts.intervalMs ?? 12000;
    let lastSent = 0;
    let watchId = null;
    if (!navigator.geolocation) {
      opts.onError?.(new Error("Geolocation unavailable"));
      return () => {};
    }
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastSent < intervalMs) return;
        lastSent = now;
        onUpdate(pos);
      },
      (err) => opts.onError?.(err),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
    return () => {
      if (watchId != null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
    };
  }

  function bearingDegrees(lat1, lng1, lat2, lng2) {
    const φ1 = toRad(lat1);
    const φ2 = toRad(lat2);
    const Δλ = toRad(lng2 - lng1);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x =
      Math.cos(φ1) * Math.sin(φ2) -
      Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    const θ = Math.atan2(y, x);
    return ((θ * 180) / Math.PI + 360) % 360;
  }

  window.ProxyGeo = {
    haversineMeters,
    getCurrentPosition,
    checkArrivedAtVenue,
    watchPositionThrottled,
    bearingDegrees
  };
})();
