import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection, doc, getDocs, getFirestore, increment, onSnapshot,
  runTransaction, serverTimestamp, setDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";
import { createSeatView3d } from "./live-seat-3d.js?v=202612141230-lala-stage";
import {
  createSeatView3dV2,
  getSeatViewV2Diagnostics
} from "./live-seat-3d-v2.js?v=202612141230-lala-stage";
import {
  getLalaArenaSection,
  LALA_ARENA_GRID,
  LALA_ARENA_LAYOUT
} from "./lala-arena-layout.js?v=202612141230-lala-stage";

window.SEAT_VIEW_CONFIG ||= {};
const seatViewQuery = new URLSearchParams(window.location.search);
window.SEAT_VIEW_CONFIG.useV2 = seatViewQuery.get("seatviewv2") !== "0";
const seatViewDebugEnabled =
  window.SEAT_VIEW_CONFIG.useV2 && seatViewQuery.get("debug") === "1";

const firebaseConfig = {
  apiKey: "AIzaSyBB1_QTcXpF0Ap72tDaf5_CCUtNBwSlXCs",
  authDomain: "illit-7ecd4.firebaseapp.com",
  projectId: "illit-7ecd4",
  storageBucket: "illit-7ecd4.firebasestorage.app",
  messagingSenderId: "1060277997826",
  appId: "1:1060277997826:web:e47d21d9edc538bb86321b"
};
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const claimSeatReportBonus = httpsCallable(getFunctions(app, "asia-northeast1"), "claimSeatReportBonus");
const ADMIN_UIDS = ["Ay6VCS8HTgM3RqjDYZ0wKdHrSKz1", "GvVhAmT56GZjsWrl1YRaStB81im1"];
const GUEST_DRAFT_KEY = "mybias_live_seat_report_draft_v1";
const DEFAULT_EVENT_ID = "illit_press_start_encore_2026_12_13";
const LEGACY_LALA_VENUE_ID = "lala_arena_tokyobay";
const LALA_VENUE_ID = "lala-arena-tokyo-bay";
const VENUE_PRESETS = [
  {
    id: LALA_VENUE_ID, name: "LaLa arena TOKYO-BAY（ららアリーナ 東京ベイ）", capacity: 10000,
    arenaShape: "u_shape", defaultGrid: { maxCols: 6, maxRows: 5, avgRowsPerBlock: 16, avgSeatsPerRow: 20 },
    standSections: ["2階スタンド", "3階VIPフロア", "4階スタンド 下段", "4階スタンド 上段"],
    knownFeatures: { hasCenterStage: true, torokkoHint: "外周通路をトロッコが通過する可能性があります。" }
  },
  {
    id: "pia_arena_mm", name: "ぴあアリーナMM", capacity: 12000,
    arenaShape: "vertical_rectangle", defaultGrid: { maxCols: 5, maxRows: 5, avgRowsPerBlock: 16, avgSeatsPerRow: 20 },
    standSections: ["2階スタンド", "3階スタンド", "4階スタンド"],
    knownFeatures: { hasCenterStage: true, torokkoHint: "客席外周側の通路がトロッコ候補です。" }
  },
  {
    id: "ariake_arena", name: "有明アリーナ", capacity: 15000,
    arenaShape: "wide_rectangle", defaultGrid: { maxCols: 7, maxRows: 5, avgRowsPerBlock: 18, avgSeatsPerRow: 22 },
    standSections: ["2階スタンド", "3階スタンド", "4階スタンド"],
    knownFeatures: { hasCenterStage: true, torokkoHint: "外周通路・スタンド前を通る場合があります。" }
  },
  {
    id: "saitama_super_arena", name: "さいたまスーパーアリーナ（アリーナモード）", capacity: 22500,
    arenaShape: "vertical_rectangle", defaultGrid: { maxCols: 8, maxRows: 7, avgRowsPerBlock: 18, avgSeatsPerRow: 24 },
    standSections: ["200レベル", "400レベル", "500レベル"],
    knownFeatures: { hasCenterStage: true, torokkoHint: "会場外周の通路がトロッコ候補です。" }
  },
  {
    id: "k_arena_yokohama", name: "Kアリーナ横浜", capacity: 20000,
    arenaShape: "fan_shape", defaultGrid: { maxCols: 6, maxRows: 5, avgRowsPerBlock: 18, avgSeatsPerRow: 24 },
    standSections: ["LEVEL3スタンド", "LEVEL5スタンド", "LEVEL7スタンド"],
    knownFeatures: { hasCenterStage: false, torokkoHint: "LEVEL1アリーナとLEVEL3/5/7スタンドの構成です。" }
  }
];
const LALA_STAND_LAYOUTS = {
  "2階スタンド": [
    { id: "2f-stage-mobile", label: "移動観覧席 417-470番", seats: [417, 470], rows: [1, 14], block: ["A", 3], path: "M275 52H485V98H275Z", x: 380, y: 76 },
    { id: "2f-left-corner", label: "左角 001-028番", seats: [1, 28], rows: [12, 19], block: ["B", 1], path: "M105 98H232V145H144Z", x: 170, y: 124 },
    { id: "2f-left-mobile", label: "左長辺 移動 036-124番", seats: [36, 124], rows: [1, 9], block: ["C", 1], path: "M62 152H119V282H62Z", x: 90, y: 217 },
    { id: "2f-left-fixed", label: "左長辺 固定 029-116番", seats: [29, 116], rows: [10, 24], block: ["C", 2], path: "M126 152H183V282H126Z", x: 154, y: 217 },
    { id: "2f-left-lower-corner", label: "左下角 117-179番", seats: [117, 179], rows: [10, 28], block: ["D", 2], path: "M126 290H239V338H150Z", x: 184, y: 314 },
    { id: "2f-front-mobile", label: "正面 移動 180-233番", seats: [180, 233], rows: [1, 7], block: ["E", 3], path: "M247 350H513V393H247Z", x: 380, y: 373 },
    { id: "2f-front-fixed", label: "正面 固定 180-239番", seats: [180, 239], rows: [8, 25], block: ["D", 3], path: "M247 294H513V338H247Z", x: 380, y: 316 },
    { id: "2f-right-lower-corner", label: "右下角 240-300番", seats: [240, 300], rows: [10, 28], block: ["D", 5], path: "M521 290H634L610 338H521Z", x: 570, y: 314 },
    { id: "2f-right-fixed", label: "右長辺 固定 301-388番", seats: [301, 388], rows: [10, 23], block: ["C", 5], path: "M577 152H634V282H577Z", x: 605, y: 217 },
    { id: "2f-right-mobile", label: "右長辺 移動 293-381番", seats: [293, 381], rows: [1, 9], block: ["C", 6], path: "M641 152H698V282H641Z", x: 670, y: 217 },
    { id: "2f-right-corner", label: "右角 389-416番", seats: [389, 416], rows: [12, 19], block: ["B", 6], path: "M528 98H655L616 145H528Z", x: 591, y: 124 }
  ],
  "3階VIPフロア": [
    { id: "3f-vip-room", label: "VIP ROOM", block: ["B", 1], path: "M90 105H280V175H90Z", x: 185, y: 140 },
    { id: "3f-vip-box", label: "VIP BOX", block: ["B", 6], path: "M480 105H670V175H480Z", x: 575, y: 140 },
    { id: "3f-balcony", label: "Balcony", block: ["D", 2], path: "M110 245H650V292H110Z", x: 380, y: 271 },
    { id: "3f-general", label: "一般席 001-038番", seats: [1, 38], rows: [1, 3], block: ["E", 3], path: "M285 315H475V365H285Z", x: 380, y: 343 }
  ],
  "4階スタンド 下段": [
    { id: "4f-lower-left", label: "左長辺 下段 001-087番", seats: [1, 87], rows: [1, 8], block: ["B", 1], path: "M78 112H145V282H78Z", x: 111, y: 197 },
    { id: "4f-lower-left-corner", label: "左下角 下段 093-147番", seats: [93, 147], rows: [1, 8], block: ["D", 2], path: "M145 290H265V338H177Z", x: 204, y: 314 },
    { id: "4f-lower-front", label: "正面短辺 下段 151-210番", seats: [151, 210], rows: [1, 8], block: ["E", 3], path: "M273 350H487V393H273Z", x: 380, y: 373 },
    { id: "4f-lower-right-corner", label: "右下角 下段 214-266番", seats: [214, 266], rows: [1, 8], block: ["D", 5], path: "M495 290H615L583 338H495Z", x: 554, y: 314 },
    { id: "4f-lower-right", label: "右長辺 下段 273-360番", seats: [273, 360], rows: [1, 8], block: ["B", 6], path: "M615 112H682V282H615Z", x: 648, y: 197 }
  ],
  "4階スタンド 上段": [
    { id: "4f-upper-left", label: "左長辺 上段 001-092番", seats: [1, 92], rows: [5, 17], block: ["B", 1], path: "M62 112H129V282H62Z", x: 95, y: 197 },
    { id: "4f-upper-left-corner", label: "左下角 上段 093-150番", seats: [93, 150], rows: [1, 17], block: ["D", 2], path: "M129 290H249V338H161Z", x: 188, y: 314 },
    { id: "4f-upper-front", label: "正面短辺 上段 151-210番", seats: [151, 210], rows: [1, 17], block: ["E", 3], path: "M257 350H503V393H257Z", x: 380, y: 373 },
    { id: "4f-upper-right-corner", label: "右下角 上段 211-272番", seats: [211, 272], rows: [1, 17], block: ["D", 5], path: "M511 290H631L599 338H511Z", x: 570, y: 314 },
    { id: "4f-upper-right", label: "右長辺 上段 273-360番", seats: [273, 360], rows: [5, 17], block: ["B", 6], path: "M631 112H698V282H631Z", x: 664, y: 197 }
  ]
};
const FEATURE_LABELS = {
  none: "なし",
  main_stage_front: "メインステージ前",
  center_stage_front: "センステ前",
  hanamichi_side: "花道横",
  torokko_side: "トロッコ横・前"
};
const TIER_LABELS = { vip: "VIP", general: "一般", annotated: "注釈付き" };
const state = {
  user: null, venues: new Map(VENUE_PRESETS.map((venue) => [venue.id, venue])),
  events: [], event: null, reports: [], reportByUid: new Map(), mapArea: "arena",
  standFloor: "", selectedVenueId: LALA_VENUE_ID, selectedSeatSection: null,
  detail: null, zoom: 1, panX: 0, panY: 0,
  reportUnsubscribe: null, venueUnsubscribe: null,
  initialized: false, adminBound: false, bodyOverflow: "", activePointers: new Map(), dragStart: null
};
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const isAdmin = () => !!state.user && ADMIN_UIDS.includes(state.user.uid);
const canonicalVenueId = (id) => !id || id === LEGACY_LALA_VENUE_ID ? LALA_VENUE_ID : id;
const currentVenue = () => {
  const id = canonicalVenueId(state.event?.venueId || state.selectedVenueId);
  return state.venues.get(id) || VENUE_PRESETS.find((venue) => venue.id === id) || VENUE_PRESETS[0];
};
function displayStandFloor(report) {
  const floor = String(report?.standFloor || "");
  if (state.event?.venueId !== LEGACY_LALA_VENUE_ID) return floor;
  if (floor === "3階スタンド") return "3階VIPフロア";
  if (floor === "4階スタンド") {
    if (String(report.gateOrSection || "").includes("上段")) return "4階スタンド 上段";
    if (String(report.gateOrSection || "").includes("下段")) return "4階スタンド 下段";
    return Number(report.rowNum) >= 9 ? "4階スタンド 上段" : "4階スタンド 下段";
  }
  return floor;
}
function storedStandFloor(floor) {
  if (state.event?.venueId !== LEGACY_LALA_VENUE_ID) return floor;
  if (floor === "3階VIPフロア") return "3階スタンド";
  if (floor === "4階スタンド 下段" || floor === "4階スタンド 上段") return "4階スタンド";
  return floor;
}
const enabledAreas = () => {
  const configured = state.event?.enabledAreas;
  const areas = Array.isArray(configured)
    ? configured.filter((area) => ["arena", "stand"].includes(area))
    : [];
  return areas.length ? areas : ["arena", "stand"];
};
const notify = (message, type = "info") => {
  if (typeof window.showToast === "function") window.showToast(message, type);
  else setStatus(message);
};

function setStatus(message, type = "info") {
  const status = $("seat-map-status");
  if (!status) return;
  status.textContent = message || "";
  status.style.color = type === "error" ? "#b42318" : type === "success" ? "#15803d" : "";
}

function setReportMessage(message, type = "info") {
  const status = $("seat-report-message");
  if (!status) return;
  status.textContent = message || "";
  status.style.color = type === "error" ? "#b42318" : type === "success" ? "#15803d" : "";
}

