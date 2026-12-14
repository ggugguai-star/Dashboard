import {localDate} from './planner.js';
import {weekdays, collectWeek} from './weekplan.js';
import {dashboardActions, sessionState} from './session.js';
import {_calWidgetState, _gcalCache, fetchWidgetCalendarEvents} from './calendar-cache.js';
import {buildEventMap, _todoWidgetListId} from './google-sync.js';
import {showToast} from './ui-utils.js';
import {isContentSyncPaused} from '../widget-grid.js';
import {icon} from './desktop.js';

const today = () => localDate(new Date());
const short = date => Number(date.slice(5,7)) + '/' + Number(date.slice(8));
const labels = '월화수목금';
const kind = {event:'일정', task:'할 일', note:'메모'};
let cards = new Map(), frame, timer;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(cls, label, action, text) {
  const node = el('button', cls + ' tactile', text);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.onclick = action;
  return node;
}

// Normal weeks read the calendar's three-month cache. A distant week gets its
// own bounded map without moving the user's calendar or replacing that cache.
function calendarFor(card, days, id) {
  const cal = _calWidgetState.get(id);
  if (cal?.syncError) card.status = 'Google 일정 확인 필요';
  const range = cal?.coverage;
  if (!range || (days[0] >= range.from && days[4] < range.until)) {
    card.remote.delete(id);
    return cal;
  }
  let entry = card.remote.get(id);
  if (!entry || entry.range !== range || entry.monday !== days[0]) {
    if (isContentSyncPaused()) {
      card.status = '편집 후 일정 갱신';
      return cal;
    }
    entry = {range, monday:days[0], status:'일정 불러오는 중'};
    card.remote.set(id,entry);
    const widget = sessionState._widgetGridState.widgets.find(w=>w.id===id);
    const cache = _gcalCache;
    const from = new Date(days[0]+'T00:00:00'), to = new Date(days[4]+'T00:00:00');
    to.setDate(to.getDate()+1);
    const current = () => cache === _gcalCache && cal.coverage === range &&
      card.host.isConnected && card.remote.get(id) === entry;
    fetchWidgetCalendarEvents(widget,from.toISOString(),to.toISOString()).then(result=>{
      if (!current()) return;
      if (!result || result.error) throw Error('calendar');
      entry.events = buildEventMap(result.events,result.colorMap,from,to);
      entry.stickerScopes = result.stickerScopes;
      entry.status = '';
    }).catch(()=>{
      if (current()) entry.status = 'Google 일정 확인 필요';
    }).finally(refreshWeekplans);
  }
  if (entry.status) card.status = entry.status;
  return entry;
}

function entryNode(row, full = false) {
  const done = row.done ? ' is-done' : '';
  const item = el('span','wp-entry wp-'+row.kind+done);
  const badge = el('span','wp-mark');
  if (row.kind === 'event') badge.textContent = row.time || '일정';
  if (row.kind === 'task') badge.append(icon(row.done?'check':'square'));
  if (row.kind === 'note') badge.append(icon('file-text'));
  const name = el('span','wp-name',row.title);
  if (full) {
    const info = [kind[row.kind], row.kind==='task' && row.time, row.source, row.place].filter(Boolean);
    name.append(el('small','wp-source',info.join(' · ')));
  }
  item.append(badge,name);
  if (full && row.kind === 'task' && row.itemId != null) {
    const action = button('wp-check',row.title+' '+(row.done?'완료 취소':'완료'),
      ()=>dashboardActions.toggleTodoItemForWidget(row.widgetId,row.itemId),row.done?'완료 취소':'완료');
    action.dataset.key = JSON.stringify([row.widgetId,row.itemId]);
    item.append(action);
  }
  return item;
}

