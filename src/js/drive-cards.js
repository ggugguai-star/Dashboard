import { isContentSyncPaused } from "../widget-grid.js";
import {
  GWORKSPACE_WIDGET_CONFIG,
  GWORKSPACE_WIDGET_TYPES,
  WP_EMPTY_MAIN,
  WP_EMPTY_SUB,
  wpEmptyStateMarkup,
} from "./widget-icons.js";
import { getDriveImageData, listDriveFilesByMime, listDriveFolder, listDriveImages } from "../google-api.js";
import { dashboardActions, sessionState } from "./session.js";
import { DEFAULT_LIST_TTL_MS, buildDriveMimeListKey, fetchCached, invalidateCache } from "../google-cache.js";
import { _gcalCache } from "./calendar-cache.js";
import { openExternalUrl, openPath } from "./native-bridge.js";
import { connectCard } from "./gemini-chat.js";
import { openSettings, switchSpTab } from "./settings.js";

// 같은 카드의 다음 새로고침 또는 계정 해제 뒤 도착한 응답은 버린다.
const activeLoads = new Map();
function beginLoad(widgetId) {
  const session = _gcalCache;
  const request = Symbol();
  activeLoads.set(widgetId, request);
  return () => session === _gcalCache && activeLoads.get(widgetId) === request;
}

async function loadDriveImagesForWidget(widgetId, folderId, current){
  if (isContentSyncPaused()) return;
  if (!folderId) {
    showDriveEmptyForWidget(widgetId, WP_EMPTY_MAIN, '위젯 ⚙ 설정에서 폴더 ID를 입력해 주세요');
    return;
  }
  showDriveLoadingForWidget(widgetId);
  const result = await listDriveImages(folderId);
  if (!current()) return false;
  if (result.error) {
    sessionState.driveImgFiles[widgetId] = [];
    showDriveEmptyForWidget(
      widgetId,
      result.error === 'not_authenticated' ? 'Google 계정을 연결해 주세요' : '사진을 불러오지 못했어요',
      '',
    );
    return false;
  }
  sessionState.driveImgFiles[widgetId] = result.files || [];
  sessionState.driveImgIdx[widgetId] = 0;
  if (!sessionState.driveImgFiles[widgetId].length) {
    showDriveEmptyForWidget(widgetId, '이 폴더에는 표시할 사진이 없어요', WP_EMPTY_SUB);
    return;
  }
  return showDriveImageForWidget(widgetId, 0);
}

function showDriveLoadingForWidget(widgetId){
  const imgEl = document.getElementById(`driveImg_${widgetId}`);
  const mockEl = document.getElementById(`driveMock_${widgetId}`);
  if (imgEl) imgEl.style.display = 'none';
  if (mockEl) {
    mockEl.style.display = 'flex';
    mockEl.innerHTML = '<div style="font-size:22px">⏳</div><div style="font-size:12px;color:var(--text4)">로딩 중...</div>';
  }
}

function showDriveEmptyForWidget(widgetId, main, sub = WP_EMPTY_SUB){
  const imgEl = document.getElementById(`driveImg_${widgetId}`);
  const mockEl = document.getElementById(`driveMock_${widgetId}`);
  if (imgEl) imgEl.style.display = 'none';
  if (mockEl) {
    mockEl.style.display = 'flex';
    mockEl.innerHTML = wpEmptyStateMarkup(main, 48, sub);
  }
  const countEl = document.getElementById(`driveCount_${widgetId}`);
  if (countEl) countEl.textContent = '0 / 0';
}

async function showDriveImageForWidget(widgetId, idx){
  const files = sessionState.driveImgFiles[widgetId] || [];
  if (!files.length) return;
  idx = Math.max(0, Math.min(idx, files.length - 1));
  sessionState.driveImgIdx[widgetId] = idx;
  const fileId = files[idx].id;
  const imgEl = document.getElementById(`driveImg_${widgetId}`);
  const countEl = document.getElementById(`driveCount_${widgetId}`);
  const mockEl = document.getElementById(`driveMock_${widgetId}`);
  if (!imgEl) return;
  if (countEl) countEl.textContent = `${idx + 1} / ${files.length}`;
  if (sessionState.driveImgCache[fileId]) {
    imgEl.src = sessionState.driveImgCache[fileId];
    imgEl.style.display = 'block';
    if (mockEl) mockEl.style.display = 'none';
    return;
  }
  imgEl.style.display = 'none';
  if (mockEl) {
    mockEl.style.display = 'flex';
    mockEl.innerHTML = '<div style="font-size:22px">⏳</div><div style="font-size:12px;color:var(--text4)">로딩 중...</div>';
  }
  const result = await getDriveImageData(fileId);
  if (files !== sessionState.driveImgFiles[widgetId] || sessionState.driveImgIdx[widgetId] !== idx) return false;
  if (result.error) {
    if (mockEl) mockEl.textContent = '사진을 받지 못했어요. ' + result.error;
    return false;
  }
  const dataUrl = `data:${result.mimeType};base64,${result.data}`;
  sessionState.driveImgCache[fileId] = dataUrl;
  imgEl.src = dataUrl;
  imgEl.style.display = 'block';
  if (mockEl) mockEl.style.display = 'none';
}

