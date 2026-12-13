import { dashboardActions, sessionState } from "./session.js";
import { tDialogOpen, tInvoke, openExternalUrl } from "./native-bridge.js";
import { modelInfo, sensitive, usageFor } from './gemini-usage.js';
import { bindModelControl, bindUsageCorrection } from './gemini-controls.js';
import {
  LARGE_FILE_BYTES,
  arrayBufferToBase64,
  extractDocxText,
  extractXlsxText,
  readFileAsBase64Part,
  streamGenerateContent,
} from "../gemini.js";
import {
  appendGeminiMessage,
  createGeminiChat,
  getGeminiChat,
  listGeminiChatsForWidget,
  saveState,
  setActiveGeminiChat,
  updateGeminiChatTitle,
} from "../store.js";
import { icon as desktopIcon } from "./desktop.js";
import {
  CLOCK_TIMEZONES,
  _ensureGeminiStreamingBubble,
  _gemPendingAttach,
  _gemStreamAbort,
  _scheduleGeminiReveal,
  _stopGeminiReveal,
  _stopPointerOnGeminiInput,
} from "./local-cards.js";
import { _escapeHtml, showToast } from "./ui-utils.js";
import { _appendChGear, renderBrandIcon } from "./widget-icons.js";

export function _getGeminiApiKey() {
  return sessionState.deviceKey || sessionState._widgetGridState?.secrets?.geminiApiKey?.trim() || '';
}

export async function setDeviceKey(key) {
  try {
    if (key) await tInvoke('gemini_key_save', {key});
    else await tInvoke('gemini_key_clear');
    sessionState.deviceKey = key;
    if (key) localStorage.setItem('deviceKeyEnabled','1');
    else localStorage.removeItem('deviceKeyEnabled');
    localStorage.removeItem('geminiApiKey');
    if (sessionState._widgetGridState?.settings) delete sessionState._widgetGridState.settings.geminiApiKey;
    if (sessionState._widgetGridState?.secrets) delete sessionState._widgetGridState.secrets.geminiApiKey;
    return true;
  } catch {
    showToast('Windows 자격 증명 관리자에 키 변경을 반영하지 못했습니다.');
    return false;
  }
}

// Preserve object references held by grid gestures, sticky notes and running timers.
function mergeChat(next) {
  sessionState._widgetGridState.geminiChats = next.geminiChats;
  for (const w of sessionState._widgetGridState.widgets) {
    if (w.type === 'gemini') w.config = next.widgets.find(v => v.id === w.id)?.config || {};
  }
}

export function _populateGeminiModelSelect(sel, selected) {
  if (!sel) return;
  bindModelControl(sel,selected,document.getElementById('wsfGeminiQuota'));
  const input = document.getElementById('wsfUsed');
  input.closest('details').open = false;
  bindUsageCorrection(sel,input,document.getElementById('wsfAdjust'));
  document.getElementById('wsfGeminiLimit').onclick = () => void openExternalUrl('https://aistudio.google.com/rate-limit');
}

const badgeLabel = widget => modelInfo(widget.config?.model).label.replace(/^Gemini /,'');

export function openGeminiKeyGuideModal() {
  document.getElementById('geminiKeyGuideDialog')?.classList.add('open');
}

export function closeGeminiKeyGuideModal() {
  document.getElementById('geminiKeyGuideDialog')?.classList.remove('open');
}

