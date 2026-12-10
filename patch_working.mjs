import fs from 'fs';
let code = fs.readFileSync('collect_ambassador_working.mjs', 'utf-8');

// 1. tesseract.js の traineddata エラー回避（'eng' 安定ロード）
code = code.replace("createWorker(['jpn', 'eng'])", "createWorker('eng')");

// 2. ヒット配列に元のサムネイルURL(src)も保持させる
code = code.replace(
  "arr.push({ itemId: idMatch[1], title: title.slice(0, 150) });",
  "arr.push({ itemId: idMatch[1], title: title.slice(0, 150), thumbUrl: src });"
);

// 3. CORSで弾かれる ambassador-system の代わりに、バッジなしの元商品画像(orig/photos/m..._1.jpg)→フォールバックでサムネイルを取得！
const oldFetch = `          const ambImgUrl = \`https://ambassador-system.mercari.com/v1/i?id=\${it.itemId}&svc=m\`;
          const res = await getHashAndImg(page, ambImgUrl);`;

const newFetch = `          const origImgUrl = \`https://static.mercdn.net/item/detail/orig/photos/\${it.itemId}_1.jpg\`;
          const res = (await getHashAndImg(page, origImgUrl)) || (it.thumbUrl ? await getHashAndImg(page, it.thumbUrl) : null);`;

code = code.replace(oldFetch, newFetch);

fs.writeFileSync('collect_ambassador_working.mjs', code, 'utf-8');
console.log('✅ 修正完了！実行します...');
