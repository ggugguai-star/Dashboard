import { createTodoForWidget, hasPendingTodo, renderAllTodoWidgets, renderCalForWidget, syncAllCalendarWidgets, toggleTodoItemForWidget } from "./js/agenda.js";
import { refreshWeekplans, weekplanDraftDate } from "./js/weekplan-card.js";
import { syncAlbums } from "./js/album.js";
import {
  checkForUpdates,
  focusWindow,
  hideToTray,
  hideUpdateOverlay,
  installUpdate,
  mapDownloadOverlayPercent,
  onAuthUpdate,
  onUpdateStatus,
  quitApp,
  setUpdateOverlayProgress,
  showDesktopPeek,
} from "./js/native-services.js";
import { checkMigration } from "./token-store.js";
import {
  adjustScale,
  applyScale,
  nextSetupStep,
  onSetupSliderInput,
  onSfSlider,
  prevSetupStep,
  reopenSetup,
  scaleScreen,
  selCat,
  selRes,
  setScalePreset,
  toggleScaleFloater,
} from "./js/display.js";
import { dashboardActions, sessionState } from "./js/session.js";
import { _getGeminiApiKey, closeGeminiKeyGuideModal, createGeminiWidgetNode, setDeviceKey } from "./js/gemini-chat.js";
import {
  _bindBackupUiOnce,
  addWidgetByType,
  closeWidgetSourceDialog,
  closeWidgetTypePicker,
  deleteWidgetById,
  fetchCalendarListCached,
  initWidgetGrid,
  openWidgetSourceDialog,
  openWidgetTypePicker,
  reviewPlan,
  searchEntries,
} from "./js/widget-manager.js";
import {
  _renderDpMonth,
  cevCtxDelete,
  cevCtxEdit,
  closeCevCtx,
  closeEvDialog,
  evdToggleAllDay,
  mergeDtYmdHm,
  openCevCtx,
  openChipDatePicker,
  openChipTimePicker,
  openEvDialog,
  saveEvDialog,
  setAmpDt,
  setEvAlarmDT,
  setEvDate,
  setEvTime,
  splitDtStr,
} from "./js/event-dialog.js";
import {
  applySettings,
  closeSettings,
  openSettings,
  spAddCat,
  spScaleInput,
  spScalePreset,
  spSelRes,
  switchSpTab,
} from "./js/settings.js";
import { openExternalUrl, openItemPath, openPath, tListen } from "./js/native-bridge.js";
import {
  _icpSetImage,
  closeCatEditPopup,
  closeIconPicker,
  closeRenamePopup,
  confirmIconPicker,
  confirmRename,
  getFileStyle,
  icpHandleFile,
  icpStartCapture,
  icpToggleCustomMenu,
  icpTriggerUpload,
  openCatEditPopup,
  saveCatEditPopup,
  setCepType,
  showIconPicker,
  showRenamePopup,
} from "./js/icon-picker.js";
import { _p2, darkenColor, lightenColor, showToast } from "./js/ui-utils.js";
import {
  _bindSetupUiOnce,
  _bindTopbarMenuOnce,
  _cloneCalendarAnchor,
  _cloneDriveAnchor,
  _cloneGWorkspaceAnchor,
  _cloneTodoAnchor,
  _ensureWidgetAnchorTemplates,
  _hideWidgetEditUi,
  _widgetGridMountHooks,
  doSync,
  driveNext,
  drivePrev,
  driveRefresh,
  finishWidgetLayoutEdit,
  launchDashboard,
  refreshCategoryUi,
  showDriveEmpty,
  showDriveImage,
  syncCatsFromWidgetState,
  syncCatsToWidgetState,
} from "./js/widget-mount.js";
import {
  addTodoItem,
  clearAlarmMiniPopup,
  clearDoneTodos,
  closeAlarmMiniPopup,
  dismissAlarmNotif,
  doSetupGoogleConnect,
  evdToggleAlarm,
  openAlarmMiniPopup,
  saveAlarmMiniPopup,
  saveCalAlarms,
  startAlarmWatcher,
  triggerTestAlarmForQA,
} from "./js/alarms.js";
import {
  doCheckForUpdates,
  doGoogleConnect,
  doGoogleDisconnect,
  initAutoLaunchUI,
  onUbBtnClick,
  openGoogleCalendar,
  openWeeklyDriveFolder,
  resetAllData,
  saveWeeklyTitle,
  setAutoLaunch,
  setSpUpdateBtnState,
  setSpUpdateManualLink,
  setSpUpdateStatus,
  startEditWeeklyTitle,
  updateSettingsGoogleStatus,
  weeklyTitleKey,
} from "./js/account.js";
import { isEditMode, isLayoutDirty } from "./widget-grid.js";
import { saveState } from "./store.js";
import { bindDesktop } from "./js/desktop.js";
import { bindAssistant } from "./js/assistant.js";
import {
  buildCalendar,
  calMove,
  calReset,
  checkGoogleAuth,
  initDashboard,
  renderCal,
  renderCalEvents,
  setGcalEvents,
  syncGcalToWindow,
  syncGoogleTasks,
  updateGoogleChip,
} from "./js/google-sync.js";
import { initLightbox } from "./js/lightbox.js";
import {
  bindGoogleDriveRowDrag,
  buildCatPanels,
  pickFilesForCategory,
  pickFolderForCategory,
  setupTauriFileDrop,
} from "./js/shortcuts.js";
import {
  buildDriveBrowser,
  closeDrvCtx,
  closeDrvMove,
  confirmDrvMove,
  drvCtxDownload,
  drvCtxMove,
  drvCtxOpen,
  drvCtxTrash,
  getDriveFileIcon,
  initPanelDragSort,
  makeNoteTag,
  reorderCatsPanelsForTest,
  showCtx,
} from "./js/drive-browser.js";
import { initWindowControls } from "./js/window-control.js";
import { syncAllDriveWidgets, syncAllGWorkspaceWidgetsAll } from "./js/drive-cards.js";
import { createLocalWidgetNode } from "./js/local-cards.js";

