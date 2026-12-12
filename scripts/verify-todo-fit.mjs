import assert from 'node:assert/strict';

// At 125% Windows scaling a 192×270 CSS card occupies 240×338 device pixels.
export async function verifyTodoFit(page) {
  await page.setViewportSize({width:992,height:676});
  const card=page.locator('.widget-cell[data-widget-id="todo-1"]');
  const input=card.locator('.todo-input');
  const button=card.locator('.todo-add-btn');
  await card.locator('.todo-empty').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  await page.waitForTimeout(320);
  const check=async (width,height,scale)=>{
    await page.evaluate(async n=>(await import('./js/display.js')).applyScale(n),scale);
    await card.evaluate((el,[w,h])=>{
      el.style.setProperty('width',w+'px','important');
      el.style.setProperty('height',h+'px','important');
    },[width,height]);
    await input.focus();
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(80);
    const result=await card.evaluate(shell=>{
      const get=name=>shell.querySelector('.todo-'+name);
      const row=get('input-row'), box=get('input'), add=get('add-btn'), empty=get('empty');
      const frame=shell.getBoundingClientRect(), field=box.getBoundingClientRect(), action=add.getBoundingClientRect();
      const ring=parseFloat(getComputedStyle(box).outlineWidth);
      const inside=field.left-ring>=frame.left && field.bottom+ring<frame.bottom && field.right+ring<action.left &&
          action.right<frame.right && action.bottom<frame.bottom;
      const point=(x,y)=>add.contains(document.elementFromPoint(action.x+action.width*x,action.y+action.height*y));
      const text=document.createRange();
      text.selectNodeContents(empty.lastChild);
      const lines=[...text.getClientRects()].filter(r=>r.width>0);
      const ctx=document.createElement('canvas').getContext('2d');
      const hint=getComputedStyle(box,'::placeholder'),style=getComputedStyle(box);
      ctx.font=hint.fontSize+' '+hint.fontFamily;
      const fits=ctx.measureText(box.placeholder).width <= box.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
      return {inside, focused:box.matches(':focus') && ring>0, usable:point(.5,.5)&&point(.83,.83),
        hint:fits, noOverflow:row.scrollWidth<=row.clientWidth+1 && get('list').scrollHeight<=get('list').clientHeight+1,
        balanced:lines.length>0 && lines.every(r=>r.width>24 && r.left>=frame.left && r.right<=frame.right)};
    });
    assert.deepEqual(result,{inside:true,focused:true,usable:true,hint:true,noOverflow:true,balanced:true},
      JSON.stringify({width,height,scale,result}));
    if (width===192 && height===270 && scale===100) {
      assert.equal(await page.evaluate(()=>devicePixelRatio),1.25);
      await card.screenshot({path:'Context/qa-chrome/todo-focused.png'});
    }
  };
  for(const scale of [70,100,125,150]){
    for(const [w,h] of [[192,270],[182,132],[192,225],[228,160],[245,280],[320,310]]) await check(w,h,scale);
  }
  await check(192,270,100);
  await input.fill('회의 자료 준비');
  await button.click();
  await card.locator('.todo-txt').filter({hasText:'회의 자료 준비'}).waitFor();
  await input.fill('일정 확인');
  await input.press('Enter');
  await card.locator('.todo-txt').filter({hasText:'일정 확인'}).waitFor();
  assert.equal(await card.locator('.todo-item').count(),2);
  assert.equal(await input.inputValue(),'');
  await input.focus();
  await page.waitForTimeout(180);
  assert.equal(Math.round((await card.boundingBox()).width),192);
  for(const text of await card.locator('.todo-txt').all()){
    assert.ok(await text.evaluate(el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1),
      'Short Korean tasks must fit on one line');
  }
  await card.screenshot({path:'Context/qa-chrome/todo-added.png'});
  for (const width of [192,259,264,320]) {
    await card.evaluate((el,w)=>{
      el.style.setProperty('width',w+'px','important');
      el.style.setProperty('height','132px','important');
      el.querySelector('.todo-list').scrollTop=0;
    },width);
    await page.waitForTimeout(120);
    const fit=await card.locator('.todo-item').first().evaluate(item=>{
      const list=item.parentElement.getBoundingClientRect();
      const buttons=[...item.querySelectorAll('button')].map(b=>b.getBoundingClientRect());
      return buttons.every(b=>b.top>=list.top-1 && b.bottom<=list.bottom+1);
    });
    assert.ok(fit,'First row actions must fit at '+width+'x132');
    if (width===192) await card.screenshot({path:'Context/qa-chrome/todo-short.png'});
  }
  console.log('PASS 24 empty todo layouts at 125% DPI, focus ring, hint, button hit testing, click and Enter');
}
