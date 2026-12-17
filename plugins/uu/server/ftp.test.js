// UU file transfer client (plugins/uu/public/ftp.js) against a fake host that answers like src/file_trans.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { FileClient, rpc, joinRemote, parentOf, KIND } from '../public/files/ftp.js';
import { decodeWire } from '../public/lib/wire.js';
import { zipParts, crc32 } from '../../../public/sdk/zip.js';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LAST = (1n << 64n) - 1n;
function vi(n, o) { let v = BigInt(n); while (v >= 128n) { o.push(Number(v & 127n) | 128); v >>= 7n; } o.push(Number(v)); }
const I = (f, v, o) => { vi(BigInt(f) << 3n, o); vi(v, o); };
const B = (f, b, o) => { const a = typeof b === 'string' ? new TextEncoder().encode(b) : b; vi((BigInt(f) << 3n) | 2n, o); vi(a.length, o); for (const x of a) o.push(x); };
const get = (d, n, t = 'bytes') => decodeWire(d).find((f) => f.number === n && f.type === t)?.value;
const u = (d, n) => get(d, n, 'varint') ?? 0n;
const txt = (d, n) => new TextDecoder().decode(get(d, n) || new Uint8Array(0));
const tidOf = (task, i) => { const o = []; I(1, task, o); I(2, i, o); const w = []; B(1, o, w); return w; };
const tick = () => new Promise((r) => setTimeout(r, 1));

