// UU Remote files viewer: the generic /sdk/files.js browser over the UU file tool (ftp.js).
// Port of viewer_main.rs tool_command "files-ui" (GPL-3.0). The gateway only relays signaling
// (?mode=files, FILES_SHAPE); file data goes browser <-> host over WebRTC data channels.
import { loadT } from './i18n.js';
import { zipParts } from '/sdk/zip.js';
import { FileClient, KIND, joinRemote, parentOf, FtpError } from './files/ftp.js';
import { openSession } from './lib/session.js';
import { decodeWire, echoMatches, echoRequest, echoRequestSeq, echoResponse } from './lib/wire.js';

const TOOL_TIMEOUT_MS = 30000;
const HIGH_WATER = 1024 * 1024; // tools/mod.rs: wait while buffered_amount > 1 MiB
const MAX_INFLATE = 16 * 1024 * 1024;

async function pipe(data, stream, limit) {
  const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    n += value.length; if (n > limit) { reader.cancel(); throw new FtpError('Directory listing too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const inflate = (d) => pipe(d, new DecompressionStream('deflate'), MAX_INFLATE);
const deflate = (d) => pipe(d, new CompressionStream('deflate'), MAX_INFLATE);

export async function mount(container, { device, wsUrl, publicMode = true, onStatus, onClose } = {}) {
  const tr = await loadT();
  const status = (s) => { try { onStatus && onStatus(s); } catch { /* ignore */ } };
  const name = device && device.name ? device.name : tr('uu.device');
  let link = null, control = null, client = null, browser = null;
  let closed = false, disposed = false, echoed = false, readyTimer = null;
  const finish = (reason) => {
    if (closed) return; closed = true; cleanup();
    if (!disposed && onClose) { try { onClose(reason); } catch { /* ignore */ } }
  };
  if (publicMode) { setTimeout(() => finish(tr('uu.filesShared'))); return { focus() {}, dispose() { disposed = true; } }; }

  // Sends wait while the channel holds more than 1 MiB (uploads are sent block by block).
  const send = async (bytes) => {
    if (!control || control.readyState !== 'open') throw new FtpError(tr('uu.lost'));
    while (control.bufferedAmount > HIGH_WATER) await new Promise((r) => setTimeout(r, 5));
    control.send(Uint8Array.from(bytes));
  };
  const onData = (data) => {
    if (!echoed && echoMatches(data, 1)) { echoed = true; ready(); return; }
    const req = echoRequestSeq(data);
    if (req != null) { send(echoResponse(1000000n + req, req)).catch(() => {}); return; }
    if (client) client.feed(data);
  };

  // Paths: Windows hosts use "C:\…" (the drive list is the empty path), others "/…".
  const paths = {
    join: (dir, n) => joinRemote(dir, n),
    parent: (p) => parentOf(p),
    crumbs: (p) => {
      const out = [{ label: tr('uu.thisPc'), path: '' }];
      if (!p) return out;
      const parts = p.split(/[\\/]/).filter(Boolean);
      let acc = p.startsWith('/') ? '/' : '';
      if (acc) out.push({ label: '/', path: '/' });
      parts.forEach((part, i) => {
        acc = i === 0 && /^[A-Za-z]:$/.test(part) ? part + '\\' : joinRemote(acc, part);
        out.push({ label: part, path: acc });
      });
      return out;
    },
  };
  const splitPath = (full) => { const i = Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\')); return [i <= 0 ? full.slice(0, i + 1) : (/^[A-Za-z]:$/.test(full.slice(0, i)) ? full.slice(0, i + 1) : full.slice(0, i)), full.slice(i + 1)]; };
  const nice = (e) => { const m = e && e.message; return m === 'too large' ? tr('uu.tooLarge') : m === 'too many' ? tr('uu.tooMany') : m; };
  const provider = {
    home: '', paths, downloadFolders: true, ignoreCase: true, // Windows and macOS
    list: async (p) => (await client.list(p)).map((x) => ({ name: x.name, path: x.path || joinRemote(p, x.name), size: x.size, mtime: x.modified * 1000, dir: x.kind !== KIND.FILE })),
    mkdir: (p) => client.mkdir(p),
    rename: (from, to) => client.rename(from, splitPath(to)[1]),
    remove: (p) => client.remove(p),
    async download(p, onProgress) {
      let r;
      try { r = await client.get(p, { onProgress }); } catch (e) { throw new Error(nice(e)); }
      if (!r.folder) return new Blob(r.files[0].parts);
      return new Blob(zipParts(r.files, { root: r.name }), { type: 'application/zip' }); // folder -> <name>.zip
    },
    async upload(full, file, onProgress) {
      const [dir] = splitPath(full);
      await client.upload(file, dir || '~/', { onProgress });
    },
  };

  function ready() {
    clearTimeout(readyTimer);
    if (browser || closed) return;
    status('');
    client = new FileClient({ send, decodeWire, inflate, deflate });
    import('/sdk/files.js').then(({ createFileBrowser }) => {
      if (closed) return;
      browser = createFileBrowser(container, provider, { title: tr('uu.filesTitle', { name }) });
    }, () => finish(tr('uu.connFailed')));
  }

  function onPeer(peer) {
    const { pc } = peer;
    const listen = (dc) => { dc.binaryType = 'arraybuffer'; dc.onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) onData(new Uint8Array(ev.data)); }; };
    const channels = peer.openChannels();
    control = channels[0];
    channels.forEach(listen);
    control.onopen = () => send(echoRequest(1)).catch(() => {});
    control.onclose = () => finish(tr('uu.lost'));
    pc.ondatachannel = (ev) => listen(ev.channel); // the host may answer on a channel it opened
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected' && !echoed) status(tr('uu.waitingHost'));
      if (s === 'failed') finish(tr('uu.iceFailed'));
    };
    readyTimer = setTimeout(() => { if (!echoed) finish(tr('uu.toolTimeout')); }, TOOL_TIMEOUT_MS);
  }

  status(tr('uu.connecting', { name }));
  link = openSession(`${wsUrl}${wsUrl.includes('?') ? '&' : '?'}mode=files`, { tr, started: () => echoed, onStatus: status, onFail: finish, onPeer });

  function cleanup() {
    clearTimeout(readyTimer);
    if (client) client.close(tr('uu.lost'));
    link?.close();
    control = null;
  }

  return {
    focus() { if (browser) browser.focus(); },
    dispose() {
      if (disposed) return; disposed = true;
      if (!closed) { closed = true; cleanup(); }
      if (browser) { try { browser.dispose(); } catch { /* ignore */ } browser = null; }
    },
  };
}
