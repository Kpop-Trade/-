import fs from 'fs';

const CATALOG_PATH = 'catalog.json';
const BLOCKLIST_PATH = 'blocklist.json';
const LOG_DIR = 'logs';

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const ids = args.filter((a) => /^m\d{8,14}$/.test(a));
const hashes = [];
let reason = '';
args.forEach((a, i) => {
  if (a === '--hash' && args[i + 1]) hashes.push(args[i + 1]);
  if (a === '--reason' && args[i + 1]) reason = args[i + 1];
});

if (!ids.length && !hashes.length) {
  console.error('使い方: node takedown.mjs <mercariItemId...> [--hash <dhash>] [--reason "理由"] [--dry-run]');
  process.exit(1);
}

const writeJsonAtomic = (p, obj) => {
  fs.writeFileSync(`${p}.tmp`, JSON.stringify(obj, null, 2));
  fs.renameSync(`${p}.tmp`, p);
};

const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf-8'));
const cards = Array.isArray(raw) ? raw : raw.cards || [];
const targets = cards.filter((c) => ids.includes(c.mercariItemId) || hashes.includes(c.dhash));

console.log(`削除対象: ${targets.length}枚`);
targets.forEach((c) => console.log(`  - ${c.id} ${c.kpopGroup} ${c.member} (${c.mercariItemId})`));
if (dry) {
  console.log('--dry-run のため何も変更していません');
  process.exit(0);
}

for (const c of targets) {
  for (const key of new Set([c.image, c.cleanPhoto, c.photo])) {
    if (key && !/^https?:/.test(key) && fs.existsSync(key)) fs.unlinkSync(key);
  }
}

const targetIds = new Set(targets.map((c) => c.id));
const remaining = cards.filter((c) => !targetIds.has(c.id));
writeJsonAtomic(CATALOG_PATH, Array.isArray(raw) ? { cards: remaining } : { ...raw, cards: remaining });

let bl = { itemIds: [], dhashes: [] };
try {
  bl = JSON.parse(fs.readFileSync(BLOCKLIST_PATH, 'utf-8'));
} catch {}
bl.itemIds = [...new Set([...(bl.itemIds || []), ...ids, ...targets.map((c) => c.mercariItemId).filter(Boolean)])];
bl.dhashes = [...new Set([...(bl.dhashes || []), ...hashes, ...targets.map((c) => c.dhash).filter(Boolean)])];
writeJsonAtomic(BLOCKLIST_PATH, bl);

fs.mkdirSync(LOG_DIR, { recursive: true });
for (const c of targets) {
  fs.appendFileSync(
    `${LOG_DIR}/takedown.jsonl`,
    JSON.stringify({ at: new Date().toISOString(), cardId: c.id, mercariItemId: c.mercariItemId, reason }) + '\n'
  );
}
console.log(`完了: ${targets.length}枚を削除し、ブロックリストに登録しました`);
console.log('※ Firestore等に同期済みの場合は、そちらからも別途削除してください');