function sanitizeVenue(id, data) {
  id = canonicalVenueId(id);
  const preset = VENUE_PRESETS.find((venue) => venue.id === id);
  if (!preset) return null;
  const grid = data.defaultGrid || {};
  const shape = id === LALA_VENUE_ID
    ? preset.arenaShape
    : ["vertical_rectangle", "wide_rectangle", "fan_shape", "u_shape"].includes(data.arenaShape)
      ? data.arenaShape : preset.arenaShape;
  const maxCols = Math.min(8, Math.max(1, Math.floor(Number(grid.maxCols) || preset.defaultGrid.maxCols)));
  const maxRows = Math.min(7, Math.max(1, Math.floor(Number(grid.maxRows) || preset.defaultGrid.maxRows)));
  return {
    ...preset, ...data, id, arenaShape: shape,
    capacity: Math.max(1, Math.floor(Number(data.capacity) || preset.capacity)),
    defaultGrid: {
      maxCols, maxRows,
      avgRowsPerBlock: Math.min(300, Math.max(1, Math.floor(Number(grid.avgRowsPerBlock) || preset.defaultGrid.avgRowsPerBlock))),
      avgSeatsPerRow: Math.min(1000, Math.max(1, Math.floor(Number(grid.avgSeatsPerRow) || preset.defaultGrid.avgSeatsPerRow)))
    },
    standSections: id === LALA_VENUE_ID
      ? preset.standSections
      : Array.isArray(data.standSections) && data.standSections.length
        ? data.standSections.filter((name) => typeof name === "string").slice(0, 12)
        : preset.standSections,
    knownFeatures: { ...preset.knownFeatures, ...(data.knownFeatures || {}) }
  };
}

function mapData(reports = state.reports) {
  return reports.map((report) => {
    const raw = report.data || report;
    return { ...raw, uid: report.uid || "", blockRow: String(raw.blockRow || "").toUpperCase() };
  });
}

function rowIndex(row, maxRows) {
  const value = String(row || "").toUpperCase();
  const index = /^\d+$/.test(value) ? Number(value) - 1 : value.charCodeAt(0) - 65;
  return Math.min(maxRows - 1, Math.max(0, Number.isFinite(index) ? index : 0));
}

function seatGridFor(venue, areaType) {
  return areaType === "arena" && canonicalVenueId(venue?.id) === LALA_VENUE_ID
    ? LALA_ARENA_GRID
    : venue.defaultGrid;
}

function updateSeatInputLimits() {
  const venue = currentVenue();
  const areaType = $("seat-area-type")?.value || state.mapArea;
  const grid = seatGridFor(venue, areaType);
  const isLalaArena = areaType === "arena" && canonicalVenueId(venue.id) === LALA_VENUE_ID;
  const section = isLalaArena
    ? getLalaArenaSection($("seat-block-row")?.value, $("seat-block-col")?.value)
    : null;
  const colInput = $("seat-block-col");
  const rowInput = $("seat-row-num");
  const seatInput = $("seat-number");
  if (colInput) colInput.max = String(grid.maxCols);
  if (rowInput) {
    rowInput.max = String(section?.rowCount || (isLalaArena ? grid.avgRowsPerBlock : 300));
    if (isLalaArena) rowInput.placeholder = `例：1〜${grid.avgRowsPerBlock}`;
    else rowInput.placeholder = "例：16";
  }
  if (seatInput) {
    seatInput.max = String(section?.seatsPerRow || (isLalaArena ? grid.avgSeatsPerRow : 1000));
    if (isLalaArena) seatInput.placeholder = `例：1〜${section?.seatsPerRow || grid.avgSeatsPerRow}`;
    else seatInput.placeholder = "例：24";
  }
}

function reportCellKey(report) {
  const venue = currentVenue();
  if (report.areaType === "arena" && canonicalVenueId(venue.id) === LALA_VENUE_ID &&
      !getLalaArenaSection(report.blockRow, report.blockCol)) return "";
  const grid = seatGridFor(venue, report.areaType);
  return `${rowIndex(report.blockRow, grid.maxRows)}:${Math.min(grid.maxCols, Math.max(1, Number(report.blockCol) || 1))}`;
}

function aggregateArenaReports() {
  const venue = currentVenue();
  const blocks = new Map();
  for (const report of mapData().filter((item) => item.areaType === "arena")) {
    const key = reportCellKey(report);
    if (!key) continue;
    const block = blocks.get(key) || {
      count: 0, vip: 0, maxRow: 0, maxSeat: 0, features: {}, reports: []
    };
    block.count += 1;
    block.vip += report.ticketTier === "vip" ? 1 : 0;
    block.maxRow = Math.max(block.maxRow, Number(report.rowNum) || 0);
    block.maxSeat = Math.max(block.maxSeat, Number(report.seatNum) || 0);
    if (report.adjacentFeature && report.adjacentFeature !== "none") {
      block.features[report.adjacentFeature] = (block.features[report.adjacentFeature] || 0) + 1;
    }
    block.reports.push(report);
    blocks.set(key, block);
  }
  return { venue, blocks };
}

function blockColor(count) {
  if (!count) return "#d9d5dc";
  const alpha = Math.min(.9, .3 + Math.log2(count + 1) * .17);
  return `rgba(219, 39, 119, ${alpha})`;
}

function renderAreaTabs() {
  const tabs = $("seat-map-area-tabs");
  if (!tabs) return;
  const labels = { arena: "アリーナ", stand: "スタンド" };
  tabs.innerHTML = enabledAreas().map((area) =>
    `<button type="button" role="tab" aria-selected="${state.mapArea === area}" data-area="${area}">${labels[area]}</button>`
  ).join("");
  tabs.querySelectorAll("button").forEach((button) => button.addEventListener("click", () => {
    state.mapArea = button.dataset.area;
    if (state.mapArea === "stand" && !currentVenue().standSections.includes(state.standFloor)) {
      state.standFloor = currentVenue().standSections[0] || "";
    }
    renderMap();
  }));
}

function renderStandTabs() {
  const host = $("seat-stand-tabs");
  const venue = currentVenue();
  if (!host) return;
  host.classList.toggle("hidden", state.mapArea !== "stand");
  host.innerHTML = venue.standSections.map((floor) =>
    `<button type="button" role="tab" aria-selected="${floor === state.standFloor}" data-floor="${esc(floor)}">${esc(floor)}</button>`
  ).join("");
  host.querySelectorAll("button").forEach((button) => button.addEventListener("click", () => {
    state.standFloor = button.dataset.floor;
    renderMap();
  }));
}

function renderLalaArenaMap(blocks) {
  const { width, height } = LALA_ARENA_LAYOUT.map;
  const centerStage = !state.event?.stagePattern || state.event.stagePattern === "center_stage_hanamichi";
  const unmappedReports = mapData().filter((report) =>
    report.areaType === "arena" && !getLalaArenaSection(report.blockRow, report.blockCol)
  ).length;
  let cells = "";

  for (const rowLayout of LALA_ARENA_LAYOUT.rows) {
    for (const col of rowLayout.activeCols) {
      const section = getLalaArenaSection(rowLayout.row, col);
      if (!section) continue;
      const key = `${rowIndex(section.row, LALA_ARENA_GRID.maxRows)}:${section.col}`;
      const aggregate = blocks.get(key);
      const x = section.mapX, y = section.mapY, w = section.mapWidth, h = section.mapHeight;
      const insetX = 8, insetY = 31;
      const usableWidth = Math.max(1, w - insetX * 2);
      const usableHeight = Math.max(1, h - insetY - 8);
      let seatDots = "";
      for (let row = 0; row < section.rowCount; row += 1) {
        for (let seat = 0; seat < section.seatsPerRow; seat += 1) {
          const cx = x + insetX + (seat + 0.5) * usableWidth / section.seatsPerRow;
          const cy = y + insetY + (row + 0.5) * usableHeight / section.rowCount;
          seatDots += `M${cx - 1.35} ${cy}a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0 -2.7 0`;
        }
      }

      const own = aggregate?.reports.find((report) => report.uid && report.uid === state.user?.uid);
      let ownPin = "";
      if (own) {
        const seat = Math.min(section.seatsPerRow, Math.max(1, Number(own.seatNum) || 1));
        const row = Math.min(section.rowCount, Math.max(1, Number(own.rowNum) || 1));
        const cx = x + insetX + (seat - 0.5) * usableWidth / section.seatsPerRow;
        const cy = y + insetY + (row - 0.5) * usableHeight / section.rowCount;
        ownPin = `<circle cx="${cx}" cy="${cy}" r="5" fill="#e11d75" stroke="#fff" stroke-width="2"/>`;
      }

      const fill = aggregate?.count ? blockColor(aggregate.count) : "#fff";
      const countLabel = aggregate?.count ? `${aggregate.count}件` : "";
      cells += `<g class="lala-arena-section" data-block-row="${section.row}" data-block-col="${section.col}" role="button" tabindex="0" aria-label="${section.row}${section.col}、${section.door}、報告${aggregate?.count || 0}件">
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="${fill}" stroke="#cfc9d5" stroke-width="1.5"/>
        <path d="${seatDots}" fill="#c9c5cf"/>
        ${ownPin}
        <text x="${x + w / 2}" y="${y + 13}" text-anchor="middle" class="lala-arena-label">${section.row}${section.col}</text>
        <text x="${x + w / 2}" y="${y + 25}" text-anchor="middle" class="lala-arena-door">${section.door}</text>
        <text x="${x + w / 2}" y="${y + h - 4}" text-anchor="middle" class="lala-arena-count">${countLabel}</text>
      </g>`;
      [1, 5, 10, 15].forEach((rowNum) => {
        if (rowNum > section.rowCount) return;
        const cy = y + insetY + (rowNum - 0.5) * usableHeight / section.rowCount + 2.5;
        cells += `<text x="${x - 3}" y="${cy}" text-anchor="end" class="lala-arena-axis">${rowNum}</text>`;
      });
    }
  }

  const walkways = LALA_ARENA_LAYOUT.nonSeatCells.map((cell) => {
    const column = LALA_ARENA_LAYOUT.columns.find((item) => item.col === cell.col);
    const row = LALA_ARENA_LAYOUT.rows.find((item) => item.row === cell.row);
    if (!column || !row) return "";
    const override = LALA_ARENA_LAYOUT.sectionOverrides[`${cell.row}${cell.col}`] || {};
    const y = override.mapY ?? row.mapY;
    const h = override.mapHeight ?? row.mapHeight;
    return `<g aria-label="${cell.label}">
      <rect x="${column.mapX}" y="${y}" width="${column.mapWidth}" height="${h}" rx="7" fill="#e7e5ec" stroke="#d4d0da"/>
      <text x="${column.mapX + column.mapWidth / 2}" y="${y + h / 2}" text-anchor="middle" class="lala-arena-walkway">${cell.label}</text>
    </g>`;
  }).join("");

  const stage = LALA_ARENA_LAYOUT.stage;
  const stageMarkup = centerStage
    ? `<rect x="${stage.main.mapX}" y="${stage.main.mapY}" width="${stage.main.mapWidth}" height="${stage.main.mapHeight}" rx="9" class="lala-arena-stage"/>
       <text x="${stage.main.mapX + stage.main.mapWidth / 2}" y="${stage.main.mapY + 28}" text-anchor="middle" class="lala-arena-stage-label">MAIN STAGE</text>
       <rect x="${stage.runway.mapX}" y="${stage.runway.mapY}" width="${stage.runway.mapWidth}" height="${stage.runway.mapHeight}" class="lala-arena-runway"/>
       <text x="${stage.runway.mapX + stage.runway.mapWidth / 2}" y="${stage.runway.mapY + stage.runway.mapHeight / 2}" text-anchor="middle" class="lala-arena-walkway" transform="rotate(-90 ${stage.runway.mapX + stage.runway.mapWidth / 2} ${stage.runway.mapY + stage.runway.mapHeight / 2})">花道</text>
       <rect x="${stage.center.mapX}" y="${stage.center.mapY}" width="${stage.center.mapWidth}" height="${stage.center.mapHeight}" rx="12" class="lala-arena-stage"/>
       <text x="${stage.center.mapX + stage.center.mapWidth / 2}" y="${stage.center.mapY + 54}" text-anchor="middle" class="lala-arena-stage-label">CENTER STAGE</text>
       <text x="${stage.center.mapX + stage.center.mapWidth / 2}" y="${stage.center.mapY + 76}" text-anchor="middle" class="lala-arena-stage-note">仮・約10m×8m</text>`
    : `<rect x="${stage.main.mapX}" y="${stage.main.mapY}" width="${stage.main.mapWidth}" height="${stage.main.mapHeight}" rx="9" class="lala-arena-stage"/>
       <text x="${stage.main.mapX + stage.main.mapWidth / 2}" y="${stage.main.mapY + 28}" text-anchor="middle" class="lala-arena-stage-label">MAIN STAGE</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="ららアリーナ東京ベイ アリーナ座席配置イメージ">
    <style>
      .lala-arena-section{cursor:pointer}.lala-arena-section:focus rect,.lala-arena-section:hover rect{stroke:#be185d;stroke-width:3}
      .lala-arena-label{font-size:12px;font-weight:800;fill:#33283a;pointer-events:none}
      .lala-arena-door,.lala-arena-count{font-size:8px;font-weight:700;fill:#6b6171;pointer-events:none}
      .lala-arena-axis{font-size:7px;fill:#817889;pointer-events:none}
      .lala-arena-walkway{font-size:10px;font-weight:700;fill:#766e7e;pointer-events:none}
      .lala-arena-stage,.lala-arena-runway{fill:#c8c8d3}
      .lala-arena-stage-label{font-size:13px;font-weight:900;letter-spacing:1px;fill:#414453;pointer-events:none}
      .lala-arena-stage-note{font-size:10px;font-weight:700;fill:#555868;pointer-events:none}
    </style>
    ${cells}${walkways}${stageMarkup}
    ${unmappedReports ? `<text x="${width / 2}" y="750" text-anchor="middle" class="lala-arena-count">旧区画表記など、位置不明の報告 ${unmappedReports}件は区画に表示していません</text>` : ""}
    <text x="${width / 2}" y="766" text-anchor="middle" class="live-seat-level-label">FLOOR · ${esc(LALA_ARENA_LAYOUT.note)}</text>
  </svg>`;
  $("seat-map-content").innerHTML = svg;
  $("seat-map-content").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  $("seat-map-content").querySelectorAll(".lala-arena-section").forEach((sectionNode) => {
    const select = () => {
      const row = sectionNode.dataset.blockRow;
      const col = Number(sectionNode.dataset.blockCol);
      state.mapArea = "arena";
      $("seat-area-type").value = "arena";
      $("seat-block-row").value = row;
      $("seat-block-col").value = col;
      updateSeatInputLimits();
      showBlockDetail({ areaType: "arena", blockRow: row, blockCol: col });
      refreshSeatView3d();
    };
    sectionNode.addEventListener("click", select);
    sectionNode.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select();
      }
    });
  });
}

