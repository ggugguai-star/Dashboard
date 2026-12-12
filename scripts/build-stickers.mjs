// Generate the runtime texture from the vector masters with node scripts/build-stickers.mjs.
import {readFileSync,writeFileSync} from 'node:fs';
import sharp from 'sharp';
import {DIARY_ART} from '../src/js/diary-art.js';
import assert from 'node:assert/strict';

const svg=readFileSync('src/diary.svg','utf8');
const definitions=svg.match(/<defs>[\s\S]*?<\/defs>/)[0];
const symbols=new Map([...svg.matchAll(/<symbol id="([^"]+)"([^>]*)>([\s\S]*?)<\/symbol>/g)].map(m=>[m[1],m]));
assert.equal(symbols.size,DIARY_ART.length);
const tile=144, columns=8, rows=Math.ceil(symbols.size/columns);
const layers=await Promise.all(DIARY_ART.map(async ({id},i)=>{
  const [,,attr,drawing]=symbols.get(id);
  const art='<svg xmlns="http://www.w3.org/2000/svg" width="'+tile+'" height="'+tile+'" '+attr+'>'+definitions+drawing+'</svg>';
  return {input:await sharp(Buffer.from(art)).png().toBuffer(),left:(i%columns)*tile,top:Math.floor(i/columns)*tile};
}));
const data=await sharp({create:{width:columns*tile,height:rows*tile,channels:4,background:'#00000000'}}).composite(layers).png({compressionLevel:9}).toBuffer();
if (process.argv.includes('--check')) {
  assert.ok(data.equals(readFileSync('src/diary.png')), 'Regenerate diary.png with node scripts/build-stickers.mjs');
} else {
  writeFileSync('src/diary.png',data);
}
