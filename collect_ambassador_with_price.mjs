import fs from 'fs';

const MERCARI_AFID = '4127781240';
const MAX_PER_MEMBER = 200;
const DHASH_THRESHOLD = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  { group: 'BABYMONSTER', members: ['ルカ','パリタ','アサ','アヒョン','ラミ','ローラ','チキータ'] },
  { group: 'BTS', members: ['ジン','シュガ','ジェイホープ','RM','ジミン','テテ','ジョングク'] },
  { group: 'BLACKPINK', members: ['ジス','ジェニー','ロゼ','リサ'] },
  { group: 'TREASURE', members: ['ヒョンソク','ジフン','ヨシ','ジュンギュ','ジェヒョク','アサヒ','ドヨン','ハルト','ジョンウ','ジョンファン'] },
  { group: 'BOYNEXTDOOR', members: ['ソンホ','リウ','ジェヒョン','テサン','イハン','ウンハク'] },
  { group: 'TWS', members: ['シニュ','ドフン','ヨンジェ','ハンジン','ジフン','ギョンミン'] },
  { group: 'KISS OF LIFE', members: ['ジュリー','ナッティ','ベル','ハヌル'] },
  { group: 'ME:I', members: ['笠原桃奈','村上璃杏','高見文寧','櫻井美羽','山本すず','佐々木心菜','飯田栞月','清水恵子','石井蘭','海老原鼓','加藤心'] },
  { group: 'izna', members: ['マイ','ジミン','ジユン','ココ','サラン','ジョンウン','セビ'] }
];

const EXCLUDE = ['まとめ売り','セット','空箱','cdのみ','トレカなし','スローガン','うちわ','缶バッジ','アクスタ','非公式','自作','ソンムル','ケース','バインダー'];
const BADGE_WORDS = ['匿名配送','匿名','即購入','メルカリ便','ゆうゆう','らくらく','24時間','発送','限定セール','タイムセール','値下げ','sold','送料無料','追跡','防水','硬質ケース','即購','メルカ','配送','セール'];

const strictNorm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/['’`\-_:：・!！?？/\\()[\]{}「」『』【】、。・\s]/g, '');
const kataToHira = (s) => String(s || '').replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
const hiraToKata = (s) => String(s || '').replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));

function expandVariants(input) {
  const n = strictNorm(input);
  if (!n || n.length < 2) return [];
  return Array.from(new Set([n, kataToHira(n), hiraToKata(n)]));
}

function extractPriceYen(rawText) {
  const s = String(rawText || '').normalize('NFKC');
  const matches = [
    ...s.matchAll(/[¥￥]\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,6})/g),
    ...s.matchAll(/([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,6})\s*円/g)
  ];
  for (const m of matches) {
    const val = Number(String(m[1]).replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 300 && val <= 100000) return val;
  }
  return null;
}

