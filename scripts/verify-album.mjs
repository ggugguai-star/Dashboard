import assert from 'node:assert/strict';

// Chrome's ephemeral localhost profile owns the IndexedDB. Generate the two
// JPEGs here so the test never needs a Google account, user photos or files.
async function installPicker(page) {
  await page.evaluate(async()=>{
    const q=window.albumQA={mode:'normal',email:'album@example.invalid',users:0,created:0,opened:0,closed:0,reads:0,unexpected:[]};
    const makePhoto=async sunset=>{
      const c=document.createElement('canvas');
      c.width=900;c.height=600;
      const g=c.getContext('2d'),sky=g.createLinearGradient(0,0,0,600);
      sky.addColorStop(0,sunset?'#685294':'#6fa3e5');
      sky.addColorStop(.63,sunset?'#ffb579':'#f7efd2');
      sky.addColorStop(1,sunset?'#a86a8a':'#70c1bb');
      g.fillStyle=sky;g.fillRect(0,0,900,600);
      g.fillStyle='#fff8dc';g.beginPath();g.arc(sunset?640:290,182,62,0,Math.PI*2);g.fill();
      for(const [i,color] of (sunset?['#bc7a86','#774b73','#433e64']:['#7ba8c4','#477e98','#235364']).entries()){
        g.fillStyle=color;g.beginPath();g.moveTo(0,600);
        for(let x=0;x<=900;x++)g.lineTo(x,310+85*i+65*Math.sin(x/130+i*3)+14*Math.cos(x/44+i));
        g.lineTo(900,600);g.fill();
      }
      return new Promise(resolve=>c.toBlob(resolve,'image/jpeg'));
    };
    const photos=await Promise.all([makePhoto(false),makePhoto(true)]);
    const handlers=new Map(),native=window.__TAURI__,invoke=native.core.invoke;
    const random=()=>crypto.randomUUID();
    const token=random(),client={client_id:random()+'.apps.googleusercontent.com',client_secret:random()};
    let state,code;
    const reject=kind=>{q.unexpected.push(kind);throw Error('Unexpected album call: '+kind);};
    native.event.listen=async(name,handler)=>{
      handlers.set(name,handler);
      return ()=>handlers.delete(name);
    };
    native.core.invoke=async(cmd,args,options)=>{
      if(cmd==='google_client_load')return client;
      if(cmd==='start_oauth'){state=args.state;return;}
      if(cmd==='token_secure_save')return reject('picker token persistence');
      if(cmd!=='plugin:shell|open')return invoke(cmd,args,options);
      const url=new URL(args.path);
      if(url.origin==='https://accounts.google.com'){
        const scopes=url.searchParams.get('scope')?.split(' ')||[];
        if(!state||url.searchParams.get('state')!==state||!scopes.includes('https://www.googleapis.com/auth/photospicker.mediaitems.readonly'))return reject('consent');
        code=random();
        queueMicrotask(()=>handlers.get('auth-code')?.({payload:code}));
        return;
      }
      if(url.origin!=='https://photos.google.com'||!url.pathname.startsWith('/picker/'))return reject('shell');
      q.opened++;
    };
    const localFetch=window.fetch;
    window.fetch=async(url,opts={})=>{
      const u=new URL(url,location.href),method=opts.method||'GET';
      if(u.origin===location.origin||u.protocol==='data:')return localFetch(url,opts);
      if(u.href==='https://oauth2.googleapis.com/token'&&method==='POST'){
        if(!code||new URLSearchParams(opts.body).get('code')!==code)return reject('token exchange');
        return Response.json({access_token:token,expires_in:3600,scope:'openid email https://www.googleapis.com/auth/photospicker.mediaitems.readonly'});
      }
      if(new Headers(opts.headers).get('Authorization')!=='Bearer '+token)return reject('authorization');
      if(u.href==='https://www.googleapis.com/oauth2/v3/userinfo'){
        q.users++;
        return Response.json({email:q.mode==='wrong'?'other@example.invalid':q.email,email_verified:true});
      }
      if(u.origin==='https://photospicker.googleapis.com'){
        if(u.pathname==='/v1/sessions'&&method==='POST'){
          if(JSON.parse(opts.body).pickingConfig?.maxItemCount!=='50')return reject('selection limit');
          const id='sample'+(++q.created);
          return Response.json({id,pickerUri:'https://photos.google.com/picker/'+id,pollingConfig:{pollInterval:'0.2s',timeoutIn:'60s'}});
        }
        if(u.pathname==='/v1/sessions/sample'+q.created){
          if(method==='DELETE'){q.closed++;return Response.json({});}
          if(method==='GET')return Response.json({mediaItemsSet:q.mode!=='cancel'});
        }
        if(u.pathname==='/v1/mediaItems'&&method==='GET'){
          if(u.searchParams.get('sessionId')!=='sample'+q.created||u.searchParams.get('pageSize')!=='50')return reject('list query');
          return Response.json({mediaItems:photos.map((_,i)=>({type:'PHOTO',id:'photo'+i,
            mediaFile:{mimeType:'image/jpeg',baseUrl:'https://lh3.googleusercontent.com/picker/demo'+i}}))});
        }
      }
      const match=u.href.match(/^https:\/\/lh3\.googleusercontent\.com\/picker\/demo([01])=w1600-h1600$/);
      if(match&&method==='GET'){
        q.reads++;
        if(q.mode==='failure'&&match[1]==='1')return new Response(null,{status:403});
        return new Response(photos[Number(match[1])]);
      }
      return reject('unexpected endpoint');
    };
  });
}

