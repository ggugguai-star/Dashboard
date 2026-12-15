import {verifyMotion} from './verify-motion.mjs';
import {decorate,assertDecorations} from './verify-diary.mjs';
import {verifyWidgets} from './verify-widgets.mjs';
import JSZip from 'jszip';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = process.cwd();
const { chromium } = await import(pathToFileURL(path.join(root, 'node_modules/playwright-core/index.mjs')));
const app = path.join(root, 'src-tauri/target/release/work-dashboard-qa.exe');
const profileRoots = [process.env.APPDATA, process.env.LOCALAPPDATA]
  .map((dir) => path.join(dir, 'com.work.dashboard.quality'));
const statePath = path.join(profileRoots[0], 'dashboard-state.json');
assert.ok(existsSync(app), `Build missing: ${app}`);
assert.ok(profileRoots.every((dir) => !existsSync(dir)), 'Dashboard profile already exists. Use a separate test account.');
const testDir = await mkdtemp(path.join(process.env.LOCALAPPDATA, 'DashboardBuildTools', 'layout-check-'));
console.log('QA_DIR',testDir);
let currentPage;
const snap = async (page, name) => {
  await delay(420);
  await page.screenshot({path:path.join(testDir, name+'.png')});
};
const webviewDir = path.join(testDir, 'webview');
const evidence = { testDir, runs: [] };
let child;
let appStarted = false;

function samplePDF() {
  const ops = 'BT /F1 12 Tf 10 20 Td (DEMO 432) Tj ET';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 80] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+ops.length+' >>\nstream\n'+ops+'\nendstream'];
  let buf='%PDF-1.4\n',xref='xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((s,i)=>{
    xref+=String(buf.length).padStart(10,'0')+' 00000 n \n';
    buf+=(i+1)+' 0 obj\n'+s+'\nendobj\n';
  });
  return buf+xref+'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+buf.length+'\n%%EOF';
}

