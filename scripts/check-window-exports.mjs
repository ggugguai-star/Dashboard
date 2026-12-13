import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'src', 'index.html'), 'utf8');

/* ES module: import 이름과 동일한 로컬 function 선언은 SyntaxError */
const body = html.includes('<script type="module" src="./app.js">')
  ? readFileSync(join(root,'src','app.js'),'utf8')
  : html.match(/<script type="module">([\s\S]*)<\/script>\s*<\/body>/)?.[1];
if (!body) throw new Error('Dashboard module not found');
const importNames = new Set();
{
  for (const block of body.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*['"][^'"]+['"]/g)) {
    for (const part of block[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) importNames.add(name);
    }
  }
  const collisions = [];
  for (const name of importNames) {
    if (new RegExp(`(?:^|\\n)\\s*function\\s+${name}\\s*\\(`, 'm').test(body)) {
      collisions.push(name);
    }
  }
  if (collisions.length) {
    console.error('IMPORT/FUNCTION COLLISION (module will not load):', collisions.join(', '));
    process.exit(1);
  }
  console.log('import collisions: none');
}

const blocks = [...body.matchAll(/Object\.assign\(window,\s*\{([\s\S]*?)\}\);/g)];
if (!blocks.length) {
  console.error('Object.assign block not found');
  process.exit(1);
}
const names = new Set(blocks.flatMap(m=>m[1].replace(/\/\/[^\n]*/g,'').split(',').map(s=>s.trim()).filter(Boolean)));
if (!names.size) throw new Error('Empty window exports');
const missing = [];
for (const n of names) {
  const re = new RegExp(`(?:function|async function)\\s+${n}\\s*\\(|const\\s+${n}\\s*=`);
  if (!importNames.has(n) && !re.test(body)) missing.push(n);
}
console.log('exports:', names.size);
if (missing.length) {
  console.error('MISSING:', missing.join(', '));
  process.exit(1);
}
console.log('all exports defined');
