import { DIARY_ART } from './diary-art.js';
import { diaryEmoji,markerFor,parseSticker } from './diary.js';
import {
  GCAL_ICON_MARKER,
  GDRIVE_ICON_MARKER,
  GEMINI_ICON_MARKER,
  GOOGLE_BRAND_TITLES,
  GTASK_ICON_MARKER,
  normalizeIconMarker,
  renderIcon,
} from "./widget-icons.js";
import { sessionState } from "./session.js";
import { openPath, tInvoke } from "./native-bridge.js";
import { driveFolderId } from './settings.js';
import { _driveNav } from "./shortcuts.js";
import { darkenColor, showToast } from "./ui-utils.js";
import { refreshCategoryUi } from "./widget-mount.js";

/* ════════════════════════════════════════
   아이콘 피커
════════════════════════════════════════ */
function _layoutIconGrid(gridEl, btnPx, count) {
  if (!gridEl) return;
  const apply = () => {
    const gap = 1;
    const panel = gridEl.closest('.icp-popup') || gridEl.closest('.cep-panel');
    const pad = panel?.classList.contains('cep-panel') ? 48 : 40;
    const w = Math.max((panel?.offsetWidth || 600) - pad, 320);
    let cols = Math.floor((w + gap) / (btnPx + gap));
    cols = Math.min(12, Math.max(6, cols));
    if (count > 0 && count < cols) cols = count;
    gridEl.style.gridTemplateColumns = `repeat(${cols}, ${btnPx}px)`;
    gridEl.style.justifyContent = 'center';
  };
  apply();
  requestAnimationFrame(apply);
}

const ITEM_ICON_SETS = [
  {label:'문서',icons:['📄','📊','📋','🗜️','⚙️','💻','🎬','🎵','🖼️']},
  {label:'이모지',icons:diaryEmoji.map(row=>row.symbol)},
  {label:'Google',icons:[GDRIVE_ICON_MARKER,GCAL_ICON_MARKER,GTASK_ICON_MARKER,GEMINI_ICON_MARKER]},
];
const CAT_ICON_SETS = [
  {label:'스티커',icons:DIARY_ART.map(row=>markerFor(row.id))},...ITEM_ICON_SETS
];

let _icpSelected = '';
let _icpTabIdx   = 0;
let _icpFilter   = '';

function _icpRenderPreview(ic) {
  const box = document.getElementById('icpPreviewBox');
  if (!box) return;
  if (ic && ic.startsWith('data:')) {
    const image=document.createElement("img"); image.src=ic; image.alt=""; box.replaceChildren(image);
  } else {
    renderIcon(box,ic||'?',28);
  }
}

function _iconSetFilter(set, q) {
  if (!q) return set.icons;
  const ql = q.toLowerCase();
  if (set.label.toLowerCase().includes(ql)) return set.icons;
  return set.icons.filter(ic => {
    const row = parseSticker(ic) || diaryEmoji.find(item=>item.symbol===ic);
    return [ic,row?.name,row?.group,row?.keywords,GOOGLE_BRAND_TITLES[ic]].join(' ').toLowerCase().includes(ql);
  });
}

function _icpRenderTab(tabIdx) {
  _icpTabIdx = tabIdx;
  const set  = ITEM_ICON_SETS[tabIdx];
  const grid = document.getElementById('icpGrid');
  const sub  = document.getElementById('icpHeaderSub');
  if (sub) sub.textContent = set.label;
  grid.innerHTML = '';
  const q = (_icpFilter || '').trim();
  const icons = _iconSetFilter(set, q);
  _layoutIconGrid(grid, 38, icons.length);
  if (!icons.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'grid-column:1/-1;padding:12px;text-align:center;font-size:11.5px;color:var(--text4)';
    empty.textContent = '검색 결과 없음';
    grid.appendChild(empty);
    return;
  }
  icons.forEach(ic => {
    const btn = document.createElement('button');
    btn.className = 'icp-icon-btn' + (ic === _icpSelected ? ' icp-sel' : '');
    btn.title=GOOGLE_BRAND_TITLES[ic]||ic;
    renderIcon(btn,ic,24);
    btn.onclick = () => {
      grid.querySelectorAll('.icp-icon-btn').forEach(b => b.classList.remove('icp-sel'));
      btn.classList.add('icp-sel');
      _icpSelected = ic;
      _icpRenderPreview(ic);
    };
    grid.appendChild(btn);
  });
  // 탭 활성 상태
  document.getElementById('icpTabs').querySelectorAll('.icp-tab').forEach((t,i) => {
    t.classList.toggle('icp-tab-active', i === tabIdx);
  });
}

