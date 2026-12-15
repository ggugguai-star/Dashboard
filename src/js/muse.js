import {icon} from './desktop.js';
import {openExternalUrl, tInvoke, tListen} from './native-bridge.js';
import {doSync} from './widget-mount.js';
import {dashboardActions,sessionState} from './session.js';
import {tools, toolById} from './assistant-core.js';
import {aiSettings} from './muse-settings.js';
import {launcher,placement,savePlacement,provider,usesMuse,usesWeb,webName,inBrowser} from './launcher.js';
import {renderIcon,GEMINI_ICON_MARKER} from './widget-icons.js';
import {fetchGoogleUserProfile} from '../google-api.js';
import {showToast} from './ui-utils.js';

const el = id => document.getElementById(id);
const dock = document.createElement('aside');
dock.id = 'museDock';
dock.setAttribute('aria-label','AI 업무비서');
dock.innerHTML = `
  <div id="museResize" role="separator" aria-label="뮤즈 너비" aria-orientation="vertical" tabindex="0"></div>
  <header>
    <button id="museHome" title="뮤즈 처음 화면">Muse</button>
    <button id="museMeter" type="button">사용량 확인</button>
    <button id="museSync" title="대시보드의 Google 자료 다시 불러오기">동기화</button>
    <button id="museRefresh" title="뮤즈 새로고침" aria-label="뮤즈 새로고침">↻</button>
    <button id="museWeb" title="브라우저에서 열기" aria-label="브라우저에서 열기"></button>
    <button id="museExpand" title="넓게 보기" aria-label="넓게 보기"></button>
    <button id="museClose" title="플로팅 아이콘으로 최소화" aria-label="뮤즈 최소화"></button>
  </header>
  <div id="museGuide" hidden>
    <span role="status">아래 뮤즈에서 설정 → 일반 → 사용량을 열어 주세요.</span>
    <button type="button" id="museManual">직접 입력</button>
    <button type="button" id="museGuideClose" aria-label="사용량 안내 닫기"></button>
  </div>
  <section id="museSurface" aria-label="개인용 Muse"><p role="status">뮤즈를 여는 중입니다…</p></section>
  <div class="muse-actions">
    <select id="museTask" aria-label="업무 선택"></select>
    <button id="musePrompt" title="선택한 업무의 요청 문구만 복사">문구 복사</button>
    <button id="museOld" title="기존 AI 업무 도구 열기">기존 도구</button>
  </div>
  <footer><span id="museStatus" aria-live="polite">위젯 내용은 자동 전송되지 않습니다.</span></footer>`;
