(function () {
  "use strict";

  const CACHE_PREFIX = "mybias-itunes-albums-v3:";
  const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  /** 出品フォーム（テキストチップ）は最新リリース上位だけ表示して DOM 肥大化を防ぐ */
  const POST_FORM_ALBUM_LIMIT = 18;
  const SELECTED_ACCENT = "#DE587C";
  const memoryCache = new Map();
  const pickerCache = new Map();
  const PLACEHOLDER_ALBUM_NAMES = new Set([
    "登録カード",
    "トレーディングカード",
    "未分類",
    "その他(仮)",
    "登録カード/その他"
  ]);
  function isPlaceholderAlbumName(value) {
    const name = String(value || "").normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, "");
    return PLACEHOLDER_ALBUM_NAMES.has(name);
  }
  window.isPlaceholderKpopAlbumName = isPlaceholderAlbumName;
  const inflight = new Map();
  const selections = Object.create(null);
  const hosts = new Map();

  // カタカナ・別名でも英語公式アーティスト名で検索できるようにする
  const ARTIST_SEARCH_ALIASES = {
    ILLIT: ["ILLIT"],
    "LE SSERAFIM": ["LE SSERAFIM", "LESSERAFIM", "르세라핌"],
    aespa: ["aespa", "エスパ"],
    IVE: ["IVE", "アイヴ"],
    NewJeans: ["NewJeans", "뉴진스", "ニュージーンズ"],
    TWICE: ["TWICE", "트와이스"],
    BLACKPINK: ["BLACKPINK", "블랙핑크"],
    BABYMONSTER: ["BABYMONSTER", "베이비몬스터"],
    NMIXX: ["NMIXX"],
    ITZY: ["ITZY"],
    Kep1er: ["Kep1er"],
    "ME:I": ["ME:I", "MEI"],
    "IS:SUE": ["IS:SUE", "ISSUE"],
    NiziU: ["NiziU"],
    Hearts2Hearts: ["Hearts2Hearts", "H2H", "ハーツツーハーツ"],
    "Stray Kids": ["Stray Kids", "스트레이키즈"],
    SEVENTEEN: ["SEVENTEEN", "세븐틴"],
    TXT: ["TXT", "TOMORROW X TOGETHER"],
    ENHYPEN: ["ENHYPEN", "엔하이픈"],
    BTS: ["BTS", "방탄소년단"],
    NCT: ["NCT"],
    RIIZE: ["RIIZE", "라이즈"],
    BOYNEXTDOOR: ["BOYNEXTDOOR"],
    ZEROBASEONE: ["ZEROBASEONE", "ZB1"],
    TWS: ["TWS"],
    "&TEAM": ["&TEAM", "andTEAM"],
    TREASURE: ["TREASURE"],
    ATEEZ: ["ATEEZ"],
    "THE BOYZ": ["THE BOYZ", "THEBOYZ"]
  };

  const LOCAL_ALBUM_ALIASES = {
    srm: ["super real me"],
    ily: ["i'll like you", "ill like you", "i’ll like you"],
    bomb: ["bomb"],
    jp1: ["時よ止まれ", "toki yo tomare", "tokiyo tomare"],
    nca: ["not cute anymore"],
    mamih: ["mamihlapinatapai"],
    jp2: ["i got your back"],
    be: ["break even"],
    h2h_chase: ["the chase"],
    h2h_style: ["style"],
    h2h_focus: ["focus"],
    h2h_lemon: ["lemon tang", "lemon"]
  };

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[ch]);
  }

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[’']/g, "'")
      .replace(/[-–—]/g, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b(ep|single|album|remixes?|sped up|korean ver\.?|english ver\.?|original soundtrack)\b/g, " ")
      .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function compactArtistKey(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[’']/g, "")
      .replace(/\s+/g, "")
      .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff&:+]/g, "");
  }

  function searchTermsForGroup(groupName) {
    const group = window.normalizeKpopGroup?.(groupName) || String(groupName || "").trim();
    const aliases = ARTIST_SEARCH_ALIASES[group] || [];
    const terms = [group, ...aliases].map((item) => String(item || "").trim()).filter(Boolean);
    return Array.from(new Set(terms));
  }

  function artistMatchesGroup(artistName, groupName) {
    const artistCompact = compactArtistKey(artistName);
    if (!artistCompact) return false;
    const candidates = searchTermsForGroup(groupName).map(compactArtistKey).filter(Boolean);
    return candidates.some((groupCompact) =>
      artistCompact.includes(groupCompact) || groupCompact.includes(artistCompact)
    );
  }

  function toHighResArtwork(url) {
    const src = String(url || "").trim();
    if (!src) return "";
    return src.replace(/100x100bb(\.[a-z]+)$/i, "600x600bb$1");
  }

  function readLocalCache(groupName) {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + groupName.toLowerCase());
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.albums) || !parsed.savedAt) return null;
      if (Date.now() - Number(parsed.savedAt) > CACHE_TTL_MS) return null;
      return parsed.albums;
    } catch (_) {
      return null;
    }
  }

  function writeLocalCache(groupName, albums) {
    try {
      localStorage.setItem(CACHE_PREFIX + groupName.toLowerCase(), JSON.stringify({
        savedAt: Date.now(),
        albums
      }));
    } catch (_) {}
  }

  function localAlbumsForGroup(groupName) {
    const group = window.normalizeKpopGroup?.(groupName) || groupName || "ILLIT";
    const source = group === "Hearts2Hearts" && Array.isArray(window.HEARTS2HEARTS_CARD_ALBUMS)
      ? window.HEARTS2HEARTS_CARD_ALBUMS
      : (group === "ILLIT" && Array.isArray(window.ILLIT_CARD_ALBUMS) ? window.ILLIT_CARD_ALBUMS : null);
    if (!source) return [];
    return source
      .filter((a) => a && a.id && a.id !== "other")
      .map((a) => ({
        id: String(a.id),
        name: String(a.name || a.id),
        aliases: LOCAL_ALBUM_ALIASES[a.id] || []
      }));
  }

  function scoreAgainstCandidate(itunesName, candidate) {
    const left = normalizeText(itunesName);
    const right = normalizeText(candidate);
    if (!left || !right) return 0;
    if (left === right) return 100;
    // Short labels like "bomb" must be exact; substring matching is too loose.
    if (Math.min(left.length, right.length) < 5) return 0;
    if (left.includes(right) || right.includes(left)) {
      // Prefer stronger overlap for short/partial titles.
      const shorter = left.length <= right.length ? left : right;
      const longer = left.length > right.length ? left : right;
      if (shorter.length >= 8 || longer.startsWith(shorter) || longer.endsWith(shorter)) return 85;
      return 65;
    }
    const leftTokens = left.split(" ").filter((token) => token.length > 1);
    const rightTokens = right.split(" ").filter((token) => token.length > 1);
    if (!leftTokens.length || !rightTokens.length) return 0;
    const leftSet = new Set(leftTokens);
    let hit = 0;
    rightTokens.forEach((token) => { if (leftSet.has(token)) hit += 1; });
    const ratio = hit / rightTokens.length;
    if (hit >= 2 && ratio >= 0.67) return Math.round(70 + ratio * 20);
    if (hit >= 1 && rightTokens.length === 1 && leftTokens.includes(rightTokens[0]) && rightTokens[0].length >= 5) return 70;
    return 0;
  }

  function scoreNameMatch(albumName, candidateName, aliases) {
    // Compare the iTunes title against the local album name AND its aliases.
    // (Older code compared aliases to the local name itself, so every album
    // falsely matched SUPER REAL ME at score 90.)
    let best = scoreAgainstCandidate(albumName, candidateName);
    (aliases || []).forEach((alias) => {
      best = Math.max(best, scoreAgainstCandidate(albumName, alias));
    });
    return best;
  }

  function remixPenalty(name) {
    const raw = String(name || "").toLowerCase();
    let penalty = 0;
    if (/\bsped up\b|\bremix|\bremixes\b|\bholiday\b|\bkaraoke\b|\binstrumental\b|\bmarimba\b/i.test(raw)) penalty += 40;
    if (/\bkorean ver\.?|\benglish ver\.?|\bjapanese ver\.?|\bfeat\./i.test(raw)) penalty += 12;
    if (/\bsingle\b/i.test(raw)) penalty += 4;
    return penalty;
  }

  function isNoisyItunesRelease(name) {
    const raw = String(name || "");
    return /\b(remix|remixes|sped up|karaoke|instrumental|marimba|holiday|live|acoustic)\b/i.test(raw)
      || /\(karaoke\)|\(instrumental\)/i.test(raw)
      || /\b(korean ver\.?|english ver\.?|japanese ver\.?)\b/i.test(raw)
      || /\bfeat\.?\b/i.test(raw)
      || /original soundtrack/i.test(raw);
  }

  function matchLocalAlbum(itunesAlbum, groupName) {
    const locals = localAlbumsForGroup(groupName);
    let best = null;
    let bestScore = -Infinity;
    locals.forEach((local) => {
      const score = scoreNameMatch(itunesAlbum.collectionName, local.name, local.aliases) - remixPenalty(itunesAlbum.collectionName);
      if (score > bestScore) {
        bestScore = score;
        best = local;
      }
    });
    if (!best || bestScore < 70) return null;
    return { ...best, score: bestScore };
  }

  function dedupeAlbums(albums) {
    const byKey = new Map();
    albums.forEach((album) => {
      // Prefer local catalog id when mapped, so remasters don't create duplicate chips.
      const key = album.localAlbumId && !String(album.localAlbumId).startsWith("itunes_")
        ? ("local:" + album.localAlbumId)
        : (normalizeText(album.collectionName) || String(album.collectionId));
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, album);
        return;
      }
      const prevScore = Number(prev.matchScore) || 0;
      const nextScore = Number(album.matchScore) || 0;
      if (nextScore !== prevScore) {
        if (nextScore > prevScore) byKey.set(key, album);
        return;
      }
      const prevNoise = isNoisyItunesRelease(prev.collectionName) ? 1 : 0;
      const nextNoise = isNoisyItunesRelease(album.collectionName) ? 1 : 0;
      if (nextNoise !== prevNoise) {
        if (nextNoise < prevNoise) byKey.set(key, album);
        return;
      }
      const prevDate = Date.parse(prev.releaseDate || "") || 0;
      const nextDate = Date.parse(album.releaseDate || "") || 0;
      if (nextDate >= prevDate) byKey.set(key, album);
    });
    return Array.from(byKey.values());
  }

  function rowToAlbum(row, groupName) {
    if (!row) return null;
    const isAlbum = row.collectionType === "Album" || row.wrapperType === "collection";
    if (!isAlbum) return null;
    const artwork = toHighResArtwork(row.artworkUrl100 || row.artworkUrl60 || "");
    if (!artwork) return null;
    const album = {
      collectionId: String(row.collectionId || ""),
      collectionName: String(row.collectionName || "").trim(),
      artistName: String(row.artistName || "").trim(),
      releaseDate: String(row.releaseDate || ""),
      artworkUrl100: String(row.artworkUrl100 || ""),
      artworkUrl: artwork,
      primaryGenreName: String(row.primaryGenreName || "")
    };
    if (!album.collectionId || !album.collectionName) return null;
    const local = matchLocalAlbum(album, groupName);
    album.localAlbumId = local ? local.id : ("itunes_" + album.collectionId);
    album.localAlbumName = local ? local.name : album.collectionName;
    album.matchScore = local ? local.score : 0;
    return album;
  }

  function normalizeItunesResults(results, groupName) {
    const preferred = [];
    const others = [];
    (Array.isArray(results) ? results : []).forEach((row) => {
      const album = rowToAlbum(row, groupName);
      if (!album) return;
      // Drop remix/karaoke/sped-up noise from selectable options.
      if (isNoisyItunesRelease(album.collectionName) && !(Number(album.matchScore) >= 70)) return;
      if (artistMatchesGroup(album.artistName, groupName)) preferred.push(album);
      else others.push(album);
    });
    // 厳格フィルタで 0 件なら API 上位をそのままフォールバック（ノイズは除外済み）
    const source = preferred.length ? preferred : others.filter((album) => !isNoisyItunesRelease(album.collectionName));
    const merged = dedupeAlbums(source);
    merged.sort((a, b) => {
      const aLocal = a.localAlbumId && !String(a.localAlbumId).startsWith("itunes_") ? 1 : 0;
      const bLocal = b.localAlbumId && !String(b.localAlbumId).startsWith("itunes_") ? 1 : 0;
      if (bLocal !== aLocal) return bLocal - aLocal;
      const ad = Date.parse(a.releaseDate || "") || 0;
      const bd = Date.parse(b.releaseDate || "") || 0;
      if (bd !== ad) return bd - ad;
      return String(a.localAlbumName || a.collectionName).localeCompare(String(b.localAlbumName || b.collectionName));
    });
    return merged;
  }

  function peekCachedAlbums(groupName) {
    const group = String(groupName || "").trim();
    if (!group) return null;
    if (memoryCache.has(group)) {
      const cached = memoryCache.get(group);
      return Array.isArray(cached) && cached.length ? cached : null;
    }
    const cached = readLocalCache(group);
    // 空配列キャッシュは「未取得」扱い（以前の失敗を引きずらない）
    if (cached && cached.length) {
      memoryCache.set(group, cached);
      return cached;
    }
    return null;
  }

  async function requestItunesSearch(term) {
    const url = "https://itunes.apple.com/search?term=" + encodeURIComponent(term) +
      "&entity=album&country=JP&limit=30";
    const res = await fetch(url, { cache: "no-store", credentials: "omit" });
    if (!res.ok) throw new Error("iTunes HTTP " + res.status);
    return res.json();
  }

  async function fetchItunesAlbums(groupName, options) {
    const group = window.normalizeKpopGroup?.(groupName) || String(groupName || "").trim();
    // グループ未選択・全体表示では iTunes へ一切リクエストしない
    if (!group || group === "すべて" || group === "その他 K-POP") return [];
    const force = !!(options && options.force);
    if (!force) {
      const cached = peekCachedAlbums(group);
      if (cached) return cached;
    }
    if (inflight.has(group)) return inflight.get(group);
    const request = (async () => {
      const terms = searchTermsForGroup(group);
      let albums = [];
      let lastError = null;
      for (const term of terms) {
        try {
          const data = await requestItunesSearch(term);
          albums = normalizeItunesResults(data && data.results, group);
          if (albums.length) break;
          // フィルタ 0 件でも raw 上位を確保
          const raw = dedupeAlbums((Array.isArray(data?.results) ? data.results : [])
            .map((row) => rowToAlbum(row, group))
            .filter(Boolean));
          if (raw.length) {
            albums = raw;
            break;
          }
        } catch (error) {
          lastError = error;
        }
      }
      if (!albums.length && lastError) throw lastError;
      memoryCache.set(group, albums);
      if (albums.length) writeLocalCache(group, albums);
      return albums;
    })().finally(() => inflight.delete(group));
    inflight.set(group, request);
    return request;
  }

  function getSelection(context) {
    return selections[context] || { key: "ALL", album: null };
  }

  function setSelection(context, key, album) {
    selections[context] = { key: key || "ALL", album: album || null };
    window.dispatchEvent(new CustomEvent("itunes-album-select", {
      detail: { context, key: selections[context].key, album: selections[context].album }
    }));
  }

  function albumKey(album) {
    if (!album) return "ALL";
    return String(album.localAlbumId || ("itunes_" + album.collectionId));
  }

  function themeFallback(groupName) {
    const seed = normalizeText(groupName) || "g";
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
    const hue = Math.abs(hash) % 360;
    return "linear-gradient(145deg, hsl(" + hue + " 72% 72%), hsl(" + ((hue + 40) % 360) + " 58% 48%))";
  }

  function skeletonHtml(count, hideArtwork) {
    const n = Math.max(4, count || 6);
    if (hideArtwork) {
      return Array.from({ length: n }).map(() =>
        '<div class="itunes-album-skel itunes-album-skel--text" aria-hidden="true"><div class="itunes-album-skel-label"></div></div>'
      ).join("");
    }
    return Array.from({ length: n }).map(() =>
      '<div class="itunes-album-skel" aria-hidden="true"><div class="itunes-album-skel-art"></div><div class="itunes-album-skel-label"></div></div>'
    ).join("");
  }

  function groupHeadingHtml(group) {
    if (!group || group === "すべて") return "";
    return '<div class="itunes-album-group-heading" aria-hidden="false"><span class="itunes-album-group-heading-label">GROUP</span><strong class="itunes-album-group-heading-name">' + escapeHtml(group) + "</strong></div>";
  }

  function renderRail(host, state) {
    if (!host) return;
    const group = state.group || "";
    const albums = (Array.isArray(state.albums) ? state.albums : [])
      .filter((album) => !isPlaceholderAlbumName(album.localAlbumName || album.collectionName || album.name));
    const selected = getSelection(state.context);
    const includeAll = state.includeAll !== false;
    const hideArtwork = !!state.hideArtwork;
    host.classList.toggle("itunes-album-host--text-only", hideArtwork);
    const heading = groupHeadingHtml(group);
    const items = [];
    if (includeAll) {
      items.push({
        key: "ALL",
        label: "すべて",
        artworkUrl: "",
        album: null,
        fallback: themeFallback(group)
      });
    }
    albums.forEach((album) => {
      items.push({
        key: albumKey(album),
        label: album.localAlbumName || album.collectionName,
        artworkUrl: album.artworkUrl,
        album,
        fallback: themeFallback(group)
      });
    });

    if (state.loading) {
      host.innerHTML = heading +
        '<div class="itunes-album-rail' + (hideArtwork ? " itunes-album-rail--text" : "") + '" role="list" aria-busy="true" aria-label="アルバム読み込み中">' +
        skeletonHtml(7, hideArtwork) +
        '<div class="itunes-album-loading-note" role="status">公式ジャケットを取得中…</div>' +
        "</div>";
      return;
    }

    if (state.error || (!albums.length && group && group !== "すべて")) {
      host.innerHTML = heading +
        '<div class="itunes-album-rail' + (hideArtwork ? " itunes-album-rail--text" : "") + '" role="list" aria-label="アルバム">' +
        (includeAll
          ? (hideArtwork
            ? '<button type="button" class="itunes-album-card itunes-album-card--text' + (selected.key === "ALL" ? " is-selected" : "") + '" data-itunes-key="ALL" aria-pressed="' + (selected.key === "ALL") + '"><span class="itunes-album-name">すべて</span></button>'
            : '<button type="button" class="itunes-album-card itunes-album-card--all' + (selected.key === "ALL" ? " is-selected" : "") + '" data-itunes-key="ALL" aria-pressed="' + (selected.key === "ALL") + '"><span class="itunes-album-art"><span class="itunes-album-fallback-glyph">ALL</span></span><span class="itunes-album-name">すべて</span></button>')
          : "") +
        '<div class="itunes-album-empty-note">' + escapeHtml(state.error ? "アルバムを取得できませんでした" : "公式アルバムが見つかりませんでした") + "</div>" +
        "</div>";
      return;
    }

    host.innerHTML = heading +
      '<div class="itunes-album-rail' + (hideArtwork ? " itunes-album-rail--text" : "") + '" role="list" aria-label="' + (hideArtwork ? "アルバム" : "アルバムジャケット") + '">' +
      items.map((item) => {
        const on = selected.key === item.key;
        if (hideArtwork) {
          return (
            '<button type="button" class="itunes-album-card itunes-album-card--text' + (on ? " is-selected" : "") + '" data-itunes-key="' + escapeHtml(item.key) + '" aria-pressed="' + on + '" title="' + escapeHtml(item.label) + '">' +
              '<span class="itunes-album-name">' + escapeHtml(item.label) + "</span>" +
            "</button>"
          );
        }
        // 画面表示用 img には crossOrigin を付けない（iTunes CDN の CORS 欠落下でも表示できるようにする）
        const art = item.artworkUrl
          ? '<img src="' + escapeHtml(item.artworkUrl) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" class="itunes-album-img" onerror="this.style.display=\'none\'">'
          : '<span class="itunes-album-fallback-glyph">' + (item.key === "ALL" ? "ALL" : "♪") + "</span>";
        return (
          '<button type="button" class="itunes-album-card' + (item.key === "ALL" ? " itunes-album-card--all" : "") + (on ? " is-selected" : "") + '" data-itunes-key="' + escapeHtml(item.key) + '" aria-pressed="' + on + '" title="' + escapeHtml(item.label) + '">' +
            '<span class="itunes-album-art"' + (item.key === "ALL" ? "" : ' style="background:' + escapeHtml(item.fallback) + '"') + ">" +
              art +
              (on ? '<span class="itunes-album-check" aria-hidden="true">✓</span>' : "") +
            "</span>" +
            '<span class="itunes-album-name">' + escapeHtml(item.label) + "</span>" +
          "</button>"
        );
      }).join("") +
      "</div>";
  }

  function albumsForPicker(albums, options) {
    const list = (Array.isArray(albums) ? albums : [])
      .filter((album) => album && !isPlaceholderAlbumName(album.localAlbumName || album.collectionName || album.name));
    // Text-only listing picker: prefer clean official releases, not every single.
    if (!(options && options.hideArtwork)) return list;
    const cacheKey = String((options && options.group) || "") + "|text|" + list.length + "|" +
      (list[0] && list[0].collectionId || "") + "|" + (list[list.length - 1] && list[list.length - 1].collectionId || "");
    if (pickerCache.has(cacheKey)) return pickerCache.get(cacheKey);
    const hasLocal = list.some((album) => album && album.localAlbumId && !String(album.localAlbumId).startsWith("itunes_"));
    const filtered = list.filter((album) => {
      if (!album) return false;
      if (album.localAlbumId && !String(album.localAlbumId).startsWith("itunes_")) return true;
      const name = String(album.collectionName || "");
      if (/(?:^|[\s\-–—])Single\b/i.test(name)) return false;
      if (hasLocal && /compilation|various artists/i.test(name)) return false;
      return true;
    });
    // ローカル公式を優先したまま、最新リリース上位のみチップ化（DOM 肥大防止）
    const limited = filtered.length > POST_FORM_ALBUM_LIMIT
      ? filtered.slice(0, POST_FORM_ALBUM_LIMIT)
      : filtered;
    pickerCache.set(cacheKey, limited);
    return limited;
  }

  function railAlreadyMounted(host, group, hideArtwork) {
    if (!host || !group) return false;
    if (host.getAttribute("data-itunes-group") !== group) return false;
    if ((host.getAttribute("data-itunes-text") === "1") !== !!hideArtwork) return false;
    return !!host.querySelector(".itunes-album-rail:not([aria-busy='true'])");
  }

  async function mountAlbumJacketRail(hostOrId, options) {
    const host = typeof hostOrId === "string" ? document.getElementById(hostOrId) : hostOrId;
    if (!host) return null;
    const opts = options || {};
    const context = String(opts.context || host.id || "default");
    const group = window.normalizeKpopGroup?.(opts.group) || String(opts.group || "").trim();
    const prev = hosts.get(context) || {};
    const hideArtwork = !!opts.hideArtwork;
    hosts.set(context, { host, options: opts, group });

    if (!group || group === "すべて") {
      host.classList.add("hidden");
      host.innerHTML = "";
      host.removeAttribute("data-itunes-group");
      host.removeAttribute("data-itunes-text");
      setSelection(context, "ALL", null);
      return [];
    }

    host.classList.remove("hidden");
    if (!selections[context] || prev.group !== group) {
      setSelection(context, "ALL", null);
    }

    // 同一グループで既に描画済みなら DOM も API も触らない（入力中の誤呼び出し耐性）
    if (prev.group === group && railAlreadyMounted(host, group, hideArtwork)) {
      const cachedAlbums = peekCachedAlbums(group) || [];
      const albums = albumsForPicker(cachedAlbums, { ...opts, group });
      if (typeof opts.onLoaded === "function") opts.onLoaded(albums, getSelection(context));
      return albums;
    }

    const railState = {
      context,
      group,
      includeAll: opts.includeAll,
      hideArtwork
    };

    // 有効キャッシュがあれば即表示。空/未取得ならその場で API 取得（スケルトン表示）
    const cachedAlbums = peekCachedAlbums(group);
    if (cachedAlbums && cachedAlbums.length) {
      const albums = albumsForPicker(cachedAlbums, { ...opts, group });
      renderRail(host, { ...railState, albums, loading: false });
      host.setAttribute("data-itunes-group", group);
      host.setAttribute("data-itunes-text", hideArtwork ? "1" : "0");
      if (typeof opts.onLoaded === "function") opts.onLoaded(albums, getSelection(context));
      return albums;
    }

    renderRail(host, { ...railState, albums: [], loading: true });

    try {
      // 未キャッシュ時のみ到達。取得後は Map + localStorage に乗り、次回は上の即時パスへ
      const fetched = await fetchItunesAlbums(group);
      const albums = albumsForPicker(fetched, { ...opts, group });
      const current = hosts.get(context);
      if (!current || current.host !== host) return albums;
      if ((window.normalizeKpopGroup?.(current.group) || current.group) !== group) return albums;
      renderRail(host, { ...railState, albums, loading: false, error: !albums.length });
      host.setAttribute("data-itunes-group", group);
      host.setAttribute("data-itunes-text", hideArtwork ? "1" : "0");
      if (typeof opts.onLoaded === "function") opts.onLoaded(albums, getSelection(context));
      return albums;
    } catch (error) {
      console.warn("iTunes album fetch failed:", error);
      const current = hosts.get(context);
      if (current && current.host === host) {
        renderRail(host, { ...railState, albums: [], loading: false, error: true });
      }
      if (typeof opts.onError === "function") opts.onError(error);
      return [];
    }
  }

  function bindHostClicks() {
    if (window.__itunesAlbumClickBound) return;
    window.__itunesAlbumClickBound = true;
    document.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-itunes-key]") : null;
      if (!button) return;
      const rail = button.closest(".itunes-album-rail");
      if (!rail) return;
      const host = rail.parentElement;
      if (!host) return;
      let context = "";
      hosts.forEach((entry, key) => {
        if (entry.host === host) context = key;
      });
      if (!context) context = host.id || "default";
      const key = button.getAttribute("data-itunes-key") || "ALL";
      const entry = hosts.get(context);
      const group = entry && entry.group;
      const opts = (entry && entry.options) || {};
      const albums = albumsForPicker((group && memoryCache.get(group)) || [], { ...opts, group });
      const album = key === "ALL" ? null : albums.find((item) => albumKey(item) === key) || null;
      setSelection(context, key, album);
      renderRail(host, {
        context,
        group,
        albums,
        loading: false,
        includeAll: opts.includeAll !== false,
        hideArtwork: !!opts.hideArtwork
      });
      if (entry && typeof entry.options.onSelect === "function") {
        entry.options.onSelect(getSelection(context));
      }
    }, true);
  }

  function albumMatchesCard(album, card) {
    if (!album || !card) return true;
    const localId = String(album.localAlbumId || "");
    const cardAlbumId = String(card.albumId || "");
    if (String(card.itunesCollectionId || "") && String(card.itunesCollectionId) === String(album.collectionId || "")) {
      return true;
    }
    // Mapped catalog albums (srm/ily/bomb/...): filter by albumId only.
    // Fuzzy name matching previously matched every card because aliases hit the iTunes title itself.
    if (localId && !localId.startsWith("itunes_")) {
      return !!cardAlbumId && cardAlbumId === localId;
    }
    const aliases = localId ? (LOCAL_ALBUM_ALIASES[localId] || []) : [];
    const names = [
      card.albumName,
      card.series,
      (window.ILLIT_CARD_ALBUMS || []).find((a) => a.id === cardAlbumId)?.name
    ].filter(Boolean);
    return names.some((name) => scoreNameMatch(album.collectionName, name, aliases) >= 70);
  }

  function albumMatchesPost(album, post) {
    if (!album || !post) return true;
    const localId = String(album.localAlbumId || "");
    if (String(post.itunesCollectionId || "") && String(post.itunesCollectionId) === String(album.collectionId || "")) {
      return true;
    }
    if (localId && !localId.startsWith("itunes_") && String(post.albumId || "") === localId) {
      return true;
    }
    const aliases = localId ? (LOCAL_ALBUM_ALIASES[localId] || []) : [];
    const names = [
      post.albumName,
      post.series,
      post.catalogCardName,
      post.give,
      post.want
    ].filter(Boolean);
    if (!names.length) return false;
    return names.some((name) => scoreNameMatch(album.collectionName, name, aliases) >= 70)
      || names.some((name) => normalizeText(name).includes(normalizeText(album.localAlbumName || album.collectionName)));
  }

  function isVisibleFormHost(el) {
    if (!el) return false;
    const modal = el.closest(".fixed, .modal-backdrop, [role='dialog'], #admin-content, #digital-binder-page, #post-modal");
    if (!modal) return true;
    return !modal.classList.contains("hidden") && modal.style.display !== "none";
  }

  function applyAlbumToForm(album) {
    if (!album) return;
    const albumSelect = document.getElementById("add-card-album");
    if (albumSelect && isVisibleFormHost(albumSelect)) {
      const localId = album.localAlbumId;
      if (localId && Array.from(albumSelect.options).some((opt) => opt.value === localId)) {
        albumSelect.value = localId;
      } else if (!String(localId || "").startsWith("itunes_")) {
        // keep current
      } else {
        let opt = Array.from(albumSelect.options).find((o) => o.value === localId);
        if (!opt) {
          opt = document.createElement("option");
          opt.value = localId;
          opt.textContent = album.collectionName;
          albumSelect.appendChild(opt);
        }
        albumSelect.value = localId;
      }
      try { window.refreshAddCardSuggestions?.(); } catch (_) {}
    }
    const localId = album.localAlbumId || ("itunes_" + album.collectionId);
    const adminContent = document.getElementById("admin-content");
    if (adminContent && isVisibleFormHost(adminContent)) {
      ["admin-new-card-album", "admin-zip-album", "admin-bulk-album"].forEach((id) => {
        const select = document.getElementById(id);
        if (!select) return;
        if (!Array.from(select.options).some((opt) => opt.value === localId)) {
          const opt = document.createElement("option");
          opt.value = localId;
          opt.textContent = album.collectionName || localId;
          select.appendChild(opt);
        }
        select.value = localId;
      });
      ["admin-new-card-album-name", "admin-zip-album-name", "admin-bulk-album-name"].forEach((id) => {
        const input = document.getElementById(id);
        if (input) input.value = album.collectionName || "";
      });
    }
    const give = document.getElementById("input-give");
    if (give && isVisibleFormHost(give) && !give.value.trim()) give.value = album.collectionName;
    const binderTitle = document.getElementById("digital-binder-card-title");
    if (binderTitle && isVisibleFormHost(binderTitle) && !binderTitle.value.trim()) {
      binderTitle.value = album.collectionName + " / ";
    }
    window.__selectedItunesAlbum = album;
  }

  bindHostClicks();

  window.MyBiasItunesAlbums = {
    fetchItunesAlbums,
    peekCachedAlbums,
    toHighResArtwork,
    mountAlbumJacketRail,
    getSelection,
    setSelection,
    albumKey,
    albumMatchesCard,
    albumMatchesPost,
    applyAlbumToForm,
    artistMatchesGroup,
    normalizeText,
    SELECTED_ACCENT
  };
  window.fetchItunesAlbums = fetchItunesAlbums;
  window.mountAlbumJacketRail = mountAlbumJacketRail;
  window.getItunesAlbumSelection = getSelection;
})();
