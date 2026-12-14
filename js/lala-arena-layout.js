export const LALA_ARENA_GRID = {
  maxRows: 3,
  maxCols: 7,
  avgRowsPerBlock: 15,
  avgSeatsPerRow: 15
};

// 2Dマップの横幅（1列目中心〜7列目中心）を実寸の目安に合わせ、縦も同じ縮尺にする。
const MAP_SCALE = 23.42 / 324;
const MAP_CX = 380;
const MAP_STAGE_Y = 35;
const MAP_STAGE_Z = 2.5;
const STAND_MAP = { left: 215, right: 545, top: 145, bottom: 350 };

function worldX(mapX, mapWidth = 0) {
  return (mapX + mapWidth / 2 - MAP_CX) * MAP_SCALE;
}

function worldZ(mapY) {
  return MAP_STAGE_Z + (mapY - MAP_STAGE_Y) * MAP_SCALE;
}

function applyStage(stage, minDepth = 0) {
  const frontZ = worldZ(stage.mapY + stage.mapHeight);
  const mappedDepth = Math.max(0.2, frontZ - worldZ(stage.mapY));
  const depth = Math.max(mappedDepth, minDepth);
  stage.worldWidth = stage.mapWidth * MAP_SCALE;
  stage.worldDepth = depth;
  stage.worldZ = frontZ - depth / 2;
}

export const LALA_ARENA_LAYOUT = {
  approximate: true,
  note: "101/102扉の表記は画像の記載。3D寸法・座席点・列数・席数は画像を参考にした仮配置です。",
  rowCount: 15,
  columns: [
    { col: 1, mapX: 14, mapWidth: 84, seatsPerRow: 10 },
    { col: 2, mapX: 106, mapWidth: 120, seatsPerRow: 15 },
    { col: 3, mapX: 234, mapWidth: 105, seatsPerRow: 12 },
    { col: 4, mapX: 347, mapWidth: 66, seatsPerRow: 8 },
    { col: 5, mapX: 421, mapWidth: 105, seatsPerRow: 12 },
    { col: 6, mapX: 534, mapWidth: 120, seatsPerRow: 15 },
    { col: 7, mapX: 662, mapWidth: 84, seatsPerRow: 10 }
  ],
  rows: [
    {
      row: "A", mapY: 100, mapHeight: 198,
      activeCols: [1, 2, 3, 5, 6, 7],
      doors: { 1: "101扉", 2: "101扉", 3: "101扉", 5: "102扉", 6: "102扉", 7: "102扉" }
    },
    {
      row: "B", mapY: 326, mapHeight: 202,
      activeCols: [1, 2, 3, 4, 5, 6, 7],
      doors: { 1: "101扉", 2: "101扉", 3: "101扉", 4: "102扉", 5: "102扉", 6: "102扉", 7: "102扉" }
    },
    {
      row: "C", mapY: 558, mapHeight: 180,
      activeCols: [1, 2, 3, 6, 7],
      doors: { 1: "101扉", 2: "101扉", 3: "102扉", 6: "102扉" }
    }
  ],
  sectionOverrides: {
    B4: { mapX: 327, mapWidth: 106, mapHeight: 114, seatsPerRow: 10 }
  },
  nonSeatCells: [
    { row: "A", col: 4, label: "花道" },
    { row: "C", col: 4, label: "通路" },
    { row: "C", col: 5, label: "通路" }
  ],
  stage: {
    main: { mapX: 235, mapY: 12, mapWidth: 290, mapHeight: 46 },
    runway: { mapX: 365, mapY: 58, mapWidth: 30, mapHeight: 206 },
    center: { mapX: 285, mapY: 264, mapWidth: 190, mapHeight: 150 }
  },
  map: { width: 760, height: 790 }
};

LALA_ARENA_LAYOUT.columns.forEach((column) => {
  column.worldX = worldX(column.mapX, column.mapWidth);
  column.worldWidth = column.mapWidth * MAP_SCALE;
});
LALA_ARENA_LAYOUT.rows.forEach((row) => {
  row.worldZStart = worldZ(row.mapY);
  row.worldZEnd = worldZ(row.mapY + row.mapHeight);
});
applyStage(LALA_ARENA_LAYOUT.stage.main, 7);
applyStage(LALA_ARENA_LAYOUT.stage.runway, 0);
applyStage(LALA_ARENA_LAYOUT.stage.center, 0);