// A fake host. `files` maps path -> Uint8Array; `opts` shapes the download (block size, 1-based ids, order).
function host(files, opts = {}) {
  const sent = []; const uploads = {}; const log = [];
  const c = new FileClient({
    decodeWire, inflate: async (b) => zlib.inflateSync(b), deflate: async (b) => zlib.deflateSync(b),
    send: (msg) => { sent.push(msg); setTimeout(() => handle(msg)); },
  });
  const answer = (rid, kase, body) => c.feed(rpc(rid, true, kase, body));
  async function handle(msg) {
    const r21 = get(msg, 21); if (!r21) return;
    const ftp = get(r21, 8);
    if (!ftp) return; // a response from the viewer (download replies)
    const rid = u(get(r21, 1), 1);
    const f = decodeWire(ftp)[0], body = f.value;
    log.push(f.number);
    if (f.number === 10) {
      const path = txt(body, 2); const list = [];
      for (const [p, data] of Object.entries(files)) if (p.startsWith(path)) { const e = []; I(1, KIND.FILE, e); B(2, p.slice(path.length), e); I(3, data.length, e); I(4, 1700000000, e); B(5, p, e); B(1, e, list); }
      const out = []; I(4, 1, out); B(5, zlib.deflateSync(Uint8Array.from(list)), out); answer(rid, 7, out);
    } else if (f.number === 6) { files[txt(body, 1) + '/'] = new Uint8Array(0); const o = []; I(1, 1, o); answer(rid, 5, o); }
    else if (f.number === 1) { // receive_request: the file name comes from the zlib FileList
      const info = get(zlib.inflateSync(get(body, 6)), 1);
      uploads.cur = { path: joinRemote(txt(body, 2), txt(info, 1)), size: Number(u(info, 2)), parts: [] };
      assert.ok(txt(body, 7).length >= 30, 'unique id present');
      const o = tidOf(1, 0); I(3, 1, o); answer(rid, 1, o);
    } else if (f.number === 3) { const o = tidOf(1, 1); I(3, 1, o); answer(rid, 3, o); }
    else if (f.number === 4) { const d = get(body, 3); uploads.cur.parts.push(d); const o = tidOf(1, 1); I(2, u(body, 2), o); I(3, 1, o); I(4, d.length, o); answer(rid, 4, o); }
    else if (f.number === 9) {
      if (u(body, 2) === 1n) files[uploads.cur.path] = Buffer.concat(uploads.cur.parts);
      const o = []; I(2, 1, o); answer(rid, 6, o);
    } else if (f.number === 2) { // send_request: reply, then drive the transfer
      const path = txt(body, 2), task = u(get(body, 1), 1), data = files[path];
      if (opts.folder) { // every file under `path`, relative names; opened two at a time and interleaved
        const names = opts.names || Object.keys(files).filter((p) => p.startsWith(path + '/')).map((p) => p.slice(path.length + 1));
        const o = []; I(2, 1, o); B(4, path, o); for (const n of names) { const fi = []; B(1, n, fi); I(2, files[path + '/' + n]?.length ?? 1, fi); B(3, fi, o); }
        answer(rid, 2, o);
        if (opts.names) return;
        let id = 9000n; const req = (kase, b) => c.feed(rpc(id++, false, kase, b));
        const idx = names.map((n, i) => [BigInt(i + 1), files[path + '/' + n]]);
        for (const [i, d] of idx) { await tick(); const op = tidOf(task, i); I(3, d.length, op); req(3, op); }
        const blocks = idx.flatMap(([i, d]) => Array.from({ length: Math.ceil(d.length / 700) || 0 }, (_, k) => [i, k, d.subarray(k * 700, (k + 1) * 700)]));
        blocks.sort((a, b) => a[1] - b[1]); // interleave files
        for (const [i, k, chunk] of blocks) { await tick(); const b = tidOf(task, i); I(2, k, b); B(3, chunk, b); req(4, b); }
        for (const [i] of idx) { await tick(); const dn = tidOf(task, i); I(2, 1, dn); req(9, dn); }
        await tick(); const end = tidOf(task, LAST); I(2, 1, end); req(9, end);
        return;
      }
      const fi = []; B(1, path.split('/').pop(), fi); I(2, data.length, fi);
      const o = []; I(2, 1, o); B(5, zlib.deflateSync(Uint8Array.from((() => { const l = []; B(1, fi, l); return l; })())), o); answer(rid, 2, o);
      let id = 9000n; const req = (kase, b) => c.feed(rpc(id++, false, kase, b));
      const open = tidOf(task, 1); I(3, data.length, open); req(3, open);
      const size = opts.block || 1000, base = opts.oneBased ? 1 : 0; const blocks = [];
      for (let i = 0; i * size < data.length; i++) blocks.push([base + i, data.subarray(i * size, (i + 1) * size)]);
      if (opts.shuffle) blocks.reverse();
      for (const [n, chunk] of blocks) { await tick(); if (opts.stopAfter != null && n >= opts.stopAfter) return; const b = tidOf(task, 1); I(2, n, b); B(3, chunk, b); req(4, b); }
      await tick(); const done = tidOf(task, 1); I(2, 1, done); req(9, done);
      await tick(); const end = tidOf(task, LAST); I(2, 1, end); req(9, end);
    }
  }
  return { c, files, sent, log };
}

const bytes = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7) & 255);
const join = (parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));

test('ftp: list (zlib directory), mkdir and upload in 32 KiB blocks', async () => {
  const h = host({ '/home/a.txt': bytes(10) });
  const list = await h.c.list('/home/');
  assert.deepEqual(list.map((e) => [e.name, e.size, e.kind]), [['a.txt', 10, KIND.FILE]]);
  await h.c.mkdir('/home/new');
  const data = bytes(80_000); const seen = [];
  await h.c.upload({ name: 'up.bin', size: data.length, lastModified: 1, slice: (a, b) => ({ arrayBuffer: async () => data.slice(a, b).buffer }) }, '/home', { onProgress: (d) => seen.push(d) });
  assert.deepEqual([...h.files['/home/up.bin']], [...data]);
  assert.deepEqual(seen.slice(0, 3), [32768, 65536, 80000]);
  assert.deepEqual(h.log.filter((x) => x !== 4), [10, 6, 1, 3, 9]);
  await assert.rejects(h.c.upload({ name: '../x', size: 0, slice: () => ({}) }, '/'), /Invalid file name/);
});

