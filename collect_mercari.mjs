import fs from 'fs';

// ===================== 設定 =====================
const CONTACT = process.env.MYBIAS_CONTACT || 'mybias.support@gmail.com';
if (!CONTACT) {
  console.error('環境変数 MYBIAS_CONTACT に連絡先メールアドレスを設定してください');
  process.exit(1);
}
const UA_TOKEN = 'MyBiasCatalogBot';
const UA = `${UA_TOKEN}/1.0 (+${CONTACT})`;

const MERCARI_AFID = '4127781240';
const MAX_PER_MEMBER = 200;
const DHASH_THRESHOLD = 5;
const REQUIRE_ALBUM = false;
const SAVE_IMAGES = true;
const DETAIL_PRICE_LIMIT = 20;

const MIN_INTERVAL_MS = {
  'jp.mercari.com': 3000,
  'static.mercdn.net': 1000,
  'itunes.apple.com': 1500
};
const DEFAULT_INTERVAL_MS = 3000;

const CATALOG_PATH = 'catalog.json';
const BLOCKLIST_PATH = 'blocklist.json';
const LOG_DIR = 'logs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REMAINING_GROUPS = [
  { group: 'IVE', aliases: ['ive', 'アイヴ', 'アイブ'], members: ['ユジン', 'ガウル', 'レイ', 'ウォニョン', 'リズ', 'イソ'] },
  { group: 'LE SSERAFIM', aliases: ['le sserafim', 'lesserafim', 'ルセラフィム'], members: ['サクラ', 'チェウォン', 'ユンジン', 'カズハ', 'ウンチェ'] },
  { group: 'NewJeans', aliases: ['newjeans', 'new jeans', 'ニュージーンズ'], members: ['ミンジ', 'ハニ', 'ダニエル', 'ヘリン', 'ヘイン'] },
  { group: 'TWICE', aliases: ['twice', 'トゥワイス'], members: ['ナヨン', 'ジョンヨン', 'モモ', 'サナ', 'ジヒョ', 'ミナ', 'ダヒョン', 'チェヨン', 'ツウィ'] },
  { group: 'Hearts2Hearts', aliases: ['hearts2hearts', 'h2h', 'ハーツトゥハーツ', 'ハーツ2ハーツ'], members: ['ユハ', 'ジュウン', 'エイナ', 'ジウ', 'カルメン', 'ステラ', 'イェオン', 'イアン'] },
  { group: 'SEVENTEEN', aliases: ['seventeen', 'セブチ', 'セブンティーン'], members: ['エスクプス', 'ジョンハン', 'ジョシュア', 'ジュン', 'ホシ', 'ウォヌ', 'ウジ', 'ディエイト', 'ミンギュ', 'ドギョム', 'スングァン', 'バーノン', 'ディノ'] },
  { group: 'Stray Kids', aliases: ['stray kids', 'straykids', 'skz', 'スキズ', 'ストレイキッズ'], members: ['バンチャン', 'リノ', 'チャンビン', 'ヒョンジン', 'ハン', 'フィリックス', 'スンミン', 'アイエン'] },
  { group: 'ENHYPEN', aliases: ['enhypen', 'エンハイフン', 'エンハイプン'], members: ['ジョンウォン', 'ヒスン', 'ジェイ', 'ジェイク', 'ソンフン', 'ソヌ', 'ニキ'] },
  { group: 'TOMORROW X TOGETHER', aliases: ['tomorrow x together', 'tomorrowxtogether', 'txt', 'トゥモローバイトゥゲザー', 'トゥバトゥ'], members: ['スビン', 'ヨンジュン', 'ボムギュ', 'テヒョン', 'ヒュニンカイ'] },
  { group: 'RIIZE', aliases: ['riize', 'ライズ'], members: ['ショウタロウ', 'ウンソク', 'ソンチャン', 'ウォンビン', 'ソヒ', 'アントン'] },
  { group: 'ZEROBASEONE', aliases: ['zerobaseone', 'zb1', 'ゼロベースワン', 'ゼベワン'], members: ['ソンハンビン', 'キムジウン', 'ジャンハオ', 'ソクマシュー', 'キムテレ', 'リッキー', 'キムギュビン', 'パクゴヌク', 'ハンユジン'] },
  { group: 'ATEEZ', aliases: ['ateez', 'エイティーズ'], members: ['ホンジュン', 'ソンファ', 'ユンホ', 'ヨサン', 'サン', 'ミンギ', 'ウヨン', 'ジョンホ'] },
  { group: 'NMIXX', aliases: ['nmixx', 'エンミックス'], members: ['リリー', 'ヘウォン', 'ソリュン', 'ベイ', 'ジウ', 'ギュジン'] },
  { group: 'BABYMONSTER', aliases: ['babymonster', 'baby monster', 'ベビモン', 'ベイビーモンスター'], members: ['ルカ', 'パリタ', 'アサ', 'アヒョン', 'ラミ', 'ローラ', 'チキータ'] },
  { group: 'BTS', aliases: ['bts', '防弾少年団', 'バンタン'], members: ['ジン', 'シュガ', 'ジェイホープ', 'RM', 'ジミン', 'テテ', 'ジョングク'] },
  { group: 'BLACKPINK', aliases: ['blackpink', 'ブラックピンク', 'ブラピ'], members: ['ジス', 'ジェニー', 'ロゼ', 'リサ'] },
  { group: 'TREASURE', aliases: ['treasure', 'トレジャー'], members: ['ヒョンソク', 'ジフン', 'ヨシ', 'ジュンギュ', 'ジェヒョク', 'アサヒ', 'ドヨン', 'ハルト', 'ジョンウ', 'ジョンファン'] },
  { group: 'BOYNEXTDOOR', aliases: ['boynextdoor', 'bnd', 'ボイネクストドア', 'ボネクド'], members: ['ソンホ', 'リウ', 'ジェヒョン', 'テサン', 'イハン', 'ウンハク'] },
  { group: 'TWS', aliases: ['tws', 'トゥアス'], members: ['シニュ', 'ドフン', 'ヨンジェ', 'ハンジン', 'ジフン', 'ギョンミン'] },
  { group: 'KISS OF LIFE', aliases: ['kiss of life', 'kiof', 'キスオブライフ', 'キオラ'], members: ['ジュリー', 'ナッティ', 'ベル', 'ハヌル'] },
  { group: 'ME:I', aliases: ['me:i', 'ミーアイ'], members: ['笠原桃奈', '村上璃杏', '高見文寧', '櫻井美羽', '山本すず', '佐々木心菜', '飯田栞月', '清水恵子', '石井蘭', '海老原鼓', '加藤心'] },
  { group: 'izna', aliases: ['izna', 'イズナ'], members: ['マイ', 'ジミン', 'ジユン', 'ココ', 'サラン', 'ジョンウン', 'セビ'] }
];

