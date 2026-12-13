// Runs after the mock key setup and backup import in verify-chrome.mjs.
export async function verifyGeminiModels(page, assert) {
  const viewport = page.viewportSize();
  const model = 'gemini-4-hydrogen';
  const expected=['gemini-3.5-flash-lite',model,'gemini-3.1-flash-lite','gemini-3.8-flash','gemini-3.6-flash','gemini-3-flash-preview'];
  const options=sel=>page.locator(sel+' option').evaluateAll(nodes=>nodes.map(n=>n.value));
  const gear = '.gemini-widget[data-widget-id="gem-1"] .ch-gear';
  const settings = '#wsfGeminiModel';
  const planner = '#planModel';
  const click = selector => page.locator(selector).click();
  const focused = selector => page.waitForFunction(
    sel => document.activeElement?.matches(sel), selector,
  );
  const openSettings = async () => {
    await click(gear);
    await focused('#wsfTitle');
    await page.locator(settings).waitFor();
  };
  const openPlanner = async () => {
    await click('#quickPlan');
    await focused('#planText');
    await page.locator(planner).waitFor();
  };
  const remaining = async selector => {
    const item = page.locator(selector);
    await item.waitFor();
    const raw = await item.getAttribute('data-remaining');
    assert.match(raw || '', /^\d+$/, selector);
    const count = Number(raw);
    const label = (await item.innerText()).replaceAll(',', '').replace(/\s+/g, '');
    assert.equal(label.match(/(\d+)회남음/)?.[1], raw, selector + ' 표시와 잔여 횟수 불일치');
    return count;
  };
  const narrow = async (selector, quota) => {
    await page.setViewportSize({width:480, height:440});
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.locator(selector).focus();
    await focused(selector);
    for (const field of [selector, quota]) {
      const fits = await page.locator(field).evaluate(el => {
        el.scrollIntoView({block:'center', behavior:'instant'});
        const box = el.getBoundingClientRect();
        const target = document.elementFromPoint(box.x + box.width/2, box.y + box.height/2);
        return el.contains(target) && box.left >= -1 && box.right <= innerWidth+1 &&
          box.top >= -1 && box.bottom <= innerHeight+1 && el.scrollWidth <= el.clientWidth+2;
      });
      assert.ok(fits, '480×440 접근 또는 표시 실패 ' + field);
    }
    await page.setViewportSize(viewport);
  };
  assert.ok(await page.evaluate(() =>
    location.origin === 'http://localhost' && window.qa?.files instanceof Map && qa.saved === true
  ), '격리된 모의 연결과 테스트용 키가 필요합니다.');
  if (await page.locator('#settingsOverlay.sp-open').count()) await click('.sp-close');
  await page.evaluate(() => {
    const mock = window.fetch;
    const previousMode = qa.mode;
    qa.mode = 'normal';
    qa.generationPaths = [];
    qa.generationLevels = [];
    qa.restoreModelMock = () => {
      window.fetch = mock;
      qa.mode = previousMode;
      delete qa.generationPaths;
      delete qa.generationLevels;
      delete qa.restoreModelMock;
    };
    window.fetch = (url, options) => {
      const request = new URL(url, location.href);
      if (request.origin === 'https://generativelanguage.googleapis.com') {
        qa.generationPaths.push(request.pathname);
        qa.generationLevels.push(JSON.parse(options.body).generationConfig.thinkingConfig?.thinkingLevel || null);
      } else if (request.origin !== location.origin) {
        throw new TypeError('모의 검사 중 외부 연결 차단');
      }
      return mock(url, options);
    };
  });
  try {
    await page.evaluate(()=>localStorage.setItem('gemini.plan.model','gemma-4-31b-it'));
    await openPlanner();
    assert.equal(await page.inputValue(planner),expected[0]);
    assert.equal(await page.evaluate(()=>localStorage.getItem('gemini.plan.model')),expected[0]);
    await page.keyboard.press('Escape');
    await focused('#quickPlan');
    await page.evaluate(()=>localStorage.removeItem('gemini.plan.model'));
    await page.fill('#gemInput_gem-1', '저장 전 질문');
    await openSettings();
    assert.deepEqual(await options(settings),expected);
    await click('#wsfGeminiLimit');
    assert.equal(await page.evaluate(()=>qa.lastOpenedPath),'https://aistudio.google.com/rate-limit');
    await page.evaluate(()=>delete qa.lastOpenedPath);
    const other = await page.inputValue(settings);
    assert.ok(other && other !== model);
    const otherBefore = await remaining('#wsfGeminiQuota');
    await page.selectOption(settings, model);
    const before = await remaining('#wsfGeminiQuota');
    assert.ok(before >= 2);
    await click('.gem-adjust summary');
    await page.fill('#wsfUsed','3');
    await click('#wsfAdjust');
    assert.equal(await remaining('#wsfGeminiQuota'),17);
    await page.fill('#wsfUsed',String(20-before));
    await click('#wsfAdjust');
    await click('.gem-adjust summary');
    if (process.env.DASHBOARD_QA_CAPTURE) await page.screenshot({path:process.env.DASHBOARD_QA_CAPTURE});
    await narrow(settings, '#wsfGeminiQuota');
    await click('#widgetSourceSave');
    await page.locator('#widgetSourceDialog.open').waitFor({state:'hidden'});
    assert.equal(await page.inputValue('#gemInput_gem-1'), '저장 전 질문');
    await openSettings();
    assert.equal(await page.inputValue(settings), model);
    assert.equal(await remaining('#wsfGeminiQuota'), before);
    await click('#widgetSourceCancel');
    await focused(gear);

    const answers = page.locator('#gemMessages_gem-1 .gem-bubble.model:not(.gem-streaming)');
    const oldCount = await answers.count();
    await page.fill('#gemInput_gem-1', '모의 모델 확인');
    await click('#gemSend_gem-1');
    await answers.nth(oldCount).waitFor();
    assert.match(await answers.nth(oldCount).innerText(), /모의 응답 완료/);
    await openPlanner();
    assert.deepEqual(await options(planner),expected);
    await click('#planLimit');
    assert.equal(await page.evaluate(()=>qa.lastOpenedPath),'https://aistudio.google.com/rate-limit');
    assert.equal(await page.inputValue(planner), model);
    assert.equal(await remaining('#planQuota'), before-1);
    await narrow(planner, '#planQuota');
    await page.fill('#planText', '모의 일정 확인');
    await click('#planSubmit');
    await page.locator('#drafts button').nth(1).waitFor();
    assert.equal(await remaining('#planQuota'), before-2);
    await page.selectOption(planner, other);
    assert.equal(await remaining('#planQuota'), otherBefore);
    await page.keyboard.press('Escape');
    await focused('#quickPlan');
    await openPlanner();
    assert.equal(await page.inputValue(planner), other);
    await page.fill('#planText', '다른 모델로 모의 일정 확인');
    await click('#planSubmit');
    await page.locator('#drafts button').nth(1).waitFor();
    assert.equal(await remaining('#planQuota'), otherBefore-1);
    await page.fill('#planText', '');
    await click('#planner [data-close]');
    await openSettings();
    assert.equal(await page.inputValue(settings), model);
    assert.equal(await remaining('#wsfGeminiQuota'), before-2);
    await page.selectOption(settings, other);
    assert.equal(await remaining('#wsfGeminiQuota'), otherBefore-1);
    await click('#widgetSourceCancel');
    const base = '/v1beta/models/';
    assert.deepEqual(await page.evaluate(()=>qa.generationLevels),['LOW','LOW',null]);
    assert.deepEqual(await page.evaluate(() => qa.generationPaths), [
      base + model + ':streamGenerateContent',
      base + model + ':generateContent',
      base + other + ':generateContent',
    ]);
    console.log('PASS Chrome Gemini 모델별 잔여량, 채팅·일정 전송, 재열기, 키보드 초점, 480×440');
  } finally {
    await page.evaluate(() => qa.restoreModelMock());
    await page.setViewportSize(viewport);
  }
}
