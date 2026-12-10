import fs from 'fs';

let code = fs.readFileSync('collect_ambassador_mega_clean.mjs', 'utf-8');

const oldOther = `    const otherAlbum = {
      albumId: \`\${strictNorm(g.group).slice(0, 6)}_other_special\`,
      albumName: '特典・その他トレカ',
      itunesCollectionId: ''
    };`;

const newOther = `    const otherAlbum = {
      albumId: '',
      albumName: '',
      itunesCollectionId: ''
    };`;

code = code.replace(oldOther, newOther);
fs.writeFileSync('collect_ambassador_mega_clean.mjs', code, 'utf-8');
console.log('✅ アルバム不一致のトレカはアルバム枠を作らず「メンバーのみ」に入るように変更しました！');
