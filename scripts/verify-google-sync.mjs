// node scripts/verify-google-sync.mjs
// Google 동기화를 격리된 Chrome에서 검증한다. 계정, 서비스 응답, Tauri 파일은 메모리 안에서만 사용한다.
import {verifyDriveShortcuts} from './verify-drive-shortcuts.mjs';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = fileURLToPath(new URL('../', import.meta.url));
const output=resolve(root,process.env.DASHBOARD_SYNC_REPORT_DIR || 'Context/qa-assistant-16');
mkdirSync(output,{recursive:true});
const src = resolve(root,'src');
const config = JSON.parse(readFileSync(resolve(root,'src-tauri/tauri.conf.json'),'utf8'));
const network = {unhandledBlocked:0};
const errors=[];
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']});
try {
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:960},timezoneId:'Asia/Seoul',reducedMotion:'reduce'});
 const sources = {};
 await ctx.route('**/*', route=>{
   const u = new URL(route.request().url());
   const path=resolve(src,'.'+decodeURIComponent(u.pathname));
   const rel=relative(src,path);
   if(u.origin==='http://localhost'&&!rel.startsWith('..')&&existsSync(path)){
     if(/\.(js|html)$/.test(rel)) sources[rel.replaceAll('\\','/')]=createHash('sha256').update(readFileSync(path)).digest('hex');
     return route.fulfill({path});
   }
   network.unhandledBlocked++;
   console.warn('Blocked',route.request().resourceType(),u.origin);
   return route.abort();
 });
 const p=await ctx.newPage();
 p.on('pageerror',e=>errors.push(e.name));
 p.setDefaultTimeout(15000);
 await p.addInitScript(version => {
   const noop=async()=>null, files=new Map();
   const rnd=()=>crypto.randomUUID();
   const profile=()=>({access_token:rnd(),refresh_token:rnd(),expiry_date:Date.now()+3600000});
   const sheet='application/vnd.google-apps.spreadsheet';
   const q=window.qa={files,auth:null,profile,denied:new Set(),calls:{},unexpected:0,passedAuth:0,events:[],tasks:{A:[],B:[]},lastList:'',mediaVersion:1,
     calendarZones:[],
     drive:[{id:'photo',name:'주간.png',mimeType:'image/png',parents:['root']},{id:'sheet',name:'자료',mimeType:sheet,parents:['root']}],
     lists:[{id:'A',title:'내 할 일'},{id:'B',title:'다음 목록'}]};
   async function invoke(cmd,args,options){
     if(cmd==='plugin:shell|open'&&q.launches){q.launches.push(args.path);return;}
     if(cmd==='plugin:dialog|open'&&q.pick)return q.pick;
     if(cmd.startsWith('local_ai')||cmd==='plugin:shell|open'){q.unexpected++;throw Error('예상하지 않은 호출');}
     if(cmd==='token_secure_load') return q.auth ? JSON.stringify(q.auth) : null;
     if(cmd==='token_secure_save'){q.auth=JSON.parse(args.payload);return args.payload;}
     if(cmd==='token_secure_clear'){if(q.clearFail)throw Error('synthetic failure');q.auth=null;return null;}
     if(cmd==='google_client_load') return {client_id:rnd()+'.apps.googleusercontent.com',client_secret:rnd()};
     if(cmd==='plugin:fs|exists')return files.has(args.path);
     if(cmd==='plugin:fs|write_text_file'||cmd==='plugin:fs|write_file')files.set(decodeURIComponent(options.headers.path),args);
     if(cmd==='plugin:fs|read_text_file')return files.get(args.path);
     if(cmd==='plugin:fs|rename'){files.set(args.newPath,files.get(args.oldPath));files.delete(args.oldPath);}
     if(cmd==='plugin:fs|copy_file')files.set(args.toPath,files.get(args.fromPath));
     if(cmd==='plugin:path|resolve_directory')return 'C:/synthetic';
     return null;
   }
   window.__TAURI__={core:{invoke},app:{getVersion:async()=>version},event:{listen:noop},window:{getCurrentWindow:()=>({onResized:noop,onMoved:noop,isMaximized:async()=>true,listen:noop,onDragDropEvent:noop})}};
   const json=(body,status=200)=>Response.json(body,{status});
   const err=(status=403)=>json({error:{message:'mock HTTP '+status}},status);
   const media=()=>{
     const c=document.createElement('canvas'); c.width=1;c.height=1;
     const g=c.getContext('2d');g.fillStyle=q.mediaVersion===1?'red':'blue';g.fillRect(0,0,1,1);
     return Uint8Array.from(atob(c.toDataURL().split(',')[1]),x=>x.charCodeAt(0));
   };
   window.fetch=async(url,opt={})=>{
     const u=new URL(url,location.href), path=u.pathname, search=u.searchParams, method=opt.method||'GET';
     const bump=(k)=>{q.calls[k]=(q.calls[k]||0)+1;return q.denied.has(k)};
     if(u.origin==='https://oauth2.googleapis.com'&&path==='/token'){
       if(bump('refresh'))return json({error:'invalid_grant'},400);
       if(opt.body.get('grant_type')!=='refresh_token')return err(400);
       return json({access_token:rnd(),expires_in:3600});
     }
     if(!q.auth||opt.headers?.Authorization!=='Bearer '+q.auth.access_token)return err(401);
     q.passedAuth++;
     const body=opt.body?JSON.parse(opt.body):{};
     function page(rows, field='items'){
       const limit=Number(search.get('maxResults')||search.get('pageSize')||100),i=Number(search.get('pageToken')||0);
       const value={[field]:rows.slice(i,i+limit)};
       if(i+limit<rows.length&&(!search.has('fields')||search.get('fields').includes('nextPageToken')))value.nextPageToken=String(i+limit);
       return json(value);
     }
     function crud(name,rows,id){
       if(bump(name+'-'+method))return err();
       if(method==='GET')return page(rows);
       if(method==='POST'){
         const row={id:rnd(),...body};rows.push(row);return json(row);
       }
       const i=rows.findIndex(x=>x.id===id);if(i<0)return err(404);
       if(method==='PATCH'){Object.assign(rows[i],body);return json(rows[i]);}
       if(method==='DELETE'){rows.splice(i,1);return new Response(null,{status:204});}
       return err(405);
     }
     if(u.origin==='https://tasks.googleapis.com'){
       if(path==='/tasks/v1/users/@me/lists')return page(q.lists);
       const m=path.match(/^\/tasks\/v1\/lists\/([AB])\/tasks(?:\/([^/]+))?$/);
       if(m){q.lastList=m[1];return crud('tasks',q.tasks[m[1]],m[2]);}
     }
     if(u.origin==='https://www.googleapis.com'){
       if(path==='/oauth2/v3/userinfo')return json({name:'sample-user',email:'sample-user@example.invalid'});
       if(path==='/calendar/v3/users/me/calendarList')return page([{primary:true,id:'sample-user@example.invalid',summary:'기본'}]);
       const events=path.match(/^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/);
       if(events){
         if(method==='GET')q.calendarZones.push(search.get('timeZone'));
         const rows=method==='GET'?q.events.filter(x=>{
           const t=Date.parse(x.start.date||x.start.dateTime);
           return t>=Date.parse(search.get('timeMin'))&&t<Date.parse(search.get('timeMax'));
         }):q.events;
         return crud('calendar',rows,events[1]);
       }
       if(path==='/drive/v3/files'){
         const query=search.get('q')||'',parent=query.match(/'([^']+)' in parents/)?.[1];
         const mimes=[...query.matchAll(/mimeType='([^']+)'/g)].map(m=>m[1]);
         if(!parent&&mimes.includes(sheet))bump('spreadsheet-mime-GET');
         if(bump(parent?'folder':'workspace'))return err();
         return page(q.drive.filter(f=>!f.trashed&&(!parent||f.parents.includes(parent))&&(!mimes.length||mimes.includes(f.mimeType))),'files');
       }
       const f=path.match(/^\/drive\/v3\/files\/([^/]+)(\/export)?$/);
       if(f){
         const file=q.drive.find(x=>x.id===f[1]);if(!file)return err(404);
         if(method==='PATCH'){
           if(bump('drive-PATCH'))return err();
           if(search.has('addParents')){
             if(!file.parents.includes(search.get('removeParents')))return err(400);
             file.parents=[search.get('addParents')];
           }
           Object.assign(file,body);return json(file);
         }
         if(f[2])return new Response('synthetic export',{headers:{'content-type':search.get('mimeType')}});
         if(search.get('alt')==='media'){
           if(bump('media'))return err();
           return new Response(media(),{headers:{'content-type':'image/png'}});
         }
       }
     }
     q.unexpected++;throw Error('unhandled synthetic request');
   };
 },config.version);
 await p.goto('http://localhost/index.html');
 await p.locator('#startNow').click();
 await p.waitForSelector('#todoList_todo-1',{state:'attached'});
 const result=await p.evaluate(async()=>{
   const q=window.qa;
   const {sessionState:s}=await import('/js/session.js');
   const api=await import('/google-api.js'), sync=await import('/js/google-sync.js'), agenda=await import('/js/agenda.js');
   const cache=await import('/js/calendar-cache.js'), widgets=await import('/js/widget-mount.js');
   const drive=await import('/js/drive-cards.js'), dialog=await import('/js/event-dialog.js'), account=await import('/js/account.js');
   const store=await import('/store.js'), manager=await import('/js/widget-manager.js');
   const rows=[];
   const check=(id,actual,expected)=>rows.push({id,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)});
   const el=id=>document.getElementById(id), toast=()=>el('toast').textContent;
   const widget=kind=>s._widgetGridState.widgets.find(w=>w.type===kind);
   const wcal=widget('calendar').id,wtodo=widget('todo').id,wdrive=widget('drive').id,wsheet=widget('gsheets').id;
   const list=()=>el('todoList_'+wtodo),tasks=()=>widget('todo').items,visibleEvents=()=>el('calEvBox_'+wcal).textContent;
   const getEvents=()=>Object.values(agenda.getCalWidgetState(wcal).events).flat();
   const tm=new Date(), y=tm.getFullYear(), m=tm.getMonth(),d=tm.getDate(),today=new Date(Date.UTC(y,m,d)).toISOString().slice(0,10);
   const date=n=>new Date(Date.UTC(y,m,d+n)).toISOString().slice(0,10);
   const event=(id,title='일정')=>({id,summary:title,start:{date:today},end:{date:date(1)}});
   const task=id=>({id,title:'점검 '+id,status:'needsAction'});
   const wait=async test=>{for(let i=0;i<200;i++){if(test())return;await new Promise(r=>setTimeout(r,10));}throw Error('mock UI did not settle after '+rows.at(-1)?.id)};
   const deny=(k,enabled=true)=>enabled?q.denied.add(k):q.denied.delete(k);
   const fresh=async()=>{cache.invalidateCalendarEventsCache('primary');await agenda.syncAllCalendarWidgets()};
   const resetToast=()=>{el('toast').textContent=''};
   // 첫 로그인과 만료된 접근 권한의 재발급.
   check('unauthenticated-blocked',(await api.getCalendarList()).error,'not_authenticated');
   q.auth=q.profile();
   q.auth.expiry_date=Date.now()-1000;
   const refreshed=await api.getValidAccessToken();
   check('refresh-expired-token',[!!refreshed,refreshed===q.auth.access_token,q.calls.refresh],[true,true,1]);
   await sync.updateGoogleChip(true);
   check('profile-chip',el('tbUserLabel').textContent,'sample-user');
   await sync.initGoogleTasksSync();
   check('default-task-list',s._gtasksListId,'A');
   widget('drive').source.folderId='root';
   widget('drive').source.mode='drive';
   await manager._remountWidgetGridState();
   await widgets.doSync();
   check('sync-normal',toast(),'✅ 동기화 완료');
   // 일정 생성, 수정, 삭제, 거부, 수동 새로고침, 여러 페이지와 월 이동.
   dialog.openEvDialog(y,m,d);
   check('calendar-add-no-delete',el('evdDeleteBtn').hidden,true);
   el('evdTarget').value='google';el('evdTitle').value='합성 일정';el('evdAllDay').checked=true;
   await dialog.saveEvDialog();
   check('calendar-create-read',[q.events.length,visibleEvents().includes('합성 일정'),q.events[0]?.end.date],[1,true,date(1)]);
   q.events[0].location='기존 장소';
   dialog.openEvDialog(y,m,d,getEvents()[0]);el('evdTitle').value='수정 일정';await dialog.saveEvDialog();
   check('calendar-update-read-preserve-fields',[q.events[0].location,visibleEvents().includes('수정 일정')],['기존 장소',true]);
   dialog.openCevCtx(50,50,getEvents()[0]);const deletion=dialog.cevCtxDelete();
   el('confirmChange').querySelector('[value=accept]').click();await deletion;
   check('calendar-delete-read',[q.events.length,getEvents().length],[0,0]);
   q.events=[event('edit-delete','원본 제목')];await fresh();
   dialog.openEvDialog(y,m,d,getEvents()[0]);
   el('evdTitle').value='저장 전 제목';
   const remove=el('evdDeleteBtn'), save=el('evdSaveBtn'), editor=el('evDialog');
   const confirmDelete=async choice=>{
     remove.click();
     if(!el('confirmChange').open)throw Error('missing event delete confirmation');
     el('confirmChange').querySelector('[value='+choice+']').click();
     await wait(()=>!save.disabled||!editor.classList.contains('evd-open'));
   };
   const callsBefore=q.calls['calendar-DELETE'];
   await confirmDelete('cancel');
   check('calendar-editor-cancel',[remove.hidden,el('confirmTitle').textContent.includes('Google 캘린더에서 「원본 제목」'),q.calls['calendar-DELETE'],el('evdTitle').value],[false,true,callsBefore,'저장 전 제목']);
   deny('calendar-DELETE');
   await confirmDelete('accept');
   check('calendar-editor-denied',[toast().includes('403'),editor.classList.contains('evd-open'),remove.disabled,el('evdTitle').value,q.events.length],[true,true,false,'저장 전 제목',1]);
   deny('calendar-DELETE',false);
   await confirmDelete('accept');
   await wait(()=>!getEvents().length);
   check('calendar-editor-google-delete',[q.calls['calendar-DELETE'],q.events.length,editor.classList.contains('evd-open')],[callsBefore+2,0,false]);
   const local={id:'local-delete',title:'내 일정',local:true,startDT:today,endDT:date(1),allDay:true};
   await agenda.savePcEvent(local);
   dialog.openEvDialog(y,m,d,local);
   await confirmDelete('accept');
   check('calendar-editor-pc-only',[el('confirmTitle').textContent.includes('이 PC'),s._widgetGridState.settings.localEvents.some(row=>row.id===local.id),q.calls['calendar-DELETE']],[true,false,callsBefore+2]);
   dialog.openEvDialog(y,m,d,{...local,local:false,id:'stale'});
   cache.clearCalendarSession();
   await confirmDelete('accept');
   check('calendar-editor-account-change',[toast().includes('계정이 변경'),q.calls['calendar-DELETE']],[true,callsBefore+2]);
   dialog.closeEvDialog();
   deny('calendar-POST');dialog.openEvDialog(y,m,d);el('evdTarget').value='google';el('evdTitle').value='권한 확인';el('evdAllDay').checked=true;
   await dialog.saveEvDialog();check('calendar-create-denied',[q.events.length,toast().includes('403'),!el('evdSaveBtn').disabled],[0,true,true]);
   dialog.closeEvDialog();deny('calendar-POST',false);
   q.events=[event('saved')];await fresh();
   q.events[0].summary='외부 변경';const before=q.calls['calendar-GET'];await widgets.doSync();
   check('calendar-manual-refresh-inside-ttl',[visibleEvents().includes('외부 변경'),q.calls['calendar-GET']-before],[true,1]);
   await fresh();check('calendar-after-cache-invalidation',visibleEvents().includes('외부 변경'),true);
   deny('calendar-GET');cache.invalidateCalendarEventsCache('primary');await widgets.doSync();
   check('calendar-failed-read-retain-last',[getEvents().length,toast().includes('✅ 동기화 완료')],[1,false]);
   deny('calendar-GET',false);q.events=Array.from({length:251},(_,i)=>event('e'+i));await fresh();
   check('calendar-pagination',getEvents().length,251);
   q.events=[{...event('multi'),end:{date:date(3)}}];await fresh();
   check('calendar-multi-day-visible-days',[today,date(1),date(2)].filter(k=>agenda.getCalWidgetState(wcal).events[k]?.length).length,3);
   q.events=[event('today')];await fresh();
   for(let i=0;i<3;i++){
     const prev=q.calls['calendar-GET'];
     agenda.calMoveForWidget(wcal,1);
     await wait(()=>q.calls['calendar-GET']>prev);
   }
   await wait(()=>getEvents().length===0);
   agenda.calResetForWidget(wcal);await wait(()=>getEvents().length===1);
   check('calendar-today-after-distant-month',getEvents().length,1);
   await fresh();
   // 할 일 목록의 읽기와 변경, 목록 전환, 기존 알림 보존.
   const add=async title=>{el('todoInput_'+wtodo).value=title;await agenda.addTodoItemForWidget(wtodo)};
   const clickTask=async (button,verb)=>{const k='tasks-'+verb,n=q.calls[k]||0;list().querySelector(button).click();await wait(()=>q.calls[k]>n)};
   await add('합성 할 일');await sync.syncGoogleTasks(false);
   check('tasks-create-read',[tasks().length,tasks()[0]?.taskId===q.tasks.A[0]?.id,list().textContent.includes('합성 할 일')],[1,true,true]);
   const editTask=async (name,date)=>{
     list().querySelector('.todo-txt').click();
     const form=el('todoEdit').querySelector('form');
     form.elements.title.value=name;
     form.elements.due.value=date;
     form.requestSubmit();
     await wait(()=>!el('todoEdit').open || !!form.querySelector('[role=status]').textContent);
   };
   await editTask('변경된 할 일','2027-01-03');
   await sync.syncGoogleTasks(true);
   check('tasks-edit-title-due-read',[q.tasks.A[0].title,tasks()[0].text,tasks()[0].due,tasks()[0].done],['변경된 할 일','변경된 할 일','2027-01-03',false]);
   deny('tasks-PATCH');
   await editTask('실패할 제목','');
   check('tasks-edit-keeps-original-on-failure',[el('todoEdit').open,tasks()[0].text,tasks()[0].due],[true,'변경된 할 일','2027-01-03']);
   el('todoEdit').close();
   deny('tasks-PATCH',false);
   await editTask('변경된 할 일','');
   await sync.syncGoogleTasks(true);
   check('tasks-clear-due',[q.tasks.A[0].due,!!tasks()[0].due],[null,false]);
   await clickTask('.todo-chk','PATCH');await sync.syncGoogleTasks(false);
   check('tasks-complete-read',[q.tasks.A[0].status,tasks()[0].done],['completed',true]);
   await clickTask('.todo-del','DELETE');await sync.syncGoogleTasks(false);
   check('tasks-delete-read',[q.tasks.A.length,tasks().length],[0,0]);
   const created=q.calls['tasks-POST'];
   const addPending=agenda.createTodoForWidget(wtodo,'다음 주 할 일','2027-01-01');
   const editing=agenda.toggleTodoItemForWidget(wtodo,tasks()[0].id);
   check('weekplan-wait-for-create',[agenda.hasPendingTodo(),tasks()[0].done],[true,false]);
   await editing;
   await addPending;
   check('weekplan-create-finished',agenda.hasPendingTodo(),false);
   await sync.syncGoogleTasks(true);
   check('weekplan-create-one-dated-task',[q.calls['tasks-POST']-created,q.tasks.A[0]?.title,q.tasks.A[0]?.due,tasks().length,tasks()[0]?.due],
     [1,'다음 주 할 일','2027-01-01T00:00:00.000Z',1,'2027-01-01']);
   const twin={...structuredClone(widget('todo')),id:'same-tasks-list'};
   s._widgetGridState.widgets.push(twin);
   await agenda.toggleTodoItemForWidget(wtodo,tasks()[0].id);
   check('weekplan-linked-duplicate-complete',[tasks()[0].done,twin.items[0].done],[true,true]);
   await clickTask('.todo-del','DELETE');
   await wait(()=>tasks().length===0);
   check('weekplan-linked-duplicate-delete',twin.items.length,0);
   s._widgetGridState.widgets.pop();
   await sync.syncGoogleTasks(true);
   deny('tasks-POST');resetToast();await agenda.createTodoForWidget(wtodo,'오프라인 할 일','2027-01-04');deny('tasks-POST',false);
   await sync.syncGoogleTasks(true);
   check('weekplan-create-offline',[tasks().length,tasks()[0]?.due,!!tasks()[0]?.taskId,!!toast()],[1,'2027-01-04',false,true]);
   widget('todo').items=[];
   deny('tasks-POST');resetToast();await add('생성 실패');deny('tasks-POST',false);await sync.syncGoogleTasks(true);
   check('tasks-create-failure-notified-or-retried',[tasks().length,!!toast()||q.tasks.A.length===1],[1,true]);
   widget('todo').items=[];q.tasks.A=[task('a')];await sync.syncGoogleTasks(true);
   deny('tasks-PATCH');resetToast();await clickTask('.todo-chk','PATCH');
   const optimistic=tasks()[0].done;const warned=!!toast();
   await sync.syncGoogleTasks(true);
   check('tasks-failed-patch-rollback-or-warning',[optimistic&& !warned,tasks()[0].done],[false,false]);
   deny('tasks-PATCH',false);deny('tasks-DELETE');resetToast();await clickTask('.todo-del','DELETE');
   const removedSilently=tasks().length===0&&!toast();await sync.syncGoogleTasks(true);
   check('tasks-failed-delete-rollback-or-warning',[removedSilently,tasks().length],[false,1]);deny('tasks-DELETE',false);
   deny('tasks-GET');await widgets.doSync();
   check('tasks-failed-read-no-success-toast',toast().includes('✅ 동기화 완료'),false);deny('tasks-GET',false);
   q.tasks.A=[task('last')];await sync.syncGoogleTasks(true);
   tasks()[0].alarmDT='2030-01-01T08:00';tasks()[0].sticker='diary:bell:plain';
   q.tasks.A.unshift(...Array.from({length:100},(_,i)=>task('t'+i)));await sync.syncGoogleTasks(false);
   await store.flushSaveState(s._widgetGridState);
   const saved=(await store.loadState()).widgets.find(w=>w.id===wtodo).items;
   check('tasks-pagination-and-persisted-alarm',[q.tasks.A.length,saved.length,saved.some(t=>t.taskId==='last'&&!!t.alarmDT&&!!t.sticker)],[101,101,true]);
   q.tasks.A=[task('a')]; q.tasks.B=[task('b')];await sync.syncGoogleTasks(true);
   await manager.openWidgetSourceDialog(wtodo);el('wsfTaskList').value='B';el('widgetSourceSave').click();
   await wait(()=>widget('todo').source.taskListId==='B'&&toast().includes('저장됐어요'));
   check('tasks-switch-list-no-stale-items',tasks().some(t=>t.taskListId==='A'),false);
   await clickTask('.todo-chk','PATCH');
   check('tasks-switch-list-target',q.lastList,'B');
   await sync.syncGoogleTasks(true);
   check('tasks-correct-list-after-explicit-sync',tasks()[0]?.taskListId,'B');
   // Drive와 Sheets 새로고침, 다운로드, 파일 이동, 휴지통, 페이지 경계.
   const img=()=>el('driveImg_'+wdrive),folder=()=>el('driveFileList_'+wdrive),sheet=()=>el('gfileList_'+wsheet);
   await drive.driveRefreshForWidget(wdrive);await drive.refreshGWorkspaceWidget(wsheet,'gsheets');await img().decode();
   check('drive-folder-image-and-sheet',[folder().querySelectorAll('.db-item').length,img().naturalWidth,sheet().textContent.includes('자료')],[2,1,true]);
   const old=img().src; const mediaBefore=q.calls.media;q.mediaVersion=2;await drive.driveRefreshForWidget(wdrive);
   check('drive-image-refresh-same-id',[old!==img().src,q.calls.media-mediaBefore],[true,1]);
   q.drive[1].name='새 이름';await drive.refreshGWorkspaceWidget(wsheet,'gsheets');
   check('sheets-force-refresh',sheet().textContent.includes('새 이름'),true);
   await drive.syncAllGWorkspaceWidgetsAll();q.drive[1].name='다시 변경';await widgets.doSync();
   check('sheets-manual-refresh-inside-ttl',sheet().textContent.includes('다시 변경'),true);
   // TTL 안에 외부에서 파일이 추가·제거됐을 때 MIME 목록을 요청한 횟수와 화면을 함께 확인한다.
   const sheetCalls=()=>q.calls['spreadsheet-mime-GET']||0;
   const sheetNames=()=>[...sheet().querySelectorAll('.gfile-name')].map(n=>n.textContent).sort();
   const beforeInsert=sheetCalls();
   q.drive.push({...q.drive[1],id:'external-sheet',name:'외부 추가'});
   await widgets.doSync();
   check('sheets-manual-sync-immediate-insert',[sheetCalls()-beforeInsert,sheetNames()],[1,['다시 변경','외부 추가']]);
   const beforeRemoval=sheetCalls();
   q.drive.pop();
   await widgets.doSync();
   check('sheets-manual-sync-immediate-remove',[sheetCalls()-beforeRemoval,sheetNames()],[1,['다시 변경']]);
   const exported=await api.driveDownloadFile('sheet','내 문서',q.drive[1].mimeType,'C:/synthetic');
   check('drive-export-xlsx-mock-fs',[exported.fileName,q.files.has('C:/synthetic/내 문서.xlsx')],['내 문서.xlsx',true]);
   const moved=await api.driveMoveFile('sheet','destination','root');
   check('drive-move-read',[moved.success,(await api.listDriveFolder('destination')).files.length,(await api.listDriveFolder('root')).files.length],[true,1,1]);
   deny('drive-PATCH');const blocked=await api.driveTrashFile('sheet');deny('drive-PATCH',false);
   check('drive-trash-forbidden',[!!blocked.error,(await api.listDriveFolder('destination')).files.length],[true,1]);
   const trashed=await api.driveTrashFile('sheet');
   check('drive-trash-read',[trashed.success,(await api.listDriveFolder('destination')).files.length],[true,0]);
   q.drive=Array.from({length:201},(_,i)=>({...q.drive[0],id:'p'+i,name:'img'+i+'.png'}));
   check('drive-pagination-files-images',[(await api.listDriveFolder('root')).files.length,(await api.listDriveImages('root')).files.length],[201,201]);
   const recursive=await api.driveDownloadFolder('root','파일','C:/synthetic');check('drive-folder-download-pagination',recursive.downloaded,201);
   deny('folder');await widgets.doSync();
   check('drive-failed-read-no-success-toast',[folder().textContent.includes('403'),toast().includes('✅ 동기화 완료')],[true,false]);
   deny('folder',false);await drive.driveRefreshForWidget(wdrive);await img().decode();
   // 응답 순서, 자정과 완료 시각, 실패한 페이지, 목록별 메타데이터 복원.
   const {createGoogleCache,fetchCached,invalidateCache}=await import('/google-cache.js');
   const late=createGoogleCache();let release;
   const pending=fetchCached(late,'A',10000,()=>new Promise(resolve=>{release=resolve}));
   await wait(()=>!!release);invalidateCache(late,'A');await fetchCached(late,'A',10000,()=>({v:2}));
   release({v:1});await pending;
   check('late-response-does-not-overwrite',late.entries.get('A')?.value.v,2);
   const midnight={...event('time'),start:{dateTime:today+'T20:00:00+09:00'},end:{dateTime:date(1)+'T00:00:00+09:00'}};
   check('midnight-end-exclusive',Object.keys(sync.buildEventMap([midnight])).length,1);
   midnight.end.dateTime=date(1)+'T01:00:00+09:00';
   check('overnight-spans-two-days',Object.keys(sync.buildEventMap([midnight])).length,2);
   // 2026-12-13 08:04 KST를 서버가 전날 23:04 UTC로 돌려준 상황. 기기 시각과 무관하게 재현한다.
   const timed=(start,end)=>({id:'utc-case',summary:'시간대 점검',start:{dateTime:start},end:{dateTime:end}});
   const savedEvents=q.events;
   q.events=[timed('2026-12-12T23:04:00Z','2026-12-12T23:34:00Z')];
   const zoneFrom=q.calendarZones.length;
   const resultUtc=await api.getCalendarEvents({
     calendarId:'primary',timeMin:'2026-12-12T15:00:00Z',timeMax:'2026-12-13T15:00:00Z'
   });
   q.events=savedEvents;
   check('calendar-request-time-zone',q.calendarZones.slice(zoneFrom),['Asia/Seoul']);
   const localMap=sync.buildEventMap(resultUtc.events||[]);
   const occurrence=Object.values(localMap).flat()[0];
   check('calendar-utc-response-kst-0804',[Object.keys(localMap),occurrence?.t,occurrence?.allDay],
     [['2026-12-13'],'08:04',false]);
   let editFields=null;
   if(occurrence){
     dialog.openEvDialog(2026,11,13,occurrence);
     editFields=['evdDate','evdStartTime','evdEndTime'].map(id=>el(id).value);
     dialog.closeEvDialog();
   }
   check('calendar-utc-edit-dialog-kst',editFields,['2026-12-13','08:04','08:34']);
   const daysFor=(start,end)=>Object.keys(sync.buildEventMap([timed(start,end)])).sort();
   // UTC 자정은 서울 오전 9시다. 서울의 자정 종료와 자정 직후 종료도 구분한다.
   check('calendar-spans-utc-midnight-one-kst-day',
     daysFor('2026-12-12T23:45:00+00:00','2026-12-13T00:15:00+00:00'),['2026-12-13']);
   check('calendar-utc-midnight-end-includes-kst-morning',
     daysFor('2026-12-12T14:45:00Z','2026-12-13T00:00:00Z'),['2026-12-12','2026-12-13']);
   check('calendar-kst-midnight-utc-end-exclusive',
     daysFor('2026-12-12T23:04:00Z','2026-12-13T15:00:00.000Z'),['2026-12-13']);
   check('calendar-kst-one-second-after-midnight',
     daysFor('2026-12-13T14:45:00Z','2026-12-13T15:00:01Z'),['2026-12-13','2026-12-14']);
   const allDayMap=sync.buildEventMap([{id:'all-day',start:{date:'2026-12-13'},end:{date:'2026-12-14'}}]);
   const allDay=allDayMap['2026-12-13']?.[0];
   check('calendar-all-day-local-dates-unchanged',
     [Object.keys(allDayMap),allDay?.allDay,allDay?.t,allDay?.startDT,allDay?.endDT],
     [['2026-12-13'],true,'종일','2026-12-13','2026-12-14']);
   const nativeFetch=window.fetch;
   const t=task('same');
   q.tasks.B=[{...t,completed:'2026-12-09T04:00:00Z',status:'completed',due:'2026-12-10T00:00:00Z'}];
   await sync.syncGoogleTasks(true);
   check('remote-completed-due',[tasks()[0].completedAt,tasks()[0].due],['2026-12-09T04:00:00Z','2026-12-10']);
   const oldCount=tasks().length;
   q.tasks.B=Array.from({length:101},(_,i)=>task('q'+i));
   window.fetch=async(url,opts)=>String(url).includes('pageToken=')?Response.json({error:{message:'mock'}},{status:500}):nativeFetch(url,opts);
   check('failed-page-preserves-originals',[await sync.syncGoogleTasks(true),tasks().length,tasks()[0].taskId],[false,oldCount,'same']);
   window.fetch=async()=>Response.json({nextPageToken:'again',items:[task('same')]});
   check('looped-token-fails',!!(await api.tasksListTasks('B')).error,true);
   window.fetch=nativeFetch;
   tasks()[0].alarmDT='2030-01-01T01:00';tasks()[0].sticker='diary:bell:plain';
   const fakeWidget={items:structuredClone(tasks())};
   sync.mergeTaskList(fakeWidget,'A',[t]);
   check('same-task-id-different-list',!!fakeWidget.items[0].sticker,false);
   sync.mergeTaskList(fakeWidget,'B',[t]);
   check('same-list-restores-meta',[fakeWidget.items[0].alarmDT,fakeWidget.items[0].sticker],['2030-01-01T01:00','diary:bell:plain']);
   widget('todo').items=[{id:'local',text:'독립',done:false}];agenda.renderAllTodoWidgets();
   list().querySelector('.todo-chk').click();
   check('local-completion-clock',!!Date.parse(tasks()[0].completedAt),true);
   await new Promise(r=>setTimeout(r,10));list().querySelector('.todo-chk').click();
   check('local-undo-completion-clock',tasks()[0].completedAt,'');
   // A week outside the calendar's cache must not move the month selection.
   const {weekdays}=await import('/js/weekplan.js');
   const [monday,tuesday]=weekdays(today);
   const [distant,nextDay]=weekdays(today,12);
   const weekEvent=(start,end,summary)=>({id:start,summary,start:{date:start},end:{date:end}});
   q.events=[weekEvent(monday,tuesday,'이번 주 동기화'),weekEvent(distant,nextDay,'멀리 있는 일정')];
   const cal=agenda.getCalWidgetState(wcal);
   cal.CY=y;cal.CM=m;cal.CS=d;
   await fresh();
   await manager.addWidgetByType('weekplan');
   const weekText=()=>document.querySelector('.wp-grid')?.textContent || '';
   await wait(()=>weekText().includes('이번 주 동기화'));
   check('weekplan-synced-google-event',weekText().includes('멀리 있는 일정'),false);
   for(let i=0;i<12;i++)document.querySelector('.wp-next').click();
   await wait(()=>weekText().includes('멀리 있는 일정'));
   check('weekplan-distant-week-keeps-calendar',[cal.CY,cal.CM,cal.CS,weekText().includes('이번 주 동기화')],[y,m,d,false]);
   // 재발급 도중 연결을 끊은 경우와 자격 증명 삭제 실패.
   q.auth.expiry_date=Date.now()-1000;
   let finishRefresh;
   window.fetch=async(url,opts)=>String(url).includes('oauth2.googleapis.com/token')?new Promise(resolve=>{finishRefresh=()=>resolve(Response.json({expires_in:3000,access_token:crypto.randomUUID()}))}):nativeFetch(url,opts);
   const waiting=api.getValidAccessToken();await wait(()=>!!finishRefresh);
   await account.doGoogleDisconnect();finishRefresh();await waiting;
   await wait(()=>!weekText().includes('멀리 있는 일정'));
   check('weekplan-disconnect-clears-remote',weekText().includes('멀리 있는 일정'),false);
   check('forget-stale-refresh',[!!q.auth,tasks().length,tasks()[0]?.id],[false,1,'local']);
   window.fetch=nativeFetch;q.auth=q.profile();await drive.driveRefreshForWidget(wdrive);await img().decode();
   q.clearFail=true;await account.doGoogleDisconnect();
   check('disconnect-failed-credential-delete',[!!q.auth,toast().includes('연결이 해제')],[true,false]);
   q.clearFail=false;await account.doGoogleDisconnect();
   check('disconnect-success',[!!q.auth,getEvents().length],[false,0]);
   check('disconnect-hide-drive-contents',[img().style.display!=='none'&&!!img().src,folder().querySelectorAll('.db-item').length],[false,0]);
   q.auth=q.profile();q.auth.expiry_date=Date.now()-1000;deny('refresh');
   check('refresh-invalid-grant',[!!await api.getValidAccessToken(),!!q.auth],[false,false]);
   return {rows,passedAuth:q.passedAuth,unexpected:q.unexpected,calls:q.calls};
 });
 await verifyDriveShortcuts(p,output);
 const report={version:config.version,mode:'Chrome isolated mock, synthetic account sample-user, in-memory IPC and HTTP, no network',chrome:browser.version(),total:result.rows.length,pass:result.rows.filter(x=>x.pass).length,fail:result.rows.filter(x=>!x.pass).length,network,errors,...result,sources};
 writeFileSync(resolve(output,'google-sync.json'),JSON.stringify(report,null,2)+'\n');
 const failed=report.total!==80||report.fail||errors.length||result.unexpected||network.unhandledBlocked;
 console.log('Google sync Chrome',failed?'FAIL':'PASS',report.pass+'/'+report.total,'checks');
 if(failed){
   console.error({failed:report.rows.filter(row=>!row.pass),errors,unexpected:result.unexpected,network});
   process.exitCode=1;
 }
}finally{await browser.close();}
