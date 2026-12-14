import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {decorate} from './verify-diary.mjs';

export async function verifyCardFit(page) {
  const card=id=>page.locator('.widget-cell[data-widget-id="'+id+'"]');
  const palette=page.locator('#diaryPicker');
  const input=card('cat-1').locator('.note-input');
  for(const title of ['일정표 검토','일정표 검토']) {
    await input.fill(title);
    await input.press('Enter');
  }
  const note=card('cat-1').locator('.note-tag');
  await decorate(page,note.last().locator('.diary-trigger'),'cherry','rose');
  await note.first().locator('.tag-del').click();
  await input.fill('공유할 문서 확인');
  await input.press('Enter');
  const active=note.first().locator('.diary-trigger');
  await active.click();
  await palette.locator('input').fill('없는그림');
  assert.equal(await palette.locator('.diary-option').count(),0);
  await palette.locator('input').fill('생일');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await palette.waitFor({state:'detached'});
  await active.locator('[data-art=cherry]').waitFor();
  await card('todo-1').locator('.todo-input-row input, [id^="todoInput_"]').first().fill('금요일 자료 검토와 일정표 공유 준비');
  await page.keyboard.press('Enter');
  const task=card('todo-1').locator('.todo-item .diary-trigger').first();
  await decorate(page,task,'heart','lilac');
  await task.click();
  await page.locator('#diaryClear').click();
  await page.locator('#diaryApply').click();
  await palette.waitFor({state:'detached'});
  assert.equal(await task.locator('.diary-sticker').count(),0);
  await decorate(page,task,'star','apricot');
  await page.evaluate(async()=>{
    const {sessionState}=await import('./js/session.js');
    const {refreshCategoryUi}=await import('./js/widget-mount.js');
    sessionState.CATS[0].items.push({ic:'📄',lbl:'이번 주 회의록 및 다음 분기 사업 계획서',tag:'PDF',path:'C:/fixture/sample.pdf'});
    sessionState.CATS[1].items.push({ic:'🔗',lbl:'팀 공유 캘린더',tag:'URL',path:'https://example.invalid/'});
    await refreshCategoryUi();
  });
  const icon=card('cat-1').locator('.item-ico').first();
  await decorate(page,icon,'book','sky');
  await decorate(page,card('cat-2').locator('.item-ico').first(),'calendar','mint');
  await icon.click();
  await palette.locator('.diary-custom').click();
  await page.locator('#icpPopup').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#icpPopup').waitFor({state:'hidden'});
  await note.first().locator('[data-art=cherry]').waitFor();
  await page.evaluate(async()=>{
    const {loadState,importState,exportState}=await import('./store.js');
    const s=importState(exportState(await loadState()));
    const w=s.widgets.find(w=>w.id==='cat-1');
    if (w.noteStickers.join(',')!=='diary:cherry:rose,' || w.items[0].sticker!=='diary:book:sky') throw Error('backup lost artwork');
  });
  await card('cal-1').locator('.cal-add-nb').click();
  await page.locator('#evdTitle').fill('책 모임');
  await decorate(page,page.locator('#evDialog .diary-trigger'),'coffee','apricot');
  await page.locator('#evdAllDay').check();
  await page.locator('#evdSaveBtn').click();
  await card('cal-1').locator('.cev').filter({hasText:'책 모임'}).waitFor();
  await page.waitForTimeout(2400);
  await page.screenshot({path:'Context/qa-chrome/diary.png'});
  await icon.click();
  await palette.locator('[data-art=flower].diary-option').click();
  await palette.locator('[data-tone=rose].diary-swatch').click();
  await page.waitForTimeout(220);
  const sprite = await palette.locator('.diary-option .diary-art').evaluateAll(async icons=>{
    const image = new Image();
    image.src = getComputedStyle(icons[0]).backgroundImage.slice(5,-2);
    await image.decode();
    return [image.naturalWidth,image.naturalHeight,new Set(icons.map(i=>getComputedStyle(i).backgroundPosition)).size];
  });
  assert.deepEqual(sprite,[1152,720,40]);
  await page.screenshot({path:'Context/qa-chrome/picker.png'});
  await page.keyboard.press('Escape');
  for(const type of ['clock','dday','pomodoro','sticky','weather','gslides','gdocs','weekplan']){
    await page.locator('#quickAdd').click();
    await page.locator('.widget-type-opt[data-widget-type="'+type+'"]').click();
    await page.locator('.widget-cell[data-widget-type="'+type+'"]').first().waitFor({state:'attached'});
  }
  const sizes=[[480,440],[500,540],[630,480],[631,480],[740,600],[840,648],[949,640],[950,500],[992,676],[1024,768],[1280,720],[1920,1080]];
  const checks=[];
  for(const scale of [100,130,80,150]){
    await page.evaluate(async value=>(await import('./js/display.js')).applyScale(value),scale);
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      await page.waitForTimeout(180);
      const issues=await page.evaluate(()=>{
        const problems=[];
        const controls='input:not([type=hidden]),textarea,button,.diary-sticker,.local-clock-time,.local-pomo-time,.ch-title,.cp-name,.item-lbl,.todo-txt,.cday-num,.gem-welcome b,.shortcut-empty b,.shortcut-empty>span';
        for (const card of document.querySelectorAll('#widgetGridMount .widget-cell')) {
          const rect=card.getBoundingClientRect();
          if(rect.x< -2||rect.right>innerWidth+2)problems.push('card:'+card.dataset.widgetId);
          for(const el of card.querySelectorAll(controls)) {
            const box=el.getBoundingClientRect();
            if (!box.height||!box.width || getComputedStyle(el).visibility==='hidden')continue;
            let scrollable=false;
            for(let p=el.parentElement;p&&p!==card;p=p.parentElement){
              if(/auto|scroll/.test(getComputedStyle(p).overflowY)&&p.scrollHeight>p.clientHeight)scrollable=true;
            }
            const reason=box.left<rect.left-2||box.right>rect.right+2?'x':!scrollable&&(box.top<rect.top-3||box.bottom>rect.bottom+3)?'y':
              el.matches('input,textarea')&&box.width<48?'tiny':
              el.matches('button,.ch-title,.cp-name,.local-clock-time,.local-pomo-time') &&
              el.clientWidth && el.scrollWidth>el.clientWidth+3 && getComputedStyle(el).textOverflow!=='ellipsis'?'text':'';
            if(reason) problems.push([card.dataset.widgetType,el.classList[0],reason,Math.round(box.width),el.scrollWidth].join('/'));
          }
        }
        return [...new Set(problems)];
      });
      checks.push({scale,width,height,issues});
      if(scale===130 && [480,950,992].includes(width))await page.screenshot({path:'Context/qa-chrome/fit-'+width+'.png'});
    }
  }
  await writeFile('Context/qa-chrome/card-fit.json',JSON.stringify(checks,null,2));
  const failures=[...new Set(checks.flatMap(x=>x.issues))];
  assert.deepEqual(failures,[]);
  console.log('PASS 14 widget types / 48 size-scale cases / keyboard / duplicate note / file, link and task art');
}
