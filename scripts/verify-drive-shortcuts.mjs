import assert from 'node:assert/strict';
import {resolve} from 'node:path';

export async function verifyDriveShortcuts(p, output) {
  await p.reload();
  await p.waitForFunction(()=>window.__dashReady);
  await p.evaluate(async()=>{
    const {sessionState:s}=await import('/js/session.js');
    const manager=await import('/js/widget-manager.js');
    const w=s._widgetGridState;
    w.widgets=w.widgets.filter(x=>x.type==='category');
    // Non-contiguous ids must still map to two distinct category panels.
    Object.assign(w.widgets[0],{id:'cat-2',x:0,y:0,w:4,h:6,title:'자료 준비'});
    Object.assign(w.widgets[1],{id:'cat-5',x:4,y:0,w:4,h:6,title:'행사 업무'});
    qa.auth=qa.profile();
    qa.drive=[
      {id:'work',name:'업무 자료',mimeType:'application/vnd.google-apps.folder',parents:['root']},
      {id:'doc',name:'보고서.hwpx',mimeType:'application/octet-stream',parents:['root'],webViewLink:'https://drive.google.com/file/d/doc/view'},
      {id:'nested',name:'세부 자료',mimeType:'application/pdf',parents:['work']}
    ];
    qa.launches=[];
    await manager._remountWidgetGridState();
  });
  await p.click('#quickAdd');
  await p.click('#widgetTypePicker [data-widget-type=gdrive]');
  const drive=p.locator('.widget-cell .drive-browser');
  await drive.locator('.db-file').waitFor();
  const cat=id=>p.locator('.widget-cell[data-widget-id="'+id+'"] .cat-panel');
  const first=cat('cat-2'),second=cat('cat-5');
  assert.equal(await first.locator('.cp-name').textContent(),'자료 준비');
  assert.equal(await second.locator('.cp-name').textContent(),'행사 업무');
  await drive.locator('.db-folder').click();
  await drive.getByText('세부 자료').waitFor();
  await drive.getByText('내 드라이브').click();
  await drive.locator('.db-folder').waitFor();
  const drag=async (selector,target)=>{
    await p.waitForTimeout(400);
    const from=await drive.locator(selector).boundingBox();
    const to=await target.locator('.cp-body').boundingBox();
    await p.mouse.move(from.x+from.width/2,from.y+from.height/2);
    await p.mouse.down();
    await p.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:16});
    await p.mouse.up();
  };
  await drag('.db-folder',second);
  await second.locator('.item-lbl').filter({hasText:'업무 자료'}).waitFor();
  await drag('.db-file',first);
  await first.locator('.item-lbl').filter({hasText:'보고서.hwpx'}).waitFor();
  assert.deepEqual(await p.evaluate(()=>qa.launches),[]);
  await first.locator('.item-lbl').click();
  await second.locator('.item-lbl').click();
  await first.locator('.note-input').fill('업무별 메모');
  await first.locator('.note-input').press('Enter');
  await first.locator('.tag-txt').waitFor();
  await first.locator('.cp-add').click();
  await first.locator('.cp-add-opt').filter({hasText:'링크'}).click();
  await first.locator('.link-input-row input').first().fill('업무 링크');
  await first.locator('.link-input-row input').last().fill('https://example.org/work');
  await first.locator('.link-input-row input').last().press('Enter');
  await first.locator('.item-lbl').filter({hasText:'업무 링크'}).click();
  const paths=['hwp','hwpx','xlsx','pptx','odt'].map(ext=>'C:/synthetic/문서.'+ext);
  paths.push('C:/synthetic/폴더');
  await second.locator('.cp-add').click();
  await p.evaluate(paths=>{qa.pick=paths;},paths);
  await second.locator('.cp-add-opt').filter({hasText:'파일'}).click();
  await second.locator('.item-lbl').filter({hasText:'문서.odt'}).waitFor({state:'attached'});
  for (const path of paths) await second.locator('.item-lbl').and(p.getByText(path.split('/').pop(),{exact:true})).click();
  await p.waitForTimeout(650);
  assert.deepEqual(await p.evaluate(()=>qa.launches),[
    'https://drive.google.com/file/d/doc/view','https://drive.google.com/drive/folders/work','https://example.org/work',...paths]);
  await p.evaluate(async()=>{
    const {sessionState:s}=await import('/js/session.js');
    const store=await import('/store.js');
    const saved=await store.loadState();
    if(!saved?.widgets)throw Error('Failed to read saved widgets');
    s._widgetGridState=saved;
    await (await import('/js/widget-manager.js'))._remountWidgetGridState();
  });
  await first.getByText('업무별 메모').waitFor();
  assert.equal(await first.locator('.item').count(),2);
  assert.equal(await second.locator('.item').count(),7);
  assert.equal(await drive.locator('.db-item').count(),2);
  await p.waitForTimeout(380);
  await p.screenshot({path:resolve(output,'drive-shortcuts.png')});
  console.log('PASS Drive navigation, folder/file drag into distinct categories, local document and folder open requests, link, memo, save and reload');
}
