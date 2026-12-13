/**
 * gemini 골든셋 — URL·에러·메시지·SSE 파서
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {accountForResponse, GEMINI_MODELS, modelInfo, nextReset, quotaDay, setUsed, usageFor} from './js/gemini-usage.js';
import {extractPlan} from './js/planner.js';
import {
  buildGenerateUrl,
  normalizeGeminiError,
  buildContentsFromMessages,
  extractTextFromSseChunk,
  readFileAsBase64Part,
  streamGenerateContent,
  DEFAULT_GEMINI_MODEL,
} from './gemini.js';

describe('buildGenerateUrl', () => {
  it('limits every destination to a tested model and ignores unknown stored values', () => {
    assert.equal(new Set(GEMINI_MODELS.map(m=>m.id)).size, GEMINI_MODELS.length);
    for (const {id} of GEMINI_MODELS) {
      assert.equal(new URL(buildGenerateUrl(id,true)).pathname, '/v1beta/models/'+id+':streamGenerateContent');
    }
    assert.equal(modelInfo('unknown').id, DEFAULT_GEMINI_MODEL);
    assert.equal(GEMINI_MODELS.length,6);
    assert.ok(GEMINI_MODELS.every(m=>m.id.startsWith('gemini-')));
    for(const id of ['gemma-4-26b-a4b-it','gemma-4-31b-it']){
      assert.equal(modelInfo(id,true).id,DEFAULT_GEMINI_MODEL);
      assert.equal(modelInfo(id).id,DEFAULT_GEMINI_MODEL);
      assert.ok(!buildGenerateUrl(id,true).includes('gemma'));
    }
  });
  it('keeps the key out of the stream URL', () => {
    const url = buildGenerateUrl('gemini-2.5-flash-lite', true, 'test-key');
    assert.ok(url.includes('streamGenerateContent'));
    assert.ok(url.includes('alt=sse'));
    assert.ok(!url.includes('test-key'));
    assert.equal(new URL(url).searchParams.has('key'), false);
    assert.ok(url.includes(DEFAULT_GEMINI_MODEL));
  });

  it('builds non-stream URL', () => {
    const url = buildGenerateUrl(DEFAULT_GEMINI_MODEL, false, 'k');
    assert.ok(url.includes('generateContent'));
    assert.ok(!url.includes('alt=sse'));
  });
});

describe('무료 모델 사용량', () => {
  it('재실행 후에도 모델별 보정값을 불러오고 날짜와 횟수만 보관한다', async () => {
    const data = new Map();
    const descriptor = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
    try {
      Object.defineProperty(globalThis,'localStorage',{ configurable:true, value:{
        getItem:key=>data.get(key) ?? null, setItem:(key,value)=>data.set(key,value),
      }});
      const now = Date.parse('2026-12-12T18:00:00Z');
      const id = 'gemini-3.1-flash-lite';
      assert.equal(setUsed(id,9,now),true);
      accountForResponse(id,200,'',now);
      const fresh = await import('./js/gemini-usage.js?reload');
      assert.equal(fresh.usageFor(id,now).remaining,490);
      assert.deepEqual(JSON.parse([...data.values()][0]),{day:'2026-12-12',used:10});
      assert.equal(fresh.usageFor(id,nextReset(now)).used,0);
    } finally {
      if (descriptor) Object.defineProperty(globalThis,'localStorage',descriptor);
      else delete globalThis.localStorage;
    }
  });
  it('미국 태평양 자정에서 일일 한도를 초기화하며 일광절약시간 전환을 반영한다', () => {
    for (const iso of ['2026-03-08T08:00:00Z','2026-03-09T07:00:00Z','2026-11-01T07:00:00Z','2026-11-02T08:00:00Z']) {
      const reset = Date.parse(iso);
      assert.notEqual(quotaDay(reset-1),quotaDay(reset));
      assert.equal(nextReset(reset-1),reset);
      const id = 'gemini-3.8-flash';
      setUsed(id,19,reset-100);
      assert.equal(usageFor(id,reset-1).remaining,1);
      assert.equal(usageFor(id,reset).remaining,20);
    }
  });
  it('정상 수신만 모델별 합산하고 분당 제한과 하루 소진을 구분한다', () => {
    const id = 'gemini-3.6-flash', now = Date.parse('2026-12-12T18:00:00Z');
    assert.equal(setUsed(id,21,now),false);
    assert.equal(setUsed(id,-1,now),false);
    assert.equal(setUsed(id,1.5,now),false);
    setUsed(id,2,now);
    for (const status of [200,403,429,500]) accountForResponse(id,status,'RequestsPerMinute',now);
    assert.equal(usageFor(id,now).remaining,17);
    assert.equal(usageFor(DEFAULT_GEMINI_MODEL,now).remaining,500);
    accountForResponse(id,429,'GenerateRequestsPerDayPerProjectPerModel-FreeTier',now);
    assert.equal(usageFor(id,now).remaining,0);
  });
  it('지원이 끝난 모델을 직접 지정하면 채팅과 일정 모두 전송 없이 거부한다',async t=>{
    let calls = 0;
    t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected request');});
    const used=usageFor(DEFAULT_GEMINI_MODEL).used;
    for(const model of ['gemma-4-26b-a4b-it','gemma-4-31b-it']){
      const result = await extractPlan({apiKey:'test',model,text:'시연'});
      assert.match(result.error,/모델/);
      const chat=await streamGenerateContent({apiKey:'test',model,messages:[{role:'user',text:'시연'}]});
      assert.match(chat.error,/모델/);
      assert.equal(setUsed(model,8),false);
      accountForResponse(model,200);
      assert.equal(usageFor(DEFAULT_GEMINI_MODEL).used,used);
    }
    assert.equal(calls,0);
  });
  it('Hydrogen에만 LOW를 보내고 개별 사용량을 계산한다',async t=>{
    const model='gemini-4-hydrogen', calls=[];
    assert.equal(usageFor(model).daily,20);
    assert.equal(usageFor(model).rpm,5);
    const used=usageFor(model).used;
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
      calls.push({path:new URL(url).pathname,config:JSON.parse(opts.body).generationConfig});
      if(url.includes('streamGenerateContent'))return new Response('data: {"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"확인"}]}}]}\n\n');
      return Response.json({candidates:[{content:{parts:[{text:'{"items":[]}'}]}}]});
    });
    const opt={apiKey:'test',messages:[{role:'user',text:'시연'}]};
    assert.equal((await streamGenerateContent({...opt,model})).text,'확인');
    assert.deepEqual((await extractPlan({apiKey:'test',model,text:'시연'})).items,[]);
    assert.equal(usageFor(model).used,used+2);
    assert.equal((await streamGenerateContent(opt)).text,'확인');
    assert.equal(usageFor(model).used,used+2);
    for(const c of calls.slice(0,2)){
      assert.ok(c.path.includes('/'+model+':'));
      assert.deepEqual(c.config.thinkingConfig,{thinkingLevel:'LOW'});
    }
    assert.equal(calls[1].config.responseMimeType,'application/json');
    assert.ok(calls[1].config.responseJsonSchema.properties.items);
    assert.equal(calls[2].config.thinkingConfig,undefined);
  });
});

describe('normalizeGeminiError', () => {
  it('maps 401 to invalid key', () => {
    const err = normalizeGeminiError(401, '{}');
    assert.match(err.error, /유효하지/);
    assert.equal(err.code, 401);
  });

  it('maps 429 to quota message', () => {
    const err = normalizeGeminiError(429, '');
    assert.match(err.error, /한도/);
  });
});

describe('buildContentsFromMessages', () => {
  it('converts user and model roles', () => {
    const contents = buildContentsFromMessages([
      { role: 'user', text: '안녕' },
      { role: 'model', text: '반가워요' },
    ]);
    assert.equal(contents.length, 2);
    assert.equal(contents[0].role, 'user');
    assert.equal(contents[0].parts[0].text, '안녕');
    assert.equal(contents[1].role, 'model');
  });

  it('merges extra parts into last user turn', () => {
    const part = readFileAsBase64Part('image/png', 'abc');
    const contents = buildContentsFromMessages([{ role: 'user', text: '보기' }], [part]);
    assert.equal(contents[0].parts.length, 2);
    assert.ok(contents[0].parts[1].inlineData);
  });
});

describe('extractTextFromSseChunk', () => {
  it('parses SSE data line', () => {
    const chunk = 'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}]}\n\n';
    assert.equal(extractTextFromSseChunk(chunk), 'Hi');
  });

  it('accumulates multiple parts', () => {
    const chunk = [
      'data: {"candidates":[{"content":{"parts":[{"text":"A"}]}}]}',
      'data: {"candidates":[{"content":{"parts":[{"text":"B"}]}}]}',
    ].join('\n');
    assert.equal(extractTextFromSseChunk(chunk), 'AB');
  });
});
