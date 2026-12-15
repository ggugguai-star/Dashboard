import { dashboardActions, sessionState } from "./session.js";
import {
  DEFAULT_GEMINI_MODEL,
  addWidget,
  exportState,
  importState,
  loadState,
  normalizeWidgetLayout,
  removeWidget,
  saveState,
  updateWidgetSource,
} from "../store.js";
import {
  openItemPath,
  openPath,
  tDialogOpen,
  tDialogSave,
  tInvoke,
} from "./native-bridge.js";
import { confirmChange } from "./desktop.js";
import {
  collectPanelAnchors,
  exitEditMode,
  getEditFocusWidgetId,
  isEditMode,
  mountWidgetGrid,
  pruneWidgetCell,
  remountWidgetGrid,
  setContentSyncPaused,
} from "../widget-grid.js";
import {
  _ensureWxTimer,
  _populateWeatherPlaceSelect,
  _stickySaveTimers,
  _stopWxTimerIfNone,
  _wxGeoResults,
  fetchAllWeatherWidgets,
  fetchWeatherForWidget,
  initLocalWidgetRuntimes,
  renderClockWidget,
  renderDdayWidget,
  renderPomodoroWidget,
  searchWeatherLocation,
} from "./local-cards.js";
import {
  _calWidgetState,
  _gcalCache,
  getSelectedWsfCalendarIds,
  populateWsfCalendarList,
  setActiveCalendarWidget,
} from "./calendar-cache.js";
import { DEFAULT_LIST_TTL_MS, buildCalendarListKey, fetchCached } from "../google-cache.js";
import { getCalendarList, getTaskLists } from "../google-api.js";
import { p, showToast } from "./ui-utils.js";
import {
  initCalWidgetState,
  renderAllTodoWidgets,
  renderCalForWidget,
  renderTodoListForWidget,
  syncAllCalendarWidgets,
  syncWidgetAnchors,
} from "./agenda.js";
import {
  _getGeminiApiKey,
  _populateClockTzSelect,
  _populateGeminiModelSelect,
  bindGeminiWidget,
  clearGeminiDrafts,
  closeGeminiKeyGuideModal,
  initGeminiWidgetRuntimes,
  openGeminiKeyGuideModal,
  renderGeminiMessages,
  setDeviceKey,
} from "./gemini-chat.js";
import { renderAllGWorkspaceWidgets, syncAllDriveWidgets, syncAllGWorkspaceWidgetsAll } from "./drive-cards.js";
import { closeSettings, driveFolderId, renderSpWidgetList, restoreWindowTransparency, syncSpScaleUI } from "./settings.js";
import { evdToggleAllDay, openEvDialog, setEvTime } from "./event-dialog.js";
import { initGoogleTasksSync, syncGoogleTasks, readTaskSource, _todoWidgetListId } from "./google-sync.js";
import { applyScale } from "./display.js";
import { initWidgetTypePickerIcons, GDRIVE_ICON_MARKER } from "./widget-icons.js";
import { clearAlbums, syncAlbums } from "./album.js";

function _backupDefaultFilename() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `dashboard-backup-${y}${m}${day}.json`;
}

function _mapImportError(err) {
  const msg = err?.message || String(err || '');
  if (msg.includes('Invalid state JSON')) return '잘못된 JSON 파일입니다';
  if (msg.includes('Unsupported schema version')) return '지원하지 않는 버전입니다';
  return `가져오기 실패: ${msg}`;
}

async function _getDashboardStateForExport() {
  if (sessionState._widgetGridState) return sessionState._widgetGridState;
  try {
    return await loadState();
  } catch {
    return null;
  }
}

