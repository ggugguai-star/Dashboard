/* Only unpack document text parts, in memory. Never follow external relationships. */
const totalLimit = 32 * 1024 * 1024;
const partLimit = 12 * 1024 * 1024;
const unsafe = '압축 문서가 손상됐거나 지원하지 않는 형식입니다.';
const tooLarge = '압축 해제 용량을 초과했습니다. 개별 항목 12MB, 전체 32MB까지 지원합니다.';
export class FileProblem extends Error {}
export function requireFile(condition, message = unsafe) {
  if (!condition) throw new FileProblem(message);
}
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const utf8 = new TextDecoder('utf-8',{fatal:true});

async function inflate(data, max) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const parts = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    requireFile(size <= max, tooLarge);
    parts.push(chunk);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

const crcTable = Uint32Array.from({length:256}, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});
function crc32(data) {
  let n = -1;
  for (const byte of data) n = crcTable[(n ^ byte) & 255] ^ (n >>> 8);
  return ~n >>> 0;
}

export async function xmlParts(bytes, keep) {
  const view = viewOf(bytes);
  const u16 = pos => view.getUint16(pos,true), u32 = pos => view.getUint32(pos,true);
  requireFile(bytes.length >= 22 && u32(0) === 0x04034b50,
    '올바른 문서인지 확인하세요. 암호가 있는 문서는 먼저 암호를 해제하세요.');
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end+20) !== bytes.length)) end--;
  requireFile(end >= min && !u32(end+4));
  const count = u16(end+10);
  let pos = u32(end+16), total = 0;
  requireFile(count > 0 && count <= 2048 && count === u16(end+8) && pos + u32(end+12) === end);
  const parts = Object.create(null);
  const seen = new Set();
  for (let i = 0; i < count; i++) {
    requireFile(pos+46 <= end && u32(pos) === 0x02014b50);
    const method = u16(pos+10), crc = u32(pos+16), packed = u32(pos+20), size = u32(pos+24);
    const nameSize = u16(pos+28), local = u32(pos+42);
    requireFile(!(u16(pos+8) & 1), '암호가 있는 파일은 읽을 수 없습니다.');
    requireFile(nameSize <= 1024 && local+30 <= pos && u32(local) === 0x04034b50);
    const name = utf8.decode(bytes.subarray(pos+46, pos+46+nameSize));
    pos += 46 + nameSize + u16(pos+30) + u16(pos+32);
    total += size;
    requireFile(total <= totalLimit, tooLarge);
    requireFile(!seen.has(name.toLowerCase()) && !/(?:^\/|\\|\0|(?:^|\/)\.\.(?:\/|$))/.test(name));
    seen.add(name.toLowerCase());
    if (!keep.test(name)) continue;
    requireFile(size <= partLimit, tooLarge);
    requireFile((method === 0 || method === 8) && method === u16(local+8) && !(u16(local+6)&1));
    requireFile(utf8.decode(bytes.subarray(local+30, local+30+u16(local+26))) === name);
    const start = local+30+u16(local+26)+u16(local+28);
    requireFile(start+packed <= u32(end+16));
    const compressed = bytes.subarray(start, start+packed);
    const content = method === 0 ? compressed : await inflate(compressed, size);
    requireFile(content.length === size && crc32(content) === crc);
    const xml = utf8.decode(content);
    requireFile(!/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml), '외부 XML 선언이 있는 파일은 지원하지 않습니다.');
    requireFile(!/<(?:[\w-]+:)?encryption-data\b/i.test(xml), '암호가 있는 파일은 읽을 수 없습니다.');
    parts[name] = {type:2,name,content};
  }
  requireFile(pos === end);
  return parts;
}

