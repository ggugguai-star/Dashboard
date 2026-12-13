import {localDate,validDate} from './planner.js';
import {DEFAULT_GEMINI_MODEL} from './gemini-usage.js';

export const tools = [
  ['brief','아침 브리핑','오늘의 업무','calendar-plus','오늘 회의와 제출할 일을 먼저 알려줘','시간순 일정, 마감, 미완료 업무와 날씨를 요약하고 가장 먼저 할 일을 제안하세요.'],
  ['priority','업무 우선순위','오늘의 업무','list-checks','기한이 촉박한 일부터 세 가지 골라줘','마감과 중요도에 따라 미완료 업무를 정렬하고 선정 이유와 첫 행동을 제시하세요.'],
  ['search','통합 검색','오늘의 업무','search','이번 주에 제출할 일 찾아줘','질문에 맞는 항목과 그 출처를 자료 안에서만 찾으세요.'],
  ['focus','집중 관리','오늘의 업무','clock','점심 전까지 45분 정도 쓸 수 있어','사용 가능한 시간과 할 일을 바탕으로 집중 시간과 휴식, 회차별 목표를 제안하세요.'],
  ['weekly','주간 업무보고','오늘의 업무','history','이번 주 완료한 일과 다음 주 계획을 정리해 줘','이번 주의 완료, 진행 중, 다음 주 계획으로 구분하세요. 일정이 지났다고 완료로 간주하지 마세요.'],
  ['official','공문 분석','자료 분석','file-text','제출 기한과 대상, 양식, 회신 방법이 담긴 공문을 붙여넣으세요.','제목, 핵심 요약, 대상, 제출 기한, 제출 서류, 방법, 유의점과 후속 할 일을 원문 근거와 함께 추출하세요.'],
  ['compare','문서 비교','자료 분석','copy','이전 문서를 입력하거나 파일 두 개를 순서대로 넣으세요.','두 문서에서 바뀐 기한, 대상, 수치, 양식 및 추가·삭제 내용을 이전 → 변경 형식으로 쓰고 조치사항을 제안하세요.'],
  ['sheet','엑셀 분석','자료 분석','layout-grid','표를 붙여넣거나 엑셀 파일을 추가하세요.','열과 시트별 통계, 누락 및 중복 후보, 확인이 필요한 값을 구체적인 근거와 함께 나열하세요.'],
  ['capture','캡처 분석','자료 분석','panel-top','Win + Shift + S로 캡처한 뒤 Ctrl + V로 붙여넣으세요.','이미지에서 글자와 표를 읽고 주요 정보, 기한과 할 일을 정리하세요. 판독이 어려우면 명시하세요.'],
  ['files','파일 정리','자료 분석','folder-open','예시  연수 계획안.pdf, 연수 결과.xlsx, 회의록.docx','파일명만 보고 주제별 폴더와 파일명을 제안하세요. 원래 확장자를 유지하고 실제 이동했다고 쓰지 마세요.'],
  ['notes','메모 정리','글쓰기','list-checks','정리할 메모를 붙여넣거나 아래에서 메모 위젯을 선택하세요.','중복 메모를 통합하고 주제별로 결정 사항, 할 일과 참고 사항을 구분하세요.'],
  ['notice','안내문 작성','글쓰기','file-text','예시  학부모 대상, 금요일 오후 3시 공개 수업, 본관 2층','지정한 독자에게 적합한 간결한 제목과 정중한 한국어 안내문을 작성하세요. 필요한 회신과 유의사항을 포함하세요.'],
  ['minutes','회의록 작성','글쓰기','history','회의 메모에서 결정한 내용과 담당자, 기한을 뽑아줘','안건, 논의, 결정, 담당자별 후속 조치와 기한을 회의록으로 정리하세요.'],
  ['split','업무 분할','글쓰기','circle-plus','예시  다음 달 독서 행사 준비를 작은 일로 나눠줘','하나의 업무를 실행 가능한 3~8개의 구체적인 할 일로 나누고 순서와 완료 기준을 쓰세요.'],
  ['proof','문장 교정','글쓰기','check','다듬을 원문을 붙여넣으세요.','한국어 맞춤법과 띄어쓰기, 말투를 교정해 완성본을 먼저 쓰고 핵심 수정 이유를 덧붙이세요. 이름과 숫자는 변경하지 마세요.'],
].map(([id,title,group,icon,hint,instruction])=>({id,title,group,icon,hint,instruction}));

