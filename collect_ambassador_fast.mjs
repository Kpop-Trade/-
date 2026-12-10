import fs from 'fs';
import path from 'path';

const MERCARI_AFID = '4127781240';
const MAX_PER_MEMBER = 35;
const DHASH_THRESHOLD = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ALL_GROUPS = [
  { group: 'ILLIT', members: ['ユナ', 'ミンジュ', 'モカ', 'ウォンヒ', 'イロハ'] },
  { group: 'aespa', members: ['カリナ', 'ジゼル', 'ウィンター', 'ニンニン'] },
  { group: 'IVE', members: ['ユジン', 'ガウル', 'レイ', 'ウォニョン', 'リズ', 'イソ'] },
  { group: 'LE SSERAFIM', members: ['サクラ', 'チェウォン', 'ユンジン', 'カズハ', 'ウンチェ'] },
  { group: 'NewJeans', members: ['ミンジ', 'ハニ', 'ダニエル', 'ヘリン', 'ヘイン'] },
  { group: 'TWICE', members: ['ナヨン', 'ジョンヨン', 'モモ', 'サナ', 'ジヒョ', 'ミナ', 'ダヒョン', 'チェヨン', 'ツウィ'] },
  { group: 'Hearts2Hearts', members: ['ユハ', 'ジュウン', 'エイナ', 'ジウ', 'カルメン', 'ステラ', 'イェオン', 'イアン'] },
  { group: 'SEVENTEEN', members: ['エスクプス', 'ジョンハン', 'ジョシュア', 'ジュン', 'ホシ', 'ウォヌ', 'ウジ', 'ディエイト', 'ミンギュ', 'ドギョム', 'スングァン', 'バーノン', 'ディノ'] },
  { group: 'Stray Kids', members: ['バンチャン', 'リノ', 'チャンビン', 'ヒョンジン', 'ハン', 'フィリックス', 'スンミン', 'アイエン'] },
  { group: 'ENHYPEN', members: ['ジョンウォン', 'ヒスン', 'ジェイ', 'ジェイク', 'ソンフン', 'ソヌ', 'ニキ'] },
  { group: 'TOMORROW X TOGETHER', members: ['スビン', 'ヨンジュン', 'ボムギュ', 'テヒョン', 'ヒュニンカイ'] },
  { group: 'RIIZE', members: ['ショウタロウ', 'ウンソク', 'ソンチャン', 'ウォンビン', 'ソヒ', 'アントン'] },
  { group: 'ZEROBASEONE', members: ['ソンハンビン', 'キムジウン', 'ジャンハオ', 'ソクマシュー', 'キムテレ', 'リッキー', 'キムギュビン', 'パクゴヌク', 'ハンユジン'] },
  { group: 'ATEEZ', members: ['ホンジュン', 'ソンファ', 'ユンホ', 'ヨサン', 'サン', 'ミンギ', 'ウヨン', 'ジョンホ'] },
  { group: 'NMIXX', members: ['リリー', 'ヘウォン', 'ソリュン', 'ベイ', 'ジウ', 'ギュジン'] },
  { group: 'BABYMONSTER', members: ['ルカ', 'パリタ', 'アサ', 'アヒョン', 'ラミ', 'ローラ', 'チキータ'] }
];

