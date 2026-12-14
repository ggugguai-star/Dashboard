// Small windows use normal grid flow. Desktop x/y/w/h always stay intact.
const narrow = () => matchMedia('(max-width:949px)').matches;
const columns = () => matchMedia('(max-width:630px)').matches ? 1 : 2;
const minimum = {calendar:345, weekplan:350, gemini:245, clock:175};
const height = (type,h) => Math.max(minimum[type] || 208,Math.min(1080,Math.round(h)));
function apply(shell, prefs, index) {
  const rank=prefs?.order;
  shell.style.order=Number.isSafeInteger(rank) && rank>=0 ? rank : index;
  if (Number.isFinite(prefs?.height)) shell.style.setProperty('--narrow-height',height(shell.dataset.widgetType,prefs.height)+'px');
  else shell.style.removeProperty('--narrow-height');
  if (typeof prefs?.wide==='boolean') shell.dataset.narrowSpan=prefs.wide?'2':'1';
  else delete shell.dataset.narrowSpan;
}
function layout(canvas,state) {
  const byId=new Map(state.widgets.map((w,i)=>[w.id,{w,i}]));
  const entries=[];
  for (const shell of canvas.querySelectorAll(':scope > .widget-cell')) {
    const row=byId.get(shell.dataset.widgetId);
    if (!row) continue;
    apply(shell,row.w.narrow,row.i);
    entries.push({...row,shell});
  }
  return entries.sort((a,b)=>Number(a.shell.style.order)-Number(b.shell.style.order));
}