function renderArenaMap() {
  const { venue, blocks } = aggregateArenaReports();
  if (venue.id === LALA_VENUE_ID) {
    renderLalaArenaMap(blocks);
    return;
  }
  const { maxCols, maxRows, avgRowsPerBlock, avgSeatsPerRow } = venue.defaultGrid;
  const widthByCol = Array.from({ length: maxCols }, (_, col) => {
    const widest = Math.max(0, ...Array.from({ length: maxRows }, (_, row) =>
      blocks.get(`${row}:${col + 1}`)?.maxSeat || 0));
    return 102 * (widest ? Math.min(1.38, Math.max(.76, widest / avgSeatsPerRow)) : 1);
  });
  const heightByRow = Array.from({ length: maxRows }, (_, row) => {
    const tallest = Math.max(0, ...Array.from({ length: maxCols }, (_, col) =>
      blocks.get(`${row}:${col + 1}`)?.maxRow || 0));
    return 66 * (tallest ? Math.min(1.38, Math.max(.76, tallest / avgRowsPerBlock)) : 1);
  });
  const marginX = 46, marginY = 98, gap = 7;
  const colX = [];
  let runningX = marginX;
  widthByCol.forEach((width, index) => {
    colX[index] = runningX;
    runningX += width + gap;
  });
  const rowY = [];
  let runningY = marginY;
  heightByRow.forEach((height, index) => {
    rowY[index] = runningY;
    runningY += height + gap;
  });
  const svgWidth = runningX - gap + marginX;
  const svgHeight = runningY - gap + 38;
  const letters = Array.from({ length: maxRows }, (_, index) => String.fromCharCode(65 + index));
  const allReports = mapData().filter((item) => item.areaType === "arena");
  const centerX = marginX + (svgWidth - marginX * 2) / 2;
  const featureTotals = {};
  allReports.forEach((report) => {
    if (report.adjacentFeature && report.adjacentFeature !== "none") {
      featureTotals[report.adjacentFeature] = (featureTotals[report.adjacentFeature] || 0) + 1;
    }
  });
  const centerStage = state.event?.stagePattern === "center_stage_hanamichi";
  const stageY = centerStage ? marginY + (runningY - marginY) * .48 : 25;
  const stageX = centerStage ? centerX - 40 : centerX - Math.min(115, svgWidth * .25);
  const stageW = centerStage ? 80 : Math.min(230, svgWidth * .5);
  const stageH = centerStage ? 50 : 44;
  const stage = `<rect class="live-seat-stage" x="${stageX}" y="${stageY}" width="${stageW}" height="${stageH}" rx="14"/><text class="live-seat-stage-label" x="${centerX}" y="${stageY + 27}">${centerStage ? "センターステージ" : "MAIN STAGE"}</text>`;
  const rowLabels = letters.map((letter, row) => `<text class="live-seat-level-label" x="22" y="${rowY[row] + heightByRow[row] / 2 + 4}">${letter}</text>`).join("");
  let cells = "";
  let ownPinOverlay = "";
  for (let row = 0; row < maxRows; row += 1) {
    for (let col = 0; col < maxCols; col += 1) {
      const aggregate = blocks.get(`${row}:${col + 1}`);
      const x = colX[col], y = rowY[row], w = widthByCol[col], h = heightByRow[row];
      const isFan = venue.arenaShape === "fan_shape";
      const edgeInset = isFan ? Math.abs((maxCols - 1) / 2 - col) * 2.4 : 0;
      const id = `seat-block-${row}-${col + 1}`;
      const vipRate = aggregate?.count ? aggregate.vip / aggregate.count : 0;
      cells += `<g class="seat-map-block-group" data-block-row="${letters[row]}" data-block-col="${col + 1}">`;
      cells += `<rect id="${id}" class="live-seat-block" x="${x + edgeInset}" y="${y + edgeInset}" width="${w - edgeInset * 2}" height="${h - edgeInset * 2}" rx="9" fill="${blockColor(aggregate?.count || 0)}" role="button" tabindex="0" aria-label="${letters[row]}${col + 1}ブロック、報告${aggregate?.count || 0}件" data-detail="${row}:${col + 1}"/>`;
      cells += `<text class="live-seat-block-label" x="${x + w / 2}" y="${y + h / 2 - 2}">${letters[row]}${col + 1}${vipRate >= .4 ? " 👑" : ""}</text>`;
      cells += `<text class="live-seat-block-count" x="${x + w / 2}" y="${y + h / 2 + 13}">${aggregate ? `${aggregate.count}件 · ${aggregate.maxRow}列 / ${aggregate.maxSeat}番` : "予想"}</text>`;
      if (aggregate?.features?.hanamichi_side >= 2 || aggregate?.features?.center_stage_front >= 2) {
        cells += `<path class="live-seat-guess-line" d="M ${x + w / 2} ${y + 3} L ${x + w / 2} ${y + h - 3}"/>`;
      }
      if (aggregate?.features?.torokko_side >= 2) {
        cells += `<path class="live-seat-torokko-line" d="M ${x + 5} ${y + h - 6} Q ${x + w / 2} ${y + h / 2} ${x + w - 5} ${y + 6}"/>`;
      }
      const own = aggregate?.reports.find((report) => report.uid && report.uid === state.user?.uid);
      if (own) {
        const seatPosition = Math.min(.9, Math.max(.1, (Number(own.seatNum) || avgSeatsPerRow / 2) / avgSeatsPerRow));
        const rowPosition = Math.min(.9, Math.max(.1, (Number(own.rowNum) || avgRowsPerBlock / 2) / avgRowsPerBlock));
        const px = x + w * seatPosition, py = y + h * (1 - rowPosition);
        const pin = `<circle class="live-seat-pin-pulse" cx="${px}" cy="${py}" r="8"/><circle id="seat-map-own-pin" class="live-seat-pin" cx="${px}" cy="${py}" r="7"/><text x="${px + 10}" y="${py - 8}" fill="#be185d" font-size="9" font-weight="800">📍あなたの席</text>`;
        if (centerStage) ownPinOverlay = pin;
        else cells += pin;
      }
      cells += "</g>";
    }
  }
  let overlays = "";
  if (featureTotals.hanamichi_side >= 2 || featureTotals.center_stage_front >= 2) {
    overlays += `<path class="live-seat-guess-line" d="M ${centerX} ${stageY + stageH} L ${centerX} ${runningY - 5}"/><text class="live-seat-hint-label" x="${centerX + 6}" y="${runningY - 10}">花道・センステ推定ライン</text>`;
  }
  if (featureTotals.torokko_side >= 2) {
    overlays += `<path class="live-seat-torokko-line" d="M ${marginX - 10} ${marginY - 12} Q ${centerX} ${marginY - 45} ${svgWidth - marginX + 10} ${marginY - 12} L ${svgWidth - marginX + 10} ${runningY - 15} Q ${centerX} ${runningY + 10} ${marginX - 10} ${runningY - 15} Z"/><text class="live-seat-hint-label" x="${marginX}" y="${svgHeight - 4}" fill="#b45309">トロッコ通過ルート推定</text>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgWidth} ${svgHeight}" role="img" aria-label="${esc(venue.name)} アリーナ予想マップ">${centerStage ? "" : stage}${rowLabels}${cells}${centerStage ? stage : ""}${overlays}${ownPinOverlay}</svg>`;
  $("seat-map-content").innerHTML = svg;
  $("seat-map-content").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  $("seat-map-content").querySelectorAll(".live-seat-block").forEach((block) => {
    block.addEventListener("click", () => showBlockDetail({
      areaType: "arena",
      blockRow: block.parentElement.dataset.blockRow,
      blockCol: Number(block.parentElement.dataset.blockCol)
    }));
    block.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        block.click();
      }
    });
  });
}

