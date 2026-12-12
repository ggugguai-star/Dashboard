// Each calendar can show a different month. A same-month sync or date selection
// repaints the days, but should never replay the transition.
const months = new WeakMap();
const active = new Map();
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

reduced?.addEventListener('change', event => {
  if (event.matches) for (const animation of active.values()) animation.cancel();
});

export function animateMonth(grid, month) {
  const previous = months.get(grid);
  months.set(grid, month);
  if (previous == null || previous === month || reduced?.matches || !grid.animate) return;

  const pending = active.get(grid);
  pending?.cancel();
  const offset = Math.sign(month - previous) * (pending ? 4 : 10);
  const animation = grid.animate([
    { opacity: pending ? 0.8 : 0.45, transform: `translateX(${offset}px)` },
    { opacity: 1, transform: 'none' },
  ], { duration: 180, easing: 'cubic-bezier(.2, .75, .25, 1)' });
  active.set(grid, animation);
  animation.onfinish = animation.oncancel = () => {
    if (active.get(grid) === animation) active.delete(grid);
  };
}

// Legacy overlays use classes rather than <dialog>. Transfer focus at the
// state change, not at transitionend: the user may already be typing by then.
function watchPanel(id, openClass, entry) {
  const panel = document.getElementById(id);
  if (!panel) return;
  let trigger = null;
  const observer = new MutationObserver(() => {
    const focused = document.activeElement;
    if (panel.classList.contains(openClass)) {
      if (trigger || panel.contains(focused) || document.querySelector('dialog[open]')) return;
      trigger = focused?.closest('#tbMenuOverlay') ? document.getElementById('tbMenuBtn') : focused;
      panel.querySelector(entry)?.focus({ preventScroll: true });
    } else {
      if (trigger?.isConnected && (panel.contains(focused) || focused === document.body)) {
        trigger.focus({ preventScroll: true });
      }
      trigger = null;
    }
  });
  observer.observe(panel, { attributeFilter: ['class'] });
}

if (typeof document !== 'undefined') {
  watchPanel('settingsOverlay', 'sp-open', '.sp-tab-active');
  watchPanel('widgetTypePicker', 'open', '.widget-type-opt');
  watchPanel('widgetSourceDialog', 'open', '#wsfTitle');
  watchPanel('geminiKeyGuideDialog', 'open', '#geminiKeyGuideClose');
}
