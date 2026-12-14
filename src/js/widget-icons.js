import { markerFor, stickerNode } from './diary.js';
import { icon as desktopIcon } from "./desktop.js";
import { dashboardActions, sessionState } from "./session.js";
import { openExternalUrl } from "./native-bridge.js";

export const SP_WIDGET_TYPE_LABELS = {
  weekplan: '주간 계획표',
  calendar: '캘린더', drive: '앨범', todo: '메모 · 할 일',
  gsheets: 'Google Sheets', gslides: 'Google Slides', gdocs: 'Google Docs',
  category: '카테고리',
  clock: '시계', sticky: '스티키 메모', pomodoro: '뽀모도로', dday: 'D-Day',
  weather: '날씨', gemini: 'Gemini',
};
export const SP_WIDGET_TYPE_ICONS = {
  weekplan: '📒',
  calendar: '📅', drive: '📷', todo: '✅',
  gsheets: '📊', gslides: '📽', gdocs: '📄',
  category: '📚', clock: '🕐', sticky: '📝',
  pomodoro: '🍅', dday: '📆', weather: '🌤', gemini: '🤖',
};

/* Google Workspace 브랜드 아이콘 (2024~2025 앱 런처 기준) */
export const GDRIVE_ICON_MARKER = '__gdrive__';
export const GCAL_ICON_MARKER = '__gcal__';
export const GTASK_ICON_MARKER = '__gtask__';
export const GEMINI_ICON_MARKER = '__gemini__';
const GSHEETS_ICON_MARKER = '__gsheets__';
const GSLIDES_ICON_MARKER = '__gslides__';
const GDOCS_ICON_MARKER = '__gdocs__';
export const WEEKLY_PLAN_ICON_MARKER = '__weekly_plan__';

