import fs from 'fs';
import path from 'path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_NEW_UNIQUE_CARDS_PER_MEMBER = 8;
const DHASH_DUPLICATE_THRESHOLD = 10;
const REQUEST_DELAY_MS = 2200;

const EXCLUDE_KEYWORDS = [
  'まとめ売り', 'セット', '空箱', 'cdのみ', 'トレカなし', 'スローガン',
  'うちわ', '缶バッジ', 'アクスタ', '非公式', '自作', 'ソンムル', 'ケース', 'バインダー'
];

const MEMBER_ALIASES = {
  'ユナ': ['YUNAH'], 'ミンジュ': ['MINJU'], 'モカ': ['MOKA'], 'ウォンヒ': ['WONHEE'], 'イロハ': ['IROHA'],
  'カリナ': ['KARINA'], 'ジゼル': ['GISELLE'], 'ウィンター': ['WINTER'], 'ニンニン': ['NINGNING'],
  'ユジン': ['YUJIN'], 'ガウル': ['GAEUL'], 'レイ': ['REI'], 'ウォニョン': ['WONYOUNG'], 'リズ': ['LIZ'], 'イソ': ['LEESEO'],
  'サクラ': ['SAKURA'], 'チェウォン': ['CHAEWON'], 'ユンジン': ['YUNJIN'], 'カズハ': ['KAZUHA'], 'ウンチェ': ['EUNCHAE'],
  'ミンジ': ['MINJI'], 'ハニ': ['HANNI'], 'ダニエル': ['DANIELLE'], 'ヘリン': ['HAERIN'], 'ヘイン': ['HYEIN'],
  'ナヨン': ['NAYEON'], 'ジョンヨン': ['JEONGYEON'], 'モモ': ['MOMO'], 'サナ': ['SANA'], 'ジヒョ': ['JIHYO'],
  'ミナ': ['MINA'], 'ダヒョン': ['DAHYUN'], 'チェヨン': ['CHAEYOUNG'], 'ツウィ': ['TZUYU'],
  'エスクプス': ['SCOUPS'], 'ジョンハン': ['JEONGHAN'], 'ジョシュア': ['JOSHUA'], 'ジュン': ['JUN'],
  'ホシ': ['HOSHI'], 'ウォヌ': ['WONWOO'], 'ウジ': ['WOOZI'], 'ディエイト': ['THE8'], 'ミンギュ': ['MINGYU'],
  'ドギョム': ['DK'], 'スングァン': ['SEUNGKWAN'], 'バーノン': ['VERNON'], 'ディノ': ['DINO'],
  'バンチャン': ['BANGCHAN'], 'リノ': ['LEEKNOW'], 'チャンビン': ['CHANGBIN'], 'ヒョンジン': ['HYUNJIN'],
  'ハン': ['HAN'], 'フィリックス': ['FELIX'], 'スンミン': ['SEUNGMIN'], 'アイエン': ['I.N', 'IN'],
  'ジョンウォン': ['JUNGWON'], 'ヒスン': ['HEESEUNG'], 'ジェイ': ['JAY'], 'ジェイク': ['JAKE'],
  'ソンフン': ['SUNGHOON'], 'ソヌ': ['SUNOO'], 'ニキ': ['NIKI'],
  'スビン': ['SOOBIN'], 'ヨンジュン': ['YEONJUN'], 'ボムギュ': ['BEOMGYU'], 'テヒョン': ['TAEHYUN'], 'ヒュニンカイ': ['HUENINGKAI'],
  'ショウタロウ': ['SHOTARO'], 'ウンソク': ['EUNSEOK'], 'ソンチャン': ['SUNGCHAN'], 'ウォンビン': ['WONBIN'], 'ソヒ': ['SOHEE'], 'アントン': ['ANTON']
};