async function applyImportedDashboardState(imported) {
  const scale = imported?.settings?.scale ?? 100;
  sessionState.savedScale = sessionState.spScale = scale;
  localStorage.setItem('appScale',String(scale));
  const folder = imported.widgets.find(w=>w.type==='drive')?.source?.folderId ?? '';
  localStorage.setItem('driveWeeklyId', folder);
  document.getElementById('spWeeklyId').value = folder;
  sessionState.calAlarms = imported?.settings?.calAlarms || {};
  localStorage.setItem('calAlarms',JSON.stringify(sessionState.calAlarms));
  sessionState.userScale = scale;
  syncSpScaleUI(scale);
  applyScale(scale);

  await initWidgetGrid();
  void fetchAllWeatherWidgets();
  await syncAllCalendarWidgets();
  await syncAllDriveWidgets();
  await syncAllGWorkspaceWidgetsAll();
  await syncGoogleTasks(true);
}

async function exportDashboardState({ includeKeys = false } = {}) {
  try {
    const state = await _getDashboardStateForExport();
    if (!state) {
      showToast('⚠️ 보낼 데이터가 없습니다');
      return;
    }
    const backup = includeKeys && sessionState.deviceKey
      ? {...state, secrets:{...state.secrets,geminiApiKey:sessionState.deviceKey}} : state;
    const json = exportState(backup, { includeKeys });
    const path = await tDialogSave({
      filters: [{ name: 'JSON', extensions: ['json'] }],
      defaultPath: _backupDefaultFilename(),
    });
    if (!path) return;
    const filePath = Array.isArray(path) ? path[0] : path;
    await tInvoke('plugin:fs|write_text_file', new TextEncoder().encode(json), {
      headers: { path: encodeURIComponent(filePath) }
    });
    showToast('✅ 백업 저장됨');
  } catch (e) {
    showToast(`⚠️ 보내기 실패: ${e?.message || '오류'}`);
  }
}

async function importDashboardState() {
  if (!await confirmChange('백업으로 현재 대시보드를 교체할까요?', '가져오기')) return;
  try {
    const picked = await tDialogOpen({
      multiple: false,
      filters: [{ name: 'JSON', extensions: ['json'] }],
      title: '백업 파일 가져오기',
    });
    if (!picked) return;
    const filePath = Array.isArray(picked) ? picked[0] : picked;
    const bytes = await tInvoke('plugin:fs|read_text_file', { path: filePath });
    const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(new Uint8Array(bytes));
    const imported = importState(text);
    const oldKey = imported.secrets?.geminiApiKey;
    if (oldKey && await confirmChange('이 백업에 포함된 Gemini 키도 Windows에 저장할까요?', '키 저장')) {
      if (!await setDeviceKey(oldKey)) return;
    }
    if (imported.secrets) delete imported.secrets.geminiApiKey;
    if (imported.settings) delete imported.settings.geminiApiKey;
    await saveState(imported, { immediate: true });
    for (const w of sessionState._widgetGridState?.widgets || []) {
      if (w.type === 'gemini') clearGeminiDrafts(w.id);
    }
    sessionState._widgetGridState = imported;
    closeSettings();
    await applyImportedDashboardState(imported);
    showToast('✅ 가져오기 완료');
  } catch (e) {
    showToast(`⚠️ ${_mapImportError(e)}`);
  }
}

export function _bindBackupUiOnce() {
  const spExport = document.getElementById('spExportBtn');
  if (spExport && !spExport.dataset.bound) {
    spExport.dataset.bound = '1';
    spExport.addEventListener('click', () => {
      const inc = document.getElementById('spExportIncludeKeys')?.checked === true;
      void exportDashboardState({ includeKeys: inc });
    });
  }
  const spImport = document.getElementById('spImportBtn');
  if (spImport && !spImport.dataset.bound) {
    spImport.dataset.bound = '1';
    spImport.addEventListener('click', () => { void importDashboardState(); });
  }
}

