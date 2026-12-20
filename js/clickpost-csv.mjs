const CP932_MAP_URL = new URL("./cp932-map.bin", import.meta.url);
const CSV_HEADERS = [
  "お届け先郵便番号",
  "お届け先氏名",
  "お届け先敬称",
  "お届け先住所1行目",
  "お届け先住所2行目",
  "お届け先住所3行目",
  "お届け先住所4行目",
  "内容品"
];

export function normalizePostalCode(value) {
  const digits = String(value ?? "")
    .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
    .replace(/^〒/, "")
    .replace(/[\s\-‐‑‒–—−－]/g, "");
  return /^\d{7}$/.test(digits) ? digits : "";
}

function addressCharacterWidth(character) {
  const codepoint = character.codePointAt(0);
  return codepoint <= 0x7f || (codepoint >= 0xff61 && codepoint <= 0xff9f) ? 1 : 2;
}

export function splitClickPostAddress(address) {
  const normalized = String(address ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  const lines = [];
  let line = "";
  let width = 0;
  for (const character of normalized) {
    const characterWidth = addressCharacterWidth(character);
    if (width + characterWidth > 40) {
      lines.push(line);
      line = "";
      width = 0;
    }
    line += character;
    width += characterWidth;
  }
  if (line) lines.push(line);
  if (lines.length > 4) return null;
  return [...lines, "", "", ""].slice(0, 4);
}

export function prepareClickPostRecipient(shipping, contents) {
  const name = String(shipping?.name ?? "").replace(/\s+/g, " ").trim();
  const postalCode = normalizePostalCode(shipping?.zip);
  const address = [shipping?.address1, shipping?.address2].map((part) => String(part ?? "").trim()).filter(Boolean).join(" ");
  if (!name) return { error: "氏名が未登録です" };
  if ([...name].length > 20) return { error: "氏名が20文字を超えています" };
  if (!postalCode) return { error: "郵便番号が7桁ではありません" };
  if (!address) return { error: "住所が未登録です" };
  const addressLines = splitClickPostAddress(address);
  if (!addressLines) return { error: "住所が4行に収まりません" };
  const itemName = String(contents ?? "").trim();
  if (!itemName) return { error: "内容品を入力してください" };
  if (clickPostContentsWidth(itemName) > 30) return { error: "内容品は全角15文字（半角換算30文字）以内で入力してください" };
  return {
    recipient: [postalCode, name, "様", ...addressLines, itemName]
  };
}

export function clickPostContentsWidth(value) {
  return [...String(value ?? "")].reduce((width, character) => {
    const codepoint = character.codePointAt(0);
    return width + (codepoint <= 0x7f || (codepoint >= 0xff61 && codepoint <= 0xff9f) ? 1 : 2);
  }, 0);
}

export function clickPostCsvText(recipients) {
  const rows = [CSV_HEADERS, ...recipients.map((recipient) => recipient)];
  return rows.map((row) => row.map((field) => `"${String(field ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n") + "\r\n";
}

export function chunkClickPostRecipients(recipients) {
  const chunks = [];
  for (let index = 0; index < recipients.length; index += 40) {
    chunks.push(recipients.slice(index, index + 40));
  }
  return chunks;
}

export function createWindows31JEncoder(mappingBytes) {
  if (mappingBytes.byteLength % 4 !== 0) throw new Error("Windows-31J文字マップが不正です");
  const mappings = new DataView(mappingBytes.buffer, mappingBytes.byteOffset, mappingBytes.byteLength);
  const count = mappingBytes.byteLength / 4;
  return (text) => {
    const output = [];
    for (const character of String(text)) {
      const codepoint = character.codePointAt(0);
      let low = 0;
      let high = count - 1;
      let encoded = 0;
      let found = false;
      while (low <= high) {
        const middle = (low + high) >> 1;
        const candidate = mappings.getUint16(middle * 4);
        if (candidate === codepoint) {
          encoded = mappings.getUint16(middle * 4 + 2);
          found = true;
          break;
        }
        if (candidate < codepoint) low = middle + 1;
        else high = middle - 1;
      }
      if (!found) throw new Error(`Windows-31Jで出力できない文字があります: ${character}`);
      if (encoded <= 0xff) output.push(encoded);
      else output.push(encoded >> 8, encoded & 0xff);
    }
    return new Uint8Array(output);
  };
}

let windows31JEncoderPromise;
export async function encodeWindows31J(text) {
  if (!windows31JEncoderPromise) {
    windows31JEncoderPromise = fetch(CP932_MAP_URL)
      .then((response) => {
        if (!response.ok) throw new Error("Windows-31J文字マップを読み込めませんでした");
        return response.arrayBuffer();
      })
      .then((bytes) => createWindows31JEncoder(new Uint8Array(bytes)));
  }
  return windows31JEncoderPromise.then((encode) => encode(text));
}