// Bind callbacks between features before installing any event listeners.
Object.assign(dashboardActions, {
  addWidgetByType,
  createTodoForWidget,
  hasPendingTodo,
  weekplanDraftDate,
  _bindBackupUiOnce,
  _bindTopbarMenuOnce,
  _cloneCalendarAnchor,
  _cloneDriveAnchor,
  _cloneGWorkspaceAnchor,
  _cloneTodoAnchor,
  _ensureWidgetAnchorTemplates,
  _hideWidgetEditUi,
  _widgetGridMountHooks,
  bindGoogleDriveRowDrag,
  buildCatPanels,
  buildDriveBrowser,
  createGeminiWidgetNode,
  createLocalWidgetNode,
  deleteWidgetById,
  fetchCalendarListCached,
  finishWidgetLayoutEdit,
  getDriveFileIcon,
  getFileStyle,
  initPanelDragSort,
  initWidgetGrid,
  launchDashboard,
  showIconPicker,
  makeNoteTag,
  nextSetupStep,
  openAlarmMiniPopup,
  openCatEditPopup,
  openCevCtx,
  openEvDialog,
  openSettings,
  openWidgetSourceDialog,
  openWidgetTypePicker,
  renderAllTodoWidgets,
  refreshWeekplans,
  syncAlbums,
  toggleTodoItemForWidget,
  saveCalAlarms,
  setDeviceKey,
  setupTauriFileDrop,
  showCtx,
  showDriveEmpty,
  showRenamePopup,
  startAlarmWatcher,
  syncAllCalendarWidgets,
  syncAllDriveWidgets,
  syncAllGWorkspaceWidgetsAll,
  syncCatsFromWidgetState,
  syncCatsToWidgetState,
});

globalThis.__dashboardRerenderCalendar = (widgetId) => {
  if (widgetId) renderCalForWidget(widgetId);
};