export const toolById = id => tools.find(t=>t.id===id);
export const defaultModel = id => id==='compare' ? 'gemini-3.8-flash' : DEFAULT_GEMINI_MODEL;

export function detectTool(text) {
  const routes = [
    [/비교|달라진|변경점|차이점/,'compare'],[/찾아|찾기|검색|보여|어디|뭐가 있|(?:어제|내일|다음\s*주|지난\s*주).*일정/,'search'],
    [/맞춤법|교정|다듬|띄어쓰기/,'proof'],[/공지|안내문|메신저|가정통신/,'notice'],
    [/회의록|회의 내용/,'minutes'],[/주간|업무\s*보고|이번\s*주.*완료/,'weekly'],
    [/엑셀|스프레드시트|누락|통계/,'sheet'],[/공문|제출\s*서류/,'official'],
    [/캡처|캡쳐|스크린샷|이미지/,'capture'],[/파일|폴더/,'files'],[/집중|뽀모도로/,'focus'],
    [/나눠|나누|분할|단계별|쪼개/,'split'],[/우선|중요|먼저|급한|순서/,'priority'],
    [/메모|분류/,'notes'],[/브리핑|오늘|내일|일정/,'brief']
  ];
  return routes.find(([re])=>re.test(text))?.[1] || 'search';
}

const kindLabel={event:'일정',task:'할 일',note:'메모',file:'파일·링크',weather:'날씨'};
const datePart = value => typeof value==='string' && validDate(value.slice(0,10)) ? value.slice(0,10) : '';
function plusDay(day,n) {
  const d = new Date(day+'T12:00:00');
  d.setDate(d.getDate()+n);
  return localDate(d);
}
function week(day) {
  return plusDay(day,-((new Date(day+'T12:00:00').getDay()+6)%7));
}
const unique = list => [...new Set(list.filter(Boolean))];
const lines = text=>text.split(/\r?\n/).map(t=>t.trim()).filter(Boolean);
export function snapshot(widgets,localEvents,eventsFor,weatherFor) {
  const rows=[], seen=new Set();
  const add=(w,kind,title,meta={})=>{
    if(typeof title!=='string'||!title.trim())return;
    rows.push({kind,source:w.title||kindLabel[kind],widgetId:w.id,title:title.trim(),...meta});
  };
  const first = widgets.find(w=>w.type==='calendar');
  if(first) for(const e of localEvents||[]){
    const date=datePart(e.startDT),end=datePart(e.endDT);
    if(!date)continue;
    const last=end>date && (e.allDay||/^T00:00(?::00(?:\.0+)?)?(?:Z|[+-]|$)/.test(e.endDT.slice(10)))?plusDay(end,-1):end;
    add(first,'event',e.title,{date,end:last||date,time:e.allDay?'':e.startDT.slice(11,16),place:e.location});
  }
  for(const w of widgets) {
    if(w.type==='calendar'){
      for(const [day,list] of Object.entries(eventsFor(w.id)||{})){
        for (const e of list) {
          const key=[e.calendarId,e.id||e.title,day,e.t].join('|');
          if(seen.has(key))continue;
          seen.add(key);
          add(w,'event',e.title,{date:day,time:e.allDay?'':e.startDT&&day!==datePart(e.startDT)?'계속':e.t,place:e.location});
        }
      }
    }
    if(w.type==='todo'){
      for(const t of w.items||[]){
        if(t.taskId){
          const key='task|'+t.taskListId+'|'+t.taskId;
          if(seen.has(key))continue;
          seen.add(key);
        }
        add(w,'task',t.text,{date:datePart(t.due)||datePart(t.alarmDT),time:t.alarmDT?.slice(11,16),done:!!t.done,
          completed:t.completedAt && Number.isFinite(Date.parse(t.completedAt))?localDate(new Date(t.completedAt)):''});
      }
    }
    if(w.type==='dday')add(w,'event',w.config?.label||w.title,{date:datePart(w.config?.date)});
    if(w.type==='sticky'&&!w.config?.briefing)add(w,'note',w.text);
    if(w.type==='category'){
      add(w,'note',w.note);
      for(const f of w.items||[]) add(w,'file',f.lbl);
    }
    if(w.type==='weather')add(w,'weather',weatherFor(w.id));
  }
  return rows;
}