function normalize(str) {
  return String(str || '').toLowerCase().replace(/['’`\-_:：・!！?？\s]/g, '');
}

function hammingDistanceHex(hex1, hex2) {
  if (!hex1 || !hex2 || hex1.length !== hex2.length) return 64;
  let dist = 0;
  for (let i = 0; i < hex1.length; i++) {
    let xor = parseInt(hex1[i], 16) ^ parseInt(hex2[i], 16);
    while (xor > 0) { dist += xor & 1; xor >>= 1; }
  }
  return dist;
}

async function computeDHashAndBuffer(page, imageUrl) {
  return await page.evaluate(async (url) => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const blob = await res.blob();
      const bmp = await createImageBitmap(blob);
      const hashCanvas = document.createElement('canvas');
      hashCanvas.width = 9; hashCanvas.height = 8;
      const hCtx = hashCanvas.getContext('2d');
      hCtx.drawImage(bmp, bmp.width * 0.12, bmp.height * 0.12, bmp.width * 0.76, bmp.height * 0.76, 0, 0, 9, 8);
      const { data } = hCtx.getImageData(0, 0, 9, 8);
      const gray = [];
      for (let i = 0; i < data.length; i += 4) gray.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      let bits = '';
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
      let hex = '';
      for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
      const scale = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
      const outCanvas = document.createElement('canvas');
      outCanvas.width = Math.round(bmp.width * scale);
      outCanvas.height = Math.round(bmp.height * scale);
      outCanvas.getContext('2d').drawImage(bmp, 0, 0, outCanvas.width, outCanvas.height);
      const dataUrl = outCanvas.toDataURL('image/jpeg', 0.88);
      bmp.close();
      return { dhash: hex, base64: dataUrl.split(',')[1] };
    } catch { return null; }
  }, imageUrl);
}

function loadExistingCatalogStructure() {
  const raw = JSON.parse(fs.readFileSync(path.resolve('catalog.json'), 'utf-8'));
  const existingCards = Array.isArray(raw) ? raw : raw.cards || [];
  const groupMap = new Map();
  let maxSeq = 1500;
  for (const c of existingCards) {
    const idMatch = String(c.id || '').match(/_(\d+)$/);
    if (idMatch) maxSeq = Math.max(maxSeq, Number(idMatch[1]));
    const gName = (c.kpopGroup || c.group || '').trim();
    const mName = (c.member || c.name || '').trim();
    const aName = (c.albumName || c.album || '').trim();
    const aId = (c.albumId || '').trim();
    const itunesId = String(c.itunesCollectionId || '').trim();
    if (!gName) continue;
    if (!groupMap.has(gName)) groupMap.set(gName, { kpopGroup: gName, members: new Set(), albums: new Map() });
    const gEntry = groupMap.get(gName);
    if (mName) gEntry.members.add(mName);
    if (aName && aName !== '登録カード' && aName !== 'トレーディングカード') {
      gEntry.albums.set(aName, {
        albumId: aId || `${normalize(gName).slice(0, 6)}_${normalize(aName).slice(0, 12)}`,
        albumName: aName,
        norm: normalize(aName),
        itunesCollectionId: itunesId
      });
    }
  }
  return { rawCatalog: raw, existingCards, groupMap, maxSeq };
}

