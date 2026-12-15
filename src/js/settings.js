import { widgetArtwork } from './widget-icons.js';
import { dashboardActions, sessionState } from "./session.js";
import {
  GOOGLE_BRAND_TITLES,
  SP_WIDGET_TYPE_ICONS,
  SP_WIDGET_TYPE_LABELS,
  WIDGET_BRAND_ICON,
  isGoogleBrandMarker,
  normalizeIconMarker,
  renderIcon,
} from "./widget-icons.js";
import { confirmChange } from "./desktop.js";
import { RAINBOW_COLORS, applyScale } from "./display.js";
import { saveState } from "../store.js";
import { isAuthenticated } from "../token-store.js";
import {
  initAutoLaunchUI,
  loadAppVersionDisplay,
  setSpUpdateBtnState,
  setSpUpdateStatus,
  updateSettingsGoogleStatus,
} from "./account.js";
import { showToast } from "./ui-utils.js";
import { initGoogleTasksSync, reloadDriveImages, syncCalendarSilent, updateGoogleChip } from "./google-sync.js";
import { getAuthStatus } from "./native-services.js";

// Preview only the rendered window. Background saves must keep the committed value.
function previewTransparency(percent) {
  const slider = document.getElementById('spTransparencySlider');
  slider.value = percent;
  slider.style.setProperty('--pct', (percent / slider.max * 100) + '%');
  slider.setAttribute('aria-valuetext', percent + '%');
  document.getElementById('spTransparencyVal').value = percent + '%';
  document.documentElement.style.setProperty('--window-opacity', (100 - percent) / 100);
}

export function restoreWindowTransparency() {
  previewTransparency(sessionState._widgetGridState?.settings?.windowTransparency ?? 0);
}

export function openSettings(){ dashboardActions.refreshAiSettings?.();
  sessionState.savedScale = sessionState.spScale = sessionState.userScale;

  // UI 초기화
  renderSpWidgetList();
  syncSpScaleUI(sessionState.spScale);
  restoreWindowTransparency();
  const slider = document.getElementById('spTransparencySlider');
  slider.oninput = () => previewTransparency(slider.valueAsNumber);
  document.getElementById('spTransparencyReset').onclick = () => previewTransparency(0);
  buildColorPalette();
  const addW = document.getElementById('spAddWidgetBtn');
  if (addW && !addW.dataset.bound) {
    addW.dataset.bound = '1';
    addW.addEventListener('click', () => {
      closeSettings();
      dashboardActions.openWidgetTypePicker();
    });
  }

  // 탭 초기화
  switchSpTab('display');

  // Google 연결 상태 UI 즉시 반영
  getAuthStatus().then(s => updateSettingsGoogleStatus(s.authenticated));

  // Drive 폴더 ID 복원
  const spW = document.getElementById('spWeeklyId');
  const spM = document.getElementById('spMemoId');
  if(spW) {
    spW.value = sessionState._widgetGridState?.widgets.find(w => w.type === 'drive')?.source?.folderId ?? localStorage.getItem('driveWeeklyId') ?? '';
    spW.defaultValue = spW.value;
  }
  if(spM) spM.value = localStorage.getItem('driveMemoId')   || '';

  // 자동 실행 상태 동기화
  initAutoLaunchUI();

  // 앱 버전 표시
  loadAppVersionDisplay();
  // 업데이트 상태 초기화
  setSpUpdateStatus('');
  setSpUpdateBtnState(false);

  document.getElementById('settingsOverlay').classList.add('sp-open');
}

export function closeSettings(){
  const overlay = document.getElementById('settingsOverlay');
  if (overlay.classList.contains('sp-open')) {
    restoreWindowTransparency();
    if (sessionState.savedScale !== sessionState.userScale) applyScale(sessionState.savedScale);
    const folder = document.getElementById('spWeeklyId');
    folder.value = folder.defaultValue;
  }
  overlay.classList.remove('sp-open');
  // 팔레트 닫기 (pal-open 클래스 제거)
  document.getElementById('colorPalette').classList.remove('pal-open');
}

