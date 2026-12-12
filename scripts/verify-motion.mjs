import assert from 'node:assert/strict';

function summarize(samples, baseline) {
  const sorted = [...samples].sort((a, b) => a - b);
  assert.ok(sorted.length && sorted[0] > 0, 'Missing animation frame timestamps');
  const percentile = p => sorted[Math.ceil(p * sorted.length) - 1];
  const ms = n => Number(n.toFixed(2));
  return {
    intervals: sorted.length,
    meanHz: ms(1000 * sorted.length / sorted.reduce((a, b) => a + b, 0)),
    medianMs: ms(percentile(.5)), p95Ms: ms(percentile(.95)), maxMs: ms(sorted.at(-1)),
    over1_5Frames: sorted.filter(t => t > 1.5 * (baseline || percentile(.5))).length,
  };
}

// Use the existing isolated dashboard page. Collect rAF callback intervals
// around actual app handlers, excluding Playwright round trips and idle waits.
// This measures callback cadence, not the display's physical presentation rate.
export async function verifyMotion(page) {
  await page.bringToFront();
  const cal = '.widget-cell[data-widget-id="cal-1"]';
  const calendar = page.locator(cal);
  const opened = 'dialog[open], .sp-open, .evd-open, .widget-type-picker.open, .widget-source-dialog.open';
  assert.equal(await page.locator(opened).count(), 0);
  const originalDay = await calendar.locator('.cday.sel').getAttribute('aria-label');
  const viewport = await page.evaluate(() => [innerWidth, innerHeight]);
  try {
    await page.emulateMedia({reducedMotion: 'no-preference'});
    const {idle, transitions} = await page.evaluate(async cal => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const target = selector => {
        const el = document.querySelector(selector);
        if (!el) throw Error('Missing control: ' + selector);
        return el;
      };
      if (document.hidden) throw Error('Cannot sample a hidden WebView');
      await document.fonts.ready;
      const idle = [], transitions = {};
      let previous = await frame();
      while (idle.length < 12) {
        const now = await frame();
        idle.push(now - previous);
        previous = now;
      }
      async function sample(name, control, selector) {
        const button = target(control);
        let before = await frame();
        button.click();
        const element = target(selector);
        const animations = element.getAnimations().filter(a => a.effect.getTiming().duration > 0);
        if (!animations.length) throw Error('No transition detected: ' + name);
        const times = transitions[name] = [];
        do {
          const after = await frame();
          times.push(after - before);
          before = after;
          if (times.length > 120) throw Error('Transition did not settle: ' + name);
        } while (animations.some(a => a.playState === 'running'));
      }
      await sample('settings', '#quickSettings', '.sp-open .settings-panel');
      await sample('widgetsTab', '.sp-tab[data-tab=widgets]', '#sppane-widgets.sp-pane-active');
      await sample('displayTab', '.sp-tab[data-tab=display]', '#sppane-display.sp-pane-active');
      await sample('closeSettings', '.sp-close', '.settings-panel');
      await sample('picker', '#quickAdd', '.open .widget-type-panel');
      await sample('closePicker', '#widgetTypeCancel', '#widgetTypePicker');
      await sample('find', '#quickFind', '#finder[open]');
      if (!target('#query').matches(':focus')) throw Error('Finder did not take focus');
      await sample('closeFind', '#finder [data-close]', '#finder');
      const days = cal + ' .cal-dates';
      const title = target(cal + ' .ch-title');
      const original = title.textContent;
      await sample('nextMonth', cal + ' .ch-nav .nb:nth-child(3)', days);
      if (title.textContent === original) throw Error('Calendar did not advance');
      await sample('previousMonth', cal + ' .ch-nav .nb:nth-child(2)', days);
      if (title.textContent !== original) throw Error('Calendar did not return');
      await sample('event', cal + ' .cal-add-nb', '.evd-open .evd-panel');
      await sample('sticker', '#evDialog .diary-trigger', '#diaryPicker[open]');
      return {idle, transitions};
    }, cal);
    await page.keyboard.press('Escape');
    await page.locator('#diaryPicker').waitFor({state:'detached'});
    assert.ok(await page.locator('#evDialog.evd-open').isVisible(), 'Escape closed the parent dialog');
    await page.keyboard.press('Escape');
    await page.locator('#evDialog').waitFor({state:'hidden'});

    // Exercise immediate input during a transition and keyboard return focus.
    await page.locator('#quickSettings').click();
    assert.ok(await page.locator('.sp-tab-active:focus').count());
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.locator('#sppane-widgets.sp-pane-active').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#quickSettings:focus').waitFor();

    await page.emulateMedia({reducedMotion: 'reduce'});
    const reduced = await page.evaluate(cal => {
      const animations = [];
      for (const selector of ['#quickSettings', '.sp-tab[data-tab=widgets]', '.sp-close',
        '#quickAdd', '#widgetTypeCancel', '#quickFind', '#finder [data-close]',
        cal + ' .ch-nav .nb:nth-child(3)', cal + ' .ch-nav .nb:nth-child(2)']) {
        document.querySelector(selector).click();
        for (const animation of document.getAnimations()) {
          if (animation.effect.getTiming().duration > 0) animations.push(selector);
        }
      }
      return animations;
    }, cal);
    assert.deepEqual(reduced, [], 'Animations started while reduced motion was requested');
    if (await calendar.locator('.cday.sel').getAttribute('aria-label') !== originalDay) {
      // A shorter adjacent month can clamp the selection to its last day.
      await calendar.getByRole('button', {name: originalDay, exact:true}).click();
    }
    assert.equal(await page.locator(opened).count(), 0);
    assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), viewport);
    const baseline = summarize(idle);
    const stats = frames => summarize(frames, baseline.medianMs);
    return {
      viewport, baseline, combined: stats(Object.values(transitions).flat()),
      byAction: Object.fromEntries(Object.entries(transitions).map(([k,v]) => [k, stats(v)])),
      reducedMotion: true, keyboard: true,
    };
  } finally {
    await page.emulateMedia({reducedMotion: null});
  }
}
