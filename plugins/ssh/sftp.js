// SFTP over the session WebSocket. Requests are JSON, file bytes are binary frames.
//   browser -> {id, op:'list', path} | {id, op:'mkdir', path} | {id, op:'rename', from, to} | {id, op:'remove', path, dir}
//              {id, op:'download', path}                      -> gateway replies {id, size}, then binary frames, then {id, done:true}
//              {id, op:'upload', path, size} + binary frames   -> gateway replies {id, done:true} after the last byte
//              (binary frames carry a 4-byte big-endian request id, then the data)
//   gateway -> {t:'ready', home} first; every reply is {id, ok:true, ...} or {id, error}
import path from 'node:path';

const MAX_UPLOAD = Number(process.env.WEBDESK_SFTP_MAX_UPLOAD_MB || 2048) * 1024 * 1024;
const CHUNK = 64 * 1024;
const p = path.posix;

export function serveSftp(ctx, ws, conn) {
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  conn.sftp((err, sftp) => {
    if (err) { send({ t: 'error', message: 'SFTP is not available on this server.' }); return ws.close(); }
    const uploads = new Map(); // id -> { handle, offset, size }
    const call = (fn, ...a) => new Promise((res, rej) => sftp[fn](...a, (e, v) => (e ? rej(e) : res(v))));
    const errMsg = (e) => ({ 2: 'Not found', 3: 'Permission denied', 4: 'Failed', 11: 'Already exists' }[e.code] || e.message || 'Failed');
    sftp.realpath('.', (e, home) => send({ t: 'ready', home: e ? '/' : home }));

    const ops = {
      async list({ path: dir }) {
        const entries = await call('readdir', dir);
        return {
          path: dir,
          entries: entries.filter((x) => x.filename !== '.' && x.filename !== '..').map((x) => ({
            name: x.filename, size: x.attrs.size, mtime: x.attrs.mtime * 1000,
            dir: x.attrs.isDirectory(), link: x.attrs.isSymbolicLink(), mode: x.attrs.mode & 0o7777,
          })),
        };
      },
      async mkdir({ path: dir }) { await call('mkdir', dir); return {}; },
      async rename({ from, to }) { await call('rename', from, to); return {}; },
      async remove({ path: target, dir }) { await call(dir ? 'rmdir' : 'unlink', target); return {}; },
      async download({ id, path: file }) {
        const st = await call('stat', file);
        if (st.isDirectory()) throw new Error('That is a folder.');
        send({ id, size: st.size });
        const handle = await call('open', file, 'r');
        try {
          for (let off = 0; off < st.size;) {
            if (ws.readyState !== 1) break;
            const buf = Buffer.alloc(Math.min(CHUNK, st.size - off));
            const n = await new Promise((res, rej) => sftp.read(handle, buf, 0, buf.length, off, (e, bytes) => (e ? rej(e) : res(bytes))));
            if (!n) break;
            const head = Buffer.alloc(4); head.writeUInt32BE(id >>> 0);
            ws.send(Buffer.concat([head, buf.subarray(0, n)]), { binary: true });
            off += n;
            while (ws.bufferedAmount > 4 * CHUNK) await new Promise((r) => setTimeout(r, 10)); // backpressure
          }
        } finally { sftp.close(handle, () => {}); }
        ctx.log(`sftp download ${st.size} bytes`);
        return { done: true };
      },
      async upload({ id, path: file, size }) {
        if (!(size >= 0) || size > MAX_UPLOAD) throw new Error(`Uploads are limited to ${MAX_UPLOAD >> 20} MB.`);
        // Register before the first await: the browser streams chunks right behind this request.
        const opening = call('open', file, 'w');
        const u = { handle: null, offset: 0, size, chain: opening.then((h) => { u.handle = h; }) };
        uploads.set(id, u);
        await u.chain;
        if (size === 0) return finishUpload(id);
        return null; // reply comes when the last byte is written
      },
    };
    const finishUpload = (id) => {
      const u = uploads.get(id); uploads.delete(id);
      return new Promise((res) => sftp.close(u.handle, () => { ctx.log(`sftp upload ${u.size} bytes`); res({ done: true }); }));
    };

    ws.on('message', (data, bin) => onMessage(data, bin).catch((e) => console.error('[ssh] sftp message failed:', e.message)));
    const onMessage = async (data, bin) => {
      if (bin) {
        if (data.length < 4) return;
        const id = data.readUInt32BE(0); const chunk = data.subarray(4);
        const u = uploads.get(id); if (!u) return;
        // Writes are chained; refuse to queue more than 64 MB ahead of the SSH server.
        if ((u.queued = (u.queued || 0) + chunk.length) - (u.written || 0) > 64 << 20) { uploads.delete(id); u.chain.then(() => sftp.close(u.handle, () => {})).catch(() => {}); return send({ id, error: 'Upload too fast for the host; try again' }); }
        const at = u.offset; u.offset += chunk.length;
        if (u.offset > u.size) { uploads.delete(id); u.chain.then(() => sftp.close(u.handle, () => {})); return send({ id, error: 'Upload larger than announced' }); }
        u.chain = u.chain.then(() => call('write', u.handle, chunk, 0, chunk.length, at)).then(async () => {
          u.written = (u.written || 0) + chunk.length;
          if (at + chunk.length === u.size) send({ id, ok: true, ...(await finishUpload(id)) });
        }).catch((e) => { uploads.delete(id); send({ id, error: errMsg(e) }); });
        return;
      }
      let m; try { m = JSON.parse(data); } catch { return; }
      if (!ops[m.op] || typeof m.id !== 'number') return;
      for (const k of ['path', 'from', 'to']) if (k in m && (typeof m[k] !== 'string' || !m[k].startsWith('/'))) return send({ id: m.id, error: 'Paths must be absolute' });
      try { const r = await ops[m.op](m); if (r) send({ id: m.id, ok: true, ...r }); }
      catch (e) { send({ id: m.id, error: errMsg(e) }); }
    };
    ws.on('close', () => { for (const u of uploads.values()) u.chain.finally(() => u.handle && sftp.close(u.handle, () => {})).catch(() => {}); });
  });
}
export const join = (a, b) => p.join(a, b);
