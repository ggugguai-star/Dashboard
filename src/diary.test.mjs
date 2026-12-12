import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DIARY_ART} from './js/diary-art.js';
import {diaryEmoji, markerFor, parseSticker, tones} from './js/diary.js';
import {seedDefaultWidgets, createEmptyState, exportState, importState} from './store.js';

test('모든 그림은 기존 이름과 일치하는 한 개의 로컬 심볼을 가진다',()=>{
  const svg=readFileSync(new URL('./diary.svg',import.meta.url),'utf8');
  const sheet=readFileSync(new URL('./diary.png',import.meta.url));
  assert.equal(sheet.readUInt32BE(16),8*144);
  assert.equal(sheet.readUInt32BE(20),5*144);
  const symbols=[...svg.matchAll(/<symbol\b[^>]*\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(DIARY_ART.length,40);
  assert.equal(diaryEmoji.length,32);
  assert.equal(new Set(DIARY_ART.map(r=>r.id)).size,40);
  assert.deepEqual(symbols.sort(),DIARY_ART.map(r=>r.id).sort());
  assert.ok(!/<script|<foreignObject|href="https?:/i.test(svg));
  for(const row of [...DIARY_ART,...diaryEmoji]){
    for(const tone of Object.keys(tones)){
      const out=parseSticker(markerFor(row.id,tone));
      assert.equal(out.id,row.id);
      assert.equal(out.tone,tone);
    }
  }
});
test('이전 아이콘, 잘못된 배경색, HTML, 미등록 심볼은 마커로 실행하지 않는다',()=>{
  for(const value of [null,'','📁','<img>',{},'diary:constructor:plain','diary:heart:__proto__','diary:star:sky/','diary:moon:rain','diary:notfound:plain']){
    assert.equal(parseSticker(value),null);
  }
});
test('7개 기존 위젯, 로컬 일정과 같은 이름의 메모도 꾸미기 구분 유지',()=>{
  const state=seedDefaultWidgets(createEmptyState());
  const cat=state.widgets.find(w=>w.id==='cat-1');
  cat.note='회의\n회의';
  cat.noteStickers=[markerFor('note'),markerFor('book','rose')];
  cat.items=[{lbl:'문서',tag:'PDF',path:'C:/sample',ic:'📝',sticker:markerFor('pencil','mint')}];
  state.settings.localEvents=[{id:'event-1',title:'회의',sticker:markerFor('clock')}];
  const restored=importState(exportState(state));
  assert.equal(restored.widgets.length,7);
  const copied=restored.widgets.find(w=>w.id===cat.id);
  assert.deepEqual(copied.noteStickers,cat.noteStickers);
  assert.deepEqual(copied.items,cat.items);
  assert.deepEqual(restored.settings.localEvents,state.settings.localEvents);
});