export function showIconPicker(x, y) {
  _icpSelected = sessionState._ctxItem?.ic || '';
  _icpFilter = '';
  const searchEl = document.getElementById('icpSearch');
  if (searchEl) {
    searchEl.value = '';
    if (!searchEl._icpBound) {
      searchEl._icpBound = true;
      searchEl.addEventListener('input', () => {
        _icpFilter = searchEl.value;
        _icpRenderTab(_icpTabIdx);
      });
    }
  }
  // 탭 생성 (최초 1회)
  const tabsEl = document.getElementById('icpTabs');
  if (!tabsEl.children.length) {
    ITEM_ICON_SETS.forEach((set, i) => {
      const t = document.createElement('button');
      t.className = 'icp-tab';
      t.textContent = set.label;
      t.onclick = () => _icpRenderTab(i);
      tabsEl.appendChild(t);
    });
  }
  _icpRenderPreview(_icpSelected);
  // 현재 아이콘이 속한 탭 찾기
  let startTab = 0;
  if (_icpSelected && !_icpSelected.startsWith('data:')) {
    ITEM_ICON_SETS.forEach((set, i) => {
      if (set.icons.includes(_icpSelected)) startTab = i;
    });
  }
  const popup = document.getElementById('icpPopup');
  popup.style.visibility = 'hidden';
  popup.style.display = 'flex';
  _icpRenderTab(startTab);
  const pw = popup.offsetWidth  || 600;
  const ph = popup.offsetHeight || 520;
  popup.style.left = Math.min(x, window.innerWidth  - pw - 8) + 'px';
  popup.style.top  = Math.min(y, window.innerHeight - ph - 8) + 'px';
  popup.style.visibility = '';
  searchEl?.focus({preventScroll:true});
  document.getElementById('icpOverlay').classList.add('icp-open');
  requestAnimationFrame(() => {
    const grid = document.getElementById('icpGrid');
    const icons = _iconSetFilter(ITEM_ICON_SETS[_icpTabIdx], (_icpFilter || '').trim());
    _layoutIconGrid(grid, 38, icons.length);
  });
}

export function closeIconPicker() {
  document.getElementById('icpOverlay').classList.remove('icp-open');
  document.getElementById('icpPopup').style.display   = 'none';
}

export function confirmIconPicker() {
  closeIconPicker();
  if (!_icpSelected || !sessionState._ctxItem) return;
  sessionState._ctxItem.ic = _icpSelected;
  delete sessionState._ctxItem.sticker;
  void refreshCategoryUi();
  showToast('🎨 아이콘이 변경됐어요');
}

/* 커스텀 서브메뉴 토글 */
export function icpToggleCustomMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('icpCustomMenu');
  menu.classList.toggle('icm-open');
}

/* 파일 선택 */
export function icpTriggerUpload(e) {
  if (e) { e.preventDefault(); e.stopPropagation(); }
  document.getElementById('icpCustomMenu').classList.remove('icm-open');
  document.getElementById('icpFileInput').value = '';
  document.getElementById('icpFileInput').click();
}

/* ════════════════════════════════════════════════════════════════
   화면 캡처 — 5단계 (plugin-shell + plugin-clipboard-manager + Canvas)
   흐름:
     1. icpStartCapture()       — ms-screenclip: 실행, 창 숨김
     2. _icpWaitFocusRestore()  — 창 포커스 복귀 감지 (캡처 완료/취소 판단)
     3. _icpApplyClipboard()    — Tauri 네이티브 → Web API 순으로 클립보드 읽기
     4. _icpRgbaToDataURL()     — RGBA 바이트 → 64×64 center-crop 데이터URL
     5. _icpBlobToDataURL()     — Blob → 64×64 center-crop 데이터URL
     6. _icpSetImage()          — 아이콘 피커 UI 반영
════════════════════════════════════════════════════════════════ */

/** Windows 화면 캡처 도구 실행 (ms-screenclip 우선, 폴백: 가위채기) */
async function _launchScreenCapture() {
  const tries = ['ms-screenclip:'];
  if (navigator.platform?.toLowerCase().includes('win')) {
    tries.push('C:\\Windows\\System32\\SnippingTool.exe /clip');
  }
  for (const path of tries) {
    const r = await openPath(path);
    if (!r?.error) return true;
    console.warn('[icpCapture] launch failed:', path, r?.error);
  }
  return false;
}

