// Mutable state shared by views. Feature callbacks are wired once by app.js.
export const dashboardActions = {};
export const sessionState = {};

sessionState._activeCalendarWidgetId = null;

sessionState._ptrItemReorder = null;
sessionState._pendingUpdateVersion = '';
sessionState._updateInstallStarted = false;

/* ══════════════════════════════════════════
   배율 시스템 — scale() 금지, CSS 변수 기반
   window.innerHeight = 작업표시줄 제외 실제 가용 높이
   배율 변경 시 레이아웃 전체 재계산
══════════════════════════════════════════ */
sessionState.userScale = parseInt(localStorage.getItem('appScale') || '100') || 100;

/* 플로팅 배율 패널 토글 */
sessionState.sfOpen=false;

// 편집용 임시 카테고리 목록 (설정 열 때 복사)
sessionState.spCats = [];
sessionState.spScale = 100;
sessionState.savedScale = 100;
sessionState.activePaletteCatIdx = -1;

/* ════════════════════════════════════════
   날짜/시간 칩 피커 시스템
════════════════════════════════════════ */
sessionState._dpCb = null;
sessionState._dpYear = null;
sessionState._dpMonth = null;
sessionState._dpSelYmd = '';
sessionState._dpChipEl = null;

/* ════════════════════════════════════════
   Google Drive 이미지 (Weekly Plan / 메모)
════════════════════════════════════════ */
sessionState.driveImgFiles = { weekly: [], memo: [] };
sessionState.driveImgIdx   = { weekly: 0,   memo: 0  };
sessionState.driveImgCache = {};


/* ── 위젯 그리드 (단계 9: 추가/삭제 + 소스 바인딩 + 다중 인스턴스) ── */
sessionState._widgetGridTeardown = null;
sessionState._widgetGridState = null;
sessionState._widgetSourceEditId = null;

sessionState.deviceKey = '';

sessionState._googleProfileCache = null;

sessionState.gcalEvents = {};

/* ── 달력 ── */
sessionState.CY = undefined;
sessionState.CM = undefined;
sessionState.CS = undefined;



/* ── 카테고리 패널 ── */
const DEFAULT_CATS = [
  { color:'#ffb3b3', tc:'#9b1c1c', name:'카테고리 1', sub:'', icon:'📁', items:[], note:'', type:'normal', driveRootId:'' },
  { color:'#ffc998', tc:'#92400e', name:'카테고리 2', sub:'', icon:'📁', items:[], note:'', type:'normal', driveRootId:'' },
  { color:'#ffe08a', tc:'#78350f', name:'카테고리 3', sub:'', icon:'📁', items:[], note:'', type:'normal', driveRootId:'' },
  { color:'#a7f3c0', tc:'#065f46', name:'카테고리 4', sub:'', icon:'📁', items:[], note:'', type:'normal', driveRootId:'' },
  { color:'#93c5fd', tc:'#1e3a8a', name:'카테고리 5', sub:'', icon:'📁', items:[], note:'', type:'normal', driveRootId:'' },
];
sessionState.CATS = DEFAULT_CATS.map(c => ({ ...c, items: [], note: '' }));
sessionState._ptrGoogleFileDrag = null;

/* Drive 컨텍스트 메뉴 상태 */
sessionState._drvCtx = null;

/* Drive 이동 다이얼로그 상태 */
sessionState._drvMove = null;

/* 컨텍스트 메뉴 */
sessionState._ctxCat=null;
sessionState._ctxItem=null;

sessionState._renameX=0;
sessionState._renameY=0;

/* ════════════════════════════════════════
   자동 업데이트 UI
════════════════════════════════════════ */
sessionState._ubState   = 'none';
sessionState._ubVersion = '';

/* ════════════════════════════════════════
   투두 리스트 (메모 · 할 일 패널)
════════════════════════════════════════ */
sessionState.todoItems = [];
sessionState.calAlarms  = {};
sessionState._gtasksListId   = null;
sessionState._gtasksSyncing  = false;
