import { dashboardActions, sessionState } from "./session.js";
import { showToast } from "./ui-utils.js";
import { refreshCategoryUi } from "./widget-mount.js";
import { openItemPath } from "./native-bridge.js";

/** 카테고리 아이템 순서 변경 (같은/다른 패널, 특정 행 기준) */
function reorderCatItem(srcCat, srcItem, dstCat, dstItem, insertAbove) {
  const srcIdx = srcCat.items.indexOf(srcItem);
  if (srcIdx < 0) return false;
  srcCat.items.splice(srcIdx, 1);
  let dstIdx = dstCat.items.indexOf(dstItem);
  if (dstIdx < 0) return false;
  if (srcCat === dstCat && srcIdx < dstIdx) dstIdx--;
  dstCat.items.splice(insertAbove ? dstIdx : dstIdx + 1, 0, srcItem);
  return true;
}

/** 카테고리 맨 끝으로 이동 (다른 패널 빈 영역에 놓을 때) */
function moveItemToCatEnd(srcCat, srcItem, dstCat) {
  if (!dstCat) return false;
  const srcIdx = srcCat.items.indexOf(srcItem);
  if (srcIdx < 0) return false;
  srcCat.items.splice(srcIdx, 1);
  dstCat.items.push(srcItem);
  return true;
}

function catFromBodyElement(bodyEl) {
  const panel = bodyEl?.closest?.('.cat-panel');
  if (!panel) return null;
  const idx = parseInt(panel.dataset.catIdx, 10);
  if (Number.isNaN(idx) || idx < 0 || idx >= sessionState.CATS.length) return null;
  return sessionState.CATS[idx];
}

function clearItemReorderHighlights() {
  document.querySelectorAll('.item.drag-above,.item.drag-below').forEach(el => {
    el.classList.remove('drag-above', 'drag-below');
  });
  document.querySelectorAll('.cp-body.body-drop-over').forEach(el => {
    el.classList.remove('body-drop-over');
  });
}

function isHiddenCatLayoutNode(el) {
  if (!el) return true;
  const pool = document.getElementById('widgetAnchorPool');
  const templates = document.getElementById('widgetAnchorTemplates');
  if (pool?.contains(el) || templates?.contains(el)) return true;
  const catZone = document.getElementById('catZone');
  if (catZone?.contains(el) && !catZone.closest('.widget-cell')) return true;
  return false;
}

function queryActiveCatItems() {
  return [...document.querySelectorAll('.cat-panel .cp-body .item')]
    .filter((it) => !isHiddenCatLayoutNode(it));
}

function queryActiveCatBodies() {
  return [...document.querySelectorAll('.cat-panel .cp-body')]
    .filter((body) => !isHiddenCatLayoutNode(body.closest('.cat-panel')));
}

function queryActiveCatPanels() {
  return [...document.querySelectorAll('.cat-panel')]
    .filter((panel) => !isHiddenCatLayoutNode(panel));
}

/** WebView2/Tauri OS 드래그: elementFromPoint 대신 패널 전체 rect 히트 */
export function findCatAtDropPoint(clientX, clientY) {
  const panels = queryActiveCatPanels();
  for (let i = panels.length - 1; i >= 0; i--) {
    const panel = panels[i];
    const r = panel.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return catFromPanelElement(panel);
    }
  }
  return null;
}

function catFromPanelElement(panel) {
  if (!panel) return null;
  const idx = parseInt(panel.dataset.catIdx, 10);
  if (Number.isNaN(idx) || idx < 0 || idx >= sessionState.CATS.length) return null;
  return sessionState.CATS[idx];
}

function isLocalFolderItem(item) {
  if (!item?.path || /^https?:/i.test(item.path)) return false;
  if (item.tag === '폴더' || item.ic === '📁') return true;
  const p = String(item.path);
  return p.endsWith('/') || p.endsWith('\\') || !String(p.split(/[\\/]/).pop() || '').includes('.');
}

/** Google 파일 드래그 드롭 대상 (WebView2: rect 히트) */
export function findGoogleFileDropTarget(clientX, clientY) {
  for (const row of queryActiveCatItems()) {
    const r = row.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      const item = row.__itemRef;
      const cat = row.__catRef;
      if (item && cat && isLocalFolderItem(item)) {
        return { kind: 'folder', row, cat, item };
      }
      const body = row.closest('.cp-body');
      if (body && cat) return { kind: 'body', bodyEl: body, cat };
    }
  }

  for (const dz of document.querySelectorAll('.cat-panel .cp-drop')) {
    const panel = dz.closest('.cat-panel');
    if (!panel || isHiddenCatLayoutNode(panel)) continue;
    const r = dz.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      const cat = catFromPanelElement(panel);
      if (cat) return { kind: 'dropzone', dz, cat };
    }
  }

  for (const body of queryActiveCatBodies()) {
    const r = body.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      const cat = catFromBodyElement(body);
      if (cat) return { kind: 'body', bodyEl: body, cat };
    }
  }

  for (const panel of queryActiveCatPanels()) {
    const r = panel.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      const cat = catFromPanelElement(panel);
      const bodyEl = panel.querySelector('.cp-body');
      if (cat && bodyEl) return { kind: 'body', bodyEl, cat };
    }
  }
  return null;
}

/** WebView2: elementFromPoint 대신 좌표·getBoundingClientRect 히트 (설정 패널 DnD와 동일) */
function findItemDropTarget(clientX, clientY, srcRow) {
  for (const it of queryActiveCatItems()) {
    if (it === srcRow || !it.__catRef || !it.__itemRef) continue;
    const r = it.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      const above = clientY < r.top + r.height / 2;
      return { kind: 'item', targetRow: it, insertAbove: above };
    }
  }

  for (const body of queryActiveCatBodies()) {
    const r = body.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      const dstCat = catFromBodyElement(body);
      if (dstCat) return { kind: 'body', dropCat: dstCat, bodyEl: body };
    }
  }
  return null;
}

