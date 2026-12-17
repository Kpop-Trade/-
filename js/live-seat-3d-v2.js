import { createSeatView3d, locateSeat } from "./live-seat-3d.js?v=202612150815-seat-open";
import {
  forEachLalaStandSeat,
  getLalaArenaSection,
  lalaFloorBounds,
  lalaMainStageYaw,
  lalaSeatBlocked,
  lalaStandShell,
  LALA_ARENA_GRID,
  LALA_ARENA_LAYOUT,
  locateLalaStand
} from "./lala-arena-layout.js?v=202612150815-seat-open";

const FALLBACK_GRID = {
  maxCols: 6,
  maxRows: 5,
  avgRowsPerBlock: 16,
  avgSeatsPerRow: 20
};

const NON_SIDE_BOWL_IDS = new Set([
  "pia_arena_mm",
  "saitama_super_arena",
  "k_arena_yokohama"
]);

const VIEW_GEOMETRY = {
  "lala-arena-tokyo-bay": { arenaWidth: 52, arenaFront: 7, arenaDepth: 38, stageWidth: 18, stageDepth: 11, stageHeight: 1.7, screenH: 9 },
  pia_arena_mm: { arenaWidth: 30, arenaFront: 7, arenaDepth: 42, stageWidth: 16, stageDepth: 10, stageHeight: 1.6, screenH: 8 },
  ariake_arena: { arenaWidth: 46, arenaFront: 8, arenaDepth: 36, stageWidth: 22, stageDepth: 12, stageHeight: 1.8, screenH: 10 },
  saitama_super_arena: { arenaWidth: 42, arenaFront: 8, arenaDepth: 58, stageWidth: 24, stageDepth: 14, stageHeight: 2, screenH: 12 },
  k_arena_yokohama: { arenaWidth: 36, arenaFront: 4, arenaDepth: 32, stageWidth: 22, stageDepth: 12, stageHeight: 1.8, screenH: 11 }
};

const DEFAULT_VIEW_SETTINGS = {
  viewerHeightCm: 165,
  frontRowHeightCm: 170,
  viewerStanding: false,
  frontRowStanding: true
};
const CROWD_LIGHT_COLORS = [0xff4f9a, 0x55d7ff, 0xa78bfa, 0x73e8a4];

function lightSeatScene() {
  const ua = navigator.userAgent || "";
  const iOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)")?.matches === true || navigator.standalone === true;
  const coarse = window.matchMedia?.("(pointer: coarse)")?.matches === true;
  return iOS || standalone || coarse;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeViewSettings(settings = {}) {
  return {
    viewerHeightCm: clamp(Number(settings.viewerHeightCm) || DEFAULT_VIEW_SETTINGS.viewerHeightCm, 140, 200),
    frontRowHeightCm: clamp(Number(settings.frontRowHeightCm) || DEFAULT_VIEW_SETTINGS.frontRowHeightCm, 140, 200),
    viewerStanding: settings.viewerStanding === true,
    frontRowStanding: settings.frontRowStanding !== false
  };
}

function isLalaVenue(venue) {
  return venue?.id === "lala_arena_tokyobay" || venue?.id === "lala-arena-tokyo-bay";
}

function stagePatternFor(venue, event) {
  return event?.stagePattern || (isLalaVenue(venue) ? "center_stage_hanamichi" : "end_stage");
}

function gridFor(venue, areaType) {
  if (areaType !== "stand" && isLalaVenue(venue)) return LALA_ARENA_GRID;
  return { ...FALLBACK_GRID, ...(venue?.defaultGrid || {}) };
}

function rowIndex(row, maxRows) {
  const value = String(row || "A").toUpperCase();
  const index = /^\d+$/.test(value) ? Number(value) - 1 : value.charCodeAt(0) - 65;
  return clamp(Number.isFinite(index) ? index : 0, 0, Math.max(0, maxRows - 1));
}

function hasSeatInput(input) {
  return ["blockRow", "rowNum", "seatNum"].some((key) =>
    String(input[key] ?? "").trim() !== ""
  );
}

function previewInput(venue, input) {
  if (input.preview || hasSeatInput(input)) return input;

  const grid = gridFor(venue, input.areaType);
  const maxRows = Math.max(1, Math.floor(Number(grid.maxRows) || FALLBACK_GRID.maxRows));
  const maxCols = Math.max(1, Math.floor(Number(grid.maxCols) || FALLBACK_GRID.maxCols));
  const avgRows = Math.max(1, Math.floor(Number(grid.avgRowsPerBlock) || FALLBACK_GRID.avgRowsPerBlock));
  const avgSeats = Math.max(1, Math.floor(Number(grid.avgSeatsPerRow) || FALLBACK_GRID.avgSeatsPerRow));

  return {
    ...input,
    blockRow: String.fromCharCode(65 + Math.floor(maxRows / 2)),
    blockCol: String(Math.ceil(maxCols / 2)),
    rowNum: String(Math.ceil(avgRows / 2)),
    seatNum: String(Math.ceil(avgSeats / 2)),
    preview: true
  };
}

function positionArgs(venue, input) {
  const grid = gridFor(venue, input.areaType);
  const maxCols = Math.max(1, Math.floor(Number(grid.maxCols) || FALLBACK_GRID.maxCols));
  const maxRows = Math.max(1, Math.floor(Number(grid.maxRows) || FALLBACK_GRID.maxRows));
  const defaultSeatCount = Math.max(1, Math.floor(Number(grid.avgSeatsPerRow) || FALLBACK_GRID.avgSeatsPerRow));
  const providedRange = venue?.seatViewSeatRange;
  const rangeStart = Array.isArray(providedRange) ? Number(providedRange[0]) : 1;
  const rangeEnd = Array.isArray(providedRange) ? Number(providedRange[1]) : defaultSeatCount;
  const seatStart = Number.isFinite(rangeStart) ? rangeStart : 1;
  const seatEnd = Number.isFinite(rangeEnd) && rangeEnd >= seatStart
    ? rangeEnd
    : seatStart + defaultSeatCount - 1;
  const seatCount = Math.max(1, Math.floor(seatEnd - seatStart + 1));
  const blockCol = clamp(Number(input.blockCol) || Math.ceil(maxCols / 2), 1, maxCols);
  const seatNum = clamp(Number(input.seatNum) || Math.round((seatStart + seatEnd) / 2), seatStart, seatEnd);
  const seatIndex = seatNum - seatStart + 1;
  const adjustedVenue = { ...venue, defaultGrid: { ...grid } };
  const adjustedInput = { ...input, blockCol };

  if (input.areaType !== "stand") {
    adjustedInput.seatNum = seatIndex - 0.5;
    return { venue: adjustedVenue, input: adjustedInput };
  }

  const id = venue?.id === "lala_arena_tokyobay" ? "lala-arena-tokyo-bay" : venue?.id;
  const sideBowl = !NON_SIDE_BOWL_IDS.has(id);
  let colStart = (blockCol - 1) / maxCols;
  let colEnd = blockCol / maxCols;
  if (sideBowl && blockCol > 1 && colStart < 0.2) colStart = 0.2;
  if (sideBowl && blockCol < maxCols && colEnd > 0.8) colEnd = 0.8;
  const seatFraction = (seatIndex - 0.5) / seatCount;
  adjustedVenue.defaultGrid.maxCols = maxCols * seatCount;
  adjustedInput.blockCol =
    (colStart + seatFraction * (colEnd - colStart)) * adjustedVenue.defaultGrid.maxCols + 0.5;

  if (sideBowl) {
    // Temporarily subdivide side runs too; their seat positions follow the row axis.
    const blockRowIndex = rowIndex(input.blockRow, maxRows);
    adjustedVenue.defaultGrid.maxRows = maxRows * seatCount;
    adjustedInput.blockRow = String(blockRowIndex * seatCount + seatIndex);
  }

  return { venue: adjustedVenue, input: adjustedInput };
}

function locateLalaArenaSeat(venue, input) {
  if (!isLalaVenue(venue) || input.areaType === "stand") return null;
  const rowId = String(input.blockRow || "").toUpperCase();
  const col = Number(input.blockCol);
  const rowLayout = LALA_ARENA_LAYOUT.rows.find((item) => item.row === rowId);
  const column = LALA_ARENA_LAYOUT.columns.find((item) => item.col === col);
  if (!rowLayout || !column) return null;

  const section = getLalaArenaSection(rowId, col);
  const rowCount = section?.rowCount || LALA_ARENA_LAYOUT.rowCount;
  const seatCount = section?.seatsPerRow || column.seatsPerRow;
  const rowNum = clamp(Number(input.rowNum) || Math.ceil(rowCount / 2), 1, rowCount);
  const seatNum = clamp(Number(input.seatNum) || Math.ceil(seatCount / 2), 1, seatCount);
  const zStart = section?.worldZStart ?? rowLayout.worldZStart;
  const zEnd = section?.worldZEnd ?? rowLayout.worldZEnd;
  const originX = section?.worldX ?? column.worldX;
  const width = section?.worldWidth ?? column.worldWidth;
  return {
    x: originX - width * 0.5 + ((seatNum - 0.5) / seatCount) * width,
    y: 1.15,
    z: zStart + ((rowNum - 0.5) / rowCount) * (zEnd - zStart),
    flat: true,
    label: section ? `アリーナ ${section.sectionId}` : `アリーナ ${rowId}${col} 通路`
  };
}

function locateSeatForInput(venue, input) {
  if (isLalaVenue(venue) && input.areaType === "stand") {
    const stand = locateLalaStand(input);
    if (stand) {
      return { x: stand.x, y: stand.y + 1.15, z: stand.z, flat: false, label: stand.label };
    }
  }
  const lalaSeat = locateLalaArenaSeat(venue, input);
  if (lalaSeat) return lalaSeat;
  if (isLalaVenue(venue) && input.areaType !== "stand") {
    const lastRow = LALA_ARENA_LAYOUT.rows[LALA_ARENA_LAYOUT.rows.length - 1];
    return {
      x: 0,
      y: 1.15,
      z: lastRow.worldZEnd + 3,
      flat: true,
      label: "アリーナ 配置不明"
    };
  }
  const positioned = positionArgs(venue, input);
  return locateSeat(positioned.venue, positioned.input);
}

export function locateSeatV2(venue, input = {}) {
  const resolvedInput = previewInput(venue || {}, input || {});
  return locateSeatForInput(venue || {}, resolvedInput);
}

