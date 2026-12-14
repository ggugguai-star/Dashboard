import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {newOAuthState} from './js/google-client.js';

globalThis.localStorage = {getItem:() => null};
const {pickPhotos} = await import('./js/photos-picker.js');
const {sessionState} = await import('./js/session.js');
const {googleAuthStart} = await import('./js/native-services.js');
const email = 'photos@example.org';
const api = 'https://photospicker.googleapis.com/v1';
const media = 'https://lh3.googleusercontent.com/picker/demo';
const scope = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const photo = {type:'PHOTO',mediaFile:{baseUrl:media,mimeType:'image/jpeg'}};
const session = {id:'one',pickerUri:'https://photos.google.com/picker/demo',
  pollingConfig:{pollInterval:'0.01s',timeoutIn:'15s'}};
const image = () => new Response(new Uint8Array([255,216,255,224,0,0,0,0,0,0,255,217]),
  {headers:{'content-type':'image/jpeg'}});

// No browser, credentials, disk access or real Google requests.
function fixture(t, options={}) {
  const client = {client_id:newOAuthState()+'.apps.googleusercontent.com', client_secret:newOAuthState()};
  const original = globalThis.fetch;
  const requests = [], opened = [], ipc = [], listeners = new Map(), status = [];
  const controller = new AbortController();
  const state = {requests,opened,ipc,listeners,status,controller,client};
  sessionState._googleProfileCache = {email};
  t.after(() => {
    globalThis.fetch = original;
    delete globalThis.window;
    sessionState._googleProfileCache = null;
  });
  globalThis.window = {__TAURI__:{
    event:{listen:async (name,cb) => { listeners.set(name,cb); return () => listeners.delete(name); }},
    core:{invoke:async (name,args) => {
      ipc.push(name);
      if (name==='google_client_load') return client;
      if (name==='start_oauth') {state.oauthState=args.state; return;}
      if (name!=='plugin:shell|open') throw Error('Unexpected token write or IPC');
      opened.push(new URL(args.path));
      if (opened.length===1) {
        if (options.auth) await options.auth(state);
        else listeners.get('auth-code')({payload:'synthetic'});
      }
    }}
  }};
  globalThis.fetch = async (input,init) => {
    const url=String(input);
    requests.push({url,...init});
    if (url==='https://oauth2.googleapis.com/token') return Response.json({
      access_token:'synthetic', refresh_token:'must-not-save', scope:options.scope ?? scope,
    });
    if (url==='https://www.googleapis.com/oauth2/v3/userinfo')
      return Response.json({email:options.email ?? email,email_verified:true});
    if (init.method==='DELETE') return options.cleanup?.(state) ?? new Response(null,{status:204});
    if (url===api+'/sessions') return options.create?.() ?? Response.json(session);
    if (url===api+'/sessions/one') return options.poll?.(state) ?? Response.json({mediaItemsSet:true});
    if (url.startsWith(api+'/mediaItems?')) return options.page?.(url) ?? Response.json({mediaItems:[photo]});
    if (url===media+'=w1600-h1600') return options.image?.(state) ?? image();
    throw Error('Unexpected host');
  };
  state.run = () => pickPhotos({email,signal:controller.signal,onStatus:message=>status.push(message)});
  return state;
}

test('Picker는 기존 자격 증명을 바꾸지 않고 PKCE로 인증하고 선택한 사진만 가져온다', async t => {
  const s=fixture(t,{page:url=>Response.json(url.includes('pageToken=') ?
    {mediaItems:[{type:'VIDEO'},photo]} : {nextPageToken:'next+page'})});
  const images=await s.run();
  assert.equal(images.length,1);
  assert.ok(images[0] instanceof Blob);
  assert.equal(images[0].type,'image/jpeg');
  assert.equal(s.listeners.size,0);
  assert.deepEqual(s.ipc,['google_client_load','start_oauth','plugin:shell|open','plugin:shell|open']);
  const auth=s.opened[0].searchParams;
  assert.equal(auth.get('scope'),'openid email '+scope);
  assert.equal(auth.get('state'),s.oauthState);
  assert.equal(auth.get('login_hint'),email);
  assert.equal(auth.get('access_type'),'online');
  assert.equal(auth.get('code_challenge_method'),'S256');
  const verifier=s.requests[0].body.get('code_verifier');
  assert.equal(auth.get('code_challenge'),createHash('sha256').update(verifier).digest('base64url'));
  assert.ok(!s.opened[0].href.includes(s.client.client_secret));
  assert.equal(s.opened[1].href,session.pickerUri);
  assert.deepEqual(JSON.parse(s.requests[2].body),{pickingConfig:{maxItemCount:'50'}});
  assert.ok(s.requests.some(r=>r.url.includes('pageToken=next%2Bpage')));
  assert.ok(s.requests.every(r=>r.redirect==='error' && r.credentials==='omit' && r.cache==='no-store'));
  assert.ok(s.requests.slice(1).every(r=>new Headers(r.headers).get('Authorization')==='Bearer synthetic'));
  assert.equal(s.requests.at(-1).method,'DELETE');
  assert.equal(s.requests.at(-1).url,api+'/sessions/one');
  assert.ok(s.status.length>=3);
});

