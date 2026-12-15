import {dashboardActions} from './session.js';
import {tInvoke,tListen} from './native-bridge.js';
import {switchSpTab} from './settings.js';
import {placement,provider,savePlacement,usesMuse,usesWeb,inBrowser} from './launcher.js';
const $=id=>document.getElementById(id);
const percent=value=>Math.round(value*10)/10;
const valid=v=>Number.isFinite(v)&&v>=0&&v<=100;
function previous(){
  try{
    const item=JSON.parse(localStorage.getItem('muse.week')||'null');
    if(valid(item?.used)&&Number.isFinite(item.at)&&Date.now()-item.at<7*86400000)return item;
  }catch{}
  return null;
}
function record(used,manual,reset){
  if(!valid(used))return;
  localStorage.setItem('muse.week',JSON.stringify({used,at:Date.now(),manual,reset}));
}
function labelTime(t){return new Date(t).toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}
export function aiSettings(toggle,onChange,isShowing){
  const tab=document.createElement('button');
  tab.className='sp-tab';tab.type='button';tab.dataset.tab='assistant';
  tab.textContent='AI 비서';tab.onclick=()=>switchSpTab('assistant');
  document.querySelector('.sp-tabs').append(tab);
  const pane=document.createElement('div');
  pane.id='sppane-assistant';pane.className='sp-tab-pane';
  pane.innerHTML=`
    <div class="sp-section">
      <div class="sp-sec-title">AI 업무비서</div>
      <div class="ai-picks">
        <label><input type="radio" name="aiProvider" id="aiMuse" value="muse"><strong>Muse</strong><small>개인 계정 · 기본값</small></label>
        <label><input type="radio" name="aiProvider" id="aiPersonal" value="personal"><strong>Gemini</strong><small>개인 계정 · 베타</small></label>
        <label><input type="radio" name="aiProvider" id="aiGemini" value="gemini"><strong>Gemini API</strong><small>위젯의 API 키 사용</small></label>
      </div>
      <fieldset id="personalOpen" hidden>
        <legend>Gemini 열기</legend>
        <label><input type="radio" name="personalMode" value="browser" id="personalBrowser">기본 브라우저</label>
        <label><input type="radio" name="personalMode" value="panel" id="personalPanel">대시보드 안에서</label>
      </fieldset>
      <p class="privacy-note" id="museHint"></p>
      <fieldset id="musePlacement">
        <legend>뮤즈 바로가기</legend>
        <label><input type="radio" name="museEntry" value="float">플로팅 아이콘</label>
        <label><input type="radio" name="museEntry" value="top">상단 버튼</label>
        <label><input type="radio" name="museEntry" value="hidden">숨김</label>
      </fieldset>
      <div id="personalHelp" hidden>
        <strong>Google 서비스 연결</strong>
        <p>Gemini에서 대시보드와 같은 계정을 선택하고 Google Workspace를 연결하세요. 변경 후 대시보드의 ☰ → 동기화를 누르세요.</p>
        <small>기존 Gemini 위젯과 일정 정리는 별도 API 키를 사용합니다.</small>
      </div>
    </div>
    <div class="sp-section" id="aiUsage">
      <div class="sp-sec-title">Muse 주간 사용률 <output id="aiSample"></output></div>
      <p class="privacy-note">뮤즈에 표시된 마지막 사용률입니다. 숫자에 마우스를 올리면 초기화 안내가 보입니다. 미확인 상태라면 뮤즈 안에서 설정 → 일반 → 사용량을 열어 주세요.</p>
      <details id="aiManual"><summary>사용률 직접 입력 및 기록 관리</summary>
      <div class="ai-row"><label for="aiWeekly">주간 사용률</label><input id="aiWeekly" type="number" min="0" max="100" step="any" placeholder="미확인"> % <button type="button" id="aiClear">기록 지우기</button></div>
      <div class="ai-row"><label for="aiReset">초기화 안내</label><input id="aiReset" type="text" maxlength="110" placeholder="뮤즈에 나온 날짜 또는 남은 시간"></div>
      <p class="privacy-note">표시된 값은 마지막 확인 기록입니다. 계정을 바꿀 때는 기록을 지워 주세요.</p>
      </details>
      <p class="ai-legend"><i></i>70% 미만 <i></i>70% 이상 <i></i>90% 이상</p>
    </div>`;
  document.querySelector('.sp-body').append(pane);
  const choices=pane.querySelectorAll('[name=museEntry]');
  const selection=()=>pane.querySelector('[name=aiProvider]:checked').value;
  function hint(){
    const muse=$('aiMuse').checked;
    const personal=$('aiPersonal').checked;
    $('aiUsage').hidden=!muse;
    $('personalHelp').hidden=!personal;
    $('personalOpen').hidden=!personal;
    $('musePlacement').hidden=!muse&&!personal;
    $('musePlacement').querySelector('legend').textContent=(muse?'뮤즈':'Gemini')+' 바로가기';
    $('museHint').textContent=personal?($('personalBrowser').checked?
      '연결된 계정의 이메일을 Google 계정 선택 화면에 전달합니다. 브라우저에 로그인돼 있으면 다시 입력할 필요가 없을 수 있습니다.':
      '패널은 처음에 별도 로그인이 필요합니다. 로그인이 제한되면 기본 브라우저를 선택하세요.'):muse?
      '아이콘은 1초간 눌러 숨기고 + 위젯에서 다시 추가합니다. 숨겨도 Ctrl+J로 뮤즈를 열 수 있습니다.':
      '상단 업무비서 버튼 또는 Ctrl+J로 API 기반 업무 도구를 엽니다.';
  }
  function choose(){
    for(const opt of choices)opt.checked=opt.value===placement(selection());
    hint();
  }
  $('aiMuse').onchange=$('aiPersonal').onchange=$('aiGemini').onchange=choose;
  $('personalPanel').onchange=$('personalBrowser').onchange=hint;
  const badge=document.createElement('output');
  badge.id='aiBadge';toggle.append(badge);
  const meter=$('museMeter');
  function render(){
    const item=previous();
    const used=item?percent(item.used):null;
    const week=item?used+'%':'확인';
    const title=item?(item.manual?'직접 입력':'화면 확인')+' · '+labelTime(item.at):'사용량 미확인';
    const reset=item?.reset||'미확인 · 뮤즈 설정 → 일반 → 사용량을 열어 주세요.';
    const tooltip=item?'주간 사용률 '+week+'\n다음 초기화 · '+reset+'\n'+title:
      '주간 사용률 미확인 · 뮤즈 안에서 설정 → 일반 → 사용량을 열어 주세요.';
    const tone=n=>n===null?'unknown':n>=90?'high':n>=70?'mid':'low';
    meter.hidden=badge.hidden=!usesMuse();
    toggle.dataset.provider=provider();
    badge.textContent=week;
    badge.dataset.tone=tone(used);
    badge.title=tooltip;
    const gesture=placement()==='float'?' · 끌어서 이동 · 1초간 눌러 숨기기':'';
    toggle.title=usesMuse()?'뮤즈 업무비서 (Ctrl+J)'+gesture+'\n'+tooltip:
      usesWeb()?'Gemini 개인 계정 (Ctrl+J)'+(inBrowser()?' · 기본 브라우저':'')+gesture:'Gemini API 업무비서 (Ctrl+J)';
    toggle.setAttribute('aria-label',toggle.title);
    toggle.querySelector('b').textContent=usesMuse()?'M':'G';
    meter.title=tooltip+(item?' · 설정으로 이동':'');
    meter.textContent=item?'주간 '+week:'사용량 확인';
    meter.dataset.tone=tone(used);
    $('aiSample').textContent=item?week+' · '+title:title;
    $('aiSample').title=tooltip;
    $('aiSample').dataset.tone=tone(used);
  }
  function load(){
    $('aiMuse').checked=usesMuse();
    $('aiGemini').checked=provider()==='gemini';
    $('aiPersonal').checked=provider()==='personal';
    // Existing beta 4 users have already chosen the embedded profile.
    const mode=localStorage.getItem('personal.open')||(provider()==='personal'?'panel':'browser');
    $('personalBrowser').checked=mode==='browser';
    $('personalPanel').checked=mode!=='browser';
    choose();
    $('aiWeekly').value=previous()?.used??'';
    $('aiWeekly').dataset.dirty='';
    $('aiReset').value=previous()?.reset||'';
    render();
  }
  $('aiClear').onclick=()=>{$('aiWeekly').value='';$('aiReset').value='';$('aiWeekly').dataset.dirty='yes';$('aiSample').textContent='적용 시 삭제';};
  $('aiReset').oninput=()=>{$('aiWeekly').dataset.dirty='yes';};
  $('aiWeekly').oninput=()=>{$('aiWeekly').dataset.dirty='yes';};
  dashboardActions.refreshAiSettings=load;
  dashboardActions.validateAiSettings=()=>{
    if(!$('aiMuse').checked)return true;
    for(const field of [$('aiWeekly')])if(!field.checkValidity()){
      switchSpTab('assistant');$('aiManual').open=true;field.reportValidity();return false;
    }
    return true;
  };
  dashboardActions.commitAiSettings=()=>{
    const was=provider();
    const wasBrowser=inBrowser();
    const previousMode=placement(selection());
    localStorage.setItem('assistant.provider',selection());
    if(provider()==='personal')localStorage.setItem('personal.open',$('personalBrowser').checked?'browser':'panel');
    const mode=pane.querySelector('[name=museEntry]:checked')?.value||'float';
    if(usesWeb())savePlacement(mode);
    if(usesMuse()&&$('aiWeekly').dataset.dirty){
      if($('aiWeekly').value==='')localStorage.removeItem('muse.week');
      else record($('aiWeekly').valueAsNumber,true,$('aiReset').value.trim());
    }
    render();
    onChange(was!==provider()||wasBrowser!==inBrowser(),previousMode!==mode);
  };
  const guide=$('museGuide');
  function settings(){
    guide.hidden=true;
    $('quickSettings').click();switchSpTab('assistant');
  }
  $('museManual').onclick=()=>{
    settings();$('aiManual').open=true;$('aiWeekly').focus();
  };
  $('museGuideClose').onclick=()=>{guide.hidden=true;meter.focus();};
  badge.onclick=()=>{if(!previous()&&$('museDock').hidden)guide.hidden=false;};
  meter.onclick=()=>{
    if(previous())return settings();
    guide.hidden=!guide.hidden;
    if(!guide.hidden)void readUsage();
  };
  load();
  let until=0;
  const canRead=()=>usesMuse()&&(isShowing()||
    (Date.now()<until&&!toggle.hidden&&!document.hidden&&!$('settingsOverlay').classList.contains('sp-open')));
  tListen('muse-weekly',({payload})=>{
    if(canRead()&&Array.isArray(payload)&&valid(payload[0])&&typeof payload[1]==='string'){
      guide.hidden=true;
      const last=previous();
      const reset=payload[1]||(!last?.manual&&last?.used===payload[0]?last.reset:'');
      if(!last?.manual&&last?.used===payload[0]&&last.reset===reset&&Date.now()-last.at<60000)return;
      record(payload[0],false,reset);render();
    }
  }).catch(()=>{$('aiSample').textContent='직접 입력 가능';});
  let busy=false;
  async function readUsage(){
    if(busy||!canRead())return;
    busy=true;
    try{await tInvoke('muse_panel',{provider:'muse',action:'usage',area:null});}
    catch{meter.title='사용량을 읽지 못했습니다. 설정에서 직접 입력하세요.';}
    finally{busy=false;}
  }
  setInterval(readUsage,1500);
  setInterval(render,60000);
  // Keep checking the already loaded page briefly while a reply finishes behind the launcher.
  return minimized=>{
    until=minimized&&usesMuse()&&placement()!=='hidden'?Date.now()+60000:0;
    if(until)void readUsage();
  };
}