/* 앱 시작 3초 후 자동 업데이트 확인 (백그라운드 — UI 로딩 방해 없음) */
let startupUpdateTimer;
window.addEventListener('DOMContentLoaded', () => {
  startupUpdateTimer = setTimeout(() => {
    checkForUpdates().catch(e => console.warn('[Updater/startup]', e));
  }, 3000);
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault();
      void showDesktopPeek();
    }
  });
}, { once: true });

/* 창 제어 → js/window-control.js 로 분리됨 */

/* 앱 시작 시 토큰 마이그레이션 상태 확인 */
checkMigration().then(s => console.info('[TokenStore/Migration]', s));
window.addEventListener('resize', scaleScreen);
document.addEventListener('click', e=>{
  if(sessionState.sfOpen && !e.target.closest('#scaleFloater') && !e.target.closest('#btnScaleToggle')){
    sessionState.sfOpen=false; document.getElementById('scaleFloater').style.display='none';
  }
});

/* 팔레트 외부 클릭 닫기 */
document.addEventListener('click', e => {
  const palette = document.getElementById('colorPalette');
  if(palette && !e.target.closest('.cat-color-swatch') && !e.target.closest('#colorPalette')){
    palette.classList.remove('pal-open');
  }
});

/* ESC 닫기 */
document.addEventListener('keydown', e => {
  if(e.key==='Escape'){
    if (document.querySelector('dialog[open]')) return;
    if (document.getElementById('icpOverlay').classList.contains('icp-open')) return closeIconPicker();
    if (document.getElementById('catEditPopup').classList.contains('cep-open')) return closeCatEditPopup();
    if (document.getElementById('geminiKeyGuideDialog').classList.contains('open')) return closeGeminiKeyGuideModal();
    if (document.getElementById('widgetSourceDialog').classList.contains('open')) return closeWidgetSourceDialog();
    if (document.getElementById('widgetTypePicker').classList.contains('open')) return closeWidgetTypePicker();
    if(document.getElementById('evDialog').classList.contains('evd-open')) closeEvDialog();
    else closeSettings();
  }
});
document.addEventListener('DOMContentLoaded', ()=>{
  /* capture-image-ready — Rust 또는 JS에서 이 이벤트를 emit하면 아이콘 피커에 바로 반영 */
  tListen('capture-image-ready', (evt) => {
    const dataURL = evt.payload;
    _icpSetImage(dataURL, '📸 캡처 이미지');
    // 아이콘 피커가 닫혀 있으면 다시 열기 (캡처 후 복귀 시)
    const popup = document.getElementById('icpPopup');
    if (popup && popup.style.display === 'none') {
      showIconPicker(window.innerWidth / 2 - 154, window.innerHeight / 2 - 180);
    }
    showToast('✅ 캡처 이미지를 가져왔어요!');
  });

  document.getElementById('evdDpPrev').addEventListener('click', e=>{
    e.stopPropagation();
    if(--sessionState._dpMonth < 0){ sessionState._dpMonth=11; sessionState._dpYear--; } _renderDpMonth();
  });
  document.getElementById('evdDpNext').addEventListener('click', e=>{
    e.stopPropagation();
    if(++sessionState._dpMonth > 11){ sessionState._dpMonth=0; sessionState._dpYear++; } _renderDpMonth();
  });

  // 칩 클릭 핸들러
  document.getElementById('evdDateChip').onclick = function(){
    openChipDatePicker(this, document.getElementById('evdDate').value, ymd=>{ setEvDate(ymd); });
  };
  document.getElementById('evdStartChip').onclick = function(){
    openChipTimePicker(this, document.getElementById('evdStartTime').value||'09:00', hhmm=>{
      setEvTime('evdStartTime', hhmm);
      // 종료 시간 자동 보정 (시작+1h, 단 현재 종료가 더 늦으면 유지)
      const [h,m] = hhmm.split(':').map(Number);
      const endH = (h+1)%24;
      const autoEnd = `${_p2(endH)}:${_p2(m)}`;
      const curEnd = document.getElementById('evdEndTime').value;
      const toM = s=>{ if(!s) return 0; const [a,b]=s.split(':').map(Number); return a*60+b; };
      if(!curEnd || toM(autoEnd) > toM(curEnd)) setEvTime('evdEndTime', autoEnd);
    }, { minuteStep: 1 });
  };
  document.getElementById('evdEndChip').onclick = function(){
    openChipTimePicker(this, document.getElementById('evdEndTime').value||'10:00', hhmm=>{
      setEvTime('evdEndTime', hhmm);
    }, { minuteStep: 1 });
  };
  document.getElementById('evdAlarmDateChip').onclick = function(){
    const cur = splitDtStr(document.getElementById('evdAlarmDT').value);
    const curYmd = cur.ymd || document.getElementById('evdDate').value || '';
    openChipDatePicker(this, curYmd, ymd => {
      setEvAlarmDT(mergeDtYmdHm(ymd, cur.hm));
    });
  };
  document.getElementById('evdAlarmTimeChip').onclick = function(){
    const cur = splitDtStr(document.getElementById('evdAlarmDT').value);
    const curHm = cur.hm || document.getElementById('evdStartTime').value || '09:00';
    const curYmd = cur.ymd || document.getElementById('evdDate').value || '';
    openChipTimePicker(this, curHm, hhmm => {
      setEvAlarmDT(mergeDtYmdHm(curYmd, hhmm));
    }, { minuteStep: 1 });
  };
  document.getElementById('ampDateChip').onclick = function(){
    const cur = splitDtStr(document.getElementById('ampDtInput').value);
    const curYmd = cur.ymd || new Date().toISOString().slice(0, 10);
    openChipDatePicker(this, curYmd, ymd => {
      setAmpDt(mergeDtYmdHm(ymd, cur.hm));
    });
  };
  document.getElementById('ampTimeChip').onclick = function(){
    const cur = splitDtStr(document.getElementById('ampDtInput').value);
    openChipTimePicker(this, cur.hm || '09:00', hhmm => {
      setAmpDt(mergeDtYmdHm(cur.ymd, hhmm));
    }, { minuteStep: 1 });
  };
});

