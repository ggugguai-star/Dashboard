import assert from 'node:assert/strict';

// 격리한 Chrome 페이지에서만 실행한다. 실제 계정이나 외부 API는 사용하지 않는다.
export async function verifyDiaryEvents(page) {
  const calendar = page.locator('.widget-cell[data-widget-id="cal-1"]');
  const row = calendar.locator('.cev');
  const trigger = page.getByRole('button',{name:'일정 꾸미기',exact:true});
  const click = s => page.locator(s).click();
  const picker = page.locator('#diaryPicker[open]');
  const apply = async id => {
    await trigger.click();
    await click(id ? `#diaryPicker .diary-option[data-art="${id}"]` : '#diaryClear');
    await click('#diaryApply');
    await picker.waitFor({state:'hidden'});
  };
  const check = async id => {
    for (const item of [row,calendar.locator('.cday.sel .cday-ev-chip')]) {
      const sticker = item.locator(`.diary-sticker[data-art="${id}"]`);
      await sticker.waitFor();
      assert.ok(await sticker.evaluate(node=>{
        const box=node.getBoundingClientRect(), art=node.querySelector('.diary-art').getBoundingClientRect();
        return art.top>=box.top-1 && art.bottom<=box.bottom+1 && art.height>0 && art.width>0 && art.left>=box.left-1 && art.right<=box.right+1;
      }),'스티커 그림이 배경을 벗어났습니다.');
    }
  };
  const remove = async accept => {
    await row.click({button:'right'});
    await click('#cevCtxMenu .del');
    await click(`#confirmChange [value="${accept?'accept':'cancel'}"]`);
    if (accept) await row.waitFor({state:'detached'});
  };
  const saved = () => page.evaluate(async () => {
    const {loadState,exportState,importState}=await import('./store.js');
    const {settings}=importState(exportState(await loadState()));
    return { local:settings.localEvents || [], google:settings.googleEventStickers || {} };
  });

  await calendar.locator('.cday.sel').press('Enter');
  await page.fill('#evdTitle','일정 <테스트>');
  await page.check('#evdAllDay');
  await trigger.click();
  await click('#diaryPicker .diary-option[data-art="heart"]');
  await page.mouse.click(8,8);
  assert.equal(await page.locator('#evDialog.evd-open').count(),1);
  if (!(await picker.count())) await trigger.click();
  await page.keyboard.press('Escape');
  await picker.waitFor({state:'hidden'});
  assert.equal(await page.locator('#evDialog.evd-open').count(),1);
  assert.equal(await trigger.locator('.diary-sticker').count(),0);
  await apply('heart');
  await click('#evdSaveBtn');
  await check('heart');
  assert.equal(await row.locator('.event-label').textContent(),'일정 <테스트>');
  assert.match((await saved()).local[0].sticker,/^diary:heart:/);
  await row.click();
  await apply('star');
  await click('#evDialog .evd-btn-cancel');
  await check('heart');
  await row.click();
  await apply('star');
  await click('#evdSaveBtn');
  await check('star');
  await row.click();
  await apply('');
  await click('#evdSaveBtn');
  await row.locator('.diary-sticker').waitFor({state:'detached'});
  assert.equal((await saved()).local[0].sticker,undefined);
  await remove(false);
  await remove(true);
  assert.deepEqual((await saved()).local,[]);

  await page.evaluate(() => {
    const core=window.__TAURI__.core, invoke=core.invoke, original=window.fetch;
    const test=window.eventFixture={account:'a@example.invalid',writes:[],restore(){
      core.invoke=invoke;
      window.fetch=original;
      delete window.eventFixture;
    }};
    core.invoke=async (cmd,...args) => {
      if (cmd==='token_secure_load') return JSON.stringify({refresh_token:true,access_token:true});
      if (cmd==='plugin:fs|write_text_file' && test.failWrite) throw Error('모의 저장 실패');
      return invoke(cmd,...args);
    };
    window.fetch=async (url,opts={})=>{
      if (!String(url).includes('/calendar/v3/')) return original(url,opts);
      if (String(url).includes('calendarList')) return Response.json({items:[{id:test.account,primary:true}]});
      if (!opts.method || opts.method==='GET') return Response.json({items:test.event?[test.event]:[]});
      test.writes.push([opts.method,opts.body]);
      if (opts.method==='DELETE') {
        test.event=null;
        return new Response(null,{status:204});
      }
      const data=JSON.parse(opts.body);
      test.event=opts.method==='PATCH' ? {...test.event,...data} : {id:'event-1',...data};
      return Response.json(test.event);
    };
  });
  try {
    await calendar.locator('.cal-add-nb').click();
    await page.selectOption('#evdTarget','google');
    await page.fill('#evdTitle','구글 모의 일정');
    await page.fill('#evdDesc','원문');
    await page.fill('#evdLocation','세미나실');
    await page.check('#evdAlarmChk');
    await page.locator('#evdAlarmDT').evaluate(el=>el.value='2099-10-09T15:35');
    await apply('cake');
    await click('#evdSaveBtn');
    await check('cake');
    const {google}=await saved();
    assert.match(Object.values(google)[0],/^diary:cake:/);
    assert.ok(!JSON.stringify(google).includes('example.invalid'));
    await row.click();
    assert.equal(await page.inputValue('#evdAlarmDT'),'2099-10-09T15:35');
    await apply('star');
    await page.evaluate(()=>window.eventFixture.failWrite=true);
    await click('#evdSaveBtn');
    await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('모의 저장 실패'));
    await check('cake');
    assert.deepEqual((await saved()).google,google);
    await page.evaluate(()=>window.eventFixture.failWrite=false);
    await click('#evdSaveBtn');
    await check('star');
    const writes=await page.evaluate(()=>window.eventFixture.writes);
    assert.deepEqual(writes.map(w=>w[0]),['POST']);
    assert.equal(JSON.parse(writes[0][1]).description,'원문');
    assert.ok(!/diary:|sticker/.test(writes[0][1]));
    await row.click();
    await page.fill('#evdTitle','구글 모의 일정 변경');
    await click('#evdSaveBtn');
    await row.filter({hasText:'구글 모의 일정 변경'}).waitFor();
    await check('star');
    const patch = async index => {
      const [method,body] = await page.evaluate(i=>window.eventFixture.writes[i],index);
      assert.equal(method,'PATCH');
      return JSON.parse(body);
    };
    assert.deepEqual(await patch(1),{summary:'구글 모의 일정 변경'});

    // 서버 전용 정보와 폼에 표시되지 않는 종료일·시간대는 편집 뒤에도 유지된다.
    const setRange = async (allDay,overnight=false) => page.evaluate(async ({allDay,overnight})=>{
      const { invalidateCalendarEventsCache }=await import('./js/calendar-cache.js');
      const { syncAllCalendarWidgets }=await import('./js/agenda.js');
      const ev=window.eventFixture.event;
      const start=ev.start.date || ev.start.dateTime.slice(0,10);
      const end=new Date(Date.parse(start)+3*86400000).toISOString().slice(0,10);
      ev.start=allDay ? {date:start} : {dateTime:start+'T09:00:00-05:00',timeZone:'America/Lima'};
      ev.end=allDay ? {date:end} : {dateTime:end+'T09:00:00-05:00',timeZone:'America/Lima'};
      if (overnight) {
        ev.start={dateTime:start+'T09:00:00-05:00'};
        ev.end={dateTime:start+'T10:00:00-05:00'};
      }
      ev.attendees=[{email:'guest@example.invalid'}];
      ev.colorId='9';
      invalidateCalendarEventsCache();
      await syncAllCalendarWidgets();
      return {start:ev.start,end:ev.end,attendees:ev.attendees,colorId:ev.colorId};
    },{allDay,overnight});
    const keepRange = async expected => {
      const actual=await page.evaluate(()=>{
        const {start,end,attendees,colorId}=window.eventFixture.event;
        return {start,end,attendees,colorId};
      });
      assert.deepEqual(actual,expected);
    };
    const allDay=await setRange(true);
    await row.click();
    assert.equal(await page.isChecked('#evdAllDay'),true);
    await page.fill('#evdTitle','여러 날 종일 일정');
    await click('#evdSaveBtn');
    await row.filter({hasText:'여러 날 종일 일정'}).waitFor();
    assert.deepEqual(await patch(2),{summary:'여러 날 종일 일정'});
    await keepRange(allDay);
    const timed=await setRange(false);
    await row.click();
    assert.match(await page.textContent('#eventHeading'),/America\/Lima/);
    assert.equal(await page.inputValue('#evdStartTime'),'09:00');
    await page.fill('#evdLocation','');
    await page.fill('#evdDesc','');
    await click('#evdSaveBtn');
    await page.locator('#evDialog.evd-open').waitFor({state:'hidden'});
    assert.deepEqual(await patch(3),{location:'',description:''});
    await keepRange(timed);
    await row.click();
    await page.evaluate(async()=> (await import('./js/event-dialog.js')).setEvTime('evdEndTime','11:15'));
    await click('#evdSaveBtn');
    await page.locator('#evDialog.evd-open').waitFor({state:'hidden'});
    const newEnd={dateTime:timed.end.dateTime.slice(0,10)+'T11:15:00',timeZone:'America/Lima'};
    assert.deepEqual(await patch(4),{end:newEnd});
    await keepRange({...timed,end:newEnd});
    const sameDay=await setRange(false,true);
    await row.click();
    await page.evaluate(async()=> (await import('./js/event-dialog.js')).setEvTime('evdStartTime','23:30'));
    await click('#evdSaveBtn');
    await page.locator('#evDialog.evd-open').waitFor({state:'hidden'});
    const firstDay=sameDay.start.dateTime.slice(0,10);
    const nextDay=new Date(Date.parse(firstDay)+86400000).toISOString().slice(0,10);
    const overnight={
      start:{dateTime:firstDay+'T23:30:00-05:00'},
      end:{dateTime:nextDay+'T10:00:00-05:00'},
    };
    assert.deepEqual(await patch(5),overnight);
    await keepRange({...sameDay,...overnight});
    // UTC-05:00의 23:30은 한국 시각으로 다음 날 13:30이다. 계정별 스티커와
    // 알림 검증도 정확히 그 날짜의 행에서 수행한다.
    await calendar.locator('.cday.sel').press('ArrowRight');
    await calendar.locator(`.cday.sel[aria-label="${nextDay} · 일정 1개"]`).waitFor();
    assert.equal(await row.locator('.cev-time').textContent(),'13:30');

    for (const account of ['b@example.invalid','a@example.invalid']) {
      await page.evaluate(async account=>{
        const { clearCalendarSession }=await import('./js/calendar-cache.js');
        const { syncAllCalendarWidgets }=await import('./js/agenda.js');
        clearCalendarSession();
        window.eventFixture.account=account;
        await syncAllCalendarWidgets();
      }, account);
      await row.waitFor();
      assert.equal(await row.locator('.diary-sticker').count(),account.startsWith('a')?1:0);
      await row.click();
      assert.equal(await page.isChecked('#evdAlarmChk'),account.startsWith('a'));
      await click('#evDialog .evd-btn-cancel');
    }
    await row.click();
    const del = page.getByRole('button',{name:'일정 삭제',exact:true});
    const size = page.viewportSize();
    await page.setViewportSize({width:480,height:620});
    await del.scrollIntoViewIfNeeded();
    assert.ok(await del.evaluate(button=>{
      const footer=button.parentElement;
      return footer.scrollWidth<=footer.clientWidth && [...footer.children].every(el=>el.offsetWidth>45 && el.scrollWidth<=el.clientWidth);
    }));
    await page.locator('#evDialog .evd-panel').screenshot({path:'Context/qa-chrome/event-delete.png'});
    await del.press('Enter');
    await page.locator('#confirmChange[open]').waitFor();
    assert.match(await page.locator('#confirmTitle').textContent(),/Google 캘린더/);
    await page.keyboard.press('Escape');
    await page.locator('#confirmChange').waitFor({state:'hidden'});
    assert.equal(await page.locator('#evDialog.evd-open').count(),1);
    await page.setViewportSize(size);
    await del.click();
    await click('#confirmChange [value=accept]');
    await row.waitFor({state:'detached'});
    assert.deepEqual((await saved()).google,{});
    assert.deepEqual(await page.evaluate(()=>window.eventFixture.writes.map(w=>w[0])),['POST','PATCH','PATCH','PATCH','PATCH','PATCH','DELETE']);
  } finally {
    await page.evaluate(async () => {
      window.eventFixture.restore();
      const { clearCalendarSession }=await import('./js/calendar-cache.js');
      clearCalendarSession();
    });
  }
}
