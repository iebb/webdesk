// SFTP files viewer: the generic /sdk/files.js browser over the SSH plugin's file protocol (see ../sftp.js).
import { keepAlive } from '/sdk/keepalive.js';
import { createFileBrowser } from '/sdk/files.js';
import { zipParts } from '/sdk/zip.js';
import { handlePrompt } from '/sdk/prompts.js';
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('ssh', strings);

const MAX_FILES = 20_000, MAX_BYTES = 4 * 1024 ** 3;

export async function mount(container, { wsUrl, device, onStatus, onClose }) {
  const ws = new WebSocket(wsUrl + '?mode=files');
  keepAlive(ws);
  ws.binaryType = 'arraybuffer';
  let nextId = 1, browser = null, disposed = false;
  const pending = new Map(); // id -> { resolve, reject, chunks, size, got, onProgress }
  const request = (op, args = {}, extra = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, chunks: [], got: 0, ...extra });
    ws.send(JSON.stringify({ id, op, ...args }));
  });
  const provider = {
    home: '/',
    list: async (path) => (await request('list', { path })).entries,
    mkdir: (path) => request('mkdir', { path }),
    rename: (from, to) => request('rename', { from, to }),
    remove: (path, dir) => request('remove', { path, dir }),
    downloadFolders: true,
    async download(path, onProgress, { dir = false } = {}) {
      if (!dir) { const r = await request('download', { path }, { onProgress }); return new Blob(r.chunks); }
      // Folder: walk it with list, fetch each file, zip in the browser. Symlinks are skipped (no loops,
      // nothing outside the folder). Same limits as UU folder downloads.
      const files = []; let total = 0;
      const walk = async (abs, rel) => {
        for (const e of (await request('list', { path: abs })).entries) {
          if (e.link) continue;
          const a = (abs.endsWith('/') ? abs : abs + '/') + e.name, r = rel ? rel + '/' + e.name : e.name;
          if (e.dir) await walk(a, r);
          else {
            files.push({ abs: a, path: r, size: e.size, mtime: e.mtime });
            total += e.size;
            if (files.length > MAX_FILES) throw new Error(t('ssh.zipTooMany'));
            if (total > MAX_BYTES) throw new Error(t('ssh.zipTooLarge'));
          }
        }
      };
      await walk(path, '');
      let done = 0;
      for (const f of files) {
        const r = await request('download', { path: f.abs }, { onProgress: (n) => onProgress?.(done + n, total) });
        f.parts = r.chunks; done += f.size; onProgress?.(done, total);
      }
      const root = path.replace(/\/+$/, '').split('/').pop() || 'folder';
      return new Blob(zipParts(files, { root }), { type: 'application/zip' });
    },
    async upload(path, file, onProgress) {
      const id = nextId;
      const done = request('upload', { path, size: file.size });
      const head = new Uint8Array(4); new DataView(head.buffer).setUint32(0, id);
      for (let off = 0; off < file.size; off += 64 * 1024) {
        const chunk = new Uint8Array(await file.slice(off, off + 64 * 1024).arrayBuffer());
        const frame = new Uint8Array(4 + chunk.length); frame.set(head); frame.set(chunk, 4);
        ws.send(frame);
        onProgress?.(Math.min(file.size, off + chunk.length));
        while (ws.bufferedAmount > 1 << 20) await new Promise((r) => setTimeout(r, 20));
      }
      return done;
    },
  };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') {
      const v = new DataView(e.data); const p = pending.get(v.getUint32(0));
      if (p) { const c = new Uint8Array(e.data, 4); p.chunks.push(c); p.got += c.length; p.onProgress?.(p.got); }
      return;
    }
    const m = JSON.parse(e.data);
    if (handlePrompt(container, ws, m, { onWait: onStatus })) { onStatus(''); return; }
    if (m.t === 'ready') { onStatus(''); provider.home = m.home || '/'; browser = createFileBrowser(container, provider, { title: device.name }); return; }
    if (m.t === 'error') { onClose(m.message); return; }
    const p = pending.get(m.id); if (!p) return;
    if (m.error) { pending.delete(m.id); p.reject(new Error(m.error)); }
    else if ('size' in m && !m.ok) p.size = m.size;
    else { pending.delete(m.id); p.resolve({ ...m, chunks: p.chunks }); }
  };
  ws.onclose = () => { for (const p of pending.values()) p.reject(new Error(t('ssh.disconnectedErr'))); pending.clear(); if (!disposed) onClose(t('ssh.disconnected')); };
  return {
    focus: () => browser?.focus(),
    dispose() { disposed = true; try { ws.close(); } catch {} browser?.dispose(); container.querySelectorAll('.termcard').forEach((x) => x.remove()); },
  };
}