export function readWordXml(part) {
  const xml = new DOMParser().parseFromString(utf8.decode(part.content), 'application/xml');
  requireFile(xml.getElementsByTagName('parsererror').length === 0);
  const output = [];
  function walk(node, depth, inText) {
    requireFile(depth < 128);
    if (node.nodeType === 3 || node.nodeType === 4) {
      if (inText) output.push(node.nodeValue);
      return;
    }
    const tag = node.localName;
    if (['del','moveFrom','instrText','fallback','Fallback','memo','comment'].includes(tag)) return;
    if (tag === 'tab') output.push('\t');
    if (['br','cr','lineBreak'].includes(tag)) output.push('\n');
    for (let child=node.firstChild; child; child=child.nextSibling) walk(child,depth+1,tag === 't');
    if (tag === 'p') output.push('\n');
  }
  walk(xml.documentElement,0,false);
  return output.join('').replace(/\n{3,}/g,'\n\n').trim();
}

export function readCompound(bytes, CFB) {
  requireFile(bytes.length >= 512 && [208,207,17,224,161,177,26,225].every((n,i)=>bytes[i]===n),
    'HWP 5.0 또는 XLS 형식인지 확인하세요.');
  const archive = CFB.read(bytes, {type:'array'});
  requireFile(!CFB.find(archive,'/EncryptedPackage') && !CFB.find(archive,'/EncryptionInfo'),
    '암호를 해제한 문서만 읽을 수 있습니다.');
  return archive;
}

function paragraph(bytes) {
  requireFile(bytes.length%2 === 0);
  const data = viewOf(bytes);
  const out = [];
  // HWP 5 paragraph text includes 8-word inline and extended control sequences.
  for (let i=0; i<bytes.length; i+=2) {
    const code = data.getUint16(i,true);
    if (code > 31) out.push(String.fromCharCode(code));
    else if (code===10 || code===13) out.push('\n');
    else if (code===24) out.push('-');
    else if (code===30 || code===31) out.push(' ');
    else if (code>0 && code<24) {
      if (code===9) out.push('\t');
      i+=14;
      requireFile(i < bytes.length);
    }
  }
  return out.join('').trim();
}

export async function hwpText(bytes, CFB, maxChars) {
  const doc = readCompound(bytes,CFB);
  const header = CFB.find(doc,'/FileHeader')?.content;
  requireFile(header?.length >= 40 && utf8.decode(header.subarray(0,17)) === 'HWP Document File'
    && header[35] === 5, '한글 HWP 5 형식만 지원합니다. HWPX로 저장한 뒤 다시 시도하세요.');
  const flags = viewOf(header).getUint32(36,true);
  requireFile(!(flags & (2|4|16|256|1024)), '암호, 배포용 또는 보호 설정이 있는 HWP는 읽을 수 없습니다.');
  const paths = doc.FullPaths.filter(p=>/\/BodyText\/Section\d+$/i.test(p)).sort(numberOrder);
  requireFile(paths.length>0 && paths.length <= 256, '한글 본문을 찾지 못했거나 구역이 256개를 넘었습니다.');
  let total = 0, chars = 0;
  const lines = [];
  for (const path of paths) {
    const source = CFB.find(doc,path)?.content;
    requireFile(source?.length);
    const data = flags & 1 ? await inflate(source, Math.min(partLimit,totalLimit-total)) : source;
    total += data.length;
    requireFile(total <= totalLimit && data.length <= partLimit, tooLarge);
    const v = viewOf(data);
    for (let offset=0; offset<data.length;) {
      const rec = v.getUint32(offset,true); offset += 4;
      let size = rec >>> 20;
      if (size === 4095) { size = v.getUint32(offset,true); offset += 4; }
      requireFile(offset + size <= data.length);
      if ((rec & 1023) === 67) {
        requireFile(size <= (maxChars+1)*2, '한글 문단이 너무 깁니다.');
        const text = paragraph(data.subarray(offset,offset+size));
        chars += text.length;
        requireFile(chars <= maxChars, '한글 문서가 너무 깁니다. 나눠서 열어 주세요.');
        if (text) lines.push(text);
      }
      offset+=size;
    }
  }
  return lines.join('\n');
}

export const numberOrder = (a,b) => a.localeCompare(b,'en',{numeric:true});