function updateItemPointerDropTarget(clientX, clientY, srcRow) {
  if (!sessionState._ptrItemReorder) return;
  clearItemReorderHighlights();
  sessionState._ptrItemReorder.targetRow = null;
  sessionState._ptrItemReorder.dropCat = null;

  const hit = findItemDropTarget(clientX, clientY, srcRow);
  if (!hit) return;

  if (hit.kind === 'item') {
    hit.targetRow.classList.toggle('drag-above', hit.insertAbove);
    hit.targetRow.classList.toggle('drag-below', !hit.insertAbove);
    sessionState._ptrItemReorder.targetRow = hit.targetRow;
    sessionState._ptrItemReorder.insertAbove = hit.insertAbove;
    return;
  }

  if (hit.kind === 'body') {
    hit.bodyEl.classList.add('body-drop-over');
    sessionState._ptrItemReorder.dropCat = hit.dropCat;
  }
}

function commitItemPointerReorder() {
  const pr = sessionState._ptrItemReorder;
  sessionState._ptrItemReorder = null;
  if (!pr?.moved) return false;

  let ok = false;
  if (pr.targetRow) {
    ok = reorderCatItem(
      pr.srcCat, pr.srcItem,
      pr.targetRow.__catRef, pr.targetRow.__itemRef,
      pr.insertAbove
    );
  } else if (pr.dropCat) {
    ok = moveItemToCatEnd(pr.srcCat, pr.srcItem, pr.dropCat);
  }
  if (ok) void refreshCategoryUi();
  return ok;
}

let _itemReorderDidMove = false;

/** Tauri WebView2: pointer capture + rect 히트로 순서·카테고리 이동 (행 전체 또는 ⋮⋮) */
function beginItemReorder(row, cat, item, startEvent) {
  if (sessionState._ptrItemReorder || sessionState._ptrGoogleFileDrag) return;
  const pid = startEvent.pointerId ?? 1;
  const sx = startEvent.clientX;
  const sy = startEvent.clientY;
  let moved = false;
  let ghost = null;
  _itemReorderDidMove = false;

  const captureEl = startEvent.target.closest('.item-ico') || row;
  try { captureEl.setPointerCapture(pid); } catch (_) {}

  sessionState._ptrItemReorder = {
    srcCat: cat,
    srcItem: item,
    row,
    targetRow: null,
    dropCat: null,
    insertAbove: true,
    moved: false,
  };

  const onMove = ev => {
    if (ev.pointerId !== pid || !sessionState._ptrItemReorder) return;
    if (!moved) {
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 6) return;
      moved = true;
      _itemReorderDidMove = true;
      sessionState._ptrItemReorder.moved = true;
      ev.preventDefault();
      row.classList.add('item-ptr-dragging');
      document.body.classList.add('item-reorder-active');
      ghost = document.createElement('div');
      ghost.className = 'item-drag-ghost';
      ghost.textContent = item.lbl || '항목';
      ghost.style.left = (ev.clientX + 12) + 'px';
      ghost.style.top = (ev.clientY + 10) + 'px';
      document.body.appendChild(ghost);
    }
    if (ghost) {
      ghost.style.left = (ev.clientX + 12) + 'px';
      ghost.style.top = (ev.clientY + 10) + 'px';
    }
    updateItemPointerDropTarget(ev.clientX, ev.clientY, row);
  };

  const endDrag = ev => {
    if (ev.pointerId !== pid) return;
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', endDrag, true);
    document.removeEventListener('pointercancel', endDrag, true);
    try { captureEl.releasePointerCapture(pid); } catch (_) {}
    if (ghost) { ghost.remove(); ghost = null; }
    row.classList.remove('item-ptr-dragging');
    document.body.classList.remove('item-reorder-active');
    clearItemReorderHighlights();
    if (sessionState._ptrItemReorder) sessionState._ptrItemReorder.moved = moved;
    commitItemPointerReorder();
  };

  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', endDrag, true);
  document.addEventListener('pointercancel', endDrag, true);
}

export function installItemRowInteractions(row, cat, item) {
  row.__catRef = cat;
  row.__itemRef = item;
  row.draggable = false;
  const openHint = item.path ? ' — 클릭하여 열기' : '';
  row.title = (item.lbl || '') + openHint + ' · 잡고 끌어 순서·카테고리 이동';

  // The icon opens its own picker on a click but remains a drag handle.
  row.addEventListener('click', e => {
    if (!_itemReorderDidMove || e.detail===0) return;
    _itemReorderDidMove=false;
    e.preventDefault();
    e.stopImmediatePropagation();
  },true);
  row.addEventListener('click', async e => {
    if (!item.path) { showToast('❌ 경로가 없어요. 항목을 다시 드래그해서 추가해 주세요.'); return; }
    const r = await openItemPath(item);
    if (r?.error) showToast('❌ 열기 실패: ' + String(r.error).slice(0, 80));
  });

  const lblEl = row.querySelector('.item-lbl');
  if (lblEl) {
    lblEl.addEventListener('dblclick', e => {
      e.preventDefault();
      e.stopPropagation();
      sessionState._ctxCat = cat;
      sessionState._ctxItem = item;
      dashboardActions.showRenamePopup(e.clientX, e.clientY);
    });
  }

  row.addEventListener('pointerdown', e => {
    if (e.button !== 0 || sessionState._ptrGoogleFileDrag) return;
    if (e.target.closest('.item-lbl') && e.detail > 1) return;
    e.stopPropagation();
    beginItemReorder(row, cat, item, e);
  });
}
