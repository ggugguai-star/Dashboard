// Exercise the staged desktop frontend in Chrome. No external requests, accounts or credentials.
import {chromium} from 'playwright-core';
import {resolve, relative, join} from 'node:path';
import {readFileSync, existsSync, mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

export async function verifyWeb(src,out,prepare,verifyExtra){
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const errors=[];
  const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1.25,reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const url=new URL(r.request().url()), file=resolve(src,'.'+url.pathname);
    if(url.hostname==='localhost'&&!relative(src,file).startsWith('..')&&existsSync(file))return r.fulfill({path:file});
    return r.abort();
  });
  await prepare?.(page);
  await page.addInitScript(()=>{
    const noop=async()=>null, files=new Map();
    window.ops=[];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedPrompt=text;}}});
    window.openedUrls=[];
    localStorage.setItem('setupDone','1');
    const invoke=async(cmd,a,config)=>{
      if(cmd==='linked_google' && window.linkedMock)return window.linkedMock(a);
      if(cmd==='token_secure_clear'||cmd==='google_client_clear')window.cleared=true;
      if(cmd==='plugin:shell|open'){window.openedUrls.push(a.path);return;}
      if(cmd==='muse_panel'){
        if(!['personal','muse'].includes(a.provider)||
            (a.action==='usage'&&a.provider!=='muse')||
            (a.action==='chrome'&&a.provider!=='personal'))window.invalidPanel=true;
        if(a.action==='usage'){window.reads=(window.reads||0)+1;return;}
        ops.push(a);
        if(window.fail) throw Error('test offline');
        return;
      }
      if(cmd==='plugin:fs|exists')return files.has(a.path);
      if(cmd==='plugin:fs|write_text_file')files.set(decodeURIComponent(config.headers.path),a);
      if(cmd==='plugin:fs|read_text_file')return files.get(a.path);
      if(cmd==='plugin:fs|rename'){files.set(a.newPath,files.get(a.oldPath));files.delete(a.oldPath);}
      if(cmd==='plugin:fs|copy_file')files.set(a.toPath,files.get(a.fromPath));
      if(cmd==='plugin:path|resolve_directory')return 'C:/test';
      if(cmd==='plugin:autostart|is_enabled')return false;
      return null;
    };
    window.__TAURI__={core:{invoke},app:{getVersion:async()=>'4.3.1'},event:{listen:async(name,cb)=>{if(name==='muse-weekly')window.sample=cb;}},window:{getCurrentWindow:()=>({onResized:noop,onMoved:noop,isMaximized:async()=>true,listen:noop,onDragDropEvent:noop})}};
  });
  await page.goto('http://localhost/index.html');
  await page.waitForFunction(()=>window.__dashReady && ops.at(-1)?.action==='hide' && document.querySelector('.widget-cell'));
  const wait=action=>page.waitForFunction(a=>ops.at(-1)?.action===a,action);
  const launch=page.locator('#quickAssistant.muse-float');
  await launch.waitFor();
  await page.waitForTimeout(550);
  assert.equal(await page.locator('.dash-tools #quickAssistant').count(),0);
  assert.equal(await page.locator('#quickPlan span').textContent(),'일정 정리');
  assert.equal(await page.locator('#widgetGridRoot').evaluate(e=>e.getBoundingClientRect().width),1280);
  await page.screenshot({path:join(out,'floating.png')});
  const first=await launch.boundingBox();
  await page.mouse.move(first.x+20,first.y+20);await page.mouse.down();
  await page.mouse.move(300,265,{steps:10});await page.mouse.up();
  await wait('hide');
  const moved=await launch.boundingBox();
  assert.ok(Math.abs(moved.x-280)<2&&Math.abs(moved.y-245)<2,'drag without opening');
  await launch.press('ArrowRight');
  await page.reload(); await launch.waitFor();
  const saved=await launch.boundingBox();
  assert.ok(Math.abs(saved.x-292)<2&&Math.abs(saved.y-245)<2,'keyboard position survives restart');
  const press=async()=>{
    const pos=await launch.boundingBox();
    await page.mouse.move(pos.x+20,pos.y+20);await page.mouse.down();
  };
  const hide=async()=>{
    await press();await page.waitForSelector('#museUndo button');await page.mouse.up();
    assert.equal(await launch.isVisible(),false);await wait('hide');
  };
  await press();await page.keyboard.press('Escape');await page.waitForTimeout(1100);await page.mouse.up();
  await launch.waitFor();
  await press();await page.mouse.move(saved.x+38,saved.y+29);await page.waitForTimeout(1100);await page.mouse.up();
  await launch.waitFor();
  const position=await launch.boundingBox();
  await hide();
  await page.click('#museUndo button');await launch.waitFor();
  assert.deepEqual(await launch.boundingBox(),position);
  await hide();await page.reload();await wait('hide');
  assert.equal(await page.locator('#quickAssistant').isVisible(),false);
  await page.keyboard.press('Control+j');await wait('focus');
  await page.click('#museClose');await wait('hide');
  assert.equal(await page.locator('#quickAssistant').isVisible(),false);
  const cells=await page.locator('.widget-cell').count();
  await page.click('#quickAdd');await page.waitForSelector('#addMuse:enabled');
  await page.screenshot({path:join(out,'add-muse.png')});
  await page.click('#addMuse');await launch.waitFor();
  assert.deepEqual(await launch.boundingBox(),position);
  await page.click('#quickAdd');await page.waitForSelector('#addMuse:disabled');
  await page.click('#widgetTypeCancel');await launch.waitFor();
  assert.equal(await page.locator('.widget-cell').count(),cells);
  async function choose(mode,apply=true){
    await page.click('#quickSettings');await page.click('[data-tab="assistant"]');
    await page.check('[name=museEntry][value='+mode+']');
    await page.click(apply?'.sp-footer .sp-apply-btn':'.sp-footer .sp-cancel-btn');
    await page.waitForSelector('#settingsOverlay.sp-open',{state:'hidden'});
  }
  await choose('hidden',false);await launch.waitFor();
  await choose('hidden');await page.reload();await wait('hide');
  assert.equal(await page.locator('#quickAssistant').isVisible(),false);
  await choose('top');await page.waitForSelector('.dash-tools #quickAssistant');
  assert.equal(await launch.count(),0);
  await page.screenshot({path:join(out,'top.png')});
  await page.click('#quickAssistant');await wait('focus');
  await page.click('#quickAssistant');await wait('hide');
  await choose('float');await launch.waitFor();
  await page.click('#aiBadge');await wait('focus');
  await page.waitForSelector('#museGuide');
  await page.click('#museGuideClose');await page.click('#museClose');await wait('hide');
  await page.setViewportSize({width:480,height:480});
  await page.waitForFunction(()=>document.querySelector('#quickAssistant').getBoundingClientRect().right<480);
  await page.mouse.move(10,10);
  const mini=await launch.boundingBox();
  await page.mouse.move(mini.x+21,mini.y+21);await page.mouse.down();
  await page.mouse.move(479,479,{steps:8});await page.mouse.up();
  const edge=await page.locator('#aiBadge').boundingBox();
  assert.ok(edge.x+edge.width<480&&edge.y+edge.height<480,'badge stays on screen');
  await page.click('#quickSettings'); await launch.waitFor({state:'hidden'});
  await page.click('.sp-footer .sp-cancel-btn');await launch.waitFor();
  await page.click('#quickPlan');await page.waitForSelector('#plan[open],dialog[open]');
  await page.keyboard.press('Escape');await launch.waitFor();
  await launch.click();await wait('focus');
  await launch.waitFor({state:'hidden'});
  for(const width of [480,760,970,1024,1280,1600,1280]){
    await page.setViewportSize({width,height:width===480?520:800});
    await page.waitForFunction(w=>innerWidth===w && Math.abs(document.getElementById('museDock').getBoundingClientRect().right-w+14)<2,width);
    await page.waitForTimeout(350);
    const data=await page.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      const r=rect('#museSurface'), grid=rect('#widgetGridRoot'), win=rect('#winHide');
      return {w:r.width,h:r.height,grid:grid.right,right:r.right,left:r.left,end:win.right,
        aligned:Math.round(r.x*devicePixelRatio)===ops.at(-1).area.x};
    });
    assert.ok(data.w>330&&data.h>260&&data.right<=width&&data.end<=width+1&&data.aligned,JSON.stringify({width,data}));
    if(width>=970)assert.ok(data.grid<=data.left,JSON.stringify(data));
    if(width===480){
      const choices=page.locator('#museTask');
      const names=['일정·할 일·브리핑','유튜브 영상 분석','그림 그리기','앱·안내 자료 만들기','문서 분석'];
      assert.deepEqual(await choices.locator('option').allTextContents(),names);
      for(const label of names){
        await choices.selectOption({label});
        await page.click('#musePrompt');
        const copied=await page.evaluate(()=>window.copiedPrompt);
        assert.ok(copied.startsWith('['+label+']'));
        assert.equal(copied,await page.locator('#musePrompt').getAttribute('title'));
        assert.match(copied,/한 번에 하나씩 질문하고 제 답을 기다리세요/);
        if(label===names[3])await page.screenshot({path:join(out,'five-prompts.png')});
      }
      await choices.selectOption('brief');
      console.log('PASS five clipboard prompts at 480px');
    }
    if([480,1280].includes(width))await page.screenshot({path:join(out,'chrome-'+width+'.png')});
  }
  await page.locator('#museResize').press('ArrowLeft');
  await page.waitForFunction(()=>document.querySelector('#museResize').ariaValueNow==='462');
  await page.click('#museExpand');
  await page.waitForFunction(()=>ops.at(-1)?.area?.width>1200);
  await page.click('#museExpand');
  await page.click('#quickFind');await wait('hide');
  await page.keyboard.press('Escape');await wait('show');
  await page.click('#quickSettings');await wait('hide');
  await page.evaluate(()=>document.getElementById('settingsOverlay').classList.remove('sp-open'));
  await wait('show');
  await page.click('#museClose');await wait('hide');
  await page.reload();await wait('hide');
  await page.click('#quickAssistant');await wait('focus');
  assert.equal(await page.locator('#aiBadge').textContent(),'확인');
  await page.click('#museMeter');await page.waitForSelector('#museGuide');
  await page.waitForFunction(()=>window.reads>0);
  await page.click('#museManual');await page.waitForSelector('#aiManual[open] #aiWeekly');
  await page.click('.sp-footer .sp-cancel-btn');await wait('show');
  for(const [v,color] of [[0,'low'],[70,'mid'],[90,'high'],[100,'high']]){
    await page.evaluate(n=>window.sample({payload:[n,'12월 22일 오후 2시 주간 한도 재설정']}),v);
    assert.equal(await page.locator('#aiBadge').getAttribute('data-tone'),color);
    assert.equal(await page.locator('#museMeter').innerText(),'주간 '+v+'%');
    assert.match(await page.locator('#aiBadge').getAttribute('title'),/12월 22일 오후 2시/);
  }
  await page.click('#museClose');await wait('hide');
  assert.equal(await page.locator('#aiBadge').innerText(),'100%');
  await page.locator('#aiBadge').hover();
  assert.match(await page.locator('#aiBadge').getAttribute('title'),/다음 초기화.*12월 22일 오후 2시/);
  await page.screenshot({path:join(out,'floating-quota.png')});
  const count=await page.evaluate(()=>window.reads);
  await page.waitForFunction(c=>window.reads>c,count);
  await page.evaluate(()=>window.sample({payload:[82,'12월 22일 주간 한도 재설정']}));
  assert.equal(await page.locator('#aiBadge').innerText(),'82%');
  await page.evaluate(()=>window.sample({payload:[100,'12월 22일 주간 한도 재설정']}));
  await launch.click();await wait('focus');
  await page.click('#museMeter');await wait('hide');
  await page.waitForSelector('#aiMuse:checked');
  await page.screenshot({path:join(out,'ai-settings.png')});
  if(process.argv.includes('--visual')){
    for(const width of [480,760,1024,1280]){
      await page.setViewportSize({width,height:width===480?540:800});
      await page.waitForFunction(w=>Math.abs(document.getElementById('screenWrap').clientWidth-w)<=1,width);
      await page.waitForTimeout(250);
      const fits=await page.evaluate(()=>{
        const get=s=>document.querySelector(s).getBoundingClientRect();
        const summary=get('#aiSample'),apply=get('.sp-footer .sp-apply-btn'),tab=get('[data-tab="assistant"]');
        return summary.width>30&&summary.right<=innerWidth&&get('#winHide').right<=innerWidth+1&&
          apply.bottom<=innerHeight&&tab.right<=innerWidth&&get('#aiManual').right<=innerWidth;
      });
      assert.ok(fits,'Usage/settings clipping at '+width);
      await page.screenshot({path:join(out,'settings-'+width+'.png')});
    }
    console.log('PASS four AI settings layouts at 100% simulated usage');
    process.exitCode=0;
  }
  await page.check('#aiGemini');
  await page.click('.sp-footer .sp-cancel-btn');
  await wait('show');
  await page.click('#museMeter');
  await page.waitForSelector('#aiMuse:checked');
  await page.check('#aiGemini');
  await page.click('.sp-footer .sp-apply-btn');
  await page.waitForSelector('#settingsOverlay.sp-open',{state:'hidden'});
  await page.reload();
  await page.waitForSelector('#quickAssistant b:text-is("G")');
  assert.equal(await page.locator('.dash-tools #quickAssistant').count(),1);
  assert.equal(await launch.count(),0);
  await page.keyboard.press('Control+j');
  await page.waitForSelector('#assistant[open]');
  assert.equal(await page.locator('#asEngine').inputValue(),'google');
  await page.keyboard.press('Escape');
  await page.click('#quickAdd');await page.click('#addMuse');
  await page.waitForSelector('#aiMuse:checked');
  await page.waitForSelector('[name=museEntry][value=float]:checked');
  await page.click('.sp-footer .sp-cancel-btn');
  assert.equal(await page.locator('.dash-tools #quickAssistant b').innerText(),'G');
  await page.click('#quickSettings');await page.click('[data-tab="assistant"]');
  await page.check('#aiMuse');
  await page.click('#aiManual summary');
  await page.fill('#aiWeekly','54');
  await page.fill('#aiReset','12월 25일');
  await page.click('.sp-footer .sp-apply-btn');await wait('show');
  assert.match(await page.locator('#aiBadge').getAttribute('title'),/12월 25일/);
  await page.click('#museClose');
  await page.keyboard.press('Control+j');await wait('focus');
  await page.locator('[data-widget-type="calendar"] .as-shortcut').first().click();
  assert.equal(await page.locator('#museTask').inputValue(),'brief');
  await page.evaluate(()=>window.fail=true);
  await page.click('#museRefresh');await wait('reload');
  await page.waitForSelector('#museSurface p:text("열지 못했습니다")');
  await page.evaluate(()=>window.fail=false);
  await page.click('#museHome');await wait('home');
  await page.click('#museSync');
  await page.waitForFunction(()=>document.getElementById('museStatus').textContent.includes('먼저 연결'));
  assert.equal(await page.evaluate(()=>window.invalidPanel),undefined);
  const settings=async()=>{
    await page.click('#quickSettings');await page.click('[data-tab="assistant"]');
  };
  const apply=async()=>{
    await page.click('.sp-footer .sp-apply-btn');
    await page.waitForSelector('#settingsOverlay.sp-open',{state:'hidden'});
  };
  await settings();await page.check('#aiPersonal');
  await page.waitForSelector('#personalHelp');
  assert.ok(await page.isChecked('#personalBrowser'));
  assert.equal(await page.locator('#aiUsage').isVisible(),false);
  await page.click('.sp-footer .sp-cancel-btn');await wait('show');
  assert.equal(await page.evaluate(()=>ops.at(-1).provider),'muse');
  await settings();await page.check('#aiPersonal');
  await apply();await launch.waitFor();
  await launch.click();await page.waitForFunction(()=>openedUrls.length===1);
  assert.equal(await page.evaluate(()=>openedUrls[0]),'https://gemini.google.com/app?hl=ko');
  await page.evaluate(async()=>{
    const {sessionState}=await import('./js/session.js');
    sessionState._googleProfileCache={email:'qa+demo@example.com'};
  });
  await page.keyboard.press('Control+j');await page.waitForFunction(()=>openedUrls.length===2);
  const target=new URL(await page.evaluate(()=>openedUrls[1]));
  assert.equal(target.origin+target.pathname,'https://accounts.google.com/AccountChooser');
  assert.deepEqual([...target.searchParams],[['Email','qa+demo@example.com'],['continue','https://gemini.google.com/app?hl=ko']]);
  assert.equal(await page.locator('#museDock').isVisible(),false);
  await page.reload();await launch.waitFor();
  await settings();await page.waitForSelector('#personalBrowser:checked');
  await page.check('#personalPanel');
  for(const width of [480,1280]){
    await page.setViewportSize({width,height:width===480?540:800});
    await page.waitForTimeout(350);
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.ai-picks label')].every(el=>
      el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<innerWidth)));
    await page.screenshot({path:join(out,'personal-'+width+'.png')});
  }
  await apply();
  await page.waitForFunction(()=>ops.at(-1).provider==='personal'&&ops.at(-1).action==='show');
  assert.equal(await page.locator('#museHome').innerText(),'Gemini');
  assert.equal(await page.locator('#museMeter').isVisible(),false);
  assert.equal(await page.locator('#museWeb').innerText(),'Chrome');
  await page.evaluate(()=>window.sample({payload:[99,'unrelated']}));
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('muse.week')).used),54);
  await page.click('#museWeb');await wait('chrome');
  await page.click('#museRefresh');await wait('reload');
  await page.click('#museHome');await wait('home');
  await page.click('#museExpand');await page.waitForFunction(()=>ops.at(-1)?.area?.width>1200);
  await page.click('#museClose');await wait('hide');
  assert.equal(await page.evaluate(()=>window.invalidPanel),undefined);
  await page.reload();await wait('hide');
  await launch.waitFor();await page.waitForSelector('#quickAssistant .personal-mark img');
  assert.equal(await launch.locator('.personal-mark img').evaluate(async img=>{await img.decode();return img.naturalWidth;}),256);
  const emblem=await launch.evaluate(el=>{
    const r=el.getBoundingClientRect(),s=el.querySelector('.personal-mark img').getBoundingClientRect();
    return [(s.x+s.width/2)-(r.x+r.width/2),(s.y+s.height/2)-(r.y+r.height/2),s.width,s.height];
  });
  assert.ok(emblem.slice(0,2).every(x=>Math.abs(x)<0.6) && emblem[2]>31 && Math.abs(emblem[2]-emblem[3])<0.1);
  await launch.screenshot({path:join(out,'gemini-button.png')});
  assert.equal(await page.locator('#aiBadge').isVisible(),false);
  await page.screenshot({path:join(out,'personal-launch.png')});
  await hide();
  await page.click('#quickAdd');await page.click('#addPersonal');
  await launch.waitFor();
  await page.keyboard.press('Control+j');await wait('focus');
  assert.equal(await page.evaluate(()=>ops.at(-1).provider),'personal');
  await page.click('#museSync');
  await page.waitForFunction(()=>document.getElementById('museStatus').textContent.includes('먼저 연결'));
  await settings();await page.check('#aiMuse');await apply();await wait('show');
  assert.equal(await page.evaluate(()=>ops.at(-1).provider),'muse');
  assert.equal(await page.locator('#museMeter').innerText(),'주간 54%');
  assert.equal(await page.evaluate(()=>window.invalidPanel),undefined);
  console.log('PASS Gemini personal: cancellation, provider isolation, hidden Muse quota, app window command, shortcuts, sync, persistence, restore and switch back');
  await verifyExtra?.(page);
  assert.deepEqual(errors,[]);
  const probe=readFileSync('src-tauri/src/read-usage.js','utf8');
  const sample=await browser.newPage();
  await sample.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<main></main>'}));
  await sample.goto('https://muse.ai/');
  for(const [markup,expected] of [
    ['<header><div role="progressbar" aria-label="주간 사용률" aria-valuetext="44.5%"></div></header>',[44.5,'']],
    ['<nav><div data-testid="usage">Weekly usage: 74%</div></nav>',[74,'']],
    ['<div aria-modal="true"><label>사용량</label>무료 요금제 주간 사용률 61%</div>',[61,'']],
    ['<div role="log"><header><div data-testid="usage">Weekly usage: 74%</div></header></div>',null],
    ['<nav><div data-testid="usage">Weekly usage: 74% left</div></nav>',null],
    ['<nav><div data-testid="usage">Weekly usage: 1% or 40%</div></nav>',null],
    ['<div role="dialog"><h2>사용량</h2><p>무료 요금제</p><div>68% 사용</div><div>12월 22일에 주간 한도가 재설정됩니다.</div></div>',[68,'12월 22일에 주간 한도가 재설정됩니다.']],
    ['<dialog open><h2>Usage</h2><p>Free plan</p><div>0% used</div><div>Weekly limit resets in 2 days</div></dialog>',[0,'Weekly limit resets in 2 days']],
    ['<div role="log"><h2>사용량</h2>무료 주간 한도 19% 사용</div>',null],
    ['<dialog open><h2>사용량</h2>무료 주간 한도 105% 사용</dialog>',null],
    ['<dialog open><h2>사용량</h2>무료 주간 한도 10% 남음</dialog>',null]
  ]){
    await sample.setContent(markup);
    assert.deepEqual(await sample.evaluate(probe),expected);
  }
  console.log('PASS Chrome: isolated web assistants, six widths, DPI, resize, focus, modal switching, collapse/reopen, retry, offline Google, provider selection and persistence, weekly percentage, reset tooltip and synthetic usage panels');
}finally{await browser.close();}



}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
  assert.equal(JSON.parse(readFileSync('src-tauri/tauri.conf.json')).identifier,'com.work.dashboard');
  assert.ok(!existsSync('src/js/linked-google.js')&&!existsSync('src-tauri/src/linked_google.rs'));
  await verifyWeb(resolve('src'),resolve('Context/qa-web-assistant'));
}