/**
 * 화면 캡처 시작 — 메뉴에서 「캡처」 선택 시 즉시 도구 실행
 */
export async function icpStartCapture(e) {
  if (e) { e.preventDefault(); e.stopPropagation(); }
  document.getElementById('icpCustomMenu')?.classList.remove('icm-open');

  const popup   = document.getElementById('icpPopup');
  const overlay = document.getElementById('icpOverlay');
  const win     = window.__TAURI__.window.getCurrentWindow();

  const launched = await _launchScreenCapture();
  if (!launched) {
    showToast('❌ 캡처 도구를 열 수 없어요 — 파일 선택을 이용해 주세요');
    return;
  }

  showToast('📸 캡처할 영역을 드래그하세요...', 20000);

  if (popup)   popup.style.visibility = 'hidden';
  if (overlay) overlay.classList.remove('icp-open');

  try {
    await win.hide();
  } catch (err) {
    console.warn('[icpCapture] hide:', err);
  }

  await _icpWaitFocusRestore();

  try {
    await win.show();
    await win.setFocus();
  } catch (e) {
    console.warn('[icpCapture] show:', e);
  }
  if (popup)   popup.style.visibility = '';
  if (overlay) overlay.classList.add('icp-open');

  await _icpApplyClipboard();
}

/**
 * Tauri 창이 blur 후 다시 focus 될 때까지 기다린다.
 * (캡처 완료 또는 캡처 취소 모두 포함)
 * 최대 30초 대기 후 자동 해제.
 */
async function _icpWaitFocusRestore() {
  return new Promise(async (resolve) => {
    const win      = window.__TAURI__.window.getCurrentWindow();
    let   hadBlur  = false;
    let   resolved = false;
    const unlisteners = [];

    const done = () => {
      if (resolved) return;
      resolved = true;
      unlisteners.forEach(u => { try { u(); } catch {} });
      resolve();
    };

    const timer = setTimeout(done, 30_000);

    // blur 수신 → 창이 백그라운드로 이동 (캡처 도구가 활성화됨)
    unlisteners.push(await win.listen('tauri://blur', () => {
      hadBlur = true;
    }));

    // focus 수신 → 창이 포그라운드로 복귀 (캡처 완료 또는 취소)
    unlisteners.push(await win.listen('tauri://focus', () => {
      if (hadBlur) { clearTimeout(timer); done(); }
    }));
  });
}

/**
 * 클립보드 이미지를 읽어 아이콘 피커에 적용한다.
 * ① Tauri 네이티브 API (plugin-clipboard-manager)  — 권한 불필요, 안정적
 * ② Web Clipboard API (navigator.clipboard.read)   — 폴백
 */
async function _icpApplyClipboard() {
  let dataURL = null;

  // ── 1차: Tauri 네이티브 clipboard-manager ──────────────────
  try {
    // read_image → rid (Resource ID)
    const rid = await tInvoke('plugin:clipboard-manager|read_image');
    const [rgbaRaw, size] = await Promise.all([
      tInvoke('plugin:image|rgba', { rid }),
      tInvoke('plugin:image|size', { rid }),
    ]);
    // 리소스 해제 (백그라운드)
    tInvoke('plugin:resources|close', { rid }).catch(() => {});
    dataURL = _icpRgbaToDataURL(rgbaRaw, size.width, size.height);
  } catch (e) {
    console.warn('[icpCapture] 네이티브 클립보드 실패, Web API로 폴백:', e);
  }

  // ── 2차 폴백: Web Clipboard API ────────────────────────────
  if (!dataURL) {
    try {
      dataURL = await _icpReadClipboardWeb();
    } catch (e) {
      console.warn('[icpCapture] Web 클립보드도 실패:', e);
    }
  }

  if (dataURL) {
    _icpSetImage(dataURL, '📸 캡처 이미지');
    showToast('✅ 캡처 이미지를 가져왔어요');
  } else {
    showToast('📋 클립보드에 이미지가 없어요 — 다시 캡처해주세요');
  }
}

/**
 * RGBA 바이트 배열 → 64×64 center-crop PNG DataURL (Canvas 처리)
 * plugin:image|rgba 가 반환하는 ArrayBuffer / number[] 모두 처리
 */
