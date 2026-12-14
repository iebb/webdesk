// UU Remote file transfer (viewer side). Port of VallierDev/uu-remote-linux src/viewer/tools/files.rs,
// tools/mod.rs rpc(), and the case numbers of src/file_trans.rs (GPL-3.0).
//
// A file-tool peer (capture_type 5) sends RPCs on CONTROL_DATA_CHANNEL; the host answers on
// FILE_DATA_CHANNEL (the official Windows host also uses TEXT_DATA_CHANNEL). Every message is
//   request  Message { 1: id, 21: { 1: {1: id}, 8: { <case>: body } } }
//   response Message { 1: id, 22: { 1: {1: id}, 4: { <case>: body } } }
// Cases (request -> response):
//   10 read_dir {1: {1 task, 2 0}, 2 path} -> 7 {4 code, 5 zlib(DirList{1: Entry...}) | 3 Entry...}
//        Entry {1 kind (0 folder, 3 drive, 4 file), 2 name, 3 size, 4 modified (unix s), 5 full path}
//   6 mkdir {1 path} / 5 rename {1 path, 2 new name} / 8 remove {1 id, 2 path} -> 5 {1 code}
//   upload:   1 receive_request {1 id(task,0), 2 dir, 3 FileInfo, 4 1, 6 zlib(FileList), 7 unique} -> 1 {3 code}
//             3 file_ask {1 id(task,1), 3 size} -> 3 {2 skip, 3 code, 4 resume}
//             4 block {1 id(task,1), 2 n, 3 bytes} -> 4 {2 n, 3 code, 4 length}       (32 KiB, one at a time)
//             9 done {1 id(task,1), 2 1} -> 6 {2 code}        (2 = 7 cancels)
//   download: 2 send_request {1 id(task,0), 2 path} -> 2 {2 code, 5 zlib(FileList) | 3 FileInfo..., 4 folder}
//             then the HOST sends requests that we answer:
//             3 open {1 id(task,i), 3 size} -> 3 {3 code};  4 block {2 n, 3 bytes} -> 4 {2 n, 3 code, 4 len};
//             9 file done (i) / task done (i = 2^64-1) {2 status} -> 6 {2 code}
//   FileInfo {1 relative path, 2 size, 3 modified}. Codes: 1 ok, 2 unexpected, 3 protocol, 4 permission,
//   5 disk, 6 io, 7 canceled, 9 not found.

export const KIND = Object.freeze({ FOLDER: 0, DRIVE: 3, FILE: 4 });
const OK = 1n, CANCELED = 7n;
const LAST = (1n << 64n) - 1n;
const BLOCK = 32 * 1024;
const MAX_BLOCK = 256 * 1024;
const TIMEOUT = 30_000;
const CODES = { 2: 'unexpected error', 3: 'protocol error', 4: 'permission denied', 5: 'disk full', 6: 'I/O error', 7: 'canceled', 9: 'not found' };
export const codeMessage = (c) => CODES[Number(c)] || `error ${c}`;

function varint(n, out) { let v = BigInt(n); while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; } out.push(Number(v)); }
const int = (f, v, out) => { varint(BigInt(f) << 3n, out); varint(v, out); };
const bytes = (f, b, out) => { const a = typeof b === 'string' ? new TextEncoder().encode(b) : b; varint((BigInt(f) << 3n) | 2n, out); varint(a.length, out); for (const x of a) out.push(x); };
const nested = (f, b) => { const o = []; bytes(f, b, o); return o; };
const tid = (task, index) => { const o = []; int(1, task, o); int(2, index, o); return nested(1, o); };

/** tools/mod.rs rpc(): a request (21/8) or a response (22/4) carrying one case. */
export function rpc(id, response, kase, body) {
  const b = nested(1, (() => { const h = []; int(1, id, h); return h; })());
  bytes(response ? 4 : 8, nested(kase, body), b);
  const out = []; int(1, id, out); bytes(response ? 22 : 21, b, out); return Uint8Array.from(out);
}

export class FtpError extends Error {}

export class FileClient {
  /**
   * send(bytes): put one message on CONTROL_DATA_CHANNEL (may return a promise for backpressure).
   * inflate/deflate(bytes) -> Promise<Uint8Array>: zlib (RFC 1950).
   */
  constructor({ send, decodeWire, inflate, deflate, now = () => Date.now() }) {
    Object.assign(this, { send, decodeWire, inflate, deflate, now });
    this.next = 100n; this.waits = new Map(); this.download = null; this.reject = null;
    this.busy = Promise.resolve();
  }
  id() { return this.next++; }