function renderStandMap() {
  const venue = currentVenue();
  const floor = state.standFloor || venue.standSections[0] || "スタンド";
  const reports = mapData().filter((report) => report.areaType === "stand" && displayStandFloor(report) === floor);
  if (venue.id === LALA_VENUE_ID) {
    const layout = LALA_STAND_LAYOUTS[floor] || [];
    const sectionReports = (section) => reports.filter((report) => {
      if (report.gateOrSection === section.label) return true;
      const row = Number(report.rowNum) || 0;
      const seat = Number(report.seatNum) || 0;
      if (section.seats && section.rows) {
        return seat >= section.seats[0] && seat <= section.seats[1] &&
          row >= section.rows[0] && row <= section.rows[1];
      }
      return String(report.blockRow).toUpperCase() === section.block[0] &&
        Number(report.blockCol) === section.block[1];
    });
    const zones = layout.map((section) => {
      const matchingReports = sectionReports(section);
      const selected = state.selectedSeatSection?.id === section.id &&
        state.selectedSeatSection?.floor === floor;
      const seatLabel = section.seats
        ? `${String(section.seats[0]).padStart(3, "0")}-${String(section.seats[1]).padStart(3, "0")}番`
        : section.label;
      const count = matchingReports.length;
      const own = matchingReports.some((report) => report.uid === state.user?.uid);
      const rowLabel = section.rows ? `<text x="${section.x}" y="${section.y + 8}" text-anchor="middle" class="lala-seat-zone-row">${section.rows[0]}-${section.rows[1]}列</text>` : "";
      const countY = section.rows ? section.y + 18 : section.y + 12;
      return `<g class="lala-seat-zone${selected ? " selected" : ""}" data-section-id="${section.id}" role="button" tabindex="0" aria-label="${esc(section.label)}、${section.rows ? `${section.rows[0]}-${section.rows[1]}列、` : ""}報告${count}件">
        <path d="${section.path}" fill="${blockColor(count)}" stroke="${selected ? "#be185d" : "#806e88"}" stroke-width="${selected ? 4 : 2}" />
        <text x="${section.x}" y="${section.y - 3}" text-anchor="middle" class="lala-seat-zone-label">${esc(seatLabel)}</text>
        ${rowLabel}
        <text x="${section.x}" y="${countY}" text-anchor="middle" class="lala-seat-zone-count">${count ? `${count}件${own ? " · 📍あなた" : ""}` : "選択"}</text>
      </g>`;
    }).join("");
    const centerStage = state.event?.stagePattern === "center_stage_hanamichi";
    const stage = centerStage
      ? `<path d="M380 44V184" stroke="#be185d" stroke-width="8" stroke-dasharray="8 5"/><rect x="310" y="185" width="140" height="48" rx="12" class="lala-seat-stage"/><text x="380" y="214" text-anchor="middle" class="lala-seat-stage-label">センターステージ</text>`
      : `<rect x="295" y="12" width="170" height="32" rx="10" class="lala-seat-stage"/><text x="380" y="33" text-anchor="middle" class="lala-seat-stage-label">MAIN STAGE</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 425" role="img" aria-label="${esc(floor)} LaLa arena TOKYO-BAY 座席マップ">
      <style>.lala-seat-zone{cursor:pointer}.lala-seat-zone:focus path,.lala-seat-zone:hover path{stroke:#be185d;stroke-width:4}.lala-seat-zone-label{font-size:10px;font-weight:800;fill:#33283a;pointer-events:none}.lala-seat-zone-row{font-size:8px;font-weight:700;fill:#604f68;pointer-events:none}.lala-seat-zone-count{font-size:8px;font-weight:700;fill:#604f68;pointer-events:none}.lala-seat-stage{fill:#4c1d5b}.lala-seat-stage-label{font-size:12px;font-weight:800;fill:#fff}</style>
      <path d="M215 145V282Q215 350 280 350H480Q545 350 545 282V145" fill="none" stroke="#ded3e1" stroke-width="2" stroke-dasharray="5 5"/>
      ${stage}
      <text x="380" y="${centerStage ? 250 : 218}" text-anchor="middle" class="live-seat-level-label">${centerStage ? "花道・センターステージ配置" : "アリーナ"}</text>
      <text x="380" y="${centerStage ? 267 : 237}" text-anchor="middle" class="live-seat-level-label">LaLa arena TOKYO-BAY · ${esc(floor)}</text>
      <text x="380" y="414" text-anchor="middle" class="live-seat-level-label">座席番号は北側の端 001番から外周に沿って増加</text>
      ${zones}
    </svg>`;
    $("seat-map-content").innerHTML = svg;
    $("seat-map-content").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    $("seat-map-content").querySelectorAll(".lala-seat-zone").forEach((zone) => {
      const section = layout.find((item) => item.id === zone.dataset.sectionId);
      if (!section) return;
      const select = () => {
        selectSeatSection(section, floor);
        const related = sectionReports(section);
        if (related.length) showBlockDetail(related[0]);
      };
      zone.addEventListener("click", select);
      zone.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select();
        }
      });
    });
    return;
  }
  const width = 560, height = 300, centerX = width / 2, centerY = 155;
  const sections = new Map();
  reports.forEach((report) => {
    const section = report.gateOrSection || `${report.blockRow}${report.blockCol}ブロック`;
    const group = sections.get(section) || { reports: [], maxRow: 0, maxSeat: 0, vip: 0 };
    group.reports.push(report);
    group.maxRow = Math.max(group.maxRow, Number(report.rowNum) || 0);
    group.maxSeat = Math.max(group.maxSeat, Number(report.seatNum) || 0);
    group.vip += report.ticketTier === "vip" ? 1 : 0;
    sections.set(section, group);
  });
  const dots = [];
  const ordered = [...sections.entries()];
  ordered.forEach(([section, group], sectionIndex) => {
    group.reports.forEach((report, index) => {
      const seatFraction = Math.min(.95, Math.max(.05, ((Number(report.seatNum) || venue.defaultGrid.avgSeatsPerRow / 2) - 1) / venue.defaultGrid.avgSeatsPerRow));
      const angle = -Math.PI + ((sectionIndex + seatFraction + (index / Math.max(1, group.reports.length)) * .05) / Math.max(1, ordered.length)) * Math.PI * 2;
      const rowFactor = Math.min(1, Math.max(0, ((Number(report.rowNum) || 1) - 1) / Math.max(1, venue.defaultGrid.avgRowsPerBlock - 1)));
      const rx = 176 + rowFactor * 38;
      const ry = 84 + rowFactor * 22;
      const x = centerX + Math.cos(angle) * rx;
      const y = centerY + Math.sin(angle) * ry;
      const mine = report.uid === state.user?.uid;
      dots.push(`<circle ${mine ? 'id="seat-map-own-pin"' : ""} class="live-seat-ring-dot${mine ? " mine" : ""}" cx="${x}" cy="${y}" r="${mine ? 9 : 6}" fill="${blockColor(group.reports.length)}" role="button" tabindex="0" data-report-uid="${esc(report.uid)}" data-section="${esc(section)}" aria-label="${esc(section)}、${report.rowNum}列"/>`);
      if (mine) dots.push(`<text class="live-seat-ring-dot-label" x="${x}" y="${y - 12}">📍あなた</text>`);
    });
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(floor)}スタンドの座席報告マップ"><ellipse class="live-seat-ring" cx="${centerX}" cy="${centerY}" rx="190" ry="95"/><ellipse cx="${centerX}" cy="${centerY}" rx="120" ry="60" fill="#fff" stroke="#ded3e1" stroke-width="2"/><text class="live-seat-stage-label" x="${centerX}" y="${centerY - 4}" fill="#47374d">アリーナ</text><text class="live-seat-level-label" x="${centerX}" y="${centerY + 16}" text-anchor="middle">${venue.arenaShape === "fan_shape" ? "LEVEL1" : "ステージ側"}</text><text class="live-seat-level-label" x="${centerX}" y="25" text-anchor="middle">${esc(floor)} · 報告位置の目安</text>${dots.join("")}</svg>`;
  $("seat-map-content").innerHTML = svg;
  $("seat-map-content").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  $("seat-map-content").querySelectorAll(".live-seat-ring-dot").forEach((dot) => {
    dot.addEventListener("click", () => {
      const report = reports.find((item) => item.uid === dot.dataset.reportUid);
      if (report) showBlockDetail(report);
    });
  });
}

function selectSeatSection(section, floor) {
  state.selectedSeatSection = { ...section, floor };
  state.detail = null;
  state.standFloor = floor;
  state.mapArea = "stand";
  $("seat-area-type").value = "stand";
  $("seat-stand-floor").value = floor;
  $("seat-block-row").value = section.block[0];
  $("seat-block-col").value = section.block[1];
  $("seat-gate").value = section.label;
  renderMap();
}

function seatViewInput() {
  return {
    areaType: $("seat-area-type")?.value || state.mapArea,
    standFloor: $("seat-stand-floor")?.value || state.standFloor,
    blockRow: $("seat-block-row")?.value || "A",
    blockCol: $("seat-block-col")?.value || "1",
    rowNum: $("seat-row-num")?.value || "",
    seatNum: $("seat-number")?.value || ""
  };
}

let seatView3d = null;
let seatView3dUsesV2 = null;
let seatView3dOpen = false;
let seatViewNativeFullscreen = false;
let seatView3dPlaceholder = null;
let seatViewDebugPanel = null;
let seatViewDebugOutput = null;
let previousSeatViewDebugPosition = null;
let lastSeatViewDebugChange = null;

function ensureSeatViewDebugPanel() {
  if (!seatViewDebugEnabled || seatViewDebugPanel) return;
  const seatViewCard = $("seat-view3d-card");
  if (!seatViewCard) return;

  seatViewDebugPanel = document.createElement("section");
  seatViewDebugPanel.setAttribute("aria-label", "座席ビュー診断");
  seatViewDebugPanel.style.cssText = [
    "margin:12px 0",
    "padding:14px",
    "border:1px solid #f0a3c6",
    "border-radius:12px",
    "background:#fff7fb",
    "color:#38152a",
    "font:12px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace",
    "overflow-wrap:anywhere"
  ].join(";");

  const title = document.createElement("h3");
  title.textContent = "座席ビュー V2 診断";
  title.style.cssText = "margin:0 0 8px;font:700 14px/1.4 system-ui,sans-serif";
  seatViewDebugOutput = document.createElement("pre");
  seatViewDebugOutput.style.cssText = "margin:0;white-space:pre-wrap;font:inherit";
  seatViewDebugOutput.setAttribute("aria-live", "polite");
  seatViewDebugPanel.append(title, seatViewDebugOutput);
  seatViewCard.insertAdjacentElement("afterend", seatViewDebugPanel);
}

function formatSeatViewFields(value) {
  const fields = ["areaType", "standFloor", "blockRow", "blockCol", "rowNum", "seatNum"];
  return JSON.stringify(Object.fromEntries(fields.map((field) => [field, value?.[field] ?? ""])));
}

function updateSeatViewDebug(input, event, venue, seatViewVenue, section) {
  if (!seatViewDebugEnabled) return;
  ensureSeatViewDebugPanel();
  if (!seatViewDebugOutput) return;

  const diagnostics = getSeatViewV2Diagnostics(seatViewVenue, event, input, seatViewProfile());
  const camera = diagnostics.camera;
  const rawSeatNumber = String($("seat-number")?.value || "").trim();
  const receivedSeatNumber = String(input.seatNum ?? "").trim();
  const previous = previousSeatViewDebugPosition;
  const seatNumberChanged = Boolean(previous && previous.seatNumber !== rawSeatNumber);
  const moved = previous
    ? Math.hypot(
      camera.x - previous.camera.x,
      camera.y - previous.camera.y,
      camera.z - previous.camera.z
    ) > 0.0001
    : null;

  const rawFormInput = {
    areaType: $("seat-area-type")?.value || "",
    standFloor: $("seat-stand-floor")?.value || "",
    blockRow: $("seat-block-row")?.value || "",
    blockCol: $("seat-block-col")?.value || "",
    rowNum: $("seat-row-num")?.value || "",
    seatNum: $("seat-number")?.value || ""
  };
  const receivedInputMatchesForm = rawSeatNumber === receivedSeatNumber;
  const range = seatViewVenue.seatViewSeatRange;
  const hasRange = Array.isArray(range) && range.length === 2;
  const numericSeatNumber = Number(rawSeatNumber);
  const seatWithinRange = hasRange && rawSeatNumber !== "" &&
    numericSeatNumber >= Number(range[0]) && numericSeatNumber <= Number(range[1]);
  const blockMatchesSection = !section?.block || (
    section.block[0] === String(rawFormInput.blockRow || "").trim().toUpperCase() &&
    Number(section.block[1]) === Number(rawFormInput.blockCol)
  );
  const isLalaStand = venue.id === LALA_VENUE_ID &&
    rawFormInput.areaType === "stand";

  if (seatNumberChanged) {
    const likelyCauses = [];
    if (moved === false) {
      if (!rawSeatNumber) {
        likelyCauses.push("席番号欄が空です。保存済み席またはプレビュー用既定値が使われています。");
      } else if (!receivedInputMatchesForm) {
        likelyCauses.push("入力未読の可能性: フォームの席番号と show() の席番号が一致しません。");
      } else {
        likelyCauses.push("入力値は show() に届いていますが、席番号変更で座標が変わっていません。");
      }
      if (isLalaStand && !hasRange) {
        likelyCauses.push("区画番号範囲が未連携です。ブロックに合う区画を選択してください。");
      } else if (hasRange && !seatWithinRange) {
        likelyCauses.push(`席番号 ${rawSeatNumber || "(空)"} は現在の範囲 ${range[0]}-${range[1]} の外です。`);
      }
      if (section && !blockMatchesSection) {
        likelyCauses.push("入力ブロックと選択中区画が不一致です。区画の席番号範囲が合っていない可能性があります。");
      }
      if (!seatView3dUsesV2) {
        likelyCauses.push("実描画器が旧版です。URLに seatviewv2=0 が付いていないか確認してください。");
      }
      likelyCauses.push("キャッシュ状態はページから判定できません。強制再読み込みして再確認してください。");
    }
    lastSeatViewDebugChange = {
      seatNumber: rawSeatNumber,
      moved,
      likelyCauses
    };
  }

  const currentChange = lastSeatViewDebugChange?.seatNumber === rawSeatNumber
    ? lastSeatViewDebugChange
    : null;
  const seatChangeResult = currentChange
    ? currentChange.moved ? "席番号変更後: 座標が変わりました" : "席番号変更後: 座標は変わっていません"
    : !previous ? "比較待ち（席番号を変更してください）" : "席番号変更待ち";
  const rangeStatus = !isLalaStand
    ? "対象外（ららアリーナ東京ベイのスタンドではありません）"
    : hasRange
      ? `${range[0]}-${range[1]}番 / 入力席は範囲内: ${seatWithinRange ? "はい" : "いいえ"} / ブロック一致: ${blockMatchesSection ? "はい" : "いいえ"}`
      : "選択区画の座席番号範囲がありません";
  const effectiveFields = formatSeatViewFields(diagnostics.input);
  const gaze = diagnostics.gaze;
  const toDegrees = (radians) => (radians * 180 / Math.PI).toFixed(2);
  const gazeSummary = [
    `yaw=${toDegrees(gaze.yaw)}°`,
    `pitch=${toDegrees(gaze.pitch)}°`,
    `方向ベクトル=(${gaze.direction.x.toFixed(4)}, ${gaze.direction.y.toFixed(4)}, ${gaze.direction.z.toFixed(4)})`
  ].join(" / ");

  seatViewDebugOutput.textContent = [
    `useV2 設定値: ${String(window.SEAT_VIEW_CONFIG.useV2)}`,
    `実描画器: ${seatView3dUsesV2 ? "V2" : "旧版"}`,
    `フォームの生入力: ${formatSeatViewFields(rawFormInput)}`,
    `show() 受信入力: ${formatSeatViewFields(input)}`,
    `V2計算用入力: ${effectiveFields}`,
    `視界プロフィール: 自分 ${diagnostics.settings.viewerHeightCm}cm・前方 ${diagnostics.settings.frontRowHeightCm}cm・自分 ${diagnostics.settings.viewerStanding ? "立位" : "着席"}・前方 ${diagnostics.settings.frontRowStanding ? "立位" : "着席"}`,
    `カメラ位置 (x, y, z): (${camera.x.toFixed(3)}, ${camera.y.toFixed(3)}, ${camera.z.toFixed(3)}) m`,
    `初期視線（ドラッグ操作は未反映）: ${gazeSummary}`,
    `前方席の埋もれ方目安: ${diagnostics.obstruction.level}（頭部との差 ${Math.round(diagnostics.obstruction.clearance * 100)}cm）`,
    `席番号による座標変化: ${seatChangeResult}`,
    `区画の番号範囲: ${rangeStatus}`,
    "キャッシュ: ページからは検出不可（必要なら強制再読み込み）",
    ...(currentChange?.likelyCauses.length
      ? ["考えられる原因:", ...currentChange.likelyCauses.map((cause) => `- ${cause}`)]
      : [])
  ].join("\n");

  previousSeatViewDebugPosition = {
    seatNumber: rawSeatNumber,
    camera
  };
}