export const LALA_STAND_LAYOUTS = {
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

const LALA_STAND_LEVELS = {
  "2階スタンド": { y0: 4.8, rise: 3.4 },
  "3階VIPフロア": { y0: 11.4, rise: 1.8 },
  "4階スタンド 下段": { y0: 15.6, rise: 2.6 },
  "4階スタンド 上段": { y0: 20.6, rise: 3.4 }
};

export function getLalaArenaSection(row, col) {
  const rowId = String(row || "").toUpperCase();
  const column = Number(col);
  const rowLayout = LALA_ARENA_LAYOUT.rows.find((item) => item.row === rowId);
  const columnLayout = LALA_ARENA_LAYOUT.columns.find((item) => item.col === column);
  if (!rowLayout || !columnLayout || !rowLayout.activeCols.includes(column)) return null;

  const sectionId = `${rowId}${column}`;
  const override = LALA_ARENA_LAYOUT.sectionOverrides[sectionId] || {};
  const mapX = override.mapX ?? columnLayout.mapX;
  const mapY = override.mapY ?? rowLayout.mapY;
  const mapWidth = override.mapWidth ?? columnLayout.mapWidth;
  const mapHeight = override.mapHeight ?? rowLayout.mapHeight;
  return {
    ...rowLayout,
    ...columnLayout,
    ...override,
    mapX,
    mapY,
    mapWidth,
    mapHeight,
    worldX: worldX(mapX, mapWidth),
    worldWidth: mapWidth * MAP_SCALE,
    worldZStart: worldZ(mapY),
    worldZEnd: worldZ(mapY + mapHeight),
    sectionId,
    row: rowId,
    col: column,
    rowCount: LALA_ARENA_LAYOUT.rowCount,
    door: rowLayout.doors[column] || ""
  };
}

export function lalaFloorBounds() {
  const columns = LALA_ARENA_LAYOUT.columns;
  const rows = LALA_ARENA_LAYOUT.rows;
  const minX = Math.min(...columns.map((column) => column.worldX - column.worldWidth / 2));
  const maxX = Math.max(...columns.map((column) => column.worldX + column.worldWidth / 2));
  const minZ = Math.min(...rows.map((row) => row.worldZStart));
  const maxZ = Math.max(...rows.map((row) => row.worldZEnd));
  return { minX, maxX, minZ, maxZ, centerZ: (minZ + maxZ) / 2 };
}

export function lalaStageVolumes(centerStage) {
  const { main, runway, center } = LALA_ARENA_LAYOUT.stage;
  const volumes = [{
    z: main.worldZ,
    halfX: main.worldWidth / 2 + 1.4,
    halfZ: main.worldDepth / 2 + 1
  }];
  if (!centerStage) return volumes;
  const runwayStart = main.worldZ + main.worldDepth / 2;
  const runwayEnd = center.worldZ - center.worldDepth / 2;
  volumes.push(
    {
      z: center.worldZ,
      halfX: center.worldWidth / 2 + 1,
      halfZ: center.worldDepth / 2 + 0.8
    },
    {
      z: (runwayStart + runwayEnd) / 2,
      halfX: runway.worldWidth / 2 + 0.85,
      halfZ: Math.abs(runwayEnd - runwayStart) / 2 + 0.5
    }
  );
  return volumes;
}

export function lalaSeatBlocked(x, z, centerStage) {
  return lalaStageVolumes(centerStage).some((box) =>
    Math.abs(x) < box.halfX && Math.abs(z - box.z) < box.halfZ
  );
}

export function lalaMainStageYaw(x, z) {
  const main = LALA_ARENA_LAYOUT.stage.main;
  return Math.atan2(-x, main.worldZ - z);
}

function standPointToWorld(mapX, mapY) {
  const floor = lalaFloorBounds();
  return {
    x: floor.minX + ((mapX - STAND_MAP.left) / (STAND_MAP.right - STAND_MAP.left)) * (floor.maxX - floor.minX),
    z: floor.minZ + ((mapY - STAND_MAP.top) / (STAND_MAP.bottom - STAND_MAP.top)) * (floor.maxZ - floor.minZ)
  };
}

function parsePath(path) {
  const tokens = String(path || "").match(/[MHVLZ]|-?\d*\.?\d+/gi) || [];
  const points = [];
  let index = 0;
  let x = 0;
  let y = 0;
  while (index < tokens.length) {
    const command = tokens[index].toUpperCase();
    if (command === "M" || command === "L") {
      x = Number(tokens[index + 1]);
      y = Number(tokens[index + 2]);
      points.push(standPointToWorld(x, y));
      index += 3;
    } else if (command === "H") {
      x = Number(tokens[index + 1]);
      points.push(standPointToWorld(x, y));
      index += 2;
    } else if (command === "V") {
      y = Number(tokens[index + 1]);
      points.push(standPointToWorld(x, y));
      index += 2;
    } else {
      index += 1;
    }
  }
  return points;
}

function pointInPolygon(x, z, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index];
    const prior = polygon[previous];
    const crosses = (current.z > z) !== (prior.z > z);
    if (!crosses) continue;
    const edgeX = ((prior.x - current.x) * (z - current.z)) / ((prior.z - current.z) || 1e-9) + current.x;
    if (x < edgeX) inside = !inside;
  }
  return inside;
}

function stageMouth(x, z) {
  return lalaSeatBlocked(x, z, true);
}

function overOpenFloor(x, z) {
  const floor = lalaFloorBounds();
  return Math.abs(x) < floor.maxX - 1.8 && z > floor.minZ + 2.2 && z < floor.maxZ - 2.4;
}

