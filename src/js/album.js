import { albumKey, readAlbum, writeAlbum, eraseAlbums } from './album-store.js';
import { pickPhotos } from './photos-picker.js';
import { sessionState } from './session.js';
import { markerFor, stickerNode } from './diary.js';
import { _appendChGear } from './widget-icons.js';
import { openSettings, switchSpTab } from './settings.js';
import { showToast } from './ui-utils.js';

const mounted = new Map();
const currentEmail = () => sessionState._googleProfileCache?.email || '';
const privacy = '선택한 사진은 이 PC의 앨범에만 저장하며 백업과 AI 분석에서 제외합니다. 사진 제거 버튼으로 지울 수 있어요.';
const paths = {
  prev:'M15 5 8 12l7 7', next:'m9 5 7 7-7 7', close:'m6 6 12 12M6 18 18 6',
  play:'M7 5v14l11-7Z', pause:'M9 5v14M15 5v14',
  pick:'M13 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M3 17l6-6 5 5 3-3 4 4M19 2v6m-3-3h6',
  remove:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
};

// Only static labels and drawing commands go into these templates.
function control(name, label) {
  return `<button type="button" class="album-btn album-${name} tactile" aria-label="${label}" title="${label}">
    <svg viewBox="0 0 24 24" class="ui-ico" aria-hidden="true"><path d="${paths[name]}"/></svg></button>`;
}
const arrows = control('prev','이전 사진') + control('next','다음 사진');

export function createAlbumCard(widget) {
  const card = document.createElement('section');
  card.className = 'gc album-card';
  card.dataset.widgetId = widget.id;
  card.dataset.widgetType = 'drive';
  card.innerHTML = `
    <div class="ch">
      <span class="ch-icon"></span><span class="ch-title"></span>
      <span class="album-count" aria-live="off"></span>
      ${control('play','자동 재생')}${control('remove','사진 제거')}
    </div>
    <div class="album-frame">
      <button type="button" class="album-open" aria-label="사진 크게 보기" title="사진 크게 보기" hidden>
        <img class="album-photo" alt="" draggable="false">
      </button>
      ${arrows}
      <div class="album-empty">
        <span class="album-print" aria-hidden="true"><i></i></span>
        ${control('pick','사진 선택')}
        <span class="album-hint">이 PC에만 저장 · 백업 제외</span>
      </div>
      <div class="album-wait" hidden>
        <span class="album-status" role="status"></span>
        <button type="button" class="album-btn album-cancel tactile">취소</button>
      </div>
    </div>`;
  const title = card.querySelector('.ch-title');
  title.id = 'driveTitle_' + widget.id;
  title.textContent = title.title = widget.title || '앨범';
  card.setAttribute('aria-labelledby', title.id);
  card.querySelector('.ch-icon').append(stickerNode(markerFor('camera'), 22));
  card.querySelector('.album-hint').title = privacy;
  card.querySelector('.album-pick').append(document.createElement('span'));
  for (const button of card.querySelectorAll('.album-play,.album-remove,.album-prev,.album-next')) button.hidden = true;
  _appendChGear(card.querySelector('.ch'), widget.id);
  card.querySelector('.as-shortcut')?.remove();
  return card;
}

export function syncAlbums() {
  const email = currentEmail();
  for (const [card, state] of mounted) {
    if (!card.isConnected || state.email !== email) state.dispose();
  }
  for (const card of document.querySelectorAll('.album-card[data-widget-id]')) {
    if (!mounted.has(card)) mounted.set(card, mount(card, email));
  }
}

export async function clearAlbums(widgetId) {
  for (const [card, state] of mounted) {
    if (widgetId === undefined || card.dataset.widgetId === widgetId) state.dispose();
  }
  await eraseAlbums(widgetId);
}

// Decode one at a time, before replacing the previous collection on disk.
async function validatePhotos(photos, signal) {
  for (const blob of photos) {
    signal.throwIfAborted();
    const image = new Image();
    image.src = URL.createObjectURL(blob);
    try { await image.decode(); }
    finally { URL.revokeObjectURL(image.src); }
  }
}