function seatViewProfile() {
  return {
    viewerHeightCm: Number($("seat-view-height")?.value) || 165,
    frontRowHeightCm: Number($("seat-view-front-height")?.value) || 170,
    viewerStanding: $("seat-view-standing")?.checked === true,
    frontRowStanding: $("seat-view-front-standing")?.checked === true
  };
}

function updateSeatViewProfileLabels() {
  $("seat-view-height-value").textContent = `${$("seat-view-height").value} cm`;
  $("seat-view-front-height-value").textContent = `${$("seat-view-front-height").value} cm`;
}

function openSeatView3d() {
  const card = $("seat-view3d-card");
  if (!card || seatView3dOpen) return;
  if (!seatView3dPlaceholder) {
    seatView3dPlaceholder = document.createComment("seat view fullscreen placeholder");
    card.before(seatView3dPlaceholder);
  }
  document.body.appendChild(card);
  card.hidden = false;
  card.classList.add("is-fullscreen");
  seatView3dOpen = true;
  refreshSeatView3d();
}

function closeSeatView3d(exitNativeFullscreen = true) {
  const card = $("seat-view3d-card");
  if (!card || !seatView3dOpen) return;
  const shouldExitFullscreen = exitNativeFullscreen && document.fullscreenElement === card;
  seatView3dOpen = false;
  seatViewNativeFullscreen = false;
  card.classList.remove("is-fullscreen");
  card.hidden = true;
  if (seatView3dPlaceholder?.isConnected) {
    seatView3dPlaceholder.after(card);
    seatView3dPlaceholder.remove();
    seatView3dPlaceholder = null;
  }
  seatView3d?.stop();
  if (shouldExitFullscreen) {
    document.exitFullscreen().catch((error) => {
      console.error("Seat view fullscreen could not be exited.", error);
    });
  }
}

function refreshSeatView3d() {
  if (!seatView3dOpen) return;
  const canvas = $("seat-view3d");
  if (!canvas) return;
  if (!seatView3d) {
    seatView3dUsesV2 = window.SEAT_VIEW_CONFIG.useV2 === true;
    const createView = seatView3dUsesV2 ? createSeatView3dV2 : createSeatView3d;
    seatView3d = createView(canvas, $("seat-view3d-caption"), $("seat-view3d-stats"));
  }
  const useV2 = seatView3dUsesV2;
  seatView3d.setViewSettings?.(seatViewProfile());
  const own = state.user && state.reportByUid.get(state.user.uid);
  const typed = seatViewInput();
  const venue = currentVenue();
  let input;
  if (useV2) {
    const hasPositionInput = ["seat-block-row", "seat-row-num", "seat-number"].some((id) =>
      String($(id)?.value || "").trim()
    );
    if (hasPositionInput) input = typed;
    else if (own) {
      input = {
        areaType: own.areaType,
        standFloor: displayStandFloor(own),
        blockRow: own.blockRow,
        blockCol: own.blockCol,
        rowNum: own.rowNum,
        seatNum: own.seatNum
      };
    } else {
      input = {
        ...typed,
        blockRow: String.fromCharCode(65 + Math.floor((venue.defaultGrid?.maxRows || 5) / 2)),
        blockCol: String(Math.ceil((venue.defaultGrid?.maxCols || 6) / 2)),
        rowNum: typed.areaType === "stand" ? "8" : "12",
        seatNum: String(Math.ceil((venue.defaultGrid?.avgSeatsPerRow || 20) / 2)),
        preview: true
      };
    }
  } else {
    const entered = Boolean(String(typed.blockRow || "").trim() || typed.rowNum || typed.seatNum);
    if (entered) input = typed;
    else if (own) {
      input = {
        areaType: own.areaType,
        standFloor: displayStandFloor(own),
        blockRow: own.blockRow,
        blockCol: own.blockCol,
        rowNum: own.rowNum,
        seatNum: own.seatNum
      };
    } else {
      input = {
        ...typed,
        blockRow: "C",
        blockCol: String(Math.ceil((venue.defaultGrid?.maxCols || 6) / 2)),
        rowNum: typed.areaType === "stand" ? "8" : "12",
        seatNum: "10",
        preview: true
      };
    }
  }
  let seatViewVenue = venue;
  let seatViewSection = null;
  if (useV2 && input.areaType === "stand" && venue.id === LALA_VENUE_ID) {
    const floor = input.standFloor || state.standFloor;
    const section = state.selectedSeatSection?.floor === floor
      ? state.selectedSeatSection
      : (LALA_STAND_LAYOUTS[floor] || []).find((item) =>
        item.block?.[0] === String(input.blockRow || "").toUpperCase() &&
        Number(item.block?.[1]) === Number(input.blockCol)
      );
    seatViewSection = section || null;
    if (section?.seats) {
      seatViewVenue = { ...venue, seatViewSeatRange: section.seats };
    }
  }
  seatView3d.show(seatViewVenue, state.event, input);
  updateSeatViewDebug(input, state.event, venue, seatViewVenue, seatViewSection);
}

function renderMap() {
  const event = state.event;
  const content = $("seat-map-content");
  if (!content) return;
  const venue = currentVenue();
  $("seat-event-meta").textContent = event
    ? `${event.artist || ""} · ${event.title || ""} · ${event.date || ""} · ${venue.name}`
    : `${venue.name} · 公演未選択（座席図を表示中）`;
  $("seat-report-count").textContent = event
    ? `報告 ${state.reports.length}件（キャパ約${venue.capacity.toLocaleString()}人）`
    : `キャパ約${venue.capacity.toLocaleString()}人 · 公演を選ぶと報告とマッチングが表示されます`;
  const activeAreas = enabledAreas();
  const areaSelect = $("seat-area-type");
  areaSelect.innerHTML = activeAreas.map((area) =>
    `<option value="${area}">${area === "arena" ? "アリーナ" : "スタンド"}</option>`
  ).join("");
  state.mapArea = activeAreas.includes(state.mapArea) ? state.mapArea : activeAreas[0] || "arena";
  areaSelect.value = state.mapArea;
  $("seat-report-submit").disabled = !event;
  $("seat-share-button").disabled = !event;
  const standFloorField = $("seat-floor-field");
  standFloorField?.classList.toggle("hidden", state.mapArea !== "stand");
  $("seat-stand-floor").innerHTML = venue.standSections.map((section) =>
    `<option value="${esc(section)}">${esc(section)}</option>`
  ).join("");
  if (venue.standSections.includes(state.standFloor)) $("seat-stand-floor").value = state.standFloor;
  else {
    state.standFloor = venue.standSections[0] || "";
    $("seat-stand-floor").value = state.standFloor;
  }
  updateSeatInputLimits();
  renderAreaTabs();
  renderStandTabs();
  if (state.mapArea === "stand") renderStandMap();
  else renderArenaMap();
  refreshSeatView3d();
  if (state.detail) showBlockDetail(state.detail);
  updateNearbyText();
}

function showBlockDetail(selection) {
  state.detail = selection;
  const box = $("seat-block-detail");
  if (!box) return;
  const venue = currentVenue();
  const selectedFloor = selection.areaType === "stand"
    ? displayStandFloor(selection) || selection.standFloor || state.standFloor
    : "";
  const grid = seatGridFor(venue, selection.areaType);
  const filtered = mapData().filter((report) => report.areaType === selection.areaType &&
    reportCellKey(report) === `${rowIndex(selection.blockRow, grid.maxRows)}:${Math.min(grid.maxCols, Math.max(1, Number(selection.blockCol) || 1))}` &&
    (selection.areaType !== "stand" || displayStandFloor(report) === selectedFloor));
  const vipCount = filtered.filter((report) => report.ticketTier === "vip").length;
  const vipPercent = filtered.length ? Math.round(vipCount / filtered.length * 100) : 0;
  const maxRow = Math.max(0, ...filtered.map((report) => Number(report.rowNum) || 0));
  const maxSeat = Math.max(0, ...filtered.map((report) => Number(report.seatNum) || 0));
  const nearbyCount = mapData().filter((report) => report.areaType === selection.areaType &&
    reportCellKey(report) &&
    Math.abs(rowIndex(report.blockRow, grid.maxRows) - rowIndex(selection.blockRow, grid.maxRows)) <= 1 &&
    Math.abs((Number(report.blockCol) || 1) - (Number(selection.blockCol) || 1)) <= 1 &&
    (selection.areaType !== "stand" || displayStandFloor(report) === selectedFloor)).length;
  const floor = selection.areaType === "stand" ? ` · ${esc(selectedFloor)}` : "";
  const vipBadge = filtered.length && vipPercent >= 40 ? `<p>👑 VIPエリア推定（VIP率 ${vipPercent}%）</p>` : "";
  box.classList.remove("hidden");
  box.innerHTML = `<h3>${selection.areaType === "stand" ? "スタンド" : "アリーナ"} ${esc(selection.blockRow)}${esc(selection.blockCol)} ブロック${floor}</h3>
    <p>最大列：${maxRow ? maxRow + "列" : "未報告"} / 最大席番号：${maxSeat || "未報告"}</p><p>報告：${filtered.length}件（VIP ${vipPercent}%）</p>
    ${vipBadge}<p>花道・センステ・トロッコ関連：${filtered.filter((report) => ["hanamichi_side", "center_stage_front", "torokko_side"].includes(report.adjacentFeature)).length}件</p>
    <p>近くの席の報告：${nearbyCount}件</p>`;
}

function updateNearbyText() {
  const target = $("seat-nearby-count");
  if (!target || !state.event) return;
  const own = mapData().find((report) => report.uid === state.user?.uid);
  if (!own) {
    target.textContent = "自分の座席を報告すると、同じブロック・近くの座席の報告者数を表示します。";
    return;
  }
  const venue = currentVenue();
  const grid = seatGridFor(venue, own.areaType);
  const nearby = mapData().filter((report) => report.areaType === own.areaType &&
    reportCellKey(report) &&
    Math.abs(rowIndex(report.blockRow, grid.maxRows) - rowIndex(own.blockRow, grid.maxRows)) <= 1 &&
    Math.abs((Number(report.blockCol) || 1) - (Number(own.blockCol) || 1)) <= 1 &&
    (own.areaType !== "stand" || displayStandFloor(report) === displayStandFloor(own))).length;
  target.textContent = `近くの席の報告：${nearby}件`;
}

function openLocalExchange() {
  if (typeof window.openVenueExchange !== "function") {
    notify("会場交換を開けませんでした。画面を再読み込みしてください。", "error");
    return;
  }
  window.openVenueExchange();
  window.setTimeout(() => window.setVenueExchangeTab?.("list"), 200);
}

