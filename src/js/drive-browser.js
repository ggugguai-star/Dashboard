import {stickerButton,parseSticker} from './diary.js';
import { sessionState } from "./session.js";
import { documentMark, _driveNav, bindGoogleDriveRowDrag, buildCatPanels } from "./shortcuts.js";
import { driveDownloadFile, driveMoveFile, driveTrashFile, listDriveFolder } from "../google-api.js";
import { confirmChange, icon as desktopIcon } from "./desktop.js";
import { showToast } from "./ui-utils.js";
import { openPath } from "./native-bridge.js";
import { refreshCategoryUi } from "./widget-mount.js";
import { selectDownloadFolder } from "./native-services.js";
import { _gcalCache } from "./calendar-cache.js";

/* ── 카테고리 패널 드래그 정렬 ── */
export function initPanelDragSort(){
  const zone = document.getElementById('catZone');
  if(!zone) return;

  let dragPanelIdx = null, dragEl = null, ghost = null;
  let ghostOffX = 0, ghostOffY = 0;

  zone.querySelectorAll('.cp-drag-bar').forEach((bar, idx) => {
    bar.addEventListener('mousedown', e => {
      if(e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();

      dragPanelIdx = idx;
      dragEl = bar.closest('.cat-panel');
      const rect = dragEl.getBoundingClientRect();
      ghostOffX = e.clientX - rect.left;
      ghostOffY = e.clientY - rect.top;

      // 간단한 고스트 생성
      const cat = sessionState.CATS[idx];
      ghost = document.createElement('div');
      ghost.className = 'panel-drag-ghost';
      ghost.style.cssText = `left:${e.clientX - ghostOffX}px;top:${e.clientY - ghostOffY}px;width:${Math.min(rect.width * 0.55, 200)}px`;
      const dot = document.createElement('div');
      dot.style.cssText = `width:13px;height:13px;border-radius:50%;background:${cat.color};flex-shrink:0`;
      const nameSpan = document.createElement('span');
      nameSpan.style.cssText = 'font-size:13px;font-weight:600;color:#334155;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      nameSpan.textContent = cat.name || '';
      ghost.appendChild(dot);
      ghost.appendChild(nameSpan);
      document.body.appendChild(ghost);

      dragEl.classList.add('panel-drag-src');
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });

  function clearIndicators(){
    zone.querySelectorAll('.panel-drop-left,.panel-drop-right')
        .forEach(el => el.classList.remove('panel-drop-left','panel-drop-right'));
  }

  function getTargetInfo(clientX){
    const panels = [...zone.querySelectorAll('.cat-panel')];
    for(let i = 0; i < panels.length; i++){
      if(panels[i] === dragEl) continue;
      const r = panels[i].getBoundingClientRect();
      if(clientX >= r.left && clientX <= r.right){
        return { el: panels[i], idx: i, insertBefore: clientX < r.left + r.width / 2 };
      }
    }
    return null;
  }

  function onMove(e){
    if(!ghost) return;
    ghost.style.left = (e.clientX - ghostOffX) + 'px';
    ghost.style.top  = (e.clientY - ghostOffY) + 'px';
    clearIndicators();
    const info = getTargetInfo(e.clientX);
    if(info) info.el.classList.add(info.insertBefore ? 'panel-drop-left' : 'panel-drop-right');
  }

  function onUp(e){
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);

    const info = getTargetInfo(e.clientX);
    if(ghost){ ghost.remove(); ghost = null; }
    if(dragEl){ dragEl.classList.remove('panel-drag-src'); }
    clearIndicators();

    if(info && dragPanelIdx !== null && info.idx !== dragPanelIdx){
      const moved = sessionState.CATS.splice(dragPanelIdx, 1)[0];
      let insertIdx = info.idx > dragPanelIdx ? info.idx - 1 : info.idx;
      if(!info.insertBefore) insertIdx++;
      sessionState.CATS.splice(Math.max(0, Math.min(insertIdx, sessionState.CATS.length)), 0, moved);
      void refreshCategoryUi();
    }

    dragEl = null; dragPanelIdx = null;
  }
}

/** CDP/QA: 패널 순서 변경 + appCats 저장 검증 */
export function reorderCatsPanelsForTest() {
  if (sessionState.CATS.length < 2) return { ok: false, reason: 'need 2+ panels' };
  const firstEl = document.querySelector('#catZone .cat-panel .cp-name');
  const firstName = firstEl?.textContent?.trim() || '';
  const moved = sessionState.CATS.splice(0, 1)[0];
  sessionState.CATS.splice(1, 0, moved);
  buildCatPanels();
  const newFirst = document.querySelector('#catZone .cat-panel .cp-name')?.textContent?.trim() || '';
  const saved = localStorage.getItem('appCats');
  return { ok: firstName !== newFirst && !!saved, firstName, newFirst };
}

/* ─────────────────────────────────────────────
   Google Drive 카테고리 브라우저
───────────────────────────────────────────── */
export function getDriveFileIcon(mimeType) {
  if (!mimeType) return '📄';
  if (mimeType === 'application/vnd.google-apps.folder') return '📁';
  if (mimeType.startsWith('image/'))                   return '🖼️';
  if (mimeType.startsWith('video/'))                   return '🎬';
  if (mimeType.startsWith('audio/'))                   return '🎵';
  if (mimeType.includes('pdf'))                        return '📄';
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel')) return '📊';
  if (mimeType.includes('presentation') || mimeType.includes('powerpoint')) return '📋';
  if (mimeType.includes('document') || mimeType.includes('word')) return '📝';
  if (mimeType.includes('zip') || mimeType.includes('archive') || mimeType.includes('compressed')) return '🗜️';
  if (mimeType.startsWith('text/'))                    return '📋';
  return '📄';
}

export function clearDriveBrowsers() {
  for (const state of Object.values(_driveNav)) {
    Object.assign(state,{folderId:state.rootId || '',breadcrumbs:[],files:[],loading:false,authError:true});
  }
  for (const el of document.querySelectorAll('.drive-browser .db-list, .drive-browser .db-crumbs')) {
    el.textContent = 'Google 미연결';
  }
  if (sessionState._drvCtx) closeDrvCtx();
  if (sessionState._drvMove) closeDrvMove();
}

export function buildDriveBrowser(cat) {
  const key = cat._widgetId || cat.color;
  if (!_driveNav[key] || _driveNav[key].rootId !== (cat.driveRootId || '') || _driveNav[key].session !== _gcalCache) {
    _driveNav[key] = { folderId: cat.driveRootId || '', breadcrumbs: [], files: [], loading: false };
  }
  const state = _driveNav[key];
  state.session = _gcalCache;
  state.rootId = cat.driveRootId || '';

  const browser = document.createElement('div');
  browser.className = 'drive-browser';

  /* ── toolbar ── */
  const toolbar = document.createElement('div');
  toolbar.className = 'db-toolbar';

  const crumbWrap = document.createElement('div');
  crumbWrap.className = 'db-crumbs';

  const refreshBtn = document.createElement('button');
  refreshBtn.className = 'db-refresh-btn';
  refreshBtn.title = '새로고침';
  refreshBtn.setAttribute('aria-label','Drive 새로고침');
  refreshBtn.innerHTML='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg>';
  refreshBtn.onclick = () => loadFolder(state.folderId, null, true);

  const up=document.createElement('button');
  up.className='db-up';
  up.title='상위 폴더';
  up.append(desktopIcon('arrow-up'));
  up.onclick=()=>{
    state.breadcrumbs.pop();
    loadFolder(state.breadcrumbs.at(-1)?.id || state.rootId);
  };
  toolbar.append(up,crumbWrap);
  toolbar.appendChild(refreshBtn);
  browser.appendChild(toolbar);
  const hint = document.createElement('p');
  hint.className = 'db-drag-hint';
  hint.append(desktopIcon('arrow-up-right'),'카테고리로 끌어 바로가기 추가');

  /* ── file list ── */
  const listEl = document.createElement('div');
  listEl.className = 'db-list';
  browser.append(listEl,hint);

  function renderCrumbs() {
    up.hidden=!state.breadcrumbs.length;
    crumbWrap.innerHTML = '';
    const rootCrumb = document.createElement('span');
    rootCrumb.className = 'db-crumb' + (state.breadcrumbs.length === 0 ? ' db-crumb-active' : '');
    rootCrumb.textContent = cat.driveRootId ? '시작 폴더' : '내 드라이브';
    if (state.breadcrumbs.length > 0) {
      rootCrumb.onclick = () => {
        state.folderId = cat.driveRootId || '';
        state.breadcrumbs = [];
        loadFolder(state.folderId);
      };
    }
    crumbWrap.appendChild(rootCrumb);

    state.breadcrumbs.forEach((crumb, i) => {
      const sep = document.createElement('span');
      sep.className = 'db-crumb-sep'; sep.textContent = '›';
      crumbWrap.appendChild(sep);

      const el = document.createElement('span');
      const isLast = i === state.breadcrumbs.length - 1;
      el.className = 'db-crumb' + (isLast ? ' db-crumb-active' : '');
      el.textContent = crumb.name;
      if (!isLast) {
        el.onclick = () => {
          state.folderId = crumb.id;
          state.breadcrumbs = state.breadcrumbs.slice(0, i + 1);
          loadFolder(state.folderId);
        };
      }
      crumbWrap.appendChild(el);
    });
  }

  function renderList() {
    listEl.innerHTML = '';
    hint.hidden=state.authError || state.loading || !state.files.length;
    if (state.loading) {
      listEl.innerHTML = '<div class="db-loading">⏳ 로딩 중...</div>';
      return;
    }
    if (state.authError) {
      listEl.innerHTML = '<div class="db-unauth">🔐 Google 계정을 연결해야 해요<br><button class="db-unauth-btn" onclick="reopenSetup()">설정에서 연결</button></div>';
      return;
    }
    if (state.errMsg) {
      listEl.textContent = '❌ ' + state.errMsg;
      return;
    }
    if (!state.files.length) {
      listEl.innerHTML = '<div class="db-empty">📭 비어있어요</div>';
      return;
    }

    state.files.forEach(f => {
      const isFolder = f.mimeType === 'application/vnd.google-apps.folder';
      const row = document.createElement('div');
      row.className = 'db-item ' + (isFolder ? 'db-folder' : 'db-file');

      const ico = document.createElement('span');
      ico.className = 'db-ico';
      ico.append(documentMark(f.name,f.mimeType) || desktopIcon('file-text'));

      const lbl = document.createElement('span');
      lbl.className = 'db-lbl';
      lbl.textContent = f.name;

      row.appendChild(ico);
      row.appendChild(lbl);

      if (isFolder) {
        const arr = document.createElement('span');
        arr.className = 'db-arr'; arr.textContent = '›';
        row.appendChild(arr);
        row.onclick = () => {
          if (row._didGoogleDrag) return;
          state.breadcrumbs.push({ id: f.id, name: f.name });
          loadFolder(f.id);
        };
      } else {
        row.onclick = () => {
          if (row._didGoogleDrag) return;
          const url = f.webViewLink || 'https://drive.google.com/file/d/'+encodeURIComponent(f.id)+'/view';
          if (/^https:\/\//i.test(url)) void openPath(url).then(r=>{if (r?.error) showToast('Drive 파일을 열 수 없습니다.');});
        };
      }

      if (!isFolder) {
        const suffix=f.name?.match(/\.([a-z0-9]{1,5})$/i)?.[1];
        if (suffix) {
          const chip=document.createElement('span');
          chip.className='item-tag';
          chip.textContent=suffix.toUpperCase();
          row.append(chip);
        }
      }
      row.tabIndex=0;
      row.setAttribute('role','button');
      row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();row.click();}};
      bindGoogleDriveRowDrag(row, f);

      // 우클릭 → Drive 컨텍스트 메뉴
      row.addEventListener('contextmenu', e => {
        e.preventDefault(); e.stopPropagation();
        openDrvCtx(e.clientX, e.clientY, f, state, loadFolder);
      });

      listEl.appendChild(row);
    });
  }

  async function loadFolder(folderId, _unused, forceRefresh) {
    state.folderId = folderId;
    state.loading   = true;
    state.authError = false;
    state.errMsg    = null;
    renderCrumbs();
    renderList();

    const session = _gcalCache;
    const request = state.request = Symbol();
    const result = await listDriveFolder(folderId || '').catch(()=>({error:'Drive 연결 상태를 확인하세요.'}));
    if (session !== _gcalCache || state.request !== request || _driveNav[key] !== state) return false;
    state.session = session;
    state.files = [];
    state.loading = false;
    if (result.error === 'not_authenticated') {
      state.authError = true;
    } else if (result.error) {
      state.errMsg = result.error;
    } else {
      state.files = result.files || [];
    }
    renderCrumbs();
    renderList();
    return !result.error;
  }

  browser.refreshDrive = () => loadFolder(state.folderId);
  /* 초기 로드 (캐시 있으면 바로 표시) */
  if (state.files.length > 0 && !state.loading) {
    renderCrumbs();
    renderList();
  } else {
    void loadFolder(state.folderId);
  }

  return browser;
}

/* ═══════════════════════════════════════════════════
   Drive 컨텍스트 메뉴
═══════════════════════════════════════════════════ */
function openDrvCtx(x, y, file, state, reloadFn) {
  sessionState._drvCtx = { file, state, reloadFn };
  const menu = document.getElementById('drvCtxMenu');
  const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
  // 폴더는 다운로드 항목 숨김
  document.getElementById('drvCtxDlItem').style.display = isFolder ? 'none' : '';
  menu.style.left = Math.min(x, window.innerWidth  - 180) + 'px';
  menu.style.top  = Math.min(y, window.innerHeight - 160) + 'px';
  menu.classList.add('drv-open');
  document.getElementById('drvCtxOverlay').classList.add('drv-open');
}
export function closeDrvCtx() {
  document.getElementById('drvCtxMenu').classList.remove('drv-open');
  document.getElementById('drvCtxOverlay').classList.remove('drv-open');
  sessionState._drvCtx = null;
}
export function drvCtxOpen() {
  const f = sessionState._drvCtx?.file; closeDrvCtx(); if (!f) return;
  if (f.webViewLink) openPath(f.webViewLink);
}
export async function drvCtxDownload() {
  const ctx = sessionState._drvCtx; closeDrvCtx(); if (!ctx) return;
  const f = ctx.file;
  const destPath = await selectDownloadFolder();
  if (!destPath) return;
  showToast(`⬇ ${f.name} 다운로드 중...`);
  const result = await driveDownloadFile(f.id, f.name, f.mimeType, destPath);
  if (result?.error) {
    if (result.error.includes('insufficient') || result.error.includes('scope')) showDriveReAuthHint();
    else showToast('❌ ' + result.error);
  } else {
    showToast(`✅ 다운로드 완료: ${result.fileName}`);
  }
}
export async function drvCtxTrash() {
  const ctx = sessionState._drvCtx; closeDrvCtx(); if (!ctx) return;
  const f = ctx.file;
  if (!await confirmChange(`"${f.name}" 을(를) 휴지통으로 이동할까요?`, '휴지통으로 이동')) return;
  showToast('🗑 휴지통으로 이동 중...');
  const result = await driveTrashFile(f.id);
  if (result?.error) {
    if (result.error.includes('insufficient') || result.error.includes('scope')) showDriveReAuthHint();
    else showToast('❌ ' + result.error);
  } else {
    showToast(`✅ "${f.name}" 휴지통으로 이동됨`);
    ctx.reloadFn(ctx.state.folderId, null, true);
  }
}
export function drvCtxMove() {
  const ctx = sessionState._drvCtx; closeDrvCtx(); if (!ctx) return;
  openDrvMove(ctx.file, ctx.state.folderId, ctx.reloadFn);
}

/* ═══════════════════════════════════════════════════
   Drive 이동 다이얼로그
═══════════════════════════════════════════════════ */
function openDrvMove(file, currentParentId, reloadFn) {
  sessionState._drvMove = { file, currentParentId, reloadFn, navStack: [], pickedId: null, pickedName: null };
  document.getElementById('drvMoveFileName').textContent = file.name;
  document.getElementById('drvMoveTarget').textContent   = '현재 위치와 동일';
  document.getElementById('drvMoveConfirmBtn').disabled  = true;
  document.getElementById('drvMoveOverlay').classList.add('evd-open');
  document.getElementById('drvMovePanel').style.display  = 'flex';
  document.getElementById('drvMovePanel').style.flexDirection = 'column';
  document.getElementById('drvMovePanel').style.gap = '12px';
  drvMoveLoadFolder('');  // 루트부터
}
export function closeDrvMove() {
  document.getElementById('drvMoveOverlay').classList.remove('evd-open');
  document.getElementById('drvMovePanel').style.display = 'none';
  sessionState._drvMove = null;
}
async function drvMoveLoadFolder(folderId) {
  if (!sessionState._drvMove) return;
  const listEl  = document.getElementById('drvMoveFolderList');
  const crumbEl = document.getElementById('drvMoveCrumb');
  listEl.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text4);font-size:12px">⏳ 로딩 중...</div>';

  // 브레드크럼 렌더
  crumbEl.innerHTML = '';
  const addCrumb = (name, id, clickable) => {
    if (crumbEl.children.length > 0) {
      const sep = document.createElement('span'); sep.textContent = '›'; sep.style.opacity = '0.5';
      crumbEl.appendChild(sep);
    }
    const el = document.createElement('span');
    el.textContent = name;
    el.style.cssText = `cursor:${clickable?'pointer':'default'};color:${clickable?'#7c3aed':'var(--text2)'};font-weight:${clickable?'400':'600'}`;
    if (clickable) el.onclick = () => { sessionState._drvMove.navStack = sessionState._drvMove.navStack.slice(0, sessionState._drvMove.navStack.findIndex(s=>s.id===id)+1); drvMoveLoadFolder(id); };
    crumbEl.appendChild(el);
  };
  addCrumb('내 드라이브', '', sessionState._drvMove.navStack.length > 0);
  sessionState._drvMove.navStack.forEach((s, i) => addCrumb(s.name, s.id, i < sessionState._drvMove.navStack.length - 1));

  const move = sessionState._drvMove;
  const result = await listDriveFolder(folderId || '');
  if (move !== sessionState._drvMove) return;
  if (result.error) {
    listEl.textContent = '❌ ' + result.error;
    return;
  }
  const folders = (result.files || []).filter(f => f.mimeType === 'application/vnd.google-apps.folder' && f.id !== sessionState._drvMove.file.id);
  if (!folders.length) {
    listEl.innerHTML = '<div style="padding:14px;text-align:center;color:var(--text4);font-size:12px">📭 하위 폴더 없음</div>';
    return;
  }
  listEl.innerHTML = '';
  folders.forEach(f => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:9px 12px;cursor:pointer;border-radius:8px;transition:background .12s;font-size:13px;color:var(--text2)';
    row.onmouseover = () => row.style.background = 'rgba(139,92,246,0.08)';
    row.onmouseout  = () => row.style.background = '';
    const ico = document.createElement('span'); ico.textContent = '📁';
    const lbl = document.createElement('span'); lbl.textContent = f.name; lbl.style.flex = '1';
    const arr = document.createElement('span'); arr.textContent = '›'; arr.style.opacity = '0.4';
    row.appendChild(ico); row.appendChild(lbl); row.appendChild(arr);
    // 클릭: 선택(이동 위치) + 더블클릭: 폴더 진입
    row.onclick = () => {
      listEl.querySelectorAll('.drv-move-sel').forEach(el => el.classList.remove('drv-move-sel'));
      row.classList.add('drv-move-sel');
      row.style.background = 'rgba(139,92,246,0.14)';
      sessionState._drvMove.pickedId   = f.id;
      sessionState._drvMove.pickedName = f.name;
      document.getElementById('drvMoveTarget').textContent   = f.name;
      document.getElementById('drvMoveConfirmBtn').disabled  = false;
    };
    row.ondblclick = () => {
      sessionState._drvMove.navStack.push({ id: f.id, name: f.name });
      drvMoveLoadFolder(f.id);
    };
    listEl.appendChild(row);
  });
}
export async function confirmDrvMove() {
  if (!sessionState._drvMove || !sessionState._drvMove.pickedId) return;
  const { file, currentParentId, reloadFn, pickedId, pickedName } = sessionState._drvMove;
  document.getElementById('drvMoveConfirmBtn').disabled = true;
  document.getElementById('drvMoveConfirmBtn').textContent = '이동 중...';
  const result = await driveMoveFile(file.id, pickedId, currentParentId || 'root');
  closeDrvMove();
  if (result?.error) {
    if (result.error.includes('insufficient') || result.error.includes('scope')) showDriveReAuthHint();
    else showToast('❌ ' + result.error);
  } else {
    showToast(`✅ "${file.name}" → ${pickedName} 으로 이동됨`);
    reloadFn(currentParentId, null, true);
  }
}