/* 초기 화면 핸들러 — 모듈 앞부분에서 먼저 window에 노출 */
Object.assign(window, {
  nextSetupStep, prevSetupStep, launchDashboard,
  selCat, selRes, setScalePreset, onSetupSliderInput,
  doSetupGoogleConnect, setAutoLaunch,
});

/* [기능2] 위젯 롱프레스 → 큰 삭제 버튼 → 바깥 클릭/ESC 취소 (iOS식)
   - 기존 드래그/제스처 코드는 건드리지 않음. 독립 리스너로 동작.
   - 이동 바(.widget-move-zone)·리사이즈·버튼·입력 위에서는 롱프레스를 시작하지 않음. */
(function _initWidgetLongPressDelete(){
  if (window.__wLpBound) return;
  window.__wLpBound = true;
  let pendingId = null, timer = null, start = null;
  const LP_MS = 550, MOVE_TOL = 10;

  function clearPending(){
    if (pendingId){
      document.querySelector(`.widget-cell[data-widget-id="${pendingId}"]`)
        ?.classList.remove('widget-delete-pending');
    }
    pendingId = null;
    document.querySelectorAll('.widget-del-overlay').forEach((el) => el.remove());
  }
  function showPending(id){
    clearPending();
    const mount = document.getElementById('widgetGridMount');
    const cell = mount?.querySelector(`.widget-cell[data-widget-id="${id}"]`);
    if (!cell) return;
    pendingId = id;
    cell.classList.add('widget-delete-pending');
    const ov = document.createElement('div');
    ov.className = 'widget-del-overlay';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'widget-del-btn';
    btn.textContent = '🗑 삭제';
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const del = pendingId;
      clearPending();
      if (del) void deleteWidgetById(del);
    });
    ov.appendChild(btn);
    cell.appendChild(ov);
  }

  document.addEventListener('pointerdown', (e) => {
    // 활성 상태에서 바깥(오버레이/해당 위젯 외) 클릭 → 취소
    if (pendingId){
      const inOverlay = !!e.target.closest('.widget-del-overlay');
      const sameCell = e.target.closest('.widget-cell')?.dataset.widgetId === pendingId;
      if (!inOverlay && !sameCell) clearPending();
    }
    // 롱프레스 감지 시작 (그리드 위젯 본문에서만)
    if (e.button !== 0) return;
    const mount = document.getElementById('widgetGridMount');
    const cell = e.target.closest('.widget-cell');
    if (!mount || !cell || !mount.contains(cell)) return;
    if (e.target.closest('.widget-move-zone, .widget-corner-zone, button, a, input, textarea, select, label, [role="button"], .nb, .ch-nav, .widget-action-btn, .widget-del-overlay')) return;
    const id = cell.dataset.widgetId;
    if (!id) return;
    start = { x: e.clientX, y: e.clientY };
    clearTimeout(timer);
    timer = setTimeout(() => showPending(id), LP_MS);
  }, true);

  document.addEventListener('pointermove', (e) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_TOL){
      clearTimeout(timer); start = null;
    }
  }, true);
  const endLp = () => { clearTimeout(timer); start = null; };
  document.addEventListener('pointerup', endLp, true);
  document.addEventListener('pointercancel', endLp, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pendingId) clearPending();
  });
})();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (isEditMode() && sessionState._widgetGridState && isLayoutDirty()) {
      saveState(sessionState._widgetGridState, { immediate: true }).catch(() => {});
    }
  });
}

