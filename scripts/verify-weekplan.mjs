import assert from 'node:assert/strict';

// Last fixture on the mocked localhost page. Reload creates a fresh in-memory
// filesystem. Keep real timers running while the week crosses the year boundary.
export async function verifyWeekplan(page,output) {
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00+09:00'));
  await page.setViewportSize({width:1440,height:900});
  await page.reload();
  await page.waitForFunction(()=>window.__dashReady && document.querySelector('#widgetGridMount .widget-cell'));
  if(await page.locator('#firstSteps[open]').count())await page.locator('#startNow').click();
  const dates=['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01'];
  await page.evaluate(async ([mon,tue,wed,thu,fri])=>{
    const {sessionState}=await import('./js/session.js');
    const {createEmptyState,seedDefaultWidgets,addWidget}=await import('./store.js');
    const state=addWidget(seedDefaultWidgets(createEmptyState()),'sticky');
    const event=(id,title,date,t)=>({
      id,local:true,title,t,color:'#93c5fd',allDay:false,
      startDT:date+'T'+t,endDT:date+'T'+t.slice(0,2)+':45',
    });
    state.settings.localEvents=[
      event('e1','주간 회의',mon,'09:00'),event('e2','자료 검토',tue,'15:00'),
      event('e3','프로젝트 발표',wed,'14:00'),event('e4','연말 정리',thu,'10:00'),
      {id:'e5',local:true,title:'새해 첫날',allDay:true,t:'종일',startDT:fri,endDT:'2027-01-02'},
      event('e6','주말 약속','2027-01-02','11:00'),event('e7','새해 첫 회의','2027-01-04','09:00'),
    ];
    state.widgets.find(w=>w.type==='todo').items=[
      {id:1,text:'일정 공유',due:mon,done:true},
      {id:2,text:'발표 자료 전송',due:wed,alarmDT:tue+'T17:00'},
      {id:3,text:'파일 백업',alarmDT:thu+'T11:00'},
      {id:4,text:'도서 주문'}, {id:5,text:'이미 끝낸 일',done:true},
    ];
    state.widgets.find(w=>w.type==='sticky').text=wed+' 회의실 2층\n비품 확인';
    state.widgets.find(w=>w.type==='category').note=tue+' 의견 모으기';
    sessionState._widgetGridState=state;
  },dates);
  await page.locator('#quickAdd').click();
  const checkArt = '.diary-sticker[data-art="check"][data-tone="plain"] .diary-art';
  const art = root => page.locator(root+' '+checkArt).first().evaluate(el=>{
    const css=getComputedStyle(el);
    return [css.backgroundImage,css.backgroundPosition];
  });
  const menuArt=await art('.widget-type-opt[data-widget-type=todo]');
  assert.notEqual(menuArt[0],'none');
  assert.deepEqual(await art('#widgetGridMount .ch-icon-gtask'),menuArt);
  await page.locator('.widget-type-opt[data-widget-type=weekplan]').click();
  const selector='.widget-cell[data-widget-type=weekplan]';
  const card=page.locator(selector), days=card.locator('.wp-day');
  const detail=card.locator('.wp-detail'), back=detail.locator('.wp-back');
  const open=i=>days.nth(i).locator('.wp-open');
  const checkDates=async expected=>{
    await days.first().waitFor();
    assert.deepEqual(await days.evaluateAll(rows=>rows.map(e=>e.dataset.date)),expected);
  };
  await checkDates(dates);
  assert.doesNotMatch(await card.textContent(),/주말 약속|새해 첫 회의/);
  await page.locator('#toast.show').waitFor({state:'hidden'});
  for(const [mode,width,height] of [['wide',1440,900],['narrow',480,540]]){
    await page.setViewportSize({width,height});
    await card.scrollIntoViewIfNeeded();
    await page.waitForFunction(({selector,mode})=>{
      const [a,b]=Array.from(document.querySelectorAll(selector+' .wp-day'),e=>e.getBoundingClientRect());
      return a && b && (mode==='wide'?a.right<=b.left+1:a.bottom<=b.top+1);
    },{selector,mode});
    const bounds=await card.boundingBox();
    assert.ok(bounds.x>=-1&&bounds.x+bounds.width<=width+1,mode+' card horizontal bounds');
    const boxes=await days.evaluateAll(rows=>rows.map(e=>e.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length,5);
    for(const [i,b] of boxes.entries()){
      assert.ok(b.width>30&&b.height>20&&b.left>=bounds.x-1&&b.right<=bounds.x+bounds.width+1
        &&b.top>=bounds.y-1&&b.bottom<=bounds.y+bounds.height+1,mode+' day '+i);
      if(i)assert.ok(mode==='wide'?boxes[i-1].right<=b.left+1:boxes[i-1].bottom<=b.top+1,mode+' overlap '+i);
      await open(i).click({trial:true});
      await days.nth(i).locator('.wp-add').click({trial:true});
    }
    await card.screenshot({path:output+'/weekplan-'+mode+'.png'});
  }
  await card.locator('.wp-next').press('Enter');
  await checkDates(['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08']);
  assert.match(await days.first().textContent(),/새해 첫 회의/);
  assert.ok(await card.evaluate(el=>matchMedia('(prefers-reduced-motion: reduce)').matches
    && !el.getAnimations({subtree:true}).some(a=>a.playState==='running')));
  await card.locator('.wp-prev').click();
  await checkDates(dates);
  await card.locator('.wp-prev').click();
  assert.equal(await days.first().getAttribute('data-date'),'2026-12-21');
  await card.locator('.wp-today').click();
  await checkDates(dates);
  await open(2).press('Enter');
  await back.waitFor();
  for(const text of ['프로젝트 발표','발표 자료 전송','회의실 2층'])assert.ok((await detail.textContent()).includes(text));
  await back.press('Enter');
  assert.ok(await open(2).evaluate(el=>document.activeElement===el),'return focus to Wednesday');
  await open(1).click();
  assert.match(await detail.textContent(),/의견 모으기/);
  assert.doesNotMatch(await detail.textContent(),/발표 자료 전송/);
  await back.click();
  await open(3).click();
  assert.match(await detail.textContent(),/파일 백업/);
  await back.click();
  await card.locator('.wp-undated').click();
  assert.match(await detail.textContent(),/도서 주문/);
  assert.match(await detail.textContent(),/비품 확인/);
  assert.doesNotMatch(await detail.textContent(),/이미 끝낸 일|회의실 2층/);
  await back.click();
  await open(0).click();
  await detail.locator('.is-done').filter({hasText:'일정 공유'}).waitFor();
  await back.click();
  await page.locator('.todo-item').filter({hasText:'일정 공유'}).locator('.todo-chk').click();
  await days.first().locator('.is-done').waitFor({state:'hidden'});
  await open(0).click();
  assert.match(await detail.textContent(),/일정 공유/);
  assert.equal(await detail.locator('.is-done').count(),0);
  await detail.locator('.wp-check').click();
  await page.locator('.todo-item.done').filter({hasText:'일정 공유'}).waitFor();
  await detail.locator('.is-done').filter({hasText:'일정 공유'}).waitFor();
  await back.click();
  const long='긴메모'.repeat(42);
  const notes=Array.from({length:14},(_,i)=>dates[2]+' '+(i?('검토 안건 '+i):long));
  await page.locator('.widget-cell[data-widget-type=sticky] textarea').fill(notes.join('\n'));
  await open(2).click();
  await detail.filter({hasText:'검토 안건 13'}).waitFor();
  assert.ok((await detail.textContent()).includes(long));
  assert.doesNotMatch(await detail.textContent(),/회의실 2층/);
  assert.ok(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'long note stays in bounds');
  await back.click();
  await page.evaluate(async()=>{
    const {savePcEvent,refreshPcEvents}=await import('./js/agenda.js');
    await savePcEvent({id:'e5'},true);
    refreshPcEvents();
  });
  await days.last().filter({hasText:'새해 첫날'}).waitFor({state:'hidden'});
  await checkDates(dates);
  const taskInput=card.locator('.wp-input');
  const todoDraft=page.locator('#todoInput_todo-1');
  await todoDraft.fill('작성하던 초안');
  await days.last().locator('.wp-add').click();
  assert.ok(await taskInput.evaluate(e=>e===document.activeElement));
  await taskInput.fill('   ');
  assert.ok(await card.locator('.wp-submit').isDisabled());
  const title='새해 계획 공유';
  await taskInput.fill(title);
  await taskInput.dispatchEvent('keydown',{key:'Enter',isComposing:true});
  assert.equal(await taskInput.inputValue(),title);
  await card.screenshot({path:output+'/weekplan-add.png'});
  await taskInput.press('Enter');
  const item=page.locator('.todo-item').filter({hasText:title});
  await item.waitFor();
  assert.ok(await item.evaluate(el=>el.getBoundingClientRect().bottom<=el.parentElement.getBoundingClientRect().bottom+1));
  await page.locator('.widget-cell[data-widget-type="todo"]').screenshot({path:output+'/todo-weekplan.png'});
  assert.equal(await item.count(),1);
  assert.equal(await item.locator('time').getAttribute('datetime'),dates[4]);
  assert.equal(await todoDraft.inputValue(),'작성하던 초안');
  const added=detail.locator('.wp-task').filter({hasText:title});
  await added.waitFor();
  await taskInput.fill('작성 중');
  await item.locator('.todo-chk').click();
  await added.locator('.wp-check').filter({hasText:'완료 취소'}).waitFor();
  assert.equal(await taskInput.inputValue(),'작성 중');
  await added.locator('.wp-check').click();
  await item.filter({has:page.locator('[aria-pressed=false]')}).waitFor();
  await item.locator('.todo-del').click();
  await added.waitFor({state:'hidden'});
  await back.click();
  await page.evaluate(async()=>{await (await import('./js/widget-manager.js')).addWidgetByType('todo');});
  const draftDate=()=>page.evaluate(async()=>(await import('./js/weekplan-card.js')).weekplanDraftDate());
  assert.equal(await draftDate(),dates[4]);
  const update=await page.evaluate(async()=>{
    const core=window.__TAURI__.core, invoke=core.invoke, log=[];
    core.invoke=async(cmd,...args)=>{
      if(cmd==='plugin:updater|check') return {rid:15,currentVersion:'4.2.0',version:'4.2.1'};
      if(cmd==='plugin:resources|close' || cmd.startsWith('plugin:updater|')) {
        log.push(cmd);
        return null;
      }
      return invoke(cmd,...args);
    };
    try {
      await window.doCheckForUpdates();
      return {log,message:document.getElementById('toast').textContent};
    } finally {core.invoke=invoke;}
  });
  assert.deepEqual(update.log,['plugin:resources|close']);
  assert.ok(update.message.includes(dates[4]),update.message);
  await open(4).click();
  assert.equal(await taskInput.inputValue(),'작성 중');
  await taskInput.fill('');
  assert.equal(await draftDate(),'');
  await back.click();
  await card.locator('.wp-next').click();
  await open(0).click();
  const target=card.locator('.wp-target');
  assert.equal(await target.locator('option').count(),2);
  assert.equal(new Set(await target.locator('option').allTextContents()).size,2);
  await target.selectOption({index:1});
  const chosen=await target.inputValue();
  await taskInput.fill('다음 주 일정 확인');
  await card.locator('.wp-submit').click();
  await page.locator('#todoList_'+chosen+' time[datetime="2027-01-04"]').waitFor();
  assert.doesNotMatch(await page.locator('#todoList_todo-1').textContent(),/다음 주 일정 확인/);
  await back.click();
  await page.evaluate(async()=>{
    const {sessionState}=await import('./js/session.js');
    const {deleteWidgetById}=await import('./js/widget-manager.js');
    for (const w of sessionState._widgetGridState.widgets.filter(w=>w.type==='todo'))
      await deleteWidgetById(w.id,{confirm:false});
  });
  await days.last().locator('.wp-add').click();
  const expectedDay=await card.locator('.wp-range').textContent();
  await card.locator('.wp-new-list').click();
  await taskInput.fill('새 목록 확인');
  await taskInput.press('Enter');
  await page.locator('.todo-item').filter({hasText:'새 목록 확인'}).waitFor();
  assert.equal(await card.locator('.wp-range').textContent(),expectedDay);
  await detail.locator('.wp-task').filter({hasText:'새 목록 확인'}).waitFor();
  assert.equal(await page.evaluate(()=>qa.calls),0);
  console.log('PASS Chrome 주간 계획표 5열·5행 / 연도 경계 / 키보드 / 일정·할 일·메모 갱신 / 긴 목록 / 날짜별 할 일 입력·목록 선택·생성·삭제 / 아이콘 일치');
}
