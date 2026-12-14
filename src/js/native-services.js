import { flushSaveState } from "../store.js";
import { dashboardActions, sessionState } from "./session.js";
import { tDialogOpen, tInvoke, tListen } from "./native-bridge.js";
import { GoogleClientError, chooseGoogleClient, loadGoogleClient, newOAuthState } from "./google-client.js";
import { exchangeCodeForTokens, exchangePhotosCode, getAuthUrl, getValidAccessToken } from "../google-api.js";
import { clearTokens } from "../token-store.js";
import { showToast } from "./ui-utils.js";

/* ── plugin-process: 앱 완전 종료 (트레이 메뉴 "종료"에서 호출) ── */
export async function quitApp() {
  try {
    await flushSaveState(sessionState._widgetGridState);
    await tInvoke('plugin:process|exit', { code: 0 });
  } catch { showToast('저장을 마치지 못했어요. 저장 공간을 확인하세요.'); }
}

/* ── 창 트레이로 숨기기 (바탕화면 보기) ── */
export async function hideToTray() {
  try { await window.__TAURI__.window.getCurrentWindow().hide(); }
  catch (e) { console.error('[hideToTray]', e); }
}

export async function showDesktopPeek() {
  const first = !localStorage.getItem('desktopPeekHintSeen');
  await hideToTray();
  showToast(
    first
      ? '바탕화면이 보여요. 파일을 옮긴 뒤 작업 표시줄 트레이의 대시보드 아이콘을 누르면 다시 열려요.'
      : '트레이 아이콘을 누르면 대시보드가 다시 열려요.',
    first ? 6500 : 3200,
  );
  if (first) localStorage.setItem('desktopPeekHintSeen', '1');
}

/* ── plugin-dialog: 폴더 선택 다이얼로그 ── */
export async function selectDownloadFolder() {
  try {
    const picked = await tDialogOpen({ multiple: false, directory: true, title: '다운로드 폴더 선택' });
    if (!picked) return null;
    return Array.isArray(picked) ? picked[0] : picked;
  } catch { return null; }
}

/* ── Electron 호환 심 — 파일 경로 / stat ── */
function getFilePath(f) { return f?.path || ''; }
export async function statPath(p) {
  if (!p) return { isDir: false };
  try {
    const info = await tInvoke('plugin:fs|stat', { path: p });
    if (info && typeof info.isDirectory === 'boolean') return { isDir: info.isDirectory };
  } catch {}
  const name = String(p).split(/[\\/]/).pop();
  return { isDir: !name.includes('.') || p.endsWith('\\') || p.endsWith('/') };
}

/* ── 창 포커스 (알람 팝업 등에서 호출) ─────────────────────────
 * 숨겨져 있으면 표시 → 임시 최상단
 * ────────────────────────────────────────────────────────────── */
export async function focusWindow() {
  try {
    const w = window.__TAURI__.window.getCurrentWindow();
    await w.show();
    await w.unminimize();
    await w.setAlwaysOnTop(true);
    await w.setFocus();
    setTimeout(() => w.setAlwaysOnTop(false).catch(() => {}), 5000);
  } catch (e) { console.error('[focusWindow]', e); }
}

/* ── plugin-autostart ── */
export async function getLoginItem() {
  try   { return { openAtLogin: await tInvoke('plugin:autostart|is_enabled') }; }
  catch (e) { throw new Error('Windows 시작 설정을 읽지 못했습니다', { cause: e }); }
}
export async function setLoginItem(enabled) {
  try   { await tInvoke(enabled ? 'plugin:autostart|enable' : 'plugin:autostart|disable'); }
  catch (e) { throw new Error('Windows 시작 설정을 바꾸지 못했습니다', { cause: e }); }
}

/* ── plugin-app: 앱 버전 ── */
export async function getAppVersion() {
  try { return await tInvoke('plugin:app|version'); } catch { return ''; }
}

const UPDATE_ATTEMPT_KEY = 'dashboardLastUpdateAttempt';
const UPDATE_ATTEMPT_AT_KEY = 'dashboardLastUpdateAttemptAt';
const UPDATE_LOOP_COOLDOWN_MS = 60 * 60 * 1000;

