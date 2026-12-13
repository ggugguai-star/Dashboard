import { extractPlan } from './planner.js';
import { bindModelControl } from './gemini-controls.js';

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('class','ui-ico');
  svg.setAttribute('aria-hidden','true');
  const use = document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','./ui-icons.svg#'+name);
  svg.append(use);
  return svg;
}

export function bindDesktop(actions) {
  const el = id => document.getElementById(id);
  const welcome = el('firstSteps');
  el('startNow').onclick = () => welcome.close();
  el('startSettings').onclick = () => { welcome.close(); actions.settings(); };
  el('quickSettings').onclick = actions.settings;
  el('quickAdd').onclick = actions.add;
  const finder = el('finder');
  const input = el('query');
  const list = el('matches');
  let selected = 0;
  function select(index) {
    const rows = Array.from(list.children);
    if (!rows.length) return;
    selected = (index + rows.length) % rows.length;
    rows.forEach((r,i) => r.classList.toggle('selected', selected === i));
    rows[selected].scrollIntoView({block:'nearest'});
  }
  function results() {
    const terms = input.value.trim().toLocaleLowerCase().split(/\s+/);
    const items = actions.entries().filter(row =>
      terms.every(term => (row.title+' '+row.detail).toLocaleLowerCase().includes(term))).slice(0,40);
    list.replaceChildren();
    for (const row of items) {
      const button = document.createElement('button');
      const detail = document.createElement('small');
      detail.textContent = row.detail;
      button.append(icon(row.icon), document.createTextNode(row.title), detail);
      button.onclick = () => { finder.close(); row.run(); };
      list.append(button);
    }
    if (!items.length) list.textContent = '일치하는 항목이 없어요. 다른 이름으로 찾아보세요.';
    select(0);
  }
  el('quickFind').onclick = () => {
    finder.showModal(); input.value = ''; input.focus(); results();
  };
  input.oninput = results;
  input.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') list.children[selected]?.click();
    if (['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault(); select(selected + (e.key === 'ArrowDown' ? 1 : -1));
    }
  };
  document.addEventListener('keydown', e => {
    if (e.isComposing || document.querySelector('dialog[open]')) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); el('quickFind').click(); }
  });
  const plan = el('planner');
  const submit = el('planSubmit');
  const status = el('planStatus');
  const drafts = el('drafts');
  const model = el('planModel');
  const pref = 'gemini.plan.model';
  model.onchange = () => {
    localStorage.setItem(pref,model.value);
    drafts.replaceChildren();
    status.textContent = '';
  };
  let controller;
  el('quickPlan').onclick = () => {
    const saved=localStorage.getItem(pref);
    bindModelControl(model,saved || actions.model(),el('planQuota'),true);
    if(saved && saved!==model.value) localStorage.setItem(pref,model.value);
    model.disabled = false;
    plan.showModal();
    const active = Boolean(actions.key());
    submit.textContent = active ? '초안 만들기' : 'Gemini 키 설정';
    if (!drafts.childElementCount) status.textContent = active ? '' : '처음 한 번만 AI Studio의 무료 등급 프로젝트 키를 등록하세요.';
  };
  el('planLimit').onclick = actions.limits;
  plan.onclose = () => { controller?.abort(); controller = null; el('planText').readOnly = false; };
  el('planText').oninput = () => { drafts.replaceChildren(); status.textContent = ''; };
  submit.onclick = async () => {
    if (controller) { controller.abort(); return; }
    if (!actions.key()) { plan.close(); actions.setup(); return; }
    const run = new AbortController();
    controller = run;
    submit.textContent = '중지';
    drafts.replaceChildren();
    el('planText').readOnly = true;
    model.disabled = true;
    status.textContent = '메모를 정리하고 있어요…';
    const result = await extractPlan({apiKey:actions.key(), model:model.value, text:el('planText').value, signal:run.signal});
    if (controller !== run) return;
    el('planText').readOnly = false;
    model.disabled = false;
    controller = null;
    submit.textContent = '초안 만들기';
    status.textContent = result.error || (result.aborted ? '요청을 중지했어요.' : result.items.length ?
      '날짜와 내용을 확인하고 원하는 항목을 하나씩 열어 저장하세요.' : '일정이나 할 일을 찾지 못했어요.');
    for (const draft of result.items || []) {
      const row = document.createElement('button');
      const title = document.createElement('strong');
      const meta = document.createElement('small');
      title.textContent = draft.title;
      meta.textContent = [draft.kind === 'event' ? '일정' : '할 일',draft.date || '날짜 미정',draft.time,draft.location].filter(Boolean).join(' · ');
      row.append(title,meta,icon('arrow-up-right'));
      row.onclick = () => {
        plan.close();
        actions.review(draft);
      };
      drafts.append(row);
    }
  };
  for (const dialog of [finder,plan,welcome]) {
    dialog.querySelector('[data-close]')?.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', e => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    });
  }
}

// WebView hosts can provide an asynchronous confirm. Only an explicit in-app
// accept action may authorize a state change, including after Escape or Alt+F4.
export function confirmChange(message, action = '삭제') {
  const dialog = document.getElementById('confirmChange');
  if (dialog.open) return Promise.resolve(false);
  dialog.querySelector('h2').textContent = message;
  dialog.querySelector('[value=accept]').textContent = action;
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'accept'), {once:true});
    dialog.showModal();
  });
}
