// "gemini" is the existing API preference. "personal" always uses the Gemini site.
export function provider(){
  const value=localStorage.getItem('assistant.provider');
  return ['personal','gemini'].includes(value)?value:'muse';
}
export const usesMuse=()=>provider()==='muse';
export const usesWeb=()=>provider()!=='gemini';
export const inBrowser=()=>provider()==='personal'&&localStorage.getItem('personal.open')==='browser';
export const webName=()=>usesMuse()?'뮤즈':'Gemini';
const entryKey=key=>key==='personal'?'personal.launcher':'muse.launcher';
export const placement=(key=provider())=>localStorage.getItem(entryKey(key))||'float';
export const savePlacement=mode=>localStorage.setItem(entryKey(provider()),mode);
// Keep one control, including when the preferred entry point is the toolbar.
export function launcher(button, parent, before, open) {
  const key='muse.float-position';
  let point={x:1,y:.86};
  try {
    const stored=JSON.parse(localStorage.getItem(key));
    if(stored&&[stored.x,stored.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))point=stored;
  } catch { /* Retain the safe default if a previous layout was damaged. */ }
  let start=null,ignoreClick=false,hold,undoTimer;
  const notice=document.createElement('div');
  notice.id='museUndo';
  notice.hidden=true;
  notice.innerHTML='<span role="status">뮤즈 아이콘을 숨겼습니다.</span><button type="button">실행 취소</button>';
  parent.append(notice);
  const undo=notice.querySelector('button');
  function dismiss(){clearTimeout(undoTimer);notice.hidden=true;}
  undo.onclick=()=>{
    dismiss();
    savePlacement('float');
    update(true,false,false);
    button.focus({preventScroll:true});
  };
  function hide(){
    if(!start||ignoreClick||button.hidden)return;
    ignoreClick=true;
    finish(true);
    savePlacement('hidden');
    notice.firstElementChild.textContent=webName()+' 아이콘을 숨겼습니다.';
    button.hidden=true;
    notice.hidden=false;
    undo.focus({preventScroll:true});
    undoTimer=setTimeout(dismiss,6500);
  }
  const clamp=n=>Math.min(1,Math.max(0,n));
  function range(){
    const top=Math.ceil(document.querySelector('.topbar').getBoundingClientRect().bottom)+14;
    return {top,x:Math.max(1,innerWidth-96),y:Math.max(1,innerHeight-86-top)};
  }
  function paint(){
    const r=range();
    button.style.left=Math.round(20+r.x*point.x)+'px';
    button.style.top=Math.round(r.top+r.y*point.y)+'px';
  }
  function save(){localStorage.setItem(key,JSON.stringify(point));}
  function update(muse,opened,covered){
    const mode=muse?placement():'top';
    const floating=mode==='float';
    const slot=floating?parent:before.parentElement;
    if(!muse||opened||covered||mode!=='hidden')dismiss();
    if(!floating||opened||covered)finish(true);
    if(button.parentElement!==slot){
      if(floating)parent.append(button);
      else before.before(button);
    }
    button.classList.toggle('muse-float',floating);
    button.hidden=mode==='hidden'||(floating&&(opened||covered));
    if(floating)paint();
    else {button.style.removeProperty('left');button.style.removeProperty('top');}
  }
  button.onpointerdown=e=>{
    ignoreClick=false;
    if(!button.classList.contains('muse-float')||e.button!==0||!e.isPrimary)return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY,base:point,target:e.target};
    start.target.setPointerCapture(e.pointerId);
    hold=setTimeout(hide,1000);
  };
  button.onpointermove=e=>{
    if(start?.id!==e.pointerId)return;
    const dx=e.clientX-start.x,dy=e.clientY-start.y;
    if(!ignoreClick&&Math.hypot(dx,dy)<5)return;
    clearTimeout(hold);
    ignoreClick=true;
    button.classList.add('moving');
    const r=range();
    point={x:clamp(start.base.x+dx/r.x),y:clamp(start.base.y+dy/r.y)};
    paint();
  };
  function finish(cancel){
    if(!start)return;
    clearTimeout(hold);
    if(cancel){ignoreClick=true;point=start.base;paint();}
    else if(ignoreClick)save();
    const {target,id}=start;
    start=null;
    button.classList.remove('moving');
    if(target.hasPointerCapture(id))target.releasePointerCapture(id);
  }
  button.onpointerup=()=>finish(false);
  button.onpointercancel=button.onlostpointercapture=()=>finish(true);
  window.addEventListener('blur',()=>finish(true));
  button.oncontextmenu=e=>{if(button.classList.contains('muse-float'))e.preventDefault();};
  document.addEventListener('keydown',e=>{if(e.key==='Escape')finish(true);});
  button.onkeydown=e=>{
    if(!button.classList.contains('muse-float'))return;
    const offset={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowDown:[0,1],ArrowUp:[0,-1]}[e.key];
    if(!offset)return;
    e.preventDefault();e.stopPropagation();
    const r=range(),step=e.shiftKey?48:12;
    point={x:clamp(point.x+offset[0]*step/r.x),y:clamp(point.y+offset[1]*step/r.y)};
    paint();save();
  };
  button.onclick=e=>{
    if(!button.hidden&&(!ignoreClick||e.detail===0))open();
    ignoreClick=false;
  };
  return update;
}