const desktopActions={
  add:openWidgetTypePicker, settings:openSettings, key:_getGeminiApiKey, entries:searchEntries,
  limits:() => openExternalUrl('https://aistudio.google.com/rate-limit'),
  model:() => sessionState._widgetGridState?.widgets.find(w=>w.type==='gemini')?.config?.model,
  setup:async () => {
    if (!sessionState._widgetGridState) return;
    if (!sessionState._widgetGridState.widgets.some(w => w.type === 'gemini')) await addWidgetByType('gemini');
    const widget = sessionState._widgetGridState.widgets.find(w => w.type === 'gemini');
    if (widget) await openWidgetSourceDialog(widget.id);
  },
  review:reviewPlan,
};
bindDesktop(desktopActions);
bindAssistant(desktopActions);
syncGcalToWindow();
document.addEventListener('click',e=>{
  if(!e.target.closest('#ctx')) document.getElementById('ctx').classList.remove('show');
});

(function initCtxHandlers(){
  const ctx=document.getElementById('ctx');
  const [btnOpen,btnCopy,btnRename,btnIconEdit,btnDel]=ctx.querySelectorAll('.ctx-i');
  btnOpen.addEventListener('click', async e => {
    e.stopPropagation();
    ctx.classList.remove('show');
    if (!sessionState._ctxItem) return;
    if (!sessionState._ctxItem.path) { showToast('❌ 경로가 없어요. 항목을 다시 드래그해서 추가해 주세요.'); return; }
    const r = await openItemPath(sessionState._ctxItem);
    if (r?.error) showToast('❌ 열기 실패: ' + String(r.error).slice(0, 80));
  });
  btnCopy.addEventListener('click',e=>{
    e.stopPropagation();
    ctx.classList.remove('show');
    if(!sessionState._ctxItem) return;
    const txt=sessionState._ctxItem.path||sessionState._ctxItem.lbl;
    navigator.clipboard.writeText(txt).then(()=>showToast('📋 경로 복사됨')).catch(()=>showToast('📋 '+txt));
  });
  btnRename.addEventListener('click',e=>{
    e.stopPropagation();
    ctx.classList.remove('show');
    if(!sessionState._ctxItem) return;
    showRenamePopup(sessionState._renameX, sessionState._renameY);
  });
  btnIconEdit.addEventListener('click',e=>{
    e.stopPropagation();
    ctx.classList.remove('show');
    if(!sessionState._ctxItem) return;
    const item=sessionState._ctxItem;
    const row=[...document.querySelectorAll('.cp-body .item')].find(el=>el.__itemRef===item);
    row?.querySelector('.item-ico')?.click();
  });
  btnDel.addEventListener('click',e=>{
    e.stopPropagation();
    ctx.classList.remove('show');
    if(!sessionState._ctxCat||!sessionState._ctxItem) return;
    const idx=sessionState._ctxCat.items.indexOf(sessionState._ctxItem);
    if(idx>=0){ sessionState._ctxCat.items.splice(idx,1); void refreshCategoryUi(); showToast(`🗑 "${sessionState._ctxItem.lbl}" 제거됨`); }
    sessionState._ctxCat=null; sessionState._ctxItem=null;
  });
})();
document.addEventListener('click', (e) => {
  const menu = document.getElementById('icpCustomMenu');
  const wrap = document.querySelector('.icp-custom-wrap');
  if (menu?.classList.contains('icm-open') && wrap && !wrap.contains(e.target)) {
    menu.classList.remove('icm-open');
  }
});

