import fs from 'fs';
import path from 'path';

const MERCARI_AFID = '4127781240';
const MAX_PER_MEMBER = 40;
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

const EXCLUDE_TITLE_WORDS = [
  'まとめ売り', 'セット', '空箱', 'cdのみ', 'トレカなし', 'スローガン',
  'うちわ', '缶バッジ', 'アクスタ', '非公式', '自作', 'ソンムル', 'ケース', 'バインダー'
];

const IMAGE_BADGE_WORDS = [
  '匿名配送', '匿名', '即購入', 'メルカリ便', 'ゆうゆう', 'らくらく',
  '24時間', '発送', '限定セール', 'タイムセール', '値下げ', 'sold',
  '送料無料', '追跡', '防水', '硬質ケース', '即購', 'メルカ', '配送', 'セール'
];

const PHRASE_VARIANTS = [
  ['igotyaback', 'igotyourback', 'あいごっとゆあばっく', 'アイゴットユアバック', 'アイゴットユアバッグ', 'あいごっとゆあばっぐ'],
  ['superrealme', 'スーパーリアルミー', 'すーぱーりあるみー'],
  ['magnetic', 'マグネティック', 'まぐねてぃっく'],
  ['armageddon', 'アルマゲドン', 'あるまげどん'],
  ['supernova', 'スーパーノヴァ', 'スーパーノバ', 'すーぱーのば'],
  ['whiplash', 'ウィップラッシュ', 'うぃっぷらっしゅ'],
  ['drama', 'ドラマ', 'どらま'],
  ['spicy', 'スパイシー', 'すぱいしー'],
  ['loveletter', 'ラブレター', 'らぶれたー'],
  ['focus', 'フォーカス', 'ふぉーかす']
];

const VARIANT_TO_CANONICAL = new Map();
const CANONICAL_TO_VARIANTS = new Map();

function strictNorm(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’`\-_:：・!！?？/\\()[\]{}「」『』【】、。・\s]/g, '');
}

const kataToHira = (s) => String(s || '').replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
const hiraToKata = (s) => String(s || '').replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));

(function initVariants() {
  for (const group of PHRASE_VARIANTS) {
    const canon = strictNorm(group[0]);
    const set = new Set([canon]);
    for (const raw of group) {
      const n = strictNorm(raw);
      const h = kataToHira(n);
      const k = hiraToKata(n);
      set.add(n);
      set.add(h);
      set.add(k);
      VARIANT_TO_CANONICAL.set(n, canon);
      VARIANT_TO_CANONICAL.set(h, canon);
      VARIANT_TO_CANONICAL.set(k, canon);
    }
    CANONICAL_TO_VARIANTS.set(canon, set);
  }
})();

function expandVariants(input) {
  const out = new Set();
  const add = (str) => {
    const n = strictNorm(str);
    if (!n) return;
    out.add(n);
    out.add(kataToHira(n));
    out.add(hiraToKata(n));
    const canon = VARIANT_TO_CANONICAL.get(n) || VARIANT_TO_CANONICAL.get(kataToHira(n));
    if (canon && CANONICAL_TO_VARIANTS.has(canon)) {
      for (const v of CANONICAL_TO_VARIANTS.get(canon)) {
        out.add(v);
        out.add(kataToHira(v));
        out.add(hiraToKata(v));
      }
    }
  };
  add(input);
  return Array.from(out).filter((v) => v.length >= 2);
}

function includesBroad(haystackText, needleText) {
  const hVars = expandVariants(haystackText);
  const nVars = expandVariants(needleText);
  if (hVars.length === 0 || nVars.length === 0) return false;
  return hVars.some((hv) => nVars.some((nv) => hv.includes(nv)));
}

function extractPriceYen(rawText) {
  const matches = [...String(rawText || '').matchAll(/[¥￥]\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,6})/g)];
  for (const m of matches) {
    const val = Number(String(m[1]).replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 200 && val <= 100000) return val;
  }
  return null;
}

function hamming(a, b) {
  if (!a || !b || a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

function colorDistance(rgb1, rgb2) {
  if (!rgb1 || !rgb2) return 999;
  return Math.hypot(rgb1[0] - rgb2[0], rgb1[1] - rgb2[1], rgb1[2] - rgb2[2]);
}

function buildAffiliateUrl(mercariItemId) {
  return `https://jp.mercari.com/item/${mercariItemId}?afid=${MERCARI_AFID}&source_location=share&utm_medium=share&utm_source=ios`;
}

function buildAmbassadorImageUrl(mercariItemId) {
  return `https://ambassador-system.mercari.com/v1/i?id=${mercariItemId}&svc=m`;
}

