import {verifyTodoFit} from './verify-todo-fit.mjs';
import {verifyGeminiModels} from './verify-gemini-models.mjs';
import {verifyPanels} from './verify-panels.mjs';
import {verifyCardFit} from './verify-card-fit.mjs';
import {verifyDiaryEvents} from './verify-diary-events.mjs';
import {verifyUpdater} from './verify-updater.mjs';
import {verifyWeekplan} from './verify-weekplan.mjs';
import {verifyAlbum} from './verify-album.mjs';
import {verifyNarrow} from './verify-narrow.mjs';
// Local-only contract tests. No real credential, external request or user profile.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {resolve,relative} from 'node:path';
import {existsSync,readFileSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import JSZip from 'jszip';
import XLSX from 'xlsx';

const output='Context/qa-chrome';
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:process.argv.includes('--todo')?1.25:1,reducedMotion:'reduce',timezoneId:'Asia/Seoul'});
page.setDefaultTimeout(6000);
const errors=[];
page.on('pageerror',e=>errors.push(e.message));
const click=s=>page.locator(s).click();
const shot=async name=>{await page.waitForTimeout(320);await page.screenshot({path:output+'/'+name+'.png'});};
try {
  await page.route('**/*',route=>{
    const u=new URL(route.request().url()),file=resolve('src','.'+u.pathname);
    if(u.hostname==='localhost'&&!relative(resolve('src'),file).startsWith('..')&&existsSync(file)) return route.fulfill({path:file});
    return route.abort();
  });
  await page.addInitScript(()=>{
    const noop=async()=>null;
    const files=new Map();
    window.qa={calls:0,mode:'normal',files,starts:false};
    const invoke=async (cmd,args,config)=>{
      if(cmd==='plugin:fs|exists')return files.has(args.path);
      if(cmd==='plugin:fs|write_text_file')files.set(decodeURIComponent(config.headers.path),args);
      if(cmd==='plugin:fs|read_text_file')return files.get(args.path);
      if(cmd==='plugin:fs|rename') {files.set(args.newPath,files.get(args.oldPath));files.delete(args.oldPath);}
      if(cmd==='plugin:fs|copy_file')files.set(args.toPath,files.get(args.fromPath));
      if(cmd.startsWith('plugin:dialog|'))return '한글 테스트.json';
      if(cmd==='plugin:autostart|is_enabled')return qa.starts;
      if(cmd==='plugin:autostart|enable')throw new Error('QA mock failed');
      if(cmd==='plugin:path|resolve_directory')return 'C:/test';
      if(cmd==='gemini_key_save')qa.saved=true;
      if(cmd==='gemini_key_clear')qa.saved=false;
      if(cmd==='plugin:shell|open')qa.lastOpenedPath=args.path;
      return null;
    };
    window.__TAURI__={core:{invoke},app:{getVersion:async()=>'3.8.1'},event:{listen:noop},window:{getCurrentWindow:()=>({onResized:noop,onMoved:noop,isMaximized:async()=>true,listen:noop,onDragDropEvent:noop})}};
    const original=window.fetch;
    window.fetch=async(url,opts)=>{
      if (!String(url).includes('generativelanguage.googleapis.com'))return original(url,opts);
      qa.calls++;
      if (opts.headers['x-goog-api-key']!=='qa-input'||String(url).includes('qa-input'))throw Error('unexpected credential handling');
      if (qa.mode==='quota')return new Response('{}',{status:429});
      if (qa.mode==='wait')return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError'))));
      if(String(url).includes('streamGenerateContent')) {
        const data={candidates:[{finishReason:'STOP',content:{parts:[{text:'모의 응답 완료'}]}}]};
        return new Response('data: '+JSON.stringify(data)+'\n\n',{headers:{'content-type':'text/event-stream'}});
      }
      const items=[{kind:'event',title:'시연 일정',date:'2028-03-21',time:'14:25',location:'회의실'},
        {kind:'task',title:'사전 준비',date:'',time:'',location:''}];
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({items})}]}}]});
    };
  });
  await page.goto('http://localhost/index.html');
  await click('#startNow');
  const appSource = readFileSync('src/app.js','utf8');
  const exposed = [...appSource.matchAll(/Object\.assign\(window,\s*\{([\s\S]*?)\}\);/g)]
    .flatMap(m=>m[1].replace(/\/\/[^\n]*/g,'').split(',').map(s=>s.trim()).filter(Boolean));
  assert.ok(exposed.length > 0);
  assert.deepEqual(await page.evaluate(names=>names.filter(n=>typeof window[n]!=='function'),exposed),[]);
  if(process.argv.includes('--todo')){await verifyTodoFit(page);assert.deepEqual(errors,[]);}
  else if(process.argv.includes('--cards')){await verifyCardFit(page);assert.deepEqual(errors,[]);}
  else if(process.argv.includes('--weekplan')){await verifyWeekplan(page,output);assert.deepEqual(errors,[]);}
  else if(process.argv.includes('--album')){await verifyAlbum(page,output);assert.deepEqual(errors,[]);}
  else if(process.argv.includes('--narrow')){await verifyNarrow(page,output);assert.deepEqual(errors,[]);}
  else {
  await verifyPanels(page);
  await verifyDiaryEvents(page);
  const calendar=page.locator('.widget-cell[data-widget-id="cal-1"]');
  for (const width of [480,630,720,949,950,1024,1280,1920]) {
    await page.setViewportSize({width,height:width<=630?520:800});
    await page.waitForTimeout(220);
    const bad=await page.locator('.widget-cell').evaluateAll(nodes=>nodes.filter(e=>{
      const r=e.getBoundingClientRect();
      return r.x<-1 || r.right>innerWidth+1 || r.width<100 || r.height<80;
    }).map(e=>e.dataset.widgetId));
    assert.deepEqual(bad,[],String(width));
    if([480,950,1280].includes(width))await shot('window-'+width);
  }
  await page.setViewportSize({width:1280,height:800});
  await calendar.locator('.cday.sel').focus();
  await page.keyboard.press('ArrowRight');
  await calendar.evaluate(node=>window.__dashboardRerenderCalendar(node.dataset.widgetId));
  assert.ok(await calendar.locator('.cday.sel').evaluate(day=>day===document.activeElement));
  await page.keyboard.press('Enter');
  await page.locator('#evDialog.evd-open').waitFor();
  await page.keyboard.press('Escape');
  await calendar.locator('.today-nb').click();
  await click('#quickSettings');
  await click('.sp-tab[data-tab="appconfig"]');
  await click('#spAutoLaunch');
  await page.waitForFunction(()=>!document.getElementById('spAutoLaunch').checked);
  await click('.sp-close');
  await click('#quickPlan');
  await page.fill('#planText','모의 메모');
  await click('#planSubmit');
  await page.fill('#wsfGeminiKey','qa-input');
  await click('#widgetSourceSave');
  await page.waitForFunction(()=>qa.saved);
  await click('#quickPlan');
  assert.equal(await page.inputValue('#planText'),'모의 메모');
  await click('#planSubmit');
  await page.locator('#drafts button').nth(1).waitFor();
  await shot('drafts');
  await page.locator('#drafts button').first().click();
  assert.equal(await page.inputValue('#evdTitle'),'시연 일정');
  assert.equal(await page.inputValue('#evdDate'),'2028-03-21');
  assert.equal(await page.inputValue('#evdStartTime'),'14:25');
  assert.equal(await page.inputValue('#evdLocation'),'회의실');
  await click('#evdSaveBtn');
  await calendar.locator('.cev').filter({hasText:'시연 일정'}).waitFor();
  await click('#quickPlan');
  await page.locator('#drafts button').last().click();
  assert.equal(await page.inputValue('#todoInput_todo-1'),'사전 준비');
  await page.locator('#todoInput_todo-1').press('Enter');
  await page.locator('.todo-txt').filter({hasText:'사전 준비'}).waitFor();
  const message=page.locator('#gemInput_gem-1');
  await message.fill('오류 후 재시도');
  await page.evaluate(()=>qa.mode='quota');
  await click('#gemSend_gem-1');
  await page.waitForFunction(()=>document.getElementById('gemInput_gem-1').value==='오류 후 재시도');
  await page.evaluate(()=>qa.mode='wait');
  await click('#gemSend_gem-1');
  await click('#gemSend_gem-1');
  await page.waitForFunction(()=>document.getElementById('gemInput_gem-1').value==='오류 후 재시도');
  await page.evaluate(()=>qa.mode='normal');
  await click('#gemSend_gem-1');
  await page.locator('.gem-bubble.model').filter({hasText:'모의 응답 완료'}).waitFor();
  await shot('chat');
  assert.ok(await calendar.locator('.cday.has-inline-ev').first().evaluate(node=> {
    const next = node.parentNode.children[Array.from(node.parentNode.children).indexOf(node)+7];
    return !next || node.getBoundingClientRect().bottom <= next.getBoundingClientRect().top;
  }));
  assert.equal(await page.evaluate(()=>qa.calls),4);
  assert.equal(await page.locator('.gem-bubble.user').count(),1);
  await click('#quickSettings');
  await click('.sp-tab[data-tab="appconfig"]');
  await click('#spExportBtn');
  await page.waitForFunction(()=>qa.files.has('한글 테스트.json'));
  const backup=await page.evaluate(()=>new TextDecoder().decode(qa.files.get('한글 테스트.json')));
  assert.ok(!backup.includes('qa-input'));
  assert.equal(JSON.parse(backup).settings.localEvents[0].title,'시연 일정');
  await page.evaluate(()=>{
    const file = '한글 테스트.json';
    const state = JSON.parse(new TextDecoder().decode(qa.files.get(file)));
    state.widgets.find(w=>w.type==='drive').source.folderId = 'imported-folder';
    state.settings.windowTransparency = 28;
    qa.files.set(file, new TextEncoder().encode(JSON.stringify(state)));
  });
  await click('#spImportBtn');
  await click('#confirmChange [value=accept]');
  await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('가져오기 완료'));
  if (!await page.locator('#settingsOverlay.sp-open').count()) await click('#quickSettings');
  assert.equal(await page.inputValue('#spWeeklyId'),'imported-folder');
  assert.equal(await page.inputValue('#spTransparencySlider'),'28');
  await click('.sp-tab[data-tab=display]');
  await click('#spTransparencyReset');
  await click('.sp-apply-btn');
  await page.locator('#settingsOverlay').waitFor({state:'hidden'});
  const applied = await page.evaluate(()=>JSON.parse(new TextDecoder().decode(qa.files.get('dashboard-state.json'))));
  assert.equal(applied.settings.windowTransparency,0);
  assert.equal(applied.widgets.find(w=>w.type==='drive').source.folderId,'imported-folder');
  const zip=new JSZip();
  zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>한글 문서</w:t></w:r></w:p></w:body></w:document>');
  zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
  const docx=await zip.generateAsync({type:'base64'});
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['한글 표',42]]),'QA');
  const xlsx=XLSX.write(wb,{type:'base64',bookType:'xlsx'});
  const readers=await page.evaluate(async ([doc,sheet])=>{
    const bytes=b=>Uint8Array.from(atob(b), c=>c.charCodeAt(0)).buffer;
    const mod=await import('./gemini.js');
    return [await mod.extractDocxText(bytes(doc)),await mod.extractXlsxText(bytes(sheet))];
  },[docx,xlsx]);
  assert.match(readers[0].text||readers[0].error,/한글 문서/);
  assert.match(readers[1].text||readers[1].error,/한글 표,42/);
  await verifyGeminiModels(page,assert);
  await verifyUpdater(page);
  await verifyWeekplan(page,output);
  await verifyAlbum(page,output);
  await verifyNarrow(page,output);
  assert.deepEqual(errors,[]);
  console.log('PASS diary events, updater, Chrome 8 sizes / autostart failure / AI review and cancel, 429 / backup / DOCX XLSX');
  }
} catch(e) {
  console.log(errors);
  await shot('failure');
  throw e;
} finally {await browser.close()}
