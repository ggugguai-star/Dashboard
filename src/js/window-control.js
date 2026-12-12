// Tauri stores the normal bounds, including their monitor, on clean exit.
export function initialBounds(area, size, scale, legacy) {
  if (!area?.size?.width || !area.size.height) return null;
  const { width: w, height: h } = area.size;
  const full = legacy && size.width >= w - 2 && size.height >= h - 2;
  if (!full && size.width <= w && size.height <= h) return null;
  const width = Math.min(Math.round(1280 * scale), Math.round(w * .9));
  const height = Math.min(Math.round(800 * scale), Math.round(h * .9));
  return { width, height, x: area.position.x + Math.round((w - width) / 2),
    y: area.position.y + Math.round((h - height) / 2) };
}

export async function initWindowControls(notify) {
  const tauri = window.__TAURI__;
  if (!tauri?.window) return;
  const win = tauri.window.getCurrentWindow();
  const safe = fn => async () => {
    try { await fn(); } catch (e) { notify('창 조절 실패 · ' + String(e).slice(0, 100)); }
  };
  const max = document.getElementById('winMax');
  document.getElementById('winMin').onclick = safe(() => win.minimize());
  document.getElementById('winHide').onclick = safe(() => win.hide());
  max.onclick = safe(() => win.toggleMaximize());
  const update = safe(async () => {
    const full = await win.isMaximized();
    const width = window.innerWidth;
    const selected = full ? 3 : (width < 631 ? 0 : width < 950 ? 1 : 2);
    document.querySelectorAll('.window-presets button').forEach((btn,i) =>
      btn.setAttribute('aria-pressed',String(i === selected)));
    document.getElementById('currentSize').textContent = '현재 창  ' + width + ' × ' + window.innerHeight;
    document.body.classList.toggle('is-maximized', full);
    max.title = full ? '이전 크기로 복원' : '최대화';
    max.setAttribute('aria-label', max.title);
    max.querySelector('use').setAttribute('href', './ui-icons.svg#' + (full ? 'copy' : 'square'));
  });
  for (const side of ['North','South','East','West','NorthEast','SouthEast','NorthWest','SouthWest']) {
    const edge = document.createElement('div');
    edge.className = 'window-edge ' + side;
    edge.onmousedown = e => {
      if (e.button === 0) void safe(() => win.startResizeDragging(side))();
    };
    document.body.append(edge);
  }
  await safe(async () => {
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(safe(async () => {
        if (!await win.isMinimized()) await tauri.core.invoke('plugin:window-state|save_window_state');
      }), 450);
    };
    await win.onResized(() => { void update(); schedule(); });
    await win.onMoved(schedule);
    document.querySelectorAll('.window-presets button').forEach(btn => {
      btn.onclick = safe(async () => {
        const full = await win.isMaximized();
        if (btn.dataset.size === 'full') {
          if (!full) await win.toggleMaximize();
          return;
        }
        const mon = await tauri.window.currentMonitor();
        if (!mon?.workArea) return;
        if (full) await win.unmaximize();
        const { size, position } = mon.workArea;
        const [w,h] = btn.dataset.size.split(',').map(Number);
        const width = Math.min(Math.round(w * mon.scaleFactor),size.width);
        const height = Math.min(Math.round(h * mon.scaleFactor),size.height);
        await win.setSize(new tauri.dpi.PhysicalSize(width,height));
        await win.setPosition(new tauri.dpi.PhysicalPosition(position.x+Math.floor((size.width-width)/2),
          position.y+Math.floor((size.height-height)/2)));
        await update();
      });
    });
    if (!await win.isMaximized()) {
      const mon = await tauri.window.currentMonitor();
      const bounds = initialBounds(mon?.workArea, await win.innerSize(), mon?.scaleFactor || 1,
        !localStorage.getItem('freeWindow'));
      if (bounds) {
        await win.setSize(new tauri.dpi.PhysicalSize(bounds.width, bounds.height));
        await win.setPosition(new tauri.dpi.PhysicalPosition(bounds.x, bounds.y));
      }
    }
    localStorage.setItem('freeWindow', '1');
    await update();
  })();
}
