import { dashboardActions, sessionState } from "./session.js";
import { _p2, p, showToast } from "./ui-utils.js";
import { createCalendarEvent, deleteCalendarEvent, updateCalendarEvent } from "../google-api.js";
import { confirmChange } from "./desktop.js";
import { refreshPcEvents, renderCalForWidget, saveGoogleSticker, savePcEvent, syncAllCalendarWidgets } from "./agenda.js";
import { _gcalCache, calendarStickerScope, invalidateCalendarEventsCache, resolvePrimaryCalendarId } from "./calendar-cache.js";
import { stickerButton } from "./diary.js";

/* ════════════════════════════════════════
   일정 추가 다이얼로그
════════════════════════════════════════ */
var evdSelectedColor = '#60a5fa';

const EVD_COLORS = [
  { hex:'#c084fc', id:'1' }, { hex:'#6ee7b7', id:'2' },
  { hex:'#60a5fa', id:'3' }, { hex:'#f472b6', id:'4' },
  { hex:'#fbbf24', id:'5' }, { hex:'#fb923c', id:'6' },
  { hex:'#2dd4bf', id:'7' }, { hex:'#818cf8', id:'8' },
  { hex:'#4ade80', id:'9' }, { hex:'#f87171', id:'10'},
  { hex:'#94a3b8', id:'11'}, { hex:'#a78bfa', id:'1' },
];

function evdBuildColors(){
  const row = document.getElementById('evdColorRow');
  row.innerHTML = '';
  EVD_COLORS.forEach(({hex}) => {
    const sw = document.createElement('div');
    sw.className = 'evd-csw' + (hex === evdSelectedColor ? ' evd-csel' : '');
    sw.style.background = hex;
    sw.title = hex;
    sw.onclick = () => {
      evdSelectedColor = hex;
      row.querySelectorAll('.evd-csw').forEach(s => s.classList.remove('evd-csel'));
      sw.classList.add('evd-csel');
    };
    row.appendChild(sw);
  });
}

/* year/month(0-indexed)/day : 새 일정 추가
   existingEv : 수정 시 기존 이벤트 객체 전달 */
let evdDraft = null;

function eventFields() {
  const value = id => document.getElementById(id).value.trim();
  return {
    summary: value('evdTitle'), location: value('evdLocation'), description: value('evdDesc'),
    colorId: EVD_COLORS.find(c => c.hex === evdSelectedColor)?.id,
    date: value('evdDate'), allDay: document.getElementById('evdAllDay').checked,
    start: value('evdStartTime'), end: value('evdEndTime'),
  };
}

// 화면에는 첫 날짜만 있다. 날짜 이동 시 원래 종료일까지의 일수를 보존한다.
function calendarRange(fields, existing) {
  const { date, allDay, start, end } = fields;
  const span = existing && existing.allDay === allDay
    ? (Date.parse(existing.endDT?.slice(0,10)) - Date.parse(existing.startDT?.slice(0,10))) / 86400000 : 0;
  const days = Math.max(span || 0, allDay || end < start ? 1 : 0);
  const until = new Date(Date.parse(date) + days * 86400000).toISOString().slice(0,10);
  if (allDay) return { start:{date}, end:{date:until} };
  function timed(day, time, zone, previous) {
    const dateTime = day+'T'+time+':00';
    const offset = previous?.match(/(Z|[+-]\d\d:\d\d)$/)?.[0];
    if (!zone && offset) return {dateTime:dateTime+offset};
    return {dateTime, timeZone:zone || Intl.DateTimeFormat().resolvedOptions().timeZone};
  }
  return {
    start:timed(date,start,existing?.startTimeZone,existing?.startDT),
    end:timed(until,end,existing?.endTimeZone || existing?.startTimeZone,existing?.endDT),
  };
}

function calendarPatch(draft, after, range) {
  const before = draft.original;
  const patch = {};
  for (const key of ['summary','location','description','colorId']) {
    if (before[key] !== after[key]) patch[key] = after[key];
  }
  const moved = before.date !== after.date || before.allDay !== after.allDay;
  if (moved || (!after.allDay && before.start !== after.start)) patch.start = range.start;
  const crossesMidnight = !after.allDay && before.start !== after.start
    && range.end.dateTime.slice(0,10) !== draft.existing.endDT?.slice(0,10);
  if (moved || crossesMidnight || (!after.allDay && before.end !== after.end)) patch.end = range.end;
  return patch;
}

