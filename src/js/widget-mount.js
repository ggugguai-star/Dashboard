import { exitEditMode, isContentSyncPaused, isEditMode } from "../widget-grid.js";
import { createAlbumCard } from "./album.js";
import { getDriveImageData, listDriveImages } from "../google-api.js";
import { dashboardActions, sessionState } from "./session.js";
import { saveState } from "../store.js";
import { toggleDriveZoom } from "./lightbox.js";
import {
  GWORKSPACE_WIDGET_CONFIG,
  SP_WIDGET_TYPE_LABELS,
  WEEKLY_PLAN_ICON_MARKER,
  _appendChGear,
  _bindServiceIconClick,
  normalizeIconMarker,
  openDriveWidgetFolder,
  openGoogleTasks,
  renderBrandIcon,
  renderIcon,
  renderWpEmptyIcon,
  widgetArtwork,
} from "./widget-icons.js";
import {
  addTodoItemForWidget,
  calMoveForWidget,
  calResetForWidget,
  clearDoneTodosForWidget,
  getCalWidgetState,
  syncAllCalendarWidgets,
} from "./agenda.js";
import {
  applyScale,
  nextSetupStep,
  prevSetupStep,
  reopenSetup,
  selRes,
  setScalePreset,
} from "./display.js";
import {
  driveNextForWidget,
  drivePrevForWidget,
  driveRefreshForWidget,
  refreshGWorkspaceWidget,
  syncAllDriveWidgets,
  syncAllGWorkspaceWidgetsAll,
} from "./drive-cards.js";
import { darkenColor, showToast } from "./ui-utils.js";
import {
  _remountWidgetGridState,
  _resumeDeferredContentSync,
  deleteWidgetById,
  openWidgetSourceDialog,
  openWidgetTypePicker,
} from "./widget-manager.js";
import { initDashboard, syncGoogleTasks } from "./google-sync.js";
import { getAuthStatus, showDesktopPeek } from "./native-services.js";
import { _gcalCache, setActiveCalendarWidget } from "./calendar-cache.js";
import { invalidateCache } from "../google-cache.js";
import { openGoogleCalendar, saveLegacyAppData } from "./account.js";
import { fetchAllWeatherWidgets } from "./local-cards.js";
import { doSetupGoogleConnect } from "./alarms.js";
import { initGeminiWidgetRuntimes } from "./gemini-chat.js";
import { openEvDialog } from "./event-dialog.js";
import { openExternalUrl } from "./native-bridge.js";

async function loadDriveImages(type, folderId){
  if (isContentSyncPaused()) return;
  if(!folderId){ showDriveEmpty(type,'폴더 ID를 설정해주세요'); return; }
  showDriveLoading(type);
  const result = await listDriveImages(folderId);
  if(result.error){ showDriveEmpty(type, result.error==='not_authenticated'?'Google 미연결':result.error); return; }
  sessionState.driveImgFiles[type] = result.files||[];
  sessionState.driveImgIdx[type]   = 0;
  if(!sessionState.driveImgFiles[type].length){ showDriveEmpty(type,'이미지 없음'); return; }
  await showDriveImage(type, 0);
}

export async function showDriveImage(type, idx){
  const files = sessionState.driveImgFiles[type];
  if(!files.length) return;
  idx = Math.max(0, Math.min(idx, files.length-1));
  sessionState.driveImgIdx[type] = idx;
  const fileId  = files[idx].id;
  const imgEl   = document.getElementById(`driveImg_${type}`);
  const countEl = document.getElementById(`driveCount_${type}`);
  const mockEl  = document.getElementById(`driveMock_${type}`);
  if(!imgEl) return;
  if(countEl) countEl.textContent = `${idx+1} / ${files.length}`;
  if(sessionState.driveImgCache[fileId]){
    imgEl.src = sessionState.driveImgCache[fileId]; imgEl.style.display='block';
    if(mockEl) mockEl.style.display='none'; return;
  }
  imgEl.style.display='none';
  if(mockEl){ mockEl.style.display='flex'; mockEl.innerHTML='<div style="font-size:22px">⏳</div><div style="font-size:12px;color:var(--text4)">로딩 중...</div>'; }
  const result = await getDriveImageData(fileId);
  if(result.error){
    if(mockEl) mockEl.innerHTML=`<div style="font-size:20px">⚠️</div><div style="font-size:11px;color:var(--text4)">${result.error}</div>`;
    return;
  }
  const dataUrl = `data:${result.mimeType};base64,${result.data}`;
  sessionState.driveImgCache[fileId] = dataUrl;
  imgEl.src = dataUrl; imgEl.style.display='block';
  if(mockEl) mockEl.style.display='none';
}

