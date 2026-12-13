/**
 * リアルタイム・トレカ枠自動検出エンジン v4
 * - ガイド内ROIの色差/エッジからカード本体を抽出
 * - カード比率・各辺の連続性による四隅検証
 * - 射影変換切り抜き（内側インセット）とガイド枠クロップへの安全フォールバック
 * - 複数フレーム一致 + ピント + 周縁エッジ強度でオートシャッター
 */
(function () {
  let rafId = null;
  let overlayCanvas = null;
  let workCanvas = null;
  let smoothBox = null;
  let targetCorners = null; // 検出目標の正規化四隅 [TL,TR,BR,BL]
  let currentCorners = null; // 描画中の正規化四隅
  let stableFrames = 0;
  let missedDetectionFrames = 0;
  let isProcessing = false;
  let autoCaptured = false;
  let autoCaptureEnabled = true;
  let lastFocusScore = 0;
  let lastEdgeScore = 0;
  let lastConfidence = 0;
  let lastThresholdScale = 1;
  let cornerHistory = []; // 直近コーナー履歴（一致判定）
  let detectionStartedAt = 0;
  let lastDetectionAt = 0;
  let lockStartedAt = 0;

  const CARD_ASPECT = 85 / 55;
  const ASPECT_MIN = 1.36;
  const ASPECT_MAX = 1.62;
  const STABLE_NEED = 3;
  const DETECTION_INTERVAL_MS = 50;
  const MAX_MISSED_DETECTION_FRAMES = 10;
  const MAX_CORNER_JUMP = 0.18;
  const CORNER_LERP = 0.35;
  const OVERLAY_GRACE_MS = 600;
  const MOVE_EPS = 0.025;
  const STABLE_MIN_MS = 340;
  const FOCUS_MIN = 22; // ラプラシアン分散の下限（ぼやけ除外）
  const EDGE_MIN = 28; // 周縁エッジ平均の下限
  const CONF_MIN = 0.55;
  const AUTO_CAPTURE_CONFIDENCE = 0.80;
  const AUTO_CAPTURE_DWELL_MS = 1500;
  const QUAD_CACHE_MAX_AGE_MS = 1500;
  const STABILITY_WEIGHT = 0.20;
  const STABILITY_MOVEMENT_RANGE = 0.04;
  const ANALYZE_MAX = 230;
  const HISTORY_NEED = 3;
  const CORNER_AGREE = 0.022; // 正規化座標の一致許容
  const WARP_INSET = 0.025;
  const TILTED_CANDIDATE_CONFIG = Object.freeze({
    roiMarginX: 0.62,
    roiMarginY: 0.42,
    gradientFloor: 28,
    angleBins: 90,
    rhoStep: 2,
    peakCount: 32,
    peakNmsAngle: 2,
    peakNmsRho: 3,
    lineFitTolerance: 2.6,
    minLinePoints: 12,
    minLineSpan: 24,
    lineDedupAngle: 7 * Math.PI / 180,
    lineDedupDistance: 5,
    pairParallelAngle: 12 * Math.PI / 180,
    pairOrthogonalMin: 55 * Math.PI / 180,
    pairOrthogonalMax: 125 * Math.PI / 180,
    guideOrientationTolerance: 22 * Math.PI / 180,
    guideBandFraction: 0.22,
    maxCandidateCount: 1600
  });
  let bestFrameCanvas = null;
  let bestFrameFocus = 0;
  let bestFrameCorners = null;
  let recognitionFrameSamples = [];
  let lastRecognitionSampleAt = 0;
  let lastTrackedAt = 0;

  function ensureOverlay(vid) {
    const parent = vid.parentElement;
    if (!parent) return null;
    if (getComputedStyle(parent).position === "static") {
      parent.style.position = "relative";
    }
    const existing = Array.from(parent.querySelectorAll("#card-auto-detect-overlay"));
    overlayCanvas = existing.find((canvas) => canvas === overlayCanvas) || existing[0] || null;
    existing.forEach((canvas) => {
      if (canvas !== overlayCanvas) canvas.remove();
    });
    if (!overlayCanvas) {
      overlayCanvas = document.getElementById("card-auto-detect-overlay");
    }
    if (!overlayCanvas) {
      overlayCanvas = document.createElement("canvas");
      overlayCanvas.id = "card-auto-detect-overlay";
      vid.insertAdjacentElement("afterend", overlayCanvas);
    }
    overlayCanvas.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100dvh;pointer-events:none;z-index:3;background:transparent;";
    if (!workCanvas) workCanvas = document.createElement("canvas");
    return overlayCanvas;
  }

  function normalizeGuideFrameOverlay() {
    const stage = document.getElementById("single-guide-stage");
    const frames = Array.from((stage || document).querySelectorAll("#single-guide-frame"));
    const frame = frames[0] || null;
    frames.slice(1).forEach((duplicate) => duplicate.remove());
    if (!frame) return;
    frame.style.position = "fixed";
    frame.style.left = "50%";
    frame.style.top = "46%";
    frame.style.zIndex = "2";
    frame.style.transform = "translate(-50%, -50%)";
    frame.style.width = "68%";
    frame.style.maxWidth = "280px";
    frame.style.aspectRatio = "55 / 85";
    frame.style.maxHeight = "80%";
    frame.style.border = "2px solid rgba(255, 255, 255, 0.92)";
    frame.style.borderRadius = "16px";
    frame.style.pointerEvents = "none";
    frame.style.filter = "none";
    frame.style.clipPath = "none";
    frame.style.maskImage = "none";
    frame.style.webkitMaskImage = "none";
    frame.style.setProperty("box-shadow", "none", "important");
    frame.style.backgroundColor = "transparent";
    frame.style.display = "block";
    frame.style.visibility = "visible";
    frame.style.opacity = "1";
  }

  function resetOverlay() {
    const vid = document.getElementById("single-guide-vid");
    const canvas = vid && ensureOverlay(vid);
    if (!canvas) return;
    canvas.style.setProperty("display", "block", "important");
    canvas.style.setProperty("visibility", "visible", "important");
    const rect = vid.parentElement?.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round((rect?.width || 0) * dpr));
    const height = Math.max(1, Math.round((rect?.height || 0) * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function setOverlayVisible(visible) {
    const canvas = overlayCanvas || document.getElementById("card-auto-detect-overlay");
    if (!canvas) {
      if (visible) resetOverlay();
      return;
    }
    if (visible) {
      resetOverlay();
      return;
    }
    const context = canvas.getContext("2d");
    if (context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
    }
    canvas.style.setProperty("visibility", "hidden", "important");
    canvas.style.setProperty("display", "none", "important");
  }

  /** sRGB → 簡易 Lab（L*,a*,b*）— 色差分離用 */
  function rgbToLab(r, g, b) {
    let R = r / 255, G = g / 255, B = b / 255;
    R = R > 0.04045 ? Math.pow((R + 0.055) / 1.055, 2.4) : R / 12.92;
    G = G > 0.04045 ? Math.pow((G + 0.055) / 1.055, 2.4) : G / 12.92;
    B = B > 0.04045 ? Math.pow((B + 0.055) / 1.055, 2.4) : B / 12.92;
    let X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
    let Y = (R * 0.2126 + G * 0.7152 + B * 0.0722) / 1.0;
    let Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    X = f(X); Y = f(Y); Z = f(Z);
    return { L: 116 * Y - 16, a: 500 * (X - Y), b: 200 * (Y - Z) };
  }

  function deltaE(lab1, lab2) {
    const dL = lab1.L - lab2.L;
    const da = lab1.a - lab2.a;
    const db = lab1.b - lab2.b;
    return Math.sqrt(dL * dL + da * da + db * db);
  }

  function gaussianBlurRgb(data, w, h) {
    const r = new Float32Array(w * h);
    const g = new Float32Array(w * h);
    const b = new Float32Array(w * h);
    const gray = new Float32Array(w * h);
    const saturation = new Float32Array(w * h);
    const value = new Float32Array(w * h);
    const rawGray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      rawGray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        let rs = 0, gs = 0, bs = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const wy = dy === 0 ? 2 : 1;
          for (let dx = -1; dx <= 1; dx++) {
            const weight = wy * (dx === 0 ? 2 : 1);
            const i = ((y + dy) * w + x + dx) * 4;
            rs += data[i] * weight;
            gs += data[i + 1] * weight;
            bs += data[i + 2] * weight;
          }
        }
        const i = y * w + x;
        r[i] = rs / 16;
        g[i] = gs / 16;
        b[i] = bs / 16;
        gray[i] = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
        saturation[i] = Math.max(r[i], g[i], b[i]) - Math.min(r[i], g[i], b[i]);
        value[i] = Math.max(r[i], g[i], b[i]);
      }
    }
    return { r, g, b, gray, saturation, value, rawGray };
  }

  function otsuThreshold(values, x0, y0, x1, y1, w) {
    const histogram = new Uint32Array(256);
    let count = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        histogram[Math.min(255, Math.round(values[y * w + x]))]++;
        count++;
      }
    }
    if (!count) return 0;
    let total = 0;
    for (let i = 0; i < 256; i++) total += i * histogram[i];
    let backgroundWeight = 0, backgroundSum = 0, bestVariance = -1, threshold = 0;
    for (let i = 0; i < 256; i++) {
      backgroundWeight += histogram[i];
      if (!backgroundWeight) continue;
      const foregroundWeight = count - backgroundWeight;
      if (!foregroundWeight) break;
      backgroundSum += i * histogram[i];
      const meanBackground = backgroundSum / backgroundWeight;
      const meanForeground = (total - backgroundSum) / foregroundWeight;
      const variance = backgroundWeight * foregroundWeight * (meanBackground - meanForeground) ** 2;
      if (variance > bestVariance) {
        bestVariance = variance;
        threshold = i;
      }
    }
    return threshold;
  }

  function quadGeometry(corners) {
    const cross = (a, b, c) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const lengths = corners.map((p, i) => {
      const q = corners[(i + 1) % 4];
      return Math.hypot(q.x - p.x, q.y - p.y);
    });
    const crosses = corners.map((p, i) => cross(p, corners[(i + 1) % 4], corners[(i + 2) % 4]));
    if (crosses.some((value) => Math.abs(value) < 1e-4)
      || !(crosses.every((value) => value > 0) || crosses.every((value) => value < 0))) return null;
    const angles = corners.map((p, i) => {
      const previous = corners[(i + 3) % 4];
      const next = corners[(i + 1) % 4];
      const ax = previous.x - p.x, ay = previous.y - p.y;
      const bx = next.x - p.x, by = next.y - p.y;
      const cosine = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
      return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
    });
    const area = Math.abs(corners.reduce((sum, p, i) => {
      const q = corners[(i + 1) % 4];
      return sum + p.x * q.y - q.x * p.y;
    }, 0)) / 2;
    const parallelError = Math.max(
      Math.abs(lengths[0] - lengths[2]) / Math.max(lengths[0], lengths[2]),
      Math.abs(lengths[1] - lengths[3]) / Math.max(lengths[1], lengths[3])
    );
    const parallelAngle = (i, j) => {
      const a = corners[(i + 1) % 4], b = corners[i];
      const c = corners[(j + 1) % 4], d = corners[j];
      const ax = a.x - b.x, ay = a.y - b.y;
      const bx = c.x - d.x, by = c.y - d.y;
      const cosine = Math.abs((ax * bx + ay * by) / (lengths[i] * lengths[j]));
      return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
    };
    return {
      area,
      aspect: ((lengths[1] + lengths[3]) / 2) / Math.max(1, (lengths[0] + lengths[2]) / 2),
      angles,
      parallelError,
      parallelAngle: Math.max(parallelAngle(0, 2), parallelAngle(1, 3)),
      lengths
    };
  }

  function selectCardMaskComponent(mask, w, h, roi, guide, guideArea) {
    const labels = new Int32Array(w * h);
    const queue = new Int32Array((roi.x1 - roi.x0) * (roi.y1 - roi.y0));
    let nextLabel = 0;
    let best = null;
    for (let y = roi.y0; y < roi.y1; y++) {
      for (let x = roi.x0; x < roi.x1; x++) {
        const start = y * w + x;
        if (!mask[start] || labels[start]) continue;
        const label = ++nextLabel;
        let head = 0, tail = 0;
        queue[tail++] = start;
        labels[start] = label;
        let minX = x, maxX = x, minY = y, maxY = y, pixels = 0;
        while (head < tail) {
          const index = queue[head++];
          const px = index % w, py = (index / w) | 0;
          pixels++;
          minX = Math.min(minX, px); maxX = Math.max(maxX, px);
          minY = Math.min(minY, py); maxY = Math.max(maxY, py);
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nx = px + dx, ny = py + dy;
              if (nx < roi.x0 || nx >= roi.x1 || ny < roi.y0 || ny >= roi.y1) continue;
              const ni = ny * w + nx;
              if (mask[ni] && !labels[ni]) {
                labels[ni] = label;
                queue[tail++] = ni;
              }
            }
          }
        }
        const boxW = maxX - minX + 1, boxH = maxY - minY + 1;
        const aspect = boxH / Math.max(1, boxW);
        const areaRatio = boxW * boxH / guideArea;
        if (aspect < ASPECT_MIN * 0.82 || aspect > ASPECT_MAX * 1.18
          || areaRatio < 0.35 || areaRatio > 1.35) continue;
        const overlapW = Math.max(0, Math.min(maxX, guide.x1) - Math.max(minX, guide.x0));
        const overlapH = Math.max(0, Math.min(maxY, guide.y1) - Math.max(minY, guide.y0));
        const overlap = overlapW * overlapH / Math.max(1, boxW * boxH);
        const centerDistance = Math.hypot(
          ((minX + maxX) / 2 - (guide.x0 + guide.x1) / 2) / Math.max(1, guide.x1 - guide.x0),
          ((minY + maxY) / 2 - (guide.y0 + guide.y1) / 2) / Math.max(1, guide.y1 - guide.y0)
        );
        if (overlap < 0.55 || centerDistance > 0.62) continue;
        const aspectScore = 1 - Math.min(1, Math.abs(aspect - CARD_ASPECT) / 0.45);
        const areaScore = 1 - Math.min(1, Math.abs(areaRatio - 0.82) / 0.9);
        const centerScore = 1 - Math.min(1, centerDistance / 0.62);
        const densityScore = Math.min(1, pixels / Math.max(1, boxW * boxH) / 0.18);
        const score = aspectScore * 0.32 + areaScore * 0.20 + centerScore * 0.24
          + overlap * 0.19 + densityScore * 0.05;
        if (!best || score > best.score) best = { label, score };
      }
    }
    return best ? { labels, label: best.label } : null;
  }

  function convexHull(points) {
    if (points.length < 3) return points;
    const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (origin, a, b) =>
      (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
    const lower = [];
    for (const point of sorted) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
        lower.pop();
      }
      lower.push(point);
    }
    const upper = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      const point = sorted[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
        upper.pop();
      }
      upper.push(point);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function fillConvexHull(mask, w, h, points, roi) {
    const hull = convexHull(points);
    if (hull.length < 3) return;
    let minHullY = Infinity, maxHullY = -Infinity;
    for (const point of hull) {
      minHullY = Math.min(minHullY, point.y);
      maxHullY = Math.max(maxHullY, point.y);
    }
    const minY = Math.max(roi.y0, Math.floor(minHullY));
    const maxY = Math.min(roi.y1 - 1, Math.ceil(maxHullY));
    for (let y = minY; y <= maxY; y++) {
      const intersections = [];
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
          intersections.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
      if (intersections.length < 2) continue;
      const left = Math.max(roi.x0, Math.ceil(Math.min(...intersections)));
      const right = Math.min(roi.x1 - 1, Math.floor(Math.max(...intersections)));
      for (let x = left; x <= right; x++) mask[y * w + x] = 1;
    }
  }

  function laplacianVariance(gray, w, h, x0, y0, x1, y1) {
    let sum = 0, sum2 = 0, n = 0;
    const step = 2;
    // カード中央寄り（枠ノイズ除外）
    const mx0 = x0 + Math.floor((x1 - x0) * 0.18);
    const mx1 = x1 - Math.floor((x1 - x0) * 0.18);
    const my0 = y0 + Math.floor((y1 - y0) * 0.18);
    const my1 = y1 - Math.floor((y1 - y0) * 0.18);
    for (let y = my0 + 1; y < my1 - 1; y += step) {
      for (let x = mx0 + 1; x < mx1 - 1; x += step) {
        const i = y * w + x;
        const lap = -4 * gray[i] + gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w];
        sum += lap;
        sum2 += lap * lap;
        n++;
      }
    }
    if (!n) return 0;
    const mean = sum / n;
    return sum2 / n - mean * mean;
  }

  /** 線分交点 */
  function lineIntersect(p1, p2, p3, p4) {
    const den = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
    if (Math.abs(den) < 1e-6) return null;
    const t = ((p1.x - p3.x) * (p3.y - p4.y) - (p1.y - p3.y) * (p3.x - p4.x)) / den;
    return { x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) };
  }

  function linePositionAt(line, axis, coordinate) {
    if (axis === "horizontal") {
      if (Math.abs(line.dx) < 1e-6) return null;
      return line.my + ((coordinate - line.mx) * line.dy) / line.dx;
    }
    if (Math.abs(line.dy) < 1e-6) return null;
    return line.mx + ((coordinate - line.my) * line.dx) / line.dy;
  }

  function pairMatchesGuideSides(pair, axis, guide, bandFraction) {
    const horizontal = axis === "horizontal";
    const first = horizontal ? guide.y0 : guide.x0;
    const second = horizontal ? guide.y1 : guide.x1;
    const center = horizontal ? (guide.x0 + guide.x1) / 2 : (guide.y0 + guide.y1) / 2;
    const span = second - first;
    const positions = [linePositionAt(pair.a, axis, center), linePositionAt(pair.b, axis, center)];
    if (positions.some((position) => position == null)) return false;
    positions.sort((a, b) => a - b);
    return Math.abs(positions[0] - first) <= span * bandFraction
      && Math.abs(positions[1] - second) <= span * bandFraction;
  }

  /** 最小二乗直線フィット */
  function fitLine(points) {
    if (!points.length) return null;
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    const n = points.length;
    for (const p of points) {
      sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y;
    }
    const vx = sxx - (sx * sx) / n;
    const vy = syy - (sy * sy) / n;
    const vxy = sxy - (sx * sy) / n;
    const mx = sx / n, my = sy / n;
    const theta = 0.5 * Math.atan2(2 * vxy, vx - vy);
    const dx = Math.cos(theta), dy = Math.sin(theta);
    return {
      p1: { x: mx - dx * 80, y: my - dy * 80 },
      p2: { x: mx + dx * 80, y: my + dy * 80 },
      mx, my, dx, dy, n
    };
  }

  /** 点→直線距離（fitLine結果） */
  function distToLine(line, p) {
    // 法線: (-dy, dx)
    const nx = -line.dy, ny = line.dx;
    return Math.abs((p.x - line.mx) * nx + (p.y - line.my) * ny);
  }

  /**
   * RANSAC + 最小二乗で外れ値に強い直線フィット
   */
  function fitLineRansac(points, iters, thresh) {
    if (!points || points.length < 4) return fitLine(points || []);
    const n = points.length;
    const maxIters = Math.min(iters || 28, n * 4);
    const t = thresh || 1.8;
    let bestInliers = null;
    let bestCount = 0;

    for (let k = 0; k < maxIters; k++) {
      const i1 = (Math.random() * n) | 0;
      let i2 = (Math.random() * n) | 0;
      if (i2 === i1) i2 = (i1 + 1) % n;
      const a = points[i1], b = points[i2];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 4) continue;
      const inv = 1 / len;
      const nx = -dy * inv, ny = dx * inv;
      const inliers = [];
      for (let i = 0; i < n; i++) {
        const p = points[i];
        const d = Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny);
        if (d <= t) inliers.push(p);
      }
      if (inliers.length > bestCount) {
        bestCount = inliers.length;
        bestInliers = inliers;
        if (bestCount > n * 0.85) break;
      }
    }

    if (!bestInliers || bestInliers.length < 4) return fitLine(points);
    const refined = fitLine(bestInliers);
    // 再集約
    const tight = [];
    for (const p of points) {
      if (distToLine(refined, p) <= t * 1.15) tight.push(p);
    }
    return fitLine(tight.length >= 4 ? tight : bestInliers);
  }

  function refineLineByNormalProfile(line, start, end, sobelX, sobelY, data, w, h, minStrength) {
    if (!line || !start || !end) return line;
    const nx = -line.dy;
    const ny = line.dx;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const samples = Math.max(20, Math.round(length / 5));
    const points = [];

    for (let sample = 0; sample <= samples; sample++) {
      const t = 0.12 + 0.76 * sample / samples;
      const x = start.x + (end.x - start.x) * t;
      const y = start.y + (end.y - start.y) * t;
      const profile = [];
      let peakOffset = 0;
      let peak = 0;
      for (let offset = -4; offset <= 4; offset++) {
        const px = Math.round(x + nx * offset);
        const py = Math.round(y + ny * offset);
        if (px < 1 || py < 1 || px >= w - 1 || py >= h - 1) {
          profile.push(0);
          continue;
        }
        const index = py * w + px;
        const strength = Math.abs(sobelX[index] * nx + sobelY[index] * ny);
        profile.push(strength);
        if (strength > peak) {
          peak = strength;
          peakOffset = offset;
        }
      }
      if (peak < minStrength) continue;

      const peakIndex = peakOffset + 4;
      const left = profile[peakIndex - 1] || 0;
      const center = profile[peakIndex] || 0;
      const right = profile[peakIndex + 1] || 0;
      const denominator = left - 2 * center + right;
      const subpixel = peakIndex > 0 && peakIndex < profile.length - 1 && denominator < -1e-4
        ? Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / denominator))
        : 0;
      const peakX = Math.round(x + nx * (peakOffset + subpixel));
      const peakY = Math.round(y + ny * (peakOffset + subpixel));
      const pixelIndex = (peakY * w + peakX) * 4;
      const maxChannel = Math.max(data[pixelIndex], data[pixelIndex + 1], data[pixelIndex + 2]);
      const minChannel = Math.min(data[pixelIndex], data[pixelIndex + 1], data[pixelIndex + 2]);
      if (maxChannel > 248 && minChannel > 236 && maxChannel - minChannel < 12) continue;
      points.push({
        x: x + nx * (peakOffset + subpixel),
        y: y + ny * (peakOffset + subpixel)
      });
    }

    return points.length >= 8 ? (fitLineRansac(points, 32, 1.35) || line) : line;
  }

  /** 1D投影の勾配ピーク（境界）を探す */
  function findProjectionBounds(scores, densThr) {
    const n = scores.length;
    if (n < 8) return null;

    // 平滑化
    const sm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = scores[Math.max(0, i - 1)];
      const b = scores[i];
      const c = scores[Math.min(n - 1, i + 1)];
      sm[i] = (a + 2 * b + c) / 4;
    }

    let peak = 0;
    for (let i = 0; i < n; i++) if (sm[i] > peak) peak = sm[i];
    const thr = Math.max(densThr, peak * 0.28);
    if (peak < densThr * 0.85) return null;

    let left = -1, right = -1;
    for (let i = 0; i < n; i++) if (sm[i] > thr) { left = i; break; }
    for (let i = n - 1; i >= 0; i--) if (sm[i] > thr) { right = i; break; }
    if (left < 0 || right <= left + 6) return null;

    // 勾配ピークで端を微調整（立ち上がり / 立ち下がり）
    let bestRise = left, riseVal = -1e9;
    const riseEnd = Math.min(n - 2, left + Math.max(4, ((right - left) * 0.22) | 0));
    for (let i = Math.max(1, left - 4); i <= riseEnd; i++) {
      const g = sm[i] - sm[i - 1];
      if (g > riseVal) { riseVal = g; bestRise = i; }
    }
    let bestFall = right, fallVal = -1e9;
    const fallStart = Math.max(1, right - Math.max(4, ((right - left) * 0.22) | 0));
    for (let i = fallStart; i < Math.min(n, right + 4); i++) {
      const g = sm[i - 1] - sm[i];
      if (g > fallVal) { fallVal = g; bestFall = i - 1; }
    }
    if (bestFall <= bestRise + 6) return { lo: left, hi: right, peak };
    return { lo: bestRise, hi: bestFall, peak };
  }

  /** マスクの簡易クロージング（穴埋め）→ オープニング（ノイズ除去） */
  function morphClean(mask, w, h, x0, y0, x1, y1) {
    const tmp = new Uint8Array(w * h);
    const dilate = (src, dst) => {
      for (let y = y0 + 1; y < y1 - 1; y++) {
        for (let x = x0 + 1; x < x1 - 1; x++) {
          const i = y * w + x;
          dst[i] =
            src[i] |
            src[i - 1] | src[i + 1] |
            src[i - w] | src[i + w] |
            src[i - w - 1] | src[i - w + 1] |
            src[i + w - 1] | src[i + w + 1];
        }
      }
    };
    const erode = (src, dst) => {
      for (let y = y0 + 1; y < y1 - 1; y++) {
        for (let x = x0 + 1; x < x1 - 1; x++) {
          const i = y * w + x;
          let keep = 1;
          for (let dy = -1; dy <= 1 && keep; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!src[(y + dy) * w + x + dx]) {
                keep = 0;
                break;
              }
            }
          }
          dst[i] = keep;
        }
      }
    };
    dilate(mask, tmp);
    erode(tmp, mask);
    erode(mask, tmp);
    dilate(tmp, mask);
  }

  /** 四隅を勾配最大方向へサブピクセル微調整 */
  function refineCorner(gray, sobel, w, h, corner, inward) {
    let best = { x: corner.x, y: corner.y };
    let bestScore = -1;
    const cx = (inward.x - corner.x);
    const cy = (inward.y - corner.y);
    const len = Math.hypot(cx, cy) || 1;
    const ix = cx / len, iy = cy / len;
    // 角から内側へ、および直交方向に探索
    for (let t = -3; t <= 6; t++) {
      for (let s = -3; s <= 3; s++) {
        const x = Math.round(corner.x + ix * t + (-iy) * s);
        const y = Math.round(corner.y + iy * t + ix * s);
        if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) continue;
        const e = sobel[y * w + x];
        // 内側へ少し寄る方向を優先（机を巻き込みにくく）
        const score = e - Math.max(0, -t) * 1.2;
        if (score > bestScore) {
          bestScore = score;
          best = { x, y };
        }
      }
    }
    if (bestScore < 8) return corner;
    // サブピクセル: 近傍勾配の加重平均
    let sx = 0, sy = 0, swt = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = best.x + dx, y = best.y + dy;
        const wt = sobel[y * w + x];
        sx += x * wt;
        sy += y * wt;
        swt += wt;
      }
    }
    if (swt > 1) return { x: sx / swt, y: sy / swt };
    return best;
  }

  function perimeterEdgeScore(sobel, w, corners) {
    // 4辺に沿ったエッジ強度の平均
    let sum = 0, n = 0;
    for (let e = 0; e < 4; e++) {
      const a = corners[e];
      const b = corners[(e + 1) % 4];
      const steps = Math.max(8, Math.round(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = Math.round(a.x + (b.x - a.x) * t);
        const y = Math.round(a.y + (b.y - a.y) * t);
        if (x < 1 || y < 1 || x >= w - 1 || y >= sobel.length / w - 1) continue;
        sum += sobel[y * w + x];
        n++;
      }
    }
    return n ? sum / n : 0;
  }

  function perimeterEdgeSupport(sobelX, sobelY, w, h, corners, threshold) {
    const sideSupport = [];
    for (let edge = 0; edge < 4; edge++) {
      const a = corners[edge];
      const b = corners[(edge + 1) % 4];
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy) || 1;
      const nx = -dy / length, ny = dx / length;
      const steps = Math.max(16, Math.round(length / 2));
      let supported = 0;
      for (let step = 2; step < steps - 2; step++) {
        const t = step / steps;
        const x = a.x + dx * t, y = a.y + dy * t;
        let strongest = 0;
        for (let offset = -2; offset <= 2; offset++) {
          const sx = Math.round(x + nx * offset);
          const sy = Math.round(y + ny * offset);
          if (sx < 1 || sy < 1 || sx >= w - 1 || sy >= h - 1) continue;
          const i = sy * w + sx;
          strongest = Math.max(strongest, Math.abs(sobelX[i] * nx + sobelY[i] * ny));
        }
        if (strongest >= threshold) supported++;
      }
      sideSupport.push(supported / Math.max(1, steps - 4));
    }
    return {
      sides: sideSupport,
      minimum: Math.min(...sideSupport),
      average: sideSupport.reduce((sum, value) => sum + value, 0) / sideSupport.length
    };
  }

  function insetCorners(corners, amount) {
    const cx = (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4;
    const cy = (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4;
    return corners.map((c) => ({
      x: c.x + (cx - c.x) * amount,
      y: c.y + (cy - c.y) * amount
    }));
  }

  function regionColorStats(points, data, w, h) {
    const labs = [];
    for (const point of points) {
      const x = Math.round(point.x);
      const y = Math.round(point.y);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const index = (y * w + x) * 4;
      const r = data[index], g = data[index + 1], b = data[index + 2];
      if (Math.max(r, g, b) > 252 && Math.max(r, g, b) - Math.min(r, g, b) < 5) continue;
      labs.push(rgbToLab(r, g, b));
    }
    if (labs.length < 4) return null;

    const mean = labs.reduce((sum, lab) => ({
      L: sum.L + lab.L / labs.length,
      a: sum.a + lab.a / labs.length,
      b: sum.b + lab.b / labs.length
    }), { L: 0, a: 0, b: 0 });
    const variance = labs.reduce((sum, lab) => sum + deltaE(lab, mean) ** 2, 0) / labs.length;
    return { mean, deviation: Math.sqrt(variance) };
  }

  function cardBackgroundSeparation(data, w, h, corners) {
    const inside = [];
    const outside = [];
    const [tl, tr, br, bl] = corners;
    const interpolate = (u, v) => ({
      x: tl.x * (1 - u) * (1 - v) + tr.x * u * (1 - v) + br.x * u * v + bl.x * (1 - u) * v,
      y: tl.y * (1 - u) * (1 - v) + tr.y * u * (1 - v) + br.y * u * v + bl.y * (1 - u) * v
    });

    for (let row = 0; row < 6; row++) {
      for (let column = 0; column < 5; column++) {
        const u = 0.18 + (column + 0.5) / 5 * 0.64;
        const v = 0.18 + (row + 0.5) / 6 * 0.64;
        inside.push(interpolate(u, v));
      }
    }

    const center = {
      x: corners.reduce((sum, point) => sum + point.x, 0) / 4,
      y: corners.reduce((sum, point) => sum + point.y, 0) / 4
    };
    const shortEdge = Math.min(
      Math.hypot(tr.x - tl.x, tr.y - tl.y),
      Math.hypot(bl.x - tl.x, bl.y - tl.y)
    );
    const offsets = [Math.max(3, shortEdge * 0.025), Math.max(5, shortEdge * 0.05)];
    for (let edge = 0; edge < 4; edge++) {
      const a = corners[edge];
      const b = corners[(edge + 1) % 4];
      const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const outwardLength = Math.hypot(midpoint.x - center.x, midpoint.y - center.y) || 1;
      const nx = (midpoint.x - center.x) / outwardLength;
      const ny = (midpoint.y - center.y) / outwardLength;
      for (let sample = 0; sample < 10; sample++) {
        const t = 0.12 + (sample + 0.5) / 10 * 0.76;
        const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        for (const offset of offsets) {
          outside.push({ x: point.x + nx * offset, y: point.y + ny * offset });
        }
      }
    }

    const innerStats = regionColorStats(inside, data, w, h);
    const outerStats = regionColorStats(outside, data, w, h);
    if (!innerStats || !outerStats) return { score: 0, colorContrast: 0, textureContrast: 0 };
    const colorContrast = deltaE(innerStats.mean, outerStats.mean);
    const textureContrast = Math.abs(innerStats.deviation - outerStats.deviation);
    return {
      score: Math.min(1, colorContrast / 30) * 0.72 + Math.min(1, textureContrast / 18) * 0.28,
      colorContrast,
      textureContrast
    };
  }

  function cornersAgree(a, b, eps) {
    if (!a || !b || a.length !== 4 || b.length !== 4) return false;
    for (let i = 0; i < 4; i++) {
      if (Math.abs(a[i].x - b[i].x) > eps || Math.abs(a[i].y - b[i].y) > eps) return false;
    }
    return true;
  }

  function detectGuideBorderQuad(vid, guideNorm) {
    lastFocusScore = 0;
    lastEdgeScore = 0;
    lastConfidence = 0;
    const thresholdScale = window.__singleGuideSide === "back" ? 0.85 : 1;
    lastThresholdScale = thresholdScale;
    const vw = vid.videoWidth || vid.width || 0;
    const vh = vid.videoHeight || vid.height || 0;
    if (!vw || !vh || !guideNorm?.w || !guideNorm?.h) return null;

    const scale = Math.min(1, ANALYZE_MAX / vw);
    const w = Math.max(64, Math.round(vw * scale));
    const h = Math.max(64, Math.round(vh * scale));
    if (!workCanvas) workCanvas = document.createElement("canvas");
    workCanvas.width = w;
    workCanvas.height = h;
    const context = workCanvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(vid, 0, 0, w, h);
    const data = context.getImageData(0, 0, w, h).data;
    const planes = gaussianBlurRgb(data, w, h);
    const gx0 = Math.max(3, Math.floor(guideNorm.x * w));
    const gy0 = Math.max(3, Math.floor(guideNorm.y * h));
    const gx1 = Math.min(w - 4, Math.ceil((guideNorm.x + guideNorm.w) * w));
    const gy1 = Math.min(h - 4, Math.ceil((guideNorm.y + guideNorm.h) * h));
    const guideW = gx1 - gx0;
    const guideH = gy1 - gy0;
    if (guideW < 30 || guideH < 45) return null;

    const grayX = new Float32Array(w * h);
    const grayY = new Float32Array(w * h);
    const satX = new Float32Array(w * h);
    const satY = new Float32Array(w * h);
    const gray = planes.gray;
    const saturation = planes.saturation;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const index = y * w + x;
        grayX[index] = (
          -gray[index - w - 1] - 2 * gray[index - 1] - gray[index + w - 1]
          + gray[index - w + 1] + 2 * gray[index + 1] + gray[index + w + 1]
        ) / 4;
        grayY[index] = (
          -gray[index - w - 1] - 2 * gray[index - w] - gray[index - w + 1]
          + gray[index + w - 1] + 2 * gray[index + w] + gray[index + w + 1]
        ) / 4;
        satX[index] = (
          -saturation[index - w - 1] - 2 * saturation[index - 1] - saturation[index + w - 1]
          + saturation[index - w + 1] + 2 * saturation[index + 1] + saturation[index + w + 1]
        ) / 4;
        satY[index] = (
          -saturation[index - w - 1] - 2 * saturation[index - w] - saturation[index - w + 1]
          + saturation[index + w - 1] + 2 * saturation[index + w] + saturation[index + w + 1]
        ) / 4;
      }
    }

    // Only the border bands are searched; card artwork in the central area is excluded.
    const padX = guideW * 0.15;
    const padY = guideH * 0.15;
    const spanX0 = gx0 + guideW * 0.12;
    const spanX1 = gx1 - guideW * 0.12;
    const spanY0 = gy0 + guideH * 0.12;
    const spanY1 = gy1 - guideH * 0.12;
    const guideCenterX = (gx0 + gx1) / 2;
    const guideCenterY = (gy0 + gy1) / 2;
    const gradientAt = (x, y, nx, ny) => {
      const px = Math.round(x);
      const py = Math.round(y);
      if (px < 1 || py < 1 || px >= w - 1 || py >= h - 1) return 0;
      const index = py * w + px;
      return Math.abs(grayX[index] * nx + grayY[index] * ny)
        + 0.25 * Math.abs(satX[index] * nx + satY[index] * ny);
    };

    let ringStrength = 0;
    let ringSamples = 0;
    const roiX0 = Math.max(2, Math.floor(gx0 - padX));
    const roiX1 = Math.min(w - 2, Math.ceil(gx1 + padX));
    const roiY0 = Math.max(2, Math.floor(gy0 - padY));
    const roiY1 = Math.min(h - 2, Math.ceil(gy1 + padY));
    for (let y = roiY0; y < roiY1; y += 2) {
      for (let x = roiX0; x < roiX1; x += 2) {
        const horizontalBand = x >= spanX0 && x <= spanX1
          && (Math.abs(y - gy0) <= padY || Math.abs(y - gy1) <= padY);
        const verticalBand = y >= spanY0 && y <= spanY1
          && (Math.abs(x - gx0) <= padX || Math.abs(x - gx1) <= padX);
        if (!horizontalBand && !verticalBand) continue;
        const index = y * w + x;
        ringStrength += Math.hypot(grayX[index], grayY[index])
          + 0.25 * Math.hypot(satX[index], satY[index]);
        ringSamples++;
      }
    }
    const edgeThreshold = Math.max(7, (ringSamples ? ringStrength / ringSamples : 0) * 1.1)
      * thresholdScale;

    const findLines = (orientation, edgePosition, halfBand, start, end, center) => {
      const candidates = [];
      const sampleCount = 20;
      for (let base = Math.max(2, Math.floor(edgePosition - halfBand));
        base <= Math.min((orientation === "horizontal" ? h : w) - 3, Math.ceil(edgePosition + halfBand));
        base++) {
        for (let slopeStep = -4; slopeStep <= 4; slopeStep++) {
          const slope = slopeStep * 0.025;
          const normalLength = Math.hypot(1, slope);
          const nx = orientation === "horizontal" ? -slope / normalLength : 1 / normalLength;
          const ny = orientation === "horizontal" ? 1 / normalLength : -slope / normalLength;
          let support = 0;
          let total = 0;
          for (let sample = 0; sample < sampleCount; sample++) {
            const position = start + (end - start) * (sample + 0.5) / sampleCount;
            const x = orientation === "horizontal" ? position : base + slope * (position - center);
            const y = orientation === "horizontal" ? base + slope * (position - center) : position;
            let peak = 0;
            for (let offset = -3; offset <= 3; offset++) {
              peak = Math.max(peak, gradientAt(x + nx * offset, y + ny * offset, nx, ny));
            }
            total += Math.min(peak, edgeThreshold * 3);
            if (peak >= edgeThreshold) support++;
          }
          const supportRatio = support / sampleCount;
          const meanStrength = total / sampleCount;
          if (supportRatio < 0.38 || meanStrength < edgeThreshold * 0.75) continue;
          const signalScore = supportRatio * 0.72
            + Math.min(1, meanStrength / (edgeThreshold * 2.4)) * 0.28;
          const alignment = 1 - Math.min(1, Math.abs(base - edgePosition) / Math.max(1, halfBand));
          candidates.push({
            base,
            slope,
            score: signalScore,
            rank: signalScore * 0.75 + alignment * 0.25,
            support: supportRatio
          });
        }
      }
      candidates.sort((a, b) => b.rank - a.rank);
      const selected = [];
      for (const candidate of candidates) {
        if (selected.some((other) => Math.abs(candidate.base - other.base) < 3
          && Math.abs(candidate.slope - other.slope) < 0.035)) continue;
        selected.push(candidate);
        if (selected.length >= 8) break;
      }
      return selected;
    };

    const topLines = findLines("horizontal", gy0, padY, spanX0, spanX1, guideCenterX);
    const bottomLines = findLines("horizontal", gy1, padY, spanX0, spanX1, guideCenterX);
    const leftLines = findLines("vertical", gx0, padX, spanY0, spanY1, guideCenterY);
    const rightLines = findLines("vertical", gx1, padX, spanY0, spanY1, guideCenterY);
    if (!topLines.length || !bottomLines.length || !leftLines.length || !rightLines.length) return null;

    const horizontalLine = (candidate) => [
      { x: gx0 - padX, y: candidate.base + candidate.slope * (gx0 - padX - guideCenterX) },
      { x: gx1 + padX, y: candidate.base + candidate.slope * (gx1 + padX - guideCenterX) }
    ];
    const verticalLine = (candidate) => [
      { x: candidate.base + candidate.slope * (gy0 - padY - guideCenterY), y: gy0 - padY },
      { x: candidate.base + candidate.slope * (gy1 + padY - guideCenterY), y: gy1 + padY }
    ];
    const best = { confidence: 0 };
    for (const top of topLines) {
      for (const bottom of bottomLines) {
        const topLine = horizontalLine(top);
        const bottomLine = horizontalLine(bottom);
        for (const left of leftLines) {
          const leftLine = verticalLine(left);
          for (const right of rightLines) {
            const rightLine = verticalLine(right);
            const corners = [
              lineIntersect(leftLine[0], leftLine[1], topLine[0], topLine[1]),
              lineIntersect(rightLine[0], rightLine[1], topLine[0], topLine[1]),
              lineIntersect(rightLine[0], rightLine[1], bottomLine[0], bottomLine[1]),
              lineIntersect(leftLine[0], leftLine[1], bottomLine[0], bottomLine[1])
            ];
            if (corners.some((point) => !point)
              || corners.some((point) => point.x < 1 || point.y < 1 || point.x >= w - 1 || point.y >= h - 1)) continue;
            const geometry = quadGeometry(corners);
            if (!geometry
              || geometry.aspect < CARD_ASPECT * 0.88
              || geometry.aspect > CARD_ASPECT * 1.12
              || geometry.angles.some((angle) => angle < 70 || angle > 110)
              || geometry.parallelError > 0.42
              || geometry.parallelAngle > 20) continue;

            const centerX = corners.reduce((sum, point) => sum + point.x, 0) / 4;
            const centerY = corners.reduce((sum, point) => sum + point.y, 0) / 4;
            const offsetX = Math.abs(centerX - guideCenterX) / guideW;
            const offsetY = Math.abs(centerY - guideCenterY) / guideH;
            if (offsetX > 0.15 || offsetY > 0.15) continue;
            const areaRatio = geometry.area / (guideW * guideH);
            if (areaRatio < 0.70 || areaRatio > 1.30) continue;
            const sideScores = [top.score, right.score, bottom.score, left.score];
            const minimumSideScore = Math.min(...sideScores);
            if (minimumSideScore < 0.43) continue;

            const averageSideScore = sideScores.reduce((sum, score) => sum + score, 0) / 4;
            const alignmentError = (
              Math.abs(top.base - gy0) / padY
              + Math.abs(right.base - gx1) / padX
              + Math.abs(bottom.base - gy1) / padY
              + Math.abs(left.base - gx0) / padX
            ) / 4;
            const alignmentScore = 1 - Math.min(1, alignmentError);
            const aspectScore = 1 - Math.min(1, Math.abs(geometry.aspect / CARD_ASPECT - 1) / 0.12);
            const centerScore = 1 - Math.max(offsetX, offsetY) / 0.15;
            const areaScore = 1 - Math.min(1, Math.abs(areaRatio - 1) / 0.30);
            const confidence = averageSideScore * 0.58
              + alignmentScore * 0.17
              + aspectScore * 0.13
              + centerScore * 0.08
              + areaScore * 0.04;
            if (confidence <= best.confidence) continue;

            const minX = Math.min(...corners.map((point) => point.x));
            const maxX = Math.max(...corners.map((point) => point.x));
            const minY = Math.min(...corners.map((point) => point.y));
            const maxY = Math.max(...corners.map((point) => point.y));
            const focus = laplacianVariance(
              planes.rawGray, w, h,
              Math.floor(minX), Math.floor(minY), Math.ceil(maxX), Math.ceil(maxY)
            );
            best.confidence = confidence;
            best.result = {
              box: { x: minX / w, y: minY / h, w: (maxX - minX) / w, h: (maxY - minY) / h },
              corners: corners.map((point) => ({ x: point.x / w, y: point.y / h })),
              focus,
              edgeScore: averageSideScore * 100,
              confidence,
              aspect: geometry.aspect,
              thresholdScale
            };
            best.minimumSideScore = minimumSideScore;
          }
        }
      }
    }

    if (!best.result) return null;
    lastConfidence = best.result.confidence;
    lastEdgeScore = best.result.edgeScore;
    lastFocusScore = best.result.focus;
    if (best.minimumSideScore < 0.43 || best.result.confidence < CONF_MIN * thresholdScale) return null;
    return best.result;
  }

  function normalizeLineAngle(angle) {
    while (angle < 0) angle += Math.PI;
    while (angle >= Math.PI) angle -= Math.PI;
    return angle;
  }

  function lineAngleDifference(a, b) {
    const difference = Math.abs(normalizeLineAngle(a) - normalizeLineAngle(b));
    return Math.min(difference, Math.PI - difference);
  }

  function meanLineAngle(a, b) {
    return normalizeLineAngle(Math.atan2(Math.sin(2 * a) + Math.sin(2 * b),
      Math.cos(2 * a) + Math.cos(2 * b)) / 2);
  }

  function orderCardQuad(points) {
    const center = points.reduce((sum, point) => ({
      x: sum.x + point.x / 4,
      y: sum.y + point.y / 4
    }), { x: 0, y: 0 });
    const cyclic = points.slice().sort((a, b) => (
      Math.atan2(a.y - center.y, a.x - center.x)
      - Math.atan2(b.y - center.y, b.x - center.x)
    ));
    const signedArea = cyclic.reduce((sum, point, index) => {
      const next = cyclic[(index + 1) % 4];
      return sum + point.x * next.y - next.x * point.y;
    }, 0);
    if (signedArea < 0) cyclic.reverse();
    const lengths = cyclic.map((point, index) => {
      const next = cyclic[(index + 1) % 4];
      return Math.hypot(next.x - point.x, next.y - point.y);
    });
    const shortEdge = lengths[0] + lengths[2] <= lengths[1] + lengths[3] ? 0 : 1;
    let ux = cyclic[(shortEdge + 1) % 4].x - cyclic[shortEdge].x;
    let uy = cyclic[(shortEdge + 1) % 4].y - cyclic[shortEdge].y;
    const shortLength = Math.hypot(ux, uy) || 1;
    ux /= shortLength;
    uy /= shortLength;
    if (ux < 0) {
      ux = -ux;
      uy = -uy;
    }
    let vx = -uy;
    let vy = ux;
    if (vy < 0) {
      vx = -vx;
      vy = -vy;
    }
    const projected = cyclic.map((point) => ({
      point,
      u: point.x * ux + point.y * uy,
      v: point.x * vx + point.y * vy
    })).sort((a, b) => a.v - b.v);
    const top = projected.slice(0, 2).sort((a, b) => a.u - b.u);
    const bottom = projected.slice(2).sort((a, b) => a.u - b.u);
    return [top[0].point, top[1].point, bottom[1].point, bottom[0].point];
  }

  function detectTiltedCardQuad(vid, guideNorm) {
    const vw = vid.videoWidth || vid.width || 0;
    const vh = vid.videoHeight || vid.height || 0;
    if (!vw || !vh || !guideNorm?.w || !guideNorm?.h) return null;

    const scale = Math.min(1, ANALYZE_MAX / vw);
    const w = Math.max(64, Math.round(vw * scale));
    const h = Math.max(64, Math.round(vh * scale));
    if (!workCanvas) workCanvas = document.createElement("canvas");
    workCanvas.width = w;
    workCanvas.height = h;
    const context = workCanvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(vid, 0, 0, w, h);
    const data = context.getImageData(0, 0, w, h).data;
    const planes = gaussianBlurRgb(data, w, h);
    const config = TILTED_CANDIDATE_CONFIG;
    const guide = {
      x0: Math.max(2, Math.floor(guideNorm.x * w)),
      y0: Math.max(2, Math.floor(guideNorm.y * h)),
      x1: Math.min(w - 2, Math.ceil((guideNorm.x + guideNorm.w) * w)),
      y1: Math.min(h - 2, Math.ceil((guideNorm.y + guideNorm.h) * h))
    };
    const guideW = guide.x1 - guide.x0;
    const guideH = guide.y1 - guide.y0;
    if (guideW < 30 || guideH < 45) return null;
    const roi = {
      x0: Math.max(2, Math.floor(guide.x0 - guideW * config.roiMarginX)),
      y0: Math.max(2, Math.floor(guide.y0 - guideH * config.roiMarginY)),
      x1: Math.min(w - 2, Math.ceil(guide.x1 + guideW * config.roiMarginX)),
      y1: Math.min(h - 2, Math.ceil(guide.y1 + guideH * config.roiMarginY))
    };

    const edgePoints = [];
    const edgeMagnitude = new Float32Array(w * h);
    const gradientX = new Float32Array(w * h);
    const gradientY = new Float32Array(w * h);
    const backSide = window.__singleGuideSide === "back";
    const edgeFloor = config.gradientFloor * (backSide ? 0.4 : 1);
    for (let y = roi.y0 + 1; y < roi.y1 - 1; y++) {
      for (let x = roi.x0 + 1; x < roi.x1 - 1; x++) {
        const index = y * w + x;
        const redX = (
          -planes.r[index - w - 1] - 2 * planes.r[index - 1] - planes.r[index + w - 1]
          + planes.r[index - w + 1] + 2 * planes.r[index + 1] + planes.r[index + w + 1]
        ) / 4;
        const redY = (
          -planes.r[index - w - 1] - 2 * planes.r[index - w] - planes.r[index - w + 1]
          + planes.r[index + w - 1] + 2 * planes.r[index + w] + planes.r[index + w + 1]
        ) / 4;
        const greenX = (
          -planes.g[index - w - 1] - 2 * planes.g[index - 1] - planes.g[index + w - 1]
          + planes.g[index - w + 1] + 2 * planes.g[index + 1] + planes.g[index + w + 1]
        ) / 4;
        const greenY = (
          -planes.g[index - w - 1] - 2 * planes.g[index - w] - planes.g[index - w + 1]
          + planes.g[index + w - 1] + 2 * planes.g[index + w] + planes.g[index + w + 1]
        ) / 4;
        const blueX = (
          -planes.b[index - w - 1] - 2 * planes.b[index - 1] - planes.b[index + w - 1]
          + planes.b[index - w + 1] + 2 * planes.b[index + 1] + planes.b[index + w + 1]
        ) / 4;
        const blueY = (
          -planes.b[index - w - 1] - 2 * planes.b[index - w] - planes.b[index - w + 1]
          + planes.b[index + w - 1] + 2 * planes.b[index + w] + planes.b[index + w + 1]
        ) / 4;
        let directionX = redX, directionY = redY;
        let strength = Math.hypot(redX, redY);
        const greenStrength = Math.hypot(greenX, greenY);
        if (greenStrength > strength) {
          directionX = greenX; directionY = greenY; strength = greenStrength;
        }
        const blueStrength = Math.hypot(blueX, blueY);
        if (blueStrength > strength) {
          directionX = blueX; directionY = blueY; strength = blueStrength;
        }
        edgeMagnitude[index] = strength;
        gradientX[index] = directionX;
        gradientY[index] = directionY;
        if (strength < edgeFloor) continue;
        const gx = directionX;
        const gy = directionY;
        edgePoints.push({
          x, y, strength,
          normalAngle: normalizeLineAngle(Math.atan2(gy, gx))
        });
      }
    }
    if (edgePoints.length < config.minLinePoints * 4
      || edgePoints.length > config.maxCandidateCount * 32) return null;

    const angleStep = Math.PI / config.angleBins;
    const rhoOffset = Math.ceil(Math.hypot(w, h));
    const rhoBins = Math.ceil(rhoOffset * 2 / config.rhoStep) + 1;
    const accumulator = new Uint16Array(config.angleBins * rhoBins);
    for (const point of edgePoints) {
      const baseAngle = Math.round(point.normalAngle / angleStep) % config.angleBins;
      for (let offset = -1; offset <= 1; offset++) {
        const angleIndex = (baseAngle + offset + config.angleBins) % config.angleBins;
        const theta = angleIndex * angleStep;
        const rho = point.x * Math.cos(theta) + point.y * Math.sin(theta);
        const rhoIndex = Math.round((rho + rhoOffset) / config.rhoStep);
        if (rhoIndex >= 0 && rhoIndex < rhoBins) {
          accumulator[angleIndex * rhoBins + rhoIndex]++;
        }
      }
    }

    const peaks = [];
    const suppressed = new Uint8Array(accumulator.length);
    for (let count = 0; count < config.peakCount; count++) {
      let peakIndex = -1;
      let peakVotes = config.minLinePoints;
      for (let angle = 0; angle < config.angleBins; angle++) {
        const offset = angle * rhoBins;
        for (let rho = 1; rho < rhoBins - 1; rho++) {
          const index = offset + rho;
          if (!suppressed[index] && accumulator[index] > peakVotes) {
            peakVotes = accumulator[index];
            peakIndex = index;
          }
        }
      }
      if (peakIndex < 0) break;
      const angleIndex = Math.floor(peakIndex / rhoBins);
      const rhoIndex = peakIndex % rhoBins;
      const theta = angleIndex * angleStep;
      const rho = rhoIndex * config.rhoStep - rhoOffset;
      peaks.push({ theta, rho, votes: peakVotes });
      for (let da = -config.peakNmsAngle; da <= config.peakNmsAngle; da++) {
        const angle = (angleIndex + da + config.angleBins) % config.angleBins;
        for (let dr = -config.peakNmsRho; dr <= config.peakNmsRho; dr++) {
          const r = rhoIndex + dr;
          if (r >= 0 && r < rhoBins) suppressed[angle * rhoBins + r] = 1;
        }
      }
    }
    if (peaks.length < 4) return null;

    const lines = [];
    const maxSpan = Math.hypot(roi.x1 - roi.x0, roi.y1 - roi.y0);
    for (const peak of peaks) {
      const nx = Math.cos(peak.theta);
      const ny = Math.sin(peak.theta);
      const points = [];
      let minProjection = Infinity;
      let maxProjection = -Infinity;
      for (const point of edgePoints) {
        const distance = Math.abs(point.x * nx + point.y * ny - peak.rho);
        if (distance > config.lineFitTolerance) continue;
        const alignment = Math.abs(
          Math.cos(point.normalAngle) * nx + Math.sin(point.normalAngle) * ny
        );
        if (alignment < 0.52) continue;
        points.push(point);
        const projection = point.x * -ny + point.y * nx;
        minProjection = Math.min(minProjection, projection);
        maxProjection = Math.max(maxProjection, projection);
      }
      if (points.length < config.minLinePoints
        || maxProjection - minProjection < config.minLineSpan) continue;
      const fit = fitLineRansac(points, 32, config.lineFitTolerance);
      if (!fit) continue;
      let lineNx = -fit.dy;
      let lineNy = fit.dx;
      if (lineNx < 0 || (Math.abs(lineNx) < 1e-6 && lineNy < 0)) {
        lineNx = -lineNx;
        lineNy = -lineNy;
      }
      const line = {
        ...fit,
        angle: normalizeLineAngle(Math.atan2(lineNy, lineNx) + Math.PI / 2),
        rho: fit.mx * lineNx + fit.my * lineNy,
        span: maxProjection - minProjection,
        support: points.length / Math.max(1, maxProjection - minProjection),
        votes: peak.votes
      };
      if (lines.some((other) => (
        lineAngleDifference(line.angle, other.angle) < config.lineDedupAngle
        && Math.abs(line.rho - other.rho) < config.lineDedupDistance
      ))) continue;
      lines.push(line);
    }
    if (lines.length < 4) return null;

    const linePairs = [];
    for (let first = 0; first < lines.length; first++) {
      for (let second = first + 1; second < lines.length; second++) {
        const a = lines[first];
        const b = lines[second];
        if (lineAngleDifference(a.angle, b.angle) > config.pairParallelAngle) continue;
        const separation = Math.abs(a.rho - b.rho);
        if (separation < config.minLineSpan || separation > maxSpan * 0.78) continue;
        const horizontal = lineAngleDifference(a.angle, 0) <= config.guideOrientationTolerance;
        const vertical = lineAngleDifference(a.angle, Math.PI / 2) <= config.guideOrientationTolerance;
        if (!horizontal && !vertical) continue;
        linePairs.push({
          a, b,
          axis: horizontal ? "horizontal" : "vertical",
          angle: meanLineAngle(a.angle, b.angle),
          strength: Math.min(a.support, b.support) * Math.min(a.votes, b.votes)
        });
      }
    }
    if (linePairs.length < 2) return null;

    const guideArea = guideW * guideH;
    const thresholdScale = window.__singleGuideSide === "back" ? 0.78 : 1;
    let best = null;
    let candidatesTested = 0;
    for (let first = 0; first < linePairs.length && candidatesTested < config.maxCandidateCount; first++) {
      const pairA = linePairs[first];
      for (let second = first + 1; second < linePairs.length && candidatesTested < config.maxCandidateCount; second++) {
        const pairB = linePairs[second];
        if (pairA.axis === pairB.axis) continue;
        const horizontalPair = pairA.axis === "horizontal" ? pairA : pairB;
        const verticalPair = pairA.axis === "vertical" ? pairA : pairB;
        if (!pairMatchesGuideSides(horizontalPair, "horizontal", guide, config.guideBandFraction)
          || !pairMatchesGuideSides(verticalPair, "vertical", guide, config.guideBandFraction)) continue;
        const orthogonalAngle = lineAngleDifference(pairA.angle, pairB.angle);
        if (orthogonalAngle < config.pairOrthogonalMin || orthogonalAngle > config.pairOrthogonalMax) continue;
        candidatesTested++;
        const points = [
          lineIntersect(pairA.a.p1, pairA.a.p2, pairB.a.p1, pairB.a.p2),
          lineIntersect(pairA.b.p1, pairA.b.p2, pairB.a.p1, pairB.a.p2),
          lineIntersect(pairA.b.p1, pairA.b.p2, pairB.b.p1, pairB.b.p2),
          lineIntersect(pairA.a.p1, pairA.a.p2, pairB.b.p1, pairB.b.p2)
        ];
        if (points.some((point) => !point || point.x < roi.x0 - 8 || point.x > roi.x1 + 8
          || point.y < roi.y0 - 8 || point.y > roi.y1 + 8)) continue;
        const corners = orderCardQuad(points);
        const geometry = quadGeometry(corners);
        if (!geometry
          || geometry.aspect < ASPECT_MIN * 0.92
          || geometry.aspect > ASPECT_MAX * 1.08
          || geometry.angles.some((angle) => angle < 52 || angle > 128)
          || geometry.parallelError > 0.48
          || geometry.parallelAngle > 25) continue;

        const areaRatio = geometry.area / guideArea;
        if (areaRatio < 0.65 || areaRatio > 0.98) continue;
        const minX = Math.min(...corners.map((point) => point.x));
        const maxX = Math.max(...corners.map((point) => point.x));
        const minY = Math.min(...corners.map((point) => point.y));
        const maxY = Math.max(...corners.map((point) => point.y));
        if (minX < 1 || minY < 1 || maxX >= w - 1 || maxY >= h - 1) continue;
        const centerX = corners.reduce((sum, point) => sum + point.x, 0) / 4;
        const centerY = corners.reduce((sum, point) => sum + point.y, 0) / 4;
        const offsetX = Math.abs(centerX - (guide.x0 + guide.x1) / 2) / guideW;
        const offsetY = Math.abs(centerY - (guide.y0 + guide.y1) / 2) / guideH;
        if (offsetX > config.roiMarginX + 0.2 || offsetY > config.roiMarginY + 0.2) continue;

        const edgeScore = perimeterEdgeScore(edgeMagnitude, w, corners);
        const edgeSupport = perimeterEdgeSupport(
          gradientX, gradientY, w, h, corners, edgeFloor
        );
        if (edgeSupport.minimum < 0.12 || edgeSupport.average < 0.30) continue;
        const aspectScore = 1 - Math.min(1, Math.abs(geometry.aspect - CARD_ASPECT) / 0.30);
        const areaScore = 1 - Math.min(1, Math.abs(areaRatio - 0.82) / 0.33);
        const centerDistance = Math.hypot(offsetX, offsetY);
        const centerScore = 1 - Math.min(1, centerDistance / 0.9);
        const supportScore = edgeSupport.average * 0.65 + edgeSupport.minimum * 0.35;
        const separation = cardBackgroundSeparation(data, w, h, corners);
        const confidence = aspectScore * 0.22
          + areaScore * 0.12
          + centerScore * 0.10
          + supportScore * 0.34
          + Math.min(1, edgeScore / 80) * 0.12
          + separation.score * 0.10;
        if (confidence < CONF_MIN * thresholdScale) continue;
        const score = confidence * 0.75 + Math.min(1, pairA.strength + pairB.strength) * 0.25;
        if (best && score <= best.score) continue;
        const focus = laplacianVariance(
          planes.rawGray, w, h,
          Math.floor(minX), Math.floor(minY), Math.ceil(maxX), Math.ceil(maxY)
        );
        best = {
          score,
          result: {
            box: { x: minX / w, y: minY / h, w: (maxX - minX) / w, h: (maxY - minY) / h },
            corners: corners.map((point) => ({ x: point.x / w, y: point.y / h })),
            focus,
            edgeScore,
            confidence,
            aspect: geometry.aspect,
            backgroundSeparation: separation,
            thresholdScale
          }
        };
      }
    }
    return best?.result || null;
  }

  function detectCardQuad(vid, guideNorm) {
    const legacy = detectCardQuadLegacy(vid, guideNorm);
    const tilted = detectTiltedCardQuad(vid, guideNorm);
    if (!tilted || (legacy && legacy.confidence >= tilted.confidence)) return legacy;
    lastFocusScore = tilted.focus;
    lastEdgeScore = tilted.edgeScore;
    lastConfidence = tilted.confidence;
    lastThresholdScale = tilted.thresholdScale;
    return tilted;
  }

  function detectCardQuadLegacy(vid, guideNorm) {
    lastFocusScore = 0;
    lastEdgeScore = 0;
    lastConfidence = 0;
    const backSide = window.__singleGuideSide === "back";
    lastThresholdScale = backSide ? 0.78 : 1;
    const vw = vid.videoWidth || vid.width || 0;
    const vh = vid.videoHeight || vid.height || 0;
    if (!vw || !vh) return null;

    const scale = Math.min(1, ANALYZE_MAX / vw);
    const w = Math.max(64, Math.round(vw * scale));
    const h = Math.max(64, Math.round(vh * scale));
    if (!workCanvas) workCanvas = document.createElement("canvas");
    workCanvas.width = w;
    workCanvas.height = h;
    const ctx = workCanvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(vid, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const gx0 = Math.max(2, Math.floor(guideNorm.x * w));
    const gy0 = Math.max(2, Math.floor(guideNorm.y * h));
    const gx1 = Math.min(w - 3, Math.ceil((guideNorm.x + guideNorm.w) * w));
    const gy1 = Math.min(h - 3, Math.ceil((guideNorm.y + guideNorm.h) * h));
    const guideArea = Math.max(1, (gx1 - gx0) * (gy1 - gy0));

    // ガイド枠の外側帯から背景色（机）を推定 — 複数サンプルの平均/分散
    const bgLabs = [];
    const pushBg = (x, y) => {
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return;
      const i = (y * w + x) * 4;
      bgLabs.push(rgbToLab(data[i], data[i + 1], data[i + 2]));
    };
    for (let x = Math.max(1, gx0 - 10); x <= Math.min(w - 2, gx1 + 10); x += 2) {
      pushBg(x, Math.max(1, gy0 - 8));
      pushBg(x, Math.min(h - 2, gy1 + 8));
    }
    for (let y = Math.max(1, gy0 - 10); y <= Math.min(h - 2, gy1 + 8); y += 2) {
      pushBg(Math.max(1, gx0 - 8), y);
      pushBg(Math.min(w - 2, gx1 + 8), y);
    }
    if (bgLabs.length < 10) return null;

    let meanL = 0, meanA = 0, meanB = 0;
    for (const lab of bgLabs) {
      meanL += lab.L; meanA += lab.a; meanB += lab.b;
    }
    meanL /= bgLabs.length; meanA /= bgLabs.length; meanB /= bgLabs.length;
    let varE = 0;
    for (const lab of bgLabs) {
      const d = deltaE(lab, { L: meanL, a: meanA, b: meanB });
      varE += d * d;
    }
    const bgStd = Math.sqrt(varE / bgLabs.length);
    const bgLab = { L: meanL, a: meanA, b: meanB };
    // 背景が均一なほど色差閾値を下げ、ばらつくほど上げる
    const dEThrSoft = Math.max(9, Math.min(18, 8 + bgStd * 0.85));
    const dEThrHard = Math.max(16, Math.min(32, 14 + bgStd * 1.1));

    const padX = Math.max(2, Math.round((gx1 - gx0) * 0.025));
    const padY = Math.max(2, Math.round((gy1 - gy0) * 0.025));
    const rx0 = Math.max(2, gx0 + padX);
    const ry0 = Math.max(2, gy0 + padY);
    const rx1 = Math.min(w - 3, gx1 - padX);
    const ry1 = Math.min(h - 3, gy1 - padY);
    const rw = rx1 - rx0;
    const rh = ry1 - ry0;
    if (rw < 28 || rh < 28) return null;

    const planes = gaussianBlurRgb(data, w, h);
    const gray = planes.gray;
    const mask = new Uint8Array(w * h);
    const sobel = new Float32Array(w * h);
    const sobelX = new Float32Array(w * h);
    const sobelY = new Float32Array(w * h);

    const sobelPlane = (plane, i) => {
      const gx =
        -plane[i - w - 1] - 2 * plane[i - 1] - plane[i + w - 1] +
         plane[i - w + 1] + 2 * plane[i + 1] + plane[i + w + 1];
      const gy =
        -plane[i - w - 1] - 2 * plane[i - w] - plane[i - w + 1] +
         plane[i + w - 1] + 2 * plane[i + w] + plane[i + w + 1];
      return [gx, gy];
    };
    for (let y = ry0 + 1; y < ry1 - 1; y++) {
      for (let x = rx0 + 1; x < rx1 - 1; x++) {
        const i = y * w + x;
        const [redX, redY] = sobelPlane(planes.r, i);
        const [greenX, greenY] = sobelPlane(planes.g, i);
        const [blueX, blueY] = sobelPlane(planes.b, i);
        let directionX = redX, directionY = redY;
        let strength = Math.hypot(redX, redY);
        const greenStrength = Math.hypot(greenX, greenY);
        if (greenStrength > strength) {
          directionX = greenX; directionY = greenY; strength = greenStrength;
        }
        const blueStrength = Math.hypot(blueX, blueY);
        if (blueStrength > strength) {
          directionX = blueX; directionY = blueY; strength = blueStrength;
        }
        sobel[i] = strength;
        sobelX[i] = directionX;
        sobelY[i] = directionY;
      }
    }

    // 探索領域のエッジ分布から適応閾値
    let edgeSum = 0, edgeN = 0, edgeMax = 0;
    for (let y = ry0 + 2; y < ry1 - 2; y += 2) {
      for (let x = rx0 + 2; x < rx1 - 2; x += 2) {
        const e = sobel[y * w + x];
        edgeSum += e;
        edgeN++;
        if (e > edgeMax) edgeMax = e;
      }
    }
    const edgeMean = edgeN ? edgeSum / edgeN : 0;
    const otsuEdge = otsuThreshold(sobel, rx0 + 2, ry0 + 2, rx1 - 2, ry1 - 2, w);
    const lowTextureScene = edgeMean < 28 && otsuEdge < 30;
    const thresholdScale = backSide || lowTextureScene ? 0.78 : 1;
    lastThresholdScale = thresholdScale;
    const edgeThrSoft = Math.max(12 * thresholdScale, Math.min(32 * thresholdScale,
      Math.max(edgeMean * 1.25 + 5, otsuEdge * 0.38) * thresholdScale));
    const edgeThrHard = Math.max(28 * thresholdScale, Math.min(62 * thresholdScale,
      Math.max(edgeMean * 2.0 + 12, otsuEdge * 0.58) * thresholdScale));

    const rowScores = new Float32Array(rh);
    const colScores = new Float32Array(rw);
    for (let y = ry0; y < ry1; y++) {
      let rSum = 0;
      for (let x = rx0; x < rx1; x++) {
        const pi = (y * w + x) * 4;
        const lab = rgbToLab(data[pi], data[pi + 1], data[pi + 2]);
        const dE = deltaE(lab, bgLab);
        const edge = sobel[y * w + x];
        const lum = gray[y * w + x];
        // 強いスペキュラはエッジ誤認しやすいので色差必須
        const isGlare = lum > 245 && dE < dEThrHard && edge < edgeThrHard * 1.25;
        const hit =
          !isGlare && (
            (dE > dEThrSoft * 1.35 && edge > edgeThrSoft) ||
            dE > dEThrHard ||
            (dE > dEThrSoft * 1.5 && edge > edgeThrHard) ||
            edge > edgeThrHard * 1.25 ||
            (thresholdScale < 1
              && dE > Math.min(dEThrSoft * 0.72, edgeThrSoft * 0.25)
              && edge > edgeThrSoft)
          );
        if (hit) {
          mask[y * w + x] = 1;
          rSum += 1;
          colScores[x - rx0] += 1;
        }
      }
      rowScores[y - ry0] = rSum / rw;
    }
    for (let x = 0; x < rw; x++) colScores[x] /= rh;

    morphClean(mask, w, h, rx0, ry0, rx1, ry1);

    const component = selectCardMaskComponent(
      mask, w, h,
      { x0: rx0, y0: ry0, x1: rx1, y1: ry1 },
      { x0: gx0, y0: gy0, x1: gx1, y1: gy1 },
      guideArea
    );
    if (!component) return null;
    const componentBoundary = [];
    for (let y = ry0; y < ry1; y++) {
      for (let x = rx0; x < rx1; x++) {
        const i = y * w + x;
        if (component.labels[i] !== component.label) {
          mask[i] = 0;
          continue;
        }
        let boundary = false;
        for (let dy = -1; dy <= 1 && !boundary; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx, ny = y + dy;
            if (nx < rx0 || nx >= rx1 || ny < ry0 || ny >= ry1
              || component.labels[ny * w + nx] !== component.label) {
              boundary = true;
              break;
            }
          }
        }
        if (boundary) componentBoundary.push({ x, y });
      }
    }
    fillConvexHull(mask, w, h, componentBoundary, { x0: rx0, y0: ry0, x1: rx1, y1: ry1 });

    // 選択したカード成分だけを使って投影を再集計
    rowScores.fill(0);
    colScores.fill(0);
    for (let y = ry0; y < ry1; y++) {
      let rSum = 0;
      for (let x = rx0; x < rx1; x++) {
        if (mask[y * w + x]) {
          rSum++;
          colScores[x - rx0]++;
        }
      }
      rowScores[y - ry0] = rSum / rw;
    }
    for (let x = 0; x < rw; x++) colScores[x] /= rh;

    const densThr = 0.18;
    const yBound = findProjectionBounds(rowScores, densThr);
    const xBound = findProjectionBounds(colScores, densThr);
    if (!yBound || !xBound) return null;

    const top = yBound.lo, bottom = yBound.hi, left = xBound.lo, right = xBound.hi;
    const boxW = right - left + 1;
    const boxH = bottom - top + 1;
    const roughAspect = boxH / Math.max(1, boxW);
    if (roughAspect < ASPECT_MIN * 0.82 || roughAspect > ASPECT_MAX * 1.18) return null;

    const absX0 = rx0 + left;
    const absY0 = ry0 + top;
    const absX1 = rx0 + right;
    const absY1 = ry0 + bottom;
    const roughAreaRatio = (boxW * boxH) / guideArea;
    if (roughAreaRatio < 0.35 || roughAreaRatio > 1.35) return null;
    if (boxW < (gx1 - gx0) * 0.50 || boxH < (gy1 - gy0) * 0.50) return null;

    // 4辺の境界点（マスク + 強いエッジ）
    const leftPts = [], rightPts = [], topPts = [], bottomPts = [];
    const scanPad = 4;
    const edgePick = Math.max(10 * thresholdScale, edgeThrSoft * 0.85);
    for (let y = absY0; y <= absY1; y += 1) {
      for (let x = Math.max(rx0, absX0 - scanPad); x <= Math.min(rx1 - 1, absX0 + boxW * 0.38); x++) {
        if (mask[y * w + x] && sobel[y * w + x] > edgePick) { leftPts.push({ x, y }); break; }
      }
      for (let x = Math.min(rx1 - 1, absX1 + scanPad); x >= Math.max(rx0, absX1 - boxW * 0.38); x--) {
        if (mask[y * w + x] && sobel[y * w + x] > edgePick) { rightPts.push({ x, y }); break; }
      }
    }
    for (let x = absX0; x <= absX1; x += 1) {
      for (let y = Math.max(ry0, absY0 - scanPad); y <= Math.min(ry1 - 1, absY0 + boxH * 0.38); y++) {
        if (mask[y * w + x] && sobel[y * w + x] > edgePick) { topPts.push({ x, y }); break; }
      }
      for (let y = Math.min(ry1 - 1, absY1 + scanPad); y >= Math.max(ry0, absY1 - boxH * 0.38); y--) {
        if (mask[y * w + x] && sobel[y * w + x] > edgePick) { bottomPts.push({ x, y }); break; }
      }
    }

    const L = fitLineRansac(leftPts.length >= 5 ? leftPts : [{ x: absX0, y: absY0 }, { x: absX0, y: absY1 }], 24, 1.6);
    const R = fitLineRansac(rightPts.length >= 5 ? rightPts : [{ x: absX1, y: absY0 }, { x: absX1, y: absY1 }], 24, 1.6);
    const T = fitLineRansac(topPts.length >= 5 ? topPts : [{ x: absX0, y: absY0 }, { x: absX1, y: absY0 }], 24, 1.6);
    const B = fitLineRansac(bottomPts.length >= 5 ? bottomPts : [{ x: absX0, y: absY1 }, { x: absX1, y: absY1 }], 24, 1.6);
    const profileSpan = (line, length) => [
      { x: line.mx - line.dx * length * 0.5, y: line.my - line.dy * length * 0.5 },
      { x: line.mx + line.dx * length * 0.5, y: line.my + line.dy * length * 0.5 }
    ];
    const sideLength = boxH;
    const horizontalSpan = boxW;
    const refine = (line, length) => {
      const [start, end] = profileSpan(line, length);
      return refineLineByNormalProfile(
        line, start, end, sobelX, sobelY, data, w, h, Math.max(12 * thresholdScale, edgeThrSoft * 0.55)
      );
    };
    const refinedL = refine(L, sideLength);
    const refinedR = refine(R, sideLength);
    const refinedT = refine(T, horizontalSpan);
    const refinedB = refine(B, horizontalSpan);

    let tl = lineIntersect(refinedL.p1, refinedL.p2, refinedT.p1, refinedT.p2);
    let tr = lineIntersect(refinedR.p1, refinedR.p2, refinedT.p1, refinedT.p2);
    let br = lineIntersect(refinedR.p1, refinedR.p2, refinedB.p1, refinedB.p2);
    let bl = lineIntersect(refinedL.p1, refinedL.p2, refinedB.p1, refinedB.p2);

    const fallback = [
      { x: absX0, y: absY0 },
      { x: absX1, y: absY0 },
      { x: absX1, y: absY1 },
      { x: absX0, y: absY1 }
    ];
    if (!tl || !tr || !br || !bl) {
      [tl, tr, br, bl] = fallback;
    } else {
      const clamp = (p) => ({
        x: Math.max(rx0, Math.min(rx1, p.x)),
        y: Math.max(ry0, Math.min(ry1, p.y))
      });
      tl = clamp(tl); tr = clamp(tr); br = clamp(br); bl = clamp(bl);
      const qw = ((tr.x + br.x) - (tl.x + bl.x)) / 2;
      const qh = ((bl.y + br.y) - (tl.y + tr.y)) / 2;
      if (qw < 10 || qh < 10 || qh / qw < ASPECT_MIN * 0.90 || qh / qw > ASPECT_MAX * 1.10) {
        [tl, tr, br, bl] = fallback;
      }
    }

    const center = {
      x: (tl.x + tr.x + br.x + bl.x) / 4,
      y: (tl.y + tr.y + br.y + bl.y) / 4
    };
    tl = refineCorner(gray, sobel, w, h, tl, center);
    tr = refineCorner(gray, sobel, w, h, tr, center);
    br = refineCorner(gray, sobel, w, h, br, center);
    bl = refineCorner(gray, sobel, w, h, bl, center);

    const cornersPx = [tl, tr, br, bl];
    const geometry = quadGeometry(cornersPx);
    if (!geometry
      || geometry.aspect < ASPECT_MIN
      || geometry.aspect > ASPECT_MAX
      || geometry.angles.some((angle) => Math.abs(angle - 90) > 20)
      || geometry.parallelError > 0.36
      || geometry.parallelAngle > 22) return null;

    const minX = Math.min(...cornersPx.map((point) => point.x));
    const maxX = Math.max(...cornersPx.map((point) => point.x));
    const minY = Math.min(...cornersPx.map((point) => point.y));
    const maxY = Math.max(...cornersPx.map((point) => point.y));
    const boxArea = Math.max(1, (maxX - minX) * (maxY - minY));
    const areaRatio = geometry.area / guideArea;
    if (areaRatio < 0.65 || areaRatio > 0.98) return null;
    const overlapWidth = Math.max(0, Math.min(maxX, gx1) - Math.max(minX, gx0));
    const overlapHeight = Math.max(0, Math.min(maxY, gy1) - Math.max(minY, gy0));
    const overlapRatio = overlapWidth * overlapHeight / boxArea;
    if (overlapRatio < 0.72) return null;
    const centerX = (tl.x + tr.x + br.x + bl.x) / 4;
    const centerY = (tl.y + tr.y + br.y + bl.y) / 4;
    const centerDistance = Math.hypot(
      (centerX - (gx0 + gx1) / 2) / Math.max(1, gx1 - gx0),
      (centerY - (gy0 + gy1) / 2) / Math.max(1, gy1 - gy0)
    );
    if (centerDistance > 0.52) return null;
    const focus = laplacianVariance(planes.rawGray, w, h, absX0, absY0, absX1 + 1, absY1 + 1);
    const edgeScore = perimeterEdgeScore(sobel, w, cornersPx);
    const edgeSupport = perimeterEdgeSupport(
      sobelX, sobelY, w, h, cornersPx, Math.max(14 * thresholdScale, edgeThrSoft * 0.55)
    );
    const separation = cardBackgroundSeparation(data, w, h, cornersPx);
    lastFocusScore = focus;
    lastEdgeScore = edgeScore;

    // 面積・アスペクト・エッジ・ピントから信頼度
    const aspectScore = 1 - Math.min(1, Math.abs(geometry.aspect - CARD_ASPECT) / 0.24);
    const areaScore = 1 - Math.min(1, Math.abs(areaRatio - 0.82) / 0.33);
    const centerScore = 1 - Math.min(1, centerDistance / 0.52);
    const overlapScore = Math.min(1, overlapRatio);
    const angleError = Math.max(...geometry.angles.map((angle) => Math.abs(angle - 90)));
    const geometryScore = 1 - Math.max(
      Math.min(1, angleError / 35),
      Math.min(1, geometry.parallelError / 0.5)
    );
    const focusScoreN = Math.max(0, Math.min(1, focus / 55));
    const edgeScoreN = Math.max(0, Math.min(1, edgeScore / (65 * thresholdScale)));
    const confidence =
      aspectScore * 0.25 +
      areaScore * 0.14 +
      overlapScore * 0.18 +
      centerScore * 0.12 +
      geometryScore * 0.10 +
      focusScoreN * 0.07 +
      edgeScoreN * 0.06 +
      separation.score * 0.08;
    lastConfidence = confidence;

    if (edgeSupport.minimum < 0.24 * thresholdScale
      || edgeSupport.average < 0.45 * thresholdScale
      || edgeScore < EDGE_MIN * thresholdScale * 0.65
      || confidence < CONF_MIN * thresholdScale) return null;

    return {
      box: {
        x: minX / w,
        y: minY / h,
        w: (maxX - minX) / w,
        h: (maxY - minY) / h
      },
      corners: [
        { x: tl.x / w, y: tl.y / h },
        { x: tr.x / w, y: tr.y / h },
        { x: br.x / w, y: br.y / h },
        { x: bl.x / w, y: bl.y / h }
      ],
      focus,
      edgeScore,
      confidence,
      aspect: geometry.aspect,
      backgroundSeparation: separation,
      thresholdScale
    };
  }

  function coverScreenPoint(corner, video, overlay) {
    const viewW = video.clientWidth || video.getBoundingClientRect().width;
    const viewH = video.clientHeight || video.getBoundingClientRect().height;
    const scale = Math.max(viewW / video.videoWidth, viewH / video.videoHeight);
    const renderedW = video.videoWidth * scale;
    const renderedH = video.videoHeight * scale;
    const cropX = (viewW - renderedW) / 2;
    const cropY = (viewH - renderedH) / 2;
    const videoRect = video.getBoundingClientRect();
    const overlayRect = overlay.getBoundingClientRect();
    return {
      x: videoRect.left - overlayRect.left + cropX + corner.x * renderedW,
      y: videoRect.top - overlayRect.top + cropY + corner.y * renderedH
    };
  }

  function overlayStillVisible() {
    return !!(currentCorners && currentCorners.length === 4 && lastTrackedAt
      && performance.now() - lastTrackedAt <= OVERLAY_GRACE_MS);
  }

  function setGuideFrameTracking(tracking) {
    const frame = document.getElementById("single-guide-frame");
    if (frame) frame.classList.toggle("is-tracking", !!tracking);
  }

  function drawOverlay(cv, box, corners, progress, focused, confident, hasDetection, coverMap) {
    const rect = cv.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const width = Math.round(rect.width * devicePixelRatio);
    const height = Math.round(rect.height * devicePixelRatio);
    if (cv.width !== width) cv.width = width;
    if (cv.height !== height) cv.height = height;
    const ctx = cv.getContext("2d");
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (!box && !corners) return;

    const isLocked = progress >= 1 && focused && confident;
    const color = isLocked ? "#10b981" : progress >= 0.35 ? "#34d399" : "#a855f7";

    if (corners && corners.length === 4) {
      const video = document.getElementById("single-guide-vid");
      const pts = corners.map((c) => coverScreenPoint(c, video, cv));
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fillStyle = isLocked ? "rgba(16, 185, 129, 0.14)" : "rgba(168, 85, 247, 0.08)";
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.stroke();

      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
      const topY = Math.min(pts[0].y, pts[1].y, pts[2].y, pts[3].y);
      const label = isLocked
        ? "✨ 認識しました！キープしてください"
        : !hasDetection
          ? "検出中 0%"
          : !focused
            ? "ピントを合わせてください"
            : !confident
              ? "枠をガイドに合わせてください"
              : `検出中 ${Math.min(100, Math.round(progress * 100))}%`;
      ctx.font = "bold 11px sans-serif";
      const tw = ctx.measureText(label).width + 16;
      const bx = cx - tw / 2;
      const by = Math.max(8, topY - 26);
      ctx.fillStyle = isLocked ? "rgba(16, 185, 129, 0.92)" : "rgba(17, 24, 39, 0.78)";
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, 20, 10);
        ctx.fill();
      } else {
        ctx.fillRect(bx, by, tw, 20);
      }
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.fillText(label, cx, by + 14);
      return;
    }

    const x = box.x * rect.width;
    const y = box.y * rect.height;
    const bw = box.w * rect.width;
    const bh = box.h * rect.height;
    ctx.fillStyle = "rgba(168, 85, 247, 0.08)";
    ctx.fillRect(x, y, bw, bh);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, bw, bh);
  }

  /** 4点射影変換行列（src→dst）を解く */
  function getPerspectiveMatrix(src, dst) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const s = src[i], d = dst[i];
      A.push([s.x, s.y, 1, 0, 0, 0, -d.x * s.x, -d.x * s.y]);
      b.push(d.x);
      A.push([0, 0, 0, s.x, s.y, 1, -d.y * s.x, -d.y * s.y]);
      b.push(d.y);
    }
    const m = A.map((row, i) => row.concat([b[i]]));
    const n = 8;
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
      }
      if (Math.abs(m[pivot][col]) < 1e-8) return null;
      if (pivot !== col) { const tmp = m[col]; m[col] = m[pivot]; m[pivot] = tmp; }
      const div = m[col][col];
      for (let c = col; c <= n; c++) m[col][c] /= div;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = m[r][col];
        for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
      }
    }
    const h = m.map((row) => row[n]);
    h.push(1);
    return h;
  }

  function applyHomography(h, x, y) {
    const w = h[6] * x + h[7] * y + h[8];
    return {
      x: (h[0] * x + h[1] * y + h[2]) / w,
      y: (h[3] * x + h[4] * y + h[5]) / w
    };
  }

  function autoContrastPixels(data) {
    const histogram = new Uint32Array(256);
    const pixelCount = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const luminance = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      histogram[luminance]++;
    }

    const percentile = (fraction) => {
      const target = Math.floor(pixelCount * fraction);
      let total = 0;
      for (let value = 0; value < histogram.length; value++) {
        total += histogram[value];
        if (total > target) return value;
      }
      return 255;
    };
    const low = percentile(0.02);
    const high = percentile(0.98);
    if (high - low < 24) return;

    const gain = Math.max(1, Math.min(1.35, 235 / (high - low)));
    const offset = 10 - low * gain;
    for (let i = 0; i < data.length; i += 4) {
      const luminance = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const delta = luminance * gain + offset - luminance;
      data[i] = Math.max(0, Math.min(255, data[i] + delta));
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + delta));
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + delta));
    }
  }

  /**
   * ビデオ座標の4隅から真っ直ぐなトレカ画像を生成
   * cornersNorm: 正規化 [TL,TR,BR,BL]
   */
  function warpCardFromSource(source, cornersNorm, brightness, insetAmount) {
    const vw = source.videoWidth || source.naturalWidth || source.width || 0;
    const vh = source.videoHeight || source.naturalHeight || source.height || 0;
    if (!vw || !vh || !cornersNorm || cornersNorm.length !== 4) return null;

    const inset = insetCorners(cornersNorm, insetAmount == null ? WARP_INSET : insetAmount);
    const src = inset.map((c) => ({ x: c.x * vw, y: c.y * vh }));
    const sideLength = (a, b) => Math.hypot((b.x - a.x) * vw, (b.y - a.y) * vh);
    const cardWidth = (sideLength(cornersNorm[0], cornersNorm[1])
      + sideLength(cornersNorm[3], cornersNorm[2])) / 2;
    const cardHeight = (sideLength(cornersNorm[0], cornersNorm[3])
      + sideLength(cornersNorm[1], cornersNorm[2])) / 2;
    const measuredHeightWidth = cardHeight / Math.max(cardWidth, 0.0001);
    const cardHeightWidth = [85 / 55, 88 / 63]
      .sort((a, b) => Math.abs(a - measuredHeightWidth) - Math.abs(b - measuredHeightWidth))[0];
    const outW = 660;
    const outH = Math.round(outW * cardHeightWidth);
    const dst = [
      { x: 0, y: 0 },
      { x: outW - 1, y: 0 },
      { x: outW - 1, y: outH - 1 },
      { x: 0, y: outH - 1 }
    ];
    const h = getPerspectiveMatrix(dst, src);
    if (!h) return null;

    const full = document.createElement("canvas");
    full.width = vw;
    full.height = vh;
    const fctx = full.getContext("2d", { willReadFrequently: true });
    if (brightness) fctx.filter = "brightness(" + brightness + "%) contrast(104%)";
    fctx.drawImage(source, 0, 0, vw, vh);
    const srcData = fctx.getImageData(0, 0, vw, vh).data;

    const out = document.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const octx = out.getContext("2d");
    const outImg = octx.createImageData(outW, outH);
    const od = outImg.data;

    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const p = applyHomography(h, x + 0.5, y + 0.5);
        const sx = p.x, sy = p.y;
        if (sx < 0 || sy < 0 || sx >= vw - 1 || sy >= vh - 1) continue;
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        const fx = sx - x0, fy = sy - y0;
        const x1 = x0 + 1, y1 = y0 + 1;
        const i00 = (y0 * vw + x0) * 4;
        const i10 = (y0 * vw + x1) * 4;
        const i01 = (y1 * vw + x0) * 4;
        const i11 = (y1 * vw + x1) * 4;
        const o = (y * outW + x) * 4;
        for (let c = 0; c < 3; c++) {
          const v =
            srcData[i00 + c] * (1 - fx) * (1 - fy) +
            srcData[i10 + c] * fx * (1 - fy) +
            srcData[i01 + c] * (1 - fx) * fy +
            srcData[i11 + c] * fx * fy;
          od[o + c] = v;
        }
        od[o + 3] = 255;
      }
    }
    octx.putImageData(outImg, 0, 0);
    autoContrastPixels(od);
    return out;
  }

  function warpCardFromVideo(vid, cornersNorm, brightness) {
    return warpCardFromSource(vid, cornersNorm, brightness);
  }

  function historyAgrees(corners) {
    if (cornerHistory.length < HISTORY_NEED) return false;
    for (let i = 0; i < cornerHistory.length; i++) {
      if (!cornersAgree(corners, cornerHistory[i], CORNER_AGREE)) return false;
    }
    return true;
  }

  function pushHistory(corners) {
    cornerHistory.push(corners.map((c) => ({ ...c })));
    if (cornerHistory.length > HISTORY_NEED) cornerHistory.shift();
  }

  function expandGuideNorm(guide, margin) {
    const mx = guide.w * margin;
    const my = guide.h * margin;
    const x = Math.max(0, guide.x - mx);
    const y = Math.max(0, guide.y - my);
    const right = Math.min(1, guide.x + guide.w + mx);
    const bottom = Math.min(1, guide.y + guide.h + my);
    return { x: x, y: y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
  }

  function guideNormFromVideo(video) {
    const frame = document.getElementById("single-guide-frame");
    if (!video || !frame || !video.videoWidth || !video.videoHeight) return null;
    const videoRect = video.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    if (!videoRect.width || !videoRect.height || !frameRect.width || !frameRect.height) return null;
    const coverMap = getCoverMap(video, videoRect, video);
    const x0 = (frameRect.left - videoRect.left - coverMap.cropX) / coverMap.width;
    const y0 = (frameRect.top - videoRect.top - coverMap.cropY) / coverMap.height;
    const x1 = (frameRect.right - videoRect.left - coverMap.cropX) / coverMap.width;
    const y1 = (frameRect.bottom - videoRect.top - coverMap.cropY) / coverMap.height;
    return expandGuideNorm({
      x: Math.max(0, x0),
      y: Math.max(0, y0),
      w: Math.max(0, Math.min(1, x1) - Math.max(0, x0)),
      h: Math.max(0, Math.min(1, y1) - Math.max(0, y0))
    }, 0.11);
  }

  function getCoverMap(video, videoRect, overlay) {
    const coverScale = Math.max(
      videoRect.width / video.videoWidth,
      videoRect.height / video.videoHeight
    );
    const width = video.videoWidth * coverScale;
    const height = video.videoHeight * coverScale;
    const cropX = (videoRect.width - width) / 2;
    const cropY = (videoRect.height - height) / 2;
    const overlayRect = overlay?.getBoundingClientRect() || videoRect;
    return {
      width,
      height,
      offsetX: videoRect.left - overlayRect.left + cropX,
      offsetY: videoRect.top - overlayRect.top + cropY,
      cropX,
      cropY
    };
  }

  function updateFrameFeedback(frame, progress, hasDetection, focused, confident) {
    const locked = progress >= 1 && hasDetection && focused && confident;
    const label = frame.querySelector("span");
    let gauge = frame.querySelector("[data-card-lock-gauge]");
    if (!gauge) {
      gauge = document.createElement("span");
      gauge.dataset.cardLockGauge = "true";
      gauge.setAttribute("aria-hidden", "true");
      gauge.style.cssText = "position:absolute;top:-12px;right:-12px;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:2;transition:opacity 140ms linear,background 140ms linear;";
      const center = document.createElement("span");
      center.style.cssText = "display:block;width:22px;height:22px;border-radius:50%;background:#18181b;border:1px solid rgba(255,255,255,.45);";
      gauge.appendChild(center);
      frame.appendChild(gauge);
    }
    const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100);
    gauge.style.opacity = hasDetection ? "1" : "0";
    gauge.style.background = locked
      ? "conic-gradient(#10b981 100%,rgba(255,255,255,.24) 0)"
      : `conic-gradient(#fb7185 ${percent}%,rgba(255,255,255,.24) 0)`;
    frame.style.border = locked ? "3px solid #10b981" : "3px solid #fff";
    if (label) {
      label.textContent = locked
        ? "✨ カード認識完了！シャッターで綺麗に切り抜きます"
        : !hasDetection
          ? "検出中 0%"
          : focused && confident
            ? `あと少しキープで自動撮影… ${percent}%`
            : focused ? "トレカを枠内に合わせてください" : "ピントを合わせてください";
    }
  }

  function cornerMovement(current, previous) {
    if (!current || !previous) return Infinity;
    return Math.max(...current.map((point, index) =>
      Math.hypot(point.x - previous[index].x, point.y - previous[index].y)
    ));
  }

  function rememberBestFrame(video, focus, corners) {
    if (focus <= bestFrameFocus) return;
    if (!bestFrameCanvas) bestFrameCanvas = document.createElement("canvas");
    if (bestFrameCanvas.width !== video.videoWidth) bestFrameCanvas.width = video.videoWidth;
    if (bestFrameCanvas.height !== video.videoHeight) bestFrameCanvas.height = video.videoHeight;
    const context = bestFrameCanvas.getContext("2d");
    if (!context) return;
    context.drawImage(video, 0, 0, bestFrameCanvas.width, bestFrameCanvas.height);
    bestFrameFocus = focus;
    bestFrameCorners = corners.map((point) => ({ ...point }));
  }

  function rememberRecognitionFrame(video, corners, now) {
    if (now - lastRecognitionSampleAt < 180) return;
    const scale = Math.min(1, 512 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    recognitionFrameSamples.push({
      canvas,
      corners: corners.map((point) => ({ ...point }))
    });
    if (recognitionFrameSamples.length > 4) recognitionFrameSamples.shift();
    lastRecognitionSampleAt = now;
  }

  function getRecognitionFrameDataUrls(brightness) {
    const frames = [];
    for (const sample of recognitionFrameSamples.slice(-4)) {
      try {
        const warped = warpCardFromSource(sample.canvas, sample.corners, brightness);
        if (warped && warped.width > 0 && warped.height > 0) {
          frames.push(warped.toDataURL("image/jpeg", 0.88));
        }
      } catch (error) {
        console.warn("認識用カメラフレームの補正に失敗しました", error);
      }
    }
    return frames;
  }

  function startLoop() {
    stopLoop();
    resetOverlay();
    smoothBox = null;
    targetCorners = null;
    currentCorners = null;
    stableFrames = 0;
    missedDetectionFrames = 0;
    isProcessing = false;
    autoCaptured = false;
    lastDetectionAt = 0;
    lockStartedAt = 0;
    cornerHistory = [];
    lastFocusScore = 0;
    lastEdgeScore = 0;
    lastConfidence = 0;
    detectionStartedAt = 0;
    bestFrameFocus = 0;
    bestFrameCorners = null;
    bestFrameCanvas = null;
    window.__autoCaptureFrame = null;
    window.__singleGuideAutoCapture = false;
    window.__singleGuideQuadCache = null;
    lastTrackedAt = 0;
    setGuideFrameTracking(false);
    recognitionFrameSamples = [];
    lastRecognitionSampleAt = 0;
    window.__singleGuideRecognitionFrames = [];

    const tick = () => {
      const modal = document.getElementById("single-guide-modal");
      const vid = document.getElementById("single-guide-vid");
      const frame = document.getElementById("single-guide-frame");

      if (!modal || modal.classList.contains("hidden") || !vid || !frame) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (vid.videoWidth > 0 && vid.videoHeight > 0) {
        const cv = ensureOverlay(vid);
        const vRect = vid.getBoundingClientRect();
        const fRect = frame.getBoundingClientRect();
        const coverMap = getCoverMap(vid, vRect, cv);

        if (vRect.width > 0 && fRect.width > 0) {
          const x0 = (fRect.left - vRect.left - coverMap.cropX) / coverMap.width;
          const y0 = (fRect.top - vRect.top - coverMap.cropY) / coverMap.height;
          const x1 = (fRect.right - vRect.left - coverMap.cropX) / coverMap.width;
          const y1 = (fRect.bottom - vRect.top - coverMap.cropY) / coverMap.height;
          const guideNorm = expandGuideNorm({
            x: Math.max(0, x0),
            y: Math.max(0, y0),
            w: Math.max(0, Math.min(1, x1) - Math.max(0, x0)),
            h: Math.max(0, Math.min(1, y1) - Math.max(0, y0))
          }, 0.11);

          const detectionTime = performance.now();
          if (!isProcessing && detectionTime - lastDetectionAt >= DETECTION_INTERVAL_MS) {
            lastDetectionAt = detectionTime;
            let detected = null;
            isProcessing = true;
            try {
              detected = detectCardQuad(vid, guideNorm);
            } finally {
              isProcessing = false;
            }
            if (detected && targetCorners
              && cornerMovement(detected.corners, targetCorners) > MAX_CORNER_JUMP) {
              detected = null;
            }

            const previousCorners = cornerHistory[cornerHistory.length - 1];
            const movement = detected ? cornerMovement(detected.corners, previousCorners) : Infinity;
            const stability = Number.isFinite(movement)
              ? Math.max(0, Math.min(1, 1 - movement / STABILITY_MOVEMENT_RANGE))
              : 0;
            const trackingConfidence = detected
              ? detected.confidence * (1 - STABILITY_WEIGHT) + stability * STABILITY_WEIGHT
              : 0;
            const trackingNow = detected
              && detected.focus >= FOCUS_MIN
              && detected.edgeScore >= EDGE_MIN * lastThresholdScale
              && detected.confidence >= CONF_MIN * lastThresholdScale
              && isUsableQuad(detected.corners);
            if (trackingNow) {
              lastTrackedAt = performance.now();
              lastConfidence = trackingConfidence;
              missedDetectionFrames = 0;
              if (!detectionStartedAt) detectionStartedAt = performance.now();
              if (!targetCorners) {
                smoothBox = { ...detected.box };
                targetCorners = detected.corners.map((corner) => ({ ...corner }));
                currentCorners = targetCorners.map((c) => ({ ...c }));
                stableFrames = 1;
                cornerHistory = [detected.corners.map((c) => ({ ...c }))];
                if (detected.focus >= FOCUS_MIN
                  && detected.edgeScore >= EDGE_MIN * lastThresholdScale
                  && detected.confidence >= CONF_MIN * lastThresholdScale) {
                  rememberBestFrame(vid, detected.focus, detected.corners);
                }
              } else {
                smoothBox.x += (detected.box.x - smoothBox.x) * CORNER_LERP;
                smoothBox.y += (detected.box.y - smoothBox.y) * CORNER_LERP;
                smoothBox.w += (detected.box.w - smoothBox.w) * CORNER_LERP;
                smoothBox.h += (detected.box.h - smoothBox.h) * CORNER_LERP;
                targetCorners = targetCorners.map((corner, index) => ({
                  x: corner.x + (detected.corners[index].x - corner.x) * CORNER_LERP,
                  y: corner.y + (detected.corners[index].y - corner.y) * CORNER_LERP
                }));

                const focused = detected.focus >= FOCUS_MIN;
                const edged = detected.edgeScore >= EDGE_MIN * lastThresholdScale;
                const confident = trackingConfidence >= AUTO_CAPTURE_CONFIDENCE;
                pushHistory(detected.corners);

                if (movement < MOVE_EPS && focused && edged && confident) {
                  stableFrames++;
                } else {
                  stableFrames = movement < MOVE_EPS ? Math.max(0, stableFrames - 2) : 1;
                }

                if (focused && edged && confident) {
                  rememberBestFrame(vid, detected.focus, detected.corners);
                }
              }

              window.__detectedCardNormBox = { ...smoothBox };
              window.__detectedCardCorners = targetCorners.map((c) => ({ ...c }));
              window.__singleGuideQuadCache = {
                corners: targetCorners.map((c) => ({ ...c })),
                capturedAt: detectionTime,
                frame: null
              };
              window.__detectedCardFocus = lastFocusScore;
              window.__detectedCardConfidence = trackingConfidence;
              if (detected.focus >= FOCUS_MIN
                && detected.edgeScore >= EDGE_MIN * lastThresholdScale
                && detected.confidence >= CONF_MIN * lastThresholdScale) {
                rememberRecognitionFrame(vid, detected.corners, detectionTime);
              }
            } else {
              missedDetectionFrames++;
              if (targetCorners && missedDetectionFrames <= MAX_MISSED_DETECTION_FRAMES) {
                lastTrackedAt = performance.now();
              } else {
                detectionStartedAt = 0;
                stableFrames = 0;
                cornerHistory = [];
                bestFrameFocus = 0;
                bestFrameCorners = null;
                bestFrameCanvas = null;
                lastFocusScore = 0;
                lastEdgeScore = 0;
                lastConfidence = 0;
                lockStartedAt = 0;
                window.__detectedCardNormBox = null;
                window.__detectedCardCorners = null;
                window.__detectedCardFocus = 0;
                window.__detectedCardConfidence = 0;
                window.__autoCaptureFrame = null;
                smoothBox = null;
                targetCorners = null;
                currentCorners = null;
                lastTrackedAt = 0;
                recognitionFrameSamples = [];
                lastRecognitionSampleAt = 0;
              }
            }
          }

          if (targetCorners) {
            if (!currentCorners) {
              currentCorners = targetCorners.map((c) => ({ ...c }));
            } else {
              for (let i = 0; i < 4; i++) {
                currentCorners[i].x += (targetCorners[i].x - currentCorners[i].x) * CORNER_LERP;
                currentCorners[i].y += (targetCorners[i].y - currentCorners[i].y) * CORNER_LERP;
              }
            }
          }

          const now = performance.now();
          const detectionElapsed = detectionStartedAt > 0 ? now - detectionStartedAt : 0;
          const focused = lastFocusScore >= FOCUS_MIN;
          const confident = lastConfidence >= AUTO_CAPTURE_CONFIDENCE
            && lastEdgeScore >= EDGE_MIN * lastThresholdScale;
          const stableReady = stableFrames >= STABLE_NEED && detectionElapsed >= STABLE_MIN_MS
            && focused && confident
            && historyAgrees(targetCorners);
          const isLocked = stableReady;
          if (isLocked) {
            if (!lockStartedAt) lockStartedAt = now;
          } else {
            lockStartedAt = 0;
          }
          const progress = lockStartedAt
            ? Math.min(1, (now - lockStartedAt) / AUTO_CAPTURE_DWELL_MS)
            : 0;
          const captureReady = autoCaptureEnabled && !autoCaptured && !!targetCorners
            && lockStartedAt > 0 && now - lockStartedAt >= AUTO_CAPTURE_DWELL_MS;
          const overlayVisible = overlayStillVisible();
          const hasDetection = overlayVisible;
          setGuideFrameTracking(overlayVisible);
          updateFrameFeedback(frame, isLocked ? 1 : progress, hasDetection, focused, confident);
          if (cv) drawOverlay(cv, overlayVisible ? smoothBox : null, overlayVisible ? currentCorners : null, progress, focused, confident, hasDetection, coverMap);

          if (captureReady) {
            autoCaptured = true;
            window.__detectedCardNormBox = { ...smoothBox };
            const captureCorners = (bestFrameCorners || targetCorners).map((c) => ({ ...c }));
            window.__autoCaptureFrame = bestFrameCanvas;
            window.__detectedCardCorners = captureCorners.map((c) => ({ ...c }));
            window.__singleGuideAutoCapture = true;
            window.__singleGuideQuadCache = {
              corners: captureCorners,
              capturedAt: now,
              frame: bestFrameCanvas
            };
            if (typeof window.snapSingleGuideCam === "function") {
              window.snapSingleGuideCam();
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    smoothBox = null;
    targetCorners = null;
    currentCorners = null;
    lastTrackedAt = 0;
    setGuideFrameTracking(false);
    stableFrames = 0;
    missedDetectionFrames = 0;
    isProcessing = false;
    cornerHistory = [];
    detectionStartedAt = 0;
    lastDetectionAt = 0;
    lockStartedAt = 0;
    bestFrameCanvas = null;
    bestFrameCorners = null;
    bestFrameFocus = 0;
    autoCaptured = false;
    lastFocusScore = 0;
    lastEdgeScore = 0;
    lastConfidence = 0;
    lastThresholdScale = 1;
    recognitionFrameSamples = [];
    lastRecognitionSampleAt = 0;
    window.__autoCaptureFrame = null;
    window.__singleGuideAutoCapture = false;
    window.__singleGuideQuadCache = null;
    window.__detectedCardNormBox = null;
    window.__detectedCardCorners = null;
  }

  window.__warpCardFromVideo = warpCardFromVideo;
  window.__cardFrameDetector = {
    detectCardQuad,
    warpCardFromVideo,
    resetOverlay,
    setOverlayVisible,
    startLoop,
    stopLoop
  };

  function stopSingleGuideStream(video) {
    const stream = video && video.srcObject;
    if (stream && typeof stream.getTracks === "function") {
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    }
  }

  function setSingleGuideLiveState() {
    const modal = document.getElementById("single-guide-modal");
    const stage = document.getElementById("single-guide-stage");
    const video = document.getElementById("single-guide-vid");
    const frame = document.getElementById("single-guide-frame");
    const preview = document.getElementById("single-guide-preview");
    const liveControls = document.getElementById("single-guide-live-controls");
    const previewActions = document.getElementById("single-guide-preview-actions");
    document.getElementById("single-guide-corner-overlay")?.remove();
    ["single-guide-adjust-corners", "single-guide-recrop", "single-guide-cancel-adjustment"]
      .forEach((id) => document.getElementById(id)?.classList.add("hidden"));
    if (modal) {
      modal.classList.remove("hidden");
      modal.style.setProperty("display", "block", "important");
      modal.style.setProperty("background", "#000", "important");
      modal.style.setProperty("z-index", "9999", "important");
      modal.style.opacity = "1";
      modal.style.visibility = "visible";
      modal.style.setProperty("z-index", "9999", "important");
      modal.style.transform = "none";
      modal.style.filter = "none";
      modal.style.clipPath = "none";
      modal.style.setProperty("overflow", "visible", "important");
      modal.style.maskImage = "none";
      modal.style.webkitMaskImage = "none";
    }
    if (stage) {
      ["position", "inset", "top", "right", "bottom", "left", "width", "height", "min-width", "min-height", "max-width", "max-height", "transform", "clip-path", "overflow"].forEach((property) => {
        stage.style.removeProperty(property);
      });
      stage.style.setProperty("opacity", "1", "important");
      stage.style.setProperty("visibility", "visible", "important");
      stage.style.setProperty("display", "block", "important");
      stage.style.backgroundColor = "transparent";
      stage.style.filter = "none";
      stage.style.maskImage = "none";
      stage.style.webkitMaskImage = "none";
    }
    if (typeof window.__pinSingleGuideCameraLayer === "function") {
      window.__pinSingleGuideCameraLayer(true);
    }
    if (preview) {
      preview.removeAttribute("src");
      preview.classList.add("hidden");
      preview.style.setProperty("display", "none", "important");
      preview.style.setProperty("visibility", "hidden", "important");
    }
    if (frame) {
      frame.style.border = "3px solid #fff";
      frame.style.borderRadius = "14px";
      frame.style.setProperty("box-shadow", "none", "important");
      frame.style.backgroundColor = "transparent";
      frame.style.display = "block";
      frame.style.visibility = "visible";
      frame.style.opacity = "1";
    }
    normalizeGuideFrameOverlay();
    if (video) ensureOverlay(video);
    liveControls?.classList.remove("hidden");
    previewActions?.classList.add("hidden");
    setOverlayVisible(false);
  }

  function showCaptureError(message, retryable = false) {
    const error = document.getElementById("single-guide-error");
    if (error) {
      error.textContent = message;
      error.classList.remove("hidden");
    }
    document.getElementById("single-guide-retry-use")?.classList.toggle("hidden", !retryable);
  }

  function setCroppedPreview(preview, dataUrl) {
    preview.src = dataUrl;
    preview.classList.remove("hidden");
    preview.style.cssText = [
      "display:block",
      "position:fixed",
      "left:50%",
      "top:46%",
      "right:auto",
      "bottom:auto",
      "transform:translate(-50%,-50%)",
      "width:min(82vw,340px)",
      "max-width:min(82vw,340px)",
      "aspect-ratio:55/85",
      "height:auto",
      "margin:0 auto",
      "object-fit:contain",
      "border-radius:16px",
      "z-index:20",
      "opacity:1",
      "visibility:visible"
    ].join(";");
    preview.style.setProperty("display", "block", "important");
    preview.style.setProperty("visibility", "visible", "important");
    preview.style.setProperty("opacity", "1", "important");
  }

  function ensureManualAdjustmentControls() {
    const actions = document.getElementById("single-guide-preview-actions");
    if (!actions || document.getElementById("single-guide-adjust-corners")) return;
    const retake = actions.querySelector('[data-single-guide-action="retake"]');
    const buttonClass = retake?.className || "w-full py-3 rounded-full bg-white/15 text-white font-bold text-sm";
    [
      ["single-guide-adjust-corners", "✂️ 四隅を微調整"],
      ["single-guide-recrop", "再切り抜き"],
      ["single-guide-cancel-adjustment", "調整を戻す"]
    ].forEach(([id, label]) => {
      const button = document.createElement("button");
      button.id = id;
      button.type = "button";
      button.className = buttonClass + " hidden";
      button.textContent = label;
      actions.appendChild(button);
    });

    document.getElementById("single-guide-adjust-corners").addEventListener("click", enterCornerAdjustment);
    document.getElementById("single-guide-recrop").addEventListener("click", applyCornerAdjustment);
    document.getElementById("single-guide-cancel-adjustment").addEventListener("click", cancelCornerAdjustment);
  }

  function getPreviewImageBounds(stage, imageWidth, imageHeight) {
    const rect = stage.getBoundingClientRect();
    const scale = Math.min(rect.width / imageWidth, rect.height / imageHeight);
    const width = imageWidth * scale;
    const height = imageHeight * scale;
    return {
      left: (rect.width - width) / 2,
      top: (rect.height - height) / 2,
      width,
      height
    };
  }

  function updateCornerHandles(overlay, stage, corners, imageWidth, imageHeight) {
    const bounds = getPreviewImageBounds(stage, imageWidth, imageHeight);
    const points = [];
    corners.forEach((point, index) => {
      const handle = overlay.querySelector(`[data-corner-handle="${index}"]`);
      const x = bounds.left + point.x * bounds.width;
      const y = bounds.top + point.y * bounds.height;
      points.push(`${x},${y}`);
      if (handle) {
        handle.style.left = `${x}px`;
        handle.style.top = `${y}px`;
      }
    });
    overlay.querySelector("[data-corner-outline] polygon")?.setAttribute("points", points.join(" "));
  }

  function enterCornerAdjustment() {
    const stage = document.getElementById("single-guide-stage");
    const preview = document.getElementById("single-guide-preview");
    const raw = window.__singleGuideRawCapture;
    const corners = window.__singleGuideCaptureCornersNorm;
    if (!stage || !preview || !raw?.dataUrl || !isUsableQuad(corners)) {
      showCaptureError("四隅を調整できません。もう一度撮影してください。");
      return;
    }
    window.__singleGuideAdjustmentActive = true;
    preview.src = raw.dataUrl;
    preview.style.cssText = "display:block!important;position:fixed!important;inset:0!important;left:0!important;top:0!important;width:100vw!important;height:100dvh!important;max-width:none!important;aspect-ratio:auto!important;object-fit:contain!important;border-radius:0!important;transform:none!important;z-index:9994!important;opacity:1;visibility:visible;";
    let overlay = document.getElementById("single-guide-corner-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "single-guide-corner-overlay";
      overlay.style.cssText = "position:absolute;inset:0;z-index:40;pointer-events:none;touch-action:none;";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.dataset.cornerOutline = "true";
      svg.setAttribute("width", "100%");
      svg.setAttribute("height", "100%");
      svg.style.cssText = "position:absolute;inset:0;overflow:visible;pointer-events:none;";
      const outline = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      outline.setAttribute("fill", "rgba(16,185,129,0.12)");
      outline.setAttribute("stroke", "#10B981");
      outline.setAttribute("stroke-width", "3");
      outline.setAttribute("stroke-dasharray", "7 5");
      svg.appendChild(outline);
      overlay.appendChild(svg);
      stage.appendChild(overlay);
      for (let index = 0; index < 4; index++) {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.dataset.cornerHandle = String(index);
        handle.setAttribute("aria-label", `カードの${["左上", "右上", "右下", "左下"][index]}の角を調整`);
        handle.style.cssText = "position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;border:3px solid white;border-radius:50%;background:#10B981;box-shadow:0 1px 8px #000;pointer-events:auto;touch-action:none;";
        handle.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          handle.setPointerCapture(event.pointerId);
        });
        handle.addEventListener("pointermove", (event) => {
          if (!handle.hasPointerCapture(event.pointerId)) return;
          const currentCorners = window.__singleGuideCaptureCornersNorm;
          const bounds = getPreviewImageBounds(stage, raw.width, raw.height);
          const stageRect = stage.getBoundingClientRect();
          const next = {
            x: Math.max(0, Math.min(1, (event.clientX - stageRect.left - bounds.left) / bounds.width)),
            y: Math.max(0, Math.min(1, (event.clientY - stageRect.top - bounds.top) / bounds.height))
          };
          const epsilon = 0.008;
          if (index === 0) {
            next.x = Math.min(next.x, currentCorners[1].x - epsilon);
            next.y = Math.min(next.y, currentCorners[3].y - epsilon);
          } else if (index === 1) {
            next.x = Math.max(next.x, currentCorners[0].x + epsilon);
            next.y = Math.min(next.y, currentCorners[2].y - epsilon);
          } else if (index === 2) {
            next.x = Math.max(next.x, currentCorners[3].x + epsilon);
            next.y = Math.max(next.y, currentCorners[1].y + epsilon);
          } else {
            next.x = Math.min(next.x, currentCorners[2].x - epsilon);
            next.y = Math.max(next.y, currentCorners[0].y + epsilon);
          }
          currentCorners[index] = next;
          updateCornerHandles(overlay, stage, currentCorners, raw.width, raw.height);
        });
        overlay.appendChild(handle);
      }
    }
    updateCornerHandles(overlay, stage, corners, raw.width, raw.height);
    document.getElementById("single-guide-adjust-corners")?.classList.add("hidden");
    document.getElementById("single-guide-recrop")?.classList.remove("hidden");
    document.getElementById("single-guide-cancel-adjustment")?.classList.remove("hidden");
    showCaptureError("四隅の丸いハンドルをドラッグしてカードの角に合わせてください。");
  }

  async function applyCornerAdjustment() {
    const raw = window.__singleGuideRawCapture;
    const preview = document.getElementById("single-guide-preview");
    const corners = window.__singleGuideCaptureCornersNorm;
    if (!raw?.dataUrl || !preview || !isUsableQuad(corners)) {
      showCaptureError("カードの四隅を確認してください。");
      return;
    }
    try {
      const source = await loadCaptureImage(raw.dataUrl);
      const canvas = warpCardFromSource(source, corners, 100);
      if (!canvas) throw new Error("カードを切り抜けませんでした。四隅を調整してください。");
      const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
      window.__singleGuideWarpDataUrl = dataUrl;
      window.__singleGuideAdjustmentActive = false;
      document.getElementById("single-guide-corner-overlay")?.remove();
      setCroppedPreview(preview, dataUrl);
      document.getElementById("single-guide-recrop")?.classList.add("hidden");
      document.getElementById("single-guide-cancel-adjustment")?.classList.add("hidden");
      document.getElementById("single-guide-adjust-corners")?.classList.remove("hidden");
      document.getElementById("single-guide-error")?.classList.add("hidden");
    } catch (error) {
      console.error("カードの再切り抜きに失敗しました", error);
      showCaptureError(error.message || "カードを再切り抜きできませんでした。");
    }
  }

  function cancelCornerAdjustment() {
    const preview = document.getElementById("single-guide-preview");
    const dataUrl = window.__singleGuideWarpDataUrl;
    if (preview && dataUrl) setCroppedPreview(preview, dataUrl);
    window.__singleGuideAdjustmentActive = false;
    document.getElementById("single-guide-corner-overlay")?.remove();
    document.getElementById("single-guide-recrop")?.classList.add("hidden");
    document.getElementById("single-guide-cancel-adjustment")?.classList.add("hidden");
    document.getElementById("single-guide-adjust-corners")?.classList.remove("hidden");
    document.getElementById("single-guide-error")?.classList.add("hidden");
  }

  function dataUrlToFile(dataUrl) {
    const [header, encoded] = dataUrl.split(",");
    const mime = header.match(/data:([^;]+)/)?.[1] || "image/jpeg";
    const bytes = atob(encoded);
    const buffer = new Uint8Array(bytes.length);
    for (let index = 0; index < bytes.length; index++) buffer[index] = bytes.charCodeAt(index);
    return new File([buffer], `photocard-${Date.now()}.jpg`, { type: mime });
  }

  function findSingleGuideOptions(args) {
    const options = args.find((value) => value && typeof value === "object"
      && (typeof value.onComplete === "function" || value.inputId || value.mode)) || {};
    return { ...options, mode: options.mode || (typeof args[0] === "string" ? args[0] : "") };
  }

  async function deliverCapturedPhoto(options, dataUrl) {
    const file = dataUrlToFile(dataUrl);
    const recognitionFrames = Array.isArray(window.__singleGuideRecognitionFrames)
      ? window.__singleGuideRecognitionFrames.slice(-4)
      : [];
    if (recognitionFrames.length) {
      if (!(window.__singleGuideRecognitionFramesByFile instanceof WeakMap)) {
        window.__singleGuideRecognitionFramesByFile = new WeakMap();
      }
      window.__singleGuideRecognitionFramesByFile.set(file, recognitionFrames);
    }
    if (typeof options.onComplete === "function") {
      await options.onComplete(file);
      return true;
    }

    if (options.inputId) {
      const input = document.getElementById(options.inputId);
      if (!input) throw new Error(`撮影画像の追加先 (${options.inputId}) が見つかりません。`);
      if (input.type !== "file") throw new Error(`撮影画像の追加先 (${options.inputId}) はファイル入力ではありません。`);
      if (typeof DataTransfer !== "function") throw new Error("このブラウザでは撮影画像を追加できません。");
      const transfer = new DataTransfer();
      Array.from(input.files || []).forEach((existing) => transfer.items.add(existing));
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    if (options.mode === "post") {
      if (typeof window.addPostPhotos !== "function") {
        throw new Error("出品画像の追加機能を利用できません。画面を再読み込みしてください。");
      }
      if (typeof DataTransfer !== "function") throw new Error("このブラウザでは撮影画像を追加できません。");
      const input = document.createElement("input");
      input.type = "file";
      input.hidden = true;
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      document.body.appendChild(input);
      try {
        await window.addPostPhotos(input);
      } finally {
        input.remove();
      }
      return true;
    }
    throw new Error("撮影画像の追加先が指定されていません。");
  }

  function captureGuidedFrameFallback() {
    const video = document.getElementById("single-guide-vid");
    const frame = document.getElementById("single-guide-frame");
    if (!video || !frame || video.videoWidth <= 0 || video.videoHeight <= 0) return "";
    const videoRect = video.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    if (!videoRect.width || !videoRect.height || !frameRect.width || !frameRect.height) return "";

    const scale = Math.max(videoRect.width / video.videoWidth, videoRect.height / video.videoHeight);
    const offsetX = (videoRect.width - video.videoWidth * scale) / 2;
    const offsetY = (videoRect.height - video.videoHeight * scale) / 2;
    let sx = (frameRect.left - videoRect.left - offsetX) / scale;
    let sy = (frameRect.top - videoRect.top - offsetY) / scale;
    let sw = frameRect.width / scale;
    let sh = frameRect.height / scale;
    const targetRatio = 55 / 85;
    if (sw / sh > targetRatio) {
      const width = sh * targetRatio;
      sx += (sw - width) / 2;
      sw = width;
    } else {
      const height = sw / targetRatio;
      sy += (sh - height) / 2;
      sh = height;
    }
    sx = Math.max(0, Math.min(video.videoWidth, sx));
    sy = Math.max(0, Math.min(video.videoHeight, sy));
    sw = Math.min(sw, video.videoWidth - sx);
    sh = Math.min(sh, video.videoHeight - sy);
    if (sw <= 0 || sh <= 0) return "";

    try {
      const canvas = document.createElement("canvas");
      canvas.width = 550;
      canvas.height = 850;
      const context = canvas.getContext("2d");
      if (!context) return "";
      context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.92);
    } catch (error) {
      console.warn("ガイド枠カメラのプレビュー生成に失敗しました", error);
      return "";
    }
  }

  function getGuideCornersNorm(video) {
    const frame = document.getElementById("single-guide-frame");
    if (!video || !frame || !video.videoWidth || !video.videoHeight) return null;
    const videoRect = video.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    if (!videoRect.width || !videoRect.height || !frameRect.width || !frameRect.height) return null;
    const coverMap = getCoverMap(video, videoRect, video);
    let left = (frameRect.left - videoRect.left - coverMap.cropX) / coverMap.width;
    let top = (frameRect.top - videoRect.top - coverMap.cropY) / coverMap.height;
    let right = (frameRect.right - videoRect.left - coverMap.cropX) / coverMap.width;
    let bottom = (frameRect.bottom - videoRect.top - coverMap.cropY) / coverMap.height;
    let width = right - left;
    let height = bottom - top;
    const targetRatio = 55 / 85;
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    const centerX = (left + right) * sourceWidth / 2;
    const centerY = (top + bottom) * sourceHeight / 2;
    let cropWidth = width * sourceWidth;
    let cropHeight = height * sourceHeight;
    if (cropWidth / cropHeight > targetRatio) {
      cropWidth = cropHeight * targetRatio;
    } else {
      cropHeight = cropWidth / targetRatio;
    }
    const cropLeft = Math.max(0, Math.min(sourceWidth - cropWidth, centerX - cropWidth / 2));
    const cropTop = Math.max(0, Math.min(sourceHeight - cropHeight, centerY - cropHeight / 2));
    left = cropLeft / sourceWidth;
    top = cropTop / sourceHeight;
    right = (cropLeft + cropWidth) / sourceWidth;
    bottom = (cropTop + cropHeight) / sourceHeight;
    return [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom }
    ];
  }

  function captureRawFrame(source) {
    const width = source?.videoWidth || source?.naturalWidth || source?.width || 0;
    const height = source?.videoHeight || source?.naturalHeight || source?.height || 0;
    if (!width || !height) return null;
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return {
      dataUrl: canvas.toDataURL("image/jpeg", 0.94),
      width: canvas.width,
      height: canvas.height
    };
  }

  function isUsableQuad(corners) {
    if (!Array.isArray(corners) || corners.length !== 4
      || corners.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return false;
    const side = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
    const width = (side(corners[0], corners[1]) + side(corners[3], corners[2])) / 2;
    const height = (side(corners[0], corners[3]) + side(corners[1], corners[2])) / 2;
    const area = Math.abs(corners.reduce((sum, point, index) => {
      const next = corners[(index + 1) % corners.length];
      return sum + point.x * next.y - next.x * point.y;
    }, 0)) / 2;
    const ratio = height / Math.max(width, 0.0001);
    return area > 0.003 && ratio >= 1.25 && ratio <= 1.9
      && corners.every((point) => point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1);
  }

  function loadCaptureImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("撮影画像を読み込めませんでした。"));
      image.src = dataUrl;
    });
  }

  function waitForSingleGuideVideoFrame(video, timeoutMs = 1500) {
    if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let timeoutId = null;
      let frameCallbackId = null;
      let settled = false;
      const events = ["loadeddata", "playing", "timeupdate"];
      const finish = (ready) => {
        if (settled) return;
        settled = true;
        if (timeoutId !== null) clearTimeout(timeoutId);
        events.forEach((name) => video.removeEventListener(name, check));
        if (frameCallbackId !== null && typeof video.cancelVideoFrameCallback === "function") {
          video.cancelVideoFrameCallback(frameCallbackId);
        }
        resolve(ready);
      };
      const check = () => {
        if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) finish(true);
      };
      events.forEach((name) => video.addEventListener(name, check));
      if (typeof video.requestVideoFrameCallback === "function") {
        frameCallbackId = video.requestVideoFrameCallback(check);
      }
      timeoutId = setTimeout(() => {
        finish(video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2);
      }, timeoutMs);
      check();
    });
  }

  function finishSingleGuideCapture(fallbackDataUrl) {
    const video = document.getElementById("single-guide-vid");
    const frame = document.getElementById("single-guide-frame");
    const stage = document.getElementById("single-guide-stage");
    const preview = document.getElementById("single-guide-preview");
    const error = document.getElementById("single-guide-error");
    const liveControls = document.getElementById("single-guide-live-controls");
    const previewActions = document.getElementById("single-guide-preview-actions");
    const overlay = document.getElementById("card-auto-detect-overlay");
    const source = window.__singleGuideWarpDataUrl
      || preview?.getAttribute("src")
      || fallbackDataUrl;

    window.__singleGuideCapturedPreview = true;
    stopLoop();
    setOverlayVisible(false);
    if (!preview || !source) {
      window.__singleGuideCapturedPreview = false;
      if (typeof window.__pinSingleGuideCameraLayer === "function") {
        window.__pinSingleGuideCameraLayer(true);
      }
      if (video) {
        video.play().catch((playError) => {
          console.warn("ガイド枠カメラ映像を再開できませんでした", playError);
        });
      }
      if (frame) frame.style.display = "block";
      liveControls?.classList.remove("hidden");
      if (liveControls) {
        liveControls.style.setProperty("display", "block", "important");
        liveControls.style.setProperty("visibility", "visible", "important");
      }
      previewActions?.classList.add("hidden");
      if (previewActions) previewActions.style.setProperty("display", "none", "important");
      const snapButton = document.getElementById("single-guide-snap");
      if (snapButton) {
        snapButton.hidden = false;
        snapButton.style.setProperty("display", "block", "important");
      }
      if (error) {
        error.textContent = "写真を読み込めませんでした。もう一度撮影してください。";
        error.classList.remove("hidden");
      }
      document.getElementById("single-guide-retry-use")?.classList.add("hidden");
      return;
    }

    setCroppedPreview(preview, source);
    if (stage) {
      stage.classList.remove("hidden");
      stage.style.setProperty("display", "block", "important");
      stage.style.setProperty("visibility", "visible", "important");
      stage.style.setProperty("opacity", "1", "important");
    }
    const modal = document.getElementById("single-guide-modal");
    if (modal) modal.style.setProperty("background", "#000", "important");
    if (video) {
      video.pause();
      video.style.setProperty("visibility", "hidden", "important");
      video.style.setProperty("display", "none", "important");
    }
    if (frame) frame.style.display = "none";
    if (overlay) overlay.style.setProperty("display", "none", "important");
    liveControls?.classList.add("hidden");
    const snapButton = document.getElementById("single-guide-snap");
    if (snapButton) {
      snapButton.hidden = true;
      snapButton.style.setProperty("display", "none", "important");
    }
    previewActions?.classList.remove("hidden");
    if (previewActions) {
      previewActions.style.setProperty("display", "grid", "important");
      previewActions.style.setProperty("visibility", "visible", "important");
      previewActions.style.setProperty("z-index", "50", "important");
      previewActions.style.setProperty("pointer-events", "auto", "important");
      previewActions.querySelectorAll("button").forEach((button) => {
        button.style.setProperty("pointer-events", "auto", "important");
        button.disabled = false;
      });
    }
    ensureManualAdjustmentControls();
    document.getElementById("single-guide-adjust-corners")?.classList.toggle(
      "hidden",
      !window.__singleGuideRawCapture?.dataUrl || !isUsableQuad(window.__singleGuideCaptureCornersNorm)
    );
    error?.classList.add("hidden");
    document.getElementById("single-guide-retry-use")?.classList.add("hidden");
  }

  window.addEventListener("DOMContentLoaded", () => {
    ensureManualAdjustmentControls();

    const origUse = window.useSingleGuidePhoto;
    if (typeof origUse === "function") {
      window.useSingleGuidePhoto = function (...args) {
        if (window.__singleGuideAdjustmentActive) {
          showCaptureError("再切り抜きを押すか、調整を戻してから写真を使ってください。");
          return undefined;
        }
        const dataUrl = window.__singleGuideWarpDataUrl;
        const options = findSingleGuideOptions(window.__singleGuideOpenArgs || args);
        if (options.imageSearch === true
          || ["image-search", "listing-image-search"].includes(String(options.mode || window.__singleGuideMode))) {
          return origUse.apply(this, args);
        }
        if (!dataUrl || (!options.inputId && typeof options.onComplete !== "function"
          && options.mode !== "post")) {
          return origUse.apply(this, args);
        }
        return deliverCapturedPhoto(options, dataUrl).then((delivered) => {
          if (!delivered) throw new Error("撮影画像の追加先を確認できませんでした。");
          if (typeof window.closeSingleGuideCam === "function") window.closeSingleGuideCam();
          return undefined;
        }).catch((error) => {
          console.error("撮影したカード画像をフォームへ追加できませんでした", error);
          showCaptureError(error.message || "写真をフォームに追加できませんでした。", true);
          return undefined;
        });
      };
    }

    const origOpen = window.openSingleGuideCam;
    if (typeof origOpen === "function") {
      window.openSingleGuideCam = function (...args) {
        stopLoop();
        stopSingleGuideStream(document.getElementById("single-guide-vid"));
        window.__singleGuideOpenArgs = args;
        window.__singleGuideRawCapture = null;
        window.__singleGuideCaptureCornersNorm = null;
        window.__singleGuideWarpDataUrl = "";
        window.__singleGuideAdjustmentActive = false;
        normalizeGuideFrameOverlay();
        setSingleGuideLiveState();
        window.__detectedCardNormBox = null;
        window.__detectedCardCorners = null;
        const result = origOpen.apply(this, args);
        const finishOpen = () => {
          setSingleGuideLiveState();
          const video = document.getElementById("single-guide-vid");
          if (!video) return;
          const playResult = video.play();
          if (playResult && typeof playResult.then === "function") {
            playResult.then(() => startLoop()).catch((error) => {
              console.warn("ガイド枠カメラ映像を開始できませんでした", error);
            });
          } else {
            startLoop();
          }
        };
        if (result && typeof result.then === "function") {
          return result.then((value) => {
            finishOpen();
            return value;
          });
        }
        finishOpen();
        return result;
      };
    }

    const origClose = window.closeSingleGuideCam;
    if (typeof origClose === "function") {
      window.closeSingleGuideCam = function (...args) {
        stopLoop();
        window.__detectedCardNormBox = null;
        window.__detectedCardCorners = null;
        try {
          return origClose.apply(this, args);
        } finally {
          stopSingleGuideStream(document.getElementById("single-guide-vid"));
          normalizeGuideFrameOverlay();
          setSingleGuideLiveState();
          const modal = document.getElementById("single-guide-modal");
          modal?.classList.add("hidden");
          if (modal) {
            modal.style.removeProperty("display");
            modal.style.removeProperty("opacity");
            modal.style.removeProperty("visibility");
            modal.style.removeProperty("z-index");
          }
          window.__singleGuideOpenArgs = null;
          window.__singleGuideRawCapture = null;
          window.__singleGuideCaptureCornersNorm = null;
          window.__singleGuideWarpDataUrl = "";
          window.__singleGuideAdjustmentActive = false;
        }
      };
    }

    const origSnap = window.snapSingleGuideCam;
    if (typeof origSnap === "function") {
      window.snapSingleGuideCam = function (...args) {
        const performSnap = async () => {
        const video = document.getElementById("single-guide-vid");
        const autoCapture = window.__singleGuideAutoCapture === true;
        const quadCache = window.__singleGuideQuadCache;
        const cacheIsRecent = Number.isFinite(Number(quadCache?.capturedAt))
          && performance.now() - Number(quadCache.capturedAt) <= QUAD_CACHE_MAX_AGE_MS;
        const displayedCorners = overlayStillVisible() && isUsableQuad(currentCorners)
          ? currentCorners.map((point) => ({ ...point }))
          : null;
        const detectedCorners = autoCapture && isUsableQuad(quadCache?.corners)
          ? quadCache.corners.map((point) => ({ ...point }))
          : displayedCorners
            || (isUsableQuad(window.__detectedCardCorners)
              ? window.__detectedCardCorners.map((point) => ({ ...point }))
              : cacheIsRecent && isUsableQuad(quadCache?.corners)
                ? quadCache.corners.map((point) => ({ ...point }))
                : null);
        const captureSource = autoCapture && quadCache?.frame
          ? quadCache.frame
          : window.__autoCaptureFrame || video;
        const captureCorners = detectedCorners || (autoCapture ? null : getGuideCornersNorm(video));
        const detectionIsUsable = !!displayedCorners;
        let rawCapture = null;
        let perspectiveCapture = null;
        try {
          rawCapture = captureRawFrame(captureSource);
          if (rawCapture && detectedCorners) {
            const image = await loadCaptureImage(rawCapture.dataUrl);
            const brightness = Number(document.getElementById("single-cam-bright")?.value || 110);
            perspectiveCapture = warpCardFromSource(image, detectedCorners, brightness, 0);
          }
        } catch (error) {
          console.warn("撮影フレームの透視補正に失敗しました", error);
        }
        window.__singleGuideRawCapture = rawCapture;
        window.__singleGuideCaptureCornersNorm = isUsableQuad(captureCorners)
          ? captureCorners.map((point) => ({ ...point }))
          : null;
        if (!perspectiveCapture && !autoCapture && captureCorners && video) {
          try {
            const image = rawCapture ? await loadCaptureImage(rawCapture.dataUrl) : video;
            const brightness = Number(document.getElementById("single-cam-bright")?.value || 110);
            perspectiveCapture = warpCardFromSource(image, captureCorners, brightness, 0);
          } catch (error) {
            console.warn("ガイド枠の切り抜きに失敗しました", error);
          }
        }
        window.__singleGuideWarpDataUrl = perspectiveCapture
          ? perspectiveCapture.toDataURL("image/jpeg", 0.92)
          : (autoCapture || detectedCorners) ? "" : captureGuidedFrameFallback();
        const fallbackDataUrl = window.__singleGuideWarpDataUrl;
        window.__singleGuideRecognitionFrames = getRecognitionFrameDataUrls(
          Number(document.getElementById("single-cam-bright")?.value || 110)
        );
        if (isUsableQuad(detectedCorners)) {
          window.__detectedCardCorners = detectedCorners.map((c) => ({ ...c }));
        } else if (!detectionIsUsable) {
          window.__detectedCardCorners = null;
          window.__detectedCardNormBox = null;
        } else {
          window.__detectedCardCorners = displayedCorners.map((c) => ({ ...c }));
        }
        if (!window.__detectedCardNormBox && smoothBox && detectionIsUsable) {
          window.__detectedCardNormBox = { ...smoothBox };
        }

        if (window.__detectedCardCorners && window.__detectedCardCorners.length === 4) {
          let result;
          try {
            result = origSnap.apply(this, args);
          } finally {
            window.__detectedCardNormBox = null;
            window.__detectedCardCorners = null;
            autoCaptured = true;
          }
          if (result && typeof result.then === "function") {
            return result.then((value) => {
              finishSingleGuideCapture(fallbackDataUrl);
              return value;
            });
          }
          finishSingleGuideCapture(fallbackDataUrl);
          return result;
        }

        const result = origSnap.apply(this, args);
        if (result && typeof result.then === "function") {
          return result.then((value) => {
            finishSingleGuideCapture(fallbackDataUrl);
            return value;
          });
        }
        finishSingleGuideCapture(fallbackDataUrl);
        return result;
        };
        const video = document.getElementById("single-guide-vid");
        if (video && (video.videoWidth <= 0 || video.videoHeight <= 0 || video.readyState < 2)) {
          return waitForSingleGuideVideoFrame(video).then((ready) => {
            if (ready) return performSnap();
            const message = document.getElementById("single-guide-error");
            if (message) {
              message.textContent = "カメラ映像の準備ができていません。少し待ってから撮影してください。";
              message.classList.remove("hidden");
            }
            return undefined;
          });
        }
        return performSnap();
      };
    }

    const origRetake = window.retakeSingleGuidePhoto;
    if (typeof origRetake === "function") {
      window.retakeSingleGuidePhoto = function (...args) {
        window.__singleGuideRawCapture = null;
        window.__singleGuideCaptureCornersNorm = null;
        window.__singleGuideWarpDataUrl = "";
        window.__singleGuideAdjustmentActive = false;
        const result = origRetake.apply(this, args);
        const finishRetake = () => {
          setSingleGuideLiveState();
          window.__scheduleSingleGuideCameraLayerSync?.();
          const video = document.getElementById("single-guide-vid");
          if (!video) return;
          const playResult = video.play();
          if (playResult && typeof playResult.then === "function") {
            playResult.then(() => {
              window.__pinSingleGuideCameraLayer?.(true);
              startLoop();
            }).catch((error) => {
              console.warn("撮り直し時にカメラ映像を再開できませんでした", error);
            });
          } else {
            window.__pinSingleGuideCameraLayer?.(true);
            startLoop();
          }
        };
        if (result && typeof result.then === "function") {
          return result.then((value) => {
            finishRetake();
            return value;
          });
        }
        finishRetake();
        return result;
      };
    }
  });
})();