el('dashboard').append(dock);
const toggle=el('quickAssistant');
toggle.title='Muse AI 업무비서 (Ctrl+J)';
toggle.setAttribute('aria-label',toggle.title);
toggle.setAttribute('aria-controls',dock.id);
toggle.classList.remove('tactile');
toggle.innerHTML='<svg class="muse-mark" viewBox="0 0 36 36" aria-hidden="true"><path d="M3 19c3-8 6-12 8-12s0 11-2 19C14 14 19 6 21 7c3 1-3 14-3 20C23 16 28 9 30 10s-3 9-3 13c0 3 3 2 6-2" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg><b aria-hidden="true">G</b><span>업무비서</span>';
const gemMark=document.createElement('i');
gemMark.className='personal-mark';
gemMark.setAttribute('aria-hidden','true');
renderIcon(gemMark,GEMINI_ICON_MARKER,36);
toggle.prepend(gemMark);
const plan=el('quickPlan');
plan.querySelector('span').textContent='일정 정리';
plan.title='Gemini API로 메모에서 일정과 할 일 정리';
plan.setAttribute('aria-label',plan.title);
const updateLauncher=launcher(toggle,el('dashboard'),plan,()=>opened?setOpen(false):dashboardActions.openMuse());
const picker=el('widgetTypePicker');
function addShortcut(id,key,radio,name){
  const button=document.createElement('button');
  button.id=id;
  button.type='button';
  button.className='widget-type-opt';
  button.innerHTML='<span class="widget-type-opt-icon"></span><span class="widget-type-opt-label"></span>';
  if(key==='muse')button.firstElementChild.append(toggle.querySelector('.muse-mark').cloneNode(true));
  else renderIcon(button.firstElementChild,GEMINI_ICON_MARKER,38);
  picker.querySelector('.widget-type-grid').append(button);
  button.onclick=()=>{
    el('widgetTypeCancel').click();
    if(provider()!==key){
      el('quickSettings').click();
      document.querySelector('.sp-tab[data-tab="assistant"]').click();
      el(radio).click();
      document.querySelector('[name=museEntry][value=float]').checked=true;
      return;
    }
    savePlacement('float');
    setOpen(false);
    dashboardActions.refreshAiSettings();
  };
  return ()=>{
    button.disabled=provider()===key&&placement()==='float';
    button.lastElementChild.textContent=name+(button.disabled?' · 추가됨':' 아이콘');
    button.title=provider()===key?name+' 플로팅 아이콘':'설정에서 '+name+' 개인 계정을 선택하고 적용하세요.';
  };
}
const updateMuse=addShortcut('addMuse','muse','aiMuse','뮤즈');
const updatePersonal=addShortcut('addPersonal','personal','aiPersonal','Gemini');
el('museGuideClose').append(icon('x'));
el('museExpand').append(icon('square'));
el('museWeb').append(icon('arrow-up-right'));
el('museClose').append(icon('minus'));
el('museSync').prepend(icon('list-checks'));
const surface=el('museSurface'), grip=el('museResize'), status=el('museStatus');
const overlay='dialog[open],.settings-overlay.sp-open,.ev-dialog-overlay.evd-open,.widget-type-picker.open,.widget-source-dialog.open,.cat-edit-popup.cep-open,.alarm-overlay.alarm-show,.tb-menu-overlay.open,.alarm-mini-popup.amp-open,#icpPopup[style*="display: block"],#renamePopup[style*="display: block"],.widget-grid-editing';
const museTip=status.textContent;
const tip=()=>usesMuse()?museTip:'로그인이 제한되면 Chrome을 이용하세요. 작업 후 동기화를 누르세요.';
const dockKey=()=>provider()==='personal'?'personal.dock.v2':'muse.dock.v2';
let opened=usesWeb()&&!inBrowser()&&localStorage.getItem(dockKey())==='open', expanded=false;
let preferred=Number(localStorage.getItem('muse.width'))||438;
let last='', running=false, pending=false, action='show', dragging=false;
function info(s){status.textContent=s;status.title=s;}
function updatePicker(){
  updateMuse();updatePersonal();
  const api=picker.querySelector('[data-widget-type=gemini] .widget-type-opt-label');
  if(api)api.textContent='Gemini API';
}
new MutationObserver(updatePicker).observe(el('widgetTypePicker'),{attributes:true,attributeFilter:['class']});
function layout(){
  if(dock.dataset.provider!==provider()){
    dock.dataset.provider=provider();
    dock.setAttribute('aria-label',webName()+' 개인 계정');
    grip.setAttribute('aria-label',webName()+' 너비');
    surface.setAttribute('aria-label',webName()+' 웹 앱');
    el('museHome').textContent=usesMuse()?'Muse':'Gemini';
    el('museHome').title=webName()+' 처음 화면';
    el('museGuide').hidden=true;
    el('museRefresh').title=webName()+' 새로고침';
    el('museRefresh').setAttribute('aria-label',el('museRefresh').title);
    const link=el('museWeb');
    link.title=usesMuse()?'브라우저에서 열기':'Chrome 전용 창에서 Gemini 열기';
    link.setAttribute('aria-label',link.title);
    link.replaceChildren(...(usesMuse()?[]:['Chrome']),icon('arrow-up-right'));
    surface.querySelector('p').textContent=webName()+' 연결 중…';
    info(tip());
  }
  const top=document.querySelector('.topbar').getBoundingClientRect().bottom;
  const wide=expanded || innerWidth<970;
  const max=Math.max(368,Math.min(innerWidth-530,760));
  const width=Math.min(max,Math.max(368,preferred));
  dock.style.top=(top+12)+'px';
  dock.style.width=wide?'auto':width+'px';
  dock.classList.toggle('wide',wide);
  dock.hidden=!opened;
  updateLauncher(usesWeb(),opened,!!document.querySelector(overlay));
  const close=el('museClose');
  close.title=placement()==='float'?'플로팅 아이콘으로 최소화':placement()==='top'?'상단 버튼으로 최소화':webName()+' 닫기 · Ctrl+J로 다시 열기';
  close.setAttribute('aria-label',close.title);
  if(!opened)el('museGuide').hidden=true;
  el('widgetGridRoot').style.marginRight=opened&&!wide?(width+16)+'px':'';
  if(usesWeb()&&!inBrowser())toggle.setAttribute('aria-expanded',String(opened));
  else toggle.removeAttribute('aria-expanded');
  grip.setAttribute('aria-valuemin','368');
  grip.setAttribute('aria-valuemax',String(max));
  grip.setAttribute('aria-valuenow',String(width));
  el('museExpand').hidden=innerWidth<970;
  el('museExpand').title=expanded?'옆으로 접기':'넓게 보기';
  el('museExpand').setAttribute('aria-label',el('museExpand').title);
  el('museExpand').replaceChildren(icon(expanded?'copy':'square'));
  queue();
}
function queue(next){
  if(typeof next==='string') action=next;
  if(pending)return;
  pending=true;
  requestAnimationFrame(flush);
}
// At most one native operation is in flight, even during a splitter drag.
async function flush(){
  pending=false;
  if(running){pending=true;return;}
  const r=surface.getBoundingClientRect();
  const covered=!!document.querySelector(overlay);
  updateLauncher(usesWeb(),opened,covered);
  const visible=opened && !dragging && !document.hidden && !covered && r.width>0 && r.height>0;
  const px=n=>Math.max(0,Math.round(n*devicePixelRatio));
  const area=visible?{x:px(r.left),y:px(r.top),width:px(r.width),height:px(r.height)}:null;
  const op=visible?action:'hide';
  action='show';
  const selected=usesWeb()?provider():'muse';
  const key=JSON.stringify([selected,area]);
  if(key===last && (op==='show'||op==='hide'))return;
  running=true;
  try{
    await tInvoke('muse_panel',{provider:selected,action:op,area});
    last=key;
    surface.querySelector('p').textContent=visible?'':'잠시 숨겼습니다.';
    if(op==='reload'||op==='home')info(tip());
  }catch(err){
    last='error';
    surface.querySelector('p').textContent=webName()+' 대화창을 열지 못했습니다. 새로고침하거나 브라우저에서 열어 주세요.';
    info(String(err).slice(0,120));
  }finally{
    running=false;
    if(pending){pending=false;queue();}
  }
}
function setOpen(value){
  const minimized=opened&&!value;
  opened=value;
  if(usesWeb())localStorage.setItem(dockKey(),value?'open':'mini');
  if(!opened)expanded=false;
  layout();
  checkAfterUse(minimized);
  if(!opened&&usesWeb()&&!toggle.hidden)toggle.focus({preventScroll:true});
}
const task=el('museTask');
let origin='';
for(const entry of tools)task.add(new Option(entry.title,entry.id));
function requestText(){
  const selected=toolById(task.value);
  const hint=selected.id==='brief'?'연결된 Google 캘린더와 Tasks에서 오늘 일정을 확인해 주세요. ':'';
  return hint+selected.instruction+' 접근할 수 없는 자료는 먼저 알려 주세요. 변경이나 발송은 확인을 받은 뒤에만 진행하세요.';
}
function updatePrompt(){
  el('musePrompt').title=requestText();
  info(task.selectedOptions[0].text+' · 문구를 복사해 '+webName()+'에 붙여넣으세요.');
}
task.onchange=()=>{origin='';updatePrompt();};
el('musePrompt').title=requestText();
el('musePrompt').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(requestText());
    info('요청 문구만 복사했습니다. '+webName()+' 입력란에 Ctrl+V로 붙여넣으세요.');
  }catch{info('복사할 수 없습니다. 브라우저의 클립보드 권한을 확인하세요.');}
};
el('museOld').onclick=()=>dashboardActions.classicAssistant?.(task.value,origin);
let launching=false;
async function launchPersonal(){
  if(launching)return;
  launching=true;
  try{
    // Use the same system browser as Dashboard OAuth. The account hint is not a credential.
    const target=new URL('https://gemini.google.com/app?hl=ko');
    const profile=sessionState._googleProfileCache||await fetchGoogleUserProfile().catch(()=>null);
    if(!inBrowser())return;
    let link=target;
    if(profile?.email){
      link=new URL('https://accounts.google.com/AccountChooser');
      link.searchParams.set('Email',profile.email);
      link.searchParams.set('continue',target.href);
    }
    await tInvoke('plugin:shell|open',{path:link.href});
    showToast('Gemini 작업 후 ☰ → 동기화로 변경 내용을 불러오세요.',3600);
  }catch{
    showToast('기본 브라우저를 열지 못했습니다. 설정 → AI 비서에서 대시보드 안에서 열기를 선택하세요.',5500);
  }finally{launching=false;}
}
dashboardActions.openMuse=(tool,wid)=>{
  if(inBrowser())return launchPersonal();
  if(!usesWeb()){
    dashboardActions.classicAssistant?.(tool,wid,true);
    return;
  }
  if(toolById(tool)){task.value=tool;origin=wid||'';updatePrompt();}
  setOpen(true);
  queue('focus');
};
el('museClose').onclick=()=>setOpen(false);
el('museExpand').onclick=()=>{expanded=!expanded;layout();};
el('museHome').onclick=()=>queue('home');
el('museRefresh').onclick=()=>queue('reload');
el('museWeb').onclick=async()=>{
  if(usesMuse())return openExternalUrl('https://muse.ai/');
  try{
    await tInvoke('muse_panel',{provider:'personal',action:'chrome',area:null});
    info('Chrome에서 같은 Google 계정을 사용하세요. 작업 후 동기화를 누르세요.');
  }catch{
    info('Chrome을 열 수 없어 기본 브라우저로 연결합니다.');
    await openExternalUrl('https://gemini.google.com/app?hl=ko');
  }
};
el('museSync').onclick=async()=>{
  const btn=el('museSync');
  btn.disabled=true;
  try{await doSync(); info(el('toast').textContent.trim()||tip());}
  catch{info('대시보드 Google 연결을 확인하세요.');}
  finally{btn.disabled=false;}
};
grip.onpointerdown=e=>{
  if(e.button!==0)return;
  grip.setPointerCapture(e.pointerId); dragging=true; queue();
};
function resizeToWidth(value){
  preferred=Math.max(368,Math.min(innerWidth-530,760,value));
  layout();
}
grip.onpointermove=e=>{if(dragging)resizeToWidth(innerWidth-e.clientX-12);};
grip.onlostpointercapture=()=>{
  dragging=false;localStorage.setItem('muse.width',String(preferred));queue();
};
grip.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
  e.preventDefault();
  resizeToWidth(Number(grip.getAttribute('aria-valuenow'))+(e.key==='ArrowLeft'?24:-24));
  localStorage.setItem('muse.width',String(preferred));
};
window.addEventListener('resize',layout);
document.addEventListener('visibilitychange',queue);
new ResizeObserver(queue).observe(surface);
const observer=new MutationObserver(()=>queue());
for(const node of document.querySelectorAll('dialog,#dashboard,#settingsOverlay,.ev-dialog-overlay,.widget-type-picker,.widget-source-dialog,#catEditPopup,#alarmOverlay,#tbMenuOverlay,#alarmMiniPopup,#icpPopup,#renamePopup')){
  observer.observe(node,{attributes:true,attributeFilter:['open','style','class']});
}
tListen('muse-blocked',()=>info(usesMuse()?'외부 연결이 필요하면 ↗ 버튼으로 브라우저에서 뮤즈를 여세요.':'이 링크는 내장 창에서 열 수 없습니다. Chrome을 이용하세요.')).catch(()=>info('외부 연결 안내를 받을 수 없습니다.'));
const checkAfterUse=aiSettings(toggle,(providerChanged,moved)=>{
  if(moved)setOpen(false);
  else if(providerChanged)setOpen(usesWeb()&&!inBrowser()&&placement()!=='hidden');
  else layout();
},
  ()=>opened&&!dragging&&!document.hidden&&!document.querySelector(overlay)&&last!=='error');
layout();