function onDay(r,day) {
  return r.date===day || (r.kind==='event' && r.date<day && day<=r.end);
}
export function searchRows(rows,query,day) {
  const from=week(day), tomorrow=plusDay(day,1);
  const target=/오늘/.test(query)?day:/내일/.test(query)?tomorrow:/어제/.test(query)?plusDay(day,-1):'';
  const offset=/다음\s*주/.test(query)?7:/지난\s*주/.test(query)?-7:/이번\s*주/.test(query)?0:null;
  const kind=/파일|문서|링크|자료를? 찾아/.test(query)?'file':/할\s*일|미완료|완료|제출할/.test(query)?'task':/메모/.test(query)?'note':/일정/.test(query)?'event':'';
  const includeEvents=kind==='task' && /일정/.test(query) && /할\s*일/.test(query);
  const incomplete=/미완료|안\s*끝|남은|해야|못한|아직|제출할/.test(query);
  const terms=query.toLowerCase().replace(/(?:이번|다음|지난)\s*주(?:에|의)?|오늘|내일|어제|할\s*일|미완료|완료한?|아직|중요한?|못한|남은|안\s*끝난?|해야|하는|관련된?|파일|문서|링크|자료|메모|일정|찾아.*|보여.*|검색.*|알려.*|\d+\s*개만?/g,' ')
    .split(/\s+/).map(t=>t.replace(/(할|만|을|를|이|가|과|와|에|의|한|된|중|부터|까지|도|들|[?.,])+$/g,'')).filter(Boolean);
  const limit=Math.min(50,Number(query.match(/(\d+)\s*개/)?.[1])||50);
  return rows.filter(r=>{
    if(kind && r.kind!==kind && !(includeEvents && r.kind==='event'))return false;
    if(incomplete && r.done)return false;
    if(!incomplete && /완료/.test(query) && r.kind==='task' && !r.done)return false;
    const date=r.done && /완료/.test(query)?r.completed:r.date;
    if(target && date!==target && !(r.kind==='event'&&onDay(r,target)))return false;
    if(offset!==null && (!date||(r.end||date)<plusDay(from,offset)||date>=plusDay(from,offset+7)))return false;
    if(/중요/.test(query) && !/긴급|중요|필수|마감|제출|★|!/.test(r.title))return false;
    return terms.every(t=>[r.title,r.place,r.date,r.source].join(' ').toLowerCase().includes(t));
  }).slice(0,limit);
}
export function relevantRows(id,rows,query,day) {
  const from=week(day);
  const ordered=rs=>rs.sort((a,b)=>((a.date||'9999')+(a.time||'')).localeCompare((b.date||'9999')+(b.time||'')));
  const today=r=>r.kind==='event'&&r.date!==day?{...r,date:day,time:'계속'}:r;
  switch(id) {
    case 'search':return searchRows(rows,query,day);
    case 'notes':return rows.filter(r=>r.kind==='note');
    case 'files':return rows.filter(r=>r.kind==='file');
    case 'weekly':return ordered(rows.filter(r=>r.kind==='task'?(r.done?r.completed>=from&&r.completed<=day:!r.date||r.date<plusDay(from,14)):r.kind==='event'&&(r.end||r.date)>=from&&r.date<plusDay(from,14)));
    case 'brief':return ordered(rows.filter(r=>r.kind==='weather'||(r.kind==='task'&&!r.done)||(r.kind==='event'&&onDay(r,day))).map(today));
    case 'priority':case 'focus':return ordered(rows.filter(r=>r.kind==='task'&&!r.done||r.kind==='event'&&onDay(r,day)).map(today));
    default:return [];
  }
}
export const rowText=r=>[r.done?'완료 '+(r.completed||''):kindLabel[r.kind],r.date,r.time,r.title,r.place].filter(Boolean).join(' · ');
export const contextText=rows=>rows.map(r=>'['+r.source+'] '+rowText(r)).join('\n');

function urgency(t,day) {
  if(t.date && t.date<day)return '기한 지남';
  if(t.date===day)return '오늘 마감';
  if(t.date===plusDay(day,1))return '내일 마감';
  if(/긴급|우선|필수|중요|★|!/.test(t.title))return '중요 표시';
  return t.date?'예정':'날짜 미정';
}
const priorityOrder=['기한 지남','오늘 마감','내일 마감','중요 표시','예정','날짜 미정'];
export function publicCounts(rows,day){
  const n=fn=>rows.filter(fn).length;
  const count=tag=>n(r=>r.kind==='task'&&!r.done&&urgency(r,day)===tag);
  return ['선택한 자료의 건수', '일정 '+n(r=>r.kind==='event')+'건', '완료 '+n(r=>r.kind==='task'&&r.done)+'건',
    ...priorityOrder.map(tag=>tag+' '+count(tag)+'건')].join(' · ');
}

