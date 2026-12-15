import { markerFor, stickerButton, stickerNode } from './diary.js';
import { dashboardActions, sessionState } from "./session.js";
import { driveDownloadFile, driveDownloadFolder } from "../google-api.js";
import { openItemPath, tDialogOpen, tListen } from "./native-bridge.js";
import { icon as desktopIcon } from "./desktop.js";
import { hexRgba, showToast } from "./ui-utils.js";
import { saveCategoryDetails, saveLegacyAppData } from "./account.js";
import { findCatAtDropPoint, findGoogleFileDropTarget, installItemRowInteractions } from "./shortcut-drag.js";
import { refreshCategoryUi } from "./widget-mount.js";
import { assistantButton, normalizeIconMarker, renderIcon } from "./widget-icons.js";
import { statPath } from "./native-services.js";

/* Drive 브라우저 탐색 상태 (에피머럴 — localStorage 미저장) */
export const _driveNav = Object.create(null);

/* Drive 드래그 상태 */
let _driveDragFile = null;

/* 무지개 7색 풀세트 (카테고리 7개일 때)
   빨:#ffb3b3  주:#ffc998  노:#ffe08a
   초:#a7f3c0  파:#93c5fd  남:#a5b4fc  보:#d8b4fe  */

// Shared document marks for Drive rows and shortcut rows. A custom sticker wins.
export function documentMark(name, mime='') {
  if (mime === 'application/vnd.google-apps.folder') return stickerNode(markerFor('folder'),24);
  const ext=String(name).split('.').pop().toLowerCase();
  const kind=/^(xlsx?|xlsm|ods|csv)$/.test(ext)||/spreadsheet|excel/.test(mime)?'sheet':
    /^(pptx?|odp)$/.test(ext)||/presentation|powerpoint/.test(mime)?'slide':
    /^(hwpx?|odt|docx?|rtf|txt)$/.test(ext)||/document|word/.test(mime)?'doc':
    ext==='pdf'||mime==='application/pdf'?'pdf':'';
  if (!kind) return null;
  const mark=document.createElement('span');
  mark.className='doc-mark doc-'+kind;
  mark.setAttribute('aria-hidden','true');
  mark.textContent=kind==='sheet'?'X':kind==='slide'?'P':kind==='pdf'?'PDF':
    ext.startsWith('hwp')?'한':ext==='odt'?'O':'W';
  return mark;
}

/* Google Drive 파일 드래그 → 카테고리 추가/다운로드 */
function googleFileOpenUrl(file) {
  if (file?.webViewLink) return file.webViewLink;
  const isFolder = file?.mimeType === 'application/vnd.google-apps.folder';
  if (isFolder && file?.id) return `https://drive.google.com/drive/folders/${file.id}`;
  if (file?.id) return `https://drive.google.com/file/d/${file.id}/view`;
  return '';
}

function googleFileToCatItem(file) {
  const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
  const ic = isFolder ? '📁' : dashboardActions.getDriveFileIcon(file.mimeType);
  let tag = 'Drive';
  const mime = file.mimeType || '';
  if (mime.includes('spreadsheet')) tag = '시트';
  else if (mime.includes('presentation')) tag = '슬라이드';
  else if (mime.includes('document')) tag = '문서';
  else if (isFolder) tag = '폴더';
  else tag = dashboardActions.getFileStyle(file.name || '').tag;
  return {
    ic,
    lbl: file.name || '항목',
    tag,
    path: googleFileOpenUrl(file),
    driveId: file.id,
  };
}

function clearGoogleFileDropHighlights() {
  document.querySelectorAll('.item.drive-drop-hover').forEach((el) => el.classList.remove('drive-drop-hover'));
  document.querySelectorAll('.cp-body.body-drop-over').forEach((el) => el.classList.remove('body-drop-over'));
  document.querySelectorAll('.cp-drop.google-drop-over').forEach((el) => el.classList.remove('google-drop-over'));
}

