import { tInvoke } from './native-bridge.js';

const invalid = 'Google Cloud에서 받은 데스크톱 앱용 OAuth JSON 파일을 선택해 주세요.';
export class GoogleClientError extends Error {}

// Only the installed client pair is trusted. Never take endpoints or redirects from the file.
function clientFields(value) {
  const id = value?.client_id;
  const secret = value?.client_secret;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,256}\.apps\.googleusercontent\.com$/.test(id)
      || typeof secret !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    throw new GoogleClientError(invalid);
  }
  return { client_id: id, client_secret: secret };
}

export function parseGoogleClient(text) {
  try { return clientFields(JSON.parse(text.trim()).installed); }
  catch { throw new GoogleClientError(invalid); }
}

export async function loadGoogleClient() {
  try {
    const client = await tInvoke('google_client_load');
    return client ? clientFields(client) : null;
  } catch {
    throw new GoogleClientError('Windows 자격 증명 관리자에서 Google 설정을 읽지 못했어요.');
  }
}

function pickFile() {
  return new Promise((resolve, reject) => {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    picker.addEventListener('cancel', () => resolve(null), {once:true});
    picker.addEventListener('change', () => resolve(picker.files?.[0] || null), {once:true});
    try {
      if (picker.showPicker) picker.showPicker();
      else picker.click();
    } catch {
      reject(new GoogleClientError('설정의 Google 탭에서 OAuth JSON 파일을 선택해 주세요.'));
    }
  });
}

export async function chooseGoogleClient() {
  const file = await pickFile();
  if (!file) throw new GoogleClientError('파일 선택을 취소했어요.');
  if (file.size > 65536 || !/\.json$/i.test(file.name)) throw new GoogleClientError(invalid);
  let client;
  try { client = parseGoogleClient(await file.text()); }
  catch { throw new GoogleClientError(invalid); }
  try { await tInvoke('google_client_save', {client}); }
  catch { throw new GoogleClientError('Google 설정을 저장하지 못했어요. Windows 자격 증명 관리자를 확인해 주세요.'); }
  return client;
}

export function newOAuthState() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
}