async function fetchAlbums(groupName) {
  try {
    const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(groupName)}&entity=album&country=JP&limit=15`);
    const d = await r.json();
    const seen = new Set();
    const out = [];
    for (const a of d.results || []) {
      const title = (a.collectionName || '').replace(/\s*-\s*(EP|Single)$/i, '').trim();
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      out.push({
        albumId: `${strictNorm(groupName).slice(0, 6)}_${strictNorm(title).slice(0, 12)}`,
        albumName: title,
        variants: expandVariants(title),
        itunesCollectionId: String(a.collectionId || '')
      });
    }
    return out.slice(0, 12);
  } catch {
    return [];
  }
}

async function computeVisualSignatureFromDataUrl(page, dataUrl) {
  return await page.evaluate(async (u) => {
    try {
      const res = await fetch(u);
      if (!res.ok) return null;
      const blob = await res.blob();
      const bmp = await createImageBitmap(blob);

      if (bmp.width < 80 || bmp.height < 80) {
        bmp.close();
        return null;
      }

      const hc = document.createElement('canvas');
      hc.width = 9;
      hc.height = 8;
      hc.getContext('2d').drawImage(bmp, bmp.width * 0.12, bmp.height * 0.12, bmp.width * 0.76, bmp.height * 0.76, 0, 0, 9, 8);
      const { data } = hc.getContext('2d').getImageData(0, 0, 9, 8);

      const g = [];
      let sumR = 0, sumG = 0, sumB = 0;
      for (let i = 0; i < data.length; i += 4) {
        sumR += data[i];
        sumG += data[i + 1];
        sumB += data[i + 2];
        g.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      }

      const pxCount = g.length;
      const meanLum = g.reduce((a, b) => a + b, 0) / pxCount;
      const variance = g.reduce((a, b) => a + (b - meanLum) ** 2, 0) / pxCount;

      if (variance < 140) {
        bmp.close();
        return null;
      }

      let bits = '';
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          bits += g[y * 9 + x] > g[y * 9 + x + 1] ? '1' : '0';
        }
      }
      let hex = '';
      for (let i = 0; i < 64; i += 4) {
        hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
      }

      const sc = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
      const oc = document.createElement('canvas');
      oc.width = Math.round(bmp.width * sc);
      oc.height = Math.round(bmp.height * sc);
      oc.getContext('2d').drawImage(bmp, 0, 0, oc.width, oc.height);
      const b64 = oc.toDataURL('image/jpeg', 0.88).split(',')[1];
      bmp.close();

      return {
        dhash: hex,
        avgRgb: [Math.round(sumR / pxCount), Math.round(sumG / pxCount), Math.round(sumB / pxCount)],
        base64: b64
      };
    } catch {
      return null;
    }
  }, dataUrl);
}

async function main() {
  console.log(`🚀 メルカリアンバサダー（afid=${MERCARI_AFID}）画像認識つき全自動収集を開始します...`);

  let ocrWorker = null;
  try {
    const { createWorker } = await import('tesseract.js');
    ocrWorker = await createWorker(['jpn', 'eng']);
    console.log('✅ OCR文字検出フィルター有効（「即購入」「メルカリ便」「匿名配送」等の焼き付き画像を自動除外します）');
  } catch {
    console.log('ℹ️ tesseract.js 未導入のためOCR文字除外はスキップします');
  }

  const catalogPath = path.resolve('catalog.json');
  const rawCatalog = fs.existsSync(catalogPath) ? JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) : { cards: [] };
  const existingCards = Array.isArray(rawCatalog) ? rawCatalog : rawCatalog.cards || [];

  let maxSeq = 3000;
  for (const c of existingCards) {
    const m = String(c.id || '').match(/_(\d+)$/);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  let nextSeq = maxSeq + 1;

  const { chromium } = await import('playwright');
  fs.mkdirSync('cards_clean', { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const page = await (await browser.newContext({
    locale: 'ja-JP',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36'
  })).newPage();

  const knownVisuals = [];
  console.log(`🧠 既存 catalog.json（${existingCards.length}件）の画像認識特徴量をインデックス化中...`);
  for (const c of existingCards) {
    if (c.dhash) {
      knownVisuals.push({ dhash: c.dhash, avgRgb: c.avgRgb || null });
      continue;
    }
    const rel = c.cleanPhoto || c.image || c.photo || '';
    const abs = rel ? path.resolve(rel) : '';
    if (abs && fs.existsSync(abs)) {
      const b64 = fs.readFileSync(abs).toString('base64');
      const sig = await computeVisualSignatureFromDataUrl(page, `data:image/jpeg;base64,${b64}`);
      if (sig) {
        c.dhash = sig.dhash;
        c.avgRgb = sig.avgRgb;
        knownVisuals.push({ dhash: sig.dhash, avgRgb: sig.avgRgb });
      }
    }
  }
  console.log(`✅ 既存トレカ ${knownVisuals.length}枚の視覚インデックス作成完了！`);

  const seenItemIds = new Set(existingCards.map((c) => c.mercariItemId).filter(Boolean));
  const newCards = [];

  for (const g of ALL_GROUPS) {
    const albums = await fetchAlbums(g.group);
    console.log(`\n▶ [${g.group}] 収集開始（メンバー ${g.members.length}名 / アルバム ${albums.length}件）`);

    for (const member of g.members) {
      const searchUrl = `https://jp.mercari.com/search?keyword=${encodeURIComponent(`${g.group} ${member} トレカ`)}&status=on_sale`;
      try {
        await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForSelector('a[href*="/item/m"]', { timeout: 8000 }).catch(() => {});
        for (let s = 0; s < 3; s++) {
          await page.evaluate(() => window.scrollBy(0, 1500));
          await sleep(650);
        }

        await page.waitForTimeout(2500);
        const items = await page.evaluate(() => {
          const out = [];
          const seen = new Set();
          function walk(root) {
            if (!root) return;
            root.querySelectorAll('a[href*="/item/m"], [data-testid="item-cell"]').forEach((el) => {
              const a = el.tagName === 'A' ? el : el.querySelector('a[href*="/item/m"]');
              const href = a?.getAttribute('href') || el.getAttribute('href') || '';
              const m = href.match(/\/item\/(m\d+)/);
              if (!m || seen.has(m[1])) return;
              seen.add(m[1]);
              const img = el.querySelector('img');
              const title = (img?.getAttribute('alt') || a?.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
              out.push({ itemId: m[1], title: title.slice(0, 160) });
            });
            root.querySelectorAll('*').forEach((n) => { if (n.shadowRoot) walk(n.shadowRoot); });
          }
          walk(document);
          return out;
        });

        let added = 0;
        let ocrBlocked = 0;
        let visualDupBlocked = 0;

        for (const it of items) {
          if (added >= MAX_PER_MEMBER) break;
          if (seenItemIds.has(it.itemId)) continue;

          const nt = strictNorm(it.title);
          if (EXCLUDE_TITLE_WORDS.some((w) => nt.includes(strictNorm(w)))) continue;
          if (!includesBroad(it.title, member)) continue;

          const itemVars = expandVariants(it.title);
          const alb = albums.find((a) => a.variants.some((v) => itemVars.some((tv) => tv.includes(v)))) || { albumId: `${strictNorm(g.group).slice(0, 6)}_photocard`, albumName: '公式トレカ', itunesCollectionId: '' };

          seenItemIds.add(it.itemId);

          const ambassadorImgUrl = buildAmbassadorImageUrl(it.itemId);
          const fetched = await computeVisualSignatureFromDataUrl(page, ambassadorImgUrl);
          if (!fetched) continue;

          const isSameArtwork = knownVisuals.some((kv) => {
            const dist = hamming(kv.dhash, fetched.dhash);
            if (dist <= DHASH_THRESHOLD) return true;
            if (dist <= DHASH_THRESHOLD + 3 && colorDistance(kv.avgRgb, fetched.avgRgb) < 18) return true;
            return false;
          });
          if (isSameArtwork) {
            visualDupBlocked++;
            continue;
          }

          const id = `pk_amb_${String(nextSeq++).padStart(4, '0')}`;
          const imgPath = `cards_clean/${id}.jpg`;
          const buf = Buffer.from(fetched.base64, 'base64');
          fs.writeFileSync(imgPath, buf);

          if (ocrWorker) {
            try {
              const { data } = await ocrWorker.recognize(imgPath);
              const ocrNorm = strictNorm(data?.text || '');
              if (IMAGE_BADGE_WORDS.some((w) => ocrNorm.includes(strictNorm(w)))) {
                fs.unlinkSync(imgPath);
                ocrBlocked++;
                continue;
              }
            } catch {}
          }

          knownVisuals.push({ dhash: fetched.dhash, avgRgb: fetched.avgRgb });
          const referencePrice = extractPriceYen(it.title);
          const affiliateUrl = buildAffiliateUrl(it.itemId);

          newCards.push({
            id,
            albumId: alb.albumId,
            albumName: alb.albumName,
            member,
            name: member,
            kpopGroup: g.group,
            image: imgPath,
            cleanPhoto: imgPath,
            photo: imgPath,
            itunesCollectionId: alb.itunesCollectionId,
            referencePrice,
            mercariItemId: it.itemId,
            affiliateUrl,
            ambassadorImageUrl,
            dhash: fetched.dhash,
            avgRgb: fetched.avgRgb
          });
          added++;
        }

        console.log(`  ✓ ${member}: +${added}枚追加（文字入り除外: ${ocrBlocked}枚 / 画像認識同一絵柄除外: ${visualDupBlocked}枚 / 累計新規: ${newCards.length}枚）`);
      } catch {
        console.warn(`  ⚠ ${member} スキップ`);
      }
      await sleep(1100);
    }

    const merged = [...existingCards, ...newCards];
    if (Array.isArray(rawCatalog)) fs.writeFileSync('catalog.json', JSON.stringify({ cards: merged }, null, 2));
    else {
      rawCatalog.cards = merged;
      fs.writeFileSync('catalog.json', JSON.stringify(rawCatalog, null, 2));
    }
  }

  if (ocrWorker) await ocrWorker.terminate();
  await browser.close();

  console.log(`\n🎉 画像認識＋アンバサダー全自動収集完了！新規 ${newCards.length}枚を登録しました！`);
}

main();
