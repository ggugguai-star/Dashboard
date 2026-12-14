import {
  DEFAULT_EVENTS_TTL_MS,
  buildCalendarEventsKey,
  createGoogleCache,
  fetchCached,
  invalidateCache,
} from "../google-cache.js";
import { DEFAULT_WEATHER_TTL_MS } from "../weather-api.js";
import { dashboardActions, sessionState } from "./session.js";
import { getCalendarEvents } from "../google-api.js";

export let _gcalCache = createGoogleCache();
export const _wxCache = createGoogleCache({ defaultTtlMs: DEFAULT_WEATHER_TTL_MS });
const GCAL_EVENTS_TTL_MS = DEFAULT_EVENTS_TTL_MS;
export const _calWidgetState = new Map();

// 교체된 캐시에 도착한 이전 계정의 응답은 새 위젯에 반영하지 않는다.
export function clearCalendarSession() {
  _gcalCache = createGoogleCache();
  for (const st of _calWidgetState.values()) {
    st.events = {};
    st.coverage = null;
    st.syncError = false;
    st.stickerScopes = null;
  }
  dashboardActions.refreshWeekplans?.();
}

// 'primary'와 실제 기본 캘린더 ID를 통일한다. 설정에 계정 주소를 추가로 남기지 않는다.
export async function calendarStickerScope(calendarId, calendars) {
  const account = calendars?.find(c => c.primary)?.id || sessionState._googleProfileCache?.email;
  if (!account) return '';
  const key = JSON.stringify([account, calendarId === 'primary' ? account : calendarId]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function resolveWidgetCalendarIds(widget) {
  if (!widget) return ['primary'];
  const ids = widget.source?.calendarIds;
  if (Array.isArray(ids) && ids.length) return [...ids];
  if (widget.source?.calendarId) return [widget.source.calendarId];
  return ['primary'];
}

export function resolvePrimaryCalendarId() {
  const widgets = sessionState._widgetGridState?.widgets;
  if (!Array.isArray(widgets)) return 'primary';
  const wid = sessionState._activeCalendarWidgetId
    || widgets.find((w) => w.type === 'calendar')?.id;
  const w = widgets.find((x) => x.id === wid);
  return resolveWidgetCalendarIds(w)[0] || 'primary';
}

export function getSelectedWsfCalendarIds() {
  const list = document.getElementById('wsfCalendarList');
  if (!list) return ['primary'];
  const ids = [...list.querySelectorAll('input[type="checkbox"]:checked')].map((el) => el.value);
  return ids.length ? ids : ['primary'];
}

export async function populateWsfCalendarList(widget) {
  const listEl = document.getElementById('wsfCalendarList');
  if (!listEl) return;
  const selected = new Set(resolveWidgetCalendarIds(widget));
  listEl.innerHTML = '<div class="wsf-cal-hint">불러오는 중...</div>';
  const res = await dashboardActions.fetchCalendarListCached();
  listEl.innerHTML = '';
  if (res.error) {
    listEl.textContent = '오류 ' + res.error;
    return;
  }
  const cals = res.calendars || [];
  if (!cals.length) {
    listEl.innerHTML = '<div class="wsf-cal-hint">캘린더가 없습니다</div>';
    return;
  }
  for (const c of cals) {
    const row = document.createElement('label');
    row.className = 'wsf-cal-check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = c.id;
    cb.checked = selected.has(c.id);
    const dot = document.createElement('span');
    dot.className = 'wsf-cal-dot';
    dot.style.background = c.backgroundColor || '#8b5cf6';
    const name = document.createElement('span');
    name.className = 'wsf-cal-name';
    name.textContent = c.summary + (c.primary ? ' (기본)' : '');
    row.appendChild(cb);
    row.appendChild(dot);
    row.appendChild(name);
    listEl.appendChild(row);
  }
}

export function calTierInlineLimit(widgetId) {
  const shell = document.querySelector(`.widget-cell[data-widget-id="${widgetId}"]`);
  const tier = shell?.dataset?.widgetTier || 'normal';
  const h = shell?.clientHeight || 0;
  if (tier === 'compact' || h < 220) return 0;
  if (tier === 'spacious' || h >= 360) return 4;
  if (h >= 300) return 3;
  return 2;
}

export function sortDayEvents(evs) {
  return [...evs].sort((a, b) => {
    if (a.allDay && !b.allDay) return -1;
    if (!a.allDay && b.allDay) return 1;
    if (a.t === '종일' && b.t !== '종일') return -1;
    if (a.t !== '종일' && b.t === '종일') return 1;
    return String(a.t).localeCompare(String(b.t));
  });
}

function buildCalendarColorMap(calendars) {
  const map = {};
  for (const c of calendars || []) {
    if (c?.id && c.backgroundColor) map[c.id] = c.backgroundColor;
  }
  return map;
}

export async function fetchWidgetCalendarEvents(widget, timeMin, timeMax) {
  const cache = _gcalCache;
  const ids = resolveWidgetCalendarIds(widget);
  const listRes = await dashboardActions.fetchCalendarListCached();
  const colorMap = buildCalendarColorMap(listRes.calendars);
  const stickerScopes = new Map();
  const merged = [];
  for (const calId of ids) {
    if (cache !== _gcalCache) return null;
    const result = await fetchCalendarEventsCached(calId, timeMin, timeMax);
    if (result.error) return {error: result.error};
    stickerScopes.set(calId, await calendarStickerScope(calId, listRes.calendars));
    for (const ev of result.events || []) {
      merged.push({ ...ev, _calendarId: calId });
    }
  }
  return cache === _gcalCache ? { events: merged, colorMap, stickerScopes, listError: listRes.error } : null;
}

export function setActiveCalendarWidget(widgetId) {
  sessionState._activeCalendarWidgetId = widgetId;
}

export function invalidateCalendarEventsCache(calendarId) {
  const id = calendarId ?? resolvePrimaryCalendarId();
  invalidateCache(_gcalCache, `cal:events:${id}`);
}

async function fetchCalendarEventsCached(calendarId, timeMin, timeMax) {
  const calId = calendarId ?? resolvePrimaryCalendarId();
  const key = buildCalendarEventsKey(calId, timeMin, timeMax);
  return fetchCached(
    _gcalCache,
    key,
    GCAL_EVENTS_TTL_MS,
    () => getCalendarEvents({ calendarId: calId, timeMin, timeMax }),
  );
}
