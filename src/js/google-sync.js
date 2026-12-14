import { isContentSyncPaused } from "../widget-grid.js";
import { dashboardActions, sessionState } from "./session.js";
import { isAuthenticated } from "../token-store.js";
import { fetchGoogleUserProfile, tasksGetDefaultList, tasksListTasks } from "../google-api.js";
import { saveState } from "../store.js";
import { _escapeHtml, p, showToast } from "./ui-utils.js";
import { getAuthStatus } from "./native-services.js";
import { _gcalCache } from "./calendar-cache.js";

export function initDashboard(){
  startClock();
  dashboardActions.setupTauriFileDrop().catch(e => console.warn('[TauriFileDrop]', e));
  dashboardActions._bindTopbarMenuOnce();
  checkGoogleAuth();      // 인증 상태 확인 → 자동 동기화 + Drive 이미지
  dashboardActions.startAlarmWatcher();    // 알림 워처 시작
  dashboardActions._bindBackupUiOnce();
  void dashboardActions.initWidgetGrid();
}

/* applySettings 이후 Drive 이미지 재로드 (폴더 ID가 바뀔 수 있으므로) */
export function reloadDriveImages(){
  if (isContentSyncPaused() || !sessionState._widgetGridState) return;
  void dashboardActions.syncAllDriveWidgets();
  void dashboardActions.syncAllGWorkspaceWidgetsAll();
}

/* ── Google 인증 상태 확인 + 자동 동기화 ── */
export async function checkGoogleAuth(){
  const status = await getAuthStatus();
  updateGoogleChip(status.authenticated);
  if (status.authenticated) {
    syncCalendarSilent();
    reloadDriveImages();
    _showTasksSyncBtn();
  }
}

/* ════════════════════════════════════════
   Google Tasks 연동
════════════════════════════════════════ */
export async function initGoogleTasksSync(){
  const session = _gcalCache;
  if (!await isAuthenticated() || session !== _gcalCache) return;
  sessionState._gtasksListId = localStorage.getItem('gtasksListId') || null;
  _showTasksSyncBtn();
  if (sessionState._widgetGridState) await syncGoogleTasks(true);
}

function _showTasksSyncBtn(){
  document.querySelectorAll('.todo-sync-btn').forEach((btn) => {
    btn.style.display = '';
    btn.title = 'Google Tasks 동기화';
  });
}

export function _todoWidgetListId(widget){
  const src = widget?.source || {};
  return src.taskListId || src.tasksListId || sessionState._gtasksListId || null;
}

// 목록을 바꿀 때 이 PC 전용 알림과 꾸미기만 목록별로 보존한다.
export function mergeTaskList(widget, listId, tasks) {
  const incoming = new Map(tasks.filter(t => t.id && t.title && !t.deleted && !t.hidden).map(t => [t.id,t]));
  const items = [];
  const meta = widget.taskMeta ??= {};
  for (const item of widget.items || []) {
    if (!item.taskId) { items.push(item); continue; }
    const priorList = item.taskListId || listId;
    const key = JSON.stringify([priorList,item.taskId]);
    if (priorList !== listId) {
      if (item.alarmDT || item.sticker || item.completedAt) {
        meta[key] = {alarmDT:item.alarmDT, sticker:item.sticker, completedAt:item.completedAt};
      }
      else delete meta[key];
      continue;
    }
    if (incoming.has(item.taskId)) {
      items.push(merge(item,incoming.get(item.taskId)));
      incoming.delete(item.taskId);
    }
  }
  function merge(item, task) {
    const done = task.status === 'completed';
    return {...item, text:task.title, done, taskId:task.id, taskListId:listId,
      completedAt:done ? (task.completed || item.completedAt || '') : '', due:task.due?.slice(0,10) || ''};
  }
  for (const task of incoming.values()) {
    const key = JSON.stringify([listId,task.id]);
    items.push(merge({id:'gt_' + task.id, alarmDT:'', ...meta[key]},task));
    delete meta[key];
  }
  widget.items = items;
  if (!Object.keys(meta).length) delete widget.taskMeta;
}

async function defaultTaskList(session) {
  const result = await tasksGetDefaultList();
  if (session !== _gcalCache || !result.id) return null;
  sessionState._gtasksListId = result.id;
  localStorage.setItem('gtasksListId',result.id);
  return result.id;
}

export async function readTaskSource(widget) {
  const session = _gcalCache;
  let listId = _todoWidgetListId(widget);
  if (!listId) {
    listId = await defaultTaskList(session);
    if (!listId) return false;
  }
  const result = await tasksListTasks(listId);
  if (session !== _gcalCache || result.error) return false;
  mergeTaskList(widget,listId,result.items);
  return true;
}