export function drivePrevForWidget(widgetId){ void showDriveImageForWidget(widgetId, (sessionState.driveImgIdx[widgetId] ?? 0) - 1); }
export function driveNextForWidget(widgetId){ void showDriveImageForWidget(widgetId, (sessionState.driveImgIdx[widgetId] ?? 0) + 1); }

async function loadDriveFileListForWidget(widgetId, folderId, current) {
  const listEl = document.getElementById(`driveFileList_${widgetId}`);
  if (!listEl) return;
  if (!folderId) {
    connectCard(listEl,'folder-open','Drive 폴더 연결','Drive 폴더의 사진과 파일을 모아 보세요.','폴더 설정', () => dashboardActions.openWidgetSourceDialog(widgetId));
    return;
  }
  listEl.innerHTML = '<div class="db-loading">⏳ 로딩 중...</div>';
  const result = await listDriveFolder(folderId);
  if (!current()) return false;
  if (result.error === 'not_authenticated') {
    listEl.innerHTML = '<div class="db-unauth">🔐 Google 미연결</div>';
    return false;
  }
  if (result.error) {
    listEl.textContent = '❌ ' + result.error;
    return false;
  }
  const files = result.files || [];
  if (!files.length) {
    listEl.innerHTML = '<div class="db-empty">📭 비어있어요</div>';
    return;
  }
  listEl.innerHTML = '';
  files.forEach((f) => {
    const isFolder = f.mimeType === 'application/vnd.google-apps.folder';
    const row = document.createElement('div');
    row.className = 'db-item ' + (isFolder ? 'db-folder' : 'db-file');
    const ico = document.createElement('span');
    ico.className = 'db-ico';
    ico.textContent = dashboardActions.getDriveFileIcon(f.mimeType);
    const lbl = document.createElement('span');
    lbl.className = 'db-lbl';
    lbl.textContent = f.name;
    row.appendChild(ico);
    row.appendChild(lbl);
    dashboardActions.bindGoogleDriveRowDrag(row, f);
    row.addEventListener('click', () => {
      if (row._didGoogleDrag) return;
      if (isFolder) {
        void openExternalUrl(`https://drive.google.com/drive/folders/${f.id}`);
      } else if (f.webViewLink) {
        void openPath(f.webViewLink);
      }
    });
    listEl.appendChild(row);
  });
}

export async function driveRefreshForWidget(widgetId){
  const w = sessionState._widgetGridState?.widgets?.find((x) => x.id === widgetId);
  if (!w) return;
  const folderId = w.source?.folderId || '';
  return refreshDrive(w.id, folderId, true);
}

async function refreshDrive(widgetId, folderId, force) {
  const current = beginLoad(widgetId);
  const files = sessionState.driveImgFiles[widgetId] || [];
  if (force) for (const file of files) delete sessionState.driveImgCache[file.id];
  sessionState.driveImgFiles[widgetId] = [];
  const results = await Promise.all([
    loadDriveImagesForWidget(widgetId, folderId, current),
    loadDriveFileListForWidget(widgetId, folderId, current),
  ]);
  return !results.includes(false);
}

function _gworkspaceFileUrl(cfg, file) {
  if (file?.webViewLink) return file.webViewLink;
  if (file?.id && cfg?.fileUrl) return cfg.fileUrl(file.id);
  return cfg?.homeUrl || 'https://drive.google.com';
}

