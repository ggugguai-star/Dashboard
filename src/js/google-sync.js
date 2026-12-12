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
  if (!await isAuthenticated()) return;
  // 저장된 목록 ID 복원 또는 API 조회
  sessionState._gtasksListId = localStorage.getItem('gtasksListId') || null;
  if(!sessionState._gtasksListId){
    const res = await tasksGetDefaultList();
    if(res?.id){
      sessionState._gtasksListId = res.id;
      localStorage.setItem('gtasksListId', sessionState._gtasksListId);
    } else {
      _showTasksSyncBtn();
      return;
    }
  }
  _showTasksSyncBtn();
  if (!sessionState._widgetGridState) return;
  await syncGoogleTasks(true);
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

export async function syncGoogleTasks(silent){
  if (silent && isContentSyncPaused()) return;
  if(sessionState._gtasksSyncing) return;

  // _gtasksListId 없으면 재조회
  if(!sessionState._gtasksListId){
    const listRes = await tasksGetDefaultList();
    if(listRes?.id){
      sessionState._gtasksListId = listRes.id;
      localStorage.setItem('gtasksListId', sessionState._gtasksListId);
    } else {
      if(!silent){
        if(listRes?.error === 'tasks_auth_required' || listRes?.error === 'not_authenticated')
          showToast('⚠️ Tasks 권한 오류 (HTTP ' + (listRes?.status||'?') + '): ' + (listRes?.detail || '설정에서 Google을 재연결해 주세요.'), 6000);
        else
          showToast('❌ Google Tasks 오류: ' + (listRes?.error || '알 수 없는 오류'));
      }
      return;
    }
  }
  sessionState._gtasksSyncing = true;
  const syncBtns = document.querySelectorAll('.todo-sync-btn');
  syncBtns.forEach((b) => b.classList.add('syncing'));

  const todoWidgets = (sessionState._widgetGridState?.widgets || []).filter((w) => w.type === 'todo');
  if (!todoWidgets.length) {
    sessionState._gtasksSyncing = false;
    syncBtns.forEach((b) => b.classList.remove('syncing'));
    if (!silent) showToast('⚠️ 메모 · 할 일 위젯이 없어요');
    return;
  }
  const listIds = new Set(todoWidgets.map((w) => _todoWidgetListId(w)).filter(Boolean));
  if (!listIds.size) {
    sessionState._gtasksSyncing = false;
    syncBtns.forEach((b) => b.classList.remove('syncing'));
    if (!silent) showToast('❌ Google Tasks 목록을 찾을 수 없어요');
    return;
  }

  const tasksByList = new Map();
  for (const listId of listIds) {
    const result = await tasksListTasks(listId);
    if (result?.error) {
      sessionState._gtasksSyncing = false;
      syncBtns.forEach((b) => b.classList.remove('syncing'));
      if (result.error === 'tasks_auth_required') {
        if (!silent) showToast('⚠️ Google Tasks 권한이 없어요. Google을 재연결해 주세요.');
      } else if (!silent) {
        showToast('❌ 동기화 실패: ' + result.error);
      }
      return;
    }
    tasksByList.set(listId, (result.items || []).filter((t) => t.title && !t.deleted && !t.hidden));
  }

  for (const w of todoWidgets) {
    const listId = _todoWidgetListId(w);
    if (!listId) continue;
    const googleTasks = tasksByList.get(listId) || [];
    const gtMap = {};
    googleTasks.forEach((t) => { gtMap[t.id] = t; });
    if (!Array.isArray(w.items)) w.items = [];
    const toRemove = new Set();
    w.items.forEach((item) => {
      if (!item.taskId) return;
      const gt = gtMap[item.taskId];
      if (gt) {
        item.text = gt.title || item.text;
        item.done = gt.status === 'completed';
        delete gtMap[item.taskId];
      } else {
        toRemove.add(item.id);
      }
    });
    w.items = w.items.filter((t) => !toRemove.has(t.id));
    Object.values(gtMap).forEach((gt) => {
      w.items.push({
        id: 'gt_' + gt.id,
        text: gt.title,
        done: gt.status === 'completed',
        alarmDT: '',
        taskId: gt.id,
        taskListId: listId,
      });
    });
  }

  localStorage.setItem('gtasksLastSync', Date.now().toString());
  if (sessionState._widgetGridState) {
    await saveState(sessionState._widgetGridState);
    dashboardActions.renderAllTodoWidgets();
  }
  if (!silent) showToast('✅ Google Tasks 동기화 완료');
  sessionState._gtasksSyncing = false;
  syncBtns.forEach((b) => b.classList.remove('syncing'));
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

export function buildEventMap(items, calendarColorMap = {}) {
  const map = {};
  items.forEach(item => {
    if (item.status === 'cancelled') return;
    const start   = item.start?.dateTime || item.start?.date || '';
    const allDay  = !item.start?.dateTime;
    const dateKey = start.slice(0, 10);
    if (!dateKey) return;

    const timeStr = allDay ? '종일' : start.slice(11, 16);
    const calId = item._calendarId || '';
    const color = calendarColorMap[calId]
      || GCAL_COLOR_MAP[item.colorId]
      || GCAL_DEFAULT_COLOR;

    if (!map[dateKey]) map[dateKey] = [];
    map[dateKey].push({
      id:          item.id,
      t:           timeStr,
      title:       item.summary    || '(제목 없음)',
      color,
      calendarId:  calId,
      gcalLink:    item.htmlLink   || '',
      allDay,
      startDT:     item.start?.dateTime || item.start?.date || '',
      endDT:       item.end?.dateTime   || item.end?.date   || '',
      startTimeZone: item.start?.timeZone,
      endTimeZone:   item.end?.timeZone,
      location:    item.location    || '',
      description: item.description || '',
      colorId:     item.colorId     || '',
    });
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