// Enter 저장, ESC 취소
document.getElementById('cepNameInput')?.addEventListener('keydown', e => {
  if (e.key === 'Enter') saveCatEditPopup();
  if (e.key === 'Escape') closeCatEditPopup();
});

// 백드롭 클릭 시 닫기 (패널 바깥 오버레이 영역 클릭)
document.addEventListener('click', e => {
  const popup = document.getElementById('catEditPopup');
  if (popup && popup.classList.contains('cep-open') &&
      !e.target.closest('.cep-panel') &&
      !e.target.closest('.cp-gear') &&
      !e.target.closest('.cp-add') &&
      !e.target.closest('.cp-icon')) {
    closeCatEditPopup();
  }
});

/* 앱 시작 시 저장된 데이터 복원 (모든 함수 정의 후 호출) */
(function loadAppData(){
  try {
    // 카테고리 복원
    const sc = localStorage.getItem('appCats');
    if(sc){
      const parsed = JSON.parse(sc);
      if(Array.isArray(parsed) && parsed.length){
        sessionState.CATS.length = 0;
        parsed.forEach(c => sessionState.CATS.push({
          ...c,
          lightColor:   lightenColor(c.color),
          tc:           darkenColor(c.color),
          items:        Array.isArray(c.items) ? c.items : [],
          note:         c.note || '',
          type:         c.type || 'normal',
          driveRootId:  c.driveRootId || '',
        }));
      }
    }
    // 투두 복원
    const st = localStorage.getItem('appTodos');
    if(st){
      const parsed = JSON.parse(st);
      if(Array.isArray(parsed)){ sessionState.todoItems.length = 0; parsed.forEach(t => sessionState.todoItems.push(t)); }
    }
    // 배율 복원
    const ss = localStorage.getItem('appScale');
    if(ss){ const v = parseInt(ss); if(!isNaN(v)) sessionState.userScale = v; }
    // 캘린더 알림 복원
    const sca = localStorage.getItem('calAlarms');
    if(sca){ try { sessionState.calAlarms = JSON.parse(sca) || {}; } catch(e){ sessionState.calAlarms = {}; } }
  } catch(e) { console.error('loadAppData error:', e); }
})();
// 페이지 로드 시 자동 실행 상태 반영
initAutoLaunchUI();

(function initUpdateListener() {
  onUpdateStatus((info) => {
    const badge = document.getElementById('uoVersionBadge');
    if (info.type === 'checking') {
      clearTimeout(startupUpdateTimer);
      setSpUpdateBtnState(true);
      setSpUpdateManualLink(false);
      setSpUpdateStatus('GitHub에서 새 버전을 확인하고 있어요.');
    } else if (info.type === 'available') {
      if (badge) badge.textContent = `v${info.version}`;
      setUpdateOverlayProgress(4, '업데이트 파일을 받고 있어요');
      setSpUpdateStatus(`새 버전 v${info.version}을 받고 있어요.`, '#7c3aed');
    } else if (info.type === 'progress') {
      const overlayPct = mapDownloadOverlayPercent(info.percent);
      setUpdateOverlayProgress(overlayPct, '업데이트 파일을 받고 있어요');
      setSpUpdateStatus(`업데이트 중 ${overlayPct}%`, '#7c3aed');
    } else if (info.type === 'verifying') {
      setUpdateOverlayProgress(82, '설치 파일의 서명을 확인하고 있어요');
    } else if (info.type === 'downloaded') {
      setSpUpdateStatus(`v${info.version} 설치를 준비하고 있어요.`, '#7c3aed');
    } else {
      hideUpdateOverlay();
      setSpUpdateBtnState(false);
      if (info.type === 'error') {
        setSpUpdateManualLink(!['save', 'draft', 'restart'].includes(info.code));
        setSpUpdateStatus(info.message, '#b45309');
        if (info.code === 'save' || info.code === 'draft' || info.code === 'restart') showToast(info.message, 6500);
      } else {
        setSpUpdateStatus(info.type === 'installed' ? '앱을 다시 시작해 주세요.' : '현재 최신 버전이에요!', '#059669');
      }
    }
  });
})();

