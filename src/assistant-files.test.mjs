import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import JSZip from 'jszip';
import {DOMParser} from '@xmldom/xmldom';
import * as X from 'xlsx/xlsx.mjs';
import {readAssistantFile} from './js/assistant-files.js';

globalThis.DOMParser ??= DOMParser;
const file = (suffix,data)=>readAssistantFile(new File([data],'합성 자료.'+suffix));
const archive = async entries=>{
  const zip = new JSZip();
  for (const [name,data] of Object.entries(entries)) zip.file(name,data);
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
};
const section = s=>'<hp:sec xmlns:hp="urn:hwp"><hp:p><hp:run><hp:t>'+s+'</hp:t></hp:run></hp:p></hp:sec>';

test('HWPX 본문 순서, 줄바꿈, 표, 엔티티와 미리보기 제외',async()=>{
  const zip = await archive({'Contents/section10.xml':section('마지막'),
    'Contents/section2.xml':section('두 번째'),'Contents/section0.xml':section('처음 &amp; 시작<hp:lineBreak/>둘째 줄'),
    'Preview/PrvText.txt':'미리보기 제외','Contents/section3.xml':section('표<hp:tbl><hp:tr><hp:tc><hp:p><hp:run><hp:t>셀</hp:t></hp:run></hp:p></hp:tc></hp:tr></hp:tbl>')});
  assert.equal((await file('HWPX',zip)).text,'처음 & 시작\n둘째 줄\n\n두 번째\n\n표셀\n\n마지막');
});
test('DOCX 본문과 변경 추적 삭제분 분리',async()=>{
  const zip=await archive({'word/document.xml':'<w:document xmlns:w="urn:word"><w:p><w:r><w:t>검토</w:t><w:tab/><w:t>자료</w:t></w:r><w:del><w:t>삭제</w:t></w:del></w:p></w:document>'});
  assert.equal((await file('docx',zip)).text,'검토\t자료');
});
test('손상된 ZIP, 외부 XML, 과대 압축 크기, 암호 보호 거절',async()=>{
  const zip=await archive({'Contents/section0.xml':section('테스트')});
  const z=Buffer.from(zip), central=z.lastIndexOf(Buffer.from([80,75,1,2]));
  await assert.rejects(file('hwpx',z.subarray(0,40)),/압축/);
  await assert.rejects(file('hwpx',await archive({'Contents/section0.xml':'<!DOCTYPE blocked>'+section('거절')})),/XML/);
  z.writeUInt32LE(1,central+24);
  await assert.rejects(file('hwpx',z),/압축/);
  z.writeUInt32LE(99_000_000,central+24);
  await assert.rejects(file('hwpx',z),/압축/);
  z.writeUInt16LE(1,central+8);
  await assert.rejects(file('hwpx',z),/암호/);
});

function hwp(flags) {
  const c=X.CFB.utils.cfb_new();
  const head=Buffer.alloc(256);
  head.write('HWP Document File'); head[35]=5; head.writeUInt32LE(flags,36);
  X.CFB.utils.cfb_add(c,'FileHeader',head);
  const data=Buffer.from('검증\t1234567한글\r','utf16le');
  const header=Buffer.alloc(4); header.writeUInt32LE(67+(data.length<<20));
  const record=Buffer.concat([header,data]);
  X.CFB.utils.cfb_add(c,'BodyText/Section0',flags&1?deflateRawSync(record):record);
  return X.CFB.write(c,{type:'buffer'});
}
test('HWP 5 일반 및 압축 본문과 암호·배포용 거절',async()=>{
  for(const n of [0,1]) assert.equal((await file('hwp',hwp(n))).text,'검증\t한글');
  for(const n of [2,4,16,256,1024]) await assert.rejects(file('hwp',hwp(n)),/보호/);
});