  // ---- protobuf readers ----
  field(data, n, type) { try { return this.decodeWire(data).find((f) => f.number === n && f.type === type) || null; } catch { return null; } }
  uint(data, n) { const f = this.field(data, n, 'varint'); return f ? f.value : 0n; }
  blob(data, n) { const f = this.field(data, n, 'bytes'); return f ? f.value : null; }
  all(data, n) { return this.decodeWire(data).filter((f) => f.number === n && f.type === 'bytes').map((f) => f.value); }
  text(data, n) { return new TextDecoder('utf-8', { fatal: true }).decode(this.blob(data, n) || new Uint8Array(0)); }

  /** Feed every message from CONTROL/TEXT/FILE channels. Returns true when it was a file message. */
  feed(data) {
    const res = this.blob(data, 22);
    if (res) {
      const h = this.blob(res, 1); const w = h && this.waits.get(this.uint(h, 1));
      if (!w) return false;
      const cases = this.blob(res, 4); const body = cases && this.blob(cases, w.expect);
      this.waits.delete(this.uint(h, 1)); clearTimeout(w.timer);
      if (body) w.resolve(body); else w.reject(new FtpError('Unexpected file response'));
      return true;
    }
    const req = this.blob(data, 21); const ftp = req && this.blob(req, 8);
    if (!ftp) return false;
    this.hostRequest(this.uint(this.blob(req, 1) || new Uint8Array(0), 1), ftp);
    return true;
  }