function _icpRgbaToDataURL(rgbaRaw, width, height) {
  if (!width || !height) return null;

  // ArrayBuffer 또는 number[] → Uint8ClampedArray
  const bytes = (rgbaRaw instanceof ArrayBuffer)
    ? new Uint8ClampedArray(rgbaRaw)
    : new Uint8ClampedArray(rgbaRaw);

  // 전체 크기 캔버스에 RGBA 데이터 기록
  const tmp = document.createElement('canvas');
  tmp.width = width; tmp.height = height;
  tmp.getContext('2d').putImageData(new ImageData(bytes, width, height), 0, 0);

  // 중앙 정사각형 크롭 → 64×64 리사이즈
  const s   = Math.min(width, height);
  const out = document.createElement('canvas');
  out.width = out.height = 64;
  out.getContext('2d').drawImage(
    tmp,
    (width - s) / 2, (height - s) / 2, s, s,
    0, 0, 64, 64
  );
  return out.toDataURL('image/png', 0.88);
}

/**
 * Web Clipboard API 에서 이미지 Blob 을 읽어 64×64 DataURL 로 변환
 * navigator.clipboard.read() 사용 — WebView2 권한 필요
 */
async function _icpReadClipboardWeb() {
  const items = await navigator.clipboard.read();
  for (const clipItem of items) {
    for (const type of clipItem.types) {
      if (!type.startsWith('image/')) continue;
      const blob = await clipItem.getType(type);
      return await _icpBlobToDataURL(blob);
    }
  }
  return null;  // 클립보드에 이미지 없음
}

/**
 * Blob → 64×64 center-crop PNG DataURL (Promise 래퍼)
 */
function _icpBlobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const s   = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      canvas.getContext('2d').drawImage(
        img,
        (img.width - s) / 2, (img.height - s) / 2, s, s,
        0, 0, 64, 64
      );
      resolve(canvas.toDataURL('image/png', 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image load failed')); };
    img.src = url;
  });
}

/**
 * 아이콘 피커 UI 에 이미지 데이터URL 을 반영하는 공통 헬퍼
 */
export function _icpSetImage(dataURL, label) {
  _icpSelected = dataURL;
  _icpRenderPreview(dataURL);
  document.getElementById('icpGrid')
    ?.querySelectorAll('.icp-icon-btn')
    .forEach(b => b.classList.remove('icp-sel'));
  const sub = document.getElementById('icpHeaderSub');
  if (sub) sub.textContent = label || '🎨 커스텀 이미지';
}

/**
 * 클립보드 직접 읽기 (버튼 등에서 수동 호출용 — icpStartCapture 와 별개)
 * Tauri 네이티브 → Web API 폴백 동일하게 사용
 */
async function _icpReadClipboard() {
  await _icpApplyClipboard();
}

/* 파일 입력 처리 (공통 이미지 리사이즈) */
export function icpHandleFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 64; canvas.height = 64;
      const ctx2 = canvas.getContext('2d');
      const s  = Math.min(img.width, img.height);
      ctx2.drawImage(img, (img.width-s)/2, (img.height-s)/2, s, s, 0, 0, 64, 64);
      _icpSelected = canvas.toDataURL('image/png', 0.88);
      _icpRenderPreview(_icpSelected);
      document.getElementById('icpGrid').querySelectorAll('.icp-icon-btn').forEach(b=>b.classList.remove('icp-sel'));
      document.getElementById('icpHeaderSub').textContent = '📁 업로드 이미지';
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

/* ── 이름 수정 팝업 ── */
export function showRenamePopup(x, y) {
  const popup = document.getElementById('renamePopup');
  const input = document.getElementById('renameInput');
  input.value = sessionState._ctxItem?.lbl || '';
  // 화면 밖으로 나가지 않도록 보정
  const pw = 256, ph = 130;
  popup.style.left = Math.min(x, window.innerWidth  - pw - 8) + 'px';
  popup.style.top  = Math.min(y, window.innerHeight - ph - 8) + 'px';
  document.getElementById('renameOverlay').style.display = 'block';
  popup.style.display = 'block';
  requestAnimationFrame(() => { input.focus(); input.select(); });
}

export function closeRenamePopup() {
  document.getElementById('renameOverlay').style.display = 'none';
  document.getElementById('renamePopup').style.display   = 'none';
}

export function confirmRename() {
  const val = document.getElementById('renameInput').value.trim();
  closeRenamePopup();
  if (!val || !sessionState._ctxItem) return;
  const old = sessionState._ctxItem.lbl;
  sessionState._ctxItem.lbl = val;
  void refreshCategoryUi();
  showToast(`✏️ "${old}" → "${val}"`);
}

