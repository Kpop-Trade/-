const MODELS = {
  "lala-arena-tokyo-bay": {
    bowl: "u",
    arenaWidth: 52, arenaDepth: 38, arenaFront: 7,
    stageWidth: 18, stageDepth: 11, stageHeight: 1.7, screenH: 9,
    rake: 34,
    note: "船橋・約1.1万人のすり鉢型。2階が下段、3階はVIP、4階は下段と上段。公式距離は非公開で、これは会場構成からの目安です。",
    floors: [
      { test: /2階/, y0: 4.5, rise: 8, label: "2階スタンド" },
      { test: /3階|VIP/, y0: 12, rise: 3.2, label: "3階VIP" },
      { test: /4階.*下/, y0: 15.2, rise: 4.2, label: "4階下段" },
      { test: /4階/, y0: 19.5, rise: 6.2, label: "4階上段" }
    ]
  },
  pia_arena_mm: {
    bowl: "rect",
    arenaWidth: 30, arenaDepth: 42, arenaFront: 7,
    stageWidth: 16, stageDepth: 10, stageHeight: 1.6, screenH: 8,
    rake: 30,
    note: "みなとみらい・約1.2万人。縦に長いコンパクトなアリーナで、サイドも比較的ステージに近いです。",
    floors: [
      { test: /2階/, y0: 4.2, rise: 8, label: "2階" },
      { test: /3階/, y0: 13, rise: 6, label: "3階" },
      { test: /4階/, y0: 20, rise: 6.5, label: "4階" }
    ]
  },
  ariake_arena: {
    bowl: "wide",
    arenaWidth: 46, arenaDepth: 36, arenaFront: 8,
    stageWidth: 22, stageDepth: 12, stageHeight: 1.8, screenH: 10,
    rake: 24,
    note: "有明・コンサート時おおむね1.5万人。横幅が広く、端の席は角度がつきやすい会場です。",
    floors: [
      { test: /2階/, y0: 5, rise: 7, label: "2階" },
      { test: /3階/, y0: 13, rise: 6, label: "3階" },
      { test: /4階/, y0: 20, rise: 6, label: "4階" }
    ]
  },
  saitama_super_arena: {
    bowl: "rect",
    arenaWidth: 42, arenaDepth: 58, arenaFront: 8,
    stageWidth: 24, stageDepth: 14, stageHeight: 2, screenH: 12,
    rake: 28,
    note: "さいたまスーパーアリーナのアリーナモード。フロアが長く、後方と500レベルは距離が出ます。",
    floors: [
      { test: /200/, y0: 5, rise: 8, label: "200レベル" },
      { test: /400/, y0: 16, rise: 8, label: "400レベル" },
      { test: /500/, y0: 26, rise: 7, label: "500レベル" }
    ]
  },
  k_arena_yokohama: {
    bowl: "fan",
    arenaWidth: 36, arenaDepth: 32, arenaFront: 4,
    stageWidth: 22, stageDepth: 12, stageHeight: 1.8, screenH: 11,
    rake: 33,
    fanSpread: 0.95,
    note: "横浜・約2万人の扇形。LEVEL1は平面、LEVEL3/5/7と上に行くほど段差が急です。公式の距離は非公開です。",
    floors: [
      { test: /LEVEL\s*3|レベル\s*3|3/, y0: 4, rise: 7, label: "LEVEL3" },
      { test: /LEVEL\s*5|レベル\s*5|5/, y0: 13, rise: 8, label: "LEVEL5" },
      { test: /LEVEL\s*7|レベル\s*7|7/, y0: 23, rise: 8, label: "LEVEL7" }
    ]
  }
};