function seatsInSection(section, floorName, centerStage, stride = 1) {
  if (String(section.id || "").includes("stage-mobile")) return [];
  const level = LALA_STAND_LEVELS[floorName] || LALA_STAND_LEVELS["2階スタンド"];
  const polygon = parsePath(section.path);
  if (polygon.length < 3) return [];
  const xs = polygon.map((point) => point.x);
  const zs = polygon.map((point) => point.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const wide = maxX - minX >= maxZ - minZ;
  const floor = lalaFloorBounds();
  const spacing = 0.78;
  const xCount = Math.max(1, Math.round((maxX - minX) / spacing));
  const zCount = Math.max(1, Math.round((maxZ - minZ) / spacing));
  const zOuter = Math.abs(maxZ - floor.centerZ) >= Math.abs(minZ - floor.centerZ) ? maxZ : minZ;
  const zInner = zOuter === maxZ ? minZ : maxZ;
  const xOuter = Math.abs(maxX) >= Math.abs(minX) ? maxX : minX;
  const xInner = xOuter === maxX ? minX : maxX;
  const rowCount = wide ? zCount : xCount;
  const seatCount = wide ? xCount : zCount;
  const seats = [];
  for (let row = 0; row < rowCount; row += 1) {
    const outward = 1 - (row + 0.5) / rowCount;
    const y = level.y0 + outward * level.rise;
    const rowNum = section.rows
      ? section.rows[0] + ((row + 0.5) / rowCount) * (section.rows[1] - section.rows[0])
      : row + 1;
    for (let seat = 0; seat < seatCount; seat += 1) {
      if (stride > 1 && (row + seat) % stride !== 0) continue;
      const along = (seat + 0.5) / seatCount;
      const across = (row + 0.5) / rowCount;
      const x = wide ? minX + along * (maxX - minX) : xOuter + across * (xInner - xOuter);
      const z = wide ? zOuter + across * (zInner - zOuter) : minZ + along * (maxZ - minZ);
      if (!pointInPolygon(x, z, polygon)) continue;
      if (overOpenFloor(x, z) || stageMouth(x, z) || lalaSeatBlocked(x, z, centerStage)) continue;
      const seatNum = section.seats
        ? section.seats[0] + along * (section.seats[1] - section.seats[0])
        : seat + 1;
      seats.push({
        x,
        y,
        z,
        yaw: lalaMainStageYaw(x, z),
        floor: floorName,
        sectionId: section.id,
        rowNum,
        seatNum,
        label: section.label
      });
    }
  }
  return seats;
}

export function forEachLalaStandSeat(centerStage, emit, options = {}) {
  const stride = Math.max(1, options.stride || 1);
  const maxY = options.maxY;
  Object.entries(LALA_STAND_LAYOUTS).forEach(([floorName, sections]) => {
    const level = LALA_STAND_LEVELS[floorName] || LALA_STAND_LEVELS["2階スタンド"];
    if (maxY != null && level.y0 > maxY) return;
    sections.forEach((section) => {
      seatsInSection(section, floorName, centerStage, stride).forEach((seat) => emit(seat));
    });
  });
}

export function locateLalaStand(input = {}) {
  const floorName = LALA_STAND_LAYOUTS[input.standFloor] ? input.standFloor : "2階スタンド";
  const sections = LALA_STAND_LAYOUTS[floorName];
  const rowId = String(input.blockRow || "").toUpperCase();
  const column = Number(input.blockCol);
  const seatNum = Number(input.seatNum);
  const rowNum = Number(input.rowNum);
  let pool = sections.filter((section) => section.block?.[0] === rowId && Number(section.block?.[1]) === column);
  if (Number.isFinite(seatNum)) {
    const ranged = pool.find((section) => section.seats && seatNum >= section.seats[0] && seatNum <= section.seats[1]);
    if (ranged) pool = [ranged];
  }
  const section = pool[0] || sections.find((item) => item.id === "2f-front-fixed") || sections[0];
  if (!section) return null;
  const seats = seatsInSection(section, floorName, false);
  if (!seats.length) return null;
  return seats.reduce((best, seat) => {
    const score = Math.abs(seat.rowNum - (Number.isFinite(rowNum) ? rowNum : seat.rowNum)) * 20
      + Math.abs(seat.seatNum - (Number.isFinite(seatNum) ? seatNum : seat.seatNum));
    return score < best.score ? { seat, score } : best;
  }, { seat: seats[0], score: Infinity }).seat;
}

export function lalaStandShell() {
  const floor = lalaFloorBounds();
  const outer = [
    standPointToWorld(62, 152),
    standPointToWorld(698, 152),
    standPointToWorld(380, 400)
  ];
  return {
    minX: Math.min(outer[0].x, outer[1].x) - 2,
    maxX: Math.max(outer[0].x, outer[1].x) + 2,
    minZ: floor.minZ - 1,
    maxZ: outer[2].z + 2,
    centerZ: floor.centerZ
  };
}