/* 탭 전환 */
export function switchSpTab(tab){
  document.querySelectorAll('.sp-tab').forEach(el =>
    el.classList.toggle('sp-tab-active', el.dataset.tab === tab));
  document.querySelectorAll('.sp-tab-pane').forEach(el =>
    el.classList.toggle('sp-pane-active', el.id === 'sppane-'+tab));
}

/* 해상도 선택 */
export function spSelRes(el){
  document.querySelectorAll('.res-chip').forEach(e => e.classList.remove('sel'));
  el.classList.add('sel');
}

/* 배율 슬라이더 */
export function spScaleInput(val){
  sessionState.spScale = parseInt(val);
  syncSpScaleUI(sessionState.spScale);
  applyScale(sessionState.spScale); // 실시간 미리보기
}
export function spScalePreset(val){
  sessionState.spScale = val;
  document.getElementById('spScaleSlider').value = val;
  syncSpScaleUI(val);
  applyScale(val);
}
export function syncSpScaleUI(val){
  const pct = (val-70)/(150-70)*100;
  const sl = document.getElementById('spScaleSlider');
  if(sl){ sl.value = val; sl.style.setProperty('--pct', pct+'%'); sl.setAttribute('aria-valuetext', val+'%'); }
  const sv = document.getElementById('spScaleVal');
  if(sv) sv.textContent = val + '%';
  document.querySelectorAll('.sp-preset-btn').forEach(el => {
    const selected = parseInt(el.textContent) === val;
    el.classList.toggle('sel', selected);
    el.setAttribute('aria-pressed', String(selected));
  });
}

/* ── 설정: 위젯 목록 ── */
export function renderSpWidgetList() {
  const list = document.getElementById('spWidgetList');
  if (!list) return;
  list.innerHTML = '';
  const widgets = sessionState._widgetGridState?.widgets || [];
  if (!widgets.length) {
    list.innerHTML = '<p class="sp-inp-hint">등록된 위젯이 없습니다. 아래에서 추가하세요.</p>';
    return;
  }
  for (const w of widgets) {
    const row = document.createElement('div');
    row.className = 'sp-widget-row';
    row.dataset.widgetId = w.id;

    const icon = document.createElement('div');
    icon.className = 'sp-widget-row-icon';
    if (w.type === 'category') {
      renderIcon(icon, w.icon || SP_WIDGET_TYPE_ICONS.category, 20);
    } else if (WIDGET_BRAND_ICON[w.type] && (w.type !== 'drive' || w.source?.mode === 'drive')) {
      renderIcon(icon, WIDGET_BRAND_ICON[w.type], 20);
    } else {
      icon.append(widgetArtwork(w.type) || SP_WIDGET_TYPE_ICONS[w.type] || '🧩');
    }

    const meta = document.createElement('div');
    meta.className = 'sp-widget-row-meta';
    const title = document.createElement('div');
    title.className = 'sp-widget-row-title';
    title.textContent = w.title || SP_WIDGET_TYPE_LABELS[w.type] || w.id;
    const type = document.createElement('div');
    type.className = 'sp-widget-row-type';
    type.textContent = `${SP_WIDGET_TYPE_LABELS[w.type] || w.type} · ${w.w} × ${w.h}`;
    meta.appendChild(title);
    meta.appendChild(type);

    const actions = document.createElement('div');
    actions.className = 'sp-widget-row-actions';
    const cfgBtn = document.createElement('button');
    cfgBtn.type = 'button';
    cfgBtn.className = 'sp-widget-act';
    cfgBtn.textContent = '설정';
    cfgBtn.addEventListener('click', () => { void spConfigureWidget(w.id); });
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'sp-widget-act del';
    delBtn.textContent = '삭제';
    delBtn.addEventListener('click', () => { void spDeleteWidget(w.id); });
    actions.appendChild(cfgBtn);
    actions.appendChild(delBtn);

    row.appendChild(icon);
    row.appendChild(meta);
    row.appendChild(actions);
    list.appendChild(row);
  }
}

