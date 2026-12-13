import { FileProblem, requireFile, xmlParts, readWordXml, readCompound, hwpText, numberOrder } from './assistant-container.js';

const maxBytes = 10 * 1024 * 1024;
const maxChars = 120000;
const cellLimit = 50000;
const tooLong = '본문이 12만 자를 넘습니다. 필요한 부분을 나누어 첨부하세요.';
const fileLimit = '파일 한 개당 최대 10MB까지 읽을 수 있습니다.';
const imageTypes = new Map([['png','image/png'],['jpeg','image/jpeg'],['jpg','image/jpeg'],['webp','image/webp']]);

function decode(bytes) {
  const bom = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  let text;
  try { text = new TextDecoder(bom,{fatal:true}).decode(bytes); }
  catch { text = new TextDecoder('euc-kr',{fatal:true}).decode(bytes); }
  requireFile(!/[\x00-\x08\x0e-\x1f]/.test(text), '텍스트 파일의 인코딩을 확인하세요.');
  requireFile(text.length <= maxChars, tooLong);
  return text.replace(/\r\n?/g,'\n');
}

// Reject oversized frames before allocating a decoded bitmap.
function imageSize(bytes, mimeType) {
  const invalid='이미지 형식과 파일 확장자가 다르거나 손상됐습니다.';
  requireFile(bytes.length>=30,invalid);
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const sig=String.fromCharCode(...bytes.subarray(0,16));
  if (mimeType==='image/png' && sig.startsWith('\x89PNG\r\n\x1a\n') && sig.endsWith('IHDR')) {
    return [v.getUint32(16),v.getUint32(20)];
  }
  if (mimeType==='image/webp' && /^RIFF[\s\S]{4}WEBP/.test(sig)) {
    if (sig.endsWith('VP8X')) return [1+(v.getUint32(24,true)&0xffffff),1+(v.getUint32(26,true)>>>8)];
    if (sig.endsWith('VP8L') && bytes[20]===47) {
      const bits=v.getUint32(21,true);
      return [1+(bits&16383),1+((bits>>>14)&16383)];
    }
    if (sig.endsWith('VP8 ')) return [v.getUint16(26,true)&16383,v.getUint16(28,true)&16383];
  }
  if (mimeType==='image/jpeg' && sig.startsWith('\xff\xd8\xff')) {
    for (let at=2; at+9<=bytes.length && bytes[at]===255;) {
      while (bytes[at]===255) at++;
      const tag=bytes[at++];
      if ([192,193,194].includes(tag)) return [v.getUint16(at+5),v.getUint16(at+3)];
      const size=v.getUint16(at);
      requireFile(size>=2 && tag!==218 && tag!==217,invalid);
      at+=size;
    }
  }
  throw new FileProblem(invalid);
}

async function imageFile(name, bytes, mimeType) {
  const [w,h]=imageSize(bytes,mimeType);
  const limit='이미지를 3,200만 픽셀 이하로 줄여 주세요.';
  requireFile(w && h && w*h<=32000000,limit);
  const unavailable='이미지의 위치 정보 등을 제거하지 못해 첨부하지 않았습니다. 화면 캡처로 다시 시도하세요.';
  requireFile(typeof document!=='undefined' && typeof createImageBitmap==='function',unavailable);
  const canvas=document.createElement('canvas');
  let bitmap;
  try {
    // Only pixels cross this boundary. Never fall back to the source file, even on an encoder failure.
    bitmap=await createImageBitmap(new Blob([bytes],{type:mimeType}),{imageOrientation:'from-image'});
    const {width,height}=bitmap;
    requireFile(width && height && width*height<=32000000,limit);
    canvas.width=width;
    canvas.height=height;
    const context=canvas.getContext('2d');
    requireFile(context && typeof canvas.toBlob==='function',unavailable);
    context.drawImage(bitmap,0,0);
    const encoded=await new Promise(resolve=>canvas.toBlob(resolve,mimeType,0.94));
    requireFile(encoded?.size>0 && (encoded.type===mimeType || encoded.type==='image/png'),unavailable);
    requireFile(encoded.size<=maxBytes,'위치 정보를 제거한 이미지가 10MB를 넘습니다. 크기를 줄여 주세요.');
    const clean=new Uint8Array(await encoded.arrayBuffer());
    let binary='';
    for (let i=0; i<clean.length; i+=16384) binary+=String.fromCharCode(...clean.subarray(i,i+16384));
    return {name,text:'',image:{mimeType:encoded.type,data:btoa(binary)},stats:width+' × '+height+' px'};
  } catch (error) {
    if (error instanceof FileProblem) throw error;
    throw new FileProblem(unavailable);
  } finally {
    bitmap?.close();
    canvas.width=canvas.height=0;
  }
}