export function getSeatViewV2Diagnostics(venue, event, input = {}, settings = {}) {
  const resolvedInput = previewInput(venue || {}, input || {});
  const seat = locateSeatForInput(venue || {}, resolvedInput);
  const viewSettings = normalizeViewSettings(settings);
  const viewerEyeRatio = viewSettings.viewerStanding ? 0.92 : 0.70;
  const frontHeadRatio = viewSettings.frontRowStanding ? 0.94 : 0.70;
  const seatFloorY = seat.y - 1.15;
  const cameraY = seatFloorY + viewSettings.viewerHeightCm / 100 * viewerEyeRatio;
  const frontHeadTop = seatFloorY - 0.2 + viewSettings.frontRowHeightCm / 100 * frontHeadRatio;
  const clearance = cameraY - frontHeadTop;
  const id = venue?.id === "lala_arena_tokyobay" ? "lala-arena-tokyo-bay" : venue?.id;
  const geometry = VIEW_GEOMETRY[id] || VIEW_GEOMETRY["lala-arena-tokyo-bay"];
  const centerStage = stagePatternFor(venue, event) === "center_stage_hanamichi";
  const stageZ = isLalaVenue(venue)
    ? centerStage ? LALA_ARENA_LAYOUT.stage.center.worldZ : LALA_ARENA_LAYOUT.stage.main.worldZ
    : centerStage
      ? geometry.arenaFront + geometry.arenaDepth * 0.48
      : -geometry.stageDepth * 0.2;
  const dx = -seat.x;
  const dy = geometry.stageHeight + geometry.screenH * 0.28 - cameraY;
  const dz = stageZ - seat.z;
  const horizontalDistance = Math.hypot(dx, dz) || 1;
  const yaw = Math.atan2(dx, dz);
  const pitch = clamp(Math.atan2(dy, horizontalDistance), -0.62, 0.22);
  const horizontalDirection = Math.cos(pitch);
  const obstructionLevel = clearance < -0.3
    ? "かなり埋もれやすい"
    : clearance < -0.05
      ? "視界が強く遮られやすい"
      : clearance < 0.18
        ? "頭が視界に入りやすい"
        : clearance < 0.38
          ? "一部が見切れる可能性"
          : "前方は比較的見通しやすい";

  return {
    input: resolvedInput,
    settings: viewSettings,
    camera: { x: seat.x, y: cameraY, z: seat.z },
    obstruction: {
      clearance,
      level: obstructionLevel,
      note: "前方1列の高さを単純化した目安です。実際の人の姿勢・座席段差とは異なる場合があります。"
    },
    gaze: {
      yaw,
      pitch,
      direction: {
        x: Math.sin(yaw) * horizontalDirection,
        y: Math.sin(pitch),
        z: Math.cos(yaw) * horizontalDirection
      }
    }
  };
}

const THREE_MODULE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";

function addSolid(THREE, parent, geometry, material, position, rotation = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  parent.add(mesh);
  return mesh;
}

function addBeam(THREE, parent, from, to, radius, material) {
  const start = new THREE.Vector3(...from);
  const end = new THREE.Vector3(...to);
  const direction = new THREE.Vector3().subVectors(end, start);
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, direction.length(), 6),
    material
  );
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  parent.add(mesh);
  return mesh;
}

function addLimb(THREE, parent, from, to, radius, material) {
  const start = new THREE.Vector3(...from);
  const end = new THREE.Vector3(...to);
  const direction = new THREE.Vector3().subVectors(end, start);
  const length = direction.length();
  const mesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(radius, Math.max(0.01, length - radius * 2), 4, 8),
    material
  );
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  parent.add(mesh);
  return mesh;
}

function addLineSegments(THREE, parent, pairs, color, opacity = 1) {
  if (!pairs.length) return null;
  const vertices = new Float32Array(pairs.flat(2));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  const material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
  const lines = new THREE.LineSegments(geometry, material);
  parent.add(lines);
  return lines;
}

function addInstances(THREE, parent, geometry, material, items) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const transform = new THREE.Object3D();
  const color = new THREE.Color();
  items.forEach((item, index) => {
    transform.position.set(item.x, item.y, item.z);
    transform.rotation.set(item.rotation?.[0] || 0, item.yaw || 0, item.rotation?.[2] || 0);
    transform.scale.set(...(item.scale || [1, 1, 1]));
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
    if (item.color) {
      color.set(item.color);
      mesh.setColorAt(index, color);
    }
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  parent.add(mesh);
  return mesh;
}

function createScreenTexture(THREE, title) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, "#150d2d");
  gradient.addColorStop(0.5, "#4d1747");
  gradient.addColorStop(1, "#07182b");
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (let x = 0; x < canvas.width; x += 16) {
    context.fillStyle = x % 32 ? "rgba(255,255,255,.025)" : "rgba(255,80,170,.11)";
    context.fillRect(x, 0, 5, canvas.height);
  }
  context.textAlign = "center";
  context.fillStyle = "rgba(255,255,255,.94)";
  context.font = "700 50px system-ui, sans-serif";
  context.fillText(title || "LIVE", canvas.width / 2, canvas.height * 0.56);
  context.fillStyle = "rgba(255,190,228,.72)";
  context.font = "22px system-ui, sans-serif";
  context.fillText("LIGHTS  ·  MUSIC  ·  LIVE", canvas.width / 2, canvas.height * 0.76);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function traceRoundRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width * 0.5, height * 0.5);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

function paintFlutedColumn(context, x, top, bottom, width) {
  const cap = width * 0.42;
  context.fillStyle = "#f5f9ff";
  context.fillRect(x - width * 0.78, top, width * 1.56, cap * 0.55);
  context.fillStyle = "#ead7f6";
  context.fillRect(x - width * 0.84, top + cap * 0.55, width * 1.68, cap * 0.22);
  const shaftTop = top + cap;
  const shaftBottom = bottom - width * 0.42;
  const gradient = context.createLinearGradient(x - width * 0.5, 0, x + width * 0.5, 0);
  gradient.addColorStop(0, "#c5d7ea");
  gradient.addColorStop(0.2, "#ffffff");
  gradient.addColorStop(0.5, "#e7f1fb");
  gradient.addColorStop(0.8, "#ffffff");
  gradient.addColorStop(1, "#c5d7ea");
  context.fillStyle = gradient;
  context.fillRect(x - width * 0.5, shaftTop, width, Math.max(1, shaftBottom - shaftTop));
  context.strokeStyle = "rgba(120, 156, 186, .45)";
  context.lineWidth = Math.max(1, width * 0.035);
  for (let groove = 1; groove < 8; groove += 1) {
    const grooveX = x - width * 0.5 + (width * groove) / 8;
    context.beginPath();
    context.moveTo(grooveX, shaftTop);
    context.lineTo(grooveX, shaftBottom);
    context.stroke();
  }
  context.fillStyle = "#f7fbff";
  context.fillRect(x - width * 0.72, shaftBottom, width * 1.44, bottom - shaftBottom);
}

function paintHeartIcon(context, x, y, size, color) {
  context.save();
  context.translate(x, y);
  context.scale(size, size);
  context.beginPath();
  context.moveTo(0, 0.42);
  context.bezierCurveTo(-0.2, 0.25, -0.5, 0.05, -0.5, -0.2);
  context.bezierCurveTo(-0.5, -0.55, -0.05, -0.58, 0, -0.25);
  context.bezierCurveTo(0.05, -0.58, 0.5, -0.55, 0.5, -0.2);
  context.bezierCurveTo(0.5, 0.05, 0.2, 0.25, 0, 0.42);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 0.06;
  context.strokeStyle = "rgba(255,255,255,.9)";
  context.stroke();
  context.restore();
}

