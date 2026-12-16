// Port of VallierDev/uu-remote-linux src/viewer/tools/terminal.rs + src/viewer/tools/mod.rs +
// src/viewer/tools/cli.rs + src/terminal.rs (frame types) (GPL-3.0)
//
// UU Remote terminal tool (a shell on the UU host, no desktop). Signaling goes through the gateway
// (`wsUrl?mode=terminal`, messages documented in plugins/uu/server/index.js). The TERM protocol
// runs directly between this RTCPeerConnection and the host:
//   CONTROL_DATA_CHANNEL  echo handshake, check_env RPC (Message 21 RpcRequest case 28)
//   BINARY_DATA_CHANNEL   TERM frames: "TERM" 0x01 type u8, flags u8 u8, session u32 LE, len u32 LE, payload
// Terminal bytes and the host password are never sent to the gateway or logged.
// No shared imports with server code; framing is unit-tested from plugins/uu/server/terminal.test.js.
import { loadT } from './i18n.js'; // UI strings ("uu" namespace); see i18n.js for why it loads lazily

const CHANNELS = ['CONTROL_DATA_CHANNEL', 'TEXT_DATA_CHANNEL', 'STREAMER_DATA_CHANNEL', 'FILE_DATA_CHANNEL', 'BINARY_DATA_CHANNEL'];
const TOOL_TIMEOUT_MS = 30000; // tools/mod.rs TIMEOUT and tool_command "Tool connection timed out"
const CHECK_ENV_MS = 3000; // terminal.rs check_env: no answer = not implemented (official Windows host)
const STDIN_CHUNK = 16 * 1024;
const HIGH_WATER = 1024 * 1024; // tools/mod.rs Rtc::send waits while buffered_amount > 1 MiB
const MAX_UNLOCK_ATTEMPTS = 3;

// ---- TERM framing (tools/terminal.rs, src/terminal.rs) --------------------------------------

export const TERM = Object.freeze({
  OPEN: 1, STDIN: 2, RESIZE: 3, CLOSE: 4, STDOUT: 5, EXIT: 6, SIGNAL: 7, ERROR: 8,
  LIST_REQ: 9, LIST_RESP: 10, KILL_REQ: 11, KILL_RESP: 12, OPEN_RESP: 13, UNLOCK_REQ: 14, UNLOCK_RESP: 15, DETACH: 16,
});
const HEADER = 16;
const MAX_PAYLOAD = 1024 * 1024;
const MAX_BUFFER = 2 * 1024 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder();

function toBytes(p) {
  if (p == null) return new Uint8Array(0);
  if (typeof p === 'string') return enc.encode(p);
  if (p instanceof Uint8Array) return p;
  if (p instanceof ArrayBuffer) return new Uint8Array(p);
  if (ArrayBuffer.isView(p)) return new Uint8Array(p.buffer, p.byteOffset, p.byteLength);
  return Uint8Array.from(p);
}

/** terminal.rs encode. */
export function encodeFrame(kind, session, payload) {
  const body = toBytes(payload);
  if (body.length > MAX_PAYLOAD) throw new RangeError('TERM payload limit');
  const out = new Uint8Array(HEADER + body.length);
  out.set([0x54, 0x45, 0x52, 0x4d, 1, kind, 0, 0]);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, session >>> 0, true);
  dv.setUint32(12, body.length, true);
  out.set(body, HEADER);
  return out;
}

export function isTermFrame(data) {
  return data.length >= 4 && data[0] === 0x54 && data[1] === 0x45 && data[2] === 0x52 && data[3] === 0x4d;
}

