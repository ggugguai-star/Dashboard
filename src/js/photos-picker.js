import {authorizePhotos} from './native-services.js';
import {tInvoke} from './native-bridge.js';
import {sessionState} from './session.js';

const API = 'https://photospicker.googleapis.com/v1';
const LIMIT = 50;
const MB = 1024 * 1024;
const expired = 'Google 포토 선택 시간이 만료됐어요. 사진을 다시 선택해 주세요.';
const invalid = 'Google 포토에서 올바른 사진 목록을 받지 못했어요.';
const tooLarge = '사진 용량이 커요. 한 장에 8MB, 전체 64MB까지 가져올 수 있어요.';
class PickerError extends Error {}
const canceled = () => new DOMException('사진 선택을 취소했어요.', 'AbortError');

// Only the browser visits photos.google.com. Tokens go to the API and the
// allowed preview origins, with redirects, cookies and HTTP caching disabled.
function googleUrl(value, preview = false) {
  let url;
  try { url = new URL(value); } catch { /* rejected below */ }
  const allowed = preview
    ? ['https://lh3.googleusercontent.com','https://lh4.googleusercontent.com']
    : ['https://photos.google.com'];
  if (!url || !allowed.includes(url.origin) || url.protocol !== 'https:' ||
      url.username || url.password || (preview && (url.hash || url.search))) {
    throw new PickerError('Google 포토에서 받은 주소를 확인할 수 없어요.');
  }
  return url.href;
}

function duration(value, fallback) {
  return typeof value === 'string' && /^\d+(?:\.\d{1,9})?s$/.test(value)
    ? Math.ceil(parseFloat(value) * 1000) : fallback;
}

function pause(ms, signal) {
  return new Promise((resolve,reject) => {
    const stop = () => {clearTimeout(timer); reject(canceled());};
    const timer = setTimeout(() => {
      signal.removeEventListener('abort',stop);
      resolve();
    },ms);
    signal.addEventListener('abort',stop,{once:true});
    if (signal.aborted) stop();
  });
}

async function previewBlob(response, remaining) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const limit = Math.min(8 * MB, remaining);
  const chunks = [];
  let bytes = 0;
  if (!response.body) throw new PickerError(invalid);
  const reader = response.body.getReader();
  try {
    if (Number(response.headers.get('content-length')) > limit) throw new PickerError(tooLarge);
    if (!['image/jpeg','image/png','image/webp'].includes(type)) throw new PickerError('지원하지 않는 사진 형식이에요.');
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new PickerError(tooLarge);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const blob = new Blob(chunks,{type});
  const head = new Uint8Array(await blob.slice(0,12).arrayBuffer());
  const signature = {
    'image/jpeg':[255,216,255],
    'image/png':[137,80,78,71,13,10,26,10],
    'image/webp':[82,73,70,70,null,null,null,null,87,69,66,80],
  };
  if (!signature[type].every((byte,i)=>byte==null || head[i]===byte)) {
    throw new PickerError('사진 파일을 확인할 수 없어요. 다시 선택해 주세요.');
  }
  return blob;
}

async function listPhotos(id, request) {
  const files = [];
  const pages = new Set();
  let token;
  do {
    if (pages.has(token) || pages.size > LIMIT) throw new PickerError(invalid);
    pages.add(token);
    const params = new URLSearchParams({sessionId:id,pageSize:String(LIMIT)});
    if (token) params.set('pageToken',token);
    const page = await request(API+'/mediaItems?'+params);
    const items = page.mediaItems ?? [];
    if (!Array.isArray(items) || files.length + items.length > LIMIT) throw new PickerError(invalid);
    files.push(...items);
    token = page.nextPageToken;
    if (token && typeof token !== 'string') throw new PickerError(invalid);
  } while (token);
  const photos = files.filter(item => item?.type==='PHOTO' &&
    /^image\/(?!gif|svg)/i.test(item.mediaFile?.mimeType));
  if (!photos.length) throw new PickerError('동영상과 GIF를 제외한 사진을 한 장 이상 선택해 주세요.');
  return photos.map(item => googleUrl(item.mediaFile.baseUrl,true)+'=w1600-h1600');
}

