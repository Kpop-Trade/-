(function (root) {
  const WIDTH = 720;
  const HEIGHT = 1000;
  const GUIDE = { x: 0.26, y: 0.15, w: 0.48, h: 0.535 };
  const BASE_CARD_WIDTH = 280;
  const BASE_CARD_HEIGHT = Math.round(BASE_CARD_WIDTH * 85 / 55);

  function seededRandom(seed) {
    let value = seed >>> 0;
    return function () {
      value += 0x6d2b79f5;
      let next = value;
      next = Math.imul(next ^ (next >>> 15), next | 1);
      next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
      return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
    };
  }

  function definitions() {
    const cases = [];
    const add = (category, label, options = {}, count = 1) => {
      for (let variant = 0; variant < count; variant++) {
        cases.push({
          id: `${label}-${variant + 1}`,
          category,
          seed: 4200 + cases.length * 37 + variant,
          ...options
        });
      }
    };
    add("control", "upright-wood", {}, 3);
    add("woodgrain", "woodgrain-busy", { woodgrain: 2 }, 2);
    add("bright-desk", "white-card-light-desk", { background: "bright", card: "white" }, 2);
    add("sleeve", "clear-sleeve", { sleeve: true }, 2);
    add("rotation", "rotate-minus-30", { angle: -30 }, 2);
    add("rotation", "rotate-minus-15", { angle: -15 });
    add("rotation", "rotate-plus-15", { angle: 15 });
    add("rotation", "rotate-plus-30", { angle: 30 }, 2);
    add("perspective", "perspective-mild", { perspective: 0.16 }, 2);
    add("perspective", "perspective-strong", { perspective: 0.30 }, 2);
    add("overexposure", "overexposed", { exposure: 1.85, exposureOffset: 48 }, 2);
    add("guide-offset", "offset-left", { offsetX: -0.10 });
    add("guide-offset", "offset-right-down", { offsetX: 0.09, offsetY: 0.06 });
    add("reflection", "glare-band", { reflection: true }, 2);
    add("finger", "finger-over-edge", { finger: true });
    add("blur", "soft-focus", { blur: 2.2 });
    add("dark", "underexposed", { exposure: 0.38, exposureOffset: -8 });
    add("double-edge", "toploader-double-edge", { topLoader: true });
    add("double-edge", "toploader-glare", { topLoader: true, reflection: true });
    return cases;
  }

  function pathQuad(context, points) {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index++) {
      context.lineTo(points[index].x, points[index].y);
    }
    context.closePath();
  }

  function expandedQuad(points, amount) {
    const center = points.reduce((sum, point) => ({
      x: sum.x + point.x / 4,
      y: sum.y + point.y / 4
    }), { x: 0, y: 0 });
    return points.map((point) => ({
      x: center.x + (point.x - center.x) * (1 + amount),
      y: center.y + (point.y - center.y) * (1 + amount)
    }));
  }

  function drawBackground(context, random, bright, woodgrain) {
    const gradient = context.createLinearGradient(0, 0, WIDTH, HEIGHT);
    if (bright) {
      gradient.addColorStop(0, "#fafafa");
      gradient.addColorStop(0.55, "#eeeeeb");
      gradient.addColorStop(1, "#f5f4f1");
    } else {
      gradient.addColorStop(0, "#b08b63");
      gradient.addColorStop(0.48, "#d0ad7d");
      gradient.addColorStop(1, "#9d7958");
    }
    context.fillStyle = gradient;
    context.fillRect(0, 0, WIDTH, HEIGHT);

    if (bright) {
      for (let index = 0; index < 70; index++) {
        const x = random() * WIDTH;
        const y = random() * HEIGHT;
        context.fillStyle = `rgba(70, 67, 60, ${0.012 + random() * 0.025})`;
        context.fillRect(x, y, 1 + random() * 2, 1 + random() * 2);
      }
      return;
    }

    const lineCount = 46 + woodgrain * 26;
    for (let index = 0; index < lineCount; index++) {
      const y = random() * HEIGHT;
      const bend = (random() - 0.5) * 24;
      context.beginPath();
      context.moveTo(0, y);
      context.bezierCurveTo(WIDTH * 0.3, y + bend, WIDTH * 0.7, y - bend, WIDTH, y + bend * 0.4);
      context.strokeStyle = random() > 0.5
        ? `rgba(75, 43, 22, ${0.04 + random() * 0.11})`
        : `rgba(255, 230, 190, ${0.035 + random() * 0.09})`;
      context.lineWidth = 0.5 + random() * (woodgrain ? 2 : 1.2);
      context.stroke();
    }
    for (let index = 0; index < 10 + woodgrain * 4; index++) {
      const x = random() * WIDTH;
      const y = random() * HEIGHT;
      context.beginPath();
      context.ellipse(x, y, 2 + random() * 10, 1 + random() * 3, random(), 0, Math.PI * 2);
      context.strokeStyle = "rgba(75, 43, 22, 0.12)";
      context.lineWidth = 1;
      context.stroke();
    }
    for (let index = 0; index < 1800; index++) {
      const shade = random() > 0.5 ? 35 : 255;
      context.fillStyle = `rgba(${shade}, ${shade}, ${shade}, ${random() * 0.035})`;
      context.fillRect(random() * WIDTH, random() * HEIGHT, 1, 1);
    }
  }

  function cardTexture(random, white) {
    const canvas = document.createElement("canvas");
    canvas.width = BASE_CARD_WIDTH;
    canvas.height = BASE_CARD_HEIGHT;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
    if (white) {
      gradient.addColorStop(0, "#fcfcf8");
      gradient.addColorStop(0.58, "#eaece8");
      gradient.addColorStop(1, "#d9e2e0");
    } else {
      const palettes = [
        ["#293d76", "#d6588c"],
        ["#3c765d", "#e7b45b"],
        ["#613b80", "#50a9bd"],
        ["#983e48", "#f0c579"]
      ];
      const palette = palettes[Math.floor(random() * palettes.length)];
      gradient.addColorStop(0, palette[0]);
      gradient.addColorStop(1, palette[1]);
    }
    context.fillStyle = gradient;
    context.fillRect(0, 0, canvas.width, canvas.height);

    context.fillStyle = white ? "#dfe3dd" : "rgba(255, 246, 222, 0.90)";
    context.beginPath();
    context.ellipse(canvas.width * 0.5, canvas.height * 0.36, canvas.width * 0.22, canvas.height * 0.145, -0.08, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = white ? "#c5cbc6" : "rgba(26, 29, 43, 0.94)";
    context.beginPath();
    context.ellipse(canvas.width * 0.5, canvas.height * 0.265, canvas.width * 0.25, canvas.height * 0.11, 0, Math.PI, 0);
    context.fill();
    context.fillStyle = white ? "#88928d" : "rgba(250, 246, 239, 0.92)";
    context.fillRect(canvas.width * 0.12, canvas.height * 0.69, canvas.width * 0.76, canvas.height * 0.095);

    for (let index = 0; index < 14; index++) {
      context.fillStyle = white
        ? `rgba(90, 100, 95, ${0.3 + random() * 0.45})`
        : index % 2 ? "#fff3d4" : "#182337";
      context.fillRect(canvas.width * 0.13 + index * 13, canvas.height * 0.56, 5 + random() * 3, 14 + random() * 7);
    }
    for (let index = 0; index < 5; index++) {
      context.beginPath();
      context.arc(canvas.width * (0.18 + index * 0.16), canvas.height * 0.87, 3 + random() * 2, 0, Math.PI * 2);
      context.fillStyle = white ? "#737e78" : "rgba(255, 245, 220, 0.8)";
      context.fill();
    }
    context.strokeStyle = white ? "#717c76" : "#1d2027";
    context.lineWidth = 5;
    context.strokeRect(2.5, 2.5, canvas.width - 5, canvas.height - 5);
    return canvas;
  }

  function applyTriangleTransform(context, source, sourcePoints, targetPoints) {
    const [s0, s1, s2] = sourcePoints;
    const [t0, t1, t2] = targetPoints;
    const sx1 = s1.x - s0.x;
    const sy1 = s1.y - s0.y;
    const sx2 = s2.x - s0.x;
    const sy2 = s2.y - s0.y;
    const determinant = sx1 * sy2 - sx2 * sy1;
    const tx1 = t1.x - t0.x;
    const ty1 = t1.y - t0.y;
    const tx2 = t2.x - t0.x;
    const ty2 = t2.y - t0.y;
    const a = (tx1 * sy2 - tx2 * sy1) / determinant;
    const c = (tx2 * sx1 - tx1 * sx2) / determinant;
    const b = (ty1 * sy2 - ty2 * sy1) / determinant;
    const d = (ty2 * sx1 - ty1 * sx2) / determinant;
    context.setTransform(a, b, c, d, t0.x - a * s0.x - c * s0.y, t0.y - b * s0.x - d * s0.y);
    context.drawImage(source, 0, 0);
  }

  function drawCard(context, texture, points, blur) {
    const width = texture.width;
    const height = texture.height;
    const sourceTriangles = [
      [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }],
      [{ x: 0, y: 0 }, { x: width, y: height }, { x: 0, y: height }]
    ];
    const targetTriangles = [
      [points[0], points[1], points[2]],
      [points[0], points[2], points[3]]
    ];
    for (let index = 0; index < sourceTriangles.length; index++) {
      context.save();
      pathQuad(context, targetTriangles[index]);
      context.clip();
      context.filter = blur ? `blur(${blur}px)` : "none";
      applyTriangleTransform(context, texture, sourceTriangles[index], targetTriangles[index]);
      context.restore();
    }
    context.filter = "none";
  }

  function interpolateQuad(points, u, v) {
    const [tl, tr, br, bl] = points;
    return {
      x: (1 - u) * (1 - v) * tl.x + u * (1 - v) * tr.x + u * v * br.x + (1 - u) * v * bl.x,
      y: (1 - u) * (1 - v) * tl.y + u * (1 - v) * tr.y + u * v * br.y + (1 - u) * v * bl.y
    };
  }

  function drawPatch(context, points, u0, v0, u1, v1, color, stroke) {
    const patch = [
      interpolateQuad(points, u0, v0),
      interpolateQuad(points, u1, v0),
      interpolateQuad(points, u1, v1),
      interpolateQuad(points, u0, v1)
    ];
    pathQuad(context, patch);
    context.fillStyle = color;
    context.fill();
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = 2;
      context.stroke();
    }
  }

  function cardCorners(options) {
    const guideCenterX = (GUIDE.x + GUIDE.w / 2) * WIDTH;
    const guideCenterY = (GUIDE.y + GUIDE.h / 2) * HEIGHT;
    const centerX = guideCenterX + (options.offsetX || 0) * GUIDE.w * WIDTH;
    const centerY = guideCenterY + (options.offsetY || 0) * GUIDE.h * HEIGHT;
    const angle = (options.angle || 0) * Math.PI / 180;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const halfWidth = BASE_CARD_WIDTH / 2;
    const halfHeight = BASE_CARD_HEIGHT / 2;
    const perspective = options.perspective || 0;
    const topScale = 1 - perspective * 0.30;
    const bottomScale = 1 + perspective * 0.12;
    const topShift = perspective * 24;
    const bottomShift = -perspective * 12;
    const local = [
      [-halfWidth * topScale + topShift, -halfHeight],
      [halfWidth * topScale + topShift, -halfHeight],
      [halfWidth * bottomScale + bottomShift, halfHeight],
      [-halfWidth * bottomScale + bottomShift, halfHeight]
    ];
    return local.map(([x, y]) => ({
      x: centerX + x * cosine - y * sine,
      y: centerY + x * sine + y * cosine
    }));
  }

  function makeCase(item) {
    const random = seededRandom(item.seed);
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    drawBackground(context, random, item.background === "bright", item.woodgrain || 0);

    if (item.card !== false) {
      const points = cardCorners(item);
      if (item.sleeve || item.topLoader) {
        const outer = expandedQuad(points, item.topLoader ? 0.085 : 0.045);
        pathQuad(context, outer);
        context.fillStyle = item.topLoader ? "rgba(207, 231, 244, 0.21)" : "rgba(220, 244, 255, 0.16)";
        context.fill();
        context.strokeStyle = item.topLoader ? "rgba(63, 117, 153, 0.85)" : "rgba(75, 142, 175, 0.68)";
        context.lineWidth = item.topLoader ? 5 : 3;
        context.stroke();
        const innerRim = expandedQuad(points, item.topLoader ? 0.038 : 0.018);
        pathQuad(context, innerRim);
        context.strokeStyle = "rgba(255, 255, 255, 0.88)";
        context.lineWidth = item.topLoader ? 4 : 2;
        context.stroke();
        if (item.topLoader) {
          const secondRim = expandedQuad(points, 0.062);
          pathQuad(context, secondRim);
          context.strokeStyle = "rgba(94, 139, 165, 0.55)";
          context.lineWidth = 2;
          context.stroke();
        }
      }
      const texture = cardTexture(random, item.card === "white");
      drawCard(context, texture, points, item.blur || 0);
      if (item.reflection) {
        drawPatch(context, points, 0.08, 0.30, 0.93, 0.39, "rgba(255,255,255,0.68)");
        drawPatch(context, points, 0.22, 0.395, 0.82, 0.43, "rgba(255,255,255,0.28)");
      }
      if (item.finger) {
        drawPatch(context, points, 0.84, 0.84, 1.04, 0.96, "#bf8066", "#805446");
        drawPatch(context, points, 0.88, 0.84, 0.97, 0.88, "rgba(255,220,199,0.75)");
      }
    }

    if (item.exposure !== undefined) {
      const image = context.getImageData(0, 0, WIDTH, HEIGHT);
      const pixels = image.data;
      for (let index = 0; index < pixels.length; index += 4) {
        for (let channel = 0; channel < 3; channel++) {
          pixels[index + channel] = Math.max(0, Math.min(255,
            pixels[index + channel] * item.exposure + item.exposureOffset));
        }
      }
      context.putImageData(image, 0, 0);
    }
    return { canvas, corners: item.card === false ? null : cardCorners(item), item };
  }

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  async function renderAndDetect(detector, warmupCount = 1, repeatCount = 3) {
    const cases = definitions();
    const results = [];
    const nativeRandom = Math.random;
    try {
      for (const item of cases) {
        const scene = makeCase(item);
        const timeDetection = () => {
          Math.random = seededRandom(item.seed + 17);
          const startedAt = performance.now();
          const detection = detector.detectCardQuad(scene.canvas, GUIDE);
          return { detection, elapsedMs: performance.now() - startedAt };
        };
        for (let index = 0; index < warmupCount; index++) timeDetection();
        const samples = Array.from({ length: repeatCount }, timeDetection);
        const measured = samples.slice().sort((a, b) => a.elapsedMs - b.elapsedMs);
        const selected = samples[0];
        const reference = scene.corners
          ? detector.warpCardFromVideo(scene.canvas, scene.corners, 100).toDataURL("image/png")
          : null;
        const crop = selected.detection
          ? detector.warpCardFromVideo(scene.canvas, selected.detection.corners, 100).toDataURL("image/png")
          : null;
        results.push({
          id: item.id,
          category: item.category,
          seed: item.seed,
          width: WIDTH,
          height: HEIGHT,
          guide: GUIDE,
          truth: scene.corners?.map((point) => ({ x: point.x / WIDTH, y: point.y / HEIGHT })) || null,
          detection: selected.detection,
          detectionTimesMs: samples.map((sample) => sample.elapsedMs),
          medianDetectionMs: median(samples.map((sample) => sample.elapsedMs)),
          p90DetectionMs: measured[Math.min(measured.length - 1, Math.floor(measured.length * 0.9))].elapsedMs,
          reference,
          crop
        });
      }
    } finally {
      Math.random = nativeRandom;
    }
    return results;
  }

  root.GuideCropScenes = { definitions, renderAndDetect };
})(window);
