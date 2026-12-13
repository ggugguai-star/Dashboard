import test from 'node:test';
import assert from 'node:assert/strict';
import {tools,defaultModel,detectTool,publicCounts,snapshot,relevantRows,searchRows,basicResult,
  draftFromText,compareText,focusMinutes} from './js/assistant-core.js';
import {runner,checkCloud,createRequest} from './js/assistant-run.js';
import {GEMINI_MODELS,quotaWarning,setUsed,usageFor} from './js/gemini-usage.js';
import {extractPlan} from './js/planner.js';

const day='2027-01-03'; // Sunday, including a year boundary.
const data=[
  {id:'t',type:'todo',items:[
    {text:'지난 제출 건',due:'2026-12-30',taskId:'1',taskListId:'a'},
    {text:'오늘 회신',due:day},
    {text:'다음 제출 건',due:'2027-01-04'},
    {text:'보고서 작성',done:true,completedAt:'2026-12-31T10:30:00'},
    {text:'기록 없는 일',done:true}
  ]},
  {id:'u',type:'todo',items:[{text:'중복',taskId:'1',taskListId:'a'}]},
  {id:'c',type:'calendar'},{id:'d',type:'calendar'},
  {id:'m',type:'sticky',text:'제출 양식'},
  {id:'p',type:'sticky',text:'파생 정보',config:{briefing:true}},
  {id:'f',type:'category',note:'할 일 메모',items:[{lbl:'연수.pdf',path:'secret-location'}]},
  {id:'g',type:'gemini',config:{key:'secret-key',activeChatId:'secret-chat'}},
];
const events=[
  {title:'전시회',startDT:'2027-01-01',endDT:'2027-01-04',allDay:true},
  {title:'종료 행사',startDT:'2027-01-02T23:00',endDT:'2027-01-03T00:00'},
];
const rows=snapshot(data,events,()=>({[day]:[{calendarId:'a',id:'7',title:'구글 연수',t:'09:00',description:'secret-description'}]}),()=>null);
const job=(opts={})=>({id:'proof',text:'제출이 됬어요.',style:'간단히',day,engine:'google',
  model:'gemini-3.1-flash-lite',publicConfirmed:true,files:[],rows:[],...opts});
const signal=()=>new AbortController().signal;

