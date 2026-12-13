import {addWidget,saveState} from '../store.js';
import {sessionState} from './session.js';
import {getCalWidgetState} from './agenda.js';
import {_remountWidgetGridState} from './widget-manager.js';
import {localDate} from './planner.js';
import {snapshot,basicResult,relevantRows} from './assistant-core.js';
import {tInvoke} from './native-bridge.js';

const state=()=>sessionState._widgetGridState;
const pinned=w=>w.type==='sticky' && w.config?.briefing===true;
const el=id=>document.getElementById(id);
export function boardRows(){
  const widgets=state()?.widgets||[];
  const rows=snapshot(widgets,state()?.settings?.localEvents,id=>getCalWidgetState(id)?.events,
    id=>['Place','Temp','Label'].map(field=>el('localWx'+field+'_'+id)?.textContent).filter(Boolean).join(' '));
  for(const w of widgets.filter(w=>w.type==='drive'||w.type==='category')){
    const root=[...document.querySelectorAll('.widget-cell')].find(c=>c.dataset.widgetId===w.id);
    for(const name of root?.querySelectorAll('.db-lbl')||[]){
      if(name.textContent)rows.push({kind:'file',widgetId:w.id,source:w.title,title:name.textContent});
    }
  }
  return rows;
}
export function showWidget(id){
  const cell=[...document.querySelectorAll('.widget-cell')].find(c=>c.dataset.widgetId===id);
  if(!cell)return;
  cell.scrollIntoView({block:'nearest'});
  cell.classList.add('found');
  setTimeout(()=>cell.classList.remove('found'),1500);
}

export function updateBriefing(){
  const card=state()?.widgets.find(pinned);
  if(!card)return;
  const field=el('localSticky_'+card.id);
  if(!field)return;
  const day=localDate(new Date());
  const rows=relevantRows('brief',boardRows(),'',day);
  const text=basicResult({id:'brief',rows,day});
  field.readOnly=true;
  field.classList.add('as-pinned');
  field.setAttribute('aria-label','아침 브리핑');
  if(field.value!==text)field.value=text;
}

export function briefingId(){return state()?.widgets.find(pinned)?.id;}
export async function createCard(action,text='',mins=25) {
  const before=state();
  if(!before)throw Error('대시보드가 준비되지 않았습니다.');
  if(action==='pin'&&briefingId())return briefingId();
  if(action==='note'&&(!text.trim()||text.length>2000))throw Error('메모로 보관할 내용을 1~2,000자로 선택하세요.');
  if(document.querySelector('.todo-input:not(:placeholder-shown)') && [...document.querySelectorAll('.todo-input')].some(n=>n.value.trim()))
    throw Error('작성 중인 할 일을 먼저 저장하세요.');
  const next=addWidget(before,action==='timer'?'pomodoro':'sticky');
  const card=next.widgets.find(w=>!before.widgets.some(old=>old.id===w.id));
  if(!card)throw Error('위젯을 추가하지 못했습니다.');
  if(action==='pin'){card.config={briefing:true};card.title='아침 브리핑';}
  else if(action==='timer'){card.title='집중 시간';card.config.workMin=mins;card.config.breakMin=5;}
  else {card.title='업무 메모';card.text=text;}
  await saveState(next,{immediate:true});
  sessionState._widgetGridState=next;
  await _remountWidgetGridState();
  updateBriefing();
  if(action==='timer')el('localPomoStart_'+card.id)?.click();
  return card.id;
}

export async function fileFromDrop(path,onlyName) {
  const name=String(path).split(/[\\/]/).pop();
  if(onlyName)return {name};
  const stat=await tInvoke('plugin:fs|stat',{path});
  if(!stat||!Number.isFinite(stat.size)||stat.size>10485760||!stat.isFile)throw Error('10MB 이하의 파일을 직접 선택하세요.');
  const bytes=await tInvoke('plugin:fs|read_file',{path});
  return new File([new Uint8Array(bytes)],name);
}