function selectedEventChanged(eventId) {
  state.event = state.events.find((event) => event.id === eventId) || null;
  state.selectedSeatSection = null;
  if (state.event) {
    state.selectedVenueId = canonicalVenueId(state.event.venueId);
    $("seat-venue-select").value = state.selectedVenueId;
  }
  state.reports = [];
  state.reportByUid.clear();
  state.detail = null;
  state.reportUnsubscribe?.();
  state.reportUnsubscribe = null;
  if (state.event) {
    state.reportUnsubscribe = onSnapshot(collection(db, "live_events", state.event.id, "seat_reports"), (snapshot) => {
      state.reports = snapshot.docs.map((item) => ({ ...item.data(), uid: item.id }));
      state.reportByUid = new Map(state.reports.map((report) => [report.uid, report]));
      const own = state.reportByUid.get(state.user?.uid);
      if (own) {
        state.mapArea = own.areaType;
        state.standFloor = displayStandFloor(own) || state.standFloor;
        fillFormFromReport(own);
      }
      renderMap();
    }, (error) => {
      console.error("Live seat report subscription failed:", error);
      setStatus("座席報告を読み込めませんでした。アクセス権限または通信状態をご確認ください。");
    });
  }
  renderMap();
}

function renderEventOptions() {
  const selector = $("seat-event-select");
  const events = state.events.filter((event) => canonicalVenueId(event.venueId) === state.selectedVenueId);
  selector.innerHTML = events.length
    ? events.map((event) => `<option value="${esc(event.id)}">${esc(event.artist)} · ${esc(event.title)} · ${esc(event.date)}</option>`).join("")
    : `<option value="">${state.events.length ? "この会場の公演はありません。会場を切り替えてください" : "この会場の公演はまだ登録されていません"}</option>`;
  selector.disabled = !events.length;
  $("seat-report-submit").disabled = !events.length;
  $("seat-share-button").disabled = !events.length;
  if (events.length) {
    const selected = events.some((event) => event.id === state.event?.id) ? state.event.id : events[0].id;
    selector.value = selected;
    selectedEventChanged(selected);
  } else {
    state.event = null;
    state.reports = [];
    state.reportByUid.clear();
    state.reportUnsubscribe?.();
    state.reportUnsubscribe = null;
    renderMap();
  }
}

async function loadEvents() {
  try {
    const snapshot = await getDocs(collection(db, "live_events"));
    state.events = snapshot.docs.map((item) => ({ ...item.data(), id: item.id }))
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.id).localeCompare(String(b.id)));
    renderAdminEventList();
    if (state.initialized && $("seat-event-select")) {
      renderEventOptions();
      if (!state.events.length) setStatus(isAdmin()
        ? "公演がありません。会場プリセットを登録するとサンプル公演も作成されます。"
        : "公演データがまだありません。管理者による公演登録後にご利用いただけます。");
    }
  } catch (error) {
    console.error("Live events could not be loaded:", error);
    renderAdminEventList("公演一覧を読み込めませんでした。通信状態をご確認ください。");
    setStatus("公演一覧を読み込めませんでした。通信状態をご確認ください。");
  }
}

function venueLabel(venueId) {
  const id = canonicalVenueId(venueId);
  return state.venues.get(id)?.name || VENUE_PRESETS.find((venue) => venue.id === id)?.name || id || "会場未設定";
}

function renderAdminEventList(message) {
  const list = $("seat-admin-event-list");
  if (!list) return;
  if (message) {
    list.innerHTML = `<p class="text-[11px] text-gray-500">${esc(message)}</p>`;
    return;
  }
  if (!state.events.length) {
    list.innerHTML = `<p class="text-[11px] text-gray-500">登録済みの公演はありません。</p>`;
    return;
  }
  list.innerHTML = state.events.map((event) => `<div class="flex items-start justify-between gap-2 rounded-xl border border-purple-100 bg-white/80 p-2">
      <div class="min-w-0">
        <p class="break-words text-xs font-bold text-gray-900">${esc(event.artist || "アーティスト未設定")} · ${esc(event.title || "無題")}</p>
        <p class="mt-0.5 text-[11px] text-gray-500">${esc(event.date || "日付未設定")} · ${esc(venueLabel(event.venueId))}</p>
      </div>
      <button type="button" class="shrink-0 rounded-full bg-red-500 px-3 py-1.5 text-[11px] font-bold text-white" data-seat-delete="${esc(event.id)}">削除</button>
    </div>`).join("");
}

async function deleteEvent(eventId) {
  if (!isAdmin()) throw new Error("管理者のみ公演を削除できます。");
  if (!eventId || !/^[a-zA-Z0-9_-]{1,120}$/.test(eventId)) throw new Error("公演IDが不正です。");
  const event = state.events.find((item) => item.id === eventId);
  const label = event ? `${event.artist || ""}「${event.title || "無題"}」` : "この公演";
  if (!window.confirm(`${label}を削除しますか？\n座席の報告も削除され、元に戻せません。`)) return false;
  const reports = await getDocs(collection(db, "live_events", eventId, "seat_reports"));
  let batch = writeBatch(db);
  let pending = 0;
  const commitIfNeeded = async (force) => {
    if (!pending && !force) return;
    if (!pending) return;
    await batch.commit();
    batch = writeBatch(db);
    pending = 0;
  };
  for (const item of reports.docs) {
    batch.delete(item.ref);
    pending++;
    if (pending >= 400) await commitIfNeeded(true);
  }
  batch.delete(doc(db, "live_events", eventId));
  pending++;
  await batch.commit();
  if (state.event?.id === eventId) {
    state.reportUnsubscribe?.();
    state.reportUnsubscribe = null;
    state.event = null;
    state.reports = [];
    state.reportByUid.clear();
  }
  await loadEvents();
  notify("公演を削除しました。", "success");
  return true;
}

function listenToVenues() {
  if (state.venueUnsubscribe) return;
  state.venueUnsubscribe = onSnapshot(collection(db, "venues"), (snapshot) => {
    snapshot.docs.forEach((item) => {
      const venue = sanitizeVenue(item.id, item.data());
      if (venue) state.venues.set(venue.id, venue);
    });
    if (state.event) renderMap();
  }, (error) => {
    console.error("Venue preset synchronization failed:", error);
    setStatus("会場マスタを同期できませんでした。組み込みプリセットを表示します。");
  });
}

async function seedInitialData() {
  if (!isAdmin()) throw new Error("管理者のみ会場プリセットを登録できます。");
  const venueSnapshots = await getDocs(collection(db, "venues"));
  const existingVenueIds = new Set(venueSnapshots.docs.map((item) => item.id));
  await Promise.all(VENUE_PRESETS.filter((venue) => !existingVenueIds.has(venue.id)).map((venue) => {
    const { id, ...data } = venue;
    return setDoc(doc(db, "venues", id), data);
  }));
  const events = await getDocs(collection(db, "live_events"));
  if (!events.empty) return;
  await setDoc(doc(db, "live_events", DEFAULT_EVENT_ID), {
    artist: "ILLIT",
    title: "ILLIT LIVE 'PRESS START' ENCORE",
    venueId: LALA_VENUE_ID,
    date: "2026-12-13",
    stagePattern: "end_stage",
    enabledAreas: ["arena", "stand"],
    reportCount: 0
  });
}