function paintIllitWord(context, text, centerX, centerY, size, color) {
  context.save();
  context.fillStyle = color;
  context.font = `700 ${size}px system-ui, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const gap = size * 0.12;
  const widths = [...text].map((glyph) => context.measureText(glyph).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + gap * (text.length - 1);
  let cursor = centerX - total * 0.5;
  text.split("").forEach((glyph, index) => {
    context.fillText(glyph, cursor + widths[index] * 0.5, centerY);
    cursor += widths[index] + gap;
  });
  context.restore();
}

function createLalaBackdropTexture(THREE, sidePanel = false) {
  const canvas = document.createElement("canvas");
  canvas.width = sidePanel ? 640 : 1280;
  canvas.height = sidePanel ? 1024 : 640;
  const context = canvas.getContext("2d");
  const sky = context.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, "#e7f8ff");
  sky.addColorStop(0.42, "#9ad7f6");
  sky.addColorStop(1, "#5eb6e8");
  context.fillStyle = sky;
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (let x = 24; x < canvas.width; x += 86) {
    context.fillStyle = "rgba(255,255,255,.16)";
    context.fillRect(x, 0, 10, canvas.height);
  }
  context.fillStyle = "rgba(255,255,255,.88)";
  context.fillRect(0, 18, canvas.width, sidePanel ? 28 : 22);

  if (sidePanel) {
    paintFlutedColumn(context, canvas.width * 0.5, 70, canvas.height - 70, 168);
    paintHeartIcon(context, 120, 280, 54, "#ff8ec8");
    paintHeartIcon(context, canvas.width - 120, 760, 48, "#8df0ff");
  } else {
    paintFlutedColumn(context, 168, 36, canvas.height - 28, 108);
    paintFlutedColumn(context, canvas.width - 168, 36, canvas.height - 28, 108);
    traceRoundRect(context, 392, 78, 496, 292, 42);
    context.fillStyle = "#f4fbff";
    context.fill();
    traceRoundRect(context, 408, 94, 464, 260, 34);
    context.fillStyle = "#3aa6e4";
    context.fill();
    traceRoundRect(context, 426, 112, 428, 224, 26);
    context.lineWidth = 8;
    context.strokeStyle = "#d8f4ff";
    context.stroke();
    paintIllitWord(context, "ILLIT", 640, 224, 92, "#f3fbff");
    paintHeartIcon(context, 300, 210, 42, "#ff8ec8");
    paintHeartIcon(context, 980, 210, 42, "#8df0ff");
    paintHeartIcon(context, 250, 470, 28, "#b9f6ff");
    paintHeartIcon(context, 1030, 470, 28, "#ff9ad2");
    context.fillStyle = "rgba(255,255,255,.28)";
    context.fillRect(40, canvas.height - 78, canvas.width - 80, 16);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createIllitBadgeTexture(THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.lineCap = "round";
  context.strokeStyle = "#79f0ff";
  context.lineWidth = 16;
  context.beginPath();
  context.moveTo(214, 78);
  context.lineTo(214, 40);
  context.lineTo(426, 40);
  context.lineTo(426, 78);
  context.stroke();
  traceRoundRect(context, 46, 78, 548, 230, 46);
  context.fillStyle = "#1a1448";
  context.fill();
  context.lineWidth = 12;
  context.strokeStyle = "#79f0ff";
  context.stroke();
  traceRoundRect(context, 70, 102, 500, 182, 34);
  context.lineWidth = 6;
  context.strokeStyle = "#ff8ad8";
  context.stroke();
  paintIllitWord(context, "ILLIT", 320, 196, 78, "#f4fbff");
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildLalaStageSet(THREE, scene, model) {
  const main = LALA_ARENA_LAYOUT.stage.main;
  const backZ = main.worldZ - main.worldDepth * 0.5 - 0.3;
  const y0 = model.stageHeight * 0.72 + 0.08;
  const wallH = 8.15;
  const wallTop = y0 + wallH;
  const setZ = backZ + 1.05;
  const bezel = new THREE.MeshStandardMaterial({ color: 0x12182a, roughness: 0.62, metalness: 0.18 });
  const trimMaterial = new THREE.MeshBasicMaterial({ color: 0x8feaff });
  const pinkTrim = new THREE.MeshBasicMaterial({ color: 0xf28de1 });
  const screenMaterial = new THREE.MeshBasicMaterial({
    map: createLalaBackdropTexture(THREE),
    side: THREE.DoubleSide
  });
  const sideScreenMaterial = new THREE.MeshBasicMaterial({
    map: createLalaBackdropTexture(THREE, true),
    side: THREE.DoubleSide
  });
  const columnMaterial = new THREE.MeshStandardMaterial({
    color: 0xf7f9ff,
    roughness: 0.32,
    metalness: 0.06,
    emissive: 0x31465f,
    emissiveIntensity: 0.18
  });
  const stairLight = new THREE.MeshStandardMaterial({ color: 0xe7f6ff, roughness: 0.45, emissive: 0x1c4c6c, emissiveIntensity: 0.18 });
  const stairShade = new THREE.MeshStandardMaterial({ color: 0xb7def3, roughness: 0.5, emissive: 0x1a5878, emissiveIntensity: 0.16 });
  const doorFrame = new THREE.MeshStandardMaterial({ color: 0x8fd4f2, roughness: 0.4, emissive: 0x1d6184, emissiveIntensity: 0.28 });
  const doorPanel = new THREE.MeshStandardMaterial({ color: 0xdff6ff, roughness: 0.55, emissive: 0x24556e, emissiveIntensity: 0.12 });
  const gold = new THREE.MeshBasicMaterial({ color: 0xf2d36b });
  const leaf = new THREE.MeshStandardMaterial({ color: 0x3c9a68, roughness: 0.72 });
  const pot = new THREE.MeshStandardMaterial({ color: 0xd7b48a, roughness: 0.8 });
  const lamp = new THREE.MeshBasicMaterial({ color: 0xd7b6ff });
  const lampHot = new THREE.MeshBasicMaterial({ color: 0xf4e9ff });

  addSolid(THREE, scene, new THREE.BoxGeometry(25.4, wallH + 0.45, 0.55), bezel, [0, y0 + wallH * 0.5, backZ]);
  addSolid(
    THREE,
    scene,
    new THREE.PlaneGeometry(24.2, wallH - 0.35),
    screenMaterial,
    [0, y0 + wallH * 0.5, backZ + 0.34]
  );
  [-1, 1].forEach((side) => {
    const panelX = side * 16.5;
    const sideH = 11.1;
    addSolid(THREE, scene, new THREE.BoxGeometry(6.5, sideH + 0.35, 0.5), bezel, [panelX, y0 + sideH * 0.5, backZ - 0.02]);
    addSolid(
      THREE,
      scene,
      new THREE.PlaneGeometry(5.9, sideH - 0.2),
      sideScreenMaterial,
      [panelX, y0 + sideH * 0.5, backZ + 0.32]
    );
    addSolid(THREE, scene, new THREE.BoxGeometry(6.2, 0.1, 0.08), trimMaterial, [panelX, y0 + sideH + 0.08, backZ + 0.36]);
    addSolid(THREE, scene, new THREE.BoxGeometry(6.2, 0.08, 0.08), pinkTrim, [panelX, y0 + 0.08, backZ + 0.36]);
  });

  const addStairs = (x, z0, steps, width, stepRise, stepDepth) => {
    for (let step = 0; step < steps; step += 1) {
      const height = stepRise * (step + 1);
      addSolid(
        THREE,
        scene,
        new THREE.BoxGeometry(width, height, stepDepth * 0.94),
        step % 2 ? stairLight : stairShade,
        [x, y0 + height * 0.5, z0 + stepDepth * (step + 0.5)]
      );
    }
  };
  addStairs(0, setZ + 0.28, 5, 2.35, 0.16, 0.4);
  [-1, 1].forEach((side) => {
    addStairs(side * 8.25, setZ + 0.18, 4, 1.15, 0.15, 0.36);
    addSolid(
      THREE,
      scene,
      new THREE.BoxGeometry(1.35, 0.62, 0.7),
      stairLight,
      [side * 8.25, y0 + 0.31, setZ + 0.05]
    );
  });

  const doorWidth = 1.2;
  const doorHeight = 2.55;
  const doorRadius = doorWidth * 0.5;
  const doorShape = new THREE.Shape();
  doorShape.moveTo(-doorWidth * 0.5, 0);
  doorShape.lineTo(-doorWidth * 0.5, doorHeight - doorRadius);
  doorShape.absarc(0, doorHeight - doorRadius, doorRadius, Math.PI, 0, true);
  doorShape.lineTo(doorWidth * 0.5, 0);
  doorShape.closePath();
  const doorGeometry = new THREE.ShapeGeometry(doorShape, 18);
  const doorInset = 0.16;
  const panelShape = new THREE.Shape();
  const panelRadius = doorRadius - doorInset;
  panelShape.moveTo(-doorWidth * 0.5 + doorInset, 0);
  panelShape.lineTo(-doorWidth * 0.5 + doorInset, doorHeight - doorRadius);
  panelShape.absarc(0, doorHeight - doorRadius, panelRadius, Math.PI, 0, true);
  panelShape.lineTo(doorWidth * 0.5 - doorInset, 0);
  panelShape.closePath();
  const panelGeometry = new THREE.ShapeGeometry(panelShape, 16);
  const heart = new THREE.Shape();
  heart.moveTo(0, -0.48);
  heart.bezierCurveTo(-0.12, -0.25, -0.5, 0.04, -0.5, 0.27);
  heart.bezierCurveTo(-0.5, 0.62, -0.06, 0.58, 0, 0.27);
  heart.bezierCurveTo(0.06, 0.58, 0.5, 0.62, 0.5, 0.27);
  heart.bezierCurveTo(0.5, 0.04, 0.12, -0.25, 0, -0.48);
  const heartGeometry = new THREE.ShapeGeometry(heart);

  [-1, 1].forEach((side) => {
    const x = side * 5.45;
    const frameMesh = new THREE.Mesh(doorGeometry, doorFrame);
    frameMesh.position.set(x, y0, setZ + 0.12);
    scene.add(frameMesh);
    const panelMesh = new THREE.Mesh(panelGeometry, doorPanel);
    panelMesh.position.set(x, y0 + 0.02, setZ + 0.2);
    scene.add(panelMesh);
    addSolid(
      THREE,
      scene,
      new THREE.BoxGeometry(doorWidth + 0.18, 0.08, 0.08),
      gold,
      [x, y0 + doorHeight - doorRadius, setZ + 0.28]
    );
    const doorHeart = new THREE.Mesh(heartGeometry, pinkTrim);
    doorHeart.position.set(x, y0 + doorHeight + 0.28, setZ + 0.24);
    doorHeart.scale.setScalar(0.48);
    scene.add(doorHeart);

    const columnX = side * 6.9;
    const columnH = 4.35;
    addSolid(THREE, scene, new THREE.CylinderGeometry(0.34, 0.38, columnH, 12), columnMaterial, [columnX, y0 + columnH * 0.5, setZ]);
    addSolid(THREE, scene, new THREE.CylinderGeometry(0.52, 0.52, 0.16, 12), columnMaterial, [columnX, y0 + 0.1, setZ]);
    [gold, trimMaterial, pinkTrim].forEach((material, band) => {
      addSolid(
        THREE,
        scene,
        new THREE.CylinderGeometry(0.46, 0.46, 0.1, 12),
        material,
        [columnX, y0 + columnH - 0.42 + band * 0.13, setZ]
      );
    });
    addSolid(THREE, scene, new THREE.CylinderGeometry(0.5, 0.4, 0.16, 12), columnMaterial, [columnX, y0 + columnH + 0.02, setZ]);
    addSolid(THREE, scene, new THREE.CylinderGeometry(0.16, 0.18, 0.22, 8), pot, [side * 3.55, y0 + 0.12, setZ + 0.85]);
    addSolid(THREE, scene, new THREE.ConeGeometry(0.32, 0.72, 8), leaf, [side * 3.55, y0 + 0.58, setZ + 0.85]);
  });

  const sideOuter = wallTop + 0.72;
  const sideInner = wallTop + 0.08;
  const crownOuter = wallTop + 4.05;
  const crownInner = wallTop + 3.22;
  const archZ = backZ + 0.58;
  const archShape = new THREE.Shape();
  archShape.moveTo(-11.7, sideOuter);
  archShape.quadraticCurveTo(0, 2 * crownOuter - sideOuter, 11.7, sideOuter);
  archShape.lineTo(11.7, sideInner);
  archShape.quadraticCurveTo(0, 2 * crownInner - sideInner, -11.7, sideInner);
  archShape.closePath();
  const arch = new THREE.Mesh(
    new THREE.ShapeGeometry(archShape, 48),
    new THREE.MeshBasicMaterial({ color: 0x17143b, side: THREE.DoubleSide })
  );
  arch.position.z = archZ;
  scene.add(arch);

  const archLine = (y0Point, yControl, y1Point, radius, material) => {
    scene.add(new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-11.7, y0Point, archZ + 0.08),
        new THREE.Vector3(0, yControl, archZ + 0.08),
        new THREE.Vector3(11.7, y1Point, archZ + 0.08)
      ), 56, radius, 8, false),
      material
    ));
  };
  archLine(sideOuter, 2 * crownOuter - sideOuter, sideOuter, 0.09, trimMaterial);
  archLine(sideInner, 2 * crownInner - sideInner, sideInner, 0.065, pinkTrim);

  const heartYs = (t) => {
    const u = 1 - t;
    const fromY = (sideOuter + sideInner) * 0.5;
    const controlY = ((2 * crownOuter - sideOuter) + (2 * crownInner - sideInner)) * 0.5;
    return u * u * fromY + 2 * u * t * controlY + t * t * fromY;
  };
  [0.07, 0.15, 0.23, 0.31, 0.69, 0.77, 0.85, 0.93].forEach((t, index) => {
    const x = (1 - t) * (1 - t) * -11.7 + t * t * 11.7;
    const icon = new THREE.Mesh(
      heartGeometry,
      new THREE.MeshBasicMaterial({ color: index % 2 ? 0x87e9ff : 0xff8ad9, side: THREE.DoubleSide })
    );
    icon.position.set(x, heartYs(t), archZ + 0.16);
    icon.scale.setScalar(0.62);
    scene.add(icon);
  });

  const badge = new THREE.Mesh(
    new THREE.PlaneGeometry(5.15, 2.45),
    new THREE.MeshBasicMaterial({
      map: createIllitBadgeTexture(THREE),
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  badge.position.set(0, crownOuter + 0.15, archZ + 0.28);
  scene.add(badge);

  for (let light = -7; light <= 7; light += 1) {
    const x = light * 1.45;
    addSolid(THREE, scene, new THREE.SphereGeometry(0.13, 10, 8), light % 2 ? lamp : lampHot, [x, wallTop + 5.15, backZ - 0.2]);
    if (light % 2 === 0) {
      addSolid(THREE, scene, new THREE.SphereGeometry(0.07, 8, 6), lampHot, [x * 0.72, wallTop - 0.02, backZ + 0.48]);
    }
  }
  addSolid(THREE, scene, new THREE.BoxGeometry(22.4, 0.08, 0.08), bezel, [0, wallTop + 5.15, backZ - 0.35]);
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function buildPerformer(THREE, scene, model, x, z, scale = 1, costume = "default", facing = 0) {
  const performer = new THREE.Group();
  const whiteCostume = costume === "white";
  const skin = new THREE.MeshStandardMaterial({ color: 0xc98e72, roughness: 0.78 });
  const skinLight = new THREE.MeshStandardMaterial({ color: 0xe0aa8c, roughness: 0.7 });
  const jacket = new THREE.MeshStandardMaterial({ color: whiteCostume ? 0xf7f7fb : 0xeee9e1, roughness: 0.62 });
  const jacketShadow = new THREE.MeshStandardMaterial({ color: whiteCostume ? 0xd9dde8 : 0x9ca5b4, roughness: 0.72 });
  const pants = new THREE.MeshStandardMaterial({ color: whiteCostume ? 0xf3f5fa : 0x171a25, roughness: 0.8 });
  const shoes = new THREE.MeshStandardMaterial({ color: whiteCostume ? 0xfbfbfe : 0x111217, roughness: 0.52, metalness: whiteCostume ? 0.04 : 0.12 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x17131a, roughness: 0.9 });
  const accent = new THREE.MeshStandardMaterial({ color: whiteCostume ? 0xf4b7d8 : 0x8e174f, roughness: 0.5, metalness: 0.18 });
  const microphone = new THREE.MeshStandardMaterial({ color: 0x252832, roughness: 0.34, metalness: 0.75 });
  const eye = new THREE.MeshStandardMaterial({ color: 0x211a1a, roughness: 0.48 });
  const lip = new THREE.MeshStandardMaterial({ color: 0x8e514d, roughness: 0.72 });

  addLimb(THREE, performer, [-0.15, 0.86, 0], [-0.21, 0.4, -0.02], 0.105, pants);
  addLimb(THREE, performer, [0.15, 0.86, 0], [0.25, 0.43, 0.04], 0.105, pants);
  addLimb(THREE, performer, [-0.21, 0.4, -0.02], [-0.31, 0.12, 0.12], 0.085, pants);
  addLimb(THREE, performer, [0.25, 0.43, 0.04], [0.36, 0.13, 0.13], 0.085, pants);
  addSolid(THREE, performer, new THREE.BoxGeometry(0.25, 0.11, 0.38), shoes, [-0.31, 0.08, 0.23]);
  addSolid(THREE, performer, new THREE.BoxGeometry(0.25, 0.11, 0.38), shoes, [0.36, 0.08, 0.23]);

  addSolid(THREE, performer, new THREE.CapsuleGeometry(0.27, 0.37, 6, 12), jacket, [0, 1.22, 0]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.25, 12, 10), jacket, [0, 1.49, 0]);
  addSolid(THREE, performer, new THREE.BoxGeometry(0.085, 0.48, 0.055), jacketShadow, [0, 1.26, 0.225]);
  addSolid(THREE, performer, new THREE.BoxGeometry(0.07, 0.22, 0.075), accent, [0, 1.43, 0.255], [0.18, 0, 0]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.1, 10, 8), skin, [0, 1.67, 0]);
  addSolid(THREE, performer, new THREE.CapsuleGeometry(0.065, 0.12, 4, 8), skin, [0, 1.77, 0]);

  addLimb(THREE, performer, [-0.22, 1.42, 0], [-0.42, 1.18, 0.07], 0.095, jacket);
  addLimb(THREE, performer, [-0.42, 1.18, 0.07], [-0.57, 1.35, 0.1], 0.075, jacket);
  addLimb(THREE, performer, [-0.57, 1.35, 0.1], [-0.55, 1.48, 0.15], 0.055, skinLight);

  addLimb(THREE, performer, [0.22, 1.42, 0], [0.39, 1.62, 0.02], 0.095, jacket);
  addLimb(THREE, performer, [0.39, 1.62, 0.02], [0.53, 1.89, 0.06], 0.075, jacket);
  addLimb(THREE, performer, [0.53, 1.89, 0.06], [0.58, 2.03, 0.12], 0.055, skinLight);
  addLimb(THREE, performer, [0.58, 2.02, 0.12], [0.57, 2.22, 0.18], 0.024, microphone);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.038, 8, 6), microphone, [0.57, 2.23, 0.18]);

  addSolid(THREE, performer, new THREE.SphereGeometry(0.145, 16, 12), skinLight, [0, 1.94, 0.015]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.15, 16, 10), hair, [0, 2.015, -0.015]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.095, 12, 8), hair, [0.06, 1.99, 0.095], [0.15, 0, -0.2]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.027, 8, 6), skin, [-0.145, 1.91, 0.02]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.027, 8, 6), skin, [0.145, 1.91, 0.02]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.018, 10, 8), eye, [-0.052, 1.96, 0.145]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.018, 10, 8), eye, [0.052, 1.96, 0.145]);
  addSolid(THREE, performer, new THREE.BoxGeometry(0.047, 0.009, 0.012), hair, [-0.052, 1.99, 0.145], [0, 0, 0.08]);
  addSolid(THREE, performer, new THREE.BoxGeometry(0.047, 0.009, 0.012), hair, [0.052, 1.99, 0.145], [0, 0, -0.08]);
  addSolid(THREE, performer, new THREE.SphereGeometry(0.018, 8, 6), skin, [0, 1.918, 0.158]);
  addSolid(THREE, performer, new THREE.ConeGeometry(0.034, 0.08, 8), skinLight, [0, 1.92, 0.17], [Math.PI / 2, 0, 0]);
  addSolid(THREE, performer, new THREE.BoxGeometry(0.045, 0.009, 0.012), lip, [0, 1.875, 0.15]);

  const stagePosition = model.stageHeight * 0.72 + 0.09;
  performer.position.set(x, stagePosition, z);
  performer.rotation.y = facing;
  performer.scale.setScalar(scale);
  scene.add(performer);
  return performer;
}

function buildFrontRow(THREE, scene) {
  const row = new THREE.Group();
  const bodyGeometry = new THREE.CapsuleGeometry(0.2, 0.35, 6, 12);
  const shoulderGeometry = new THREE.SphereGeometry(0.22, 12, 10);
  const neckGeometry = new THREE.CapsuleGeometry(0.055, 0.1, 4, 8);
  const headGeometry = new THREE.SphereGeometry(0.13, 16, 12);
  const hairCapGeometry = new THREE.SphereGeometry(0.139, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  const hairBackGeometry = new THREE.SphereGeometry(0.128, 12, 10);
  const hairTailGeometry = new THREE.CapsuleGeometry(0.065, 0.16, 4, 8);
  const armGeometry = new THREE.CapsuleGeometry(0.047, 0.19, 4, 8);
  const handGeometry = new THREE.SphereGeometry(0.045, 10, 8);
  const pantsGeometry = new THREE.CapsuleGeometry(0.09, 0.25, 4, 8);
  const eyeGeometry = new THREE.SphereGeometry(0.012, 8, 6);
  const browGeometry = new THREE.BoxGeometry(0.035, 0.007, 0.009);
  const mouthGeometry = new THREE.BoxGeometry(0.032, 0.008, 0.008);
  const lightHandleGeometry = new THREE.CylinderGeometry(0.018, 0.024, 0.16, 8);
  const lightBulbGeometry = new THREE.SphereGeometry(0.065, 12, 10);
  const clothingColors = [0x30313b, 0x4b3540, 0x39464d, 0x6a5548, 0x4b4c56, 0x675c6b, 0x343d52];
  const skinColors = [0xb78268, 0xd09a7d, 0x91694f, 0xe0b092];
  const hairColors = [0x18151a, 0x30251f, 0x514238, 0x25212b];
  const pantsMaterial = new THREE.MeshStandardMaterial({ color: 0x242630, roughness: 0.9 });
  const eyeMaterial = new THREE.MeshStandardMaterial({ color: 0x211a1a, roughness: 0.48 });
  const lipMaterial = new THREE.MeshStandardMaterial({ color: 0x8e514d, roughness: 0.72 });
  const lightHandleMaterial = new THREE.MeshStandardMaterial({ color: 0x171820, metalness: 0.36, roughness: 0.38 });
  const lightMaterials = CROWD_LIGHT_COLORS.map((color) => new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 2.8,
    roughness: 0.24
  }));
  const lightRingGeometry = new THREE.TorusGeometry(0.05, 0.008, 6, 12);
  const people = [];

  for (let index = 0; index < 7; index += 1) {
    const person = new THREE.Group();
    const bodyMaterial = new THREE.MeshStandardMaterial({ color: clothingColors[index], roughness: 0.82 });
    const skinMaterial = new THREE.MeshStandardMaterial({ color: skinColors[index % skinColors.length], roughness: 0.8 });
    const hairMaterial = new THREE.MeshStandardMaterial({ color: hairColors[index % hairColors.length], roughness: 0.9 });
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
    const shoulders = new THREE.Mesh(shoulderGeometry, bodyMaterial);
    const neck = new THREE.Mesh(neckGeometry, skinMaterial);
    const head = new THREE.Group();
    const face = new THREE.Mesh(headGeometry, skinMaterial);
    const hairCap = new THREE.Mesh(hairCapGeometry, hairMaterial);
    const hairBack = new THREE.Mesh(hairBackGeometry, hairMaterial);
    const hairTail = new THREE.Mesh(hairTailGeometry, hairMaterial);
    hairCap.position.set(0, 0.045, -0.008);
    hairBack.position.set(0, -0.025, -0.04);
    hairBack.scale.set(0.94, 1.06, 0.74);
    hairTail.position.set(0, -0.15, -0.085);
    hairTail.visible = index % 3 === 1;
    head.add(face, hairCap, hairBack, hairTail);
    const leftEye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    const rightEye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    leftEye.position.set(-0.044, 0.012, 0.119);
    rightEye.position.set(0.044, 0.012, 0.119);
    const leftBrow = new THREE.Mesh(browGeometry, hairMaterial);
    const rightBrow = new THREE.Mesh(browGeometry, hairMaterial);
    leftBrow.position.set(-0.044, 0.035, 0.12);
    rightBrow.position.set(0.044, 0.035, 0.12);
    const mouth = new THREE.Mesh(mouthGeometry, lipMaterial);
    mouth.position.set(0, -0.045, 0.124);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), skinMaterial);
    nose.position.set(0, -0.012, 0.13);
    const leftEar = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), skinMaterial);
    const rightEar = new THREE.Mesh(leftEar.geometry, skinMaterial);
    leftEar.position.set(-0.124, -0.005, 0);
    rightEar.position.set(0.124, -0.005, 0);
    head.add(leftEye, rightEye, leftBrow, rightBrow, mouth, nose, leftEar, rightEar);
    const leftUpperArm = new THREE.Mesh(armGeometry, bodyMaterial);
    const leftForearm = new THREE.Mesh(armGeometry, bodyMaterial);
    const rightUpperArm = new THREE.Mesh(armGeometry, bodyMaterial);
    const rightForearm = new THREE.Mesh(armGeometry, bodyMaterial);
    const leftHand = new THREE.Mesh(handGeometry, skinMaterial);
    const rightHand = new THREE.Mesh(handGeometry, skinMaterial);
    const leftLeg = new THREE.Mesh(pantsGeometry, pantsMaterial);
    const rightLeg = new THREE.Mesh(pantsGeometry, pantsMaterial);
    const holdingLight = index === 0 || index % 2 === 1;
    const lightStick = new THREE.Group();
    const bulbMaterial = lightMaterials[index % lightMaterials.length];
    const lightHandle = new THREE.Mesh(lightHandleGeometry, lightHandleMaterial);
    const lightBulb = new THREE.Mesh(lightBulbGeometry, bulbMaterial);
    const lightRing = new THREE.Mesh(lightRingGeometry, bulbMaterial);
    lightHandle.position.y = -0.01;
    lightBulb.position.y = 0.12;
    lightRing.position.y = 0.065;
    lightRing.rotation.x = Math.PI / 2;
    lightStick.add(lightHandle, lightBulb, lightRing);
    lightStick.visible = holdingLight;
    person.add(
      body, shoulders, neck, head,
      leftUpperArm, leftForearm, rightUpperArm, rightForearm, leftHand, rightHand,
      leftLeg, rightLeg, lightStick
    );
    person.position.set((index - 3) * 0.78, 0, 1.25);
    person.scale.x = 0.92 + (index % 3) * 0.07;
    row.add(person);
    people.push({
      person, body, shoulders, neck, head, hairCap, hairBack,
      leftUpperArm, leftForearm, rightUpperArm, rightForearm, leftHand, rightHand,
      leftLeg, rightLeg, lightStick, holdingLight
    });
  }

  scene.add(row);
  return { group: row, people };
}

function updateFrontRow(frontRow, settings) {
  const standing = settings.frontRowStanding;
  const height = settings.frontRowHeightCm / 100;
  frontRow.people.forEach((person, index) => {
    const personHeight = height * (0.96 + (index % 4) * 0.025);
    person.body.position.set(0, personHeight * (standing ? 0.52 : 0.4), 0);
    person.body.scale.set(1, standing ? 1.14 : 0.82, 0.82);
    const headY = personHeight * (standing ? 0.9 : 0.62);
    const shoulderY = personHeight * (standing ? 0.68 : 0.52);
    person.shoulders.position.set(0, shoulderY, 0);
    person.shoulders.scale.set(1, standing ? 0.82 : 0.7, 0.8);
    person.neck.position.set(0, headY - 0.08, 0.015);
    person.head.position.set(0, headY, 0.015);
    person.hairCap.scale.set(1, standing ? 1 : 0.94, 1);
    person.hairBack.scale.z = 0.74;

    person.leftUpperArm.position.set(-0.22, shoulderY - 0.09, 0);
    person.leftUpperArm.rotation.z = 0.24;
    person.leftForearm.position.set(-0.25, shoulderY - 0.29, 0.02);
    person.leftForearm.rotation.z = -0.1;
    person.leftHand.position.set(-0.26, shoulderY - 0.4, 0.035);
    if (person.holdingLight) {
      person.rightUpperArm.position.set(0.22, shoulderY + 0.12, 0.01);
      person.rightUpperArm.rotation.z = -0.42;
      person.rightForearm.position.set(0.34, shoulderY + 0.34, 0.035);
      person.rightForearm.rotation.z = -0.12;
      person.rightHand.position.set(0.37, shoulderY + 0.48, 0.055);
      person.lightStick.position.set(0.38, shoulderY + 0.61, 0.055);
      person.lightStick.rotation.z = standing ? 0.04 : -0.04;
    } else {
      person.rightUpperArm.position.set(0.22, shoulderY - 0.09, 0);
      person.rightUpperArm.rotation.z = -0.24;
      person.rightForearm.position.set(0.25, shoulderY - 0.29, 0.02);
      person.rightForearm.rotation.z = 0.1;
      person.rightHand.position.set(0.26, shoulderY - 0.4, 0.035);
    }
    person.leftLeg.visible = standing;
    person.rightLeg.visible = standing;
    if (standing) {
      person.leftLeg.position.set(-0.11, personHeight * 0.19, 0);
      person.rightLeg.position.set(0.11, personHeight * 0.19, 0);
    }
  });
}

function buildArenaScene(THREE, scene, venue, event) {
  const light = lightSeatScene();
  const id = venue?.id === "lala_arena_tokyobay" ? "lala-arena-tokyo-bay" : venue?.id;
  const model = VIEW_GEOMETRY[id] || VIEW_GEOMETRY["lala-arena-tokyo-bay"];
  const isLala = id === "lala-arena-tokyo-bay";
  const floorBounds = isLala ? lalaFloorBounds() : null;
  const centerZ = floorBounds ? floorBounds.centerZ : model.arenaFront + model.arenaDepth * 0.5;
  const centerStage = stagePatternFor(venue, event) === "center_stage_hanamichi";
  const stageZ = isLala
    ? centerStage ? LALA_ARENA_LAYOUT.stage.center.worldZ : LALA_ARENA_LAYOUT.stage.main.worldZ
    : centerStage ? centerZ : -model.stageDepth * 0.2;
  const stageWidth = isLala
    ? centerStage ? LALA_ARENA_LAYOUT.stage.center.worldWidth : LALA_ARENA_LAYOUT.stage.main.worldWidth
    : model.stageWidth;
  const stageDepth = isLala
    ? centerStage ? LALA_ARENA_LAYOUT.stage.center.worldDepth : LALA_ARENA_LAYOUT.stage.main.worldDepth
    : centerStage ? model.stageDepth * 0.78 : model.stageDepth;
  const seatBases = [];
  const seatBacks = [];
  const audienceBodies = [];
  const audienceHeads = [];
  const audienceNecks = [];
  const audienceHair = [];
  const audienceArms = [];
  const audienceHands = [];
  const audienceLightSticks = new Map(CROWD_LIGHT_COLORS.map((color) => [color, []]));
  const audienceHairColors = [0x17151a, 0x29221e, 0x45372f, 0x302a35];
  const audienceSkinColors = [0x99715d, 0xb18770, 0xc49a80, 0x80604f];
  const random = seededRandom(20261214);
  const outfitColors = [0x171820, 0x272832, 0x41404a, 0xaaa7a2, 0xd4d0c8, 0x343b4a, 0x786f68];
  const chairColors = [0x11131b, 0x191b25, 0x231823, 0x292a30];

  const addSeat = (x, surfaceY, z, yaw, chairWidthScale = 1) => {
    const forwardX = Math.sin(yaw);
    const forwardZ = Math.cos(yaw);
    const outfit = outfitColors[Math.floor(random() * outfitColors.length)];
    const skin = audienceSkinColors[Math.floor(random() * audienceSkinColors.length)];
    const hair = audienceHairColors[Math.floor(random() * audienceHairColors.length)];
    const scale = 0.82 + random() * 0.34;
    const holdingLight = random() > 0.86;
    seatBases.push({
      x,
      y: surfaceY + 0.15,
      z,
      yaw,
      scale: [chairWidthScale, 1, 1],
      color: chairColors[Math.floor(random() * chairColors.length)]
    });
    seatBacks.push({
      x: x - forwardX * 0.25,
      y: surfaceY + 0.43,
      z: z - forwardZ * 0.25,
      yaw,
      scale: [chairWidthScale, 1, 1],
      color: chairColors[Math.floor(random() * chairColors.length)]
    });
    audienceBodies.push({
      x,
      y: surfaceY + 0.54 * scale,
      z,
      yaw,
      scale: [scale, scale, scale],
      color: outfit
    });
    audienceHeads.push({
      x,
      y: surfaceY + 0.99 * scale,
      z,
      yaw,
      scale: [scale, scale, scale],
      color: skin
    });
    if (!light) {
      audienceNecks.push({
        x,
        y: surfaceY + 0.84 * scale,
        z,
        yaw,
        scale: [scale, scale, scale],
        color: skin
      });
    }
    audienceHair.push({
      x: x - forwardX * 0.025,
      y: surfaceY + 1.035 * scale,
      z: z - forwardZ * 0.025,
      yaw,
      scale: [scale, scale, scale],
      color: hair
    });

    const sideX = Math.cos(yaw) * 0.18 * scale;
    const sideZ = -Math.sin(yaw) * 0.18 * scale;
    if (!light) {
      audienceArms.push({
        x: x - sideX,
        y: surfaceY + 0.52 * scale,
        z: z - forwardZ * 0.015,
        yaw,
        rotation: [0, 0, 0.18],
        scale: [scale, scale, scale],
        color: outfit
      });
    }
    if (holdingLight) {
      audienceArms.push({
        x: x + sideX * 1.1,
        y: surfaceY + 0.78 * scale,
        z: z + forwardZ * 0.02,
        yaw,
        rotation: [0, 0, -0.4],
        scale: [scale, scale, scale],
        color: outfit
      });
      audienceArms.push({
        x: x + sideX * 1.75,
        y: surfaceY + 1.02 * scale,
        z: z + forwardZ * 0.045,
        yaw,
        rotation: [0, 0, -0.1],
        scale: [scale, scale, scale],
        color: outfit
      });
      audienceHands.push({
        x: x + sideX * 1.9,
        y: surfaceY + 1.18 * scale,
        z: z + forwardZ * 0.06,
        yaw,
        scale: [scale, scale, scale],
        color: skin
      });
      const lightColor = CROWD_LIGHT_COLORS[Math.floor(random() * CROWD_LIGHT_COLORS.length)];
      audienceLightSticks.get(lightColor).push({
        x: x + sideX * 2,
        y: surfaceY + 1.34 * scale,
        z: z + forwardZ * 0.075,
        yaw,
        scale: [scale, scale, scale]
      });
    } else if (!light) {
      audienceArms.push({
        x: x + sideX,
        y: surfaceY + 0.52 * scale,
        z: z - forwardZ * 0.015,
        yaw,
        rotation: [0, 0, -0.18],
        scale: [scale, scale, scale],
        color: outfit
      });
    }
  };

  const addSegment = (length, spacing, place) => {
    const count = Math.max(1, Math.floor(length / spacing));
    for (let index = 0; index < count; index += 1) {
      const ratio = (index + 0.5) / count;
      place(ratio, index);
    }
  };

  if (isLala) {
    if (!light) {
      for (const rowLayout of LALA_ARENA_LAYOUT.rows) {
        for (const col of rowLayout.activeCols) {
          const section = getLalaArenaSection(rowLayout.row, col);
          if (!section) continue;
          const chairWidthScale = Math.min(1, section.worldWidth / section.seatsPerRow / 0.62);
          for (let row = 0; row < section.rowCount; row += 1) {
            const rowProgress = (row + 0.5) / section.rowCount;
            const z = section.worldZStart + rowProgress * (section.worldZEnd - section.worldZStart);
            for (let seat = 0; seat < section.seatsPerRow; seat += 1) {
              const seatProgress = (seat + 0.5) / section.seatsPerRow;
              const x = section.worldX - section.worldWidth * 0.5 + seatProgress * section.worldWidth;
              if (lalaSeatBlocked(x, z, centerStage)) continue;
              addSeat(x, 0.35, z, lalaMainStageYaw(x, z), chairWidthScale);
            }
          }
        }
      }
      const stageFrontZ = LALA_ARENA_LAYOUT.stage.main.worldZ + LALA_ARENA_LAYOUT.stage.main.worldDepth * 0.5;
      forEachLalaStandSeat(centerStage, (seat) => {
        if (!centerStage && seat.z < stageFrontZ + 2 && Math.abs(seat.x) < 16 && seat.y < 10) return;
        addSeat(seat.x, seat.y, seat.z, seat.yaw);
      });
    }
  } else if (!light) {
    const endZ = -model.stageDepth * 0.2;
    const floorRows = 32;
    const floorColumns = Math.floor(model.arenaWidth / 0.74);
    for (let row = 0; row < floorRows; row += 1) {
      const z = model.arenaFront + 3.2 + row * ((model.arenaDepth - 6) / Math.max(1, floorRows - 1));
      for (let column = 0; column < floorColumns; column += 1) {
        const x = (column - (floorColumns - 1) / 2) * 0.74;
        if (light && (row + column) % 2 === 1) continue;
        if (z < model.arenaFront + 1.5) continue;
        if (centerStage && Math.abs(x) < 3.2 && z > centerZ - 8 && z < centerZ + 3) continue;
        addSeat(x, 0.35, z, Math.atan2(-x, endZ - z));
      }
    }
  }

  const tiers = [
    { rows: 15, y0: 4.5, rise: 4.5 },
    { rows: 9, y0: 12, rise: 2 },
    { rows: 9, y0: 15.2, rise: 2.4 },
    { rows: 15, y0: 19.5, rise: 3.5 }
  ];
  if (!light && !isLala) {
    tiers.forEach((tier, tierIndex) => {
      for (let row = 0; row < tier.rows; row += 1) {
        if (light && (tierIndex > 0 || row % 2 === 1)) continue;
        const progress = row / Math.max(1, tier.rows - 1);
        const surfaceY = tier.y0 + tier.rise * progress;
        const rowSpread = 0.6 + tierIndex * 1.25 + row * 0.52;
        const halfWidth = model.arenaWidth * 0.5 + 3 + rowSpread;
        const halfDepth = model.arenaDepth * 0.5 + 4 + rowSpread;
        const corner = 5.2;
        const spacing = light ? 1.55 : 0.82;
        const endZ = -model.stageDepth * 0.2;
        const face = (x, z) => Math.atan2(-x, endZ - z);
        addSegment(halfWidth * 2 - corner * 2, spacing, (ratio) => {
          const x = -halfWidth + corner + ratio * (halfWidth * 2 - corner * 2);
          const farZ = centerZ + halfDepth;
          if (farZ > model.arenaFront + 2) addSeat(x, surfaceY, farZ, face(x, farZ));
        });
        addSegment(halfDepth * 2 - corner * 2, spacing, (ratio) => {
          const z = centerZ - halfDepth + corner + ratio * (halfDepth * 2 - corner * 2);
          if (z < model.arenaFront + 2) return;
          addSeat(halfWidth, surfaceY, z, face(halfWidth, z));
          addSeat(-halfWidth, surfaceY, z, face(-halfWidth, z));
        });
      }
    });
  }

  const ambient = new THREE.HemisphereLight(0xd5d8ea, 0x2a2832, 0.95);
  scene.add(ambient);
  const fill = new THREE.DirectionalLight(0xe7ebf8, 0.85);
  fill.position.set(-18, 34, 22);
  scene.add(fill);
  const stageGlow = new THREE.PointLight(isLala ? 0xc084fc : 0xff4f9a, isLala ? 80 : 70, 80, 1.6);
  stageGlow.position.set(0, 8, stageZ + 4);
  scene.add(stageGlow);

  const darkConcrete = new THREE.MeshStandardMaterial({ color: 0x252731, roughness: 0.94 });
  const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x292a31, roughness: 0.88 });
  if (isLala) {
    const shell = lalaStandShell();
    addSolid(
      THREE,
      scene,
      new THREE.PlaneGeometry(shell.maxX - shell.minX + 8, shell.maxZ - shell.minZ + 16),
      floorMaterial,
      [0, 0.02, (shell.minZ + shell.maxZ) / 2],
      [-Math.PI / 2, 0, 0]
    );
    const wallHeight = 27;
    const wallY = wallHeight / 2;
    const sideDepth = shell.maxZ - shell.minZ + 6;
    addSolid(THREE, scene, new THREE.BoxGeometry(1.8, wallHeight, sideDepth), darkConcrete, [shell.minX, wallY, (shell.minZ + shell.maxZ) / 2]);
    addSolid(THREE, scene, new THREE.BoxGeometry(1.8, wallHeight, sideDepth), darkConcrete, [shell.maxX, wallY, (shell.minZ + shell.maxZ) / 2]);
    addSolid(THREE, scene, new THREE.BoxGeometry(shell.maxX - shell.minX, wallHeight, 1.8), darkConcrete, [0, wallY, shell.maxZ]);
  } else {
    addSolid(
      THREE,
      scene,
      new THREE.PlaneGeometry(model.arenaWidth + 6, model.arenaDepth + 8),
      floorMaterial,
      [0, 0.04, centerZ],
      [-Math.PI / 2, 0, 0]
    );
    addSolid(
      THREE,
      scene,
      new THREE.BoxGeometry(model.arenaWidth * 0.72, 0.42, model.arenaDepth * 0.78),
      new THREE.MeshStandardMaterial({ color: 0x33343a, roughness: 0.9 }),
      [0, 0.22, centerZ]
    );
    tiers.forEach((tier, index) => {
      const offset = index * 1.25;
      const halfWidth = model.arenaWidth * 0.5 + 6 + offset;
      const halfDepth = model.arenaDepth * 0.5 + 7 + offset;
      const y = tier.y0 + tier.rise + 2.1;
      addSolid(THREE, scene, new THREE.BoxGeometry(2.4, 4.4, halfDepth * 2), darkConcrete, [-halfWidth, y, centerZ]);
      addSolid(THREE, scene, new THREE.BoxGeometry(2.4, 4.4, halfDepth * 2), darkConcrete, [halfWidth, y, centerZ]);
      addSolid(THREE, scene, new THREE.BoxGeometry(halfWidth * 2, 4.4, 2.4), darkConcrete, [0, y, centerZ - halfDepth]);
      addSolid(THREE, scene, new THREE.BoxGeometry(halfWidth * 2, 4.4, 2.4), darkConcrete, [0, y, centerZ + halfDepth]);
    });
  }

  const seatMaterial = light
    ? new THREE.MeshLambertMaterial({ color: 0xffffff })
    : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.66, metalness: 0.04 });
  addInstances(THREE, scene, new THREE.BoxGeometry(0.62, 0.16, 0.58), seatMaterial, seatBases);
  addInstances(THREE, scene, new THREE.BoxGeometry(0.62, 0.48, 0.14), seatMaterial, seatBacks);
  const clothingMaterial = light
    ? new THREE.MeshLambertMaterial({ color: 0xffffff })
    : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
  addInstances(THREE, scene, new THREE.CapsuleGeometry(0.16, 0.35, 3, 6), clothingMaterial, audienceBodies);
  addInstances(THREE, scene, new THREE.SphereGeometry(0.14, light ? 8 : 10, light ? 6 : 8), clothingMaterial, audienceHeads);
  addInstances(THREE, scene, new THREE.CapsuleGeometry(0.055, 0.1, 3, 6), clothingMaterial, audienceNecks);
  addInstances(
    THREE,
    scene,
    new THREE.SphereGeometry(0.143, light ? 8 : 10, light ? 6 : 8, 0, Math.PI * 2, 0, Math.PI / 2),
    light
      ? new THREE.MeshLambertMaterial({ color: 0xffffff })
      : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
    audienceHair
  );
  addInstances(
    THREE,
    scene,
    new THREE.CapsuleGeometry(0.04, 0.19, 3, 6),
    light
      ? new THREE.MeshLambertMaterial({ color: 0xffffff })
      : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
    audienceArms
  );
  addInstances(
    THREE,
    scene,
    new THREE.SphereGeometry(0.043, 8, 6),
    light
      ? new THREE.MeshLambertMaterial({ color: 0xffffff })
      : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }),
    audienceHands
  );
  const glowGeometry = new THREE.CapsuleGeometry(0.025, 0.23, 4, 8);
  CROWD_LIGHT_COLORS.forEach((color) => {
    const lightItems = audienceLightSticks.get(color);
    addInstances(
      THREE,
      scene,
      glowGeometry,
      light
        ? new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 1.2 })
        : new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 2.8,
          roughness: 0.25
        }),
      lightItems
    );
  });

  const railPairs = [];
  if (isLala) {
    const shell = lalaStandShell();
    [5.6, 12.2, 16.8, 22.4].forEach((y) => {
      const lipX = floorBounds.maxX + 0.4;
      const lipZ = floorBounds.maxZ + 0.6;
      const railHeight = y + 0.85;
      const segments = [
        [[-lipX, railHeight, lipZ], [lipX, railHeight, lipZ]],
        [[lipX, railHeight, floorBounds.minZ + 2], [lipX, railHeight, lipZ]],
        [[-lipX, railHeight, floorBounds.minZ + 2], [-lipX, railHeight, lipZ]]
      ];
      segments.forEach(([a, b]) => {
        railPairs.push(a, b);
        for (let step = 1; step < 12; step += 1) {
          const ratio = step / 12;
          const x = a[0] + (b[0] - a[0]) * ratio;
          const z = a[2] + (b[2] - a[2]) * ratio;
          railPairs.push([x, y, z], [x, railHeight, z]);
        }
      });
    });
  } else {
    const railY = tiers.map((tier) => tier.y0 + tier.rise + 1.05);
    railY.forEach((y, index) => {
      const halfWidth = model.arenaWidth * 0.5 + 3 + index * 1.25 + tiers[index].rows * 0.52;
      const halfDepth = model.arenaDepth * 0.5 + 4 + index * 1.25 + tiers[index].rows * 0.52;
      const railHeight = y + 0.45;
      const segments = [
        [[-halfWidth, railHeight, centerZ + halfDepth], [halfWidth, railHeight, centerZ + halfDepth]],
        [[-halfWidth, railHeight, centerZ - halfDepth], [halfWidth, railHeight, centerZ - halfDepth]],
        [[halfWidth, railHeight, centerZ - halfDepth], [halfWidth, railHeight, centerZ + halfDepth]],
        [[-halfWidth, railHeight, centerZ - halfDepth], [-halfWidth, railHeight, centerZ + halfDepth]]
      ];
      segments.forEach(([a, b]) => {
        railPairs.push(a, b);
        for (let step = 1; step < 16; step += 1) {
          const ratio = step / 16;
          const x = a[0] + (b[0] - a[0]) * ratio;
          const z = a[2] + (b[2] - a[2]) * ratio;
          railPairs.push([x, y, z], [x, railHeight, z]);
        }
      });
    });
  }
  addLineSegments(THREE, scene, railPairs, 0x9b9ba3, 0.58);

  const stageDeck = new THREE.MeshStandardMaterial({ color: 0x090a0d, roughness: 0.74, metalness: 0.12 });
  const stageTop = new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.52, metalness: 0.18 });
  const addDeck = (width, depth, z, deckHeight = 0.78) => {
    addSolid(THREE, scene, new THREE.BoxGeometry(width + 0.3, deckHeight, depth), stageDeck, [0, model.stageHeight * 0.28, z]);
    addSolid(THREE, scene, new THREE.BoxGeometry(width, 0.14, depth), stageTop, [0, model.stageHeight * 0.72, z]);
  };
  if (isLala) {
    const main = LALA_ARENA_LAYOUT.stage.main;
    const center = LALA_ARENA_LAYOUT.stage.center;
    addDeck(main.worldWidth, main.worldDepth, main.worldZ);
    const placeArtist = (x, z, scale) => buildPerformer(THREE, scene, model, x, z, scale, "white", 0);
    const mainFront = main.worldZ + main.worldDepth / 2 - 1.6;
    if (centerStage) {
      const runwayStart = main.worldZ + main.worldDepth / 2;
      const runwayEnd = center.worldZ - center.worldDepth / 2;
      const runwayDepth = Math.max(0.4, runwayEnd - runwayStart);
      addDeck(LALA_ARENA_LAYOUT.stage.runway.worldWidth, runwayDepth, (runwayStart + runwayEnd) / 2, 0.5);
      addDeck(center.worldWidth, center.worldDepth, center.worldZ, 0.7);
      [-4.2, 4.2].forEach((x) => placeArtist(x, mainFront, 0.82));
      [0.35, 0.7].forEach((t) => placeArtist(0, runwayStart + 0.8 + (runwayDepth - 1.6) * t, 0.78));
      [-1.8, 0, 1.8].forEach((x) => placeArtist(x, center.worldZ - 0.4, 0.84));
    } else {
      [-6.4, -3.2, 0, 3.2, 6.4].forEach((x) => placeArtist(x, mainFront, 0.9));
    }
    buildLalaStageSet(THREE, scene, model);
    const wedge = new THREE.MeshStandardMaterial({ color: 0x11151e, roughness: 0.44 });
    const wedgeZ = centerStage ? center.worldZ + center.worldDepth * 0.36 : mainFront + 1.1;
    const wedgeSpan = centerStage ? 2.4 : 6.4;
    for (let monitor = 0; monitor < (centerStage ? 3 : 7); monitor += 1) {
      const spread = centerStage ? monitor - 1 : (monitor / 6) * 2 - 1;
      addSolid(
        THREE,
        scene,
        new THREE.BoxGeometry(0.72, 0.3, 0.42),
        wedge,
        [spread * wedgeSpan, model.stageHeight + 0.32, wedgeZ],
        [-0.18, 0, 0]
      );
    }
  } else {
    addDeck(stageWidth, stageDepth, stageZ);
    for (let monitor = -3; monitor <= 3; monitor += 1) {
      addSolid(
        THREE,
        scene,
        new THREE.BoxGeometry(1.05, 0.48, 0.62),
        new THREE.MeshStandardMaterial({ color: 0x07080b, roughness: 0.45 }),
        [monitor * 2.5, model.stageHeight + 0.42, stageZ + stageDepth * 0.38],
        [-0.12, 0, 0]
      );
    }
    buildPerformer(THREE, scene, model, -1.3, stageZ + stageDepth * 0.12, 1, "default", 0);

    const screenTexture = createScreenTexture(THREE, "LIVE");
    const screenMaterial = new THREE.MeshStandardMaterial({
      map: screenTexture,
      emissive: 0x4d1740,
      emissiveMap: screenTexture,
      emissiveIntensity: 0.55,
      roughness: 0.42,
      side: THREE.DoubleSide
    });
    const screenWidth = stageWidth * 1.42;
    const screenHeight = model.screenH;
    const screenZ = centerStage
      ? stageZ - stageDepth * 0.5 - 1.6
      : stageZ - stageDepth * 0.5 - 0.75;
    addSolid(
      THREE,
      scene,
      new THREE.PlaneGeometry(screenWidth, screenHeight),
      screenMaterial,
      [0, model.stageHeight + screenHeight * 0.52, screenZ]
    );

    const trussMaterial = new THREE.MeshStandardMaterial({ color: 0x4a4b53, metalness: 0.68, roughness: 0.34 });
    const rearTrussZ = screenZ - 1.5;
    [-1, 1].forEach((side) => {
      const x = side * (screenWidth * 0.5 + 1.3);
      addBeam(THREE, scene, [x, 0.2, rearTrussZ], [x, screenHeight + 8, rearTrussZ], 0.16, trussMaterial);
      addBeam(THREE, scene, [x + side * 0.8, 0.2, rearTrussZ], [x + side * 0.8, screenHeight + 8, rearTrussZ], 0.16, trussMaterial);
      for (let level = 1; level < screenHeight + 7; level += 2.4) {
        addBeam(THREE, scene, [x, level, rearTrussZ], [x + side * 0.8, level + 2.4, rearTrussZ], 0.075, trussMaterial);
        addBeam(THREE, scene, [x + side * 0.8, level, rearTrussZ], [x, level + 2.4, rearTrussZ], 0.075, trussMaterial);
      }
    });
    addBeam(THREE, scene, [-screenWidth * 0.5 - 1, model.screenH + 8, rearTrussZ], [screenWidth * 0.5 + 1, model.screenH + 8, rearTrussZ], 0.18, trussMaterial);
    for (let x = -screenWidth * 0.5; x < screenWidth * 0.5; x += 3.2) {
      addBeam(THREE, scene, [x, model.screenH + 8, rearTrussZ], [x + 3.2, model.screenH + 8, rearTrussZ - 0.8], 0.065, trussMaterial);
    }
  }

  const roofPairs = [];
  const roofY = 37;
  const shell = isLala ? lalaStandShell() : null;
  const roofWidth = shell ? Math.max(shell.maxX, -shell.minX) + 6 : model.arenaWidth * 0.5 + 23;
  const roofDepth = shell ? (shell.maxZ - shell.minZ) * 0.5 + 12 : model.arenaDepth * 0.5 + 30;
  for (let x = -roofWidth; x <= roofWidth; x += 5) {
    roofPairs.push([x, roofY, centerZ - roofDepth], [x, roofY, centerZ + roofDepth]);
    roofPairs.push([x, roofY, centerZ - roofDepth], [x + Math.min(5, roofWidth - x), roofY - 5, centerZ - roofDepth + 5]);
    roofPairs.push([x, roofY, centerZ + roofDepth], [x + Math.min(5, roofWidth - x), roofY - 5, centerZ + roofDepth - 5]);
  }
  for (let z = -roofDepth; z <= roofDepth; z += 5) {
    const absoluteZ = centerZ + z;
    roofPairs.push([-roofWidth, roofY, absoluteZ], [roofWidth, roofY, absoluteZ]);
    for (let x = -roofWidth; x < roofWidth; x += 5) {
      roofPairs.push([x, roofY, absoluteZ], [x + 5, roofY - 5, absoluteZ + 5]);
      roofPairs.push([x + 5, roofY - 5, absoluteZ + 5], [x + 10, roofY, absoluteZ]);
    }
  }
  addLineSegments(THREE, scene, roofPairs, 0x3a3e49, 0.95);
  addSolid(
    THREE,
    scene,
    new THREE.PlaneGeometry(roofWidth * 2.05, roofDepth * 2.05),
    new THREE.MeshStandardMaterial({ color: 0x05060a, roughness: 1, side: THREE.DoubleSide }),
    [0, roofY + 0.35, centerZ],
    [Math.PI / 2, 0, 0]
  );
  const roofBeam = new THREE.MeshStandardMaterial({ color: 0x2a2e38, metalness: 0.62, roughness: 0.38 });
  const longBeam = new THREE.BoxGeometry(0.22, 0.22, roofDepth * 2);
  const crossBeam = new THREE.BoxGeometry(roofWidth * 2, 0.16, 0.16);
  for (let x = -roofWidth; x <= roofWidth; x += 6) {
    addSolid(THREE, scene, longBeam, roofBeam, [x, roofY - 0.55, centerZ]);
  }
  for (let z = -roofDepth; z <= roofDepth; z += 8) {
    addSolid(THREE, scene, crossBeam, roofBeam, [0, roofY - 0.85, centerZ + z]);
  }
  if (!isLala) {
    const sideScreen = new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      emissive: 0x1d4ed8,
      emissiveIntensity: 1.15,
      roughness: 0.35
    });
    [-1, 1].forEach((side) => {
      addSolid(
        THREE,
        scene,
        new THREE.PlaneGeometry(8.4, 4.8),
        sideScreen,
        [side * (model.arenaWidth * 0.46), 7.2, stageZ + stageDepth * 0.15],
        [0, side > 0 ? -0.7 : 0.7, 0]
      );
    });
  }
  addSolid(
    THREE,
    scene,
    new THREE.BoxGeometry(stageWidth + 1.2, 0.08, 0.12),
    new THREE.MeshStandardMaterial({ color: 0xfff4ea, emissive: 0xfff1e4, emissiveIntensity: 1.4, roughness: 0.2 }),
    [0, model.stageHeight + 0.82, stageZ + stageDepth * 0.52]
  );

  const beamXs = light ? [-9, 9] : [-14, -7, 7, 14];
  const beamColors = light
    ? [0xe4c6ff, 0xf0abfc]
    : isLala
      ? [0xe4c6ff, 0xc084fc, 0xf0abfc, 0xddd6fe]
      : [0xffd0e7, 0xa8c6ff, 0xff72bb, 0xd7e3ff];
  beamXs.forEach((x, index) => {
    if (!light) {
      const spot = new THREE.SpotLight(beamColors[index], 80, 90, Math.PI / 9, 0.75, 1.2);
      spot.position.set(x, 25, stageZ - 7);
      spot.target.position.set(x * 0.25, 0.4, stageZ + 5);
      scene.add(spot, spot.target);
    }
    const coneMaterial = new THREE.MeshBasicMaterial({
      color: beamColors[index],
      transparent: true,
      opacity: light ? 0.04 : 0.055,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    addSolid(
      THREE,
      scene,
      new THREE.ConeGeometry(3.2, 25, light ? 8 : 16, 1, true),
      coneMaterial,
      [x * 0.72, 12.5, stageZ - 1.2],
      [Math.PI, 0, 0]
    );
    addSolid(
      THREE,
      scene,
      new THREE.SphereGeometry(0.3, 8, 6),
      new THREE.MeshBasicMaterial({ color: beamColors[index] }),
      [x, 24.7, stageZ - 7]
    );
  });

  const marker = addSolid(
    THREE,
    scene,
    new THREE.CylinderGeometry(0.72, 0.9, 0.12, 24),
    new THREE.MeshBasicMaterial({ color: 0xff2b8a, transparent: true, opacity: 0.82 }),
    [0, 0, 0]
  );
  marker.visible = false;
  return { marker, centerZ, isLala, frontRow: buildFrontRow(THREE, scene) };
}

function createProceduralArenaRenderer(THREE, canvas, caption, stats, onContextLost) {
  const fallbackCanvas = canvas;
  const mount = canvas.parentElement;
  if (!mount) throw new Error("Seat-view canvas has no parent element.");
  const glCanvas = document.createElement("canvas");
  glCanvas.setAttribute("aria-label", "自動生成した会場と観客の3D表示。ドラッグで見回し、2本指で拡大縮小できます。");
  glCanvas.style.cssText = "position:absolute;inset:0;z-index:1;width:100%;height:100%;display:block;touch-action:none;cursor:grab";
  const gestureHint = document.createElement("div");
  gestureHint.textContent = "2本指で拡大・縮小";
  gestureHint.style.cssText = "position:absolute;left:50%;top:62px;transform:translateX(-50%);z-index:2;padding:5px 10px;border:1px solid rgba(255,255,255,.16);border-radius:999px;background:rgba(5,6,10,.55);color:rgba(255,255,255,.86);font:11px/1.3 system-ui,sans-serif;pointer-events:none;white-space:nowrap";
  const lightScene = lightSeatScene();
  const renderer = new THREE.WebGLRenderer({
    canvas: glCanvas,
    antialias: !lightScene,
    alpha: false,
    powerPreference: lightScene ? "low-power" : "high-performance"
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lightScene ? 1 : 1.35));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;
  renderer.shadowMap.enabled = false;
  renderer.setClearColor(0x12141c, 1);
  glCanvas.style.visibility = "hidden";
  glCanvas.style.pointerEvents = "none";
  mount.appendChild(glCanvas);
  mount.appendChild(gestureHint);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x12141c);
  scene.fog = new THREE.Fog(0x12141c, 70, 180);
  const camera = new THREE.PerspectiveCamera(59, 1, 0.15, 260);
  const mode = { value: "seat" };
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  let viewSettings = normalizeViewSettings();
  let arena = null;
  let arenaKey = "";
  let buildToken = 0;
  let latest = null;
  let currentSeat = null;
  let yaw = 0;
  let pitch = 0;
  let drag = null;
  const activePointers = new Map();
  let pinch = null;
  let running = false;
  let frameHandle = 0;
  let lastFrameTime = 0;
  let resizeObserver = null;

  let renderQueued = false;

  const draw = () => {
    renderQueued = false;
    frameHandle = 0;
    const context = renderer.getContext();
    if (!context || context.isContextLost()) return;
    renderer.render(scene, camera);
    if (currentSeat && glCanvas.style.visibility === "hidden") {
      glCanvas.style.visibility = "visible";
      glCanvas.style.pointerEvents = "auto";
      fallbackCanvas.hidden = true;
    }
  };

  const requestRender = () => {
    if (renderQueued) return;
    renderQueued = true;
    frameHandle = window.requestAnimationFrame(draw);
  };

  let viewWidth = 0;
  let viewHeight = 0;
  const resize = () => {
    const rect = glCanvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width || mount.clientWidth || 320));
    const height = Math.max(1, Math.floor(rect.height || mount.clientHeight || 480));
    if (Math.abs(width - viewWidth) < 2 && Math.abs(height - viewHeight) < 2) return;
    viewWidth = width;
    viewHeight = height;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    requestRender();
  };

  const lookFromSeat = () => {
    if (!currentSeat) return;
    camera.position.set(currentSeat.x, currentSeat.y, currentSeat.z);
    const cosPitch = Math.cos(pitch);
    camera.lookAt(
      currentSeat.x + Math.sin(yaw) * cosPitch * 40,
      currentSeat.y + Math.sin(pitch) * 40,
      currentSeat.z + Math.cos(yaw) * cosPitch * 40
    );
    requestRender();
  };

  const setCamera = () => {
    if (!latest || !arena) return;
    const diagnostics = getSeatViewV2Diagnostics(latest.venue, latest.event, latest.input, latest.settings);
    currentSeat = diagnostics.camera;
    yaw = diagnostics.gaze.yaw;
    pitch = diagnostics.gaze.pitch;
    if (mode.value === "bird") {
      camera.position.set(0, arena.isLala ? 86 : 63, arena.centerZ + (arena.isLala ? 78 : 69));
      camera.lookAt(0, 1.5, arena.centerZ);
      arena.marker.position.set(currentSeat.x, currentSeat.y - 1.05, currentSeat.z);
      arena.marker.visible = true;
      arena.frontRow.group.visible = false;
    } else {
      arena.marker.visible = false;
      arena.frontRow.group.visible = !arena.isLala;
      if (!arena.isLala) {
        const eyeRatio = diagnostics.settings.viewerStanding ? 0.92 : 0.70;
        const seatFloorY = currentSeat.y - diagnostics.settings.viewerHeightCm / 100 * eyeRatio;
        arena.frontRow.group.position.set(currentSeat.x, seatFloorY - 0.2, currentSeat.z);
        arena.frontRow.group.rotation.y = yaw;
        updateFrontRow(arena.frontRow, diagnostics.settings);
      }
      lookFromSeat();
    }
    requestRender();
  };

  const disposeArena = () => {
    buildToken += 1;
    if (!arena) return;
    const geometries = new Set();
    const materials = new Set();
    scene.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
      if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
      else if (object.material) materials.add(object.material);
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => {
      material.map?.dispose();
      material.emissiveMap?.dispose();
      material.dispose();
    });
    scene.clear();
    arena = null;
    arenaKey = "";
  };

  const updateScene = () => {
    if (!latest) return;
    const nextKey = `${latest.venue?.id || "default"}:${stagePatternFor(latest.venue, latest.event)}`;
    if (arenaKey !== nextKey) {
      disposeArena();
      arenaKey = nextKey;
      const token = ++buildToken;
      window.setTimeout(() => {
        if (token !== buildToken || !latest) return;
        arena = buildArenaScene(THREE, scene, latest.venue, latest.event);
        setCamera();
      }, 0);
      return;
    }
    setCamera();
  };

  const start = () => {
    running = true;
    requestRender();
  };

  const stop = () => {
    running = false;
    if (frameHandle) window.cancelAnimationFrame(frameHandle);
    frameHandle = 0;
    renderQueued = false;
  };

  const setMode = (nextMode) => {
    mode.value = nextMode === "bird" ? "bird" : "seat";
    setCamera();
  };

  const onPointerDown = (event) => {
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    glCanvas.setPointerCapture?.(event.pointerId);
    if (activePointers.size === 2) {
      const [first, second] = [...activePointers.values()];
      pinch = {
        distance: Math.hypot(second.x - first.x, second.y - first.y),
        fov: camera.fov
      };
      drag = null;
      event.preventDefault();
      return;
    }
    if (mode.value !== "seat") return;
    drag = { x: event.clientX, y: event.clientY, yaw, pitch };
  };
  const onPointerMove = (event) => {
    if (!activePointers.has(event.pointerId)) return;
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && activePointers.size >= 2) {
      const [first, second] = [...activePointers.values()];
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      if (pinch.distance > 0) {
        camera.fov = clamp(pinch.fov * pinch.distance / Math.max(distance, 1), 24, 70);
        camera.updateProjectionMatrix();
        requestRender();
      }
      event.preventDefault();
      return;
    }
    if (!drag || mode.value !== "seat") return;
    yaw = drag.yaw - (event.clientX - drag.x) * 0.006;
    pitch = clamp(drag.pitch + (event.clientY - drag.y) * 0.005, -0.62, 0.38);
    lookFromSeat();
  };
  const onPointerEnd = (event) => {
    activePointers.delete(event.pointerId);
    pinch = null;
    if (activePointers.size === 1 && mode.value === "seat") {
      const remaining = [...activePointers.values()][0];
      drag = { x: remaining.x, y: remaining.y, yaw, pitch };
    } else {
      drag = null;
    }
  };
  const onWheel = (event) => {
    event.preventDefault();
    camera.fov = clamp(camera.fov + Math.sign(event.deltaY) * 2.5, 24, 70);
    camera.updateProjectionMatrix();
    requestRender();
  };
  glCanvas.addEventListener("pointerdown", onPointerDown);
  glCanvas.addEventListener("pointermove", onPointerMove);
  glCanvas.addEventListener("pointerup", onPointerEnd);
  glCanvas.addEventListener("pointercancel", onPointerEnd);
  glCanvas.addEventListener("wheel", onWheel, { passive: false });
  glCanvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    stop();
    glCanvas.remove();
    gestureHint.remove();
    fallbackCanvas.hidden = false;
    if (caption) caption.textContent = "3D描画を継続できないため、簡易プレビューを表示しています。";
    console.error("Seat view WebGL context was lost.");
    onContextLost?.();
  });

  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(mount);
  } else {
    window.addEventListener("resize", resize);
  }
  resize();

  return {
    show(venue, event, input, settings = viewSettings) {
      viewSettings = normalizeViewSettings(settings);
      latest = { venue, event, input, settings: viewSettings };
      updateScene();
    },
    setViewSettings(settings) {
      viewSettings = normalizeViewSettings(settings);
      if (latest) {
        latest.settings = viewSettings;
        updateScene();
      }
    },
    setMode,
    start,
    stop,
    dispose() {
      stop();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", resize);
      disposeArena();
      renderer.dispose();
      glCanvas.remove();
      gestureHint.remove();
    }
  };
}

export function createSeatView3dV2(canvas, caption, stats) {
  const fallback = createSeatView3d(canvas, caption, stats);
  let threeRenderer = null;
  let loadPromise = null;
  let latest = null;
  let currentMode = "seat";
  let viewSettings = normalizeViewSettings();
  let running = false;
  let failureMessage = "";

  const updateViewSummary = () => {
    if (!stats || !latest) return;
    const diagnostics = getSeatViewV2Diagnostics(
      latest.venue,
      latest.event,
      latest.input,
      latest.settings
    );
    const summary = String(stats.textContent || "").split("。").map((part) => part.trim()).filter(Boolean)[0] || "";
    stats.textContent = summary
      ? `${summary}。${diagnostics.obstruction.level}`
      : diagnostics.obstruction.level;
  };

  const reportFailure = (error) => {
    console.error("Seat view V2 WebGL rendering could not start.", error);
    failureMessage = "3D表示を利用できないため、簡易表示を継続しています。";
    if (stats && !stats.textContent.includes(failureMessage)) {
      stats.textContent = `${stats.textContent} ${failureMessage}`;
    }
  };

  const loadThree = () => {
    if (loadPromise) return loadPromise;
    loadPromise = import(THREE_MODULE_URL)
      .then((THREE) => {
        threeRenderer = createProceduralArenaRenderer(THREE, canvas, caption, stats, () => {
          const lostRenderer = threeRenderer;
          threeRenderer = null;
          loadPromise = null;
          lostRenderer?.dispose();
          if (latest) {
            fallback.show(latest.positioned.venue, latest.event, latest.positioned.input);
            updateViewSummary();
          }
          reportFailure(new Error("WebGL context was lost."));
        });
        if (latest) threeRenderer.show(latest.venue, latest.event, latest.input, latest.settings);
        threeRenderer.setMode(currentMode);
        fallback.stop();
        if (running) threeRenderer.start();
        return threeRenderer;
      })
      .catch((error) => {
        reportFailure(error);
        return null;
      });
    return loadPromise;
  };

  return {
    start() {
      running = true;
      fallback.start();
      if (threeRenderer) threeRenderer.start();
    },
    stop() {
      running = false;
      fallback.stop();
      threeRenderer?.stop();
    },
    setMode(mode) {
      currentMode = mode === "bird" ? "bird" : "seat";
      fallback.setMode(currentMode);
      threeRenderer?.setMode(currentMode);
    },
    setViewSettings(settings) {
      viewSettings = normalizeViewSettings(settings);
      if (!latest) return;
      latest.settings = viewSettings;
      threeRenderer?.setViewSettings(viewSettings);
      updateViewSummary();
    },
    show(venue, event, input = {}) {
      const resolvedInput = previewInput(venue || {}, input || {});
      const positioned = positionArgs(venue || {}, resolvedInput);
      latest = { venue, event, input: resolvedInput, positioned, settings: viewSettings };
      running = true;
      fallback.show(positioned.venue, event, positioned.input);
      updateViewSummary();
      if (failureMessage && stats && !stats.textContent.includes(failureMessage)) {
        stats.textContent = `${stats.textContent} ${failureMessage}`;
      }
      if (threeRenderer) {
        threeRenderer.show(venue, event, resolvedInput, viewSettings);
        threeRenderer.setMode(currentMode);
        fallback.stop();
      } else {
        void loadThree();
      }
    }
  };
}
