import {GEMINI_MODELS, modelInfo, nextReset, usageFor, setUsed, quotaWarning} from './gemini-usage.js';

const fmt = n => n.toLocaleString('ko-KR');
const resetTime = timestamp => new Date(timestamp).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false});
const bindings = new Map();
let timer;

function update(select, panel) {
  const m = usageFor(select.value);
  const remaining = fmt(m.remaining);
  panel.dataset.remaining = String(m.remaining);
  panel.querySelector('strong').textContent = '약 ' + remaining + '회 남음';
  panel.querySelector('small').textContent = '일 ' + fmt(m.daily) + '회 · 분당 ' + m.rpm + '회 / 입력 ' + fmt(m.tpm) + '토큰';
  panel.querySelector('progress').max = m.daily;
  panel.querySelector('progress').value = m.remaining;
  panel.querySelector('span').textContent = (m.temporary ? '이번 실행' : '이 앱') + ' 기준 · ' + resetTime(nextReset()) + ' 초기화 ' + quotaWarning(m.id, select.id==='planModel');
  select.title = m.label + ' · 예상 잔여 ' + remaining + '회';
}

function refresh() {
  for (const [select,panel] of bindings) update(select,panel);
  clearTimeout(timer);
  timer = setTimeout(refresh, Math.max(1000, nextReset() - Date.now() + 100));
}

export function bindModelControl(select, selected, panel, planner=false) {
  const models = GEMINI_MODELS.filter(m => !planner || m.planner);
  select.replaceChildren(...models.map(m => new Option(m.label + (m.planner ? '' : ' · 대화 전용'), m.id)));
  select.value = modelInfo(selected,planner).id;
  if (!bindings.size) {
    window.addEventListener('gemini-usage',refresh);
    window.addEventListener('focus',refresh);
  }
  if (!bindings.has(select)) {
    bindings.set(select,panel);
    select.addEventListener('change',()=>update(select,panel));
  }
  refresh();
}

export function bindUsageCorrection(select,input,button) {
  const init = () => {
    const m = usageFor(select.value);
    input.max = String(m.daily);
    input.value = '';
    input.placeholder = fmt(m.used) + '회';
    input.setCustomValidity('');
    button.textContent = '적용';
  };
  init();
  select.onchange = init;
  input.oninput = () => {input.setCustomValidity('');button.textContent='적용';};
  button.onclick = () => {
    if (!setUsed(select.value,input.valueAsNumber)) {
      input.setCustomValidity('0부터 ' + fmt(Number(input.max)) + ' 사이의 정수를 입력하세요.');
      input.reportValidity();
      return;
    }
    init();
    button.textContent = '적용됨';
  };
}