/** tools/terminal.rs Decoder: stream reassembly; throws on a bad header or limits. */
export class TermDecoder {
  constructor() { this.buffer = new Uint8Array(0); }
  get pending() { return this.buffer.length; }
  push(data) {
    const chunk = toBytes(data);
    if (this.buffer.length + chunk.length > MAX_BUFFER) throw new Error('Terminal buffer limit');
    const buf = new Uint8Array(this.buffer.length + chunk.length);
    buf.set(this.buffer); buf.set(chunk, this.buffer.length);
    const dv = new DataView(buf.buffer);
    const out = [];
    let at = 0;
    while (buf.length - at >= HEADER) {
      if (!(isTermFrame(buf.subarray(at)) && buf[at + 4] === 1 && buf[at + 5] >= 1 && buf[at + 5] <= 16)) throw new Error('Invalid TERM header');
      const len = dv.getUint32(at + 12, true);
      if (len > MAX_PAYLOAD) throw new Error('TERM payload limit');
      if (buf.length - at < HEADER + len) break;
      out.push({ kind: buf[at + 5], session: dv.getUint32(at + 8, true), payload: buf.slice(at + HEADER, at + HEADER + len) });
      at += HEADER + len;
    }
    this.buffer = buf.slice(at);
    return out;
  }
}

const clampDim = (n, d) => { const v = Math.floor(Number(n)); return Number.isFinite(v) && v >= 1 ? Math.min(v, 1000) : d; };
/** OPEN payload: the official Windows host rejects OPEN without "option" (kError 1004); "none" = plain. */
export function openFrame(cols, rows, session = 0) {
  return encodeFrame(TERM.OPEN, session, JSON.stringify({ cols: clampDim(cols, 80), rows: clampDim(rows, 24), option: 'none' }));
}
export function resizeFrame(session, cols, rows) {
  return encodeFrame(TERM.RESIZE, session, JSON.stringify({ cols: clampDim(cols, 80), rows: clampDim(rows, 24) }));
}
export function closeFrame(session) { return encodeFrame(TERM.CLOSE, session, null); }
/** STDIN split into 16 KiB frames (tools/terminal.rs write). */
export function stdinFrames(session, data) {
  const b = toBytes(data); const out = [];
  for (let i = 0; i < b.length; i += STDIN_CHUNK) out.push(encodeFrame(TERM.STDIN, session, b.subarray(i, i + STDIN_CHUNK)));
  return out;
}
/**
 * UNLOCK_REQ (type 14): the host codec's control payload keys include "password" (src/terminal.rs
 * header). The upstream viewer never sends it; this shape is inferred and needs a live check.
 * The JSON is built into bytes only; callers zero the returned buffer after sending.
 */
export function unlockFrame(session, password) {
  const json = enc.encode(JSON.stringify({ password: String(password) }));
  const frame = encodeFrame(TERM.UNLOCK_REQ, session, json);
  json.fill(0);
  return frame;
}

function json(payload) { try { return JSON.parse(dec.decode(payload)); } catch { return null; } }
/** {code, message}; code -1 when the reply is not the expected JSON object. */
export function parseReply(payload) {
  const v = json(payload);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { code: -1, message: '' };
  const code = Number.isInteger(v.code) ? v.code : (typeof v.code === 'string' && /^-?\d+$/.test(v.code) ? Number(v.code) : -1);
  return { code, message: typeof v.message === 'string' ? v.message.slice(0, 120) : '', body: v };
}
/**
 * tools/terminal.rs open_session: code must be 0; a nonzero header session overrides the JSON
 * session_id (this project's host); the official Windows host answers header 0 and no id -> 0.
 */
export function parseOpenResp(frame) {
  const r = parseReply(frame.payload);
  if (r.code !== 0) return { ok: false, code: r.code, message: r.message };
  let id = frame.session || 0;
  if (!id) {
    const s = r.body.session_id;
    const n = typeof s === 'number' ? s : (typeof s === 'string' && /^\d+$/.test(s) ? Number(s) : 0);
    id = Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : 0;
  }
  return { ok: true, session: id };
}
export function parseExit(payload) {
  const v = json(payload);
  return v && Number.isInteger(v.exit_code) ? v.exit_code : -1;
}

// ---- protobuf (copy of plugins/uu/public/viewer.js / server wire.js pieces) ------------------------

