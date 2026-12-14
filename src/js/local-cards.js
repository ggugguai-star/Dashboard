import { computeDday, formatPomoTime } from "../local-widgets.js";
import { mountWeekplans, refreshWeekplans } from "./weekplan-card.js";
import { dashboardActions, sessionState } from "./session.js";
import { saveState } from "../store.js";
import {
  DEFAULT_GEOCODE_TTL_MS,
  DEFAULT_WEATHER_TTL_MS,
  buildGeocodeKey,
  buildWeatherForecastKey,
  fetchWeatherForecast,
  formatTemperature,
  geocodeLocation,
  weatherCodeIcon,
  weatherCodeLabel,
} from "../weather-api.js";
import { isContentSyncPaused } from "../widget-grid.js";
import { fetchCached } from "../google-cache.js";
import { _wxCache } from "./calendar-cache.js";
import { showToast } from "./ui-utils.js";
import { stickerButton } from './diary.js';
import { _appendChGear, widgetArtwork } from "./widget-icons.js";
import { queueAlarmNotif } from "./alarms.js";

export const CLOCK_TIMEZONES = [
  { id: 'Asia/Seoul', label: '서울 (KST)' },
  { id: 'Asia/Tokyo', label: '도쿄 (JST)' },
  { id: 'Asia/Shanghai', label: '상하이 (CST)' },
  { id: 'Asia/Hong_Kong', label: '홍콩' },
  { id: 'Asia/Singapore', label: '싱가포르' },
  { id: 'Europe/London', label: '런던 (GMT/BST)' },
  { id: 'Europe/Paris', label: '파리 (CET)' },
  { id: 'Europe/Berlin', label: '베를린' },
  { id: 'America/New_York', label: '뉴욕 (ET)' },
  { id: 'America/Chicago', label: '시카고 (CT)' },
  { id: 'America/Los_Angeles', label: 'LA (PT)' },
  { id: 'America/Sao_Paulo', label: '상파울루' },
  { id: 'Australia/Sydney', label: '시드니' },
  { id: 'Pacific/Auckland', label: '오클랜드' },
  { id: 'UTC', label: 'UTC' },
];

let _localClockTimer = null;
let _localPomoTimer = null;
let _localWxTimer = null;
export const _stickySaveTimers = new Map();
export const _wxGeoResults = [];
export const _gemPendingAttach = new Map();
export const _gemStreamAbort = new Map();
const _gemRevealState = new Map();

export function _stopGeminiReveal(widgetId) {
  const st = _gemRevealState.get(widgetId);
  if (st?.raf) cancelAnimationFrame(st.raf);
  _gemRevealState.delete(widgetId);
  document.getElementById(`gemStreaming_${widgetId}`)?.remove();
}

export function _ensureGeminiStreamingBubble(widgetId) {
  const box = document.getElementById(`gemMessages_${widgetId}`);
  if (!box) return null;
  let bubble = document.getElementById(`gemStreaming_${widgetId}`);
  if (!bubble) {
    bubble = document.createElement('div');
    bubble.id = `gemStreaming_${widgetId}`;
    bubble.className = 'gem-bubble model gem-streaming';
    bubble.innerHTML = '<span class="gem-stream-text"></span><span class="gem-cursor">▍</span>';
    box.appendChild(bubble);
  }
  box.scrollTop = box.scrollHeight;
  return bubble;
}

export function _scheduleGeminiReveal(widgetId, fullText) {
  const bubble = _ensureGeminiStreamingBubble(widgetId);
  const textEl = bubble?.querySelector('.gem-stream-text');
  if (!textEl) return;

  let st = _gemRevealState.get(widgetId);
  if (!st) {
    st = { shown: 0, target: '', raf: 0 };
    _gemRevealState.set(widgetId, st);
  }
  st.target = fullText || '';

  if (st.raf) return;

  const tick = () => {
    const cur = _gemRevealState.get(widgetId);
    if (!cur) return;
    const el = document.getElementById(`gemStreaming_${widgetId}`)?.querySelector('.gem-stream-text');
    if (!el) {
      cur.raf = 0;
      return;
    }
    if (cur.shown < cur.target.length) {
      cur.shown = Math.min(cur.shown + 2, cur.target.length);
      el.textContent = cur.target.slice(0, cur.shown);
      const box = document.getElementById(`gemMessages_${widgetId}`);
      if (box) box.scrollTop = box.scrollHeight;
      cur.raf = requestAnimationFrame(tick);
    } else {
      cur.raf = 0;
    }
  };
  st.raf = requestAnimationFrame(tick);
}