function mount(card, email) {
  const $ = name => card.querySelector('.album-' + name);
  const pick = $('pick'), remove = $('remove'), play = $('play'), open = $('open');
  const wait = $('wait'), cancel = $('cancel'), count = $('count');
  const life = new AbortController();
  const { signal } = life;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const valid = () => !signal.aborted && card.isConnected && email === currentEmail();
  let photos = [], index = 0, key, url, timer, dialog, selection;
  let playing = !motion.matches;

  function schedule() {
    clearTimeout(timer);
    if (!playing || photos.length < 2 || document.hidden || dialog || !wait.hidden || !valid()) return;
    timer = setTimeout(() => advance(1), 7000);
  }
  function updatePlay() {
    const label = playing ? '일시정지' : '자동 재생';
    play.setAttribute('aria-label', label);
    play.title = label;
    play.querySelector('path').setAttribute('d', playing ? paths.pause : paths.play);
    count.setAttribute('aria-live', playing ? 'off' : 'polite');
    schedule();
  }
  function display() {
    if (url) URL.revokeObjectURL(url);
    url = photos.length ? URL.createObjectURL(photos[index]) : null;
    const label = photos.length ? `${index+1} / ${photos.length}` : '';
    count.textContent = label;
    if (url) $('photo').src = url;
    else $('photo').removeAttribute('src');
    $('photo').alt = url ? '앨범 사진 ' + label : '';
    if (dialog?.classList.contains('album-viewer')) {
      dialog.querySelector('img').src = url;
      dialog.querySelector('img').alt = $('photo').alt;
      dialog.querySelector('.album-count').textContent = label;
    }
    schedule();
  }
  function advance(step) {
    if (!valid() || !wait.hidden || photos.length < 2) return;
    index = (index + step + photos.length) % photos.length;
    display();
  }
  function bindNavigation(root) {
    for (const name of ['prev', 'next']) {
      const button = root.querySelector('.album-' + name);
      button.hidden = photos.length < 2;
      button.onclick = () => advance(name === 'prev' ? -1 : 1);
    }
    root.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (event.key === 'Escape' && selection) cancel.click();
      if (photos.length < 2 || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      advance(event.key === 'ArrowLeft' ? -1 : 1);
    };
  }
  function render() {
    const filled = photos.length > 0;
    card.classList.toggle('album-filled', filled);
    $('empty').hidden = filled;
    open.hidden = remove.hidden = count.hidden = !filled;
    play.hidden = photos.length < 2;
    if (filled) remove.before(pick);
    else $('hint').before(pick);
    const label = filled ? '앨범 사진 교체' : email ? 'Google 포토에서 선택' : 'Google 연결';
    pick.querySelector('span').textContent = label;
    pick.setAttribute('aria-label', label);
    pick.title = (filled ? '선택한 사진으로 앨범 전체를 교체합니다. ' : 'Google 포토에서 최대 50장을 선택하세요. ') + privacy;
    $('prev').hidden = $('next').hidden = photos.length < 2;
    display();
    updatePlay();
  }
  function busy(message = '', canCancel = false) {
    wait.hidden = !message;
    $('status').textContent = message;
    cancel.hidden = !canCancel;
    for (const button of [open, pick, play, remove, $('prev'), $('next')]) button.disabled = !!message;
    schedule();
  }
  async function load() {
    render();
    if (!email) return;
    busy('앨범 여는 중…');
    try {
      key = await albumKey(card.dataset.widgetId, email);
      const saved = await readAlbum(key, signal);
      if (valid() && saved?.length) {
        photos = saved;
        render();
      }
    } catch {
      if (valid()) showToast('이 PC에서 앨범을 열 수 없어요. 저장 공간과 권한을 확인해 주세요.', 5000);
    } finally {
      if (valid()) busy();
    }
  }
  async function save(next, position, taskSignal) {
    if (!valid() || taskSignal.aborted) return;
    busy('저장 중…');
    try {
      if (!key) throw new Error();
      await writeAlbum(key, next, taskSignal);
    } catch {
      if (valid() && !taskSignal.aborted) showToast('앨범을 변경하지 못했어요. 이 PC의 저장 공간과 권한을 확인해 주세요.', 5000);
      return;
    }
    if (!valid() || taskSignal.aborted) return;
    photos = next;
    index = position;
    render();
  }
  pick.onclick = async () => {
    if (!valid() || !wait.hidden) return;
    if (!email) { openSettings(); switchSpTab('google'); return; }
    selection = new AbortController();
    const task = selection;
    const onStatus = message => { if (valid() && !task.signal.aborted) busy(message, true); };
    onStatus('Google 포토 여는 중…');
    cancel.focus();
    try {
      let next;
      try { next = await pickPhotos({email, signal:task.signal, onStatus}); }
      catch (error) {
        if (valid() && !task.signal.aborted) showToast(error.name === 'AbortError'
          ? '사진 선택을 취소했어요.' : error.message || 'Google 포토를 열 수 없어요.', 6500);
        return;
      }
      if (!valid() || task.signal.aborted) return;
      if (!next?.length) { showToast('선택한 사진이 없어요.'); return; }
      onStatus('사진 확인 중…');
      await validatePhotos(next, task.signal);
      await save(next, 0, task.signal);
    } catch {
      if (valid() && !task.signal.aborted) showToast('표시할 수 없는 사진이 있어 앨범을 변경하지 않았어요.', 5000);
    } finally {
      if (valid() && selection === task) {
        selection = null;
        busy();
        if (document.activeElement === document.body || card.contains(document.activeElement)) pick.focus();
      }
    }
  };
  cancel.onclick = () => {
    if (!selection || cancel.hidden) return;
    selection.abort();
    selection = null;
    busy();
    pick.focus();
    showToast('사진 선택을 취소했어요.');
  };
  play.onclick = () => { playing = !playing; updatePlay(); };

  function modal(name, title, markup) {
    const panel = document.createElement('dialog');
    panel.className = name;
    panel.setAttribute('aria-label', title);
    panel.innerHTML = markup;
    panel.onclose = () => {
      panel.remove();
      if (dialog === panel) { dialog = null; schedule(); }
    };
    dialog = panel;
    document.body.append(panel);
    schedule();
    return panel;
  }
  open.onclick = () => {
    if (!valid() || !url || dialog) return;
    const viewer = modal('album-viewer','사진 크게 보기', `
      <img class="album-photo" alt="" draggable="false">
      ${control('close','닫기')}${arrows}
      <span class="album-count" aria-live="polite"></span>`);
    viewer.querySelector('img').src = url;
    viewer.querySelector('img').alt = $('photo').alt;
    viewer.querySelector('.album-count').textContent = count.textContent;
    viewer.querySelector('.album-close').onclick = () => viewer.close();
    bindNavigation(viewer);
    viewer.showModal();
  };
  remove.onclick = () => {
    if (!valid() || !url || dialog) return;
    const panel = modal('album-confirmation','사진 제거', `
      <h2>이 PC의 앨범에서 제거할까요?</h2>
      <p>Google 포토의 원본은 그대로 유지돼요.</p>
      <form method="dialog">
        <button class="album-btn album-keep" value="keep" autofocus>취소</button>
        <button class="album-btn album-clear" value="all">모두 제거</button>
        <button class="album-btn album-confirm" value="one">이 사진 제거</button>
      </form>`);
    panel.querySelector('.album-clear').hidden = photos.length < 2;
    panel.addEventListener('close', async () => {
      if (!valid() || !['one','all'].includes(panel.returnValue)) return;
      const next = panel.returnValue === 'all' ? [] : photos.filter((_, i) => i !== index);
      await save(next, index < next.length ? index : 0, signal);
      if (valid()) { busy(); (photos.length ? open : pick).focus(); }
    });
    panel.showModal();
  };
  motion.addEventListener('change', () => { if (motion.matches) { playing = false; updatePlay(); } }, {signal});
  document.addEventListener('visibilitychange', schedule, {signal});
  bindNavigation(card);
  void load();
  return {
    email,
    dispose() {
      mounted.delete(card);
      life.abort();
      selection?.abort();
      clearTimeout(timer);
      dialog?.close();
      dialog?.remove();
      dialog = null;
      photos = [];
      if (url) URL.revokeObjectURL(url);
      $('photo').removeAttribute('src');
      card.classList.remove('album-filled');
      open.hidden = remove.hidden = play.hidden = count.hidden = wait.hidden = true;
      $('prev').hidden = $('next').hidden = true;
      pick.disabled = false;
      card.onkeydown = pick.onclick = remove.onclick = play.onclick = open.onclick = cancel.onclick = null;
      $('prev').onclick = $('next').onclick = null;
    },
  };
}