export async function verifyAlbum(page,output) {
  const card=page.locator('.gc.album-card[data-widget-id="wk-1"]');
  const pick=card.locator('.album-pick'),photo=card.locator('.album-photo');
  const viewer=page.locator('.album-viewer[open]');
  // Playwright treats opacity:0 as visible. Check the painted header and
  // the controls inside it, including the hit targets, after the fade ends.
  const controls=async visible=>{
    const bad=await card.evaluate(async(root,show)=>{
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const parts=['.ch','.album-count','.album-play','.album-pick','.album-remove','.ch-gear','.album-prev','.album-next'];
      const fades=root.getAnimations({subtree:true}).filter(a=>a.transitionProperty==='opacity');
      await Promise.allSettled(fades.map(a=>a.finished));
      return parts.filter(selector=>{
        const el=root.querySelector(selector);
        if(!el)return true;
        const painted=el.checkVisibility({opacityProperty:true,visibilityProperty:true});
        const interactive=getComputedStyle(el).pointerEvents!=='none';
        return painted!==show || (el.matches('button')&&interactive!==show);
      });
    },visible);
    assert.deepEqual(bad,[],visible?'album controls revealed':'photo only after pointer exit');
  };
  const leave=async()=>{await page.mouse.move(5,5);await controls(false);};
  const connect=async(other=false)=>page.evaluate(async other=>{
    const {sessionState}=await import('./js/session.js');
    const {syncAlbums}=await import('./js/album.js');
    sessionState._googleProfileCache={email:other?'other@example.invalid':albumQA.email};
    await syncAlbums();
  },other);
  const boot=async()=>{
    await page.reload();
    await page.waitForFunction(()=>window.__dashReady);
    if(await page.locator('#firstSteps[open]').count())await page.locator('#startNow').click();
    await pick.waitFor();
    assert.match(await pick.innerText(),/Google\s*연결/);
    await installPicker(page);
    await connect();
  };
  const choose=async mode=>{
    await page.evaluate(mode=>{albumQA.mode=mode;},mode);
    await card.hover();
    await pick.click();
  };
  const count=(root,text,timeout=6000)=>root.locator('.album-count').filter({hasText:text}).waitFor({timeout});
  const currentImage=()=>photo.evaluate(async img=>{
    await img.decode();
    const c=document.createElement('canvas');
    c.width=c.height=1;
    const g=c.getContext('2d');
    g.drawImage(img,0,0,1,1);
    return [...g.getImageData(0,0,1,1).data];
  });
  await page.setViewportSize({width:1280,height:800});
  await boot();
  await choose('normal');
  await count(card,'1 / 2');
  const first=await currentImage();
  await page.waitForFunction(()=>albumQA.closed===1);
  assert.deepEqual(await page.evaluate(()=>[albumQA.opened,albumQA.reads,albumQA.unexpected]),[1,2,[]]);
  await leave();
  await card.hover();
  await controls(true);
  await card.locator('.album-next').click();
  await count(card,'2 / 2');
  assert.notDeepEqual(await currentImage(),first);
  await leave();
  await page.keyboard.press('Shift+Tab');
  assert.ok(await card.evaluate(el=>el.contains(document.activeElement)&&document.activeElement.matches('button:focus-visible')));
  await controls(true);
  await page.keyboard.press('ArrowLeft');
  await count(card,'1 / 2');
  await card.hover();
  await card.locator('.album-next').click();
  await card.locator('.album-prev').click();
  await count(card,'1 / 2');
  await card.locator('.album-open').press('Enter');
  await count(viewer,'1 / 2');
  await page.keyboard.press('ArrowLeft');
  await count(viewer,'2 / 2');
  await page.keyboard.press('ArrowRight');
  await count(viewer,'1 / 2');
  await viewer.locator('.album-photo').evaluate(img=>img.decode());
  assert.equal(await viewer.locator('.album-photo').evaluate(img=>getComputedStyle(img).objectFit),'contain');
  await page.screenshot({path:output+'/album-viewer.png'});
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'hidden'});
  await page.emulateMedia({reducedMotion:'no-preference'});
  for(const width of [1280,480]){
    await page.setViewportSize({width,height:width===480?540:800});
    await card.scrollIntoViewIfNeeded();
    await card.locator('.album-frame').waitFor();
    await card.hover();
    await controls(true);
    if(width===1280)await card.screenshot({path:output+'/album-hover.png'});
    await card.locator('.album-next').click();
    await card.locator('.album-prev').click();
    await leave();
    await photo.evaluate(img=>img.decode());
    assert.ok(await card.evaluate(node=>{
      const outer=node.closest('.widget-cell').getBoundingClientRect();
      const img=node.querySelector('.album-photo');
      const box=img.getBoundingClientRect();
      return outer.left>=-1&&outer.right<=innerWidth+1&&box.width>80&&box.height>40&&
        getComputedStyle(img).objectFit==='cover'&&img.checkVisibility({opacityProperty:true,visibilityProperty:true})&&
        ['left','top','right','bottom'].every(edge=>Math.abs(box[edge]-outer[edge])<=2);
    }),'edge-to-edge album '+width);
    await card.screenshot({path:output+'/album-'+width+'.png'});
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await card.hover();
  const play=card.locator('.album-play');
  assert.equal(await play.getAttribute('aria-label'),'자동 재생');
  await play.click();
  await leave();
  assert.equal(await play.getAttribute('aria-label'),'일시정지');
  await count(card,'2 / 2',12000);
  await card.hover();
  await play.click();
  await card.locator('.album-prev').click();
  await count(card,'1 / 2');
  await choose('wrong');
  await page.waitForFunction(()=>albumQA.users===2);
  await card.locator('.album-cancel').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>albumQA.created),1);
  await choose('cancel');
  await page.waitForFunction(()=>albumQA.opened===2);
  await card.locator('.album-status').waitFor();
  await card.locator('.album-cancel').click();
  await page.waitForFunction(()=>albumQA.closed===2);
  await count(card,'1 / 2');
  await choose('failure');
  await page.waitForFunction(()=>albumQA.closed===3);
  await card.locator('.album-cancel').waitFor({state:'hidden'});
  await count(card,'1 / 2');
  assert.deepEqual(await currentImage(),first);
  assert.deepEqual(await page.evaluate(()=>albumQA.unexpected),[]);
  assert.ok(await page.evaluate(async()=>{
    const {sessionState}=await import('./js/session.js');
    const {exportState}=await import('./store.js');
    return !/googleusercontent\.com\/picker|data:image\/jpeg|blob:http|access_token/.test(exportState(sessionState._widgetGridState));
  }));
  await boot();
  await count(card,'1 / 2');
  assert.deepEqual(await currentImage(),first);
  assert.equal(await page.evaluate(()=>albumQA.reads),0);
  await connect(true);
  await card.locator('.album-status').waitFor({state:'hidden'});
  await photo.waitFor({state:'hidden'});
  assert.equal(await pick.getAttribute('aria-label'),'Google 포토에서 선택');
  await connect();
  await count(card,'1 / 2');
  await page.locator('#quickAdd').click();
  await page.locator('.widget-type-opt[data-widget-type=drive]').click();
  const second=page.locator('.gc.album-card:not([data-widget-id="wk-1"])');
  await second.locator('.album-pick').waitFor();
  await second.locator('.album-status').waitFor({state:'hidden'});
  assert.equal(await second.locator('.album-pick').getAttribute('aria-label'),'Google 포토에서 선택');
  assert.ok(await second.locator('.album-photo').isHidden());
  await count(card,'1 / 2');
  await card.hover();
  await card.locator('.album-remove').click();
  await page.locator('.album-confirmation .album-confirm').click();
  await count(card,'1 / 1');
  assert.notDeepEqual(await currentImage(),first);
  await page.evaluate(async()=>{await (await import('./js/account.js')).doGoogleDisconnect();});
  await pick.filter({hasText:/Google\s*연결/}).waitFor();
  await photo.waitFor({state:'hidden'});
  assert.ok(await page.evaluate(async()=>{
    const {albumKey,readAlbum}=await import('./js/album-store.js');
    return !(await readAlbum(await albumKey('wk-1',albumQA.email)))?.length;
  }),'disconnect clears IndexedDB');
  await connect();
  await card.locator('.album-status').waitFor({state:'hidden'});
  assert.ok(await photo.isHidden(),'disconnect clears the saved selection');
  assert.deepEqual(await page.evaluate(()=>albumQA.unexpected),[]);
  console.log('PASS Chrome Google Photos 모의 선택·취소·교체 실패 / 계정·위젯 분리 / 채움·호버·키보드 / 재생·순환 / 큰 보기 / 재시작·삭제·연결 해제');
}