function _stopPointerOnLocalInput(el) {
  if (!el) return;
  el.addEventListener('mousedown', (e) => e.stopPropagation());
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
}

export function createLocalWidgetNode(widget){
  const sid = widget.id;
  const node = document.createElement('div');
  node.className = 'gc local-widget';
  node.dataset.widgetId = sid;
  node.dataset.widgetType = widget.type;
  node.style.display = 'flex';
  node.style.flexDirection = 'column';

  const ch = document.createElement('div');
  ch.className = 'ch';
  const chIcon = widget.type === 'sticky'
    ? stickerButton(widget.sticker,'스티키 메모 꾸미기', marker => {
        const state = sessionState._widgetGridState;
        const current = state?.widgets.find(row => row.id === sid);
        if (!current) return;
        current.sticker = marker;
        void saveState(state,{immediate:true}).catch(()=>showToast('메모 꾸미기를 저장하지 못했습니다.'));
      },{fallback:()=>widgetArtwork('sticky')})
    : document.createElement('span');
  chIcon.classList.add('ch-icon');
  if (widget.type !== 'sticky') chIcon.append(widgetArtwork(widget.type));
  const chTitle = document.createElement('span');
  chTitle.className = 'ch-title';
  chTitle.textContent = widget.title || '';
  ch.appendChild(chIcon);
  ch.appendChild(chTitle);
  _appendChGear(ch, sid);
  node.appendChild(ch);

  if (widget.type === 'clock') {
    const body = document.createElement('div');
    body.className = 'local-clock-body';
    const disp = document.createElement('div');
    disp.className = 'local-clock-display';
    disp.id = `localClock_${sid}`;
    body.appendChild(disp);
    node.appendChild(body);
  } else if (widget.type === 'sticky') {
    const ta = document.createElement('textarea');
    ta.className = 'local-sticky-text';
    ta.id = `localSticky_${sid}`;
    ta.placeholder = '메모를 입력하세요...';
    ta.maxLength = 2000;
    _stopPointerOnLocalInput(ta);
    node.appendChild(ta);
  } else if (widget.type === 'pomodoro') {
    const body = document.createElement('div');
    body.className = 'local-pomo-body';
    const timeEl = document.createElement('div');
    timeEl.className = 'local-pomo-time';
    timeEl.id = `localPomoTime_${sid}`;
    const phaseEl = document.createElement('div');
    phaseEl.className = 'local-pomo-phase';
    phaseEl.id = `localPomoPhase_${sid}`;
    const btns = document.createElement('div');
    btns.className = 'local-pomo-btns';
    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'nb';
    startBtn.id = `localPomoStart_${sid}`;
    startBtn.textContent = '시작';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'nb';
    resetBtn.id = `localPomoReset_${sid}`;
    resetBtn.textContent = '리셋';
    _stopPointerOnLocalInput(startBtn);
    _stopPointerOnLocalInput(resetBtn);
    btns.appendChild(startBtn);
    btns.appendChild(resetBtn);
    body.appendChild(timeEl);
    body.appendChild(phaseEl);
    body.appendChild(btns);
    node.appendChild(body);
  } else if (widget.type === 'dday') {
    const body = document.createElement('div');
    body.className = 'local-dday-body';
    const numEl = document.createElement('div');
    numEl.className = 'local-dday-num';
    numEl.id = `localDdayNum_${sid}`;
    const lblEl = document.createElement('div');
    lblEl.className = 'local-dday-label';
    lblEl.id = `localDdayLabel_${sid}`;
    body.appendChild(numEl);
    body.appendChild(lblEl);
    node.appendChild(body);
  } else if (widget.type === 'weather') {
    const body = document.createElement('div');
    body.className = 'local-weather-body';
    const current = document.createElement('div');
    current.className = 'local-wx-current';
    const iconEl = document.createElement('span');
    iconEl.className = 'local-wx-icon';
    iconEl.id = `localWxIcon_${sid}`;
    iconEl.textContent = '🌡️';
    const meta = document.createElement('div');
    meta.className = 'local-wx-meta';
    const tempEl = document.createElement('div');
    tempEl.className = 'local-wx-temp';
    tempEl.id = `localWxTemp_${sid}`;
    tempEl.textContent = '—';
    const labelEl = document.createElement('div');
    labelEl.className = 'local-wx-label';
    labelEl.id = `localWxLabel_${sid}`;
    labelEl.textContent = '불러오는 중…';
    const placeEl = document.createElement('div');
    placeEl.className = 'local-wx-place';
    placeEl.id = `localWxPlace_${sid}`;
    placeEl.textContent = widget.config?.placeName || widget.config?.loc || '';
    meta.appendChild(tempEl);
    meta.appendChild(labelEl);
    meta.appendChild(placeEl);
    current.appendChild(iconEl);
    current.appendChild(meta);
    const dailyEl = document.createElement('div');
    dailyEl.className = 'local-wx-daily';
    dailyEl.id = `localWxDaily_${sid}`;
    body.appendChild(current);
    body.appendChild(dailyEl);
    node.appendChild(body);
  }
  return node;
}

