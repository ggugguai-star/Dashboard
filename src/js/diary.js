import { DIARY_ART } from './diary-art.js';

export const diaryEmoji = [
  ['😊','미소'],['🥰','행복'],['😴','휴식'],['😎','멋짐'],['👏','박수'],['👍','좋아요'],['🙌','성공'],['💪','응원'],
  ['🎉','축하'],['💐','꽃다발'],['🎓','졸업'],['🏆','수상'],['🎨','미술'],['🎧','음악'],['🎬','영화'],['🎮','게임'],
  ['📚','학습'],['🧪','실험'],['🧮','수학'],['💻','컴퓨터'],['📊','보고서'],['💼','업무'],['🔑','열쇠'],['💡','아이디어'],
  ['🍎','사과'],['🍰','디저트'],['🍱','도시락'],['🍀','행운'],['🐱','고양이'],['🐶','강아지'],['🏃','운동'],['🚗','자동차'],
].map(([symbol,name], i) => ({id:'emoji'+i,symbol,name,group:'이모지',keywords:symbol}));
const art = [...DIARY_ART,...diaryEmoji];
const lookup = new Map(art.map(row=>[row.id,row]));
export const tones = {plain:'기본',lilac:'라일락',rose:'딸기',apricot:'살구',mint:'민트',sky:'하늘'};
export function parseSticker(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  const match = /^diary:([a-z0-9-]+):([a-z]+)$/.exec(value);
  if (!match || !Object.hasOwn(tones,match[2])) return null;
  const row = lookup.get(match[1]);
  return row ? { ...row, tone:match[2] } : null;
}
export const markerFor = (id,tone='plain') => lookup.has(id) && Object.hasOwn(tones,tone) ? 'diary:'+id+':'+tone : '';
const make = (type, cls, text) => {
  const node = document.createElement(type);
  node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
// Render the prebuilt 3x sheet instead of asking the GPU to tessellate all
// 40 gradient illustrations the first time the user opens a picker.
const cells = new Map(DIARY_ART.map((row, index) => [row.id, index]));
function useIcon(id) {
  const index = cells.get(id);
  const art = make('span','diary-art');
  art.setAttribute('aria-hidden','true');
  const columns = 8, rows = Math.ceil(cells.size / columns);
  art.style.backgroundPosition = (index % columns * 100 / (columns - 1)) + '% ' +
    (Math.floor(index / columns) * 100 / (rows - 1)) + '%';
  return art;
}
export function stickerNode(marker,size=22) {
  const row = parseSticker(marker);
  if (!row) return null;
  const node = make('span','diary-sticker');
  node.setAttribute('aria-hidden','true');
  node.dataset.art = row.id;
  node.dataset.tone = row.tone;
  node.style.setProperty('--diary-size',size+'px');
  node.append(row.symbol || useIcon(row.id));
  return node;
}
function button(label,cls,handler) {
  const b=make('button',cls,label);
  b.type='button';
  b.onclick=handler;
  return b;
}
function openPicker(current,{title='스티커 꾸미기',custom}={},finish) {
  const panel=make('dialog','diary-picker');
  panel.id='diaryPicker';
  panel.setAttribute('aria-labelledby','diaryTitle');
  panel.innerHTML=`<header><div class="diary-sample"></div>
    <div><h2 id="diaryTitle"></h2><span class="diary-caption" aria-live="polite"></span></div>
    <button type="button" id="diaryCancel" aria-label="닫기"><svg class="ui-ico" aria-hidden="true"><use href="./ui-icons.svg#x"/></svg></button></header>
    <label class="diary-search"><svg class="ui-ico" aria-hidden="true"><use href="./ui-icons.svg#search"/></svg><input id="diarySearch" type="search" autocomplete="off" maxlength="40" aria-label="스티커 찾기" placeholder="스티커 찾기"></label>
    <div class="diary-tabs" role="group" aria-label="스티커 종류"></div>
    <div class="diary-grid" role="group" aria-label="스티커 모음"></div>
    <div class="diary-colors" role="group" aria-label="배경색"><span>배경색</span></div>
    <footer><button type="button" id="diaryClear">꾸미기 해제</button><span></span><button type="button" id="diaryBack">취소</button><button type="button" id="diaryApply">적용</button></footer>`;
  const el = sel=>panel.querySelector(sel);
  el('h2').textContent=title;
  const sample=el('.diary-sample'),tabs=el('.diary-tabs'),grid=el('.diary-grid'), search=el('input');
  const initial=parseSticker(current);
  let group=initial?.symbol?'이모지':'전체';
  let artId=initial?.id||'', tone=initial?.tone||'plain', result=null;
  const apply=el('#diaryApply');
  function preview(){
    const row=lookup.get(artId);
    const sampleArt=stickerNode(markerFor(artId,tone),48);
    sample.replaceChildren(sampleArt||useIcon('rainbow'));
    el('.diary-caption').textContent=row? row.name+' · '+tones[tone] : initial?'기본 모습으로 돌아가요':'그림과 배경색을 골라 보세요';
    el('#diaryClear').disabled=!initial&&!artId;
    apply.disabled=current===markerFor(artId,tone) || (!initial&&!artId);
    for(const b of grid.querySelectorAll('button')){
      b.setAttribute('aria-pressed',String(b.dataset.art===artId));
      b.tabIndex=-1;
      b.firstChild.dataset.tone=tone;
    }
    const chosen=grid.querySelector('[aria-pressed=true]') || grid.querySelector('button');
    if(chosen)chosen.tabIndex=0;
    for(const b of el('.diary-colors').querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.tone===tone));
  }
  function render(){
    for(const t of tabs.children)t.setAttribute('aria-pressed',String(t.textContent===group));
    grid.replaceChildren();
    const query=search.value.trim().toLowerCase();
    const rows = art.filter(row=>query ? [row.name,row.group,row.id,row.keywords].join(' ').toLowerCase().includes(query)
      : group==='전체' ? !row.symbol : row.group===group);
    for(const row of rows) {
      const b=button(null,'diary-option',()=>{ artId=row.id;preview(); });
      b.setAttribute('aria-label',row.name);
      b.title=row.name;
      b.dataset.art=row.id;
      b.append(stickerNode(markerFor(row.id,tone),36));
      grid.append(b);
    }
    if(!rows.length)grid.append(make('p','diary-missing','일치하는 그림이 없어요. 다른 이름을 입력해 보세요.'));
    grid.scrollTop=0;
    preview();
  }
  for(const name of ['전체',...new Set(art.map(row=>row.group))]) {
    tabs.append(button(name,'',()=>{search.value='';group=name;render();}));
  }
  for(const [id,name] of Object.entries(tones)) {
    const b=button(null,'diary-swatch',()=>{tone=id;preview();});
    b.title=name;
    b.dataset.tone=id;
    b.setAttribute('aria-label',name);
    el('.diary-colors').append(b);
  }
  grid.onkeydown = e=>{
    const b=e.target.closest('.diary-option');
    if(!b || e.isComposing)return;
    const all=[...grid.children],i=all.indexOf(b);
    const cols=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const next={ArrowLeft:i-1,ArrowRight:i+1,ArrowUp:i-cols,ArrowDown:i+cols,Home:0,End:all.length-1};
    if(!Object.hasOwn(next,e.key))return;
    e.preventDefault();
    e.stopPropagation();
    if(all[next[e.key]]){ b.tabIndex=-1; all[next[e.key]].tabIndex=0;all[next[e.key]].focus(); }
  };
  search.oninput=()=>{group='전체';render();};
  search.onkeydown=e=>{
    if(!e.isComposing && (e.key==='ArrowDown'||e.key==='Enter')){
      e.preventDefault();grid.querySelector('button')?.focus();
    }
  };
  el('#diaryClear').onclick=()=>{ artId='';tone='plain';preview(); };
  apply.onclick=()=>{result=markerFor(artId,tone);panel.close();};
  el('#diaryCancel').onclick=el('#diaryBack').onclick=()=>panel.close();
  let openImages=false;
  if(custom)el('footer').prepend(button('사진·기본','diary-custom',()=>{openImages=true;panel.close();}));
  panel.addEventListener('close',()=>{
    panel.remove();
    finish(result);
    if(openImages)custom();
  },{once:true});
  panel.onkeydown=e=>e.stopPropagation();
  panel.onclick=e=>e.stopPropagation();
  render();
  document.body.append(panel);
  panel.showModal();
  grid.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  search.focus({preventScroll:true});
}
export function pickSticker(marker,options) {
  if(document.getElementById('diaryPicker')) return Promise.resolve(null);
  return new Promise(finish=>openPicker(marker,options,finish));
}
export function stickerButton(marker,label,onChange,options={}) {
  const b=button(null,'diary-trigger');
  b.title=label;
  b.setAttribute('aria-label',label);
  function paint(){
    const value=stickerNode(marker,options.size||24);
    b.classList.toggle('is-decorated',!!value);
    if(value)b.replaceChildren(value);
    else if(options.fallback)b.replaceChildren(options.fallback());
    else b.innerHTML='<svg class="diary-outline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 13.5V8a4.5 4.5 0 0 0-4.5-4.5H8A4.5 4.5 0 0 0 3.5 8v8A4.5 4.5 0 0 0 8 20.5h5.5zM13.5 20.5v-3a4 4 0 0 1 4-4h3"/><path d="M8.5 9h.1m5.4 0h.1m-6.2 4q2 2.4 4.4.8"/></svg>';
  }
  b.onpointerdown=e=>e.stopPropagation();
  b.onkeydown=e=>{if(e.key!=='Escape')e.stopPropagation();};
  b.onclick=async e=>{
    e.stopPropagation();
    const result=await pickSticker(marker,{title:label,...options});
    if(result===null)return;
    marker=result;
    paint();
    onChange(marker);
  };
  paint();
  return b;
}
