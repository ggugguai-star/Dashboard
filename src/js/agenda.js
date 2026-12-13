import { animateMonth } from './motion.js';
import { stickerButton, stickerNode } from './diary.js';
import { GWORKSPACE_WIDGET_TYPES } from "./widget-icons.js";
import {
  _calWidgetState,
  _gcalCache,
  calTierInlineLimit,
  fetchWidgetCalendarEvents,
  setActiveCalendarWidget,
  sortDayEvents,
} from "./calendar-cache.js";
import { p, showToast as showDiaryToast } from "./ui-utils.js";
import { dashboardActions, sessionState } from "./session.js";
import { saveState } from "../store.js";
import { isAuthenticated } from "../token-store.js";
import { isContentSyncPaused } from "../widget-grid.js";
import { icon as desktopIcon } from "./desktop.js";
import { validDate } from "./planner.js";
import { tasksCreateTask, tasksDeleteTask, tasksPatchTask } from "../google-api.js";
import { _todoWidgetListId, buildEventMap, syncGcalToWindow } from "./google-sync.js";

export function syncWidgetAnchors(state){
  dashboardActions._ensureWidgetAnchorTemplates();
  const pool = document.getElementById('widgetAnchorPool');
  if (!pool || !state?.widgets) return;
  pool.innerHTML = '';
  for (const w of state.widgets) {
    if (w.type === 'calendar') {
      const n = dashboardActions._cloneCalendarAnchor(w);
      if (n) pool.appendChild(n);
    } else if (w.type === 'drive') {
      const n = dashboardActions._cloneDriveAnchor(w);
      if (n) pool.appendChild(n);
    } else if (w.type === 'todo') {
      const n = dashboardActions._cloneTodoAnchor(w);
      if (n) pool.appendChild(n);
    } else if (GWORKSPACE_WIDGET_TYPES.includes(w.type)) {
      const n = dashboardActions._cloneGWorkspaceAnchor(w);
      if (n) pool.appendChild(n);
    } else if (w.type === 'gemini') {
      pool.appendChild(dashboardActions.createGeminiWidgetNode(w));
    } else if (w.type === 'clock' || w.type === 'sticky' || w.type === 'pomodoro'
      || w.type === 'dday' || w.type === 'weather') {
      pool.appendChild(dashboardActions.createLocalWidgetNode(w));
    }
  }
  dashboardActions.syncCatsFromWidgetState(state);
  dashboardActions.buildCatPanels();
  const catZone = document.getElementById('catZone');
  if (catZone) {
    const n = state.widgets.filter((x) => x.type === 'category').length;
    if (n > 0) catZone.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
  }
}

export function initCalWidgetState(widgetId, widget){
  const n = new Date();
  if (!_calWidgetState.has(widgetId)) {
    _calWidgetState.set(widgetId, {
      CY: n.getFullYear(),
      CM: n.getMonth(),
      CS: n.getDate(),
      events: {},
      calendarId: widget?.source?.calendarId || 'primary',
    });
  } else {
    const st = _calWidgetState.get(widgetId);
    st.calendarId = widget?.source?.calendarId || 'primary';
  }
}

export function getCalWidgetState(widgetId){
  return _calWidgetState.get(widgetId);
}

