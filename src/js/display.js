import { dashboardActions, sessionState } from "./session.js";
import { checkSetupAuthStatus } from "./alarms.js";

/* 실제 가용 영역 계산 (작업표시줄 자동 제외) */
function getViewport(){
  // window.innerWidth/Height 는 브라우저 뷰포트 = 작업표시줄 제외 영역
  // screen.availHeight 는 OS 작업표시줄 제외 화면 높이
  const vw = window.innerWidth;
  const vh = window.innerHeight; // 작업표시줄 제외
  return { vw, vh };
}

/* 핵심: scale() 대신 CSS --base-size 변수로 폰트·간격 조절 */
function applyLayoutScale(){
  const { vw, vh } = getViewport();
  const wrap = document.getElementById('screenWrap');
  if (!wrap) return;

  // 1) 화면 전체를 가용 영역에 맞게 핏 (잘림 없음)
  //    screen-wrap 자체는 항상 뷰포트 100% 채우게
  wrap.style.width  = vw + 'px';
  wrap.style.height = vh + 'px';
  wrap.style.transform = 'none'; // scale() 제거

  // 2) 배율은 CSS custom property 로 전달 → 폰트·패딩에만 적용
  const ratio = sessionState.userScale / 100;
  document.documentElement.style.setProperty('--scale', ratio);
  document.documentElement.style.setProperty('--fs-base',  (12 * ratio) + 'px');
  document.documentElement.style.setProperty('--fs-sm',    (11 * ratio) + 'px');
  document.documentElement.style.setProperty('--fs-xs',    (10 * ratio) + 'px');
  document.documentElement.style.setProperty('--fs-md',    (13.5 * ratio) + 'px');
  document.documentElement.style.setProperty('--fs-lg',    (16 * ratio) + 'px');
  document.documentElement.style.setProperty('--pad-card', (10 * ratio) + 'px');
  document.documentElement.style.setProperty('--gap-layout',(9 * ratio) + 'px');
  document.documentElement.style.setProperty('--side-w',   Math.round(280 * ratio) + 'px');
  document.documentElement.style.setProperty('--topbar-h', Math.round(48 * ratio) + 'px');
  document.documentElement.style.setProperty('--r-card',   Math.round(18 * ratio) + 'px');

  // 3) 힌트 업데이트
  const hint = document.getElementById('scaleVal');
  if(hint) hint.textContent = sessionState.userScale + '%  |  ' + vw + '×' + vh + ' (작업표시줄 제외)';

  document.body.style.overflow = 'hidden';
}

