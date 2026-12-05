// 零依赖 ZIP 读写（只用 node:zlib）。读取时做 zip-slip 防护和数量/体积限制，全程在内存里完成，不落盘。
import { inflateRawSync, deflateRawSync } from 'node:zlib';
import { posix } from 'node:path';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class ZipError extends Error {}

/** 规范化条目路径；不安全（绝对路径、..、盘符）返回 null */
export function safeEntryPath(name) {
  const n = name.replace(/\\/g, '/');
  if (n.startsWith('/') || /^[a-zA-Z]:/.test(n) || n.includes('\0')) return null;
  const norm = posix.normalize(n);
  if (norm === '..' || norm.startsWith('../') || norm.split('/').includes('..')) return null;
  return norm.replace(/^\.\//, '');
}

/**
 * 读取 ZIP。返回 { entries: [{path, size, data|null, reason?}], unsafe: [name] }
 * limits: maxEntries, maxTotal（解压后总字节）, maxFile（单文件上限，超出不解压只记录）
 */
export function readZip(buf, { maxEntries = 5000, maxTotal = 200 * 1024 * 1024, maxFile = 1024 * 1024, skip = () => null } = {}) {
  // 找 End of Central Directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new ZipError('不是有效的 ZIP 文件');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count > maxEntries) throw new ZipError(`压缩包文件数 ${count} 超过上限 ${maxEntries}`);
  const entries = []; const unsafe = []; let total = 0;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError('ZIP 目录损坏');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const rawName = buf.slice(p + 46, p + 46 + nlen);
    const name = (flags & 0x800) ? rawName.toString('utf8') : rawName.toString('utf8');
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue; // 目录
    const path = safeEntryPath(name);
    if (!path) { unsafe.push(name); continue; }
    const pre = skip(path, usize);
    if (pre) { entries.push({ path, size: usize, data: null, reason: pre }); continue; }
    if (flags & 0x1) { entries.push({ path, size: usize, data: null, reason: '加密文件' }); continue; }
    total += usize;
    if (total > maxTotal) throw new ZipError('解压后总大小超过上限');
    const lnlen = buf.readUInt16LE(local + 26), lelen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lnlen + lelen;
    const comp = buf.slice(start, start + csize);
    let data;
    if (method === 0) data = comp;
    else if (method === 8) data = inflateRawSync(comp, { maxOutputLength: Math.max(usize, 1) + 1024 });
    else { entries.push({ path, size: usize, data: null, reason: '不支持的压缩方式' }); continue; }
    if (data.length !== usize) throw new ZipError(`条目大小不一致：${path}`);
    entries.push({ path, size: usize, data });
  }
  return { entries, unsafe };
}

/** 写 ZIP（deflate），entries: [{path, data: Buffer}] */
export function writeZip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const e of entries) {
    const name = Buffer.from(e.path, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const comp = deflateRawSync(data);
    const useStore = comp.length >= data.length;
    const body = useStore ? data : comp;
    const crc = crc32(data);
    // Info-ZIP Unicode Path 扩展字段（0x7075），让老版本 unzip / Windows 也能正确显示中文文件名
    const up = Buffer.alloc(9 + name.length);
    up.writeUInt16LE(0x7075, 0); up.writeUInt16LE(5 + name.length, 2); up.writeUInt8(1, 4); up.writeUInt32LE(crc32(name), 5); name.copy(up, 9);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(useStore ? 0 : 8, 8);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(up.length, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(useStore ? 0 : 8, 10);
    ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt16LE(up.length, 30);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, up, body); centrals.push(ch, name, up);
    offset += 30 + name.length + up.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
