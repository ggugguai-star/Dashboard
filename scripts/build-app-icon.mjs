// Build the app, tray and NSIS icon from a single transparent PNG.
import sharp from 'sharp';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const source='src-tauri/icons/icon.png';
const target='src-tauri/icons/icon.ico';
// Tauri reads the first entry for its default window and tray image.
const sizes=[64,16,20,24,32,40,48,96,128,256];
const header=Buffer.alloc(6+16*sizes.length);
header.writeUInt16LE(1,2);
header.writeUInt16LE(sizes.length,4);
let offset=header.length;
const frames=[];
for (const [i,size] of sizes.entries()) {
  const frame=await sharp(source).resize(size,size).ensureAlpha().png({compressionLevel:9}).toBuffer();
  const raw=await sharp(frame).raw().toBuffer();
  assert.equal(raw.length,size*size*4);
  assert.ok(raw[3]<16 && raw[(size*(size>>1)+(size>>1))*4+3]>235,'Missing alpha or empty icon');
  const start=6+i*16;
  header[start]=header[start+1]=size%256;
  header.writeUInt16LE(1,start+4);
  header.writeUInt16LE(32,start+6);
  header.writeUInt32LE(frame.length,start+8);
  header.writeUInt32LE(offset,start+12);
  offset+=frame.length;
  frames.push(frame);
}
const ico=Buffer.concat([header,...frames]);
if (process.argv.includes('--check')) {
  assert.ok(readFileSync(target).equals(ico),'Icon differs from the PNG master');
} else writeFileSync(target,ico);
console.log('PASS calendar shortcut icon',sizes.join(', '));