export function renderClockWidget(w){
  const el = document.getElementById(`localClock_${w.id}`);
  if (!el) return;
  const tz = w.config?.tz || 'Asia/Seoul';
  const fmt24 = w.config?.format24 !== false;
  try {
    const now = new Date();
    const dateFmt = new Intl.DateTimeFormat('ko-KR', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    });
    const timeFmt = new Intl.DateTimeFormat('ko-KR', {
      timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: !fmt24,
    });
    el.innerHTML = `<div class="local-clock-date">${dateFmt.format(now)}</div>`
      + `<div class="local-clock-time">${timeFmt.format(now)}</div>`;
  } catch {
    el.textContent = '잘못된 타임존';
  }
}

export function renderDdayWidget(w){
  const numEl = document.getElementById(`localDdayNum_${w.id}`);
  const lblEl = document.getElementById(`localDdayLabel_${w.id}`);
  if (!numEl || !lblEl) return;
  const days = computeDday(w.config?.date || '');
  if (days === null) {
    numEl.textContent = '—';
  } else if (days === 0) {
    numEl.textContent = 'D-Day';
  } else if (days > 0) {
    numEl.textContent = `D-${days}`;
  } else {
    numEl.textContent = `D+${Math.abs(days)}`;
  }
  lblEl.textContent = w.config?.label || w.title || 'D-Day';
}

function _pomoRemainingSec(w){
  const cfg = w.config || {};
  if (cfg.pausedMs != null) return Math.ceil(cfg.pausedMs / 1000);
  if (cfg.phase === 'idle' || !cfg.endsAt) {
    return (cfg.workMin ?? 25) * 60;
  }
  return Math.max(0, Math.ceil((cfg.endsAt - Date.now()) / 1000));
}

export function renderPomodoroWidget(w){
  const timeEl = document.getElementById(`localPomoTime_${w.id}`);
  const phaseEl = document.getElementById(`localPomoPhase_${w.id}`);
  const startBtn = document.getElementById(`localPomoStart_${w.id}`);
  if (!timeEl || !phaseEl) return;
  const cfg = w.config || {};
  const phase = cfg.phase || 'idle';
  const remain = _pomoRemainingSec(w);
  timeEl.textContent = formatPomoTime(remain);
  const phaseLabels = { idle: '대기', work: '집중', break: '휴식' };
  phaseEl.textContent = phaseLabels[phase] || '대기';
  if (startBtn) {
    startBtn.textContent = cfg.pausedMs != null ? '계속' : phase === 'idle' ? '시작' : '일시정지';
  }
}