/* 파일 확장자 → 아이콘·태그 */
export function getFileStyle(name){
  const ext=(name.split('.').pop()||'').toUpperCase();
  const map={
    DOCX:'📝',DOC:'📝',HWP:'📝',HWPX:'📝',ODT:'📝',RTF:'📝',
    XLSX:'📊',XLS:'📊',CSV:'📊',ODS:'📊',
    PPTX:'📋',PPT:'📋',ODP:'📋',
    PDF:'📄',
    PNG:'🖼️',JPG:'🖼️',JPEG:'🖼️',GIF:'🖼️',WEBP:'🖼️',BMP:'🖼️',SVG:'🖼️',
    MP3:'🎵',WAV:'🎵',FLAC:'🎵',AAC:'🎵',OGG:'🎵',M4A:'🎵',
    MP4:'🎬',MKV:'🎬',AVI:'🎬',MOV:'🎬',WMV:'🎬',FLV:'🎬',
    ZIP:'🗜️',RAR:'🗜️','7Z':'🗜️',TAR:'🗜️',GZ:'🗜️',
    EXE:'⚙️',MSI:'⚙️',BAT:'⚙️',CMD:'⚙️',PS1:'⚙️',
    TXT:'📋',MD:'📋',LOG:'📋',
    JS:'💻',TS:'💻',PY:'💻',JAVA:'💻',CS:'💻',CPP:'💻',C:'💻',HTML:'💻',CSS:'💻',
  };
  const ic=map[ext]||'📄';
  const tag=ext||'파일';
  return {ic,tag};
}

/* ══════════════════════════════════════════
   카테고리 헤드 편집 팝업
══════════════════════════════════════════ */
const CEP_COLORS = [
  '#ffb3b3','#ffc998','#ffe08a','#a7f3c0','#93c5fd','#a5b4fc','#d8b4fe',
  '#f87171','#fb923c','#fbbf24','#34d399','#60a5fa','#818cf8','#c084fc',
  '#fda4af','#fdba74','#fde68a','#6ee7b7','#7dd3fc','#a78bfa','#e879f9',
];

var cepCatIdx = -1;
var cepSelectedIcon = '';
var cepSelectedColor = '';
var cepSelectedType = 'normal';
let _cepTabIdx = 0;
let _cepFilter = '';

function _cepRenderTab(tabIdx) {
  _cepTabIdx = tabIdx;
  const set = CAT_ICON_SETS[tabIdx];
  const grid = document.getElementById('cepIconGrid');
  if (!grid || !set) return;
  grid.innerHTML = '';
  const q = (_cepFilter || '').trim();
  const icons = _iconSetFilter(set, q);
  _layoutIconGrid(grid, 32, icons.length);
  if (!icons.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'grid-column:1/-1;padding:10px;text-align:center;font-size:11px;color:var(--text4)';
    empty.textContent = '검색 결과 없음';
    grid.appendChild(empty);
    return;
  }
  icons.forEach(ico => {
    const btn = document.createElement('button');
    btn.className = 'cep-icon-btn' + (ico === cepSelectedIcon ? ' cep-sel' : '');
    btn.title = parseSticker(ico)?.name || GOOGLE_BRAND_TITLES[ico] || ico;
    renderIcon(btn, ico, 18);
    btn.onclick = () => {
      cepSelectedIcon = ico;
      grid.querySelectorAll('.cep-icon-btn').forEach(b => b.classList.remove('cep-sel'));
      btn.classList.add('cep-sel');
      renderIcon(document.getElementById('cepPreviewIcon'), ico, 22);
    };
    grid.appendChild(btn);
  });
  document.getElementById('cepTabs')?.querySelectorAll('.cep-tab').forEach((t, i) => {
    t.classList.toggle('cep-tab-active', i === tabIdx);
  });
}

export function setCepType(type) {
  cepSelectedType = type;
  document.getElementById('cepTypeNormal').classList.toggle('cep-type-sel', type === 'normal');
  document.getElementById('cepTypeDrive').classList.toggle('cep-type-sel',  type === 'drive');
  document.getElementById('cepDriveRootWrap').classList.toggle('cep-drive-show', type === 'drive');
}

