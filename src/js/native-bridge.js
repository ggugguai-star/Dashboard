
/* ── Tauri invoke / listen 단축 래퍼 ── */
export const tInvoke = (cmd, args, opts) => window.__TAURI__.core.invoke(cmd, args, opts);
export const tListen = (evt, cb)         => window.__TAURI__.event.listen(evt, cb);
/** Tauri v2 dialog — options 를 { options } 로 감싸야 함 */
export const tDialogOpen = (options = {}) => tInvoke('plugin:dialog|open', { options });
export const tDialogSave = (options = {}) => tInvoke('plugin:dialog|save', { options });

/* ── plugin-shell: URL / 파일 / 앱 열기 ── */
export async function openPath(url) {
  try   { return await tInvoke('plugin:shell|open', { path: url }); }
  catch (e) { return { error: e?.message || String(e) || '기본 연결 프로그램을 확인하세요.' }; }
}

export async function openExternalUrl(url) {
  const r = await openPath(url);
  if (r?.error) window.open(url, '_blank', 'noopener');
}

function isWebUrl(p) {
  return /^https?:\/\//i.test(p) || /^mailto:/i.test(p) || /^tel:/i.test(p);
}

/** 카테고리 항목(로컬 경로·URL) — 탐색기/기본 앱으로 열기 */
export async function openItemPath(item) {
  if (!item?.path) return { error: 'no path' };
  let p = String(item.path).trim();
  if (isWebUrl(p)) return openPath(p);
  if (/^file:\/\//i.test(p)) {
    try {
      p = decodeURIComponent(p.replace(/^file:\/\/\/?/i, ''));
    } catch {}
  }
  if (/\.pptx?$/i.test(p)) {
    try {
      if (await tInvoke('try_open_presentation',{path:p})) return;
    } catch (e) { return {error:String(e)}; }
  }
  return openPath(p);
}