export async function syncGoogleTasks(silent){
  if ((silent && isContentSyncPaused()) || sessionState._gtasksSyncing) return false;
  const state = sessionState._widgetGridState;
  const widgets = state?.widgets?.filter(w => w.type === 'todo') || [];
  if (!widgets.length) return true;
  const session = _gcalCache;
  const syncBtns = document.querySelectorAll('.todo-sync-btn');
  const fail = () => {
    if (!silent) showToast('Google Tasks 동기화에 실패했어요. 연결과 권한을 확인하세요.',6000);
    return false;
  };
  sessionState._gtasksSyncing = true;
  syncBtns.forEach(b => b.classList.add('syncing'));
  try {
    if (widgets.some(w => !_todoWidgetListId(w))) {
      if (!await defaultTaskList(session)) return fail();
    }
    const lists = new Map();
    for (const id of new Set(widgets.map(_todoWidgetListId))) {
      const result = await tasksListTasks(id);
      if (session !== _gcalCache || result.error || state !== sessionState._widgetGridState) return fail();
      lists.set(id,result.items);
    }
    for (const w of widgets) {
      const id = _todoWidgetListId(w);
      if (!lists.has(id)) return fail();
      mergeTaskList(w,id,lists.get(id));
    }
    await saveState(state, {immediate:true});
    if (session !== _gcalCache) return false;
    localStorage.setItem('gtasksLastSync', Date.now().toString());
    dashboardActions.renderAllTodoWidgets();
    if (!silent) showToast('✅ Google Tasks 동기화 완료');
    return true;
  } catch {
    return fail();
  } finally {
    sessionState._gtasksSyncing = false;
    syncBtns.forEach(b => b.classList.remove('syncing'));
  }
}

export async function syncCalendarSilent(){
  if (isContentSyncPaused()) return;
  if (!await isAuthenticated()) return;
  await dashboardActions.syncAllCalendarWidgets();
}

export async function updateGoogleChip(authenticated) {
  const userEl = document.getElementById('tbGoogleUser');
  const avatar = document.getElementById('tbUserAvatar');
  const fallback = document.getElementById('tbUserFallback');
  const label = document.getElementById('tbUserLabel');
  if (!userEl || !label) return;

  if (!authenticated) {
    sessionState._googleProfileCache = null;
    dashboardActions.syncAlbums?.();
    userEl.classList.add('is-offline');
    userEl.title = 'Google 미연결 — 설정에서 연결하세요';
    if (avatar) {
      avatar.classList.add('is-hidden');
      avatar.removeAttribute('src');
    }
    if (fallback) {
      fallback.classList.remove('is-hidden');
      fallback.textContent = 'G';
    }
    label.textContent = 'Google 미연결';
    return;
  }

  userEl.classList.remove('is-offline');
  if (!sessionState._googleProfileCache) {
    const cache = _gcalCache;
    const profile = await fetchGoogleUserProfile();
    if (cache !== _gcalCache || userEl.classList.contains('is-offline')) return;
    sessionState._googleProfileCache = profile;
    dashboardActions.syncAlbums?.();
  }
  const profile = sessionState._googleProfileCache;
  const display = profile?.name || profile?.email || 'Google 연결됨';
  label.textContent = display;
  userEl.title = profile?.email || display;

  if (profile?.picture && avatar) {
    avatar.src = profile.picture;
    avatar.classList.remove('is-hidden');
    if (fallback) fallback.classList.add('is-hidden');
  } else {
    const initial = (profile?.name || profile?.email || 'G').charAt(0).toUpperCase();
    if (avatar) {
      avatar.classList.add('is-hidden');
      avatar.removeAttribute('src');
    }
    if (fallback) {
      fallback.classList.remove('is-hidden');
      fallback.textContent = initial;
    }
  }
}

/* ── Google Calendar 이벤트 → 날짜별 맵으로 변환 ── */
// Google Calendar colorId → 화면 색상
const GCAL_COLOR_MAP = {
  '1':'#c084fc','2':'#6ee7b7','3':'#60a5fa','4':'#f472b6',
  '5':'#fbbf24','6':'#fb923c','7':'#2dd4bf','8':'#818cf8',
  '9':'#4ade80','10':'#f87171','11':'#94a3b8',
};
const GCAL_DEFAULT_COLOR = '#93c5fd';
export function syncGcalToWindow() { window.gcalEvents = sessionState.gcalEvents; }
export function setGcalEvents(map) { sessionState.gcalEvents = map || {}; syncGcalToWindow(); }