  request(kase, body, expect) {
    const rid = this.id();
    const p = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waits.delete(rid); reject(new FtpError('The host did not answer')); }, TIMEOUT);
      this.waits.set(rid, { resolve, reject, timer, expect });
    });
    return Promise.resolve(this.send(rpc(rid, false, kase, body))).then(() => p);
  }
  check(code) { if (code !== OK) throw new FtpError(codeMessage(code)); }
  // One operation at a time (the host keeps one transfer window per peer, like the native viewer).
  serial(fn) { const run = this.busy.then(fn, fn); this.busy = run.catch(() => {}); return run; }

  close(reason = 'closed') {
    for (const w of this.waits.values()) { clearTimeout(w.timer); w.reject(new FtpError(reason)); }
    this.waits.clear();
    if (this.download) this.download.fail(new FtpError(reason));
  }

  // ---- directory listing and file operations ----
  list(path) {
    return this.serial(async () => {
      const body = tid(this.id(), 0); bytes(2, path, body);
      const r = await this.request(10, body, 7);
      this.check(this.uint(r, 4));
      const z = this.blob(r, 5);
      const rows = z ? this.all(await this.inflate(z), 1) : this.all(r, 3);
      return rows.slice(0, 100_000).map((e) => ({ kind: Number(this.uint(e, 1)), name: this.text(e, 2), size: Number(this.uint(e, 3)), modified: Number(this.uint(e, 4)), path: this.text(e, 5) }));
    });
  }
  op(kase, body) { return this.serial(async () => { const r = await this.request(kase, body, 5); this.check(this.uint(r, 1)); }); }
  mkdir(path) { return this.op(6, nested(1, path)); }
  rename(path, newName) {
    if (!newName || /[\\/]/.test(newName)) return Promise.reject(new FtpError('Invalid name'));
    const b = nested(1, path); bytes(2, newName, b); return this.op(5, b);
  }
  // Like the official viewer: remove_dir without the recursive flag for any item (files and folders).
  remove(path) { const b = []; int(1, this.id(), b); bytes(2, path, b); return this.op(8, b); }

  // ---- upload: file = { name, size, lastModified, slice(a, b) -> Blob-like with arrayBuffer() } ----
  upload(file, dir, { onProgress = () => {}, signal } = {}) {
    return this.serial(async () => {
      if (!file.name || /[\\/:]/.test(file.name) || file.name === '.' || file.name === '..') throw new FtpError('Invalid file name');
      const task = this.id(), size = file.size;
      const info = nested(1, file.name); int(2, size, info); int(3, Math.floor((file.lastModified || this.now()) / 1000), info);
      const t = this.now(), hex = (n, w) => (BigInt(n) & ((1n << BigInt(w * 4)) - 1n)).toString(16).padStart(w, '0');
      const unique = `${hex(Math.floor(t / 1000), 8)}-${hex(task, 4)}-4${hex(t, 3)}-8${hex(task >> 4n, 3)}-${hex(BigInt(t) * 1000n + task, 12)}`;
      const body = tid(task, 0); bytes(2, dir, body); bytes(3, info, body); int(4, 1, body);
      bytes(6, await this.deflate(Uint8Array.from(nested(1, info))), body); bytes(7, unique, body);
      try {
        let r = await this.request(1, body, 1); this.check(this.uint(r, 3));
        const ask = tid(task, 1); int(3, size, ask);
        r = await this.request(3, ask, 3); this.check(this.uint(r, 3));
        if (this.uint(r, 2) !== 0n || this.uint(r, 4) !== 0n) throw new FtpError('The host wants to skip or resume this file');
        let done = 0, n = 0n;
        while (done < size) {
          if (signal && signal.aborted) throw new FtpError('canceled');
          const chunk = new Uint8Array(await file.slice(done, Math.min(size, done + BLOCK)).arrayBuffer());
          if (!chunk.length) throw new FtpError('The file changed while uploading');
          const b = tid(task, 1); int(2, n, b); bytes(3, chunk, b);
          r = await this.request(4, b, 4); this.check(this.uint(r, 3));
          if (this.uint(r, 2) !== n || this.uint(r, 4) !== BigInt(chunk.length)) throw new FtpError('Invalid upload acknowledgement');
          done += chunk.length; n++; onProgress(done, size);
        }
        const end = tid(task, 1); int(2, 1, end);
        r = await this.request(9, end, 6); this.check(this.uint(r, 2));
        onProgress(size, size);
      } catch (e) {
        const b = tid(task, 1); int(2, CANCELED, b);
        try { await this.send(rpc(this.id(), false, 9, b)); } catch { /* channel gone */ }
        throw e;
      }
    });
  }

  // ---- download (single file): resolves { name, size, parts: Uint8Array[] } ----
  get(path, { onProgress = () => {}, signal, maxBytes = 4 * 1024 ** 3 } = {}) {
    return this.serial(async () => {
      const task = this.id();
      const body = tid(task, 0); bytes(2, path, body);
      // The host may send its first requests right behind the reply: hold them until we are set up.
      const early = this.download = { task, early: [] };
      let r;
      try { r = await this.request(2, body, 2); this.check(this.uint(r, 2)); }
      catch (e) { if (this.download === early) this.download = null; throw e; }
      const z = this.blob(r, 5);
      const list = (z ? this.all(await this.inflate(z), 1) : this.all(r, 3)).map((f) => ({ path: this.text(f, 1), size: Number(this.uint(f, 2)) }));
      if (this.text(r, 4) || list.length !== 1) { this.abortTask(task); throw new FtpError('folder'); }
      const [file] = list;
      if (file.size > maxBytes) { this.abortTask(task); throw new FtpError('too large'); }
      return new Promise((resolve, reject) => {
        const d = this.download = {
          task, file, parts: [], written: 0, open: false, finished: false, next: null, blocks: new Map(),
          fail: (e) => { if (this.download === d) this.download = null; this.abortTask(task); reject(e); },
          ok: () => { if (this.download === d) this.download = null; resolve({ name: file.path.split(/[\\/]/).pop(), size: file.size, parts: d.parts }); },
          progress: () => onProgress(d.written, file.size),
          idle: null,
        };
        const watchdog = () => { clearTimeout(d.idle); d.idle = setTimeout(() => d.fail(new FtpError('The host stopped sending')), TIMEOUT); };
        d.watch = watchdog; watchdog();
        for (const [rid, ftp] of early.early.splice(0)) if (this.download === d) this.hostRequest(rid, ftp);
        if (signal) signal.addEventListener('abort', () => { clearTimeout(d.idle); d.fail(new FtpError('canceled')); }, { once: true });
      });
    });
  }

  // After a failed or canceled download, refuse the host's remaining requests for that task (code 7) so
  // its transfer window is released; stops at the task-done message or after 3 s.
  abortTask(task) {
    if (this.download && this.download.task === task) { clearTimeout(this.download.idle); this.download = null; }
    clearTimeout(this.reject && this.reject.timer);
    this.reject = { task, timer: setTimeout(() => { this.reject = null; }, 3000) };
  }

  reply(rid, kase, body) { Promise.resolve(this.send(rpc(rid, true, kase, body))).catch(() => {}); }

  hostRequest(rid, ftp) {
    let f; try { f = this.decodeWire(ftp).find((x) => x.type === 'bytes'); } catch { return; }
    if (!f) return;
    const body = f.value, id = this.blob(body, 1) || new Uint8Array(0), task = this.uint(id, 1), index = this.uint(id, 2);
    const rejecting = this.reject && this.reject.task === task;
    const d = this.download && this.download.task === task ? this.download : null;
    if (d && d.early) { if (d.early.length < 64) d.early.push([rid, ftp]); return; }
    if (!d) {
      if (!rejecting) return;
      if (f.number === 9 && index === LAST) { clearTimeout(this.reject.timer); this.reject = null; return; }
      const out = nested(1, id);
      if (f.number === 3) { int(3, CANCELED, out); this.reply(rid, 3, out); }
      else if (f.number === 4) { int(3, CANCELED, out); int(2, this.uint(body, 2), out); this.reply(rid, 4, out); }
      else if (f.number === 9) { int(2, CANCELED, out); this.reply(rid, 6, out); }
      return;
    }
    d.watch();
    const out = tid(task, index);
    let code = OK;
    if (f.number === 3) { // open file `index` (1-based)
      if (index !== 1n || d.open || d.finished || this.uint(body, 3) !== BigInt(d.file.size)) code = 3n; else d.open = true;
      int(3, code, out); this.reply(rid, 3, out);
    } else if (f.number === 4) { // block: ids start at 0 (open host) or 1 (official Windows host), up to 16 out of order
      const n = this.uint(body, 2), chunk = this.blob(body, 3) || new Uint8Array(0);
      if (!d.open || chunk.length > MAX_BLOCK || (d.next != null && n < d.next) || d.blocks.has(n) || d.blocks.size >= 32) code = 3n;
      else {
        d.blocks.set(n, Uint8Array.from(chunk));
        if (d.next == null && (n === 0n || d.blocks.size >= 16)) d.next = [...d.blocks.keys()].sort((a, b) => (a < b ? -1 : 1))[0];
        if (!this.drain(d)) code = 6n;
        d.progress();
      }
      int(2, n, out); int(3, code, out); int(4, chunk.length, out); this.reply(rid, 4, out);
    } else if (f.number === 9) {
      if (index === LAST) { // task done
        clearTimeout(d.idle);
        if (this.uint(body, 2) !== OK) return d.fail(new FtpError(codeMessage(this.uint(body, 2))));
        if (!d.finished) return d.fail(new FtpError('The download is incomplete'));
        return d.ok();
      }
      if (!d.open || index !== 1n) code = 3n;
      else {
        if (d.next == null && d.blocks.size) d.next = [...d.blocks.keys()].sort((a, b) => (a < b ? -1 : 1))[0];
        const drained = this.drain(d);
        if (this.uint(body, 2) !== OK || !drained || d.written !== d.file.size || d.blocks.size) code = 6n;
        else { d.open = false; d.finished = true; }
      }
      int(2, code, out); this.reply(rid, 6, out);
    } else return;
    if (code !== OK) d.fail(new FtpError(codeMessage(code)));
  }

  drain(d) {
    while (d.next != null && d.blocks.has(d.next)) {
      const c = d.blocks.get(d.next); d.blocks.delete(d.next);
      if (d.written + c.length > d.file.size) return false;
      d.parts.push(c); d.written += c.length; d.next += 1n;
    }
    return true;
  }
}

/** Remote path helpers: the host's separator (\ on Windows, / elsewhere) is kept. */
export const sepOf = (p) => (/\\/.test(p) || /^[A-Za-z]:$/.test(p) ? '\\' : '/');
export function joinRemote(dir, name) {
  if (!dir) return name;
  const s = sepOf(dir);
  return dir.endsWith('/') || dir.endsWith('\\') ? dir + name : dir + s + name;
}
export function parentOf(p) {
  if (!p) return null;
  const t = p.replace(/[\\/]+$/, '');
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  if (i < 0) return '';                      // "C:" -> drives
  if (i === 0) return t === '' ? null : '/'; // "/x" -> "/"
  const up = t.slice(0, i);
  return /^[A-Za-z]:$/.test(up) ? up + '\\' : up;
}