export async function _remountWidgetGridState(){
  const mount = document.getElementById('widgetGridMount');
  if (!mount || !sessionState._widgetGridState) return;
  const wasLayoutEditing = isEditMode();
  const layoutEditFocusId = wasLayoutEditing ? getEditFocusWidgetId() : null;
  const prompts = new Map();
  for (const w of sessionState._widgetGridState.widgets.filter(x => x.type === 'gemini')) {
    const text = document.getElementById('gemInput_' + w.id)?.value;
    if (text) prompts.set(w.id,text);
  }
  syncWidgetAnchors(sessionState._widgetGridState);
  const anchors = collectPanelAnchors(sessionState._widgetGridState);
  sessionState._widgetGridTeardown = remountWidgetGrid(mount, sessionState._widgetGridState, anchors, sessionState._widgetGridTeardown, dashboardActions._widgetGridMountHooks());
  for (const w of sessionState._widgetGridState.widgets.filter((x) => x.type === 'calendar')) {
    initCalWidgetState(w.id, w);
    renderCalForWidget(w.id);
  }
  renderAllTodoWidgets();
  initLocalWidgetRuntimes(sessionState._widgetGridState);
  syncAlbums();
  initGeminiWidgetRuntimes(sessionState._widgetGridState);
  for (const [id,text] of prompts) {
    const input = document.getElementById('gemInput_' + id);
    if (input) input.value = text;
  }
  renderAllGWorkspaceWidgets();
  void syncAllDriveWidgets();
  if (wasLayoutEditing) {
    void dashboardActions.finishWidgetLayoutEdit(true);
  }
}

export function openWidgetTypePicker(){
  document.getElementById('widgetTypePicker')?.classList.add('open');
}

export function closeWidgetTypePicker(){
  document.getElementById('widgetTypePicker')?.classList.remove('open');
}

export async function addWidgetByType(type){
  if (!sessionState._widgetGridState) return;
  // Reuse the stored Drive category format so older layouts and backups stay compatible.
  const drive = type === 'gdrive';
  sessionState._widgetGridState = addWidget(sessionState._widgetGridState, drive ? 'category' : type);
  const added = sessionState._widgetGridState.widgets.at(-1);
  if (drive) Object.assign(added, {catType:'drive', title:'Google Drive', icon:GDRIVE_ICON_MARKER, color:'#97dfbd'});
  const addedId = added.id;
  closeWidgetTypePicker();
  await _remountWidgetGridState();
  await saveState(sessionState._widgetGridState, { immediate: true });
  if (type === 'calendar') await syncAllCalendarWidgets();
  if (document.getElementById('settingsOverlay')?.classList.contains('sp-open')) {
    renderSpWidgetList();
  }
  focusCard(addedId);
  showToast(drive ? '파일과 폴더를 업무 카테고리로 끌어 바로가기를 만드세요.' :
    type==='category' ? '제목을 두 번 눌러 이름을 바꾸고 ＋로 파일·폴더·링크를 추가하세요.' : '위젯을 추가했어요');
}

export async function deleteWidgetById(widgetId, { confirm: askConfirm = true } = {}){
  if (!sessionState._widgetGridState) return;
  const album = sessionState._widgetGridState.widgets.find(w=>w.id===widgetId)?.type === 'drive';
  if (askConfirm && !await confirmChange(album
      ? '앨범 위젯과 이 PC에 저장한 앨범 사진을 지울까요? Google 포토 원본은 유지됩니다.'
      : '이 위젯을 삭제할까요?')) return;
  const prev = _stickySaveTimers.get(widgetId);
  if (prev) { clearTimeout(prev); _stickySaveTimers.delete(widgetId); }
  clearGeminiDrafts(widgetId);
  sessionState._widgetGridState = removeWidget(sessionState._widgetGridState, widgetId);
  _calWidgetState.delete(widgetId);
  renderSpWidgetList();
  const mount = document.getElementById('widgetGridMount');
  if (mount) {
    syncWidgetAnchors(sessionState._widgetGridState);
    pruneWidgetCell(mount, sessionState._widgetGridState, widgetId, collectPanelAnchors(sessionState._widgetGridState));
  }
  try {
    await _remountWidgetGridState();
  } catch (e) {
    console.warn('[WidgetGrid] remount after delete failed:', e);
  }
  renderSpWidgetList();
  _stopWxTimerIfNone();
  await saveState(sessionState._widgetGridState, { immediate: true });
  if (album) {
    try { await clearAlbums(widgetId); }
    catch { showToast('위젯을 삭제했지만 로컬 앨범 정리에 실패했어요.',6000); return; }
  }
  showToast('🗑 위젯이 삭제됐어요');
}