// 캐시나 다른 시간대의 응답도 날짜별로 나누기 전에 기기 시간으로 변환한다.
// 종일 일정의 YYYY-MM-DD는 고정된 달력 날짜이므로 변환하지 않는다.
function calendarWallTime(value) {
  if (!value || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return value;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return '';
  const minutes = -instant.getTimezoneOffset();
  const sign = minutes < 0 ? '-' : '+';
  const offset = sign + p(Math.floor(Math.abs(minutes) / 60)) + ':' + p(Math.abs(minutes) % 60);
  const local = new Date(instant.getTime() + minutes * 60000).toISOString();
  return local.replace(/(?:\.000)?Z$/, offset);
}

// 일정에 명시된 해외 시간대는 편집용으로 보존한다. UTC 응답의 Z는 시각의
// 전송 표기이므로 별도 시간대가 없으면 기기 시각으로 편집한다.
function calendarEditRange(item, displayZone, start, end) {
  function original(point, local) {
    const value = point?.dateTime;
    const zone = point?.timeZone;
    if (!value || !local) return { value: local, zone: displayZone };
    if (zone && zone !== displayZone && !/^(?:Etc\/)?(?:UTC|GMT)$/i.test(zone)) {
      try {
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone:zone, hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit',
          hour:'2-digit', minute:'2-digit', second:'2-digit',
        }).formatToParts(new Date(local));
        const fields = Object.fromEntries(parts.map(p => [p.type,p.value]));
        return { value:fields.year+'-'+fields.month+'-'+fields.day+'T'+fields.hour+':'+fields.minute+':'+fields.second, zone, label:zone };
      } catch { return { value:local, zone:displayZone }; }
    }
    const offset = value.match(/[+-]\d\d:\d\d$/)?.[0];
    if (!zone && offset && !/^[+-]00:00$/.test(offset) && !local.endsWith(offset)) {
      return { value, label:'UTC'+offset };
    }
    return { value:local, zone:displayZone };
  }
  const a = original(item.start,start);
  const b = original(item.end,end);
  if (!a.label && !b.label) return;
  return {
    startDT:a.value, endDT:b.value, startTimeZone:a.zone, endTimeZone:b.zone,
    label:[...new Set([a.label || displayZone,b.label || displayZone])].join(' → '),
  };
}

export function buildEventMap(items, calendarColorMap = {}, from, until) {
  const utcDay = date => Date.UTC(date.getFullYear(),date.getMonth(),date.getDate());
  const displayZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lower = from ? utcDay(from) : -Infinity;
  const upper = until ? utcDay(until) : Infinity;
  const map = {};
  items.forEach(item => {
    if (item.status === 'cancelled') return;
    const allDay  = !item.start?.dateTime;
    const start = allDay ? item.start?.date || '' : calendarWallTime(item.start.dateTime);
    const end = allDay ? item.end?.date || '' : calendarWallTime(item.end?.dateTime) || '';
    const dateKey = start.slice(0, 10);
    if (!dateKey) return;

    const timeStr = allDay ? '종일' : start.slice(11, 16);
    const calId = item._calendarId || '';
    const color = calendarColorMap[calId]
      || GCAL_COLOR_MAP[item.colorId]
      || GCAL_DEFAULT_COLOR;

    const entry = {
      id:          item.id,
      t:           timeStr,
      title:       item.summary    || '(제목 없음)',
      color,
      calendarId:  calId,
      gcalLink:    item.htmlLink   || '',
      allDay,
      startDT:     start,
      endDT:       end,
      startTimeZone: allDay ? undefined : displayZone,
      endTimeZone:   allDay ? undefined : displayZone,
      editRange: allDay ? undefined : calendarEditRange(item, displayZone, start, end),
      location:    item.location    || '',
      description: item.description || '',
      colorId:     item.colorId     || '',
    };
    // 종일 일정의 종료일과 시간 일정의 정확한 종료 자정은 포함하지 않는다.
    const day = 86400000;
    const startDay = Date.parse(dateKey);
    const endDay = Date.parse(entry.endDT.slice(0,10));
    const endsAtMidnight = /^T00:00(?::00(?:\.0+)?)?(?:Z|[+-]|$)/.test(entry.endDT.slice(10));
    const exclusive = Number.isFinite(endDay) ? endDay + (allDay || endsAtMidnight ? 0 : day) : startDay + day;
    const stop = Math.min(upper, Math.max(startDay + day,exclusive));
    for (let dt = Math.max(startDay,lower); dt < stop; dt += day) {
      const key = new Date(dt).toISOString().slice(0,10);
      (map[key] ??= []).push(entry);
    }
  });
  return map;
}