export function createGeminiWidgetNode(widget) {
  const sid = widget.id;
  const node = document.createElement('div');
  node.className = 'gc gemini-widget';
  node.dataset.widgetId = sid;
  node.dataset.widgetType = 'gemini';
  node.style.display = 'flex';
  node.style.flexDirection = 'column';

  const ch = document.createElement('div');
  ch.className = 'ch';
  const chIcon = document.createElement('span');
  chIcon.className = 'ch-icon ch-icon-gemini';
  renderBrandIcon(chIcon, 'gemini', 18);
  const chTitle = document.createElement('span');
  chTitle.className = 'ch-title';
  chTitle.textContent = widget.title || 'Gemini';
  const badge = document.createElement('span');
  badge.className = 'gem-model-badge';
  badge.id = `gemModelBadge_${sid}`;
  badge.textContent = badgeLabel(widget);
  ch.appendChild(chIcon);
  ch.appendChild(chTitle);
  ch.appendChild(badge);
  _appendChGear(ch, sid);
  node.appendChild(ch);

  const body = document.createElement('div');
  body.className = 'gem-body';

  const sidebar = document.createElement('div');
  sidebar.className = 'gem-sidebar';
  sidebar.id = `gemSidebar_${sid}`;
  const history = document.createElement('button');
  history.type = 'button';
  history.title = '이전 대화 및 새 대화';
  history.className = 'gem-history';
  history.append(desktopIcon('history'));
  history.onclick = () => body.classList.toggle('show-history');
  ch.insertBefore(history,ch.querySelector('.ch-gear'));
  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'gem-new-chat';
  newBtn.id = `gemNewChat_${sid}`;
  newBtn.textContent = '+ 새 대화';
  const chatList = document.createElement('div');
  chatList.className = 'gem-chat-list';
  chatList.id = `gemChatList_${sid}`;
  sidebar.appendChild(newBtn);
  sidebar.appendChild(chatList);

  const main = document.createElement('div');
  main.className = 'gem-main';
  const messages = document.createElement('div');
  messages.className = 'gem-messages';
  messages.id = `gemMessages_${sid}`;
  const streamEl = document.createElement('div');
  streamEl.className = 'gem-stream';
  streamEl.id = `gemStream_${sid}`;
  const attachPreview = document.createElement('div');
  attachPreview.className = 'gem-attach-preview';
  attachPreview.id = `gemAttach_${sid}`;
  const inputRow = document.createElement('div');
  inputRow.className = 'gem-input-row';
  const attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'gem-attach-btn';
  attachBtn.id = `gemAttachBtn_${sid}`;
  attachBtn.append(desktopIcon('paperclip'));
  attachBtn.title = '파일 첨부 · 파일당 최대 10MB';
  const textarea = document.createElement('textarea');
  textarea.id = `gemInput_${sid}`;
  textarea.placeholder = '메시지 입력';
  textarea.setAttribute('aria-label','Gemini 메시지');
  textarea.rows = 1;
  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'gem-send-btn';
  sendBtn.id = `gemSend_${sid}`;
  sendBtn.textContent = '전송';
  _stopPointerOnGeminiInput(textarea);
  _stopPointerOnGeminiInput(attachBtn);
  _stopPointerOnGeminiInput(sendBtn);
  inputRow.appendChild(attachBtn);
  inputRow.appendChild(textarea);
  inputRow.appendChild(sendBtn);
  main.appendChild(messages);
  main.appendChild(streamEl);
  main.appendChild(attachPreview);
  main.appendChild(inputRow);
  body.appendChild(sidebar);
  body.appendChild(main);
  node.appendChild(body);
  return node;
}

function renderGeminiChatList(widgetId) {
  const listEl = document.getElementById(`gemChatList_${widgetId}`);
  const widget = sessionState._widgetGridState?.widgets?.find((w) => w.id === widgetId);
  if (!listEl || !widget) return;
  const chats = listGeminiChatsForWidget(sessionState._widgetGridState, widgetId);
  const activeId = widget.config?.activeChatId;
  listEl.innerHTML = '';
  for (const c of chats) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `gem-chat-item${c.id === activeId ? ' is-active' : ''}`;
    btn.textContent = c.title || '새 대화';
    btn.dataset.chatId = c.id;
    btn.onclick = (e) => {
      e.stopPropagation();
      void selectGeminiChat(widgetId, c.id);
    };
    listEl.appendChild(btn);
  }
}

export function connectCard(box, symbol, heading, text, label, action) {
  const content = document.createElement('div');
  content.className = 'gem-welcome';
  const title = document.createElement('b');
  title.textContent = heading;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'connect-action';
  button.textContent = label;
  button.onclick = e => { e.stopPropagation(); action(); };
  content.append(desktopIcon(symbol), title, document.createTextNode(text),button);
  box.replaceChildren(content);
}