async function pdfText(bytes) {
  requireFile(new TextDecoder().decode(bytes.subarray(0,1024)).includes('%PDF-'), 'PDF 형식을 확인하세요.');
  const pdf = await import('../vendor/pdf.min.mjs');
  const asset = path => new URL('../vendor/'+path,import.meta.url).href;
  pdf.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.mjs');
  const task = pdf.getDocument({data:bytes, disableAutoFetch:true, disableStream:true, disableFontFace:true,
    useWasm:false, enableXfa:false, disableWorkerRendering:true, maxImageSize:0, verbosity:0,
    cMapUrl:asset('cmaps/'), cMapPacked:true, standardFontDataUrl:asset('standard_fonts/')});
  try {
    const doc = await task.promise;
    requireFile(doc.numPages <= 100, 'PDF는 파일당 100쪽까지 읽을 수 있습니다.');
    const parts = [];
    let chars=0, blank=0;
    for (let i=1; i<=doc.numPages; i++) {
      const page = await doc.getPage(i);
      const {items} = await page.getTextContent();
      const text = items.map(item=>(item.str || '')+(item.hasEOL?'\n':'')).join('').trim();
      page.cleanup();
      if (!text) { blank++; continue; }
      chars += text.length;
      requireFile(chars <= maxChars,tooLong);
      parts.push('['+i+'쪽]\n'+text);
    }
    requireFile(parts.length,'PDF에서 텍스트를 찾지 못했습니다. 스캔한 문서는 문자 인식 후 첨부하세요.');
    const stats = 'PDF '+doc.numPages+'쪽'+(blank ? ' · 읽을 글자가 없는 '+blank+'쪽 제외' : '');
    return {text:parts.join('\n\n'),stats};
  } finally {
    await task.destroy();
  }
}

