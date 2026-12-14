import test from 'node:test';
import assert from 'node:assert/strict';
import { addWidget, createEmptyState, exportState, importState, normalizeWidgetLayout, removeWidget } from './store.js';
import { weekdays, collectWeek } from './js/weekplan.js';

const days = weekdays('2026-12-30');
const event = (title,startDT,endDT,allDay=false)=>({title,startDT,endDT,allDay});
const titles = rows=>rows.map(r=>r.title);

test('이전 Weekly Plan은 앨범으로 표시하고 사용자 제목·폴더·배치 유지',()=>{
  const state=addWidget(addWidget(createEmptyState(),'drive'),'drive');
  state.widgets[0].title='Weekly Plan';
  state.widgets[0].source.folderId='test-folder';
  state.widgets[1].title='기록 사진';
  const after=normalizeWidgetLayout(importState(exportState(state)));
  assert.deepEqual(after.widgets.map(w=>w.title),['앨범','기록 사진']);
  assert.deepEqual(after.widgets[0],{...state.widgets[0],title:'앨범'});
});

test('월~금, 연말·윤년·일요일 및 주 이동',()=>{
  assert.deepEqual(days,['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01']);
  assert.deepEqual(weekdays('2027-01-03'),days);
  assert.deepEqual(weekdays(weekdays(days[0],1)[4],-1),days);
  assert.equal(weekdays('2024-03-01')[3],'2024-02-29');
});

test('달력 없이도 PC 일정, 연속·종료 자정·종일 및 주말 경계와 시간순',()=>{
  const localEvents=[
    event('오후',days[0]+'T14:20',days[0]+'T15:00'),
    event('연속','2026-12-27T16:00',days[2]+'T00:00:00+09:00'),
    event('아침',days[0]+'T08:00',days[0]+'T09:00'),
    event('휴일',days[0],days[1],true),event('주말','2027-01-02','2027-01-03',true),
    event('금요일',days[3]+'T17:00',days[4]+'T08:00'),{}
  ];
  const {groups}=collectWeek(days,{settings:{localEvents}});
  assert.deepEqual(groups.map(titles),[['휴일','연속','아침','오후'],['연속'],[],['금요일'],['금요일']]);
  assert.equal(groups[4][0].time,'계속');
});

test('할 일은 마감일 우선, 알림일 대체, 중복 제거, 미정 완료 제외, 원본 불변',()=>{
  const shared={text:'마감',due:days[1],alarmDT:days[0]+'T10:00',taskId:'t',taskListId:'a'};
  const state={widgets:[{id:'a',type:'todo',items:[
    shared,{text:'알림',alarmDT:days[2]+'T08:30'},{text:'완료',due:days[3],done:true},
    {text:'나중에'},{text:'미정 완료',done:true},{text:'토요일',due:'2027-01-02'},
  ]},{id:'b',type:'todo',items:[shared,{...shared,text:'다른 목록',taskListId:'b'}]}]};
  const before=structuredClone(state);
  const {groups,undated}=collectWeek(days,state);
  assert.deepEqual(groups.map(titles),[[],['마감','다른 목록'],['알림'],['완료'],[]]);
  assert.equal(groups[1][0].time,'');
  assert.equal(groups[2][0].time,'08:30');
  assert.equal(groups[3][0].done,true);
  assert.deepEqual(titles(undated),['나중에']);
  assert.deepEqual(state,before);
});

test('메모는 줄 단위로 분류하고 자동 브리핑과 주말을 제외한다',()=>{
  const {groups,undated}=collectWeek(days,{widgets:[
    {type:'sticky',text:'2026-12-28 준비물\n문서 검토\n2027-01-02 여행\n  '},
    {type:'category',note:'자료 찾기\n[2027-01-01] 첫날'},
    {type:'sticky',text:'브리핑',config:{briefing:true}},
    {type:'dday',config:{date:days[0]}},
  ]});
  assert.deepEqual(groups.map(titles),[['준비물'],[],[],[],['첫날']]);
  assert.deepEqual(titles(undated),['문서 검토','자료 찾기']);
});

test('같은 Google 일정의 여러 달력 중복은 날짜별 한 번만, 다른 출처는 유지',()=>{
  const state={widgets:[{id:'a',type:'calendar'},{id:'b',type:'calendar'}]};
  const {groups}=collectWeek(days,state,id=>{
    const calendarId=id==='a'?'primary':'work';
    const item={id:'same',calendarId,title:'회의',startDT:days[0]+'T11:00',t:'11:00'};
    const other={...item,calendarId:'other',title:'수업'};
    return {stickerScopes:new Map([[calendarId,'scope']]),events:{[days[0]]:[item,other],[days[1]]:[item]}};
  });
  assert.deepEqual(groups.map(titles),[['회의','수업'],['회의'],[],[],[]]);
  assert.equal(groups[1][0].time,'계속');
});

test('기존 백업의 배치를 바꾸지 않고 주간 계획표 여러 개를 저장·복원·삭제',()=>{
  const original=addWidget(createEmptyState(),'drive');
  const old=importState(exportState(original));
  const next=addWidget(addWidget(old,'weekplan'),'weekplan');
  const recovered=importState(exportState(next));
  assert.deepEqual(recovered.widgets.map(w=>w.type),['drive','weekplan','weekplan']);
  assert.equal(recovered.widgets[1].title,'주간 계획표');
  assert.notEqual(recovered.widgets[1].id,recovered.widgets[2].id);
  assert.deepEqual(removeWidget(recovered,recovered.widgets[1].id).widgets.map(w=>w.type),['drive','weekplan']);
  assert.equal(old.widgets.length,1);
});
