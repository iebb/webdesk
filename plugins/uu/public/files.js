// UU Remote files viewer: the generic /sdk/files.js browser over the UU file tool (ftp.js).
// Port of viewer_main.rs tool_command "files-ui" (GPL-3.0). The gateway only relays signaling
// (?mode=files, FILES_SHAPE); file data goes browser <-> host over WebRTC data channels.
import { loadT } from './i18n.js';
import { zipParts } from '/sdk/zip.js';
import { FileClient, KIND, joinRemote, parentOf, sepOf, FtpError } from './ftp.js';
import { decodeWire, echoMatches, echoRequestSeq } from './terminal.js';

const CHANNELS = ['CONTROL_DATA_CHANNEL', 'TEXT_DATA_CHANNEL', 'STREAMER_DATA_CHANNEL', 'FILE_DATA_CHANNEL', 'BINARY_DATA_CHANNEL'];
const TOOL_TIMEOUT_MS = 30000;
const HIGH_WATER = 1024 * 1024; // tools/mod.rs: wait while buffered_amount > 1 MiB
const MAX_INFLATE = 16 * 1024 * 1024;

function varint(n, out) { let v = BigInt(n); while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; } out.push(Number(v)); }
const pbInt = (f, v, o) => { varint(BigInt(f) << 3n, o); varint(v, o); };
const pbBytes = (f, b, o) => { varint((BigInt(f) << 3n) | 2n, o); varint(b.length, o); for (const x of b) o.push(x); };
const envelope = (seq, kind, p) => { const o = []; pbInt(1, seq, o); pbBytes(kind, p, o); return Uint8Array.from(o); };
// Tool peers advertise the viewer flags without clipboard (feature 8).
const features = () => { const o = []; for (const [f, v] of [[1, 6], [2, 2], [3, 1], [4, 2], [6, 2], [7, 2], [9, 1]]) pbInt(f, v, o); return o; };
const echoRequest = (seq) => { const a = []; pbInt(1, 0, a); pbBytes(4, features(), a); return envelope(seq, 3, a); };
const echoResponse = (seq, req) => { const a = []; pbInt(1, 1, a); pbBytes(2, Array.from(new TextEncoder().encode(`{"seq":${req}}`)), a); pbBytes(4, features(), a); return envelope(seq, 3, a); };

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
  let ws = null, pc = null, channels = [], control = null, client = null, browser = null;
  let closed = false, disposed = false, echoed = false, remoteSet = false, readyTimer = null;
  const earlyCandidates = [];
  const finish = (reason) => {
    if (closed) return; closed = true; cleanup();
    if (!disposed && onClose) { try { onClose(reason); } catch { /* ignore */ } }
  };
  if (publicMode) { setTimeout(() => finish(tr('uu.filesShared'))); return { focus() {}, dispose() { disposed = true; } }; }

  // Sends wait while the channel holds more than 1 MiB (uploads are sent block by block).
  const send = async (bytes) => {
    if (!control || control.readyState !== 'open') throw new FtpError(tr('uu.lost'));
    while (control.bufferedAmount > HIGH_WATER) await new Promise((r) => setTimeout(r, 5));
    control.send(bytes);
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
      const s = sepOf(p), parts = p.split(/[\\/]/).filter(Boolean);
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
    home: '', paths, downloadFolders: true,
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

  async function startPeer(cfg) {
    pc = new RTCPeerConnection({ iceServers: cfg.iceServers || [], iceTransportPolicy: cfg.iceTransportPolicy || 'all', bundlePolicy: 'max-bundle' });
    const labels = Array.isArray(cfg.channels) && cfg.channels.length ? cfg.channels : CHANNELS;
    channels = labels.map((label) => { const dc = pc.createDataChannel(label, { ordered: true }); dc.binaryType = 'arraybuffer'; return dc; });
    control = channels[0];
    for (const dc of channels) dc.onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) onData(new Uint8Array(ev.data)); };
    control.onopen = () => send(echoRequest(1)).catch(() => {});
    control.onclose = () => finish(tr('uu.lost'));
    pc.ondatachannel = (ev) => { ev.channel.binaryType = 'arraybuffer'; ev.channel.onmessage = (e) => { if (e.data instanceof ArrayBuffer) onData(new Uint8Array(e.data)); }; };
    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !ev.candidate.candidate) return;
      const c = ev.candidate;
      sendWs({ t: 'candidate', candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment || undefined });
    };
    pc.onconnectionstatechange = () => {
      if (!pc) return;
      const s = pc.connectionState;
      if (s === 'connected' && !echoed) status(tr('uu.waitingHost'));
      if (s === 'failed') finish(tr('uu.iceFailed'));
    };
    readyTimer = setTimeout(() => { if (!echoed) finish(tr('uu.toolTimeout')); }, TOOL_TIMEOUT_MS);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendWs({ t: 'offer', sdp: pc.localDescription.sdp });
  }
  async function onAnswer(sdpText) {
    if (!pc || remoteSet) return;
    await pc.setRemoteDescription({ type: 'answer', sdp: sdpText });
    remoteSet = true;
    for (const c of earlyCandidates.splice(0)) await pc.addIceCandidate(c).catch(() => {});
  }
  async function onCandidate(m) {
    const c = { candidate: m.candidate, sdpMid: m.sdpMid ?? null, sdpMLineIndex: m.sdpMLineIndex ?? null };
    if (m.usernameFragment) c.usernameFragment = m.usernameFragment;
    if (c.sdpMid == null && c.sdpMLineIndex == null) c.sdpMLineIndex = 0;
    if (!remoteSet) { if (earlyCandidates.length < 256) earlyCandidates.push(c); return; }
    await pc.addIceCandidate(c).catch(() => {});
  }

  // ---- signaling (same message set as terminal.js; ping + resume keep it alive behind proxies) ----
  const sendWs = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const SIG_URL = `${wsUrl}${wsUrl.includes('?') ? '&' : '?'}mode=files`;
  let resumeToken = null, sigRetry = 0;
  const sigPing = setInterval(() => { if (ws && ws.readyState === 1) ws.send('{"t":"ping"}'); }, 25_000);
  const peerAlive = () => !closed && pc && !['failed', 'closed'].includes(pc.connectionState);
  function openSignal(u) { ws = new WebSocket(u); ws.onmessage = onSignal; ws.onclose = onSignalClose; }
  function onSignalClose() {
    if (closed) return;
    if (resumeToken && peerAlive()) {
      if (sigRetry >= 8) { finish(tr('uu.sessionClosed')); return; }
      const delay = Math.min(15_000, 1000 * 2 ** sigRetry++);
      setTimeout(() => { if (peerAlive()) { const x = new URL(SIG_URL, location.href); x.searchParams.set('resume', resumeToken); openSignal(x.href); } }, delay);
      return;
    }
    if (!echoed) finish(tr('uu.sessionClosed'));
  }
  function onSignal(ev) {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (!m || typeof m !== 'object' || closed) return;
    switch (m.t) {
      case 'state':
        if (m.phase === 'closed') { if (!echoed) finish(m.message || tr('uu.sessionClosed')); }
        else if (m.phase === 'resumed') sigRetry = 0;
        else if (!echoed) status({ joining: tr('uu.joining'), retrying: m.message || tr('uu.retrying'), signaling: tr('uu.signaling'), negotiating: tr('uu.negotiating'), answered: tr('uu.connectingShort') }[m.phase] || '');
        break;
      case 'ice-config': if (!pc) startPeer(m).catch(() => finish(tr('uu.rtcFailed'))); break;
      case 'answer': onAnswer(m.sdp).catch(() => finish(tr('uu.answerRejected'))); break;
      case 'candidate': if (pc && typeof m.candidate === 'string') onCandidate(m).catch(() => {}); break;
      case 'resume': if (typeof m.token === 'string') resumeToken = m.token; break;
      case 'error': finish(m.message || tr('uu.connFailed')); break;
      default: break;
    }
  }
  status(tr('uu.connecting', { name }));
  openSignal(SIG_URL);

  function cleanup() {
    clearInterval(sigPing); clearTimeout(readyTimer); resumeToken = null;
    if (client) client.close(tr('uu.lost'));
    for (const dc of channels) { try { dc.onopen = dc.onmessage = dc.onclose = null; dc.close(); } catch { /* ignore */ } }
    channels = []; control = null;
    if (pc) { pc.onicecandidate = pc.onconnectionstatechange = pc.ondatachannel = null; try { pc.close(); } catch { /* ignore */ } pc = null; }
    if (ws) { ws.onmessage = ws.onclose = null; try { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'bye' })); ws.close(); } catch { /* ignore */ } ws = null; }
    earlyCandidates.length = 0;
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