/* Drive 권한 부족 시 재연결 안내 */
function showDriveReAuthHint() {
  showToast('⚠️ Google 재연결이 필요해요 (설정 > Google > 재연결)', 4000);
}

/* 노트 태그 생성 */
export function makeNoteTag(txt, color, onDelete, marker='') {
  const tag = document.createElement('div');
  tag.className = 'note-tag';

  tag.dataset.sticker = parseSticker(marker) ? marker : '';
  const dot = stickerButton(tag.dataset.sticker,'메모 꾸미기', value=>{
    tag.dataset.sticker=value;
    onDelete?.();
  },{size:20});

  // 텍스트
  const label = document.createElement('span');
  label.className = 'tag-txt';
  label.textContent = txt;

  // 삭제 버튼
  const del = document.createElement('button');
  del.className = 'tag-del';
  del.title = '삭제';
  del.innerHTML = '×';
  del.addEventListener('click', e => {
    e.stopPropagation();
    tag.remove();
    onDelete?.();
    showToast('🗑 메모 삭제됨');
  });

  tag.appendChild(dot);
  tag.appendChild(label);
  tag.appendChild(del);
  return tag;
}
export function showCtx(x,y,cat,item){
  sessionState._ctxCat=cat; sessionState._ctxItem=item;
  sessionState._renameX=x; sessionState._renameY=y;   // 이름 수정 팝업 위치용
  const ctx=document.getElementById('ctx');
  // 화면 밖으로 나가지 않도록 보정
  const cw=ctx.offsetWidth||160, ch=ctx.offsetHeight||140;
  const lx=Math.min(x, window.innerWidth -cw-8);
  const ly=Math.min(y, window.innerHeight-ch-8);
  ctx.style.left=lx+'px'; ctx.style.top=ly+'px';
  ctx.classList.add('show');
}