/* 저장된 Drive 폴더 ID 복원 (Setup 입력란) */
(function restoreDriveFolderIds(){
  const wId = localStorage.getItem('driveWeeklyId') || '';
  const mId = localStorage.getItem('driveMemoId')   || '';
  const sw = document.getElementById('setupWeeklyInput');
  const spW = document.getElementById('spWeeklyId');
  const spM = document.getElementById('spMemoId');
  if(sw && wId) sw.value = wId;
  if(spW && wId) spW.value = wId;
  if(spM && mId) spM.value = mId;
})();

/* 저장된 제목 복원 */
(function initWeeklyTitle(){
  const saved = localStorage.getItem('weeklyPlanTitle');
  if(saved){
    const el = document.getElementById('weeklyPlanTitle');
    if(el) el.textContent = saved;
  }
})();

/* 이미지 라이트박스 → js/lightbox.js (의존성 주입) */
initLightbox({ getFiles: () => sessionState.driveImgFiles, getIdx: () => sessionState.driveImgIdx, showDriveImage });

/* ── 초기 설정 Step1 — Google 로그인 ── */
(function setupAuthUpdateListener(){
  onAuthUpdate(function(msg){
    const log = document.getElementById('authStatusLog');
    if(log){ log.style.display = 'block'; log.textContent = msg; }
    // 인증 성공 시 대시보드 Google 상태 즉시 갱신 (설정창 재연결 포함)
    if(msg && msg.includes('연결 성공')){
      sessionState._googleProfileCache = null;
      updateGoogleChip(true);
      updateSettingsGoogleStatus(true);
      if(typeof checkGoogleAuth === 'function') checkGoogleAuth();
    }
  });
})();

/* ════════════════════════════════════════════════════════════════
   시작 시 모든 오버레이/팝업 강제 초기화
   이전 세션 잔여 상태나 권한 오류로 인해 오버레이가 열린 채
   남아 있으면 전체 화면 클릭이 막히므로 무조건 닫는다.
════════════════════════════════════════════════════════════════ */
(function resetAllOverlaysOnStart() {
  try {
    // ev-dialog-overlay 계열 (position:fixed inset:0 z-index:950 — 전체 화면 차단)
    ['drvMoveOverlay', 'evDialog'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('evd-open');
    });
    // display / class 방식 오버레이
    ['cevCtxOverlay', 'cevCtxMenu'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('cev-open');
    });
    document.getElementById('drvCtxOverlay')?.classList.remove('drv-open');
    document.getElementById('drvCtxMenu')?.classList.remove('drv-open');
    document.getElementById('icpOverlay')?.classList.remove('icp-open');
    ['drvMovePanel', 'renameOverlay', 'renamePopup', 'icpPopup',
     'alarmMiniOverlay'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    const uo = document.getElementById('updateOverlay');
    if (uo) { uo.classList.remove('uo-show'); uo.style.display = ''; }
    document.getElementById('updateBanner')?.classList.remove('ub-show');
    document.getElementById('widgetTypePicker')?.classList.remove('open');
    document.getElementById('widgetSourceDialog')?.classList.remove('open');
    // class 방식 팝업
    const cep = document.getElementById('catEditPopup');
    if (cep) cep.classList.remove('cep-open');
    const alarm = document.getElementById('alarmOverlay');
    if (alarm) alarm.classList.remove('alarm-show');
    const settings = document.getElementById('settingsOverlay');
    if (settings) settings.classList.remove('sp-open');
  } catch(e) {}
})();

