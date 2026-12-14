// Minimal zip writer for downloads assembled in the browser (folder downloads). Entries are stored
// uncompressed (method 0) with UTF-8 names; no zip64, so the archive must stay under 4 GiB and
// 65,535 entries. Returns the archive as a list of byte chunks (wrap in a Blob to save it).
//   zipParts([{ path: 'dir/a.txt', parts: [Uint8Array, …], mtime?: ms }, …], { root: 'dir' })

const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(parts, crc = 0) {
  let c = ~crc >>> 0;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = TABLE[(c ^ p[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
function dosTime(ms) {
  const d = new Date(ms || Date.now());
  const y = Math.max(1980, d.getFullYear());
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
const header = (size) => { const b = new Uint8Array(size); return [b, new DataView(b.buffer)]; };

export function zipParts(entries, { root = '' } = {}) {
  if (entries.length > 65535) throw new Error('Too many files for a zip archive');
  const out = [], central = []; let offset = 0;
  const enc = new TextEncoder();
  for (const e of entries) {
    const name = enc.encode((root ? root.replace(/\/+$/, '') + '/' : '') + e.path);
    const size = e.parts.reduce((n, p) => n + p.length, 0);
    const crc = crc32(e.parts), { time, date } = dosTime(e.mtime);
    const [local, l] = header(30 + name.length);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(8, 0, true);
    l.setUint16(10, time, true); l.setUint16(12, date, true); l.setUint32(14, crc, true); l.setUint32(18, size, true); l.setUint32(22, size, true);
    l.setUint16(26, name.length, true); l.setUint16(28, 0, true); local.set(name, 30);
    const [cen, c] = header(46 + name.length);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true); cen.set(name, 46);
    out.push(local, ...e.parts); central.push(cen);
    offset += local.length + size;
    if (offset > 0xffffffff) throw new Error('The folder is too large for a zip archive (4 GB)');
  }
  const cdSize = central.reduce((n, x) => n + x.length, 0);
  const [end, v] = header(22);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, entries.length, true); v.setUint16(10, entries.length, true);
  v.setUint32(12, cdSize, true); v.setUint32(16, offset, true);
  return [...out, ...central, end];
}
