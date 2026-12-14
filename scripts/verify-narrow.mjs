import assert from 'node:assert/strict';

export async function verifyNarrow(page,output) {
  const size=async(width,height=940)=>{
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  };
  await size(660,1220);
  await page.reload();
  await page.waitForFunction(()=>window.__dashReady && document.querySelector('#widgetGridMount .widget-cell'));
  if(await page.locator('#firstSteps[open]').count())await page.locator('#startNow').click();
  await page.evaluate(async()=>{
    const {sessionState}=await import('./js/session.js');
    const {seedDefaultWidgets,createEmptyState}=await import('./store.js');
    sessionState._widgetGridState=seedDefaultWidgets(createEmptyState());
    await (await import('./js/widget-manager.js'))._remountWidgetGridState();
  });
  const cells=page.locator('#widgetGridMount .widget-cell');
  const card=id=>page.locator('.widget-cell[data-widget-id="'+id+'"]');
  const todo=card('todo-1'), move=todo.locator('.widget-move-zone'), corner=todo.locator('.widget-corner-zone');
  await todo.waitFor();
  assert.ok(await move.isVisible() && await corner.isVisible(),'small window exposes move and resize handles');
  const read=async()=>page.evaluate(async()=>{
    const {sessionState}=await import('./js/session.js');
    return sessionState._widgetGridState.widgets.map(({id,x,y,w,h,narrow})=>({id,x,y,w,h,narrow}));
  });
  const desktop=async()=>(await read()).map(({narrow,...w})=>w);
  const initial=await desktop();
  const start=async(handle)=>{
    const b=await handle.boundingBox();
    const x=b.x+b.width/2,y=b.y+b.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    return {x,y};
  };
  const resize=async(dx,dy,abort=false)=>{
    await corner.scrollIntoViewIfNeeded();
    const b=await corner.boundingBox();
    const x=b.x+b.width-7, y=b.y+b.height-7;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:7});
    if(abort)await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  const order=()=>cells.evaluateAll(els=>els.map(el=>[el.dataset.widgetId,el.offsetTop,el.offsetLeft])
    .sort((a,b)=>a[1]-b[1]||a[2]-b[2]).map(a=>a[0]));
  const before=await order(), from=before.indexOf('todo-1');
  const target=card(before[from+1]);
  await move.scrollIntoViewIfNeeded();
  const box=await target.boundingBox();
  await start(move);
  await page.mouse.move(box.x+box.width/2,box.y+45,{steps:10});
  await page.mouse.up();
  assert.equal((await order()).indexOf('todo-1'),from+1);
  const natural=await todo.boundingBox();
  await resize(-115,58);
  const large=await todo.boundingBox();
  assert.ok(large.width>natural.width*1.8 && large.height>natural.height+45,JSON.stringify([natural,large]));
  await resize(-100,-60,true);
  assert.equal((await todo.boundingBox()).height,large.height);
  await page.mouse.move(1,1);
  await page.screenshot({path:output+'/small-grid.png'});
  await move.hover();
  await todo.screenshot({path:output+'/small-handles.png'});
  await size(480,640);
  await resize(0,-65);
  const small=await todo.boundingBox();
  assert.ok(small.width<=480 && small.height<large.height-54);
  await corner.press('ArrowDown');
  assert.ok((await todo.boundingBox()).height>small.height);
  await move.scrollIntoViewIfNeeded();
  const pos=await start(move);
  await page.mouse.move(pos.x,pos.y-65,{steps:7});
  await page.mouse.up();
  assert.equal((await order()).indexOf('todo-1'),from);
  await move.press('ArrowDown');
  const saved=await read();
  await page.waitForFunction(async expected=>{
    const state=await (await import('./store.js')).loadState();
    return JSON.stringify(state.widgets.map(w=>w.narrow))===expected;
  },JSON.stringify(saved.map(w=>w.narrow)));
  await move.scrollIntoViewIfNeeded();
  const drag=await start(move);
  await page.mouse.move(drag.x,drag.y-80,{steps:6});
  await size(950);
  await page.mouse.up();
  assert.deepEqual(await read(),saved);
  await page.evaluate(async()=>{
    const {sessionState}=await import('./js/session.js');
    const {loadState}=await import('./store.js');
    sessionState._widgetGridState=await loadState();
    await (await import('./js/widget-manager.js'))._remountWidgetGridState();
  });
  assert.deepEqual(await read(),saved);
  for(const width of [480,630,631,740,949,950,1280,660]){
    await size(width);
    const boxes=await cells.evaluateAll(rows=>rows.map(el=>el.getBoundingClientRect().toJSON()));
    assert.ok(boxes.every(b=>b.x>=-1&&b.right<=width+1),String(width));
    if(width<950){
      assert.ok(boxes.every((a,i)=>boxes.slice(i+1).every(b=>a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1)),String(width));
      assert.equal((await order()).indexOf('todo-1'),from+1);
    }
    assert.deepEqual(await desktop(),initial);
  }
  await corner.press('ArrowLeft');
  assert.ok((await todo.boundingBox()).width<400);
  await todo.locator('.todo-input').fill('작은 창 할 일');
  await todo.locator('.todo-add-btn').click();
  await todo.locator('.todo-item').filter({hasText:'작은 창 할 일'}).waitFor();
  await page.evaluate(async()=>{await (await import('./js/widget-manager.js')).addWidgetByType('weekplan');});
  const plan=page.locator('.widget-cell[data-widget-type=weekplan]');
  await plan.locator('.widget-corner-zone').press('ArrowLeft');
  assert.ok((await plan.boundingBox()).width<400);
  await plan.locator('.widget-corner-zone').press('ArrowRight');
  assert.ok((await plan.boundingBox()).width>600);
  console.log('PASS narrow move, resize, keyboard, cancel, save, remount, 8 widths, desktop isolation');
}