function _ensurePomoTimer(){
  if (_localPomoTimer) return;
  _localPomoTimer = setInterval(() => {
    tickAllPomodoros();
  }, 1000);
}

function _stopPomoTimerIfIdle(){
  const active = (sessionState._widgetGridState?.widgets || []).some(
    (w) => w.type === 'pomodoro' && w.config?.phase && w.config.phase !== 'idle' && w.config.endsAt,
  );
  if (!active && _localPomoTimer) {
    clearInterval(_localPomoTimer);
    _localPomoTimer = null;
  }
}

function tickAllPomodoros(){
  if (!sessionState._widgetGridState?.widgets) return;
  let changed = false;
  for (const w of sessionState._widgetGridState.widgets.filter((x) => x.type === 'pomodoro')) {
    const cfg = w.config || {};
    if (cfg.phase === 'idle' || !cfg.endsAt) continue;
    if (Date.now() < cfg.endsAt) {
      renderPomodoroWidget(w);
      continue;
    }
    if (cfg.phase === 'work') {
      showToast('⏱ 집중 시간 완료! 휴식하세요');
      queueAlarmNotif({ type: 'pomo', label: '집중 완료', dt: new Date().toISOString() });
      cfg.phase = 'break';
      cfg.endsAt = Date.now() + (cfg.breakMin ?? 5) * 60_000;
    } else if (cfg.phase === 'break') {
      showToast('✅ 휴식 완료!');
      cfg.phase = 'idle';
      cfg.endsAt = null;
    }
    renderPomodoroWidget(w);
    changed = true;
  }
  if (changed && sessionState._widgetGridState) void saveState(sessionState._widgetGridState);
  _stopPomoTimerIfIdle();
}

function startPomodoroWidget(widgetId){
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  if (!w || w.type !== 'pomodoro') return;
  if (!w.config) w.config = {};
  const cfg = w.config;
  if (cfg.pausedMs != null) {
    cfg.endsAt = Date.now() + cfg.pausedMs;
    delete cfg.pausedMs;
  } else if (cfg.phase === 'idle' || !cfg.endsAt) {
    cfg.phase = 'work';
    cfg.endsAt = Date.now() + (cfg.workMin ?? 25) * 60_000;
  } else {
    cfg.pausedMs = Math.max(0, cfg.endsAt - Date.now());
    cfg.endsAt = null;
  }
  renderPomodoroWidget(w);
  _ensurePomoTimer();
  void saveState(sessionState._widgetGridState);
}

function resetPomodoroWidget(widgetId){
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  if (!w || w.type !== 'pomodoro') return;
  if (!w.config) w.config = {};
  w.config.phase = 'idle';
  delete w.config.pausedMs;
  w.config.endsAt = null;
  renderPomodoroWidget(w);
  void saveState(sessionState._widgetGridState);
  _stopPomoTimerIfIdle();
}

function bindStickyWidget(w){
  const ta = document.getElementById(`localSticky_${w.id}`);
  if (!ta) return;
  ta.value = w.text || '';
  if (w.config?.briefing) {
    ta.readOnly = true;
    queueMicrotask(()=>dashboardActions.updateBriefing?.());
    return;
  }
  ta.oninput = () => {
    const active = sessionState._widgetGridState?.widgets.find(item => item.id === w.id);
    if (active) active.text = ta.value;
    refreshWeekplans();
    const prev = _stickySaveTimers.get(w.id);
    if (prev) clearTimeout(prev);
    _stickySaveTimers.set(w.id, setTimeout(() => {
      _stickySaveTimers.delete(w.id);
      if (sessionState._widgetGridState) void saveState(sessionState._widgetGridState, {immediate:true});
    }, 200));
  };
}