function alarmKey(id, scope) {
  return scope ? `google:${scope}:${id}` : id;
}

// 기존 백업의 Google 알림은 일정 ID로만 저장되어 있다. 다음 수정 때 계정별 키로 옮긴다.
function storedAlarmKey(ev) {
  if (!ev?.id) return null;
  const key = alarmKey(ev.id, ev.stickerScope);
  if (Object.hasOwn(sessionState.calAlarms, key)) return key;
  return Object.hasOwn(sessionState.calAlarms, ev.id) ? ev.id : null;
}

function colorIdToHex(id){
  const found = EVD_COLORS.find(c => c.id === String(id));
  return found ? found.hex : '#60a5fa';
}
let _tpCb = null, _tpChipEl = null;

function formatDateKor(ymd){
  if(!ymd) return '날짜 선택';
  const d = new Date(ymd + 'T00:00:00');
  const m = d.getMonth()+1, dy = d.getDate();
  return `${m}월 ${dy}일 (${'일월화수목금토'[d.getDay()]})`;
}
function formatTimeKor(hhmm){
  if(!hhmm) return '시간 선택';
  const [h,m] = hhmm.split(':').map(Number);
  const ap = h < 12 ? '오전' : '오후';
  const hr = h===0?12:h>12?h-12:h;
  return `${ap} ${hr}:${_p2(m)}`;
}
function formatDateTimeKor(dtStr){
  if(!dtStr) return '날짜/시간 선택';
  const [ymd, hhmm] = dtStr.split('T');
  return formatDateKor(ymd) + '  ' + formatTimeKor(hhmm ? hhmm.slice(0,5) : '');
}

/** `YYYY-MM-DDTHH:mm` 로컬 시각 → epoch (브라우저별 Date 파싱 차이 방지) */
export function parseLocalDateTime(dtStr) {
  if (!dtStr) return NaN;
  const m = String(dtStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0).getTime();
}

// ─── Setters (hidden input + chip 텍스트 동시 갱신) ───
export function setEvDate(ymd){
  document.getElementById('evdDate').value = ymd;
  document.getElementById('evdDateChip').textContent = formatDateKor(ymd);
}
export function setEvTime(inputId, hhmm){
  document.getElementById(inputId).value = hhmm;
  const chipId = inputId==='evdStartTime' ? 'evdStartChip' : 'evdEndChip';
  document.getElementById(chipId).textContent = formatTimeKor(hhmm);
}
export function splitDtStr(dtStr) {
  if (!dtStr) return { ymd: '', hm: '09:00' };
  const [ymd, rest] = String(dtStr).split('T');
  return { ymd: ymd || '', hm: (rest || '09:00').slice(0, 5) };
}
export function updateDtChipPair(dateChipId, timeChipId, dtStr) {
  const { ymd, hm } = splitDtStr(dtStr);
  const dateEl = document.getElementById(dateChipId);
  const timeEl = document.getElementById(timeChipId);
  if (dateEl) dateEl.textContent = ymd ? formatDateKor(ymd) : '날짜 선택';
  if (timeEl) timeEl.textContent = hm ? formatTimeKor(hm) : '시간 선택';
}
export function setEvAlarmDT(dtStr){
  document.getElementById('evdAlarmDT').value = dtStr;
  updateDtChipPair('evdAlarmDateChip', 'evdAlarmTimeChip', dtStr);
}
export function setAmpDt(dtStr){
  document.getElementById('ampDtInput').value = dtStr;
  updateDtChipPair('ampDateChip', 'ampTimeChip', dtStr);
}
export function mergeDtYmdHm(ymd, hm) {
  const y = ymd || new Date().toISOString().slice(0, 10);
  const t = hm || '09:00';
  return `${y}T${t}`;
}