async function spConfigureWidget(widgetId) {
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  if (!w) return;
  if (w.type === 'category') {
    const m = /^cat-(\d+)$/.exec(w.id || '');
    const idx = m ? parseInt(m[1], 10) - 1 : sessionState.CATS.findIndex((c) => c.name === w.title);
    if (idx >= 0 && sessionState.CATS[idx]) {
      closeSettings();
      dashboardActions.openCatEditPopup({ clientX: 0, clientY: 0, stopPropagation() {} }, idx);
      return;
    }
  }
  closeSettings();
  await dashboardActions.openWidgetSourceDialog(widgetId);
}

async function spDeleteWidget(widgetId) {
  if (!sessionState._widgetGridState) return;
  const w = sessionState._widgetGridState.widgets.find((x) => x.id === widgetId);
  if (!w) return;
  const label = w.title || SP_WIDGET_TYPE_LABELS[w.type] || widgetId;
  const note = w.type === 'drive' ? ' 이 PC에 보관한 앨범 사진도 지워지며 Google 포토 원본은 유지됩니다.' : '';
  if (!await confirmChange(`「${label}」 위젯을 삭제할까요?` + note)) return;
  await dashboardActions.deleteWidgetById(widgetId, { confirm: false });
  renderSpWidgetList();
}

/* ── 카테고리 편집 (레거시 — 카테고리 편집 팝업용) ── */
function renderSpCatList(){
  const list = document.getElementById('spCatList');
  list.innerHTML = '';
  sessionState.spCats.forEach((cat, idx) => {
    const item = document.createElement('div');
    item.className = 'cat-edit-row';
    item.dataset.idx = idx;

    // 드래그 핸들
    const handle = document.createElement('div');
    handle.className = 'cat-drag';
    handle.title = '드래그로 순서 변경';
    handle.innerHTML = '⠿⠿';

    // 아이콘 입력 (Drive 아이콘은 SVG 프리뷰, 일반 아이콘은 텍스트 입력)
    let iconInp;
    if (isGoogleBrandMarker(cat.icon)) {
      iconInp = document.createElement('div');
      iconInp.className = 'cat-icon-inp';
      iconInp.style.cssText = 'display:flex;align-items:center;justify-content:center;cursor:default';
      iconInp.title = GOOGLE_BRAND_TITLES[normalizeIconMarker(cat.icon)] || 'Google 아이콘';
      renderIcon(iconInp, cat.icon, 18);
    } else {
      iconInp = document.createElement('input');
      iconInp.className = 'cat-icon-inp';
      iconInp.value = cat.icon;
      iconInp.maxLength = 2;
      iconInp.title = '아이콘 클릭 편집';
      iconInp.addEventListener('input', e => { sessionState.spCats[idx].icon = e.target.value; });
    }

    // 색상 스와치
    const swatch = document.createElement('div');
    swatch.className = 'cat-swatch';
    swatch.style.background = cat.color;
    swatch.title = '색상 변경';
    swatch.addEventListener('click', e => {
      e.stopPropagation();
      sessionState.activePaletteCatIdx = idx;
      const palette = document.getElementById('colorPalette');
      const r = swatch.getBoundingClientRect();
      const panelR = document.querySelector('.settings-panel').getBoundingClientRect();
      palette.style.top  = (r.bottom - panelR.top + 6) + 'px';
      palette.style.left = Math.max(0, r.left - panelR.left - 80) + 'px';
      palette.style.position = 'absolute';
      palette.classList.toggle('pal-open');
    });

    // 이름 입력
    const nameInp = document.createElement('input');
    nameInp.className = 'cat-name-inp';
    nameInp.value = cat.name;
    nameInp.placeholder = '카테고리 이름';
    nameInp.addEventListener('input', e => { sessionState.spCats[idx].name = e.target.value; });

    // 삭제 버튼
    const delBtn = document.createElement('button');
    delBtn.className = 'cat-row-del';
    delBtn.title = '삭제';
    delBtn.innerHTML = '🗑';
    delBtn.addEventListener('click', () => {
      if(sessionState.spCats.length <= 2){ showToast('⚠️ 최소 2개 이상 필요해요'); return; }
      sessionState.spCats.splice(idx, 1);
      renderSpCatList();
    });

    item.appendChild(handle);
    item.appendChild(iconInp);
    item.appendChild(swatch);
    item.appendChild(nameInp);
    item.appendChild(delBtn);
    list.appendChild(item);
  });
  initDragSort();
}