function showDriveLoading(type){
  const imgEl=document.getElementById(`driveImg_${type}`), mockEl=document.getElementById(`driveMock_${type}`);
  if(imgEl) imgEl.style.display='none';
  if(mockEl){ mockEl.style.display='flex'; mockEl.innerHTML='<div style="font-size:22px">⏳</div><div style="font-size:12px;color:var(--text4)">로딩 중...</div>'; }
}

export function showDriveEmpty(type, msg){
  const imgEl=document.getElementById(`driveImg_${type}`), mockEl=document.getElementById(`driveMock_${type}`);
  if(imgEl) imgEl.style.display='none';
  if(mockEl){ mockEl.style.display='flex'; mockEl.innerHTML=`<div style="font-size:22px">📁</div><div style="font-size:12px;color:var(--text4);text-align:center">${msg}</div>`; }
  const countEl=document.getElementById(`driveCount_${type}`);
  if(countEl) countEl.textContent='0 / 0';
}

export function drivePrev(type){ showDriveImage(type, (sessionState.driveImgIdx[type]??0)-1); }
export function driveNext(type){ showDriveImage(type, (sessionState.driveImgIdx[type]??0)+1); }

export async function driveRefresh(type){
  sessionState.driveImgCache = {};
  const id = type==='weekly'
    ? (document.getElementById('spWeeklyId')?.value?.trim()||'')
    : (document.getElementById('spMemoId')?.value?.trim()||'');
  await loadDriveImages(type, id);
}

/* ── 동기화 버튼 (Google Calendar · Drive · Tasks · Workspace · 날씨) ── */
export async function doSync(){
  const btn = document.getElementById('btnSync');
  if (!btn || btn.classList.contains('spinning')) return;
  btn.classList.add('spinning');
  showToast('🔄 동기화 중...');

  try {
    const status = await getAuthStatus();
    if (!status.authenticated) {
      showToast('⚠️ Google 계정을 먼저 연결해 주세요 (설정 → Google 탭)');
      return;
    }

    const session = _gcalCache;
    invalidateCache(session,'cal:');
    invalidateCache(session,'drive:');
    const failures = [];
    if (!await syncAllCalendarWidgets()) failures.push('캘린더');
    if (!await syncAllDriveWidgets({force:true})) failures.push('Drive');
    if (!await syncAllGWorkspaceWidgetsAll()) failures.push('Google 문서');
    if (!await syncGoogleTasks(true)) failures.push('Tasks');
    await fetchAllWeatherWidgets();
    if (session !== _gcalCache) return;
    if (failures.length) showToast('동기화 실패 · ' + failures.join(', ') + ' 연결과 권한을 확인하세요.',6000);
    else showToast('✅ 동기화 완료');
  } catch (e) {
    console.warn('[doSync]', e);
    showToast('❌ 동기화 중 오류가 발생했어요');
  } finally {
    btn.classList.remove('spinning');
  }
}

export function launchDashboard(){
  // Setup Step2에서 입력한 폴더 ID를 메인 설정 입력란으로 이식
  const setupWId = document.getElementById('setupWeeklyInput')?.value?.trim();
  if(setupWId){
    localStorage.setItem('driveWeeklyId', setupWId);
    const spEl = document.getElementById('spWeeklyId');
    if(spEl) spEl.value = setupWId;
  }
  // 초기 설정 완료 플래그 저장
  localStorage.setItem('setupDone', '1');
  document.getElementById('setupOverlay').classList.add('hidden');
  document.getElementById('dashboard').classList.add('show');
  applyScale(sessionState.userScale);
  initDashboard();
}

