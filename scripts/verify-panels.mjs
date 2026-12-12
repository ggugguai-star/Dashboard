import assert from 'node:assert/strict';

export async function verifyPanels(page) {
  const initialView = page.viewportSize();
  const initialScale = await page.evaluate(async () => (await import('./js/session.js')).sessionState.userScale);
  try {
    for (const [width,height] of [[480,440],[500,540],[840,640],[992,672]]) {
      await page.setViewportSize({width,height});
      const failures = await page.evaluate(async () => {
        const {applyScale} = await import('./js/display.js');
        const {openWidgetSourceDialog} = await import('./js/widget-manager.js');
        const {openCatEditPopup, showIconPicker} = await import('./js/icon-picker.js');
        const {sessionState} = await import('./js/session.js');
        const $ = sel => document.querySelector(sel);
        const frame = () => new Promise(done => requestAnimationFrame(done));
        const errors = [];
        for (const scale of [80,100,130]) {
          applyScale(scale);
          await frame();
          const report = label => errors.push(scale+'% '+label);
          function inspect(sel, fields) {
            const root = $(sel);
            const r = root.getBoundingClientRect();
            if (r.width < 10 || r.left < -1 || r.right > innerWidth+1 || r.top < -1 || r.bottom > innerHeight+1)
              report(sel+' 창 위치');
            for (const node of [root,...root.querySelectorAll('*')]) {
              if (!node.offsetWidth || node.matches('textarea,input,select')) continue;
              if (node.scrollWidth > node.clientWidth+2 ||
                  (node.scrollHeight > node.clientHeight+2 && getComputedStyle(node).overflowY === 'hidden'))
                report(sel+' 내용 잘림 '+(node.id||node.className||node.tagName));
            }
            for (const field of fields) {
              const node = root.querySelector(field);
              if (!node) throw new Error(sel+' '+field+' 없음');
              node.scrollIntoView({block:'nearest',behavior:'instant'});
              const b = node.getBoundingClientRect();
              const target = document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
              if (!node.contains(target) || b.left < r.left-1 || b.right > r.right+1 ||
                  b.top < r.top-1 || b.bottom > r.bottom+1) report(sel+' 접근 불가 '+field);
            }
          }
          $('#quickSettings').click();
          for (const [tab,field] of Object.entries({display:'#spScaleSlider',widgets:'#spAddWidgetBtn',google:'#spWeeklyId',appconfig:'#spImportBtn'})) {
            $('.sp-tab[data-tab='+tab+']').click();
            await frame();
            inspect('.settings-panel',[field,'.sp-apply-btn','.sp-close']);
          }
          $('.sp-close').click();
          $('#quickAdd').click();
          inspect('.widget-type-panel',['.widget-type-opt:first-child','.widget-type-opt:last-child','#widgetTypeCancel']);
          $('#widgetTypeCancel').click();
          for (const w of sessionState._widgetGridState.widgets) {
            if (w.type === 'category') continue;
            await openWidgetSourceDialog(w.id);
            inspect('#widgetSourceDialog .widget-source-panel',['#wsfTitle','#widgetSourceSave']);
            if (w.type === 'gemini') {
              $('#wsfGeminiKeyGuide').click();
              inspect('.gemini-key-guide-panel',['#geminiKeyGuideClose']);
              $('#geminiKeyGuideClose').click();
            }
            $('#widgetSourceCancel').click();
          }
          $('#quickPlan').click();
          inspect('#planner',['#planText','#planSubmit']);
          $('#planner [data-close]').click();
          $('#quickFind').click();
          inspect('#finder',['#query','#matches button:last-child']);
          $('#finder [data-close]').click();
          openCatEditPopup({},0);
          await frame();
          inspect('.cep-panel',['#cepNameInput','.cep-save']);
          $('#cepTypeDrive').click();
          inspect('.cep-panel',['#cepDriveRootInput','.cep-icon-btn:last-child','#cepSubInput','.cep-save']);
          $('.cep-cancel').click();
          showIconPicker(innerWidth-10,innerHeight-10);
          $('.icp-tab:nth-child(2)').click();
          inspect('#icpPopup',['#icpSearch','.icp-icon-btn:last-child','.icp-confirm-btn']);
          $('.icp-cancel-btn').click();
          $('.widget-cell[data-widget-id="cal-1"] .cal-add-nb').click();
          inspect('#evDialog .evd-panel',['#evdTitle','#evdSaveBtn','#evdDateChip']);
          $('#evdDateChip').click();
          inspect('#evdDatePicker',['.evd-dp-day:last-child']);
          $('#evdStartChip').click();
          inspect('#evdTimePicker',['.evd-tp-item:last-child']);
          $('.evd-btn-cancel').click();
        }
        return errors;
      });
      assert.deepEqual(failures,[],width+'×'+height+' '+JSON.stringify(failures));
    }
  } finally {
    await page.setViewportSize(initialView);
    await page.evaluate(async value => (await import('./js/display.js')).applyScale(value),initialScale);
    // Let the calendar finish replacing its day buttons after viewport restoration.
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    await page.locator('.widget-cell[data-widget-id="cal-1"] .cday.sel').waitFor({state:'visible'});
  }
}
