import { dashboardActions, sessionState } from "./session.js";
import { icon as desktopIcon } from "./desktop.js";
import { tasksCreateTask, tasksDeleteTask, tasksPatchTask } from "../google-api.js";
import { saveState } from "../store.js";
import { showToast } from "./ui-utils.js";
import { parseLocalDateTime, setAmpDt, setEvAlarmDT, updateDtChipPair } from "./event-dialog.js";
import { saveLegacyAppData } from "./account.js";
import { renderTodoListForWidget } from "./agenda.js";
import { focusWindow, getAuthStatus, googleAuthStart } from "./native-services.js";
import { syncCalendarSilent, updateGoogleChip } from "./google-sync.js";

var _alarmMiniTarget = null;
var _alarmMiniWidgetId = null;
var _alarmQueue = [];
var _alarmShowing = false;

function renderTodoList(){
  const list = document.getElementById('todoList');
  if(!list) return;
  list.innerHTML = '';
  if(!sessionState.todoItems.length){
    const empty = document.createElement('div');
    empty.className = 'todo-empty';
    empty.append(desktopIcon('list-checks'), '오늘 할 일을 아래에 적어 보세요');
    list.appendChild(empty);
    saveLegacyAppData();
    return;
  }
  sessionState.todoItems.forEach(item => {
    const el = document.createElement('div');
    el.className = 'todo-item' + (item.done ? ' done' : '');

    const chk = document.createElement('div');
    chk.className = 'todo-chk';
    chk.title = item.done ? '완료 취소' : '완료 표시';
    chk.onclick = () => toggleTodoItem(item.id);

    const txt = document.createElement('div');
    txt.className = 'todo-txt';
    txt.textContent = item.text;

    const bell = document.createElement('button');
    bell.className = 'todo-bell' + (item.alarmDT ? ' bell-on' : '');
    bell.title = item.alarmDT ? '알림 설정됨 — 클릭해서 변경' : '알림 설정';
    bell.innerHTML = '🔔';
    bell.onclick = e => { e.stopPropagation(); openAlarmMiniPopup(item.id, bell); };

    // Google Tasks 배지
    const badge = document.createElement('div');
    badge.className = 'gtask-badge' + (item.taskId ? ' badge-on' : '');
    badge.title = item.taskId ? 'Google Tasks 연동됨' : '';
    badge.textContent = 'G';
    badge.style.display = item.taskId ? '' : 'none';

    const del = document.createElement('button');
    del.className = 'todo-del';
    del.title = '삭제';
    del.innerHTML = '×';
    del.onclick = e => { e.stopPropagation(); deleteTodoItem(item.id); };

    el.appendChild(chk);
    el.appendChild(txt);
    el.appendChild(badge);
    el.appendChild(bell);
    el.appendChild(del);
    list.appendChild(el);
  });
  saveLegacyAppData();
}

export async function addTodoItem(){
  const inp = document.getElementById('todoInput');
  if(!inp) return;
  const text = inp.value.trim();
  if(!text){
    inp.style.animation = 'shake .35s ease';
    setTimeout(() => inp.style.animation = '', 400);
    return;
  }
  const newItem = { id: Date.now(), text, done: false, alarmDT: '' };
  sessionState.todoItems.push(newItem);
  inp.value = '';
  inp.focus();
  renderTodoList();
  // Google Tasks 연동 중이면 새 항목도 Google Tasks에 추가
  if(sessionState._gtasksListId){
    const result = await tasksCreateTask(sessionState._gtasksListId, { title: text });
    if(result?.id){
      newItem.taskId    = result.id;
      newItem.taskListId = sessionState._gtasksListId;
      renderTodoList(); // 배지 표시 갱신
    }
  }
}

function toggleTodoItem(id){
  const item = sessionState.todoItems.find(t => t.id === id);
  if(!item) return;
  item.done = !item.done;
  renderTodoList();
  // Google Tasks 연동 항목이면 상태 동기화
  if(item.taskId && item.taskListId){
    tasksPatchTask(item.taskListId, item.taskId, {
      status: item.done ? 'completed' : 'needsAction',
    }).catch(()=>{});
  }
}

