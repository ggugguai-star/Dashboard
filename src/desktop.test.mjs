import test from 'node:test';
import assert from 'node:assert/strict';
import { initialBounds } from './js/window-control.js';
import { cellsToPixelSize, pixelSizeToCells } from './widget-grid.js';
import { extractPlan, parseDrafts, validDate } from './js/planner.js';
import { createEmptyState, seedDefaultWidgets, normalizeWidgetLayout, readRecoverableState,
  STATE_FILE, STATE_TMP, exportState, importState } from './store.js';

const area={position:{x:-1920,y:0},size:{width:1920,height:1080}};
test('유효한 창과 사용자가 선택한 전체 크기를 유지',()=>{
  assert.equal(initialBounds(area,{width:902,height:680},1,true),null);
  assert.equal(initialBounds(area,area.size,1,false),null);
  assert.equal(initialBounds(null,area.size,1,true),null);
});
test('구 버전 강제 전체 창을 보조 모니터 작업 영역 안에 배치',()=>{
  assert.deepEqual(initialBounds(area,area.size,1,true), {x:-1600,y:140,width:1280,height:800});
  const resized=initialBounds(area,{width:2200,height:1500},1.5,false);
  assert.ok(resized.width<1920 && resized.height<1080 && resized.x<0);
});
test('가로세로 칸 크기가 다른 위젯의 리사이즈 왕복',()=>{
  const {pw,ph}=cellsToPixelSize(3,4,108,8,64);
  assert.deepEqual([pw,ph],[340,280]);
  assert.deepEqual(pixelSizeToCells(pw,ph,108,8,64),{w:3,h:4});
});
const state=seedDefaultWidgets(createEmptyState());
test('저장한 할 일과 Gemini 위젯 높이를 시작 때 축소하지 않음',()=>{
  const copy=structuredClone(state);
  for(const w of copy.widgets.filter(w=>w.y===5))w.h=6;
  assert.deepEqual(normalizeWidgetLayout(copy).widgets.map(w=>w.h),[5,5,5,6,6,6,6]);
});
test('정상 저장본이 남아 있으면 미완료 임시본보다 우선',async()=>{
  const found=await readRecoverableState(async()=>JSON.stringify(state));
  assert.equal(found.path,STATE_FILE);
});
test('저장본 손상 시 완료된 임시 파일과 백업을 순서대로 검증',async()=>{
  const files={[STATE_FILE]:'{',[STATE_TMP]:JSON.stringify(state),[STATE_FILE+'.bak.2']:JSON.stringify(state)};
  const read=async name=>files[name];
  assert.equal((await readRecoverableState(read)).path,STATE_TMP);
  files[STATE_TMP]='{}';
  assert.equal((await readRecoverableState(read)).path,STATE_FILE+'.bak.2');
  files[STATE_FILE+'.bak.2']='bad';
  await assert.rejects(readRecoverableState(read),/원본/);
  assert.equal(await readRecoverableState(async()=>null),null);
});
test('백업은 중복 저장된 예전 키도 기본 제외하고 한글 일정을 보존',()=>{
  const copy=structuredClone(state);
  copy.settings.localEvents=[{id:'local-1',title:'메모·⏰'}];
  copy.settings.geminiApiKey=copy.secrets.geminiApiKey='qa-placeholder';
  const raw=exportState(copy);
  assert.equal(raw.includes('qa-placeholder'),false);
  assert.deepEqual(importState(raw).settings.localEvents,copy.settings.localEvents);
  assert.equal(copy.secrets.geminiApiKey,'qa-placeholder');
});
test('위젯 중복 ID나 필드가 깨진 백업 거부',()=>{
  assert.throws(()=>importState(JSON.stringify({widgets:[state.widgets[0],state.widgets[0]]})));
  assert.throws(()=>importState(JSON.stringify({widgets:[null]})));
});
const draft={kind:'event',title:'교내 협의',date:'2028-02-29',time:'14:30',location:'회의실'};
test('AI 초안이 날짜를 지어내거나 잘못된 시각을 넣을 때 빈칸으로 표시',()=>{
  assert.equal(validDate('2026-02-29'),false);
  const input={items:[draft,draft,null,{}, {kind:'task',title:'준비',date:'2026-02-29',time:'25:00'}]};
  assert.deepEqual(parseDrafts(JSON.stringify(input)),[draft,{kind:'task',title:'준비',date:'',time:'',location:''}]);
});
test('한 번만 요청하며 헤더 키와 날짜 외에는 입력한 메모만 포함',async()=>{
  let count=0;
  const request=async(url,opts)=>{
    ++count;
    assert.doesNotMatch(url,/key=|placeholder/);
    assert.match(url,/gemini-3\.5-flash-lite:generateContent$/);
    assert.equal(opts.headers['x-goog-api-key'],'placeholder');
    const body=JSON.parse(opts.body);
    assert.equal(body.contents[0].parts[0].text,'테스트 메모');
    assert.match(body.systemInstruction.parts[0].text,/2026-12-13/);
    assert.equal(body.generationConfig.responseMimeType,'application/json');
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({items:[draft]})}]}}]});
  };
  assert.deepEqual(await extractPlan({apiKey:'placeholder',text:'테스트 메모',request,now:new Date(2026,11,13)}),{items:[draft]});
  assert.equal(count,1);
});
test('키·내용이 없을 때 무호출, 한도 초과 후 중단, 재시도 없음',async()=>{
  let calls=0;
  const request=async()=>{calls++;return new Response('',{status:429})};
  await extractPlan({apiKey:'',text:'메모',request});
  await extractPlan({apiKey:'sample',text:' ',request});
  assert.equal(calls,0);
  assert.match((await extractPlan({apiKey:'sample',text:'메모',request})).error,/한도/);
  assert.equal(calls,1);
});
test('깨진 응답과 사용자 취소를 구별',async()=>{
  const opts={apiKey:'sample',text:'메모'};
  assert.match((await extractPlan({...opts,request:async()=>Response.json({candidates:[]})})).error,/응답/);
  assert.ok((await extractPlan({...opts,request:async()=>{throw new DOMException('취소','AbortError')}})).aborted);
});