// ─── 날짜 피커 ───
export function openChipDatePicker(chipEl, selYmd, callback){
  closeChipTimePicker();
  sessionState._dpCb = callback; sessionState._dpChipEl = chipEl; sessionState._dpSelYmd = selYmd || '';
  const d = selYmd ? new Date(selYmd+'T00:00:00') : new Date();
  sessionState._dpYear = d.getFullYear(); sessionState._dpMonth = d.getMonth();
  _renderDpMonth();

  const picker = document.getElementById('evdDatePicker');
  const r = chipEl.getBoundingClientRect();
  let top  = r.bottom + 6, left = r.left;
  if(left + 252 > window.innerWidth)  left = window.innerWidth  - 258;
  if(top  + 310 > window.innerHeight) top  = r.top - 314;
  picker.style.top = top+'px'; picker.style.left = left+'px';
  picker.classList.add('dp-open');
  chipEl.classList.add('chip-open');
  // alarmMiniOverlay가 피커 클릭을 가로채지 않도록 일시 비활성
  const ov = document.getElementById('alarmMiniOverlay');
  if(ov && ov.style.display !== 'none') ov.style.pointerEvents = 'none';
  setTimeout(()=> document.addEventListener('mousedown', _dpOutside), 0);
}
function _dpOutside(e){
  const p = document.getElementById('evdDatePicker');
  if(!p.contains(e.target) && e.target !== sessionState._dpChipEl){ closeChipDatePicker(false); }
  else setTimeout(()=> document.addEventListener('mousedown', _dpOutside, {once:true}), 0);
}
function closeChipDatePicker(fromSelect){
  const p = document.getElementById('evdDatePicker');
  p.classList.remove('dp-open');
  document.removeEventListener('mousedown', _dpOutside);
  if(!fromSelect && sessionState._dpChipEl) sessionState._dpChipEl.classList.remove('chip-open');
  // 시간 피커가 연속으로 열리지 않는 경우에만 overlay 복원
  if(!fromSelect){
    const ov = document.getElementById('alarmMiniOverlay');
    if(ov) ov.style.pointerEvents = '';
  }
}
export function _renderDpMonth(){
  document.getElementById('evdDpMonthLbl').textContent = `${sessionState._dpYear}년 ${sessionState._dpMonth+1}월`;
  const box = document.getElementById('evdDpDays'); box.innerHTML = '';
  const firstDay = new Date(sessionState._dpYear, sessionState._dpMonth, 1).getDay();
  const lastDate = new Date(sessionState._dpYear, sessionState._dpMonth+1, 0).getDate();
  const todayStr = new Date().toISOString().slice(0,10);
  for(let i=0; i<firstDay; i++){
    const e = document.createElement('div'); e.className='evd-dp-day dp-empty'; box.appendChild(e);
  }
  for(let d=1; d<=lastDate; d++){
    const ymd = `${sessionState._dpYear}-${_p2(sessionState._dpMonth+1)}-${_p2(d)}`;
    const el  = document.createElement('div'); el.className='evd-dp-day';
    if(ymd===todayStr) el.classList.add('dp-today');
    if(ymd===sessionState._dpSelYmd) el.classList.add('dp-sel');
    el.textContent = d;
    el.addEventListener('mousedown', ev=>{
      ev.stopPropagation();
      sessionState._dpSelYmd = ymd;
      const cb = sessionState._dpCb, chip = sessionState._dpChipEl;
      closeChipDatePicker(true);
      if(chip) chip.classList.remove('chip-open');
      if(cb) cb(ymd);
    });
    box.appendChild(el);
  }
}

