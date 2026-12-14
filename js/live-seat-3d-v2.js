import { createSeatView3d, locateSeat } from "./live-seat-3d.js?v=20261214-seat-view-fs";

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
  "lala-arena-tokyo-bay": { arenaFront: 7, arenaDepth: 38, stageDepth: 11, stageHeight: 1.7, screenH: 9 },
  pia_arena_mm: { arenaFront: 7, arenaDepth: 42, stageDepth: 10, stageHeight: 1.6, screenH: 8 },
  ariake_arena: { arenaFront: 8, arenaDepth: 36, stageDepth: 12, stageHeight: 1.8, screenH: 10 },
  saitama_super_arena: { arenaFront: 8, arenaDepth: 58, stageDepth: 14, stageHeight: 2, screenH: 12 },
  k_arena_yokohama: { arenaFront: 4, arenaDepth: 32, stageDepth: 12, stageHeight: 1.8, screenH: 11 }
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function gridFor(venue) {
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

  const grid = gridFor(venue);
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
  const grid = gridFor(venue);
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

export function locateSeatV2(venue, input = {}) {
  const resolvedInput = previewInput(venue || {}, input || {});
  const positioned = positionArgs(venue || {}, resolvedInput);
  return locateSeat(positioned.venue, positioned.input);
}

export function getSeatViewV2Diagnostics(venue, event, input = {}) {
  const resolvedInput = previewInput(venue || {}, input || {});
  const positioned = positionArgs(venue || {}, resolvedInput);
  const seat = locateSeat(positioned.venue, positioned.input);
  const id = venue?.id === "lala_arena_tokyobay" ? "lala-arena-tokyo-bay" : venue?.id;
  const geometry = VIEW_GEOMETRY[id] || VIEW_GEOMETRY["lala-arena-tokyo-bay"];
  const centerStage = event?.stagePattern === "center_stage_hanamichi";
  const stageZ = centerStage
    ? geometry.arenaFront + geometry.arenaDepth * 0.48
    : -geometry.stageDepth * 0.2;
  const dx = -seat.x;
  const dy = geometry.stageHeight + geometry.screenH * 0.28 - seat.y;
  const dz = stageZ - seat.z;
  const horizontalDistance = Math.hypot(dx, dz) || 1;
  const yaw = Math.atan2(dx, dz);
  const pitch = clamp(Math.atan2(dy, horizontalDistance), -0.62, 0.22);
  const horizontalDirection = Math.cos(pitch);

  return {
    input: resolvedInput,
    camera: { x: seat.x, y: seat.y, z: seat.z },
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

export function createSeatView3dV2(canvas, caption, stats) {
  const renderer = createSeatView3d(canvas, caption, stats);

  return {
    start() {
      renderer.start();
    },
    stop() {
      renderer.stop();
    },
    setMode(mode) {
      renderer.setMode(mode);
    },
    show(venue, event, input = {}) {
      const resolvedInput = previewInput(venue || {}, input || {});
      const positioned = positionArgs(venue || {}, resolvedInput);
      renderer.show(positioned.venue, event, positioned.input);
    }
  };
}
