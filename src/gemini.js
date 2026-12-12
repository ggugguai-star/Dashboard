/**
 * gemini.js — Gemini API (순수 fetch·SSE·첨부 전처리)
 */

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_MODELS = [{ id: DEFAULT_GEMINI_MODEL, label:'Gemini 3.5 Flash-Lite · 무료 등급 지원' }];
export const LARGE_FILE_BYTES = 10 * 1024 * 1024;

// Accept legacy saved model IDs, but only send to the free-tier supported model.
export function buildGenerateUrl(model, stream) {
  const m = GEMINI_MODELS.find(item => item.id === model)?.id || DEFAULT_GEMINI_MODEL;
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
      error: '사용 한도에 도달했어요. AI Studio 한도를 확인하고 나중에 다시 시도하세요.',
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
  apiKey, model, messages, attachmentParts = [], onChunk, signal,
}) {
  if (!apiKey) return { error: 'API 키가 설정되지 않았습니다' };
  const recent = messages.slice(-11);
  if (recent[0]?.role === 'model') recent.shift();
  const contents = buildContentsFromMessages(recent, attachmentParts);
  if (!contents.length) return { error: '메시지가 비어 있습니다' };
  const url = buildGenerateUrl(model || DEFAULT_GEMINI_MODEL, true);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key':apiKey },
      body: JSON.stringify({ contents, generationConfig:{maxOutputTokens:4096} }),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') return { aborted: true };
    return { error: e?.message || '네트워크 오류' };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return normalizeGeminiError(res.status, text);
  }
  const reader = res.body?.getReader();
  if (!reader) return { error: '스트림을 읽을 수 없습니다' };
  const decoder = new TextDecoder();
  let full = '';
  let buffer = '';
  const flushSseText = (chunk) => {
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

    const parts = buffer.split('\n\n');
    if (parts.length > 1) {
      buffer = parts.pop() || '';
      for (const block of parts) flushSseText(block);
    }
  }
  if (buffer.trim()) flushSseText(buffer);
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
    const name = wb.SheetNames?.[0];
    if (!name) return { text: '' };
    const sheet = wb.Sheets[name];
    return { text: XLSX.utils.sheet_to_csv(sheet) };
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