async function createEvent() {
  if (!isAdmin()) throw new Error("管理者のみ公演を作成できます。");
  const artist = $("seat-new-artist").value.trim();
  const title = $("seat-new-title").value.trim();
  const date = $("seat-new-date").value;
  const venueId = $("seat-new-venue").value;
  const stagePattern = $("seat-new-stage").value;
  const enabled = [
    $("seat-create-arena-enabled").checked ? "arena" : "",
    $("seat-create-stand-enabled").checked ? "stand" : ""
  ].filter(Boolean);
  if (!artist || !title || !date || !VENUE_PRESETS.some((venue) => venue.id === venueId)) {
    throw new Error("アーティスト、公演名、公演日、会場を入力してください。");
  }
  if (!enabled.length) throw new Error("有効にするエリアを1つ以上選択してください。");
  if (!["end_stage", "center_stage_hanamichi"].includes(stagePattern)) throw new Error("ステージ配置を選択してください。");
  const baseId = `${artist}-${date}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "live-event";
  const id = `${baseId}-${Date.now().toString(36)}`;
  await setDoc(doc(db, "live_events", id), {
    artist, title, venueId, date, stagePattern, enabledAreas: enabled, reportCount: 0,
    createdAt: serverTimestamp()
  });
  state.selectedVenueId = canonicalVenueId(venueId);
  const venueSelect = $("seat-venue-select");
  if (venueSelect && [...venueSelect.options].some((option) => option.value === state.selectedVenueId)) {
    venueSelect.value = state.selectedVenueId;
  }
  state.selectedSeatSection = null;
  await loadEvents();
  if (state.initialized && $("seat-event-select")) {
    $("seat-event-select").value = id;
    selectedEventChanged(id);
  }
  notify("公演を作成しました。下の一覧から削除できます。", "success");
}

function fillFormFromReport(report) {
  const floor = displayStandFloor(report);
  const sections = currentVenue().id === LALA_VENUE_ID ? LALA_STAND_LAYOUTS[floor] || [] : [];
  const section = report.areaType === "stand"
    ? sections.find((item) => item.label === report.gateOrSection) ||
      sections.find((item) => item.seats &&
        Number(report.seatNum) >= item.seats[0] && Number(report.seatNum) <= item.seats[1] &&
        Number(report.rowNum) >= item.rows[0] && Number(report.rowNum) <= item.rows[1])
    : null;
  $("seat-area-type").value = report.areaType || "arena";
  $("seat-block-row").value = report.blockRow || "";
  $("seat-block-col").value = report.blockCol || 1;
  $("seat-row-num").value = report.rowNum || "";
  $("seat-number").value = report.seatNum || "";
  $("seat-stand-floor").value = floor;
  $("seat-gate").value = section?.label || report.gateOrSection || "";
  state.selectedSeatSection = section ? { ...section, floor } : null;
  $("seat-ticket-tier").value = report.ticketTier || "general";
  $("seat-adjacent-feature").value = report.adjacentFeature || "none";
  $("seat-floor-field").classList.toggle("hidden", report.areaType !== "stand");
  updateSeatInputLimits();
}

function reportFromForm() {
  const venue = currentVenue();
  const areaType = $("seat-area-type").value;
  const blockRow = $("seat-block-row").value.trim().toUpperCase();
  const blockCol = Number($("seat-block-col").value);
  const rowNum = Number($("seat-row-num").value);
  const seatNum = Number($("seat-number").value);
  if (!state.event) throw new Error("公演を選択してください。");
  const grid = seatGridFor(venue, areaType);
  if (!/^[A-G1-7]$/.test(blockRow) || rowIndex(blockRow, grid.maxRows) >= grid.maxRows) {
    throw new Error(`縦ブロックは A〜${String.fromCharCode(64 + grid.maxRows)} または 1〜${grid.maxRows} で入力してください。`);
  }
  if (!Number.isInteger(blockCol) || blockCol < 1 || blockCol > grid.maxCols) {
    throw new Error(`横ブロック番号は1〜${grid.maxCols}で入力してください。`);
  }
  if (!["arena", "stand"].includes(areaType)) throw new Error("エリアを選択してください。");
  if (!enabledAreas().includes(areaType)) throw new Error("この公演では選択したエリアが無効です。");
  const isLalaArena = areaType === "arena" && venue.id === LALA_VENUE_ID;
  const arenaSection = isLalaArena ? getLalaArenaSection(blockRow, blockCol) : null;
  if (isLalaArena && !arenaSection) {
    throw new Error("座席マップで座席のあるアリーナ区画（A1〜A3・A5〜A7、B1〜B7、C1〜C3・C6〜C7）を選択してください。");
  }
  const maxRowNum = arenaSection?.rowCount || 300;
  const maxSeatNum = arenaSection?.seatsPerRow || 1000;
  if (!Number.isInteger(rowNum) || rowNum < 1 || rowNum > maxRowNum) {
    throw new Error(`列番号は1〜${maxRowNum}の整数で入力してください。`);
  }
  if (!Number.isInteger(seatNum) || seatNum < 1 || seatNum > maxSeatNum) {
    throw new Error(`席番号は1〜${maxSeatNum}の整数で入力してください。`);
  }
  const standFloor = areaType === "stand" ? $("seat-stand-floor").value : "";
  if (areaType === "stand" && !venue.standSections.includes(standFloor)) throw new Error("会場のスタンド階を選択してください。");
  if (areaType === "stand" && venue.id === LALA_VENUE_ID) {
    const sections = LALA_STAND_LAYOUTS[standFloor] || [];
    const gateOrSection = $("seat-gate").value;
    const selected = state.selectedSeatSection?.floor === standFloor &&
      state.selectedSeatSection?.label === gateOrSection
      ? state.selectedSeatSection
      : sections.find((section) => section.seats &&
        seatNum >= section.seats[0] && seatNum <= section.seats[1] &&
        rowNum >= section.rows[0] && rowNum <= section.rows[1]);
    if (!selected) {
      throw new Error("座席マップで該当セクションを選択し、列・席番号を確認してください。");
    }
    if (selected.seats && (seatNum < selected.seats[0] || seatNum > selected.seats[1])) {
      throw new Error(`席番号は ${selected.seats[0]}〜${selected.seats[1]}番の範囲で入力してください。`);
    }
    if (selected.rows && (rowNum < selected.rows[0] || rowNum > selected.rows[1])) {
      throw new Error(`列番号は ${selected.rows[0]}〜${selected.rows[1]}列の範囲で入力してください。`);
    }
    state.selectedSeatSection = selected;
    $("seat-gate").value = selected.label;
  }
  const ticketTier = $("seat-ticket-tier").value;
  const adjacentFeature = $("seat-adjacent-feature").value;
  if (!Object.prototype.hasOwnProperty.call(TIER_LABELS, ticketTier) ||
      !Object.prototype.hasOwnProperty.call(FEATURE_LABELS, adjacentFeature)) {
    throw new Error("席種または周辺メモを選択し直してください。");
  }
  return {
    areaType, blockRow, blockCol, standFloor: areaType === "stand" ? storedStandFloor(standFloor) : "",
    gateOrSection: $("seat-gate").value.trim().slice(0, 32),
    rowNum, seatNum, ticketTier, adjacentFeature,
    updatedAt: serverTimestamp()
  };
}

async function saveSeatReport(report, eventId = state.event?.id) {
  if (!state.user?.uid) throw new Error("座席報告を送信するにはログインが必要です。");
  if (!eventId || !/^[a-zA-Z0-9_-]{1,120}$/.test(eventId)) throw new Error("公演IDが不正です。");
  const eventRef = doc(db, "live_events", eventId);
  const reportRef = doc(db, "live_events", eventId, "seat_reports", state.user.uid);
  await runTransaction(db, async (transaction) => {
    const [eventSnapshot, reportSnapshot] = await Promise.all([
      transaction.get(eventRef), transaction.get(reportRef)
    ]);
    if (!eventSnapshot.exists()) throw new Error("公演が削除されたため、報告を保存できません。");
    const isFirstReport = !reportSnapshot.exists();
    transaction.set(reportRef, report);
    if (isFirstReport) transaction.update(eventRef, {
      reportCount: increment(1),
      updatedAt: serverTimestamp()
    });
  });
  try {
    const { data } = await claimSeatReportBonus({ eventId });
    if (data?.awarded) {
      const balance = $("points-balance");
      const modalBalance = $("points-modal-balance");
      if (balance) balance.textContent = String(data.totalPoints);
      if (modalBalance) modalBalance.textContent = String(data.totalPoints);
      notify(`座席報告を保存しました。初回報告ボーナス +${data.points}pt`, "success");
    } else {
      notify("座席報告を保存しました。", "success");
    }
  } catch (error) {
    console.error("Seat report reward could not be claimed:", error);
    notify("座席報告は保存しましたが、初回ポイントの付与を確認できませんでした。", "info");
  }
}

function restoreDraftIfAvailable() {
  let draft;
  try { draft = JSON.parse(localStorage.getItem(GUEST_DRAFT_KEY) || ""); }
  catch (error) {
    console.error("Guest seat report draft could not be read:", error);
    return;
  }
  if (!draft?.eventId || !draft?.report) return;
  const eventExists = state.events.some((event) => event.id === draft.eventId);
  if (!eventExists) {
    setReportMessage("以前の座席報告の下書きがありますが、公演データが見つかりません。", "error");
    return;
  }
  const draftEvent = state.events.find((event) => event.id === draft.eventId);
  state.selectedVenueId = canonicalVenueId(draftEvent?.venueId);
  $("seat-venue-select").value = state.selectedVenueId;
  renderEventOptions();
  $("seat-event-select").value = draft.eventId;
  selectedEventChanged(draft.eventId);
  fillFormFromReport(draft.report);
  if (state.user?.uid) {
    setReportMessage("保存済みの座席報告を送信しています…");
    void submitReport(draft.report, draft.eventId);
  } else {
    setReportMessage("端末に保存した報告があります。ログイン後に再度「報告」を押すと送信されます。");
  }
}

async function submitReport(reportOverride, eventId) {
  if (!state.event && !eventId) {
    setReportMessage("先に公演を選択してください。", "error");
    return;
  }
  if (!state.user?.uid) {
    const report = reportOverride || reportFromForm();
    const selectedEventId = eventId || state.event.id;
    localStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify({
      eventId: selectedEventId,
      report: { ...report, updatedAt: null },
      savedAt: Date.now()
    }));
    setReportMessage("座席を端末に保存しました。報告を公開するにはログインしてください。");
    window.openAuthChoiceModal?.();
    return;
  }
  const report = { ...(reportOverride || reportFromForm()), updatedAt: serverTimestamp() };
  const selectedEventId = eventId || state.event.id;
  const button = $("seat-report-submit");
  button.disabled = true;
  setReportMessage("座席報告を保存しています…");
  const previous = state.reportByUid.get(state.user.uid);
  const optimistic = { ...report, uid: state.user.uid };
  if (selectedEventId === state.event?.id) {
    state.reportByUid.set(state.user.uid, optimistic);
    state.reports = [...state.reportByUid.values()];
    state.mapArea = report.areaType;
    state.standFloor = state.selectedSeatSection?.floor || displayStandFloor(report) || state.standFloor;
    state.detail = report;
    renderMap();
    focusOwnPin();
  }
  try {
    await saveSeatReport(report, selectedEventId);
    localStorage.removeItem(GUEST_DRAFT_KEY);
    setReportMessage("報告を保存しました。ピンクの📍があなたの席です。", "success");
    if (state.event?.id === selectedEventId) {
      state.detail = report;
      renderMap();
    }
  } catch (error) {
    console.error("Seat report could not be saved:", error);
    if (previous) state.reportByUid.set(state.user.uid, previous);
    else state.reportByUid.delete(state.user.uid);
    state.reports = [...state.reportByUid.values()];
    renderMap();
    setReportMessage(error?.message || "報告を保存できませんでした。入力内容や通信状態をご確認ください。", "error");
  } finally {
    button.disabled = false;
  }
}

function mapPointerDown(event) {
  if (!event.isPrimary && event.pointerType !== "touch") return;
  state.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (state.activePointers.size === 1) {
    state.dragStart = {
      x: event.clientX, y: event.clientY,
      panX: state.panX, panY: state.panY, moved: false
    };
  } else if (state.activePointers.size === 2) {
    const points = [...state.activePointers.values()];
    state.dragStart = {
      pinch: true, distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
      zoom: state.zoom
    };
  }
}

function mapPointerMove(event) {
  if (!state.activePointers.has(event.pointerId)) return;
  state.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (state.activePointers.size >= 2 && state.dragStart?.pinch) {
    const points = [...state.activePointers.values()];
    const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    state.zoom = Math.min(2.6, Math.max(.72, state.dragStart.zoom * distance / Math.max(1, state.dragStart.distance)));
    $("seat-map-content").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    event.preventDefault();
    return;
  }
  if (!state.dragStart || state.dragStart.pinch) return;
  const dx = event.clientX - state.dragStart.x, dy = event.clientY - state.dragStart.y;
  if (Math.abs(dx) + Math.abs(dy) > 5) state.dragStart.moved = true;
  if (state.dragStart.moved) {
    state.panX = state.dragStart.panX + dx;
    state.panY = state.dragStart.panY + dy;
    $("seat-map-content").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    event.preventDefault();
  }
}

function mapPointerUp(event) {
  state.activePointers.delete(event.pointerId);
  if (!state.activePointers.size) state.dragStart = null;
  else if (state.activePointers.size === 1) {
    const point = [...state.activePointers.values()][0];
    state.dragStart = { x: point.x, y: point.y, panX: state.panX, panY: state.panY, moved: true };
  }
}

function changeZoom(delta) {
  state.zoom = Math.min(2.6, Math.max(.72, state.zoom + delta));
  $("seat-map-content").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
}

function focusOwnPin() {
  const viewport = $("seat-map-viewport");
  const content = $("seat-map-content");
  state.zoom = 1.18;
  content.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  const pin = content.querySelector("#seat-map-own-pin");
  if (pin) {
    const pinRect = pin.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    state.panX += viewportRect.left + viewportRect.width / 2 - (pinRect.left + pinRect.width / 2);
    state.panY += viewportRect.top + viewportRect.height / 2 - (pinRect.top + pinRect.height / 2);
    content.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  }
  viewport.scrollIntoView({ behavior: "smooth", block: "center" });
}

function createShareCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を作成できませんでした。");
  const venue = currentVenue();
  const event = state.event;
  const { maxCols, maxRows } = venue.defaultGrid;
  const top = 320, cellWidth = 110, cellHeight = 72, gap = 9;
  const mapWidth = maxCols * cellWidth + (maxCols - 1) * gap;
  const mapLeft = (canvas.width - mapWidth) / 2;
  const blocks = aggregateArenaReports().blocks;
  const own = mapData().find((report) => report.uid && report.uid === state.user?.uid);
  const ownInArena = own?.areaType === "arena";
  let ownPinPosition = null;
  const drawRoundRect = (x, y, width, height, radius) => {
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, width, height, radius);
    } else {
      const r = Math.min(radius, width / 2, height / 2);
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + width - r, y);
      ctx.quadraticCurveTo(x + width, y, x + width, y + r);
      ctx.lineTo(x + width, y + height - r);
      ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
      ctx.lineTo(x + r, y + height);
      ctx.quadraticCurveTo(x, y + height, x, y + height - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
    }
    ctx.fill();
  };
  const centerStage = event.stagePattern === "center_stage_hanamichi";
  const stageY = centerStage ? top + Math.floor(maxRows / 2) * (cellHeight + gap) - 15 : top - 75;
  const stageWidth = centerStage ? 170 : mapWidth * .5;
  const stageX = centerStage ? canvas.width / 2 - stageWidth / 2 : mapLeft + mapWidth * .25;
  ctx.fillStyle = "#fff8fc";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#251b29";
  ctx.font = "900 48px system-ui, sans-serif";
  ctx.fillText(event.artist || "K-POP LIVE", 74, 100, 930);
  ctx.font = "800 35px system-ui, sans-serif";
  ctx.fillText(event.title || "予想座席マップ", 74, 158, 930);
  ctx.fillStyle = "#806b80";
  ctx.font = "600 26px system-ui, sans-serif";
  ctx.fillText(`${event.date || ""}  ·  ${venue.name}`, 74, 207, 930);
  ctx.fillStyle = "#3a2a3e";
  drawRoundRect(74, 235, 932, 57, 20);
  ctx.fillStyle = "#fff";
  ctx.font = "800 25px system-ui, sans-serif";
  ctx.fillText(`報告 ${state.reports.length}件から予想`, 100, 273);
  ctx.fillStyle = "#322637";
  drawRoundRect(stageX, stageY, stageWidth, 48, 18);
  ctx.fillStyle = "#fff";
  ctx.font = "800 22px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(event.stagePattern === "center_stage_hanamichi" ? "CENTER STAGE" : "MAIN STAGE", canvas.width / 2, stageY + 31);
  ctx.textAlign = "left";
  for (let row = 0; row < maxRows; row += 1) {
    for (let col = 0; col < maxCols; col += 1) {
      const aggregate = blocks.get(`${row}:${col + 1}`);
      const x = mapLeft + col * (cellWidth + gap);
      const y = top + row * (cellHeight + gap);
      ctx.fillStyle = aggregate ? blockColor(aggregate.count) : "#ded9e0";
      drawRoundRect(x, y, cellWidth, cellHeight, 13);
      ctx.fillStyle = "#36263a";
      ctx.font = "800 24px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${String.fromCharCode(65 + row)}${col + 1}${aggregate?.count && aggregate.vip / aggregate.count >= .4 ? " 👑" : ""}`, x + cellWidth / 2, y + 29);
      ctx.fillStyle = "#655668";
      ctx.font = "600 17px system-ui, sans-serif";
      ctx.fillText(aggregate ? `${aggregate.count}件報告` : "予想", x + cellWidth / 2, y + 53);
      if (ownInArena && own.blockCol === col + 1 && rowIndex(own.blockRow, maxRows) === row) {
        const pinX = x + cellWidth * Math.min(.9, Math.max(.1, (Number(own.seatNum) || venue.defaultGrid.avgSeatsPerRow / 2) / venue.defaultGrid.avgSeatsPerRow));
        const pinY = y + cellHeight * (1 - Math.min(.9, Math.max(.1, (Number(own.rowNum) || venue.defaultGrid.avgRowsPerBlock / 2) / venue.defaultGrid.avgRowsPerBlock)));
        ownPinPosition = { x: pinX, y: pinY };
        ctx.fillStyle = "#e11d75";
        ctx.beginPath();
        ctx.arc(pinX, pinY, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = "#be185d";
        ctx.font = "800 17px system-ui, sans-serif";
        ctx.fillText("📍あなたの席", pinX + 16, pinY - 5);
      }
    }
  }
  if (centerStage) {
    ctx.strokeStyle = "#ec4899";
    ctx.lineWidth = 5;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2, stageY + 48);
    ctx.lineTo(canvas.width / 2, top + maxRows * (cellHeight + gap) - 8);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#322637";
    drawRoundRect(stageX, stageY, stageWidth, 48, 18);
    ctx.fillStyle = "#fff";
    ctx.font = "800 22px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("CENTER STAGE", canvas.width / 2, stageY + 31);
  }
  if (centerStage && ownInArena && ownPinPosition) {
    ctx.fillStyle = "#e11d75";
    ctx.beginPath();
    ctx.arc(ownPinPosition.x, ownPinPosition.y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = "#be185d";
    ctx.font = "800 17px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("📍あなたの席", ownPinPosition.x + 26, ownPinPosition.y - 5);
  }
  const standReports = mapData().filter((report) => report.areaType === "stand");
  if (standReports.length || own?.areaType === "stand") {
    const ringY = 1070;
    ctx.strokeStyle = "#d5c6db";
    ctx.lineWidth = 28;
    ctx.beginPath();
    ctx.ellipse(canvas.width / 2, ringY, 345, 90, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#f3e8f4";
    ctx.beginPath();
    ctx.ellipse(canvas.width / 2, ringY, 215, 54, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#5b4860";
    ctx.font = "800 18px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("STAND", canvas.width / 2, ringY + 6);
    standReports.forEach((report, index) => {
      const angle = -Math.PI + ((index + .5) / Math.max(1, standReports.length)) * Math.PI * 2;
      const x = canvas.width / 2 + Math.cos(angle) * 345;
      const y = ringY + Math.sin(angle) * 90;
      ctx.fillStyle = report.uid === state.user?.uid ? "#e11d75" : "#b84d88";
      ctx.beginPath();
      ctx.arc(x, y, report.uid === state.user?.uid ? 13 : 7, 0, Math.PI * 2);
      ctx.fill();
      if (report.uid === state.user?.uid) {
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = "#be185d";
        ctx.font = "800 18px system-ui, sans-serif";
        ctx.fillText(`📍 ${displayStandFloor(report)} ${report.blockRow}${report.blockCol}`, x, y - 18);
      }
    });
  }
  ctx.textAlign = "left";
  ctx.fillStyle = "#735f76";
  ctx.font = "600 19px system-ui, sans-serif";
  ctx.fillText("みんなの座席報告から作成した予想マップです", 76, 1218);
  ctx.fillStyle = "#d63384";
  ctx.font = "900 30px system-ui, sans-serif";
  ctx.fillText("mybias.jp", 76, 1285);
  ctx.fillStyle = "#837788";
  ctx.font = "600 17px system-ui, sans-serif";
  ctx.fillText("※実際の座席配置・ステージ構成とは異なる場合があります", 260, 1285, 740);
  return canvas;
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("画像ファイルを作成できませんでした。")), "image/png");
      return;
    }
    try {
      const dataUrl = canvas.toDataURL("image/png");
      const binary = atob(dataUrl.split(",")[1]);
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      resolve(new Blob([bytes], { type: "image/png" }));
    } catch (error) {
      reject(error);
    }
  });
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;opacity:0;left:-9999px";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("投稿文面をコピーできませんでした。");
}

