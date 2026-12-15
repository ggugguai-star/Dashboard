import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { chromium } from 'playwright-core';

// Load the real page without touching the update button, OS installer or user profile.
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json','utf8'));
assert.equal(config.plugins.updater.windows.installMode,'quiet');
assert.ok(config.bundle.createUpdaterArtifacts);
const src = resolve('src');
const browser = await chromium.launch({channel:'chrome', headless:true});
try {
  for (const mode of ['new','current','editing','invalid-signature']) {
    const page = await browser.newPage({reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*', route=>{
      const url = new URL(route.request().url());
      const path = resolve(src,'.'+url.pathname);
      if(url.origin==='http://localhost' && !relative(src,path).startsWith('..') && existsSync(path))
        return route.fulfill({path});
      return route.abort();
    });
    await page.addInitScript(({mode,version})=>{
      localStorage.setItem('setupDone','1');
      const noop=async()=>null, files=new Map(), log=window.updateLog=[];
      const target=version.replace(/\d+$/,n=>String(Number(n)+1));
      document.addEventListener('DOMContentLoaded',()=>{window.readyAt=performance.now();});
      const invoke=async(cmd,args,options)=>{
        switch(cmd){
          case 'plugin:fs|exists': return files.has(args.path);
          case 'plugin:fs|write_text_file': files.set(decodeURIComponent(options.headers.path),args); break;
          case 'plugin:fs|read_text_file': return files.get(args.path);
          case 'plugin:fs|copy_file': files.set(args.toPath,files.get(args.fromPath)); break;
          case 'plugin:fs|rename':
            files.set(args.newPath,files.get(args.oldPath)); files.delete(args.oldPath);
            if(args.newPath==='dashboard-state.json' && log.includes('download')) log.push('save');
            break;
          case 'plugin:path|resolve_directory': return 'C:/test';
          case 'plugin:updater|check':
            window.elapsed=performance.now()-window.readyAt;
            log.push('check');
            return mode==='current'?null:{rid:19,currentVersion:version,version:target};
          case 'plugin:updater|download':
            log.push('download');
            args.onEvent.onmessage({event:'Finished'});
            if(mode==='invalid-signature') throw Error('Invalid signature');
            return 29;
          case 'plugin:updater|install':
            log.push(['install',args.updateRid,args.bytesRid]); break;
          case 'plugin:process|restart': log.push('restart'); break;
          case 'plugin:resources|close': log.push(['close',args.rid]); break;
          default: return null;
        }
      };
      window.__TAURI__={core:{invoke,Channel:class{}},app:{getVersion:async()=>version},event:{listen:noop},
        window:{getCurrentWindow:()=>({onResized:noop,onMoved:noop,isMaximized:async()=>true,listen:noop,onDragDropEvent:noop})}};
    },{mode,version:config.version});
    await page.goto('http://localhost/index.html');
    if(mode==='editing') await page.locator('[id^="todoInput_"]').first().fill('아직 저장하지 않은 할 일');
    await page.waitForFunction(()=>window.updateLog.length && !document.querySelector('#spUpdateBtn:disabled'),null,{timeout:12000});
    const {log,ms}=await page.evaluate(()=>({log:window.updateLog,ms:window.elapsed}));
    assert.ok(ms>=2900, 'startup delay '+ms);
    const expected={
      new:['check','download','save',['install',19,29],'restart',['close',19]],
      current:['check'],
      editing:['check',['close',19]],
      'invalid-signature':['check','download',['close',19]]
    };
    assert.deepEqual(log,expected[mode],mode);
    assert.deepEqual(errors,[]);
    console.log('PASS startup',mode,Math.round(ms)+'ms',JSON.stringify(log));
    await page.close();
  }
} finally {await browser.close();}