/** 초기 설정 화면 — onclick 외 addEventListener 백업 (모듈 지연·CSP 대비) */
export function _bindSetupUiOnce() {
  const bind = (el, fn) => {
    if (!el || el.dataset.boundClick) return;
    el.dataset.boundClick = '1';
    el.addEventListener('click', (e) => { e.preventDefault(); fn(); });
  };
  bind(document.getElementById('btnNext'), () => nextSetupStep());
  bind(document.getElementById('btnBack'), () => prevSetupStep());
  bind(document.getElementById('setupConnBtn'), () => { void doSetupGoogleConnect(); });
  bind(document.querySelector('#setupOverlay .skip-txt'), () => nextSetupStep());
  document.querySelectorAll('#sp0 .res-card').forEach((el) => {
    if (el.dataset.boundClick) return;
    el.dataset.boundClick = '1';
    el.addEventListener('click', () => selRes(el));
  });
  document.querySelectorAll('#sp0 .scale-preset').forEach((el) => {
    if (el.dataset.boundClick) return;
    el.dataset.boundClick = '1';
    el.addEventListener('click', () => {
      const v = parseInt(el.querySelector('div')?.textContent || '', 10);
      if (!isNaN(v)) setScalePreset(v, el);
    });
  });
}
let _widgetAnchorTemplatesReady = false;

export function _hideWidgetEditUi(){
  const dashboard = document.getElementById('dashboard');
  if (dashboard) dashboard.classList.remove('widget-grid-editing');
  document.getElementById('widgetGridMount')?.querySelectorAll('.widget-layout-editing').forEach((el) => {
    el.classList.remove('widget-layout-editing');
  });
}

export function _widgetGridMountHooks() {
  return {
    onSessionEnd: () => finishWidgetLayoutEdit(true),
    onEsc: () => finishWidgetLayoutEdit(false),
    onSettings: (id) => openWidgetSourceDialog(id),
    onDelete: (id) => deleteWidgetById(id),
  };
}

function closeTopbarMenu() {
  const overlay = document.getElementById('tbMenuOverlay');
  const btn = document.getElementById('tbMenuBtn');
  if (!overlay?.classList.contains('open')) return;
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  if (btn) {
    btn.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
  }
}

function toggleTopbarMenu() {
  const overlay = document.getElementById('tbMenuOverlay');
  const btn = document.getElementById('tbMenuBtn');
  if (!overlay || !btn) return;
  const open = !overlay.classList.contains('open');
  overlay.classList.toggle('open', open);
  overlay.setAttribute('aria-hidden', open ? 'false' : 'true');
  btn.classList.toggle('is-open', open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

export function _bindTopbarMenuOnce() {
  const btn = document.getElementById('tbMenuBtn');
  const overlay = document.getElementById('tbMenuOverlay');
  const panel = document.getElementById('tbMenuPanel');
  if (!btn || !overlay || btn.dataset.bound) return;
  btn.dataset.bound = '1';

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleTopbarMenu();
  });

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeTopbarMenu();
  });

  panel?.addEventListener('click', (e) => e.stopPropagation());

  panel?.querySelectorAll('.tb-menu-item').forEach((item) => {
    item.addEventListener('click', () => {
      const action = item.dataset.action;
      closeTopbarMenu();
      if (action === 'sync') void doSync();
      else if (action === 'desktop' || action === 'hide') void showDesktopPeek();
      else if (action === 'add-widget') openWidgetTypePicker();
      else if (action === 'settings') reopenSetup();
    });
  });

  if (!window.__tbMenuEscBound) {
    window.__tbMenuEscBound = true;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeTopbarMenu();
    });
  }
}

export async function finishWidgetLayoutEdit(save = true) {
  const mount = document.getElementById('widgetGridMount');
  if (!mount || !sessionState._widgetGridState || !isEditMode()) return;
  exitEditMode(mount, sessionState._widgetGridState);
  _hideWidgetEditUi();
  if (save) {
    try {
      await saveState(sessionState._widgetGridState, { immediate: true });
    } catch (e) {
      console.warn('[WidgetGrid] saveState failed:', e);
      showToast('위젯 배치를 저장하지 못했어요. 저장 공간을 확인하세요.');
    }
  }
  initGeminiWidgetRuntimes(sessionState._widgetGridState);
  await _resumeDeferredContentSync();
}

export function _ensureWidgetAnchorTemplates(){
  if (_widgetAnchorTemplatesReady) return;
  const box = document.getElementById('widgetAnchorTemplates');
  if (!box?.querySelector('[data-widget-template]')) return;
  _widgetAnchorTemplatesReady = true;
}

function _getAnchorTemplate(type){
  const box = document.getElementById('widgetAnchorTemplates');
  if (!box) return null;
  return box.querySelector(`.gc[data-widget-template="${type}"]`);
}

