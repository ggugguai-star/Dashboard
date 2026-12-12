
/* 유틸 */
export function lightenColor(hex){
  const r=Math.min(255,parseInt(hex.slice(1,3),16)+70),
        g=Math.min(255,parseInt(hex.slice(3,5),16)+70),
        b=Math.min(255,parseInt(hex.slice(5,7),16)+70);
  return `rgb(${r},${g},${b})`;
}
export function darkenColor(hex){
  const r=Math.max(0,parseInt(hex.slice(1,3),16)-80),
        g=Math.max(0,parseInt(hex.slice(3,5),16)-80),
        b=Math.max(0,parseInt(hex.slice(5,7),16)-80);
  return `rgb(${r},${g},${b})`;
}

export function _p2(n){ return String(n).padStart(2,'0'); }

export function _escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
export const p = n => String(n).padStart(2,'0');

/* quitApp 은 브리지 블록(상단)에서 정의됨 — 여기서 중복 정의 제거 */

/* 토스트 */
var toastTimer;
export function showToast(msg, duration){
  const t=document.getElementById('toast'); t.textContent=msg;
  t.classList.add('show'); clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>t.classList.remove('show'), duration||2200);
}

/* 유틸 */
export function hexRgba(hex,a){
  const r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16);
  return `rgba(${r},${g},${b},${a})`;
}