function _appendCalDayCell(grid, widgetId, st, dayNum, opts) {
  const { isOther, year, month, day } = opts;
  const el = document.createElement('div');
  el.className = 'cday';
  if (isOther) {
    el.classList.add('other');
    el.textContent = dayNum;
    el.onclick = () => {
      st.CS = dayNum;
      calMoveForWidget(widgetId,day === 0 ? -1 : 1);
    };
    grid.appendChild(el);
    return;
  }
  const dow = new Date(year, month, day).getDay();
  if (dow === 0) el.classList.add('sun');
  if (dow === 6) el.classList.add('sat');
  const today = new Date();
  const isToday = day === today.getDate() && month === today.getMonth() && year === today.getFullYear();
  if (isToday) el.classList.add('today');
  if (day === st.CS) el.classList.add('sel');
  const key = `${year}-${p(month + 1)}-${p(day)}`;
  const evs = dayEvents(st, key);
  const inlineLimit = calTierInlineLimit(widgetId);
  if (inlineLimit > 0 && evs.length) {
    el.classList.add('has-inline-ev');
    const num = document.createElement('div');
    num.className = 'cday-num';
    num.textContent = dayNum;
    el.appendChild(num);
    const evWrap = document.createElement('div');
    evWrap.className = 'cday-evs';
    const sorted = sortDayEvents(evs);
    sorted.slice(0, inlineLimit).forEach((ev) => {
      const chip = document.createElement('div');
      chip.className = 'cday-ev-chip' + (ev.allDay ? ' allday' : '');
      chip.style.background = ev.color;
      chip.textContent = ev.allDay ? ev.title : `${ev.t} ${ev.title}`;
      const sticker = stickerNode(ev.sticker, 11);
      if (sticker) chip.prepend(sticker);
      chip.title = ev.title;
      evWrap.appendChild(chip);
    });
    if (sorted.length > inlineLimit) {
      const more = document.createElement('div');
      more.className = 'cday-ev-more';
      more.textContent = `+${sorted.length - inlineLimit}`;
      evWrap.appendChild(more);
    }
    el.appendChild(evWrap);
  } else {
    el.textContent = dayNum;
    if (evs.length) el.classList.add('ev');
  }
  el.tabIndex = st.CS === day ? 0 : -1;
  el.setAttribute('role','button');
  el.setAttribute('aria-pressed', String(st.CS === day));
  el.setAttribute('aria-label', key + ' · 일정 ' + evs.length + '개');
  el.onclick = () => {
    setActiveCalendarWidget(widgetId);
    st.CS = day;
    renderCalForWidget(widgetId);
  };
  el.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setActiveCalendarWidget(widgetId);
      dashboardActions.openEvDialog(year, month, day);
      return;
    }
    const delta = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
    if (!delta) return;
    e.preventDefault();
    const next = new Date(year, month, day + delta);
    st.CS = next.getDate();
    if (next.getMonth() !== st.CM) calMoveForWidget(widgetId,Math.sign(delta));
    else renderCalForWidget(widgetId);
    grid.querySelector('.sel')?.focus({preventScroll:true});
  };
  grid.appendChild(el);
}

function dayEvents(st, key) {
  const settings = sessionState._widgetGridState?.settings;
  const local = (settings?.localEvents || []).filter(ev => ev.startDT?.slice(0,10) === key);
  const google = (st.events[key] || []).map(ev => {
    const scope = st.stickerScopes?.get(ev.calendarId);
    const sticker = scope && settings?.googleEventStickers?.[`${scope}:${ev.id}`];
    return { ...ev, sticker: sticker || '', stickerScope: scope };
  });
  return [...google, ...local];
}

async function saveEventSetting(name, value) {
  const settings = sessionState._widgetGridState.settings ??= {};
  const before = settings[name];
  settings[name] = value;
  try {
    await saveState(sessionState._widgetGridState, {immediate:true});
  } catch (error) {
    if (settings[name] === value) settings[name] = before;
    throw error;
  }
}

export async function savePcEvent(ev, remove = false) {
  const before = sessionState._widgetGridState.settings?.localEvents || [];
  const events = before.filter(row => row.id !== ev.id);
  if (!remove) events.push(ev);
  await saveEventSetting('localEvents', events);
  return {id:ev.id};
}

export async function saveGoogleSticker(scope, eventId, marker) {
  if (!scope || !eventId) {
    if (marker) throw new Error('Google 계정과 일정 정보를 확인한 뒤 다시 시도해 주세요.');
    return;
  }
  const key = `${scope}:${eventId}`;
  const stickers = { ...sessionState._widgetGridState.settings?.googleEventStickers };
  if ((stickers[key] || '') === marker) return;
  if (marker) stickers[key] = marker;
  else delete stickers[key];
  await saveEventSetting('googleEventStickers', stickers);
}

export function refreshPcEvents(date) {
  const calendars = sessionState._widgetGridState?.widgets?.filter(w => w.type === 'calendar') || [];
  const activeId = sessionState._activeCalendarWidgetId || calendars[0]?.id;
  for (const w of calendars) {
    const st = getCalWidgetState(w.id);
    if (date && w.id === activeId && st) {
      const [y,m,d] = date.split('-').map(Number);
      Object.assign(st,{CY:y,CM:m-1,CS:d});
    }
    renderCalForWidget(w.id);
  }
}