// 検索一覧で価格が取れなかった場合、商品ページから価格を確実に取得
async function fetchItemDetailPrice(page, itemId) {
  try {
    const p = await page.context().newPage();
    await p.goto(`https://jp.mercari.com/item/${itemId}`, { waitUntil: 'domcontentloaded', timeout: 12000 });
    const price = await p.evaluate(() => {
      const ld = [...document.querySelectorAll('script[type="application/ld+json"]')];
      for (const el of ld) {
        try {
          const j = JSON.parse(el.textContent || '{}');
          const offerPrice = j?.offers?.price || j?.offers?.[0]?.price;
          if (offerPrice && Number(offerPrice) >= 300 && Number(offerPrice) <= 100000) return Number(offerPrice);
        } catch {}
      }
      const priceEl = document.querySelector('[data-testid="price"], [class*="price"]');
      const txt = (priceEl?.textContent || document.body?.innerText || '').normalize('NFKC');
      const m = txt.match(/[¥￥]\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,6})/);
      if (m) {
        const v = Number(String(m[1]).replace(/,/g, ''));
        if (v >= 300 && v <= 100000) return v;
      }
      return null;
    });
    await p.close();
    return price;
  } catch {
    return null;
  }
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
        variants: expandVariants(title),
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
      const sc = Math.min(1, 560 / Math.max(bmp.width, bmp.height));
      const oc = document.createElement('canvas');
      oc.width = Math.round(bmp.width * sc); oc.height = Math.round(bmp.height * sc);
      oc.getContext('2d').drawImage(bmp, 0, 0, oc.width, oc.height);
      const b64 = oc.toDataURL('image/jpeg', 0.86).split(',')[1];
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
  const suffixes = ['トレカ', 'トレカ 特典', 'ラキドロ'];

  for (const g of ALL_GROUPS) {
    const albums = await fetchAlbums(g.group);
    console.log(`\n💴 [${g.group}] 価格確実取得＋収集開始（現在カタログ ${existingCards.length}枚）`);

    for (const member of g.members) {
      let added = 0, dupSkip = 0, albumMatchedCount = 0, pricedCount = 0;

      for (const suf of suffixes) {
        if (added >= MAX_PER_MEMBER) break;
        const url = `https://jp.mercari.com/search?keyword=${encodeURIComponent(`${g.group} ${member} ${suf}`)}&status=on_sale%2Csold_out`;
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
          await page.waitForSelector('li[data-testid="item-cell"], img[src*="mercdn"]', { timeout: 6000 }).catch(() => {});
          for (let s = 0; s < 4; s++) {
            await page.evaluate(() => window.scrollBy(0, 1800));
            await sleep(350);
          }

          const items = await page.evaluate(() => {
            const arr = [];
            document.querySelectorAll('li[data-testid="item-cell"], a[href*="/item/"]').forEach((el) => {
              const cell = el.closest('li[data-testid="item-cell"]') || el;
              const img = cell.querySelector('img');
              const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
              const href = cell.querySelector('a[href*="/item/"]')?.getAttribute('href') || el.getAttribute?.('href') || '';
              const idMatch = `${href} ${src}`.match(/(m\d{8,14})/);
              if (!idMatch) return;
              const priceText = [...cell.querySelectorAll('[class*="price"], [data-testid*="price"], span')]
                .map((n) => n.textContent || '')
                .join(' ');
              const rawFull = [
                img?.getAttribute('alt') || '',
                cell.getAttribute?.('aria-label') || '',
                priceText,
                cell.textContent || ''
              ].join(' ').replace(/\s+/g, ' ').trim();
              arr.push({ itemId: idMatch[1], title: rawFull.slice(0, 260), thumbUrl: src });
            });
            return arr;
          });

          for (const it of items) {
            if (added >= MAX_PER_MEMBER) break;
            if (seenItemIds.has(it.itemId)) continue;
            const nt = strictNorm(it.title);
            if (EXCLUDE.some((b) => nt.includes(strictNorm(b)))) continue;
            if (!nt.includes(strictNorm(member))) continue;
            seenItemIds.add(it.itemId);

            const origImgUrl = `https://static.mercdn.net/item/detail/orig/photos/${it.itemId}_1.jpg`;
            const res = (await getHashAndImg(page, origImgUrl)) || (it.thumbUrl ? await getHashAndImg(page, it.thumbUrl) : null);
            if (!res) continue;

            if (knownHashes.some((h) => hamming(h, res.dhash) <= DHASH_THRESHOLD)) { dupSkip++; continue; }

            const id = `pk_amb_${String(nextSeq++).padStart(5, '0')}`;
            const imgPath = `cards_clean/${id}.jpg`;
            fs.writeFileSync(imgPath, Buffer.from(res.base64, 'base64'));

            try {
              const { data } = await Promise.race([
                ocrWorker.recognize(imgPath),
                new Promise((_, rej) => setTimeout(() => rej(new Error('ocr_timeout')), 2500))
              ]);
              const ocrNorm = strictNorm(data?.text || '');
              if (BADGE_WORDS.some((w) => ocrNorm.includes(strictNorm(w)))) {
                fs.unlinkSync(imgPath);
                continue;
              }
            } catch {}

            knownHashes.push(res.dhash);
            const itemVars = expandVariants(it.title);
            const matchedAlb = albums.find((a) => a.variants.some((v) => itemVars.some((tv) => tv.includes(v))));
            if (matchedAlb) albumMatchedCount++;

            // 1. 検索カードから価格抽出 → 2. なければ商品ページから価格取得
            let referencePrice = extractPriceYen(it.title);
            if (!referencePrice && added < 25) {
              referencePrice = await fetchItemDetailPrice(page, it.itemId);
            }
            if (referencePrice) pricedCount++;

            newCards.push({
              id,
              albumId: matchedAlb ? matchedAlb.albumId : '',
              albumName: matchedAlb ? matchedAlb.albumName : '',
              member,
              name: member,
              kpopGroup: g.group,
              image: imgPath,
              cleanPhoto: imgPath,
              photo: imgPath,
              itunesCollectionId: matchedAlb ? matchedAlb.itunesCollectionId : '',
              referencePrice,
              mercariItemId: it.itemId,
              affiliateUrl: `https://jp.mercari.com/item/${it.itemId}?afid=${MERCARI_AFID}&source_location=share&utm_medium=share&utm_source=ios`,
              dhash: res.dhash,
              avgRgb: res.avgRgb
            });
            added++;
          }
        } catch {}
        await sleep(300);
      }

      console.log(`  ✓ ${member}: +${added}枚（アルバム一致: ${albumMatchedCount} / 価格取得: ${pricedCount} / 重複除外: ${dupSkip} / 累計新規: ${newCards.length}枚）`);
    }

    const merged = [...existingCards, ...newCards];
    if (Array.isArray(rawCatalog)) fs.writeFileSync('catalog.json', JSON.stringify({ cards: merged }, null, 2));
    else { rawCatalog.cards = merged; fs.writeFileSync('catalog.json', JSON.stringify(rawCatalog, null, 2)); }
  }

  await ocrWorker.terminate();
  await browser.close();
  console.log(`\n🎉 価格取得つき収集完了！新規 ${newCards.length}枚を追加しました！`);
}
main();