/* 시계 */
function startClock(){
  const days=['일','월','화','수','목','금','토'];
  function tick(){
    const n=new Date();
    document.getElementById('tbDate').textContent=
      `${n.getFullYear()}.${p(n.getMonth()+1)}.${p(n.getDate())} (${days[n.getDay()]})  ${p(n.getHours())}:${p(n.getMinutes())}`;
  }
  tick(); setInterval(tick, 10000);
}
export function buildCalendar(){
  const n=new Date(); sessionState.CY=n.getFullYear(); sessionState.CM=n.getMonth(); sessionState.CS=n.getDate();
  renderCal();
}
export function calMove(d){
  sessionState.CM+=d;
  if(sessionState.CM<0){sessionState.CM=11;sessionState.CY--;}
  if(sessionState.CM>11){sessionState.CM=0;sessionState.CY++;}
  renderCal();
}
export function calReset(){ const n=new Date(); sessionState.CY=n.getFullYear(); sessionState.CM=n.getMonth(); sessionState.CS=n.getDate(); renderCal(); }

export function renderCal(){
  const titleEl = document.getElementById('calTitle2');
  const grid = document.getElementById('calDates');
  if (!titleEl || !grid) return;
  titleEl.textContent=`${sessionState.CY}년 ${sessionState.CM+1}월`;
  grid.innerHTML='';
  const today=new Date();
  const first=new Date(sessionState.CY,sessionState.CM,1).getDay();
  const dim  =new Date(sessionState.CY,sessionState.CM+1,0).getDate();
  const prev =new Date(sessionState.CY,sessionState.CM,0).getDate();

  for(let i=first-1;i>=0;i--){
    const el=document.createElement('div'); el.className='cday other'; el.textContent=prev-i; grid.appendChild(el);
  }
  for(let d=1;d<=dim;d++){
    const el=document.createElement('div'); el.className='cday';
    const dow=new Date(sessionState.CY,sessionState.CM,d).getDay();
    if(dow===0) el.classList.add('sun');
    if(dow===6) el.classList.add('sat');
    el.textContent=d;
    const isToday=d===today.getDate()&&sessionState.CM===today.getMonth()&&sessionState.CY===today.getFullYear();
    if(isToday) el.classList.add('today');
    if(d===sessionState.CS) el.classList.add('sel');
    const key=`${sessionState.CY}-${p(sessionState.CM+1)}-${p(d)}`;
    if(sessionState.gcalEvents[key]?.length) el.classList.add('ev');
    el.onclick=()=>{ sessionState.CS=d; renderCal(); renderCalEvents(d); };
    grid.appendChild(el);
  }
  const total=first+dim; const rem=total%7===0?0:7-(total%7);
  for(let d=1;d<=rem;d++){ const el=document.createElement('div'); el.className='cday other'; el.textContent=d; grid.appendChild(el); }
  renderCalEvents(sessionState.CS);
}

export function renderCalEvents(day){
  const box=document.getElementById('calEvBox'); box.innerHTML='';
  const key=`${sessionState.CY}-${p(sessionState.CM+1)}-${p(day)}`;
  const evs=sessionState.gcalEvents[key]||[];

  if(!evs.length){
    const e=document.createElement('div');
    e.style.cssText='font-size:11.5px;color:var(--text4);padding:4px 4px;';
    e.textContent=`${sessionState.CM+1}/${day} — 일정 없음`;
    box.appendChild(e);
  } else {
    // 시간순 정렬 (종일 → 뒤로)
    const sorted = [...evs].sort((a,b) => {
      if(a.t==='종일') return 1; if(b.t==='종일') return -1;
      return a.t.localeCompare(b.t);
    });
    sorted.forEach(ev=>{
      const e=document.createElement('div'); e.className='cev';
      e.innerHTML=`<div class="cev-dot" style="background:${ev.color}"></div>`+
                  `<span class="cev-time">${_escapeHtml(ev.t)}</span>`+
                  `<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px">${_escapeHtml(ev.title)}</span>`;
      e.style.cursor='pointer';
      // 좌클릭 → 수정 다이얼로그 열기
      e.onclick=()=>{
        const dateStr = ev.startDT?.slice(0,10) || '';
        const [y,m,d] = dateStr ? dateStr.split('-').map(Number) : [sessionState.CY, sessionState.CM+1, sessionState.CS];
        dashboardActions.openEvDialog(y, m-1, d, ev);
      };
      // 우클릭 → 수정/삭제 메뉴
      e.oncontextmenu=(evt)=>{
        evt.preventDefault();
        dashboardActions.openCevCtx(evt.clientX, evt.clientY, ev);
      };
      box.appendChild(e);
    });
  }

  // 일정 추가 버튼 → 커스텀 다이얼로그 오픈
  const add=document.createElement('div'); add.className='cal-add-btn';
  add.textContent=`+ ${sessionState.CM+1}/${day} 일정 추가`;
  add.onclick=()=>{ dashboardActions.openEvDialog(sessionState.CY, sessionState.CM, day); };
  box.appendChild(add);
}
