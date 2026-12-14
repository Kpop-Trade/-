export const LALA_ARENA_GRID = {
  maxRows: 3,
  maxCols: 7,
  avgRowsPerBlock: 15,
  avgSeatsPerRow: 15
};

export const LALA_ARENA_LAYOUT = {
  approximate: true,
  note: "101/102扉の表記は画像の記載。3D寸法・座席点・列数・席数は画像を参考にした仮配置です。",
  rowCount: 15,
  columns: [
    { col: 1, mapX: 14, mapWidth: 84, seatsPerRow: 10, worldX: -23.42, worldWidth: 5.6 },
    { col: 2, mapX: 106, mapWidth: 120, seatsPerRow: 15, worldX: -15.52, worldWidth: 8.4 },
    { col: 3, mapX: 234, mapWidth: 105, seatsPerRow: 12, worldX: -7.06, worldWidth: 6.72 },
    { col: 4, mapX: 347, mapWidth: 66, seatsPerRow: 8, worldX: 0, worldWidth: 5.6 },
    { col: 5, mapX: 421, mapWidth: 105, seatsPerRow: 12, worldX: 7.06, worldWidth: 6.72 },
    { col: 6, mapX: 534, mapWidth: 120, seatsPerRow: 15, worldX: 15.52, worldWidth: 8.4 },
    { col: 7, mapX: 662, mapWidth: 84, seatsPerRow: 10, worldX: 23.42, worldWidth: 5.6 }
  ],
  rows: [
    {
      row: "A", mapY: 100, mapHeight: 198, worldZStart: 9.5, worldZEnd: 17.5,
      activeCols: [1, 2, 3, 5, 6, 7],
      doors: { 1: "101扉", 2: "101扉", 3: "101扉", 5: "102扉", 6: "102扉", 7: "102扉" }
    },
    {
      row: "B", mapY: 326, mapHeight: 202, worldZStart: 20, worldZEnd: 28,
      activeCols: [1, 2, 3, 4, 5, 6, 7],
      doors: { 1: "101扉", 2: "101扉", 3: "101扉", 4: "102扉", 5: "102扉", 6: "102扉", 7: "102扉" }
    },
    {
      row: "C", mapY: 558, mapHeight: 180, worldZStart: 31.5, worldZEnd: 40.5,
      activeCols: [1, 2, 3, 6, 7],
      doors: { 1: "101扉", 2: "101扉", 3: "102扉", 6: "102扉" }
    }
  ],
  sectionOverrides: {
    B4: { mapX: 327, mapWidth: 106, mapHeight: 114, seatsPerRow: 10, worldWidth: 5.6, worldZStart: 29.2, worldZEnd: 38.2 }
  },
  nonSeatCells: [
    { row: "A", col: 4, label: "花道" },
    { row: "C", col: 4, label: "通路" },
    { row: "C", col: 5, label: "通路" }
  ],
  stage: {
    main: { mapX: 235, mapY: 12, mapWidth: 290, mapHeight: 46, worldZ: 2.5, worldWidth: 18, worldDepth: 7 },
    runway: { mapX: 365, mapY: 58, mapWidth: 30, mapHeight: 206, worldWidth: 2.4 },
    center: { mapX: 285, mapY: 264, mapWidth: 190, mapHeight: 150, worldZ: 24.5, worldWidth: 10, worldDepth: 8 }
  },
  map: { width: 760, height: 790 }
};

export function getLalaArenaSection(row, col) {
  const rowId = String(row || "").toUpperCase();
  const column = Number(col);
  const rowLayout = LALA_ARENA_LAYOUT.rows.find((item) => item.row === rowId);
  const columnLayout = LALA_ARENA_LAYOUT.columns.find((item) => item.col === column);
  if (!rowLayout || !columnLayout || !rowLayout.activeCols.includes(column)) return null;

  const sectionId = `${rowId}${column}`;
  const override = LALA_ARENA_LAYOUT.sectionOverrides[sectionId] || {};
  return {
    ...rowLayout,
    ...columnLayout,
    ...override,
    sectionId,
    row: rowId,
    col: column,
    rowCount: LALA_ARENA_LAYOUT.rowCount,
    door: rowLayout.doors[column] || ""
  };
}