export async function fetchCalendarListCached(){
  return fetchCached(
    _gcalCache,
    buildCalendarListKey(),
    DEFAULT_LIST_TTL_MS,
    () => getCalendarList(),
  );
}

export async function openWidgetSourceDialog(widgetId){
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  if (!w) return;
  sessionState._widgetSourceEditId = widgetId;
  const dlg = document.getElementById('widgetSourceDialog');
  const titleInp = document.getElementById('wsfTitle');
  const calWrap = document.getElementById('wsfCalendarWrap');
  const taskWrap = document.getElementById('wsfTaskListWrap');
  const folderWrap = document.getElementById('wsfFolderWrap');
  const clockWrap = document.getElementById('wsfClockWrap');
  const pomoWrap = document.getElementById('wsfPomoWrap');
  const ddayWrap = document.getElementById('wsfDdayWrap');
  const weatherWrap = document.getElementById('wsfWeatherWrap');
  const geminiWrap = document.getElementById('wsfGeminiWrap');
  if (!dlg || !titleInp) return;
  titleInp.value = w.title || '';
  calWrap.style.display = 'none';
  taskWrap.style.display = 'none';
  folderWrap.style.display = 'none';
  clockWrap.style.display = 'none';
  pomoWrap.style.display = 'none';
  ddayWrap.style.display = 'none';
  if (weatherWrap) weatherWrap.style.display = 'none';
  if (geminiWrap) geminiWrap.style.display = 'none';
  if (w.type === 'calendar') {
    calWrap.style.display = '';
    await populateWsfCalendarList(w);
  } else if (w.type === 'todo') {
    taskWrap.style.display = '';
    const sel = document.getElementById('wsfTaskList');
    sel.innerHTML = '<option value="">불러오는 중...</option>';
    const res = await getTaskLists();
    sel.innerHTML = '<option value="">— 선택 —</option>';
    if (!res.error) {
      for (const t of res.lists || []) {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = t.title;
        sel.appendChild(opt);
      }
    }
    sel.value = w.source?.taskListId || '';
  } else if (w.type === 'drive') {
    folderWrap.style.display = '';
    document.getElementById('wsfFolder').value = w.source?.folderId || '';
    const mode = document.getElementById('wsfAlbumMode');
    mode.value = w.source?.mode === 'drive' ? 'drive' : 'photos';
    mode.onchange = () => {
      document.getElementById('wsfLegacyFolder').hidden = mode.value !== 'drive';
      document.getElementById('wsfAlbumHint').hidden = mode.value === 'drive';
    };
    mode.onchange();
  } else if (w.type === 'category') {
    titleInp.placeholder = '카테고리 이름';
  } else if (w.type === 'clock') {
    clockWrap.style.display = '';
    _populateClockTzSelect(document.getElementById('wsfClockTz'), w.config?.tz);
    document.getElementById('wsfClockFmt24').checked = w.config?.format24 !== false;
  } else if (w.type === 'pomodoro') {
    pomoWrap.style.display = '';
    document.getElementById('wsfPomoWork').value = w.config?.workMin ?? 25;
    document.getElementById('wsfPomoBreak').value = w.config?.breakMin ?? 5;
  } else if (w.type === 'dday') {
    ddayWrap.style.display = '';
    document.getElementById('wsfDdayDate').value = w.config?.date || '';
    document.getElementById('wsfDdayLabel').value = w.config?.label || '';
  } else if (w.type === 'sticky') {
    titleInp.placeholder = '메모 제목';
  } else if (w.type === 'weather') {
    if (weatherWrap) weatherWrap.style.display = '';
    const locInp = document.getElementById('wsfWeatherLoc');
    const placeSel = document.getElementById('wsfWeatherPlace');
    const unitSel = document.getElementById('wsfWeatherUnit');
    if (locInp) locInp.value = w.config?.loc || '';
    if (unitSel) unitSel.value = w.config?.unit === 'f' ? 'f' : 'c';
    _wxGeoResults.length = 0;
    const curPlace = {
      name: w.config?.placeName || w.config?.loc || '현재 위치',
      lat: w.config?.latitude,
      lon: w.config?.longitude,
      label: w.config?.placeName || w.config?.loc || '현재 위치',
    };
    if (curPlace.lat != null && curPlace.lon != null) {
      _wxGeoResults.push(curPlace);
      _populateWeatherPlaceSelect(placeSel, _wxGeoResults, curPlace.lat, curPlace.lon);
    } else if (placeSel) {
      placeSel.innerHTML = '<option value="">검색 후 선택</option>';
    }
  } else if (w.type === 'gemini') {
    if (geminiWrap) geminiWrap.style.display = '';
    const keyInp = document.getElementById('wsfGeminiKey');
    const modelSel = document.getElementById('wsfGeminiModel');
    if (keyInp) {
      keyInp.value = '';
      keyInp.placeholder = _getGeminiApiKey()
        ? '저장됨 — 변경할 때만 새 키 입력'
        : 'AI Studio API 키';
    }
    _populateGeminiModelSelect(modelSel, w.config?.model);
  }
  dlg.classList.add('open');
}