/* 카테고리 추가 */
export function spAddCat(){
  if(sessionState.spCats.length >= 8){ showToast('⚠️ 최대 8개까지 추가할 수 있어요'); return; }
  const rainbowIdx = sessionState.spCats.length % RAINBOW_COLORS.length;
  sessionState.spCats.push({
    id: 'c' + Date.now(),
    color: RAINBOW_COLORS[rainbowIdx],
    tc: '#374151',
    icon: '📌',
    name: '새 카테고리',
    sub: 'NEW',
    note: '', items: []
  });
  renderSpCatList();
  // 스크롤 하단으로
  setTimeout(() => {
    const list = document.getElementById('spCatList');
    list.lastElementChild?.scrollIntoView({ behavior:'smooth', block:'nearest' });
  }, 50);
}

/* 컬러 팔레트 빌드 */
function buildColorPalette(){
  const palette = document.getElementById('colorPalette');
  palette.innerHTML = '';
  RAINBOW_COLORS.forEach(color => {
    const sw = document.createElement('div');
    sw.className = 'pal-swatch';
    sw.style.background = color;
    sw.title = color;
    sw.addEventListener('click', () => {
      if(sessionState.activePaletteCatIdx < 0) return;
      sessionState.spCats[sessionState.activePaletteCatIdx].color = color;
      renderSpCatList();
      palette.classList.remove('pal-open');
      sessionState.activePaletteCatIdx = -1;
    });
    palette.appendChild(sw);
  });
}