const WIDGET_UI_SVGS = {
  [WEEKLY_PLAN_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
  <defs>
    <linearGradient id="wpHdrGrad" x1="5" y1="3" x2="19" y2="21" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ECE8FF"/>
      <stop offset="1" stop-color="#DCEEFF"/>
    </linearGradient>
  </defs>
  <rect x="3.5" y="3" width="17" height="18" rx="4.2" fill="url(#wpHdrGrad)" stroke="rgba(110,91,242,0.28)" stroke-width="1.1"/>
  <rect x="5.5" y="5" width="13" height="2.2" rx="1.1" fill="#6E5BF2" fill-opacity="0.22"/>
  <circle cx="7.2" cy="9.2" r="0.9" fill="#7c3aed"/><circle cx="9.8" cy="9.2" r="0.9" fill="#7c3aed"/>
  <circle cx="12.4" cy="9.2" r="0.9" fill="#7c3aed"/><circle cx="15" cy="9.2" r="0.9" fill="#7c3aed"/>
  <circle cx="17.6" cy="9.2" r="0.9" fill="#7c3aed"/>
  <rect x="6" y="11.5" width="12" height="7.5" rx="2" fill="#BFDBFE" fill-opacity="0.55"/>
  <circle cx="8.8" cy="14.2" r="1.5" fill="#F7B955"/>
  <path d="M6 18.2 L10 15.2 L13.5 17 L18 13.8 L18 18.2 Z" fill="#34C77B" fill-opacity="0.75"/>
</svg>`,
};

const GOOGLE_BRAND_SVGS = {
  /* Google Drive — 공식 6색 제품 로고 */
  [GDRIVE_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 87.3 78" width="20" height="18" aria-hidden="true">
  <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3L27.5 53H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066DA"/>
  <path d="M43.65 25L29.9 0c-1.35.8-2.5 1.9-3.3 3.3L1.2 48.5C.4 49.9 0 51.45 0 53h27.5z" fill="#00AC47"/>
  <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.85-1.45 1.25-3.1 1.25-4.75H60l5.55 10.55z" fill="#EA4335"/>
  <path d="M43.65 25l13.75-25c-1.35-.8-2.9-1.2-4.5-1.2H34.4c-1.6 0-3.15.45-4.5 1.2z" fill="#00832D"/>
  <path d="M60 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.5c1.6 0 3.15-.45 4.5-1.2z" fill="#2684FC"/>
  <path d="M73.4 26.5l-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 60 53h27.4c0-1.55-.4-3.1-1.2-4.5z" fill="#FFBA00"/>
</svg>`,
  /* Google Calendar — 2024 앱 런처 (파란 사각 + 상단 밴드 + 31) */
  [GCAL_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
  <rect x="3" y="3" width="18" height="18" rx="3.8" fill="#1A73E8"/>
  <path fill="#4285F4" d="M3 7.4C3 5.52 4.52 4 6.4 4h11.2C19.48 4 21 5.52 21 7.4V9H3V7.4z"/>
  <text x="12" y="17.2" text-anchor="middle" fill="#FFFFFF" font-size="9.5" font-weight="500" font-family="Google Sans,Roboto,Arial,sans-serif">31</text>
</svg>`,
  /* Google Tasks — 2024~2025 앱 런처 (파란 그라데이션 스쿼클 + 3D 립 + 체크) */
  [GTASK_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
  <defs>
    <linearGradient id="gtaskBrandGrad" x1="12" y1="2.8" x2="12" y2="18.5" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#1A73E8"/>
      <stop offset="0.42" stop-color="#4285F4"/>
      <stop offset="1" stop-color="#AECBFA"/>
    </linearGradient>
  </defs>
  <rect x="4" y="5.4" width="16" height="15.6" rx="5.2" fill="#1967D2"/>
  <rect x="3" y="3.2" width="18" height="16.2" rx="5.6" fill="url(#gtaskBrandGrad)"/>
  <path fill="#1967D2" fill-opacity="0.22" d="M3 14.8h18v4.6c0 .9-4.03 1.7-9 1.7S3 20.3 3 19.4V14.8z"/>
  <path fill="#FFFFFF" d="M10.15 15.75 7.35 13l1.4-1.4 1.4 1.4 4.35-4.35 1.4 1.4z"/>
</svg>`,
  /* Google Gemini — 2024 스파클 (4각 별 + 멀티컬러 그라데이션) */
  [GEMINI_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
  <defs>
    <linearGradient id="geminiBrandGrad" x1="4" y1="1.5" x2="20" y2="22.5" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#EA4335"/>
      <stop offset="0.22" stop-color="#FBBC04"/>
      <stop offset="0.48" stop-color="#34A853"/>
      <stop offset="0.72" stop-color="#4285F4"/>
      <stop offset="1" stop-color="#8E55EA"/>
    </linearGradient>
  </defs>
  <path fill="url(#geminiBrandGrad)" d="M12 2.2c.92 4.08 4 7.16 8.08 8-.08 4.08-3.16 7.16-8.08 8-.92-4.08-4-7.16-8.08-8 4.08-.84 7.16-3.92 8.08-8z"/>
</svg>`,
  /* Google Sheets — 세로 라운드 + 녹색 그라데이션 + 흰 격자 */
  [GSHEETS_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
  <defs>
    <linearGradient id="gsheetsBrandGrad" x1="12" y1="3" x2="12" y2="21" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#34A853"/>
      <stop offset="1" stop-color="#0D652D"/>
    </linearGradient>
  </defs>
  <rect x="5" y="3" width="14" height="18" rx="3.2" fill="url(#gsheetsBrandGrad)"/>
  <line x1="8" y1="8.5" x2="16" y2="8.5" stroke="#FFFFFF" stroke-width="1.25" stroke-linecap="round"/>
  <line x1="8" y1="12.5" x2="16" y2="12.5" stroke="#FFFFFF" stroke-width="1.25" stroke-linecap="round"/>
  <line x1="11" y1="8.5" x2="11" y2="16.5" stroke="#FFFFFF" stroke-width="1.25" stroke-linecap="round"/>
</svg>`,
  /* Google Slides — 가로 라운드 + 노란/골드 그라데이션 + 흰 슬라이드 윤곽 */
  [GSLIDES_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
  <defs>
    <linearGradient id="gslidesBrandGrad" x1="3" y1="12" x2="21" y2="12" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#FBBC04"/>
      <stop offset="1" stop-color="#F29900"/>
    </linearGradient>
  </defs>
  <rect x="3" y="7" width="18" height="10" rx="2.8" fill="url(#gslidesBrandGrad)"/>
  <rect x="6" y="9.5" width="12" height="6.5" rx="1" fill="none" stroke="#FFFFFF" stroke-width="1.3"/>
</svg>`,
  /* Google Docs — 세로 라운드 + 파란 그라데이션 + 흰 가로줄 3개 */
  [GDOCS_ICON_MARKER]: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
  <defs>
    <linearGradient id="gdocsBrandGrad" x1="12" y1="3" x2="12" y2="21" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#4285F4"/>
      <stop offset="1" stop-color="#1967D2"/>
    </linearGradient>
  </defs>
  <rect x="6" y="3" width="12" height="18" rx="2.8" fill="url(#gdocsBrandGrad)"/>
  <line x1="9" y1="8" x2="15" y2="8" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
  <line x1="9" y1="12" x2="14" y2="12" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
  <line x1="9" y1="16" x2="12.5" y2="16" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
</svg>`,
};

export const GOOGLE_BRAND_TITLES = {
  [GDRIVE_ICON_MARKER]: 'Google Drive',
  [GCAL_ICON_MARKER]: 'Google Calendar',
  [GTASK_ICON_MARKER]: 'Google Tasks',
  [GEMINI_ICON_MARKER]: 'Google Gemini',
  [GSHEETS_ICON_MARKER]: 'Google Sheets',
  [GSLIDES_ICON_MARKER]: 'Google Slides',
  [GDOCS_ICON_MARKER]: 'Google Docs',
};

export const WIDGET_BRAND_ICON = {
  calendar: GCAL_ICON_MARKER,
  drive: WEEKLY_PLAN_ICON_MARKER,
  gemini: GEMINI_ICON_MARKER,
  gsheets: GSHEETS_ICON_MARKER,
  gslides: GSLIDES_ICON_MARKER,
  gdocs: GDOCS_ICON_MARKER,
};

export const GWORKSPACE_WIDGET_TYPES = ['gsheets', 'gslides', 'gdocs'];

export const GWORKSPACE_WIDGET_CONFIG = {
  gsheets: {
    mime: 'application/vnd.google-apps.spreadsheet',
    homeUrl: 'https://sheets.google.com',
    brand: 'sheets',
    iconClass: 'ch-icon-gsheets',
    fileUrl(id) { return `https://docs.google.com/spreadsheets/d/${id}/edit`; },
  },
  gslides: {
    mime: 'application/vnd.google-apps.presentation',
    homeUrl: 'https://slides.google.com',
    brand: 'slides',
    iconClass: 'ch-icon-gslides',
    fileUrl(id) { return `https://docs.google.com/presentation/d/${id}/edit`; },
  },
  gdocs: {
    mime: 'application/vnd.google-apps.document',
    homeUrl: 'https://docs.google.com',
    brand: 'docs',
    iconClass: 'ch-icon-gdocs',
    fileUrl(id) { return `https://docs.google.com/document/d/${id}/edit`; },
  },
};

export function normalizeIconMarker(value) {
  if (!value || typeof value !== 'string') return value || '';
  const raw = value.trim();
  const v = raw.toLowerCase();
  if (v === GDRIVE_ICON_MARKER || v === '_gdrive' || v === 'gdrive' || v.includes('gdrive')) return GDRIVE_ICON_MARKER;
  if (v === GCAL_ICON_MARKER || v === '_gcal' || v === 'gcal' || v.includes('gcal')) return GCAL_ICON_MARKER;
  if (v === GTASK_ICON_MARKER || v === '_gtask' || v === 'gtask' || v.includes('gtask')) return GTASK_ICON_MARKER;
  if (v === GEMINI_ICON_MARKER || v === '_gemini' || v === 'gemini' || v.includes('gemini')) return GEMINI_ICON_MARKER;
  if (v === GSHEETS_ICON_MARKER || v === '_gsheets' || v === 'gsheets' || v.includes('gsheets')) return GSHEETS_ICON_MARKER;
  if (v === GSLIDES_ICON_MARKER || v === '_gslides' || v === 'gslides' || v.includes('gslides')) return GSLIDES_ICON_MARKER;
  if (v === GDOCS_ICON_MARKER || v === '_gdocs' || v === 'gdocs' || v.includes('gdocs')) return GDOCS_ICON_MARKER;
  if (v === WEEKLY_PLAN_ICON_MARKER || v === '_weekly_plan' || v === 'weekly_plan' || v.includes('weekly_plan')) {
    return WEEKLY_PLAN_ICON_MARKER;
  }
  return raw;
}

export function isGoogleBrandMarker(value) {
  const m = normalizeIconMarker(value);
  return m === GDRIVE_ICON_MARKER || m === GCAL_ICON_MARKER || m === GTASK_ICON_MARKER
    || m === GEMINI_ICON_MARKER || m === GSHEETS_ICON_MARKER || m === GSLIDES_ICON_MARKER
    || m === GDOCS_ICON_MARKER;
}

function scaledWidgetSvg(marker, size) {
  const raw = WIDGET_UI_SVGS[marker];
  if (!raw) return '';
  const s = size || 20;
  return raw.replace(/width="\d+"/, `width="${s}"`).replace(/height="\d+"/, `height="${s}"`);
}

function scaledBrandSvg(marker, size) {
  const svg = GOOGLE_BRAND_SVGS[marker];
  if (!svg) return '';
  const h = Math.round(size * (marker === GDRIVE_ICON_MARKER ? 0.9 : 1));
  let out = svg
    .replace(/width="\d+"/, `width="${size}"`)
    .replace(/height="\d+"/, `height="${h}"`);
  const gradMarkers = {
    [GEMINI_ICON_MARKER]: 'geminiBrandGrad',
    [GTASK_ICON_MARKER]: 'gtaskBrandGrad',
    [GSHEETS_ICON_MARKER]: 'gsheetsBrandGrad',
    [GSLIDES_ICON_MARKER]: 'gslidesBrandGrad',
    [GDOCS_ICON_MARKER]: 'gdocsBrandGrad',
  };
  const gradBase = gradMarkers[marker];
  if (gradBase) {
    const gradId = `${gradBase}_${size}_${Math.random().toString(36).slice(2, 8)}`;
    const re = new RegExp(`id="${gradBase}"`, 'g');
    out = out.replace(re, `id="${gradId}"`)
      .replace(new RegExp(`url\\(#${gradBase}\\)`, 'g'), `url(#${gradId})`);
  }
  return out;
}

export function renderIcon(container, iconValue, svgSize) {
  if (!container) return;
  const marker = normalizeIconMarker(iconValue);
  const shape={'📁':'folder','📂':'folder','📚':'book','🔗':'link','📄':'note','📝':'pencil','📋':'clip','🎵':'music','🖼️':'camera','📅':'calendar','✅':'check'};
  const decorated = stickerNode(Object.hasOwn(shape,marker)?markerFor(shape[marker]):marker,svgSize || 22);
  if (decorated) {
    container.classList.remove('has-brand-icon');
    container.replaceChildren(decorated);
    return;
  }
  if (Object.hasOwn(GOOGLE_BRAND_SVGS,marker)) {
    container.innerHTML = scaledBrandSvg(marker, svgSize || 20);
    container.classList.add('has-brand-icon');
    return;
  }
  if (Object.hasOwn(WIDGET_UI_SVGS,marker)) {
    container.innerHTML = scaledWidgetSvg(marker, svgSize || 20);
    container.classList.add('has-brand-icon');
    return;
  }
  container.classList.remove('has-brand-icon');
  container.textContent = iconValue || '';
}

export function renderBrandIcon(container, brand, svgSize) {
  const map = {
    drive: WEEKLY_PLAN_ICON_MARKER,
    calendar: GCAL_ICON_MARKER,
    tasks: GTASK_ICON_MARKER,
    gemini: GEMINI_ICON_MARKER,
    sheets: GSHEETS_ICON_MARKER,
    slides: GSLIDES_ICON_MARKER,
    docs: GDOCS_ICON_MARKER,
  };
  renderIcon(container, map[brand], svgSize);
}

function wpEmptyIconSvg(size = 52, uid = `wp${Math.random().toString(36).slice(2, 9)}`) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="${size}" height="${size}" aria-hidden="true">
  <defs>
    <linearGradient id="${uid}F" x1="8" y1="8" x2="48" y2="48" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ECE8FF"/>
      <stop offset="1" stop-color="#DCEEFF"/>
    </linearGradient>
    <linearGradient id="${uid}S" x1="14" y1="14" x2="14" y2="38" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#BFDBFE" stop-opacity="0.85"/>
      <stop offset="1" stop-color="#C4B5FD" stop-opacity="0.55"/>
    </linearGradient>
    <linearGradient id="${uid}H" x1="14" y1="28" x2="42" y2="36" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#6EE7B7"/>
      <stop offset="1" stop-color="#34C77B"/>
    </linearGradient>
  </defs>
  <rect x="7" y="9" width="42" height="38" rx="10" fill="url(#${uid}F)" stroke="rgba(255,255,255,0.88)" stroke-width="1.6"/>
  <rect x="11" y="13" width="34" height="26" rx="6" fill="url(#${uid}S)"/>
  <circle cx="19" cy="21" r="4.2" fill="#F7B955"/>
  <circle cx="19" cy="21" r="2.4" fill="#FFF3D6" fill-opacity="0.65"/>
  <path d="M11 37 L20.5 27.5 L28 32.5 L35.5 25 L45 37 Z" fill="url(#${uid}H)" fill-opacity="0.82"/>
  <path d="M11 37 H45" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" stroke-linecap="round"/>
  <rect x="11" y="39" width="34" height="5" rx="2.5" fill="rgba(255,255,255,0.72)"/>
  <circle cx="42" cy="16" r="2.2" fill="#6E5BF2" fill-opacity="0.45"/>
  <path d="M40.5 14.5 L43.5 14.5 M42 13 L42 16" stroke="#FFFFFF" stroke-width="1.1" stroke-linecap="round"/>
</svg>`;
}

export function renderWpEmptyIcon(container, size = 52) {
  if (!container) return;
  container.className = 'wp-empty-icon';
  container.setAttribute('aria-hidden', 'true');
  container.innerHTML = wpEmptyIconSvg(size);
}

export const WP_EMPTY_MAIN = '연결한 폴더의 사진이 이곳에 표시돼요';
export const WP_EMPTY_SUB = '손글씨 플래너 · 메모 사진 등';

export function wpEmptyStateMarkup(main, iconSize = 48, sub = '') {
  const uid = `wp${Math.random().toString(36).slice(2, 9)}`;
  const subHtml = sub ? `<span class="wp-empty-sub">${sub}</span>` : '';
  return `<div class="wp-empty-icon" aria-hidden="true">${wpEmptyIconSvg(iconSize, uid)}</div>`
    + `<div class="wp-empty-msg">${main}${subHtml}</div>`;
}

export function _bindServiceIconClick(el, handler) {
  if (!el || typeof handler !== 'function') return;
  el.style.cursor = 'pointer';
  el.onclick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    handler();
  };
}

const WIDGET_TYPE_PICKER_LABELS = {
  weekplan: '주간 계획표',
  calendar: '달력', drive: '앨범', todo: '할 일',
  gsheets: 'Sheets', gslides: 'Slides', gdocs: 'Docs',
  category: '카테고리', clock: '시계', sticky: '메모',
  pomodoro: '뽀모도로', dday: 'D-Day', weather: '날씨', gemini: 'Gemini',
};

const widgetArt = { calendar:'calendar',weekplan:'book',drive:'camera',todo:'check',category:'bag',
  clock:'clock',sticky:'note',pomodoro:'timer',dday:'flag',weather:'weather' };
export function widgetArtwork(type, size=24) {
  return stickerNode(markerFor(widgetArt[type]),size);
}

export function initWidgetTypePickerIcons() {
  document.querySelectorAll('#widgetTypePicker .widget-type-opt').forEach((btn) => {
    const type = btn.dataset.widgetType;
    if (!type) return;
    btn.innerHTML = '';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'widget-type-opt-icon';
    const label = document.createElement('span');
    label.className = 'widget-type-opt-label';
    label.textContent = WIDGET_TYPE_PICKER_LABELS[type] || type;
    const brandMarker = WIDGET_BRAND_ICON[type];
    const drawing=widgetArtwork(type,40);
    if (drawing) iconWrap.append(drawing);
    else if (brandMarker) {
      renderIcon(iconWrap, brandMarker, 40);
    } else {
      iconWrap.textContent = SP_WIDGET_TYPE_ICONS[type] || '🧩';
    }
    btn.appendChild(iconWrap);
    btn.appendChild(label);
  });
}

export function assistantButton(widgetId,tool) {
  const button=document.createElement('button');
  button.type='button';
  button.className='as-shortcut tactile';
  button.title='AI 업무비서 열기';
  button.setAttribute('aria-label',button.title);
  button.append(desktopIcon('sparkles'));
  button.onpointerdown=e=>e.stopPropagation();
  button.onclick=e=>{e.stopPropagation();dashboardActions.openAssistant?.(tool,widgetId);};
  return button;
}

export function _appendChGear(chEl, widgetId) {
  if (!chEl || !widgetId) return;
  chEl.querySelector('.ch-gear')?.remove();
  chEl.querySelector('.as-shortcut')?.remove();
  const widget=sessionState._widgetGridState?.widgets?.find(w=>w.id===widgetId);
  const tool=widget?.config?.briefing ? 'brief' : ({calendar:'brief',todo:'priority',sticky:'notes',drive:'files',
    gsheets:'sheet',gdocs:'official',gslides:'capture',gemini:'notice',pomodoro:'focus',weather:'brief',dday:'brief',clock:'focus'})[widget?.type];
  if(tool)chEl.append(assistantButton(widgetId,tool));
  const gear = document.createElement('button');
  gear.type = 'button';
  gear.className = 'ch-gear';
  gear.append(desktopIcon('settings-2'));
  gear.title = '위젯 설정';
  gear.addEventListener('click', (e) => {
    e.stopPropagation();
    void dashboardActions.openWidgetSourceDialog(widgetId);
  });
  chEl.appendChild(gear);
}

export function openGoogleTasks() {
  void openExternalUrl('https://tasks.google.com');
}

export function openDriveWidgetFolder(widgetId) {
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  const folderId = w?.source?.folderId?.trim();
  const url = folderId
    ? `https://drive.google.com/drive/folders/${folderId}`
    : 'https://drive.google.com';
  void openExternalUrl(url);
}