function dayNode(card, day, index, rows, current) {
  const wrap = el('div','wp-day');
  wrap.dataset.date = day;
  const isToday = current === day;
  const label = short(day)+' '+labels[index]+'요일';
  const open = button('wp-open',label+(isToday?' 오늘':'')+', '+rows.length+'개 전체 보기',()=>showDay(card,index));
  if (isToday) open.setAttribute('aria-current','date');
  const heading = el('span','wp-heading');
  heading.append(el('b','wp-number',String(Number(day.slice(-2)))),labels[index]);
  if (isToday) heading.append(el('span','wp-now','오늘'));
  const preview = el('span','wp-preview');
  if (!rows.length) preview.append(el('span','wp-empty','계획 없음'));
  for (const row of rows.slice(0,card.limit)) preview.append(entryNode(row));
  open.append(heading,preview);
  if (rows.length > card.limit) open.append(el('span','wp-extra','+'+(rows.length-card.limit)));
  const add = button('wp-add',label+' 할 일 추가',()=>showDay(card,index,true));
  add.title = add.getAttribute('aria-label');
  add.append(icon('plus'));
  wrap.append(open,add);
  return wrap;
}

function showDay(card, index, adding = false) {
  card.selected = index;
  draw(card);
  card.body.querySelector(adding ? '.wp-input,.wp-new-list' : '.wp-back')?.focus({preventScroll:true});
}
function backToWeek(card) {
  const index = card.selected;
  card.selected = null;
  draw(card);
  card.body.querySelectorAll('.wp-open,.wp-undated')[index]?.focus({preventScroll:true});
}
function composer(card, day, targets) {
  const form = el('div','wp-compose');
  if (!targets.length) {
    const create = button('wp-new-list','할 일 위젯 추가',async()=>{
      create.disabled = true;
      try {
        await dashboardActions.addWidgetByType('todo');
        const active = cards.get(card.host.dataset.widgetId);
        if (!active || !active.days.includes(day)) return;
        showDay(active,active.days.indexOf(day),true);
        active.host.scrollIntoView({block:'nearest'});
      } catch {
        create.disabled = false;
        showToast('할 일 위젯을 저장하지 못했어요.');
      }
    },'＋ 할 일 위젯 추가');
    form.append(create);
    return form;
  }
  const input = el('input','wp-input');
  input.type = 'text';
  input.maxLength = 80;
  input.autocomplete = 'off';
  input.placeholder = short(day)+' 할 일 입력';
  input.setAttribute('aria-label',day+' 할 일 입력');
  input.value = card.drafts.get(day) || '';
  const select = el('select','wp-target');
  select.setAttribute('aria-label','저장할 할 일 위젯');
  targets.forEach(([id,title,google],index)=>{
    const name = (targets.length>1 ? (index+1)+'. ' : '')+title+(google?' · Google Tasks':'');
    select.append(new Option(name,id));
  });
  if (targets.some(([id])=>id===card.target)) select.value=card.target;
  select.onchange = ()=>{card.target=select.value;};
  const submit = button('wp-submit','할 일 추가',save,'추가');
  function update() {
    const busy = card.pending.has(day);
    submit.disabled = busy || !input.value.trim();
    select.disabled = input.readOnly = busy;
  }
  update();
  input.oninput = ()=>{
    if (input.value) card.drafts.set(day,input.value);
    else card.drafts.delete(day);
    update();
  };
  input.onkeydown = e=>{
    if (e.key!=='Enter' || e.isComposing || e.keyCode===229) return;
    e.preventDefault();
    if (!e.repeat) void save();
  };
  async function save() {
    if (submit.disabled || !input.value.trim()) return;
    const {pending, drafts} = card;
    pending.add(day);
    update();
    try {
      const itemId = await dashboardActions.createTodoForWidget(select.value,input.value,day);
      if (itemId && drafts===card.drafts) {
        drafts.delete(day);
        input.value = '';
        requestAnimationFrame(()=>{
          if (!form.isConnected) return;
          const list = card.body.querySelector('.wp-list');
          const key = JSON.stringify([select.value,itemId]);
          const row = [...list.querySelectorAll('.wp-check')].find(b=>b.dataset.key===key)?.parentElement;
          if (!row) return;
          const rect = row.getBoundingClientRect(), box = list.getBoundingClientRect();
          if (rect.bottom>box.bottom) list.scrollTop += rect.bottom-box.bottom;
          else if (rect.top<box.top) list.scrollTop += rect.top-box.top;
        });
      }
    } catch {
      showToast('할 일을 추가하지 못했어요. 저장한 목록을 확인해 주세요.');
    } finally {
      pending.delete(day);
      const active = cards.get(card.host.dataset.widgetId);
      if (!form.isConnected && active?.pending===pending && active.days[active.selected]===day) {
        active.detailKey = active.signature = null;
        refreshWeekplans();
      }
      update();
      if (form.isConnected && (document.activeElement===document.body || form.contains(document.activeElement))) input.focus({preventScroll:true});
    }
  }
  if (targets.length>1) form.append(select);
  else if (targets[0][2]) form.append(el('span','wp-linked','Google Tasks'));
  form.append(input,submit);
  return form;
}

