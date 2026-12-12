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

async function loadDriveImagesForWidget(widgetId, folderId){
  if (isContentSyncPaused()) return;
  if (!folderId) {
    showDriveEmptyForWidget(widgetId, WP_EMPTY_MAIN, '위젯 ⚙ 설정에서 폴더 ID를 입력해 주세요');
    return;
  }
  showDriveLoadingForWidget(widgetId);
  const result = await listDriveImages(folderId);
  if (result.error) {
    showDriveEmptyForWidget(
      widgetId,
      result.error === 'not_authenticated' ? 'Google 계정을 연결해 주세요' : result.error,
      '',
    );
    return;
  }
  if (!sessionState.driveImgFiles[widgetId]) sessionState.driveImgFiles[widgetId] = [];
  sessionState.driveImgFiles[widgetId] = result.files || [];
  sessionState.driveImgIdx[widgetId] = 0;
  if (!sessionState.driveImgFiles[widgetId].length) {
    showDriveEmptyForWidget(widgetId, '이 폴더에는 표시할 사진이 없어요', WP_EMPTY_SUB);
    return;
  }
  await showDriveImageForWidget(widgetId, 0);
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
  if (result.error) {
    if (mockEl) mockEl.innerHTML = `<div style="font-size:20px">⚠️</div><div style="font-size:11px;color:var(--text4)">${result.error}</div>`;
    return;
  }
  const dataUrl = `data:${result.mimeType};base64,${result.data}`;
  sessionState.driveImgCache[fileId] = dataUrl;
  imgEl.src = dataUrl;
  imgEl.style.display = 'block';
  if (mockEl) mockEl.style.display = 'none';
}

export function drivePrevForWidget(widgetId){ void showDriveImageForWidget(widgetId, (sessionState.driveImgIdx[widgetId] ?? 0) - 1); }
export function driveNextForWidget(widgetId){ void showDriveImageForWidget(widgetId, (sessionState.driveImgIdx[widgetId] ?? 0) + 1); }

async function loadDriveFileListForWidget(widgetId, folderId) {
  const listEl = document.getElementById(`driveFileList_${widgetId}`);
  if (!listEl) return;
  if (!folderId) {
    connectCard(listEl,'folder-open','주간 계획 한눈에 보기','Drive 폴더의 사진과 파일을 모아 보세요.','폴더 설정', () => dashboardActions.openWidgetSourceDialog(widgetId));
    return;
  }
  listEl.innerHTML = '<div class="db-loading">⏳ 로딩 중...</div>';
  const result = await listDriveFolder(folderId);
  if (result.error === 'not_authenticated') {
    listEl.innerHTML = '<div class="db-unauth">🔐 Google 미연결</div>';
    return;
  }
  if (result.error) {
    listEl.innerHTML = `<div class="db-empty">❌ ${result.error}</div>`;
    return;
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
  await Promise.all([
    loadDriveImagesForWidget(widgetId, folderId),
    loadDriveFileListForWidget(widgetId, folderId),
  ]);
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
    listEl.innerHTML = `<div class="gfile-empty">⚠️ ${result.error}</div>`;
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
  const fetcher = () => listDriveFilesByMime(cfg.mime);
  const result = force
    ? await fetcher()
    : await fetchCached(
      _gcalCache,
      buildDriveMimeListKey(cfg.mime),
      DEFAULT_LIST_TTL_MS,
      fetcher,
    );
  renderGWorkspaceListForWidget(widgetId, widgetType, result);
}

export async function refreshGWorkspaceWidget(widgetId, widgetType, { force = true } = {}) {
  if (force) invalidateCache(_gcalCache, buildDriveMimeListKey(GWORKSPACE_WIDGET_CONFIG[widgetType]?.mime || ''));
  await loadGWorkspaceWidget(widgetId, widgetType, { force });
}

async function syncAllGWorkspaceWidgets(widgetType) {
  if (isContentSyncPaused() || !sessionState._widgetGridState) return;
  for (const w of (sessionState._widgetGridState.widgets || []).filter((x) => x.type === widgetType)) {
    await loadGWorkspaceWidget(w.id, widgetType);
  }
}

export async function syncAllGWorkspaceWidgetsAll() {
  for (const type of GWORKSPACE_WIDGET_TYPES) {
    await syncAllGWorkspaceWidgets(type);
  }
}

export function renderAllGWorkspaceWidgets() {
  if (!sessionState._widgetGridState) return;
  for (const w of sessionState._widgetGridState.widgets.filter((x) => GWORKSPACE_WIDGET_TYPES.includes(x.type))) {
    void loadGWorkspaceWidget(w.id, w.type);
  }
}

export async function syncAllDriveWidgets(){
  if (isContentSyncPaused() || !sessionState._widgetGridState) return;
  for (const w of (sessionState._widgetGridState?.widgets || []).filter((x) => x.type === 'drive')) {
    const folderId = w.source?.folderId || '';
    await Promise.all([
      loadDriveImagesForWidget(w.id, folderId),
      loadDriveFileListForWidget(w.id, folderId),
    ]);
  }
}