// ─── 시간 피커 (options.minuteStep: 1=알림, 30=일정 시작/종료 기본) ───
export function openChipTimePicker(chipEl, curHhmm, callback, options = {}){
  const minuteStep = options.minuteStep ?? 30;
  const ov = document.getElementById('alarmMiniOverlay');
  if(ov && ov.style.display !== 'none') ov.style.pointerEvents = 'none';
  closeChipDatePicker(false);
  _tpCb = callback; _tpChipEl = chipEl;
  const picker = document.getElementById('evdTimePicker');
  picker.innerHTML = '';
  picker.classList.remove('tp-dual');
  const [ch, cm] = (curHhmm || '09:00').split(':').map(Number);
  let selEl = null;

  if (minuteStep === 1) {
    picker.classList.add('tp-dual');
    let selH = Number.isFinite(ch) ? ch : 9;
    let selM = Number.isFinite(cm) ? cm : 0;

    const colH = document.createElement('div');
    colH.className = 'evd-tp-col';
    colH.innerHTML = '<div class="evd-tp-col-hdr">시</div>';
    const colM = document.createElement('div');
    colM.className = 'evd-tp-col';
    colM.innerHTML = '<div class="evd-tp-col-hdr">분</div>';

    const paintSel = () => {
      colH.querySelectorAll('.evd-tp-item').forEach(el => {
        el.classList.toggle('tp-sel', parseInt(el.dataset.h, 10) === selH);
      });
      colM.querySelectorAll('.evd-tp-item').forEach(el => {
        el.classList.toggle('tp-sel', parseInt(el.dataset.m, 10) === selM);
      });
    };

    for (let h = 0; h < 24; h++) {
      const hhmm = `${_p2(h)}:00`;
      const item = document.createElement('div');
      item.className = 'evd-tp-item';
      item.dataset.h = String(h);
      item.textContent = formatTimeKor(hhmm);
      if (h === selH) { item.classList.add('tp-sel'); selEl = item; }
      item.addEventListener('mousedown', ev => {
        ev.stopPropagation();
        selH = h;
        paintSel();
      });
      colH.appendChild(item);
    }

    for (let m = 0; m < 60; m++) {
      const item = document.createElement('div');
      item.className = 'evd-tp-item';
      item.dataset.m = String(m);
      item.textContent = `${m}분`;
      if (m === selM) {
        item.classList.add('tp-sel');
        if (!selEl) selEl = item;
      }
      item.addEventListener('mousedown', ev => {
        ev.stopPropagation();
        selM = m;
        const hhmm = `${_p2(selH)}:${_p2(selM)}`;
        const cb = _tpCb;
        const chip = _tpChipEl;
        closeChipTimePicker();
        if (chip) chip.classList.remove('chip-open');
        if (cb) cb(hhmm);
      });
      colM.appendChild(item);
    }

    picker.appendChild(colH);
    picker.appendChild(colM);
  } else {
    for (let h = 0; h < 24; h++) {
      for (const m of [0, 30]) {
        const hhmm = `${_p2(h)}:${_p2(m)}`;
        const item = document.createElement('div');
        item.className = 'evd-tp-item';
        item.textContent = formatTimeKor(hhmm);
        if (h === ch && m === cm) { item.classList.add('tp-sel'); selEl = item; }
        item.addEventListener('mousedown', ev => {
          ev.stopPropagation();
          const cb = _tpCb;
          const chip = _tpChipEl;
          closeChipTimePicker();
          if (chip) chip.classList.remove('chip-open');
          if (cb) cb(hhmm);
        });
        picker.appendChild(item);
      }
    }
  }

  const r = chipEl.getBoundingClientRect();
  let top = r.bottom + 4;
  let left = r.left;
  const pickerW = minuteStep === 1 ? 200 : 152;
  const pickerH = minuteStep === 1 ? 260 : 222;
  if (left + pickerW > window.innerWidth) left = window.innerWidth - pickerW - 6;
  if (top + pickerH > window.innerHeight) top = r.top - pickerH - 4;
  picker.style.top = top + 'px';
  picker.style.left = left + 'px';
  picker.classList.add('tp-open');
  chipEl.classList.add('chip-open');
  if (selEl) setTimeout(() => selEl.scrollIntoView({ block: 'center', behavior: 'instant' }), 0);
  setTimeout(() => document.addEventListener('mousedown', _tpOutside), 0);
}
function _tpOutside(e){
  const p = document.getElementById('evdTimePicker');
  if(!p.contains(e.target) && e.target !== _tpChipEl) closeChipTimePicker();
  else setTimeout(()=> document.addEventListener('mousedown', _tpOutside, {once:true}), 0);
}
function closeChipTimePicker(){
  const p = document.getElementById('evdTimePicker');
  p.classList.remove('tp-open', 'tp-dual');
  document.removeEventListener('mousedown', _tpOutside);
  if(_tpChipEl) _tpChipEl.classList.remove('chip-open');
  _tpCb=null; _tpChipEl=null;
  // overlay 포인터 이벤트 복원
  const ov = document.getElementById('alarmMiniOverlay');
  if(ov) ov.style.pointerEvents = '';
}
/* ════════════════════════════════════════ */

