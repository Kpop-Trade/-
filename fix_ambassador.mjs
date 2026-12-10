import fs from 'fs';

let code = fs.readFileSync('collect_mercari_ambassador.mjs', 'utf-8');
code = code.replace("createWorker('jpn+eng')", "createWorker(['jpn', 'eng'])");

const oldEval = `        const items = await page.evaluate(() => {
          const out = [];
          document.querySelectorAll('a[href*="/item/m"]').forEach((a) => {
            const href = a.getAttribute('href') || '';
            const idMatch = href.match(/\\/item\\/(m\\d+)/);
            if (!idMatch) return;
            const itemId = idMatch[1];
            const img = a.querySelector('img');
            const title = (img?.getAttribute('alt') || a.textContent || '').replace(/\\s+/g, ' ').trim();
            out.push({ itemId, title: title.slice(0, 140) });
          });
          return out;
        });`;

const newEval = `        await page.waitForTimeout(2500);
        const items = await page.evaluate(() => {
          const out = [];
          const seen = new Set();
          function walk(root) {
            if (!root) return;
            root.querySelectorAll('a[href*="/item/m"], [data-testid="item-cell"]').forEach((el) => {
              const a = el.tagName === 'A' ? el : el.querySelector('a[href*="/item/m"]');
              const href = a?.getAttribute('href') || el.getAttribute('href') || '';
              const m = href.match(/\\/item\\/(m\\d+)/);
              if (!m || seen.has(m[1])) return;
              seen.add(m[1]);
              const img = el.querySelector('img');
              const title = (img?.getAttribute('alt') || a?.getAttribute('aria-label') || el.textContent || '').replace(/\\s+/g, ' ').trim();
              out.push({ itemId: m[1], title: title.slice(0, 160) });
            });
            root.querySelectorAll('*').forEach((n) => { if (n.shadowRoot) walk(n.shadowRoot); });
          }
          walk(document);
          return out;
        });`;

code = code.replace(oldEval, newEval);
code = code.replace(
  "const alb = albums.find((a) => a.variants.some((v) => itemVars.some((tv) => tv.includes(v))));\n          if (!alb) continue;",
  "const alb = albums.find((a) => a.variants.some((v) => itemVars.some((tv) => tv.includes(v)))) || { albumId: `${strictNorm(g.group).slice(0, 6)}_photocard`, albumName: '公式トレカ', itunesCollectionId: '' };"
);

fs.writeFileSync('collect_mercari_ambassador.mjs', code, 'utf-8');
console.log('✅ 修正完了！収集を再開します...');