/* ════════════════════════════════════════════════════════════════
   type="module" 전역 노출 블록
   onclick="xxx()" 등 HTML 인라인 이벤트 핸들러가 참조하는 함수를
   window 에 등록한다 (ES 모듈은 기본적으로 전역이 아니기 때문).
════════════════════════════════════════════════════════════════ */
Object.assign(window, {
  // ── 외부 URL 열기 / 창 제어 ──
  openPath, hideToTray, showDesktopPeek,
  pickFilesForCategory, pickFolderForCategory,
  // ── 배율 / UI ──
  adjustScale, applySettings, setScalePreset,
  spScalePreset, spScaleInput, onSetupSliderInput, onSfSlider, toggleScaleFloater,
  selCat, selRes, spSelRes,
  // ── 캘린더 ──
  calMove, calReset, doSync, buildCalendar, renderCal, renderCalEvents, syncGcalToWindow, setGcalEvents,
  openEvDialog, saveEvDialog, closeEvDialog, openGoogleCalendar,
  evdToggleAllDay, evdToggleAlarm,
  cevCtxEdit, cevCtxDelete, closeCevCtx,
  // ── 설정 패널 ──
  openSettings, closeSettings, reopenSetup,
  switchSpTab, spAddCat, saveCatEditPopup, closeCatEditPopup,
  confirmIconPicker, closeIconPicker,
  setCepType, icpStartCapture, icpToggleCustomMenu, icpTriggerUpload, icpHandleFile,
  // ── Drive ──
  driveRefresh, driveNext, drivePrev,
  drvCtxOpen, drvCtxDownload, drvCtxTrash, drvCtxMove,
  closeDrvCtx, closeDrvMove, confirmDrvMove,
  openWeeklyDriveFolder,
  // ── Todo / Tasks ──
  addTodoItem, clearDoneTodos, syncGoogleTasks,
  // ── 알람 ──
  saveAlarmMiniPopup, clearAlarmMiniPopup, closeAlarmMiniPopup,
  dismissAlarmNotif, triggerTestAlarmForQA, focusWindow,
  // ── 카테고리 / 아이콘 피커 ──
  buildCatPanels, showIconPicker, reorderCatsPanelsForTest,
  // ── Google 연결 ──
  doGoogleConnect, doGoogleDisconnect,
  doSetupGoogleConnect, doCheckForUpdates, checkForUpdates, installUpdate,
  // ── 설정 초기화 / 앱 ──
  resetAllData, quitApp,
  // ── 이름 변경 ──
  confirmRename, closeRenamePopup,
  // ── Setup 스텝 ──
  nextSetupStep, prevSetupStep, launchDashboard,
  // ── 자동 시작 ──
  setAutoLaunch,
  // ── Weekly Plan / 라이트박스 ──
  startEditWeeklyTitle, saveWeeklyTitle, weeklyTitleKey,
  // ── 업데이트 배너 ──
  onUbBtnClick,
});

window.__dashReady = true;
document.documentElement.classList.replace('dash-booting', 'dash-ready');
_bindSetupUiOnce();

/* 앱 시작 시 setupDone 이면 대시보드 — 반드시 Object.assign 이후 */
window.addEventListener('dashboard-save-error', () => showToast('저장하지 못했습니다. 디스크 공간과 폴더 권한을 확인하세요.', 8000));
window.addEventListener('dashboard-recovered', () => showToast('저장 파일이 손상되어 최근 백업을 불러왔습니다.', 8000));
initWindowControls(showToast);
(async function checkSetupDone(){
  document.getElementById('setupOverlay').classList.add('hidden');
  document.getElementById('dashboard').classList.add('show');
  applyScale(sessionState.userScale);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDashboard, { once: true });
  } else {
    initDashboard();
  }
})();
