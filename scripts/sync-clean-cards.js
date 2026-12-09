const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const imageRoot = path.join(root, "cards_clean");
const catalogPath = path.join(root, "catalog.json");
const manifestPath = path.join(root, "manifest.json");
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);

function readImageDimensions(buffer, extension) {
  if (extension === ".png" && buffer.length >= 24 && buffer.toString("ascii", 1, 4) === "PNG") {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (extension === ".gif" && buffer.length >= 10) {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  if (extension === ".webp" && buffer.length >= 30 && buffer.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buffer.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
      return {
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3)
      };
    }
    if (chunk === "VP8L" && buffer[20] === 0x2f) {
      return {
        width: 1 + (((buffer[22] & 0x3f) << 8) | buffer[21]),
        height: 1 + (((buffer[24] & 0x0f) << 10) | (buffer[23] << 2) | ((buffer[22] & 0xc0) >> 6))
      };
    }
    if (chunk === "VP8 " && buffer.length >= 30 && buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff
      };
    }
  }
  if (extension === ".jpg" || extension === ".jpeg") {
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > buffer.length) break;
      const segmentLength = buffer.readUInt16BE(offset);
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return { height: buffer.readUInt16BE(offset + 3), width: buffer.readUInt16BE(offset + 5) };
      }
      if (segmentLength < 2) break;
      offset += segmentLength;
    }
  }
  throw new Error(`Unsupported or invalid image: ${extension}`);
}

function walkImages(directory) {
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...walkImages(fullPath));
    else if (entry.isFile() && imageExtensions.has(path.extname(entry.name).toLowerCase())) found.push(fullPath);
  }
  return found;
}

function partsFromFilename(stem) {
  const parts = stem.split("_");
  if (parts.length < 4) return {};
  return {
    group: parts[0],
    album: parts[1],
    member: parts[2]
  };
}

function main() {
  if (!fs.existsSync(imageRoot)) throw new Error("cards_clean/ does not exist");

  const catalog = fs.existsSync(catalogPath) ? JSON.parse(fs.readFileSync(catalogPath, "utf8")) : {};
  const oldCards = Array.isArray(catalog.cards) ? catalog.cards : [];
  const byId = new Map(oldCards.filter(card => card && card.id != null).map(card => [String(card.id), card]));
  const byBaseName = new Map();
  for (const card of oldCards) {
    const paths = [card.cleanPhoto, card.clean, card.image, card.photo, card.photoUrl, card.cards].filter(Boolean);
    for (const value of paths) byBaseName.set(path.basename(String(value)), card);
  }

  const cards = [];
  const manifestCards = [];
  for (const fullPath of walkImages(imageRoot)) {
    const relativePath = `cards_clean/${path.relative(imageRoot, fullPath).split(path.sep).join("/")}`;
    const stem = path.basename(fullPath, path.extname(fullPath));
    const existing = byId.get(stem) || byBaseName.get(path.basename(fullPath)) || {};
    const segments = path.relative(imageRoot, fullPath).split(path.sep);
    const filenameMetadata = partsFromFilename(stem);
    const group = String(existing.kpopGroup || existing.group || existing.groupId || (segments.length >= 4 ? segments[0] : filenameMetadata.group) || "");
    const albumId = String(existing.albumId || (segments.length >= 4 ? segments[1] : filenameMetadata.album) || "other");
    const albumName = String(existing.albumName || (segments.length >= 4 ? segments[1] : filenameMetadata.album) || albumId);
    const member = String(existing.member || (segments.length >= 4 ? segments[2] : filenameMetadata.member) || "");
    const dimensions = readImageDimensions(fs.readFileSync(fullPath), path.extname(fullPath).toLowerCase());
    const card = {
      ...existing,
      id: String(existing.id || stem),
      albumId,
      albumName,
      member,
      name: String(existing.name || member || stem),
      ...(group ? { kpopGroup: group } : {}),
      photo: relativePath,
      cleanPhoto: relativePath,
      image: relativePath
    };
    delete card.cards;
    delete card.clean;
    cards.push(card);
    manifestCards.push({
      id: card.id,
      filename: relativePath,
      group,
      album: albumName,
      albumId,
      member,
      width: dimensions.width,
      height: dimensions.height
    });
  }

  const updatedAt = new Date().toISOString();
  fs.writeFileSync(catalogPath, JSON.stringify({ ...catalog, updatedAt, cards }));
  fs.writeFileSync(manifestPath, JSON.stringify({ updatedAt, cards: manifestCards }, null, 2) + "\n");
  console.log(`Indexed ${cards.length} clean cards into catalog.json and manifest.json`);
}

main();