const EXCLUDE = [
  'まとめ売り', 'セット', '空箱', 'cdのみ', 'トレカなし', 'スローガン',
  'うちわ', '缶バッジ', 'アクスタ', '非公式', '自作', 'ソンムル', 'ケース', 'バインダー'
];

// ===================== 文字列ユーティリティ =====================
const strictNorm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’`\-_:：・!！?？/\\()[\]{}「」『』【】、。・\s]/g, '');

const kataToHira = (s) =>
  String(s || '').replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));

const hiraToKata = (s) =>
  String(s || '').replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));

function expandVariants(input) {
  const n = strictNorm(input);
  if (!n || n.length < 2) return [];
  return Array.from(new Set([n, kataToHira(n), hiraToKata(n)]));
}

const nfkcLower = (s) => String(s || '').normalize('NFKC').toLowerCase();

function matchesGroup(title, aliases) {
  const t = nfkcLower(title);
  const tc = t.replace(/\s+/g, '');
  return aliases.some((a) => {
    const al = nfkcLower(a);
    if (/^[\x00-\x7f]+$/.test(al)) {
      const esc = al.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?<![a-z])${esc}(?![a-z])`).test(t);
    }
    return tc.includes(al.replace(/\s+/g, ''));
  });
}

function extractPriceYen(rawText) {
  const s = String(rawText || '').normalize('NFKC');
  const matches = [
    ...s.matchAll(/[¥￥]\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,6})/g),
    ...s.matchAll(/([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,6})\s*円/g)
  ];
  for (const m of matches) {
    const val = Number(String(m[1]).replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 100 && val <= 100000) return val;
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

// ===================== ファイル入出力 =====================
function writeJsonAtomic(path, obj) {
  const tmp = `${path}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, path);
}

function appendJsonl(name, obj) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.appendFileSync(`${LOG_DIR}/${name}.jsonl`, JSON.stringify({ at: new Date().toISOString(), ...obj }) + '\n');
}

function loadBlocklist() {
  try {
    const j = JSON.parse(fs.readFileSync(BLOCKLIST_PATH, 'utf-8'));
    return { itemIds: new Set(j.itemIds || []), dhashes: j.dhashes || [] };
  } catch {
    return { itemIds: new Set(), dhashes: [] };
  }
}

// ===================== レート制限 / robots.txt =====================
class BlockedError extends Error {}

const lastReq = new Map();
async function throttle(url) {
  const host = new URL(url).hostname;
  const gap = MIN_INTERVAL_MS[host] ?? DEFAULT_INTERVAL_MS;
  const wait = (lastReq.get(host) || 0) + gap - Date.now();
  if (wait > 0) await sleep(wait);
  lastReq.set(host, Date.now());
}

function parseRobots(text, token) {
  const groups = [];
  let cur = null;
  let lastWasUA = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    const v = line.slice(i + 1).trim();
    if (k === 'user-agent') {
      if (!cur || !lastWasUA) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(v.toLowerCase());
      lastWasUA = true;
    } else if ((k === 'allow' || k === 'disallow') && cur) {
      cur.rules.push({ allow: k === 'allow', path: v });
      lastWasUA = false;
    } else {
      lastWasUA = false;
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && token.toLowerCase().includes(a)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return use.flatMap((g) => g.rules);
}

function robotsAllows(rules, pathAndQuery) {
  let best = null;
  for (const r of rules) {
    if (!r.path) continue;
    const re = new RegExp('^' + r.path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*'));
    if (!re.test(pathAndQuery)) continue;
    if (
      !best ||
      r.path.length > best.path.length ||
      (r.path.length === best.path.length && r.allow)
    ) {
      best = r;
    }
  }
  return !best || best.allow;
}

const robotsCache = new Map();
async function allowed(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    let rules = [];
    await throttle(`${u.origin}/robots.txt`);
    const r = await fetch(`${u.origin}/robots.txt`, { headers: { 'User-Agent': UA } });
    if (r.status === 404) {
      rules = [];
    } else if (!r.ok) {
      throw new Error(`robots.txt を取得できません(${u.origin} / ${r.status})。安全のため中止します`);
    } else {
      rules = parseRobots(await r.text(), UA_TOKEN);
    }
    robotsCache.set(u.origin, rules);
  }
  return robotsAllows(robotsCache.get(u.origin), u.pathname + u.search);
}

// ===================== 外部アクセス =====================
async function fetchAlbums(groupName) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(groupName)}&entity=album&country=JP&limit=15`;
  try {
    await throttle(url);
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    const seen = new Set();
    const out = [];
    for (const a of d.results || []) {
      const title = String(a.collectionName || '').replace(/\s*-\s*(EP|Single)$/i, '').trim();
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
  } catch (e) {
    console.error(`  ⚠ アルバム取得失敗(${groupName}): ${e.message}`);
    return [];
  }
}

async function getHashAndImg(ctx, work, url) {
  try {
    if (!(await allowed(url))) return null;
    await throttle(url);
    const r = await ctx.request.get(url, { timeout: 15000, headers: { 'User-Agent': UA } });
    if ([403, 429].includes(r.status())) throw new BlockedError(`画像取得で ${r.status()}`);
    if (!r.ok()) return null;
    const inB64 = (await r.body()).toString('base64');

    return await work.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes]));
      if (bmp.width < 80 || bmp.height < 80) {
        bmp.close();
        return null;
      }
      const hc = document.createElement('canvas');
      hc.width = 9;
      hc.height = 8;
      hc.getContext('2d').drawImage(
        bmp, bmp.width * 0.12, bmp.height * 0.12, bmp.width * 0.76, bmp.height * 0.76, 0, 0, 9, 8
      );
      const { data } = hc.getContext('2d').getImageData(0, 0, 9, 8);
      const g = [];
      let sr = 0, sg = 0, sb = 0;
      for (let i = 0; i < data.length; i += 4) {
        sr += data[i];
        sg += data[i + 1];
        sb += data[i + 2];
        g.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      }
      let bits = '';
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) bits += g[y * 9 + x] > g[y * 9 + x + 1] ? '1' : '0';
      }
      let hex = '';
      for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
      const sc = Math.min(1, 560 / Math.max(bmp.width, bmp.height));
      const oc = document.createElement('canvas');
      oc.width = Math.round(bmp.width * sc);
      oc.height = Math.round(bmp.height * sc);
      oc.getContext('2d').drawImage(bmp, 0, 0, oc.width, oc.height);
      const out64 = oc.toDataURL('image/jpeg', 0.86).split(',')[1];
      bmp.close();
      return { dhash: hex, avgRgb: [Math.round(sr / 72), Math.round(sg / 72), Math.round(sb / 72)], base64: out64 };
    }, inB64);
  } catch (e) {
    if (e instanceof BlockedError) throw e;
    console.error(`    ⚠ 画像処理失敗: ${e.message.slice(0, 120)}`);
    return null;
  }
}