export function renderGeminiMessages(widgetId, view = sessionState._widgetGridState) {
  const box = document.getElementById(`gemMessages_${widgetId}`);
  const widget = view?.widgets?.find((w) => w.id === widgetId);
  if (!box || !widget) return;
  const apiKey = _getGeminiApiKey();
  if (!apiKey) {
    connectCard(box,'sparkles','Gemini로 정리하기','메모를 일정과 할 일로 나눠 보세요.','무료 등급 키 설정',() => dashboardActions.openWidgetSourceDialog(widgetId));
    return;
  }
  const chatId = widget.config?.activeChatId;
  const chat = chatId ? getGeminiChat(view, chatId) : null;
  if (!chat || !chat.messages?.length) {
    box.innerHTML = '<div class="gem-bubble system">최근 5회의 대화와 이번 첨부만 보냅니다. 무료 등급에는 민감한 자료를 보내지 마세요.</div>';
    return;
  }
  box.innerHTML = chat.messages.map((m) => {
    const role = m.role === 'model' ? 'model' : (m.role === 'user' ? 'user' : 'system');
    let extra = '';
    if (m.attachments?.length) {
      extra = `<div style="font-size:10px;color:var(--text3);margin-top:4px">${m.attachments.map((a) => `📎 ${_escapeHtml(a.name)}`).join(', ')}</div>`;
    }
    return `<div class="gem-bubble ${role}">${_escapeHtml(m.text || '')}${extra}</div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}

function renderGeminiAttachPreview(widgetId) {
  const el = document.getElementById(`gemAttach_${widgetId}`);
  const pending = _gemPendingAttach.get(widgetId) || [];
  if (!el) return;
  el.replaceChildren();
  for (const [index, file] of pending.entries()) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'gem-attach-chip';
    chip.title = file.name + ' 첨부 취소';
    chip.textContent = file.name + (file.sheetCount>1 ? ' · 시트 '+file.sheetCount+'개' : '') + ' ×';
    chip.onclick = () => {
      pending.splice(index,1);
      renderGeminiAttachPreview(widgetId);
    };
    el.append(chip);
  }
}

function _setGeminiStreaming(widgetId, streaming) {
  const sendBtn = document.getElementById(`gemSend_${widgetId}`);
  const attachBtn = document.getElementById(`gemAttachBtn_${widgetId}`);
  const input = document.getElementById(`gemInput_${widgetId}`);
  if (sendBtn) {
    sendBtn.textContent = streaming ? '중지' : '전송';
    sendBtn.title = streaming ? '응답 중지' : '최근 5회 대화와 첨부 전송';
  }
  const newBtn = document.getElementById('gemNewChat_' + widgetId);
  if (newBtn) newBtn.disabled = streaming;
  if (attachBtn) attachBtn.disabled = !!streaming;
  if (input) input.disabled = !!streaming;
}

const chatDrafts = new Map();
function activateChat(widgetId,next) {
  const active = state => state.widgets.find(w=>w.id===widgetId)?.config?.activeChatId;
  const previous = active(sessionState._widgetGridState);
  const nextId = active(next);
  const input = document.getElementById('gemInput_' + widgetId);
  if (previous !== nextId) {
    const drafts = chatDrafts.get(widgetId) || new Map();
    chatDrafts.set(widgetId, drafts);
    if (previous) drafts.set(previous, {text:input?.value || '',files:_gemPendingAttach.get(widgetId) || []});
    const draft = drafts.get(nextId);
    if (input) input.value = draft?.text || '';
    _gemPendingAttach.set(widgetId,draft?.files || []);
    drafts.delete(nextId);
    renderGeminiAttachPreview(widgetId);
  }
  mergeChat(next);
}
export function clearGeminiDrafts(widgetId) {
  _gemStreamAbort.get(widgetId)?.abort();
  _gemStreamAbort.delete(widgetId);
  _stopGeminiReveal(widgetId);
  if (_gemFilePickWidgetId === widgetId) _gemFilePickWidgetId = null;
  _gemPendingAttach.delete(widgetId);
  chatDrafts.delete(widgetId);
}

async function selectGeminiChat(widgetId, chatId) {
  if (_gemStreamAbort.has(widgetId)) { showToast('응답을 중지한 후 대화를 바꿔 주세요.'); return; }
  document.getElementById('gemSidebar_' + widgetId)?.parentElement.classList.remove('show-history');
  if (!sessionState._widgetGridState) return;
  activateChat(widgetId,setActiveGeminiChat(sessionState._widgetGridState, widgetId, chatId));
  renderGeminiChatList(widgetId);
  renderGeminiMessages(widgetId);
  await saveState(sessionState._widgetGridState);
}

async function newGeminiChat(widgetId) {
  if (_gemStreamAbort.has(widgetId)) return;
  document.getElementById('gemSidebar_' + widgetId)?.parentElement.classList.remove('show-history');
  if (!sessionState._widgetGridState) return;
  activateChat(widgetId,createGeminiChat(sessionState._widgetGridState, widgetId));
  renderGeminiChatList(widgetId);
  renderGeminiMessages(widgetId);
  _setGeminiStreaming(widgetId, false);
  const input = document.getElementById(`gemInput_${widgetId}`);
  if (input) {
    input.disabled = false;
    input.focus();
  }
  await saveState(sessionState._widgetGridState);
}

let _gemFilePickWidgetId = null;

function _bytesToUint8Array(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (Array.isArray(bytes)) return Uint8Array.from(bytes);
  if (bytes?.buffer instanceof ArrayBuffer) return new Uint8Array(bytes.buffer);
  return new Uint8Array(bytes || []);
}

function _ensureGemFileInput() {
  let inp = document.getElementById('gemFileInput');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file';
    inp.id = 'gemFileInput';
    inp.style.display = 'none';
    inp.accept = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.docx,.xlsx,.xls';
    inp.addEventListener('change', () => {
      const file = inp.files?.[0];
      const wid = _gemFilePickWidgetId;
      inp.value = '';
      _gemFilePickWidgetId = null;
      if (file && wid) void _processAttachmentBlob(file, wid);
    });
    document.body.appendChild(inp);
  }
  return inp;
}

async function _processAttachmentBytes(u8, fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.hwp') || lower.endsWith('.hwpx')) {
    return { error: 'HWP/HWPX는 AI 업무비서의 공문 분석에서 추가하세요.' };
  }
  const size = u8.byteLength;
  if (size > LARGE_FILE_BYTES) return { error:'무료 등급용 첨부는 파일당 10MB까지 가능합니다.' };

  if (lower.endsWith('.docx')) {
    const res = await extractDocxText(u8.buffer);
    if (res.error) return res;
    return {
      name: fileName, mime: 'text/plain', kind: 'docx',
      parts: [{ text: `[첨부: ${fileName}]\n${res.text}` }],
    };
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const res = await extractXlsxText(u8.buffer);
    if (res.error) return res;
    return {
      name: fileName, mime: 'text/plain', kind: 'xlsx', sheetCount:res.sheetCount,
      parts: [{ text: `[첨부: ${fileName}]\n${res.text}` }],
    };
  }

  let mime = 'application/octet-stream';
  if (lower.endsWith('.png')) mime = 'image/png';
  else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) mime = 'image/jpeg';
  else if (lower.endsWith('.gif')) mime = 'image/gif';
  else if (lower.endsWith('.webp')) mime = 'image/webp';
  else if (lower.endsWith('.pdf')) mime = 'application/pdf';
  else if (lower.endsWith('.txt') || lower.endsWith('.md')) mime = 'text/plain';

  const b64 = arrayBufferToBase64(u8.buffer);
  if (mime.startsWith('text/')) {
    try {
      const text = new TextDecoder().decode(u8);
      return {
        name: fileName, mime, kind: 'text',
        parts: [{ text: `[첨부: ${fileName}]\n${text}` }],
      };
    } catch {
      // fall through to base64
    }
  }
  return {
    name: fileName, mime, kind: 'inline',
    parts: [readFileAsBase64Part(mime, b64)],
  };
}

async function _processAttachmentFile(filePath, fileName) {
  let bytes;
  try {
    bytes = await tInvoke('plugin:fs|read_file', { path: filePath });
  } catch (e) {
    return { error: e?.message || '파일 읽기 실패' };
  }
  return _processAttachmentBytes(_bytesToUint8Array(bytes), fileName);
}

async function _processAttachmentBlob(file, widgetId) {
  const target = activeChatTarget(widgetId);
  try {
    const u8 = new Uint8Array(await file.arrayBuffer());
    const processed = await _processAttachmentBytes(u8, file.name || 'file');
    if (processed.error) {
      showToast(`📎 ${processed.error}`);
      return;
    }
    if (isCurrentChat(widgetId,target)) _pushGeminiAttachment(widgetId, processed);
  } catch (e) {
    showToast(`📎 첨부 실패: ${e?.message || '오류'}`);
  }
}

function _pushGeminiAttachment(widgetId, processed) {
  const list = _gemPendingAttach.get(widgetId) || [];
  const total = [...list,processed].reduce((sum,x) => sum + JSON.stringify(x.parts).length,0);
  if (total > 14*1024*1024) { showToast('첨부 용량을 줄여 주세요.'); return; }
  list.push(processed);
  _gemPendingAttach.set(widgetId, list);
  renderGeminiAttachPreview(widgetId);
}

function activeChatTarget(widgetId) {
  const widget = sessionState._widgetGridState?.widgets.find(w => w.id === widgetId);
  if (!widget) return null;
  if (!chatDrafts.has(widgetId)) chatDrafts.set(widgetId,new Map());
  return {id:widget.config?.activeChatId, drafts:chatDrafts.get(widgetId)};
}

function isCurrentChat(widgetId,target) {
  const current = activeChatTarget(widgetId);
  return !!current && current.drafts === target?.drafts && current.id === target.id;
}

async function pickGeminiAttachment(widgetId) {
  const target = activeChatTarget(widgetId);
  if (!window.__TAURI__) {
    _gemFilePickWidgetId = widgetId;
    _ensureGemFileInput().click();
    return;
  }
  try {
    const picked = await tDialogOpen({
      multiple: false,
      title: '첨부 파일 선택',
      filters: [{
        name: '지원 파일',
        extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'md', 'docx', 'xlsx', 'xls'],
      }],
    });
    if (!picked) return;
    const filePath = Array.isArray(picked) ? picked[0] : picked;
    if (!filePath) return;
    const fileName = String(filePath).split(/[\\/]/).pop() || 'file';
    const processed = await _processAttachmentFile(filePath, fileName);
    if (processed.error) {
      showToast(`📎 ${processed.error}`);
      return;
    }
    if (isCurrentChat(widgetId,target)) _pushGeminiAttachment(widgetId, processed);
  } catch (e) {
    if (!isCurrentChat(widgetId,target)) return;
    console.warn('[Gemini] dialog pick failed, using file input fallback:', e);
    _gemFilePickWidgetId = widgetId;
    _ensureGemFileInput().click();
  }
}

async function sendGeminiMessage(widgetId) {
  if (_gemStreamAbort.has(widgetId)) return;
  if (!sessionState._widgetGridState) return;
  const apiKey = _getGeminiApiKey();
  if (!apiKey) {
    showToast('먼저 Gemini 키를 설정하세요');
    openGeminiKeyGuideModal();
    return;
  }
  const widget = sessionState._widgetGridState.widgets.find((w) => w.id === widgetId);
  if (!widget) return;
  const input = document.getElementById(`gemInput_${widgetId}`);
  const streamEl = document.getElementById(`gemStream_${widgetId}`);
  const text = input?.value?.trim() || '';
  const pending = _gemPendingAttach.get(widgetId) || [];
  if (!text && !pending.length) return;
  const model = modelInfo(widget.config?.model).id;
  if (!usageFor(model).remaining) {showToast('앱에서 집계한 한도를 소진했습니다. AI Studio에서 사용량을 확인하세요.');return;}
  const prior = getGeminiChat(sessionState._widgetGridState,widget.config?.activeChatId);
  const parts = [...(prior?.messages||[]).filter(m=>['user','model'].includes(m.role)).slice(-10),...pending];
  if ([text,...parts.flatMap(m=>[m.name,m.text,...(m.parts||[]).map(p=>p.text)])].some(t=>t && sensitive(t))) {
    showToast('대화나 첨부에 개인정보 또는 내부 자료로 보이는 문구가 있습니다. 내용을 확인하거나 새 대화를 시작하세요.');
    return;
  }

  let chatId = widget.config?.activeChatId;
  if (!chatId) {
    mergeChat(createGeminiChat(sessionState._widgetGridState, widgetId));
    chatId = sessionState._widgetGridState.widgets.find((w) => w.id === widgetId)?.config?.activeChatId;
  }
  if (!chatId) return;

  const attachMeta = pending.map((p) => ({ name: p.name, mime: p.mime, kind: p.kind }));
  const attachParts = pending.flatMap((p) => p.parts || []);
  const userMsg = { role: 'user', text: text || '(첨부 파일)', attachments: attachMeta };
  const previewState = appendGeminiMessage(sessionState._widgetGridState, chatId, userMsg);
  if (input) input.value = '';
  _gemPendingAttach.set(widgetId, []);
  renderGeminiAttachPreview(widgetId);
  renderGeminiMessages(widgetId,previewState);
  renderGeminiChatList(widgetId);

  const chat = getGeminiChat(previewState, chatId);
  const messages = (chat?.messages || []).filter((m) => m.role === 'user' || m.role === 'model');

  _setGeminiStreaming(widgetId, true);
  if (streamEl) streamEl.textContent = '응답 생성 중…';
  _ensureGeminiStreamingBubble(widgetId);
  const abort = new AbortController();
  _gemStreamAbort.set(widgetId, abort);

  let result;
  try {
    result = await streamGenerateContent({
      apiKey, model, messages, attachmentParts: attachParts,
      onChunk: (full) => _scheduleGeminiReveal(widgetId, full),
      signal: abort.signal,
    });
  } catch {
    result = abort.signal.aborted ? {aborted:true} : {error:'응답이 끊겼어요. 연결을 확인하세요.'};
  }

  if (_gemStreamAbort.get(widgetId) !== abort) return;
  _gemStreamAbort.delete(widgetId);
  _setGeminiStreaming(widgetId, false);
  if (streamEl) streamEl.textContent = '';
  _stopGeminiReveal(widgetId);

  if (!sessionState._widgetGridState.widgets.some(w=>w.id===widgetId)) return;
  if (result.aborted || result.error || abort.signal.aborted) {
    showToast(result.error || '응답을 중지했어요.');
    const retry = document.getElementById('gemInput_' + widgetId);
    if (retry) retry.value = text;
    _gemPendingAttach.set(widgetId, pending);
    renderGeminiAttachPreview(widgetId);
    renderGeminiMessages(widgetId);
    return;
  }
  mergeChat(appendGeminiMessage(sessionState._widgetGridState, chatId, userMsg));

  mergeChat(appendGeminiMessage(sessionState._widgetGridState, chatId, {
    role: 'model', model, text: result.text || '(응답 없음)',
  }));
  if (messages.length === 1) {
    const title = (text || pending[0]?.name || '새 대화').replace(/\s+/g,' ').slice(0,30);
    mergeChat(updateGeminiChatTitle(sessionState._widgetGridState, chatId, title));
  }
  renderGeminiMessages(widgetId);
  renderGeminiChatList(widgetId);
  await saveState(sessionState._widgetGridState,{immediate:true});
}

export function bindGeminiWidget(widget) {
  const sid = widget.id;
  const newBtn = document.getElementById(`gemNewChat_${sid}`);
  const sendBtn = document.getElementById(`gemSend_${sid}`);
  const attachBtn = document.getElementById(`gemAttachBtn_${sid}`);
  const input = document.getElementById(`gemInput_${sid}`);
  const badge = document.getElementById(`gemModelBadge_${sid}`);
  if (badge) badge.textContent = badgeLabel(widget);
  if (newBtn) newBtn.onclick = (e) => { e.stopPropagation(); void newGeminiChat(sid); };
  if (sendBtn) sendBtn.onclick = (e) => {
    e.stopPropagation();
    const active = _gemStreamAbort.get(sid);
    if (active) active.abort();
    else void sendGeminiMessage(sid);
  };
  if (attachBtn) attachBtn.onclick = (e) => { e.stopPropagation(); void pickGeminiAttachment(sid); };
  if (input) {
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
        e.preventDefault();
        void sendGeminiMessage(sid);
      }
    };
  }
  _setGeminiStreaming(sid, _gemStreamAbort.has(sid));
  renderGeminiChatList(sid);
  renderGeminiMessages(sid);
  renderGeminiAttachPreview(sid);
}

export function initGeminiWidgetRuntimes(state) {
  for (const w of (state?.widgets || []).filter((x) => x.type === 'gemini')) {
    bindGeminiWidget(w);
  }
}

export function _populateClockTzSelect(sel, selected){
  if (!sel) return;
  sel.innerHTML = '';
  for (const z of CLOCK_TIMEZONES) {
    const opt = document.createElement('option');
    opt.value = z.id;
    opt.textContent = z.label;
    sel.appendChild(opt);
  }
  sel.value = selected || 'Asia/Seoul';
}
