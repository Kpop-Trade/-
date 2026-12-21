/* SWR snapshots for the home feed and Auto-GO.
   Paint cached cards before Firestore/auth, then let the live listeners refresh. */
(function () {
  var POSTS_KEY = "kpop_trade_home_posts_v1";
  var AUTOGO_KEY = "kpop_trade_auto_go_pools_v1";
  var BANNERS_KEY = "kp_cached_top_banners";
  var POSTS_MAX = 50;
  var POSTS_TTL_MS = 30 * 60 * 1000;
  var POOLS_MAX = 40;
  var BANNER_MAX = 6;
  var BANNER_IMG_MAX = 180000;
  var BANNER_TOTAL_MAX = 700000;
  var THUMB_DATA_MAX = 40000;
  var AVATAR_DATA_MAX = 16000;
  var IMAGE_BLOB_MAX = 80;
  var IMAGE_BLOB_BYTES_MAX = 24000000;
  var SCHEMA = 2;
  var imageBlobs = new Map();
  var imageFetches = new Map();
  var imageBlobBytes = 0;
  var DROP_KEYS = {
    imageVector: 1, vector: 1, embedding: 1, imageData: 1, dataUrl: 1,
    photos: 1, photoData: 1, full: 1, proofImage: 1, screenshot: 1,
    shippingPhoto: 1, purchaseProof: 1, bulkSlots: 1
  };

  function isHeavyString(value) {
    if (typeof value !== "string") return false;
    if (value.length > 2048) return true;
    if (/^data:(image|application|text)\//i.test(value)) return true;
    return false;
  }

  function slimValue(value, depth) {
    if (value == null) return value;
    if (typeof value === "string") return isHeavyString(value) ? "" : value;
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value !== "object") return undefined;
    if (depth > 6) return undefined;
    if (Array.isArray(value)) {
      var outArr = [];
      var limit = Math.min(value.length, 30);
      for (var i = 0; i < limit; i++) outArr.push(slimValue(value[i], depth + 1));
      return outArr;
    }
    var out = {};
    var keys = Object.keys(value);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (DROP_KEYS[key] || key.charAt(0) === "_") continue;
      if (key === "thumb" || key === "userPhoto" || key === "imageUrl" || key === "photo" || key === "icon") {
        var url = value[key];
        var dataLimit = key === "thumb" ? THUMB_DATA_MAX : AVATAR_DATA_MAX;
        if (typeof url === "string" && /^https?:\/\//i.test(url) && url.length < 2000) out[key] = url;
        else if (typeof url === "string" && url.length <= dataLimit && /^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(url)) out[key] = url;
        continue;
      }
      var next = slimValue(value[key], depth + 1);
      if (next !== undefined && next !== "") out[key] = next;
    }
    return out;
  }

  function slimBanner(banner) {
    if (!banner || typeof banner !== "object") return null;
    var imageUrl = "";
    if (typeof banner.imageUrl === "string") {
      if (/^https?:\/\//i.test(banner.imageUrl) && banner.imageUrl.length < 2000) imageUrl = banner.imageUrl;
      else if (/^data:image\//i.test(banner.imageUrl) && banner.imageUrl.length <= BANNER_IMG_MAX) imageUrl = banner.imageUrl;
    }
    var row = {
      id: String(banner.id || ""),
      title: typeof banner.title === "string" ? banner.title.slice(0, 80) : "",
      link: typeof banner.link === "string" ? banner.link.slice(0, 500) : "",
      imageUrl: imageUrl
    };
    if (!row.id && !row.title && !row.link && !row.imageUrl) return null;
    return row;
  }

  function readBanners() {
    try {
      var raw = localStorage.getItem(BANNERS_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      var list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.items) ? parsed.items : null);
      if (!list) return null;
      var out = [];
      for (var i = 0; i < list.length && out.length < BANNER_MAX; i++) {
        var row = slimBanner(list[i]);
        if (row) out.push(row);
      }
      return out.length ? out : null;
    } catch (error) {
      console.warn("SWR banner cache read failed:", error);
      try { localStorage.removeItem(BANNERS_KEY); } catch (_) {}
      return null;
    }
  }

  function writeBanners(items) {
    var src = Array.isArray(items) ? items : [];
    var attempt = [];
    for (var i = 0; i < src.length && attempt.length < BANNER_MAX; i++) {
      var row = slimBanner(src[i]);
      if (row) attempt.push(row);
    }
    for (var n = 0; n < 14; n++) {
      var payload = "[]";
      try { payload = JSON.stringify(attempt); } catch (_) { return false; }
      var overBudget = payload.length > BANNER_TOTAL_MAX;
      if (!overBudget) {
        try {
          localStorage.setItem(BANNERS_KEY, payload);
          return true;
        } catch (error) {
          console.warn("SWR banner cache trimmed:", error && error.name);
        }
      }
      if (!attempt.length) return false;
      var stripped = false;
      for (var j = attempt.length - 1; j >= 0; j--) {
        if (attempt[j].imageUrl) {
          attempt[j] = { id: attempt[j].id, title: attempt[j].title, link: attempt[j].link, imageUrl: "" };
          stripped = true;
          break;
        }
      }
      if (!stripped) attempt.pop();
    }
    return false;
  }

  function paintBanners() {
    var banners = readBanners();
    var track = document.getElementById("gllit-carousel-track");
    if (!banners || !track) return false;
    window.__swrBootBanners = banners;
    window._adminTopBanners = banners;
    var multi = banners.length > 1;
    track.innerHTML = banners.map(function (banner) {
      var img = banner.imageUrl || "";
      var title = banner.title || "";
      var link = (banner.link || "").trim();
      var safeImg = img.replace(/['"\\]/g, "");
      var bg = safeImg
        ? (title
          ? "background-image:linear-gradient(to top, rgba(0,0,0,.72), rgba(0,0,0,0) 55%), url('" + safeImg + "');background-size:cover;background-position:center;"
          : "background-image:url('" + safeImg + "');background-size:cover;background-position:center;")
        : "background:linear-gradient(135deg,#1e1b4b,#312e81);";
      var size = multi
        ? "width:calc(100vw - 64px);min-width:calc(100vw - 64px);flex:0 0 calc(100vw - 64px);border-radius:14px;"
        : "width:100%;min-width:100%;flex:0 0 100%;border-radius:0;";
      return '<div onclick="window.handleCarouselSlideTap && window.handleCarouselSlideTap(this)" data-link="' + esc(link) + '" data-swr-banner="1" class="gllit-banner-slide snap-center shrink-0 relative flex flex-col justify-end p-4 text-white" style="' + bg + size + 'min-height:226px;height:226px;">' +
        (title ? '<div class="text-sm font-black leading-snug drop-shadow">' + esc(title) + "</div>" : "") +
        (link ? '<span class="absolute top-2.5 right-2.5 bg-black/55 text-white text-[10px] font-bold px-2 py-0.5">詳細 ›</span>' : "") +
        "</div>";
    }).join("");
    track.dataset.bannerSignature = JSON.stringify(banners.map(function (banner) {
      return [banner.id || "", banner.imageUrl || "", banner.title || "", (banner.link || "").trim()];
    }));
    if (track.parentElement) track.parentElement.style.display = "";
    window.__swrBannersPainted = true;
    setSyncing(true, "banners");
    return true;
  }

  function readRaw(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        localStorage.removeItem(key);
        return null;
      }
      return parsed;
    } catch (error) {
      console.warn("SWR cache read failed:", key, error);
      try { localStorage.removeItem(key); } catch (_) {}
      return null;
    }
  }

  function shrinkPayload(payload) {
    var clone;
    try { clone = JSON.parse(JSON.stringify(payload)); } catch (_) { return null; }
    if (Array.isArray(clone.posts) && clone.posts.length > 8) {
      clone.posts = clone.posts.slice(0, Math.ceil(clone.posts.length / 2));
      return clone;
    }
    if (Array.isArray(clone.pools) && clone.pools.length > 4) {
      clone.pools = clone.pools.slice(0, Math.ceil(clone.pools.length / 2));
      var keep = {};
      clone.pools.forEach(function (pool) { if (pool && pool.id) keep[pool.id] = 1; });
      if (clone.views && typeof clone.views === "object") {
        Object.keys(clone.views).forEach(function (id) { if (!keep[id]) delete clone.views[id]; });
      }
      return clone;
    }
    if (clone.views) {
      delete clone.views;
      return clone;
    }
    if (Array.isArray(clone.userEntries) && clone.userEntries.length) {
      clone.userEntries = [];
      return clone;
    }
    return null;
  }

  function writeRaw(key, payload) {
    var current = payload;
    for (var i = 0; i < 6; i++) {
      try {
        localStorage.setItem(key, JSON.stringify(current));
        return true;
      } catch (error) {
        console.warn("SWR cache write trimmed:", key, error && error.name);
        var next = shrinkPayload(current);
        if (!next) return false;
        current = next;
      }
    }
    return false;
  }

  function readPosts() {
    var cached = readRaw(POSTS_KEY);
    if (!cached) return null;
    var savedAt = Number(cached.savedAt);
    var now = Date.now();
    if (!Number.isFinite(savedAt) || savedAt <= 0 || savedAt > now || now - savedAt >= POSTS_TTL_MS) {
      try { localStorage.removeItem(POSTS_KEY); } catch (error) {
        console.warn("SWR posts cache could not be removed:", error);
      }
      return null;
    }
    var posts = Array.isArray(cached.posts) ? cached.posts : (Array.isArray(cached) ? cached : null);
    if (!posts) {
      try { localStorage.removeItem(POSTS_KEY); } catch (error) {
        console.warn("SWR posts cache could not be removed:", error);
      }
      return null;
    }
    var clean = [];
    for (var i = 0; i < posts.length && clean.length < POSTS_MAX; i++) {
      var post = posts[i];
      if (!post || typeof post.id !== "string" || !post.id) continue;
      var slim = slimValue(post, 0) || {};
      slim.id = post.id;
      clean.push(slim);
    }
    if (clean.length) {
      if (clean.length !== posts.length) writeRaw(POSTS_KEY, { v: SCHEMA, savedAt: savedAt, posts: clean });
      return clean;
    }
    try { localStorage.removeItem(POSTS_KEY); } catch (error) {
      console.warn("SWR posts cache could not be removed:", error);
    }
    return null;
  }

  function writePosts(posts) {
    if (!Array.isArray(posts)) return false;
    var slim = [];
    for (var i = 0; i < posts.length && slim.length < POSTS_MAX; i++) {
      var post = posts[i];
      if (!post || !post.id) continue;
      var row = slimValue(post, 0) || {};
      row.id = String(post.id);
      slim.push(row);
    }
    return writeRaw(POSTS_KEY, { v: SCHEMA, savedAt: Date.now(), posts: slim });
  }

  function upsertPost(post) {
    if (!post || !post.id) return false;
    var list = readPosts() || [];
    var id = String(post.id);
    var slim = slimValue(post, 0) || {};
    slim.id = id;
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { idx = i; break; }
    if (idx >= 0) list[idx] = Object.assign({}, list[idx], slim);
    else list.unshift(slim);
    return writePosts(list);
  }

  function removePost(id) {
    if (!id) return false;
    var list = (readPosts() || []).filter(function (item) { return item.id !== id; });
    return writePosts(list);
  }

  function patchPost(id, patch) {
    if (!id) return false;
    var list = readPosts() || [];
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { idx = i; break; }
    if (idx < 0) return upsertPost(Object.assign({ id: id }, patch || {}));
    Object.assign(list[idx], slimValue(patch || {}, 0) || {});
    list[idx].id = id;
    return writePosts(list);
  }

  function readAutoGo() {
    var cached = readRaw(AUTOGO_KEY);
    if (!cached || typeof cached !== "object") return null;
    var pools = Array.isArray(cached.pools) ? cached.pools : null;
    if (!pools) return null;
    var cleanPools = [];
    for (var i = 0; i < pools.length && cleanPools.length < POOLS_MAX; i++) {
      var pool = pools[i];
      if (!pool || typeof pool.id !== "string" || !pool.id) continue;
      var slim = slimValue(pool, 0) || {};
      slim.id = pool.id;
      cleanPools.push(slim);
    }
    if (!cleanPools.length) return null;
    var views = {};
    if (cached.views && typeof cached.views === "object") {
      Object.keys(cached.views).forEach(function (id) {
        var view = cached.views[id];
        if (!view || typeof view !== "object") return;
        var pool = view.pool && typeof view.pool === "object" ? slimValue(view.pool, 0) : null;
        if (pool) pool.id = pool.id || id;
        var entries = Array.isArray(view.myEntries) ? view.myEntries.slice(0, 12).map(function (entry) {
          return slimValue(entry, 0);
        }).filter(Boolean) : [];
        views[id] = { pool: pool, myEntries: entries };
      });
    }
    return {
      savedAt: Number(cached.savedAt) || 0,
      pools: cleanPools,
      activePoolId: typeof cached.activePoolId === "string" ? cached.activePoolId : "",
      views: views,
      userEntries: Array.isArray(cached.userEntries) ? cached.userEntries.slice(0, 40).map(function (entry) {
        return slimValue(entry, 0);
      }).filter(Boolean) : []
    };
  }

  function writeAutoGo(snapshot) {
    snapshot = snapshot || {};
    var poolsIn = Array.isArray(snapshot.pools) ? snapshot.pools : [];
    var pools = [];
    for (var i = 0; i < poolsIn.length && pools.length < POOLS_MAX; i++) {
      var pool = poolsIn[i];
      if (!pool || !pool.id) continue;
      var row = slimValue(pool, 0) || {};
      row.id = String(pool.id);
      pools.push(row);
    }
    var keep = {};
    pools.forEach(function (pool) { keep[pool.id] = 1; });
    var views = {};
    var srcViews = snapshot.views && typeof snapshot.views === "object" ? snapshot.views : {};
    Object.keys(srcViews).forEach(function (id) {
      if (!keep[id]) return;
      var view = srcViews[id] || {};
      var viewPool = slimValue(view.pool || null, 0);
      if (viewPool) viewPool.id = id;
      views[id] = {
        pool: viewPool,
        myEntries: Array.isArray(view.myEntries) ? view.myEntries.slice(0, 12).map(function (entry) {
          return slimValue(entry, 0);
        }).filter(Boolean) : []
      };
    });
    return writeRaw(AUTOGO_KEY, {
      v: SCHEMA,
      savedAt: Date.now(),
      pools: pools,
      activePoolId: typeof snapshot.activePoolId === "string" ? snapshot.activePoolId : "",
      views: views,
      userEntries: Array.isArray(snapshot.userEntries) ? snapshot.userEntries.slice(0, 40).map(function (entry) {
        return slimValue(entry, 0);
      }).filter(Boolean) : []
    });
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "\u0026amp;")
      .replace(/</g, "\u0026lt;")
      .replace(/>/g, "\u0026gt;")
      .replace(/"/g, "\u0026quot;")
      .replace(/'/g, "\u0026#39;");
  }

  function imageSource(img) {
    var actual = img.getAttribute("src") || "";
    var original = img.dataset.kpopImageSource || "";
    var cached = original && imageBlobs.get(original);
    if (img.dataset.kpopImageUsingBlob === "1" && cached && actual === cached.url) return original;
    if (actual !== original) {
      img.dataset.kpopImageUsingBlob = "";
      img.dataset.kpopImageSource = actual;
      img.dataset.kpopImageTracked = "";
      return actual;
    }
    return original || actual;
  }

  function trimImageBlobs() {
    var attempts = 0;
    while (imageBlobs.size > IMAGE_BLOB_MAX || imageBlobBytes > IMAGE_BLOB_BYTES_MAX) {
      var first = imageBlobs.entries().next().value;
      if (!first) break;
      var source = first[0];
      var cached = first[1];
      var inUse = Array.prototype.some.call(document.querySelectorAll("img"), function (img) {
        return img.getAttribute("src") === cached.url;
      });
      imageBlobs.delete(source);
      if (inUse) {
        imageBlobs.set(source, cached);
        if (++attempts >= imageBlobs.size) break;
      } else {
        imageBlobBytes -= cached.size;
        URL.revokeObjectURL(cached.url);
        attempts = 0;
      }
    }
  }

  function storeImageBlob(source, blob) {
    if (!blob || !blob.size) return null;
    var old = imageBlobs.get(source);
    if (old) {
      imageBlobBytes -= old.size;
      URL.revokeObjectURL(old.url);
      imageBlobs.delete(source);
    }
    var entry = { url: URL.createObjectURL(blob), size: blob.size };
    imageBlobs.set(source, entry);
    imageBlobBytes += entry.size;
    trimImageBlobs();
    return entry.url;
  }

  function preloadImage(source) {
    if (!/^https?:\/\//i.test(source)) return Promise.resolve(null);
    var cached = imageBlobs.get(source);
    if (cached) {
      imageBlobs.delete(source);
      imageBlobs.set(source, cached);
      return Promise.resolve(cached.url);
    }
    if (imageFetches.has(source)) return imageFetches.get(source);
    var loading = fetch(source, { cache: "force-cache", mode: "cors" })
      .then(function (response) {
        if (!response.ok) return null;
        return response.blob();
      })
      .then(function (blob) { return blob ? storeImageBlob(source, blob) : null; })
      .catch(function () { return null; })
      .finally(function () { imageFetches.delete(source); });
    imageFetches.set(source, loading);
    return loading;
  }

  function scanImages(root) {
    if (!root) return;
    var images = [];
    if (root.nodeType === 1 && root.tagName === "IMG") images.push(root);
    if (root.querySelectorAll) images = images.concat(Array.prototype.slice.call(root.querySelectorAll("img")));
    images.forEach(function (img) {
      var source = imageSource(img);
      if (!source) return;
      if (img.dataset.kpopImageTracked !== source) {
        img.dataset.kpopImageTracked = source;
        img.addEventListener("load", function () {
          if (img.classList.contains("kpop-feed-image") && imageSource(img) === source) img.classList.add("kpop-image-loaded");
          preloadImage(source);
        }, { once: true });
        img.addEventListener("error", function () {
          if (img.classList.contains("kpop-feed-image")) img.classList.remove("kpop-image-loaded");
        }, { once: true });
      }
      if (img.complete && img.naturalWidth) {
        if (img.classList.contains("kpop-feed-image")) img.classList.add("kpop-image-loaded");
        if (/^https?:\/\//i.test(source)) preloadImage(source);
      }
      if (img.hasAttribute("srcset") || img.dataset.kpopImageUsingBlob === "1") return;
      var cached = imageBlobs.get(source);
      if (cached) {
        img.dataset.kpopImageUsingBlob = "1";
        img.setAttribute("src", cached.url);
      }
    });
  }

  function syncImageAttributes(current, next) {
    var source = imageSource(current);
    var currentSrc = current.getAttribute("src") || "";
    var hasNextSource = next.hasAttribute("src");
    var nextSource = next.getAttribute("src") || "";
    var sameSource = source === nextSource;
    var cached = imageBlobs.get(source);
    var keepBlob = current.dataset.kpopImageUsingBlob === "1" && cached && currentSrc === cached.url;
    var loaded = sameSource && (current.classList.contains("kpop-image-loaded") || (current.complete && current.naturalWidth > 0));
    Array.prototype.slice.call(current.attributes).forEach(function (attr) {
      if (attr.name === "src" || attr.name.indexOf("data-kpop-image-") === 0 || next.hasAttribute(attr.name)) return;
      current.removeAttribute(attr.name);
    });
    Array.prototype.forEach.call(next.attributes, function (attr) {
      if (attr.name === "src" || attr.name.indexOf("data-kpop-image-") === 0) return;
      var value = attr.value;
      if (attr.name === "class" && loaded && next.classList.contains("kpop-feed-image")) {
        value = (value + " kpop-image-loaded").trim();
      }
      if (current.getAttribute(attr.name) !== value) current.setAttribute(attr.name, value);
    });
    if (sameSource) {
      if (current.dataset.kpopImageSource !== source) current.dataset.kpopImageSource = source;
      if (current.dataset.kpopImageTracked !== source) current.dataset.kpopImageTracked = source;
      var usingBlob = keepBlob ? "1" : "";
      if (current.dataset.kpopImageUsingBlob !== usingBlob) current.dataset.kpopImageUsingBlob = usingBlob;
      if (keepBlob && currentSrc !== cached.url) current.setAttribute("src", cached.url);
      else if (!keepBlob && hasNextSource && currentSrc !== nextSource) current.setAttribute("src", nextSource);
    } else {
      if (current.dataset.kpopImageSource !== nextSource) current.dataset.kpopImageSource = nextSource;
      if (current.dataset.kpopImageTracked) current.dataset.kpopImageTracked = "";
      if (current.dataset.kpopImageUsingBlob) current.dataset.kpopImageUsingBlob = "";
      if (hasNextSource && currentSrc !== nextSource) current.setAttribute("src", nextSource);
      else if (!hasNextSource && current.hasAttribute("src")) current.removeAttribute("src");
    }
  }

  function nodeKey(node) {
    if (!node || node.nodeType !== 1) return "";
    var postId = node.getAttribute("data-post-card-id");
    if (postId) return "post:" + postId;
    var themeKey = node.getAttribute("data-home-theme-key");
    return themeKey ? "theme:" + themeKey : "";
  }

  function sameNodeKind(current, next) {
    return current && next && current.nodeType === next.nodeType &&
      (current.nodeType !== 1 || current.tagName === next.tagName);
  }

  function createNodeForReconciliation(next) {
    return next.nodeType === 1 ? next.cloneNode(false) : next.cloneNode(true);
  }

  function syncNode(current, next, postCards) {
    if (!sameNodeKind(current, next)) return next.cloneNode(true);
    if (current.nodeType === 3 || current.nodeType === 8) {
      if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
      return current;
    }
    if (current.tagName === "IMG") {
      syncImageAttributes(current, next);
    } else {
      Array.prototype.slice.call(current.attributes).forEach(function (attr) {
        if (attr.name.indexOf("data-kpop-image-") !== 0 && !next.hasAttribute(attr.name)) current.removeAttribute(attr.name);
      });
      Array.prototype.forEach.call(next.attributes, function (attr) {
        if (attr.name.indexOf("data-kpop-image-") === 0) return;
        if (current.getAttribute(attr.name) !== attr.value) current.setAttribute(attr.name, attr.value);
      });
      if (current.tagName === "INPUT" && current.checked !== next.checked) current.checked = next.checked;
    }
    reconcileChildren(current, next, postCards);
    return current;
  }

  function reconcileChildren(currentParent, nextParent, postCards) {
    var localKeys = new Map();
    Array.prototype.forEach.call(currentParent.childNodes, function (node) {
      var key = nodeKey(node);
      if (key && key.indexOf("post:") !== 0) localKeys.set(key, node);
    });
    var used = new Set();
    var cursor = currentParent.firstChild;
    Array.prototype.forEach.call(Array.from(nextParent.childNodes), function (nextNode) {
      var key = nodeKey(nextNode);
      var current = null;
      if (key && key.indexOf("post:") === 0) {
        current = postCards.get(key.slice(5)) || null;
        if (current) postCards.delete(key.slice(5));
      } else if (key) {
        current = localKeys.get(key) || null;
      } else {
        var candidate = cursor;
        while (candidate && (used.has(candidate) || nodeKey(candidate) || !sameNodeKind(candidate, nextNode))) {
          candidate = candidate.nextSibling;
        }
        current = candidate;
      }

      if (!current || used.has(current)) current = createNodeForReconciliation(nextNode);
      current = syncNode(current, nextNode, postCards);

      if (current !== cursor) currentParent.insertBefore(current, cursor);
      used.add(current);
      cursor = current.nextSibling;
    });
    while (cursor) {
      var next = cursor.nextSibling;
      currentParent.removeChild(cursor);
      cursor = next;
    }
  }

  function renderMarkup(container, markup) {
    if (!container) return;
    var template = document.createElement("template");
    template.innerHTML = String(markup || "");
    var postCards = new Map();
    container.querySelectorAll("[data-post-card-id]").forEach(function (card) {
      var id = card.getAttribute("data-post-card-id");
      if (id) postCards.set(id, card);
    });
    reconcileChildren(container, template.content, postCards);
    scanImages(container);
  }

  window.KpopImageCache = {
    scan: scanImages,
    preload: preloadImage,
    get: function (source) {
      var cached = imageBlobs.get(source);
      return cached ? cached.url : null;
    }
  };
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("/firebase-messaging-sw.js", { scope: "/", updateViaCache: "none" })
      .catch(function (error) { console.warn("Image cache service worker registration failed:", error); });
  }
  function startImageWatch() {
    if (window.__kpopImageWatchStarted || !window.MutationObserver || !document.documentElement) return;
    window.__kpopImageWatchStarted = true;
    var imageObserver = new MutationObserver(function (records) {
      records.forEach(function (record) {
        if (record.type === "attributes") scanImages(record.target);
        else Array.prototype.forEach.call(record.addedNodes, scanImages);
      });
    });
    imageObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src"]
    });
    scanImages(document.body || document.documentElement);
  }
  window.addEventListener("load", function () {
    setTimeout(startImageWatch, 1200);
  }, { once: true });

  function postListImage(post) {
    var keys = ["listThumb", "feedThumb", "thumb", "imageUrl", "photoUrl", "thumbnailUrl"];
    for (var i = 0; i < keys.length; i++) {
      var src = post && post[keys[i]];
      if (typeof src !== "string" || !src) continue;
      if (/^https?:\/\//i.test(src) || /^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(src)) return src;
    }
    return "";
  }

  function postTimeLabel(ts) {
    if (!ts) return "";
    var ms = 0;
    if (typeof ts.seconds === "number") ms = ts.seconds * 1000;
    else if (typeof ts === "number") ms = ts;
    else if (typeof ts === "string") {
      var parsed = Date.parse(ts);
      if (!isNaN(parsed)) ms = parsed;
    }
    if (!ms) return "";
    var min = Math.floor(Math.max(0, Date.now() - ms) / 60000);
    if (min < 1) return "たった今";
    if (min < 60) return min + "分前";
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + "時間前";
    return Math.floor(hr / 24) + "日前";
  }

  function sellerPhotoSrc(post) {
    var uid = String((post && (post.userId || post.sellerId || post.uid)) || "");
    var own = window.currentUser && uid && window.currentUser.uid === uid;
    var raw = "";
    if (own) {
      raw = (typeof window.getMyProfilePhoto === "function" && window.getMyProfilePhoto())
        || (typeof window.getAppProfilePhoto === "function" && window.getAppProfilePhoto())
        || "";
    }
    if (!raw && post) raw = post.userPhoto || post.sellerPhoto || post.avatarUrl || post.photoURL || "";
    raw = String(raw || "").trim();
    if (/^https?:\/\//i.test(raw) || /^data:image\/(?:jpeg|jpg|png|webp|gif);/i.test(raw)) return raw;
    return "";
  }

  function sellerBadgeHtml(post) {
    var uid = String((post && (post.userId || post.sellerId || post.uid)) || "");
    if (!uid || !window.XIntegration || typeof window.XIntegration.renderBadge !== "function") return "";
    return window.XIntegration.renderBadge({
      uid: uid,
      userId: uid,
      xVerified: post.xVerified === true,
      xBadgeTier: post.xBadgeTier || "",
      xUsername: post.xUsername || ""
    }) || "";
  }

  window.marketSellerRowHtml = function (post) {
    var seller = (window.resolvePostSellerName && window.resolvePostSellerName(post)) || (post && (post.userName || post.sellerName)) || "コレクター";
    var initial = String(seller).trim().slice(0, 1) || "M";
    var photo = sellerPhotoSrc(post);
    var avatar = photo
      ? '<span class="market-post-avatar" data-fallback="' + esc(initial) + '"><img src="' + esc(photo) + '" alt="" onerror="var p=this.parentElement;if(p){p.textContent=p.dataset.fallback||\'\';}"></span>'
      : '<span class="market-post-avatar">' + esc(initial) + "</span>";
    var badge = sellerBadgeHtml(post || {});
    return '<div class="market-post-seller">' + avatar +
      '<span class="market-post-seller-name">' + esc(seller) + "</span>" +
      (badge ? '<span class="market-post-badge" onclick="event.stopPropagation()">' + badge + "</span>" : "") +
      "</div>";
  };

  function fallbackMarketCard(post, index, position) {
    var price = Number(post.price || post.startPrice || post.startingPrice || 0);
    var isBuy = post.isBuy === true;
    var tradeType = String((post.kind || "") + " " + (post.type || "") + " " + (post.category || "") + " " + (post.postType || "")).toLowerCase();
    if (!isBuy && /buy|買取|求む/.test(tradeType)) isBuy = true;
    var isSell = post.isSell === true || /sell|売却/.test(tradeType);
    var status = String(post.status || "").toLowerCase();
    var sold = status === "sold" || status === "traded" || status === "closed" || post.isSold === true || post.sold === true;
    var reserved = !sold && (status === "reserved" || status === "hold" || post.reserved === true || post.reservationStatus === "reserved");
    var statusLabel = sold ? "SOLD" : reserved ? "予約済み" : isSell ? "販売中" : isBuy ? "買取希望" : "交換希望";
    var statusClass = sold ? "is-sold" : reserved ? "is-reserved" : isBuy ? "is-buy" : !isSell ? "is-exchange" : "";
    var priceLabel = isBuy ? (price > 0 ? "希望 ¥" + price.toLocaleString("ja-JP") : "求む")
      : isSell ? (price > 0 ? "¥" + price.toLocaleString("ja-JP") : "価格相談")
        : "交換希望";
    var shippingInfo = post.shippingLabel || (post.shippingIncluded ? "送料込み" : "");
    var priceNote = !isSell && post.want ? "希望: " + post.want : isSell && post.shippingIncluded ? "送料込み" : "";
    var transactionInfo = [
      isBuy ? "買取希望" : isSell ? "販売" : "交換",
      shippingInfo,
      post.shippingTrackingRequired ? "追跡あり" : "",
      post.region || post.prefecture || ""
    ].filter(Boolean).join(" ・ ");
    var group = post.groupName || post.kpopGroup || post.group || "グループ";
    var member = post.member || "メンバー";
    var title = post.albumName || post.album || post.give || post.title || "トレカ";
    var time = postTimeLabel(post.createdAt || post.updatedAt);
    var src = postListImage(post);
    var image = src
      ? '<img src="' + esc(src) + '" alt="" ' + (position < 6 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy" decoding="async"') + ' class="market-post-image">'
      : '<div class="market-post-placeholder">✦</div>';
    return '<article class="market-post-card' + (sold ? " is-sold" : "") + '" data-post-card-id="' + esc(post.id) + '" data-home-post-card data-swr-cached="1" onclick="openDetailModal(' + index + ')">' +
      '<div class="market-post-media">' + image +
      (time ? '<span class="market-post-time">' + esc(time) + "</span>" : "") +
      '<button type="button" class="market-post-save" aria-label="保存" aria-pressed="false" onclick="event.stopPropagation();window.toggleDetailLikeFromCard&&window.toggleDetailLikeFromCard(\'' + esc(post.id) + '\')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.8h12v17l-6-4-6 4z"/></svg></button>' +
      '<span class="market-post-status ' + statusClass + '">' + esc(statusLabel) + "</span>" +
      (sold ? '<span class="market-post-sold-shade" aria-hidden="true"></span>' : "") +
      "</div>" +
      '<div class="market-post-meta">' +
      '<div class="market-post-tags"><span>' + esc(group) + "</span><span>" + esc(member) + "</span></div>" +
      '<h3 title="' + esc(title) + '">' + esc(title) + "</h3>" +
      '<strong class="market-post-price">' + esc(priceLabel) + "</strong>" +
      (priceNote ? '<p class="market-post-price-note" title="' + esc(priceNote) + '">' + esc(priceNote) + "</p>" : "") +
      '<p class="market-post-transaction" title="' + esc(transactionInfo) + '">' + esc(transactionInfo) + "</p>" +
      (window.marketSellerRowHtml ? window.marketSellerRowHtml(post) : "") +
      "</div></article>";
  }

  function paintPosts() {
    var posts = readPosts();
    var container = document.getElementById("posts-container");
    if (!posts || !container) return false;
    window.__swrBootPosts = posts;
    var indexed = posts.map(function (post, index) { return { post: post, index: index }; });
    if (typeof window.marketPostMatchesFilters === "function") {
      var matched = indexed.filter(function (entry) { return window.marketPostMatchesFilters(entry.post); });
      if (matched.length) indexed = matched;
    }
    var html = indexed.slice(0, 60).map(function (entry, position) {
      var post = entry.post;
      var image = postListImage(post);
      var time = postTimeLabel(post.createdAt || post.updatedAt);
      if (typeof window.renderMarketPostCard === "function") {
        var card = window.renderMarketPostCard(post, entry.index, position, { image: image, time: time });
        if (card) return card.replace("<article ", '<article data-home-post-card data-swr-cached="1" ');
      }
      return fallbackMarketCard(post, entry.index, position);
    }).join("");
    if (!html) return false;
    container.classList.remove("home-feed-loading");
    container.classList.remove("home-theme-grouped");
    container.classList.remove("home-feed-empty");
    renderMarkup(container, html);
    try {
      if (typeof window.updateMarketStatusCounts === "function") window.updateMarketStatusCounts(posts);
    } catch (error) {
      console.warn("SWR market counts:", error);
    }
    window.__swrPostsPainted = true;
    return true;
  }

  function paintAutoGo() {
    var snap = readAutoGo();
    if (!snap) return false;
    window.__swrBootAutoGo = snap;
    var tabs = document.getElementById("ag-pool-tabs");
    if (tabs) {
      tabs.innerHTML = snap.pools.map(function (pool) {
        var title = String(pool.title || "Auto-GO").replace(/全体プール/g, "").trim() || "Auto-GO";
        return '<button type="button" data-ag-pool-id="' + esc(pool.id) + '" class="shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold border bg-white text-gray-700 border-gray-200">' +
          esc(title) + " (" + (pool.totalCount || 0) + "/" + (pool.targetParticipants || 20) + ")</button>";
      }).join("");
    }
    var view = (snap.views && (snap.views[snap.activePoolId] || snap.views[snap.pools[0].id])) || null;
    var pool = (view && view.pool) || snap.pools[0];
    var titleEl = document.getElementById("ag-pool-title");
    if (titleEl && pool) {
      var nextTitle = String(pool.title || "Auto-GO").replace(/全体プール/g, "").trim() || "Auto-GO";
      if (!titleEl.textContent || /読み込|準備|開けません/.test(titleEl.textContent) || titleEl.textContent === "Auto-GO") {
        titleEl.textContent = nextTitle;
      }
    }
    var descEl = document.getElementById("ag-pool-desc");
    if (descEl && pool && pool.description && !descEl.textContent) descEl.textContent = String(pool.description);
    var totalNode = document.getElementById("ag-total-count");
    if (totalNode && pool && totalNode.textContent === "") totalNode.textContent = String(pool.totalCount || 0);
    var status = document.getElementById("autogo-home-status");
    if (status) status.classList.add("hidden");
    window.__swrAutoGoPainted = true;
    return true;
  }

  var syncTokens = {};
  function setSyncing(on, token) {
    var key = token || "default";
    if (on) syncTokens[key] = 1;
    else delete syncTokens[key];
    if (!document.body) return;
    var el = document.getElementById("swr-sync-indicator");
    if (!el) {
      el = document.createElement("div");
      el.id = "swr-sync-indicator";
      el.setAttribute("aria-hidden", "true");
      el.style.cssText = "position:fixed;top:0;left:0;right:0;height:2px;z-index:80;pointer-events:none;opacity:0;background:linear-gradient(90deg,#c4b5fd,#f9a8d4,#c4b5fd);background-size:200% 100%;";
      document.body.appendChild(el);
    }
    var active = Object.keys(syncTokens).length > 0;
    el.style.opacity = active ? "1" : "0";
    el.style.animation = active ? "swrbar 1.1s linear infinite" : "none";
  }

  function boot() {
    try { paintPosts(); } catch (error) { console.warn("SWR posts paint:", error); }
    try { paintAutoGo(); } catch (error) { console.warn("SWR Auto-GO paint:", error); }
    try { paintBanners(); } catch (error) { console.warn("SWR banner paint:", error); }
  }

  var style = document.createElement("style");
  style.textContent = "@keyframes swrbar{from{background-position:0 0}to{background-position:200% 0}}.kpop-feed-image{background-color:#F3F4F6;opacity:1;transition:none}.kpop-feed-image.kpop-image-loaded{opacity:1;transition:none}.kpop-feed-image.opacity-50{opacity:.5}";
  document.head.appendChild(style);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.SWR = {
    readPosts: readPosts,
    writePosts: writePosts,
    upsertPost: upsertPost,
    removePost: removePost,
    patchPost: patchPost,
    readAutoGo: readAutoGo,
    writeAutoGo: writeAutoGo,
    readBanners: readBanners,
    writeBanners: writeBanners,
    setSyncing: setSyncing,
    paintPosts: paintPosts,
    paintAutoGo: paintAutoGo,
    slim: slimValue,
    renderMarkup: renderMarkup
  };
})();