function deleteTodoItem(id){
  const idx = sessionState.todoItems.findIndex(t => t.id === id);
  if(idx < 0) return;
  const item = sessionState.todoItems[idx];
  // Google Tasks 연동 항목이면 원격 삭제
  if(item.taskId && item.taskListId){
    tasksDeleteTask(item.taskListId, item.taskId).catch(()=>{});
  }
  sessionState.todoItems.splice(idx, 1);
  renderTodoList();
  showToast('🗑 항목 삭제됨');
}

export function clearDoneTodos(){
  const removed = sessionState.todoItems.filter(t => t.done).length;
  sessionState.todoItems = sessionState.todoItems.filter(t => !t.done);
  renderTodoList();
  if(removed > 0) showToast(`✅ 완료된 ${removed}개 항목 삭제됨`);
  else showToast('완료된 항목이 없어요');
}

/* ════════════════════════════════════════
   알림(Alarm) 시스템
════════════════════════════════════════ */

/* calAlarms localStorage 저장 */
export function saveCalAlarms(){
  try { localStorage.setItem('calAlarms', JSON.stringify(sessionState.calAlarms)); } catch(e){}
  if (sessionState._widgetGridState) {
    sessionState._widgetGridState.settings.calAlarms = {...sessionState.calAlarms};
    void saveState(sessionState._widgetGridState, {immediate:true}).catch(() => showToast('알림을 저장하지 못했습니다.'));
  }
}

let _alarmWatchTimer = null;

/* 알림 워처 시작 — initDashboard()에서 호출 (앱이 켜져 있는 동안만 동작) */
export function startAlarmWatcher(){
  if (_alarmWatchTimer) clearInterval(_alarmWatchTimer);
  checkAlarms();
  _alarmWatchTimer = setInterval(checkAlarms, 10000);
}

/* 알림 발화 여부 체크 — 로컬 투두·캘린더 일정 알림 (Google 서버 푸시 아님) */
function checkAlarms(){
  const now = Date.now();
  const STALE = 5 * 60 * 1000;

  let todoDirty = false;
  sessionState.todoItems.forEach(item => {
    if (!item.alarmDT) return;
    const t = parseLocalDateTime(item.alarmDT);
    if (!Number.isFinite(t)) return;
    if (now >= t) {
      if (now - t < STALE) queueAlarmNotif({ type: 'todo', label: item.text, dt: item.alarmDT });
      item.alarmDT = '';
      todoDirty = true;
    }
  });
  if (todoDirty) { saveLegacyAppData(); renderTodoList(); }

  let widgetDirty = false;
  const dirtyWidgetIds = new Set();
  for (const w of (sessionState._widgetGridState?.widgets || []).filter((x) => x.type === 'todo')) {
    for (const item of (w.items || [])) {
      if (!item.alarmDT) continue;
      const t = parseLocalDateTime(item.alarmDT);
      if (!Number.isFinite(t)) continue;
      if (now >= t) {
        if (now - t < STALE) queueAlarmNotif({ type: 'todo', label: item.text, dt: item.alarmDT });
        item.alarmDT = '';
        widgetDirty = true;
        dirtyWidgetIds.add(w.id);
      }
    }
  }
  if (widgetDirty) {
    void saveState(sessionState._widgetGridState);
    dirtyWidgetIds.forEach((wid) => renderTodoListForWidget(wid));
  }

  let calDirty = false;
  Object.entries(sessionState.calAlarms).forEach(([evId, al]) => {
    const t = parseLocalDateTime(al.alarmDT);
    if (!Number.isFinite(t)) { delete sessionState.calAlarms[evId]; calDirty = true; return; }
    if (now >= t) {
      if (now - t < STALE) queueAlarmNotif({ type: 'cal', label: al.title, dt: al.alarmDT });
      delete sessionState.calAlarms[evId];
      calDirty = true;
    }
  });
  if (calDirty) saveCalAlarms();
}

export function queueAlarmNotif(alarm){
  _alarmQueue.push(alarm);
  if(!_alarmShowing) showNextAlarm();
}

