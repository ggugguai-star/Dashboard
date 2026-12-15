import {icon} from './desktop.js';
import {dashboardActions} from './session.js';
import {localDate} from './planner.js';
import {GEMINI_MODELS,usageFor,nextReset,quotaWarning} from './gemini-usage.js';
import {tools,toolById,detectTool,relevantRows,rowText,defaultModel,basicResult,focusMinutes,draftFromText,publicCounts} from './assistant-core.js';
import {checkCloud,createRequest,runner} from './assistant-run.js';
import {boardRows,showWidget,createCard,updateBriefing,briefingId,fileFromDrop} from './assistant-board.js';
import {readAssistantFile} from './assistant-files.js';

const $=id=>document.getElementById('as'+id);
const node=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
const button=(text,fn)=>{
  const b=node('button',text);b.type='button';b.className='tactile';b.onclick=fn;return b;
};
const preset=(key,fallback)=>{try{return localStorage.getItem('assistant.'+key)||fallback;}catch{return fallback;}};
const remember=(key,value)=>{try{localStorage.setItem('assistant.'+key,value);}catch{/* Use the current session. */}};
const today=()=>localDate(new Date());
const scoped=new Set(['brief','priority','search','focus','weekly','files','notes']);
const automatic=new Set(['brief','weekly','priority','focus']);
const hints={
  brief:'오늘 일정, 마감이 가까운 일과 날씨를 한눈에 확인하세요.',
  priority:'남은 할 일을 기한과 중요도 순으로 정리합니다.',
  search:'날짜와 검색어로 일정, 할 일, 메모, 파일을 찾습니다. 결과에서 원래 위젯을 열 수 있습니다.',
  focus:'쓸 수 있는 시간을 입력하세요. 추천 순서를 확인하고 집중 타이머를 시작할 수 있습니다.',
  weekly:'완료한 일과 진행 중인 일, 다음 주 계획을 나눠 봅니다. 완료일이 없는 항목은 완료 집계에서 빠집니다.',
  official:'공문에서 대상, 제출 기한, 제출 서류와 회신 방법을 찾습니다. 기한은 원문과 대조하세요.',
  compare:'이전 문서와 변경 문서를 순서대로 입력하거나 파일 두 개를 첨부하세요.',
  sheet:'표에서 중복 행, 빈칸과 수치를 확인합니다. 숨긴 시트와 행, 열은 제외합니다.',
  capture:'캡처를 붙여넣으면 Gemini가 글자와 표를 읽습니다. 화면에 보이는 개인정보는 먼저 가려 주세요.',
  files:'파일 이름만 읽어 정리할 폴더와 이름을 제안합니다. 실제 파일은 그대로 둡니다.',
  notes:'메모를 주제별로 모으고 중복된 내용을 정리합니다.',
  notice:'대상과 전달할 내용을 입력하세요. Google AI에서는 작성 방식을 고를 수 있습니다.',
  minutes:'회의 메모에서 안건, 결정 사항, 담당자와 후속 조치를 정리합니다.',
  split:'목표를 입력하면 작은 단계로 나눕니다. 필요한 줄만 선택해 할 일로 옮겨 보세요.',
  proof:'다듬을 문장을 넣어 주세요. 기본 도구는 일부 오탈자와 공백을 정리합니다.'
};
const notify=(text,error=false)=>{$('Status').textContent=text;$('Status').dataset.error=String(error);};
const problem=err=>notify(err?.message||String(err),true);