export function closeWidgetSourceDialog(){
  document.getElementById('widgetSourceDialog')?.classList.remove('open');
  sessionState._widgetSourceEditId = null;
}

async function saveWidgetSourceDialog(){
  if (!sessionState._widgetSourceEditId || !sessionState._widgetGridState) return;
  const w = sessionState._widgetGridState.widgets.find((x) => x.id === sessionState._widgetSourceEditId);
  if (!w) return;
  const title = document.getElementById('wsfTitle')?.value?.trim();
  const patch = { title: title || w.title };
  if (w.type === 'calendar') {
    const calendarIds = getSelectedWsfCalendarIds();
    patch.source = {
      calendarIds,
      calendarId: calendarIds[0] || 'primary',
    };
  } else if (w.type === 'todo') {
    patch.source = { taskListId: document.getElementById('wsfTaskList')?.value || '' };
  } else if (w.type === 'drive') {
    const mode = document.getElementById('wsfAlbumMode').value;
    const folderId = mode === 'drive' ? driveFolderId(document.getElementById('wsfFolder')?.value) : w.source?.folderId || '';
    if (folderId === null) { showToast('Drive 폴더 주소를 확인하세요.'); return; }
    patch.source = { folderId, mode };
    if (sessionState._widgetGridState.widgets.find(x => x.type === 'drive')?.id === w.id) localStorage.setItem('driveWeeklyId',folderId);
  } else if (w.type === 'clock') {
    patch.config = {
      tz: document.getElementById('wsfClockTz')?.value || 'Asia/Seoul',
      format24: document.getElementById('wsfClockFmt24')?.checked !== false,
    };
  } else if (w.type === 'pomodoro') {
    if (!document.getElementById('wsfPomoWork').reportValidity() || !document.getElementById('wsfPomoBreak').reportValidity()) return;
    patch.config = {
      workMin: parseInt(document.getElementById('wsfPomoWork')?.value, 10) || 25,
      breakMin: parseInt(document.getElementById('wsfPomoBreak')?.value, 10) || 5,
    };
  } else if (w.type === 'dday') {
    patch.config = {
      date: document.getElementById('wsfDdayDate')?.value || (new Date().getFullYear() + '-12-31'),
      label: document.getElementById('wsfDdayLabel')?.value?.trim() || '마감',
    };
  } else if (w.type === 'weather') {
    const loc = document.getElementById('wsfWeatherLoc')?.value?.trim() || w.config?.loc || '';
    const unit = document.getElementById('wsfWeatherUnit')?.value === 'f' ? 'f' : 'c';
    const placeSel = document.getElementById('wsfWeatherPlace');
    const opt = placeSel?.selectedOptions?.[0];
    let latitude = w.config?.latitude;
    let longitude = w.config?.longitude;
    let placeName = w.config?.placeName || loc;
    if (opt?.dataset?.lat && opt?.dataset?.lon) {
      latitude = parseFloat(opt.dataset.lat);
      longitude = parseFloat(opt.dataset.lon);
      placeName = opt.dataset.name || opt.textContent || placeName;
    }
    patch.config = { loc, unit, latitude, longitude, placeName };
  } else if (w.type === 'gemini') {
    const model = document.getElementById('wsfGeminiModel')?.value || DEFAULT_GEMINI_MODEL;
    patch.config = { model };
    const apiKey = document.getElementById('wsfGeminiKey')?.value?.trim() || '';
    if (apiKey) {
      if (!await setDeviceKey(apiKey)) return;
      document.getElementById('wsfGeminiKey').value = '';
    }
  }
  const savedId = sessionState._widgetSourceEditId;
  const original = sessionState._widgetGridState;
  const next = updateWidgetSource(original, savedId, patch);
  if (w.type === 'todo') {
    const nextWidget = next.widgets.find(item => item.id === savedId);
    if (_todoWidgetListId(w) !== _todoWidgetListId(nextWidget)) {
      if (!await readTaskSource(nextWidget)) {
        showToast('새 할 일 목록을 읽지 못해 기존 목록을 유지합니다. 연결과 권한을 확인하세요.');
        return;
      }
      if (savedId !== sessionState._widgetSourceEditId || original !== sessionState._widgetGridState) return;
    }
  }
  sessionState._widgetGridState = next;
  closeWidgetSourceDialog();
  await _remountWidgetGridState();
  await saveState(sessionState._widgetGridState, { immediate: true });
  if (w.type === 'calendar') await syncAllCalendarWidgets();
  if (w.type === 'todo') renderTodoListForWidget(savedId);
  if (w.type === 'clock' || w.type === 'dday' || w.type === 'pomodoro') {
    const nw = sessionState._widgetGridState.widgets.find((x) => x.id === savedId);
    if (nw?.type === 'clock') renderClockWidget(nw);
    if (nw?.type === 'dday') renderDdayWidget(nw);
    if (nw?.type === 'pomodoro') renderPomodoroWidget(nw);
  }
  if (w.type === 'weather') {
    await fetchWeatherForWidget(savedId, { forceToast: true });
    _ensureWxTimer();
  }
  if (w.type === 'gemini') {
    const nw = sessionState._widgetGridState.widgets.find((x) => x.id === savedId);
    if (nw) bindGeminiWidget(nw);
  }
  showToast('✅ 설정이 저장됐어요');
}