function bindPomodoroWidget(w){
  const startBtn = document.getElementById(`localPomoStart_${w.id}`);
  const resetBtn = document.getElementById(`localPomoReset_${w.id}`);
  if (startBtn) startBtn.onclick = (e) => { e.stopPropagation(); startPomodoroWidget(w.id); };
  if (resetBtn) resetBtn.onclick = (e) => { e.stopPropagation(); resetPomodoroWidget(w.id); };
  renderPomodoroWidget(w);
  if (w.config?.phase && w.config.phase !== 'idle' && w.config.endsAt) _ensurePomoTimer();
}

function _formatWxWeekday(dateStr){
  if (!dateStr) return '—';
  try {
    const d = new Date(`${dateStr}T12:00:00`);
    return new Intl.DateTimeFormat('ko-KR', { weekday: 'short' }).format(d);
  } catch {
    return dateStr.slice(5);
  }
}

function renderWeatherWidget(w, data){
  const unit = w.config?.unit === 'f' ? 'f' : 'c';
  const tempEl = document.getElementById(`localWxTemp_${w.id}`);
  const labelEl = document.getElementById(`localWxLabel_${w.id}`);
  const placeEl = document.getElementById(`localWxPlace_${w.id}`);
  const iconEl = document.getElementById(`localWxIcon_${w.id}`);
  const dailyEl = document.getElementById(`localWxDaily_${w.id}`);
  if (!tempEl || !labelEl || !dailyEl) return;
  if (!data || data.error) {
    tempEl.textContent = '—';
    labelEl.textContent = data?.error || '데이터 없음';
    if (placeEl) placeEl.textContent = w.config?.placeName || w.config?.loc || '';
    if (iconEl) iconEl.textContent = '🌡️';
    dailyEl.innerHTML = '';
    return;
  }
  const cur = data.current || {};
  if (iconEl) iconEl.textContent = weatherCodeIcon(cur.code);
  tempEl.textContent = formatTemperature(cur.temp, unit);
  labelEl.textContent = weatherCodeLabel(cur.code);
  if (placeEl) placeEl.textContent = w.config?.placeName || w.config?.loc || '';
  const rows = (data.daily || []).slice(0, 5).map((day) => {
    const icon = weatherCodeIcon(day.code);
    const max = formatTemperature(day.max, unit);
    const min = formatTemperature(day.min, unit);
    return `<div class="local-wx-daily-row">`
      + `<span class="local-wx-day">${_formatWxWeekday(day.date)}</span>`
      + `<span class="local-wx-daily-icon">${icon}</span>`
      + `<span class="local-wx-range">${max} / ${min}</span>`
      + `</div>`;
  }).join('');
  dailyEl.innerHTML = rows;
}

export async function fetchWeatherForWidget(widgetId, { forceToast = false } = {}){
  if (isContentSyncPaused()) return;
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  if (!w || w.type !== 'weather') return;
  const cfg = w.config || {};
  const lat = cfg.latitude;
  const lon = cfg.longitude;
  const unit = cfg.unit === 'f' ? 'f' : 'c';
  if (lat == null || lon == null) {
    renderWeatherWidget(w, { error: '좌표 없음' });
    return;
  }
  const key = buildWeatherForecastKey(lat, lon, unit);
  const data = await fetchCached(
    _wxCache,
    key,
    DEFAULT_WEATHER_TTL_MS,
    () => fetchWeatherForecast({ latitude: lat, longitude: lon, unit }),
  );
  renderWeatherWidget(w, data);
  if (data?.error && forceToast) showToast(`☁️ 날씨: ${data.error}`);
}

export async function fetchAllWeatherWidgets({ forceToast = false } = {}){
  const widgets = (sessionState._widgetGridState?.widgets || []).filter((x) => x.type === 'weather');
  await Promise.all(widgets.map((w) => fetchWeatherForWidget(w.id, { forceToast })));
}

export function _ensureWxTimer(){
  if (_localWxTimer) return;
  _localWxTimer = setInterval(() => {
    if (isContentSyncPaused()) return;
    void fetchAllWeatherWidgets();
  }, DEFAULT_WEATHER_TTL_MS);
}