function drawDetail(card, days, data, targets) {
  const i = card.selected;
  const rows = i===5 ? data.undated : data.groups[i];
  // Background calendar/notes refreshes must not detach an active Korean IME.
  let panel = card.body.querySelector('.wp-detail');
  const key = JSON.stringify([days[i],targets]);
  if (!panel || card.detailKey!==key) {
    card.detailKey=key;
    panel = el('div','wp-detail');
    const head = el('div','wp-top');
    head.append(button('wp-back','주간 계획표로 돌아가기',()=>backToWeek(card),'‹ 한 주'),
      el('strong','',i===5?'날짜 미정':short(days[i])+' '+labels[i]+'요일'), el('span','wp-total'));
    panel.append(head);
    if (i!==5) panel.append(composer(card,days[i],targets));
    const list = el('div','wp-list');
    list.tabIndex = 0;
    panel.append(list);
    card.body.replaceChildren(panel);
  }
  panel.querySelector('.wp-total').textContent = rows.length+'개';
  const list = panel.querySelector('.wp-list');
  list.replaceChildren();
  if (!rows.length) list.append(el('p','wp-guide',i===5?'날짜가 없는 메모와 미완료 할 일이 여기에 모여요.':'이날은 등록된 계획이 없어요.'));
  for (const row of rows) list.append(entryNode(row,true));
}
function draw(card) {
  const current = today();
  const days = weekdays(card.monday || current);
  if (card.days && card.days[0] !== days[0]) card.selected = null;
  card.days = days;
  card.status = '';
  const data = collectWeek(days,sessionState._widgetGridState,id=>calendarFor(card,days,id));
  const wide = card.host.clientWidth >= 620;
  const height = card.body.clientHeight;
  card.limit = wide ? Math.max(1,Math.floor((height-109)/43)) : (height>=354 ? 2 : 1);
  const targets = sessionState._widgetGridState.widgets.filter(w=>w.type==='todo')
    .map(w=>[w.id,w.title || '메모 · 할 일',!!_todoWidgetListId(w)]);
  const signature = JSON.stringify([days,current,card.status,data,card.limit,card.selected,targets]);
  if (card.signature === signature) return;
  card.signature = signature;
  const [start,finish] = [days[0],days[4]];
  const year = start.slice(0,4);
  card.range.textContent = year+'. '+short(start)+' – '+(finish.startsWith(year)?'':finish.slice(0,4)+'. ')+short(finish);
  card.statusEl.textContent = card.status;
  const focus = [...card.body.querySelectorAll('button')].indexOf(document.activeElement);
  const oldKey = document.activeElement?.dataset.key;
  const scroll = card.body.querySelector('.wp-list')?.scrollTop;
  if (card.selected !== null) {
    drawDetail(card,days,data,targets);
    card.body.querySelector('.wp-list').scrollTop = scroll || 0;
  } else {
    const grid = el('div','wp-grid');
    days.forEach((day,i)=>grid.append(dayNode(card,day,i,data.groups[i],current)));
    const items = data.undated;
    const foot = button('wp-undated','날짜 미정 '+items.length+'개 전체 보기',()=>showDay(card,5));
    foot.append(el('strong','', '날짜 미정'), el('span','wp-total',String(items.length)),
      el('span','wp-summary',items.length ? items.slice(0,6).map(r=>r.title).join('   ·   ') : '메모와 미완료 할 일 없음'),
      el('span','wp-arrow','›'));
    card.body.replaceChildren(grid,foot);
  }
  if (focus>=0) {
    const buttons = [...card.body.querySelectorAll('button')];
    const target = oldKey && buttons.find(b=>b.dataset.key===oldKey);
    (target || buttons[focus] || buttons[0])?.focus({preventScroll:true});
  }
}