/** Return only selected preview bytes. No OAuth or Picker data enters the saved dashboard. */
export async function pickPhotos({email,signal = new AbortController().signal,onStatus = () => {}}) {
  const profile = sessionState._googleProfileCache;
  if (!email || profile?.email !== email) throw new PickerError('먼저 설정 → Google에서 계정을 연결해 주세요.');
  let expires = Infinity;
  function check() {
    if (signal.aborted || profile !== sessionState._googleProfileCache || email !== profile.email) throw canceled();
    if (Date.now() >= expires) throw new PickerError(expired);
  }
  check();
  const token = await authorizePhotos(email,signal,onStatus);
  const config = {redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'};
  const headers = {Authorization:'Bearer '+token};
  async function request(url, {body, imageLimit, deadline=expires} = {}) {
    check();
    const response = await fetch(url, {
      ...config,
      signal:AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,Math.min(30000,deadline-Date.now())))]),
      headers,
      ...(body && {method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)}),
    });
    if (response.status===403) throw new PickerError('Google Cloud에서 Google Photos Picker API를 사용 설정하고 사진 선택 권한을 확인해 주세요.');
    if ([401,404,410].includes(response.status)) throw new PickerError(expired);
    if (response.status===429) throw new PickerError('Google 포토 요청이 많아요. 잠시 후 다시 시도해 주세요.');
    if (!response.ok) throw new PickerError('Google 포토에서 사진을 가져오지 못했어요. 다시 시도해 주세요.');
    return imageLimit == null ? response.json() : previewBlob(response,imageLimit);
  }
  let sessionUrl;
  const photos = [];
  try {
    let session = await request(API+'/sessions',{body:{pickingConfig:{maxItemCount:String(LIMIT)}}});
    const id = session.id;
    if (typeof id!=='string' || !id || id==='.' || id==='..') throw new PickerError(invalid);
    sessionUrl = API+'/sessions/'+encodeURIComponent(id);
    let deadline = Infinity;
    let opened = false;
    while (true) {
      if (session.id && session.id !== id) throw new PickerError(invalid);
      if (session.expireTime) {
        expires = Date.parse(session.expireTime);
        if (!Number.isFinite(expires)) throw new PickerError(invalid);
      }
      check();
      if (session.mediaItemsSet === true) break;
      const {pollInterval,timeoutIn} = session.pollingConfig ?? {};
      deadline = Math.min(deadline,expires,Date.now()+duration(timeoutIn,Infinity));
      if (!Number.isFinite(deadline)) deadline = Date.now()+15*60*1000;
      if (deadline <= Date.now()) throw new PickerError(expired);
      if (!opened) {
        const path = googleUrl(session.pickerUri);
        await tInvoke('plugin:shell|open',{path}).catch(() => {
          throw new PickerError('브라우저에서 Google 포토를 열지 못했어요.');
        });
        opened = true;
        onStatus('브라우저에서 사진을 최대 50장 선택하고 완료를 눌러 주세요.');
      }
      await pause(Math.min(Math.max(50,duration(pollInterval,3000)),deadline-Date.now()),signal);
      if (deadline <= Date.now()) throw new PickerError(expired);
      session = await request(sessionUrl,{deadline});
    }
    const urls = await listPhotos(id,request);
    let remaining = 64 * MB;
    for (const url of urls) {
      check();
      onStatus('사진을 가져오는 중 '+(photos.length+1)+' / '+urls.length);
      const blob = await request(url,{imageLimit:remaining});
      remaining -= blob.size;
      photos.push(blob);
    }
  } catch (error) {
    check();
    if (error instanceof PickerError) throw error;
    if (error?.name === 'TimeoutError') throw new PickerError('Google 포토 응답 시간이 지났어요. 다시 시도해 주세요.');
    throw new PickerError('Google 포토에 연결하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.');
  } finally {
    if (sessionUrl) {
      // Also clean up after cancellation, without reusing the aborted signal.
      await fetch(sessionUrl,{...config,headers,method:'DELETE',signal:AbortSignal.timeout(5000)}).catch(()=>{});
    }
  }
  check();
  return photos;
}
