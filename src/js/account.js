import { dashboardActions, sessionState } from "./session.js";
import { saveState } from "../store.js";
import { confirmChange } from "./desktop.js";
import { refreshPcEvents } from "./agenda.js";
import { clearCalendarSession } from "./calendar-cache.js";
import { clearDriveWidgets } from "./drive-cards.js";
import { clearAlbums, syncAlbums } from "./album.js";
import { clearDriveBrowsers } from "./drive-browser.js";
import { openExternalUrl, openPath, tInvoke } from "./native-bridge.js";
import {
  beginInstallUpdate,
  checkForUpdates,
  getAppVersion,
  getAuthStatus,
  getLoginItem,
  googleAuthStart,
  googleDisconnect,
  setLoginItem,
} from "./native-services.js";
import { showToast } from "./ui-utils.js";
import {
  initGoogleTasksSync,
  mergeTaskList,
  reloadDriveImages,
  renderCal,
  syncCalendarSilent,
  syncGcalToWindow,
  updateGoogleChip,
} from "./google-sync.js";

/* ════════════════════════════════════════
   Weekly Plan — 제목 편집 + Drive 폴더 열기
════════════════════════════════════════ */

/* ════════════════════════════════════════
   앱 데이터 저장 / 복원
════════════════════════════════════════ */
export function saveCategoryDetails(){
  saveLegacyAppData();
  if (!sessionState._widgetGridState) return;
  dashboardActions.syncCatsToWidgetState(sessionState._widgetGridState);
  void saveState(sessionState._widgetGridState, {immediate:true}).catch(() => showToast('바로가기를 저장하지 못했습니다.'));
}
export function saveLegacyAppData(){
  try {
    localStorage.setItem('appCats',  JSON.stringify(sessionState.CATS));
    localStorage.setItem('appTodos', JSON.stringify(sessionState.todoItems));
    localStorage.setItem('appScale', String(sessionState.userScale));
    localStorage.setItem('calAlarms', JSON.stringify(sessionState.calAlarms));
  } catch(e) { console.warn('saveLegacyAppData error:', e); }
}

/* ────────────────────────────────────────
   자동 실행
──────────────────────────────────────── */
export async function initAutoLaunchUI(){
  try {
    const s = await getLoginItem();
    const on = !!(s?.openAtLogin);
    const cb1 = document.getElementById('setupAutoLaunch');
    const cb2 = document.getElementById('spAutoLaunch');
    if(cb1) cb1.checked = on;
    if(cb2) { cb2.checked = on; cb2.disabled = false; }
  } catch {
    const box = document.getElementById('spAutoLaunch');
    if (box) { box.disabled = true; box.title = 'Windows 시작 설정을 읽지 못했습니다'; }
  }
}
export async function setAutoLaunch(enabled){
  try {
    await setLoginItem(enabled);
    const status = await getLoginItem();
    if (status.openAtLogin !== enabled) throw new Error('자동 실행 상태를 확인해 주세요');
  } catch (e) {
    await initAutoLaunchUI();
    showToast(e.message);
    return;
  }
  const cb1 = document.getElementById('setupAutoLaunch');
  const cb2 = document.getElementById('spAutoLaunch');
  if(cb1) cb1.checked = enabled;
  if(cb2) cb2.checked = enabled;
  showToast(enabled ? '✅ 시작 시 자동 실행 설정됨' : '✅ 자동 실행 해제됨');
}

/* ────────────────────────────────────────
   전체 초기화
──────────────────────────────────────── */
export async function resetAllData(){
  if(!await confirmChange('⚠️ 모든 데이터(카테고리·할 일·메모·설정·Google 연결)가 초기화됩니다.\n계속하시겠어요?')) return;
  // Google 토큰 삭제 (keyring + 폴백 파일) — await로 완료 보장
  if (localStorage.getItem('deviceKeyEnabled') && !await dashboardActions.setDeviceKey('')) return;
  try {
    await tInvoke('google_client_clear');
    await googleDisconnect();
    await clearAlbums();
  } catch {
    showToast('Google 설정을 지우지 못해 초기화를 중단했어요.');
    return;
  }
  // 앱 상태 파일 삭제 (AppData/dashboard-state.json + 백업 5개)
  const APP_DATA = 4;
  const stateFiles = [
    'dashboard-state.json', 'dashboard-state.json.tmp',
    ...Array.from({ length: 5 }, (_, i) => `dashboard-state.json.bak.${i + 1}`),
  ];
  await Promise.allSettled(
    stateFiles.map(f => tInvoke('plugin:fs|remove', { path: f, options: { baseDir: APP_DATA } }))
  );
  localStorage.clear();
  location.reload();
}

export function onUbBtnClick() {
  if (sessionState._ubState !== 'downloaded' || sessionState._updateInstallStarted) return;
  beginInstallUpdate();
}

/* 설정 패널 업데이트 상태 표시 헬퍼 */
const MANUAL_UPDATE_URL = 'https://github.com/ggugguai-star/Dashboard/releases/latest';

export function setSpUpdateManualLink(show) {
  const wrap = document.getElementById('spUpdateManual');
  const link = document.getElementById('spUpdateManualLink');
  if (wrap) wrap.style.display = show ? 'block' : 'none';
  if (link && !link._bound) {
    link._bound = true;
    link.addEventListener('click', (e) => {
      e.preventDefault();
      void openExternalUrl(MANUAL_UPDATE_URL);
    });
  }
}

export function setSpUpdateStatus(msg, color) {
  const el = document.getElementById('spUpdateStatus');
  if (el) { el.textContent = msg; el.style.color = color || 'var(--text4)'; }
}
export function setSpUpdateBtnState(loading) {
  const btn = document.getElementById('spUpdateBtn');
  if (!btn) return;
  btn.disabled = loading;
  btn.textContent = loading ? '⏳ 확인 중...' : '🔄 업데이트 확인';
}