export function renderCalForWidget(widgetId){
  const st = getCalWidgetState(widgetId);
  if (!st) return;
  const titleEl = document.getElementById(`calTitle_${widgetId}`);
  const grid = document.getElementById(`calDates_${widgetId}`);
  const box = document.getElementById(`calEvBox_${widgetId}`);
  if (!grid || !box) return;
  animateMonth(grid, st.CY * 12 + st.CM);
  if (titleEl) titleEl.textContent = `${st.CY}년 ${st.CM + 1}월`;
  grid.innerHTML = '';
  const first = new Date(st.CY, st.CM, 1).getDay();
  const dim = new Date(st.CY, st.CM + 1, 0).getDate();
  const prev = new Date(st.CY, st.CM, 0).getDate();
  for (let i = first - 1; i >= 0; i--) {
    _appendCalDayCell(grid, widgetId, st, prev - i, { isOther: true, year: st.CY, month: st.CM, day: 0 });
  }
  for (let d = 1; d <= dim; d++) {
    _appendCalDayCell(grid, widgetId, st, d, { isOther: false, year: st.CY, month: st.CM, day: d });
  }
  const total = first + dim;
  const rem = total % 7 === 0 ? 0 : 7 - (total % 7);
  for (let d = 1; d <= rem; d++) {
    _appendCalDayCell(grid, widgetId, st, d, { isOther: true, year: st.CY, month: st.CM + 1, day: d });
  }
  renderCalEventsForWidget(widgetId, st.CS);
}

function renderCalEventsForWidget(widgetId, day){
  const st = getCalWidgetState(widgetId);
  const box = document.getElementById(`calEvBox_${widgetId}`);
  if (!st || !box) return;
  box.innerHTML = '';
  const key = `${st.CY}-${p(st.CM + 1)}-${p(day)}`;
  const evs = dayEvents(st, key);
  if (!evs.length) {
    const e = document.createElement('div');
    e.style.cssText = 'font-size:11.5px;color:var(--text4);padding:4px 4px;';
    e.textContent = `${st.CM + 1}/${day} — 일정 없음`;
    box.appendChild(e);
  } else {
    const sorted = [...evs].sort((a, b) => {
      if (a.t === '종일' && b.t === '종일') return 0;
      if (a.t === '종일') return 1;
      if (b.t === '종일') return -1;
      return a.t.localeCompare(b.t);
    });
    sorted.forEach((ev) => {
      const e = document.createElement('div');
      e.className = 'cev';
      const dot = document.createElement('div');
      dot.className = 'cev-dot';
      dot.style.backgroundColor = ev.color;
      const time = document.createElement('span');
      time.className = 'cev-time';
      time.textContent = ev.t;
      const title = document.createElement('span');
      title.className = 'event-label';
      title.textContent = ev.title;
      const sticker = stickerNode(ev.sticker, 18);
      e.append(dot, time);
      if (sticker) e.append(sticker);
      e.append(title);
      e.style.cursor = 'pointer';
      e.tabIndex = 0;
      e.setAttribute('role','button');
      e.title = (ev.local ? '이 PC' : 'Google 캘린더') + ' · 클릭해서 수정, 우클릭해서 삭제';
      e.onkeydown = ev => { if (ev.key === 'Enter') e.click(); };
      e.onclick = () => {
        setActiveCalendarWidget(widgetId);
        const dateStr = ev.startDT?.slice(0, 10) || '';
        const [y, m, d] = dateStr ? dateStr.split('-').map(Number) : [st.CY, st.CM + 1, st.CS];
        dashboardActions.openEvDialog(y, m - 1, d, ev);
      };
      e.oncontextmenu = (evt) => {
        evt.preventDefault();
        setActiveCalendarWidget(widgetId);
        dashboardActions.openCevCtx(evt.clientX, evt.clientY, ev);
      };
      box.appendChild(e);
    });
  }
}

export function calMoveForWidget(widgetId, delta){
  const st = getCalWidgetState(widgetId);
  if (!st) return;
  st.CM += delta;
  if (st.CM < 0) { st.CM = 11; st.CY--; }
  if (st.CM > 11) { st.CM = 0; st.CY++; }
  st.CS = Math.min(st.CS, new Date(st.CY, st.CM + 1, 0).getDate());
  renderCalForWidget(widgetId);
  void syncCalendarForWidget(widgetId);
}

export function calResetForWidget(widgetId){
  const n = new Date();
  const st = getCalWidgetState(widgetId);
  if (!st) return;
  st.CY = n.getFullYear();
  st.CM = n.getMonth();
  st.CS = n.getDate();
  renderCalForWidget(widgetId);
  void syncCalendarForWidget(widgetId);
}