export function openEvDialog(year, month, day, existingEv){
  const editRange = existingEv?.editRange;
  if (editRange) existingEv = { ...existingEv, ...editRange };
  const draft = evdDraft = {
    existing: existingEv,
    id: existingEv?.id,
    calendarId: existingEv?.calendarId || resolvePrimaryCalendarId(),
    cache: _gcalCache,
    sticker: existingEv?.sticker || '',
    scope: existingEv?.stickerScope,
    alarmKey: storedAlarmKey(existingEv),
  };
  const title = document.getElementById('evdTitle');
  const trigger = stickerButton(draft.sticker, '일정 꾸미기', marker => { draft.sticker = marker; });
  title.parentElement.querySelector('.diary-trigger')?.remove();
  title.before(trigger);
  const isEdit = !!existingEv;
  document.getElementById('eventHeading').textContent = editRange ? '일정 수정 · '+editRange.label : isEdit ? '일정 수정' : '일정 추가';
  const target = document.getElementById('evdTarget');
  target.value = isEdit ? (existingEv.local ? 'pc' : 'google') : (document.getElementById('tbGoogleUser')?.classList.contains('is-offline') ? 'pc' : 'google');
  target.disabled = isEdit;
  const remove = document.getElementById('evdDeleteBtn');
  remove.hidden = !draft.id;
  remove.disabled = false;
  remove.onclick = () => deleteFromEditor(draft);
  document.getElementById('evdSaveTxt').textContent = isEdit ? '수정 저장' : '저장';

  if(isEdit){
    const allDay  = existingEv.allDay;
    const startDT = existingEv.startDT || '';
    const endDT   = existingEv.endDT   || '';
    const dateStr = startDT.slice(0,10) || `${year}-${p(month+1)}-${p(day)}`;
    const startT  = allDay ? '09:00' : startDT.slice(11,16);
    const endT    = allDay ? '10:00' : endDT.slice(11,16);
    evdSelectedColor = colorIdToHex(existingEv.colorId);
    document.getElementById('evdTitle').value    = existingEv.title || '';
    setEvDate(dateStr);
    document.getElementById('evdAllDay').checked = allDay;
    setEvTime('evdStartTime', startT);
    setEvTime('evdEndTime', endT);
    document.getElementById('evdLocation').value = existingEv.location    || '';
    document.getElementById('evdDesc').value     = existingEv.description || '';
    document.getElementById('evdTimeRow').style.display = allDay ? 'none' : '';
  } else {
    evdSelectedColor = '#60a5fa';
    const dateStr = `${year}-${p(month+1)}-${p(day)}`;
    document.getElementById('evdTitle').value    = '';
    setEvDate(dateStr);
    document.getElementById('evdAllDay').checked = false;
    const _now = new Date();
    const _startHm = `${_p2(_now.getHours())}:${_p2(_now.getMinutes())}`;
    const _endHm   = `${_p2((_now.getHours() + 1) % 24)}:${_p2(_now.getMinutes())}`;
    setEvTime('evdStartTime', _startHm);
    setEvTime('evdEndTime',   _endHm);
    document.getElementById('evdLocation').value = '';
    document.getElementById('evdDesc').value     = '';
    document.getElementById('evdTimeRow').style.display = '';
  }

  // 알림 필드 복원
  const alarmChkEl = document.getElementById('evdAlarmChk');
  if(draft.alarmKey){
    alarmChkEl.checked = true;
    setEvAlarmDT(sessionState.calAlarms[draft.alarmKey].alarmDT.slice(0,16));
    document.getElementById('evdAlarmDtWrap').style.display = '';
  } else {
    alarmChkEl.checked = false;
    document.getElementById('evdAlarmDT').value = '';
    document.getElementById('evdAlarmDtWrap').style.display = 'none';
  }

  draft.original = eventFields();
  document.getElementById('evdSaveBtn').disabled = false;
  evdBuildColors();
  document.getElementById('evDialog').classList.add('evd-open');
  setTimeout(() => { if (draft === evdDraft && !document.querySelector('dialog[open]')) title.focus(); }, 80);
}

export function closeEvDialog(){
  document.getElementById('evDialog').classList.remove('evd-open');
  closeChipDatePicker(false);
  closeChipTimePicker();
  evdDraft = null;
}

export function evdToggleAllDay(){
  const allDay = document.getElementById('evdAllDay').checked;
  document.getElementById('evdTimeRow').style.display = allDay ? 'none' : '';
}