async function until(getValue, description, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let error;
  do {
    try {
      const value = await getValue();
      if (value) return value;
    } catch (err) {
      error = err;
    }
    await delay(180);
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${description}`, { cause: error });
}

async function newPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function launch() {
  const port = await newPort();
  const addr = `http://127.0.0.1:${port}`;
  child = spawn(app, [], {
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: webviewDir,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1` },
    stdio: 'ignore',
  });
  await once(child, 'spawn');
  appStarted = true;
  await until(async () => {
    const resp = await fetch(`${addr}/json/list`, { signal: AbortSignal.timeout(700) });
    return resp.ok && (await resp.json()).some((entry) => entry.type === 'page');
  }, 'WebView2 remote inspection session', 30000);
  const browser = await chromium.connectOverCDP(addr);
  const page = await until(() => browser.contexts()[0]?.pages().find((p) => /(?:localhost|tauri)/.test(p.url())), 'Tauri dashboard page');
  currentPage = page;
  page.setDefaultTimeout(6500);
  const run = { pid: child.pid, url: page.url(), pageErrors: [], consoleErrors: [] };
  evidence.runs.push(run);
  page.on('pageerror', (error) => run.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || (message.type() === 'warning' && message.text().includes('[store]'))) run.consoleErrors.push(message.text());
  });
  await page.waitForFunction(() => window.__dashReady === true);
  assert.equal(await page.evaluate(() => window.__TAURI__.app.getIdentifier()), 'com.work.dashboard.quality');
  assert.equal(await page.evaluate(() => window.__TAURI__.app.getVersion()), JSON.parse(await readFile('src-tauri/tauri.conf.json','utf8')).version);
  await page.addStyleTag({content:'body::after {content:"자동 검사 중 · 입력하지 마세요";position:fixed;z-index:2147483647;bottom:0;left:0;background:#282545;color:#fff;padding:4px 11px;font-size:12px;border-radius:0 8px 0 0;pointer-events:none}'});
  return { browser, page };
}

async function quit({ page, browser }) {
  const exiting = once(child, 'exit');
  try {
    await page.evaluate(() => { window.quitApp(); });
  } catch (error) {
    if (!String(error).includes('closed')) throw error;
  }
  const exit = await Promise.race([exiting, delay(7000).then(() => null)]);
  assert.deepEqual(exit, [0, null], 'Tauri clean exit');
  await browser.close();
  child = undefined;
}

const defaultIds = ['cal-1', 'cat-1', 'cat-2', 'gem-1', 'gs-1', 'todo-1', 'wk-1'];
const cells = '#widgetGridMount .widget-cell[data-widget-id]';
const readState = async (filename = statePath) => JSON.parse(await readFile(filename, 'utf8'));
const layoutFromDisk = async (filename) => (await readState(filename)).widgets
  .map(({ id, x, y, w, h }) => ({ id, x, y, w, h })).sort((a, b) => a.id.localeCompare(b.id));
const layoutFromDom = (page) => page.locator(cells).evaluateAll((elements) => {
  const gap = 8;
  const calendar = elements.find((el) => el.dataset.widgetId === 'cal-1');
  const stride = (parseFloat(calendar.style.width) + gap) / 6;
  const row = (parseFloat(calendar.style.height) + gap) / 5;
  return elements.map((el) => {
    const matrix = new DOMMatrixReadOnly(el.style.transform);
    return { id: el.dataset.widgetId, x: Math.round(matrix.m41 / stride), y: Math.round(matrix.m42 / row),
      w: Math.round((parseFloat(el.style.width) + gap) / stride), h: Math.round((parseFloat(el.style.height) + gap) / row) };
  }).sort((a, b) => a.id.localeCompare(b.id));
});

try {
  const first = await launch();
  const { page } = first;
  await page.locator('#firstSteps[open]').waitFor();
  await snap(page, '01-welcome');
  await page.locator('#startSettings').click();
  await page.locator('.settings-overlay.sp-open').waitFor();
  for (const tab of ['display','widgets','google','appconfig']) {
    await page.locator('.sp-tab[data-tab="'+tab+'"]').click();
    await page.locator('#sppane-'+tab).waitFor({state:'visible'});
    await snap(page, '02-'+tab);
  }
  assert.equal(await page.locator('#spExportIncludeKeys').isChecked(),false);
  assert.equal(await page.locator('#spAutoLaunch').isDisabled(),false);
  await page.locator('.sp-tab[data-tab="display"]').click();
  await page.locator('[data-size="840,740"]').click();
  await page.waitForFunction(()=>innerWidth===840);
  await page.locator('.sp-preset-btn').filter({hasText:'110%'}).click();
  await page.locator('#spTransparencySlider').press('End');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.getElementById('screenWrap')).opacity),'0.3');
  await page.locator('.sp-cancel-btn:visible').last().click();
  assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--scale')),'1');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).opacity),'1');
  evidence.firstSettings = true;
  await page.locator(cells).nth(6).waitFor({state:'attached'});
  const resize = async (width,height) => {
    await page.evaluate(async ([w,h]) => {
      const t = window.__TAURI__, win=t.window.getCurrentWindow();
      if (await win.isMaximized()) await win.unmaximize();
      await win.setSize(new t.dpi.LogicalSize(w,h));
    },[width,height]);
    await page.waitForFunction(w=>Math.abs(innerWidth-w)<=1,width);
    await delay(500);
  };
  await resize(500,540);
  await snap(page,'03-small');
  assert.equal(await page.locator(cells).evaluateAll(rows=>rows.every(r=>r.getBoundingClientRect().right<=innerWidth)),true);
  await page.locator('#quickSettings').click();
  await snap(page,'04-small-settings');
  await page.locator('.sp-close').click();
  const [workW,workH]=await page.evaluate(async()=>{
    const mon=await window.__TAURI__.window.currentMonitor();
    return [mon.workArea.size.width,mon.workArea.size.height].map(n=>4*Math.floor(n/mon.scaleFactor/4));
  });
  const normalWidth=Math.min(1200,workW-32), normalHeight=Math.min(760,workH-36);
  const crashWidth=Math.max(952,normalWidth-92), crashHeight=normalHeight-28;
  assert.ok(normalWidth>=960 && normalHeight>=500,'Window drag tests require a 960px wide desktop');
  await resize(660,Math.min(720,normalHeight));
  const compactTodo=page.locator('.widget-cell[data-widget-id="todo-1"]');
  const compactGrip=compactTodo.locator('.widget-corner-zone');
  await compactGrip.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await delay(400);
  const gripBox=await compactGrip.boundingBox();
  console.log('Compact grip',gripBox,await compactGrip.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return [el.contains(document.elementFromPoint(r.right-7,r.bottom-7)),innerWidth,innerHeight,document.querySelector('#quickAssistant').dataset.provider];
  }));
  const gx=gripBox.x+gripBox.width-7, gy=gripBox.y+gripBox.height-7;
  await page.mouse.move(gx,gy);
  await delay(160);
  await page.mouse.down();
  await page.mouse.move(gx-110,gy-40,{steps:12});
  await delay(150);
  await page.mouse.up();
  const narrowTodo=async()=>(await readState()).widgets.find(w=>w.id==='todo-1')?.narrow;
  await until(async()=> (await narrowTodo())?.wide===true,'narrow span saved');
  assert.ok((await narrowTodo()).height<290);
  await compactTodo.locator('.widget-move-zone').press('ArrowUp');
  await until(async()=>Number.isInteger((await narrowTodo())?.order),'narrow order saved');
  const smallPrefs=await narrowTodo();
  await page.locator('#widgetGridMount').evaluate(el=>{el.scrollTop=0});
  await resize(normalWidth,normalHeight);
  await page.evaluate(async () => {
    const t = window.__TAURI__, win=t.window.getCurrentWindow();
    await win.setPosition(new t.dpi.LogicalPosition(32,28));
  });
  await delay(850);
  const bounds = p => p.evaluate(async () => {
    const win=window.__TAURI__.window.getCurrentWindow();
    const pos=await win.outerPosition();
    return [innerWidth,innerHeight,pos.x,pos.y];
  });
  evidence.window = await bounds(page);
  assert.equal(evidence.window[0],normalWidth);
  await page.locator('#winMax').click();
  await page.waitForFunction(()=>document.body.classList.contains('is-maximized'));
  await page.locator('#winMax').click();
  await page.waitForFunction(()=>!document.body.classList.contains('is-maximized'));
  await delay(500);
  assert.deepEqual(await bounds(page),evidence.window);
  await snap(page,'05-desktop');
  evidence.motion=await verifyMotion(page);
  evidence.motionRepeat=await verifyMotion(page);
  const firstCal = page.locator('.widget-cell[data-widget-id="cal-1"]');
  await firstCal.locator('.cal-add-nb').click();
  await page.locator('#evdTitle').fill('회의 <확인> & 검토');
  assert.equal(await page.locator('#evdTarget').inputValue(),'pc');
  await page.locator('#evdAllDay').check();
  await decorate(page, page.locator('#evDialog .diary-trigger'), 'cake','rose');
  await snap(page,'06-event');
  await page.locator('#evdSaveBtn').click();
  await firstCal.locator('.cev').filter({hasText:'회의 <확인> & 검토'}).waitFor();
  await firstCal.locator('.cev').first().click();
  await page.locator('#evdTitle').fill('재시작 후 일정');
  await page.locator('#evdSaveBtn').click();
  await firstCal.locator('.cev').filter({hasText:'재시작 후 일정'}).waitFor();
  const todo=page.locator('#todoInput_todo-1');
  await todo.fill('수정 전 할 일'); await todo.press('Enter');
  await page.locator('.todo-txt').filter({hasText:'수정 전 할 일'}).click();
  await page.fill('#todoEdit [name=title]','다시 열어 확인');
  await page.locator('#todoEdit [type=submit]').click();
  await page.locator('#todoEdit').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__TAURI__.core.invoke('try_open_presentation',{path:'relative.pptx'})),false);
  await page.evaluate(()=>window.__TAURI__.core.invoke('muse_panel',{provider:'muse',action:'hide',area:null}));
  await page.locator('.todo-txt').filter({hasText:'다시 열어 확인'}).waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('#query').fill('다시 열어');
  assert.equal(await page.locator('#matches button').count(),1);
  await page.keyboard.press('Enter');
  await page.locator('#quickPlan').click();
  const expectedModels=['gemini-3.5-flash-lite','gemini-4-hydrogen','gemini-3.1-flash-lite',
    'gemini-3.8-flash','gemini-3.6-flash','gemini-3-flash-preview'];
  const options=sel=>page.locator(sel+' option').evaluateAll(nodes=>nodes.map(n=>n.value));
  assert.deepEqual(await options('#planModel'),expectedModels);
  await page.selectOption('#planModel','gemini-3.8-flash');
  assert.equal(await page.getAttribute('#planQuota','data-remaining'),'20');
  await snap(page,'07-plan');
  await page.locator('#planSubmit').click();
  await page.locator('#wsfGeminiKey').waitFor();
  assert.deepEqual(await options('#wsfGeminiModel'),expectedModels);
  await page.selectOption('#wsfGeminiModel','gemini-3.8-flash');
  await page.locator('.gem-adjust summary').click();
  await page.fill('#wsfUsed','4');
  await page.locator('#wsfAdjust').click();
  assert.equal(await page.getAttribute('#wsfGeminiQuota','data-remaining'),'16');
  await page.locator('.gem-adjust summary').click();
  await snap(page,'07-free-model');
  await page.locator('#widgetSourceCancel').click();
  await page.locator('#quickSettings').click();
  await page.locator('.sp-tab[data-tab="assistant"]').click();
  assert.ok(await page.locator('#aiMuse').isChecked());
  await page.locator('#aiGemini').check();
  await page.locator('[onclick="applySettings()"]').click();
  await page.locator('#quickAssistant').click();
  await page.locator('#assistant[open]').waitFor();
  assert.equal(await page.locator('#asTools [data-tool]').count(),15);
  assert.match(await page.inputValue('#asAnswer'),/다시 열어 확인/);
  await snap(page,'07-briefing');
  assert.deepEqual(await page.locator('#asEngine option').evaluateAll(nodes=>nodes.map(n=>n.value)),['basic','google']);
  await page.locator('#asTools [data-tool="proof"]').click();
  await page.selectOption('#asEngine','google');
  assert.deepEqual(await options('#asModel'),expectedModels);
  await page.fill('#asInput','비공개 합성 자료');
  assert.ok(await page.locator('#asPublic').isDisabled());
  await page.locator('#asTools [data-tool="official"]').click();
  const zip=new JSZip();
  zip.file('Contents/section0.xml','<hp:sec xmlns:hp="urn:hwp"><hp:p><hp:t>제출 기한 금요일</hp:t></hp:p></hp:sec>');
  await page.locator('#asUpload').setInputFiles([
    {name:'공문.hwpx',mimeType:'application/zip',buffer:await zip.generateAsync({type:'nodebuffer'})},
    {name:'공개.pdf',mimeType:'application/pdf',buffer:Buffer.from(samplePDF())}
  ]);
  await page.waitForFunction(()=>document.querySelectorAll('#asFiles button').length===2||document.querySelector('#asStatus').dataset.error==='true');
  assert.equal(await page.locator('#asFiles button').count(),2,await page.textContent('#asStatus'));
  await page.selectOption('#asEngine','google');
  assert.match(await page.textContent('#asPayload'),/제출 기한 금요일/);
  assert.match(await page.textContent('#asPayload'),/DEMO 432/);
  assert.equal(await page.locator('#asPublic').isChecked(),false);
  await page.locator('#asClose').click();
  evidence.assistant = { tools:15, privacyBlock:true, googleOnly:true, bundledReaders:['hwpx','pdf'] };
  const note=page.locator('.widget-cell[data-widget-id="cat-1"] .note-input');
  await note.fill('재실행 메모');
  await note.press('Enter');
  await until(async ()=>(await readState()).widgets.some(w=>w.note==='재실행 메모'),'category note save');
  await decorate(page,page.locator('.todo-item .diary-trigger').first(),'star','lilac');
  await decorate(page,page.locator('.note-tag .diary-trigger').first(),'flower','mint');
  await page.locator('.widget-cell .todo-item').first().hover();
  await page.locator('.widget-cell .todo-bell').first().click();
  await page.locator('#ampDtInput').evaluate(el=>el.value='2030-12-12T15:45');
  await page.locator('.amp-btn-save').click();
  await until(async ()=>(await readState()).widgets.some(w=>w.type==='todo' && w.items[0]?.alarmDT),'alarm save');
  await page.evaluate(()=>window.triggerTestAlarmForQA());
  await page.locator('.alarm-dismiss-btn').click();
  await page.evaluate(()=>window.focusWindow());
  await delay(650);
  assert.deepEqual(await bounds(page),evidence.window);
  evidence.localEventTodoSearch = true;
  const beforeDom = await layoutFromDom(page);
  assert.deepEqual(beforeDom.map(({ id }) => id), defaultIds);
  const beforeDisk = await until(layoutFromDisk, 'initial JSON save');
  assert.deepEqual(beforeDisk.map(({ id }) => id), defaultIds);
  assert.deepEqual(beforeDom, beforeDisk);
  evidence.initial = beforeDisk;

  const cat = (id) => page.locator(`${cells}[data-widget-id="${id}"]`);
  const firstCategory = cat('cat-1');
  const secondCategory = cat('cat-2');
  async function addLink(category, label, suffix) {
    await category.locator('.cp-add').click();
    await category.locator('.cp-add-opt').filter({ hasText: '링크' }).click();
    await category.locator('.link-input-row input[type=text]').fill(label);
    await category.locator('.link-input-row input[type=url]').fill(`https://example.invalid/${suffix}`);
    await category.locator('.link-add-btn').click();
    await category.locator('.item').filter({ hasText: label }).waitFor({ state: 'visible' });
  }
  try {
  await addLink(firstCategory, 'QA 이동 링크', 'source');
  await addLink(secondCategory, 'QA 기준 링크', 'target');
  const itemFrom = firstCategory.locator('.item').filter({ hasText: 'QA 이동 링크' });
  await decorate(page,itemFrom.locator('.item-ico'),'heart','rose');
  await snap(page,'07-decorated');
  const itemTo = secondCategory.locator('.item').filter({ hasText: 'QA 기준 링크' });
  await until(async () => {
    const state = await readState();
    return state.widgets.find((w) => w.id === 'cat-2').items.some((item) => item.lbl === 'QA 기준 링크');
  }, 'both fixture links saved');
  const visibleItemPoint = (item) => until(() => item.evaluate((row) => {
    const box = row.getBoundingClientRect();
    const x = box.left + Math.min(16, box.width / 3);
    const y = box.top + box.height / 2;
    return document.elementFromPoint(x, y)?.closest('.item') === row && { x, y };
  }), 'pointer can reach category item');
  await itemFrom.scrollIntoViewIfNeeded();
  await itemTo.scrollIntoViewIfNeeded();
  const srcPoint = await visibleItemPoint(itemFrom);
  const dstPoint = await visibleItemPoint(itemTo);
  await page.mouse.move(srcPoint.x, srcPoint.y);
  await page.mouse.down();
  await page.mouse.move(srcPoint.x + 12, srcPoint.y, { steps: 3 });
  await itemFrom.and(page.locator('.item-ptr-dragging')).waitFor({ state: 'attached' });
  await page.mouse.move(dstPoint.x, dstPoint.y, { steps: 16 });
  await page.mouse.up();
  await secondCategory.locator('.item').filter({ hasText: 'QA 이동 링크' }).waitFor({ state: 'visible' });
  assert.equal(await itemFrom.count(), 0);
  await until(async () => {
    const state = await readState();
    return state.widgets.find((w) => w.id === 'cat-2').items.some((item) => item.lbl === 'QA 이동 링크');
  }, 'category move saved');
  evidence.categoryDrag = true;
  } catch (err) {
    await page.mouse.up().catch(() => {});
    evidence.categoryDrag = false;
    evidence.categoryDragError = String(err);
  }

  const target = page.locator(`${cells}[data-widget-id="cat-1"] .widget-move-zone`);
  await target.scrollIntoViewIfNeeded();
  const hit = await target.evaluate((zone) => {
    const box = zone.getBoundingClientRect();
    for (const xf of [0.5, 0.35, 0.65, 0.15, 0.85]) {
      const x = box.x + box.width * xf;
      const y = box.y + box.height * 0.5;
      if (document.elementFromPoint(x, y) !== zone) continue;
      const previous = zone.style.pointerEvents;
      zone.style.pointerEvents = 'none';
      const below = document.elementFromPoint(x, y);
      zone.style.pointerEvents = previous;
      if (!below?.closest('button, input, textarea, a, .nb, .ch-nav, .widget-action-btn')) return { x, y };
    }
    return null;
  });
  assert.ok(hit, 'Widget move handle has a draggable region');
  const shift = await page.locator(`${cells}[data-widget-id="cat-2"]`).evaluate((cell) => (
    cell.getBoundingClientRect().x - document.querySelector('[data-widget-id="cat-1"]').getBoundingClientRect().x
  ));
  assert.ok(shift > 0);
  await page.mouse.move(hit.x, hit.y);
  await page.mouse.down();
  await page.mouse.move(hit.x + shift, hit.y, { steps: 18 });
  await page.locator(`${cells}[data-widget-id="cat-1"].is-dragging`).waitFor({ state: 'attached' });
  await page.mouse.up();
  const afterDisk = await until(async () => {
    const current = await layoutFromDisk();
    return current.find(({id}) => id === 'cat-1').x !== beforeDisk.find(({id}) => id === 'cat-1').x && current;
  }, 'drop saved to Tauri AppData JSON');
  assert.deepEqual(afterDisk.map(({ id }) => id), defaultIds);
  await page.locator(`${cells}[data-widget-id="cat-1"].is-dragging`).waitFor({ state: 'detached' });
  await delay(650);
  const afterDom = await layoutFromDom(page);
  assert.notDeepEqual(afterDom, beforeDom);
  assert.deepEqual(afterDom, afterDisk);
  assert.deepEqual(await layoutFromDisk(`${statePath}.bak.1`), beforeDisk);
  evidence.automaticBackup = true;
  evidence.saved = afterDisk;
  evidence.beforeDom = beforeDom;
  evidence.afterDom = afterDom;
  await page.locator('#quickSettings').click();
  await page.locator('#spTransparencySlider').fill('35');
  await page.locator('.sp-apply-btn').click();
  await page.locator('.settings-overlay').waitFor({state:'hidden'});
  assert.equal((await readState()).settings.windowTransparency,35);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).opacity),'0.65');
  await quit(first);

  const second = await launch();
  await second.page.locator(`${cells} >> nth=6`).waitFor({ state: 'attached' });
  assert.ok(await second.page.locator('#setupOverlay').isHidden());
  assert.deepEqual(await layoutFromDisk(), afterDisk);
  assert.deepEqual(await narrowTodo(),smallPrefs,'small layout preserved after restart');
  assert.deepEqual(await layoutFromDom(second.page), afterDom);
  assert.equal(await second.page.inputValue('#spTransparencySlider'),'35');
  assert.equal(await second.page.evaluate(()=>getComputedStyle(document.documentElement).opacity),'0.65');
  await second.page.locator('#quickSettings').click();
  await second.page.locator('#spTransparencyReset').click();
  await second.page.locator('.sp-apply-btn').click();
  await second.page.locator('.settings-overlay').waitFor({state:'hidden'});
  assert.equal((await readState()).settings.windowTransparency,0);
  assert.equal(await second.page.evaluate(()=>getComputedStyle(document.documentElement).opacity),'1');
  evidence.windowTransparency = {cancel:true, restored:35, reset:0};
  await second.page.locator('#quickPlan').click();
  assert.equal(await second.page.inputValue('#planModel'),'gemini-3.8-flash');
  assert.equal(await second.page.getAttribute('#planQuota','data-remaining'),'16');
  await second.page.locator('#planner [data-close]').click();
  evidence.modelAndUsageRestored = true;
  const restoredCategory = second.page.locator(`${cells}[data-widget-id="cat-2"] .item-lbl`);
  if (evidence.categoryDrag) {
    const state = await readState();
    const order = state.widgets.find((w) => w.id === 'cat-2').items.map((item) => item.lbl);
    assert.deepEqual([...order].sort(), ['QA 기준 링크', 'QA 이동 링크']);
    assert.deepEqual(await restoredCategory.allTextContents(), order);
  }
  await assertDecorations(second.page,readState);
  evidence.diaryRestored=true;
  evidence.restored = true;
  // Model a second launch after login, while the first copy lives in the tray.
  const visible = () => second.page.evaluate(() => window.__TAURI__.window.getCurrentWindow().isVisible());
  await second.page.locator('#winHide').click();
  await until(async () => !(await visible()), 'dashboard hidden in tray');
  const duplicate = spawn(app, [], {stdio:'ignore', env:{...process.env, WEBVIEW2_USER_DATA_FOLDER:path.join(testDir,'second-webview')}});
  const timeout = AbortSignal.timeout(8000);
  try {
    assert.deepEqual(await once(duplicate, 'exit', {signal: timeout}), [0, null]);
  } finally {
    if (duplicate.exitCode === null && duplicate.signalCode === null) duplicate.kill();
  }
  await until(visible, 'original dashboard restored by second launch');
  assert.deepEqual(await layoutFromDom(second.page), afterDom);
  evidence.secondLaunch = 'existing window restored';
  assert.deepEqual(await bounds(second.page),evidence.window);
  await second.page.locator('.cev').filter({hasText:'재시작 후 일정'}).waitFor();
  await second.page.locator('.todo-txt').filter({hasText:'다시 열어 확인'}).waitFor();
  assert.equal(await second.page.locator('#firstSteps').isVisible(),false);
  await second.page.locator('.widget-cell .note-tag').filter({hasText:'재실행 메모'}).first().waitFor();
  await second.page.locator('.widget-cell .todo-bell.bell-on').first().waitFor({state:'attached'});
  await snap(second.page,'08-restored');
  await second.page.evaluate(async ([w,h])=>{
    const t=window.__TAURI__;
    await t.window.getCurrentWindow().setSize(new t.dpi.LogicalSize(w,h));
  },[crashWidth,crashHeight]);
  await delay(1200);
  evidence.crashSize=await bounds(second.page);
  assert.equal(evidence.crashSize[0],crashWidth);
  const exiting = once(child, 'exit');
  child.kill();
  await exiting;
  await second.browser.close().catch(()=>{});
  child = undefined;
  await delay(900);
  const third=await launch();
  const p=third.page;
  await p.locator('.cev').filter({hasText:'재시작 후 일정'}).waitFor();
  await p.locator('.todo-txt').filter({hasText:'다시 열어 확인'}).waitFor();
  assert.deepEqual(await layoutFromDisk(),afterDisk);
  assert.deepEqual(await bounds(p),evidence.crashSize);
  await assertDecorations(p,readState);
  evidence.coldStart = true;
  await p.locator('.widget-cell .todo-item').first().hover();
  await p.locator('.widget-cell .todo-bell').first().click();
  await p.locator('#ampClearBtn').click();
  await until(async ()=>(await readState()).widgets.some(w=>w.type==='todo' && !w.items[0]?.alarmDT),'alarm clear');
  await p.locator('.widget-cell .cev').first().click({button:'right'});
  await p.locator('#cevCtxMenu .del').click();
  await p.locator('#confirmChange [value=accept]').click();
  await until(async ()=>(await readState()).settings.localEvents.length===0,'delete local event');
  const corner=p.locator('.widget-cell[data-widget-id="todo-1"] .widget-corner-zone');
  await corner.scrollIntoViewIfNeeded();
  const box=await corner.boundingBox();
  const x=box.x+box.width*.7,y=box.y+box.height*.7;
  await p.mouse.move(x,y);
  await p.mouse.down();
  // A todo starts at its three-column minimum and four rows high.
  const shell=p.locator('.widget-cell[data-widget-id="todo-1"]');
  const originalBox=await shell.boundingBox();
  await p.mouse.move(Math.max(1,x-170),Math.max(1,y-265),{steps:12});
  await p.waitForTimeout(140);
  const held=await shell.boundingBox();
  // Scrollbars may change the grid pitch when editing begins. Use the current
  // six-by-five calendar and the snapped preview to check the actual cell count.
  const liveTodo=(await layoutFromDom(p)).find(w=>w.id==='todo-1');
  const ghost=await p.locator('.widget-resize-ghost').boundingBox();
  assert.deepEqual([liveTodo.w,liveTodo.h],[3,2],JSON.stringify({held,originalBox,ghost,liveTodo}));
  assert.ok(ghost && Math.abs(held.width-ghost.width)<1 && Math.abs(held.height-ghost.height)<1,
    JSON.stringify({held,originalBox,ghost,liveTodo}));
  evidence.resizePreview={held,originalBox,ghost,liveTodo};
  assert.ok(held.height<originalBox.height-20, 'Resize gesture did not start');
  const heldButton=await shell.locator('.todo-add-btn').boundingBox();
  assert.ok(heldButton.x+heldButton.width<held.x+held.width && heldButton.y+heldButton.height<held.y+held.height);
  const visibleActions=await shell.locator('.todo-item').first().evaluate(el=>{
    const list=el.parentElement.getBoundingClientRect();
    return [...el.querySelectorAll('button')].every(b=>{
      const r=b.getBoundingClientRect();
      return r.top>=list.top-1 && r.bottom<=list.bottom+1;
    });
  });
  assert.ok(visibleActions,'Task actions were clipped at the minimum height');
  evidence.heldTodoSize=[held.width,held.height];
  await p.mouse.move(x,y-78,{steps:15});
  await p.mouse.up();
  await until(async ()=>(await readState()).widgets.some(w=>w.id==='todo-1' && w.h===3),'resize widget');
  evidence.resizedWidget=true;
  await verifyWidgets(p, {cells, snap, readState, until, evidence});
  const planDate=await p.locator('.wp-day').nth(2).getAttribute('data-date');
  await p.locator('.wp-day .wp-add').nth(2).click();
  await p.locator('.wp-target').selectOption('todo-1');
  await p.locator('.wp-input').fill('주간 마감 점검');
  await p.locator('.wp-input').press('Enter');
  await p.locator('#todoList_todo-1 .todo-item').filter({hasText:'주간 마감 점검'}).waitFor();
  await until(async ()=>(await readState()).widgets.find(w=>w.id==='todo-1').items
    .some(t=>t.text==='주간 마감 점검' && t.due===planDate),'weekplan dated task');
  await p.locator('.wp-back').click();
  await decorate(p,p.locator('.local-widget[data-widget-type=sticky] .diary-trigger').last(),'coffee','apricot');
  await until(async ()=>(await readState()).widgets.some(w=>w.type==='sticky' && w.sticker==='diary:coffee:apricot'),'sticky art');
  await quit(third);
  const fourth=await launch();
  await fourth.page.locator('.local-sticky-text').first().waitFor({state:'attached'});
  assert.equal(await fourth.page.locator('.local-sticky-text').last().inputValue(),'스티키 메모 점검');
  await fourth.page.locator('.wp-undated').filter({hasText:'스티키 메모 점검'}).first().waitFor();
  assert.equal(await fourth.page.locator('.wp-day').count(),5);
  await fourth.page.locator('.wp-day').nth(2).locator('.wp-open').click();
  await fourth.page.locator('.wp-task').filter({hasText:'주간 마감 점검'}).waitFor();
  assert.equal(await fourth.page.locator('#todoList_todo-1 .todo-item').filter({hasText:'주간 마감 점검'}).locator('time').getAttribute('datetime'),planDate);
  assert.equal(await fourth.page.locator('.album-card .album-pick').count(),2);
  assert.ok((await readState()).widgets.some(w=>w.id==='todo-1' && w.h===3));
  await fourth.page.locator('.local-widget[data-widget-type=sticky] .diary-sticker[data-art=coffee]').last().waitFor({state:'attached'});
  await quit(fourth);
  // Corrupt only this test's synthetic JSON, after all original paths passed the empty-profile guard.
  const recoverySource = await readState(statePath + '.bak.1');
  assert.ok(recoverySource.widgets.some(w=>w.text==='스티키 메모 점검'));
  await writeFile(statePath,'{"schema":', 'utf8');
  const recovered=await launch();
  await recovered.page.locator('.local-sticky-text').first().waitFor({state:'attached'});
  assert.equal(await recovered.page.locator('.local-sticky-text').last().inputValue(),'스티키 메모 점검');
  assert.equal(await recovered.page.locator(cells).count(),recoverySource.widgets.length);
  await quit(recovered);
  assert.deepEqual((await readState()).widgets.map(w=>w.id),recoverySource.widgets.map(w=>w.id));
  evidence.damagedFileRecovery = true;
  assert.deepEqual(evidence.runs.flatMap(({ pageErrors }) => pageErrors), []);
  assert.deepEqual(evidence.runs.flatMap(({ consoleErrors }) => consoleErrors).filter((entry) => entry.includes('[store]')), []);
  assert.ok(evidence.categoryDrag, evidence.categoryDragError);
  evidence.status = 'PASS';
} catch (err) {
  if (currentPage) await snap(currentPage,'failure').catch(()=>{});
  evidence.status = 'FAIL';
  evidence.error = `${err.stack}${err.cause ? `\nCause: ${err.cause}` : ''}`;
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exiting = once(child, 'exit');
    child.kill();
    await Promise.race([exiting, delay(5000)]);
  }
  if (appStarted) {
    for (const [i, source] of profileRoots.entries()) {
      if (existsSync(source)) await rename(source, path.join(testDir, i === 0 ? 'test-roaming' : 'test-local'));
    }
  }
  await writeFile(path.join(testDir, 'result.json'), JSON.stringify(evidence, null, 2));
  console.log(evidence.status, evidence.error || JSON.stringify(evidence.runs));
}