function updateGoogleFilePointerTarget(clientX, clientY) {
  if (!sessionState._ptrGoogleFileDrag) return;
  clearGoogleFileDropHighlights();
  sessionState._ptrGoogleFileDrag.target = null;
  const hit = findGoogleFileDropTarget(clientX, clientY);
  if (!hit) return;
  sessionState._ptrGoogleFileDrag.target = hit;
  if (hit.kind === 'folder') hit.row.classList.add('drive-drop-hover');
  else if (hit.kind === 'body') hit.bodyEl.classList.add('body-drop-over');
  else if (hit.kind === 'dropzone') hit.dz.classList.add('google-drop-over');
}

async function commitGoogleFilePointerDrop() {
  const pr = sessionState._ptrGoogleFileDrag;
  if (!pr?.moved || !pr.target) return false;

  const dragFile = {
    fileId: pr.file.id,
    fileName: pr.file.name,
    mimeType: pr.file.mimeType,
    webViewLink: pr.file.webViewLink,
  };

  if (pr.target.kind === 'folder' && pr.download) {
    const item = pr.target.item;
    if (!item?.path) { showToast('❌ 경로가 없는 항목이에요'); return false; }
    const stat = await statPath(item.path);
    if (!stat?.isDir) { showToast('❌ 폴더 항목에만 드롭할 수 있어요'); return false; }
    const isGFolder = dragFile.mimeType === 'application/vnd.google-apps.folder';
    showToast(isGFolder
      ? `⬇ ${dragFile.fileName} 폴더 다운로드 중...`
      : `⬇ ${dragFile.fileName} 다운로드 중...`);
    const result = isGFolder
      ? await driveDownloadFolder(dragFile.fileId, dragFile.fileName, item.path)
      : await driveDownloadFile(dragFile.fileId, dragFile.fileName, dragFile.mimeType, item.path);
    if (result?.error) showToast('❌ ' + result.error);
    else if (isGFolder) {
      const n = result.downloaded ?? 0;
      const skip = result.skipped ? ` · ${result.skipped}개 형식 제외` : '';
      showToast(`✅ 폴더 다운로드 완료 (${n}개 파일${skip}) → ${item.lbl}`);
    } else {
      showToast(`✅ 다운로드 완료 → ${item.lbl}`);
    }
    return true;
  }

  await addGoogleDriveItemToCat(pr.target.cat, dragFile);
  return true;
}

/** Tauri WebView2: HTML5 drag 대신 pointer capture + rect 히트 */
function beginGoogleFilePointerDrag(row, file, startEvent) {
  if (sessionState._ptrGoogleFileDrag || sessionState._ptrItemReorder) return;
  const pid = startEvent.pointerId ?? 1;
  const sx = startEvent.clientX;
  const sy = startEvent.clientY;
  let moved = false;
  let ghost = null;

  try { row.setPointerCapture(pid); } catch (_) {}

  sessionState._ptrGoogleFileDrag = {
    file: {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      webViewLink: file.webViewLink,
    },
    row,
    target: null,
    moved: false,
  };

  const onMove = (ev) => {
    if (ev.pointerId !== pid || !sessionState._ptrGoogleFileDrag) return;
    if (!moved) {
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 6) return;
      moved = true;
      sessionState._ptrGoogleFileDrag.moved = true;
      row._didGoogleDrag = true;
      ev.preventDefault();
      row.classList.add('db-dragging');
      document.body.classList.add('google-file-drag-active');
      ghost = document.createElement('div');
      ghost.className = 'item-drag-ghost';
      ghost.textContent = (file.mimeType === 'application/vnd.google-apps.folder' ? '📁 ' : '📄 ')
        + (file.name || '파일');
      ghost.style.left = (ev.clientX + 12) + 'px';
      ghost.style.top = (ev.clientY + 10) + 'px';
      document.body.appendChild(ghost);
    }
    if (ghost) {
      ghost.style.left = (ev.clientX + 12) + 'px';
      ghost.style.top = (ev.clientY + 10) + 'px';
    }
    updateGoogleFilePointerTarget(ev.clientX, ev.clientY);
  };

  const endDrag = (ev) => {
    if (ev.pointerId !== pid) return;
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', endDrag, true);
    document.removeEventListener('pointercancel', endDrag, true);
    try { row.releasePointerCapture(pid); } catch (_) {}
    if (ghost) ghost.remove();
    row.classList.remove('db-dragging');
    document.body.classList.remove('google-file-drag-active');
    clearGoogleFileDropHighlights();
    const hadMove = sessionState._ptrGoogleFileDrag?.moved;
    if (ev.type === 'pointerup' && hadMove) {
      updateGoogleFilePointerTarget(ev.clientX, ev.clientY);
      sessionState._ptrGoogleFileDrag.download = ev.shiftKey;
      clearGoogleFileDropHighlights();
      void commitGoogleFilePointerDrop().catch(()=>showToast('바로가기를 저장하지 못했습니다.'));
    }
    sessionState._ptrGoogleFileDrag = null;
    setTimeout(() => { row._didGoogleDrag = false; }, 0);
    if (hadMove) startEvent.preventDefault();
  };

  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', endDrag, true);
  document.addEventListener('pointercancel', endDrag, true);
}