export async function saveEvDialog(){
  const draft = evdDraft;
  if (!draft || document.getElementById('evdSaveBtn').disabled) return;
  const { id: evdEditingId, calendarId: calId, sticker } = draft;
  const fields = eventFields();
  const { summary:title, date:dateStr, allDay, start:startTime, end:endTime, location, description:desc, colorId } = fields;
  if(!title){ document.getElementById('evdTitle').focus(); showToast('⚠️ 제목을 입력해주세요'); return; }
  const local = document.getElementById('evdTarget').value === 'pc';
  const editingGoogle = !local && !!evdEditingId;
  if (!Number.isFinite(Date.parse(dateStr))) { showToast('날짜를 확인해 주세요.'); return; }
  const range = calendarRange(fields, editingGoogle ? draft.existing : null);
  const event = editingGoogle ? calendarPatch(draft, fields, range) : {
    summary: title,
    ...(location && { location }),
    ...(desc     && { description: desc }),
    ...(colorId  && { colorId }),
    ...range,
  };
  const deviceOnly = editingGoogle && !Object.keys(event).length;
  if ((event.start || event.end) && !allDay && endTime === startTime && range.end.dateTime.slice(0,10) === dateStr) {
    showToast('종료 시간을 다르게 설정해 주세요.'); return;
  }

  const btn = document.getElementById('evdSaveBtn');
  const txt = document.getElementById('evdSaveTxt');
  const alarmChecked = document.getElementById('evdAlarmChk').checked;
  const alarmDtVal = document.getElementById('evdAlarmDT').value;
  btn.disabled = true; txt.textContent = '저장 중...';
  document.getElementById('evdDeleteBtn').disabled = true;

  try {
    let scope = draft.scope;
    if (!local && (sticker || alarmChecked) && !scope) {
      const list = await dashboardActions.fetchCalendarListCached();
      scope = await calendarStickerScope(calId, list.calendars);
      if (draft !== evdDraft) return;
      if (!scope && sticker) throw new Error('꾸미기를 저장하려면 Google 계정 연결을 확인해 주세요.');
    }
    if (!local && draft.cache !== _gcalCache) throw new Error('Google 계정이 변경되었습니다. 일정을 다시 열어 주세요.');
    const wasEditing = Boolean(evdEditingId);
    const result = local ? await savePcEvent({
      id: evdEditingId || 'local-' + crypto.randomUUID(), title, allDay, location,
      description:desc, colorId, color:evdSelectedColor, local:true, t:allDay ? '종일' : startTime,
      startDT:event.start.dateTime || dateStr, endDT:event.end.dateTime || event.end.date,
      ...(sticker && { sticker }),
    }) : deviceOnly ? {id:evdEditingId} : evdEditingId
      ? await updateCalendarEvent(evdEditingId, event, { calendarId: calId })
      : await createCalendarEvent(event, { calendarId: calId });

    if(result.error) throw new Error(result.error);
    if (!local && draft.cache !== _gcalCache) {
      if (draft === evdDraft) closeEvDialog();
      showToast('계정이 바뀌었습니다. 원래 계정에서 일정을 확인해 주세요.');
      return;
    }
    const savedEventId = result.event?.id || result.id || evdEditingId;
    let message = wasEditing ? '일정을 수정했어요' : '일정을 추가했어요';
    if (!local) {
      try {
        await saveGoogleSticker(scope, savedEventId, sticker);
      } catch (error) {
        if (deviceOnly) throw error;
        // Google 저장이 끝난 신규 일정을 재시도로 중복 생성하지 않는다.
        message = 'Google 일정은 저장했지만 이 PC에 스티커를 저장하지 못했어요.';
      }
    }
    if (savedEventId && (alarmChecked || draft.alarmKey)) {
      // 알림 저장
      if (draft.alarmKey) delete sessionState.calAlarms[draft.alarmKey];
      if (alarmChecked && alarmDtVal && parseLocalDateTime(alarmDtVal) > Date.now()) {
        sessionState.calAlarms[alarmKey(savedEventId, scope)] = { alarmDT: alarmDtVal, title };
      }
      dashboardActions.saveCalAlarms();
    }
    if (draft === evdDraft) closeEvDialog();
    showToast(message);
    if (local || deviceOnly) { refreshPcEvents(dateStr); return; }
    invalidateCalendarEventsCache(calId);
    await syncAllCalendarWidgets();
    if (sessionState._activeCalendarWidgetId) renderCalForWidget(sessionState._activeCalendarWidgetId);
  } catch(e){
    showToast('❌ ' + e.message);
    if (draft !== evdDraft) return;
    btn.disabled = false;
    document.getElementById('evdDeleteBtn').disabled = false;
    txt.textContent = evdEditingId ? '수정 저장' : '저장';
  }
}

