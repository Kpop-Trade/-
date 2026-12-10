import fs from 'fs';
import path from 'path';

const MERCARI_AFID = '4127781240';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_PER_MEMBER = 40;
const DHASH_THRESHOLD = 10;

const ALL_GROUPS = [
  { group: 'ILLIT', members: ['ユナ','ミンジュ','モカ','ウォンヒ','イロハ'] },
  { group: 'aespa', members: ['カリナ','ジゼル','ウィンター','ニンニン'] },
  { group: 'IVE', members: ['ユジン','ガウル','レイ','ウォニョン','リズ','イソ'] },
  { group: 'LE SSERAFIM', members: ['サクラ','チェウォン','ユンジン','カズハ','ウンチェ'] },
  { group: 'NewJeans', members: ['ミンジ','ハニ','ダニエル','ヘリン','ヘイン'] },
  { group: 'TWICE', members: ['ナヨン','ジョンヨン','モモ','サナ','ジヒョ','ミナ','ダヒョン','チェヨン','ツウィ'] },
  { group: 'Hearts2Hearts', members: ['ユハ','ジュウン','エイナ','ジウ','カルメン','ステラ','イェオン','イアン'] },
  { group: 'SEVENTEEN', members: ['エスクプス','ジョンハン','ジョシュア','ジュン','ホシ','ウォヌ','ウジ','ディエイト','ミンギュ','ドギョム','スングァン','バーノン','ディノ'] },
  { group: 'Stray Kids', members: ['バンチャン','リノ','チャンビン','ヒョンジン','ハン','フィリックス','スンミン','アイエン'] },
  { group: 'ENHYPEN', members: ['ジョンウォン','ヒスン','ジェイ','ジェイク','ソンフン','ソヌ','ニキ'] },
  { group: 'TOMORROW X TOGETHER', members: ['スビン','ヨンジュン','ボムギュ','テヒョン','ヒュニンカイ'] },
  { group: 'RIIZE', members: ['ショウタロウ','ウンソク','ソンチャン','ウォンビン','ソヒ','アントン'] },
  { group: 'ZEROBASEONE', members: ['ソンハンビン','キムジウン','ジャンハオ','ソクマシュー','キムテレ','リッキー','キムギュビン','パクゴヌク','ハンユジン'] },
  { group: 'ATEEZ', members: ['ホンジュン','ソンファ','ユンホ','ヨサン','サン','ミンギ','ウヨン','ジョンホ'] },
  { group: 'NMIXX', members: ['リリー','ヘウォン','ソリュン','ベイ','ジウ','ギュジン'] },
  { group: 'BABYMONSTER', members: ['ルカ','パリタ','アサ','アヒョン','ラミ','ローラ','チキータ'] }
];

const EXCLUDE = ['まとめ売り','セット','空箱','cdのみ','トレカなし','スローガン','うちわ','缶バッジ','アクスタ','非公式','自作','ソンムル','ケース','バインダー'];
const BADGE_WORDS = ['匿名配送','匿名','即購入','メルカリ便','ゆうゆう','らくらく','24時間','発送','限定セール','タイムセール','値下げ','sold','送料無料','追跡','防水','硬質ケース','即購','メルカ','配送','セール'];

const strictNorm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/['’`\-_:：・!！?？/\\()[\]{}「」『』【】、。・\s]/g, '');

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
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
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
        norm: strictNorm(title),
        itunesCollectionId: String(a.collectionId || '')
      });
    }
    return out.slice(0, 12);
  } catch { return []; }
}

async function getHashAndImg(page, url) {
  return await page.evaluate(async (u) => {
    try {
      const res = await fetch(u);
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      if (bmp.width < 80 || bmp.height < 80) { bmp.close(); return null; }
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
      let bits = '';
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += g[y * 9 + x] > g[y * 9 + x + 1] ? '1' : '0';
      let hex = '';
      for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
      const sc = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
      const oc = document.createElement('canvas');
      oc.width = Math.round(bmp.width * sc); oc.height = Math.round(bmp.height * sc);
      oc.getContext('2d').drawImage(bmp, 0, 0, oc.width, oc.height);
      const b64 = oc.toDataURL('image/jpeg', 0.88).split(',')[1];
      bmp.close();
      return { dhash: hex, avgRgb: [Math.round(sr / 72), Math.round(sg / 72), Math.round(sb / 72)], base64: b64 };
    } catch { return null; }
  }, url);
}