async function fetchItemDetailPrice(ctx, itemId) {
  const url = `https://jp.mercari.com/item/${itemId}`;
  let p;
  try {
    if (!(await allowed(url))) return null;
    await throttle(url);
    p = await ctx.newPage();
    const resp = await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (resp && [403, 429].includes(resp.status())) throw new BlockedError(`詳細ページで ${resp.status()}`);
    await p.waitForSelector('script[type="application/ld+json"], [data-testid="price"]', { timeout: 6000 }).catch(() => {});
    return await p.evaluate(() => {
      for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          const j = JSON.parse(el.textContent || '{}');
          const v = Number(j?.offers?.price || j?.offers?.[0]?.price);
          if (v >= 100 && v <= 100000) return v;
        } catch {}
      }
      const priceEl = document.querySelector('[data-testid="price"], [class*="price"]');
      const txt = (priceEl?.textContent || document.body?.innerText || '').normalize('NFKC');
      const m = txt.match(/[¥￥]\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,6})/);
      if (m) {
        const v = Number(m[1].replace(/,/g, ''));
        if (v >= 100 && v <= 100000) return v;
      }
      return null;
    });
  } catch (e) {
    if (e instanceof BlockedError) throw e;
    return null;
  } finally {
    if (p) await p.close().catch(() => {});
  }
}