/* CSS 변수를 실제 선택자에 반영 (font-size 일괄 적용) */
function injectScaleStyle(){
  let el = document.getElementById('_scaleStyle');
  if(!el){ el=document.createElement('style'); el.id='_scaleStyle'; document.head.appendChild(el); }
  const r = sessionState.userScale/100;
  el.textContent = `

    .tb-logo         { font-size: ${Math.round(18*r)}px !important; }
    .tb-date         { font-size: ${Math.round(18*r)}px !important; }
    .tb-menu-google  { font-size: ${Math.round(11*r)}px !important; padding: ${Math.round(8*r)}px ${Math.round(10*r)}px ${Math.round(6*r)}px !important; }
    .tb-user-avatar-wrap { width: ${Math.round(26*r)}px !important; height: ${Math.round(26*r)}px !important; }
    .tb-btn          { width:${Math.round(34*r)}px !important; height:${Math.round(34*r)}px !important; font-size:${Math.round(14*r)}px !important; }
    .gc              { border-radius: ${Math.round(20*r)}px !important; }
    .ch              { padding: ${Math.round(11*r)}px ${Math.round(14*r)}px ${Math.round(9*r)}px !important; }
    .ch-icon         { font-size: ${Math.round(15*r)}px !important; }
    .ch-title        { font-size: ${Math.round(12.5*r)}px !important; }
    .nb              { font-size: ${Math.round(12*r)}px !important; padding: ${Math.round(3*r)}px ${Math.round(8*r)}px !important; border-radius:${Math.round(7*r)}px !important; }
    .cal-dow         { font-size: ${Math.round(10*r)}px !important; }
    .cday            { font-size: ${Math.round(12*r)}px !important; padding: ${Math.round(5*r)}px 2px !important; border-radius:${Math.round(7*r)}px !important; }
    .cev             { font-size: ${Math.round(11.5*r)}px !important; padding: ${Math.round(4*r)}px ${Math.round(8*r)}px !important; }
    .cev-time        { font-size: ${Math.round(10*r)}px !important; }
    .cal-add-btn     { font-size: ${Math.round(11*r)}px !important; padding: ${Math.round(6*r)}px !important; border-radius:${Math.round(9*r)}px !important; }
    .img-mock        { font-size: ${Math.round(13*r)}px !important; min-height:${Math.round(140*r)}px !important; }
    .cat-zone        { gap: ${Math.round(9*r)}px !important; padding: ${Math.round(10*r)}px ${Math.round(12*r)}px ${Math.round(10*r)}px ${Math.round(8*r)}px !important; }
    .cat-panel       { border-radius: ${Math.round(20*r)}px !important; }
    .cp-head         { padding: ${Math.round(12*r)}px ${Math.round(12*r)}px ${Math.round(8*r)}px !important; gap:${Math.round(8*r)}px !important; }
    .cp-icon         { width:${Math.round(34*r)}px !important; height:${Math.round(34*r)}px !important; font-size:${Math.round(17*r)}px !important; border-radius:${Math.round(10*r)}px !important; }
    .cp-name         { font-size: ${Math.round(13*r)}px !important; }
    .cp-sub          { font-size: ${Math.round(9.5*r)}px !important; }
    .item            { padding: ${Math.round(6*r)}px ${Math.round(8*r)}px !important; border-radius:${Math.round(10*r)}px !important; }
    .item-ico        { font-size: ${Math.round(13*r)}px !important; }
    .item-lbl        { font-size: ${Math.round(11.5*r)}px !important; }
    .item-tag        { font-size: ${Math.round(9.5*r)}px !important; padding: ${Math.round(2*r)}px ${Math.round(6*r)}px !important; }
    .cp-drop         { font-size: ${Math.round(10.5*r)}px !important; padding: ${Math.round(8*r)}px !important; border-radius:${Math.round(10*r)}px !important; }
    .cp-dbtn         { font-size: ${Math.round(10.5*r)}px !important; padding: ${Math.round(5*r)}px 0 !important; border-radius:${Math.round(8*r)}px !important; }
    .note-tag        { font-size: ${Math.round(11*r)}px !important; padding: ${Math.round(3*r)}px ${Math.round(8*r)}px !important; border-radius:999px !important; }
    .note-input      { font-size: ${Math.round(11.5*r)}px !important; }
    .note-add-btn    { width:${Math.round(22*r)}px !important; height:${Math.round(22*r)}px !important; font-size:${Math.round(14*r)}px !important; border-radius:${Math.round(7*r)}px !important; }
    .cp-note-area    { border-radius: ${Math.round(12*r)}px !important; margin: 0 ${Math.round(8*r)}px ${Math.round(8*r)}px !important; }
  `;
}

export function scaleScreen(){ applyLayoutScale(); injectScaleStyle(); }