export function openCatEditPopup(e, catIdx) {
  cepCatIdx = catIdx;
  const cat = sessionState.CATS[catIdx];
  cepSelectedIcon  = normalizeIconMarker(cat.icon);
  cepSelectedColor = cat.color;

  // 아이콘 탭 피커
  _cepFilter = '';
  const searchEl = document.getElementById('cepIconSearch');
  if (searchEl) {
    searchEl.value = '';
    if (!searchEl._cepBound) {
      searchEl._cepBound = true;
      searchEl.addEventListener('input', () => {
        _cepFilter = searchEl.value;
        _cepRenderTab(_cepTabIdx);
      });
    }
  }
  const tabsEl = document.getElementById('cepTabs');
  if (tabsEl && !tabsEl.children.length) {
    CAT_ICON_SETS.forEach((set, i) => {
      const t = document.createElement('button');
      t.className = 'cep-tab';
      t.textContent = set.label;
      t.onclick = () => _cepRenderTab(i);
      tabsEl.appendChild(t);
    });
  }
  let startTab = 0;
  if (cepSelectedIcon) {
    CAT_ICON_SETS.forEach((set, i) => {
      if (set.icons.includes(cepSelectedIcon)) startTab = i;
    });
  }
  _cepRenderTab(startTab);
  requestAnimationFrame(() => {
    const grid = document.getElementById('cepIconGrid');
    const set = CAT_ICON_SETS[_cepTabIdx];
    if (grid && set) {
      const icons = _iconSetFilter(set, (_cepFilter || '').trim());
      _layoutIconGrid(grid, 32, icons.length);
    }
  });

  // 색상 팔레트
  const colorRow = document.getElementById('cepColorRow');
  colorRow.innerHTML = '';
  CEP_COLORS.forEach(col => {
    const sw = document.createElement('div');
    sw.className = 'cep-color-swatch' + (col === cat.color ? ' cep-color-sel' : '');
    sw.style.background = col;
    sw.title = col;
    sw.onclick = () => {
      cepSelectedColor = col;
      colorRow.querySelectorAll('.cep-color-swatch').forEach(s => s.classList.remove('cep-color-sel'));
      sw.classList.add('cep-color-sel');
      document.getElementById('cepPreviewIcon').style.background = col + '55';
    };
    colorRow.appendChild(sw);
  });

  // 이름·부제목 세팅
  renderIcon(document.getElementById('cepPreviewIcon'), cat.icon, 22);
  document.getElementById('cepPreviewIcon').style.background = cat.color + '55';
  document.getElementById('cepNameInput').value = cat.name;
  document.getElementById('cepSubInput').value  = cat.sub || '';

  // 타입 토글 초기화
  setCepType(cat.type || 'normal');
  document.getElementById('cepDriveRootInput').value = cat.driveRootId || '';

  // 오버레이 열기 (위치 계산 불필요 — 가운데 정렬)
  document.getElementById('catEditPopup').classList.add('cep-open');
  setTimeout(() => document.getElementById('cepNameInput').focus(), 80);
}

export function closeCatEditPopup() {
  document.getElementById('catEditPopup').classList.remove('cep-open');
}

export function saveCatEditPopup() {
  if (cepCatIdx < 0) return;
  const name = document.getElementById('cepNameInput').value.trim();
  if (!name) return;
  const newType        = cepSelectedType;
  const newDriveRootId = driveFolderId(document.getElementById('cepDriveRootInput').value);
  if (newDriveRootId === null) { showToast('Drive 폴더 URL이나 ID를 확인하세요.'); return; }
  // 변경 전 값 캡처
  const oldColor       = sessionState.CATS[cepCatIdx].color;
  const oldType        = sessionState.CATS[cepCatIdx].type;
  const oldDriveRootId = sessionState.CATS[cepCatIdx].driveRootId || '';

  sessionState.CATS[cepCatIdx].icon        = normalizeIconMarker(cepSelectedIcon);
  sessionState.CATS[cepCatIdx].name        = name;
  sessionState.CATS[cepCatIdx].sub         = document.getElementById('cepSubInput').value.trim();
  sessionState.CATS[cepCatIdx].color       = cepSelectedColor;
  sessionState.CATS[cepCatIdx].tc          = darkenColor(cepSelectedColor);
  sessionState.CATS[cepCatIdx].type        = newType;
  sessionState.CATS[cepCatIdx].driveRootId = newDriveRootId;

  // 타입이나 루트 폴더가 바뀌었으면 _driveNav 초기화 (새 루트로 재탐색)
  if (newType === 'drive' && (oldType !== 'drive' || oldDriveRootId !== newDriveRootId || oldColor !== cepSelectedColor)) {
    delete _driveNav[sessionState.CATS[cepCatIdx]._widgetId || oldColor];
  }

  void refreshCategoryUi();
  closeCatEditPopup();
  showToast('✅ 카테고리 수정됨');
}