async function syncCalendarForWidget(widgetId){
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  const st = getCalWidgetState(widgetId);
  if (!w || !st) return false;
  const request = st.request = (st.request || 0) + 1;
  const from = new Date(st.CY, st.CM - 1, 1);
  const to = new Date(st.CY, st.CM + 2, 1);
  if (!await isAuthenticated() || st.request !== request) return false;
  const result = await fetchWidgetCalendarEvents(w, from.toISOString(), to.toISOString());
  if (!result || st.request !== request || result.error) return false;
  st.stickerScopes = result.stickerScopes;
  st.events = buildEventMap(result.events, result.colorMap, from, to);
  renderCalForWidget(widgetId);
  return !result.listError;
}

export async function syncAllCalendarWidgets(){
  if (isContentSyncPaused() || !sessionState._widgetGridState) return false;
  const widgets = sessionState._widgetGridState.widgets.filter((w) => w.type === 'calendar');
  let ok = true;
  for (const w of widgets) {
    initCalWidgetState(w.id, w);
    if (!await syncCalendarForWidget(w.id)) ok = false;
  }
  const first = widgets[0];
  if (first) {
    const st = getCalWidgetState(first.id);
    if (st) { sessionState.gcalEvents = st.events; syncGcalToWindow(); }
  }
  return ok;
}

export function renderTodoListForWidget(widgetId){
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  const list = document.getElementById(`todoList_${widgetId}`);
  if (!w || !list) return;
  const items = Array.isArray(w.items) ? w.items : [];
  list.innerHTML = '';
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'todo-empty';
    empty.append(desktopIcon('list-checks'), '오늘 할 일을 적어 보세요');
    list.appendChild(empty);
    return;
  }
  items.forEach((item) => {
    const el = document.createElement('div');
    el.className = 'todo-item' + (item.done ? ' done' : '');
    const chk = document.createElement('button');
    chk.type='button';
    chk.setAttribute('aria-pressed',String(!!item.done));
    chk.setAttribute('aria-label', item.done ? '완료 취소' : '할 일 완료');
    chk.className = 'todo-chk';
    chk.onclick = () => toggleTodoItemForWidget(widgetId, item.id);
    const txt = document.createElement('div');
    txt.className = 'todo-txt';
    txt.textContent = item.text;
    const bell = document.createElement('button');
    bell.className = 'todo-bell' + (item.alarmDT ? ' bell-on' : '');
    bell.title = item.alarmDT ? '알림 설정됨 — 클릭해서 변경' : '알림 설정';
    bell.append(stickerNode('diary:bell:plain',18));
    bell.onclick = (e) => { e.stopPropagation(); dashboardActions.openAlarmMiniPopup(item.id, bell, widgetId); };

    const badge = document.createElement('span');
    badge.className = 'todo-g-badge';
    badge.title = item.taskId ? 'Google Tasks 연동됨' : '';
    badge.textContent = 'G';
    badge.style.display = item.taskId ? '' : 'none';

    const del = document.createElement('button');
    del.className = 'todo-del';
    del.setAttribute('aria-label','할 일 삭제');
    del.title='할 일 삭제';
    del.innerHTML = '×';
    del.onclick = (e) => { e.stopPropagation(); deleteTodoItemForWidget(widgetId, item.id); };
    el.appendChild(chk);
    el.append(stickerButton(item.sticker, '할 일 꾸미기', marker => {
      const state=sessionState._widgetGridState;
      const active=state?.widgets.find(x=>x.id===widgetId)?.items?.find(x=>x.id===item.id);
      if (!active) return;
      active.sticker=marker;
      void saveState(state,{immediate:true}).catch(()=>showDiaryToast('할 일 꾸미기를 저장하지 못했습니다.'));
    }));
    el.appendChild(txt);
    el.appendChild(badge);
    el.appendChild(bell);
    el.appendChild(del);
    list.appendChild(el);
  });
}

export function renderAllTodoWidgets(){
  if (!sessionState._widgetGridState?.widgets) return;
  for (const w of sessionState._widgetGridState.widgets.filter((x) => x.type === 'todo')) {
    renderTodoListForWidget(w.id);
  }
}