export function draftFromText(text,kind) {
  const first=lines(text)[0]?.replace(/^(?:\d+[.)]\s+|[-*•#]+\s*)/,'').trim()||'';
  if(!first)throw Error('검토할 내용을 먼저 입력하세요.');
  const match=first.match(/(\d{4})[.년/-]\s*(\d{1,2})[.월/-]\s*(\d{1,2})일?/);
  const date=match?[match[1],match[2].padStart(2,'0'),match[3].padStart(2,'0')].join('-'):'';
  if(date&&!validDate(date))throw Error('날짜를 확인하세요.');
  const clock=first.match(/(?<!\d)(오전|오후)?\s*(\d{1,2})(?::(\d{2})(?!\d)|\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?)/);
  let time='';
  if(clock){
    const [,ampm,h,m,min,half]=clock, hour=Number(h),minute=Number(m||min||(half?30:0));
    if((ampm&&(hour<1||hour>12))||hour>23||minute>59)throw Error('시간을 확인하세요.');
    const hh=ampm?hour%12+(ampm==='오후'?12:0):hour;
    time=String(hh).padStart(2,'0')+':'+String(minute).padStart(2,'0');
  }
  const title=first.replace(match?.[0]||'','').replace(clock?.[0]||'',' ').replace(/^[ ·|]+|[ ·|]+$/g,'').trim()||first;
  return {kind,date,title:title.slice(0,180),time,location:''};
}
const group=(heading,list,empty='')=>list.length?heading+'\n'+list.map(t=>'• '+t).join('\n'):empty;
function outline(titles) {
  const groups=new Map();
  for(const title of unique(titles)){
    const tag=/회의|논의|협의/.test(title)?'회의':/제출|마감|신청|회신/.test(title)?'제출·회신':
      /수업|학습|수행|시험/.test(title)?'수업': /행사|연수/.test(title)?'행사·연수':'기타';
    if(!groups.has(tag))groups.set(tag,[]);
    groups.get(tag).push(title);
  }
  return [...groups].map(([k,v])=>group(k,v)).join('\n\n');
}
export function compareText(before,after) {
  if(!before.trim()||!after.trim())throw Error('이전 문서와 변경 문서를 모두 넣어 주세요.');
  const a=lines(before),b=lines(after);
  const subtract=(from,to)=>{
    const count=new Map();
    for(const t of to)count.set(t,(count.get(t)||0)+1);
    return from.filter(t=>{const n=count.get(t); if(!n)return true;count.set(t,n-1);return false;});
  };
  const removed=subtract(a,b),added=subtract(b,a);
  if(!removed.length&&!added.length)return a.join('\n')===b.join('\n')?'두 문서의 줄 내용이 같습니다.':'줄 순서만 달라졌습니다.';
  return [group('이전 문서에서 사라진 내용',removed),group('변경 문서에 추가된 내용',added)].filter(Boolean).join('\n\n');
}
export function focusMinutes(text,taskCount){
  const mins=Number(text.match(/(\d{1,3})\s*분/)?.[1])||Number(text.match(/(\d+)\s*시간/)?.[1])*60||0;
  const work=taskCount>=5?20:25;
  return Math.max(1,Math.min(work,mins||work));
}
export function basicResult({id,rows=[],text='',other='',files=[],day=localDate(new Date())}) {
  const tasks=rows.filter(r=>r.kind==='task'&&!r.done).sort((a,b)=>priorityOrder.indexOf(urgency(a,day))-priorityOrder.indexOf(urgency(b,day)));
  const events=rows.filter(r=>r.kind==='event');
  const weather=rows.find(r=>r.kind==='weather')?.title;
  const ranking=tasks.map(t=>[urgency(t,day),t.date,t.title].filter(Boolean).join(' · '));
  const body=[text,...files.map(f=>f.text)].filter(Boolean).join('\n').trim();
  const bits=lines(body);
  const section=(...items)=>items.filter(Boolean).join('\n\n');
  if(id==='brief')return section(day+'  ·  일정 '+events.length+'건  /  남은 일 '+tasks.length+'건',weather,
    group('오늘 일정',events.map(r=>[r.time||'종일',r.title,r.place].filter(Boolean).join('  ')),'오늘 표시된 일정이 없습니다.'),
    group('먼저 확인할 일',ranking.slice(0,5),'남은 할 일이 없습니다.'));
  if(id==='priority')return group('먼저 할 일',ranking,'남은 할 일이 없습니다.');
  if(id==='search')return group('검색 결과 '+rows.length+'건',rows.map(r=>rowText(r)+'  ['+r.source+']'),'일치하는 항목이 없습니다. 짧은 검색어를 사용해 보세요.');
  if(id==='weekly'){
    const from=week(day),next=plusDay(from,7);
    return section(from+' ~ '+plusDay(from,6)+' 주간 업무보고',
      group('이번 주 완료',rows.filter(r=>r.done).map(rowText),'이번 주 완료 날짜가 기록된 업무가 없습니다.'),
      group('이번 주 일정',events.filter(r=>r.date<next).map(rowText)),
      group('진행 중',tasks.filter(r=>!r.date||r.date<next).map(rowText)),
      group('다음 주 계획',rows.filter(r=>!r.done&&r.date>=next).map(rowText)));
  }
  if(id==='focus'){
    const mins=focusMinutes(text,tasks.length);
    return section('집중 '+mins+'분  ·  휴식 5분',group('추천 순서',ranking.slice(0,3),'집중할 한 가지 일을 먼저 정하세요.'),
      group('오늘 일정을 피해 시작하세요',events.map(rowText)));
  }
  if(id==='files'){
    const names=unique([...rows.map(r=>r.title),...files.map(f=>f.name),...text.split(/[\n,]/).map(t=>t.trim())]);
    if(!names.length)throw Error('정리할 파일명이나 바로가기를 추가하세요.');
    return section('폴더 및 이름 제안',outline(names.map(n=>n.replace(/[\\/:*?"<>|]/g,'-').replace(/\s+/g,'_'))),'실제 파일은 변경하지 않았습니다.');
  }
  if(id==='notes') {
    const notes=[...rows.flatMap(r=>lines(r.title)),...bits];
    if(!notes.length)throw Error('메모를 선택하거나 본문을 입력하세요.');
    return section('메모 '+notes.length+'줄  ·  중복 '+(notes.length-unique(notes).length)+'줄',outline(notes));
  }
  if(id==='compare')return compareText(files[0]?.text||text,files[1]?.text||other);
  if(id==='capture')throw Error('캡처 분석은 Google AI를 선택하세요.');
  if(!body)throw Error('본문을 입력하거나 파일을 첨부하세요.');
  if(id==='sheet'){
    if(files.some(f=>/\.(xlsx?|[ct]sv)$/i.test(f.name)))return files.map(f=>f.name+'\n'+(f.stats||'표 통계 없음')).join('\n\n');
    const cells=bits.map(t=>t.split(/\t|,/).map(c=>c.trim()));
    const width=cells.reduce((n,r)=>Math.max(n,r.length),0);
    if(width<2)throw Error('표의 열은 탭이나 쉼표로 구분하세요.');
    return [cells.length+'행 · 최대 '+width+'열','빈 칸 '+cells.reduce((n,r)=>n+width-r.filter(Boolean).length,0)+'개','중복 행 '+(bits.length-unique(bits).length)+'개'].join('\n');
  }
  if(id==='official'||id==='minutes'){
    const fields=id==='official'?[['대상',/대상|수신/],['기한',/까지|마감|기한|일시|기간/],['제출 자료',/붙임|서류|양식|제출물/],['방법',/회신|접수|방법|시스템|이메일/],['유의 사항',/유의|주의|필수/]]:
      [['안건',/안건|주제|협의/],['결정 사항',/결정|합의|확정|하기로/],['후속 조치',/담당|까지|요청|준비|제출/]];
    return section(bits[0],...fields.map(([key,re])=>group(key,bits.filter(t=>re.test(t)).slice(0,8),key+' · 원문 확인 필요')));
  }
  if(id==='notice')return section('['+bits[0].slice(0,40)+' 안내]','안녕하세요. 다음과 같이 안내드립니다.',bits.map(t=>'• '+t).join('\n'),'확인해 주셔서 감사합니다.');
  if(id==='split')return ['목표와 완료 기준 정하기','필요한 자료와 담당자 확인하기','초안 만들기','빠진 내용 확인하기','최종본 공유 및 결과 기록하기'].map((step,i)=>(i+1)+'. '+bits[0].slice(0,80)+' · '+step).join('\n');
  if(id==='proof')return body.replace(/[ \t]{2,}/g,' ').replace(/ +([,.!?])/g,'$1').replace(/됬/g,'됐').replace(/할수있/g,'할 수 있').replace(/안되요/g,'안 돼요').replace(/바랍니다\.\.+/g,'바랍니다.');
  throw Error('기능을 선택하세요.');
}