test('사진 권한 요청과 기존 Google 로그인은 동시에 시작되지 않으며 취소 후 콜백을 해제한다',async t=>{
  let competing;
  const s=fixture(t,{auth:async ({controller})=>{competing=await googleAuthStart();controller.abort();}});
  await assert.rejects(s.run(),{name:'AbortError'});
  assert.equal(competing.success,false);
  assert.equal(s.requests.length,0);
  assert.equal(s.listeners.size,0);
});

test('다른 계정이나 제한된 범위에 동의하지 않은 계정은 세션을 생성하지 않는다',async t=>{
  for(const options of [{email:'other@example.org'},{scope:'openid email'}]){
    const s=fixture(t,options);
    await assert.rejects(s.run(),/계정|권한/);
    assert.ok(!s.requests.some(r=>r.url.startsWith(api)));
  }
});

test('세션 생성 권한 오류는 API 설정을 안내하고 원문을 노출하지 않는다',async t=>{
  const s=fixture(t,{create:()=>Response.json({error:{message:'private'}},{status:403})});
  await assert.rejects(s.run(),e=>e.message.includes('Picker API')&&!e.message.includes('private'));
});

test('잘못된 선택기 또는 사진 주소에는 브라우저를 열거나 인증 헤더를 전송하지 않는다',async t=>{
  for(const baseUrl of ['http://lh3.googleusercontent.com/path','https://lh3.googleusercontent.com.attacker.test/path',
    'https://other@lh3.googleusercontent.com/picker/demo','https://lh3.googleusercontent.com:8080/picker/demo']){
    const s=fixture(t,{page:()=>Response.json({mediaItems:[{type:'PHOTO',mediaFile:{baseUrl,mimeType:'image/jpeg'}}]})});
    await assert.rejects(s.run(),/주소/);
    assert.ok(!s.requests.some(r=>r.url.startsWith(baseUrl)));
    assert.equal(s.requests.at(-1).method,'DELETE');
  }
  const s=fixture(t,{create:()=>Response.json({...session,pickerUri:'https://photos.google.com.other.test/picker'})});
  await assert.rejects(s.run(),/주소/);
  assert.equal(s.opened.length,1);
  assert.equal(s.requests.at(-1).method,'DELETE');
});

test('세션 취소·시간 만료·계정 교체 후 결과를 반환하지 않고 세션을 정리한다',async t=>{
  for(const options of [
    {create:()=>Response.json({...session,pollingConfig:{timeoutIn:'0s'}})},
    {poll:()=>Response.json({pollingConfig:{timeoutIn:'0s'}})},
    {create:()=>Response.json({...session,expireTime:'2020-01-01T00:00:00Z'})},
    {poll:s=>{s.controller.abort();return Response.json({mediaItemsSet:true});}},
    {image:()=>{sessionState._googleProfileCache=null;return image();}},
  ]){
    const s=fixture(t,options);
    await assert.rejects(s.run(),e=>e.name==='AbortError'||/만료|계정|시간/.test(e.message));
    assert.equal(s.requests.at(-1).method,'DELETE');
    assert.equal(s.requests.at(-1).signal.aborted,false);
  }
});

test('선택 완료 후 세션 정리 중 계정이 바뀌면 이전 사진을 반환하지 않는다',async t=>{
  const s=fixture(t,{cleanup:()=>{sessionState._googleProfileCache={email:'switched@example.org'};}});
  await assert.rejects(s.run(),{name:'AbortError'});
  assert.equal(s.requests.at(-1).method,'DELETE');
});

test('반복 페이지·개수 초과·동영상 전용·손상·용량 초과 응답을 차단한다',async t=>{
  for(const options of [
    {page:()=>Response.json({nextPageToken:'again'})},
    {page:()=>Response.json({mediaItems:Array(51).fill(photo)})},
    {page:()=>Response.json({mediaItems:[{type:'VIDEO'}]})},
    {image:()=>new Response('<svg/>',{headers:{'content-type':'image/jpeg'}})},
    {image:()=>new Response('too big',{headers:{'content-type':'image/png','content-length':'1000000000'}})},
  ]){
    const s=fixture(t,options);
    await assert.rejects(s.run(),/사진|목록|용량/);
    assert.equal(s.requests.at(-1).method,'DELETE');
  }
});