/* ════════════════════════════════════════
   캘린더 이벤트 우클릭 컨텍스트 메뉴
════════════════════════════════════════ */
var _cevCtxEvent = null;

export function openCevCtx(x, y, ev){
  _cevCtxEvent = ev;
  const menu = document.getElementById('cevCtxMenu');
  const left = Math.min(x, window.innerWidth  - 158);
  const top  = Math.min(y, window.innerHeight -  88);
  menu.style.left = left + 'px';
  menu.style.top  = top  + 'px';
  menu.classList.add('cev-open');
  document.getElementById('cevCtxOverlay').classList.add('cev-open');
}

export function closeCevCtx(){
  document.getElementById('cevCtxMenu').classList.remove('cev-open');
  document.getElementById('cevCtxOverlay').classList.remove('cev-open');
  _cevCtxEvent = null;
}

export function cevCtxEdit(){
  const ev = _cevCtxEvent; closeCevCtx(); if(!ev) return;
  const dateStr = ev.startDT?.slice(0,10) || '';
  const [y,m,d] = dateStr ? dateStr.split('-').map(Number) : [sessionState.CY, sessionState.CM+1, sessionState.CS];
  openEvDialog(y, m-1, d, ev);
}

export async function cevCtxDelete(){
  const ev = _cevCtxEvent; closeCevCtx(); if(!ev?.id) return;
  await removeCalendarEvent(ev);
}

async function deleteFromEditor(draft){
  const save = document.getElementById('evdSaveBtn');
  const remove = document.getElementById('evdDeleteBtn');
  if (draft !== evdDraft || !draft.id || save.disabled || remove.disabled) return;
  save.disabled = remove.disabled = true;
  try {
    await removeCalendarEvent(draft.existing, draft);
  } finally {
    if (draft === evdDraft) save.disabled = remove.disabled = false;
  }
}

async function removeCalendarEvent(ev, draft){
  const cache = draft?.cache ?? _gcalCache;
  const calId = draft?.calendarId || ev.calendarId || resolvePrimaryCalendarId();
  const source = ev.local ? '이 PC' : 'Google 캘린더';
  if (!await confirmChange(source + '에서 「' + ev.title + '」 일정을 삭제할까요?')) return;
  if (draft && draft !== evdDraft) return;
  if (!ev.local && cache !== _gcalCache) {
    showToast('Google 계정이 변경되었습니다. 일정을 다시 열어 주세요.');
    return;
  }
  showToast('삭제 중…');
  try {
    const result = ev.local ? await savePcEvent(ev, true) : await deleteCalendarEvent(ev.id, { calendarId: calId });
    if (!ev.local && cache !== _gcalCache) {
      if (draft === evdDraft) closeEvDialog();
      showToast('계정이 바뀌었습니다. 원래 계정에서 일정을 확인해 주세요.');
      return;
    }
    if(result.error) showToast('❌ ' + result.error);
    else {
      if (draft === evdDraft) closeEvDialog();
      let message = '일정을 삭제했어요';
      if (!ev.local) {
        invalidateCalendarEventsCache(calId);
        try { await saveGoogleSticker(ev.stickerScope, ev.id, ''); }
        catch { message = 'Google 일정은 삭제했지만 이 PC의 스티커를 정리하지 못했어요.'; }
      }
      const key = storedAlarmKey(ev);
      if (key) { delete sessionState.calAlarms[key]; dashboardActions.saveCalAlarms(); }
      showToast(message);
      if (ev.local) { refreshPcEvents(); return; }
      if (!await syncAllCalendarWidgets()) showToast('Google 일정은 삭제했지만 새로고침하지 못했어요. 다시 동기화해 주세요.');
      if (sessionState._activeCalendarWidgetId) renderCalForWidget(sessionState._activeCalendarWidgetId);
    }
  } catch(e){ showToast('❌ ' + e.message); }
}