export function bindGoogleDriveRowDrag(row, file) {
  if (!file?.id || !row) return;
  row.draggable = false;
  row.style.cursor = 'grab';
  row.style.touchAction = 'none';
  row.title = (file.name || '항목') + ' · 업무 카테고리로 끌어 바로가기 추가 · Shift를 누르고 PC 폴더에 놓으면 다운로드';
  row.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || sessionState._ptrItemReorder || sessionState._ptrGoogleFileDrag) return;
    e.stopPropagation();
    beginGoogleFilePointerDrag(row, file, e);
  });
}

async function addGoogleDriveItemToCat(cat, dragFile) {
  if (!cat || cat.type==='drive' || !dragFile?.fileId) return false;
  const file = {
    id: dragFile.fileId,
    name: dragFile.fileName,
    mimeType: dragFile.mimeType,
    webViewLink: dragFile.webViewLink,
  };
  const item = googleFileToCatItem(file);
  if (!/^https:\/\//i.test(item.path)) { showToast('Drive 주소를 확인하세요.'); return false; }
  if (cat.items.some(i=>i.path===item.path)) { showToast('이미 등록된 바로가기입니다.'); return false; }
  cat.items.push(item);
  await refreshCategoryUi();
  showToast(`✅ "${file.name}" 추가됨`);
  return true;
}

/* 아이템 드래그 상태 */
let _dragSrc = null;

/* Tauri 네이티브 파일 드롭 — hover 표시용 */
let _fileDropHoverBody = null;
let _fileDropHoverPanel = null;

function clearFileDropHover() {
  if (_fileDropHoverBody) {
    _fileDropHoverBody.classList.remove('body-drop-over');
    _fileDropHoverBody = null;
  }
  if (_fileDropHoverPanel) {
    _fileDropHoverPanel.classList.remove('panel-file-drop-over');
    _fileDropHoverPanel = null;
  }
}

async function dropPositionToLogical(position) {
  if (!position) return null;
  let factor = window.devicePixelRatio || 1;
  try {
    factor = await window.__TAURI__.window.getCurrentWindow().scaleFactor();
  } catch {}
  if (typeof position.toLogical === 'function') {
    const logical = position.toLogical(factor);
    return { x: logical.x, y: logical.y };
  }
  const x = position.x ?? position.Physical?.x;
  const y = position.y ?? position.Physical?.y;
  if (x == null || y == null) return null;
  return { x: x / factor, y: y / factor };
}

function catFromDropPoint(x, y) {
  return findCatAtDropPoint(x, y);
}

function setFileDropHover(cat) {
  clearFileDropHover();
  if (!cat) return;
  const idx = sessionState.CATS.indexOf(cat);
  const panel = document.querySelector(`.cat-panel[data-cat-idx="${idx}"]`);
  const body = panel?.querySelector('.cp-body');
  if (panel) {
    panel.classList.add('panel-file-drop-over');
    _fileDropHoverPanel = panel;
  }
  if (body) {
    body.classList.add('body-drop-over');
    _fileDropHoverBody = body;
  }
}

export async function pickFilesForCategory(cat) {
  if (!cat) return;
  if (!window.__TAURI__) {
    showToast('⚠️ 데스크톱 앱에서만 파일을 선택할 수 있어요');
    return;
  }
  try {
    const picked = await tDialogOpen({
      multiple: true,
      title: '파일 선택',
    });
    if (!picked) return;
    const paths = Array.isArray(picked) ? picked : [picked];
    await addPathsToCat(paths.filter(Boolean), cat);
  } catch (e) {
    console.error('[pickFilesForCategory]', e);
    showToast('❌ 파일 선택에 실패했어요');
  }
}

export async function pickFolderForCategory(cat) {
  if (!cat) return;
  if (!window.__TAURI__) {
    showToast('⚠️ 데스크톱 앱에서만 폴더를 선택할 수 있어요');
    return;
  }
  try {
    const picked = await tDialogOpen({
      multiple: false,
      directory: true,
      title: '폴더 선택',
    });
    if (!picked) return;
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (path) await addPathsToCat([path], cat);
  } catch (e) {
    console.error('[pickFolderForCategory]', e);
    showToast('❌ 폴더 선택에 실패했어요');
  }
}

/** OS 경로 배열 → 카테고리 아이템 추가 (Tauri drag-drop) */
async function addPathsToCat(paths, cat) {
  if (!paths?.length || !cat) return 0;
  let added = 0;
  for (const filePath of paths) {
    if (!filePath) continue;
    const lbl = String(filePath).split(/[\\/]/).pop() || filePath;
    const { isDir } = await statPath(filePath);
    const { ic, tag } = isDir ? { ic: '📁', tag: '폴더' } : dashboardActions.getFileStyle(lbl);
    cat.items.push({ ic, lbl, tag, path: filePath });
    added++;
  }
  if (added > 0) {
    void refreshCategoryUi();
    showToast(`✅ ${added}개 항목 추가됨`);
  }
  return added;
}

let _tauriFileDropReady = false;

async function handleTauriDragDropPayload(payload) {
  if (!payload?.type) return;
  if (document.getElementById('assistant')?.open) {
    clearFileDropHover();
    if (payload.type === 'drop') await dashboardActions.assistantDrop?.(payload.paths || []);
    return;
  }

  if (payload.type === 'leave') {
    clearFileDropHover();
    return;
  }

  if (payload.type === 'enter' || payload.type === 'over') {
    if (!payload.position) return;
    const pos = await dropPositionToLogical(payload.position);
    if (pos) setFileDropHover(catFromDropPoint(pos.x, pos.y));
    return;
  }

  if (payload.type === 'drop') {
    clearFileDropHover();
    const paths = payload.paths || [];
    if (!paths.length) return;

    let cat = null;
    if (payload.position) {
      const pos = await dropPositionToLogical(payload.position);
      if (pos) cat = catFromDropPoint(pos.x, pos.y);
    }
    if (cat?.type === 'drive') {
      showToast('PC 파일은 업무 카테고리에 놓아 주세요.');
      return;
    }
    if (!cat && sessionState.CATS.some(c=>c.type!=='drive')) {
      cat = sessionState.CATS.find(c=>c.type!=='drive');
      showToast('첫 번째 업무 카테고리에 추가했습니다.');
    }
    if (!cat) {
      showToast('＋ 위젯에서 업무 카테고리를 먼저 추가하세요.');
      return;
    }
    await addPathsToCat(paths, cat);
  }
}

export async function setupTauriFileDrop() {
  if (_tauriFileDropReady) return;
  _tauriFileDropReady = true;

  /* Tauri v2: onDragDropEvent가 enter/over/drop/leave를 통합 (권장) */
  try {
    const wv =
      window.__TAURI__?.webview?.getCurrentWebview?.() ||
      window.__TAURI__?.webviewWindow?.getCurrentWebviewWindow?.();
    if (wv?.onDragDropEvent) {
      await wv.onDragDropEvent((ev) => handleTauriDragDropPayload(ev.payload));
      return;
    }
  } catch (e) {
    console.warn('[TauriFileDrop] onDragDropEvent:', e);
  }

  /* 폴백: 이벤트별 listen (raw payload에는 type 없음) */
  await tListen('tauri://drag-enter', (ev) =>
    handleTauriDragDropPayload({
      type: 'enter',
      paths: ev.payload?.paths || [],
      position: ev.payload?.position,
    })
  );
  await tListen('tauri://drag-over', (ev) =>
    handleTauriDragDropPayload({
      type: 'over',
      position: ev.payload?.position,
    })
  );
  await tListen('tauri://drag-drop', (ev) =>
    handleTauriDragDropPayload({
      type: 'drop',
      paths: ev.payload?.paths || [],
      position: ev.payload?.position,
    })
  );
  await tListen('tauri://drag-leave', () =>
    handleTauriDragDropPayload({ type: 'leave' })
  );
}

export function buildCatPanels(){
  const zone=document.getElementById('catZone'); zone.innerHTML='';
  // 카테고리 수에 맞춰 그리드 열 수 갱신 (초기 로드 / 재렌더 모두 처리)
  zone.style.gridTemplateColumns = `repeat(${sessionState.CATS.length}, 1fr)`;
  sessionState.CATS.forEach(cat=>{
    const catIdx = sessionState.CATS.indexOf(cat);
    const panel=document.createElement('div'); panel.className='cat-panel';
    panel.dataset.catIdx = String(catIdx);
    panel.dataset.categoryId = cat._widgetId || '';
    panel.dataset.categoryType = cat.type || 'normal';
    panel.style.setProperty('--pc',cat.color);

    // 드래그 핸들 바 (상단 컬러 바)
    const dragBar=document.createElement('div'); dragBar.className='cp-drag-bar';
    dragBar.title='드래그해서 카테고리 순서 변경';
    panel.appendChild(dragBar);

    // 헤더
    const head=document.createElement('div'); head.className='cp-head';
    const icon=document.createElement('button');
    icon.type='button';
    icon.title='카테고리 아이콘과 색상';
    icon.className='cp-icon';
    const categoryArt=cat.icon==='📂' && cat.name.includes('링크') ? markerFor('link') : cat.icon;
    renderIcon(icon,normalizeIconMarker(categoryArt),24);
    const meta=document.createElement('div'); meta.className='cp-meta';
    const name=document.createElement('div'); name.className='cp-name';
    name.style.color=cat.tc; name.textContent=cat.name; name.title='더블클릭으로 편집';
    name.addEventListener('dblclick',()=>{
      name.contentEditable='true'; name.focus();
      const s=window.getSelection(),r=document.createRange(); r.selectNodeContents(name); s.removeAllRanges(); s.addRange(r);
    });
    name.addEventListener('blur',()=>{ name.contentEditable='false'; cat.name=name.textContent.trim()||cat.name; saveCategoryDetails(); });
    name.addEventListener('keydown',e=>{ if(e.key==='Enter'){e.preventDefault();name.blur();} });
    const sub=document.createElement('div'); sub.className='cp-sub'; sub.textContent=cat.sub;
    meta.appendChild(name); meta.appendChild(sub);
    const gear=document.createElement('button'); gear.type='button'; gear.className='cp-gear'; gear.title=cat.type==='drive'?'Google Drive 설정':'바로가기 설정'; gear.append(desktopIcon('settings-2'));
    gear.onclick=(e)=>{ e.stopPropagation(); dashboardActions.openCatEditPopup(e, sessionState.CATS.indexOf(cat)); };
    icon.onclick=(e)=>{ e.stopPropagation(); dashboardActions.openCatEditPopup(e, sessionState.CATS.indexOf(cat)); };
    const actions=document.createElement('div'); actions.className='cp-actions';
    actions.append(assistantButton(cat._widgetId,'files'),gear);
    head.appendChild(icon); head.appendChild(meta); head.appendChild(actions);

    // ── 아이템 목록 (드래그 리오더 지원) ──
    const body=document.createElement('div'); body.className='cp-body';

    function makeRow(item) {
      const row=document.createElement('div'); row.className='item';
      const tagBg=hexRgba(cat.color,0.18);
      const link = item.tag==='URL' || /^https?:/i.test(item.path || '');
      const fallback = () => {
        if (typeof item.ic==='string' && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(item.ic)) {
          const img = document.createElement('img');
          img.alt = '';
          img.src = item.ic;
          return img;
        }
        if (['📄','📝','📊','📋'].includes(item.ic)) {
          const mark=documentMark(item.lbl);
          if (mark) return mark;
        }
        const base=document.createElement('span');
        renderIcon(base,item.ic || (link?'🔗':'📄'),22);
        return base;
      };
      const icoSpan=stickerButton(item.sticker,link?'링크 꾸미기':'바로가기 꾸미기', value=>{
        item.sticker=value;
        saveCategoryDetails();
      },{fallback,custom:()=>{
        sessionState._ctxCat=cat;
        sessionState._ctxItem=item;
        dashboardActions.showIconPicker(24,24);
      }});
      icoSpan.classList.add('item-ico');
      icoSpan.onpointerdown=null;
      const lbl = document.createElement('span');
      lbl.className = 'item-lbl';
      lbl.textContent = item.lbl;
      const tag = document.createElement('span');
      tag.className = 'item-tag';
      tag.style.cssText = `background:${tagBg};color:${cat.tc};border:1px solid ${hexRgba(cat.color,0.35)}`;
      tag.textContent = item.tag;
      if (item.driveId) {
        const badge=document.createElement('span');
        badge.className='shortcut-source';
        badge.title='Google Drive 바로가기';
        renderIcon(badge,'__gdrive__',13);
        tag.prepend(badge);
      }
      row.appendChild(icoSpan);
      row.appendChild(lbl);
      row.appendChild(tag);

      row.tabIndex = 0;
      row.setAttribute('role','group');
      row.setAttribute('aria-label',item.lbl+' 열기');
      row.onkeydown = e => {
        if (e.target!==row) return;
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void openItemPath(item); }
      };
      installItemRowInteractions(row, cat, item);

      // 우클릭 컨텍스트 메뉴
      row.addEventListener('contextmenu',e=>{ e.preventDefault(); dashboardActions.showCtx(e.clientX,e.clientY,cat,item); });

      return row;
    }

    cat.items.forEach(item=> body.appendChild(makeRow(item)));
    const empty = document.createElement('button');
    empty.type = 'button';
    empty.className = 'shortcut-empty';
    const label = document.createElement('b');
    const isLink = cat.name.includes('링크');
    label.textContent = isLink ? '링크 추가' : '바로가기 추가';
    const hint = document.createElement('span');
    hint.textContent = isLink ? '자주 여는 웹사이트를 모아 보세요' : '파일이나 폴더를 끌어 놓으세요';
    empty.append(stickerNode(markerFor(isLink?'link':'folder'),52),label,hint);
    empty.onclick = () => isLink ? linkPickBtn.click() : addToggleBtn.click();
    if (!cat.items.length) body.append(empty);

    // 링크 추가 — 1줄 버튼 클릭 시 입력 폼 표시
    const acts=document.createElement('div'); acts.className='cp-drop-btns';

    const addToggleBtn = document.createElement('button');
    addToggleBtn.type = 'button';
    addToggleBtn.className = 'cp-add';
    addToggleBtn.title = '파일 · 폴더 · 링크 추가';
    addToggleBtn.setAttribute('aria-label',addToggleBtn.title);
    addToggleBtn.append(desktopIcon('plus'));
    if (cat.type !== 'drive') actions.insertBefore(addToggleBtn, gear);

    const addMenu = document.createElement('div');
    addMenu.className = 'cp-add-menu is-hidden';

    const folderPickBtn = document.createElement('button');
    folderPickBtn.type = 'button';
    folderPickBtn.className = 'cp-add-opt';
    folderPickBtn.textContent = '📁 폴더';

    const filePickBtn = document.createElement('button');
    filePickBtn.type = 'button';
    filePickBtn.className = 'cp-add-opt';
    filePickBtn.textContent = '📄 파일';

    const linkPickBtn = document.createElement('button');
    linkPickBtn.type = 'button';
    linkPickBtn.className = 'cp-add-opt';
    linkPickBtn.textContent = '🔗 링크';

    addMenu.appendChild(folderPickBtn);
    addMenu.appendChild(filePickBtn);
    addMenu.appendChild(linkPickBtn);

    function hideAddMenu() {
      addMenu.classList.add('is-hidden');
      addToggleBtn.classList.remove('is-open');
    }

    function showAddMenu() {
      row.classList.add('is-hidden');
      addMenu.classList.remove('is-hidden');
      addToggleBtn.classList.add('is-open');
    }

    folderPickBtn.onclick = () => {
      hideAddMenu();
      void pickFolderForCategory(cat);
    };
    filePickBtn.onclick = () => {
      hideAddMenu();
      void pickFilesForCategory(cat);
    };

    const row = document.createElement('div');
    row.className = 'link-input-row is-hidden';

    const titleInp = document.createElement('input');
    titleInp.className = 'link-url-input';
    titleInp.type = 'text';
    titleInp.placeholder = '제목 (예: 네이버)';
    titleInp.maxLength = 40;

    const urlInp = document.createElement('input');
    urlInp.className = 'link-url-input';
    urlInp.type = 'url';
    urlInp.placeholder = 'URL (예: www.naver.com)';

    const btnRow = document.createElement('div');
    btnRow.className = 'link-input-btns';

    const addBtn2 = document.createElement('button');
    addBtn2.className = 'link-add-btn';
    addBtn2.textContent = '✓ 추가';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'link-cancel-btn';
    cancelBtn.textContent = '취소';

    function showLinkForm(){
      hideAddMenu();
      row.classList.remove('is-hidden');
      addToggleBtn.style.display = 'none';
      titleInp.focus();
    }

    function hideLinkForm(){
      titleInp.value = '';
      urlInp.value = '';
      row.classList.add('is-hidden');
      addToggleBtn.style.display = '';
    }

    function submitLink(){
      let url = urlInp.value.trim();
      if(!url){ urlInp.focus(); return; }
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) {
        showToast('http 또는 https 주소를 입력하세요.'); urlInp.focus(); return;
      }
      if(!/^https?:\/\//i.test(url)) url = 'https://' + url;
      try {
        const parsed = new URL(url);
        if (!parsed.hostname || parsed.username || parsed.password) throw new Error();
      } catch {
        showToast('웹사이트 주소를 확인하세요.'); urlInp.focus(); return;
      }
      let lbl = titleInp.value.trim();
      if(!lbl){ try { lbl = new URL(url).hostname.replace(/^www\./,''); } catch{ lbl = url; } }
      cat.items.push({ ic:'🔗', lbl, tag:'URL', path: url });
      void refreshCategoryUi();
      showToast('✅ 링크 추가됨');
    }

    addToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (addMenu.classList.contains('is-hidden')) showAddMenu();
      else hideAddMenu();
    });
    linkPickBtn.addEventListener('click', showLinkForm);
    cancelBtn.addEventListener('click', hideLinkForm);

    titleInp.addEventListener('keydown', e=>{
      if(e.key==='Enter'){ e.preventDefault(); urlInp.focus(); }
      if(e.key==='Escape'){ e.preventDefault(); hideLinkForm(); }
    });
    urlInp.addEventListener('keydown', e=>{
      if(e.key==='Enter'){ e.preventDefault(); submitLink(); }
      if(e.key==='Escape'){ e.preventDefault(); hideLinkForm(); }
    });
    addBtn2.addEventListener('click', submitLink);

    btnRow.appendChild(addBtn2);
    btnRow.appendChild(cancelBtn);
    row.appendChild(titleInp);
    row.appendChild(urlInp);
    row.appendChild(btnRow);
    acts.appendChild(addMenu);
    acts.appendChild(row);

    // ── 노트 영역 — 줄노트 배경 + 태그 방식 ──
    const noteArea = document.createElement('div');
    noteArea.className = 'cp-note-area';

    // 태그 목록
    const tagList = document.createElement('div');
    tagList.className = 'note-tags';

    // note sync helper — tagList DOM → cat.note
    function syncNote() {
      cat.note = Array.from(tagList.querySelectorAll('.tag-txt')).map(e => e.textContent).join('\n');
      cat.noteStickers=Array.from(tagList.children,tag=>tag.dataset.sticker||'');
      saveCategoryDetails();
    }

    // 초기 메모를 태그로 표시
    if (cat.note) {
      cat.note.split('\n').forEach((txt,index) => {
        if (txt.trim()) tagList.appendChild(dashboardActions.makeNoteTag(txt, cat.color, syncNote,cat.noteStickers?.[index]));
      });
    }

    // 입력 행
    const inputRow = document.createElement('div');
    inputRow.className = 'note-input-row';

    const inputIcon = document.createElement('span');
    inputIcon.className = 'note-input-icon';
    inputIcon.append(desktopIcon('file-text'));

    const input = document.createElement('input');
    input.className = 'note-input';
    input.type = 'text';
    input.placeholder = '메모 추가';
    input.maxLength = 60;

    const addBtn = document.createElement('button');
    addBtn.className = 'note-add-btn';
    addBtn.title = '추가 (Enter)';
    addBtn.append(desktopIcon('plus'));

    function addNoteTag() {
      const txt = input.value.trim();
      if (!txt) { input.classList.add('shake'); setTimeout(()=>input.classList.remove('shake'),400); return; }
      tagList.appendChild(dashboardActions.makeNoteTag(txt, cat.color, syncNote));
      syncNote();
      input.value = '';
      input.focus();
      showToast('✅ 메모 추가됨');
    }

    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addNoteTag(); }
      if (e.key === 'Escape') { input.value = ''; input.blur(); }
    });
    addBtn.addEventListener('click', addNoteTag);

    inputRow.appendChild(inputIcon);
    inputRow.appendChild(input);
    inputRow.appendChild(addBtn);
    const memoHeading=document.createElement('span');
    memoHeading.className='cp-memo-title';
    memoHeading.textContent='메모';
    noteArea.appendChild(memoHeading);
    noteArea.appendChild(tagList);
    noteArea.appendChild(inputRow);

    if (cat.type === 'drive') {
      panel.appendChild(head);
      panel.appendChild(dashboardActions.buildDriveBrowser(cat));
    } else {
      panel.appendChild(head); panel.appendChild(body);
      panel.appendChild(acts); panel.appendChild(noteArea);
    }
    zone.appendChild(panel);
  });
  saveLegacyAppData();
  dashboardActions.initPanelDragSort();
}