for (const [name, opts] of [['in order, 0-based', {}], ['out of order', { shuffle: true }], ['1-based ids (Windows host)', { oneBased: true }]]) {
  test(`ftp: download ${name}`, async () => {
    const data = bytes(5500);
    const h = host({ '/f/x.bin': data }, opts);
    const got = await h.c.get('/f/x.bin');
    assert.equal(got.name, 'x.bin'); assert.equal(got.folder, false); assert.deepEqual([...join(got.files[0].parts)], [...data]);
    // every host request got exactly one viewer response
    const replies = h.sent.filter((m) => get(m, 22)).length;
    assert.equal(replies, 1 + Math.ceil(5500 / 1000) + 1);
  });
}

test('ftp: folder download (interleaved files) and a valid zip of it', async () => {
  const files = { '/p/dir/a.txt': bytes(1500), '/p/dir/sub/中文.bin': bytes(2200), '/p/dir/empty': bytes(0) };
  const h = host(files, { folder: true });
  const got = await h.c.get('/p/dir');
  assert.equal(got.folder, true); assert.equal(got.name, 'dir'); assert.equal(got.size, 3700);
  for (const f of got.files) assert.deepEqual([...join(f.parts)], [...files['/p/dir/' + f.path]]);
  const zip = Buffer.concat(zipParts(got.files, { root: got.name }).map((p) => Buffer.from(p)));
  assert.equal(crc32([Buffer.from('123456789')]), 0xcbf43926, 'CRC-32 check value');
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wd-zip-')), 'out.zip'); fs.writeFileSync(tmp, zip);
  const py = spawnSync('python3', ['-I', '-c', 'import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({i.filename:i.file_size for i in z.infolist()}))', tmp], { encoding: 'utf8' });
  if (py.status === 0) assert.deepEqual(JSON.parse(py.stdout), { 'dir/a.txt': 1500, 'dir/sub/中文.bin': 2200, 'dir/empty': 0 });
  else if (py.error?.code !== 'ENOENT') assert.fail(py.stderr);
  await assert.rejects(host({ '/p/x/a': bytes(1) }, { folder: true, names: ['../evil'] }).c.get('/p/x'), /Unsafe path/);
  await assert.rejects(host({ '/p/y/a': bytes(1) }, { folder: true }).c.get('/p/y', { folders: false }), /folder/);
});

test('ftp: a stalled download fails and later requests are refused with code 7', async () => {
  const h = host({ '/f/y.bin': bytes(5000) }, { stopAfter: 2 });
  const ctl = new AbortController();
  const p = h.c.get('/f/y.bin', { signal: ctl.signal });
  await new Promise((r) => setTimeout(r, 30)); ctl.abort();
  await assert.rejects(p, /canceled/);
  const before = h.sent.length; h.c.feed(rpc(77n, false, 4, (() => { const t = tidOf(h.c.reject.task, 1); I(2, 3, t); B(3, bytes(1), t); return t; })()));
  const last = h.sent[h.sent.length - 1];
  assert.equal(h.sent.length, before + 1);
  assert.equal(u(get(get(get(last, 22), 4), 4), 3), 7n, 'code 7 = canceled');
});

test('ftp: remote path helpers keep the host separator', () => {
  assert.equal(joinRemote('C:\\Users', 'a.txt'), 'C:\\Users\\a.txt');
  assert.equal(joinRemote('/home/me', 'a'), '/home/me/a');
  assert.equal(joinRemote('/', 'a'), '/a');
  assert.equal(parentOf('C:\\Users\\me'), 'C:\\Users');
  assert.equal(parentOf('C:\\Users'), 'C:\\');
  assert.equal(parentOf('C:\\'), '');
  assert.equal(parentOf('/home'), '/');
  assert.equal(parentOf(''), null);
});
