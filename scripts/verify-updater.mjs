import assert from 'node:assert/strict';

// Reuse verify-chrome's isolated page and in-memory filesystem. Never run an installer.
export async function verifyUpdater(page) {
  if (!await page.locator('#settingsOverlay.sp-open').count()) await page.click('#quickSettings');
  await page.click('.sp-tab[data-tab="appconfig"]');
  const button = page.locator('#spUpdateBtn');
  const status = page.locator('#spUpdateStatus');
  const manual = page.locator('#spUpdateManualLink');
  await page.evaluate(() => {
    const core = window.__TAURI__.core;
    const {invoke, Channel} = core;
    const mock = window.updaterQA = {
      mode: 'current', log: [],
      reset(mode) { this.mode = mode; this.log = []; },
      restore() { Object.assign(core, {invoke, Channel}); },
    };
    core.Channel = class {};
    core.invoke = async (cmd, args, config) => {
      const {log, mode} = mock;
      switch (cmd) {
        case 'plugin:app|version': return '3.8.1';
        case 'plugin:updater|check':
          log.push('check');
          if (mode === 'current') return null;
          if (mode === 'bad-feed') throw Error('missing field: signature');
          if (mode === 'older') return {rid: 15, currentVersion: '3.8.1', version: '3.7.0'};
          return {rid: 15, currentVersion:'3.8.1', version:'3.8.2'};
        case 'plugin:updater|download':
          log.push(['download', args.rid]);
          mock.channel = args.onEvent;
          args.onEvent.onmessage({event:'Started', data:{contentLength:100}});
          args.onEvent.onmessage({event:'Progress', data:{chunkLength:50}});
          mock.progress = document.getElementById('uoProgressBar').getAttribute('aria-valuenow');
          args.onEvent.onmessage({event:'Finished'});
          if (mode === 'signature') {
            await new Promise(resolve => { mock.finish = resolve; });
            throw Error('Signature was created with a different key');
          }
          return mode === 'bad-bytes' ? null : 27;
        case 'plugin:updater|download_and_install': log.push('duplicate-download'); break;
        case 'plugin:fs|write_text_file':
          if (mode === 'storage') throw Error('disk full');
          return invoke(cmd, args, config);
        case 'plugin:fs|rename':
          await invoke(cmd, args, config);
          if (args.newPath === 'dashboard-state.json') {
            log.push('saved');
            if (mode === 'late-edit') document.querySelector('[id^="todoInput_"]').value = '저장 중 새 입력';
          }
          break;
        case 'plugin:updater|install':
          log.push(['install', args.updateRid, args.bytesRid]);
          if (mode === 'install') throw Error('installation failed');
          break;
        case 'plugin:process|restart':
          log.push('restart');
          if (mode === 'restart') throw Error('restart failed');
          break;
        case 'plugin:resources|close': log.push(['close',args.rid]); break;
        case 'plugin:shell|open': log.push(args.path); break;
        default: return invoke(cmd, args, config);
      }
    };
  });
  const readLog = () => page.evaluate(() => updaterQA.log);
  const run = async mode => {
    await page.evaluate(async mode => {
      updaterQA.reset(mode);
      await window.doCheckForUpdates();
    }, mode);
    assert.ok(await button.isEnabled(), mode);
    assert.equal(await page.locator('#updateOverlay.uo-show').count(), 0, mode);
    return readLog();
  };
  try {
    assert.deepEqual(await run('current'), ['check']);
    assert.match(await status.innerText(), /최신 버전/);
    assert.deepEqual(await run('older'), ['check', ['close',15]]);
    for(const [selector, value] of [['#spTransparencySlider','45'],['#spScaleSlider','110'],['#spWeeklyId','unsaved-folder']]){
      const field=page.locator(selector);
      const original=await field.inputValue();
      const edit = next=>field.evaluate((el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));},next);
      await edit(value);
      assert.deepEqual(await run('draft'),['check',['close',15]],selector);
      assert.match(await status.innerText(),/작성 중/);
      await edit(original);
    }
    const draft = page.locator('[id^="todoInput_"]').first();
    await draft.evaluate(el => { el.value = '등록 전 할 일'; });
    assert.deepEqual(await run('draft'), ['check', ['close',15]]);
    assert.match(await status.innerText(), /작성 중/);
    assert.equal(await draft.inputValue(), '등록 전 할 일');
    await draft.evaluate(el => { el.value = ''; });
    for (const selector of ['.note-input','.link-input-row input[type=url]']) {
      const field=page.locator(selector).first();
      await field.evaluate(el=>{el.value='등록 전 메모';});
      assert.deepEqual(await run('draft'), ['check', ['close',15]]);
      assert.equal(await field.inputValue(),'등록 전 메모');
      await field.evaluate(el=>{el.value='';});
    }
    await run('bad-feed');
    assert.doesNotMatch(await status.innerText(), /최신 버전이에요/);
    assert.ok(await manual.isVisible());
    await manual.click();
    assert.equal((await readLog()).at(-1), 'https://github.com/ggugguai-star/Dashboard/releases/latest');

    await page.evaluate(() => updaterQA.reset('signature'));
    await button.click();
    await page.waitForFunction(() => !!updaterQA.finish);
    assert.equal(await page.evaluate(() => updaterQA.progress), '41');
    assert.ok(await button.isDisabled());
    assert.ok(await manual.isHidden());
    await page.evaluate(() => {
      void window.checkForUpdates();
      void window.doCheckForUpdates();
      void window.installUpdate();
    });
    assert.deepEqual(await readLog(), ['check', ['download',15]]);
    await page.evaluate(() => updaterQA.finish());
    await page.waitForFunction(() => !document.getElementById('spUpdateBtn').disabled);
    await page.evaluate(() => updaterQA.channel.onmessage({event:'Finished'}));
    assert.match(await status.innerText(), /서명/);
    assert.equal(await page.locator('#updateOverlay.uo-show').count(), 0);
    assert.deepEqual(await readLog(), ['check', ['download',15], ['close',15]]);
    assert.deepEqual(await run('bad-bytes'), ['check', ['download',15], ['close',15]]);
    assert.deepEqual(await run('storage'), ['check', ['download',15], ['close',27], ['close',15]]);
    assert.match(await status.innerText(), /저장/);
    assert.ok(await manual.isHidden());
    assert.deepEqual(await run('late-edit'), ['check', ['download',15], 'saved', ['close',27], ['close',15]]);
    assert.match(await status.innerText(), /작성 중/);
    assert.equal(await draft.inputValue(), '저장 중 새 입력');
    await draft.evaluate(el => { el.value = ''; });
    const untilInstall = ['check', ['download',15], 'saved', ['install',15,27]];
    assert.deepEqual(await run('install'), [...untilInstall, ['close',27], ['close',15]]);
    assert.equal(await page.evaluate(() => localStorage.getItem('dashboardLastUpdateAttempt')), null);
    assert.deepEqual(await run('success'), [...untilInstall, 'restart', ['close',15]]);
    assert.deepEqual(await run('cooldown'), ['check', ['close',15]]);
    assert.match(await status.innerText(), /분 후/);
    assert.deepEqual(await run('current'), ['check']);
    assert.deepEqual(await run('restart'), [...untilInstall, 'restart', ['close',15]]);
    assert.match(await status.innerText(), /다시 시작/);
    assert.deepEqual(await run('current'), ['check']);
    assert.ok(await manual.isHidden());
    console.log('PASS Chrome updater / manual release / progress / duplicate / signature / draft / save / install / cooldown / restart');
  } finally {
    await page.evaluate(() => { updaterQA.restore(); delete window.updaterQA; });
  }
}