export function _cloneCalendarAnchor(widget){
  const tpl = _getAnchorTemplate('calendar');
  if (!tpl) return null;
  const node = tpl.cloneNode(true);
  const sid = widget.id;
  node.dataset.widgetId = sid;
  node.dataset.widgetType = 'calendar';
  const titleEl = node.querySelector('.ch-title');
  if (titleEl) {
    titleEl.id = `calTitle_${sid}`;
    titleEl.textContent = widget.title || '내 캘린더';
  }
  const dates = node.querySelector('.cal-dates');
  if (dates) dates.id = `calDates_${sid}`;
  const evBox = node.querySelector('.cal-events-box');
  if (evBox) evBox.id = `calEvBox_${sid}`;
  const navBtns = node.querySelectorAll('.ch-nav .nb');
  if (navBtns[0]) navBtns[0].onclick = () => calResetForWidget(sid);
  if (navBtns[1]) navBtns[1].onclick = () => calMoveForWidget(sid, -1);
  if (navBtns[2]) navBtns[2].onclick = () => calMoveForWidget(sid, 1);
  const addNb = node.querySelector('.cal-add-nb');
  if (addNb) {
    addNb.onclick = () => {
      setActiveCalendarWidget(sid);
      const st = getCalWidgetState(sid);
      if (st) openEvDialog(st.CY, st.CM, st.CS);
    };
  }
  renderBrandIcon(node.querySelector('.ch-icon-gcal'), 'calendar', 18);
  _bindServiceIconClick(node.querySelector('.ch-icon-gcal'), openGoogleCalendar);
  _appendChGear(node.querySelector('.ch'), sid);
  node.addEventListener('mousedown', () => setActiveCalendarWidget(sid));
  return node;
}

export function _cloneDriveAnchor(widget){
  if (widget.source?.mode !== 'drive') return createAlbumCard(widget);
  const tpl = _getAnchorTemplate('drive');
  if (!tpl) return null;
  const node = tpl.cloneNode(true);
  const sid = widget.id;
  node.dataset.widgetId = sid;
  node.dataset.widgetType = 'drive';
  const titleEl = node.querySelector('.ch-title');
  if (titleEl) {
    titleEl.id = `driveTitle_${sid}`;
    titleEl.textContent = widget.title || '앨범';
  }
  const mock = node.querySelector('.img-mock');
  if (mock) mock.id = `driveMock_${sid}`;
  const img = node.querySelector('img.drive-zoomable');
  if (img) {
    img.id = `driveImg_${sid}`;
    img.addEventListener('click', () => toggleDriveZoom(img));
  }
  const count = node.querySelector('.img-cnt');
  if (count) count.id = `driveCount_${sid}`;
  const navRow = node.querySelector('.img-nav-row');
  if (navRow) {
    const btns = navRow.querySelectorAll('.nb');
    if (btns[0]) btns[0].onclick = () => drivePrevForWidget(sid);
    if (btns[1]) btns[1].onclick = () => driveNextForWidget(sid);
  }
  const spin = node.querySelector('.nb-spin');
  if (spin) spin.onclick = () => driveRefreshForWidget(sid);
  const fileList = node.querySelector('.drive-widget-files');
  if (fileList) fileList.id = `driveFileList_${sid}`;
  renderIcon(node.querySelector('.ch-icon-wp'), WEEKLY_PLAN_ICON_MARKER, 18);
  renderWpEmptyIcon(node.querySelector('.wp-empty-icon'));
  _bindServiceIconClick(node.querySelector('.ch-icon-wp'), () => openDriveWidgetFolder(sid));
  _appendChGear(node.querySelector('.ch'), sid);
  return node;
}