export function bindAssistant(actions){
  const dialog=document.getElementById('assistant');
  const run=runner({getKey:actions.key});
  let id='brief',origin='',files=[],rows=[],allRows=[],active,loading=0,saving=false,reading=false,privateSource=false;
  let selected=new Set(),lastResultPrivate=false;
  function resetResult(){
    $('Result').hidden=true;
    $('Answer').value='';
    $('Links').replaceChildren();
    notify('');
  }
  const selectedRows=()=>$('Include').checked?rows.filter(r=>selected.has(r)):[];
  function current(){
    return {id,day:today(),text:$('Input').value.trim(),other:id==='compare'?$('Other').value.trim():'',
      style:$('Tone').value,files:[...files],engine:$('Engine').value,model:$('Model').value,
      rows:selectedRows(),privateSource,publicConfirmed:$('Public').checked};
  }
  function preview(){
    $('Public').checked=false;$('Block').textContent='';
    $('Images').replaceChildren(); $('Payload').textContent='';
    $('Counts').hidden=$('Engine').value!=='google'||!automatic.has(id)||!selectedRows().length;
    if($('Engine').value!=='google')return;
    try {
      const job=current(),request=createRequest(job);
      $('Payload').textContent=request.prompt;
      for(const image of request.images){
        const img=node('img');img.alt='전송할 이미지';img.src='data:'+image.mimeType+';base64,'+image.data;
        $('Images').append(img);
      }
      checkCloud(job,request);
      $('Public').disabled=false;
    } catch(e){
      $('Public').disabled=true;$('Block').textContent=e.message;
      $('Payload').textContent=e.message;
      $('Images').replaceChildren();
    }
  }
  function updateRows(){
    const title=id==='search'?'검색 결과':'위젯 자료';
    $('Count').textContent=title+' '+selectedRows().length+' / '+rows.length+'건 · 이 PC 전용';
    $('View').textContent=$('Rows').hidden?'자료 선택':'접기';
    $('View').setAttribute('aria-expanded',String(!$('Rows').hidden));
    preview();
  }
  function sources(){
    rows=relevantRows(id,allRows,$('Input').value,today());
    selected=new Set(rows.filter(r=>!origin||!['notes','files','priority'].includes(id)||r.widgetId===origin));
    $('Include').checked=selected.size>0;
    $('Sources').hidden=!scoped.has(id);
    $('View').hidden=!rows.length;
    $('Rows').replaceChildren();$('Rows').hidden=true;
    updateRows();
  }
  function showRows(){
    $('Rows').hidden=!$('Rows').hidden;
    if(!$('Rows').hidden){
      $('Rows').replaceChildren();
      for(const r of rows){
        const l=node('label'),c=node('input');
        c.type='checkbox';c.checked=selected.has(r);
        c.onchange=()=>{
          if(c.checked)selected.add(r);else selected.delete(r);
          $('Include').checked=selected.size>0;resetResult();updateRows();
        };
        l.append(c,document.createTextNode(rowText(r).slice(0,180)));$('Rows').append(l);
      }
    }
    updateRows();
  }
  function showQuota(){
    if($('Engine').value!=='google')return;
    const m=usageFor($('Model').value);
    const time=new Date(nextReset()).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false});
    $('Quota').textContent='이 앱 기준 약 '+m.remaining.toLocaleString('ko-KR')+'회 남음 · '+time+' 초기화  '+quotaWarning(m.id);
  }
  function changeEngine(){
    const google=$('Engine').value==='google';
    $('ModelBox').hidden=$('ToneBox').hidden=!google;
    $('Cloud').hidden=$('Consent').hidden=!google;
    $('Setup').hidden=!!actions.key();
    $('Preview').open=false;
    $('Model').replaceChildren();
    $('Run').textContent=google?'Google에 보내기':id==='search'?'검색하기':'정리하기';
    $('Mode').textContent=google?'공개 자료만 · 요청당 1회':'외부 전송 없이 규칙으로 정리';
    if(google){
      for(const m of GEMINI_MODELS) $('Model').add(new Option(m.label,m.id));
      const key=id+'.google';
      const stored=preset(key,defaultModel(id));
      const selected=GEMINI_MODELS.some(m=>m.id===stored)?stored:defaultModel(id);
      $('Model').value=selected;
      if(selected!==stored)remember(key,selected);
      showQuota();
    }
    preview();
  }
  function drawFiles(){
    $('Files').replaceChildren();
    files.forEach((f,i)=>{
      const label=(id==='compare'?(i?'변경 · ':'이전 · '):'')+f.name+' ×';
      const b=button(label,()=>{files.splice(i,1);drawFiles();resetResult();});
      b.setAttribute('aria-label',f.name+' 첨부 제거');
      $('Files').append(b);
    });
    preview();
  }
  async function addFiles(list,paths=false){
    if(active||reading||!list.length)return;
    const max=id==='compare'?2:id==='files'?50:4;
    if(files.length+list.length>max){notify('이 기능에서는 최대 '+max+'개까지 첨부할 수 있습니다.',true);return;}
    const token=++loading;
    reading=true;resetResult();preview();notify('이 PC에서 파일을 읽고 있습니다.');
    $('Run').disabled=true;
    try{
      const batch=[];
      for(const item of list){
        const file=paths?await fileFromDrop(item,id==='files'):item;
        if(token!==loading)return;
        const f=id==='files'?{name:file.name,text:''}:await readAssistantFile(file);
        if(token!==loading)return;
        batch.push(f);
      }
      files.push(...batch);
      drawFiles();
      notify(id==='files'?'파일명만 사용합니다.':'첨부 '+files.length+'개 · 본문은 이 창에서만 사용합니다.');
    }catch(e){if(token===loading)problem(e);}
    finally{if(token===loading){reading=false;$('Run').disabled=false;}}
  }
  function result(text,label,job) {
    $('Label').textContent=label;
    $('Result').hidden=false;
    $('Answer').value=text;
    $('Answer').style.height='auto';
    $('Answer').style.height=Math.min(300,$('Answer').scrollHeight+4)+'px';
    $('Timer').hidden=id!=='focus';
    const mins=focusMinutes(job.text,job.rows.filter(r=>r.kind==='task').length);
    $('Timer').textContent=mins+'분 집중 시작';
    $('Timer').dataset.minutes=String(mins);
    $('Links').replaceChildren();
    if(id==='search'){
      for(const [wid,title] of new Map(job.rows.map(r=>[r.widgetId,r.source]))){
        $('Links').append(button(title+' 열기',()=>{dialog.close();showWidget(wid);}));
      }
    }
    lastResultPrivate=!!(job.privateSource||job.rows.length);
  }
  function stop(){
    active?.abort();active=null;
    $('Fields').disabled=false;
    $('Clear').disabled=false;
    $('Run').textContent=$('Run').dataset.original||'정리하기';
  }
  async function execute(){
    if(active){stop();resetResult();notify('요청을 중지했습니다.');return;}
    if(reading)return;
    resetResult();
    const job=current();
    // Consume approval before any await, including cancellation and timeout paths.
    $('Public').checked=false;
    const controller=new AbortController();active=controller;
    $('Run').dataset.original=$('Run').textContent;
    $('Run').textContent='중지';$('Fields').disabled=true;$('Clear').disabled=true;
    notify('자료 정리 중…');
    const timeout=setTimeout(()=>{
      if(controller===active){stop();resetResult();notify('응답 대기 시간을 초과했습니다. 자료를 나눠서 다시 시도하세요.',true);}
    },120000);
    try{
      const response=await run.run(job,controller.signal);
      if(controller!==active)return;
      result(response.text,job.engine==='basic'?'기본 도구 결과':$('Model').selectedOptions[0]?.text+' 결과',job);
      notify(response.cached?'같은 요청의 이전 결과를 사용했습니다.':'일정과 할 일은 선택한 내용의 첫 줄로 검토창을 엽니다.');
      $('Result').scrollIntoView({block:'nearest'});
    }catch(err){
      if(controller===active){problem(err);$('Status').scrollIntoView({block:'nearest'});}
    } finally {
      clearTimeout(timeout);
      if(controller===active){
        active=null;$('Fields').disabled=false;$('Clear').disabled=false;
        $('Run').textContent=$('Run').dataset.original;preview();showQuota();
      }
    }
  }
  function clearInput(){
    stop();loading++;reading=false;privateSource=false;lastResultPrivate=false;
    $('Run').disabled=false;
    $('Input').value=$('Other').value='';
    files=[];drawFiles();resetResult();
  }
  const choose=(next,query='',widgetId='',isPrivate=false,preferGoogle=false)=>{
    const tool=toolById(next);
    if(!tool)return;
    clearInput();id=next;origin=widgetId;privateSource=isPrivate;
    $('Task').textContent=tool.title;
    $('Hint').textContent=hints[id]+(scoped.has(id)?' 위젯은 현재 불러온 범위만 반영합니다.':'');
    $('Picker').value=id;
    for(const b of $('Tools').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.tool===id));
    $('Input').placeholder=tool.hint;$('Input').value=query;
    $('Other').hidden=id!=='compare';
    $('Pin').hidden=id!=='brief';
    $('Pin').textContent=briefingId()?'브리핑 위젯 보기':'브리핑 고정';
    $('Engine').value=(preferGoogle||id==='capture'||(!scoped.has(id)&&!isPrivate&&actions.key()))?'google':'basic';
    $('FileHint').textContent=id==='files'?'파일 이름만 사용합니다':'HWP·PDF·Excel 등 파일 놓기 · 캡처 붙여넣기';
    $('Attach').title='10MB 이하 · HWP, HWPX, PDF, Word, Excel, CSV, TXT, 이미지';
    allRows=boardRows();sources();changeEngine();
    if(automatic.has(id)||(query&&id==='search')){
      const job=current();result(basicResult(job),'기본 도구 결과',job);
    }
    $('Main').scrollTop=0;
  };
  function open(tool='brief',wid='',preferGoogle=false){
    if(dialog.open)return;
    dialog.showModal();
    choose(tool,'',wid,false,preferGoogle);
    $('Command').focus();
  }
  function route(){
    const q=$('Command').value.trim();
    if(!q)return;
    const target=detectTool(q);
    $('Command').value='';choose(target,q);
    if(target==='compare'){$('Input').value='';preview();}
    if(target!=='search')$('Input').focus();
  }
  function selectedText(){
    const field=$('Answer');
    return (field.value.substring(field.selectionStart,field.selectionEnd)||field.value).trim();
  }
  async function saveCard(action){
    if(saving||reading||active)return;
    saving=true;
    const controls=[$('Timer'),$('Pin'),$('Note')];
    controls.forEach(b=>b.disabled=true);
    try {
      const wid=await createCard(action,selectedText(),Number($('Timer').dataset.minutes)||25);
      dialog.close();showWidget(wid);
    } catch(e){problem(e);}
    finally {saving=false;controls.forEach(b=>b.disabled=false);}
  }
  function review(kind){
    try {
      const draft=draftFromText(selectedText(),kind);
      actions.review(draft,()=>dialog.close());
    }catch(e){problem(e);}
  }
  let group;
  for(const t of tools){
    if(group!==t.group){group=t.group;$('Tools').append(node('h4',group));}
    const b=button(t.title,()=>choose(t.id));b.prepend(icon(t.icon));b.dataset.tool=t.id;
    $('Tools').append(b);$('Picker').add(new Option(t.title,t.id));
  }
  $('Picker').onchange=()=>choose($('Picker').value);
  $('Route').onclick=route;
  $('Command').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();route();}};
  $('Close').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    clearInput();run.clear();allRows=[];rows=[];selected.clear();
    $('Rows').replaceChildren();$('Command').value='';$('Payload').textContent='';
    $('Images').replaceChildren();$('Public').checked=false;
  };
  dialog.addEventListener('keydown',e=>{
    if(e.ctrlKey&&e.key==='Enter'&&!e.isComposing){e.preventDefault();void execute();}
  });
  $('Engine').onchange=()=>{resetResult();changeEngine();};
  $('Model').onchange=()=>{remember(id+'.'+$('Engine').value,$('Model').value);showQuota();resetResult();preview();};
  $('Tone').onchange=()=>{resetResult();preview();};
  $('View').onclick=showRows;
  $('Counts').onclick=()=>{
    const counts=publicCounts(selectedRows(),today());
    $('Input').value=[$('Input').value.trim(),counts].filter(Boolean).join('\n');
    $('Include').checked=false;resetResult();updateRows();$('Preview').open=true;
  };
  $('Include').onchange=()=>{resetResult();if($('Include').checked&&!selected.size){selected=new Set(rows);$('Rows').hidden=true;}updateRows();};
  $('Input').oninput=()=>{resetResult();if(id==='search')sources();else preview();};
  $('Other').oninput=()=>{resetResult();preview();};
  $('Attach').onclick=()=>$('Upload').click();
  $('Upload').onchange=()=>{const list=Array.from($('Upload').files);$('Upload').value='';void addFiles(list);};
  dialog.addEventListener('dragover',e=>e.preventDefault());
  dialog.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();void addFiles([...e.dataTransfer.files]);});
  dialog.addEventListener('paste',e=>{
    const list=Array.from(e.clipboardData?.files||[]);
    if(list.length){e.preventDefault();void addFiles(list);}
  });
  $('Run').onclick=()=>void execute();
  $('Clear').onclick=()=>{run.clear();choose(id,'',origin);};
  $('Limits').onclick=actions.limits;
  $('Setup').onclick=()=>{dialog.close();void actions.setup();};
  $('Pin').onclick=()=>void saveCard('pin');
  $('Note').onclick=()=>void saveCard('note');
  $('Timer').onclick=()=>void saveCard('timer');
  $('Copy').onclick=async()=>{
    try {await navigator.clipboard.writeText(selectedText());notify('클립보드에 복사했습니다.');}
    catch{$('Answer').select();notify('선택된 내용을 Ctrl + C로 복사하세요.');}
  };
  $('Event').onclick=()=>review('event');
  $('TaskAdd').onclick=()=>review('task');
  $('Write').onclick=()=>{const value=selectedText();choose('notice',value,'',lastResultPrivate);$('Input').focus();};
  dashboardActions.classicAssistant=open;
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='j'&&!e.isComposing&&!document.querySelector('dialog[open],.widget-source-dialog.open,.settings-overlay.sp-open')){
      e.preventDefault();dashboardActions.openAssistant();
    }
  });
  window.addEventListener('gemini-usage',showQuota);
  dashboardActions.openAssistant=(tool,wid)=>dashboardActions.openMuse ? dashboardActions.openMuse(tool,wid) : open(tool,wid);
  dashboardActions.assistantDrop=paths=>addFiles(paths,true);
  dashboardActions.updateBriefing=updateBriefing;
  setInterval(()=>{if(!document.hidden){updateBriefing();if(dialog.open)showQuota();}},30000);
  window.addEventListener('focus',updateBriefing);
}
