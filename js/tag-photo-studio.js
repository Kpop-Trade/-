(function () {
  "use strict";

  if (window.__tagPhotoStudioLoaded) return;
  window.__tagPhotoStudioLoaded = true;

  const EXPORT_WIDTH = 1200;
  const RATIOS = {
    "3:4": { w: 3, h: 4 },
    "1:1": { w: 1, h: 1 },
    "4:5": { w: 4, h: 5 }
  };
  const BG_PRESETS = ["#ffffff", "#111111", "#1c1c22", "#f8d7e4"];
  const FRAME_PRESETS = [
    { id: "none", label: "余白なし", gap: 0, radius: 0 },
    { id: "thin", label: "細め", gap: 2, radius: 0 },
    { id: "normal", label: "ふつう", gap: 6, radius: 4 },
    { id: "wide", label: "広め", gap: 14, radius: 12 }
  ];

  const state = {
    open: false,
    layoutId: "mosaic12",
    category: "all",
    ratio: "3:4",
    gap: 6,
    radius: 4,
    bg: "#ffffff",
    watermark: "",
    watermarkEnabled: true,
    watermarkOpacity: 28,
    label: "",
    labelStyle: "pill-black",
    library: [],
    slots: [],
    selected: 0,
    sheet: "",
    pickTarget: -1,
    drag: null
  };

  const imageCache = new Map();
  let modal = null;
  let canvas = null;
  let ctx = null;
  let fileInput = null;
  let renderQueued = 0;

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function toast(message, type) {
    if (typeof window.showToast === "function") window.showToast(message, type || "info");
  }

  function uid() {
    return "p" + Math.random().toString(36).slice(2, 10);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function ownedCount(status) {
    if (typeof status === "number" && status > 0) return Math.floor(status);
    if (status === "owned" || status === "trade") return 1;
    return 0;
  }

  function gridCells(cols, rows) {
    const cells = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        cells.push({ x: col / cols, y: row / rows, w: 1 / cols, h: 1 / rows });
      }
    }
    return cells;
  }

  function rowLayout(rowHeights, rows) {
    const cells = [];
    let y = 0;
    rows.forEach((widths, rowIndex) => {
      const h = rowHeights[rowIndex];
      let x = 0;
      widths.forEach((w) => {
        cells.push({ x, y, w, h });
        x += w;
      });
      y += h;
    });
    return cells;
  }

  const LAYOUTS = [
    {
      id: "mosaic12",
      name: "タグ画モザイク12",
      category: "tag",
      cells: rowLayout([0.22, 0.18, 0.18, 0.2, 0.22], [
        [1],
        [0.25, 0.25, 0.25, 0.25],
        [0.25, 0.25, 0.25, 0.25],
        [0.5, 0.5],
        [1]
      ])
    },
    {
      id: "oshi9",
      name: "推し中央9枚",
      category: "tag",
      cells: [
        { x: 0, y: 0, w: 0.28, h: 0.28 },
        { x: 0.28, y: 0, w: 0.44, h: 0.28 },
        { x: 0.72, y: 0, w: 0.28, h: 0.28 },
        { x: 0, y: 0.28, w: 0.28, h: 0.44 },
        { x: 0.28, y: 0.28, w: 0.44, h: 0.44 },
        { x: 0.72, y: 0.28, w: 0.28, h: 0.44 },
        { x: 0, y: 0.72, w: 0.28, h: 0.28 },
        { x: 0.28, y: 0.72, w: 0.44, h: 0.28 },
        { x: 0.72, y: 0.72, w: 0.28, h: 0.28 }
      ]
    },
    { id: "grid12", name: "たっぷり12枚", category: "tag", cells: gridCells(3, 4) },
    { id: "grid16", name: "超満載16枚", category: "tag", cells: gridCells(4, 4) },
    { id: "film10", name: "フィルム風10枚", category: "tag", cells: gridCells(2, 5), film: true },
    {
      id: "magazine6",
      name: "雑誌風6枚",
      category: "sns",
      cells: [
        { x: 0, y: 0, w: 0.62, h: 0.5 },
        { x: 0.62, y: 0, w: 0.38, h: 0.25 },
        { x: 0.62, y: 0.25, w: 0.38, h: 0.25 },
        { x: 0, y: 0.5, w: 0.38, h: 0.25 },
        { x: 0, y: 0.75, w: 0.38, h: 0.25 },
        { x: 0.38, y: 0.5, w: 0.62, h: 0.5 }
      ]
    },
    {
      id: "event8",
      name: "イベントまとめ8枚",
      category: "sns",
      cells: [
        { x: 0, y: 0, w: 0.62, h: 0.5 },
        { x: 0.62, y: 0, w: 0.38, h: 0.25 },
        { x: 0.62, y: 0.25, w: 0.38, h: 0.25 },
        { x: 0, y: 0.5, w: 1 / 3, h: 0.25 },
        { x: 1 / 3, y: 0.5, w: 1 / 3, h: 0.25 },
        { x: 2 / 3, y: 0.5, w: 1 / 3, h: 0.25 },
        { x: 0, y: 0.75, w: 0.5, h: 0.25 },
        { x: 0.5, y: 0.75, w: 0.5, h: 0.25 }
      ]
    },
    {
      id: "asym7",
      name: "非対称アート7枚",
      category: "sns",
      cells: [
        { x: 0, y: 0, w: 0.58, h: 0.42 },
        { x: 0.58, y: 0, w: 0.42, h: 0.22 },
        { x: 0.58, y: 0.22, w: 0.42, h: 0.36 },
        { x: 0, y: 0.42, w: 0.34, h: 0.28 },
        { x: 0.34, y: 0.42, w: 0.24, h: 0.28 },
        { x: 0, y: 0.7, w: 0.58, h: 0.3 },
        { x: 0.58, y: 0.58, w: 0.42, h: 0.42 }
      ]
    },
    {
      id: "zigzag7",
      name: "ジグザグ7枚",
      category: "sns",
      cells: [
        { x: 0, y: 0, w: 0.62, h: 0.24 },
        { x: 0.62, y: 0, w: 0.38, h: 0.24 },
        { x: 0, y: 0.24, w: 0.38, h: 0.24 },
        { x: 0.38, y: 0.24, w: 0.62, h: 0.24 },
        { x: 0, y: 0.48, w: 0.62, h: 0.24 },
        { x: 0.62, y: 0.48, w: 0.38, h: 0.24 },
        { x: 0, y: 0.72, w: 1, h: 0.28 }
      ]
    },
    { id: "sns9", name: "SNS王道9枚", category: "sns", cells: gridCells(3, 3) },
    {
      id: "topwide5",
      name: "上ワイド5枚",
      category: "simple",
      cells: rowLayout([0.42, 0.29, 0.29], [[1], [0.5, 0.5], [0.5, 0.5]])
    },
    {
      id: "bottomwide5",
      name: "下ワイド5枚",
      category: "simple",
      cells: rowLayout([0.29, 0.29, 0.42], [[0.5, 0.5], [0.5, 0.5], [1]])
    },
    {
      id: "lefthero4",
      name: "左ヒーロー4枚",
      category: "simple",
      cells: [
        { x: 0, y: 0, w: 0.62, h: 1 },
        { x: 0.62, y: 0, w: 0.38, h: 1 / 3 },
        { x: 0.62, y: 1 / 3, w: 0.38, h: 1 / 3 },
        { x: 0.62, y: 2 / 3, w: 0.38, h: 1 / 3 }
      ]
    },
    {
      id: "righthero4",
      name: "右ヒーロー4枚",
      category: "simple",
      cells: [
        { x: 0, y: 0, w: 0.38, h: 1 / 3 },
        { x: 0, y: 1 / 3, w: 0.38, h: 1 / 3 },
        { x: 0, y: 2 / 3, w: 0.38, h: 1 / 3 },
        { x: 0.38, y: 0, w: 0.62, h: 1 }
      ]
    },
    { id: "simple6", name: "シンプル6枚", category: "simple", cells: gridCells(2, 3) },
    { id: "classic4", name: "王道4枚", category: "simple", cells: gridCells(2, 2) },
    { id: "purikura4", name: "プリクラ風4枚", category: "simple", cells: gridCells(1, 4) },
    { id: "strip3", name: "縦3枚ストリップ", category: "simple", cells: gridCells(1, 3) },
    { id: "split2", name: "2分割", category: "simple", cells: gridCells(1, 2) },
    { id: "split3", name: "3分割", category: "simple", cells: gridCells(3, 1) },
    {
      id: "slash3",
      name: "斜めスラッシュ3枚",
      category: "design",
      kind: "slash",
      cells: [
        { poly: [[0, 0], [0.42, 0], [0.22, 1], [0, 1]] },
        { poly: [[0.42, 0], [0.72, 0], [0.52, 1], [0.22, 1]] },
        { poly: [[0.72, 0], [1, 0], [1, 1], [0.52, 1]] }
      ]
    },
    {
      id: "polaroid6",
      name: "斜めポラロイド6枚",
      category: "design",
      kind: "polaroid",
      cells: [
        { x: 0.06, y: 0.05, w: 0.4, h: 0.38, rot: -12 },
        { x: 0.5, y: 0.08, w: 0.42, h: 0.36, rot: 9 },
        { x: 0.08, y: 0.34, w: 0.4, h: 0.36, rot: 7 },
        { x: 0.5, y: 0.36, w: 0.4, h: 0.38, rot: -8 },
        { x: 0.1, y: 0.62, w: 0.38, h: 0.34, rot: -5 },
        { x: 0.5, y: 0.62, w: 0.4, h: 0.34, rot: 11 }
      ]
    },
    {
      id: "tiltfilm9",
      name: "斜めフィルム9枚",
      category: "design",
      kind: "tilt",
      tilt: -11,
      cells: gridCells(3, 3)
    }
  ];

  const CATEGORIES = [
    { id: "all", label: "すべて" },
    { id: "tag", label: "タグ画" },
    { id: "sns", label: "雑誌・SNS" },
    { id: "simple", label: "シンプル" },
    { id: "design", label: "デザイン" }
  ];

  function currentLayout() {
    return LAYOUTS.find((layout) => layout.id === state.layoutId) || LAYOUTS[0];
  }

  function ratioSize() {
    const ratio = RATIOS[state.ratio] || RATIOS["3:4"];
    return { width: EXPORT_WIDTH, height: Math.round(EXPORT_WIDTH * ratio.h / ratio.w) };
  }

  function emptySlot() {
    return { photoId: "", zoom: 1, panX: 0, panY: 0 };
  }

  function ensureSlots() {
    const count = currentLayout().cells.length;
    const next = state.slots.slice(0, count);
    while (next.length < count) next.push(emptySlot());
    state.slots = next;
    if (state.selected >= count) state.selected = 0;
  }

  function photoById(id) {
    return state.library.find((item) => item.id === id) || null;
  }

  function defaultWatermark() {
    const data = window.userData || {};
    const profile = data.profile || {};
    const raw = profile.xUsername || profile.twitter || profile.xId || data.xUsername || data.xId || "";
    const handle = String(raw || "").trim().replace(/^@+/, "");
    return handle ? "@" + handle : "";
  }

  function collectCollectionPhotos() {
    const data = window.userData || {};
    const cards = data.myCards || {};
    const detailsMap = data.myCardDetails || {};
    const items = [];
    Object.keys(cards).forEach((cardId) => {
      if (ownedCount(cards[cardId]) <= 0) return;
      const details = detailsMap[cardId] || {};
      const found = typeof window.findCardById === "function" ? window.findCardById(cardId) : null;
      const card = found?.card || {};
      const photo = [
        typeof window.getCardPhoto === "function" ? window.getCardPhoto(cardId) : "",
        details.image, details.photo, details.cleanPhoto, details.imageUrl, details.cardImage,
        details.personalPhoto, details.photoUrl,
        card.image, card.photo, card.cleanPhoto, card.imageUrl, card.cardImage, card.photoUrl,
        typeof window.resolvePhotocardImageUrl === "function" ? window.resolvePhotocardImageUrl(cardId) : ""
      ].find((value) => typeof value === "string" && value.trim());
      if (!photo) return;
      const src = typeof window.coercePhotocardUrl === "function" ? window.coercePhotocardUrl(photo) : photo;
      if (!src) return;
      items.push({
        id: "card:" + cardId,
        src,
        name: String(details.name || card.name || card.member || "トレカ").trim()
      });
    });
    (Array.isArray(data.customCards) ? data.customCards : []).forEach((card) => {
      if (!card) return;
      const src = typeof window.coercePhotocardUrl === "function"
        ? window.coercePhotocardUrl(card.image || card.photo || card.imageUrl || card.photoUrl || "")
        : String(card.image || card.photo || card.imageUrl || "");
      if (!src) return;
      items.push({
        id: "custom:" + String(card.id || src),
        src,
        name: String(card.name || card.member || "登録トレカ")
      });
    });
    const seen = new Set();
    return items.filter((item) => {
      const key = item.src;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function loadImage(src) {
    if (imageCache.has(src)) return imageCache.get(src);
    const pending = new Promise((resolve, reject) => {
      const start = (url, revoke, useCors) => {
        const img = new Image();
        img.decoding = "async";
        if (useCors && !/^data:|^blob:/i.test(url)) img.crossOrigin = "anonymous";
        img.onload = () => {
          if (revoke) URL.revokeObjectURL(url);
          resolve(img);
        };
        img.onerror = () => {
          if (useCors) {
            start(url, revoke, false);
            return;
          }
          if (revoke) URL.revokeObjectURL(url);
          reject(new Error("画像を読み込めませんでした"));
        };
        img.src = url;
      };
      if (/^https?:\/\//i.test(src) && !src.startsWith(location.origin)) {
        fetch(src, { mode: "cors", credentials: "omit" })
          .then((response) => {
            if (!response.ok) throw new Error("fetch failed");
            return response.blob();
          })
          .then((blob) => start(URL.createObjectURL(blob), true, false))
          .catch(() => start(src, false, true));
        return;
      }
      start(src, false, true);
    });
    imageCache.set(src, pending);
    return pending;
  }

  async function addLibraryItem(item) {
    const existing = state.library.find((photo) => photo.src === item.src);
    if (existing) return existing;
    const photo = { id: item.id || uid(), src: item.src, name: item.name || "写真", image: null };
    state.library.push(photo);
    try {
      photo.image = await loadImage(item.src);
    } catch (_) {
      photo.image = null;
    }
    return photo;
  }

  function fillEmptySlots() {
    const used = new Set(state.slots.map((slot) => slot.photoId).filter(Boolean));
    state.library.forEach((photo) => {
      if (used.has(photo.id)) return;
      const empty = state.slots.find((slot) => !slot.photoId);
      if (!empty) return;
      empty.photoId = photo.id;
      used.add(photo.id);
    });
  }

  function roundRect(context, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
    context.beginPath();
    if (radius <= 0) {
      context.rect(x, y, w, h);
      return;
    }
    context.moveTo(x + radius, y);
    context.arcTo(x + w, y, x + w, y + h, radius);
    context.arcTo(x + w, y + h, x, y + h, radius);
    context.arcTo(x, y + h, x, y, radius);
    context.arcTo(x, y, x + w, y, radius);
    context.closePath();
  }

  function slotHasImage(slot) {
    const photo = slot && slot.photoId ? photoById(slot.photoId) : null;
    return Boolean(photo && photo.image);
  }

  function parseRgb(color) {
    const raw = String(color || "").trim();
    const hex = raw.charAt(0) === "#" ? raw.slice(1) : raw;
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return [
        parseInt(hex.charAt(0) + hex.charAt(0), 16),
        parseInt(hex.charAt(1) + hex.charAt(1), 16),
        parseInt(hex.charAt(2) + hex.charAt(2), 16)
      ];
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16)
      ];
    }
    return [255, 255, 255];
  }

  function emptySlotTheme() {
    const rgb = parseRgb(state.bg || "#ffffff");
    const dark = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 140;
    return dark
      ? { fill: "#27272a", stroke: "#a1a1aa", text: "#d4d4d8" }
      : { fill: "#e4e4e7", stroke: "#a1a1aa", text: "#52525b" };
  }

  function emptySlotLineWidth(canvasWidth) {
    return Math.max(2, Math.round(canvasWidth / 600));
  }

  function drawEmptySlotLabel(context, box, index, canvasWidth) {
    const theme = emptySlotTheme();
    const minSide = Math.min(box.w, box.h);
    const size = Math.max(12, minSide * 0.16);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    context.save();
    context.fillStyle = theme.text;
    context.textAlign = "center";
    context.textBaseline = "middle";
    if (minSide > canvasWidth * 0.07) {
      context.font = "700 " + Math.round(size * 1.2) + "px 'Noto Sans JP', sans-serif";
      context.fillText("+", cx, cy - size * 0.42);
      context.font = "700 " + Math.round(size * 0.7) + "px 'Noto Sans JP', sans-serif";
      context.fillText("写真 " + (index + 1), cx, cy + size * 0.58);
    } else {
      context.font = "700 " + Math.round(size) + "px 'Noto Sans JP', sans-serif";
      context.fillText(String(index + 1), cx, cy);
    }
    context.restore();
  }

  function drawCover(context, image, x, y, w, h, zoom, panX, panY) {
    if (!image) return;
    const scale = Math.max(w / image.width, h / image.height) * zoom;
    const dw = image.width * scale;
    const dh = image.height * scale;
    const extraX = Math.max(0, dw - w);
    const extraY = Math.max(0, dh - h);
    const dx = x - extraX / 2 + panX * extraX / 2;
    const dy = y - extraY / 2 + panY * extraY / 2;
    context.drawImage(image, dx, dy, dw, dh);
  }

  function cellRect(cell, width, height, gap) {
    const inset = gap / 2;
    return {
      x: cell.x * width + inset,
      y: cell.y * height + inset,
      w: Math.max(1, cell.w * width - gap),
      h: Math.max(1, cell.h * height - gap)
    };
  }

  function polyPoints(cell, width, height, gap) {
    const cx = cell.poly.reduce((sum, point) => sum + point[0], 0) / cell.poly.length;
    const cy = cell.poly.reduce((sum, point) => sum + point[1], 0) / cell.poly.length;
    const shrink = gap > 0 ? Math.min(0.08, gap / Math.min(width, height) * 1.4) : 0;
    return cell.poly.map((point) => [
      (point[0] + (cx - point[0]) * shrink) * width,
      (point[1] + (cy - point[1]) * shrink) * height
    ]);
  }

  function boundsOf(points) {
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  function pointInPoly(x, y, points) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
      const xi = points[i][0];
      const yi = points[i][1];
      const xj = points[j][0];
      const yj = points[j][1];
      const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-6) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function rotatePoint(x, y, cx, cy, deg) {
    const rad = deg * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = x - cx;
    const dy = y - cy;
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  }

  function drawWatermark(context, width, height) {
    if (!state.watermarkEnabled) return;
    const text = String(state.watermark || "").trim();
    const opacity = clamp(Number(state.watermarkOpacity) || 0, 0, 80) / 100;
    if (!text || opacity <= 0) return;
    context.save();
    context.globalAlpha = opacity;
    context.fillStyle = "#ffffff";
    context.strokeStyle = "rgba(0,0,0,.35)";
    context.lineWidth = Math.max(1, width / 600);
    context.font = "700 " + Math.round(width * 0.038) + "px 'Noto Sans JP', sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.translate(width / 2, height / 2);
    context.rotate(-Math.PI / 6);
    const stepX = Math.max(160, context.measureText(text).width + width * 0.08);
    const stepY = Math.max(90, width * 0.12);
    for (let y = -height; y <= height; y += stepY) {
      for (let x = -width; x <= width; x += stepX) {
        context.strokeText(text, x, y);
        context.fillText(text, x, y);
      }
    }
    context.restore();
  }

  function drawLabel(context, width, height) {
    const text = String(state.label || "").trim();
    if (!text) return;
    context.save();
    context.font = "800 " + Math.round(width * 0.042) + "px 'Noto Sans JP', sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    if (state.labelStyle === "bar") {
      const barH = Math.round(height * 0.09);
      context.fillStyle = "rgba(0,0,0,.62)";
      context.fillRect(0, height - barH, width, barH);
      context.fillStyle = "#ffffff";
      context.fillText(text, width / 2, height - barH / 2, width * 0.9);
    } else {
      const padX = width * 0.04;
      const metrics = context.measureText(text);
      const pillW = Math.min(width * 0.86, metrics.width + padX * 2);
      const pillH = Math.round(width * 0.09);
      const x = (width - pillW) / 2;
      const y = (height - pillH) / 2;
      const dark = state.labelStyle !== "pill-white";
      context.fillStyle = dark ? "rgba(0,0,0,.78)" : "rgba(255,255,255,.9)";
      roundRect(context, x, y, pillW, pillH, pillH / 2);
      context.fill();
      context.fillStyle = dark ? "#ffffff" : "#111111";
      context.fillText(text, width / 2, height / 2, pillW - padX);
    }
    context.restore();
  }

  function drawFilmHoles(context, width, height) {
    context.save();
    context.fillStyle = "rgba(0,0,0,.55)";
    const holeW = width * 0.035;
    const holeH = height * 0.018;
    for (let i = 0; i < 10; i += 1) {
      const y = height * (0.04 + i * 0.095);
      context.fillRect(width * 0.015, y, holeW, holeH);
      context.fillRect(width - width * 0.015 - holeW, y, holeW, holeH);
    }
    context.restore();
  }

  function drawSlotContent(context, slot, box) {
    const photo = slot.photoId ? photoById(slot.photoId) : null;
    if (!photo || !photo.image) return;
    context.save();
    context.clip();
    drawCover(context, photo.image, box.x, box.y, box.w, box.h, slot.zoom || 1, slot.panX || 0, slot.panY || 0);
    context.restore();
  }

  function drawEmptySlotFill(context, box) {
    const theme = emptySlotTheme();
    context.save();
    context.clip();
    context.fillStyle = theme.fill;
    context.fillRect(box.x, box.y, box.w, box.h);
    context.restore();
  }

  function strokeEmptySlot(context, canvasWidth) {
    const theme = emptySlotTheme();
    context.save();
    context.strokeStyle = theme.stroke;
    context.lineWidth = emptySlotLineWidth(canvasWidth);
    context.setLineDash([Math.max(6, canvasWidth / 150), Math.max(4, canvasWidth / 220)]);
    context.stroke();
    context.restore();
  }

  function strokeSelectedSlot(context, canvasWidth) {
    context.save();
    context.strokeStyle = "#ec4899";
    context.lineWidth = Math.max(3, canvasWidth / 280);
    context.setLineDash([]);
    context.stroke();
    context.restore();
  }

  function renderTo(context, width, height, options) {
    const layout = currentLayout();
    const gap = Math.max(0, Number(state.gap) || 0) * (width / 390);
    const radius = Math.max(0, Number(state.radius) || 0) * (width / 390);
    context.clearRect(0, 0, width, height);
    context.fillStyle = state.bg || "#ffffff";
    context.fillRect(0, 0, width, height);

    const selected = options && options.highlight ? state.selected : -1;

    if (layout.kind === "tilt") {
      context.save();
      context.translate(width / 2, height / 2);
      context.rotate((layout.tilt || -11) * Math.PI / 180);
      context.scale(0.86, 0.86);
      context.translate(-width / 2, -height / 2);
    }

    layout.cells.forEach((cell, index) => {
      const slot = state.slots[index] || emptySlot();
      const empty = !slotHasImage(slot);
      if (layout.kind === "slash") {
        const points = polyPoints(cell, width, height, gap);
        const box = boundsOf(points);
        const traceSlash = () => {
          context.beginPath();
          points.forEach((point, pointIndex) => {
            if (pointIndex === 0) context.moveTo(point[0], point[1]);
            else context.lineTo(point[0], point[1]);
          });
          context.closePath();
        };
        context.save();
        traceSlash();
        if (empty) {
          drawEmptySlotFill(context, box);
          traceSlash();
          strokeEmptySlot(context, width);
          drawEmptySlotLabel(context, box, index, width);
        } else {
          drawSlotContent(context, slot, box);
        }
        if (selected === index) {
          traceSlash();
          strokeSelectedSlot(context, width);
        }
        context.restore();
        return;
      }

      if (layout.kind === "polaroid") {
        const box = cellRect(cell, width, height, Math.max(gap, 8 * width / 390));
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        context.save();
        context.translate(cx, cy);
        context.rotate((cell.rot || 0) * Math.PI / 180);
        context.shadowColor = "rgba(0,0,0,.28)";
        context.shadowBlur = width * 0.02;
        context.shadowOffsetY = width * 0.008;
        context.fillStyle = "#ffffff";
        roundRect(context, -box.w / 2, -box.h / 2, box.w, box.h, Math.max(4, radius * 0.4));
        context.fill();
        context.shadowColor = "transparent";
        const pad = box.w * 0.07;
        const photoBox = {
          x: -box.w / 2 + pad,
          y: -box.h / 2 + pad,
          w: box.w - pad * 2,
          h: box.h - pad * 2.4
        };
        context.save();
        roundRect(context, photoBox.x, photoBox.y, photoBox.w, photoBox.h, Math.max(0, radius * 0.3));
        if (empty) {
          drawEmptySlotFill(context, photoBox);
          roundRect(context, photoBox.x, photoBox.y, photoBox.w, photoBox.h, Math.max(0, radius * 0.3));
          strokeEmptySlot(context, width);
          drawEmptySlotLabel(context, photoBox, index, width);
        } else {
          drawSlotContent(context, slot, photoBox);
        }
        context.restore();
        if (empty) {
          roundRect(context, -box.w / 2, -box.h / 2, box.w, box.h, Math.max(4, radius * 0.4));
          strokeEmptySlot(context, width);
        }
        if (selected === index) {
          roundRect(context, -box.w / 2, -box.h / 2, box.w, box.h, Math.max(4, radius * 0.4));
          strokeSelectedSlot(context, width);
        }
        context.restore();
        return;
      }

      const box = cellRect(cell, width, height, gap);
      context.save();
      roundRect(context, box.x, box.y, box.w, box.h, radius);
      if (empty) {
        drawEmptySlotFill(context, box);
        roundRect(context, box.x, box.y, box.w, box.h, radius);
        strokeEmptySlot(context, width);
        drawEmptySlotLabel(context, box, index, width);
      } else {
        drawSlotContent(context, slot, box);
      }
      if (selected === index) {
        roundRect(context, box.x, box.y, box.w, box.h, radius);
        strokeSelectedSlot(context, width);
      }
      context.restore();
    });

    if (layout.kind === "tilt") context.restore();
    if (layout.film) drawFilmHoles(context, width, height);
    drawWatermark(context, width, height);
    drawLabel(context, width, height);
  }

  function queueRender() {
    if (renderQueued) return;
    renderQueued = requestAnimationFrame(() => {
      renderQueued = 0;
      paintPreview();
    });
  }

  function paintPreview() {
    if (!canvas || !ctx) return;
    const size = ratioSize();
    if (canvas.width !== size.width || canvas.height !== size.height) {
      canvas.width = size.width;
      canvas.height = size.height;
    }
    renderTo(ctx, size.width, size.height, { highlight: true });
    const stage = modal?.querySelector(".tps-preview-stage");
    if (stage) stage.style.aspectRatio = size.width + " / " + size.height;
  }

  function hitTest(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const size = ratioSize();
    let x = (clientX - rect.left) / rect.width * size.width;
    let y = (clientY - rect.top) / rect.height * size.height;
    const layout = currentLayout();
    const gap = Math.max(0, Number(state.gap) || 0) * (size.width / 390);
    if (layout.kind === "tilt") {
      const rotated = rotatePoint(x, y, size.width / 2, size.height / 2, -(layout.tilt || -11));
      x = size.width / 2 + (rotated.x - size.width / 2) / 0.86;
      y = size.height / 2 + (rotated.y - size.height / 2) / 0.86;
    }
    for (let index = layout.cells.length - 1; index >= 0; index -= 1) {
      const cell = layout.cells[index];
      if (layout.kind === "slash") {
        if (pointInPoly(x, y, polyPoints(cell, size.width, size.height, gap))) return index;
        continue;
      }
      if (layout.kind === "polaroid") {
        const box = cellRect(cell, size.width, size.height, Math.max(gap, 8 * size.width / 390));
        const local = rotatePoint(x, y, box.x + box.w / 2, box.y + box.h / 2, -(cell.rot || 0));
        if (local.x >= box.x && local.x <= box.x + box.w && local.y >= box.y && local.y <= box.y + box.h) return index;
        continue;
      }
      const box = cellRect(cell, size.width, size.height, gap);
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return index;
    }
    return -1;
  }

  function layoutThumb(layout) {
    const shapes = layout.cells.map((cell) => {
      if (cell.poly) {
        const points = cell.poly.map((point) => (point[0] * 36) + "," + (point[1] * 48)).join(" ");
        return `<polygon points="${points}" fill="#f9a8d4" />`;
      }
      const x = (cell.x || 0) * 36;
      const y = (cell.y || 0) * 48;
      const w = (cell.w || 0.2) * 36;
      const h = (cell.h || 0.2) * 48;
      const rot = cell.rot ? ` transform="rotate(${cell.rot} ${x + w / 2} ${y + h / 2})"` : "";
      return `<rect x="${x + 1}" y="${y + 1}" width="${Math.max(2, w - 2)}" height="${Math.max(2, h - 2)}" rx="1.5" fill="#f9a8d4"${rot} />`;
    }).join("");
    const tilt = layout.kind === "tilt" ? ` transform="rotate(${layout.tilt || -11} 18 24)"` : "";
    return `<svg viewBox="0 0 36 48" aria-hidden="true"><rect width="36" height="48" rx="4" fill="#27272a"/><g${tilt}>${shapes}</g></svg>`;
  }

  function selectedSlot() {
    if (!state.slots[state.selected]) state.slots[state.selected] = emptySlot();
    return state.slots[state.selected];
  }

  function syncAdjustPanel() {
    if (!modal) return;
    const panel = modal.querySelector(".tps-adjust");
    const slot = selectedSlot();
    const photo = slot.photoId ? photoById(slot.photoId) : null;
    panel.classList.toggle("is-open", state.selected >= 0);
    modal.querySelector("[data-tps-selected-label]").textContent = photo
      ? "枠 " + (state.selected + 1) + " を調整中"
      : "枠 " + (state.selected + 1) + " は空です。写真を入れてください";
    modal.querySelector("[data-tps-zoom]").value = String(Math.round((slot.zoom || 1) * 100));
    modal.querySelector("[data-tps-zoom-val]").textContent = Math.round((slot.zoom || 1) * 100) + "%";
    modal.querySelector("[data-tps-panx]").value = String(Math.round((slot.panX || 0) * 100));
    modal.querySelector("[data-tps-pany]").value = String(Math.round((slot.panY || 0) * 100));
  }

  function syncChrome() {
    if (!modal) return;
    modal.querySelectorAll("[data-tps-ratio]").forEach((button) => {
      button.classList.toggle("is-on", button.getAttribute("data-tps-ratio") === state.ratio);
    });
    modal.querySelectorAll("[data-tps-cat]").forEach((button) => {
      button.classList.toggle("is-on", button.getAttribute("data-tps-cat") === state.category);
    });
    modal.querySelector("[data-tps-gap]").value = String(state.gap);
    modal.querySelector("[data-tps-gap-val]").textContent = state.gap + "px";
    modal.querySelector("[data-tps-radius]").value = String(state.radius);
    modal.querySelector("[data-tps-radius-val]").textContent = state.radius + "px";
    modal.querySelectorAll(".tps-presets button").forEach((button) => {
      const preset = FRAME_PRESETS.find((item) => item.id === button.getAttribute("data-tps-preset"));
      button.classList.toggle("is-on", Boolean(preset && preset.gap === state.gap && preset.radius === state.radius));
    });
    modal.querySelectorAll(".tps-swatch").forEach((button) => {
      button.classList.toggle("is-on", button.getAttribute("data-bg") === state.bg);
    });
    modal.querySelector("[data-tps-bg]").value = state.bg;
    modal.querySelector("[data-tps-watermark]").value = state.watermark;
    modal.querySelector("[data-tps-wm-opacity]").value = String(state.watermarkOpacity);
    modal.querySelector("[data-tps-wm-val]").textContent = state.watermarkOpacity + "%";
    syncWatermarkControls();
    modal.querySelector("[data-tps-label]").value = state.label;
    modal.querySelector("[data-tps-label-style]").value = state.labelStyle;
    renderLayoutButtons();
    syncAdjustPanel();
  }

  function syncWatermarkControls() {
    if (!modal) return;
    const enabled = Boolean(state.watermarkEnabled);
    const toggle = modal.querySelector("[data-tps-wm-toggle]");
    const fields = modal.querySelector("[data-tps-wm-fields]");
    const input = modal.querySelector("[data-tps-watermark]");
    const slider = modal.querySelector("[data-tps-wm-opacity]");
    if (toggle) {
      toggle.classList.toggle("is-on", enabled);
      toggle.setAttribute("aria-pressed", enabled ? "true" : "false");
      toggle.textContent = enabled ? "透かし ON" : "透かし OFF";
    }
    if (fields) fields.classList.toggle("is-off", !enabled);
    if (input) input.disabled = !enabled;
    if (slider) slider.disabled = !enabled;
  }

  function openPhotoPicker(targetIndex, multiple) {
    state.pickTarget = typeof targetIndex === "number" ? targetIndex : -1;
    if (multiple) fileInput.setAttribute("multiple", "multiple");
    else fileInput.removeAttribute("multiple");
    fileInput.click();
    if (!multiple) fileInput.setAttribute("multiple", "multiple");
  }

  function renderLayoutButtons() {
    const host = modal.querySelector("[data-tps-layouts]");
    const layouts = LAYOUTS.filter((layout) => state.category === "all" || layout.category === state.category);
    host.innerHTML = layouts.map((layout) => `
      <button type="button" class="tps-layout${layout.id === state.layoutId ? " is-on" : ""}" data-tps-layout="${layout.id}">
        ${layoutThumb(layout)}
        <span>${escapeHtml(layout.name)}</span>
      </button>
    `).join("");
  }

  function renderCollectionSheet() {
    const grid = modal.querySelector("[data-tps-collection-grid]");
    const items = collectCollectionPhotos();
    if (!items.length) {
      grid.innerHTML = '<p class="tps-empty">コレクションに使える写真がまだありません。上のボタンから写真を追加できます。</p>';
      return;
    }
    grid.innerHTML = items.map((item) => `
      <button type="button" class="tps-pick" data-tps-pick-src="${escapeHtml(item.src)}" data-tps-pick-name="${escapeHtml(item.name)}">
        <img src="${escapeHtml(item.src)}" alt="" loading="lazy">
      </button>
    `).join("");
  }

  function openSheet(name, targetIndex) {
    state.sheet = name;
    state.pickTarget = typeof targetIndex === "number" ? targetIndex : state.selected;
    modal.querySelector("[data-tps-sheet]").classList.toggle("is-open", name === "collection");
    if (name === "collection") renderCollectionSheet();
  }

  function closeSheet() {
    state.sheet = "";
    modal.querySelector("[data-tps-sheet]").classList.remove("is-open");
  }

  async function assignPhoto(src, name, targetIndex) {
    const photo = await addLibraryItem({ src, name });
    const index = targetIndex >= 0 ? targetIndex : state.selected;
    if (state.slots[index]) {
      state.slots[index].photoId = photo.id;
      state.slots[index].zoom = 1;
      state.slots[index].panX = 0;
      state.slots[index].panY = 0;
    }
    fillEmptySlots();
    closeSheet();
    syncAdjustPanel();
    queueRender();
  }

  async function addFiles(fileList, targetIndex) {
    const files = Array.from(fileList || []).filter((file) => file && /^image\//.test(file.type));
    if (!files.length) return;
    let first = true;
    for (const file of files) {
      const src = URL.createObjectURL(file);
      if (first && typeof targetIndex === "number" && targetIndex >= 0) {
        await assignPhoto(src, file.name, targetIndex);
        first = false;
      } else {
        await addLibraryItem({ src, name: file.name });
      }
    }
    fillEmptySlots();
    syncAdjustPanel();
    queueRender();
    toast(files.length + "枚の写真を追加しました", "success");
  }

  function shuffleSlots() {
    const filled = state.slots.filter((slot) => slot.photoId).map((slot) => ({ ...slot }));
    for (let i = filled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [filled[i], filled[j]] = [filled[j], filled[i]];
    }
    let cursor = 0;
    state.slots = state.slots.map((slot) => {
      if (!slot.photoId) return slot;
      const next = filled[cursor];
      cursor += 1;
      return next;
    });
    queueRender();
    toast("配置をシャッフルしました", "success");
  }

  function setLayout(id) {
    state.layoutId = id;
    ensureSlots();
    fillEmptySlots();
    syncChrome();
    queueRender();
  }

  async function exportPng() {
    const size = ratioSize();
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = size.width;
    exportCanvas.height = size.height;
    const exportCtx = exportCanvas.getContext("2d");
    renderTo(exportCtx, size.width, size.height, { highlight: false });
    const blob = await new Promise((resolve) => exportCanvas.toBlob(resolve, "image/png"));
    if (!blob) {
      toast("画像の書き出しに失敗しました", "error");
      return;
    }
    const filename = "mybias-tag-photo-" + Date.now() + ".png";
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast("タグ画を保存しました", "success");
  }

  function bindCanvas() {
    const pointers = new Map();
    canvas.addEventListener("pointerdown", (event) => {
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const index = hitTest(event.clientX, event.clientY);
      if (index >= 0) {
        state.selected = index;
        syncAdjustPanel();
        queueRender();
        if (!slotHasImage(state.slots[index])) {
          openPhotoPicker(index, false);
          state.drag = null;
          return;
        }
      }
      const slot = selectedSlot();
      state.drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        panX: slot.panX || 0,
        panY: slot.panY || 0,
        pinch: 0,
        zoom: slot.zoom || 1
      };
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId) || !state.drag) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const slot = state.slots[state.selected];
      if (!slot || !slot.photoId) return;
      if (pointers.size >= 2) {
        const pts = Array.from(pointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (!state.drag.pinch) state.drag.pinch = dist;
        slot.zoom = clamp(state.drag.zoom * (dist / state.drag.pinch), 1, 3);
      } else {
        const rect = canvas.getBoundingClientRect();
        slot.panX = clamp(state.drag.panX + (event.clientX - state.drag.x) / Math.max(24, rect.width * 0.18), -1, 1);
        slot.panY = clamp(state.drag.panY + (event.clientY - state.drag.y) / Math.max(24, rect.height * 0.18), -1, 1);
      }
      syncAdjustPanel();
      queueRender();
    });
    const endPointer = (event) => {
      pointers.delete(event.pointerId);
      if (!pointers.size) state.drag = null;
    };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
  }

  function ensureModal() {
    if (modal) return;
    modal = document.createElement("div");
    modal.id = "tag-photo-studio";
    modal.className = "tps-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "タグ画メーカー");
    modal.innerHTML = `
      <div class="tps-header">
        <button type="button" class="tps-icon-btn" data-tps-close aria-label="閉じる">×</button>
        <h2>タグ画メーカー</h2>
        <button type="button" class="tps-save-btn" data-tps-save>保存</button>
      </div>
      <div class="tps-body">
        <div class="tps-preview-wrap">
          <div class="tps-preview-stage">
            <canvas data-tps-canvas></canvas>
            <div class="tps-sheet" data-tps-sheet>
              <div class="tps-sheet-head">
                <strong>コレクションから選ぶ</strong>
                <button type="button" class="tps-btn" data-tps-sheet-close>閉じる</button>
              </div>
              <div class="tps-sheet-grid" data-tps-collection-grid></div>
            </div>
          </div>
        </div>
        <div class="tps-tools">
          <p class="tps-hint">枠をタップして差し替え・ズーム・位置を調整できます。ドラッグでトリミング、2本指で拡大縮小できます。</p>
          <div class="tps-row wrap">
            <button type="button" class="tps-btn" data-tps-upload>写真を追加</button>
            <button type="button" class="tps-btn" data-tps-collection>コレクションから選ぶ</button>
            <button type="button" class="tps-btn" data-tps-shuffle>シャッフル</button>
          </div>
          <div class="tps-adjust">
            <div class="tps-section-head">
              <h3 data-tps-selected-label>枠を調整</h3>
              <button type="button" class="tps-btn" data-tps-replace>差し替え</button>
            </div>
            <label class="tps-slider"><span>ズーム</span><input data-tps-zoom type="range" min="100" max="300" step="1" value="100"><span data-tps-zoom-val>100%</span></label>
            <label class="tps-slider"><span>左右位置</span><input data-tps-panx type="range" min="-100" max="100" step="1" value="0"><span></span></label>
            <label class="tps-slider"><span>上下位置</span><input data-tps-pany type="range" min="-100" max="100" step="1" value="0"><span></span></label>
          </div>
          <section class="tps-section">
            <div class="tps-section-head"><h3>キャンバス比率</h3></div>
            <div class="tps-row wrap">
              <button type="button" class="tps-btn" data-tps-ratio="3:4">縦長 3:4</button>
              <button type="button" class="tps-btn" data-tps-ratio="1:1">正方形 1:1</button>
              <button type="button" class="tps-btn" data-tps-ratio="4:5">SNS 4:5</button>
            </div>
          </section>
          <section class="tps-section">
            <div class="tps-section-head"><h3>レイアウト</h3></div>
            <div class="tps-layout-cats" data-tps-cats></div>
            <div class="tps-layouts" data-tps-layouts></div>
          </section>
          <section class="tps-section">
            <div class="tps-section-head">
              <h3>枠線・余白</h3>
              <div class="tps-presets">
                ${FRAME_PRESETS.map((preset) => `<button type="button" data-tps-preset="${preset.id}">${preset.label}</button>`).join("")}
              </div>
            </div>
            <label class="tps-slider"><span>写真の隙間</span><input data-tps-gap type="range" min="0" max="24" step="1" value="6"><span data-tps-gap-val>6px</span></label>
            <label class="tps-slider"><span>角丸</span><input data-tps-radius type="range" min="0" max="28" step="1" value="4"><span data-tps-radius-val>4px</span></label>
            <div class="tps-swatches">
              ${BG_PRESETS.map((color) => `<button type="button" class="tps-swatch" data-bg="${color}" aria-label="背景 ${color}"></button>`).join("")}
              <input class="tps-color" data-tps-bg type="color" value="#ffffff" aria-label="背景色を選ぶ">
            </div>
          </section>
          <section class="tps-section">
            <div class="tps-section-head">
              <h3>タグ文字・透かし</h3>
              <button type="button" class="tps-toggle is-on" data-tps-wm-toggle aria-pressed="true">透かし ON</button>
            </div>
            <div class="tps-wm-fields" data-tps-wm-fields>
              <label class="tps-slider" style="grid-template-columns:1fr"><span>透かし @ID</span></label>
              <input class="tps-input" data-tps-watermark type="text" maxlength="32" placeholder="@ID">
              <label class="tps-slider"><span>濃さ</span><input data-tps-wm-opacity type="range" min="0" max="80" step="1" value="28"><span data-tps-wm-val>28%</span></label>
            </div>
            <input class="tps-input" data-tps-label type="text" maxlength="40" placeholder="ラベル（例：ILLIT / 00line）" style="margin:8px 0">
            <select class="tps-select" data-tps-label-style>
              <option value="pill-black">中央ピル（黒）</option>
              <option value="pill-white">中央ピル（白）</option>
              <option value="bar">下部テキスト帯</option>
            </select>
          </section>
        </div>
      </div>
      <input class="tps-hidden" data-tps-file type="file" accept="image/*" multiple>
    `;
    document.body.appendChild(modal);
    canvas = modal.querySelector("[data-tps-canvas]");
    ctx = canvas.getContext("2d");
    fileInput = modal.querySelector("[data-tps-file]");
    modal.querySelector("[data-tps-cats]").innerHTML = CATEGORIES.map((category) =>
      `<button type="button" class="tps-btn${category.id === "all" ? " is-on" : ""}" data-tps-cat="${category.id}">${category.label}</button>`
    ).join("");

    modal.addEventListener("click", (event) => {
      const close = event.target.closest("[data-tps-close]");
      if (close) return window.closeTagPhotoStudio();
      if (event.target.closest("[data-tps-save]")) return exportPng();
      if (event.target.closest("[data-tps-upload]")) {
        openPhotoPicker(-1, true);
        return;
      }
      if (event.target.closest("[data-tps-collection]")) return openSheet("collection", state.selected);
      if (event.target.closest("[data-tps-replace]")) {
        openPhotoPicker(state.selected, false);
        return;
      }
      if (event.target.closest("[data-tps-wm-toggle]")) {
        state.watermarkEnabled = !state.watermarkEnabled;
        syncWatermarkControls();
        queueRender();
        return;
      }
      if (event.target.closest("[data-tps-shuffle]")) return shuffleSlots();
      if (event.target.closest("[data-tps-sheet-close]")) return closeSheet();
      const ratio = event.target.closest("[data-tps-ratio]");
      if (ratio) {
        state.ratio = ratio.getAttribute("data-tps-ratio");
        syncChrome();
        queueRender();
        return;
      }
      const cat = event.target.closest("[data-tps-cat]");
      if (cat) {
        state.category = cat.getAttribute("data-tps-cat");
        syncChrome();
        return;
      }
      const layoutBtn = event.target.closest("[data-tps-layout]");
      if (layoutBtn) return setLayout(layoutBtn.getAttribute("data-tps-layout"));
      const presetBtn = event.target.closest("[data-tps-preset]");
      if (presetBtn) {
        const preset = FRAME_PRESETS.find((item) => item.id === presetBtn.getAttribute("data-tps-preset"));
        if (preset) {
          state.gap = preset.gap;
          state.radius = preset.radius;
          syncChrome();
          queueRender();
        }
        return;
      }
      const swatch = event.target.closest(".tps-swatch");
      if (swatch) {
        state.bg = swatch.getAttribute("data-bg");
        syncChrome();
        queueRender();
        return;
      }
      const pick = event.target.closest("[data-tps-pick-src]");
      if (pick) {
        assignPhoto(pick.getAttribute("data-tps-pick-src"), pick.getAttribute("data-tps-pick-name"), state.pickTarget);
      }
    });

    modal.addEventListener("input", (event) => {
      const target = event.target;
      if (target.matches("[data-tps-gap]")) {
        state.gap = Number(target.value) || 0;
        modal.querySelector("[data-tps-gap-val]").textContent = state.gap + "px";
        queueRender();
      } else if (target.matches("[data-tps-radius]")) {
        state.radius = Number(target.value) || 0;
        modal.querySelector("[data-tps-radius-val]").textContent = state.radius + "px";
        queueRender();
      } else if (target.matches("[data-tps-bg]")) {
        state.bg = target.value;
        queueRender();
      } else if (target.matches("[data-tps-watermark]")) {
        state.watermark = target.value;
        queueRender();
      } else if (target.matches("[data-tps-wm-opacity]")) {
        state.watermarkOpacity = Number(target.value) || 0;
        modal.querySelector("[data-tps-wm-val]").textContent = state.watermarkOpacity + "%";
        queueRender();
      } else if (target.matches("[data-tps-label]")) {
        state.label = target.value;
        queueRender();
      } else if (target.matches("[data-tps-label-style]")) {
        state.labelStyle = target.value;
        queueRender();
      } else if (target.matches("[data-tps-zoom]")) {
        selectedSlot().zoom = clamp((Number(target.value) || 100) / 100, 1, 3);
        modal.querySelector("[data-tps-zoom-val]").textContent = Math.round(selectedSlot().zoom * 100) + "%";
        queueRender();
      } else if (target.matches("[data-tps-panx]")) {
        selectedSlot().panX = clamp((Number(target.value) || 0) / 100, -1, 1);
        queueRender();
      } else if (target.matches("[data-tps-pany]")) {
        selectedSlot().panY = clamp((Number(target.value) || 0) / 100, -1, 1);
        queueRender();
      }
    });

    fileInput.addEventListener("change", () => {
      const target = state.pickTarget;
      addFiles(fileInput.files, target);
      fileInput.value = "";
      state.pickTarget = -1;
    });
    bindCanvas();
  }

  window.openTagPhotoStudio = function () {
    ensureModal();
    if (!state.watermark) state.watermark = defaultWatermark();
    ensureSlots();
    fillEmptySlots();
    state.open = true;
    modal.classList.add("is-open");
    document.documentElement.style.overflow = "hidden";
    syncChrome();
    queueRender();
  };

  window.closeTagPhotoStudio = function () {
    if (!modal) return;
    state.open = false;
    closeSheet();
    modal.classList.remove("is-open");
    document.documentElement.style.overflow = "";
  };

  window.TagPhotoStudio = {
    layouts: LAYOUTS.map((layout) => layout.id),
    open: window.openTagPhotoStudio,
    close: window.closeTagPhotoStudio
  };
})();