export async function _resumeDeferredContentSync(){
  try {
    await syncAllCalendarWidgets();
    await syncAllDriveWidgets();
    await syncAllGWorkspaceWidgetsAll();
    await syncGoogleTasks(true);
    await fetchAllWeatherWidgets();
  } catch (e) {
    console.warn('[WidgetGrid] deferred sync resume failed:', e);
  }
}

export async function initWidgetGrid(){
  const root = document.getElementById('widgetGridRoot');
  const mount = document.getElementById('widgetGridMount');
  const dashboard = document.getElementById('dashboard');
  if (!root || !mount || !dashboard) return;

  if (isEditMode() && sessionState._widgetGridState) {
    exitEditMode(mount, sessionState._widgetGridState);
    setContentSyncPaused(false);
    dashboardActions._hideWidgetEditUi();
  }

  try {
    let state = await loadState();
    if (localStorage.getItem('deviceKeyEnabled') && !sessionState.deviceKey) {
      try { sessionState.deviceKey = (await tInvoke('gemini_key_load')) || ''; }
      catch { showToast('Windows에 저장된 Gemini 키를 읽지 못했습니다.'); }
    }
    const firstRun = !localStorage.getItem('setupDone') && !state.settings?.setupDone;
    localStorage.setItem('setupDone', '1');
    state = normalizeWidgetLayout(state);
    state.settings ??= {};
    state.settings.setupDone = true;
    if (!localStorage.getItem('appScale') && state.settings.scale) applyScale(state.settings.scale);
    if (!localStorage.getItem('calAlarms') && state.settings.calAlarms) sessionState.calAlarms = state.settings.calAlarms;
    if (firstRun) document.getElementById('firstSteps')?.showModal();
    if (sessionState._widgetGridTeardown) sessionState._widgetGridTeardown();
    sessionState._widgetGridState = state;
    restoreWindowTransparency();
    dashboard.classList.add('widget-grid-active');
    root.style.display = '';
    syncWidgetAnchors(state);
    const anchors = collectPanelAnchors(state);
    sessionState._widgetGridTeardown = mountWidgetGrid(mount, state, anchors, dashboardActions._widgetGridMountHooks());

    for (const w of state.widgets.filter((x) => x.type === 'calendar')) {
      initCalWidgetState(w.id, w);
      renderCalForWidget(w.id);
    }
    renderAllTodoWidgets();
    initLocalWidgetRuntimes(state);
    syncAlbums();
    initGeminiWidgetRuntimes(state);

    initWidgetTypePickerIcons();
    const typePicker = document.getElementById('widgetTypePicker');
    if (typePicker && !typePicker.dataset.bound) {
      typePicker.dataset.bound = '1';
      typePicker.querySelectorAll('.widget-type-opt[data-widget-type]').forEach((btn) => {
        btn.addEventListener('click', () => void addWidgetByType(btn.dataset.widgetType));
      });
      document.getElementById('widgetTypeCancel')?.addEventListener('click', closeWidgetTypePicker);
      typePicker.addEventListener('click', (e) => {
        if (e.target === typePicker) closeWidgetTypePicker();
      });
    }
    const srcDlg = document.getElementById('widgetSourceDialog');
    if (srcDlg && !srcDlg.dataset.bound) {
      srcDlg.dataset.bound = '1';
      document.getElementById('widgetSourceCancel')?.addEventListener('click', closeWidgetSourceDialog);
      document.getElementById('widgetSourceSave')?.addEventListener('click', () => void saveWidgetSourceDialog());
      document.getElementById('wsfWeatherSearch')?.addEventListener('click', () => void searchWeatherLocation());
      document.getElementById('wsfGeminiKeyGuide')?.addEventListener('click', () => openGeminiKeyGuideModal());
      document.getElementById('wsfGeminiKeyClear')?.addEventListener('click', async () => {
        if (!sessionState._widgetGridState) return;
        const keyInp = document.getElementById('wsfGeminiKey');
        if (keyInp) keyInp.value = '';
        if (!await setDeviceKey('')) return;
        for (const w of sessionState._widgetGridState.widgets.filter(w => w.type === 'gemini')) renderGeminiMessages(w.id);
        if (keyInp) keyInp.placeholder = 'AI Studio API 키';
        await saveState(sessionState._widgetGridState, { immediate: true });
        showToast('🔑 API 키가 초기화됐어요');
      });
      srcDlg.addEventListener('click', (e) => {
        if (e.target === srcDlg) closeWidgetSourceDialog();
      });
    }
    const gemGuide = document.getElementById('geminiKeyGuideDialog');
    if (gemGuide && !gemGuide.dataset.bound) {
      gemGuide.dataset.bound = '1';
      document.getElementById('geminiKeyGuideClose')?.addEventListener('click', closeGeminiKeyGuideModal);
      document.getElementById('geminiStudioLink')?.addEventListener('click', (e) => {
        e.preventDefault();
        openPath('https://aistudio.google.com/apikey');
      });
      gemGuide.addEventListener('click', (e) => {
        if (e.target === gemGuide) closeGeminiKeyGuideModal();
      });
    }

    void syncAllCalendarWidgets();
    void syncAllDriveWidgets();
    void syncAllGWorkspaceWidgetsAll();
    void initGoogleTasksSync();
  } catch (e) {
    console.warn('[WidgetGrid] init failed:', e);
    showToast('위젯을 열지 못했습니다. ' + String(e.message || e).slice(0,100), 9000);
    sessionState._widgetGridState = null;
    dashboardActions._hideWidgetEditUi();
  }
}