/* 배율 적용 + UI 동기화 */
export function applyScale(val){
  sessionState.userScale = Math.max(70, Math.min(150, val));
  scaleScreen();
  const pct = (sessionState.userScale-70)/(150-70)*100;
  ['scaleSetupSlider','sfSlider'].forEach(id=>{
    const el=document.getElementById(id);
    if(el){ el.value=sessionState.userScale; el.style.setProperty('--pct', pct+'%'); }
  });
  const badge=document.getElementById('scaleSetupBadge'); if(badge) badge.textContent=sessionState.userScale+'%';
  const sfv=document.getElementById('sfVal');             if(sfv)   sfv.textContent=sessionState.userScale+'%';
  const tbsv=document.getElementById('tbScaleVal');        if(tbsv)  tbsv.textContent=sessionState.userScale+'%';
  const pvl=document.getElementById('previewLabel');      if(pvl)   pvl.textContent=sessionState.userScale+'%';
  const pw = 44 + (sessionState.userScale-70)/(150-70)*40;
  const ps=document.getElementById('previewScreen');
  if(ps){ ps.style.width=pw+'px'; ps.style.height=(pw*0.625)+'px'; }
  document.querySelectorAll('.scale-preset').forEach(el=>{
    const v=parseInt(el.textContent); el.classList.toggle('sel', v===sessionState.userScale);
  });
  const descs={
    70:['작게','더 많은 정보를 한 화면에 볼 수 있어요'],
    80:['약간 작게','정보 밀도를 높일 때 추천'],
    85:['조금 작게','WQHD 고밀도 작업에 최적'],
    90:['조금 작게','기본과 작게의 중간'],
    95:['거의 기본','기본보다 살짝 작아요'],
    100:['기본 크기','WQHD 환경 최적화 기본 배율'],
    105:['기본+','살짝 더 크게'],
    110:['조금 크게','글자 가독성 향상'],
    115:['조금 크게','눈이 편안해지는 크기'],
    120:['크게','명확한 가독성'],
    130:['크게','여유있는 레이아웃'],
    140:['매우 크게','텍스트 중심 작업 추천'],
    150:['최대 크기','시각 보조가 필요할 때'],
  };
  const desc=descs[sessionState.userScale]||['사용자 정의','직접 설정한 배율'];
  const pt=document.getElementById('previewTitle');  if(pt)  pt.textContent=desc[0];
  const ps2=document.getElementById('previewSub');   if(ps2) ps2.textContent=desc[1];
}

export function onSetupSliderInput(val){ applyScale(parseInt(val)); }
export function onSfSlider(val){ applyScale(parseInt(val)); }
export function adjustScale(delta){ applyScale(sessionState.userScale+delta); }
export function setScalePreset(val){ applyScale(val); }
export function toggleScaleFloater(){
  sessionState.sfOpen=!sessionState.sfOpen;
  const f=document.getElementById('scaleFloater');
  f.style.display=sessionState.sfOpen?'flex':'none';
  if(sessionState.sfOpen) applyScale(sessionState.userScale);
}

/* ── Setup 스텝 ── */
let setupStep = 0;
function updateSetup(){
  ['sp0','sp1','sp2'].forEach((id,i)=>{
    document.getElementById(id).classList.toggle('active', i===setupStep);
  });
  ['sd0','sd1','sd2'].forEach((id,i)=>{
    const el=document.getElementById(id);
    el.className='sdot '+(i<setupStep?'done':i===setupStep?'active':'')+ ' idle';
  });
  document.getElementById('btnBack').style.display = setupStep>0?'flex':'none';
  document.getElementById('btnNext').textContent = setupStep===2?'✨ 시작하기':'다음 →';
}
export function nextSetupStep(){
  if(setupStep<2){
    setupStep++; updateSetup();
    // Step 1 진입 시 기존 연결 상태 자동 확인
    if(setupStep === 1) checkSetupAuthStatus();
  }
  else { dashboardActions.launchDashboard(); }
}
export function prevSetupStep(){
  if(setupStep>0){ setupStep--; updateSetup(); }
}
export function selRes(el){ document.querySelectorAll('.res-card').forEach(e=>e.classList.remove('sel')); el.classList.add('sel'); }
export function selCat(el){ document.querySelectorAll('.cnum').forEach(e=>e.classList.remove('sel')); el.classList.add('sel'); }
/* reopenSetup → 초기 설정이 아닌 설정 모달 오픈 */
export function reopenSetup(){
  dashboardActions.openSettings();
}

/* ══════════════════════════════════════════════
   설정 모달 — 열기/닫기/탭/적용
══════════════════════════════════════════════ */

// 무지개 파스텔 7색 팔레트
export const RAINBOW_COLORS = [
  '#ffb3b3','#ffc998','#ffe08a','#a7f3c0','#93c5fd','#a5b4fc','#d8b4fe',
  '#ff8fab','#ffcba4','#fff3b0','#c7f2a4','#bfdbfe','#c7d2fe','#ede9fe',
  '#fda4af','#fdba74','#fde68a','#6ee7b7','#60a5fa','#818cf8','#c4b5fd',
];
