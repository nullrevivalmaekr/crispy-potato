'use strict';
/* Minimal zip writer / reader (no dependencies) used by Admin > Backup (export / import all data).
 * Supports STORE and DEFLATE entries, which is everything normal zip tools produce. No zip64 (a backup over 4 GB is not supported). */
const zlib = require('zlib');

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/* files: [{ name: 'uploads/a.png', data: Buffer }]  ->  zip Buffer */
function makeZip(files) {
  const parts = [], central = []; let offset = 0;
  const { time, date } = dosTime(new Date());
  for (const f of files) {
    const name = Buffer.from(f.name.replace(/\\/g, '/'), 'utf8'), raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data);
    const crc = crc32(raw); let comp = zlib.deflateRawSync(raw, { level: 6 }), method = 8;
    if (comp.length >= raw.length) { comp = raw; method = 0; }      // already compressed (png / jpg): store
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat(parts.concat([cd, end]));
}

/* zip Buffer -> [{ name, data }]   (throws Error with a readable message when the file is not a valid zip) */
function readZip(buf, opts) {
  opts = opts || {}; const maxTotal = opts.maxTotal || 2 * 1024 * 1024 * 1024, maxEntries = opts.maxEntries || 200000;
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('That is not a zip file');
  let e = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('That is not a zip file (no zip directory found)');
  const count = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16);
  if (count > maxEntries) throw new Error('Too many files in the zip');
  const out = []; let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('The zip is damaged');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8'); p += 46 + nl + xl + cl;
    if (flags & 1) throw new Error('Encrypted zips are not supported');
    if (name.endsWith('/')) continue;                                        // folder entry
    total += usize; if (total > maxTotal) throw new Error('The zip is too big when unpacked');
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('The zip is damaged');
    const start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    const comp = buf.slice(start, start + csize); let data;
    if (method === 0) data = comp;
    else if (method === 8) { try { data = zlib.inflateRawSync(comp); } catch (er) { throw new Error('The zip is damaged (' + name + ')'); } }
    else throw new Error('Unsupported zip compression in ' + name);
    if (data.length !== usize || crc32(data) !== crc) throw new Error('The zip is damaged (checksum failed for ' + name + ')');
    out.push({ name, data });
  }
  return out;
}

module.exports = { makeZip, readZip, crc32 };