function varint(n, out) {
  let v = BigInt(n);
  while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; }
  out.push(Number(v));
}
function pbInt(field, value, out) { varint(BigInt(field) << 3n, out); varint(value, out); }
function pbBytes(field, value, out) {
  const b = typeof value === 'string' ? Array.from(enc.encode(value)) : Array.from(value);
  varint((BigInt(field) << 3n) | 2n, out); varint(b.length, out); for (const x of b) out.push(x);
}
function envelope(seq, kind, payload) { const out = []; pbInt(1, seq, out); pbBytes(kind, payload, out); return out; }
export function decodeWire(buf) {
  let off = 0;
  const vi = () => {
    let r = 0n;
    for (let s = 0n; s < 70n; s += 7n) {
      if (off >= buf.length) throw new Error('Truncated');
      const b = buf[off++];
      if (s === 63n && b > 1) throw new Error('VarintOverflow');
      r |= BigInt(b & 127) << s;
      if ((b & 128) === 0) return r;
    }
    throw new Error('VarintOverflow');
  };
  const take = (n) => { if (off + n > buf.length) throw new Error('Truncated'); const v = buf.subarray(off, off + n); off += n; return v; };
  const fields = [];
  while (off < buf.length) {
    const key = vi(); const number = Number(key >> 3n);
    if (number === 0 || number > 0x1fffffff) throw new Error('InvalidField');
    const wt = Number(key & 7n);
    if (wt === 0) fields.push({ number, type: 'varint', value: vi() });
    else if (wt === 1) fields.push({ number, type: 'fixed64', value: take(8) });
    else if (wt === 2) fields.push({ number, type: 'bytes', value: take(Number(vi())) });
    else if (wt === 5) fields.push({ number, type: 'fixed32', value: take(4) });
    else throw new Error('UnsupportedWireType');
  }
  return fields;
}
const blob = (data, n) => { try { const f = decodeWire(data).find((x) => x.number === n && x.type === 'bytes'); return f ? f.value : null; } catch { return null; } };
const uint = (data, n) => { try { const f = decodeWire(data).find((x) => x.number === n && x.type === 'varint'); return f ? f.value : 0n; } catch { return 0n; } };

/** rtc.rs sends the desktop echo for every peer: VIEWER_FEATURES without 8 (clipboard off for tools). */
function toolFeatures() { const out = []; for (const [f, v] of [[1, 6], [2, 2], [3, 1], [4, 2], [6, 2], [7, 2], [9, 1]]) pbInt(f, v, out); return out; }
export function echoRequest(seq) { const a = []; pbInt(1, 0, a); pbBytes(4, toolFeatures(), a); return envelope(seq, 3, a); }
export function echoResponse(seq, requestSeq) {
  const a = []; pbInt(1, 1, a); pbBytes(2, `{"seq":${requestSeq}}`, a); pbBytes(4, toolFeatures(), a); return envelope(seq, 3, a);
}
export function echoRequestSeq(data) {
  let fields; try { fields = decodeWire(data); } catch { return null; }
  const seq = fields.find((f) => f.number === 1 && f.type === 'varint');
  if (!seq) return null;
  for (const f of fields) {
    if (f.number === 3 && f.type === 'bytes') {
      let inner; try { inner = decodeWire(f.value); } catch { return null; }
      const a = inner.find((x) => x.number === 1 && x.type === 'varint');
      return (a ? a.value : 0n) === 0n ? seq.value : null;
    }
  }
  return null;
}
export function echoMatches(data, seq) {
  let fields; try { fields = decodeWire(data); } catch { return false; }
  return fields.some((f) => {
    if (f.number !== 3 || f.type !== 'bytes') return false;
    let inner; try { inner = decodeWire(f.value); } catch { return false; }
    return inner.some((x) => x.number === 1 && x.type === 'varint' && x.value === 1n) && inner.some((x) => {
      if (x.number !== 2 || x.type !== 'bytes') return false;
      try { return JSON.parse(dec.decode(x.value)).seq === seq; } catch { return false; }
    });
  });
}
/** tools/terminal.rs check_env: RpcRequest{1 header{1 id}, 28 CheckEnvReq{}} in Message{seq id, 21}. */
export function checkEnvRequest(id) {
  const header = []; pbInt(1, id, header);
  const rpc = []; pbBytes(1, header, rpc); pbBytes(28, [], rpc);
  return envelope(id, 21, rpc);
}
/** Message 22 RpcResponse{1 header{1 id}, 24 CheckEnvResp{1 code, 2 message}} -> {id, code, message} | null. */
export function parseCheckEnvResponse(data) {
  const r = blob(data, 22); if (!r) return null;
  const h = blob(r, 1); const body = blob(r, 24);
  if (!h || !body) return null;
  const m = blob(body, 2);
  return { id: uint(h, 1), code: uint(body, 1), message: m ? dec.decode(m).slice(0, 80) : '' };
}