async function main() {
  const { createWorker } = await import('tesseract.js');
  const ocrWorker = await createWorker('eng');

  const rawCatalog = JSON.parse(fs.readFileSync('catalog.json', 'utf-8'));
  const existingCards = Array.isArray(rawCatalog) ? rawCatalog : rawCatalog.cards || [];
  let nextSeq = 4000;
  for (const c of existingCards) {
    const m = String(c.id || '').match(/_(\d+)$/);
    if (m) nextSeq = Math.max(nextSeq, Number(m[1]) + 1);
  }

  const { chromium } = await import('playwright');
  fs.mkdirSync('cards_clean', { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const page = await (await browser.newContext({
    locale: 'ja-JP',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36'
  })).newPage();

  const knownHashes = existingCards.map((c) => c.dhash).filter(Boolean);
  const seenItemIds = new Set(existingCards.map((c) => c.mercariItemId).filter(Boolean));
  const newCards = [];

  for (const g of ALL_GROUPS) {
    const albums = await fetchAlbums(g.group);
    const fallbackAlbum = albums[0] || { albumId: `${strictNorm(g.group).slice(0, 6)}_photocard`, albumName: '公式トレカ', norm: '', itunesCollectionId: '' };
    console.log(`\n🚀 [${g.group}] アンバサダー＋画像認識収集開始...`);

    for (const member of g.members) {
      const url = `https://jp.mercari.com/search?keyword=${encodeURIComponent(`${g.group} ${member} トレカ`)}&status=on_sale%2Csold_out`;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForSelector('li[data-testid="item-cell"], img[src*="mercdn"]', { timeout: 8000 }).catch(() => {});
        for (let s = 0; s < 3; s++) {
          await page.evaluate(() => window.scrollBy(0, 1600));
          await sleep(700);
        }

        // 前回成功したのと同じセレクタで画像URLとタイトルを取り、URL内の mXXXXXXXXX を抽出！
        const items = await page.evaluate(() => {
          const arr = [];
          document.querySelectorAll('li[data-testid="item-cell"], a[href*="/item/"]').forEach((el) => {
            const img = el.querySelector('img');
            const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
            const href = el.getAttribute?.('href') || el.querySelector('a')?.getAttribute('href') || '';
            const idMatch = `${href} ${src}`.match(/(m\d{8,14})/);
            if (!idMatch) return;
            const title = (img?.getAttribute('alt') || el.textContent || '').replace(/\s+/g, ' ').trim();
            arr.push({ itemId: idMatch[1], title: title.slice(0, 150), thumbUrl: src });
          });
          return arr;
        });

        let added = 0, ocrSkip = 0, dupSkip = 0;

        for (const it of items) {
          if (added >= MAX_PER_MEMBER) break;
          if (seenItemIds.has(it.itemId)) continue;
          const nt = strictNorm(it.title);
          if (EXCLUDE.some((b) => nt.includes(strictNorm(b)))) continue;
          if (!nt.includes(strictNorm(member))) continue;
          seenItemIds.add(it.itemId);

          // メルカリアンバサダー公式画像（検索サムネイルのバッジなし元画像）を取得
          const origImgUrl = `https://static.mercdn.net/item/detail/orig/photos/${it.itemId}_1.jpg`;
          const res = (await getHashAndImg(page, origImgUrl)) || (it.thumbUrl ? await getHashAndImg(page, it.thumbUrl) : null);
          if (!res) continue;

          if (knownHashes.some((h) => hamming(h, res.dhash) <= DHASH_THRESHOLD)) { dupSkip++; continue; }

          const id = `pk_amb_${String(nextSeq++).padStart(4, '0')}`;
          const imgPath = `cards_clean/${id}.jpg`;
          fs.writeFileSync(imgPath, Buffer.from(res.base64, 'base64'));

          // OCR文字チェック（「即購入」「メルカリ便」「匿名配送」等の焼き付き画像を自動除外）
          try {
            const { data } = await ocrWorker.recognize(imgPath);
            const ocrNorm = strictNorm(data?.text || '');
            if (BADGE_WORDS.some((w) => ocrNorm.includes(strictNorm(w)))) {
              fs.unlinkSync(imgPath);
              ocrSkip++;
              continue;
            }
          } catch {}

          knownHashes.push(res.dhash);
          const alb = albums.find((a) => a.norm.length >= 3 && nt.includes(a.norm)) || fallbackAlbum;
          const referencePrice = extractPriceYen(it.title);

          newCards.push({
            id, albumId: alb.albumId, albumName: alb.albumName, member, name: member, kpopGroup: g.group,
            image: imgPath, cleanPhoto: imgPath, photo: imgPath, itunesCollectionId: alb.itunesCollectionId,
            referencePrice, mercariItemId: it.itemId,
            affiliateUrl: `https://jp.mercari.com/item/${it.itemId}?afid=${MERCARI_AFID}&source_location=share&utm_medium=share&utm_source=ios`,
            dhash: res.dhash, avgRgb: res.avgRgb
          });
          added++;
        }
        console.log(`  ✓ ${member}: +${added}枚追加（ヒット: ${items.length} / 文字除外: ${ocrSkip} / 重複除外: ${dupSkip} / 累計: ${newCards.length}枚）`);
      } catch { console.warn(`  ⚠ ${member} スキップ`); }
      await sleep(1200);
    }

    const merged = [...existingCards, ...newCards];
    if (Array.isArray(rawCatalog)) fs.writeFileSync('catalog.json', JSON.stringify({ cards: merged }, null, 2));
    else { rawCatalog.cards = merged; fs.writeFileSync('catalog.json', JSON.stringify(rawCatalog, null, 2)); }
  }

  await ocrWorker.terminate();
  await browser.close();
  console.log(`\n🎉 完了！新規 ${newCards.length}枚を登録しました！`);
}
main();