// ===================== 価格集計 =====================
function median(a) {
  const v = [...a].sort((x, y) => x - y);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}
function statsOf(list) {
  if (!list.length) return null;
  const v = list.map((p) => p.price);
  return { count: v.length, min: Math.min(...v), median: median(v), max: Math.max(...v) };
}
function recomputePriceStats(card) {
  const ps = card.prices || [];
  const all = ps.map((p) => p.price);
  const med = all.length >= 4 ? median(all) : 0;
  ps.forEach((p) => {
    p.outlier = all.length >= 4 && (p.price > med * 3 || p.price < med / 3);
  });
  const ok = ps.filter((p) => !p.outlier);
  const sold = statsOf(ok.filter((p) => p.kind === 'sold'));
  const listed = statsOf(ok.filter((p) => p.kind === 'listed'));
  card.priceStats = { sold, listed, currency: 'JPY', updatedAt: new Date().toISOString() };
  const ref = (sold && sold.median) || (listed && listed.median) || null;
  if (ref != null) card.referencePrice = ref;
}
function addPrice(card, { itemId, price, kind }) {
  card.prices = card.prices || [];
  if (card.prices.some((p) => p.itemId === itemId)) return false;
  card.prices.push({ itemId, price, kind, observedAt: new Date().toISOString().slice(0, 10) });
  recomputePriceStats(card);
  return true;
}

