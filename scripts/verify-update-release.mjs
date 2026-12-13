// Verify the exact GitHub asset and its Tauri/Minisign signature offline or online.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey,createHash,verify} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const releaseRoot = 'https://github.com/ggugguai-star/Dashboard/releases';
export const product = JSON.parse(readFileSync('src-tauri/tauri.conf.json','utf8'));
export const asset = 'dashboard_'+product.version+'_x64-setup.exe';
export const destination = 'Outputs/v'+product.version;
export const manifestName = 'dashboard-v2.json';

export function verifyInstaller(bytes, signature, encodedPublicKey = product.plugins.updater.pubkey) {
  const lines = encoded => Buffer.from(encoded.trim(),'base64').toString('utf8').split(/\r?\n/);
  const publicData=Buffer.from(lines(encodedPublicKey)[1],'base64');
  const sigLines=lines(signature);
  const signed=Buffer.from(sigLines[1],'base64');
  assert.equal(publicData.length,42);
  assert.equal(signed.length,74);
  assert.equal(signed.subarray(0,2).toString(),'ED');
  assert.ok(signed.subarray(2,10).equals(publicData.subarray(2,10)),'Wrong signing key');
  const key=createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),publicData.subarray(10)]),
    format:'der',type:'spki'
  });
  const digest=createHash('blake2b512').update(bytes).digest();
  const raw=signed.subarray(10);
  assert.ok(verify(null,digest,key,raw),'Installer signature mismatch');
  const prefix='trusted comment: ';
  assert.ok(sigLines[2].startsWith(prefix));
  assert.ok(verify(null,Buffer.concat([raw,Buffer.from(sigLines[2].slice(prefix.length))]),key,
    Buffer.from(sigLines[3],'base64')),'Signed comment mismatch');
  return createHash('sha256').update(bytes).digest('hex');
}

export async function checkPublishedRelease(local) {
  const version=product.version;
  const tag='v'+version;
  const prefix=releaseRoot+'/download/'+tag+'/';
  assert.ok(readFileSync('README.md','utf8').includes(']('+prefix+asset+')'),'README installer link is stale');
  async function get(file) {
    if(local) return readFileSync(resolve(destination,file));
    const response=await fetch(prefix+file,{signal:AbortSignal.timeout(90000)});
    assert.equal(response.status,200,'GitHub '+file);
    return Buffer.from(await response.arrayBuffer());
  }
  const manifest=await get(manifestName);
  const feed=JSON.parse(manifest.toString('utf8'));
  assert.equal(feed.version,version);
  assert.ok(Number.isFinite(Date.parse(feed.pub_date)));
  const platform=feed.platforms['windows-x86_64'];
  assert.equal(platform.url,prefix+asset);
  assert.equal(platform.signature,(await get(asset+'.sig')).toString('utf8').trim());
  const bytes=await get(asset);
  assert.equal(bytes.subarray(0,2).toString(),'MZ');
  const digest=verifyInstaller(bytes,platform.signature);
  assert.equal((await get('SHA256SUMS.txt')).toString('utf8').trim(),digest+'  '+asset);
  assert.ok(manifest.equals(readFileSync(manifestName)),'Main feed must match release');
  if(!local) {
    const latest=await fetch(product.plugins.updater.endpoints[0],{signal:AbortSignal.timeout(20000)});
    assert.equal(latest.status,200);
    assert.ok(Buffer.from(await latest.arrayBuffer()).equals(manifest),'Latest release is stale');
  }
  console.log('PASS',tag,local?'local':'GitHub',asset,digest);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  await checkPublishedRelease(process.argv.includes('--local'));
}