export function _stopWxTimerIfNone(){
  const hasWx = (sessionState._widgetGridState?.widgets || []).some((w) => w.type === 'weather');
  if (!hasWx && _localWxTimer) {
    clearInterval(_localWxTimer);
    _localWxTimer = null;
  }
}

export function _populateWeatherPlaceSelect(sel, places, selectedLat, selectedLon){
  if (!sel) return;
  sel.innerHTML = '';
  for (const p of places) {
    const opt = document.createElement('option');
    opt.value = `${p.lat},${p.lon}`;
    opt.textContent = p.label || p.name;
    opt.dataset.name = p.name;
    opt.dataset.lat = String(p.lat);
    opt.dataset.lon = String(p.lon);
    sel.appendChild(opt);
  }
  if (selectedLat != null && selectedLon != null) {
    const match = `${selectedLat},${selectedLon}`;
    const found = [...sel.options].find((o) => o.value === match);
    if (found) sel.value = match;
    else if (sel.options.length) sel.selectedIndex = 0;
  } else if (sel.options.length) {
    sel.selectedIndex = 0;
  }
}

export async function searchWeatherLocation(){
  const inp = document.getElementById('wsfWeatherLoc');
  const sel = document.getElementById('wsfWeatherPlace');
  const q = inp?.value?.trim();
  if (!q) {
    showToast('위치 이름을 입력하세요');
    return;
  }
  if (sel) sel.innerHTML = '<option>검색 중…</option>';
  const res = await fetchCached(
    _wxCache,
    buildGeocodeKey(q),
    DEFAULT_GEOCODE_TTL_MS,
    () => geocodeLocation(q),
  );
  _wxGeoResults.length = 0;
  if (res.error) {
    if (sel) sel.innerHTML = `<option value="">${res.error}</option>`;
    showToast(`☁️ ${res.error}`);
    return;
  }
  _wxGeoResults.push(...(res.places || []));
  _populateWeatherPlaceSelect(sel, _wxGeoResults);
}

function stopLocalWidgetTimers(){
  if (_localClockTimer) { clearInterval(_localClockTimer); _localClockTimer = null; }
  if (_localPomoTimer) { clearInterval(_localPomoTimer); _localPomoTimer = null; }
  if (_localWxTimer) { clearInterval(_localWxTimer); _localWxTimer = null; }
  for (const t of _stickySaveTimers.values()) clearTimeout(t);
  _stickySaveTimers.clear();
}

export function initLocalWidgetRuntimes(state){
  stopLocalWidgetTimers();
  mountWeekplans();
  const widgets = state?.widgets || [];
  for (const w of widgets) {
    if (w.type === 'clock') renderClockWidget(w);
    else if (w.type === 'sticky') bindStickyWidget(w);
    else if (w.type === 'pomodoro') bindPomodoroWidget(w);
    else if (w.type === 'dday') renderDdayWidget(w);
    else if (w.type === 'weather') renderWeatherWidget(w, null);
  }
  if (widgets.some((w) => w.type === 'clock')) {
    _localClockTimer = setInterval(() => {
      for (const w of (sessionState._widgetGridState?.widgets || []).filter((x) => x.type === 'clock')) {
        renderClockWidget(w);
      }
    }, 1000);
  }
  if (widgets.some((w) => w.type === 'pomodoro' && w.config?.phase !== 'idle' && w.config?.endsAt)) {
    _ensurePomoTimer();
  }
  if (widgets.some((w) => w.type === 'weather')) {
    void fetchAllWeatherWidgets({ forceToast: true });
    _ensureWxTimer();
  }
}

export function _stopPointerOnGeminiInput(el) {
  if (!el) return;
  const stop = (e) => e.stopPropagation();
  el.addEventListener('mousedown', stop);
  el.addEventListener('pointerdown', stop);
  el.addEventListener('click', stop);
  el.addEventListener('focusin', stop);
}