/* ── 대시보드 초기화 ── */
function focusCard(id) {
  const cell = [...document.querySelectorAll('.widget-cell')].find(e => e.dataset.widgetId === id);
  if (!cell) return;
  cell.scrollIntoView({block:'nearest'});
  cell.classList.add('found');
  setTimeout(() => cell.classList.remove('found'), 1500);
}

export function searchEntries() {
  const rows = sessionState.CATS.flatMap(c => c.items.map(item => ({
    title:item.lbl, detail:c.name, icon:'arrow-up-right', run:async () => {
      const r = await openItemPath(item);
      if (r?.error) showToast('열 수 없습니다. 경로를 확인해 주세요.');
    },
  })));
  for (const w of sessionState._widgetGridState?.widgets || []) {
    rows.push({title:w.title || w.type, detail:'위젯', icon:'layout-grid', run:() => focusCard(w.id)});
    if (w.type === 'todo') {
      for (const t of w.items || []) rows.push({title:t.text, detail:t.done ? '완료' : '할 일', icon:'list-checks', run:() => focusCard(w.id)});
    }
  }
  return rows;
}

function clearEmptyPlanDate(event) {
  const input = event.currentTarget;
  if (!input.value.trim()) delete input.dataset.planDate;
}

export function reviewPlan(draft, beforeOpen) {
  const widgets = sessionState._widgetGridState?.widgets || [];
  function missingWidget(name) {
    const message = name + ' 위젯을 먼저 추가하세요.';
    if (beforeOpen) throw new Error(message);
    showToast(message);
    openWidgetTypePicker();
  }
  if (draft.kind === 'task') {
    const target = widgets.find(w => w.type === 'todo');
    if (!target) return missingWidget('할 일');
    const input = document.getElementById('todoInput_' + target.id);
    if (!input || input.disabled || input.readOnly || input.value.trim()) {
      const message = input?.value.trim() ? '작성 중인 할 일을 먼저 저장하세요.' : '할 일 위젯의 입력란을 열 수 없습니다.';
      if (beforeOpen) throw new Error(message);
      focusCard(target.id);
      showToast(message);
      return;
    }
    beforeOpen?.();
    focusCard(target.id);
    input.value = [draft.title, draft.date, draft.time, draft.location].filter(Boolean).join(' · ');
    input.dataset.planDate = draft.date || '';
    input.addEventListener('input', clearEmptyPlanDate);
    input.focus();
    const destination = _todoWidgetListId(target) ? 'Google Tasks와 동기화' : '이 PC에만 저장';
    showToast(`‘${target.title || '메모 · 할 일'}’ 위젯 · ${destination}. 내용과 마감일을 확인하고 Enter를 눌러 추가하세요.`, 5500);
    return;
  }
  const target = widgets.find(w => w.type === 'calendar');
  if (!target) return missingWidget('캘린더');
  if (beforeOpen) {
    const dialog = document.getElementById('evDialog');
    if (!dialog?.querySelector('#evdTitle')) throw new Error('일정 입력창을 열 수 없습니다.');
    if (dialog.classList.contains('evd-open')) throw new Error('작성 중인 일정을 먼저 저장하거나 닫으세요.');
    beforeOpen();
  }
  setActiveCalendarWidget(target.id);
  const now = new Date();
  const [y,m,d] = draft.date ? draft.date.split('-').map(Number) : [now.getFullYear(),now.getMonth()+1,now.getDate()];
  openEvDialog(y,m-1,d);
  document.getElementById('evdTitle').value = draft.title;
  document.getElementById('evdLocation').value = draft.location;
  document.getElementById('evdAllDay').checked = !draft.time;
  evdToggleAllDay();
  if (draft.time) {
    const [hh,mm] = draft.time.split(':');
    setEvTime('evdStartTime', draft.time);
    setEvTime('evdEndTime', p((Number(hh)+1)%24) + ':' + mm);
  }
  const destination = document.getElementById('evdTarget').value === 'google' ? 'Google 캘린더' : '이 PC';
  const notice = draft.date ? '저장 위치와 일정을 확인하세요.' : '날짜를 알 수 없어 오늘로 열었어요. 저장 전 확인하세요.';
  showToast(`‘${target.title || '캘린더'}’ 위젯 · ${destination}. ${notice}`, 5000);
}