export function _cloneTodoAnchor(widget){
  const tpl = _getAnchorTemplate('todo');
  if (!tpl) return null;
  const node = tpl.cloneNode(true);
  const sid = widget.id;
  node.dataset.widgetId = sid;
  node.dataset.widgetType = 'todo';
  const titleEl = node.querySelector('.ch-title');
  if (titleEl) titleEl.textContent = widget.title || '메모 · 할 일';
  const list = node.querySelector('.todo-list');
  if (list) list.id = `todoList_${sid}`;
  const inp = node.querySelector('.todo-input');
  if (inp) {
    inp.id = `todoInput_${sid}`;
    inp.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addTodoItemForWidget(sid); }
    };
  }
  const addBtn = node.querySelector('.todo-add-btn');
  if (addBtn) addBtn.onclick = () => addTodoItemForWidget(sid);
  const clearBtn = node.querySelector('.ch .nb');
  if (clearBtn) clearBtn.onclick = () => clearDoneTodosForWidget(sid);
  const syncBtn = node.querySelector('.todo-sync-btn');
  if (syncBtn) syncBtn.onclick = () => syncGoogleTasks();
  node.querySelector('.ch-icon-gtask')?.replaceChildren(widgetArtwork('todo'));
  _bindServiceIconClick(node.querySelector('.ch-icon-gtask'), openGoogleTasks);
  _appendChGear(node.querySelector('.ch'), sid);
  return node;
}

export function _cloneGWorkspaceAnchor(widget){
  const type = widget.type;
  const cfg = GWORKSPACE_WIDGET_CONFIG[type];
  if (!cfg) return null;
  const tpl = _getAnchorTemplate(type);
  if (!tpl) return null;
  const node = tpl.cloneNode(true);
  const sid = widget.id;
  node.dataset.widgetId = sid;
  node.dataset.widgetType = type;
  const titleEl = node.querySelector('.ch-title');
  if (titleEl) titleEl.textContent = widget.title || SP_WIDGET_TYPE_LABELS[type] || type;
  const list = node.querySelector('.gfile-list');
  if (list) list.id = `gfileList_${sid}`;
  const spin = node.querySelector('.nb-spin');
  if (spin) spin.onclick = () => void refreshGWorkspaceWidget(sid, type, { force: true });
  const iconEl = node.querySelector(`.${cfg.iconClass}`);
  renderBrandIcon(iconEl, cfg.brand, 18);
  _bindServiceIconClick(iconEl, () => void openExternalUrl(cfg.homeUrl));
  _appendChGear(node.querySelector('.ch'), sid);
  return node;
}

export function syncCatsFromWidgetState(state){
  const cats = (state?.widgets || []).filter((w) => w.type === 'category');
  sessionState.CATS.length = 0;
  cats.forEach((w) => {
    const color = w.color || '#ffb3b3';
    sessionState.CATS.push({
      color,
      tc: darkenColor(color),
      name: w.title || '카테고리',
      sub: w.sub || '',
      icon: normalizeIconMarker(w.icon || '📚'),
      items: Array.isArray(w.items) ? w.items : [],
      note: w.note || '',
      noteStickers: Array.isArray(w.noteStickers) ? [...w.noteStickers] : [],
      type: w.catType || 'normal',
      driveRootId: w.driveRootId || '',
      _widgetId: w.id,
    });
  });
}

export function syncCatsToWidgetState(state) {
  if (!state?.widgets || !Array.isArray(sessionState.CATS)) return;
  const catWidgets = state.widgets.filter((w) => w.type === 'category');
  sessionState.CATS.forEach((cat, idx) => {
    const w = cat._widgetId
      ? state.widgets.find((x) => x.id === cat._widgetId)
      : catWidgets[idx];
    if (!w || w.type !== 'category') return;
    w.items = Array.isArray(cat.items) ? [...cat.items] : [];
    w.title = cat.name || w.title;
    w.note = cat.note ?? '';
    w.noteStickers = [...(cat.noteStickers || [])];
    w.color = cat.color ?? w.color;
    w.icon = cat.icon ?? w.icon;
    w.sub = cat.sub ?? '';
    w.driveRootId = cat.driveRootId ?? '';
    w.catType = cat.type ?? 'normal';
  });
  dashboardActions.refreshWeekplans?.();
}

let _categoryUiRefreshQueued = false;
export async function refreshCategoryUi() {
  if (_categoryUiRefreshQueued) return;
  _categoryUiRefreshQueued = true;
  try {
    if (sessionState._widgetGridState) syncCatsToWidgetState(sessionState._widgetGridState);
    saveLegacyAppData();
    if (sessionState._widgetGridState) {
      try { await saveState(sessionState._widgetGridState); } catch (e) { console.warn('[refreshCategoryUi]', e); }
      await _remountWidgetGridState();
    } else {
      dashboardActions.buildCatPanels();
    }
  } finally {
    _categoryUiRefreshQueued = false;
  }
}
