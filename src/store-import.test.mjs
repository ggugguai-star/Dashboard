/**
 * store-import 골든셋 — export/import·검증
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  createEmptyState,
  seedDefaultWidgets,
  exportState,
  importState,
  validateImportState,
  normalizeImportedState,
  updateWidgetSource,
} from './store.js';

describe('exportState', () => {
  it('includes secrets when includeKeys true', () => {
    const base = seedDefaultWidgets(createEmptyState());
    base.secrets = { geminiApiKey: 'test-key' };
    const json = exportState(base, { includeKeys: true });
    const parsed = JSON.parse(json);
    assert.equal(parsed.secrets.geminiApiKey, 'test-key');
  });

  it('strips secrets when includeKeys false', () => {
    const base = seedDefaultWidgets(createEmptyState());
    base.secrets = { geminiApiKey: 'test-key' };
    const json = exportState(base, { includeKeys: false });
    const parsed = JSON.parse(json);
    assert.deepEqual(parsed.secrets, {});
  });
});

describe('importState', () => {
  it('백업에 창 투명도와 배율을 독립적으로 보존한다', () => {
    const state = seedDefaultWidgets(createEmptyState());
    assert.equal(state.settings.windowTransparency, 0);
    state.settings.scale = 125;
    for (const value of [0, 1, 37, 70]) {
      state.settings.windowTransparency = value;
      const {settings} = importState(exportState(state));
      assert.equal(settings.windowTransparency, value);
      assert.equal(settings.scale, 125);
    }
  });
  it('구버전 또는 잘못된 투명도는 불투명으로 되돌린다', () => {
    const state = seedDefaultWidgets(createEmptyState());
    for (const value of [undefined, null, '20', -1, 0.5, 71, 100]) {
      state.settings.windowTransparency = value;
      assert.equal(importState(JSON.stringify(state)).settings.windowTransparency, 0);
    }
  });
  it('이전 모델 선택만 복구하고 대화 기록과 유효한 선택을 보존한다', () => {
    const base=seedDefaultWidgets(createEmptyState());
    const w=base.widgets.find(w=>w.type==='gemini');
    w.config={model:'gemma-4-31b-it',activeChatId:'old'};
    base.geminiChats=[{id:'old',widgetId:w.id,model:w.config.model,messages:[{role:'model',text:'기존 답변'}]}];
    const restored=importState(exportState(base));
    const config=s=>s.widgets.find(item=>item.id===w.id).config;
    assert.deepEqual(config(restored),{model:'gemini-3.5-flash-lite',activeChatId:'old'});
    assert.deepEqual(restored.geminiChats,base.geminiChats);
    const valid=updateWidgetSource(restored,w.id,{config:{model:'gemini-4-hydrogen'}});
    assert.equal(config(importState(exportState(valid))).model,'gemini-4-hydrogen');
    assert.equal(config(updateWidgetSource(valid,w.id,{config:{model:'gemma-4-26b-a4b-it'}})).model,'gemini-3.5-flash-lite');
  });
  it('imports valid state with geminiChats fallback', () => {
    const base = seedDefaultWidgets(createEmptyState());
    base.secrets = { geminiApiKey: 'k' };
    base.geminiChats = [{ id: 'chat-1', widgetId: 'ai-1', title: 't', messages: [] }];
    const text = exportState(base, {includeKeys:true});
    const imported = importState(text);
    assert.equal(imported.secrets.geminiApiKey, 'k');
    assert.equal(imported.geminiChats.length, 1);
  });

  it('rejects invalid JSON', () => {
    assert.throws(() => importState('{bad'), /Invalid state JSON/);
  });

  it('rejects future schema', () => {
    const bad = JSON.stringify({ schema: SCHEMA_VERSION + 1, widgets: [] });
    assert.throws(() => importState(bad), /Unsupported schema version/);
  });

  it('rejects missing widgets array', () => {
    assert.throws(() => importState('{"schema":3}'), /Invalid state JSON/);
  });
});

describe('validateImportState', () => {
  it('accepts minimal valid object', () => {
    const v = validateImportState({ schema: 3, widgets: [] });
    assert.equal(v.ok, true);
  });
});

describe('normalizeImportedState', () => {
  it('fills geminiChats when absent', () => {
    const n = normalizeImportedState({ schema: 3, widgets: [] });
    assert.deepEqual(n.geminiChats, []);
    assert.deepEqual(n.secrets, {});
  });
});
