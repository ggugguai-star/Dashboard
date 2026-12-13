/**
 * gemini.js — Gemini API (순수 fetch·SSE·첨부 전처리)
 */

import { accountForResponse, DEFAULT_GEMINI_MODEL, modelInfo } from './js/gemini-usage.js';
export { DEFAULT_GEMINI_MODEL, GEMINI_MODELS } from './js/gemini-usage.js';
export const LARGE_FILE_BYTES = 10 * 1024 * 1024;

export function generationConfig(model, options) {
  return model === 'gemini-4-hydrogen'
    ? {...options, thinkingConfig:{thinkingLevel:'LOW'}} : options;
}

// Keep older saved configurations compatible without allowing arbitrary endpoints.
export function buildGenerateUrl(model, stream) {
  const m = modelInfo(model).id;
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return 'https://generativelanguage.googleapis.com/v1beta/models/' + m + ':' + action;
}

/** @param {number} status @param {string} [bodyText] */
export function normalizeGeminiError(status, bodyText = '') {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed?.error?.message || parsed?.error?.status || '';
  } catch {
    detail = bodyText?.slice(0, 200) || '';
  }
  if (status === 401 || status === 403) {
    return { error: 'API 키가 유효하지 않습니다', code: status };
  }
  if (status === 429) {
    return {
      error: '요청 한도에 도달했어요. AI Studio에서 분당·일일 한도를 확인하거나 다른 무료 모델을 선택하세요.',
      code: status,
    };
  }
  if (status >= 500) {
    return { error: `Gemini 서버 오류 (${status})`, code: status };
  }
  return { error: status === 400 && /api.key/i.test(detail) ? 'API 키를 확인하세요' : `요청 실패 (${status}) · 입력이나 첨부 파일을 확인하세요`, code: status };
}

/**
 * @param {Array<{role:string,text?:string,parts?:object[]}>} messages
 * @param {object[]} [extraParts] — 마지막 user 턴에 병합
 */
export function buildContentsFromMessages(messages, extraParts = []) {
  const contents = [];
  const list = Array.isArray(messages) ? messages : [];
  for (let i = 0; i < list.length; i += 1) {
    const msg = list[i];
    const role = msg.role === 'model' ? 'model' : 'user';
    const parts = [];
    if (msg.text) parts.push({ text: msg.text });
    if (Array.isArray(msg.parts)) parts.push(...msg.parts);
    const isLastUser = role === 'user' && i === list.length - 1;
    if (isLastUser && extraParts.length) parts.push(...extraParts);
    if (parts.length) contents.push({ role, parts });
  }
  if (extraParts.length && (list.length === 0 || list[list.length - 1]?.role === 'model')) {
    contents.push({ role: 'user', parts: [...extraParts, { text: '' }] });
  }
  return contents;
}

/** @param {string} mime @param {string} base64 */
export function readFileAsBase64Part(mime, base64) {
  return { inlineData: { mimeType: mime, data: base64 } };
}

/** @param {string} uri @param {string} mime */
export function readFileUriPart(uri, mime) {
  return { fileData: { mimeType: mime, fileUri: uri } };
}

/**
 * SSE 청크에서 텍스트 델타 추출 (node 테스트용)
 * @param {string} chunk
 */
export function extractTextFromSseChunk(chunk) {
  let out = '';
  const lines = String(chunk || '').split('\n');
  for (const line of lines) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const json = JSON.parse(payload);
      const parts = json?.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        if (p.text && !p.thought) out += p.text;
      }
    } catch {
      // ignore partial JSON
    }
  }
  return out;
}

/**
 * @param {{ apiKey:string, model?:string, messages:object[], attachmentParts?:object[], onChunk?:(t:string)=>void, signal?:AbortSignal }} opts
 */
export async function streamGenerateContent({
  apiKey, model = DEFAULT_GEMINI_MODEL, messages, attachmentParts = [], onChunk, signal,
}) {
  if (modelInfo(model).id !== model) return { error: '지원하는 Gemini 모델을 선택하세요.' };
  if (!apiKey) return { error: 'API 키가 설정되지 않았습니다' };
  const recent = messages.slice(-11);
  if (recent[0]?.role === 'model') recent.shift();
  const contents = buildContentsFromMessages(recent, attachmentParts);
  if (!contents.length) return { error: '메시지가 비어 있습니다' };
  const url = buildGenerateUrl(model, true);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key':apiKey },
      body: JSON.stringify({ contents, generationConfig:generationConfig(model,{maxOutputTokens:4096}) }),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') return { aborted: true };
    return { error: e?.message || '네트워크 오류' };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    accountForResponse(model,res.status,text);
    return normalizeGeminiError(res.status, text);
  }
  accountForResponse(model,res.status);
  const reader = res.body?.getReader();
  if (!reader) return { error: '스트림을 읽을 수 없습니다' };
  const decoder = new TextDecoder();
  let full = '';
  let buffer = '';
  let stopped = false, interrupted = false;
  const flushSseText = (chunk) => {
    if (!chunk.startsWith('data:')) return;
    const payload = chunk.slice(5).trim();
    if (payload === '[DONE]') return;
    try {
      const event = JSON.parse(payload);
      const reason = event.candidates?.[0]?.finishReason;
      if (event.error || event.promptFeedback?.blockReason || (reason && reason !== 'STOP')) interrupted = true;
      if (reason === 'STOP') stopped = true;
    } catch { interrupted = true; }
    const delta = extractTextFromSseChunk(chunk);
    if (!delta) return;
    full += delta;
    if (typeof onChunk === 'function') onChunk(full);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let lineBreak;
    while ((lineBreak = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, lineBreak);
      buffer = buffer.slice(lineBreak + 1);
      if (line.trim()) flushSseText(line);
    }

  }
  buffer += decoder.decode();
  if (buffer.trim()) flushSseText(buffer);
  if (interrupted || (full.trim() && !stopped)) return {error:'답변이 끝까지 도착하지 않아 저장하지 않았어요. 입력과 첨부를 확인한 뒤 다시 시도하세요.'};
  return full.trim() ? { text: full } : { error: '응답이 비어 있어요. 내용을 확인해 주세요.' };
}

/** @param {ArrayBuffer} arrayBuffer */
export async function extractDocxText(arrayBuffer) {
  try {
    await import('./vendor/mammoth.browser.min.js');
    const mammoth = globalThis.mammoth;
    const result = await mammoth.extractRawText({ arrayBuffer });
    return { text: result?.value || '' };
  } catch (e) {
    return { error: e?.message || 'DOCX 추출 실패' };
  }
}

/** @param {ArrayBuffer} arrayBuffer */
export async function extractXlsxText(arrayBuffer) {
  try {
    const XLSX = await import('./vendor/xlsx.mjs');
    const wb = XLSX.read(arrayBuffer, { type: 'array' });
    const visible = wb.SheetNames.filter((_,i)=>!wb.Workbook?.Sheets?.[i]?.Hidden);
    if (!visible.length) return {error:'표시할 수 있는 시트가 없어요.'};
    const sheets = visible.map(name => {
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
      return visible.length === 1 ? csv : '[' + name + ']\n' + csv;
    });
    return {text:sheets.join('\n\n'),sheetCount:visible.length};
  } catch (e) {
    return { error: e?.message || 'XLSX 추출 실패' };
  }
}

/** @param {ArrayBuffer} buf */
export function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
