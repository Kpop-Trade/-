import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection, doc, getDocs, getFirestore, increment, onSnapshot,
  runTransaction, serverTimestamp, setDoc
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";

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
const VENUE_PRESETS = [
  {
    id: "lala_arena_tokyobay", name: "LaLa arena TOKYO-BAY", capacity: 10000,
    arenaShape: "vertical_rectangle", defaultGrid: { maxCols: 6, maxRows: 5, avgRowsPerBlock: 16, avgSeatsPerRow: 20 },
    standSections: ["2階スタンド", "3階スタンド", "4階スタンド"],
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
  standFloor: "", detail: null, zoom: 1, panX: 0, panY: 0,
  reportUnsubscribe: null, venueUnsubscribe: null,
  initialized: false, bodyOverflow: "", activePointers: new Map(), dragStart: null
};
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const isAdmin = () => !!state.user && ADMIN_UIDS.includes(state.user.uid);
const currentVenue = () => state.venues.get(state.event?.venueId) ||
  VENUE_PRESETS.find((venue) => venue.id === state.event?.venueId) || VENUE_PRESETS[0];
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
  const preset = VENUE_PRESETS.find((venue) => venue.id === id);
  if (!preset) return null;
  const grid = data.defaultGrid || {};
  const shape = ["vertical_rectangle", "wide_rectangle", "fan_shape"].includes(data.arenaShape)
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
    standSections: Array.isArray(data.standSections) && data.standSections.length
      ? data.standSections.filter((name) => typeof name === "string").slice(0, 12) : preset.standSections,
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

function reportCellKey(report) {
  const venue = currentVenue();
  return `${rowIndex(report.blockRow, venue.defaultGrid.maxRows)}:${Math.min(venue.defaultGrid.maxCols, Math.max(1, Number(report.blockCol) || 1))}`;
}

function aggregateArenaReports() {
  const venue = currentVenue();
  const blocks = new Map();
  for (const report of mapData().filter((item) => item.areaType === "arena")) {
    const key = reportCellKey(report);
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
  tabs.innerHTML = [
    ["arena", "アリーナ"],
    ["stand", "スタンド"]
  ].map(([area, label]) => `<button type="button" role="tab" aria-selected="${state.mapArea === area}" data-area="${area}">${label}</button>`).join("");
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

function renderArenaMap() {
  const { venue, blocks } = aggregateArenaReports();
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
  const reports = mapData().filter((report) => report.areaType === "stand" && (report.standFloor || "") === floor);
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

function renderMap() {
  renderAreaTabs();
  renderStandTabs();
  const event = state.event;
  const content = $("seat-map-content");
  if (!event || !content) {
    if (content) content.innerHTML = `<p class="live-seat-help">公演データを読み込んでいます。</p>`;
    return;
  }
  const venue = currentVenue();
  $("seat-event-meta").textContent = `${event.artist || ""} · ${event.title || ""} · ${event.date || ""} · ${venue.name}`;
  $("seat-report-count").textContent = `現在 ${state.reports.length} 人の報告から生成（会場：${venue.capacity.toLocaleString()}人）`;
  const standFloorField = $("seat-floor-field");
  standFloorField?.classList.toggle("hidden", $("seat-area-type").value !== "stand");
  $("seat-stand-floor").innerHTML = venue.standSections.map((section) =>
    `<option value="${esc(section)}">${esc(section)}</option>`
  ).join("");
  if (venue.standSections.includes(state.standFloor)) $("seat-stand-floor").value = state.standFloor;
  else {
    state.standFloor = venue.standSections[0] || "";
    $("seat-stand-floor").value = state.standFloor;
  }
  if (state.mapArea === "stand") renderStandMap();
  else renderArenaMap();
  if (state.detail) showBlockDetail(state.detail);
  updateNearbyText();
}

function showBlockDetail(selection) {
  state.detail = selection;
  const box = $("seat-block-detail");
  if (!box) return;
  const venue = currentVenue();
  const filtered = mapData().filter((report) => report.areaType === selection.areaType &&
    reportCellKey(report) === `${rowIndex(selection.blockRow, venue.defaultGrid.maxRows)}:${Math.min(venue.defaultGrid.maxCols, Math.max(1, Number(selection.blockCol) || 1))}` &&
    (selection.areaType !== "stand" || (report.standFloor || "") === (selection.standFloor || state.standFloor)));
  const vipCount = filtered.filter((report) => report.ticketTier === "vip").length;
  const vipPercent = filtered.length ? Math.round(vipCount / filtered.length * 100) : 0;
  const maxRow = Math.max(0, ...filtered.map((report) => Number(report.rowNum) || 0));
  const maxSeat = Math.max(0, ...filtered.map((report) => Number(report.seatNum) || 0));
  const nearbyCount = mapData().filter((report) => report.areaType === selection.areaType &&
    Math.abs(rowIndex(report.blockRow, venue.defaultGrid.maxRows) - rowIndex(selection.blockRow, venue.defaultGrid.maxRows)) <= 1 &&
    Math.abs((Number(report.blockCol) || 1) - (Number(selection.blockCol) || 1)) <= 1 &&
    (selection.areaType !== "stand" || (report.standFloor || "") === (selection.standFloor || state.standFloor))).length;
  const floor = selection.areaType === "stand" ? ` · ${esc(selection.standFloor || state.standFloor)}` : "";
  const vipBadge = filtered.length && vipPercent >= 40 ? `<p>👑 VIPエリア推定（VIP率 ${vipPercent}%）</p>` : "";
  box.classList.remove("hidden");
  box.innerHTML = `<h3>${selection.areaType === "stand" ? "スタンド" : "アリーナ"} ${esc(selection.blockRow)}${esc(selection.blockCol)} ブロック${floor}</h3>
    <p>このブロックの最大列：${maxRow || "未報告"}列 / 最大席番号：${maxSeat || "未報告"} / 報告数：${filtered.length}件 / VIP率：${vipPercent}%</p>
    ${vipBadge}<p>花道・センステ・トロッコ関連：${filtered.filter((report) => ["hanamichi_side", "center_stage_front", "torokko_side"].includes(report.adjacentFeature)).length}件</p>
    <p>同じブロック・近くの席の報告者：${nearbyCount}人</p>
    <button type="button" class="live-seat-secondary" data-open-local-exchange>現地交換・代行募集を見る</button>`;
  box.querySelector("[data-open-local-exchange]")?.addEventListener("click", openLocalExchange);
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
  const nearby = mapData().filter((report) => report.areaType === own.areaType &&
    Math.abs(rowIndex(report.blockRow, venue.defaultGrid.maxRows) - rowIndex(own.blockRow, venue.defaultGrid.maxRows)) <= 1 &&
    Math.abs((Number(report.blockCol) || 1) - (Number(own.blockCol) || 1)) <= 1 &&
    (own.areaType !== "stand" || report.standFloor === own.standFloor)).length;
  target.textContent = `同じブロック・近くの席の報告者：${nearby}人。会場交換の約束リストから現地での連絡を確認できます。`;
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
        state.standFloor = own.standFloor || state.standFloor;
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

async function loadEvents() {
  try {
    const snapshot = await getDocs(collection(db, "live_events"));
    state.events = snapshot.docs.map((item) => ({ ...item.data(), id: item.id }))
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    const selector = $("seat-event-select");
    selector.innerHTML = state.events.length
      ? state.events.map((event) => `<option value="${esc(event.id)}">${esc(event.artist)} · ${esc(event.title)} · ${esc(event.date)}</option>`).join("")
      : `<option value="">公演はまだ登録されていません</option>`;
    selector.disabled = !state.events.length;
    $("seat-report-submit").disabled = !state.events.length;
    $("seat-share-button").disabled = !state.events.length;
    if (state.events.length) {
      const selected = state.events.some((event) => event.id === state.event?.id) ? state.event.id : state.events[0].id;
      selector.value = selected;
      selectedEventChanged(selected);
    } else {
      state.event = null;
      state.reportUnsubscribe?.();
      state.reportUnsubscribe = null;
      renderMap();
      setStatus(isAdmin()
        ? "公演がありません。会場プリセットを登録するとサンプル公演も作成されます。"
        : "公演データがまだありません。管理者による公演登録後にご利用いただけます。");
    }
  } catch (error) {
    console.error("Live events could not be loaded:", error);
    setStatus("公演一覧を読み込めませんでした。通信状態をご確認ください。");
  }
}

function listenToVenues() {
  if (state.venueUnsubscribe) return;
  state.venueUnsubscribe = onSnapshot(collection(db, "venues"), (snapshot) => {
    snapshot.docs.forEach((item) => {
      const venue = sanitizeVenue(item.id, item.data());
      if (venue) state.venues.set(item.id, venue);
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
    venueId: "lala_arena_tokyobay",
    date: "2026-12-13",
    stagePattern: "end_stage",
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
  if (!artist || !title || !date || !VENUE_PRESETS.some((venue) => venue.id === venueId)) {
    throw new Error("アーティスト、公演名、公演日、会場を入力してください。");
  }
  if (!["end_stage", "center_stage_hanamichi"].includes(stagePattern)) throw new Error("ステージ配置を選択してください。");
  const baseId = `${artist}-${date}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "live-event";
  const id = `${baseId}-${Date.now().toString(36)}`;
  await setDoc(doc(db, "live_events", id), {
    artist, title, venueId, date, stagePattern, reportCount: 0,
    createdAt: serverTimestamp()
  });
  await loadEvents();
  $("seat-event-select").value = id;
  selectedEventChanged(id);
  notify("公演を作成しました。", "success");
}

function fillFormFromReport(report) {
  $("seat-area-type").value = report.areaType || "arena";
  $("seat-block-row").value = report.blockRow || "";
  $("seat-block-col").value = report.blockCol || 1;
  $("seat-row-num").value = report.rowNum || "";
  $("seat-number").value = report.seatNum || "";
  $("seat-stand-floor").value = report.standFloor || "";
  $("seat-gate").value = report.gateOrSection || "";
  $("seat-ticket-tier").value = report.ticketTier || "general";
  $("seat-adjacent-feature").value = report.adjacentFeature || "none";
  $("seat-floor-field").classList.toggle("hidden", report.areaType !== "stand");
}

function reportFromForm() {
  const venue = currentVenue();
  const areaType = $("seat-area-type").value;
  const blockRow = $("seat-block-row").value.trim().toUpperCase();
  const blockCol = Number($("seat-block-col").value);
  const rowNum = Number($("seat-row-num").value);
  const seatNum = Number($("seat-number").value);
  if (!state.event) throw new Error("公演を選択してください。");
  if (!/^[A-G1-7]$/.test(blockRow) || rowIndex(blockRow, venue.defaultGrid.maxRows) >= venue.defaultGrid.maxRows) {
    throw new Error(`縦ブロックは A〜${String.fromCharCode(64 + venue.defaultGrid.maxRows)} または 1〜${venue.defaultGrid.maxRows} で入力してください。`);
  }
  if (!Number.isInteger(blockCol) || blockCol < 1 || blockCol > venue.defaultGrid.maxCols) {
    throw new Error(`横ブロック番号は1〜${venue.defaultGrid.maxCols}で入力してください。`);
  }
  if (!Number.isInteger(rowNum) || rowNum < 1 || rowNum > 300) throw new Error("列番号は1〜300の整数で入力してください。");
  if (!Number.isInteger(seatNum) || seatNum < 1 || seatNum > 1000) throw new Error("席番号は1〜1000の整数で入力してください。");
  if (!["arena", "stand"].includes(areaType)) throw new Error("エリアを選択してください。");
  const standFloor = areaType === "stand" ? $("seat-stand-floor").value : "";
  if (areaType === "stand" && !venue.standSections.includes(standFloor)) throw new Error("会場のスタンド階を選択してください。");
  const ticketTier = $("seat-ticket-tier").value;
  const adjacentFeature = $("seat-adjacent-feature").value;
  if (!Object.prototype.hasOwnProperty.call(TIER_LABELS, ticketTier) ||
      !Object.prototype.hasOwnProperty.call(FEATURE_LABELS, adjacentFeature)) {
    throw new Error("席種または周辺メモを選択し直してください。");
  }
  return {
    areaType, blockRow, blockCol, standFloor,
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
    state.standFloor = report.standFloor || state.standFloor;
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
  ctx.fillText(`現在 ${state.reports.length} 人の報告から生成`, 100, 273);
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
        ctx.fillText(`📍 ${report.standFloor} ${report.blockRow}${report.blockCol}`, x, y - 18);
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

async function initLiveSeatMap() {
  if (state.initialized) return;
  state.initialized = true;
  listenToVenues();
  $("seat-event-select").addEventListener("change", (event) => selectedEventChanged(event.target.value));
  $("seat-area-type").addEventListener("change", (event) => {
    state.mapArea = event.target.value;
    $("seat-floor-field").classList.toggle("hidden", event.target.value !== "stand");
    if (event.target.value === "stand") {
      state.standFloor = currentVenue().standSections[0] || "";
      renderMap();
    } else renderMap();
  });
  $("seat-stand-floor").addEventListener("change", (event) => {
    state.standFloor = event.target.value;
    renderMap();
  });
  $("seat-report-submit").addEventListener("click", () => {
    void submitReport().catch((error) => {
      setReportMessage(error?.message || "入力内容を確認してください。", "error");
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
  $("seat-seed-button").addEventListener("click", async () => {
    const button = $("seat-seed-button");
    button.disabled = true;
    try {
      await seedInitialData();
      await loadEvents();
      notify("会場プリセットを同期しました。", "success");
    } catch (error) {
      console.error("Venue preset seeding failed:", error);
      setStatus(error?.message || "会場プリセットを登録できませんでした。", "error");
    } finally { button.disabled = false; }
  });
  $("seat-create-event").addEventListener("click", async () => {
    const button = $("seat-create-event");
    button.disabled = true;
    try { await createEvent(); }
    catch (error) {
      console.error("Live event creation failed:", error);
      setStatus(error?.message || "公演を作成できませんでした。", "error");
    } finally { button.disabled = false; }
  });
  $("seat-new-date").value = new Date().toISOString().slice(0, 10);
  $("seat-new-venue").innerHTML = VENUE_PRESETS.map((venue) =>
    `<option value="${venue.id}">${esc(venue.name)}</option>`
  ).join("");
  $("seat-admin-tools").classList.toggle("hidden", !isAdmin());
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
  void initLiveSeatMap();
};

window.closeLiveSeatMap = function closeLiveSeatMap() {
  $("live-seat-map")?.classList.add("hidden");
  document.body.style.overflow = state.bodyOverflow;
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
};

onAuthStateChanged(auth, (user) => {
  const previousUid = state.user?.uid;
  state.user = user;
  $("seat-admin-tools")?.classList.toggle("hidden", !isAdmin());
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
    window.closeLiveSeatMap();
  }
});

// Ensure admin venue selector is populated on load when moved to Admin panel
window.addEventListener("DOMContentLoaded", () => { try { const btn = document.getElementById("seat-seed-button"); if (btn && typeof renderVenueOptions === "function") renderVenueOptions(); } catch (_) {} });
