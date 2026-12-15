// Standalone assistant integration test with isolated Chrome, synthetic files, IPC and HTTP.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {dirname,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync,readFileSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const src=resolve(root,'src');
const output=resolve(root,process.env.DASHBOARD_ASSISTANT_REPORT_DIR || 'Context/qa-assistant-16');
await mkdir(output,{recursive:true});
const version=JSON.parse(readFileSync(resolve(root,'src-tauri/tauri.conf.json'),'utf8')).version;
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync']});
const context=await browser.newContext({viewport:{width:1280,height:800},timezoneId:'Asia/Seoul',reducedMotion:'reduce',serviceWorkers:'block'});
const page=await context.newPage();
page.setDefaultTimeout(15000);
const report={version,chrome:browser.version(),mode:'Synthetic app data, in-memory Google SSE only',checks:[],screens:[],errors:[],blocked:0};
const mark=id=>report.checks.push(id);
const shot=async name=>{
  await page.waitForTimeout(180);
  const file='assistant-'+name+'.png';
  await page.screenshot({path:resolve(output,file)});
  report.screens.push(file);
};
const el=s=>page.locator(s);
const click=s=>el(s).click();
const fill=(s,t)=>el(s).fill(t);
const value=s=>el(s).inputValue();
const wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:15000});
const count=()=>page.evaluate(()=>qa.cloud.length);
const choose=async id=>{
  await click('#asTools [data-tool="'+id+'"]');
  assert.equal(await el('#asTools [aria-pressed=true]').getAttribute('data-tool'),id);
};
const engine=async id=>{
  if(await value('#asEngine')!==id)await el('#asEngine').selectOption(id);
};
const basic=async expected=>{
  await engine('basic');
  await click('#asRun');
  await el('#asResult').waitFor();
  assert.match(await value('#asAnswer'),expected);
};
async function layout(width,height) {
  const info=await page.evaluate(()=>{
    const dialog=document.querySelector('#assistant');
    const body=document.querySelector('#asMain');
    const box=dialog.getBoundingClientRect();
    return {x:box.x,y:box.y,right:box.right,bottom:box.bottom,overflow:body.scrollWidth-body.clientWidth};
  });
  assert.ok(info.x>=-1&&info.y>=-1&&info.right<=width+1&&info.bottom<=height+1&&info.overflow<=1,JSON.stringify(info));
  mark('layout-'+width+'x'+height);
}
page.on('pageerror',error=>report.errors.push(error.message));
try{
  await context.route('**/*',route=>{
    const u=new URL(route.request().url());
    const file=resolve(src,'.'+decodeURIComponent(u.pathname));
    if(u.origin==='http://localhost'&&!relative(src,file).startsWith('..')&&existsSync(file))return route.fulfill({path:file});
    report.blocked++;
    return route.abort();
  });
  await page.addInitScript(version=>{
    localStorage.setItem('assistant.provider','gemini');
    const files=new Map(), noop=async()=>null;
    window.qa={cloud:[],cancelled:false,mode:'normal',openCalls:0,clip:'',otherFetch:0,forbidden:0};
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{qa.clip=text;}},configurable:true});
    const invoke=async (cmd,args,opt)=>{
      if(cmd.startsWith('local_ai')){qa.forbidden++;throw Error('허용되지 않은 모델 호출');}
      if(cmd==='plugin:fs|exists')return files.has(args.path);
      if(cmd==='plugin:fs|write_text_file')files.set(decodeURIComponent(opt.headers.path),args);
      if(cmd==='plugin:fs|read_text_file')return files.get(args.path);
      if(cmd==='plugin:fs|rename'){files.set(args.newPath,files.get(args.oldPath));files.delete(args.oldPath);}
      if(cmd==='plugin:fs|copy_file')files.set(args.toPath,files.get(args.fromPath));
      if(cmd==='plugin:fs|remove')files.delete(args.path);
      if(cmd==='plugin:path|resolve_directory')return 'C:/synthetic';
      if(cmd==='plugin:shell|open')qa.openCalls++;
      if(cmd==='plugin:clipboard-manager|write_text')qa.clip=args.text;
      return null;
    };
    window.__TAURI__={core:{invoke},app:{getVersion:async()=>version},event:{listen:noop},window:{getCurrentWindow:()=>({onResized:noop,onMoved:noop,isMaximized:async()=>true,listen:noop,onDragDropEvent:noop})}};
    const original=window.fetch;
    window.fetch=async(url,opts={})=>{
      const u=new URL(url,location.href);
      if(u.origin===location.origin)return original(url,opts);
      if(u.origin==='https://generativelanguage.googleapis.com'){
        if(!opts.headers['x-goog-api-key']||!u.pathname.endsWith(':streamGenerateContent'))throw Error('잘못된 요청 형식');
        const body=JSON.parse(opts.body);
        qa.cloud.push({model:u.pathname.split('/').at(-1).split(':')[0],contents:body.contents,level:body.generationConfig.thinkingConfig?.thinkingLevel});
        const reply=text=>new Response('data: '+JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]})+'\n\n',
          {headers:{'content-type':'text/event-stream'}});
        if(qa.mode==='slow'){
          opts.signal.addEventListener('abort',()=>{qa.cancelled=true;},{once:true});
          return new Promise(resolve=>{qa.release=()=>resolve(reply('폐기할 지연 응답'));});
        }
        if(qa.mode==='fail')return new Response('{}',{status:403});
        return reply('공개 자료 모의 응답 '+qa.cloud.length);
      }
      qa.otherFetch++;
      throw Error('외부 요청 차단');
    };
  },version);
  await page.goto('http://localhost/index.html');
  await click('#startNow');
  await el('#todoList_todo-1').waitFor({state:'attached'});
  await page.evaluate(async()=>{
    const {sessionState:s}=await import('./js/session.js');
    const {localDate}=await import('./js/planner.js');
    const {renderAllTodoWidgets,refreshPcEvents}=await import('./js/agenda.js');
    const today=localDate(new Date());
    const state=s._widgetGridState;
    state.widgets.find(w=>w.type==='todo').items=[
      {id:'fixture-a',text:'도서축제 제출',due:today,done:false},
      {id:'fixture-b',text:'연수 신청',due:today,done:false},
      {id:'fixture-c',text:'합성 보고서',done:true,completedAt:new Date().toISOString()}];
    state.settings.localEvents=[{id:'fixture-1',local:true,allDay:true,startDT:today,title:'도서관 회의',t:'종일'}];
    renderAllTodoWidgets();
    refreshPcEvents();
    qa.initial=()=>JSON.stringify([s._widgetGridState.settings.localEvents,s._widgetGridState.widgets.find(w=>w.type==='todo').items]);
    qa.base=qa.initial();
  });
  await click('#quickAssistant');
  const dialog=page.getByRole('dialog',{name:'AI 업무비서'});
  await dialog.waitFor();
  assert.equal(await value('#asEngine'),'google');
  await el('#asEngine').selectOption('basic');
  assert.equal(await page.getByRole('navigation',{name:'업무 도구'}).count(),1);
  assert.equal(await el('#asTools [data-tool]').count(),15);
  assert.equal(await el('#asPicker option').count(),15);
  assert.equal(await el('#asStatus').getAttribute('role'),'status');
  await layout(1280,800);
  mark('dialog-navigation-and-defaults');
  await shot('open-1280');
  await choose('brief');
  await basic(/도서관 회의/);
  assert.match(await value('#asAnswer'),/도서축제 제출/);
  mark('brief-snapshot');
  await shot('brief-1280');
  await fill('#asCommand','도서축제 찾아줘');
  await page.keyboard.press('Enter');
  await wait(()=>document.querySelector('#asTools [aria-pressed=true]')?.dataset.tool==='search');
  if(!await el('#asResult').isVisible())await basic(/도서축제 제출/);
  assert.match(await value('#asAnswer'),/도서축제 제출/);
  assert.doesNotMatch(await value('#asAnswer'),/연수 신청/);
  mark('route-and-filter-search');
  await fill('#asCommand','오늘 일정과 미완료 할 일 보여줘');
  await page.keyboard.press('Enter');
  const combined=await value('#asAnswer');
  for (const title of ['도서관 회의','도서축제 제출','연수 신청']) assert.ok(combined.includes(title));
  assert.doesNotMatch(combined,/합성 보고서/);
  mark('combined-event-and-task-search');
  await choose('weekly');
  await basic(/합성 보고서/);
  mark('weekly-completed');
  await choose('compare');
  await fill('#asInput','제출 3월\n동일');
  await fill('#asOther','제출 4월\n동일');
  await basic(/제출 3월/);
  assert.match(await value('#asAnswer'),/제출 4월/);
  assert.doesNotMatch(await value('#asAnswer'),/동일/);
  await fill('#asAnswer','검토 후 복사할 문장');
  await click('#asCopy');
  await wait(()=>qa.clip==='검토 후 복사할 문장');
  mark('compare-and-copy-edited-answer');
  await click('#asClear');
  await el('#asUpload').setInputFiles(['이전','변경'].map(name=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(name+' 내용')})));
  await wait(()=>document.querySelectorAll('#asFiles button').length===2);
  await basic(/이전 내용/);
  assert.match(await value('#asAnswer'),/변경 내용/);
  mark('two-file-compare');
  await click('#asClear');
  await choose('sheet');
  await el('#asUpload').setInputFiles({name:'연수표.csv',mimeType:'text/csv',buffer:Buffer.from('이름,점수\n가,10\n가,10\n나,\n')});
  await el('#asFiles button').waitFor();
  await basic(/합계 20/);
  assert.match(await value('#asAnswer'),/중복 행 1개/);
  mark('csv-file');
  await click('#asClear');
  assert.deepEqual(await el('#asEngine option').evaluateAll(nodes=>nodes.map(n=>n.value)),['basic','google']);
  assert.equal(await count(),0);
  await choose('notice');
  await engine('google');
  await el('#asSetup').waitFor();
  await fill('#asInput','공개 안내 합성 자료');
  await el('#asPublic').check();
  if(await el('#asRun').isEnabled()){
    await click('#asRun');
    await wait(()=>document.querySelector('#asStatus').dataset.error==='true');
  }
  assert.equal(await count(),0);
  mark('missing-key-no-request');
  await page.evaluate(async()=>{(await import('./js/session.js')).sessionState.deviceKey=crypto.randomUUID();});
  await page.evaluate(()=>{
    localStorage.setItem('assistant.notes.google','gemma-4-26b-a4b-it');
    localStorage.setItem('assistant.minutes.google','gemma-4-31b-it');
    localStorage.setItem('assistant.official.google','gemini-4-hydrogen');
  });
  const fixtures={
    brief:['오늘 업무',/오늘 일정/],priority:['우선순위',/먼저 할 일/],search:['도서축제',/검색 결과/],
    focus:['집중 15분',/집중 15분/],weekly:['주간보고',/주간 업무보고/],
    official:['공문 제목\n제출 기한 금요일',/제출 기한 금요일/],
    compare:['원안 3월',/원안 3월/],sheet:['분류,합계\n가,2\n가,2',/중복 행 1개/],
    capture:['화면 글자 확인',null],files:['도서 행사.csv, 계획.pdf',/계획.pdf/],
    notes:['행사 정리\n행사 정리',/중복 1줄/],notice:['행사 개최',/안녕하세요/],
    minutes:['안건 일정\n결정 금요일',/결정 사항/],split:['자료집 준비',/완료 기준/],
    proof:['제출이  됬어요.',/제출이 됐어요/],
  };
  const instructions=await page.evaluate(async()=>Object.fromEntries((await import('./js/assistant-core.js')).tools.map(t=>[t.id,t.instruction])));
  for (const [id,[text,expected]] of Object.entries(fixtures)){
    await choose(id);
    await fill('#asInput',text);
    if(id==='compare')await fill('#asOther','변경안 4월');
    if(id==='capture'){
      assert.equal(await el('#asModel option:disabled').count(),0);
      await el('#asInput').focus();
      await page.evaluate(async()=>{
        const canvas=document.createElement('canvas');
        canvas.width=180;canvas.height=64;
        const g=canvas.getContext('2d');
        g.fillStyle='white';g.fillRect(0,0,180,64);
        g.fillStyle='black';g.font='18px sans-serif';g.fillText('합성 캡처',16,30);
        // CRC가 포함된 PNG tEXt 청크에 합성 위치 표식을 넣는다. 픽셀만 남으면 이 표식은 사라진다.
        const raw=canvas.toDataURL('image/png').split(',')[1];
        const pixels=Uint8Array.from(atob(raw),v=>v.charCodeAt(0));
        const metadata=Uint8Array.from(atob('AAAAH3RFWHRDb21tZW50AFNZTlRIRVRJQ19MT0NBVElPTl9PTkxZuIohUA=='),v=>v.charCodeAt(0));
        const png=new Blob([pixels.subarray(0,33),metadata,pixels.subarray(33)],{type:'image/png'});
        const dt=new DataTransfer();
        dt.items.add(new File([png],'캡처.png',{type:'image/png'}));
        document.activeElement.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
      });
      await el('#asFiles button').waitFor();
    }
    if(expected){await basic(expected);mark('basic-'+id);}
    if(await el('#asInclude').isChecked())await el('#asInclude').uncheck();
    await engine('google');
    const n=await count();
    const model=await value('#asModel');
    const options=await el('#asModel option').evaluateAll(nodes=>nodes.map(n=>n.value));
    assert.deepEqual(options,['gemini-3.5-flash-lite','gemini-4-hydrogen','gemini-3.1-flash-lite',
      'gemini-3.8-flash','gemini-3.6-flash','gemini-3-flash-preview']);
    const expectedModel=id==='official'?'gemini-4-hydrogen':id==='compare'?'gemini-3.8-flash':'gemini-3.5-flash-lite';
    assert.equal(model,expectedModel,id);
    if(['notes','minutes','official'].includes(id)){
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),'assistant.'+id+'.google'),expectedModel);
      mark('stored-model-'+id);
    }
    assert.ok(model && await el('#asPublic').isEnabled(),id+' consent');
    assert.equal(await el('#asPublic').isChecked(),false);
    const payload=await el('#asPayload').textContent();
    await el('#asPublic').check();
    await click('#asRun');
    await wait(index=>document.querySelector('#asAnswer').value==='공개 자료 모의 응답 '+index,n+1);
    const job=await page.evaluate(()=>qa.cloud.at(-1));
    assert.equal(job.model,model);
    assert.equal(job.level,id==='official'?'LOW':undefined);
    assert.equal(job.contents.length,1);
    assert.equal(job.contents[0].role,'user');
    const parts=job.contents[0].parts;
    assert.equal(parts[0].text,payload);
    assert.ok(payload.includes(instructions[id]),id+' instructions');
    assert.doesNotMatch(payload,/도서축제 제출|연수 신청|합성 보고서|도서관 회의/);
    assert.ok(payload.includes(text.split('\n')[0]),id+' request body');
    assert.equal(parts.length,id==='capture'?2:1);
    if(id==='capture'){
      assert.equal(parts[1].inlineData.mimeType,'image/png');
      assert.match(parts[1].inlineData.data,/^iVBOR/);
      const png=Buffer.from(parts[1].inlineData.data,'base64');
      assert.equal(png.includes('SYNTHETIC_LOCATION_ONLY'),false);
      assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[180,64]);
      assert.equal(await el('#asImages img').getAttribute('src'),'data:image/png;base64,'+parts[1].inlineData.data);
    }
    if(id==='compare')assert.ok(payload.includes('변경안 4월'));
    mark('google-mock-'+id);
    await click('#asClear');
  }
  assert.equal(await count(),15);
  await choose('notice');
  await engine('google');
  await fill('#asInput','테스트 중인 안내문');
  await page.evaluate(()=>qa.mode='slow');
  await el('#asPublic').check();
  await click('#asRun');
  await wait(()=>!!qa.release);
  await click('#asRun');
  await wait(()=>qa.cancelled);
  await page.evaluate(()=>{qa.mode='normal';qa.release();});
  await page.waitForTimeout(100);
  assert.doesNotMatch(await value('#asAnswer'),/폐기할 지연 응답/);
  mark('cancel-and-discard-late-response');
  assert.equal(await el('#asPublic').isChecked(),false);
  await click('#asRun');
  await wait(()=>document.querySelector('#asStatus').dataset.error==='true');
  assert.equal(await count(),16);
  mark('cancel-consumes-approval');
  await fill('#asInput','공개 테스트 회신 요청');
  await page.evaluate(()=>qa.mode='fail');
  await el('#asPublic').check();
  await click('#asRun');
  await wait(()=>document.querySelector('#asStatus').dataset.error==='true');
  assert.equal(await count(),17);
  mark('google-denied-no-retry');
  await page.evaluate(()=>{
    qa.mode='slow';qa.cancelled=false;qa.release=null;
    const timer=window.setTimeout;
    window.setTimeout=(fn,ms,...args)=>{
      if(ms===120000){
        window.setTimeout=timer;
        qa.triggerTimeout=fn;
        return timer(fn,ms,...args);
      }
      return timer(fn,ms,...args);
    };
  });
  await el('#asPublic').check();
  await click('#asRun');
  await wait(()=>!!qa.release&&!!qa.triggerTimeout);
  await page.evaluate(()=>{qa.triggerTimeout();qa.mode='normal';qa.release();});
  await wait(()=>qa.cancelled);
  assert.equal(await el('#asPublic').isChecked(),false);
  assert.match(await el('#asStatus').textContent(),/초과/);
  await click('#asRun');
  await wait(()=>document.querySelector('#asStatus').textContent.includes('동의'));
  assert.equal(await count(),18);
  mark('timeout-consumes-approval');
  const beforePrivate=await count();
  await click('#asClear');
  await choose('brief');
  await engine('basic');
  await basic(/도서축제 제출/);
  await click('#asView');
  assert.equal(await el('#asView').getAttribute('aria-expanded'),'true');
  assert.ok(await el('#asRows input:checked').count()>=2);
  await el('#asRows label').filter({hasText:'연수 신청'}).locator('input').uncheck();
  await basic(/도서축제 제출/);
  assert.doesNotMatch(await value('#asAnswer'),/연수 신청/);
  mark('explicit-source-selection');
  await click('#asWrite');
  assert.equal(await value('#asPicker'),'notice');
  assert.match(await value('#asInput'),/도서축제 제출/);
  await engine('google');
  assert.equal(await el('#asPublic').isDisabled(),true);
  assert.doesNotMatch(await el('#asPayload').textContent(),/도서축제 제출/);
  assert.equal(await count(),beforePrivate);
  mark('derived-private-answer-remains-local');
  await choose('brief');
  if(!await el('#asEngine option[value=google]').isDisabled()){
    await engine('google');
    assert.equal(await el('#asPublic').isDisabled(),true);
    if(await el('#asRun').isEnabled())await click('#asRun');
    await page.waitForTimeout(100);
    assert.equal(await count(),beforePrivate);
  }
  mark('private-source-google-blocked');
  await click('#asCounts');
  const counts=await value('#asInput');
  const payload=await el('#asPayload').textContent();
  assert.match(counts,/일정 1건/);
  assert.match(payload,/일정 1건/);
  assert.doesNotMatch(counts,/\d{4}-\d\d-\d\d/);
  assert.doesNotMatch(payload,/도서축제 제출|연수 신청|합성 보고서|도서관 회의/);
  assert.deepEqual(JSON.parse(payload.slice(payload.indexOf('{'))),{요청:counts});
  assert.equal(await el('#asInclude').isChecked(),false);
  assert.equal(await el('#asPublic').isChecked(),false);
  assert.equal(await el('#asPublic').isEnabled(),true);
  assert.equal(await count(),beforePrivate);
  mark('aggregate-only-consent-required');
  await click('#asClear');
  await choose('notice');
  await engine('google');
  await fill('#asInput','비공개 회의 자료');
  assert.equal(await el('#asPublic').isDisabled(),true);
  if(await el('#asRun').isEnabled())await click('#asRun');
  await page.waitForTimeout(100);
  assert.equal(await count(),beforePrivate);
  mark('sensitive-input-blocked');
  await fill('#asInput','공개 독서 행사 안내');
  assert.equal(await el('#asPublic').isChecked(),false);
  await el('#asPreview summary').click();
  assert.match(await el('#asPayload').textContent(),/공개 독서 행사 안내/);
  assert.doesNotMatch(await el('#asPayload').textContent(),/도서축제 제출|연수 신청/);
  await el('#asPublic').check();
  await fill('#asInput','공개 독서 행사 안내 수정');
  assert.equal(await el('#asPublic').isChecked(),false);
  await click('#asRun');
  await wait(()=>document.querySelector('#asStatus').dataset.error==='true');
  assert.equal(await count(),beforePrivate);
  mark('changed-payload-requires-consent');
  await el('#asPublic').check();
  await click('#asRun');
  await wait(()=>document.querySelector('#asAnswer').value.includes('공개 자료 모의 응답'));
  assert.equal(await count(),beforePrivate+1);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(qa.cloud)),/도서축제 제출|연수 신청/);
  mark('consented-public-only-mock-stream');
  await el('#asPublic').check();
  await click('#asRun');
  await wait(()=>document.querySelector('#asStatus').textContent.includes('이전 결과'));
  assert.equal(await count(),beforePrivate+1);
  mark('duplicate-input-reuses-answer');
  await page.evaluate(async()=>{
    const {setUsed,usageFor}=await import('./js/gemini-usage.js');
    const model=document.querySelector('#asModel').value;
    setUsed(model,Math.ceil(usageFor(model).daily*.8));
  });
  assert.match(await el('#asQuota').textContent(),/80%/);
  mark('mock-usage-warning');
  await fill('#asAnswer','2030-05-12 13:20 자료실 회의');
  await click('#asEvent');
  await dialog.waitFor({state:'hidden'});
  await el('#evDialog.evd-open').waitFor();
  assert.equal(await value('#evdTitle'),'자료실 회의');
  assert.equal(await value('#evdDate'),'2030-05-12');
  assert.equal(await value('#evdStartTime'),'13:20');
  await click('#evDialog .evd-btn-cancel');
  assert.ok(await page.evaluate(()=>qa.initial()===qa.base));
  mark('calendar-preview-no-save');
  await page.keyboard.press('Control+j');
  await dialog.waitFor();
  await choose('proof');
  await fill('#asInput','신청이 됬어요.');
  await basic(/됐어요/);
  await fill('#asAnswer','2030-05-13 자료실 준비');
  await click('#asTaskAdd');
  await dialog.waitFor({state:'hidden'});
  assert.match(await value('#todoInput_todo-1'),/자료실 준비/);
  assert.ok(await page.evaluate(()=>qa.initial()===qa.base));
  await fill('#todoInput_todo-1','');
  mark('tasks-preview-no-save');
  await page.setViewportSize({width:480,height:440});
  await page.keyboard.press('Control+j');
  await dialog.waitFor();
  await el('#asPicker').waitFor();
  assert.equal(await el('#asTools').isVisible(),false);
  await el('#asPicker').selectOption('priority');
  await engine('basic');
  await shot('mobile-480');
  const runBox=await el('#asRun').boundingBox(), mainBox=await el('#asMain').boundingBox();
  assert.ok(runBox.y>=mainBox.y && runBox.y+runBox.height<=mainBox.y+mainBox.height,'작은 창에서 실행 버튼이 잘림');
  mark('compact-run-button');
  await el('#asRun').focus();
  await page.keyboard.press('Enter');
  await wait(()=>document.querySelector('#asAnswer').value.includes('먼저 할 일'));
  await layout(480,440);
  await shot('mobile-result-480');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  mark('mobile-keyboard-and-escape');
  await page.setViewportSize({width:1280,height:800});
  await click('#quickAssistant');
  await choose('brief');
  await engine('basic');
  await click('#asPin');
  await dialog.waitFor({state:'hidden'});
  await el('.as-pinned').waitFor({state:'attached'});
  assert.match(await value('.as-pinned'),/도서관 회의/);
  assert.equal(await el('.as-pinned').evaluate(n=>n.readOnly),true);
  mark('briefing-pinned-read-only');
  await click('#quickAssistant');
  await choose('focus');
  await fill('#asInput','집중 15분');
  await basic(/집중 15분/);
  await click('#asTimer');
  await dialog.waitFor({state:'hidden'});
  await wait(()=>document.querySelector('[id^=localPomoStart_]')?.textContent==='일시정지');
  assert.match(await el('[id^=localPomoTime_]').textContent(),/15:00|14:5\d/);
  mark('timer-start');
  await click('#quickAssistant');
  await choose('notes');
  await fill('#asInput','회의 준비');
  await basic(/회의 준비/);
  await fill('#asAnswer','수정한 메모');
  await click('#asNote');
  await dialog.waitFor({state:'hidden'});
  await wait(()=>[...document.querySelectorAll('.local-sticky-text')].some(n=>n.value==='수정한 메모'));
  assert.ok(await page.evaluate(()=>qa.initial()===qa.base));
  mark('save-edited-note');
  await fill('#todoInput_todo-1','기존에 작성 중인 내용');
  await click('#quickAssistant');
  await choose('proof');
  await fill('#asInput','2030-05-13 제출 준비');
  await basic(/제출 준비/);
  await click('#asTaskAdd');
  assert.ok(await dialog.isVisible());
  assert.match(await el('#asStatus').textContent(),/작성 중/);
  assert.match(await value('#asAnswer'),/제출 준비/);
  assert.equal(await value('#todoInput_todo-1'),'기존에 작성 중인 내용');
  await click('#asClose');
  await fill('#todoInput_todo-1','');
  mark('preserve-both-drafts-when-busy');
  await click('#quickAssistant');
  await choose('proof');
  await fill('#asInput','2030-05-13 제출 준비');
  await basic(/제출 준비/);
  await click('#asTaskAdd');
  await dialog.waitFor({state:'hidden'});
  await fill('#todoInput_todo-1','제출 준비 · 2030-02-30');
  await el('#todoInput_todo-1').press('Enter');
  assert.ok(await page.evaluate(()=>qa.initial()===qa.base));
  await fill('#todoInput_todo-1','제출 준비 · 2030-05-14');
  await el('#todoInput_todo-1').press('Enter');
  await wait(()=>qa.initial().includes('제출 준비'));
  assert.equal(await page.evaluate(()=>JSON.parse(qa.initial())[1].find(t=>t.text.includes('제출 준비')).due),'2030-05-14');
  mark('review-date-change-before-save');
  assert.deepEqual(report.errors,[]);
  assert.equal(report.blocked,0);
  assert.deepEqual(await page.evaluate(()=>[qa.otherFetch,qa.openCalls,qa.forbidden]),[0,0,0]);
  mark('no-local-model-calls');
  mark('no-network-or-shell-open');
  report.pass=true;
  console.log('Assistant Chrome PASS',report.checks.length,'checks, 15 tools');
}catch(error){
  report.pass=false;
  report.failure=String(error.message).slice(0,500);
  await shot('failed').catch(()=>{});
  console.error('Last check',report.checks.at(-1),await page.evaluate(()=>({
    tool:document.querySelector('#asTask')?.textContent,status:document.querySelector('#asStatus')?.textContent,
    method:document.querySelector('#asEngine')?.value,calls:window.qa?.cloud.length
  })).catch(()=>null));
  throw error;
}finally{
  await writeFile(resolve(output,'assistant-chrome.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