function bind(host, previous) {
  const header = host.querySelector('.ch');
  const range = el('span','wp-range');
  range.setAttribute('aria-live','polite');
  const body = el('div','wp-body'), statusEl = el('span','wp-status');
  statusEl.setAttribute('role','status');
  const card = {host,body,range,statusEl,remote:new Map(),monday:previous?.monday,selected:null,
    session:_gcalCache, drafts:new Map(),pending:new Set()};
  if (previous?.session===_gcalCache) {
    card.drafts=previous.drafts;
    card.pending=previous.pending;
    card.target=previous.target;
  }
  const move = by => {
    const first = weekdays(card.days[0],by)[0];
    card.monday = by && first!==weekdays(today())[0] ? first : null;
    card.selected = null;
    draw(card);
  };
  const nav = el('div','wp-nav');
  nav.append(button('wp-prev','이전 주',()=>move(-1),'‹'),button('wp-today','이번 주',()=>move(0),'이번 주'),
    button('wp-next','다음 주',()=>move(1),'›'));
  header.querySelector('.ch-gear').before(range,nav);
  host.append(statusEl,body);
  body.onkeydown = e=>{
    if(e.key==='Escape' && !e.isComposing && card.selected!==null){e.stopPropagation();backToWeek(card);}
  };
  card.observer = new ResizeObserver(refreshWeekplans);
  card.observer.observe(body);
  draw(card);
  return card;
}

export function weekplanDraftDate() {
  for (const card of cards.values()) {
    for (const [date,text] of card.drafts) if (text.trim()) return date;
  }
  return '';
}

export function refreshWeekplans() {
  if (!cards.size || frame) return;
  frame = requestAnimationFrame(()=>{
    frame = 0;
    for (const card of cards.values()) if (card.host.isConnected) {
      if (card.session!==_gcalCache) {
        card.session=_gcalCache;
        card.drafts=new Map();
        card.pending=new Set();
        card.target=null;
        card.detailKey=card.signature=null;
      }
      draw(card);
    }
  });
}
export function mountWeekplans() {
  const old = cards;
  cards = new Map();
  for (const card of old.values()) card.observer.disconnect();
  clearInterval(timer);
  window.removeEventListener('focus',refreshWeekplans);
  document.removeEventListener('visibilitychange',refreshWeekplans);
  for (const host of document.querySelectorAll('#widgetGridMount .gc[data-widget-type="weekplan"]')) {
    const id = host.dataset.widgetId;
    const previous = old.get(id);
    if (previous?.host===host) {
      previous.observer.observe(previous.body);
      cards.set(id,previous);
    } else cards.set(id,bind(host,previous));
  }
  if (cards.size) {
    window.addEventListener('focus',refreshWeekplans);
    document.addEventListener('visibilitychange',refreshWeekplans);
    let last = today();
    timer = setInterval(()=>{
      if (today()!==last) { last=today(); refreshWeekplans(); }
    },30000);
    refreshWeekplans();
  }
}
