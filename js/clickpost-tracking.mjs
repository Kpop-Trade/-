import { normalizePostalCode } from "./clickpost-csv.mjs?v=20261219-tracking-import";

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else field += character;
    } else if (character === '"' && !field) quoted = true;
    else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
    } else field += character;
  }
  if (quoted) throw new Error("CSVの引用符が閉じられていません");
  if (field || row.length) {
    row.push(field);
    if (row.some((cell) => cell.trim())) rows.push(row);
  }
  return rows;
}

function normalizedHeader(value) {
  return String(value || "").replace(/^\uFEFF/, "").normalize("NFKC").replace(/[\s　]/g, "");
}

function parseHistoryRows(text) {
  const rows = parseCsv(text);
  const headerRowIndex = rows.findIndex((row) => {
    const headers = row.map(normalizedHeader);
    return headers.some((header) => /追跡番号|お問い合わせ番号|問合せ番号|伝票番号/.test(header))
      && headers.some((header) => !/差出人|依頼主/.test(header) && /氏名|宛名/.test(header));
  });
  if (headerRowIndex < 0) throw new Error("追跡番号とお届け先氏名の列見出しが見つかりません");
  const headers = rows[headerRowIndex].map(normalizedHeader);
  const trackingIndex = headers.findIndex((header) => /追跡番号|お問い合わせ番号|問合せ番号|伝票番号/.test(header));
  const nameIndex = headers.findIndex((header) => !/差出人|依頼主/.test(header) && /氏名|宛名/.test(header));
  const postalIndex = headers.findIndex((header) => !/差出人|依頼主/.test(header) && /郵便番号/.test(header));
  const addressIndexes = headers
    .map((header, index) => ({ header, index }))
    .filter(({ header }) => !/差出人|依頼主/.test(header) && /住所/.test(header))
    .map(({ index }) => index);
  return rows.slice(headerRowIndex + 1).map((cells, index) => ({
    lineNumber: headerRowIndex + index + 2,
    source: "csv",
    name: cells[nameIndex] || "",
    zip: postalIndex >= 0 ? cells[postalIndex] || "" : "",
    address: addressIndexes.map((column) => cells[column] || "").filter(Boolean).join(" "),
    trackingNumber: cells[trackingIndex] || ""
  })).filter((record) => record.name || record.zip || record.address || record.trackingNumber);
}

export function decodeClickPostCsvBytes(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  const shiftJis = new TextDecoder("shift_jis").decode(bytes);
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return encodingScore(utf8) >= encodingScore(shiftJis) ? utf8 : shiftJis;
  } catch {
    return shiftJis;
  }
}

function encodingScore(value) {
  let score = 0;
  for (const character of value) {
    if (/[ぁ-ゖァ-ヺ一-龯々〆〤]/.test(character)) score += 3;
    else if (character === "\ufffd" || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(character)) score -= 5;
    else if (/[a-zA-Z0-9,"\r\n\t .:/_-]/.test(character)) score += 0.1;
    else score -= 0.5;
  }
  return score;
}

export function parseClickPostHistoryCsv(value) {
  return parseHistoryRows(String(value || "").replace(/^\uFEFF/, ""));
}

function labeledValue(lines, labels) {
  const pattern = new RegExp(`^(?:お届け先)?(?:${labels})\\s*[:：\\t ]*(.*)$`);
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(pattern);
    if (!match) continue;
    const value = match[1].trim();
    if (value) return value;
    const next = lines[index + 1] || "";
    return /^(?:お届け先)?(?:氏名|宛名|お名前|郵便番号|追跡番号|お問い合わせ番号|住所)(?:$|[:：\t ])/.test(next) ? "" : next;
  }
  return "";
}

export function parseClickPostHistoryText(text) {
  const value = String(text || "").normalize("NFKC");
  const records = [];
  const trackingPattern = /(^|[^\d])(\d{12})(?!\d)/g;
  let previousEnd = 0;
  let match;
  while ((match = trackingPattern.exec(value))) {
    const start = match.index + match[1].length;
    const segment = value.slice(previousEnd, start);
    const lines = segment.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const name = labeledValue(lines, "氏名|宛名|お名前")
      || [...lines].reverse().find((line) =>
        !/^(?:追跡番号|お問い合わせ番号|郵便番号|〒|住所|お届け先|氏名|宛名)(?:$|[:：\t ])/.test(line)
        && !/^\d+$/.test(line)
      )
      || "";
    const zipMatch = segment.match(/(?:〒\s*)?([0-9０-９]{3}[-ー－]?[0-9０-９]{4})/);
    const addressLines = lines.map((line) => {
      const field = line.match(/^(?:お届け先)?住所(?:[1-4]行目)?\s*[:：\t ]*(.*)$/);
      return field?.[1] || "";
    }).filter(Boolean);
    records.push({
      lineNumber: value.slice(0, start).split(/\r?\n/).length,
      source: "text",
      name,
      zip: zipMatch?.[1] || "",
      address: addressLines.join(" "),
      trackingNumber: match[2]
    });
    previousEnd = trackingPattern.lastIndex;
  }
  return records;
}

export function normalizeClickPostName(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/(?:様|さま|殿)\s*$/i, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function normalizeClickPostAddress(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s、,，]/g, "")
    .replace(/[‐‑‒–—−－]/g, "-");
}