function showNextAlarm(){
  if(!_alarmQueue.length){ _alarmShowing = false; return; }
  _alarmShowing = true;
  const alarm = _alarmQueue.shift();

  const isCalendar = alarm.type === 'cal';
  document.getElementById('alarmBellIcon').textContent  = isCalendar ? '📅' : '🔔';
  document.getElementById('alarmCardType').textContent  = isCalendar ? '📅 일정 알림' : '✅ 할 일 알림';
  document.getElementById('alarmCardTitle').textContent = alarm.label;

  try {
    const d = new Date(alarm.dt);
    document.getElementById('alarmCardTime').textContent =
      d.toLocaleString('ko-KR', { month:'long', day:'numeric', hour:'2-digit', minute:'2-digit' });
  } catch(e){
    document.getElementById('alarmCardTime').textContent = alarm.dt;
  }

  document.getElementById('alarmOverlay').classList.add('alarm-show');
  focusWindow();
}

export function dismissAlarmNotif(){
  document.getElementById('alarmOverlay').classList.remove('alarm-show');
  _alarmShowing = false;
  setTimeout(showNextAlarm, 360);
}

/** CDP/QA: 알람 오버레이 + focusWindow 동작 확인용 */
export function triggerTestAlarmForQA(){
  queueAlarmNotif({
    type: 'todo',
    label: 'P2 알람 테스트',
    dt: new Date().toISOString(),
  });
}

function _findAlarmTodoItem(todoId){
  if (_alarmMiniWidgetId) {
    const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === _alarmMiniWidgetId);
    return w?.items?.find((t) => t.id === todoId) || null;
  }
  return sessionState.todoItems.find((t) => t.id === todoId) || null;
}

/* ── 투두 알림 미니 팝업 ── */
export function openAlarmMiniPopup(todoId, btnEl, widgetId){
  _alarmMiniTarget = todoId;
  _alarmMiniWidgetId = widgetId || null;
  const item = _findAlarmTodoItem(todoId);
  if(!item) return;

  document.getElementById('ampItemText').textContent = item.text;

  if(item.alarmDT){
    setAmpDt(item.alarmDT.slice(0,16));
  } else {
    const _d = new Date(Date.now()+15*60_000);
    const _p  = n => String(n).padStart(2,'0');
    setAmpDt(`${_d.getFullYear()}-${_p(_d.getMonth()+1)}-${_p(_d.getDate())}T${_p(_d.getHours())}:${_p(_d.getMinutes())}`);
  }

  const clearBtn = document.getElementById('ampClearBtn');
  clearBtn.disabled = !item.alarmDT;

  // 팝업 위치 계산
  const popup = document.getElementById('alarmMiniPopup');
  popup.style.display = 'block';
  const rect = btnEl.getBoundingClientRect();
  const popH = popup.offsetHeight || 155, popW = popup.offsetWidth || 290;
  const top  = (rect.bottom + 8 + popH > window.innerHeight) ? rect.top - popH - 4 : rect.bottom + 8;
  const left = Math.min(Math.max(rect.left - popW/2, 8), window.innerWidth - popW - 8);
  popup.style.top  = Math.max(8,top) + 'px';
  popup.style.left = left + 'px';
  popup.classList.add('amp-open');
  document.getElementById('alarmMiniOverlay').style.display = 'block';
}

export function closeAlarmMiniPopup(){
  const popup = document.getElementById('alarmMiniPopup');
  popup.classList.remove('amp-open');
  popup.style.display = '';   // 인라인 style 초기화 → CSS class(display:none)가 적용되도록
  document.getElementById('alarmMiniOverlay').style.display = 'none';
  _alarmMiniTarget = null;
  _alarmMiniWidgetId = null;
}

export function saveAlarmMiniPopup(){
  const id = _alarmMiniTarget;
  const dt = document.getElementById('ampDtInput').value;
  if(!id || !dt){ showToast('⚠️ 알림 시간을 선택해주세요'); return; }
  // datetime-local은 분 단위 — 60초 이상 과거만 거부 (현재 분은 허용)
  if (parseLocalDateTime(dt) < Date.now() - 60000) { showToast('⚠️ 이미 지난 시간이에요'); return; }

  const item = _findAlarmTodoItem(id);
  if(!item) return;
  item.alarmDT = dt;
  if (_alarmMiniWidgetId) {
    void saveState(sessionState._widgetGridState);
    renderTodoListForWidget(_alarmMiniWidgetId);
  } else {
    saveLegacyAppData();
    renderTodoList();
  }
  closeAlarmMiniPopup();
  const d = new Date(dt);
  showToast('🔔 알림 설정 — ' + d.toLocaleString('ko-KR', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }));
}