/* 드래그 정렬 — 핸들 mousedown 기반 */
let dragSrcIdx = null;
function initDragSort(){
  const list = document.getElementById('spCatList');
  if(!list) return;

  let dragEl = null, ghost = null, ghostOffsetY = 0;

  list.querySelectorAll('.cat-edit-row').forEach((item, idx) => {
    const handle = item.querySelector('.cat-drag');
    if(!handle) return;

    handle.addEventListener('mousedown', e => {
      if(e.button !== 0) return;
      e.preventDefault();

      dragSrcIdx = idx;
      dragEl = item;

      // 고스트 생성 (드래그 중 따라다니는 단순 미리보기)
      const rect = item.getBoundingClientRect();
      ghostOffsetY = e.clientY - rect.top;
      const cat = sessionState.spCats[idx];
      ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.style.cssText = `width:${rect.width}px;top:${rect.top}px;left:${rect.left}px;padding:9px 14px;display:flex;align-items:center;gap:9px`;
      const dot = document.createElement('div');
      dot.style.cssText = `width:12px;height:12px;border-radius:50%;background:${cat.color};flex-shrink:0`;
      const nameSpan = document.createElement('span');
      nameSpan.style.cssText = 'font-size:13.5px;font-weight:600;color:#334155;pointer-events:none';
      nameSpan.textContent = cat.name || '';
      ghost.appendChild(dot);
      ghost.appendChild(nameSpan);
      document.body.appendChild(ghost);
      item.classList.add('drag-src');

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });

  function clearIndicators(){
    list.querySelectorAll('.drag-above,.drag-below')
        .forEach(it => it.classList.remove('drag-above','drag-below'));
  }

  function getTargetInfo(clientY){
    const items = [...list.querySelectorAll('.cat-edit-row')];
    for(const it of items){
      if(it === dragEl) continue;
      const r = it.getBoundingClientRect();
      if(clientY >= r.top && clientY <= r.bottom){
        const above = clientY < r.top + r.height / 2;
        return { el: it, idx: parseInt(it.dataset.idx), above };
      }
    }
    return null;
  }

  function onMove(e){
    if(!ghost) return;
    ghost.style.top = (e.clientY - ghostOffsetY) + 'px';

    clearIndicators();
    const info = getTargetInfo(e.clientY);
    if(info) info.el.classList.add(info.above ? 'drag-above' : 'drag-below');
  }

  function onUp(e){
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);

    const info = getTargetInfo(e.clientY);

    if(ghost){ ghost.remove(); ghost = null; }
    if(dragEl){ dragEl.classList.remove('drag-src'); }
    clearIndicators();

    if(info && dragSrcIdx !== null && info.idx !== dragSrcIdx){
      const moved = sessionState.spCats.splice(dragSrcIdx, 1)[0];
      // splice 후 인덱스 보정
      let insertIdx = info.idx > dragSrcIdx ? info.idx - 1 : info.idx;
      if(!info.above) insertIdx++;
      sessionState.spCats.splice(Math.max(0, Math.min(insertIdx, sessionState.spCats.length)), 0, moved);
      renderSpCatList();
    }

    dragEl = null;
    dragSrcIdx = null;
  }
}

/* ── 적용 ── */
export function driveFolderId(value) {
  const text = value?.trim() || '';
  const match = text.match(/^https:\/\/drive\.google\.com\/(?:drive\/)?(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  if (/^[a-zA-Z0-9_-]*$/.test(text)) return text;
  return null;
}

export async function applySettings(){ if (dashboardActions.validateAiSettings?.()===false) return;
  const overlay = document.getElementById('settingsOverlay');
  if (overlay.hasAttribute('aria-busy')) return;
  overlay.setAttribute('aria-busy','true');
  try {
    // 화면과 Drive 설정을 한 번에 저장한 뒤에만 미리보기를 확정한다.
    const wId = driveFolderId(document.getElementById('spWeeklyId')?.value);
    if (wId === null) { switchSpTab('google'); showToast('Drive 폴더 주소를 확인하세요.'); return; }
    const state = sessionState._widgetGridState;
    if (!state) { showToast('대시보드를 불러온 뒤 다시 적용해 주세요.'); return; }
    const windowTransparency = document.getElementById('spTransparencySlider').valueAsNumber;
    const drive = state.widgets.find(w => w.type === 'drive');
    const widgets = state.widgets.map(w => w === drive ? {...w,source:{...w.source,folderId:wId}} : w);
    const settings = { ...state.settings, scale:sessionState.spScale, windowTransparency };
    await saveState({ ...state, widgets, settings }, {immediate:true});
    if (drive) drive.source = { ...drive.source, folderId:wId };
    Object.assign(state.settings, { scale:settings.scale, windowTransparency });
    document.getElementById('spWeeklyId').defaultValue = wId;
    sessionState.savedScale = settings.scale;
    const mId = document.getElementById('spMemoId')?.value?.trim()   || '';
    localStorage.setItem('driveWeeklyId', wId);
    localStorage.setItem('driveMemoId',   mId);

    localStorage.setItem('appScale', String(settings.scale)); dashboardActions.commitAiSettings?.();
    closeSettings();
  } catch(err) {
    console.error('applySettings error:', err);
    showToast('⚠️ 설정 적용 중 오류가 발생했어요');
    return;
  } finally {
    overlay.removeAttribute('aria-busy');
  }

  try {
    const auth = await getAuthStatus();
    updateGoogleChip(auth.authenticated);
    updateSettingsGoogleStatus(auth.authenticated);
    if (auth.authenticated) {
      reloadDriveImages();
      syncCalendarSilent();
      initGoogleTasksSync();
    } else if (await isAuthenticated()) {
      showToast('⚠️ Google 토큰 갱신 실패 — 설정 > Google에서 다시 연결해 주세요', 5000);
    }

    showToast('설정을 적용했어요');
  } catch {
    showToast('설정은 저장했지만 Google 연결을 확인하지 못했어요.');
  }
}