function normalizeTrackingNumber(value) {
  return String(value || "").normalize("NFKC").replace(/\D/g, "");
}

export function matchClickPostTrackingRows(records, orders) {
  const results = records.map((record) => {
    const trackingNumber = normalizeTrackingNumber(record.trackingNumber);
    const nameKey = normalizeClickPostName(record.name);
    const zipInput = String(record.zip || "").trim();
    const zip = normalizePostalCode(zipInput);
    const addressKey = normalizeClickPostAddress(record.address);
    let reason = "";
    let order = null;
    if (!/^\d{12}$/.test(trackingNumber)) reason = "追跡番号が12桁ではありません";
    else if (!nameKey) reason = "氏名を読み取れません";
    else if (zipInput && !zip) reason = "郵便番号を照合できません";
    else {
      const sameName = orders.filter((candidate) =>
        normalizeClickPostName(candidate.shipping?.name) === nameKey
      );
      if (!sameName.length) reason = "氏名に一致する発送待ち注文がありません";
      else if (record.source === "csv" && !zip && !addressKey) reason = "CSVに住所または郵便番号がありません";
      else {
        const candidates = sameName.filter((candidate) => {
          const shippingZip = normalizePostalCode(candidate.shipping?.zip);
          const shippingAddress = normalizeClickPostAddress(
            [candidate.shipping?.address1, candidate.shipping?.address2].filter(Boolean).join(" ")
          );
          return (!zip || shippingZip === zip) && (!addressKey || shippingAddress === addressKey);
        });
        if (!candidates.length) {
          const postalMatches = !zip || sameName.some((candidate) => normalizePostalCode(candidate.shipping?.zip) === zip);
          reason = postalMatches ? "住所が一致しません" : "郵便番号が一致しません";
        } else if (candidates.length > 1) reason = "同名・同住所の注文が複数あります";
        else if (candidates[0].trackingNumber) reason = "注文に追跡番号が登録済みです";
        else order = candidates[0];
      }
    }
    return { record, trackingNumber, order, reason };
  });

  const trackingCounts = new Map();
  const orderCounts = new Map();
  results.forEach((result) => {
    if (/^\d{12}$/.test(result.trackingNumber)) {
      trackingCounts.set(result.trackingNumber, (trackingCounts.get(result.trackingNumber) || 0) + 1);
    }
    if (result.order) orderCounts.set(result.order.id, (orderCounts.get(result.order.id) || 0) + 1);
  });

  const matched = [];
  const unmatched = [];
  results.forEach((result) => {
    if (result.order && trackingCounts.get(result.trackingNumber) > 1) result.reason = "CSV内で追跡番号が重複しています";
    else if (result.order && orderCounts.get(result.order.id) > 1) result.reason = "同じ注文に複数の追跡番号が一致しました";
    if (result.order && !result.reason) matched.push(result);
    else unmatched.push(result);
  });
  return { matched, unmatched };
}