for(const ext of ['xlsx','xls']) test(ext+' 표시 시트별 숫자 집계, 중복 행, 누락, 숨김 시트 제외',async()=>{
  const wb=X.utils.book_new();
  for (const [name,rows] of [['첫째',[['품목','수량'],['펜',5],['펜',5],['종이']]],['둘째',[['단가'],[7]]],['숨김',[['숨은정보']]],['매우숨김',[['다른정보']]]]) {
    X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet(rows),name);
  }
  X.utils.book_set_sheet_visibility(wb,'숨김',1);
  X.utils.book_set_sheet_visibility(wb,'매우숨김',2);
  const result=await file(ext,X.write(wb,{type:'buffer',bookType:ext,compression:true}));
  assert.match(result.stats,/빈칸 1개 · 중복 행 1개/);
  assert.match(result.stats,/B4/);
  assert.match(result.stats,/합계 10 · 평균 5/);
  assert.match(result.stats,/합계 7/);
  assert.doesNotMatch(result.text,/숨김|정보/);
});
test('표 사용 범위 제한과 CSV/TSV 열 분리',async()=>{
  const zip=await archive({'[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    'xl/workbook.xml':'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="검사" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/worksheets/sheet1.xml':'<worksheet><dimension ref="A1:XFD1048576"/><sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData></worksheet>'});
  await assert.rejects(file('xlsx',zip),/사용 범위/);
  for (const sep of [',','\t']) assert.match((await file(sep===','?'csv':'tsv','이름'+sep+'수\n예제'+sep+'12')).stats,/합계 12/);
});

function pdf(body) {
  const ops = body ? 'BT /F1 12 Tf 10 20 Td (DEMO 432) Tj ET' : '';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 80] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+ops.length+' >>\nstream\n'+ops+'\nendstream'];
  let buf='%PDF-1.4\n',xref='xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((s,i)=>{
    xref+=String(buf.length).padStart(10,'0')+' 00000 n \n';
    buf+=(i+1)+' 0 obj\n'+s+'\nendobj\n';
  });
  return buf+xref+'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+buf.length+'\n%%EOF';
}
test('로컬 PDF 텍스트 판독과 글자 없는 페이지 안내',async()=>{
  assert.match((await file('pdf',pdf(true))).text,/DEMO 432/);
  await assert.rejects(file('pdf',pdf(false)),/문자 인식/);
});
test('본문·용량 제한과 비텍스트 파일 거절',async()=>{
  assert.equal((await file('txt','한글\r\n메모')).text,'한글\n메모');
  assert.equal((await file('md','# 문서')).name,'합성 자료.md');
  await assert.rejects(file('md','가'.repeat(120001)),/12만/);
  await assert.rejects(file('txt',' '),/본문/);
  await assert.rejects(file('jpg','사진이 아닙니다.'),/이미지/);
  await assert.rejects(file('exe','임의 파일'),/지원/);
  await assert.rejects(readAssistantFile({name:'과대.txt',size:10*1024*1024+1,arrayBuffer(){assert.fail()}}),/10MB/);
});
test('브라우저가 없을 때 원본 첨부 차단, 과대 이미지 디코딩 전 거절',async()=>{
  const data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==';
  await assert.rejects(file('PNG',Buffer.from(data,'base64')),/위치 정보/);
  const big=Buffer.from(data,'base64');
  big.writeUInt32BE(8000,16);
  big.writeUInt32BE(8000,20);
  await assert.rejects(file('png',big),/픽셀/);
});
test('합성 JPEG의 EXIF GPS 제거 및 PNG·WebP 재인코딩, 인코더 실패 시 원본 전송 차단',async t=>{
  // Use the native canvas installed with PDF.js as a browser API adapter.
  const {createCanvas,loadImage}=await import('@napi-rs/canvas');
  const source=createCanvas(14,39);
  const paint=source.getContext('2d');
  paint.fillStyle='red';
  paint.fillRect(0,0,14,39);
  const jpeg=source.toBuffer('image/jpeg');
  // EXIF/TIFF GPS IFD with a synthetic latitude of 12°34′56″ N.
  const gps=Buffer.from('45786966000049492a0008000000010025880400010000001a00000000000000'+
    '020001000200020000004e00000002000500030000003800000000000000'+
    '0c0000000100000022000000010000003800000001000000','hex');
  const photo=Buffer.concat([jpeg.subarray(0,2),Buffer.from([255,225,0,gps.length+2]),gps,jpeg.subarray(2)]);
  let closed=0,broken=false;
  t.after(()=>{delete globalThis.document;delete globalThis.createImageBitmap;});
  globalThis.document={createElement(){
    const canvas=createCanvas(1,1);
    if(broken)canvas.toBlob=done=>done(null);
    return canvas;
  }};
  globalThis.createImageBitmap=async blob=>{
    const image=await loadImage(Buffer.from(await blob.arrayBuffer()));
    image.close=()=>{closed++;};
    return image;
  };
  for (const ext of ['jpeg','png','webp']) {
    const marker=Buffer.from('SYNTHETIC-PRIVATE-GPS');
    const input=ext==='jpeg'?photo:Buffer.concat([source.toBuffer('image/'+ext),marker]);
    const result=await file(ext,input);
    const out=Buffer.from(result.image.data,'base64');
    assert.equal(result.image.mimeType,'image/'+ext);
    assert.equal(result.stats,'14 × 39 px');
    assert.ok(!out.includes(marker) && !out.includes(gps) && !out.includes('Exif'));
    const rendered=await loadImage(out);
    const check=createCanvas(14,39).getContext('2d');
    check.drawImage(rendered,0,0);
    assert.ok(check.getImageData(1,1,1,1).data[0]>230);
  }
  broken=true;
  await assert.rejects(file('jpg',photo),/위치 정보/);
  assert.equal(closed,4);
});
test('시트의 숨김 행과 숨김 열 제외',async()=>{
  const wb=X.utils.book_new();
  const ws=X.utils.aoa_to_sheet([['이름','숨긴 열'],['예제','제외'],['숨긴 행','제외']]);
  ws['!cols']=[{},{hidden:true}];
  ws['!rows']=[{},{},{hidden:true}];
  X.utils.book_append_sheet(wb,ws,'시트');
  const result=await file('xlsx',X.write(wb,{type:'buffer',bookType:'xlsx',cellStyles:true}));
  assert.match(result.text,/예제/);
  assert.doesNotMatch(result.text,/숨긴|제외/);
});
