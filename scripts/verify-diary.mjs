import assert from 'node:assert/strict';

export async function decorate(page,trigger,id,tone) {
  const picker=page.locator('#diaryPicker');
  await trigger.click();
  await picker.waitFor();
  const chosen=picker.locator('.diary-option[data-art="'+id+'"]');
  await chosen.click();
  await picker.locator('.diary-swatch[data-tone="'+tone+'"]').click();
  await picker.locator('#diaryApply').click();
  await picker.waitFor({state:'detached'});
  await trigger.locator('.diary-sticker[data-art="'+id+'"][data-tone="'+tone+'"]').waitFor({state:'attached'});
}

export async function assertDecorations(page,readState) {
  const s=await readState();
  const widget=id=>s.widgets.find(w=>w.id===id);
  assert.ok(s.settings.localEvents.some(e=>e.sticker==='diary:cake:rose'));
  assert.equal(widget('cat-1').noteStickers[0],'diary:flower:mint');
  assert.equal(widget('cat-2').items.find(x=>x.lbl==='QA 이동 링크').sticker,'diary:heart:rose');
  assert.equal(widget('todo-1').items[0].sticker,'diary:star:lilac');
  for (const [container,id] of [['.note-tag','flower'],['.todo-item','star'],['.item-ico','heart'],['.cev','cake']]) {
    await page.locator(container+' .diary-sticker[data-art="'+id+'"]').first().waitFor({state:'attached'});
  }
}