function renderGWorkspaceListForWidget(widgetId, widgetType, result) {
  const listEl = document.getElementById(`gfileList_${widgetId}`);
  const cfg = GWORKSPACE_WIDGET_CONFIG[widgetType];
  if (!listEl || !cfg) return;
  listEl.innerHTML = '';
  if (result?.error === 'not_authenticated') {
    connectCard(listEl,'file-text','최근 문서 모아보기','Google 계정으로 내 문서를 열어 보세요.','Google 연결', () => { openSettings(); switchSpTab('google'); });
    return;
  }
  if (result?.error) {
    listEl.textContent = '⚠️ ' + result.error;
    return;
  }
  const files = result?.files || [];
  if (!files.length) {
    listEl.innerHTML = '<div class="gfile-empty">📭 파일이 없어요</div>';
    return;
  }
  files.forEach((f) => {
    const row = document.createElement('div');
    row.className = 'gfile-item';
    row.title = f.name || '';
    const name = document.createElement('span');
    name.className = 'gfile-name';
    name.textContent = f.name || '(이름 없음)';
    row.appendChild(name);
    dashboardActions.bindGoogleDriveRowDrag(row, f);
    row.addEventListener('click', () => {
      if (row._didGoogleDrag) return;
      void openExternalUrl(_gworkspaceFileUrl(cfg, f));
    });
    listEl.appendChild(row);
  });
}

async function loadGWorkspaceWidget(widgetId, widgetType, { force = false } = {}) {
  if (isContentSyncPaused()) return;
  const cfg = GWORKSPACE_WIDGET_CONFIG[widgetType];
  if (!cfg) return;
  const listEl = document.getElementById(`gfileList_${widgetId}`);
  if (listEl) listEl.innerHTML = '<div class="gfile-empty">⏳ 로딩 중...</div>';
  const current = beginLoad(widgetId);
  const key = buildDriveMimeListKey(cfg.mime);
  if (force) invalidateCache(_gcalCache, key);
  const result = await fetchCached(_gcalCache, key, DEFAULT_LIST_TTL_MS, () => listDriveFilesByMime(cfg.mime));
  if (!current()) return false;
  renderGWorkspaceListForWidget(widgetId, widgetType, result);
  return !result.error;
}

export async function refreshGWorkspaceWidget(widgetId, widgetType, { force = true } = {}) {
  return loadGWorkspaceWidget(widgetId, widgetType, { force });
}

export async function syncAllGWorkspaceWidgetsAll() {
  if (isContentSyncPaused() || !sessionState._widgetGridState) return false;
  let ok = true;
  for (const w of sessionState._widgetGridState.widgets.filter(w => GWORKSPACE_WIDGET_TYPES.includes(w.type))) {
    if (!await loadGWorkspaceWidget(w.id, w.type)) ok = false;
  }
  return ok;
}

export function renderAllGWorkspaceWidgets() {
  if (!sessionState._widgetGridState) return;
  for (const w of sessionState._widgetGridState.widgets.filter((x) => GWORKSPACE_WIDGET_TYPES.includes(x.type))) {
    void loadGWorkspaceWidget(w.id, w.type);
  }
}

export async function syncAllDriveWidgets({force = false} = {}){
  if (isContentSyncPaused() || !sessionState._widgetGridState) return false;
  if (force) sessionState.driveImgCache = {};
  let ok = true;
  for (const browser of document.querySelectorAll('.widget-cell .drive-browser')) {
    if (browser.refreshDrive && (force || browser.querySelector('.db-unauth') ||
        browser.querySelector('.db-list')?.textContent==='Google 미연결')) {
      if (!await browser.refreshDrive()) ok = false;
    }
  }
  for (const w of sessionState._widgetGridState.widgets.filter(w => w.type === 'drive' && w.source?.mode === 'drive')) {
    if (!await refreshDrive(w.id, w.source?.folderId || '', false)) ok = false;
  }
  return ok;
}

export function clearDriveWidgets(){
  activeLoads.clear();
  sessionState.driveImgCache = {};
  sessionState.driveImgIdx = {};
  sessionState.driveImgFiles = {weekly:[], memo:[]};
  window.closeImgZoom?.();
  for (const w of sessionState._widgetGridState?.widgets || []) {
    if (w.type === 'drive') {
      document.getElementById('driveImg_' + w.id)?.removeAttribute('src');
      showDriveEmptyForWidget(w.id, 'Google 미연결', '');
      document.getElementById('driveFileList_' + w.id)?.replaceChildren();
    } else if (GWORKSPACE_WIDGET_TYPES.includes(w.type)) {
      renderGWorkspaceListForWidget(w.id, w.type, {error:'not_authenticated'});
    }
  }
}