function csvQuote(value) {
  return /[,"\n\r]/.test(value) ? '"'+value.replaceAll('"','""')+'"' : value;
}
function numericCell(cell) {
  if (!cell || !['n','s','str'].includes(cell.t)) return null;
  const value = String(cell.v ?? '').trim();
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return null;
  const n = Number(value.replaceAll(',',''));
  return Number.isFinite(n) ? n : null;
}

function sheetText(sheet, name, utils, budget) {
  const range = utils.decode_range(sheet['!ref']);
  const width = range.e.c-range.s.c+1, height=range.e.r-range.s.r+1;
  requireFile(width>0 && width<=512 && height>0 && (budget.cells += width*height) <= cellLimit,
    '표의 사용 범위를 줄여 주세요. 시트당 512열, 문서 전체 5만 셀까지 읽을 수 있습니다.');
  const cols = Array.from({length:width},(_,i)=>range.s.c+i).filter(c=>!sheet['!cols']?.[c]?.hidden);
  if (!cols.length) return null;
  const stats = cols.map(()=>({n:0,sum:0}));
  const rows = [], seen = new Map(), repeated = [], missing = [];
  let blanks = 0, duplicates = 0, header;
  for (let r=range.s.r; r<=range.e.r; r++) {
    if (sheet['!rows']?.[r]?.hidden) continue;
    const cells = cols.map(c=>sheet[utils.encode_cell({c,r})]);
    const values = cells.map(cell=>String(cell?.w ?? cell?.v ?? '').trim());
    const line = values.map(csvQuote).join(',');
    budget.chars += line.length+1;
    requireFile(budget.chars <= maxChars,tooLong);
    rows.push(line);
    if (rows.length===1 && values.every((v,i)=>!v || numericCell(cells[i])===null)) {
      header = values;
      continue;
    }
    if (values.some(Boolean)) {
      if (seen.has(line)) {
        duplicates++;
        if (repeated.length<8) repeated.push(seen.get(line)+'행과 '+(r+1)+'행');
      } else seen.set(line,r+1);
    }
    values.forEach((v,i)=>{
      if (!v) {
        blanks++;
        if (missing.length<8) missing.push(utils.encode_cell({c:cols[i],r}));
        return;
      }
      const n=numericCell(cells[i]);
      if (n!==null) { stats[i].n++; stats[i].sum+=n; }
    });
  }
  if (!rows.length || (!seen.size && !header?.some(Boolean))) return null;
  const summary = '['+name+'] '+(rows.length-(header?1:0))+'개 데이터 행 · 빈칸 '+blanks+'개 · 중복 행 '+duplicates+'개';
  const numbers = stats.flatMap(({n,sum},i)=>{
    if (!n || !Number.isFinite(sum)) return [];
    const label=header?.[i] || utils.encode_col(cols[i])+'열';
    return [label+' · 숫자 '+n+'개 · 합계 '+Number(sum.toPrecision(14))+' · 평균 '+Number((sum/n).toPrecision(10))];
  });
  const profile = [summary,blanks && '빈칸 예시 '+missing.join(', '),
    duplicates && '중복 예시 '+repeated.join(', '),...numbers].filter(Boolean).join('\n');
  return {summary:profile,text:[profile,...rows].join('\n')};
}

async function spreadsheet(bytes, ext) {
  const xlsx = await import('../vendor/xlsx.mjs');
  const opts = {cellStyles:true, cellDates:true, cellFormula:false, cellHTML:false, bookVBA:false};
  let book;
  if (ext==='xlsx') {
    const files=await xmlParts(bytes,/^(?:\[Content_Types\]\.xml|_rels\/\.rels|xl\/.*\.(?:xml|rels))$/i);
    requireFile(files['xl/workbook.xml'] && files['[Content_Types].xml'],'올바른 XLSX 파일을 선택하세요.');
    book = xlsx.parse_zip({files},opts);
  } else if (ext==='xls') {
    book = xlsx.parse_xlscfb(readCompound(bytes,xlsx.CFB),opts);
  } else {
    book = xlsx.read(decode(bytes),{type:'string',raw:true,cellFormula:false,FS:ext==='tsv'?'\t':','});
  }
  const budget = {cells:0,chars:0};
  const pages = [];
  book.SheetNames.forEach((name,i)=>{
    if (book.Workbook?.Sheets?.[i]?.Hidden) return;
    const sheet = book.Sheets[name];
    if (!sheet?.['!ref']) return;
    const result = sheetText(sheet,name,xlsx.utils,budget);
    if (result) pages.push(result);
  });
  requireFile(pages.length,'표시된 시트에서 읽을 데이터를 찾지 못했습니다.');
  return {text:pages.map(p=>p.text).join('\n\n'), stats:pages.map(p=>p.summary).join('\n')};
}

async function readBody(bytes,ext) {
  switch (ext) {
    case 'txt': case 'md': return {text:decode(bytes)};
    case 'xlsx': case 'xls': case 'csv': case 'tsv': return spreadsheet(bytes,ext);
    case 'pdf': return pdfText(bytes);
    case 'hwp': {
      const {CFB} = await import('../vendor/xlsx.mjs');
      return {text:await hwpText(bytes,CFB,maxChars)};
    }
    case 'docx': case 'hwpx': {
      const target = ext==='docx' ? /^word\/document\.xml$/i : /^Contents\/section\d+\.xml$/i;
      const files=await xmlParts(bytes,/^(?:META-INF\/manifest\.xml|Contents\/section\d+\.xml|word\/document\.xml)$/i);
      const keys=Object.keys(files).filter(k=>target.test(k)).sort(numberOrder);
      requireFile(keys.length>0 && keys.length<=256, '본문이 없거나 본문 구역이 너무 많습니다.');
      const sections = keys.map(k=>readWordXml(files[k]));
      return {text:sections.join('\n\n')};
    }
    default: throw new FileProblem('HWP, HWPX, DOCX, XLSX, XLS, CSV, TSV, PDF, TXT, MD, PNG, JPEG, WebP 파일만 지원합니다.');
  }
}

/** Local-only extraction. No URL or path input, no remote requests or filesystem writes. */
export async function readAssistantFile(file) {
  const name = file?.name || '';
  requireFile(name && typeof file.arrayBuffer==='function','읽을 파일을 선택하세요.');
  requireFile(file.size > 0,'비어 있는 파일입니다.');
  requireFile(file.size <= maxBytes,fileLimit);
  const ext = name.split('.').pop().toLowerCase();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    requireFile(bytes.length===file.size && bytes.length<=maxBytes,fileLimit);
    if (imageTypes.has(ext)) return await imageFile(name,bytes,imageTypes.get(ext));
    const result = await readBody(bytes,ext);
    const text = result.text.trim();
    requireFile(text.length>0,'읽을 본문이 없습니다. 문서에 텍스트가 있는지 확인하세요.');
    requireFile(text.length<=maxChars,tooLong);
    return {name,...result,text};
  } catch (error) {
    if (error instanceof FileProblem) throw error;
    if (/password|encrypted|암호/i.test(error?.name+' '+error?.message)) throw new FileProblem('암호를 먼저 해제한 후 파일을 첨부하세요.');
    throw new FileProblem('파일을 읽지 못했습니다. 형식, 손상 여부와 암호 설정을 확인하세요.');
  }
}