export function clearAlarmMiniPopup(){
  const id = _alarmMiniTarget;
  const widgetId = _alarmMiniWidgetId;
  const item = _findAlarmTodoItem(id);
  if (item) {
    item.alarmDT = '';
    if (widgetId) {
      void saveState(sessionState._widgetGridState);
      renderTodoListForWidget(widgetId);
    } else {
      saveLegacyAppData();
      renderTodoList();
    }
  }
  closeAlarmMiniPopup();
  showToast('🔕 알림이 해제됐어요');
}

/* ── 캘린더 이벤트 다이얼로그 — 알림 토글 ── */
export function evdToggleAlarm(){
  const chk  = document.getElementById('evdAlarmChk');
  const wrap = document.getElementById('evdAlarmDtWrap');
  const dtEl = document.getElementById('evdAlarmDT');
  if(chk.checked){
    wrap.style.display = '';
    if(!dtEl.value){
      const dateStr = document.getElementById('evdDate').value;
      const timeStr = document.getElementById('evdStartTime').value || '09:00';
      if(dateStr) setEvAlarmDT(`${dateStr}T${timeStr}`);
    }
  } else {
    wrap.style.display = 'none';
    dtEl.value = '';
    updateDtChipPair('evdAlarmDateChip', 'evdAlarmTimeChip', '');
  }
}

export async function doSetupGoogleConnect(){
  const btn = document.getElementById('setupConnBtn');
  const log = document.getElementById('authStatusLog');
  function setLog(msg){ if(log){ log.style.display='block'; log.textContent=msg; } }
  function hideLog(){ if(log){ log.style.display='none'; log.textContent=''; } }

  if(btn){ btn.disabled = true; btn.textContent = '연결 중...'; }

  setLog('🔑 브라우저 열기 중...');

  try {
    const r = await googleAuthStart();

    if(r?.success){
      hideLog();
      setSetupConnected();
      showToast('✅ Google 계정 연결 완료!');
      sessionState._googleProfileCache = null;
      updateGoogleChip(true);
      syncCalendarSilent();
      // 1.2초 후 자동으로 다음 스텝
      setTimeout(() => dashboardActions.nextSetupStep(), 1200);
    } else {
      const errMsg = r?.error || '알 수 없는 오류';
      setLog('❌ 연결 실패: ' + errMsg);
      showToast('❌ 연결 실패 — ' + errMsg);
      resetSetupConnBtn();
    }
  } catch(e) {
    console.error('googleAuthStart error:', e);
    setLog('❌ 오류: ' + e.message);
    showToast('❌ 오류: ' + e.message);
    resetSetupConnBtn();
  }
}

/* Step1 연결 성공 UI */
function setSetupConnected(){
  const dot = document.getElementById('setupConnDot');
  const txt = document.getElementById('setupConnTxt');
  const btn = document.getElementById('setupConnBtn');
  if(dot){ dot.style.background = '#22c55e'; dot.style.boxShadow = '0 0 6px rgba(34,197,94,0.6)'; }
  if(txt){ txt.textContent = '연결 완료 ✅'; txt.style.color = '#16a34a'; txt.style.fontWeight = '600'; }
  if(btn){ btn.style.display = 'none'; }
}

/* 버튼 원상 복구 */
function resetSetupConnBtn(){
  const btn = document.getElementById('setupConnBtn');
  if(!btn) return;
  btn.disabled = false;
  btn.innerHTML = '<img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" '
    + 'style="width:18px;height:18px;vertical-align:middle;margin-right:8px" onerror="this.style.display=\'none\'">'
    + 'Google 계정으로 로그인';
}

/* Step1 진입 시 기존 토큰 확인 → 이미 연결돼 있으면 자동 표시 */
export async function checkSetupAuthStatus(){
  const s = await getAuthStatus();
  if(s?.authenticated) setSetupConnected();
}