function modelFor(venue) {
  const id = venue?.id === "lala_arena_tokyobay" ? "lala-arena-tokyo-bay" : venue?.id;
  return MODELS[id] || {
    ...MODELS["lala-arena-tokyo-bay"],
    note: "この会場の詳細図は未登録です。ららアリーナ東京ベイに近いすり鉢型で仮表示しています。"
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function rowIndex(row, maxRows) {
  const value = String(row || "A").toUpperCase();
  const index = /^\d+$/.test(value) ? Number(value) - 1 : value.charCodeAt(0) - 65;
  return clamp(Number.isFinite(index) ? index : 0, 0, Math.max(0, maxRows - 1));
}

function pickFloor(model, label) {
  const text = String(label || "");
  return model.floors.find((floor) => floor.test.test(text)) || model.floors[0];
}

export function locateSeat(venue, input = {}) {
  const model = modelFor(venue);
  const grid = venue?.defaultGrid || { maxCols: 6, maxRows: 5, avgRowsPerBlock: 16, avgSeatsPerRow: 20 };
  const maxRows = grid.maxRows;
  const maxCols = grid.maxCols;
  const blockRow = rowIndex(input.blockRow, maxRows);
  const blockCol = clamp(Number(input.blockCol) || Math.ceil(maxCols / 2), 1, maxCols);
  const area = input.areaType === "stand" ? "stand" : "arena";
  const rowT = (blockRow + clamp((Number(input.rowNum) || 1) - 1, 0, grid.avgRowsPerBlock - 1) / grid.avgRowsPerBlock) / maxRows;
  const seatFrac = area === "arena"
    ? clamp((Number(input.seatNum) || grid.avgSeatsPerRow / 2) / grid.avgSeatsPerRow, 0, 1)
    : 0.5;
  const colT = clamp((blockCol - 1 + seatFrac) / maxCols, 0, 0.999);
  if (area === "arena") {
    if (model.bowl === "fan") {
      const ang = (colT - 0.5) * model.fanSpread * 2;
      const z = model.arenaFront + rowT * model.arenaDepth;
      return {
        x: Math.sin(ang) * (model.arenaWidth * 0.42 + rowT * 16),
        y: 1.15,
        z,
        flat: true,
        label: "LEVEL1 アリーナ"
      };
    }
    return {
      x: (colT - 0.5) * model.arenaWidth,
      y: 1.15,
      z: model.arenaFront + rowT * model.arenaDepth,
      flat: true,
      label: "アリーナ"
    };
  }
  const floor = pickFloor(model, input.standFloor);
  const along = clamp((Number(input.rowNum) || 1) / Math.max(8, grid.avgRowsPerBlock), 0, 1);
  const rake = model.rake * Math.PI / 180;
  const rise = along * floor.rise;
  const y = floor.y0 + rise * Math.sin(rake) + 1.15;
  const out = rise * Math.cos(rake);
  if (model.bowl === "fan") {
    const ang = (colT - 0.5) * model.fanSpread * 2;
    const radius = model.arenaFront + model.arenaDepth + 3 + out + blockRow * 1.2;
    return { x: Math.sin(ang) * radius, y, z: radius * 0.92, flat: false, label: floor.label };
  }
  const side = colT < 0.2 || colT > 0.8;
  if ((model.bowl === "u" || model.bowl === "wide") && side) {
    const sign = colT < 0.5 ? -1 : 1;
    return {
      x: sign * (model.arenaWidth / 2 + 1.6 + out),
      y,
      z: model.arenaFront * 0.4 + (0.12 + rowT * 0.78) * model.arenaDepth,
      flat: false,
      label: floor.label
    };
  }
  return {
    x: (colT - 0.5) * model.arenaWidth * (model.bowl === "wide" ? 1.05 : 0.9),
    y,
    z: model.arenaFront + model.arenaDepth + 6 + out + (floor.y0 > 16 ? 10 : 0),
    flat: false,
    label: floor.label
  };
}

function advice(seat, stage) {
  const dx = seat.x - stage.x;
  const dy = seat.y - stage.y;
  const dz = seat.z - stage.z;
  const dist = Math.hypot(dx, dy, dz);
  const elev = Math.atan2(seat.y - stage.y, Math.hypot(dx, dz)) * 180 / Math.PI;
  let glass = "双眼鏡はほぼ不要";
  let look = "演者の表情や振りまで肉眼で追いやすい距離です。";
  if (dist >= 70) {
    glass = "8〜12倍";
    look = "顔の細部は双眼鏡向きです。照明と会場全体の絵はよく見えます。";
  } else if (dist >= 45) {
    glass = "8倍前後";
    look = "動きと演出ははっきり見えます。表情をアップで見るなら双眼鏡があると安心です。";
  } else if (dist >= 25) {
    glass = "4〜8倍";
    look = "全体のバランスが良く、表情はぎりぎり肉眼、細部は双眼鏡が役立ちます。";
  } else if (dist >= 15) {
    glass = "あれば4倍";
    look = "かなり近いです。パフォーマンスの質感まで感じやすい距離です。";
  }
  const block = seat.flat && seat.z > 18
    ? "アリーナは平面なので、後方だと前の人の頭が入りやすいです。"
    : seat.flat
      ? "前方の平面席は近く、前の頭も比較的気になりにくい目安です。"
      : "スタンドは段差があるため、前の人で舞台が隠れにくい目安です。";
  const angled = Math.abs(seat.x) > 10 ? "端に寄るほどステージは斜めから見えます。" : "";
  return { dist, elev, glass, look, block, angled };
}

function closeToSeat(points, seat) {
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const cz = points.reduce((sum, point) => sum + point.z, 0) / points.length;
  return Math.hypot(cx - seat.x, cy - (seat.y - 1), cz - seat.z) < 2.4;
}

function arenaXZ(model, colT, rowT) {
  const z = model.arenaFront + rowT * model.arenaDepth;
  if (model.bowl === "fan") {
    const ang = (colT - 0.5) * model.fanSpread * 2;
    return { x: Math.sin(ang) * (model.arenaWidth * 0.42 + rowT * 16), z };
  }
  return { x: (colT - 0.5) * model.arenaWidth, z };
}

function addBox(quads, center, sx, sy, sz, color, emissive) {
  const p = (x, y, z) => ({ x: center.x + x, y: center.y + y, z: center.z + z });
  [
    [p(-sx, -sy, -sz), p(sx, -sy, -sz), p(sx, sy, -sz), p(-sx, sy, -sz)],
    [p(-sx, -sy, sz), p(sx, -sy, sz), p(sx, sy, sz), p(-sx, sy, sz)],
    [p(-sx, -sy, -sz), p(-sx, -sy, sz), p(-sx, sy, sz), p(-sx, sy, -sz)],
    [p(sx, -sy, -sz), p(sx, -sy, sz), p(sx, sy, sz), p(sx, sy, -sz)],
    [p(-sx, sy, -sz), p(sx, sy, -sz), p(sx, sy, sz), p(-sx, sy, sz)],
    [p(-sx, -sy, -sz), p(sx, -sy, -sz), p(sx, -sy, sz), p(-sx, -sy, sz)]
  ].forEach((points) => quads.push({ color, points, emissive: !!emissive }));
}

function buildVenue(model, centerStage, seat, stage) {
  const quads = [];
  const rake = model.rake * Math.PI / 180;
  const { arenaFront: front, arenaDepth: depth, arenaWidth: width } = model;
  for (let z = -8; z < front + depth + 34; z += 7) {
    quads.push({
      color: "#120910",
      points: [
        { x: -58, y: 0, z },
        { x: 58, y: 0, z },
        { x: 58, y: 0, z: z + 7 },
        { x: -58, y: 0, z: z + 7 }
      ]
    });
  }

  const aRows = 15;
  const aCols = model.bowl === "wide" ? 18 : 14;
  for (let r = 0; r < aRows; r += 1) {
    for (let c = 0; c < aCols; c += 1) {
      if (c === Math.floor(aCols / 2)) continue;
      if (centerStage && c > aCols * 0.4 && c < aCols * 0.6 && r < aRows * 0.7) continue;
      const rowT0 = r / aRows;
      const rowT1 = (r + 1) / aRows;
      const c0 = c / aCols;
      const c1 = (c + 1) / aCols;
      const p00 = arenaXZ(model, c0, rowT0);
      const p10 = arenaXZ(model, c1, rowT0);
      const p11 = arenaXZ(model, c1, rowT1);
      const p01 = arenaXZ(model, c0, rowT1);
      quads.push({
        color: (r + c) % 2 ? "#3b214f" : "#542646",
        points: [
          { x: p00.x, y: 0.28, z: p00.z },
          { x: p10.x, y: 0.28, z: p10.z },
          { x: p11.x, y: 0.58, z: p11.z },
          { x: p01.x, y: 0.58, z: p01.z }
        ]
      });
    }
  }

  model.floors.forEach((floor, index) => {
    const steps = 5;
    const tread = index % 2 ? "#5a3478" : "#6a3a62";
    const riser = "#1a0e22";
    for (let i = 0; i < steps; i += 1) {
      const a0 = i / steps;
      const a1 = (i + 1) / steps;
      const y0 = floor.y0 + a0 * floor.rise * Math.sin(rake);
      const y1 = floor.y0 + a1 * floor.rise * Math.sin(rake);
      const o0 = a0 * floor.rise * Math.cos(rake);
      const o1 = a1 * floor.rise * Math.cos(rake);
      if (model.bowl === "fan") {
        const bump = 2.4;
        const radius0 = front + depth + 3 + o0 + bump;
        const radius1 = front + depth + 3 + o1 + bump;
        const half = model.fanSpread;
        const z0 = radius0 * 0.92;
        const z1 = radius1 * 0.92;
        const slices = 8;
        for (let s = 0; s < slices; s += 1) {
          const t0 = -half + (half * 2 * s) / slices;
          const t1 = -half + (half * 2 * (s + 1)) / slices;
          const treadPts = [
            { x: Math.sin(t0) * radius0, y: y0, z: z0 },
            { x: Math.sin(t1) * radius0, y: y0, z: z0 },
            { x: Math.sin(t1) * radius1, y: y1, z: z1 },
            { x: Math.sin(t0) * radius1, y: y1, z: z1 }
          ];
          if (closeToSeat(treadPts, seat)) continue;
          quads.push({ color: tread, points: treadPts });
          quads.push({
            color: riser,
            points: [
              { x: Math.sin(t0) * radius0, y: y0, z: z0 },
              { x: Math.sin(t1) * radius0, y: y0, z: z0 },
              { x: Math.sin(t1) * radius0, y: y1, z: z0 },
              { x: Math.sin(t0) * radius0, y: y1, z: z0 }
            ]
          });
        }
        continue;
      }
      const extra = floor.y0 > 16 ? 10 : 0;
      const z0 = front + depth + 6 + o0 + extra;
      const z1 = front + depth + 6 + o1 + extra;
      const span = width * (model.bowl === "wide" ? 0.52 : 0.46);
      const slices = 6;
      for (let s = 0; s < slices; s += 1) {
        const x0 = -span + (span * 2 * s) / slices;
        const x1 = -span + (span * 2 * (s + 1)) / slices;
        const treadPts = [
          { x: x0, y: y0, z: z0 },
          { x: x1, y: y0, z: z0 },
          { x: x1, y: y1, z: z1 },
          { x: x0, y: y1, z: z1 }
        ];
        if (closeToSeat(treadPts, seat)) continue;
        quads.push({ color: tread, points: treadPts });
        quads.push({
          color: riser,
          points: [
            { x: x0, y: y0, z: z0 },
            { x: x1, y: y0, z: z0 },
            { x: x1, y: y1, z: z0 },
            { x: x0, y: y1, z: z0 }
          ]
        });
      }
      if (model.bowl === "u" || model.bowl === "wide" || model.bowl === "rect") {
        const zA = front * 0.55;
        const zB = front + depth * 0.86;
        const parts = 4;
        for (let s = 0; s < parts; s += 1) {
          const za = zA + (zB - zA) * (s / parts);
          const zb = zA + (zB - zA) * ((s + 1) / parts);
          [-1, 1].forEach((sign) => {
            const x0 = sign * (width / 2 + 1.6 + o0);
            const x1 = sign * (width / 2 + 1.6 + o1);
            quads.push({
              color: "#3a2454",
              points: [
                { x: x0, y: y0, z: za },
                { x: x0, y: y0, z: zb },
                { x: x1, y: y1, z: zb },
                { x: x1, y: y1, z: za }
              ]
            });
          });
        }
      }
    }
  });

  const deckY = model.stageHeight;
  const halfW = model.stageWidth / 2;
  const halfD = model.stageDepth / 2;
  addBox(quads, { x: stage.x, y: deckY / 2, z: stage.z }, halfW, deckY / 2, halfD, "#12080f");
  addBox(
    quads,
    { x: stage.x, y: deckY + model.screenH / 2, z: stage.z - halfD + 0.35 },
    model.stageWidth * 0.4,
    model.screenH / 2,
    0.18,
    "#ff4b9a",
    true
  );
  [-1, 1].forEach((sign) => {
    addBox(
      quads,
      { x: stage.x + sign * (halfW + 1.4), y: deckY + model.screenH * 0.42, z: stage.z - halfD + 0.6 },
      1.3,
      model.screenH * 0.32,
      0.12,
      "#7dd3fc",
      true
    );
  });
  [-2.4, -0.9, 0.7, 2.1].forEach((offset) => {
    addBox(
      quads,
      { x: stage.x + offset, y: deckY + 0.85, z: stage.z + halfD * 0.45 },
      0.18,
      0.85,
      0.16,
      "#fff4fa"
    );
  });
  if (centerStage) {
    quads.push({
      color: "#be185d",
      points: [
        { x: -1.15, y: 0.18, z: front * 0.2 },
        { x: 1.15, y: 0.18, z: front * 0.2 },
        { x: 1.15, y: 0.18, z: stage.z },
        { x: -1.15, y: 0.18, z: stage.z }
      ]
    });
  }

  const dx = stage.x - seat.x;
  const dz = stage.z - seat.z;
  const len = Math.hypot(dx, dz) || 1;
  const fx = dx / len;
  const fz = dz / len;
  const rx = fz;
  const rz = -fx;
  const drop = seat.flat ? 0 : 0.9;
  for (let i = -3; i <= 3; i += 1) {
    const cx = seat.x + fx * 0.92 + rx * i * 0.52;
    const cz = seat.z + fz * 0.92 + rz * i * 0.52;
    const y = seat.y - 0.82 - drop;
    quads.push({
      color: "#0e0712",
      points: [
        { x: cx - rx * 0.2, y, z: cz - rz * 0.2 },
        { x: cx + rx * 0.2, y, z: cz + rz * 0.2 },
        { x: cx + rx * 0.2, y: y + 0.42, z: cz + rz * 0.2 },
        { x: cx - rx * 0.2, y: y + 0.42, z: cz - rz * 0.2 }
      ]
    });
    if (!seat.flat) continue;
    quads.push({
      color: "#07040c",
      points: [
        { x: cx - rx * 0.11, y: y + 0.46, z: cz - rz * 0.11 },
        { x: cx + rx * 0.11, y: y + 0.46, z: cz + rz * 0.11 },
        { x: cx + rx * 0.11, y: y + 0.7, z: cz + rz * 0.11 },
        { x: cx - rx * 0.11, y: y + 0.7, z: cz - rz * 0.11 }
      ]
    });
  }
  quads.push({
    color: "#ff2f86",
    emissive: true,
    points: [
      { x: seat.x - 0.42, y: seat.y - 1.05, z: seat.z - 0.42 },
      { x: seat.x + 0.42, y: seat.y - 1.05, z: seat.z - 0.42 },
      { x: seat.x + 0.42, y: seat.y - 1.05, z: seat.z + 0.42 },
      { x: seat.x - 0.42, y: seat.y - 1.05, z: seat.z + 0.42 }
    ]
  });
  return quads;
}

function toCamera(cam, point) {
  const dx = point.x - cam.x;
  const dy = point.y - cam.y;
  const dz = point.z - cam.z;
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const lx = dx * cy - dz * sy;
  const lz = dx * sy + dz * cy;
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  return { x: lx, y: dy * cp - lz * sp, z: dy * sp + lz * cp };
}

function mixFog(hex, amount) {
  const value = Number.parseInt(hex.slice(1), 16);
  const k = clamp(amount, 0, 1);
  const channel = (shift, fog) => (((value >> shift) & 255) * (1 - k) + fog * k) | 0;
  return `rgb(${channel(16, 14)},${channel(8, 8)},${channel(0, 16)})`;
}

export function createSeatView3d(canvas, caption, stats) {
  const ctx = canvas.getContext("2d");
  const view = { mode: "seat", yaw: 0, pitch: 0, aimPitch: -0.12, drag: null };
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  let scene = null;
  let running = false;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(320, rect.width || 320);
    const cssH = rect.height || cssW * 0.75;
    const w = Math.floor(cssW * dpr);
    const h = Math.max(180, Math.floor(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function camera() {
    if (!scene) return null;
    if (view.mode === "bird") {
      const model = scene.model;
      const x = scene.seat.x * 0.12;
      const y = 30 + model.floors[model.floors.length - 1].y0 * 0.8;
      const z = model.arenaFront + model.arenaDepth + 46;
      const aim = { x: 0, y: 4, z: model.arenaFront + model.arenaDepth * 0.22 };
      const horiz = Math.hypot(aim.x - x, aim.z - z) || 1;
      return {
        x,
        y,
        z,
        yaw: Math.atan2(aim.x - x, aim.z - z),
        pitch: clamp(Math.atan2(aim.y - y, horiz), -1.15, -0.3)
      };
    }
    return {
      x: scene.seat.x,
      y: scene.seat.y,
      z: scene.seat.z,
      yaw: Math.atan2(scene.stage.x - scene.seat.x, scene.stage.z - scene.seat.z) + view.yaw,
      pitch: view.aimPitch + view.pitch
    };
  }

  function projectPoly(cam, points, w, h) {
    const camPts = points.map((point) => toCamera(cam, point));
    if (camPts.some((point) => point.z < 0.45)) return null;
    const f = h * 0.78;
    const projected = camPts.map((point) => ({
      x: w / 2 + (point.x / point.z) * f,
      y: h / 2 - (point.y / point.z) * f,
      z: point.z
    }));
    let area = 0;
    for (let i = 0; i < projected.length; i += 1) {
      const p = projected[i];
      const q = projected[(i + 1) % projected.length];
      area += p.x * q.y - q.x * p.y;
    }
    if (Math.abs(area) < 10) return null;
    const z = projected.reduce((sum, point) => sum + point.z, 0) / projected.length;
    return { projected, z };
  }

  function paint() {
    if (!ctx) return;
    resize();
    const w = canvas.width;
    const h = canvas.height;
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#120814");
    sky.addColorStop(0.42, "#3a1848");
    sky.addColorStop(1, "#1a0c16");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    if (!scene) return;
    const cam = camera();
    const faces = [];
    scene.quads.forEach((quad) => {
      const item = projectPoly(cam, quad.points, w, h);
      if (!item) return;
      const fog = quad.emissive ? item.z / 220 : item.z / 95;
      faces.push({ ...item, color: mixFog(quad.color, fog) });
    });
    faces.sort((a, b) => b.z - a.z);
    faces.forEach((item) => {
      ctx.beginPath();
      item.projected.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.closePath();
      ctx.fillStyle = item.color;
      ctx.fill();
    });
    const glow = toCamera(cam, scene.screen);
    if (glow.z > 0.4) {
      const f = h * 0.78;
      const gx = w / 2 + (glow.x / glow.z) * f;
      const gy = h / 2 - (glow.y / glow.z) * f;
      const pulse = reduceMotion ? 0.9 : 0.75 + Math.sin(performance.now() / 420) * 0.25;
      const light = ctx.createRadialGradient(gx, gy, 8, gx, gy, w * 0.42);
      light.addColorStop(0, `rgba(255, 92, 170, ${0.34 * pulse})`);
      light.addColorStop(1, "rgba(255, 40, 120, 0)");
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = `rgba(255, 214, 236, ${0.16 * pulse})`;
      ctx.lineWidth = Math.max(8, w * 0.03);
      ctx.beginPath();
      ctx.moveTo(gx - w * 0.08, gy);
      ctx.lineTo(w * 0.18, h * 0.02);
      ctx.moveTo(gx, gy);
      ctx.lineTo(w * 0.5, 0);
      ctx.moveTo(gx + w * 0.08, gy);
      ctx.lineTo(w * 0.82, h * 0.02);
      ctx.stroke();
    }
    const vignette = ctx.createRadialGradient(w / 2, h / 2, w * 0.2, w / 2, h / 2, w * 0.72);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.48)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "rgba(255,255,255,.78)";
    const cssHeight = canvas.getBoundingClientRect().height || h;
    const pixelRatio = h / cssHeight;
    ctx.font = `${Math.max(13 * pixelRatio, w * 0.02)}px sans-serif`;
    ctx.fillText(view.mode === "bird" ? "上から見る · ピンクが入力中の席" : "ドラッグでステージを見回す", 16 * pixelRatio, h - 74 * pixelRatio);
  }

  let paintQueued = false;
  function requestPaint() {
    if (!running || paintQueued) return;
    paintQueued = true;
    requestAnimationFrame(() => {
      paintQueued = false;
      if (running) paint();
    });
  }

  function start() {
    running = true;
    requestPaint();
  }

  function stop() {
    running = false;
  }

  function markMode() {
    document.getElementById("seat-view3d-seat")?.classList.toggle("is-on", view.mode === "seat");
    document.getElementById("seat-view3d-bird")?.classList.toggle("is-on", view.mode === "bird");
  }

  canvas.addEventListener("pointerdown", (event) => {
    view.drag = { x: event.clientX, y: event.clientY, yaw: view.yaw, pitch: view.pitch };
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!view.drag || view.mode !== "seat") return;
    view.yaw = view.drag.yaw + (event.clientX - view.drag.x) * 0.007;
    view.pitch = clamp(view.drag.pitch + (event.clientY - view.drag.y) * 0.005, -0.55, 0.4);
    requestPaint();
  });
  const endDrag = () => { view.drag = null; };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  return {
    start,
    stop,
    setMode(mode) {
      view.mode = mode === "bird" ? "bird" : "seat";
      if (view.mode === "seat") {
        view.yaw = 0;
        view.pitch = 0;
      }
      markMode();
      paint();
    },
    show(venue, event, input = {}) {
      const model = modelFor(venue);
      const centerStage = event?.stagePattern === "center_stage_hanamichi";
      const seat = locateSeat(venue, input);
      const stage = centerStage
        ? { x: 0, y: model.stageHeight, z: model.arenaFront + model.arenaDepth * 0.48 }
        : { x: 0, y: model.stageHeight * 0.5, z: -model.stageDepth * 0.2 };
      const info = advice(seat, stage);
      const halfD = model.stageDepth / 2;
      scene = {
        seat,
        stage,
        model,
        quads: buildVenue(model, centerStage, seat, stage),
        screen: {
          x: stage.x,
          y: model.stageHeight + model.screenH * 0.45,
          z: stage.z - halfD + 0.35
        }
      };
      const horiz = Math.hypot(stage.x - seat.x, stage.z - seat.z) || 1;
      const lookY = model.stageHeight + model.screenH * 0.28;
      view.aimPitch = clamp(Math.atan2(lookY - seat.y, horiz), -0.62, 0.22);
      view.yaw = 0;
      view.pitch = 0;
      const place = input.areaType === "stand" ? (input.standFloor || seat.label) : (seat.label || "アリーナ");
      if (caption) {
        caption.textContent = input.preview
          ? `${venue?.name || "会場"} · ${place}の中央付近（列と席番号を入れると自分の席になります）`
          : `${venue?.name || "会場"} · ${place}からの見え方`;
      }
      if (stats) {
        stats.textContent = `ステージ中央まで約${Math.round(info.dist)}m · 見下ろし約${Math.round(info.elev)}° · 双眼鏡の目安: ${info.glass}。${info.look}${info.block}${info.angled}${model.note}`;
      }
      markMode();
      start();
      paint();
    }
  };
}