const EXCLUDE_WORDS = ['まとめ売り', 'セット', '空箱', 'cdのみ', 'トレカなし', 'スローガン', 'うちわ', '缶バッジ', 'アクスタ', '非公式', '自作', 'ケース', 'バインダー'];
const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/['’`\-_:：・!！?？/\\()[\]{}「」『』【】、。・\s]/g, '');

function hamming(a, b) {
  if (!a || !b || a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
}

async function fetchAlbums(groupName) {
  try {
    const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(groupName)}&entity=album&country=JP&limit=12`);
    const d = await r.json();
    const out = [];
    for (const a of d.results || []) {
      const title = (a.collectionName || '').replace(/\s*-\s*(EP|Single)$/i, '').trim();
      if (title) out.push({ albumId: `${norm(groupName).slice(0, 6)}_${norm(title).slice(0, 12)}`, albumName: title, norm: norm(title), itunesCollectionId: String(a.collectionId || '') });
    }
    return out;
  } catch { return []; }
}

async function searchMercariIdsViaBing(page, query) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(`site:jp.mercari.com/item/ ${query}`)}&count=50`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await sleep(1200);
  return await page.evaluate(() => {
    const res = [];
    const seen = new Set();
    document.querySelectorAll('li.b_algo, a[href*="mercari.com/item/m"]').forEach((el) => {
      const a = el.tagName === 'A' ? el : el.querySelector('a[href*="mercari.com/item/m"]');
      const href = a?.href || el.textContent || '';
      const m = href.match(/\/item\/(m\d{8,14})/);
      if (!m || seen.has(m[1])) return;
      seen.add(m[1]);
      res.push({ itemId: m[1], title: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180) });
    });
    return res;
  });
}

async function verifyAndHashImage(page, imageUrl) {
  return await page.evaluate(async (u) => {
    try {
      const res = await fetch(u);
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      if (bmp.width < 100 || bmp.height < 100) { bmp.close(); return null; }
      const hc = document.createElement('canvas');
      hc.width = 9; hc.height = 8;
      hc.getContext('2d').drawImage(bmp, bmp.width * 0.12, bmp.height * 0.12, bmp.width * 0.76, bmp.height * 0.76, 0, 0, 9, 8);
      const { data } = hc.getContext('2d').getImageData(0, 0, 9, 8);
      const g = [];
      let sr = 0, sg = 0, sb = 0;
      for (let i = 0; i < data.length; i += 4) {
        sr += data[i]; sg += data[i + 1]; sb += data[i + 2];
        g.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      }
      const mean = g.reduce((a, b) => a + b, 0) / g.length;
      const variance = g.reduce((a, b) => a + (b - mean) ** 2, 0) / g.length;
      if (variance < 150) { bmp.close(); return null; }
      let bits = '';
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += g[y * 9 + x] > g[y * 9 + x + 1] ? '1' : '0';
      let hex = '';
      for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
      const sc = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
      const oc = document.createElement('canvas');
      oc.width = Math.round(bmp.width * sc); oc.height = Math.round(bmp.height * sc);
      oc.getContext('2d').drawImage(bmp, 0, 0, oc.width, oc.height);
      const base64 = oc.toDataURL('image/jpeg', 0.88).split(',')[1];
      bmp.close();
      return { dhash: hex, avgRgb: [Math.round(sr / g.length), Math.round(sg / g.length), Math.round(sb / g.length)], base64 };
    } catch { return null; }
  }, imageUrl);
}

async function main() {
  const rawCatalog = JSON.parse(fs.readFileSync('catalog.json', 'utf-8'));
  const existingCards = Array.isArray(rawCatalog) ? rawCatalog : rawCatalog.cards || [];
  let nextSeq = 4000;
  for (const c of existingCards) {
    const m = String(c.id || '').match(/_(\d+)$/);
    if (m) nextSeq = Math.max(nextSeq, Number(m[1]) + 1);
  }

  const { chromium } = await import('playwright');
  fs.mkdirSync('cards_clean', { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ locale: 'ja-JP', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36' })).newPage();

  const knownHashes = existingCards.map((c) => c.dhash).filter(Boolean);
  const seenItemIds = new Set(existingCards.map((c) => c.mercariItemId).filter(Boolean));
  const newCards = [];

  for (const g of ALL_GROUPS) {
    const albums = await fetchAlbums(g.group);
    const defaultAlb = albums[0] || { albumId: `${norm(g.group).slice(0, 6)}_card`, albumName: '公式トレカ', norm: '', itunesCollectionId: '' };
    console.log(`\n▶ [${g.group}] アンバサダー＋画像認識収集開始...`);

    for (const member of g.members) {
      try {
        const hits = await searchMercariIdsViaBing(page, `${g.group} ${member} トレカ`);
        let added = 0, dup = 0;

        for (const it of hits) {
          if (added >= MAX_PER_MEMBER) break;
          if (seenItemIds.has(it.itemId)) continue;
          const nt = norm(it.title);
          if (EXCLUDE_WORDS.some((w) => nt.includes(norm(w)))) continue;
          if (!nt.includes(norm(member))) continue;
          seenItemIds.add(it.itemId);

          const ambImg = `https://ambassador-system.mercari.com/v1/i?id=${it.itemId}&svc=m`;
          const sig = await verifyAndHashImage(page, ambImg);
          if (!sig) continue;
          if (knownHashes.some((h) => hamming(h, sig.dhash) <= DHASH_THRESHOLD)) { dup++; continue; }
          knownHashes.push(sig.dhash);

          const alb = albums.find((a) => a.norm.length >= 3 && nt.includes(a.norm)) || defaultAlb;
          const id = `pk_amb_${String(nextSeq++).padStart(4, '0')}`;
          const imgPath = `cards_clean/${id}.jpg`;
          fs.writeFileSync(imgPath, Buffer.from(sig.base64, 'base64'));

          const priceMatch = it.title.match(/[¥￥]\s*([0-9,]{3,7})/);
          const referencePrice = priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : null;

          newCards.push({
            id, albumId: alb.albumId, albumName: alb.albumName, member, name: member, kpopGroup: g.group,
            image: imgPath, cleanPhoto: imgPath, photo: imgPath, itunesCollectionId: alb.itunesCollectionId,
            referencePrice, mercariItemId: it.itemId,
            affiliateUrl: `https://jp.mercari.com/item/${it.itemId}?afid=${MERCARI_AFID}&source_location=share&utm_medium=share&utm_source=ios`,
            dhash: sig.dhash, avgRgb: sig.avgRgb
          });
          added++;
        }
        console.log(`  ✓ ${member}: +${added}枚追加（重複絵柄除外: ${dup}枚 / 累計新規: ${newCards.length}枚）`);
      } catch { console.warn(`  ⚠ ${member} スキップ`); }
      await sleep(1000);
    }

    const merged = [...existingCards, ...newCards];
    if (Array.isArray(rawCatalog)) fs.writeFileSync('catalog.json', JSON.stringify({ cards: merged }, null, 2));
    else { rawCatalog.cards = merged; fs.writeFileSync('catalog.json', JSON.stringify(rawCatalog, null, 2)); }
  }

  await browser.close();
  console.log(`\n🎉 完了！新規 ${newCards.length}枚を登録しました！`);
}
main();