// ===================== メイン =====================
async function main() {
  if (!(await allowed('https://jp.mercari.com/search?keyword=test'))) {
    console.error('robots.txt が検索ページの自動取得を許可していません。収集を中止します。');
    console.error('手動CSV取り込みなど、許可された取得元に切り替えてください。');
    process.exit(1);
  }

  const rawCatalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf-8'));
  const existingCards = Array.isArray(rawCatalog) ? rawCatalog : rawCatalog.cards || [];
  const blocked = loadBlocklist();

  let nextSeq = 4000;
  for (const c of existingCards) {
    const m = String(c.id || '').match(/_(\d+)$/);
    if (m) nextSeq = Math.max(nextSeq, Number(m[1]) + 1);
  }

  const { chromium } = await import('playwright');
  fs.mkdirSync('cards_clean', { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const ctx = await browser.newContext({ locale: 'ja-JP', userAgent: UA });
  const page = await ctx.newPage();
  const work = await ctx.newPage();
  await work.setContent('<html><body></body></html>');

  const knownHashes = existingCards.filter((c) => c.dhash).map((c) => ({ h: c.dhash, id: c.id }));
  const seenItemIds = new Set(existingCards.map((c) => c.mercariItemId).filter(Boolean));
  const newCards = [];
  const cardById = new Map(existingCards.map((c) => [c.id, c]));
  const suffixes = ['トレカ', 'トレカ 特典', 'ラキドロ'];

  const save = () => {
    const merged = [...existingCards, ...newCards];
    if (Array.isArray(rawCatalog)) writeJsonAtomic(CATALOG_PATH, { cards: merged });
    else writeJsonAtomic(CATALOG_PATH, { ...rawCatalog, cards: merged });
  };

  let stopped = false;
  try {
    for (const g of REMAINING_GROUPS) {
      if (stopped) break;
      const albums = await fetchAlbums(g.group);
      console.log(`\n🚀 [${g.group}] 収集開始(現在カタログ ${existingCards.length + newCards.length}枚 / アルバム候補 ${albums.length})`);

      for (const member of g.members) {
        if (stopped) break;
        const st = { priceAdded: 0, sold: 0, added: 0, dup: 0, rejected: 0, imgFail: 0, albumHit: 0, priced: 0, found: 0 };

        for (const suf of suffixes) {
          if (st.added >= MAX_PER_MEMBER) break;
          const url = `https://jp.mercari.com/search?keyword=${encodeURIComponent(`${g.group} ${member} ${suf}`)}&status=on_sale%2Csold_out`;

          try {
            if (!(await allowed(url))) {
              console.error('  ⚠ robots.txtで禁止されているためスキップ');
              continue;
            }
            await throttle(url);
            const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
            if (resp && [403, 429].includes(resp.status())) {
              throw new BlockedError(`検索ページで ${resp.status()}`);
            }
            await page
              .waitForSelector('li[data-testid="item-cell"], img[src*="mercdn"]', { timeout: 6000 })
              .catch(() => {});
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
                const rawFull = [img?.getAttribute('alt') || '', cell.getAttribute?.('aria-label') || '', priceText, cell.textContent || '']
                  .join(' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                const sold = !!cell.querySelector('[data-testid="thumbnail-sticker"]') || /売り切れ|SOLD/i.test(rawFull);
                arr.push({ itemId: idMatch[1], title: rawFull.slice(0, 260), thumbUrl: src, sold });
              });
              return arr;
            });

            st.found += items.length;
            st.sold += items.filter((x) => x.sold).length;
            if (items.length === 0) {
              console.error(`  ⚠ 検索結果0件(title="${await page.title()}")。セレクタ変更または取得制限の可能性`);
            }

            const memberVars = expandVariants(member);

            for (const it of items) {
              if (st.added >= MAX_PER_MEMBER) break;
              if (seenItemIds.has(it.itemId) || blocked.itemIds.has(it.itemId)) continue;

              const nt = strictNorm(it.title);
              if (EXCLUDE.some((b) => nt.includes(strictNorm(b)))) continue;
              if (!matchesGroup(it.title, g.aliases)) continue;

              const itemVars = expandVariants(it.title);
              const isMemberMatch =
                nt.includes(strictNorm(member)) ||
                memberVars.some((mv) => itemVars.some((iv) => iv.includes(mv)));
              if (!isMemberMatch) continue;

              const matchedAlb = albums.find((a) => a.variants.some((v) => itemVars.some((tv) => tv.includes(v))));
              if (REQUIRE_ALBUM && !matchedAlb) {
                appendJsonl('rejected', { reason: 'unresolved_album', itemId: it.itemId, group: g.group, member, title: it.title.slice(0, 120) });
                st.rejected++;
                continue;
              }

              const origUrl = `https://static.mercdn.net/item/detail/orig/photos/${it.itemId}_1.jpg`;
              let res = await getHashAndImg(ctx, work, origUrl);
              if (!res && it.thumbUrl) res = await getHashAndImg(ctx, work, it.thumbUrl);
              if (!res) {
                st.imgFail++;
                continue;
              }

              if (blocked.dhashes.some((h) => hamming(h, res.dhash) <= DHASH_THRESHOLD)) {
                seenItemIds.add(it.itemId);
                appendJsonl('duplicates', { reason: 'blocklist', itemId: it.itemId, dhash: res.dhash });
                continue;
              }
              const dup = knownHashes.find((k) => hamming(k.h, res.dhash) <= DHASH_THRESHOLD);
              if (dup) {
                seenItemIds.add(it.itemId);
                appendJsonl('duplicates', { reason: 'similar_image', itemId: it.itemId, matchedCardId: dup.id, distance: hamming(dup.h, res.dhash) });
                const tgt = cardById.get(dup.id);
                const dupPrice = extractPriceYen(it.title);
                if (tgt && dupPrice && tgt.member === member && tgt.kpopGroup === g.group) {
                  if (addPrice(tgt, { itemId: it.itemId, price: dupPrice, kind: it.sold ? 'sold' : 'listed' })) st.priceAdded++;
                }
                st.dup++;
                continue;
              }

              const id = `pk_amb_${String(nextSeq++).padStart(5, '0')}`;
              let imgRef = origUrl;
              if (SAVE_IMAGES) {
                imgRef = `cards_clean/${id}.jpg`;
                fs.writeFileSync(imgRef, Buffer.from(res.base64, 'base64'));
              }
              knownHashes.push({ h: res.dhash, id });
              if (matchedAlb) st.albumHit++;

              let referencePrice = extractPriceYen(it.title);
              if (!referencePrice && st.added < DETAIL_PRICE_LIMIT) {
                referencePrice = await fetchItemDetailPrice(ctx, it.itemId);
              }
              if (referencePrice) st.priced++;

              newCards.push({
                id,
                albumId: matchedAlb ? matchedAlb.albumId : '',
                albumName: matchedAlb ? matchedAlb.albumName : '',
                albumResolved: !!matchedAlb,
                member,
                name: member,
                kpopGroup: g.group,
                image: imgRef,
                cleanPhoto: imgRef,
                photo: imgRef,
                imageSourceUrl: origUrl,
                itunesCollectionId: matchedAlb ? matchedAlb.itunesCollectionId : '',
                referencePrice,
                mercariItemId: it.itemId,
                affiliateUrl: `https://jp.mercari.com/item/${it.itemId}?afid=${MERCARI_AFID}&source_location=share&utm_medium=share&utm_source=ios`,
                dhash: res.dhash,
                avgRgb: res.avgRgb,
                fetchedAt: new Date().toISOString()
              });
              seenItemIds.add(it.itemId);
              const nc = newCards[newCards.length - 1];
              cardById.set(id, nc);
              nc.prices = [];
              if (referencePrice) addPrice(nc, { itemId: it.itemId, price: referencePrice, kind: it.sold ? 'sold' : 'listed' });
              st.added++;
            }
          } catch (e) {
            if (e instanceof BlockedError) {
              console.error(`\n⛔ アクセス制限を検知(${e.message})。回避はせず、ここで中断して保存します。時間を置いて再実行してください。`);
              stopped = true;
              break;
            }
            console.error(`  ⚠ ${member} / ${suf}: ${String(e.message).slice(0, 140)}`);
          }
        }

        console.log(
          `  ✓ ${member}: +${st.added}枚(検索ヒット ${st.found} / アルバム一致 ${st.albumHit} / 価格 ${st.priced} / 重複 ${st.dup} / アルバム未解決 ${st.rejected} / 画像失敗 ${st.imgFail} / 価格追加 ${st.priceAdded} / 売切検出 ${st.sold} / 累計新規 ${newCards.length})`
        );
      }
      save();
    }
  } finally {
    save();
    await browser.close();
  }

  console.log(`\n${stopped ? '⏸ 中断' : '🎉 完了'}: 新規 ${newCards.length}枚を追加しました。ログは ${LOG_DIR}/ を確認してください。`);
}

main().catch((e) => {
  console.error('致命的エラー:', e);
  process.exit(1);
});