export function bindNarrowGrid(canvas,state,edit) {
  const scroller=canvas.parentElement;
  const listeners=new AbortController();
  const media=matchMedia('(max-width:949px)');
  let active,frame;
  function setup() {
    for (const {shell,w} of layout(canvas,state)) {
      for (const zone of shell.querySelectorAll(':scope > .widget-move-zone,:scope > .widget-corner-zone')) {
        const move=zone.classList.contains('widget-move-zone');
        zone.tabIndex=media.matches?0:-1;
        zone.title=media.matches ? (move?'끌어 이동 · 방향키로 순서 변경':'끌어 크기 조절 · 방향키로 크기 변경') :
          (move?'끌어 이동':'드래그하여 크기 조절');
        zone.setAttribute('aria-label',(w.title||'위젯')+' '+zone.title);
        if (media.matches) zone.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown ArrowLeft ArrowRight');
        else zone.removeAttribute('aria-keyshortcuts');
      }
    }
  }
  function begin(zone) {
    const rows=layout(canvas,state);
    const index=rows.findIndex(r=>r.shell===zone.parentElement);
    if (index<0) return;
    const {shell,w}=rows[index], rect=shell.getBoundingClientRect();
    return {zone,shell,w,rows,index,to:index,move:zone.classList.contains('widget-move-zone'),
      initialHeight:rect.height,wide:rect.width>canvas.clientWidth*.75,cols:columns(),
      scroll:scroller.scrollTop,rects:rows.map(r=>r.shell.getBoundingClientRect())};
  }
  function resize(g,dy,wide) {
    const prefs={...g.w.narrow};
    if (dy) prefs.height=height(g.w.type,g.initialHeight+dy);
    if (g.cols===2 && wide!==g.wide) prefs.wide=wide;
    g.prefs=prefs;
    apply(g.shell,prefs,g.rows[g.index].i);
  }
  function commit(g) {
    if (g.move && g.to!==g.index) {
      g.rows.splice(g.to,0,...g.rows.splice(g.index,1));
      g.rows.forEach(({w},order)=>{w.narrow={...w.narrow,order};});
      return true;
    }
    if (!g.move && g.prefs && (g.prefs.height!==g.w.narrow?.height || g.prefs.wide!==g.w.narrow?.wide)) {
      g.w.narrow=g.prefs;
      return true;
    }
    return false;
  }
  function finish(save) {
    const g=active;
    if (!g) return;
    active=null;
    cancelAnimationFrame(frame);
    if (g.zone.hasPointerCapture(g.id)) g.zone.releasePointerCapture(g.id);
    if (!g.started) return;
    g.zone.classList.remove('is-active');
    g.shell.classList.remove('is-dragging','is-resizing');
    g.shell.style.removeProperty('translate');
    g.target?.classList.remove('narrow-drop');
    const changed=save && commit(g);
    layout(canvas,state);
    edit.end(changed);
    if(changed && g.move) g.shell.scrollIntoView({block:'nearest'});
  }
  function paint() {
    const g=active;
    if (!g?.started) return;
    const bounds=scroller.getBoundingClientRect();
    const speed=g.y<bounds.top+27?-10:g.y>bounds.bottom-27?10:0;
    if (speed && g.move) {
      const old=scroller.scrollTop;
      scroller.scrollTop+=speed;
      if (old!==scroller.scrollTop) frame=requestAnimationFrame(paint);
    }
    const delta=scroller.scrollTop-g.scroll;
    const dx=g.x-g.startX,dy=g.y-g.startY+delta;
    if (!g.move) {
      const wide=g.wide ? dx>-45 : Math.abs(dx)>45;
      resize(g,Math.abs(dy)>4?dy:0,wide);
      return;
    }
    g.shell.style.translate=dx+'px '+dy+'px';
    let best=Infinity;
    g.rects.forEach((r,i)=>{
      const distance=Math.hypot(Math.max(r.left-g.x,0,g.x-r.right),
        Math.max(r.top-g.y-delta,0,g.y+delta-r.bottom));
      if(distance<best){best=distance;g.to=i;}
    });
    g.target?.classList.remove('narrow-drop');
    g.target=g.to===g.index?null:g.rows[g.to].shell;
    g.target?.classList.add('narrow-drop');
  }
  function pointerDown(e) {
    if(!narrow() || e.button!==0 || !e.isPrimary || active || edit.busy()) return;
    const zone=e.target.closest('.widget-move-zone,.widget-corner-zone');
    if(!zone) return;
    const g=begin(zone);
    if(!g) return;
    e.preventDefault();
    zone.setPointerCapture(e.pointerId);
    active=Object.assign(g,{id:e.pointerId,startX:e.clientX,startY:e.clientY});
  }
  function pointerMove(e) {
    const g=active;
    if(!g || e.pointerId!==g.id) return;
    g.x=e.clientX; g.y=e.clientY;
    if(!g.started) {
      if(Math.hypot(g.x-g.startX,g.y-g.startY)<6) return;
      g.started=true;
      edit.start(g.w.id);
      g.shell.classList.add(g.move?'is-dragging':'is-resizing');
      g.zone.classList.add('is-active');
    }
    cancelAnimationFrame(frame);
    paint();
  }
  function key(e) {
    if(active && e.key==='Escape') {
      e.preventDefault();e.stopPropagation();finish(false);return;
    }
    if(!narrow() || active || edit.busy() || e.isComposing || e.altKey || e.ctrlKey || e.metaKey ||
      !e.target?.matches?.('.widget-move-zone,.widget-corner-zone') ||
      !canvas.contains(e.target) || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return;
    const g=begin(e.target);
    if(!g)return;
    e.preventDefault();e.stopPropagation();
    const direction=['ArrowDown','ArrowRight'].includes(e.key)?1:-1;
    if (g.move) g.to=Math.max(0,Math.min(g.rows.length-1,g.index+direction));
    else if (['ArrowUp','ArrowDown'].includes(e.key)) resize(g,direction*24,g.wide);
    else resize(g,0,direction>0);
    if (commit(g)) {
      edit.start(g.w.id);
      layout(canvas,state);
      edit.end(true);
      g.zone.scrollIntoView({block:'nearest'});
    }
  }
  const options={signal:listeners.signal};
  setup();
  media.addEventListener('change',setup,options);
  canvas.addEventListener('pointerdown',pointerDown,options);
  canvas.addEventListener('pointermove',pointerMove,options);
  for(const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,e=>{
    if(active && active.id===e.pointerId) finish(name==='pointerup');
  },options);
  window.addEventListener('keydown',key,{...options,capture:true});
  window.addEventListener('blur',()=>finish(false),options);
  window.addEventListener('resize',()=>finish(false),options);
  return ()=>{listeners.abort();finish(false);};
}
