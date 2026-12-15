// Only return the percentage and its short, visible reset notice from the free usage panel.
(() => {
  if (location.protocol !== 'https:' || !/^(www\.)?muse\.ai$/.test(location.hostname)) return null;
  const panels = document.querySelectorAll('[role="dialog"],dialog[open],[aria-modal=true],[aria-label="Settings" i],[aria-label="설정"],[data-testid*="settings" i],[role="tabpanel"][aria-label="일반"],[role="tabpanel"][aria-label="General" i]');
  const excluded='textarea,[contenteditable=true],[role=log],[role=feed],[data-message-id],[aria-hidden=true]';
  const results = new Map();
  function resetNotice(text){
    return text.split(/[\r\n]+/).map(line=>line.trim()).find(line=>
      line.length<=110 && /재설정|초기화|갱신|reset|refresh/i.test(line) &&
      /[0-9]|내일|오늘|tomorrow|today/i.test(line.replace(/\d+(\.\d+)?\s*%/g,'')) && !/[@<>]/.test(line))||'';
  }
  function used(text){
    if(!/(주간|weekly)/i.test(text)||/남음|남았|잔여|remaining|\bleft\b|추가\s*토큰\s*\d+\s*%/i.test(text))return;
    const matches=[...text.matchAll(/(?:^|[^0-9.,-])(\d{1,3}(?:\.\d+)?)\s*%/g)];
    if(matches.length!==1||!/%\s*(?:사용|used|consumed)|(?:사용량|사용률|사용함|사용한 양|usage|used|consumed)\s*[:：]?\s*\d+(?:\.\d+)?\s*%/i.test(text))return;
    const n=Number(matches[0][1]);
    if(n<=100)results.set(n,resetNotice(text)||results.get(n)||'');
  }
  // Some layouts expose usage as an accessible indicator outside the settings dialog.
  // Never search message bodies. Accept an explicit weekly used percentage only.
  const indicators='[role="progressbar"],meter,[data-testid*="usage" i],[aria-label*="주간"],[aria-label*="weekly" i]';
  for(const node of document.querySelectorAll(indicators)){
    if(!node.getClientRects().length||node.closest(excluded+',article,[role=article]'))continue;
    if(!node.closest('header,nav,aside,[role=banner],[role=navigation],[role=dialog],dialog,[data-testid*="usage" i]'))continue;
    const label=[node.getAttribute('aria-label'),node.getAttribute('aria-valuetext')].filter(Boolean).join(' ');
    const text=label.includes('%')?label:label+' '+(node.childElementCount<=2?node.innerText||'':'');
    if(text.length<=180)used(text);
  }
  for (const panel of panels) {
    if (!panel.getClientRects().length || panel.closest(excluded)) continue;
    for (const title of panel.querySelectorAll('h1,h2,h3,h4,h5,h6,label,span,div,strong,p,[role="heading"]')) {
      if (title.childElementCount>1 || !title.getClientRects().length || title.closest(excluded) ||
          !/^((주간\s*)?사용(량|률|\s*한도)|(Weekly )?Usage( limits)?)$/i.test(title.textContent.trim())) continue;
      let box=title.parentElement;
      for(let i=0;i<8&&box&&panel.contains(box);i++,box=box.parentElement){
        if(box.querySelector('textarea,[contenteditable=true],[role=log],[role=feed],[data-message-id]')) break;
        const text=box.innerText;
        if(!text||text.length>1400)break;
        if(!/(주간|weekly)/i.test(text)||!/(무료|free)/i.test(text))continue;
        if(!text.includes('%'))continue;
        used(text);
        break;
      }
    }
  }
  return results.size===1?[...results.entries()][0]:null;
})()