async function shareSeatCard() {
  if (!state.event) {
    notify("公演を選択してください。", "error");
    return;
  }
  const button = $("seat-share-button");
  button.disabled = true;
  try {
    const canvas = createShareCanvas();
    const blob = await canvasBlob(canvas);
    const file = new File([blob], "mybias-seat-map.png", { type: "image/png" });
    const tag = `#${String(state.event.artist || "KPOP").replace(/\s+/g, "")}`;
    const caption = `${state.event.artist}「${state.event.title}」予想座席マップ🎤\n現在${state.reports.length}人の報告から生成！\n${tag} #MyBias #予想座席マップ\nhttps://mybias.jp/`;
    const copyPromise = copyText(caption);
    const sharePromise = navigator.share && navigator.canShare?.({ files: [file] })
      ? navigator.share({ files: [file], title: `${state.event.artist} 予想座席マップ`, text: caption })
      : Promise.resolve().then(() => {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "mybias-seat-map.png";
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      });
    const [copyResult, shareResult] = await Promise.allSettled([copyPromise, sharePromise]);
    if (shareResult.status === "rejected" && shareResult.reason?.name !== "AbortError") {
      throw shareResult.reason;
    }
    if (copyResult.status === "rejected") throw copyResult.reason;
    notify("予想座席カードを保存・共有し、X用文面をコピーしました。", "success");
  } catch (error) {
    console.error("Seat map share card could not be created:", error);
    notify(error?.message || "画像の作成・共有に失敗しました。", "error");
  } finally {
    button.disabled = false;
  }
}

function bindSeatAdmin() {
  if (state.adminBound || !$("seat-admin-tools")) return;
  state.adminBound = true;
  const dateInput = $("seat-new-date");
  if (dateInput && !dateInput.value) dateInput.value = new Date().toISOString().slice(0, 10);
  const newVenue = $("seat-new-venue");
  if (newVenue && newVenue.options.length < VENUE_PRESETS.length) {
    const current = newVenue.value;
    newVenue.innerHTML = VENUE_PRESETS.map((venue) =>
      `<option value="${venue.id}">${esc(venue.name)}</option>`
    ).join("");
    newVenue.value = VENUE_PRESETS.some((venue) => venue.id === current) ? current : LALA_VENUE_ID;
  }
  $("seat-seed-button")?.addEventListener("click", async () => {
    const button = $("seat-seed-button");
    button.disabled = true;
    try {
      await seedInitialData();
      await loadEvents();
      notify("会場プリセットを同期しました。", "success");
    } catch (error) {
      console.error("Venue preset seeding failed:", error);
      notify(error?.message || "会場プリセットを登録できませんでした。", "error");
    } finally { button.disabled = false; }
  });
  $("seat-create-event")?.addEventListener("click", async () => {
    const button = $("seat-create-event");
    button.disabled = true;
    try { await createEvent(); }
    catch (error) {
      console.error("Live event creation failed:", error);
      notify(error?.message || "公演を作成できませんでした。", "error");
    } finally { button.disabled = false; }
  });
  $("seat-admin-event-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-seat-delete]");
    if (!button || button.disabled) return;
    button.disabled = true;
    void deleteEvent(button.getAttribute("data-seat-delete")).catch((error) => {
      console.error("Live event deletion failed:", error);
      notify(error?.message || "公演を削除できませんでした。", "error");
    }).finally(() => {
      if (button.isConnected) button.disabled = false;
    });
  });
}

window.reloadSeatAdminEvents = function reloadSeatAdminEvents() {
  if (!isAdmin()) return;
  bindSeatAdmin();
  return loadEvents();
};

async function initLiveSeatMap() {
  if (state.initialized) return;
  state.initialized = true;
  bindSeatAdmin();
  listenToVenues();
  $("seat-event-select").addEventListener("change", (event) => selectedEventChanged(event.target.value));
  $("seat-venue-select").addEventListener("change", (event) => {
    state.selectedVenueId = canonicalVenueId(event.target.value);
    state.selectedSeatSection = null;
    state.standFloor = "";
    renderEventOptions();
  });
  $("seat-area-type").addEventListener("change", (event) => {
    state.mapArea = event.target.value;
    state.selectedSeatSection = null;
    $("seat-floor-field").classList.toggle("hidden", event.target.value !== "stand");
    if (event.target.value === "stand") {
      state.standFloor = currentVenue().standSections[0] || "";
      renderMap();
    } else renderMap();
  });
  $("seat-stand-floor").addEventListener("change", (event) => {
    state.standFloor = event.target.value;
    state.selectedSeatSection = null;
    renderMap();
  });
  $("seat-report-submit").addEventListener("click", () => {
    void submitReport().catch((error) => {
      setReportMessage(error?.message || "入力内容を確認してください。", "error");
    });
  });
  updateSeatViewProfileLabels();
  $("seat-view3d-open")?.addEventListener("click", openSeatView3d);
  $("seat-view3d-close")?.addEventListener("click", () => closeSeatView3d());
  $("seat-view3d-seat")?.addEventListener("click", () => seatView3d?.setMode("seat"));
  $("seat-view3d-bird")?.addEventListener("click", () => seatView3d?.setMode("bird"));
  ["seat-view-height", "seat-view-front-height", "seat-view-standing", "seat-view-front-standing"].forEach((id) => {
    $(id)?.addEventListener("input", () => {
      updateSeatViewProfileLabels();
      refreshSeatView3d();
    });
    $(id)?.addEventListener("change", () => {
      updateSeatViewProfileLabels();
      refreshSeatView3d();
    });
  });
  ["seat-block-row", "seat-block-col", "seat-row-num", "seat-number", "seat-stand-floor"].forEach((id) => {
    $(id)?.addEventListener("input", () => {
      if (id === "seat-block-row" || id === "seat-block-col") updateSeatInputLimits();
      refreshSeatView3d();
    });
    $(id)?.addEventListener("change", () => {
      if (id === "seat-block-row" || id === "seat-block-col") updateSeatInputLimits();
      refreshSeatView3d();
    });
  });
  $("seat-share-button").addEventListener("click", () => void shareSeatCard());
  $("seat-zoom-in").addEventListener("click", () => changeZoom(.2));
  $("seat-zoom-out").addEventListener("click", () => changeZoom(-.2));
  $("seat-zoom-reset").addEventListener("click", () => {
    state.zoom = 1; state.panX = 0; state.panY = 0;
    $("seat-map-content").style.transform = "";
  });
  const viewport = $("seat-map-viewport");
  viewport.addEventListener("pointerdown", mapPointerDown);
  viewport.addEventListener("pointermove", mapPointerMove);
  viewport.addEventListener("pointerup", mapPointerUp);
  viewport.addEventListener("pointercancel", mapPointerUp);
  const venueOptions = VENUE_PRESETS.map((venue) =>
    `<option value="${venue.id}">${esc(venue.name)}</option>`
  ).join("");
  $("seat-venue-select").innerHTML = venueOptions;
  $("seat-venue-select").value = state.selectedVenueId;
  $("seat-admin-tools")?.classList.toggle("hidden", !isAdmin());
  state.standFloor = VENUE_PRESETS[0].standSections[0];
  if (isAdmin()) {
    try { await seedInitialData(); }
    catch (error) {
      console.error("Initial live event bootstrap failed:", error);
      setStatus("初期公演を自動登録できませんでした。管理者の登録ボタンから再試行できます。");
    }
  }
  await loadEvents();
  restoreDraftIfAvailable();
}

window.openLiveSeatMap = function openLiveSeatMap() {
  const overlay = $("live-seat-map");
  if (!overlay) return;
  state.bodyOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  overlay.classList.remove("hidden");
  openSeatView3d();
  void initLiveSeatMap();
};

window.closeLiveSeatMap = function closeLiveSeatMap() {
  closeSeatView3d();
  $("live-seat-map")?.classList.add("hidden");
  document.body.style.overflow = state.bodyOverflow;
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
  seatView3d?.stop();
};

document.addEventListener("fullscreenchange", () => {
  const card = $("seat-view3d-card");
  if (seatViewNativeFullscreen && seatView3dOpen && document.fullscreenElement !== card) {
    closeSeatView3d(false);
  }
});

onAuthStateChanged(auth, (user) => {
  const previousUid = state.user?.uid;
  state.user = user;
  $("seat-admin-tools")?.classList.toggle("hidden", !isAdmin());
  if (isAdmin()) {
    bindSeatAdmin();
    void loadEvents().catch((error) => {
      console.error("Admin seat events could not be loaded:", error);
    });
  }
  if (state.initialized && previousUid !== user?.uid) {
    if (isAdmin() && !state.events.length) {
      void seedInitialData().then(loadEvents).catch((error) => {
        console.error("Admin initial data bootstrap failed:", error);
        setStatus("初期公演の登録に失敗しました。");
      });
    }
    if (user?.uid) restoreDraftIfAvailable();
    renderMap();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("live-seat-map")?.classList.contains("hidden")) {
    if (seatView3dOpen) {
      closeSeatView3d();
      return;
    }
    window.closeLiveSeatMap();
  }
});

bindSeatAdmin();