/** xterm onBinary strings carry one byte per char. */
export function binaryString(str) { const b = new Uint8Array(str.length); for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 255; return b; }

// ---- mount ---------------------------------------------------------------------------------

export async function mount(container, { device, wsUrl, publicMode = true, onStatus, onClose, createTerminal } = {}) {
  const tr = await loadT();
  const status = (t) => { try { onStatus && onStatus(t); } catch { /* ignore */ } };
  let disposed = false; let closed = false;
  let ws = null; let pc = null; let channels = []; let control = null; let binary = null;
  let term = null; let session = null; let live = false; let opening = false;
  let echoed = false; let rpcId = 10; let unlockAttempts = 0; let unlockMessage = '';
  let readyTimer = null; let resizeTimer = null; let prompt = null;
  const decoder = new TermDecoder();
  const waiters = new Map(); // key -> {resolve, reject, timer}
  const sendQueue = [];
  let remoteSet = false; const earlyCandidates = [];
  const name = device && device.name ? device.name : tr('uu.device');

  const finish = (reason) => {
    if (closed) return;
    closed = true;
    cleanup();
    if (!disposed && onClose) { try { onClose(reason); } catch { /* ignore */ } }
  };

  // ---- data channel I/O ----
  const flush = () => {
    while (binary && binary.readyState === 'open' && sendQueue.length && binary.bufferedAmount < HIGH_WATER) {
      const b = sendQueue.shift();
      try { binary.send(b); } catch { finish(tr('uu.sendFailed')); return; }
      if (b.wipe) b.fill(0);
    }
  };
  const sendTerm = (frame, wipe = false) => {
    if (!binary || binary.readyState !== 'open') return false;
    if (wipe) frame.wipe = true;
    sendQueue.push(frame); flush(); return true;
  };
  const sendControl = (arr) => { if (control && control.readyState === 'open') control.send(Uint8Array.from(arr)); };
  const wait = (key, ms) => new Promise((resolve, reject) => {
    if (waiters.has(key)) { reject(new Error('Terminal request already pending')); return; }
    const timer = setTimeout(() => { waiters.delete(key); reject(new Error('timeout')); }, ms);
    waiters.set(key, { resolve: (v) => { clearTimeout(timer); waiters.delete(key); resolve(v); }, reject, timer });
  });
  const settle = (key, v) => { const w = waiters.get(key); if (w) w.resolve(v); };

  function onBinaryMessage(data) {
    // tools/terminal.rs: RPC answers may arrive on BINARY next to TERM frames from the official Mac host.
    if (decoder.pending === 0 && !isTermFrame(data)) { onRpc(data); return; }
    let frames;
    try { frames = decoder.push(data); } catch (e) { finish(e.message === 'Invalid TERM header' ? tr('uu.invalidData') : e.message); return; }
    for (const f of frames) {
      switch (f.kind) {
        case TERM.STDOUT: if (live && f.session === session && term) term.write(f.payload); break;
        case TERM.EXIT:
          if (live && f.session === session) { const code = parseExit(f.payload); finish(code === 0 ? tr('uu.shellExited') : tr('uu.shellExitedCode', { code })); return; }
          break;
        case TERM.ERROR:
          if (waiters.has('unlock')) settle('unlock', f); // e.g. a host without UNLOCK_REQ: "unsupported frame"
          else if (opening && !live) settle('open', { kind: 'error', frame: f });
          else if (live && f.session === session) { finish(tr('uu.sessionFailed')); return; }
          break;
        case TERM.OPEN_RESP: settle('open', { kind: 'resp', frame: f }); break;
        case TERM.UNLOCK_RESP: settle('unlock', f); break;
        default: break; // LIST_RESP/KILL_RESP unused: one session per tab
      }
    }
  }
  function onRpc(data) {
    const r = parseCheckEnvResponse(data);
    if (r) settle(`rpc:${r.id}`, r);
  }

  // ---- terminal protocol (cli.rs terminal) ----
  async function checkEnv() {
    const id = rpcId++;
    const p = wait(`rpc:${id}`, CHECK_ENV_MS);
    sendControl(checkEnvRequest(id));
    let r;
    try { r = await p; } catch { return; } // no answer = not implemented; OPEN reports availability
    if (r.code !== 0n) throw new Error(tr('uu.notAvailable'));
  }

  async function openShell() {
    opening = true;
    for (;;) {
      if (closed) return;
      status(tr('uu.opening', { name }));
      const p = wait('open', TOOL_TIMEOUT_MS);
      sendTerm(openFrame(term ? term.cols : 80, term ? term.rows : 24, 0));
      let r;
      try { r = await p; } catch { throw new Error(tr('uu.openTimeout')); }
      if (closed) return;
      if (r.kind === 'resp') {
        const o = parseOpenResp(r.frame);
        if (o.ok) { session = o.session; break; }
        if (!(await unlock(o.message))) throw new Error(o.message ? tr('uu.openRejectedMsg', { msg: o.message }) : tr('uu.openRejected'));
      } else {
        const e = parseReply(r.frame.payload);
        if (!(await unlock(e.message))) throw new Error(e.message ? tr('uu.termErrorMsg', { msg: e.message }) : tr('uu.openFailed'));
      }
    }
    opening = false; live = true;
    status('');
    if (term) { term.setStatus(''); term.fit(); sendTerm(resizeFrame(session, term.cols, term.rows)); term.focus(); }
  }

  /** Host password: asked per session, sent once on BINARY as UNLOCK_REQ, never kept. */
  async function unlock(hostMessage) {
    if (unlockAttempts >= MAX_UNLOCK_ATTEMPTS || closed) return false;
    unlockAttempts++;
    status('');
    const password = await askPassword(hostMessage, unlockAttempts > 1);
    if (password == null || closed) return false;
    const p = wait('unlock', TOOL_TIMEOUT_MS);
    const frame = unlockFrame(0, password);
    sendTerm(frame, true);
    let f;
    try { f = await p; } catch { return false; }
    const r = parseReply(f.payload);
    if (r.code !== 0) { unlockMessage = r.message || tr('uu.pwRejected'); return unlockAttempts < MAX_UNLOCK_ATTEMPTS; }
    unlockMessage = '';
    return true;
  }

  function askPassword(hostMessage, retry) {
    return new Promise((resolve) => {
      const form = document.createElement('form');
      form.autocomplete = 'off';
      form.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:5;display:flex;flex-direction:column;gap:8px;min-width:260px;max-width:90%;padding:16px;border-radius:8px;background:#141a24;color:#e7ebf3;font:13px system-ui,sans-serif;box-shadow:0 8px 32px rgba(0,0,0,.5);';
      const label = document.createElement('label');
      label.textContent = tr('uu.sysPassword', { name });
      const note = document.createElement('div');
      note.style.cssText = 'opacity:.75;font-size:12px;';
      note.textContent = (retry && unlockMessage) ? unlockMessage : (hostMessage ? tr('uu.hostAsked', { msg: hostMessage }) : tr('uu.needsPassword'));
      const input = document.createElement('input');
      input.type = 'password'; input.autocomplete = publicMode ? 'off' : 'current-password'; input.spellcheck = false;
      input.setAttribute('autocapitalize', 'off');
      input.style.cssText = 'padding:6px 8px;border-radius:4px;border:1px solid #2a3444;background:#0b0e14;color:inherit;font:inherit;';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = tr('uu.cancel');
      const ok = document.createElement('button'); ok.type = 'submit'; ok.textContent = tr('uu.unlock');
      row.append(cancel, ok);
      label.append(input);
      label.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
      form.append(label, note, row);
      const done = (v) => { input.value = ''; form.remove(); prompt = null; resolve(v); };
      form.addEventListener('submit', (ev) => { ev.preventDefault(); const v = input.value; done(v); });
      cancel.addEventListener('click', () => done(null));
      form.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Escape') done(null); });
      prompt = { cancel: () => done(null) };
      root.append(form);
      setTimeout(() => input.focus(), 0);
    });
  }

  // ---- peer connection (rtc.rs: tool peers carry data channels only) ----
  async function startPeer(cfg) {
    pc = new RTCPeerConnection({ iceServers: cfg.iceServers || [], iceTransportPolicy: cfg.iceTransportPolicy || 'all', bundlePolicy: 'max-bundle' });
    const labels = Array.isArray(cfg.channels) && cfg.channels.length ? cfg.channels : CHANNELS;
    channels = labels.map((label) => { const dc = pc.createDataChannel(label, { ordered: true }); dc.binaryType = 'arraybuffer'; return dc; });
    control = channels[0];
    binary = channels.find((c) => c.label === 'BINARY_DATA_CHANNEL') || channels[4];
    const maybeReady = () => {
      if (!echoed || !binary || binary.readyState !== 'open' || live || opening) return;
      clearTimeout(readyTimer);
      checkEnv().then(openShell).catch((e) => finish(e && e.message ? e.message : tr('uu.termFailed')));
    };
    control.onopen = () => sendControl(echoRequest(1));
    control.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const data = new Uint8Array(ev.data);
      if (!echoed && echoMatches(data, 1)) { echoed = true; maybeReady(); return; }
      const req = echoRequestSeq(data);
      if (req != null) { sendControl(echoResponse(1000000n + req, req)); return; }
      onRpc(data);
    };
    control.onclose = () => { if (live || opening) finish(tr('uu.lost')); };
    binary.bufferedAmountLowThreshold = HIGH_WATER / 2;
    binary.onbufferedamountlow = flush;
    binary.onopen = maybeReady;
    binary.onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) onBinaryMessage(new Uint8Array(ev.data)); };
    binary.onclose = () => { if (live || opening) finish(tr('uu.lost')); };
    pc.ondatachannel = (ev) => { ev.channel.onmessage = null; };
    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !ev.candidate.candidate) return;
      const c = ev.candidate;
      sendWs({ t: 'candidate', candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment || undefined });
    };
    pc.onconnectionstatechange = () => {
      if (!pc) return;
      const s = pc.connectionState;
      if (s === 'connected' && !live && !opening) status('Connected; waiting for the host…');
      if (s === 'failed') finish(tr('uu.iceFailed'));
      if (s === 'disconnected' && live && term) term.setStatus(tr('uu.interrupted'));
      if (s === 'connected' && live && term) term.setStatus('');
    };
    readyTimer = setTimeout(() => { if (!live && !opening) finish(tr('uu.toolTimeout')); }, TOOL_TIMEOUT_MS);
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

  // ---- UI ----
  const root = document.createElement('div');
  root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;';
  container.append(root);
  status(tr('uu.connecting', { name }));
  try {
    const create = createTerminal || (await import('/sdk/term.js')).createTerminal;
    term = await create(root, {
      publicMode: !!publicMode,
      title: tr('uu.termTitle', { name }),
      onData: (str) => { if (live) for (const f of stdinFrames(session, str)) sendTerm(f); },
      onBinary: (str) => { if (live) for (const f of stdinFrames(session, binaryString(str))) sendTerm(f); },
      onResize: (cols, rows) => {
        if (!live) return;
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { if (live) sendTerm(resizeFrame(session, cols, rows)); }, 80);
      },
    });
  } catch {
    root.remove();
    closed = true;
    if (onClose) onClose(tr('uu.termLoadFailed'));
    return { dispose() {}, focus() {} };
  }
  if (disposed) { term.dispose(); return { dispose() {}, focus() {} }; }

  // ---- signaling ----
  const sendWs = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const url = `${wsUrl}${wsUrl.includes('?') ? '&' : '?'}mode=terminal`;
  const SIG_URL = url;
  // Signaling keep-alive and resume: ping every 25 s (proxies like Cloudflare drop quiet sockets),
  // and if the socket drops after media is up, reattach with the resume token; the picture keeps going.
  let resumeToken = null, sigRetry = 0;
  const sigPing = setInterval(() => { if (ws && ws.readyState === 1) ws.send('{"t":"ping"}'); }, 25_000);
  const withResume = (u) => { const x = new URL(u, location.href); x.searchParams.set('resume', resumeToken); return x.href; };
  const reattach = (alive, giveUp) => {
    if (!resumeToken || !alive()) return false;
    if (sigRetry >= 8) { giveUp(); return true; }
    const delay = Math.min(15_000, 1000 * 2 ** sigRetry++);
    setTimeout(() => { if (alive()) openSignal(withResume(SIG_URL)); }, delay);
    return true;
  };
  const peerAlive = () => !closed && pc && !['failed', 'closed'].includes(pc.connectionState);
  function openSignal(u) { ws = new WebSocket(u); ws.onmessage = onSignal; ws.onclose = onSignalClose; }
  function onSignalClose() {
    if (closed) return;
    if (reattach(peerAlive, () => finish(tr('uu.sessionClosed')))) return;
    if (!live && !opening) finish(tr('uu.sessionClosed'));
  }
  function onSignal(ev) {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (!m || typeof m !== 'object' || closed) return;
    switch (m.t) {
      case 'state':
        if (m.phase === 'closed') { if (!live) finish(m.message || tr('uu.sessionClosed')); }
        else if (!live && !opening) status({ joining: tr('uu.joining'), retrying: m.message || tr('uu.retrying'), signaling: tr('uu.signaling'), negotiating: tr('uu.negotiating'), answered: tr('uu.connectingShort') }[m.phase] || '');
        break;
      case 'ice-config': if (!pc) startPeer(m).catch(() => finish(tr('uu.rtcFailed'))); break;
      case 'answer': onAnswer(m.sdp).catch(() => finish(tr('uu.answerRejected'))); break;
      case 'candidate': if (pc && typeof m.candidate === 'string') onCandidate(m).catch(() => {}); break;
      case 'resume': if (typeof m.token === 'string') resumeToken = m.token; break;
      case 'error': finish(m.message || tr('uu.connFailed')); break;
      default: break;
    }
    if (m.t === 'state' && m.phase === 'resumed') sigRetry = 0;
  }
  openSignal(SIG_URL);

  function cleanup() {
    clearInterval(sigPing); resumeToken = null;
    clearTimeout(readyTimer); clearTimeout(resizeTimer);
    if (prompt) prompt.cancel();
    for (const [, w] of waiters) { clearTimeout(w.timer); w.reject(new Error('closed')); }
    waiters.clear();
    if (session != null && live && binary && binary.readyState === 'open') { try { binary.send(closeFrame(session)); } catch { /* ignore */ } }
    live = false; opening = false;
    for (const b of sendQueue.splice(0)) if (b.wipe) b.fill(0);
    for (const dc of channels) { try { dc.onopen = dc.onmessage = dc.onclose = dc.onbufferedamountlow = null; dc.close(); } catch { /* ignore */ } }
    channels = []; control = null; binary = null;
    if (pc) { pc.onicecandidate = pc.onconnectionstatechange = pc.ondatachannel = null; try { pc.close(); } catch { /* ignore */ } pc = null; }
    if (ws) { ws.onmessage = ws.onclose = null; try { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'bye' })); ws.close(); } catch { /* ignore */ } ws = null; }
    earlyCandidates.length = 0;
  }

  return {
    focus() { if (term) term.focus(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (!closed) { closed = true; cleanup(); }
      if (term) { try { term.dispose(); } catch { /* ignore */ } term = null; }
      root.remove();
    },
  };
}
