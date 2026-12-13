// AI Studio free tier, checked 2026-12-13. These are estimates, not entitlements.
// Only the public model IDs below may become part of a request URL.
export const GEMINI_MODELS = [
  ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite', 500, 15],
  ['gemini-4-hydrogen', 'Gemini 4 Hydrogen', 20, 5],
  ['gemini-3.1-flash-lite', 'Gemini 3.1 Flash-Lite', 500, 15],
  ['gemini-3.8-flash', 'Gemini 3.8 Flash', 20, 5],
  ['gemini-3.6-flash', 'Gemini 3.6 Flash', 20, 5],
  ['gemini-3-flash-preview', 'Gemini 3 Flash Preview', 20, 5],
].map(([id,label,daily,rpm,tpm=250000,planner=true]) => ({id,label,daily,rpm,tpm,planner}));
export const DEFAULT_GEMINI_MODEL = GEMINI_MODELS[0].id;
export function modelInfo(id, planner=false) {
  return GEMINI_MODELS.find(m => m.id === id && (!planner || m.planner)) || GEMINI_MODELS[0];
}

const zone = 'America/Los_Angeles';
const dateFormat = new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
export const quotaDay = (now = Date.now()) => dateFormat.format(now);
export function nextReset(now = Date.now()) {
  // Midnight in California is 07:00 or 08:00 UTC, including the DST transition weekends.
  const d = quotaDay(now);
  const atSeven = Date.parse(d + 'T07:00:00Z') + 86400000;
  return quotaDay(atSeven) === d ? atSeven + 3600000 : atSeven;
}

const memory = new Map();
function readDay(model, now) {
  const day = quotaDay(now);
  const key = 'gemini.daily.v1.' + model.id;
  let rec;
  try { rec = JSON.parse(globalThis.localStorage.getItem(key)); } catch { /* Session-only when storage is unavailable. */ }
  rec = memory.get(key) || rec;
  const used = rec?.day === day && Number.isSafeInteger(rec.used) && rec.used >= 0 ? rec.used : 0;
  return {day,key,used,temporary:memory.has(key)};
}

export function usageFor(id, now = Date.now()) {
  const model = modelInfo(id);
  const {used,temporary} = readDay(model,now);
  return {...model,used,remaining:Math.max(0,model.daily-used),temporary};
}

export function setUsed(id, used, now=Date.now()) {
  const model = modelInfo(id);
  if (model.id !== id) return false;
  if (!Number.isSafeInteger(used) || used < 0 || used > model.daily) return false;
  const {key,day} = readDay(model,now);
  const value = {day,used};
  try {
    globalThis.localStorage.setItem(key, JSON.stringify(value));
    memory.delete(key);
  } catch { memory.set(key,value); }
  globalThis.window?.dispatchEvent?.(new Event('gemini-usage'));
  return true;
}

// An HTTP 200 consumes a request even if the response is interrupted afterwards.
export function accountForResponse(id, status, errorText='', now=Date.now()) {
  if (modelInfo(id).id !== id) return;
  const {used,daily} = usageFor(id,now);
  if (status >= 200 && status < 300) setUsed(id, Math.min(daily,used+1), now);
  if (status === 429 && /requests?perday|requests_per_day/i.test(errorText)) setUsed(id,daily,now);
}

export function sensitive(text) {
  return /(?:\d{6}[- ]?[1-8]\d{6}|01[016789][- ]?\d{3,4}[- ]?\d{4}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|개인정보|대외비|비공개|내부용|학생부|생활기록|주민번호|주민등록|학생\s*(?:명단|이름|성명|기록|상담|정보|성적)|학번|학부모\s*연락처|성적표|성적\s*처리|계좌번호|학교\s*내부|비밀번호|AIza[\w-]{20,}|-----BEGIN .*PRIVATE KEY-----)/i.test(text);
}

export function quotaWarning(id, planner=false) {
  const u=usageFor(id);
  const level=[100,90,80].find(n=>u.used*100>=n*u.daily);
  if(!level)return '';
  const candidate=GEMINI_MODELS.filter(m=>m.id!==id && (!planner||m.planner) && usageFor(m.id).remaining>0).sort((a,b)=>usageFor(b.id).remaining-usageFor(a.id).remaining)[0];
  return '일일 한도 '+level+'% 도달'+(candidate?' · 대안 '+candidate.label:' · AI Studio를 확인하세요.');
}