/* 수동 업데이트 확인 버튼 핸들러 */
export function doCheckForUpdates() {
  return checkForUpdates();
}

/* 앱 버전 표시 (설정 열릴 때 호출) */
export async function loadAppVersionDisplay() {
  const v = await getAppVersion();
  const el = document.getElementById('spAppVersion');
  if (el && v) el.textContent = 'v' + v;
}

export function startEditWeeklyTitle(el){
  if(el.contentEditable === 'true') return;
  el.contentEditable = 'true';
  // 커서를 끝으로
  const range = document.createRange();
  const sel   = window.getSelection();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
  el.focus();
}

export function saveWeeklyTitle(el){
  el.contentEditable = 'false';
  const val = el.textContent.trim();
  el.textContent = val || '앨범';
  localStorage.setItem('weeklyPlanTitle', el.textContent);
}

export function weeklyTitleKey(e, el){
  if(e.key === 'Enter'){ e.preventDefault(); el.blur(); }
  if(e.key === 'Escape'){
    const saved = localStorage.getItem('weeklyPlanTitle') || '앨범';
    el.textContent = saved;
    el.contentEditable = 'false';
  }
}

/* Drive 폴더 열기 */
export function openWeeklyDriveFolder(){
  const folderId = document.getElementById('spWeeklyId')?.value?.trim();
  if(!folderId){
    showToast('⚠️ 설정에서 Drive 폴더 ID를 먼저 입력해 주세요');
    return;
  }
  const url = `https://drive.google.com/drive/folders/${folderId}`;
  openPath(url).catch(() => window.open(url, '_blank'));
}

/* ── Google Calendar 열기 ── */
export function openGoogleCalendar(){
  void openExternalUrl('https://calendar.google.com');
}

/* ── OAuth 가이드 JS ── */
function openUrl(url){
  // Electron: api.openPath(url) / 브라우저 데모: window.open
  openPath(url).catch(() => window.open(url, '_blank'));
  showToast('🌐 브라우저에서 페이지를 열었어요');
}

/* ── Google 로그인 (설정 탭) ── */
export async function doGoogleConnect(){
  showToast('Google 연결 설정을 확인하고 있어요.');
  const r = await googleAuthStart();
  if(r.success){
    const auth = await getAuthStatus();
    sessionState._googleProfileCache = null;
    syncAlbums();
    showToast('✅ Google 계정 연결 완료!');
    updateGoogleChip(auth.authenticated);
    updateSettingsGoogleStatus(auth.authenticated);
    if (auth.authenticated) {
      syncCalendarSilent();
      reloadDriveImages();
      initGoogleTasksSync();
    }
  } else {
    showToast('❌ 연결 실패 — ' + (r.error || '다시 시도해 주세요'));
  }
}

/* ── 설정 탭 Google 연결 상태 UI 업데이트 ── */
export function updateSettingsGoogleStatus(connected){
  const icon  = document.getElementById('gStatusIcon');
  const text  = document.getElementById('gStatusText');
  const sub   = document.getElementById('gStatusSub');
  const btn   = document.getElementById('gConnectBtn');
  const disc  = document.getElementById('gDisconnectWrap');
  const setup = document.getElementById('googleClientSetup');
  if (setup) setup.hidden = connected;
  if(!icon) return;
  if(connected){
    icon.textContent   = '✅';
    text.textContent   = 'Google 연결됨';
    text.style.color   = '#16a34a';
    sub.textContent    = '캘린더 일정이 자동으로 동기화돼요';
    btn.style.display  = 'none';
    disc.style.display = 'block';
  } else {
    icon.textContent   = '🔗';
    text.textContent   = 'Google 미연결';
    text.style.color   = 'var(--text1)';
    sub.textContent    = '연결하면 캘린더 일정이 자동으로 동기화돼요';
    btn.style.display  = 'block';
    disc.style.display = 'none';
  }
}

/* Google 연결 해제 */
export async function doGoogleDisconnect(){
  try {
    await googleDisconnect();
  } catch {
    showToast('Google 연결을 해제하지 못했습니다. Windows 자격 증명 관리자를 확인하세요.',6000);
    return;
  }
  clearCalendarSession();
  refreshPcEvents();
  sessionState.gcalEvents = {};
  syncGcalToWindow();
  renderCal();
  updateGoogleChip(false);
  updateSettingsGoogleStatus(false);
  clearDriveWidgets();
  let albumError = false;
  try { await clearAlbums(); }
  catch { albumError = true; }
  syncAlbums();
  clearDriveBrowsers();
  dashboardActions.showDriveEmpty('weekly','Google 미연결');
  dashboardActions.showDriveEmpty('memo',  'Google 미연결');
  // Tasks 상태 초기화
  sessionState._gtasksListId = null;
  localStorage.removeItem('gtasksListId');
  localStorage.removeItem('gtasksLastSync');
  const state = sessionState._widgetGridState;
  for (const w of state?.widgets || []) {
    if (w.type === 'todo') mergeTaskList(w, null, []);
  }
  dashboardActions.renderAllTodoWidgets();
  if (state) {
    try { await saveState(state, {immediate:true}); }
    catch { showToast('Google 연결은 해제했지만 이 PC의 할 일 목록 정리를 저장하지 못했어요.',6000); return; }
  }
  document.querySelectorAll('.todo-sync-btn').forEach((btn) => { btn.style.display = 'none'; });
  if (albumError) showToast('Google 연결을 해제했지만 이 PC의 앨범 사진을 정리하지 못했어요.',6000);
  else showToast('🔌 Google 연결이 해제됐어요');
}
