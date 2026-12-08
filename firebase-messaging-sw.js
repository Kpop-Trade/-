const IMAGE_CACHE_NAME = 'kpop-image-cache-v20261210-dinov2-catalog-registration-v1-profile-owned-card-detail-v1-guide-cam-photo-flows-v3-owner-context-v1-card-scanner-v1-dino-index-idb-v1-camera-retake-lock-v1-add-card-queue-v1-back-photo-save-v1-detail-save-v2-sleeve-warning-v1-subpixel-lock-precision-v1-preview-overlays-v1-back-side-detection-v1-illit-category-modal-layer-fix-v1-post-photo-carousel-v1-non-admin-opens-v1-login-i18n-switcher-v1-trade-want-status-v1-binder-export-layout-v1-listing-back-guide-camera-v1-export-cover-larger-v1-member-label-normalization-v1-i18n-back-label-guard-v1-i18n-back-demotion-boundary-v1-single-guide-fullsize-retake-v1-daily-gacha-v1-dopamine-binder-slot-v1-daily-gacha-reveal-fix-v2';
const IMAGE_CACHE_LIMIT = 400;
const imageRefreshTimes = new Map();
const IMAGE_REFRESH_INTERVAL = 60000;
const IMAGE_EXTENSION = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys
        .filter((key) => key.startsWith('kpop-image-cache-') && key !== IMAGE_CACHE_NAME)
        .map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

function isImageRequest(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  // Firebase Storage や外部CDNは横取りしない（CORS失敗でサムネがジョーカーになるのを防ぐ）
  if (url.origin !== self.location.origin) return false;
  return /^https?:$/.test(url.protocol) &&
    (request.destination === 'image' || IMAGE_EXTENSION.test(url.pathname));
}

async function cacheImageResponse(cache, request, response) {
  if (response.status !== 200 && response.type !== 'opaque') return response;
  try {
    await cache.put(request, response.clone());
    const keys = await cache.keys();
    const excess = keys.length - IMAGE_CACHE_LIMIT;
    for (let i = 0; i < excess; i++) await cache.delete(keys[i]);
  } catch (error) {
    console.warn('Image cache write failed:', error);
  }
  return response;
}

async function fetchAndCacheImage(cache, request, revalidate) {
  const fetchRequest = revalidate ? new Request(request, { cache: 'no-cache' }) : request;
  const response = await fetch(fetchRequest);
  return cacheImageResponse(cache, request, response);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!isImageRequest(request)) return;

  const cachePromise = caches.open(IMAGE_CACHE_NAME);
  const refreshPromise = cachePromise.then(async (cache) => {
    const cached = await cache.match(request);
    if (!cached) return;
    const lastRefresh = imageRefreshTimes.get(request.url) || 0;
    if (Date.now() - lastRefresh < IMAGE_REFRESH_INTERVAL) return;
    imageRefreshTimes.set(request.url, Date.now());
    return fetchAndCacheImage(cache, request, true);
  });
  event.waitUntil(refreshPromise.catch((error) => {
    console.warn('Image cache background refresh failed:', request.url, error);
  }));
  event.respondWith(cachePromise.then(async (cache) => {
    const cached = await cache.match(request);
    return cached || fetchAndCacheImage(cache, request, false);
  }));
});

self.addEventListener('push', (event) => {
  let payload = {};
  const rawPayload = event.data ? event.data.text() : '';
  try {
    payload = rawPayload ? JSON.parse(rawPayload) : {};
  } catch (error) {
    payload = { data: { body: rawPayload } };
  }

  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  const notification = payload.notification && typeof payload.notification === 'object'
    ? payload.notification
    : data.notification && typeof data.notification === 'object'
      ? data.notification
      : {};
  const fcmOptions = payload.fcmOptions || payload.webpush?.fcmOptions || payload.webpush?.fcm_options || {};
  const rawUrl = data.url || data.link || data.click_action || notification.click_action || fcmOptions.link || './';
  const notificationData = {
    url: String(rawUrl),
    ...(data.type ? { type: String(data.type) } : {}),
    ...(data.goId ? { goId: String(data.goId) } : {})
  };
  const title = String(notification.title || data.title || 'MyBias');
  const options = {
    body: String(notification.body || data.body || '新しい通知があります'),
    icon: String(notification.icon || data.icon || './icon-192.png?v=3'),
    data: notificationData
  };
  if (notification.image || data.image) options.image = notification.image || data.image;
  if (notification.tag || data.tag) options.tag = notification.tag || data.tag;

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notificationData = event.notification.data || {};
  let url = new URL(notificationData.url || './', self.location.href);
  if (notificationData.type === 'auto_go' && notificationData.goId) {
    url = new URL('./', self.location.href);
    url.searchParams.set('tab', 'autogo');
    url.searchParams.set('goId', notificationData.goId);
  }
  if (url.origin !== self.location.origin) url = new URL('./', self.location.href);
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (url.origin === self.location.origin) {
        for (const c of list) {
          if (c.url.startsWith(self.location.origin) && 'focus' in c) {
            return c.navigate(url.href).then(() => c.focus());
          }
        }
      }
      return clients.openWindow(url.href);
    })
  );
});