async function main() {
  const { rawCatalog, existingCards, groupMap, maxSeq } = loadExistingCatalogStructure();
  let nextSeq = maxSeq + 1;
  const knownHashes = [];
  const dhashFile = path.resolve('card_dhashes.json');
  if (fs.existsSync(dhashFile)) {
    try {
      const savedHashes = JSON.parse(fs.readFileSync(dhashFile, 'utf-8'));
      for (const [cardId, hashVal] of Object.entries(savedHashes)) {
        if (typeof hashVal === 'string') knownHashes.push({ dhash: hashVal });
      }
      console.log(`✅ 既存 dHash ${knownHashes.length}件をロードしました`);
    } catch {}
  }

  const { chromium } = await import('playwright');
  fs.mkdirSync('cards_clean', { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const context = await browser.newContext({
    locale: 'ja-JP',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();
  const seenUrls = new Set();
  const newlyAddedCards = [];

  for (const [gName, gData] of groupMap.entries()) {
    const albumList = Array.from(gData.albums.values());
    const fallbackAlbum = albumList[0] || { albumId: `${normalize(gName).slice(0, 6)}_other`, albumName: 'その他・特典トレカ', norm: '', itunesCollectionId: '' };
    console.log(`\n▶ [${gName}] メンバー ${gData.members.size}名 収集開始`);
    for (const memberName of gData.members) {
      const query = `${gName} ${memberName} トレカ`;
      const searchUrl = `https://jp.mercari.com/search?keyword=${encodeURIComponent(query)}&status=on_sale%2Csold_out`;
      try {
        await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForSelector('li[data-testid="item-cell"], img[src*="mercdn"]', { timeout: 10000 }).catch(() => {});
        await sleep(1800);
        await page.evaluate(() => window.scrollBy(0, 1000));
        await sleep(1000);
        const candidates = await page.evaluate(() => {
          const items = [];
          document.querySelectorAll('li[data-testid="item-cell"], a[href*="/item/"]').forEach((el) => {
            const img = el.querySelector('img');
            const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
            const alt = img?.getAttribute('alt') || '';
            const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (src && src.startsWith('http')) items.push({ title: (alt || text).slice(0, 120), imageUrl: src });
          });
          return items;
        });
        const memberTokens = [memberName, ...(MEMBER_ALIASES[memberName] || [])].map(normalize);
        let added = 0, dup = 0;
        for (const item of candidates) {
          if (added >= MAX_NEW_UNIQUE_CARDS_PER_MEMBER) break;
          if (seenUrls.has(item.imageUrl)) continue;
          if (!item.imageUrl.includes('mercdn') && !item.imageUrl.includes('mercari')) continue;
          const normTitle = normalize(item.title);
          if (EXCLUDE_KEYWORDS.some((bad) => normTitle.includes(normalize(bad)))) continue;
          if (!memberTokens.some((tok) => tok.length >= 2 && normTitle.includes(tok))) continue;
          seenUrls.add(item.imageUrl);
          const hashed = await computeDHashAndBuffer(page, item.imageUrl);
          if (!hashed) continue;
          if (knownHashes.some((k) => hammingDistanceHex(k.dhash, hashed.dhash) <= DHASH_DUPLICATE_THRESHOLD)) { dup++; continue; }
          knownHashes.push({ dhash: hashed.dhash });
          const matchedAlbum = albumList.find((a) => a.norm.length >= 3 && normTitle.includes(a.norm)) || fallbackAlbum;
          const cardId = `pk_mc_${String(nextSeq++).padStart(4, '0')}`;
          const relImgPath = `cards_clean/${cardId}.jpg`;
          fs.writeFileSync(relImgPath, Buffer.from(hashed.base64, 'base64'));
          newlyAddedCards.push({
            id: cardId,
            albumId: matchedAlbum.albumId,
            albumName: matchedAlbum.albumName,
            member: memberName,
            name: memberName,
            kpopGroup: gName,
            image: relImgPath,
            cleanPhoto: relImgPath,
            itunesCollectionId: matchedAlbum.itunesCollectionId || '',
            photo: relImgPath
          });
          added++;
        }
        console.log(`  ✓ ${memberName}: 新規 ${added}枚追加（同一絵柄ブロック: ${dup}枚）`);
      } catch (err) {
        console.warn(`  ⚠ ${memberName} スキップ:`, err.message);
      }
      await sleep(REQUEST_DELAY_MS);
    }
  }
  await browser.close();
  const mergedCards = [...existingCards, ...newlyAddedCards];
  if (Array.isArray(rawCatalog)) fs.writeFileSync('catalog.json', JSON.stringify({ cards: mergedCards }, null, 2));
  else { rawCatalog.cards = mergedCards; fs.writeFileSync('catalog.json', JSON.stringify(rawCatalog, null, 2)); }
  console.log(`\n🎉 完了！新規 ${newlyAddedCards.length}枚を cards_clean/ に保存し、catalog.json（合計 ${mergedCards.length}枚）へ合体しました！`);
}
main();