function parseVersionParts(v) {
  return String(v || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
}

function compareVersions(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function normalizeVersionLabel(v) {
  return String(v || '').replace(/^v/i, '').trim();
}

/* ── 인증 상태 확인 (keyring + access_token 유효성) ── */
export async function getAuthStatus() {
  try {
    const token = await getValidAccessToken();
    return { authenticated: !!token };
  } catch (e) {
    console.warn('[Auth] getAuthStatus:', e);
    return { authenticated: false };
  }
}

/* ── Google 연결 해제 ── */
export async function googleDisconnect() { await clearTokens(); }

/* ── onAuthUpdate 콜백 (설정 패널 상태 로그) ── */
let _authUpdateCallback = null;
let authPending = false;
export function onAuthUpdate(cb) {
  _authUpdateCallback = cb;
  const button = document.getElementById('googleClientChoose');
  if (button) button.onclick = async () => {
    if (authPending) return;
    authPending = true;
    try {
      await chooseGoogleClient();
      showToast('Google 설정을 저장했어요. Google 계정으로 로그인해 주세요.');
    } catch (error) {
      showToast(error instanceof GoogleClientError ? error.message : 'Google 설정 파일을 확인해 주세요.');
    } finally { authPending = false; }
  };
}

// One native loopback server and one pair of event listeners serve both consent flows.
async function browserCode(client, {photos, signal, onOpen}) {
  const listeners = [];
  let timer, finish;
  const cancel = () => finish(null);
  try {
    const state = newOAuthState();
    const callback = new Promise(resolve => { finish = resolve; });
    signal?.addEventListener('abort', cancel, {once:true});
    listeners.push(await tListen('auth-code', evt => finish(evt.payload)));
    listeners.push(await tListen('auth-code-error', cancel));
    signal?.throwIfAborted();
    await tInvoke('start_oauth', {state});
    signal?.throwIfAborted();
    await tInvoke('plugin:shell|open', {path: getAuthUrl(client, state, photos)});
    onOpen?.();
    timer = setTimeout(cancel, 125000);
    return await callback;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    for (const off of listeners) {
      try { await off(); } catch { console.warn('[OAuth] 콜백 정리를 완료하지 못했습니다.'); }
    }
  }
}

export async function authorizePhotos(email, signal, onStatus) {
  if (authPending) throw new GoogleClientError('이미 Google 연결을 진행하고 있어요.');
  authPending = true;
  try {
    const client = await loadGoogleClient();
    if (!client) throw new GoogleClientError('설정 → Google에서 데스크톱 앱용 OAuth 파일을 먼저 등록해 주세요.');
    const verifier = newOAuthState();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    const code = await browserCode(client, {photos:{email,challenge}, signal,
      onOpen:() => onStatus('브라우저에서 Google 포토 사진 선택 권한을 허용해 주세요.')});
    signal.throwIfAborted();
    if (!code) throw new GoogleClientError('Google 포토 연결이 취소되었거나 인증 시간이 지났어요.');
    return await exchangePhotosCode(code,client,verifier,email,AbortSignal.any([signal,AbortSignal.timeout(30000)]));
  } catch (error) {
    if (signal.aborted) throw new DOMException('사진 선택을 취소했어요.', 'AbortError');
    if (error instanceof GoogleClientError) throw error;
    throw new GoogleClientError('Google 포토 인증을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.');
  } finally { authPending = false; }
}

export async function googleAuthStart() {
  if (authPending) return {success: false, error: '이미 Google 연결을 진행하고 있어요.'};
  authPending = true;
  try {
    const client = await loadGoogleClient() || await chooseGoogleClient();
    const code = await browserCode(client, {
      onOpen:() => _authUpdateCallback?.('브라우저에서 Google 계정을 선택해 주세요.'),
    });
    if (!code) throw Error('No authorization code');
    _authUpdateCallback?.('Google 계정 연결을 확인하고 있어요.');
    const result = await exchangeCodeForTokens(code, client);
    _authUpdateCallback?.(result.success ? '✅ Google 연결 성공!' : result.error);
    return result;
  } catch (error) {
    const message = error instanceof GoogleClientError ? error.message : 'Google 로그인을 완료하지 못했어요. 다시 시도해 주세요.';
    _authUpdateCallback?.(message);
    return {success: false, error: message};
  } finally { authPending = false; }
}

/* Tauri v2: check → download (서명 검증 포함) → 저장 → install. */
let _updateStatusCallback = null;
let _pendingUpdateRid = null;
let _downloadedBytesRid = null;

export function mapDownloadOverlayPercent(raw) {
  return Math.max(4, Math.min(82, Math.round(raw * 0.82)));
}

export function setUpdateOverlayProgress(percent, sub) {
  const overlay = document.getElementById('updateOverlay');
  const fill = document.getElementById('uoProgressFill');
  const pctEl = document.getElementById('uoPercent');
  const subEl = document.getElementById('uoSub');
  const bar = document.getElementById('uoProgressBar');
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  if (overlay) overlay.classList.add('uo-show');
  if (fill) fill.style.width = `${pct}%`;
  if (pctEl) pctEl.textContent = `${pct}%`;
  if (subEl && sub) subEl.textContent = sub;
  if (bar) {
    bar.setAttribute('aria-valuenow', String(pct));
    bar.setAttribute('aria-valuetext', `${pct}%`);
  }
  document.getElementById('updateBanner')?.classList.remove('ub-show');
}

export function hideUpdateOverlay() {
  document.getElementById('updateOverlay')?.classList.remove('uo-show');
}

export function onUpdateStatus(cb) { _updateStatusCallback = cb; }
function _emitUpdateStatus(info) { _updateStatusCallback?.(info); }

function clearUpdateAttempt() {
  localStorage.removeItem(UPDATE_ATTEMPT_KEY);
  localStorage.removeItem(UPDATE_ATTEMPT_AT_KEY);
}

function isResourceId(rid) {
  return Number.isInteger(rid) && rid >= 0 && rid <= 0xffffffff;
}

async function closeUpdateResource(rid) {
  if (!isResourceId(rid)) return;
  try { await tInvoke('plugin:resources|close', { rid }); }
  catch { console.warn('[Updater] 업데이트 리소스를 해제하지 못했습니다.'); }
}

function hasUnsavedDraft() {
  if (dashboardActions.hasPendingTodo?.() || dashboardActions.weekplanDraftDate?.()) return true;
  const settings = document.getElementById('settingsOverlay');
  if (settings?.hasAttribute('aria-busy')) return true;
  if (settings?.classList.contains('sp-open')) {
    const folder = document.getElementById('spWeeklyId');
    const saved = sessionState._widgetGridState?.settings?.windowTransparency ?? 0;
    if (folder.value !== folder.defaultValue || sessionState.spScale !== sessionState.savedScale ||
        document.getElementById('spTransparencySlider').valueAsNumber !== saved) return true;
  }
  return !!document.querySelector(
    'dialog[open], .evd-open, .cep-open, .amp-open, #widgetSourceDialog.open, .widget-grid-editing, '
    + '[contenteditable="true"], .gem-attach-chip, [id^="gemInput_"]:disabled',
  )
    || !!document.getElementById('renamePopup')?.getClientRects().length
      || !!document.getElementById('icpPopup')?.getClientRects().length
    || [...document.querySelectorAll('.note-input, .link-input-row input, [id^="todoInput_"], [id^="gemInput_"]')].some(el => el.value?.trim());
}

function updateFailure(error, phase) {
  const message = String(error?.message ?? error);
  if (phase === 'draft') {
    const day = dashboardActions.weekplanDraftDate?.();
    if (day) return {code:'draft',message:'주간 계획표 '+day+'의 할 일을 추가하거나 입력을 지운 뒤 업데이트를 다시 확인해 주세요.'};
    return {code: 'draft', message: '작성 중인 내용을 저장하고 설정에서 업데이트를 다시 확인해 주세요.'};
  }
  if (phase === 'saving') {
    return {code: 'save', message: '대시보드를 저장할 수 없어 설치를 중단했어요. 저장 공간과 폴더 권한을 확인해 주세요.'};
  }
  if (phase === 'restarting') {
    return {code: 'restart', message: '설치 후 자동으로 다시 시작하지 못했어요. 앱을 종료한 뒤 다시 열어 주세요.'};
  }
  if (phase === 'installing') {
    return {message: '업데이트를 설치하지 못했어요. 잠시 후 다시 시도해 주세요.'};
  }
  if (phase === 'checking') {
    return {message: 'GitHub에서 업데이트 정보를 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.'};
  }
  if (/signature|different key|public key|pubkey|verify|minisign/i.test(message)) {
    return {message: '업데이트 서명을 확인할 수 없어 설치를 중단했어요. 공식 배포 페이지를 확인해 주세요.'};
  }
  return {message: 'GitHub에서 설치 파일을 받지 못했어요. 연결을 확인하고 다시 시도해 주세요.'};
}

export async function checkForUpdates() {
  if (sessionState._ubState !== 'none') return;
  sessionState._ubState = 'checking';
  let result;
  try {
    _emitUpdateStatus({type: 'checking'});
    const metadata = await tInvoke('plugin:updater|check', { timeout: 15000 });
    if (metadata === null) {
      clearUpdateAttempt();
      result = {type: 'not-available'};
      return;
    }
    _pendingUpdateRid = metadata.rid;
    const currentVersion = normalizeVersionLabel(metadata.currentVersion || await getAppVersion());
    const targetVersion = normalizeVersionLabel(metadata.version);
    if (!isResourceId(_pendingUpdateRid) || !currentVersion || !targetVersion) {
      throw Error('Invalid updater metadata');
    }
    if (compareVersions(currentVersion, targetVersion) >= 0) {
      clearUpdateAttempt();
      result = {type: 'not-available'};
      return;
    }

    const lastAttempt = localStorage.getItem(UPDATE_ATTEMPT_KEY);
    const elapsed = Date.now() - Number(localStorage.getItem(UPDATE_ATTEMPT_AT_KEY));
    if (lastAttempt === targetVersion && elapsed >= 0 && elapsed < UPDATE_LOOP_COOLDOWN_MS) {
      const retryMin = Math.ceil((UPDATE_LOOP_COOLDOWN_MS - elapsed) / 60000);
      result = {
        type: 'error', code: 'update-loop',
        message: `v${targetVersion} 설치가 완료되지 않았어요. ${retryMin}분 후 다시 확인해 주세요.`,
      };
      return;
    }

    if (hasUnsavedDraft()) {
      result = {type: 'error', ...updateFailure(null, 'draft')};
      return;
    }
    sessionState._pendingUpdateVersion = targetVersion;
    sessionState._ubState = 'downloading';
    _emitUpdateStatus({type: 'available', version: targetVersion});
    _downloadedBytesRid = await downloadUpdate(metadata);
    if (!isResourceId(_downloadedBytesRid)) throw Error('Missing downloaded bytes');

    sessionState._ubState = 'downloaded';
    _emitUpdateStatus({type: 'downloaded', version: targetVersion});
    await installUpdate();
    result = {type: 'installed'};
  } catch (error) {
    const phase = sessionState._ubState;
    if (phase === 'installing' || phase === 'saving') {
      try { clearUpdateAttempt(); } catch { console.warn('[Updater] 업데이트 기록 초기화 실패'); }
    }
    result = {type: 'error', ...updateFailure(error, phase)};
  } finally {
    await closeUpdateResource(_downloadedBytesRid);
    await closeUpdateResource(_pendingUpdateRid);
    _pendingUpdateRid = _downloadedBytesRid = null;
    sessionState._pendingUpdateVersion = '';
    sessionState._updateInstallStarted = false;
    sessionState._ubState = 'none';
    _emitUpdateStatus(result);
  }
}

async function downloadUpdate(metadata) {
  const channel = new window.__TAURI__.core.Channel();
  let totalBytes = 0;
  let loadedBytes = 0;
  let lastPercent = -1;
  channel.onmessage = ({event, data}) => {
    if (event === 'Started') {
      totalBytes = data?.contentLength || 0;
    } else if (event === 'Progress') {
      loadedBytes += data?.chunkLength || 0;
      const percent = totalBytes > 0 ? Math.min(99, Math.round(loadedBytes * 100 / totalBytes)) : 0;
      if (lastPercent === percent) return;
      lastPercent = percent;
      _emitUpdateStatus({type: 'progress', percent, version: metadata.version});
    } else if (event === 'Finished') {
      // Finished precedes signature verification. Only the IPC result supplies verified bytes.
      _emitUpdateStatus({type: 'verifying'});
    }
  };
  try {
    return await tInvoke('plugin:updater|download', {onEvent: channel, rid: metadata.rid, timeout: 180000});
  } finally {
    channel.onmessage = () => {};
  }
}

export function beginInstallUpdate() {
  return installUpdate();
}

export async function installUpdate() {
  if (sessionState._ubState !== 'downloaded' || sessionState._updateInstallStarted) return;
  sessionState._updateInstallStarted = true;
  sessionState._ubState = 'draft';
  if (hasUnsavedDraft()) throw Error('Editing in progress');
  sessionState._ubState = 'saving';
  setUpdateOverlayProgress(86, '대시보드를 저장하고 있어요');
  const state = sessionState._widgetGridState;
  if (!state) throw Error('Dashboard not ready');
  const snapshot = JSON.stringify(state);
  await flushSaveState(state);
  if (hasUnsavedDraft() || JSON.stringify(sessionState._widgetGridState) !== snapshot) {
    sessionState._ubState = 'draft';
    throw Error('Dashboard changed during save');
  }
  localStorage.setItem(UPDATE_ATTEMPT_AT_KEY, String(Date.now()));
  localStorage.setItem(UPDATE_ATTEMPT_KEY, sessionState._pendingUpdateVersion);
  sessionState._ubState = 'installing';
  setUpdateOverlayProgress(95, '새 버전을 설치하고 있어요');
  await tInvoke('plugin:updater|install', {
    updateRid: _pendingUpdateRid,
    bytesRid: _downloadedBytesRid,
  });
  // Windows exits in the installer. Other platforms may return and require a restart.
  _downloadedBytesRid = null;
  sessionState._ubState = 'restarting';
  setUpdateOverlayProgress(100, '다시 시작하고 있어요');
  await tInvoke('plugin:process|restart');
}