export async function addTodoItemForWidget(widgetId){
  const inp = document.getElementById(`todoInput_${widgetId}`);
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  if (!inp || !w || !sessionState._widgetGridState) return;
  const text = inp.value.trim();
  if (!text) return;
  // 검토용 입력란에서만 구분점 뒤의 날짜를 마감일로 사용한다. 지운 날짜는 다시 넣지 않는다.
  let date;
  if (inp.dataset.planDate !== undefined) {
    const dates = text.split('·').slice(1).map(part => part.trim())
      .filter(part => /^\d{4}-\d{1,2}-\d{1,2}$/.test(part));
    if (dates.length > 1 || (dates.length && !validDate(dates[0]))) {
      showDiaryToast('마감일은 YYYY-MM-DD 형식의 정확한 날짜 하나만 남겨 주세요.', 5000);
      inp.focus();
      return;
    }
    date = dates[0];
  }
  delete inp.dataset.planDate;
  if (!Array.isArray(w.items)) w.items = [];
  const newItem = { id: Date.now(), text, done: false, alarmDT: '', due: date || '', completedAt: '' };
  w.items.push(newItem);
  inp.value = '';
  const listId = _todoWidgetListId(w);
  if (listId) {
    const session = _gcalCache;
    const result = await tasksCreateTask(listId, { title: text, date });
    if (session !== _gcalCache) return;
    const current = sessionState._widgetGridState?.widgets?.find(x => x.id === widgetId);
    const row = current?.items?.find(t => t.id === newItem.id);
    if (!row || listId !== _todoWidgetListId(current)) return;
    if (result?.id) {
      row.taskId = result.id;
      row.taskListId = listId;
      current.items = current.items.filter(t => t === row || t.taskId !== result.id);
    } else {
      showDiaryToast('Google Tasks에 추가하지 못해 이 PC에만 저장했어요. 연결과 권한을 확인하세요.',6000);
    }
  }
  renderTodoListForWidget(widgetId);
  await saveState(sessionState._widgetGridState, { immediate: true });
}

const pendingTasks = new Set();

// Google이 변경을 확인하기 전에는 체크 상태와 원본 항목을 유지한다.
async function changeTodo(widgetId, itemId, remove) {
  const findWidget = () => sessionState._widgetGridState?.widgets?.find(w => w.id === widgetId);
  const w = findWidget();
  const item = w?.items?.find(t => t.id === itemId);
  if (!item) return;
  const key = JSON.stringify([widgetId, itemId]);
  if (pendingTasks.has(key)) return;
  pendingTasks.add(key);
  const done = !item.done;
  const session = _gcalCache;
  try {
    let completedAt = done ? new Date().toISOString() : '';
    if (item.taskId) {
      if (!item.taskListId || item.taskListId !== _todoWidgetListId(w)) {
        showDiaryToast('할 일 목록이 변경됐어요. 다시 동기화해 주세요.');
        return;
      }
      const result = remove
        ? await tasksDeleteTask(item.taskListId, item.taskId)
        : await tasksPatchTask(item.taskListId, item.taskId, {status: done ? 'completed' : 'needsAction'});
      if (session !== _gcalCache) return;
      if (result?.error || !result) {
        showDiaryToast('Google Tasks에 변경을 저장하지 못했어요. 연결과 권한을 확인하세요.',6000);
        return;
      }
      if (done && result.completed) completedAt = result.completed;
    }
    const current = findWidget();
    const row = current?.items?.find(t => t.id === itemId && t.taskListId === item.taskListId);
    if (!row) return;
    if (remove) current.items = current.items.filter(t => t !== row);
    else Object.assign(row, {done, completedAt});
    renderTodoListForWidget(widgetId);
    await saveState(sessionState._widgetGridState);
  } catch {
    showDiaryToast('할 일 변경을 저장하지 못했습니다. 다시 동기화해 주세요.');
  } finally {
    pendingTasks.delete(key);
  }
}

function toggleTodoItemForWidget(widgetId, itemId){
  return changeTodo(widgetId, itemId, false);
}

function deleteTodoItemForWidget(widgetId, itemId){
  return changeTodo(widgetId, itemId, true);
}

export async function clearDoneTodosForWidget(widgetId){
  const w = sessionState._widgetGridState?.widgets?.find(x => x.id === widgetId);
  for (const item of w?.items?.filter(t => t.done) || []) {
    await deleteTodoItemForWidget(widgetId, item.id);
  }
}