test('all 15 tools include their instruction and choose a permitted free-tier candidate',()=>{
  assert.equal(new Set(tools.map(t=>t.id)).size,15);
  for(const id of ['files','split','proof','notes','notice','minutes'])assert.equal(defaultModel(id),'gemini-3.5-flash-lite');
  assert.equal(defaultModel('compare'),'gemini-3.8-flash');
  for(const t of tools){
    const q=job({id:t.id,model:defaultModel(t.id),other:t.id==='compare'?'새 문서':'',
      files:t.id==='capture'?[{name:'안내.png',image:{mimeType:'image/png',data:'AA=='}}]:[]});
    const req=createRequest(q);
    assert.ok(req.prompt.includes(t.instruction));
    assert.ok(GEMINI_MODELS.some(m=>m.id===q.model));
    checkCloud(q,req);
  }
});
test('snapshot excludes stored paths, conversations, descriptions, duplicate IDs and pinned briefings',()=>{
  assert.doesNotMatch(JSON.stringify(rows),/secret|파생 정보|중복/);
  assert.equal(rows.filter(r=>r.title==='구글 연수').length,1);
  assert.equal(rows.filter(r=>r.kind==='note').length,2);
  assert.equal(rows.filter(r=>r.kind==='task').length,5);
});
test('today includes ongoing events but excludes end-date midnight',()=>{
  const brief=relevantRows('brief',rows,'',day);
  const text=basicResult({id:'brief',rows:brief,day});
  assert.match(text,/전시회/);assert.match(text,/구글 연수/);
  assert.doesNotMatch(text,/종료 행사|보고서 작성/);
  assert.ok(text.indexOf('기한 지남')<text.indexOf('오늘 마감'));
  const counts=publicCounts(brief,day);
  assert.match(counts,/일정 2건/);assert.match(counts,/내일 마감 1건/);
  assert.doesNotMatch(counts,/전시회|연수|회신|2027|2026/);
});
test('Korean commands handle relative dates and selected week correctly',()=>{
  for(const query of ['내일 일정','어제 일정','이번 주에 제출할 일 찾아줘','다음 주 일정 보여줘']){
    assert.equal(detectTool(query),'search');
  }
  assert.deepEqual(searchRows(rows,'이번 주에 제출할 일 찾아줘',day).map(r=>r.title),['지난 제출 건']);
  assert.equal(searchRows(rows,'내일 일정',day).length,0);
  assert.equal(searchRows(rows,'어제 일정',day).length,2);
  assert.equal(searchRows(rows,'다음 주 제출할 일 찾아줘',day)[0].title,'다음 제출 건');
  assert.equal(detectTool('주간 업무 보고'),'weekly');
  assert.equal(detectTool('두 공문의 변경점 비교'),'compare');
});
test('일정과 할 일을 함께 검색해도 완료 상태 필터는 할 일에만 적용한다',()=>{
  const filtered = q=>searchRows(rows,q,day).map(r=>r.title).sort();
  assert.deepEqual(filtered('오늘 일정과 미완료 할 일 보여줘'),['전시회','구글 연수','오늘 회신'].sort());
  assert.deepEqual(filtered('이번 주 완료한 할 일과 일정 찾아줘'),['전시회','종료 행사','구글 연수','보고서 작성'].sort());
  assert.deepEqual(filtered('오늘 미완료 할 일 보여줘'),['오늘 회신']);
});
test('weekly uses completion date and calendar week, never assumes a past event is completed',()=>{
  const text=basicResult({id:'weekly',day,rows:relevantRows('weekly',rows,'',day)});
  assert.match(text,/2026-12-28 ~ 2027-01-03/);
  assert.match(text,/이번 주 완료\n.*보고서 작성/);
  assert.match(text,/다음 주 계획\n.*다음 제출 건/);
  assert.doesNotMatch(text,/기록 없는 일/);
});
test('review dates, Korean clocks and partial answer drafts',()=>{
  const d=draftFromText('• 2027년 3월 2일 오후 3:00 도서관 회의\n다른 일정','event');
  assert.deepEqual(d,{title:'도서관 회의',time:'15:00',date:'2027-03-02',kind:'event',location:''});
  assert.equal(draftFromText('오전 12시 반 모임','event').time,'00:30');
  assert.equal(draftFromText('오후 12시 10분 모임','event').time,'12:10');
  assert.equal(draftFromText('1. 2027-03-05 09:10 제출','task').title,'제출');
  assert.throws(()=>draftFromText('2027-02-29 행사','event'),/날짜/);
  assert.throws(()=>draftFromText('25:61 행사','event'),/시간/);
  assert.throws(()=>draftFromText('   ','task'),/검토/);
});
test('comparison preserves duplicate counts, timer and file listing have bounded scope',()=>{
  assert.match(compareText('가\n가\n나','나\n가'),/사라진 내용\n• 가/);
  assert.match(compareText('가\n나','나\n가'),/순서만/);
  assert.equal(focusMinutes('12분',8),12);
  assert.equal(focusMinutes('2시간',8),20);
  const f={name:'제출서류.docx',text:'포함되면 안 되는 본문'};
  const q=job({id:'files',text:'',files:[f]});
  assert.match(createRequest(q).prompt,/제출서류/);
  assert.doesNotMatch(createRequest(q).prompt,/포함되면/);
  assert.throws(()=>createRequest(job({id:'compare'})),/두 문서/);
  assert.throws(()=>createRequest(job({id:'capture'})),/캡처/);
});
test('no key access or network without valid source, model and current consent',async()=>{
  let hits=0;
  const r=runner({getKey:()=>{hits++;},stream:()=>{hits++;}});
  for(const edge of [{engine:'unknown'},{publicConfirmed:false},{model:'invalid'},{rows},
    {text:'비공개 회의'},{privateSource:true},{files:[{name:'학생명단.xlsx',text:'내역'}]},
    {text:'문의 test@example.org'},{text:'010-1234-5678'},{text:'가'.repeat(100001)},
    {model:'gemma-4-26b-a4b-it'},{model:'gemma-4-31b-it'},
    {files:[{name:'사진.png',image:{mimeType:'image/png',data:'A'.repeat(14*1024*1024+1)}}]}]){
    await assert.rejects(r.run(job(edge),signal()));
  }
  assert.equal((await r.run(job({engine:'basic'}),signal())).text,'제출이 됐어요.');
  const outcome=await extractPlan({text:'비공개',apiKey:'test',request:async()=>{hits++;}});
  assert.match(outcome.error,/내부/);
  assert.equal(hits,0);
});
test('one-shot approval, same-request cache, distinct models, cleared state and failures',async()=>{
  let calls=0;
  const r=runner({getKey:()=>true,stream:async()=>({text:'답변 '+(++calls)})});
  assert.equal((await r.run(job(),signal())).text,'답변 1');
  await assert.rejects(r.run(job({publicConfirmed:false}),signal()),/동의/);
  assert.equal((await r.run(job(),signal())).cached,true);
  assert.equal((await r.run(job({model:defaultModel('brief')}),signal())).text,'답변 2');
  r.clear();
  assert.equal((await r.run(job(),signal())).text,'답변 3');
  const fail=runner({getKey:()=>true,stream:async()=>({error:'연결 실패'})});
  await assert.rejects(fail.run(job(),signal()),/연결 실패/);
  await assert.rejects(r.run(job(),AbortSignal.abort()),e=>e.name==='AbortError');
});
test('late response cannot update cache after cancellation',async()=>{
  const request=new AbortController();
  let calls=0;
  const r=runner({getKey:()=>true,stream:async()=>{calls++;request.abort();return {text:'오래된 결과'};}});
  await assert.rejects(r.run(job(),request.signal),e=>e.name==='AbortError');
  await r.run(job(),signal());assert.equal(calls,2);
});
test('usage thresholds, exhausted status and planner alternatives',async()=>{
  const id=defaultModel('brief'),u=usageFor(id);
  try{
    for(const n of [79,80,89,90,99,100]){
      setUsed(id,n*u.daily/100);
      const value=quotaWarning(id,true);
      if(n<80)assert.equal(value,'');
      else assert.ok(value.includes(Math.floor(n/10)*10+'%'));
      assert.doesNotMatch(value,/Gemma/);
      assert.doesNotMatch(quotaWarning(id),/Gemma/);
    }
    const q=job({model:id});
    assert.throws(()=>checkCloud(q,createRequest(q)),/한도/);
  }finally{setUsed(id,u.used);}
});
