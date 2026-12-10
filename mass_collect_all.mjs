import fs from 'fs';
import path from 'path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_PER_MEMBER = 50;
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
.replace(/['’`-_:：・!！?？/\()[]{}「」『』【】、。・\s]/g, '');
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
CANONICAL_TO_VARIANTS.set(canonical, set);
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
const norm = (s) => strictNorm(s);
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
async function fetchAlbums(groupName) {
try {
const r = await fetch(⁠https://itunes.apple.com/search?term=${encodeURIComponent(groupName)}&entity=album&country=JP&limit=15⁠);
const d = await r.json();
const seen = new Set();
const out = [];
for (const a of d.results || []) {
const title = (a.collectionName || '').replace(/\s*-\s*(EP|Single)$/i, '').trim();
if (!title || seen.has(title.toLowerCase())) continue;
seen.add(title.toLowerCase());
out.push({
albumId: ⁠${norm(groupName).slice(0, 6)}_${norm(title).slice(0, 12)}⁠,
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
async function getHashAndImg(page, url) {
return await page.evaluate(async (u) => {
try {
const res = await fetch(u);
if (!res.ok) return null;
const bmp = await createImageBitmap(await res.blob());
const hc = document.createElement('canvas');
hc.width = 9;
hc.height = 8;
hc.getContext('2d').drawImage(bmp, bmp.width * 0.12, bmp.height * 0.12, bmp.width * 0.76, bmp.height * 0.76, 0, 0, 9, 8);
const { data } = hc.getContext('2d').getImageData(0, 0, 9, 8);
const g = [];
for (let i = 0; i < data.length; i += 4) {
g.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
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
const sc = Math.min(1, 560 / Math.max(bmp.width, bmp.height));
const oc = document.createElement('canvas');
oc.width = Math.round(bmp.width * sc);
oc.height = Math.round(bmp.height * sc);
oc.getContext('2d').drawImage(bmp, 0, 0, oc.width, oc.height);
const b64 = oc.toDataURL('image/jpeg', 0.86).split(',')[1];
bmp.close();
return { dhash: hex, base64: b64 };
} catch {
return null;
}
}, url);
}
async function main() {
console.log('🧹 前回の途中追加分（pk_mc_*）を整理して、メンバー一致・アルバム一致・価格取得つきで再収集を開始します...');
const rawCatalog = JSON.parse(fs.readFileSync('catalog.json', 'utf-8'));
const existingCards = (Array.isArray(rawCatalog) ? rawCatalog : rawCatalog.cards || [])
.filter((c) => !String(c.id || '').startsWith('pk_mc_'));
if (fs.existsSync('cards_clean')) {
for (const f of fs.readdirSync('cards_clean')) {
if (f.startsWith('pk_mc_')) fs.unlinkSync(path.join('cards_clean', f));
}
}
let maxSeq = 2000;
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
const knownHashes = [];
const seenUrls = new Set();
const newCards = [];
for (const g of ALL_GROUPS) {
const albums = await fetchAlbums(g.group);
console.log(⁠\n🚀 [${g.group}] 収集開始（メンバー ${g.members.length}名 / 照合対象アルバム ${albums.length}件）⁠);
for (const member of g.members) {
const url = ⁠https://jp.mercari.com/search?keyword=${encodeURIComponent(⁠￼{member} トレカ⁠)}&status=on_sale%2Csold_out⁠;
try {
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
await page.waitForSelector('li[data-testid="item-cell"], img[src*="mercdn"]', { timeout: 8000 }).catch(() => {});
for (let s = 0; s < 3; s++) {
await page.evaluate(() => window.scrollBy(0, 1600));
await sleep(700);
}
const items = await page.evaluate(() => {
const arr = [];
document.querySelectorAll('li[data-testid="item-cell"], a[href*="/item/"]').forEach((el) => {
const img = el.querySelector('img');
const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
const title = (img?.getAttribute('alt') || el.textContent || '').replace(/\s+/g, ' ').trim();
if (src && src.startsWith('http')) arr.push({ title: title.slice(0, 140), imageUrl: src });
});
return arr;
});
let added = 0;
let dup = 0;
let noAlbum = 0;
for (const it of items) {
if (added >= MAX_PER_MEMBER) break;
if (seenUrls.has(it.imageUrl) || (!it.imageUrl.includes('mercdn') && !it.imageUrl.includes('mercari'))) continue;
const nt = norm(it.title);
if (EXCLUDE.some((b) => nt.includes(norm(b)))) continue;
if (!includesBroad(it.title, member)) continue;
const itemVars = expandVariants(it.title);
const alb = albums.find((a) => a.variants.some((v) => itemVars.some((tv) => tv.includes(v))));
if (!alb) {
noAlbum++;
continue;
}
seenUrls.add(it.imageUrl);
const res = await getHashAndImg(page, it.imageUrl);
if (!res) continue;
if (knownHashes.some((h) => hamming(h, res.dhash) <= DHASH_THRESHOLD)) {
dup++;
continue;
}
knownHashes.push(res.dhash);
const id = ⁠pk_mc_${String(nextSeq++).padStart(4, '0')}⁠;
const imgPath = ⁠cards_clean/${id}.jpg⁠;
fs.writeFileSync(imgPath, Buffer.from(res.base64, 'base64'));
const referencePrice = extractPriceYen(it.title);
newCards.push({
id,
albumId: alb.albumId,
albumName: alb.albumName,
member,
name: member,
kpopGroup: g.group,
image: imgPath,
cleanPhoto: imgPath,
itunesCollectionId: alb.itunesCollectionId,
photo: imgPath,
referencePrice
});
added++;
}
console.log(⁠  ✓ ${member}: +${added}枚追加（アルバム不一致除外: ${noAlbum}枚 / 重複除外: ${dup}枚 / 累計新規: ${newCards.length}枚）⁠);
} catch {
console.warn(⁠  ⚠ ${member} 取得スキップ⁠);
}
await sleep(1200);
}
const merged = [...existingCards, ...newCards];
if (Array.isArray(rawCatalog)) fs.writeFileSync('catalog.json', JSON.stringify({ cards: merged }, null, 2));
else {
rawCatalog.cards = merged;
fs.writeFileSync('catalog.json', JSON.stringify(rawCatalog, null, 2));
}
}
await browser.close();
console.log(⁠\n🎉 再収集完了！メンバー・アルバム一致の新規 ${newCards.length}枚を追加しました（catalog.json 合計 ${existingCards.length + newCards.length}枚）⁠);
}
main();
